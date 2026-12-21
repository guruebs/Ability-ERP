<#
  Ability ERP - Automated Database & Document Backup (SQL Server 2022 + Files)
  Creates a verified timestamped backup directory containing:
    - ABILITY_ERP.bak (native SQL Server COPY_ONLY + COMPRESSION + CHECKSUM backup, verified with RESTORE VERIFYONLY)
    - files\ (all uploaded documents from E:\ABILITY_ERP_DATA\files)
    - manifest.json (SHA-256 checksums for every file)
  NEVER includes .env secrets in backup archives.
  Retains manual_* and pre_restore_* forever; prunes auto_* older than BACKUP_KEEP days.
#>
[CmdletBinding()]
param(
    [ValidateSet('manual', 'auto', 'pre_restore')][string]$Kind = 'manual',
    [string]$DataDir = '',
    [string]$AppDir = ''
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
$LogDir = if ($cfg['LOG_DIR']) { $cfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
$BackupRoot = if ($cfg['BACKUP_DIR']) { $cfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }
$FilesDir = Join-Path $DataDir 'files'
$DbDir = Join-Path $DataDir 'database'
New-Item -ItemType Directory -Force -Path $LogDir, $BackupRoot | Out-Null

$LogFile = Join-Path $LogDir 'backup.log'
function Log([string]$Msg, [string]$Lvl = 'INFO') {
    $line = '{0}  {1,-5}  {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Lvl, $Msg
    Write-Host $line -ForegroundColor $(if ($Lvl -eq 'ERROR') { 'Red' } elseif ($Lvl -eq 'WARN') { 'Yellow' } elseif ($Lvl -eq 'OK') { 'Green' } else { 'Gray' })
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$backupName = "${Kind}_${stamp}"
$destDir = Join-Path $BackupRoot $backupName
New-Item -ItemType Directory -Force -Path $destDir | Out-Null

Log "=== Starting $Kind backup: $backupName ==="

$dialect = if ($cfg['DB_DIALECT']) { $cfg['DB_DIALECT'].ToLower() } else { 'json' }
$manifestEntries = @()

if ($dialect -eq 'mssql') {
    $sqlServer = if ($cfg['MSSQL_SERVER']) { $cfg['MSSQL_SERVER'] } else { '127.0.0.1' }
    $sqlInst = $cfg['MSSQL_INSTANCE']
    $sqlPort = if ($cfg['MSSQL_PORT']) { $cfg['MSSQL_PORT'] } else { '1433' }
    $dataSource = if ($sqlInst -and $sqlInst -ne 'MSSQLSERVER') { "$sqlServer\$sqlInst" } else { "$sqlServer,$sqlPort" }
    $dbName = if ($cfg['MSSQL_DATABASE']) { $cfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
    if ($dbName -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { throw "Unsafe database name: $dbName" }

    $bakFile = Join-Path $destDir "${dbName}.bak"
    Log "Taking native SQL Server backup of [$dbName] on '$dataSource' -> $bakFile"

    Add-Type -AssemblyName System.Data
    # Use Integrated Security (Windows Admin / SYSTEM service running backup) so least-privilege runtime user needs no BACKUP DATABASE rights
    $connStr = "Server=$dataSource;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Connection Timeout=30;"
    $conn = New-Object System.Data.SqlClient.SqlConnection($connStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = "BACKUP DATABASE [$dbName] TO DISK = @bakPath WITH COPY_ONLY, COMPRESSION, CHECKSUM, INIT, STATS = 25; RESTORE VERIFYONLY FROM DISK = @bakPath WITH CHECKSUM;"
        [void]$cmd.Parameters.AddWithValue('@bakPath', $bakFile)
        [void]$cmd.ExecuteNonQuery()
        Log "SQL Server backup & RESTORE VERIFYONLY succeeded." 'OK'
    } finally {
        if ($conn.State -eq 'Open') { $conn.Close() }
    }
}

# Copy local JSON cache/state if present (useful as secondary safety copy or JSON mode primary)
if (Test-Path (Join-Path $DbDir 'ability_erp_state.json')) {
    $destDb = Join-Path $destDir 'database'
    New-Item -ItemType Directory -Force -Path $destDb | Out-Null
    Copy-Item (Join-Path $DbDir 'ability_erp_state.json') (Join-Path $destDb 'ability_erp_state.json') -Force
}

# Copy document files cleanly
if (Test-Path $FilesDir) {
    $destFiles = Join-Path $destDir 'files'
    Log "Copying document tree ($FilesDir -> $destFiles)..."
    Copy-Item -Path $FilesDir -Destination $destFiles -Recurse -Force
}

# Compute SHA-256 manifest for every backed-up file (excluding manifest itself)
Get-ChildItem -Path $destDir -Recurse -File | ForEach-Object {
    $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash.ToLower()
    $rel = $_.FullName.Substring($destDir.Length + 1).Replace('\', '/')
    $manifestEntries += [pscustomobject]@{
        path = $rel
        size_bytes = $_.Length
        sha256 = $hash
    }
}

$manifest = [pscustomobject]@{
    backup_name = $backupName
    kind = $Kind
    dialect = $dialect
    database = if ($cfg['MSSQL_DATABASE']) { $cfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
    created_at_utc = (Get-Date).ToUniversalTime().ToString('o')
    file_count = $manifestEntries.Count
    files = $manifestEntries
}
$manifestPath = Join-Path $destDir 'manifest.json'
$manifest | ConvertTo-Json -Depth 5 | Set-Content -Path $manifestPath -Encoding UTF8
Log "Manifest written ($($manifestEntries.Count) files hashed)." 'OK'

# Enforce retention ONLY for auto_* backups
if ($Kind -eq 'auto') {
    $keepDays = if ($cfg['BACKUP_KEEP'] -match '^\d+$') { [int]$cfg['BACKUP_KEEP'] } else { 30 }
    $cutoff = (Get-Date).AddDays(-$keepDays)
    Get-ChildItem -Path $BackupRoot -Directory | Where-Object {
        $_.Name -like 'auto_*' -and $_.CreationTime -lt $cutoff
    } | ForEach-Object {
        Log "Pruning expired automatic backup: $($_.Name)"
        Remove-Item -Path $_.FullName -Recurse -Force
    }
}

Log "=== Backup completed: $destDir ===" 'OK'
exit 0
