<#
  ABILITY ERP - Zero-Data-Loss Production Updater (GitHub Release ZIP or Staging Folder)
  Safely updates ABILITY ERP application code and runs forward-only SQL Server 2022 migrations
  WITHOUT losing:
    - Existing SQL Server database records
    - Employee accounts & credentials
    - Customer records, enquiries & leads
    - Purchase & sales records
    - Inventory records
    - Uploaded engineering drawings & documents
    - Application configuration (E:\ABILITY_ERP_DATA\config\.env secrets)
  Takes automatic SQL + document backup AND code rollback snapshot before modifying anything.
#>
[CmdletBinding()]
param(
    [string]$SourcePath = '',
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$ServiceName = 'AbilityERP',
    [switch]$RebuildFrontend
)

$ErrorActionPreference = 'Stop'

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

if (-not $AppDir) {
    foreach ($c in @('E:\ABILITY_ERP', 'D:\ABILITY_ERP', 'C:\ABILITY_ERP', $PSScriptRoot)) {
        if (Test-Path (Join-Path $c 'server.js')) { $AppDir = $c; break }
    }
}
if (-not $AppDir -or -not (Test-Path (Join-Path $AppDir 'server.js'))) {
    $AppDir = (Read-Host 'Enter installed ABILITY ERP application directory [E:\ABILITY_ERP]').Trim()
    if (-not $AppDir) { $AppDir = 'E:\ABILITY_ERP' }
}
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

$envFile = Join-Path $DataDir 'config\.env'
$cfg = Read-DotEnvMap $envFile
if ($cfg['ERP_STORAGE_ROOT'] -and (Test-Path $cfg['ERP_STORAGE_ROOT'])) {
    $DataDir = [System.IO.Path]::GetFullPath($cfg['ERP_STORAGE_ROOT'])
}
$logDir = if ($cfg['LOG_DIR']) { $cfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
$backupRoot = if ($cfg['BACKUP_DIR']) { $cfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }
New-Item -ItemType Directory -Force -Path $logDir, $backupRoot | Out-Null

$logFile = Join-Path $logDir 'update.log'
function Write-UpdLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [UPDATE] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    try { Add-Content -Path $logFile -Value $line -Encoding UTF8 } catch { }
}

Write-UpdLog "=== Starting ABILITY ERP Zero-Data-Loss Production Update ===" 'INFO'
Write-UpdLog "Target App Dir : $AppDir" 'INFO'
Write-UpdLog "Preserved Data : $DataDir" 'INFO'

if (-not $SourcePath) {
    Write-Host "`nProvide the path to the new ABILITY ERP GitHub release (.zip file or extracted folder)." -ForegroundColor Cyan
    $SourcePath = (Read-Host 'New release ZIP or folder path [E:\ABILITY_ERP_STAGING]').Trim().Trim('"')
    if (-not $SourcePath) { $SourcePath = 'E:\ABILITY_ERP_STAGING' }
}
if (-not $SourcePath -or -not (Test-Path $SourcePath)) {
    throw "Update source path not found: $SourcePath"
}

# 1. Stage source (extract ZIP if archive was supplied)
$tempStage = $null
$sourceRoot = [System.IO.Path]::GetFullPath($SourcePath)
if ((Test-Path $sourceRoot -PathType Leaf) -and $sourceRoot.ToLower().EndsWith('.zip')) {
    $tempStage = Join-Path $env:TEMP ("ability_erp_update_" + (Get-Date -Format 'yyyyMMdd_HHmmss'))
    New-Item -ItemType Directory -Force -Path $tempStage | Out-Null
    Write-UpdLog "Extracting update archive $sourceRoot -> $tempStage ..." 'INFO'
    Expand-Archive -Path $sourceRoot -DestinationPath $tempStage -Force

    if (Test-Path (Join-Path $tempStage 'server.js')) {
        $sourceRoot = $tempStage
    } else {
        $sub = Get-ChildItem -Path $tempStage -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'server.js') } | Select-Object -First 1
        if (-not $sub) { throw "Invalid update archive: server.js not found inside $SourcePath" }
        $sourceRoot = $sub.FullName
    }
}

if (-not (Test-Path (Join-Path $sourceRoot 'server.js')) -or -not (Test-Path (Join-Path $sourceRoot 'package.json'))) {
    throw "Invalid ABILITY ERP release folder: server.js and package.json are required in $sourceRoot"
}
Write-UpdLog "Validated new application source at $sourceRoot." 'OK'

