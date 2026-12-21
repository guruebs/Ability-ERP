<#
  ABILITY ERP - Verified Production Database & Documents Restore Script (Windows Server 2022)
  - Lists all available timestamped backups in <BackupDir>.
  - Verifies every SHA-256 checksum in manifest.json and runs SQL Server RESTORE VERIFYONLY BEFORE stopping ERP.
  - Takes an automatic pre_restore safety backup of current live data before overwriting anything.
  - Restores SQL Server 2022 database and uploaded documents, restarts AbilityERP service, and verifies /api/health.
#>
[CmdletBinding()]
param(
    [string]$BackupName = '',
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$ServiceName = 'AbilityERP',
    [switch]$Yes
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

if (-not $DataDir) {
    foreach ($c in @('E:\ABILITY_ERP_DATA', 'D:\ABILITY_ERP_DATA', 'C:\ABILITY_ERP_DATA', (Join-Path $AppDir 'ABILITY_ERP_DATA'))) {
        if (Test-Path (Join-Path $c 'config\.env')) { $DataDir = $c; break }
    }
    if (-not $DataDir) {
        if (Test-Path 'E:\') { $DataDir = 'E:\ABILITY_ERP_DATA' }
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

$backupRoot = if ($cfg['BACKUP_DIR']) { $cfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }
if (-not (Test-Path $backupRoot)) { throw "Backup directory not found: $backupRoot" }

$all = @(Get-ChildItem -Path $backupRoot -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'manifest.json') } | Sort-Object CreationTime -Descending)
if ($all.Count -eq 0) { throw "No valid backups with manifest.json found in $backupRoot" }

Write-Host "`nAvailable ABILITY ERP backups in ${backupRoot}:" -ForegroundColor Cyan
$all | ForEach-Object { Write-Host ("  - {0,-32} ({1:yyyy-MM-dd HH:mm:ss})" -f $_.Name, $_.LastWriteTime) }

if (-not $BackupName) {
    $BackupName = (Read-Host "`nEnter exact backup folder name to verify and restore").Trim()
}
if (-not $BackupName) { throw 'No backup selected.' }

$srcDir = Join-Path $backupRoot $BackupName
$manifestPath = Join-Path $srcDir 'manifest.json'
if (-not (Test-Path $manifestPath)) { throw "Invalid backup folder: manifest.json missing in $srcDir" }

# 1. Verify every SHA-256 file hash before touching live system
Write-Host "`nVerifying SHA-256 checksums for '$BackupName'..." -ForegroundColor Cyan
$manifest = Get-Content -Path $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($entry in $manifest.files) {
    $fPath = Join-Path $srcDir ($entry.path.Replace('/', '\'))
    if (-not (Test-Path $fPath)) { throw "Missing backed-up file: $($entry.path)" }
    $actual = (Get-FileHash -Path $fPath -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $entry.sha256) { throw "SHA-256 checksum mismatch on $($entry.path) — restore aborted safely!" }
}
Write-Host "All $($manifest.files.Count) backed-up file checksums verified OK." -ForegroundColor Green

$bakFile = Get-ChildItem -Path $srcDir -Filter '*.bak' | Select-Object -First 1
$dialect = if ($cfg['DB_DIALECT']) { $cfg['DB_DIALECT'].ToLower() } else { 'mssql' }
$dbName = if ($cfg['MSSQL_DATABASE']) { $cfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
if ($dbName -notmatch '^[A-Za-z_][A-Za-z0-9_]{0,127}$') { throw "Unsafe database name: $dbName" }

$sqlServer = if ($cfg['MSSQL_SERVER']) { $cfg['MSSQL_SERVER'] } else { '127.0.0.1' }
$sqlInst = $cfg['MSSQL_INSTANCE']
$sqlPort = if ($cfg['MSSQL_PORT']) { $cfg['MSSQL_PORT'] } else { '1433' }
$dataSource = if ($sqlInst -and $sqlInst.ToUpper() -ne 'MSSQLSERVER' -and $sqlInst -notmatch '^\d+$') { "$sqlServer\$sqlInst" } else { "$sqlServer,$sqlPort" }

function New-MasterSqlConnString([string]$Source) {
    $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
    $b['Data Source'] = $Source
    $b['Initial Catalog'] = 'master'
    $b['Integrated Security'] = $true
    $b['Encrypt'] = $true
    $b['TrustServerCertificate'] = $true
    $b['Connect Timeout'] = 30
    return $b.ConnectionString
}

if ($dialect -eq 'mssql' -and $bakFile) {
    Write-Host "Running SQL Server RESTORE VERIFYONLY on $($bakFile.Name)..." -ForegroundColor Cyan
    $conn = New-Object System.Data.SqlClient.SqlConnection((New-MasterSqlConnString $dataSource))
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = "RESTORE VERIFYONLY FROM DISK = @bakPath WITH CHECKSUM;"
        [void]$cmd.Parameters.AddWithValue('@bakPath', $bakFile.FullName)
        [void]$cmd.ExecuteNonQuery()
        Write-Host "SQL Server RESTORE VERIFYONLY passed." -ForegroundColor Green
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
        $conn.Dispose()
    }
}

if (-not $Yes) {
    Write-Host "`nWARNING: Restoring replaces live database [$dbName] and uploaded files with '$BackupName'." -ForegroundColor Yellow
    Write-Host "An automatic 'pre_restore_*' backup of your current live data will be created first." -ForegroundColor Yellow
    $confirm = Read-Host 'Type RESTORE to confirm'
    if ($confirm -ne 'RESTORE') {
        Write-Host 'Restore cancelled. No live data was changed.' -ForegroundColor Gray
        return [ordered]@{ Success = $false; Cancelled = $true }
    }
}

# 2. Automatic pre_restore safety backup
$backupScript = Join-Path $PSScriptRoot 'backup_database.ps1'
if (-not (Test-Path $backupScript)) { $backupScript = Join-Path $AppDir 'backup_database.ps1' }
$preBak = & $backupScript -Kind 'pre_restore' -AppDir $AppDir -DataDir $DataDir
if (-not $preBak -or -not $preBak.Success) {
    throw 'Pre-restore safety backup failed; aborting restore to protect live data.'
}

# 3. Stop AbilityERP Windows Service
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') {
    Write-Host "Stopping Windows Service '$ServiceName'..." -ForegroundColor Cyan
    Stop-Service -Name $ServiceName -Force
    $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30))
}

# 4. Restore SQL Server 2022 database
if ($dialect -eq 'mssql' -and $bakFile) {
    Write-Host "Restoring SQL Server database [$dbName] from $($bakFile.Name)..." -ForegroundColor Cyan
    $conn = New-Object System.Data.SqlClient.SqlConnection((New-MasterSqlConnString $dataSource))
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = @"
IF DB_ID(@dbName) IS NOT NULL
    ALTER DATABASE [$dbName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE [$dbName] FROM DISK = @bakPath WITH REPLACE, CHECKSUM, STATS = 25;
ALTER DATABASE [$dbName] SET MULTI_USER;
"@
        [void]$cmd.Parameters.AddWithValue('@dbName', $dbName)
        [void]$cmd.Parameters.AddWithValue('@bakPath', $bakFile.FullName)
        [void]$cmd.ExecuteNonQuery()
        Write-Host "SQL Server database [$dbName] restored cleanly." -ForegroundColor Green
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
        $conn.Dispose()
    }
}

# 5. Restore uploaded documents & JSON state snapshot
$srcFiles = Join-Path $srcDir 'files'
$dstFiles = Join-Path $DataDir 'files'
if (Test-Path $srcFiles) {
    New-Item -ItemType Directory -Force -Path $dstFiles | Out-Null
    & robocopy.exe $srcFiles $dstFiles /MIR /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
    $rc = $LASTEXITCODE
    $global:LASTEXITCODE = 0
    if ($rc -ge 8) { throw "Document restore robocopy failed (exit code $rc)." }
    Write-Host "Uploaded documents restored to $dstFiles." -ForegroundColor Green
}

$srcJson = Join-Path $srcDir 'database\ability_erp_state.json'
if (Test-Path $srcJson) {
    $dstDb = Join-Path $DataDir 'database'
    New-Item -ItemType Directory -Force -Path $dstDb | Out-Null
    Copy-Item -Path $srcJson -Destination (Join-Path $dstDb 'ability_erp_state.json') -Force
}

# 6. Restart service and verify health
if ($svc) {
    Write-Host "Starting Windows Service '$ServiceName'..." -ForegroundColor Cyan
    Start-Service -Name $ServiceName
    Start-Sleep -Seconds 4
    $port = if ($cfg['APP_PORT'] -match '^\d+$') { [int]$cfg['APP_PORT'] } else { 3000 }
    try {
        $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 10
        if ($resp.ok) {
            Write-Host "Post-restore health check PASSED (DB=$($resp.database.dialect):$($resp.database.database_name))." -ForegroundColor Green
        }
    } catch {
        Write-Host "Warning: Service restarted; check /api/health manually: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

$global:LASTEXITCODE = 0
Write-Host "`nRestore completed successfully." -ForegroundColor Green
return [ordered]@{ Success = $true; RestoredFrom = $BackupName; PreRestoreBackup = $preBak.BackupDir }
