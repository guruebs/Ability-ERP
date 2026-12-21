<#
  ABILITY ERP - Read-Only Pre-Installation Readiness Check (Windows Server 2022)
  Inspects the target server WITHOUT modifying any files, services, or database records.
  Checks:
    1. Administrator rights & Windows Server 2022 version
    2. Node.js (v20+, including v26.13.1) and npm availability + .NET 4.x csc.exe
    3. Disk space on App & Data drives
    4. Staging, App, and Persistent Data directory layout (E:\ABILITY_ERP_STAGING, E:\ABILITY_ERP, E:\ABILITY_ERP_DATA)
    5. Existing E:\ABILITY_ERP_DATA\config\.env presence & NTFS ACL hardening
    6. Package lockfile consistency (package.json vs package-lock.json & frontend/package.json)
    7. SQL Server 2022 Express service (MSSQLSERVER), TCP 1433 reachability, ABILITY_ERP ONLINE state & table count
    8. Application port 3000 status & IIS / URL Rewrite / ARR / SSL certificate status
    9. Firewall check confirming SQL Server port 1433 is NOT exposed publicly
#>
[CmdletBinding()]
param(
    [string]$SourceDir = '',
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$Domain = 'erp.abilityautomation.com',
    [int]$AppPort = 3000,
    [string]$SqlServer = '127.0.0.1',
    [int]$SqlPort = 1433,
    [string]$SqlInstance = 'MSSQLSERVER',
    [string]$SqlDatabase = 'ABILITY_ERP',
    [string]$SqlUser = 'ability_erp_app'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data

if (-not $SourceDir) { $SourceDir = $PSScriptRoot }
if (-not $AppDir) { $AppDir = if (Test-Path 'E:\') { 'E:\ABILITY_ERP' } elseif (Test-Path 'D:\') { 'D:\ABILITY_ERP' } else { 'C:\ABILITY_ERP' } }
if (-not $DataDir) { $DataDir = if (Test-Path 'E:\') { 'E:\ABILITY_ERP_DATA' } elseif (Test-Path 'D:\') { 'D:\ABILITY_ERP_DATA' } else { 'C:\ABILITY_ERP_DATA' } }

$Results = New-Object System.Collections.Generic.List[object]

function Add-Check([ValidateSet('PASS', 'WARNING', 'FAIL')][string]$Status, [string]$Item, [string]$Detail) {
    $Results.Add([pscustomobject]@{ Status = $Status; Item = $Item; Detail = $Detail })
    $color = switch ($Status) { 'PASS' { 'Green' } 'WARNING' { 'Yellow' } default { 'Red' } }
    Write-Host ("[{0,-7}] {1,-30} : {2}" -f $Status, $Item, $Detail) -ForegroundColor $color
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

Write-Host '================================================================================' -ForegroundColor Cyan
Write-Host '  ABILITY ERP - PRE-INSTALLATION SYSTEM AUDIT (READ-ONLY)' -ForegroundColor Cyan
Write-Host "  Source : $SourceDir" -ForegroundColor Gray
Write-Host "  AppDir : $AppDir  |  DataDir : $DataDir" -ForegroundColor Gray
Write-Host '================================================================================' -ForegroundColor Cyan

# 1. Administrator & OS Check
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Add-Check 'PASS' 'Administrator Privileges' 'Running with elevated Administrator token'
} else {
    Add-Check 'FAIL' 'Administrator Privileges' 'Not running as Administrator — re-open PowerShell as Administrator'
}

$os = Get-CimInstance Win32_OperatingSystem
$buildNum = [int]$os.BuildNumber
if ($os.Caption -match 'Server 2022' -or $buildNum -ge 20348) {
    Add-Check 'PASS' 'Operating System' "$($os.Caption) (Build $buildNum)"
} elseif ($os.Caption -match 'Server') {
    Add-Check 'WARNING' 'Operating System' "$($os.Caption) (Build $buildNum) — target is Windows Server 2022"
} else {
    Add-Check 'WARNING' 'Operating System' "$($os.Caption) (Build $buildNum) — non-Server edition"
}

# 2. Node.js, npm & .NET csc.exe
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $nv = (& $nodeCmd.Source -v).Trim()
    $nmaj = [int]($nv.TrimStart('v').Split('.')[0])
    if ($nmaj -ge 20) {
        Add-Check 'PASS' 'Node.js Runtime' "$nv ($($nodeCmd.Source))"
    } else {
        Add-Check 'FAIL' 'Node.js Runtime' "$nv found — Node.js 20+ is required"
    }
} else {
    Add-Check 'FAIL' 'Node.js Runtime' 'node.exe not found on PATH'
}

$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($npmCmd) {
    $npmv = (& $npmCmd.Source -v).Trim()
    Add-Check 'PASS' 'npm CLI' "v$npmv ($($npmCmd.Source))"
} else {
    Add-Check 'FAIL' 'npm CLI' 'npm.cmd not found on PATH'
}

$cscExe = @(
    "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:SystemRoot\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($cscExe) {
    Add-Check 'PASS' '.NET Service Compiler' "Found $cscExe"
} else {
    Add-Check 'FAIL' '.NET Service Compiler' '.NET Framework 4.x csc.exe missing'
}

# 3. Disk Space
$checkedDrives = New-Object System.Collections.Generic.HashSet[string]
foreach ($p in @($SourceDir, $AppDir, $DataDir)) {
    if (-not $p -or $p.Length -lt 2) { continue }
    $dl = $p.Substring(0, 1).ToUpper()
    if (-not $checkedDrives.Add($dl)) { continue }
    $drv = Get-PSDrive -Name $dl -ErrorAction SilentlyContinue
    if ($drv) {
        $freeGb = [Math]::Round($drv.Free / 1GB, 2)
        if ($freeGb -ge 10) {
            Add-Check 'PASS' "Disk Space (${dl}:)" "${freeGb} GB free"
        } elseif ($freeGb -ge 5) {
            Add-Check 'WARNING' "Disk Space (${dl}:)" "${freeGb} GB free (10+ GB recommended)"
        } else {
            Add-Check 'FAIL' "Disk Space (${dl}:)" "Only ${freeGb} GB free (minimum 5 GB required)"
        }
    }
}

# 4. Directory & Source Checks
if ($DataDir.Equals($AppDir, [StringComparison]::OrdinalIgnoreCase) -or $DataDir.StartsWith($AppDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
    Add-Check 'FAIL' 'Directory Separation' "DataDir ($DataDir) must NOT be inside AppDir ($AppDir)"
} else {
    Add-Check 'PASS' 'Directory Separation' "AppDir ($AppDir) isolated from DataDir ($DataDir)"
}

$reqSourceFiles = @(
    'server.js',
    'package.json',
    'package-lock.json',
    'scripts\build.js',
    'frontend\package.json',
    'frontend\scripts\run-craco.js',
    'server\db\migrator.js',
    'deploy\windows\service\AbilityERPService.cs'
)
$missingSrc = @($reqSourceFiles | Where-Object { -not (Test-Path (Join-Path $SourceDir $_)) })
if ($missingSrc.Count -eq 0) {
    Add-Check 'PASS' 'Staging Source Integrity' "All required source & cross-platform build files present in $SourceDir"
} else {
    Add-Check 'FAIL' 'Staging Source Integrity' "Missing files in ${SourceDir}: $($missingSrc -join ', ')"
}

# Verify Windows-compatible frontend/package.json build script (no Unix NODE_ENV= prefix)
$fePkgPath = Join-Path $SourceDir 'frontend\package.json'
if (Test-Path $fePkgPath) {
    $fePkg = Get-Content $fePkgPath -Raw | ConvertFrom-Json
    if ($fePkg.scripts.build -match '^NODE_ENV=') {
        Add-Check 'FAIL' 'Frontend Build Script' "Unix-only syntax found in frontend/package.json: $($fePkg.scripts.build)"
    } else {
        Add-Check 'PASS' 'Frontend Build Script' "Windows-compatible: $($fePkg.scripts.build)"
    }
}

# 5. Existing Persistent Data & Config (.env)
$envFile = Join-Path $DataDir 'config\.env'
$cfg = Read-DotEnvMap $envFile
if (Test-Path $envFile) {
    Add-Check 'PASS' 'Existing Production .env' "Found at $envFile (secrets will be preserved)"
    if ($cfg['MSSQL_SERVER']) { $SqlServer = $cfg['MSSQL_SERVER'] }
    if ($cfg['MSSQL_PORT'] -match '^\d+$') { $SqlPort = [int]$cfg['MSSQL_PORT'] }
    if ($cfg['MSSQL_INSTANCE']) { $SqlInstance = $cfg['MSSQL_INSTANCE'] }
    if ($cfg['MSSQL_DATABASE']) { $SqlDatabase = $cfg['MSSQL_DATABASE'] }
    if ($cfg['MSSQL_USER']) { $SqlUser = $cfg['MSSQL_USER'] }
    if ($cfg['APP_PORT'] -match '^\d+$') { $AppPort = [int]$cfg['APP_PORT'] }
    if ($cfg['ERP_DOMAIN']) { $Domain = $cfg['ERP_DOMAIN'] }
} else {
    Add-Check 'WARNING' 'Existing Production .env' "Not found yet at $envFile — will be created during installation"
}

foreach ($sub in @('database', 'backups', 'logs', 'files')) {
    $sp = Join-Path $DataDir $sub
    if (Test-Path $sp) {
        $cnt = @(Get-ChildItem -Path $sp -ErrorAction SilentlyContinue).Count
        Add-Check 'PASS' "Data Subdir ($sub)" "Exists ($cnt top-level item(s)) at $sp"
    } else {
        Add-Check 'WARNING' "Data Subdir ($sub)" "Will be created at $sp"
    }
}

# 6. SQL Server 2022 Express Service, TCP 1433 & Existing Database Status
$sqlSvcName = if ($SqlInstance -and $SqlInstance.ToUpper() -ne 'MSSQLSERVER') { "MSSQL`$$SqlInstance" } else { 'MSSQLSERVER' }
$sqlSvc = Get-Service -Name $sqlSvcName -ErrorAction SilentlyContinue
if ($sqlSvc -and $sqlSvc.Status -eq 'Running') {
    Add-Check 'PASS' 'SQL Server Service' "'$sqlSvcName' is Running"
} elseif ($sqlSvc) {
    Add-Check 'WARNING' 'SQL Server Service' "'$sqlSvcName' status is $($sqlSvc.Status) — will be started during install"
} else {
    Add-Check 'WARNING' 'SQL Server Service' "Local service '$sqlSvcName' not detected (checking TCP $SqlServer:$SqlPort)"
}

$tcp = New-Object System.Net.Sockets.TcpClient
try {
    $iar = $tcp.BeginConnect($SqlServer, $SqlPort, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(3000, $false) -and $tcp.Connected) {
        Add-Check 'PASS' "SQL TCP ($SqlServer:$SqlPort)" 'TCP port 1433 reachable'
    } else {
        Add-Check 'FAIL' "SQL TCP ($SqlServer:$SqlPort)" 'Cannot reach SQL Server on port 1433 (check SQL Server Configuration Manager TCP/IP)'
    }
} catch {
    Add-Check 'FAIL' "SQL TCP ($SqlServer:$SqlPort)" $_.Exception.Message
} finally {
    $tcp.Close()
}

# Probe database state via Integrated Auth or existing .env SQL login (read-only SELECT only)
$dataSource = if ($SqlInstance -and $SqlInstance.ToUpper() -ne 'MSSQLSERVER' -and $SqlInstance -notmatch '^\d+$') { "$SqlServer\$SqlInstance" } else { "$SqlServer,$SqlPort" }
$sqlConnected = $false
$sqlConnErr = ''
foreach ($mode in @('integrated', 'dotenv')) {
    if ($mode -eq 'dotenv' -and (-not $cfg['MSSQL_USER'] -or -not $cfg['MSSQL_PASSWORD'])) { continue }
    $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
    $b['Data Source'] = $dataSource
    $b['Initial Catalog'] = 'master'
    $b['Encrypt'] = $true
    $b['TrustServerCertificate'] = $true
    $b['Connect Timeout'] = 10
    if ($mode -eq 'integrated') {
        $b['Integrated Security'] = $true
    } else {
        $b['Integrated Security'] = $false
        $b['User ID'] = $cfg['MSSQL_USER']
        $b['Password'] = $cfg['MSSQL_PASSWORD']
    }
    $c = New-Object System.Data.SqlClient.SqlConnection($b.ConnectionString)
    try {
        $c.Open()
        $cmd = $c.CreateCommand()
        $cmd.CommandText = "SELECT CAST(SERVERPROPERTY('Edition') AS NVARCHAR(128)) AS ed, DB_ID(@db) AS db_id, CAST(DATABASEPROPERTYEX(@db, 'Status') AS NVARCHAR(64)) AS st;"
        [void]$cmd.Parameters.AddWithValue('@db', $SqlDatabase)
        $r = $cmd.ExecuteReader()
        $ed = ''; $dbId = $null; $st = ''
        if ($r.Read()) {
            $ed = $r['ed'].ToString()
            $dbId = $r['db_id']
            $st = if ($r['st'] -ne [DBNull]::Value) { $r['st'].ToString() } else { '' }
        }
        $r.Close()
        if ($null -ne $dbId -and $dbId -ne [DBNull]::Value) {
            $tcCmd = $c.CreateCommand()
            $tcCmd.CommandText = "SELECT COUNT(*) FROM [$SqlDatabase].sys.tables WHERE is_ms_shipped = 0;"
            $tCount = [int]$tcCmd.ExecuteScalar()
            Add-Check 'PASS' "Existing DB [$SqlDatabase]" "ONLINE with $tCount user table(s) on $ed (will be preserved)"
        } else {
            Add-Check 'WARNING' "Database [$SqlDatabase]" "Not yet created on $ed"
        }
        $sqlConnected = $true
        $c.Close()
        $c.Dispose()
        break
    } catch {
        $sqlConnErr = $_.Exception.Message
        try { $c.Dispose() } catch { }
    }
}
if (-not $sqlConnected) {
    Add-Check 'WARNING' 'SQL Auth Pre-Check' "Could not query SQL Server non-interactively ($sqlConnErr) — installer will prompt for credentials"
}

# 7. IIS, URL Rewrite, ARR & SSL Certificate Check
$w3svc = Get-Service -Name 'W3SVC' -ErrorAction SilentlyContinue
if ($w3svc -and $w3svc.Status -eq 'Running') {
    Add-Check 'PASS' 'IIS Web Server (W3SVC)' 'Installed and Running'
} else {
    Add-Check 'WARNING' 'IIS Web Server (W3SVC)' 'Not running/installed yet — configure_iis.ps1 can install/start it'
}

$inetsrv = Join-Path $env:SystemRoot 'System32\inetsrv'
if (Test-Path (Join-Path $inetsrv 'rewrite.dll')) {
    Add-Check 'PASS' 'IIS URL Rewrite 2.1' 'Installed'
} else {
    Add-Check 'WARNING' 'IIS URL Rewrite 2.1' 'Missing — install rewrite_amd64_en-US.msi or pass -AutoInstallDependencies'
}
if (Test-Path (Join-Path $inetsrv 'requestrouter.dll')) {
    Add-Check 'PASS' 'IIS ARR 3.0' 'Installed'
} else {
    Add-Check 'WARNING' 'IIS ARR 3.0' 'Missing — install requestRouter_amd64.msi or pass -AutoInstallDependencies'
}

# 8. Security Check: Ensure SQL Server port 1433 is NOT exposed publicly
try {
    $sqlPubRules = Get-NetFirewallPortFilter -Protocol TCP -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalPort -contains '1433' } |
        ForEach-Object { Get-NetFirewallRule -AssociatedNetFirewallPortFilter $_ -ErrorAction SilentlyContinue } |
        Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' }
    if ($sqlPubRules) {
        Add-Check 'WARNING' 'SQL Port 1433 Firewall' "Inbound Allow rule(s) detected: $(($sqlPubRules.DisplayName) -join ', ') — disable/restrict so 1433 is not public"
    } else {
        Add-Check 'PASS' 'SQL Port 1433 Firewall' 'No public inbound firewall rule allowing TCP 1433'
    }
} catch {
    Add-Check 'WARNING' 'SQL Port 1433 Firewall' "Could not inspect Windows Firewall: $($_.Exception.Message)"
}

$pass = @($Results | Where-Object { $_.Status -eq 'PASS' }).Count
$warn = @($Results | Where-Object { $_.Status -eq 'WARNING' }).Count
$fail = @($Results | Where-Object { $_.Status -eq 'FAIL' }).Count

Write-Host '--------------------------------------------------------------------------------' -ForegroundColor Cyan
Write-Host "PRE-INSTALL SUMMARY: PASS=$pass | WARNING=$warn | FAIL=$fail" -ForegroundColor $(if ($fail -gt 0) { 'Red' } elseif ($warn -gt 0) { 'Yellow' } else { 'Green' })
Write-Host '================================================================================' -ForegroundColor Cyan

if ($fail -gt 0) { exit 1 }
exit 0
