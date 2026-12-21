<#
  ABILITY ERP - Production Database & Uploaded Documents Backup Script (Windows Server 2022)
  Creates a verified timestamped backup folder inside <BackupDir>\<Kind>_<yyyyMMdd_HHmmss>:
    - <DbName>.bak (native SQL Server 2022 COPY_ONLY + CHECKSUM, auto-detects Express Edition
      to omit unsupported COMPRESSION, and verifies via RESTORE VERIFYONLY WITH CHECKSUM)
    - files\ (all uploaded engineering drawings, PDFs, BOQs, PO docs, vendor docs)
    - database\ability_erp_state.json (if present)
    - manifest.json (SHA-256 checksum for every backed-up file)
  NEVER writes or exposes .env secrets into backup archives.
  Retains manual_*, pre_install_*, pre_restore_*, and pre_upgrade_* forever; prunes auto_* older than BACKUP_KEEP days.
#>
[CmdletBinding()]
param(
    [ValidateSet('manual', 'auto', 'pre_install', 'pre_restore', 'pre_upgrade')][string]$Kind = 'manual',
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$BackupDir = '',
    [string]$SqlServer = '',
    [int]$SqlPort = 0,
    [string]$SqlInstance = '',
    [string]$SqlDatabase = '',
    [string]$SqlAdminUser = '',
    [Security.SecureString]$SqlAdminPasswordSecure = $null,
    [string]$LogFile = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data

if (-not $AppDir) { $AppDir = $PSScriptRoot }
$AppDir = [System.IO.Path]::GetFullPath($AppDir)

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

if (-not $DataDir) {
    foreach ($c in @('E:\ABILITY_ERP_DATA', 'D:\ABILITY_ERP_DATA', 'C:\ABILITY_ERP_DATA', (Join-Path $AppDir 'ABILITY_ERP_DATA'))) {
        if (Test-Path (Join-Path $c 'config\.env')) { $DataDir = $c; break }
    }
    if (-not $DataDir) {
        if (Test-Path 'E:\ABILITY_ERP_DATA') { $DataDir = 'E:\ABILITY_ERP_DATA' }
        elseif (Test-Path 'E:\') { $DataDir = 'E:\ABILITY_ERP_DATA' }
        elseif (Test-Path 'D:\') { $DataDir = 'D:\ABILITY_ERP_DATA' }
        else { $DataDir = 'C:\ABILITY_ERP_DATA' }
    }
}
$DataDir = [System.IO.Path]::GetFullPath($DataDir)

$envPath = Join-Path $DataDir 'config\.env'
if (-not (Test-Path $envPath)) { $envPath = Join-Path $AppDir '.env' }
$cfg = Read-DotEnvMap $envPath
if ($cfg['ERP_STORAGE_ROOT'] -and (Test-Path $cfg['ERP_STORAGE_ROOT'])) {
    $DataDir = [System.IO.Path]::GetFullPath($cfg['ERP_STORAGE_ROOT'])
}

$logDir = if ($cfg['LOG_DIR']) { $cfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
$backupRoot = if ($BackupDir) { $BackupDir } elseif ($cfg['BACKUP_DIR']) { $cfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }
$filesDir = Join-Path $DataDir 'files'
$dbDir = Join-Path $DataDir 'database'
New-Item -ItemType Directory -Force -Path $logDir, $backupRoot | Out-Null

$backupLog = if ($LogFile) { $LogFile } else { Join-Path $logDir 'backup.log' }
function Write-BakLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [BACKUP] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    try { Add-Content -Path $backupLog -Value $line -Encoding UTF8 } catch { }
}

$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$backupName = "${Kind}_${stamp}"
$destDir = Join-Path $backupRoot $backupName
New-Item -ItemType Directory -Force -Path $destDir | Out-Null

Write-BakLog "=== Starting $Kind backup: $backupName ===" 'INFO'

$dialect = if ($cfg['DB_DIALECT']) { $cfg['DB_DIALECT'].ToLower() } elseif ($SqlServer -or $SqlDatabase) { 'mssql' } else { 'mssql' }
$dbName = if ($SqlDatabase) { $SqlDatabase } elseif ($cfg['MSSQL_DATABASE']) { $cfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
$bakFile = ''
$sqlEdition = ''
$compressionUsed = $false
$sqlVerified = $false

if ($dialect -eq 'mssql') {
    if ($dbName -notmatch '^[A-Za-z_][A-Za-z0-9_]{0,127}$') { throw "Unsafe SQL database name: $dbName" }
    $resolvedSqlServer = if ($SqlServer) { $SqlServer } elseif ($cfg['MSSQL_SERVER']) { $cfg['MSSQL_SERVER'] } else { '127.0.0.1' }
    $resolvedSqlInst = if ($SqlInstance) { $SqlInstance } elseif ($cfg['MSSQL_INSTANCE']) { $cfg['MSSQL_INSTANCE'] } else { 'MSSQLSERVER' }
    $resolvedSqlPort = if ($SqlPort -gt 0) { $SqlPort } elseif ($cfg['MSSQL_PORT'] -match '^\d+$') { [int]$cfg['MSSQL_PORT'] } else { 1433 }
    $dataSource = if ($resolvedSqlInst -and $resolvedSqlInst.ToUpper() -ne 'MSSQLSERVER' -and $resolvedSqlInst -notmatch '^\d+$') {
        "$resolvedSqlServer\$resolvedSqlInst"
    } else {
        "$resolvedSqlServer,$resolvedSqlPort"
    }
    $bakFile = Join-Path $destDir "${dbName}.bak"

    # Grant SQL Server service account write permission to this timestamped backup directory
    $sqlSvcAccount = if ($resolvedSqlInst -and $resolvedSqlInst.ToUpper() -ne 'MSSQLSERVER') {
        "NT SERVICE\MSSQL`$$resolvedSqlInst"
    } else {
        'NT SERVICE\MSSQLSERVER'
    }
    try {
        & icacls.exe $destDir /grant "${sqlSvcAccount}:(OI)(CI)(M)" "NETWORK SERVICE:(OI)(CI)(M)" 2>&1 | Out-Null
    } catch { }
    $global:LASTEXITCODE = 0

    function Open-BackupSqlConnection([string]$DataSourceStr) {
        $attempts = New-Object System.Collections.Generic.List[hashtable]
        if ($SqlAdminUser -and $null -ne $SqlAdminPasswordSecure) {
            $attempts.Add(@{ Label = "SQL Admin ($SqlAdminUser)"; Integrated = $false; User = $SqlAdminUser; Pass = (ConvertFrom-SecurePlain $SqlAdminPasswordSecure) })
        }
        $attempts.Add(@{ Label = 'Windows Integrated Auth'; Integrated = $true; User = ''; Pass = '' })
        if ($cfg['MSSQL_USER'] -and $cfg['MSSQL_PASSWORD']) {
            $attempts.Add(@{ Label = "Configured SQL Login ($($cfg['MSSQL_USER']))"; Integrated = $false; User = $cfg['MSSQL_USER']; Pass = $cfg['MSSQL_PASSWORD'] })
        }

        $lastErr = ''
        foreach ($att in $attempts) {
            $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
            $b['Data Source'] = $DataSourceStr
            $b['Initial Catalog'] = 'master'
            $b['Encrypt'] = $true
            $b['TrustServerCertificate'] = $true
            $b['Connect Timeout'] = 25
            $b['Application Name'] = 'AbilityERP-Backup'
            if ($att.Integrated) {
                $b['Integrated Security'] = $true
            } else {
                $b['Integrated Security'] = $false
                $b['User ID'] = $att.User
                $b['Password'] = $att.Pass
            }
            $c = New-Object System.Data.SqlClient.SqlConnection($b.ConnectionString)
            try {
                $c.Open()
                return @{ Connection = $c; Mode = $att.Label }
            } catch {
                $lastErr = "$($att.Label): $($_.Exception.Message)"
                try { $c.Dispose() } catch { }
            }
        }
        throw "Could not connect to SQL Server '$DataSourceStr' for backup. Last error: $lastErr"
    }

    $opened = Open-BackupSqlConnection $dataSource
    $conn = $opened.Connection
    Write-BakLog "Connected to SQL Server '$dataSource' via $($opened.Mode)." 'INFO'
    try {
        # Detect SQL Server Edition (EngineEdition 4 = Express Edition, which does NOT support WITH COMPRESSION)
        $edCmd = $conn.CreateCommand()
        $edCmd.CommandText = "SELECT CAST(SERVERPROPERTY('Edition') AS NVARCHAR(128)) AS edition, CAST(SERVERPROPERTY('EngineEdition') AS INT) AS engine_edition, DB_ID(@db) AS db_id, CAST(DATABASEPROPERTYEX(@db, 'Status') AS NVARCHAR(64)) AS db_status;"
        [void]$edCmd.Parameters.AddWithValue('@db', $dbName)
        $rdr = $edCmd.ExecuteReader()
        $engineEdition = 0
        $dbId = $null
        $dbStatus = ''
        if ($rdr.Read()) {
            $sqlEdition = if ($rdr['edition'] -ne [DBNull]::Value) { $rdr['edition'].ToString() } else { '' }
            $engineEdition = if ($rdr['engine_edition'] -ne [DBNull]::Value) { [int]$rdr['engine_edition'] } else { 0 }
            $dbId = $rdr['db_id']
            $dbStatus = if ($rdr['db_status'] -ne [DBNull]::Value) { $rdr['db_status'].ToString() } else { '' }
        }
        $rdr.Close()

        if ($null -eq $dbId -or $dbId -eq [DBNull]::Value) {
            Write-BakLog "Database [$dbName] does not exist yet on '$dataSource' — skipping SQL .bak step." 'WARN'
            $bakFile = ''
        } else {
            if ($dbStatus -and $dbStatus.ToUpper() -ne 'ONLINE') {
                throw "Database [$dbName] is currently '$dbStatus' (expected ONLINE). Aborting backup."
            }
            $isExpress = ($engineEdition -eq 4 -or $sqlEdition -match 'Express')
            $compressionUsed = (-not $isExpress)
            $withOptions = if ($compressionUsed) {
                'COPY_ONLY, COMPRESSION, CHECKSUM, INIT, STATS = 25'
            } else {
                'COPY_ONLY, CHECKSUM, INIT, STATS = 25'
            }
            Write-BakLog "Taking SQL Server backup of [$dbName] ($sqlEdition | Options: $withOptions) -> $bakFile" 'INFO'
            $cmd = $conn.CreateCommand()
            $cmd.CommandTimeout = 0
            $cmd.CommandText = "BACKUP DATABASE [$dbName] TO DISK = @bakPath WITH $withOptions; RESTORE VERIFYONLY FROM DISK = @bakPath WITH CHECKSUM;"
            [void]$cmd.Parameters.AddWithValue('@bakPath', $bakFile)
            [void]$cmd.ExecuteNonQuery()

            if (-not (Test-Path $bakFile) -or ((Get-Item $bakFile).Length -le 0)) {
                throw "Backup file was not created or is empty at $bakFile"
            }
            $sqlVerified = $true
            $bakMb = [Math]::Round(((Get-Item $bakFile).Length / 1MB), 2)
            Write-BakLog "SQL Server backup & RESTORE VERIFYONLY WITH CHECKSUM passed for [$dbName] (${bakMb} MB)." 'OK'
        }
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
        $conn.Dispose()
    }
}

# Copy local JSON state snapshot if present (never copy live .mdf/.ldf files while SQL Server holds them)
$jsonState = Join-Path $dbDir 'ability_erp_state.json'
if (Test-Path $jsonState) {
    $destDb = Join-Path $destDir 'database'
    New-Item -ItemType Directory -Force -Path $destDb | Out-Null
    Copy-Item -Path $jsonState -Destination (Join-Path $destDb 'ability_erp_state.json') -Force
}

# Copy uploaded document tree (drawings, PDFs, BOQs, vendor docs)
if (Test-Path $filesDir) {
    $destFiles = Join-Path $destDir 'files'
    Write-BakLog "Copying uploaded documents ($filesDir -> $destFiles)..." 'INFO'
    New-Item -ItemType Directory -Force -Path $destFiles | Out-Null
    & robocopy.exe $filesDir $destFiles /E /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
    $rc = $LASTEXITCODE
    $global:LASTEXITCODE = 0
    if ($rc -ge 8) {
        throw "robocopy failed copying documents (exit code $rc)."
    }
}

# Compute SHA-256 checksums for every backed-up file
$manifestEntries = New-Object System.Collections.Generic.List[object]
Get-ChildItem -Path $destDir -Recurse -File | ForEach-Object {
    $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash.ToLower()
    $rel = $_.FullName.Substring($destDir.Length + 1).Replace('\', '/')
    $manifestEntries.Add([pscustomobject]@{
        path       = $rel
        size_bytes = $_.Length
        sha256     = $hash
    })
}

$manifest = [pscustomobject]@{
    backup_name      = $backupName
    kind             = $Kind
    dialect          = $dialect
    database         = $dbName
    sql_edition      = $sqlEdition
    compression_used = $compressionUsed
    sql_verified     = $sqlVerified
    created_at_utc   = (Get-Date).ToUniversalTime().ToString('o')
    file_count       = $manifestEntries.Count
    files            = $manifestEntries
}
$manifestPath = Join-Path $destDir 'manifest.json'
$manifest | ConvertTo-Json -Depth 5 | Set-Content -Path $manifestPath -Encoding UTF8
Write-BakLog "Wrote SHA-256 manifest ($($manifestEntries.Count) files hashed) -> $manifestPath" 'OK'

# Enforce retention policy ONLY on scheduled auto_* backups (preserve manual_*, pre_install_*, pre_upgrade_*, pre_restore_*)
if ($Kind -eq 'auto') {
    $keepDays = if ($cfg['BACKUP_KEEP'] -match '^\d+$') { [int]$cfg['BACKUP_KEEP'] } else { 30 }
    $cutoff = (Get-Date).AddDays(-$keepDays)
    Get-ChildItem -Path $backupRoot -Directory | Where-Object {
        $_.Name -like 'auto_*' -and $_.CreationTime -lt $cutoff
    } | ForEach-Object {
        Write-BakLog "Pruning expired automatic backup: $($_.Name)" 'INFO'
        Remove-Item -Path $_.FullName -Recurse -Force
    }
}

$global:LASTEXITCODE = 0
Write-BakLog "=== Backup completed and verified: $destDir ===" 'OK'

return [ordered]@{
    Success         = $true
    BackupName      = $backupName
    BackupDir       = $destDir
    BakFile         = $bakFile
    ManifestPath    = $manifestPath
    FileCount       = $manifestEntries.Count
    SqlEdition      = $sqlEdition
    CompressionUsed = $compressionUsed
    SqlVerified     = $sqlVerified
}
