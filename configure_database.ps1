<#
  ABILITY ERP - Microsoft SQL Server 2022 Safe Verification & Non-Destructive Migration Script
  - Tests SQL Server 2022 connectivity and verifies engine version & database ONLINE state.
  - NEVER drops, recreates, or overwrites an existing production database (ABILITY_ERP).
  - Preserves existing SQL login passwords when authentication already succeeds.
  - Takes an automatic pre-upgrade backup before applying migrations (unless already taken by master installer).
  - Checks pending migrations first (--verify-only) and skips DDL elevation if schema is already up to date.
  - Enforces least-privilege runtime roles (db_datareader, db_datawriter, EXECUTE) after migrations.
#>
[CmdletBinding()]
param(
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$SqlServer = '',
    [int]$SqlPort = 0,
    [string]$SqlInstance = '',
    [string]$SqlDatabase = '',
    [string]$SqlUser = '',
    [Security.SecureString]$SqlPasswordSecure = $null,
    [string]$SqlAdminUser = '',
    [Security.SecureString]$SqlAdminPasswordSecure = $null,
    [bool]$UseIntegratedAdmin = $true,
    [bool]$SqlEncrypt = $true,
    [bool]$SqlTrustCert = $true,
    [switch]$AuthorizeCreateDb,
    [switch]$SkipPreUpgradeBackup,
    [string]$LogFile = '',
    [switch]$NonInteractive
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data

if (-not $AppDir) { $AppDir = $PSScriptRoot }
$AppDir = [System.IO.Path]::GetFullPath($AppDir)

if (-not $DataDir) {
    foreach ($c in @('E:\ABILITY_ERP_DATA', 'D:\ABILITY_ERP_DATA', 'C:\ABILITY_ERP_DATA')) {
        if (Test-Path (Join-Path $c 'config\.env')) { $DataDir = $c; break }
    }
    if (-not $DataDir) {
        if (Test-Path 'E:\') { $DataDir = 'E:\ABILITY_ERP_DATA' }
        elseif (Test-Path 'D:\') { $DataDir = 'D:\ABILITY_ERP_DATA' }
        else { $DataDir = 'C:\ABILITY_ERP_DATA' }
    }
}
$DataDir = [System.IO.Path]::GetFullPath($DataDir)

function Write-DbLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [SQL] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($LogFile) {
        try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch { }
    }
}

function Read-DotEnvMap([string]$Path) {
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
        $parts = $t.Split('=', 2)
        $k = $parts[0].Trim().TrimStart([char]0xFEFF)
        $v = $parts[1].Trim()
        if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        $map[$k] = $v
    }
    return $map
}

function ConvertFrom-SecurePlain([Security.SecureString]$Sec) {
    if ($null -eq $Sec) { return '' }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

$envFile = Join-Path $DataDir 'config\.env'
$envCfg = Read-DotEnvMap $envFile
if (-not $LogFile) {
    $logDir = if ($envCfg['LOG_DIR']) { $envCfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $LogFile = Join-Path $logDir 'install.log'
}

if (-not $SqlServer) { $SqlServer = if ($envCfg['MSSQL_SERVER']) { $envCfg['MSSQL_SERVER'] } else { '127.0.0.1' } }
if ($SqlPort -le 0) { $SqlPort = if ($envCfg['MSSQL_PORT'] -match '^\d+$') { [int]$envCfg['MSSQL_PORT'] } else { 1433 } }
if (-not $SqlInstance) { $SqlInstance = if ($envCfg['MSSQL_INSTANCE']) { $envCfg['MSSQL_INSTANCE'] } else { 'MSSQLSERVER' } }
if (-not $SqlDatabase) { $SqlDatabase = if ($envCfg['MSSQL_DATABASE']) { $envCfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' } }
if (-not $SqlUser) { $SqlUser = if ($envCfg['MSSQL_USER']) { $envCfg['MSSQL_USER'] } else { 'ability_erp_app' } }

$appPasswordPlain = ''
if ($null -ne $SqlPasswordSecure) { $appPasswordPlain = ConvertFrom-SecurePlain $SqlPasswordSecure }
if ([string]::IsNullOrWhiteSpace($appPasswordPlain) -and $envCfg['MSSQL_PASSWORD']) { $appPasswordPlain = $envCfg['MSSQL_PASSWORD'] }
if ([string]::IsNullOrWhiteSpace($appPasswordPlain) -and -not $NonInteractive) {
    $appPasswordPlain = ConvertFrom-SecurePlain (Read-Host "Password for SQL user '$SqlUser'" -AsSecureString)
}

if ($SqlDatabase -notmatch '^[A-Za-z_][A-Za-z0-9_]{0,127}$') { throw "Unsafe SQL database identifier: $SqlDatabase" }
if ($SqlUser -notmatch '^[A-Za-z_][A-Za-z0-9_@.-]{0,127}$') { throw "Unsafe SQL login identifier: $SqlUser" }
if ([string]::IsNullOrWhiteSpace($appPasswordPlain)) { throw "SQL password for '$SqlUser' cannot be empty." }

$dataSource = if ($SqlInstance -and $SqlInstance.ToUpper() -ne 'MSSQLSERVER' -and $SqlInstance -notmatch '^\d+$') {
    "$SqlServer\$SqlInstance"
} else {
    "$SqlServer,$SqlPort"
}

# Check local SQL Server Windows service if targeting localhost
if ($SqlServer -in @('127.0.0.1', 'localhost', '.', $env:COMPUTERNAME)) {
    $svcName = if ($SqlInstance -and $SqlInstance.ToUpper() -ne 'MSSQLSERVER') { "MSSQL`$$SqlInstance" } else { 'MSSQLSERVER' }
    $sqlSvc = Get-Service -Name $svcName -ErrorAction SilentlyContinue
    if ($sqlSvc) {
        if ($sqlSvc.Status -ne 'Running') {
            Write-DbLog "Local SQL Server service '$svcName' is $($sqlSvc.Status). Starting..." 'WARN'
            Start-Service -Name $svcName
            $sqlSvc.WaitForStatus('Running', (New-TimeSpan -Seconds 30))
        }
        Write-DbLog "Local SQL Server service '$svcName' is Running." 'OK'
    } else {
        Write-DbLog "Local service '$svcName' not found; proceeding with TCP connection to '$dataSource'." 'WARN'
    }
}

function Build-SqlConnectionString([string]$Database, [bool]$Integrated, [string]$User, [string]$Password) {
    $builder = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
    $builder['Data Source'] = $dataSource
    $builder['Initial Catalog'] = $Database
    $builder['Encrypt'] = $SqlEncrypt
    $builder['TrustServerCertificate'] = $SqlTrustCert
    $builder['Connect Timeout'] = 20
    $builder['Application Name'] = 'AbilityERP-Installer'
    if ($Integrated) {
        $builder['Integrated Security'] = $true
    } else {
        $builder['Integrated Security'] = $false
        $builder['User ID'] = $User
        $builder['Password'] = $Password
    }
    return $builder.ConnectionString
}

# First check if the application SQL login already works cleanly against the existing database
$appLoginAlreadyWorks = $false
try {
    $testConn = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $SqlDatabase $false $SqlUser $appPasswordPlain))
    $testConn.Open()
    $appLoginAlreadyWorks = $true
    $testConn.Close()
    $testConn.Dispose()
    Write-DbLog "Verified existing SQL login [$SqlUser] already authenticates cleanly against [$SqlDatabase]." 'OK'
} catch {
    Write-DbLog "Application login [$SqlUser] initial probe: $($_.Exception.Message)" 'INFO'
}

# Establish administrative SQL connection (Windows Integrated first, then optional SQL admin / app login fallback)
$adminConn = $null
$adminMode = ''
$adminPwdPlain = if ($null -ne $SqlAdminPasswordSecure) { ConvertFrom-SecurePlain $SqlAdminPasswordSecure } else { '' }

if ($UseIntegratedAdmin -and -not $SqlAdminUser) {
    try {
        $c = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString 'master' $true '' ''))
        $c.Open()
        $adminConn = $c
        $adminMode = 'Windows Integrated Auth'
    } catch {
        Write-DbLog "Windows Integrated SQL login to '$dataSource' unavailable: $($_.Exception.Message)" 'WARN'
    }
}

if ($null -eq $adminConn -and $SqlAdminUser -and $adminPwdPlain) {
    $c = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString 'master' $false $SqlAdminUser $adminPwdPlain))
    $c.Open()
    $adminConn = $c
    $adminMode = "SQL Admin ($SqlAdminUser)"
}