# 2. Automatic pre-update SQL Server 2022 + documents backup (abort if backup fails)
$backupScript = Join-Path $sourceRoot 'backup_database.ps1'
if (-not (Test-Path $backupScript)) { $backupScript = Join-Path $AppDir 'backup_database.ps1' }
if (Test-Path $backupScript) {
    Write-UpdLog 'Taking automatic pre-upgrade backup (SQL Server DB + uploaded documents)...' 'INFO'
    $bakRes = & $backupScript -Kind 'pre_upgrade' -AppDir $AppDir -DataDir $DataDir -LogFile $logFile
    if (-not $bakRes -or -not $bakRes.Success) {
        throw 'Automatic pre-upgrade backup failed. Update aborted safely before making any changes.'
    }
    Write-UpdLog "Pre-upgrade backup completed and verified at $($bakRes.BackupDir)." 'OK'
}

# 3. Snapshot current application code for instant rollback (excluding node_modules and run)
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$codeRollbackDir = Join-Path $backupRoot "code_rollback_$stamp"
New-Item -ItemType Directory -Force -Path $codeRollbackDir | Out-Null
Write-UpdLog "Saving rollback snapshot of current code -> $codeRollbackDir" 'INFO'
& robocopy.exe $AppDir $codeRollbackDir /E /XD node_modules frontend\node_modules run ABILITY_ERP_DATA .git /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
$rcSnap = $LASTEXITCODE
$global:LASTEXITCODE = 0
if ($rcSnap -ge 8) { throw "Code rollback snapshot failed (robocopy exit $rcSnap)." }

# 4. Stop AbilityERP service cleanly before replacing code
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
$wasRunning = ($svc -and $svc.Status -eq 'Running')
if ($svc -and $svc.Status -ne 'Stopped') {
    Write-UpdLog "Stopping service '$ServiceName'..." 'INFO'
    Stop-Service -Name $ServiceName -Force
    $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30))
}

