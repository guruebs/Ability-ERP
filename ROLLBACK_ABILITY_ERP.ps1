<#
  ABILITY ERP - Safe Production Rollback Script (Windows Server 2022)
  Supports two safe modes:
    1. Code-Only Rollback (Default — SAFEST):
       Restores previous application code snapshot (code_rollback_*) into E:\ABILITY_ERP,
       restarts the AbilityERP Windows Service, recycles IIS pool, and runs VERIFY_ABILITY_ERP.ps1.
       NEVER modifies the SQL Server database, uploaded documents, or production .env secrets.
    2. Full Rollback (-IncludeDatabase):
       Restores BOTH the selected code snapshot AND a verified pre-install/pre-upgrade database
       + documents backup via restore_database.ps1 (which first takes a pre_restore safety backup).
#>
[CmdletBinding()]
param(
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$ServiceName = 'AbilityERP',
    [string]$CodeSnapshotName = '',
    [string]$DatabaseBackupName = '',
    [switch]$IncludeDatabase,
    [switch]$RestoreEnvBackup,
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Administrator privileges are required to run ROLLBACK_ABILITY_ERP.ps1.'
}

if (-not $AppDir) {
    foreach ($c in @('E:\ABILITY_ERP', 'D:\ABILITY_ERP', 'C:\ABILITY_ERP', $PSScriptRoot)) {
        if (Test-Path $c) { $AppDir = $c; break }
    }
}
if (-not $DataDir) {
    foreach ($c in @('E:\ABILITY_ERP_DATA', 'D:\ABILITY_ERP_DATA', 'C:\ABILITY_ERP_DATA')) {
        if (Test-Path (Join-Path $c 'config\.env')) { $DataDir = $c; break }
    }
    if (-not $DataDir) { $DataDir = if (Test-Path 'E:\') { 'E:\ABILITY_ERP_DATA' } elseif (Test-Path 'D:\') { 'D:\ABILITY_ERP_DATA' } else { 'C:\ABILITY_ERP_DATA' } }
}
$AppDir = [System.IO.Path]::GetFullPath($AppDir)
$DataDir = [System.IO.Path]::GetFullPath($DataDir)

$backupRoot = Join-Path $DataDir 'backups'
$logDir = Join-Path $DataDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$rollbackLog = Join-Path $logDir 'rollback.log'

function Write-RbLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [ROLLBACK] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Cyan' } }
    Write-Host $line -ForegroundColor $color
    try { Add-Content -Path $rollbackLog -Value $line -Encoding UTF8 } catch { }
}

Write-RbLog "=== ABILITY ERP Safe Rollback Utility ===" 'INFO'
Write-RbLog "AppDir  : $AppDir" 'INFO'
Write-RbLog "DataDir : $DataDir" 'INFO'

if (-not (Test-Path $backupRoot)) {
    throw "Backup directory not found: $backupRoot"
}

# 1. Select Code Rollback Snapshot
$codeSnapshots = @(Get-ChildItem -Path $backupRoot -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'code_rollback_*' } |
    Sort-Object CreationTime -Descending)

if ($codeSnapshots.Count -eq 0) {
    throw "No code rollback snapshots (code_rollback_*) found in $backupRoot."
}

if (-not $CodeSnapshotName) {
    Write-Host "`nAvailable application code snapshots in ${backupRoot}:" -ForegroundColor Cyan
    for ($i = 0; $i -lt $codeSnapshots.Count; $i++) {
        Write-Host ("  [{0}] {1,-32} ({2:yyyy-MM-dd HH:mm:ss})" -f ($i + 1), $codeSnapshots[$i].Name, $codeSnapshots[$i].LastWriteTime)
    }
    $sel = (Read-Host "Enter snapshot number or folder name [1]").Trim()
    if ([string]::IsNullOrWhiteSpace($sel)) { $sel = '1' }
    if ($sel -match '^\d+$' -and [int]$sel -ge 1 -and [int]$sel -le $codeSnapshots.Count) {
        $CodeSnapshotName = $codeSnapshots[[int]$sel - 1].Name
    } else {
        $CodeSnapshotName = $sel
    }
}

$srcCodeDir = Join-Path $backupRoot $CodeSnapshotName
if (-not (Test-Path (Join-Path $srcCodeDir 'server.js'))) {
    throw "Invalid code snapshot '$srcCodeDir' (server.js missing)."
}