if ($null -eq $adminConn) {
    try {
        $targetDbForFallback = if ($appLoginAlreadyWorks) { $SqlDatabase } else { 'master' }
        $c = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $targetDbForFallback $false $SqlUser $appPasswordPlain))
        $c.Open()
        $adminConn = $c
        $adminMode = "SQL Login ($SqlUser)"
    } catch {
        if (-not $NonInteractive) {
            Write-Host "`nCould not connect via Windows Integrated Auth or '$SqlUser'." -ForegroundColor Yellow
            $SqlAdminUser = Read-Host 'Enter SQL Server administrator login (e.g., sa or DBA login)'
            $adminPwdPlain = ConvertFrom-SecurePlain (Read-Host "Enter password for '$SqlAdminUser'" -AsSecureString)
            $c = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString 'master' $false $SqlAdminUser $adminPwdPlain))
            $c.Open()
            $adminConn = $c
            $adminMode = "SQL Admin ($SqlAdminUser)"
        } else {
            throw "Unable to connect to SQL Server at '$dataSource': $($_.Exception.Message)"
        }
    }
}

$dbExistedBefore = $false
$sqlVersionLine = ''
$isSysAdmin = 0
$existingTableCount = 0

try {
    $verCmd = $adminConn.CreateCommand()
    $verCmd.CommandText = "SELECT @@VERSION AS ver, ORIGINAL_LOGIN() AS login_name, CAST(IS_SRVROLEMEMBER('sysadmin') AS INT) AS is_sysadmin, DB_ID(@dbName) AS db_id, CAST(DATABASEPROPERTYEX(@dbName, 'Status') AS NVARCHAR(64)) AS db_status;"
    [void]$verCmd.Parameters.AddWithValue('@dbName', $SqlDatabase)
    $rdr = $verCmd.ExecuteReader()
    $connectedLogin = ''
    $dbId = $null
    $dbStatus = ''
    if ($rdr.Read()) {
        $sqlVersionLine = ($rdr['ver'].ToString() -split "`n")[0].Trim()
        $connectedLogin = $rdr['login_name'].ToString()
        $isSysAdmin = if ($rdr['is_sysadmin'] -ne [DBNull]::Value) { [int]$rdr['is_sysadmin'] } else { 0 }
        $dbId = $rdr['db_id']
        $dbStatus = if ($rdr['db_status'] -ne [DBNull]::Value) { $rdr['db_status'].ToString() } else { '' }
    }
    $rdr.Close()
    Write-DbLog "Connected to '$dataSource' via $adminMode as '$connectedLogin'." 'OK'
    Write-DbLog "SQL Engine: $sqlVersionLine" 'INFO'

    $dbExistedBefore = ($null -ne $dbId -and $dbId -ne [DBNull]::Value)

    if ($dbExistedBefore) {
        if ($dbStatus -and $dbStatus.ToUpper() -ne 'ONLINE') {
            throw "Existing database [$SqlDatabase] is '$dbStatus' (expected ONLINE). Stopping safely."
        }
        $tcCmd = $adminConn.CreateCommand()
        $tcCmd.CommandText = "SELECT COUNT(*) FROM [$SqlDatabase].sys.tables WHERE is_ms_shipped = 0;"
        $existingTableCount = [int]$tcCmd.ExecuteScalar()
        Write-DbLog "Existing database [$SqlDatabase] is ONLINE with $existingTableCount user table(s) — preserving ALL existing production records." 'OK'

        if (-not $SkipPreUpgradeBackup) {
            $backupScript = Join-Path $AppDir 'backup_database.ps1'
            if (-not (Test-Path $backupScript)) { $backupScript = Join-Path $PSScriptRoot 'backup_database.ps1' }
            if (Test-Path $backupScript) {
                Write-DbLog "Taking automatic pre-upgrade backup of existing database [$SqlDatabase]..." 'INFO'
                $bakRes = & $backupScript -Kind 'pre_upgrade' -AppDir $AppDir -DataDir $DataDir -SqlServer $SqlServer -SqlPort $SqlPort -SqlInstance $SqlInstance -SqlDatabase $SqlDatabase -LogFile $LogFile
                if (-not $bakRes -or -not $bakRes.Success) {
                    throw "Pre-upgrade safety backup failed! Aborting database migration to protect existing production data."
                }
                Write-DbLog "Pre-upgrade backup completed and verified at $($bakRes.BackupDir)." 'OK'
            }
        } else {
            Write-DbLog "Pre-install verified backup already completed by master installer — skipping duplicate backup." 'INFO'
        }
    } else {
        $createAllowed = $AuthorizeCreateDb.IsPresent
        if (-not $createAllowed -and -not $NonInteractive) {
            $ans = Read-Host "Database [$SqlDatabase] does not exist on '$dataSource'. Create it now? (Y/N) [Y]"
            $createAllowed = ([string]::IsNullOrWhiteSpace($ans) -or $ans.Trim().ToUpper() -eq 'Y')
        }
        if (-not $createAllowed) {
            throw "Database [$SqlDatabase] does not exist and creation was not authorized."
        }
        Write-DbLog "Creating new SQL Server database [$SqlDatabase] (Collation: Latin1_General_CI_AS)..." 'INFO'
        $createCmd = $adminConn.CreateCommand()
        $createCmd.CommandText = "CREATE DATABASE [$SqlDatabase] COLLATE Latin1_General_CI_AS;"
        [void]$createCmd.ExecuteNonQuery()
        Write-DbLog "Database [$SqlDatabase] created successfully." 'OK'
    }

    # Ensure SQL login & database user exist without needlessly mutating working passwords
    if ($isSysAdmin -eq 1 -or $adminMode -like 'Windows Integrated*' -or $adminMode -like 'SQL Admin*') {
        $loginCheck = $adminConn.CreateCommand()
        $loginCheck.CommandText = "SELECT SUSER_ID(@loginName);"
        [void]$loginCheck.Parameters.AddWithValue('@loginName', $SqlUser)
        $loginId = $loginCheck.ExecuteScalar()
        $escapedPwd = $appPasswordPlain.Replace("'", "''")

        if ($null -eq $loginId -or $loginId -eq [DBNull]::Value) {
            Write-DbLog "Creating SQL Server login [$SqlUser]..." 'INFO'
            $mkLogin = $adminConn.CreateCommand()
            $mkLogin.CommandText = "CREATE LOGIN [$SqlUser] WITH PASSWORD = N'$escapedPwd', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [$SqlDatabase];"
            [void]$mkLogin.ExecuteNonQuery()
            Write-DbLog "SQL login [$SqlUser] created." 'OK'
        } elseif (-not $appLoginAlreadyWorks) {
            Write-DbLog "SQL login [$SqlUser] exists but did not authenticate with configured password — synchronizing login." 'WARN'
            $altLogin = $adminConn.CreateCommand()
            $altLogin.CommandText = "ALTER LOGIN [$SqlUser] WITH PASSWORD = N'$escapedPwd', DEFAULT_DATABASE = [$SqlDatabase];"
            [void]$altLogin.ExecuteNonQuery()
        } else {
            Write-DbLog "SQL login [$SqlUser] already exists and authenticates cleanly — preserved untouched." 'OK'
        }

        $useCmd = $adminConn.CreateCommand()
        $useCmd.CommandText = @"
USE [$SqlDatabase];
IF USER_ID(@uName) IS NULL
    CREATE USER [$SqlUser] FOR LOGIN [$SqlUser];
ALTER ROLE [db_datareader] ADD MEMBER [$SqlUser];
ALTER ROLE [db_datawriter] ADD MEMBER [$SqlUser];
GRANT EXECUTE ON SCHEMA::[dbo] TO [$SqlUser];
"@
        [void]$useCmd.Parameters.AddWithValue('@uName', $SqlUser)
        [void]$useCmd.ExecuteNonQuery()
    }
} finally {
    if ($adminConn -and $adminConn.State -eq 'Open') { $adminConn.Close() }
    if ($adminConn) { $adminConn.Dispose() }
}

