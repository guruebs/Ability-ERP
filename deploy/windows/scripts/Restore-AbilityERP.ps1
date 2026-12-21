<#
  Ability ERP - Verified Backup Restore Script
  Lists backups, verifies every SHA-256 checksum & SQL .bak integrity BEFORE stopping ERP,
  takes an automatic pre_restore safety backup of current data, restores DB + documents,
  and restarts the AbilityERP Windows service.
#>
[CmdletBinding()]
param(
    [string]$Name = '',
    [string]$DataDir = '',
    [string]$AppDir = '',
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'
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
$BackupRoot = if ($cfg['BACKUP_DIR']) { $cfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }

if (-not (Test-Path $BackupRoot)) { throw "Backup directory not found: $BackupRoot" }
$all = Get-ChildItem -Path $BackupRoot -Directory | Sort-Object CreationTime -Descending
if ($all.Count -eq 0) { throw "No backups found in $BackupRoot" }

Write-Host "`nAvailable backups in ${BackupRoot}:" -ForegroundColor Cyan
$all | ForEach-Object { Write-Host ("  - {0}  ({1:yyyy-MM-dd HH:mm})" -f $_.Name, $_.LastWriteTime) }

if (-not $Name) {
    $Name = Read-Host "`nEnter backup folder name to verify and restore"
}
if (-not $Name) { throw 'No backup selected.' }

$srcDir = Join-Path $BackupRoot $Name
$manifestPath = Join-Path $srcDir 'manifest.json'
if (-not (Test-Path $manifestPath)) { throw "Invalid backup: manifest.json missing in $srcDir" }

Write-Host "`nVerifying SHA-256 checksums for $Name ..." -ForegroundColor Cyan
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
foreach ($entry in $manifest.files) {
    $fPath = Join-Path $srcDir ($entry.path.Replace('/', '\'))
    if (-not (Test-Path $fPath)) { throw "Missing backed-up file: $($entry.path)" }
    $actual = (Get-FileHash -Path $fPath -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $entry.sha256) { throw "Checksum mismatch on $($entry.path) - restore aborted safely!" }
}
Write-Host "All $($manifest.files.Count) checksums verified OK." -ForegroundColor Green

$bakFile = Get-ChildItem -Path $srcDir -Filter '*.bak' | Select-Object -First 1
$dialect = if ($cfg['DB_DIALECT']) { $cfg['DB_DIALECT'].ToLower() } else { 'json' }
if ($dialect -eq 'mssql' -and $bakFile) {
    $sqlServer = if ($cfg['MSSQL_SERVER']) { $cfg['MSSQL_SERVER'] } else { '127.0.0.1' }
    $sqlInst = $cfg['MSSQL_INSTANCE']
    $sqlPort = if ($cfg['MSSQL_PORT']) { $cfg['MSSQL_PORT'] } else { '1433' }
    $dataSource = if ($sqlInst -and $sqlInst -ne 'MSSQLSERVER') { "$sqlServer\$sqlInst" } else { "$sqlServer,$sqlPort" }
    $dbName = if ($cfg['MSSQL_DATABASE']) { $cfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
    Add-Type -AssemblyName System.Data
    $connStr = "Server=$dataSource;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Connection Timeout=30;"
    $conn = New-Object System.Data.SqlClient.SqlConnection($connStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandText = "RESTORE VERIFYONLY FROM DISK = @bakPath WITH CHECKSUM;"
        [void]$cmd.Parameters.AddWithValue('@bakPath', $bakFile.FullName)
        [void]$cmd.ExecuteNonQuery()
        Write-Host "SQL Server RESTORE VERIFYONLY passed for $($bakFile.Name)." -ForegroundColor Green
    } finally { if ($conn.State -eq 'Open') { $conn.Close() } }
}

if (-not $Yes) {
    Write-Host "`nWARNING: Restoring replaces the current database and document files with '$Name'." -ForegroundColor Yellow
    Write-Host "A 'pre_restore_*' safety backup of your current live data will be taken automatically first." -ForegroundColor Yellow
    $confirm = Read-Host "Type RESTORE to continue"
    if ($confirm -ne 'RESTORE') { Write-Host 'Restore cancelled. Nothing changed.'; exit 0 }
}

# 1. Take safety pre_restore backup
& (Join-Path $PSScriptRoot 'Backup-AbilityERP.ps1') -Kind 'pre_restore' -DataDir $DataDir -AppDir $AppDir
if ($LASTEXITCODE -ne 0) { throw 'Pre-restore safety backup failed; aborting restore.' }

# 2. Stop AbilityERP service
$svc = Get-Service -Name 'AbilityERP' -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') {
    Write-Host 'Stopping AbilityERP service...' -ForegroundColor Cyan
    Stop-Service -Name 'AbilityERP' -Force
    $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30))
}

# 3. Restore SQL Server DB if applicable
if ($dialect -eq 'mssql' -and $bakFile) {
    $sqlServer = if ($cfg['MSSQL_SERVER']) { $cfg['MSSQL_SERVER'] } else { '127.0.0.1' }
    $sqlInst = $cfg['MSSQL_INSTANCE']
    $sqlPort = if ($cfg['MSSQL_PORT']) { $cfg['MSSQL_PORT'] } else { '1433' }
    $dataSource = if ($sqlInst -and $sqlInst -ne 'MSSQLSERVER') { "$sqlServer\$sqlInst" } else { "$sqlServer,$sqlPort" }
    $dbName = if ($cfg['MSSQL_DATABASE']) { $cfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
    if ($dbName -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { throw "Unsafe database name: $dbName" }
    $connStr = "Server=$dataSource;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Connection Timeout=30;"
    $conn = New-Object System.Data.SqlClient.SqlConnection($connStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = @"
ALTER DATABASE [$dbName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE [$dbName] FROM DISK = @bakPath WITH REPLACE, STATS = 25;
ALTER DATABASE [$dbName] SET MULTI_USER;
"@
        [void]$cmd.Parameters.AddWithValue('@bakPath', $bakFile.FullName)
        [void]$cmd.ExecuteNonQuery()
        Write-Host "SQL Server database [$dbName] restored successfully." -ForegroundColor Green
    } finally { if ($conn.State -eq 'Open') { $conn.Close() } }
}

# 4. Restore files & JSON state
$srcFiles = Join-Path $srcDir 'files'
$dstFiles = Join-Path $DataDir 'files'
if (Test-Path $srcFiles) {
    New-Item -ItemType Directory -Force -Path $dstFiles | Out-Null
    & robocopy.exe $srcFiles $dstFiles /MIR /R:2 /W:1 | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Document restore robocopy failed with exit code $LASTEXITCODE" }
}
$srcJson = Join-Path $srcDir 'database\ability_erp_state.json'
if (Test-Path $srcJson) {
    $dstDb = Join-Path $DataDir 'database'
    New-Item -ItemType Directory -Force -Path $dstDb | Out-Null
    Copy-Item $srcJson (Join-Path $dstDb 'ability_erp_state.json') -Force
}

# 5. Restart AbilityERP service
if ($svc) {
    Write-Host 'Starting AbilityERP service...' -ForegroundColor Cyan
    Start-Service -Name 'AbilityERP'
}
Write-Host "`nRestore completed successfully." -ForegroundColor Green
exit 0