# 2. Confirm action
if (-not $Yes) {
    Write-Host "`nRollback Plan:" -ForegroundColor Yellow
    Write-Host "  - Restore application code : $srcCodeDir -> $AppDir"
    Write-Host "  - Restore SQL DB & files   : $(if ($IncludeDatabase) { 'YES (verified via restore_database.ps1)' } else { 'NO (database & uploaded documents preserved untouched)' })"
    Write-Host "  - Restore previous .env    : $(if ($RestoreEnvBackup) { 'YES (latest .env.bak_*)' } else { 'NO (current config\.env preserved)' })"
    $ans = Read-Host 'Type ROLLBACK to proceed'
    if ($ans -ne 'ROLLBACK') {
        Write-RbLog 'Rollback cancelled by administrator.' 'WARN'
        exit 0
    }
}

# 3. Stop Windows Service cleanly
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') {
    Write-RbLog "Stopping service '$ServiceName'..." 'INFO'
    Stop-Service -Name $ServiceName -Force
    $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30))
}

# 4. Restore application code (preserving node_modules, run, and DataDir)
Write-RbLog "Restoring application files from $srcCodeDir -> $AppDir..." 'INFO'
& robocopy.exe $srcCodeDir $AppDir /MIR /XD node_modules frontend\node_modules run ABILITY_ERP_DATA .git /XF .env *.log /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
$rc = $LASTEXITCODE
$global:LASTEXITCODE = 0
if ($rc -ge 8) { throw "Failed restoring application code (robocopy exit $rc)." }
Write-RbLog 'Application code restored successfully.' 'OK'

# 5. Optionally restore previous .env backup (with restricted ACL)
if ($RestoreEnvBackup) {
    $configDir = Join-Path $DataDir 'config'
    $latestEnvBak = Get-ChildItem -Path $configDir -Filter '.env.bak_*' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($latestEnvBak) {
        $envFile = Join-Path $configDir '.env'
        Copy-Item -Path $latestEnvBak.FullName -Destination $envFile -Force
        & icacls.exe $envFile /inheritance:r /grant:r "SYSTEM:(F)" "BUILTIN\Administrators:(F)" "NT SERVICE\${ServiceName}:(R)" 2>&1 | Out-Null
        $global:LASTEXITCODE = 0
        Write-RbLog "Restored previous .env configuration from $($latestEnvBak.Name)." 'OK'
    } else {
        Write-RbLog "No .env.bak_* file found in $configDir — current .env retained." 'WARN'
    }
}

# 6. Optionally restore database + uploaded files via verified restore_database.ps1
if ($IncludeDatabase) {
    $restoreScript = Join-Path $AppDir 'restore_database.ps1'
    if (-not (Test-Path $restoreScript)) { $restoreScript = Join-Path $PSScriptRoot 'restore_database.ps1' }
    if (-not (Test-Path $restoreScript)) { throw 'restore_database.ps1 not found; cannot perform database rollback.' }
    Write-RbLog 'Invoking verified restore_database.ps1 for SQL Server database + uploaded files...' 'INFO'
    & $restoreScript -BackupName $DatabaseBackupName -AppDir $AppDir -DataDir $DataDir -ServiceName $ServiceName -Yes:$Yes | Out-Null
}

# 7. Restart service & recycle IIS App Pool
$startScript = Join-Path $AppDir 'start_ability_erp.ps1'
if (Test-Path $startScript) {
    & $startScript -AppDir $AppDir -DataDir $DataDir -ServiceName $ServiceName -SkipFirewall -LogFile $rollbackLog | Out-Null
} elseif ($svc) {
    Start-Service -Name $ServiceName
}

if (Get-Module -ListAvailable -Name WebAdministration) {
    try {
        Import-Module WebAdministration -ErrorAction SilentlyContinue
        if (Test-Path 'IIS:\AppPools\AbilityERP_ProxyPool') {
            Restart-WebAppPool -Name 'AbilityERP_ProxyPool'
            Write-RbLog 'Recycled IIS App Pool AbilityERP_ProxyPool.' 'OK'
        }
    } catch { }
}

# 8. Clear failed install checkpoint so next run starts cleanly
$stateFile = Join-Path $logDir 'install_state.json'
if (Test-Path $stateFile) { Remove-Item $stateFile -Force -ErrorAction SilentlyContinue }

# 9. Verify restored deployment
$verifyScript = Join-Path $AppDir 'VERIFY_ABILITY_ERP.ps1'
if (-not (Test-Path $verifyScript)) { $verifyScript = Join-Path $PSScriptRoot 'VERIFY_ABILITY_ERP.ps1' }
if (Test-Path $verifyScript) {
    Write-RbLog 'Running post-rollback verification (VERIFY_ABILITY_ERP.ps1)...' 'INFO'
    & $verifyScript -AppDir $AppDir -DataDir $DataDir -ServiceName $ServiceName
}

Write-RbLog '=== ABILITY ERP Rollback Completed Safely ===' 'OK'
exit 0