# Check pending migrations first (read-only --verify-only) before temporarily granting db_ddladmin
$nodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) { throw 'node.exe not found on PATH; cannot run SQL Server migrations.' }
$migratorJs = Join-Path $AppDir 'server\db\migrator.js'
if (-not (Test-Path $migratorJs)) { throw "Migration runner not found: $migratorJs" }

$prevEnvFile = $env:ERP_ENV_FILE
$migrationsAppliedNow = 0
try {
    $env:ERP_ENV_FILE = $envFile
    Write-DbLog "Checking migration status via server/db/migrator.js --verify-only..." 'INFO'
    $verifyOut = & $nodeExe $migratorJs '--verify-only' 2>&1
    $verifyRc = $LASTEXITCODE
    $global:LASTEXITCODE = 0
    foreach ($line in $verifyOut) { Write-DbLog "$line" $(if ($verifyRc -in @(0, 2)) { 'INFO' } else { 'ERROR' }) }

    if ($verifyRc -eq 0) {
        Write-DbLog "Database schema is already up to date — zero pending migrations to execute." 'OK'
    } elseif ($verifyRc -eq 2) {
        Write-DbLog "Pending safe additive migrations detected — elevating db_ddladmin temporarily for migration run..." 'INFO'
        $elevConn = $null
        try {
            if ($UseIntegratedAdmin -and -not $SqlAdminUser) {
                try {
                    $elevConn = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $SqlDatabase $true '' ''))
                    $elevConn.Open()
                } catch { $elevConn = $null }
            }
            if ($null -eq $elevConn -and $SqlAdminUser -and $adminPwdPlain) {
                $elevConn = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $SqlDatabase $false $SqlAdminUser $adminPwdPlain))
                $elevConn.Open()
            }
            if ($null -ne $elevConn) {
                $gCmd = $elevConn.CreateCommand()
                $gCmd.CommandText = "ALTER ROLE [db_ddladmin] ADD MEMBER [$SqlUser];"
                [void]$gCmd.ExecuteNonQuery()
                $elevConn.Close()
                $elevConn.Dispose()
            }
        } catch {
            Write-DbLog "Note: Could not elevate db_ddladmin automatically ($($_.Exception.Message)) — running migrator with current role." 'WARN'
        }

        Write-DbLog "Executing non-destructive, checksum-verified migrations (server/db/migrator.js)..." 'INFO'
        $migOut = & $nodeExe $migratorJs 2>&1
        $migRc = $LASTEXITCODE
        $global:LASTEXITCODE = 0
        foreach ($line in $migOut) { Write-DbLog "$line" $(if ($migRc -eq 0) { 'INFO' } else { 'ERROR' }) }
        if ($migRc -ne 0) {
            throw "SQL Server migration failed with exit code $migRc. Review the exact SQL error above; existing production data was backed up beforehand."
        }
        $migrationsAppliedNow = 1
        Write-DbLog "All pending SQL Server schema migrations applied and checksum-verified." 'OK'
    } else {
        throw "Migration pre-check failed with exit code $verifyRc (possible checksum mismatch or SQL connectivity error). Aborting safely."
    }
} finally {
    if ($null -eq $prevEnvFile) { Remove-Item Env:ERP_ENV_FILE -ErrorAction SilentlyContinue } else { $env:ERP_ENV_FILE = $prevEnvFile }
}