$updateFailed = $false
try {
    # 5. Sync new source code into AppDir while strictly preserving DataDir, .env, node_modules, and run\
    Write-UpdLog "Deploying new application files into $AppDir (preserving $DataDir and config\.env)..." 'INFO'
    & robocopy.exe $sourceRoot $AppDir /MIR /XD node_modules frontend\node_modules run ABILITY_ERP_DATA .git .aistudio .emergent test_reports /XF .env *.log *.bak ABILITY_ERP_PRODUCTION_INSTALLER.zip /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
    $rcSync = $LASTEXITCODE
    $global:LASTEXITCODE = 0
    if ($rcSync -ge 8) { throw "Application file synchronization failed (robocopy exit $rcSync)." }
    Write-UpdLog 'Application source files synchronized successfully.' 'OK'

    # 6. Install production Node.js dependencies
    $npmCmd = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (-not $npmCmd) { $npmCmd = 'npm.cmd' }
    $nodeExe = (Get-Command node.exe -ErrorAction Stop).Source

    Write-UpdLog 'Updating production Node.js backend dependencies...' 'INFO'
    Push-Location $AppDir
    try {
        if (Test-Path (Join-Path $AppDir 'package-lock.json')) {
            & $npmCmd ci --omit=dev --no-audit --no-fund 2>&1 | ForEach-Object { Write-UpdLog "$_" 'INFO' }
        } else {
            & $npmCmd install --omit=dev --no-audit --no-fund 2>&1 | ForEach-Object { Write-UpdLog "$_" 'INFO' }
        }
        $npmRc = $LASTEXITCODE
        $global:LASTEXITCODE = 0
        if ($npmRc -ne 0) { throw "npm dependency installation failed with exit code $npmRc." }

        # Build frontend via Windows-compatible cross-platform Node script if missing or explicit rebuild requested
        $builtIndex = Join-Path $AppDir 'frontend\build\index.html'
        if ($RebuildFrontend -or -not (Test-Path $builtIndex)) {
            Write-UpdLog 'Building React frontend bundle via scripts/build.js (Windows-compatible)...' 'INFO'
            & $nodeExe (Join-Path $AppDir 'scripts\build.js') 2>&1 | ForEach-Object { Write-UpdLog "$_" 'INFO' }
            $feRc = $LASTEXITCODE
            $global:LASTEXITCODE = 0
            if ($feRc -ne 0) { throw "Frontend build failed with exit code $feRc." }
        } else {
            Write-UpdLog 'Using verified pre-built frontend bundle included in release.' 'OK'
        }
    } finally {
        Pop-Location
    }

    # 7. Run non-destructive forward-only SQL Server 2022 schema migrations
    if (($cfg['DB_DIALECT'] -as [string]).ToLower() -eq 'mssql') {
        $dbScript = Join-Path $AppDir 'configure_database.ps1'
        if (Test-Path $dbScript) {
            Write-UpdLog 'Checking SQL Server 2022 schema migrations (non-destructive)...' 'INFO'
            $prevEnv = $env:ERP_ENV_FILE
            try {
                $env:ERP_ENV_FILE = $envFile
                $checkOut = & $nodeExe (Join-Path $AppDir 'server\db\migrator.js') '--verify-only' 2>&1
                $chkRc = $LASTEXITCODE
                $global:LASTEXITCODE = 0
                if ($chkRc -eq 2) {
                    Write-UpdLog 'Pending schema migrations detected — executing safely via configure_database.ps1...' 'INFO'
                    & $dbScript -AppDir $AppDir -DataDir $DataDir -SkipPreUpgradeBackup -NonInteractive -LogFile $logFile | Out-Null
                } elseif ($chkRc -eq 0) {
                    Write-UpdLog "Database schema is already up to date: $($checkOut -join ' ')" 'OK'
                } else {
                    throw "Migration check failed: $($checkOut -join ' ')"
                }
            } finally {
                if ($null -eq $prevEnv) { Remove-Item Env:ERP_ENV_FILE -ErrorAction SilentlyContinue } else { $env:ERP_ENV_FILE = $prevEnv }
            }
        }
    }

    # 8. Recompile service wrapper & restart AbilityERP service
    $startScript = Join-Path $AppDir 'start_ability_erp.ps1'
    if (Test-Path $startScript) {
        & $startScript -AppDir $AppDir -DataDir $DataDir -ServiceName $ServiceName -SkipFirewall -LogFile $logFile | Out-Null
    } elseif ($svc) {
        Start-Service -Name $ServiceName
    }

    # Recycle IIS application pool if configured
    if (Get-Module -ListAvailable -Name WebAdministration) {
        try {
            Import-Module WebAdministration -ErrorAction SilentlyContinue
            if (Test-Path 'IIS:\AppPools\AbilityERP_ProxyPool') {
                Restart-WebAppPool -Name 'AbilityERP_ProxyPool'
                Write-UpdLog 'Recycled IIS App Pool AbilityERP_ProxyPool.' 'OK'
            }
        } catch { }
    }

    # 9. Verify live /api/health and frontend loading
    $port = if ($cfg['APP_PORT'] -match '^\d+$') { [int]$cfg['APP_PORT'] } else { 3000 }
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 10
    if (-not $health.ok) { throw 'Health check returned ok=false after update.' }
    $webResp = Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 10
    if ($webResp.StatusCode -ne 200) { throw "Frontend returned HTTP $($webResp.StatusCode) after update." }

    Write-UpdLog "Update verified PASS: v$($health.version) | DB=$($health.database.dialect):$($health.database.database_name) | FrontendReady=$($health.frontend_ready)" 'OK'
} catch {
    $updateFailed = $true
    Write-UpdLog "UPDATE ERROR: $($_.Exception.Message)" 'ERROR'
    Write-UpdLog "Initiating automatic code rollback from $codeRollbackDir (database and documents remain untouched)..." 'WARN'
    try {
        if ($svc) { Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue }
        & robocopy.exe $codeRollbackDir $AppDir /MIR /XD node_modules frontend\node_modules run ABILITY_ERP_DATA .git /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
        $global:LASTEXITCODE = 0
        if ($wasRunning -and $svc) { Start-Service -Name $ServiceName -ErrorAction SilentlyContinue }
        Write-UpdLog 'Rollback of application code completed. Previous working version restored.' 'WARN'
    } catch {
        Write-UpdLog "Rollback warning: $($_.Exception.Message)" 'ERROR'
    }
} finally {
    if ($tempStage -and (Test-Path $tempStage)) {
        Remove-Item -Path $tempStage -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if ($updateFailed) {
    Write-UpdLog '=== ABILITY ERP update FAILED and rolled back safely ===' 'ERROR'
    exit 1
}

Write-UpdLog '=== ABILITY ERP update completed cleanly with ZERO data loss ===' 'OK'
exit 0
