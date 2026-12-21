<#
  ABILITY ERP - Master One-Click Production Installer for Windows Server 2022
  Company  : Ability Automation Solutions Pvt. Ltd.
  Domain   : erp.abilityautomation.com
  Target   : Windows Server 2022 Standard | Node.js v20-v26+ | SQL Server 2022 Express (MSSQLSERVER)
  Layout   : Staging=E:\ABILITY_ERP_STAGING | App=E:\ABILITY_ERP | Data=E:\ABILITY_ERP_DATA

  Usage:
    .\INSTALL_ABILITY_ERP.ps1                   Full one-click production install (interactive prompts for credentials only)
    .\INSTALL_ABILITY_ERP.ps1 -Resume           Resume an interrupted installation from the last completed checkpoint
    .\INSTALL_ABILITY_ERP.ps1 -ForceFresh       Ignore any previous checkpoint and run all stages cleanly
    .\INSTALL_ABILITY_ERP.ps1 -SkipFrontendBuild Use verified pre-built frontend bundle instead of rebuilding on server
    .\INSTALL_ABILITY_ERP.ps1 -SkipIIS          Skip IIS reverse proxy setup

  NON-DESTRUCTIVE DATA PROTECTION GUARANTEES:
    - NEVER drops, deletes, or recreates existing database ABILITY_ERP.
    - NEVER overwrites existing production records, uploaded files, or existing admin passwords.
    - Preserves E:\ABILITY_ERP_DATA\config\.env secrets & custom variables across installations.
    - Creates & SHA-256 validates a timestamped SQL Server + files + code backup before touching AppDir.
#>
[CmdletBinding()]
param(
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$BackupDir = '',
    [string]$LogDir = '',
    [string]$Domain = '',
    [int]$AppPort = 0,
    [string]$SqlServer = '',
    [int]$SqlPort = 0,
    [string]$SqlInstance = '',
    [string]$SqlDatabase = '',
    [string]$SqlUser = '',
    [switch]$SkipIIS,
    [switch]$SkipFrontendBuild,
    [switch]$AutoInstallDependencies,
    [switch]$Resume,
    [switch]$ForceFresh,
    [switch]$NonInteractive
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Data

$SourceDir = [System.IO.Path]::GetFullPath($PSScriptRoot)
$Checks = New-Object System.Collections.Generic.List[object]

function Test-IsAdmin {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-IsAdmin)) {
    Write-Host '[FAIL] Administrator privileges are required. Right-click PowerShell -> Run as Administrator, then run .\INSTALL_ABILITY_ERP.ps1' -ForegroundColor Red
    exit 1
}