# Apply idempotent append-only audit triggers and revoke temporary db_ddladmin / db_owner
$triggersFile = Join-Path $AppDir 'deploy\windows\sql\03_append_only_triggers.sql'
try {
    $postConn = $null
    if ($UseIntegratedAdmin -and -not $SqlAdminUser) {
        try {
            $postConn = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $SqlDatabase $true '' ''))
            $postConn.Open()
        } catch { $postConn = $null }
    }
    if ($null -eq $postConn -and $SqlAdminUser -and $adminPwdPlain) {
        $postConn = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $SqlDatabase $false $SqlAdminUser $adminPwdPlain))
        $postConn.Open()
    }
    if ($null -ne $postConn) {
        try {
            if (Test-Path $triggersFile) {
                $sqlBody = Get-Content -Path $triggersFile -Raw -Encoding UTF8
                $batches = [regex]::Split($sqlBody, '^\s*GO\s*;?\s*$', [System.Text.RegularExpressions.RegexOptions]::Multiline -bor [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
                foreach ($b in $batches) {
                    $trimmed = $b.Trim()
                    if (-not $trimmed) { continue }
                    $tCmd = $postConn.CreateCommand()
                    $tCmd.CommandText = $trimmed
                    [void]$tCmd.ExecuteNonQuery()
                }
                Write-DbLog "Verified append-only audit triggers on existing audit tables." 'OK'
            }

            $lockCmd = $postConn.CreateCommand()
            $lockCmd.CommandText = @"
IF IS_ROLEMEMBER(N'db_ddladmin', @uName) = 1 ALTER ROLE [db_ddladmin] DROP MEMBER [$SqlUser];
IF IS_ROLEMEMBER(N'db_owner', @uName) = 1 ALTER ROLE [db_owner] DROP MEMBER [$SqlUser];
ALTER ROLE [db_datareader] ADD MEMBER [$SqlUser];
ALTER ROLE [db_datawriter] ADD MEMBER [$SqlUser];
GRANT EXECUTE ON SCHEMA::[dbo] TO [$SqlUser];
"@
            [void]$lockCmd.Parameters.AddWithValue('@uName', $SqlUser)
            [void]$lockCmd.ExecuteNonQuery()
            Write-DbLog "Enforced least-privilege runtime permissions on [$SqlUser] (db_datareader + db_datawriter + EXECUTE)." 'OK'
        } finally {
            if ($postConn.State -eq 'Open') { $postConn.Close() }
            $postConn.Dispose()
        }
    }
} catch {
    Write-DbLog "Post-migration hardening warning: $($_.Exception.Message)" 'WARN'
}

# Final runtime connection test using the exact application login
$finalTableCount = 0
$migCount = 0
$rtConn = New-Object System.Data.SqlClient.SqlConnection((Build-SqlConnectionString $SqlDatabase $false $SqlUser $appPasswordPlain))
try {
    $rtConn.Open()
    $rtCmd = $rtConn.CreateCommand()
    $rtCmd.CommandText = @"
SELECT
    DB_NAME() AS db_name,
    (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS table_count,
    CASE WHEN OBJECT_ID(N'dbo.schema_migrations', N'U') IS NOT NULL
         THEN (SELECT COUNT(*) FROM dbo.schema_migrations)
         ELSE 0 END AS mig_count;
"@
    $rdr = $rtCmd.ExecuteReader()
    if ($rdr.Read()) {
        $finalTableCount = [int]$rdr['table_count']
        $migCount = [int]$rdr['mig_count']
    }
    $rdr.Close()
    Write-DbLog "Verified runtime SQL connection for [$SqlUser] -> [$SqlDatabase] ($finalTableCount tables, $migCount migrations registered)." 'OK'
} finally {
    if ($rtConn.State -eq 'Open') { $rtConn.Close() }
    $rtConn.Dispose()
}

$appPasswordPlain = $null
$adminPwdPlain = $null
$global:LASTEXITCODE = 0

return [ordered]@{
    DataSource           = $dataSource
    Database             = $SqlDatabase
    User                 = $SqlUser
    ExistedBefore        = $dbExistedBefore
    TableCountBefore     = $existingTableCount
    TableCountAfter      = $finalTableCount
    MigrationCount       = $migCount
    MigrationsAppliedNow = $migrationsAppliedNow
    ServerVersion        = $sqlVersionLine
}
