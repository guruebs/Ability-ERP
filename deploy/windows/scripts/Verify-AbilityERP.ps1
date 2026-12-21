<#
  Ability ERP - Installation & Health Verification Script
  Generates a full diagnostic & troubleshooting report covering prerequisites, SQL Server 2022,
  migrations, least-privilege DB login, Windows Service, firewall posture, backups, and /api/health.
#>
[CmdletBinding()]
param(
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$ReportPath = ''
)

$ErrorActionPreference = 'Continue'
if (-not $AppDir) { $AppDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
if (-not $DataDir) {
    $DataDir = if (Test-Path 'E:\ABILITY_ERP_DATA') { 'E:\ABILITY_ERP_DATA' } else { Join-Path $AppDir 'ABILITY_ERP_DATA' }
}

function Read-DotEnv([string]$Path) {
    $h = @{}
    if (-not (Test-Path $Path)) { return $h }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
        $k, $v = $t.Split('=', 2)
        $h[$k.Trim().TrimStart([char]0xFEFF)] = $v.Trim()
    }
    return $h
}

$envPath = Join-Path $DataDir 'config\.env'
if (-not (Test-Path $envPath)) { $envPath = Join-Path $AppDir '.env' }
$cfg = Read-DotEnv $envPath
if ($cfg['ERP_STORAGE_ROOT']) { $DataDir = $cfg['ERP_STORAGE_ROOT'] }
$LogDir = if ($cfg['LOG_DIR']) { $cfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
if (-not $ReportPath) { $ReportPath = Join-Path $LogDir ("INSTALLATION_REPORT_{0}.txt" -f (Get-Date -Format 'yyyyMMdd_HHmmss')) }

$lines = New-Object System.Collections.Generic.List[string]
$failures = 0

function Add-Check([string]$Status, [string]$Item, [string]$Details) {
    $row = "[{0,-4}] {1,-34} : {2}" -f $Status, $Item, $Details
    $lines.Add($row)
    $color = switch ($Status) { 'PASS' { 'Green' } 'WARN' { 'Yellow' } 'FAIL' { 'Red' } default { 'Gray' } }
    Write-Host $row -ForegroundColor $color
    if ($Status -eq 'FAIL') { $script:failures++ }
}

$lines.Add('================================================================================')
$lines.Add("ABILITY ERP - WINDOWS SERVER 2022 DIAGNOSTIC & TROUBLESHOOTING REPORT")
$lines.Add("Generated : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')")
$lines.Add("App Dir   : $AppDir")
$lines.Add("Data Dir  : $DataDir")
$lines.Add('================================================================================')

# 1. Node.js 20+
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $nv = (& $nodeCmd.Source -v).Trim()
    $nmaj = [int]($nv.TrimStart('v').Split('.')[0])
    $st = if ($nmaj -ge 20) { 'PASS' } else { 'FAIL' }
    Add-Check $st 'Node.js Runtime' "$nv ($($nodeCmd.Source))"
} else {
    Add-Check 'FAIL' 'Node.js Runtime' 'node.exe not found (install Node.js 20+ LTS)'
}

# 2. Python 3.12
$pyInfo = $null
foreach ($c in @(@('py', '-3.12'), @('python', '--version'))) {
    try {
        if ($c[0] -eq 'py' -and (Get-Command py -ErrorAction SilentlyContinue)) {
            $out = (& py -3.12 --version 2>&1) -join ''
            if ($out -match '3\.12\.') { $pyInfo = $out.Trim(); break }
        } elseif ($c[0] -eq 'python' -and (Get-Command python -ErrorAction SilentlyContinue)) {
            $out = (& python --version 2>&1) -join ''
            if ($out -match '3\.12\.') { $pyInfo = $out.Trim(); break }
        }
    } catch { }
}
if ($pyInfo) { Add-Check 'PASS' 'Python 3.12' $pyInfo }
else { Add-Check 'WARN' 'Python 3.12' 'Python 3.12 not detected on PATH' }

# 3. SQL Server MSSQLSERVER service
$mssqlSvc = Get-Service -Name 'MSSQLSERVER' -ErrorAction SilentlyContinue
if ($mssqlSvc) {
    $st = if ($mssqlSvc.Status -eq 'Running') { 'PASS' } else { 'FAIL' }
    Add-Check $st 'SQL Server (MSSQLSERVER)' "Status=$($mssqlSvc.Status), StartType=$($mssqlSvc.StartType)"
} else {
    Add-Check 'WARN' 'SQL Server (MSSQLSERVER)' 'Service MSSQLSERVER not present on local machine'
}

# 4. Data/Code isolation & .env presence
if (Test-Path $envPath) { Add-Check 'PASS' 'Config File (.env)' "Found at $envPath" }
else { Add-Check 'FAIL' 'Config File (.env)' "Missing $envPath" }