function ConvertFrom-SecurePlain([Security.SecureString]$Sec) {
    if ($null -eq $Sec) { return '' }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Read-DotEnvMap([string]$Path) {
    $map = [ordered]@{}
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

function Read-PromptDefault([string]$Prompt, [string]$Default) {
    if ($NonInteractive) { return $Default }
    $val = Read-Host "$Prompt [$Default]"
    if ([string]::IsNullOrWhiteSpace($val)) { return $Default }
    return $val.Trim()
}

function Read-ConfirmedSecurePassword([string]$Label, [int]$MinLength = 8) {
    while ($true) {
        $p1 = Read-Host $Label -AsSecureString
        $plain1 = ConvertFrom-SecurePlain $p1
        if ($plain1.Length -lt $MinLength) {
            Write-Host "Password must be at least $MinLength characters long. Please try again." -ForegroundColor Yellow
            continue
        }
        $p2 = Read-Host "Confirm $Label" -AsSecureString
        $plain2 = ConvertFrom-SecurePlain $p2
        if ($plain1 -ceq $plain2) {
            $plain1 = $null; $plain2 = $null
            return $p1
        }
        Write-Host 'Passwords do not match. Please try again.' -ForegroundColor Yellow
    }
}

# ---------------------------------------------------------------------------
# Resolve Production Directory Layout (defaults match E:\ABILITY_ERP & E:\ABILITY_ERP_DATA)
# ---------------------------------------------------------------------------
$defaultDrive = if (Test-Path 'E:\') { 'E:' } elseif (Test-Path 'D:\') { 'D:' } else { 'C:' }
if (-not $AppDir) {
    $AppDir = Read-PromptDefault 'Production application directory' "$defaultDrive\ABILITY_ERP"
}
if (-not $DataDir) {
    $detectedData = ''
    foreach ($c in @('E:\ABILITY_ERP_DATA', 'D:\ABILITY_ERP_DATA', 'C:\ABILITY_ERP_DATA')) {
        if (Test-Path (Join-Path $c 'config\.env')) { $detectedData = $c; break }
    }
    $defData = if ($detectedData) { $detectedData } else { "$defaultDrive\ABILITY_ERP_DATA" }
    $DataDir = Read-PromptDefault 'Persistent production data directory (separate from app)' $defData
}
$AppDir = [System.IO.Path]::GetFullPath($AppDir)
$DataDir = [System.IO.Path]::GetFullPath($DataDir)

if ($DataDir.Equals($AppDir, [StringComparison]::OrdinalIgnoreCase) -or $DataDir.StartsWith($AppDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Data directory ($DataDir) MUST NOT be inside Application directory ($AppDir)."
}

$existingEnvFile = Join-Path $DataDir 'config\.env'
$existingCfg = Read-DotEnvMap $existingEnvFile

if (-not $BackupDir) {
    $BackupDir = if ($existingCfg['BACKUP_DIR']) { $existingCfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }
}
if (-not $LogDir) {
    $LogDir = if ($existingCfg['LOG_DIR']) { $existingCfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
}
$BackupDir = [System.IO.Path]::GetFullPath($BackupDir)
$LogDir = [System.IO.Path]::GetFullPath($LogDir)

$dbDataDir = Join-Path $DataDir 'database'
$filesDataDir = Join-Path $DataDir 'files'
$configDataDir = Join-Path $DataDir 'config'
New-Item -ItemType Directory -Force -Path $AppDir, $DataDir, $configDataDir, $dbDataDir, $BackupDir, $LogDir, $filesDataDir | Out-Null

$InstallLog = Join-Path $LogDir ("install_{0}.log" -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
$LatestLog = Join-Path $LogDir 'install.log'
$StateFile = Join-Path $LogDir 'install_state.json'

function Write-InstLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } 'STEP' { 'Cyan' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    try {
        Add-Content -Path $InstallLog -Value $line -Encoding UTF8
        Add-Content -Path $LatestLog -Value $line -Encoding UTF8
    } catch { }
}

function Add-ReportItem([ValidateSet('PASS', 'WARNING', 'FAIL')][string]$Status, [string]$Category, [string]$Message) {
    $Checks.Add([pscustomobject]@{ Status = $Status; Category = $Category; Message = $Message })
    $lvl = switch ($Status) { 'PASS' { 'OK' } 'WARNING' { 'WARN' } default { 'ERROR' } }
    Write-InstLog ("[{0,-7}] {1,-28} : {2}" -f $Status, $Category, $Message) $lvl
}

# ---------------------------------------------------------------------------
# Checkpoint / Safe Resume State Management
# ---------------------------------------------------------------------------
$InstallState = [ordered]@{
    run_id          = (Get-Date -Format 'yyyyMMdd_HHmmss')
    started_at      = (Get-Date).ToString('o')
    updated_at      = (Get-Date).ToString('o')
    status          = 'IN_PROGRESS'
    source_dir      = $SourceDir
    app_dir         = $AppDir
    data_dir        = $DataDir
    completed_steps = @()
    failed_step     = ''
    last_error      = ''
    pre_install_bak = ''
    code_rollback   = ''
}

if ($ForceFresh -and (Test-Path $StateFile)) {
    Remove-Item $StateFile -Force -ErrorAction SilentlyContinue
}

if ((Test-Path $StateFile) -and -not $ForceFresh) {
    try {
        $prev = Get-Content -Path $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($prev.status -ne 'COMPLETED' -and $prev.completed_steps -and $prev.completed_steps.Count -gt 0) {
            $doResume = $Resume.IsPresent
            if (-not $doResume -and -not $NonInteractive) {
                Write-Host "`nDetected an incomplete previous installation run ($($prev.run_id))." -ForegroundColor Yellow
                Write-Host "  Completed stages : $($prev.completed_steps -join ', ')" -ForegroundColor Gray
                if ($prev.failed_step) { Write-Host "  Stopped at stage : $($prev.failed_step) ($($prev.last_error))" -ForegroundColor Yellow }
                $ans = Read-Host 'Resume from the next incomplete stage without repeating completed steps? (Y/N) [Y]'
                $doResume = ([string]::IsNullOrWhiteSpace($ans) -or $ans.Trim().ToUpper() -eq 'Y')
            }
            if ($doResume) {
                $InstallState.run_id = $prev.run_id
                $InstallState.started_at = $prev.started_at
                $InstallState.completed_steps = @($prev.completed_steps)
                $InstallState.pre_install_bak = [string]$prev.pre_install_bak
                $InstallState.code_rollback = [string]$prev.code_rollback
                Write-InstLog "Resuming installation run $($InstallState.run_id). Preserved completed stages: $($InstallState.completed_steps -join ', ')" 'OK'
            }
        }
    } catch { }
}

function Save-InstallState {
    $InstallState.updated_at = (Get-Date).ToString('o')
    $InstallState | ConvertTo-Json -Depth 5 | Set-Content -Path $StateFile -Encoding UTF8
}

function Test-StageDone([string]$StageName) {
    return ($InstallState.completed_steps -contains $StageName)
}

function Complete-Stage([string]$StageName) {
    if (-not ($InstallState.completed_steps -contains $StageName)) {
        $InstallState.completed_steps = @($InstallState.completed_steps) + $StageName
    }
    $InstallState.failed_step = ''
    $InstallState.last_error = ''
    Save-InstallState
}

function Fail-Stage([string]$StageName, [string]$ErrMsg) {
    $InstallState.status = 'FAILED'
    $InstallState.failed_step = $StageName
    $InstallState.last_error = $ErrMsg
    Save-InstallState
    Write-InstLog "STAGE '$StageName' FAILED: $ErrMsg" 'ERROR'
    Write-InstLog "Safe Resume available: fix the reported issue and re-run .\INSTALL_ABILITY_ERP.ps1 -Resume" 'WARN'
    if ($InstallState.code_rollback) {
        Write-InstLog "Code Rollback available: .\ROLLBACK_ABILITY_ERP.ps1 -CodeSnapshotName $(Split-Path $InstallState.code_rollback -Leaf)" 'WARN'
    }
}

Write-InstLog '================================================================================' 'STEP'
Write-InstLog '  ABILITY ERP - ONE-CLICK PRODUCTION DEPLOYMENT (WINDOWS SERVER 2022)' 'STEP'
Write-InstLog "  Staging Source : $SourceDir" 'INFO'
Write-InstLog "  Production App : $AppDir" 'INFO'
Write-InstLog "  Persistent Data: $DataDir" 'INFO'
Write-InstLog "  Backups / Logs : $BackupDir | $LogDir" 'INFO'
Write-InstLog '================================================================================' 'STEP'

$currentStage = 'preflight'
$nodeExe = ''
$npmCmd = ''
$envResult = $null
$dbResult = $null
$svcResult = $null
$iisResult = $null
$adminUsername = 'admin'
$adminFullName = 'System Administrator'
$adminEmail = ''
$adminPasswordSecure = $null
$sqlPasswordSecure = $null

try {
    # =========================================================================
    # STAGE 1-5: OS, Node.js, npm, Disk Space, SQL Connectivity & Directories
    # =========================================================================
    $currentStage = 'preflight'
    Write-InstLog '--- [1/11] Checking Windows Server 2022, Node.js/npm, Disk Space & Directories ---' 'STEP'

    $os = Get-CimInstance Win32_OperatingSystem
    $buildNum = [int]$os.BuildNumber
    if ($os.Caption -match 'Server 2022' -or $buildNum -ge 20348) {
        Add-ReportItem 'PASS' 'Windows Server OS' "$($os.Caption) (Build $buildNum)"
    } else {
        Add-ReportItem 'WARNING' 'Windows Server OS' "$($os.Caption) (Build $buildNum) — target environment is Windows Server 2022"
    }

    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCmd -and (Test-Path 'C:\Program Files\nodejs\node.exe')) {
        $env:Path = "C:\Program Files\nodejs;$env:Path"
        $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    }
    if (-not $nodeCmd) {
        throw 'Node.js 20+ (e.g. v20 LTS or v26.13.1) is not installed on PATH. Install Node.js and re-run .\INSTALL_ABILITY_ERP.ps1'
    }
    $nodeExe = $nodeCmd.Source
    $nodeVer = (& $nodeExe -v).Trim()
    $nodeMaj = [int]($nodeVer.TrimStart('v').Split('.')[0])
    if ($nodeMaj -lt 20) {
        throw "Node.js $nodeVer detected; Node.js 20+ is required."
    }
    Add-ReportItem 'PASS' 'Node.js Runtime' "$nodeVer ($nodeExe)"

    $npmCmdObj = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCmdObj) { throw 'npm.cmd not found on PATH.' }
    $npmCmd = $npmCmdObj.Source
    $npmVer = (& $npmCmd -v).Trim()
    $global:LASTEXITCODE = 0
    Add-ReportItem 'PASS' 'npm CLI' "v$npmVer ($npmCmd)"

    $cscExe = @(
        "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
        "$env:SystemRoot\Microsoft.NET\Framework\v4.0.30319\csc.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $cscExe) { throw '.NET Framework 4.x csc.exe not found (required for native Windows Service).' }
    Add-ReportItem 'PASS' '.NET Service Compiler' "Found $cscExe"

    $checkedDrives = New-Object System.Collections.Generic.HashSet[string]
    foreach ($dirPath in @($AppDir, $DataDir, $BackupDir)) {
        $dl = $dirPath.Substring(0, 1).ToUpper()
        if (-not $checkedDrives.Add($dl)) { continue }
        $drv = Get-PSDrive -Name $dl -ErrorAction SilentlyContinue
        if ($drv) {
            $freeGb = [Math]::Round($drv.Free / 1GB, 2)
            if ($freeGb -ge 10) {
                Add-ReportItem 'PASS' "Disk Space (${dl}:)" "${freeGb} GB free"
            } elseif ($freeGb -ge 5) {
                Add-ReportItem 'WARNING' "Disk Space (${dl}:)" "${freeGb} GB free (10+ GB recommended)"
            } else {
                throw "Insufficient disk space on ${dl}: (${freeGb} GB free, at least 5 GB required)."
            }
        }
    }

    # Verify cross-platform frontend build fix is present in staging source
    $runCracoSrc = Join-Path $SourceDir 'frontend\scripts\run-craco.js'
    if (-not (Test-Path $runCracoSrc)) {
        throw "Staging source is missing Windows-compatible runner: $runCracoSrc. Extract the latest deployment package first."
    }
    Add-ReportItem 'PASS' 'Production Directories' "App=$AppDir | Data=$DataDir | Backups=$BackupDir | Logs=$LogDir"
    Complete-Stage 'preflight'

    # =========================================================================
    # COLLECT PRODUCTION CONFIGURATION (preserving existing .env secrets)
    # =========================================================================
    $currentStage = 'collect_config'
    Write-InstLog '--- [2/11] Resolving Production Configuration (preserving existing secrets) ---' 'STEP'

    if (-not $Domain) {
        $defDom = if ($existingCfg['ERP_DOMAIN']) { $existingCfg['ERP_DOMAIN'] } else { 'erp.abilityautomation.com' }
        $Domain = Read-PromptDefault 'Production domain name' $defDom
    }
    if ($AppPort -le 0) {
        $defPort = if ($existingCfg['APP_PORT']) { $existingCfg['APP_PORT'] } else { '3000' }
        $pStr = Read-PromptDefault 'Internal application port (behind IIS)' $defPort
        if (-not [int]::TryParse($pStr, [ref]$AppPort) -or $AppPort -lt 1024 -or $AppPort -gt 65535) {
            throw "Invalid application port: $pStr"
        }
    }
    if (-not $SqlServer) {
        $defSql = if ($existingCfg['MSSQL_SERVER']) { $existingCfg['MSSQL_SERVER'] } else { '127.0.0.1' }
        $SqlServer = Read-PromptDefault 'SQL Server 2022 host/IP' $defSql
    }
    if ($SqlPort -le 0) {
        $SqlPort = if ($existingCfg['MSSQL_PORT'] -match '^\d+$') { [int]$existingCfg['MSSQL_PORT'] } else { 1433 }
    }
    if (-not $SqlInstance) {
        $SqlInstance = if ($existingCfg['MSSQL_INSTANCE']) { $existingCfg['MSSQL_INSTANCE'] } else { 'MSSQLSERVER' }
    }
    if (-not $SqlDatabase) {
        $defDb = if ($existingCfg['MSSQL_DATABASE']) { $existingCfg['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
        $SqlDatabase = Read-PromptDefault 'SQL Server database name' $defDb
    }
    if (-not $SqlUser) {
        $defUser = if ($existingCfg['MSSQL_USER']) { $existingCfg['MSSQL_USER'] } else { 'ability_erp_app' }
        $SqlUser = Read-PromptDefault 'SQL Server application login' $defUser
    }

    if (-not $NonInteractive) {
        if ($existingCfg['MSSQL_PASSWORD']) {
            Write-Host "Existing SQL password for '$SqlUser' detected in $existingEnvFile." -ForegroundColor Green
            $keepPw = Read-PromptDefault "Preserve existing SQL password for '$SqlUser'? (Y/N)" 'Y'
            if ($keepPw.ToUpper() -ne 'Y') {
                $sqlPasswordSecure = Read-ConfirmedSecurePassword "New SQL password for '$SqlUser'" 8
            }
        } else {
            Write-Host "`nEnter SQL Server password for application login '$SqlUser':" -ForegroundColor Cyan
            $sqlPasswordSecure = Read-ConfirmedSecurePassword "SQL password for '$SqlUser'" 8
        }
    }

    # Check TCP connectivity to SQL Server before proceeding
    $sqlSvcName = if ($SqlInstance -and $SqlInstance.ToUpper() -ne 'MSSQLSERVER') { "MSSQL`$$SqlInstance" } else { 'MSSQLSERVER' }
    $localSqlSvc = Get-Service -Name $sqlSvcName -ErrorAction SilentlyContinue
    if ($localSqlSvc -and $localSqlSvc.Status -ne 'Running') {
        Write-InstLog "Starting local SQL Server service '$sqlSvcName'..." 'WARN'
        Start-Service -Name $sqlSvcName
        $localSqlSvc.WaitForStatus('Running', (New-TimeSpan -Seconds 30))
    }
    $tcpTest = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $tcpTest.BeginConnect($SqlServer, $SqlPort, $null, $null)
        if (-not ($ar.AsyncWaitHandle.WaitOne(4000, $false) -and $tcpTest.Connected)) {
            throw "Cannot reach SQL Server at ${SqlServer}:${SqlPort}. Verify SQL Server 2022 Express TCP/IP port 1433 is enabled."
        }
        Add-ReportItem 'PASS' 'SQL Server Reachability' "Connected to TCP ${SqlServer}:${SqlPort} ($sqlSvcName)"
    } finally {
        $tcpTest.Close()
    }

    # Microsoft 365 Email prompt (only if not already configured in existing .env)
    $emailProvider = if ($existingCfg['EMAIL_PROVIDER']) { $existingCfg['EMAIL_PROVIDER'] } else { 'microsoft_graph' }
    $graphTenantId = ''
    $graphClientId = ''
    $graphClientSecretSecure = $null
    $graphSenderEmail = if ($existingCfg['MS_GRAPH_SENDER_EMAIL']) { $existingCfg['MS_GRAPH_SENDER_EMAIL'] } else { 'sales@ability-automation.com' }
    $smtpHost = if ($existingCfg['SMTP_HOST']) { $existingCfg['SMTP_HOST'] } else { 'smtp.office365.com' }
    $smtpPort = if ($existingCfg['SMTP_PORT'] -match '^\d+$') { [int]$existingCfg['SMTP_PORT'] } else { 587 }
    $smtpUser = if ($existingCfg['SMTP_USER']) { $existingCfg['SMTP_USER'] } else { 'sales@ability-automation.com' }
    $smtpFrom = if ($existingCfg['SMTP_FROM']) { $existingCfg['SMTP_FROM'] } else { 'sales@ability-automation.com' }
    $smtpEncryption = if ($existingCfg['SMTP_ENCRYPTION']) { $existingCfg['SMTP_ENCRYPTION'] } else { 'STARTTLS' }
    $smtpPasswordSecure = $null

    $hasExistingEmail = [bool](($existingCfg['MS_GRAPH_TENANT_ID'] -and $existingCfg['MS_GRAPH_CLIENT_ID'] -and $existingCfg['MS_GRAPH_CLIENT_SECRET']) -or ($existingCfg['SMTP_PASSWORD']))
    if (-not $NonInteractive -and -not $hasExistingEmail) {
        Write-Host "`n--- Microsoft 365 Email Integration ($graphSenderEmail) ---" -ForegroundColor Cyan
        $emailChoice = Read-PromptDefault 'Configure Microsoft 365 email credentials now? (graph / smtp / later)' 'later'
        if ($emailChoice.ToLower() -eq 'graph') {
            $emailProvider = 'microsoft_graph'
            $graphTenantId = Read-PromptDefault 'Microsoft Entra Directory (Tenant) ID' ''
            $graphClientId = Read-PromptDefault 'Microsoft Entra Application (Client) ID' ''
            $graphSenderEmail = Read-PromptDefault 'Microsoft 365 sender mailbox' 'sales@ability-automation.com'
            if ($graphTenantId -and $graphClientId) {
                $graphClientSecretSecure = Read-Host 'Microsoft Entra Client Secret (masked)' -AsSecureString
            }
        } elseif ($emailChoice.ToLower() -eq 'smtp') {
            $emailProvider = 'smtp'
            $smtpHost = Read-PromptDefault 'SMTP Host' 'smtp.office365.com'
            $smtpUser = Read-PromptDefault 'SMTP Username' 'sales@ability-automation.com'
            $smtpFrom = Read-PromptDefault 'SMTP From Address' 'sales@ability-automation.com'
            $smtpPasswordSecure = Read-Host "SMTP Password for '$smtpUser' (masked)" -AsSecureString
        }
    } elseif ($hasExistingEmail) {
        Write-InstLog 'Preserving existing Microsoft 365 / SMTP email credentials from config\.env.' 'OK'
    }

    # Initial Admin account (STRICTLY optional — existing production DB admin accounts are NEVER reset)
    $adminEmail = "admin@$Domain"
    if (-not $NonInteractive) {
        Write-Host "`n--- Administrator Account Safety ---" -ForegroundColor Cyan
        Write-Host 'Existing administrator accounts & passwords in ABILITY_ERP are NEVER overwritten.' -ForegroundColor Gray
        $provChoice = Read-PromptDefault 'Provision a NEW initial admin only if database has no admin password yet? (Y/N)' 'N'
        if ($provChoice.ToUpper() -eq 'Y') {
            $adminUsername = Read-PromptDefault 'Initial administrator username' 'admin'
            $adminFullName = Read-PromptDefault 'Initial administrator full name' 'System Administrator'
            $adminEmail = Read-PromptDefault 'Initial administrator email' "admin@$Domain"
            $adminPasswordSecure = Read-ConfirmedSecurePassword "Initial admin password for '$adminUsername'" 8
        }
    }
    Complete-Stage 'collect_config'

    # =========================================================================
    # STAGE 6-7: Timestamped Pre-Install Backup + SHA-256 & SQL Verification
    # =========================================================================
    $currentStage = 'pre_install_backup'
    if (Test-StageDone 'pre_install_backup') {
        Write-InstLog "--- [3/11] Skipping pre-install backup (already verified in resume state: $($InstallState.pre_install_bak)) ---" 'OK'
        Add-ReportItem 'PASS' 'Pre-Install Backup' "Verified backup from resumed run: $($InstallState.pre_install_bak)"
    } else {
        Write-InstLog '--- [3/11] Creating & Validating Timestamped Pre-Install Backup ---' 'STEP'
        $backupScript = Join-Path $SourceDir 'backup_database.ps1'
        $bakRes = & $backupScript `
            -Kind 'pre_install' `
            -AppDir $SourceDir `
            -DataDir $DataDir `
            -BackupDir $BackupDir `
            -SqlServer $SqlServer `
            -SqlPort $SqlPort `
            -SqlInstance $SqlInstance `
            -SqlDatabase $SqlDatabase `
            -LogFile $InstallLog

        if (-not $bakRes -or -not $bakRes.Success) {
            throw 'Pre-install backup did not complete cleanly. Aborting installation to protect existing production data.'
        }

        # Independently validate manifest.json SHA-256 checksums
        $man = Get-Content -Path $bakRes.ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($entry in $man.files) {
            $fp = Join-Path $bakRes.BackupDir ($entry.path.Replace('/', '\'))
            if (-not (Test-Path $fp)) { throw "Backup validation failed: missing file $($entry.path)" }
            $actualSha = (Get-FileHash -Path $fp -Algorithm SHA256).Hash.ToLower()
            if ($actualSha -ne $entry.sha256) { throw "Backup validation failed: SHA-256 mismatch on $($entry.path)" }
        }
        $InstallState.pre_install_bak = $bakRes.BackupDir

        # Snapshot existing production application code if E:\ABILITY_ERP already has server.js
        if ((Test-Path (Join-Path $AppDir 'server.js')) -and -not $SourceDir.Equals($AppDir, [StringComparison]::OrdinalIgnoreCase)) {
            $snapDir = Join-Path $BackupDir ("code_rollback_{0}" -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
            New-Item -ItemType Directory -Force -Path $snapDir | Out-Null
            Write-InstLog "Snapshotting existing application code ($AppDir -> $snapDir) for instant rollback..." 'INFO'
            & robocopy.exe $AppDir $snapDir /E /XD node_modules frontend\node_modules run ABILITY_ERP_DATA .git /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
            $rcSnap = $LASTEXITCODE
            $global:LASTEXITCODE = 0
            if ($rcSnap -ge 8) { throw "Existing code snapshot failed (robocopy exit $rcSnap)." }
            $InstallState.code_rollback = $snapDir
        }

        Add-ReportItem 'PASS' 'Pre-Install Backup & Verify' "Verified '$($bakRes.BackupName)' ($($bakRes.FileCount) files SHA-256 checked, SqlVerified=$($bakRes.SqlVerified))"
        Complete-Stage 'pre_install_backup'
    }

    # =========================================================================
    # STAGE 8: Configure / Preserve Production Environment (.env + NTFS ACLs)
    # =========================================================================
    $currentStage = 'configure_env'
    Write-InstLog '--- [4/11] Configuring & Preserving Production Environment (config\.env) ---' 'STEP'
    $envScript = Join-Path $SourceDir 'configure_environment.ps1'
    $useIIS = (-not $SkipIIS.IsPresent)
    $envResult = & $envScript `
        -AppDir $AppDir `
        -DataDir $DataDir `
        -BackupDir $BackupDir `
        -LogDir $LogDir `
        -Domain $Domain `
        -AppPort $AppPort `
        -SqlServer $SqlServer `
        -SqlPort $SqlPort `
        -SqlInstance $SqlInstance `
        -SqlDatabase $SqlDatabase `
        -SqlUser $SqlUser `
        -SqlPasswordSecure $sqlPasswordSecure `
        -UseIIS $useIIS `
        -EmailProvider $emailProvider `
        -GraphTenantId $graphTenantId `
        -GraphClientId $graphClientId `
        -GraphClientSecretSecure $graphClientSecretSecure `
        -GraphSenderEmail $graphSenderEmail `
        -SmtpHost $smtpHost `
        -SmtpPort $smtpPort `
        -SmtpUser $smtpUser `
        -SmtpFrom $smtpFrom `
        -SmtpEncryption $smtpEncryption `
        -SmtpPasswordSecure $smtpPasswordSecure `
        -LogFile $InstallLog `
        -NonInteractive

    Add-ReportItem 'PASS' 'Environment Configuration' "Saved with restricted ACLs at $($envResult.EnvFile) (ExistedBefore=$($envResult.ExistedBefore))"
    Complete-Stage 'configure_env'

    # =========================================================================
    # STAGE 9: Sync Application Files (E:\ABILITY_ERP_STAGING -> E:\ABILITY_ERP)
    # =========================================================================
    $currentStage = 'copy_app'
    if (Test-StageDone 'copy_app') {
        Write-InstLog '--- [5/11] Skipping application file copy (already completed in resumed run) ---' 'OK'
    } else {
        Write-InstLog "--- [5/11] Deploying Application Source ($SourceDir -> $AppDir) ---" 'STEP'
        # Stop existing AbilityERP Windows service before copying files so nothing is locked
        $existingSvc = Get-Service -Name 'AbilityERP' -ErrorAction SilentlyContinue
        if ($existingSvc -and $existingSvc.Status -ne 'Stopped') {
            Write-InstLog "Stopping running 'AbilityERP' service before deploying files..." 'INFO'
            Stop-Service -Name 'AbilityERP' -Force -ErrorAction SilentlyContinue
            try { $existingSvc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30)) } catch { }
        }

        if (-not $SourceDir.Equals($AppDir, [StringComparison]::OrdinalIgnoreCase)) {
            & robocopy.exe $SourceDir $AppDir /E /XD node_modules frontend\node_modules run ABILITY_ERP_DATA .git .aistudio .emergent test_reports build_next build_old /XF .env *.log *.bak ABILITY_ERP_PRODUCTION_INSTALLER.zip /R:2 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
            $rcCopy = $LASTEXITCODE
            $global:LASTEXITCODE = 0
            if ($rcCopy -ge 8) { throw "Application copy failed ($SourceDir -> $AppDir, robocopy exit $rcCopy)." }
            Write-InstLog "Synchronized application files into $AppDir (preserved $DataDir)." 'OK'
        } else {
            Write-InstLog "Installing directly in $AppDir." 'INFO'
        }
        Complete-Stage 'copy_app'
    }

    # =========================================================================
    # STAGE 10: Install Backend Production Dependencies (npm ci --omit=dev)
    # =========================================================================
    $currentStage = 'backend_deps'
    if (Test-StageDone 'backend_deps' -and (Test-Path (Join-Path $AppDir 'node_modules\express\package.json'))) {
        Write-InstLog '--- [6/11] Skipping backend npm install (already completed in resumed run) ---' 'OK'
        Add-ReportItem 'PASS' 'Backend Dependencies' "Verified node_modules in $AppDir (resumed)"
    } else {
        Write-InstLog '--- [6/11] Installing Backend Production Dependencies (npm ci --omit=dev) ---' 'STEP'
        Push-Location $AppDir
        try {
            if (Test-Path (Join-Path $AppDir 'package-lock.json')) {
                & $npmCmd ci --omit=dev --no-audit --no-fund 2>&1 | ForEach-Object { Write-InstLog "$_" 'INFO' }
                $beRc = $LASTEXITCODE
                $global:LASTEXITCODE = 0
                if ($beRc -ne 0) {
                    Write-InstLog "npm ci exited with code $beRc; falling back to npm install --omit=dev..." 'WARN'
                    & $npmCmd install --omit=dev --no-audit --no-fund 2>&1 | ForEach-Object { Write-InstLog "$_" 'INFO' }
                    $beRc = $LASTEXITCODE
                    $global:LASTEXITCODE = 0
                }
            } else {
                & $npmCmd install --omit=dev --no-audit --no-fund 2>&1 | ForEach-Object { Write-InstLog "$_" 'INFO' }
                $beRc = $LASTEXITCODE
                $global:LASTEXITCODE = 0
            }
            if ($beRc -ne 0) { throw "Backend npm installation failed with exit code $beRc." }
        } finally {
            Pop-Location
        }
        Add-ReportItem 'PASS' 'Backend Dependencies' "Production node_modules installed cleanly in $AppDir"
        Complete-Stage 'backend_deps'
    }

    # =========================================================================
    # STAGE 11-12: Install Frontend Build Dependencies & Build React Production Bundle
    # =========================================================================
    $currentStage = 'frontend_build'
    $builtIndex = Join-Path $AppDir 'frontend\build\index.html'
    if ($SkipFrontendBuild -and (Test-Path $builtIndex)) {
        Write-InstLog '--- [7/11] Using verified pre-built React frontend bundle (-SkipFrontendBuild) ---' 'OK'
        Add-ReportItem 'PASS' 'Frontend Build' "Using pre-built bundle at $builtIndex"
        Complete-Stage 'frontend_build'
    } elseif (Test-StageDone 'frontend_build' -and (Test-Path $builtIndex)) {
        Write-InstLog '--- [7/11] Skipping React frontend build (already completed in resumed run) ---' 'OK'
        Add-ReportItem 'PASS' 'Frontend Build' "Ready at $builtIndex (resumed)"
    } else {
        Write-InstLog '--- [7/11] Installing Frontend Build Dependencies & Building React Frontend (Windows-Compatible) ---' 'STEP'
        $frontendDir = Join-Path $AppDir 'frontend'
        $cracoPkg = Join-Path $frontendDir 'node_modules\@craco\craco\package.json'

        # Temporarily ensure NODE_ENV is NOT 'production' during frontend npm install so devDependencies (@craco/craco, tailwindcss) install cleanly!
        $prevNodeEnv = $env:NODE_ENV
        $prevNpmProd = $env:NPM_CONFIG_PRODUCTION
        Push-Location $frontendDir
        try {
            $env:NODE_ENV = 'development'
            $env:NPM_CONFIG_PRODUCTION = 'false'
            if (-not (Test-Path $cracoPkg)) {
                Write-InstLog "Installing frontend build dependencies in $frontendDir..." 'INFO'
                $feInstRc = 1
                if (Test-Path (Join-Path $frontendDir 'package-lock.json')) {
                    & $npmCmd ci --include=dev --legacy-peer-deps --no-audit --no-fund 2>&1 | ForEach-Object { Write-InstLog "$_" 'INFO' }
                    $feInstRc = $LASTEXITCODE
                    $global:LASTEXITCODE = 0
                }
                if ($feInstRc -ne 0 -or -not (Test-Path $cracoPkg)) {
                    Write-InstLog 'Running npm install --include=dev --legacy-peer-deps in frontend\...' 'INFO'
                    & $npmCmd install --include=dev --legacy-peer-deps --no-audit --no-fund --loglevel=error 2>&1 | ForEach-Object { Write-InstLog "$_" 'INFO' }
                    $feInstRc = $LASTEXITCODE
                    $global:LASTEXITCODE = 0
                }
                if ($feInstRc -ne 0 -or -not (Test-Path $cracoPkg)) {
                    throw "Frontend dependency installation failed (exit $feInstRc)."
                }
            }
            Add-ReportItem 'PASS' 'Frontend Dependencies' "Build dependencies ready in $frontendDir\node_modules"
        } finally {
            Pop-Location
            if ($null -eq $prevNodeEnv) { Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue } else { $env:NODE_ENV = $prevNodeEnv }
            if ($null -eq $prevNpmProd) { Remove-Item Env:NPM_CONFIG_PRODUCTION -ErrorAction SilentlyContinue } else { $env:NPM_CONFIG_PRODUCTION = $prevNpmProd }
        }

        Write-InstLog 'Building React frontend via cross-platform scripts\build.js (NODE_ENV/BABEL_ENV handled inside Node)...' 'INFO'
        Push-Location $AppDir
        try {
            & $nodeExe (Join-Path $AppDir 'scripts\build.js') 2>&1 | ForEach-Object { Write-InstLog "$_" 'INFO' }
            $feBuildRc = $LASTEXITCODE
            $global:LASTEXITCODE = 0
            if ($feBuildRc -ne 0 -or -not (Test-Path $builtIndex)) {
                throw "React production frontend build failed (exit $feBuildRc)."
            }
        } finally {
            Pop-Location
        }
        Add-ReportItem 'PASS' 'Frontend Build' "React production bundle built cleanly -> $builtIndex"
        Complete-Stage 'frontend_build'
    }

    # =========================================================================
    # STAGE 13-14: Verify SQL Server 2022 Connection & Apply Safe Idempotent Migrations
    # =========================================================================
    $currentStage = 'database_migrate'
    if (Test-StageDone 'database_migrate') {
        Write-InstLog '--- [8/11] Skipping SQL Server migrations (already verified & applied in resumed run) ---' 'OK'
        Add-ReportItem 'PASS' 'SQL Server 2022 Migrations' "Already verified & applied in resumed run (idempotent)"
    } else {
        Write-InstLog '--- [8/11] Verifying SQL Server 2022 Connection & Applying Non-Destructive Migrations ---' 'STEP'
        $dbScript = Join-Path $AppDir 'configure_database.ps1'
        $dbResult = & $dbScript `
            -AppDir $AppDir `
            -DataDir $DataDir `
            -SqlServer $envResult.SqlServer `
            -SqlPort $envResult.SqlPort `
            -SqlInstance $envResult.SqlInstance `
            -SqlDatabase $envResult.SqlDatabase `
            -SqlUser $envResult.SqlUser `
            -SqlPasswordSecure $sqlPasswordSecure `
            -SkipPreUpgradeBackup `
            -LogFile $InstallLog `
            -NonInteractive:$NonInteractive

        Add-ReportItem 'PASS' 'SQL Server 2022 Setup' "[$($dbResult.Database)] ONLINE ($($dbResult.TableCountAfter) tables, $($dbResult.MigrationCount) migrations; ExistedBefore=$($dbResult.ExistedBefore))"
        Complete-Stage 'database_migrate'
    }

    # =========================================================================
    # STAGE 15: Preserve Existing Administrator Accounts (Never Reset Existing Passwords)
    # =========================================================================
    $currentStage = 'provision_admin'
    Write-InstLog '--- [9/11] Verifying Administrator Account Safety ---' 'STEP'
    $adminPlain = if ($null -ne $adminPasswordSecure) { ConvertFrom-SecurePlain $adminPasswordSecure } else { '' }
    $provisionScript = Join-Path $AppDir 'scripts\provision-admin.js'
    if ($adminPlain -and (Test-Path $provisionScript)) {
        $prevEnv = $env:ERP_ENV_FILE
        $prevU = $env:ERP_INITIAL_ADMIN_USERNAME
        $prevF = $env:ERP_INITIAL_ADMIN_FULLNAME
        $prevE = $env:ERP_INITIAL_ADMIN_EMAIL
        $prevP = $env:ERP_INITIAL_ADMIN_PASSWORD
        try {
            $env:ERP_ENV_FILE = $envResult.EnvFile
            $env:ERP_INITIAL_ADMIN_USERNAME = $adminUsername
            $env:ERP_INITIAL_ADMIN_FULLNAME = $adminFullName
            $env:ERP_INITIAL_ADMIN_EMAIL = $adminEmail
            $env:ERP_INITIAL_ADMIN_PASSWORD = $adminPlain
            $provOut = & $nodeExe $provisionScript 2>&1
            $provRc = $LASTEXITCODE
            $global:LASTEXITCODE = 0
            foreach ($l in $provOut) { Write-InstLog "$l" $(if ($provRc -eq 0) { 'INFO' } else { 'ERROR' }) }
            if ($provRc -ne 0) { throw "Administrator provisioning failed (exit $provRc)." }
            Add-ReportItem 'PASS' 'Administrator Account' "Verified '$adminUsername' (existing production passwords never overwritten)"
        } finally {
            if ($null -eq $prevEnv) { Remove-Item Env:ERP_ENV_FILE -ErrorAction SilentlyContinue } else { $env:ERP_ENV_FILE = $prevEnv }
            if ($null -eq $prevU) { Remove-Item Env:ERP_INITIAL_ADMIN_USERNAME -ErrorAction SilentlyContinue } else { $env:ERP_INITIAL_ADMIN_USERNAME = $prevU }
            if ($null -eq $prevF) { Remove-Item Env:ERP_INITIAL_ADMIN_FULLNAME -ErrorAction SilentlyContinue } else { $env:ERP_INITIAL_ADMIN_FULLNAME = $prevF }
            if ($null -eq $prevE) { Remove-Item Env:ERP_INITIAL_ADMIN_EMAIL -ErrorAction SilentlyContinue } else { $env:ERP_INITIAL_ADMIN_EMAIL = $prevE }
            if ($null -eq $prevP) { Remove-Item Env:ERP_INITIAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue } else { $env:ERP_INITIAL_ADMIN_PASSWORD = $prevP }
        }
    } else {
        Add-ReportItem 'PASS' 'Administrator Account' 'Preserved existing production administrator accounts & passwords untouched'
    }
    $adminPlain = $null
    Complete-Stage 'provision_admin'

    # =========================================================================
    # STAGE 16-17: Configure Windows Service, Auto-Start, Crash Recovery & Watchdog
    # =========================================================================
    $currentStage = 'windows_service'
    Write-InstLog '--- [10/11] Configuring Windows Service, Auto-Start, Crash Recovery & IIS Reverse Proxy ---' 'STEP'
    $startScript = Join-Path $AppDir 'start_ability_erp.ps1'
    $svcResult = & $startScript -AppDir $AppDir -DataDir $DataDir -LogFile $InstallLog
    Add-ReportItem 'PASS' 'Windows Service' "Service '$($svcResult.ServiceName)' Running (Auto-start + Crash Recovery + Watchdog + NightlyBackup)"
    Complete-Stage 'windows_service'

    # =========================================================================
    # STAGE 18-19: Configure IIS Reverse Proxy & HTTPS Prerequisites
    # =========================================================================
    $currentStage = 'iis_proxy'
    if ($useIIS) {
        try {
            $iisScript = Join-Path $AppDir 'configure_iis.ps1'
            $iisResult = & $iisScript -Domain $envResult.Domain -AppPort $envResult.AppPort -LogFile $InstallLog -AutoInstallModules:$AutoInstallDependencies
            if ($iisResult.SiteConfigured -and $iisResult.UrlRewriteReady -and $iisResult.ArrReady) {
                Add-ReportItem 'PASS' 'IIS Reverse Proxy' "Site 'AbilityERP' proxying $($envResult.Domain) -> 127.0.0.1:$($envResult.AppPort)"
            } else {
                Add-ReportItem 'WARNING' 'IIS Reverse Proxy' "Site configured; missing module(s): URLRewrite=$($iisResult.UrlRewriteReady), ARR=$($iisResult.ArrReady)"
            }
            if ($iisResult.SslBound) {
                Add-ReportItem 'PASS' 'HTTPS / SSL Binding' "HTTPS:443 bound ($($iisResult.CertSubject), expires $($iisResult.CertExpiry))"
            } else {
                Add-ReportItem 'WARNING' 'HTTPS / SSL Binding' "No TLS cert found for $($envResult.Domain). Import PFX or run win-acme, then re-run configure_iis.ps1."
            }
        } catch {
            Add-ReportItem 'WARNING' 'IIS Reverse Proxy' "IIS configuration warning: $($_.Exception.Message)"
        }
    } else {
        Add-ReportItem 'WARNING' 'IIS Reverse Proxy' 'Skipped via -SkipIIS switch'
    }
    Complete-Stage 'iis_proxy'

    # =========================================================================
    # STAGE 20-21: Complete Automated Verification Suite & Final Report
    # =========================================================================
    $currentStage = 'verify'
    Write-InstLog '--- [11/11] Running Complete Post-Installation Verification (VERIFY_ABILITY_ERP.ps1) ---' 'STEP'
    $verifyScript = Join-Path $AppDir 'VERIFY_ABILITY_ERP.ps1'
    $verifyRes = & $verifyScript `
        -AppDir $AppDir `
        -DataDir $DataDir `
        -AdminUsername $adminUsername `
        -AdminPasswordSecure $adminPasswordSecure `
        -SkipIIS:$SkipIIS `
        -ReturnObject

    foreach ($vc in $verifyRes.Checks) {
        $Checks.Add($vc)
    }
    Complete-Stage 'verify'

    $InstallState.status = 'COMPLETED'
    Save-InstallState
} catch {
    Fail-Stage $currentStage $_.Exception.Message
    throw
}

# ============================================================================
# Generate Timestamped Final Installation Report
# ============================================================================
$passCount = @($Checks | Where-Object { $_.Status -eq 'PASS' }).Count
$warnCount = @($Checks | Where-Object { $_.Status -eq 'WARNING' }).Count
$failCount = @($Checks | Where-Object { $_.Status -eq 'FAIL' }).Count

$reportPath = Join-Path $LogDir ("INSTALLATION_REPORT_{0}.txt" -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
$reportLines = New-Object System.Collections.Generic.List[string]
$reportLines.Add('================================================================================')
$reportLines.Add('  ABILITY ERP - PRODUCTION INSTALLATION & VERIFICATION REPORT')
$reportLines.Add('================================================================================')
$reportLines.Add("Generated       : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')")
$reportLines.Add("Domain          : $($envResult.Domain)")
$reportLines.Add("Internal URL    : http://127.0.0.1:$($envResult.AppPort)")
$reportLines.Add("App Directory   : $AppDir")
$reportLines.Add("Data Directory  : $DataDir")
$reportLines.Add("Config (.env)   : $($envResult.EnvFile)")
$reportLines.Add("Backup Dir      : $($envResult.BackupDir)")
$reportLines.Add("Pre-Install Bak : $($InstallState.pre_install_bak)")
if ($InstallState.code_rollback) { $reportLines.Add("Code Rollback   : $($InstallState.code_rollback)") }
$reportLines.Add("Log Directory   : $($envResult.LogDir)")
$reportLines.Add("Install Log     : $InstallLog")
$reportLines.Add('--------------------------------------------------------------------------------')
foreach ($c in $Checks) {
    $reportLines.Add(("[{0,-7}] {1,-28} : {2}" -f $c.Status, $c.Category, $c.Message))
}
$reportLines.Add('--------------------------------------------------------------------------------')
$reportLines.Add("FINAL SUMMARY: PASS=$passCount | WARNING=$warnCount | FAIL=$failCount")
$reportLines.Add('')
$reportLines.Add('Operations Commands:')
$reportLines.Add("  - Verify system anytime : .\VERIFY_ABILITY_ERP.ps1")
$reportLines.Add("  - Run manual backup     : .\backup_database.ps1 -Kind manual")
$reportLines.Add("  - Rollback code safely  : .\ROLLBACK_ABILITY_ERP.ps1")
$reportLines.Add("  - Future GitHub updates : .\UPDATE_ABILITY_ERP.bat")
$reportLines.Add('================================================================================')

$reportLines | Set-Content -Path $reportPath -Encoding UTF8

Write-Host ''
foreach ($rl in $reportLines) {
    if ($rl -match '^\[PASS') { Write-Host $rl -ForegroundColor Green }
    elseif ($rl -match '^\[WARNING') { Write-Host $rl -ForegroundColor Yellow }
    elseif ($rl -match '^\[FAIL') { Write-Host $rl -ForegroundColor Red }
    elseif ($rl -match '^FINAL SUMMARY:') { Write-Host $rl -ForegroundColor Cyan }
    else { Write-Host $rl }
}
Write-Host "`nFinal Installation Report saved to: $reportPath" -ForegroundColor Cyan

if ($failCount -gt 0) { exit 1 }
exit 0
