<#
  Ability ERP - Windows Server 2022 One-Click Production Installer & Operations Manager
  Stack: Node.js 20 LTS (unified server.js on port 3000) + React SPA + Microsoft SQL Server 2022
  Application Folder Default : E:\ABILITY_ERP
  Data Folder Default        : E:\ABILITY_ERP_DATA (completely separate from code)
  Default Server IP          : 172.50.50.250
  Prerequisite Check         : Node.js 20 LTS, Python 3.12, SQL Server 2022 (MSSQLSERVER), .NET 4.x csc.exe

  Actions:
    install           One-click production (or test/dev) install with DB creation, migrations, build, service, backups
    migrate           Safely run pending SQL Server 2022 migrations without dropping/overwriting data
    verify            Run comprehensive diagnostics and generate INSTALLATION_REPORT_*.txt
    start             Start AbilityERP Windows Service (or process in dev mode) and check /api/health
    stop              Graceful stop (marks STOPPED_BY_ADMIN so watchdog leaves it stopped)
    status            Show service, database, health endpoint, and scheduled tasks
    ensure            Watchdog check (restarts AbilityERP service if crashed and not stopped by admin)
    backup            Run Backup-AbilityERP.ps1 (-Kind manual|auto)
    restore           Run Restore-AbilityERP.ps1 (-Name <backup>)
    enable-autostart  Configure firewall (TCP 3000 LocalSubnet) and Task Scheduler Watchdog + NightlyBackup
    disable-autostart Disable autostart and remove firewall/scheduled tasks (data untouched)
    switch-db         Switch between SQL Server 2022 and local JSON store safely (never erases data)
    uninstall         Remove Windows service, scheduled tasks, and firewall rules WITHOUT deleting business data
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('install', 'migrate', 'verify', 'enable-autostart', 'disable-autostart', 'switch-db', 'start', 'stop', 'status', 'ensure', 'backup', 'restore', 'uninstall')]
    [string]$Action,
    [ValidateSet('production', 'test', 'dev')][string]$Mode = 'production',
    [string]$Kind = 'manual',
    [string]$Name = '',
    [string]$AppDir = '',
    [string]$DataDir = '',
    [switch]$NoBrowser,
    [switch]$Unattended,
    [switch]$SkipFrontendBuild,
    [switch]$SkipPythonCheck
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ScriptRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$Root = if ($AppDir) {
    [System.IO.Path]::GetFullPath($AppDir)
} elseif ($Action -eq 'install' -and $Mode -eq 'production' -and (Test-Path 'E:\')) {
    'E:\ABILITY_ERP'
} else {
    $ScriptRoot
}
$DefaultDataRoot = if ($DataDir) {
    [System.IO.Path]::GetFullPath($DataDir)
} elseif (Test-Path 'E:\ABILITY_ERP_DATA') {
    'E:\ABILITY_ERP_DATA'
} elseif ($Mode -eq 'dev') {
    Join-Path $Root 'ABILITY_ERP_DATA'
} elseif (Test-Path 'E:\') {
    if ($Mode -eq 'test') { 'E:\ABILITY_ERP_DATA_TEST' } else { 'E:\ABILITY_ERP_DATA' }
} else {
    Join-Path $Root 'ABILITY_ERP_DATA'
}

$ServiceName = 'AbilityERP'
$TaskPath = '\AbilityERP\'

function Read-DotEnv([string]$Path) {
    $h = @{}
    if (-not (Test-Path $Path)) { return $h }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
        $k, $v = $t.Split('=', 2)
        $v = $v.Trim()
        if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        $h[$k.Trim().TrimStart([char]0xFEFF)] = $v
    }
    return $h
}

function Find-EnvFile {
    $candidates = @(
        (Join-Path $DefaultDataRoot 'config\.env'),
        'E:\ABILITY_ERP_DATA\config\.env',
        'C:\ABILITY_ERP_DATA\config\.env',
        (Join-Path $Root 'ABILITY_ERP_DATA\config\.env'),
        (Join-Path $Root '.env')
    ) | Select-Object -Unique
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    return (Join-Path $DefaultDataRoot 'config\.env')
}

function Get-Cfg {
    $envPath = Find-EnvFile
    $e = Read-DotEnv $envPath
    $storage = if ($e['ERP_STORAGE_ROOT']) { $e['ERP_STORAGE_ROOT'] } elseif ($e['STORAGE_ROOT']) { $e['STORAGE_ROOT'] } else { $DefaultDataRoot }
    $port = if ($e['APP_PORT']) { [int]$e['APP_PORT'] } else { 3000 }
    $addr = if ($e['ERP_SERVER_ADDRESS']) { $e['ERP_SERVER_ADDRESS'] } else { '172.50.50.250' }
    $hostBind = if ($e['HOST']) { $e['HOST'] } else { '0.0.0.0' }
    $healthHost = if ($hostBind -in @('0.0.0.0', '::', '*', '')) { '127.0.0.1' } else { $hostBind }
    return [ordered]@{
        EnvFile         = $envPath
        Env             = $e
        Environment     = if ($e['ERP_ENVIRONMENT']) { $e['ERP_ENVIRONMENT'] } else { 'production' }
        Address         = $addr
        Host            = $hostBind
        Port            = $port
        AllowedNetwork  = if ($e['ERP_ALLOWED_NETWORK']) { $e['ERP_ALLOWED_NETWORK'] } else { 'LocalSubnet' }
        StorageRoot     = $storage
        ConfigDir       = Join-Path $storage 'config'
        LogDir          = if ($e['LOG_DIR']) { $e['LOG_DIR'] } else { Join-Path $storage 'logs' }
        BackupDir       = if ($e['BACKUP_DIR']) { $e['BACKUP_DIR'] } else { Join-Path $storage 'backups' }
        RunDir          = Join-Path $Root 'run'
        DbDialect       = if ($e['DB_DIALECT']) { $e['DB_DIALECT'].ToLower() } else { 'json' }
        MssqlServer     = if ($e['MSSQL_SERVER']) { $e['MSSQL_SERVER'] } else { '127.0.0.1' }
        MssqlPort       = if ($e['MSSQL_PORT']) { [int]$e['MSSQL_PORT'] } else { 1433 }
        MssqlInstance   = if ($e['MSSQL_INSTANCE']) { $e['MSSQL_INSTANCE'] } else { 'MSSQLSERVER' }
        MssqlDatabase   = if ($e['MSSQL_DATABASE']) { $e['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
        MssqlUser       = if ($e['MSSQL_USER']) { $e['MSSQL_USER'] } else { 'ability_erp_app' }
        MssqlPassword   = if ($e['MSSQL_PASSWORD']) { $e['MSSQL_PASSWORD'] } else { '' }
        MssqlEncrypt    = if ($e['MSSQL_ENCRYPT']) { $e['MSSQL_ENCRYPT'] } else { 'true' }
        MssqlTrustCert  = if ($e['MSSQL_TRUST_SERVER_CERT']) { $e['MSSQL_TRUST_SERVER_CERT'] } else { 'true' }
        HealthUrl       = "http://$($healthHost):$port/api/health"
        ErpUrl          = "http://$($addr):$port"
    }
}

$script:LogFile = $null
function Init-Log([string]$FileName) {
    $cfg = Get-Cfg
    New-Item -ItemType Directory -Force -Path $cfg.LogDir, $cfg.RunDir | Out-Null
    $script:LogFile = Join-Path $cfg.LogDir $FileName
}

function Write-Log([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($script:LogFile) {
        try { Add-Content -Path $script:LogFile -Value $line -Encoding UTF8 } catch { }
    }
}

function Fail([string]$Msg) {
    Write-Log $Msg 'ERROR'
    if ($script:LogFile) { Write-Host "See full log: $script:LogFile" -ForegroundColor Yellow }
    exit 1
}

function Test-Admin {
    $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Invoke-Logged([string]$Exe, [string[]]$ArgList) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        & $Exe @ArgList 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $script:LogFile -Append | Out-Null
        return $LASTEXITCODE
    } finally { $ErrorActionPreference = $old }
}

function Invoke-Capture([string]$Exe, [string[]]$ArgList) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        $o = & $Exe @ArgList 2>&1 | ForEach-Object { "$_" }
        return [pscustomobject]@{ Code = $LASTEXITCODE; Out = ($o -join "`n") }
    } finally { $ErrorActionPreference = $old }
}