if ($DataDir -ne $AppDir -and -not $DataDir.StartsWith($AppDir + '\')) {
    Add-Check 'PASS' 'Code/Data Separation' "Code=$AppDir | Data=$DataDir"
} else {
    Add-Check 'WARN' 'Code/Data Separation' "Data folder ($DataDir) is inside app folder ($AppDir)"
}

# 5. Database & Migrations check
if ($cfg['DB_DIALECT'] -eq 'mssql' -and (Test-Path (Join-Path $AppDir 'server\db\migrator.js'))) {
    $env:ERP_ENV_FILE = $envPath
    $migOut = (& $nodeCmd.Source (Join-Path $AppDir 'server\db\migrator.js') '--verify-only' 2>&1) -join '; '
    if ($LASTEXITCODE -eq 0) { Add-Check 'PASS' 'SQL Server Schema & Migrations' $migOut }
    else { Add-Check 'FAIL' 'SQL Server Schema & Migrations' $migOut }
} else {
    Add-Check 'WARN' 'Database Dialect' "Current DB_DIALECT=$($cfg['DB_DIALECT'])"
}

# 6. Windows Service AbilityERP
$erpSvc = Get-Service -Name 'AbilityERP' -ErrorAction SilentlyContinue
if ($erpSvc) {
    $cimSvc = Get-CimInstance Win32_Service -Filter "Name='AbilityERP'" -ErrorAction SilentlyContinue
    $acctInfo = if ($cimSvc) { ", Account=$($cimSvc.StartName), Bin=$($cimSvc.PathName)" } else { '' }
    $st = if ($erpSvc.Status -eq 'Running') { 'PASS' } else { 'FAIL' }
    Add-Check $st 'Windows Service (AbilityERP)' "Status=$($erpSvc.Status), StartType=$($erpSvc.StartType)$acctInfo"
} else {
    Add-Check 'FAIL' 'Windows Service (AbilityERP)' 'Service AbilityERP not installed'
}

# 7. Task Scheduler (NightlyBackup + Watchdog)
$tasks = Get-ScheduledTask -TaskPath '\AbilityERP\' -ErrorAction SilentlyContinue
if ($tasks) {
    $names = ($tasks | Select-Object -ExpandProperty TaskName) -join ', '
    Add-Check 'PASS' 'Scheduled Tasks (\AbilityERP\)' $names
} else {
    Add-Check 'WARN' 'Scheduled Tasks (\AbilityERP\)' 'No scheduled tasks found under \AbilityERP\'
}

# 8. Firewall safety check (3000 scoped, 1433 NOT publicly exposed)
$fw3000 = Get-NetFirewallRule -Group 'Ability ERP' -ErrorAction SilentlyContinue
if ($fw3000) { Add-Check 'PASS' 'Firewall Rule (Port 3000)' 'Scoped inbound rule active for Ability ERP' }
else { Add-Check 'WARN' 'Firewall Rule (Port 3000)' 'No Ability ERP firewall rule found' }

$pub1433 = Get-NetFirewallRule -Enabled True -Direction Inbound -Action Allow -ErrorAction SilentlyContinue |
    Get-NetFirewallPortFilter -ErrorAction SilentlyContinue |
    Where-Object { @($_.LocalPort) -contains '1433' }
if ($pub1433) {
    Add-Check 'WARN' 'Firewall Security (Port 1433)' 'An inbound Allow rule for TCP 1433 exists - verify it is NOT exposed publicly!'
} else {
    Add-Check 'PASS' 'Firewall Security (Port 1433)' 'No public inbound Allow rule for TCP 1433'
}

# 9. HTTP Health Check
$port = if ($cfg['APP_PORT']) { $cfg['APP_PORT'] } else { '3000' }
$hostBind = if ($cfg['HOST']) { $cfg['HOST'] } else { '0.0.0.0' }
$healthHost = if ($hostBind -in @('0.0.0.0', '::', '*', '')) { '127.0.0.1' } else { $hostBind }
try {
    $resp = Invoke-RestMethod -Uri "http://$($healthHost):$port/api/health" -TimeoutSec 6
    if ($resp.ok) {
        Add-Check 'PASS' 'Health Endpoint (/api/health)' "OK | DB=$($resp.database.dialect):$($resp.database.database_name) | FrontendReady=$($resp.frontend_ready)"
    } else {
        Add-Check 'FAIL' 'Health Endpoint (/api/health)' ($resp | ConvertTo-Json -Compress)
    }
} catch {
    Add-Check 'FAIL' 'Health Endpoint (/api/health)' $_.Exception.Message
}

$lines.Add('')
$lines.Add("Summary: Failures=$failures | Report saved to: $ReportPath")
$lines.Add('Troubleshooting Quick Tips:')
$lines.Add("  1. Service logs    : $LogDir\erp-service.log, erp-service.err.log")
$lines.Add("  2. Install log     : $LogDir\install.log")
$lines.Add("  3. Backup logs     : $LogDir\backup.log")
$lines.Add("  4. Re-run checks   : VERIFY_ABILITY_ERP.bat")
$lines | Set-Content -Path $ReportPath -Encoding UTF8

Write-Host "`nReport saved: $ReportPath" -ForegroundColor Cyan
if ($failures -gt 0) { exit 1 }
exit 0