function ConvertTo-Win32Arg([string]$Arg) {
    if ($null -eq $Arg) { return '""' }
    if ($Arg.Length -gt 0 -and $Arg -notmatch '[\s"]') { return $Arg }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    $backslashes = 0
    foreach ($ch in $Arg.ToCharArray()) {
        if ($ch -eq '\') {
            $backslashes++
        } elseif ($ch -eq '"') {
            if ($backslashes -gt 0) { [void]$sb.Append(('\' * ($backslashes * 2))); $backslashes = 0 }
            [void]$sb.Append('\"')
        } else {
            if ($backslashes -gt 0) { [void]$sb.Append(('\' * $backslashes)); $backslashes = 0 }
            [void]$sb.Append($ch)
        }
    }
    if ($backslashes -gt 0) { [void]$sb.Append(('\' * ($backslashes * 2))) }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function Invoke-Sc {
    param(
        [Parameter(Mandatory = $true)][string[]]$ArgTokens,
        [int[]]$AllowExitCodes = @(0),
        [switch]$IgnoreError
    )
    $scExe = Join-Path $env:SystemRoot 'System32\sc.exe'
    if (-not (Test-Path $scExe)) { $scExe = 'sc.exe' }
    $rawArgs = ($ArgTokens | ForEach-Object { ConvertTo-Win32Arg $_ }) -join ' '

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $scExe
    $psi.Arguments = $rawArgs
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()
    $stdErrTask = $proc.StandardError.ReadToEndAsync()
    $stdOut = $proc.StandardOutput.ReadToEnd()
    $proc.WaitForExit()
    $stdErr = $stdErrTask.Result
    $code = $proc.ExitCode
    $proc.Dispose()

    $combined = ((@($stdOut, $stdErr) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }) -join "`n").Trim()
    if ($combined -and $script:LogFile) {
        try { Add-Content -Path $script:LogFile -Value ("sc.exe $($ArgTokens[0]) [exit=$code]:`n$combined") -Encoding UTF8 } catch { }
    }
    if (-not ($AllowExitCodes -contains $code) -and -not $IgnoreError) {
        $detail = if ($combined) { $combined } else { "sc.exe returned exit code $code with no output" }
        Fail "sc.exe $($ArgTokens[0]) failed for service '$ServiceName' (exit code $code): $detail"
    }
    return [pscustomobject]@{ Code = $code; Out = $combined; RawArgs = $rawArgs }
}

function New-StrongSecret([int]$Length = 36) {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $chunks = New-Object System.Collections.Generic.List[string]
        while (($chunks -join '').Length -lt ($Length + 8)) {
            $b = New-Object byte[] 32
            $rng.GetBytes($b)
            $chunks.Add(([Convert]::ToBase64String($b) -replace '[+/=]', ''))
        }
        $raw = ($chunks -join '')
        $midLen = [Math]::Max(8, $Length - 5)
        return 'Ab@' + $raw.Substring(0, $midLen) + '9x'
    } finally {
        $rng.Dispose()
    }
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
    $dir = Split-Path $Path -Parent
    if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Test-Url([string]$Url, [int]$TimeoutSec = 5) {
    try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSec
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

function Wait-Health([string]$Url, [int]$Seconds = 90) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Url $Url 4) { return $true }
        Start-Sleep -Seconds 2
    }
    return $false
}

function Assert-Prerequisites {
    Write-Log 'Checking software prerequisites ...'
    $os = Get-CimInstance Win32_OperatingSystem
    Write-Log "OS: $($os.Caption) ($($os.OSArchitecture))" 'OK'

    # 1. Node.js 20 LTS
    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        Fail 'Node.js 20 LTS (x64) is required. Install from https://nodejs.org/dist/latest-v20.x/ and re-run.'
    }
    $nv = (& $nodeCmd.Source -v).Trim()
    $nmaj = [int]($nv.TrimStart('v').Split('.')[0])
    if ($nmaj -lt 20) { Fail "Node.js $nv is too old. Node.js 20+ is required." }
    Write-Log "Node.js $nv found ($($nodeCmd.Source))" 'OK'

    $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCmd) { Fail 'npm.cmd not found on PATH.' }

    # 2. Python 3.12 check
    $pyFound = $null
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        $r = Invoke-Capture 'py.exe' @('-3.12', '--version')
        if ($r.Code -eq 0 -and $r.Out -match '3\.12\.') { $pyFound = $r.Out.Trim() }
    }
    if (-not $pyFound -and (Get-Command python.exe -ErrorAction SilentlyContinue)) {
        $r = Invoke-Capture 'python.exe' @('--version')
        if ($r.Code -eq 0 -and $r.Out -match '3\.12\.') { $pyFound = $r.Out.Trim() }
    }
    if (-not $pyFound) {
        if ($SkipPythonCheck -or $Mode -eq 'dev') {
            Write-Log 'Python 3.12 not detected on PATH (bypassed via flag/dev mode).' 'WARN'
        } else {
            Fail 'Python 3.12 (x64) is required per prerequisite policy. Install Python 3.12 with "Add to PATH" enabled, then re-run.'
        }
    } else {
        Write-Log "Python 3.12 verified: $pyFound" 'OK'
    }

    # 3. .NET Framework csc.exe for native Windows Service compilation
    $csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if ($Mode -eq 'production' -and -not (Test-Path $csc)) {
        Fail ".NET Framework 4.x compiler not found at $csc (required to build Windows service)."
    }

    return [pscustomobject]@{ Node = $nodeCmd.Source; Npm = $npmCmd.Source; Python = $pyFound; Csc = $csc }
}

function Ensure-SqlServerReady($cfg) {
    $svcName = if ($cfg.MssqlInstance -and $cfg.MssqlInstance -ne 'MSSQLSERVER') { "MSSQL`$$($cfg.MssqlInstance)" } else { 'MSSQLSERVER' }
    if ($cfg.MssqlServer -in @('127.0.0.1', 'localhost', '.', '(local)', $env:COMPUTERNAME, '172.50.50.250')) {
        $svc = Get-Service -Name $svcName -ErrorAction SilentlyContinue
        if (-not $svc) {
            Fail "SQL Server 2022 service '$svcName' is not installed on this server."
        }
        if ($svc.Status -ne 'Running') {
            Write-Log "Starting SQL Server service '$svcName' ..." 'WARN'
            Start-Service -Name $svcName
            $svc.WaitForStatus('Running', (New-TimeSpan -Seconds 30))
        }
        Write-Log "SQL Server service '$svcName' is Running" 'OK'

        # Ensure Mixed Mode Authentication & TCP/IP loopback 1433 for SQL Server 2022 default instance
        $instReg = Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server' -ErrorAction SilentlyContinue |
            Where-Object { $_.PSChildName -like 'MSSQL16.*' -or $_.PSChildName -like 'MSSQL15.*' } |
            Select-Object -First 1
        if ($instReg) {
            $mssqlPath = Join-Path $instReg.PSPath 'MSSQLServer'
            $loginMode = (Get-ItemProperty -Path $mssqlPath -Name 'LoginMode' -ErrorAction SilentlyContinue).LoginMode
            $tcpPath = Join-Path $mssqlPath 'SuperSocketNetLib\Tcp'
            $tcpEnabled = (Get-ItemProperty -Path $tcpPath -Name 'Enabled' -ErrorAction SilentlyContinue).Enabled
            $ipAllPath = Join-Path $tcpPath 'IPAll'
            $tcpPort = (Get-ItemProperty -Path $ipAllPath -Name 'TcpPort' -ErrorAction SilentlyContinue).TcpPort

            $needsRestart = $false
            if ($loginMode -ne 2) {
                Write-Log 'Enabling SQL Server Mixed Mode Authentication (LoginMode=2) for least-privilege SQL auth ...' 'WARN'
                Set-ItemProperty -Path $mssqlPath -Name 'LoginMode' -Value 2
                $needsRestart = $true
            }
            if ($tcpEnabled -ne 1) {
                Write-Log 'Enabling TCP/IP protocol on SQL Server instance ...' 'WARN'
                Set-ItemProperty -Path $tcpPath -Name 'Enabled' -Value 1
                $needsRestart = $true
            }
            if ([string]::IsNullOrWhiteSpace($tcpPort)) {
                Write-Log 'Configuring static TCP port 1433 on SQL Server IPAll ...' 'WARN'
                Set-ItemProperty -Path $ipAllPath -Name 'TcpPort' -Value '1433'
                Set-ItemProperty -Path $ipAllPath -Name 'TcpDynamicPorts' -Value ''
                $needsRestart = $true
            }
            if ($needsRestart) {
                Write-Log "Restarting $svcName to apply SQL Server network/auth settings ..." 'WARN'
                Restart-Service -Name $svcName -Force
                Start-Sleep -Seconds 3
            }
        }
    }

    Add-Type -AssemblyName System.Data
    $dataSource = if ($cfg.MssqlInstance -and $cfg.MssqlInstance -ne 'MSSQLSERVER') { "$($cfg.MssqlServer)\$($cfg.MssqlInstance)" } else { "$($cfg.MssqlServer),$($cfg.MssqlPort)" }
    $connStr = "Server=$dataSource;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Connection Timeout=15;"
    $conn = New-Object System.Data.SqlClient.SqlConnection($connStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandText = "SELECT @@VERSION AS ver, CAST(SERVERPROPERTY('ProductMajorVersion') AS INT) AS maj;"
        $rd = $cmd.ExecuteReader()
        if ($rd.Read()) {
            $verLine = ($rd['ver'].ToString() -split "`n")[0].Trim()
            $maj = [int]$rd['maj']
            Write-Log "SQL Server accessible: $verLine" 'OK'
            if ($maj -lt 16) { Write-Log "Expected SQL Server 2022 (major 16), detected major version $maj." 'WARN' }
        }
        $rd.Close()
    } catch {
        Fail "Unable to connect to SQL Server at '$dataSource' with Windows Integrated Auth: $($_.Exception.Message)"
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
    }
    return $dataSource
}

function Provision-SqlDatabaseAndUser($cfg, [string]$AppPassword) {
    $dbName = $cfg.MssqlDatabase
    $loginName = $cfg.MssqlUser
    if ($dbName -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { Fail "Invalid SQL database name: $dbName" }
    if ($loginName -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { Fail "Invalid SQL login name: $loginName" }

    Add-Type -AssemblyName System.Data
    $dataSource = if ($cfg.MssqlInstance -and $cfg.MssqlInstance -ne 'MSSQLSERVER') { "$($cfg.MssqlServer)\$($cfg.MssqlInstance)" } else { "$($cfg.MssqlServer),$($cfg.MssqlPort)" }
    $connStr = "Server=$dataSource;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Connection Timeout=15;"
    $conn = New-Object System.Data.SqlClient.SqlConnection($connStr)
    try {
        $conn.Open()
        # 1. Create database ONLY if it does not exist (NEVER drop or overwrite existing DB!)
        $c1 = $conn.CreateCommand()
        $c1.CommandText = "SELECT DB_ID(@db)"
        [void]$c1.Parameters.AddWithValue('@db', $dbName)
        $existingId = $c1.ExecuteScalar()
        if ($existingId -is [DBNull] -or $null -eq $existingId) {
            Write-Log "Creating SQL Server database [$dbName] ..."
            $cCreate = $conn.CreateCommand()
            $cCreate.CommandText = "CREATE DATABASE [$dbName] COLLATE Latin1_General_CI_AS;"
            [void]$cCreate.ExecuteNonQuery()
            Write-Log "Created SQL Server database [$dbName]" 'OK'
        } else {
            Write-Log "Database [$dbName] already exists - preserving all existing tables and business data." 'OK'
        }

        # 2. Create or preserve least-privilege SQL login
        $c2 = $conn.CreateCommand()
        $c2.CommandText = "SELECT SUSER_ID(@login)"
        [void]$c2.Parameters.AddWithValue('@login', $loginName)
        $loginId = $c2.ExecuteScalar()
        if ($loginId -is [DBNull] -or $null -eq $loginId) {
            if (-not $AppPassword) { Fail "SQL password required to create login [$loginName]." }
            Write-Log "Creating least-privilege SQL Server login [$loginName] ..."
            $cLogin = $conn.CreateCommand()
            # Parameterize password literal safely inside dynamic CREATE LOGIN via QUOTENAME(..., '''')
            $cLogin.CommandText = "DECLARE @sql NVARCHAR(MAX) = N'CREATE LOGIN ' + QUOTENAME(@ln) + N' WITH PASSWORD = ' + QUOTENAME(@pw, '''') + N', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = ' + QUOTENAME(@db) + N';'; EXEC(@sql);"
            [void]$cLogin.Parameters.AddWithValue('@ln', $loginName)
            [void]$cLogin.Parameters.AddWithValue('@pw', $AppPassword)
            [void]$cLogin.Parameters.AddWithValue('@db', $dbName)
            [void]$cLogin.ExecuteNonQuery()
            Write-Log "Created SQL login [$loginName]" 'OK'
        } else {
            # Verify existing SQL login matches config\.env MSSQL_PASSWORD; sync safely if out-of-sync (e.g. .env regenerated)
            $testAppConnStr = "Server=$dataSource;Database=master;User Id=$loginName;Password=$AppPassword;Encrypt=True;TrustServerCertificate=True;Connection Timeout=10;"
            $testAppConn = New-Object System.Data.SqlClient.SqlConnection($testAppConnStr)
            $pwValid = $false
            try {
                $testAppConn.Open()
                $pwValid = $true
            } catch {
                $pwValid = $false
            } finally {
                if ($testAppConn.State -eq 'Open') { $testAppConn.Close() }
                $testAppConn.Dispose()
            }
            if ($pwValid) {
                Write-Log "SQL login [$loginName] already exists and matches config\.env." 'OK'
            } elseif ($AppPassword) {
                Write-Log "SQL login [$loginName] password differed from config\.env - synchronizing ..." 'WARN'
                $cAlter = $conn.CreateCommand()
                $cAlter.CommandText = "DECLARE @sql NVARCHAR(MAX) = N'ALTER LOGIN ' + QUOTENAME(@ln) + N' WITH PASSWORD = ' + QUOTENAME(@pw, '''') + N', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = ' + QUOTENAME(@db) + N';'; EXEC(@sql);"
                [void]$cAlter.Parameters.AddWithValue('@ln', $loginName)
                [void]$cAlter.Parameters.AddWithValue('@pw', $AppPassword)
                [void]$cAlter.Parameters.AddWithValue('@db', $dbName)
                [void]$cAlter.ExecuteNonQuery()
                Write-Log "Synchronized SQL login [$loginName] password with config\.env" 'OK'
            }
        }

        # 3. Map user in ABILITY_ERP with least privilege ONLY (db_datareader + db_datawriter + EXECUTE)
        $cRole = $conn.CreateCommand()
        $cRole.CommandText = @"
USE [$dbName];
IF USER_ID(@ln) IS NULL
BEGIN
    DECLARE @cu NVARCHAR(MAX) = N'CREATE USER ' + QUOTENAME(@ln) + N' FOR LOGIN ' + QUOTENAME(@ln) + N';';
    EXEC(@cu);
END
DECLARE @r1 NVARCHAR(MAX) = N'ALTER ROLE [db_datareader] ADD MEMBER ' + QUOTENAME(@ln) + N';';
DECLARE @r2 NVARCHAR(MAX) = N'ALTER ROLE [db_datawriter] ADD MEMBER ' + QUOTENAME(@ln) + N';';
DECLARE @r3 NVARCHAR(MAX) = N'GRANT EXECUTE ON SCHEMA::[dbo] TO ' + QUOTENAME(@ln) + N';';
EXEC(@r1); EXEC(@r2); EXEC(@r3);
IF IS_ROLEMEMBER(N'db_owner', @ln) = 1
BEGIN
    DECLARE @d1 NVARCHAR(MAX) = N'ALTER ROLE [db_owner] DROP MEMBER ' + QUOTENAME(@ln) + N';';
    EXEC(@d1);
END
IF IS_ROLEMEMBER(N'db_ddladmin', @ln) = 1
BEGIN
    DECLARE @d2 NVARCHAR(MAX) = N'ALTER ROLE [db_ddladmin] DROP MEMBER ' + QUOTENAME(@ln) + N';';
    EXEC(@d2);
END
"@
        [void]$cRole.Parameters.AddWithValue('@ln', $loginName)
        [void]$cRole.ExecuteNonQuery()
        Write-Log "Verified least-privilege roles (db_datareader, db_datawriter, EXECUTE) for [$loginName] on [$dbName]." 'OK'
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
    }
}

function Test-SqlAppLoginConnection($cfg) {
    $dataSource = if ($cfg.MssqlInstance -and $cfg.MssqlInstance -ne 'MSSQLSERVER') { "$($cfg.MssqlServer)\$($cfg.MssqlInstance)" } else { "$($cfg.MssqlServer),$($cfg.MssqlPort)" }
    $enc = if ($cfg.MssqlEncrypt -eq 'false') { 'False' } else { 'True' }
    $trust = if ($cfg.MssqlTrustCert -eq 'false') { 'False' } else { 'True' }
    $appConnStr = "Server=$dataSource;Database=$($cfg.MssqlDatabase);User Id=$($cfg.MssqlUser);Password=$($cfg.MssqlPassword);Encrypt=$enc;TrustServerCertificate=$trust;Connection Timeout=15;"
    $appConn = New-Object System.Data.SqlClient.SqlConnection($appConnStr)
    try {
        $appConn.Open()
        $cmd = $appConn.CreateCommand()
        $cmd.CommandText = "SELECT COUNT(*) FROM dbo.schema_migrations;"
        $cnt = [int]$cmd.ExecuteScalar()
        Write-Log "Verified runtime SQL login [$($cfg.MssqlUser)] on [$($cfg.MssqlDatabase)] (Encrypt=$enc, Migrations=$cnt)." 'OK'
    } catch {
        Fail "Runtime SQL authentication failed for [$($cfg.MssqlUser)] on [$dataSource/$($cfg.MssqlDatabase)]: $($_.Exception.Message)"
    } finally {
        if ($appConn.State -eq 'Open') { $appConn.Close() }
        $appConn.Dispose()
    }
}

function Invoke-MigrationsWithPrivilegedAuth($cfg) {
    Write-Log 'Applying version-controlled SQL Server 2022 migrations (non-destructive) ...'
    Add-Type -AssemblyName System.Data
    $dataSource = if ($cfg.MssqlInstance -and $cfg.MssqlInstance -ne 'MSSQLSERVER') { "$($cfg.MssqlServer)\$($cfg.MssqlInstance)" } else { "$($cfg.MssqlServer),$($cfg.MssqlPort)" }
    $connStr = "Server=$dataSource;Database=$($cfg.MssqlDatabase);Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Connection Timeout=30;"
    $migDir = Join-Path $Root 'server\db\migrations'
    $files = Get-ChildItem -Path $migDir -Filter '*.sql' | Where-Object { $_.Name -match '^\d+_.+\.sql$' } | Sort-Object Name

    $conn = New-Object System.Data.SqlClient.SqlConnection($connStr)
    try {
        $conn.Open()
        # Ensure schema_migrations exists first
        $ensureCmd = $conn.CreateCommand()
        $ensureCmd.CommandText = @"
IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.schema_migrations (
        id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        version NVARCHAR(32) NOT NULL UNIQUE,
        name NVARCHAR(200) NOT NULL,
        checksum NVARCHAR(64) NOT NULL,
        applied_at DATETIME2 NOT NULL CONSTRAINT DF_schema_migrations_applied_at DEFAULT SYSUTCDATETIME()
    );
END
"@
        [void]$ensureCmd.ExecuteNonQuery()

        foreach ($f in $files) {
            $sqlText = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8)
            if ($sqlText -match '(?i)\b(DROP\s+DATABASE|DROP\s+TABLE|TRUNCATE\s+TABLE)\b') {
                Fail "Refusing unsafe destructive DDL in migration file $($f.Name)"
            }
            $ver = $f.Name.Split('_')[0]
            $sha = ([BitConverter]::ToString(([System.Security.Cryptography.SHA256]::Create()).ComputeHash([System.Text.Encoding]::UTF8.GetBytes($sqlText))).Replace('-', '')).ToLower()

            $chk = $conn.CreateCommand()
            $chk.CommandText = "SELECT checksum FROM dbo.schema_migrations WHERE version = @v"
            [void]$chk.Parameters.AddWithValue('@v', $ver)
            $prevSha = $chk.ExecuteScalar()
            if ($null -ne $prevSha -and -not ($prevSha -is [DBNull])) {
                if ($prevSha.ToString() -ne $sha) {
                    Fail "Migration checksum mismatch for $($f.Name). Add a new numbered migration instead of editing applied ones."
                }
                Write-Log "Migration $($f.Name): already applied (skipped safely)"
                continue
            }

            $batches = $sqlText -split '(?im)^\s*GO\s*;?\s*$'
            foreach ($b in $batches) {
                $trim = $b.Trim()
                if (-not $trim) { continue }
                $cmd = $conn.CreateCommand()
                $cmd.CommandTimeout = 120
                $cmd.CommandText = $trim
                [void]$cmd.ExecuteNonQuery()
            }

            $ins = $conn.CreateCommand()
            $ins.CommandText = "IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version = @v) INSERT INTO dbo.schema_migrations (version, name, checksum) VALUES (@v, @n, @c);"
            [void]$ins.Parameters.AddWithValue('@v', $ver)
            [void]$ins.Parameters.AddWithValue('@n', $f.Name)
            [void]$ins.Parameters.AddWithValue('@c', $sha)
            [void]$ins.ExecuteNonQuery()
            Write-Log "Applied migration $($f.Name)" 'OK'
        }
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
    }
}

function Initialize-EnvConfig($rt) {
    $envPath = Find-EnvFile
    if (Test-Path $envPath) {
        Write-Log "Configuration file already exists at $envPath - preserving secrets & settings." 'OK'
        return (Get-Cfg)
    }

    if ($Mode -eq 'dev') {
        $storage = Join-Path $Root 'ABILITY_ERP_DATA'
        $targetEnv = Join-Path $storage 'config\.env'
        $tpl = Get-Content (Join-Path $Root 'deploy\windows\env_templates\backend.env.development.template') -Raw
        $tpl = $tpl.Replace('{{STORAGE_ROOT}}', $storage).Replace('{{JWT_SECRET}}', (New-StrongSecret)).Replace('{{VENDOR_DATA_KEY}}', (New-StrongSecret)).Replace('{{CRON_SECRET}}', (New-StrongSecret))
        Write-Utf8NoBom $targetEnv $tpl
        Write-Log "Created development config at $targetEnv" 'OK'
        return (Get-Cfg)
    }

    $addr = '172.50.50.250'
    $hostBind = '0.0.0.0'
    $storage = $DefaultDataRoot
    $sqlServer = '127.0.0.1'
    $sqlDb = 'ABILITY_ERP'
    $sqlUser = 'ability_erp_app'
    $sqlEncrypt = 'true'
    $trustCert = 'true'
    $adminPw = ''

    if (-not $Unattended) {
        Write-Host ''
        Write-Host 'Ability ERP Production Configuration (press Enter to accept [default]):' -ForegroundColor Cyan
        $inAddr = Read-Host "Server IP / Hostname [$addr]"; if ($inAddr) { $addr = $inAddr.Trim() }
        $inStore = Read-Host "Data folder for documents, DB backups & logs [$storage]"; if ($inStore) { $storage = $inStore.Trim().TrimEnd('\') }
        $inSql = Read-Host "SQL Server 2022 Host [$sqlServer]"; if ($inSql) { $sqlServer = $inSql.Trim() }
        $inDb = Read-Host "SQL Server Database [$sqlDb]"; if ($inDb) { $sqlDb = $inDb.Trim() }
        $inTrust = Read-Host 'Trust self-signed SQL Server TLS certificate? (Y/n) [Y]'; if ($inTrust -match '^[nN]') { $trustCert = 'false' }
        $secAdmin = Read-Host 'Initial password for ERP "admin" user (blank = generate random 16-char password)' -AsSecureString
        $adminPw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secAdmin))
    }
    if (-not $adminPw) { $adminPw = New-StrongSecret 16 }

    $sqlAppPass = New-StrongSecret 32
    $targetEnv = Join-Path $storage 'config\.env'
    $tpl = Get-Content (Join-Path $Root 'deploy\windows\env_templates\backend.env.production.template') -Raw
    $tpl = $tpl.Replace('{{SERVER_ADDRESS}}', $addr)
    $tpl = $tpl.Replace('{{HOST}}', $hostBind)
    $tpl = $tpl.Replace('{{ALLOWED_NETWORK}}', 'LocalSubnet')
    $tpl = $tpl.Replace('{{STORAGE_ROOT}}', $storage)
    $tpl = $tpl.Replace('{{MSSQL_SERVER}}', $sqlServer)
    $tpl = $tpl.Replace('{{MSSQL_PORT}}', '1433')
    $tpl = $tpl.Replace('{{MSSQL_INSTANCE}}', 'MSSQLSERVER')
    $tpl = $tpl.Replace('{{MSSQL_DATABASE}}', $sqlDb)
    $tpl = $tpl.Replace('{{MSSQL_USER}}', $sqlUser)
    $tpl = $tpl.Replace('{{MSSQL_PASSWORD}}', $sqlAppPass)
    $tpl = $tpl.Replace('{{MSSQL_ENCRYPT}}', $sqlEncrypt)
    $tpl = $tpl.Replace('{{MSSQL_TRUST_CERT}}', $trustCert)
    $tpl = $tpl.Replace('{{JWT_SECRET}}', (New-StrongSecret 48))
    $tpl = $tpl.Replace('{{VENDOR_DATA_KEY}}', (New-StrongSecret 48))
    $tpl = $tpl.Replace('{{CRON_SECRET}}', (New-StrongSecret 32))
    $tpl = $tpl.Replace('{{ADMIN_PASSWORD}}', $adminPw)

    New-Item -ItemType Directory -Force -Path (Join-Path $storage 'config'), (Join-Path $storage 'logs'), (Join-Path $storage 'files'), (Join-Path $storage 'backups'), (Join-Path $storage 'database') | Out-Null
    Write-Utf8NoBom $targetEnv $tpl
    & icacls.exe $targetEnv /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null
    Write-Utf8NoBom (Join-Path $storage 'logs\INITIAL_ADMIN_PASSWORD.txt') "Username: admin`r`nTemporary Password: $adminPw`r`nDelete this file immediately after first login and password change."
    & icacls.exe (Join-Path $storage 'logs\INITIAL_ADMIN_PASSWORD.txt') /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null

    Write-Log "Created secure configuration at $targetEnv (ACL: Administrators & SYSTEM; service Read ACL applied during service setup)" 'OK'
    return (Get-Cfg)
}

function Build-And-Install-Dependencies($rt) {
    Push-Location $Root
    try {
        Write-Log 'Installing backend Node.js dependencies ...'
        $rc = Invoke-Logged $rt.Npm @('ci', '--omit=dev', '--no-audit', '--no-fund')
        if ($rc -ne 0) {
            Write-Log 'npm ci fell back to npm install --omit=dev ...' 'WARN'
            $rc = Invoke-Logged $rt.Npm @('install', '--omit=dev', '--no-audit', '--no-fund')
        }
        if ($rc -ne 0) { Fail 'Backend npm dependency installation failed.' }
        Write-Log 'Backend dependencies ready' 'OK'

        if (-not $SkipFrontendBuild) {
            Push-Location (Join-Path $Root 'frontend')
            try {
                Write-Log 'Installing frontend dependencies (legacy-peer-deps per package.json) ...'
                $frc = Invoke-Logged $rt.Npm @('ci', '--legacy-peer-deps', '--no-audit', '--no-fund')
                if ($frc -ne 0) {
                    $frc = Invoke-Logged $rt.Npm @('install', '--include=dev', '--legacy-peer-deps', '--no-audit', '--no-fund')
                }
                if ($frc -ne 0) { Fail 'Frontend npm dependency installation failed.' }
                Write-Log 'Building production React bundle ...'
                $env:REACT_APP_BACKEND_URL = ''
                $env:REACT_APP_VERSION = '1.1.0'
                $env:GENERATE_SOURCEMAP = 'false'
                $env:CI = 'false'
                $brc = Invoke-Logged $rt.Npm @('run', 'build')
                if ($brc -ne 0 -or -not (Test-Path (Join-Path $Root 'frontend\build\index.html'))) {
                    Fail 'Frontend build failed (frontend\build\index.html missing).'
                }
                Write-Log 'Frontend production build completed' 'OK'
            } finally { Pop-Location }
        }
    } finally { Pop-Location }
}

function Set-ServicePermissions($cfg, [string]$SvcAccount = "NT SERVICE\$ServiceName") {
    $appClean = if ($Root.Length -gt 3) { $Root.TrimEnd('\') } else { $Root }
    $dataClean = if ($cfg.StorageRoot.Length -gt 3) { $cfg.StorageRoot.TrimEnd('\') } else { $cfg.StorageRoot }

    New-Item -ItemType Directory -Force -Path $cfg.ConfigDir, $cfg.LogDir, (Join-Path $dataClean 'files'), (Join-Path $dataClean 'database'), $cfg.BackupDir | Out-Null

    $aclSteps = @(
        @($appClean, '/grant', "${SvcAccount}:(OI)(CI)RX"),
        @($dataClean, '/grant', "${SvcAccount}:RX"),
        @($cfg.ConfigDir, '/grant', "${SvcAccount}:RX"),
        @($cfg.LogDir, '/grant', "${SvcAccount}:(OI)(CI)M"),
        @((Join-Path $dataClean 'files'), '/grant', "${SvcAccount}:(OI)(CI)M"),
        @((Join-Path $dataClean 'database'), '/grant', "${SvcAccount}:(OI)(CI)M"),
        @($cfg.BackupDir, '/grant', "${SvcAccount}:(OI)(CI)M")
    )
    foreach ($step in $aclSteps) {
        $target = $step[0]
        $res = Invoke-Capture 'icacls.exe' $step
        if ($res.Code -ne 0) {
            Fail "Failed applying NTFS permissions for $SvcAccount on ${target}: $($res.Out)"
        }
    }

    if (Test-Path $cfg.EnvFile) {
        $envAcl = Invoke-Capture 'icacls.exe' @($cfg.EnvFile, '/inheritance:r', '/grant:r', 'Administrators:F', 'SYSTEM:F', "${SvcAccount}:R")
        if ($envAcl.Code -ne 0) {
            Fail "Failed applying Read-only ACL for $SvcAccount on $($cfg.EnvFile): $($envAcl.Out)"
        }
    }

    $initPwPath = Join-Path $cfg.LogDir 'INITIAL_ADMIN_PASSWORD.txt'
    if (Test-Path $initPwPath) {
        [void](Invoke-Capture 'icacls.exe' @($initPwPath, '/inheritance:r', '/grant:r', 'Administrators:F', 'SYSTEM:F'))
    }
    Write-Log "Applied least-privilege NTFS ACLs for '$SvcAccount' (App=RX, .env=R, Data/Logs=M)" 'OK'
}

function Install-WindowsService($rt, $cfg) {
    $svcCs = Join-Path $Root 'deploy\windows\service\AbilityERPService.cs'
    $svcExe = Join-Path $Root 'run\AbilityERPService.exe'
    New-Item -ItemType Directory -Force -Path (Join-Path $Root 'run') | Out-Null

    $q = Invoke-Sc @('query', $ServiceName) -AllowExitCodes @(0, 1060)
    if ($q.Code -eq 0) {
        if ($q.Out -match 'DELETE_PENDING') {
            Write-Log "Service '$ServiceName' is pending deletion; waiting up to 15s for SCM cleanup ..." 'WARN'
            for ($w = 0; $w -lt 15; $w++) {
                Start-Sleep -Seconds 1
                $q = Invoke-Sc @('query', $ServiceName) -AllowExitCodes @(0, 1060)
                if ($q.Code -eq 1060) { break }
            }
        }
        $existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
        if ($existing -and $existing.Status -ne 'Stopped') {
            Write-Log "Stopping existing $ServiceName Windows Service for safe update ..."
            Stop-Service -Name $ServiceName -Force
            $existing.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30))
        }
    }

    Write-Log 'Compiling native Windows Service wrapper (AbilityERPService.exe) ...'
    $crc = Invoke-Logged $rt.Csc @('/nologo', '/target:exe', '/optimize+', "/out:$svcExe", '/r:System.ServiceProcess.dll', $svcCs)
    if ($crc -ne 0 -or -not (Test-Path $svcExe)) { Fail 'Failed compiling AbilityERPService.exe.' }

    $appClean = if ($Root.Length -gt 3) { $Root.TrimEnd('\') } else { $Root }
    $dataClean = if ($cfg.StorageRoot.Length -gt 3) { $cfg.StorageRoot.TrimEnd('\') } else { $cfg.StorageRoot }
    $nodeClean = $rt.Node.Trim().Trim('"')
    $binPathValue = "`"$svcExe`" --app-dir `"$appClean`" --data-dir `"$dataClean`" --node-exe `"$nodeClean`" --port $($cfg.Port)"

    $sqlSvcName = if ($cfg.MssqlInstance -and $cfg.MssqlInstance -ne 'MSSQLSERVER') { "MSSQL`$$($cfg.MssqlInstance)" } else { 'MSSQLSERVER' }
    $isLocalSql = ($cfg.DbDialect -eq 'mssql') -and ($cfg.MssqlServer -in @('127.0.0.1', 'localhost', '.', '(local)', $env:COMPUTERNAME, $cfg.Address)) -and ($null -ne (Get-Service -Name $sqlSvcName -ErrorAction SilentlyContinue))
    $depend = if ($isLocalSql) { "Tcpip/$sqlSvcName" } else { 'Tcpip' }

    $svcExistsNow = ((Invoke-Sc @('query', $ServiceName) -AllowExitCodes @(0, 1060)).Code -eq 0)
    if ($svcExistsNow) {
        Write-Log "Updating existing Windows Service '$ServiceName' ..."
        [void](Invoke-Sc @('config', $ServiceName, 'binPath=', $binPathValue, 'start=', 'auto', 'depend=', $depend, 'DisplayName=', 'Ability ERP Portal'))
    } else {
        Write-Log "Registering new Windows Service '$ServiceName' ..."
        [void](Invoke-Sc @('create', $ServiceName, 'binPath=', $binPathValue, 'start=', 'auto', 'depend=', $depend, 'DisplayName=', 'Ability ERP Portal'))
    }

    $svcAccount = "NT SERVICE\$ServiceName"
    [void](Invoke-Sc @('sidtype', $ServiceName, 'unrestricted'))
    [void](Invoke-Sc @('config', $ServiceName, 'obj=', $svcAccount))
    [void](Invoke-Sc @('description', $ServiceName, 'Ability ERP Production Web & API Server (Node.js + SQL Server 2022)') -IgnoreError)
    [void](Invoke-Sc @('failure', $ServiceName, 'reset=', '86400', 'actions=', 'restart/10000/restart/30000/restart/60000'))
    [void](Invoke-Sc @('failureflag', $ServiceName, '1') -IgnoreError)

    Set-ServicePermissions $cfg $svcAccount

    $qc = Invoke-Sc @('qc', $ServiceName)
    Write-Log "Windows Service '$ServiceName' configured (Account=$svcAccount, AutoStart=True, Dependency=$depend, CrashRecovery=Enabled)" 'OK'
    if ($script:LogFile) {
        Add-Content -Path $script:LogFile -Value "Verified sc.exe qc $($ServiceName):`n$($qc.Out)" -Encoding UTF8
    }
}

function Set-ErpFirewall($cfg) {
    Get-NetFirewallRule -Group 'Ability ERP' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    $remote = @($cfg.AllowedNetwork.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    New-NetFirewallRule -DisplayName "Ability ERP - Web & API (TCP $($cfg.Port))" -Group 'Ability ERP' -Direction Inbound -Protocol TCP `
        -LocalPort $cfg.Port -Action Allow -Profile Domain,Private -RemoteAddress $remote | Out-Null
    Write-Log "Firewall rule created for TCP $($cfg.Port) (Profile=Domain,Private; RemoteAddress=$($cfg.AllowedNetwork)). Port 1433 NOT exposed." 'OK'
}

function Register-ErpTasks($cfg) {
    $ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    # Remove legacy python-era server task if present
    foreach ($legacy in @('Server', 'Job-TimesheetNudge', 'Job-DrawingPackWeekly', 'Job-DailySalesNudge', 'Job-BackupReminder', 'Job-DailyOps')) {
        if (Get-ScheduledTask -TaskPath $TaskPath -TaskName $legacy -ErrorAction SilentlyContinue) {
            Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $legacy -Confirm:$false
        }
    }

    # Watchdog every 5 min
    $wt = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(2)) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $wAct = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Action ensure -AppDir `"$Root`" -DataDir `"$($cfg.StorageRoot)`"" -WorkingDirectory $Root
    $shortSet = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskPath $TaskPath -TaskName 'Watchdog' -Action $wAct -Trigger $wt -Settings $shortSet -Principal $principal -Force | Out-Null

    # Nightly DB + Document backup at 01:30
    $bt = New-ScheduledTaskTrigger -Daily -At '01:30'
    $bScript = Join-Path $Root 'deploy\windows\scripts\Backup-AbilityERP.ps1'
    $bAct = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$bScript`" -Kind auto -AppDir `"$Root`" -DataDir `"$($cfg.StorageRoot)`"" -WorkingDirectory $Root
    $bSet = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 4) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskPath $TaskPath -TaskName 'NightlyBackup' -Action $bAct -Trigger $bt -Settings $bSet -Principal $principal -Force | Out-Null
    Write-Log 'Registered Task Scheduler jobs: \AbilityERP\Watchdog (5 min) and \AbilityERP\NightlyBackup (01:30 daily)' 'OK'
}

function Invoke-Start {
    Init-Log 'service-control.log'
    $cfg = Get-Cfg
    $stoppedMarker = Join-Path $Root 'run\STOPPED_BY_ADMIN'
    if (Test-Path $stoppedMarker) { Remove-Item -Force $stoppedMarker }

    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($svc) {
        if ($svc.Status -ne 'Running') {
            Write-Log "Starting Windows Service '$ServiceName' ..."
            Start-Service -Name $ServiceName
        }
        if (-not (Wait-Health $cfg.HealthUrl 90)) {
            Fail "AbilityERP service started but /api/health did not respond in 90s. Check $($cfg.LogDir)\erp-service.err.log"
        }
        Write-Log "Ability ERP is running and healthy at $($cfg.ErpUrl)" 'OK'
    } else {
        Write-Log 'Windows service not installed; starting standalone Node.js process ...' 'WARN'
        $env:ERP_ENV_FILE = $cfg.EnvFile
        $env:ERP_STORAGE_ROOT = $cfg.StorageRoot
        Start-Process -FilePath 'node.exe' -ArgumentList "`"$(Join-Path $Root 'server.js')`"" -WorkingDirectory $Root -WindowStyle Minimized
        if (-not (Wait-Health $cfg.HealthUrl 60)) { Fail 'Node.js server failed health check.' }
        Write-Log "Ability ERP standalone server healthy at http://127.0.0.1:$($cfg.Port)" 'OK'
    }
    if (-not $NoBrowser -and [Environment]::UserInteractive) { Start-Process "http://127.0.0.1:$($cfg.Port)" }
}

function Invoke-Stop {
    Init-Log 'service-control.log'
    $stoppedMarker = Join-Path $Root 'run\STOPPED_BY_ADMIN'
    New-Item -ItemType Directory -Force -Path (Split-Path $stoppedMarker -Parent) | Out-Null
    Set-Content -Path $stoppedMarker -Value "Stopped $(Get-Date -Format s) by $env:USERNAME" -Encoding ASCII
    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -ne 'Stopped') {
        Write-Log "Stopping Windows Service '$ServiceName' gracefully ..."
        Stop-Service -Name $ServiceName -Force
        $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30))
        Write-Log 'AbilityERP service stopped.' 'OK'
    } else {
        Write-Log 'AbilityERP service is already stopped.'
    }
}

function Invoke-Ensure {
    $stoppedMarker = Join-Path $Root 'run\STOPPED_BY_ADMIN'
    if (Test-Path $stoppedMarker) { exit 0 }
    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -ne 'Running') {
        Init-Log 'watchdog.log'
        Write-Log "Watchdog restarting stopped $ServiceName service ..." 'WARN'
        Start-Service -Name $ServiceName
    }
}

function Invoke-Install {
    Init-Log 'install.log'
    Write-Log "=== Ability ERP One-Click Install ($Mode) | App=$Root ==="
    if ($Mode -eq 'production' -and -not (Test-Admin)) { Fail 'Please run INSTALL_ABILITY_ERP.bat as Administrator.' }

    # If launching from a staging directory and target E:\ABILITY_ERP differs, copy app code safely without touching E:\ABILITY_ERP_DATA
    if ($Root -ne $ScriptRoot) {
        Write-Log "Copying application files ($ScriptRoot -> $Root) without touching data folder ..."
        New-Item -ItemType Directory -Force -Path $Root | Out-Null
        & robocopy.exe $ScriptRoot $Root /E /XD node_modules frontend\node_modules ABILITY_ERP_DATA run .git .playwright-cli /R:2 /W:1 | Out-Null
        if ($LASTEXITCODE -ge 8) { Fail "Failed copying application files to $Root (robocopy exit $LASTEXITCODE)" }
    }

    $rt = Assert-Prerequisites
    $cfg = Initialize-EnvConfig $rt
    $script:LogFile = Join-Path $cfg.LogDir 'install.log'

    if ($cfg.DbDialect -eq 'mssql') {
        [void](Ensure-SqlServerReady $cfg)
        Provision-SqlDatabaseAndUser $cfg $cfg.MssqlPassword
        Invoke-MigrationsWithPrivilegedAuth $cfg
        Test-SqlAppLoginConnection $cfg
    } else {
        Write-Log "Database dialect is $($cfg.DbDialect) (local store mode)."
    }

    Build-And-Install-Dependencies $rt

    if ($Mode -eq 'production') {
        Install-WindowsService $rt $cfg
        Set-ErpFirewall $cfg
        Register-ErpTasks $cfg
    }

    Invoke-Start
    & (Join-Path $Root 'deploy\windows\scripts\Verify-AbilityERP.ps1') -AppDir $Root -DataDir $cfg.StorageRoot
    Write-Log '=== Installation Complete ===' 'OK'
}

function Invoke-Uninstall {
    Init-Log 'uninstall.log'
    if (-not (Test-Admin)) { Fail 'Run UNINSTALL_ABILITY_ERP.bat as Administrator.' }
    $cfg = Get-Cfg
    Write-Log 'Uninstalling Ability ERP runtime services (BUSINESS DATA IS PRESERVED)...'
    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($svc) {
        if ($svc.Status -ne 'Stopped') { Stop-Service -Name $ServiceName -Force; $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30)) }
        [void](Invoke-Sc @('delete', $ServiceName) -AllowExitCodes @(0, 1060, 1072))
        Write-Log "Removed Windows Service '$ServiceName'" 'OK'
    }
    Get-ScheduledTask -TaskPath $TaskPath -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
    Get-NetFirewallRule -Group 'Ability ERP' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Log "Removed Task Scheduler jobs & firewall rules." 'OK'
    Write-Log "PRESERVED: SQL Server database [$($cfg.MssqlDatabase)] and data folder [$($cfg.StorageRoot)] were NOT deleted." 'OK'
}

function Invoke-SwitchDb {
    Init-Log 'switch-db.log'
    if (-not (Test-Admin)) { Fail 'Run SWITCH_DATABASE_ABILITY_ERP.bat as Administrator.' }
    $cfg = Get-Cfg
    if (-not (Test-Path $cfg.EnvFile)) { Fail 'Configuration file not found. Run INSTALL_ABILITY_ERP.bat first.' }
    Write-Host "Current DB_DIALECT: $($cfg.DbDialect) (Database: $($cfg.MssqlDatabase))" -ForegroundColor Cyan
    $choice = Read-Host 'Switch to: 1 = SQL Server 2022 (mssql), 2 = Local JSON store (json) [1]'
    if (-not $choice) { $choice = '1' }
    $bak = "$($cfg.EnvFile).bak-$(Get-Date -Format 'yyyyMMdd_HHmmss')"
    Copy-Item $cfg.EnvFile $bak -Force
    $raw = Get-Content $cfg.EnvFile -Raw
    if ($choice -eq '1') {
        $sqlPass = if ($cfg.MssqlPassword) { $cfg.MssqlPassword } else { New-StrongSecret 32 }
        $cfg.MssqlPassword = $sqlPass
        [void](Ensure-SqlServerReady $cfg)
        Provision-SqlDatabaseAndUser $cfg $sqlPass
        Invoke-MigrationsWithPrivilegedAuth $cfg
        $raw = $raw -replace '(?m)^DB_DIALECT=.*$', 'DB_DIALECT=mssql'
        $raw = $raw -replace '(?m)^MSSQL_PASSWORD=.*$', "MSSQL_PASSWORD=$sqlPass"
    } else {
        $raw = $raw -replace '(?m)^DB_DIALECT=.*$', 'DB_DIALECT=json'
    }
    Write-Utf8NoBom $cfg.EnvFile $raw
    Set-ServicePermissions $cfg "NT SERVICE\$ServiceName"
    Write-Log "Updated DB_DIALECT safely (backup saved at $bak). Restarting AbilityERP..." 'OK'
    Invoke-Stop
    Invoke-Start
}

switch ($Action) {
    'install'           { Invoke-Install }
    'migrate'           { Init-Log 'migration.log'; $cfg = Get-Cfg; Ensure-SqlServerReady $cfg | Out-Null; Invoke-MigrationsWithPrivilegedAuth $cfg }
    'verify'            { $cfg = Get-Cfg; & (Join-Path $Root 'deploy\windows\scripts\Verify-AbilityERP.ps1') -AppDir $Root -DataDir $cfg.StorageRoot }
    'start'             { Invoke-Start }
    'stop'              { Invoke-Stop }
    'ensure'            { Invoke-Ensure }
    'status'            { $cfg = Get-Cfg; Get-Service -Name $ServiceName -ErrorAction SilentlyContinue | Format-Table Name, Status, StartType; & (Join-Path $Root 'deploy\windows\scripts\Verify-AbilityERP.ps1') -AppDir $Root -DataDir $cfg.StorageRoot }
    'backup'            { $cfg = Get-Cfg; & (Join-Path $Root 'deploy\windows\scripts\Backup-AbilityERP.ps1') -Kind $Kind -AppDir $Root -DataDir $cfg.StorageRoot }
    'restore'           { $cfg = Get-Cfg; & (Join-Path $Root 'deploy\windows\scripts\Restore-AbilityERP.ps1') -Name $Name -AppDir $Root -DataDir $cfg.StorageRoot }
    'enable-autostart'  { Init-Log 'install.log'; if (-not (Test-Admin)) { Fail 'Run as Administrator.' }; $cfg = Get-Cfg; Set-ErpFirewall $cfg; Register-ErpTasks $cfg }
    'disable-autostart' { Init-Log 'install.log'; if (-not (Test-Admin)) { Fail 'Run as Administrator.' }; Get-ScheduledTask -TaskPath $TaskPath -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false; Get-NetFirewallRule -Group 'Ability ERP' -ErrorAction SilentlyContinue | Remove-NetFirewallRule; Write-Log 'Autostart disabled.' 'OK' }
    'switch-db'         { Invoke-SwitchDb }
    'uninstall'         { Invoke-Uninstall }
}
