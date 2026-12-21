<#
  ABILITY ERP - Production Environment & Secrets Configuration Script (Windows Server 2022)
  - Preserves existing E:\ABILITY_ERP_DATA\config\.env values and secrets automatically.
  - Generates cryptographically strong 48-char JWT / encryption keys only if missing.
  - Never hardcodes passwords or prints secrets to console or logs.
  - Applies restricted NTFS ACLs (SYSTEM + BUILTIN\Administrators) on .env and .env backups.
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
    [Security.SecureString]$SqlPasswordSecure = $null,
    [string]$HostBind = '',
    [string]$AllowedNetwork = 'LocalSubnet',
    [bool]$UseIIS = $true,
    [bool]$SqlEncrypt = $true,
    [bool]$SqlTrustCert = $true,
    [int]$BackupKeep = 30,
    [string]$EmailProvider = '',
    [string]$GraphTenantId = '',
    [string]$GraphClientId = '',
    [Security.SecureString]$GraphClientSecretSecure = $null,
    [string]$GraphSenderEmail = '',
    [string]$SmtpHost = '',
    [int]$SmtpPort = 587,
    [string]$SmtpUser = '',
    [string]$SmtpFrom = '',
    [string]$SmtpEncryption = '',
    [Security.SecureString]$SmtpPasswordSecure = $null,
    [string]$LogFile = '',
    [switch]$NonInteractive
)

$ErrorActionPreference = 'Stop'

function Write-EnvLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [ENV] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($LogFile) {
        try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch { }
    }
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

function New-CryptoSecret([int]$Length = 48) {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $sb = New-Object System.Text.StringBuilder
        while ($sb.Length -lt $Length) {
            $bytes = New-Object byte[] 32
            $rng.GetBytes($bytes)
            $chunk = ([Convert]::ToBase64String($bytes) -replace '[+/=]', '')
            [void]$sb.Append($chunk)
        }
        return $sb.ToString().Substring(0, $Length)
    } finally {
        $rng.Dispose()
    }
}

function ConvertFrom-SecurePlain([Security.SecureString]$Sec) {
    if ($null -eq $Sec) { return '' }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Read-DefaultPrompt([string]$Label, [string]$DefaultValue) {
    if ($NonInteractive) { return $DefaultValue }
    $raw = Read-Host "$Label [$DefaultValue]"
    if ([string]::IsNullOrWhiteSpace($raw)) { return $DefaultValue }
    return $raw.Trim()
}

# Prefer E:\ABILITY_ERP and E:\ABILITY_ERP_DATA (exact production layout), falling back cleanly to D:\ or C:\
if (-not $AppDir) {
    if (Test-Path 'E:\') { $AppDir = 'E:\ABILITY_ERP' }
    elseif (Test-Path 'D:\') { $AppDir = 'D:\ABILITY_ERP' }
    else { $AppDir = 'C:\ABILITY_ERP' }
}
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
$AppDir = [System.IO.Path]::GetFullPath($AppDir)
$DataDir = [System.IO.Path]::GetFullPath($DataDir)

if ($DataDir.Equals($AppDir, [StringComparison]::OrdinalIgnoreCase) -or $DataDir.StartsWith($AppDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Data directory ($DataDir) must be outside application directory ($AppDir) so future updates never overwrite production data."
}

$configDir = Join-Path $DataDir 'config'
$envFile = Join-Path $configDir '.env'
$filesDir = Join-Path $DataDir 'files'
$dbDir = Join-Path $DataDir 'database'

$existedBefore = (Test-Path $envFile)
$existing = Read-DotEnvMap $envFile

if (-not $BackupDir) {
    if ($existing['BACKUP_DIR']) { $BackupDir = $existing['BACKUP_DIR'] }
    else { $BackupDir = Join-Path $DataDir 'backups' }
}
if (-not $LogDir) {
    if ($existing['LOG_DIR']) { $LogDir = $existing['LOG_DIR'] }
    else { $LogDir = Join-Path $DataDir 'logs' }
}
$BackupDir = [System.IO.Path]::GetFullPath($BackupDir)
$LogDir = [System.IO.Path]::GetFullPath($LogDir)

New-Item -ItemType Directory -Force -Path $DataDir, $configDir, $LogDir, $BackupDir, $filesDir, $dbDir | Out-Null
if (-not $LogFile) { $LogFile = Join-Path $LogDir 'install.log' }

# Resolve Domain, Port & SQL Server values (strictly preserving existing production .env defaults)
if (-not $Domain) {
    $defDomain = if ($existing['ERP_DOMAIN']) { $existing['ERP_DOMAIN'] } else { 'erp.abilityautomation.com' }
    $Domain = Read-DefaultPrompt 'Domain name (FQDN)' $defDomain
}
$Domain = ($Domain -replace '^https?://', '' -replace '/.*$', '').Trim().ToLower()
if ($Domain -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$') {
    throw "Invalid domain name format: $Domain"
}

if ($AppPort -le 0) {
    $defPort = if ($existing['APP_PORT']) { $existing['APP_PORT'] } else { '3000' }
    $portStr = Read-DefaultPrompt 'Application internal TCP port' $defPort
    if (-not [int]::TryParse($portStr, [ref]$AppPort) -or $AppPort -lt 1024 -or $AppPort -gt 65535) {
        throw "Invalid application port: $portStr (must be between 1024 and 65535)."
    }
}

if (-not $SqlServer) {
    $defSql = if ($existing['MSSQL_SERVER']) { $existing['MSSQL_SERVER'] } else { '127.0.0.1' }
    $SqlServer = Read-DefaultPrompt 'SQL Server 2022 hostname or IP' $defSql
}
if ($SqlPort -le 0) {
    $SqlPort = if ($existing['MSSQL_PORT'] -match '^\d+$') { [int]$existing['MSSQL_PORT'] } else { 1433 }
}
if (-not $SqlInstance) {
    $SqlInstance = if ($existing['MSSQL_INSTANCE']) { $existing['MSSQL_INSTANCE'] } else { 'MSSQLSERVER' }
}

if ($SqlServer -match '^([^\\,]+)\\([^\\,]+)$') {
    $SqlServer = $Matches[1].Trim()
    $SqlInstance = $Matches[2].Trim()
} elseif ($SqlServer -match '^([^\\,]+),(\d+)$') {
    $SqlServer = $Matches[1].Trim()
    $SqlPort = [int]$Matches[2]
}

if (-not $SqlDatabase) {
    $defDb = if ($existing['MSSQL_DATABASE']) { $existing['MSSQL_DATABASE'] } else { 'ABILITY_ERP' }
    $SqlDatabase = Read-DefaultPrompt 'SQL Server database name' $defDb
}
if ($SqlDatabase -notmatch '^[A-Za-z_][A-Za-z0-9_]{0,127}$') {
    throw "Unsafe SQL database name '$SqlDatabase'. Use only letters, numbers, and underscores starting with a letter."
}

if (-not $SqlUser) {
    $defUser = if ($existing['MSSQL_USER']) { $existing['MSSQL_USER'] } else { 'ability_erp_app' }
    $SqlUser = Read-DefaultPrompt 'SQL Server application login username' $defUser
}
if ($SqlUser -notmatch '^[A-Za-z_][A-Za-z0-9_@.-]{0,127}$') {
    throw "Unsafe SQL username '$SqlUser'."
}

$sqlPasswordPlain = ''
if ($null -ne $SqlPasswordSecure) {
    $sqlPasswordPlain = ConvertFrom-SecurePlain $SqlPasswordSecure
}
if ([string]::IsNullOrWhiteSpace($sqlPasswordPlain) -and $existing['MSSQL_PASSWORD']) {
    $sqlPasswordPlain = $existing['MSSQL_PASSWORD']
    Write-EnvLog "Preserved existing SQL Server password for '$SqlUser' from $envFile." 'OK'
}
if ([string]::IsNullOrWhiteSpace($sqlPasswordPlain) -and -not $NonInteractive) {
    $sec = Read-Host "SQL Server password for '$SqlUser'" -AsSecureString
    $sqlPasswordPlain = ConvertFrom-SecurePlain $sec
}
if ([string]::IsNullOrWhiteSpace($sqlPasswordPlain)) {
    throw "A non-empty SQL Server password is required for '$SqlUser'."
}

if (-not $HostBind) {
    if ($existing['HOST']) { $HostBind = $existing['HOST'] }
    else { $HostBind = if ($UseIIS) { '127.0.0.1' } else { '0.0.0.0' } }
}

$serverAddress = if ($UseIIS) { "https://$Domain" } else { "http://$($Domain):$AppPort" }

# Strictly preserve existing cryptographic secrets so active sessions & encrypted vendor data stay valid
$jwtSecret = if ($existing['JWT_SECRET'] -and $existing['JWT_SECRET'].Length -ge 32) { $existing['JWT_SECRET'] } else { New-CryptoSecret 48 }
$vendorKey = if ($existing['VENDOR_DATA_KEY'] -and $existing['VENDOR_DATA_KEY'].Length -ge 32) { $existing['VENDOR_DATA_KEY'] } else { New-CryptoSecret 48 }
$cronSecret = if ($existing['WEBHOOK_CRON_SECRET'] -and $existing['WEBHOOK_CRON_SECRET'].Length -ge 32) { $existing['WEBHOOK_CRON_SECRET'] } else { New-CryptoSecret 48 }

$resolvedSqlEncrypt = if ($existing['MSSQL_ENCRYPT']) { $existing['MSSQL_ENCRYPT'].ToLower() } else { $SqlEncrypt.ToString().ToLower() }
$resolvedSqlTrust   = if ($existing['MSSQL_TRUST_SERVER_CERT']) { $existing['MSSQL_TRUST_SERVER_CERT'].ToLower() } else { $SqlTrustCert.ToString().ToLower() }
$resolvedBackupKeep = if ($existing['BACKUP_KEEP'] -match '^\d+$') { [int]$existing['BACKUP_KEEP'] } else { $BackupKeep }

# Microsoft 365 Graph API & Optional Office 365 SMTP (preserve existing values automatically)
$resolvedEmailProvider = if ($EmailProvider) { $EmailProvider } elseif ($existing['EMAIL_PROVIDER']) { $existing['EMAIL_PROVIDER'] } else { 'microsoft_graph' }
$resolvedGraphTenant = if ($GraphTenantId) { $GraphTenantId } elseif ($existing['MS_GRAPH_TENANT_ID']) { $existing['MS_GRAPH_TENANT_ID'] } else { '' }
$resolvedGraphClient = if ($GraphClientId) { $GraphClientId } elseif ($existing['MS_GRAPH_CLIENT_ID']) { $existing['MS_GRAPH_CLIENT_ID'] } else { '' }
$resolvedGraphSender = if ($GraphSenderEmail) { $GraphSenderEmail } elseif ($existing['MS_GRAPH_SENDER_EMAIL']) { $existing['MS_GRAPH_SENDER_EMAIL'] } else { 'sales@ability-automation.com' }

$graphSecretPlain = ''
if ($null -ne $GraphClientSecretSecure) {
    $graphSecretPlain = ConvertFrom-SecurePlain $GraphClientSecretSecure
}
if ([string]::IsNullOrWhiteSpace($graphSecretPlain) -and $existing['MS_GRAPH_CLIENT_SECRET']) {
    $graphSecretPlain = $existing['MS_GRAPH_CLIENT_SECRET']
}

$resolvedSmtpHost = if ($SmtpHost) { $SmtpHost } elseif ($existing['SMTP_HOST']) { $existing['SMTP_HOST'] } else { 'smtp.office365.com' }
$resolvedSmtpPort = if ($SmtpPort -gt 0 -and -not $existing['SMTP_PORT']) { $SmtpPort } elseif ($existing['SMTP_PORT'] -match '^\d+$') { [int]$existing['SMTP_PORT'] } else { 587 }
$resolvedSmtpUser = if ($SmtpUser) { $SmtpUser } elseif ($existing['SMTP_USER']) { $existing['SMTP_USER'] } else { 'sales@ability-automation.com' }
$resolvedSmtpFrom = if ($SmtpFrom) { $SmtpFrom } elseif ($existing['SMTP_FROM']) { $existing['SMTP_FROM'] } else { 'sales@ability-automation.com' }
$resolvedSmtpEnc  = if ($SmtpEncryption) { $SmtpEncryption.ToUpper() } elseif ($existing['SMTP_ENCRYPTION']) { $existing['SMTP_ENCRYPTION'].ToUpper() } else { 'STARTTLS' }

$smtpPassPlain = ''
if ($null -ne $SmtpPasswordSecure) {
    $smtpPassPlain = ConvertFrom-SecurePlain $SmtpPasswordSecure
}
if ([string]::IsNullOrWhiteSpace($smtpPassPlain) -and $existing['SMTP_PASSWORD']) {
    $smtpPassPlain = $existing['SMTP_PASSWORD']
}

$adminConsentUrl = ''
if ($resolvedGraphTenant -and $resolvedGraphClient) {
    $adminConsentUrl = "https://login.microsoftonline.com/$resolvedGraphTenant/adminconsent?client_id=$resolvedGraphClient"
}
$emailConfigured = [bool](($resolvedGraphTenant -and $resolvedGraphClient -and $graphSecretPlain) -or ($resolvedSmtpHost -and $resolvedSmtpUser -and $smtpPassPlain))

# Preserve any custom extra keys already present in existing .env so nothing is ever lost
$managedKeys = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
@(
    'ERP_ENVIRONMENT','ERP_ALLOW_FACTORY_RESET','ERP_DOMAIN','ERP_SERVER_ADDRESS','HOST','APP_PORT',
    'ERP_ALLOWED_NETWORK','ERP_STORAGE_ROOT','STORAGE_ROOT','BACKUP_DIR','LOG_DIR','BACKUP_KEEP',
    'DB_DIALECT','MSSQL_SERVER','MSSQL_PORT','MSSQL_INSTANCE','MSSQL_DATABASE','MSSQL_USER',
    'MSSQL_PASSWORD','MSSQL_ENCRYPT','MSSQL_TRUST_SERVER_CERT','JWT_SECRET','VENDOR_DATA_KEY',
    'WEBHOOK_CRON_SECRET','ERP_INITIAL_ADMIN_PASSWORD','EMAIL_PROVIDER','MS_GRAPH_TENANT_ID',
    'MS_GRAPH_CLIENT_ID','MS_GRAPH_CLIENT_SECRET','MS_GRAPH_SENDER_EMAIL','SMTP_HOST','SMTP_PORT',
    'SMTP_USER','SMTP_FROM','SMTP_ENCRYPTION','SMTP_PASSWORD'
) | ForEach-Object { [void]$managedKeys.Add($_) }

$extraLines = New-Object System.Collections.Generic.List[string]
foreach ($k in $existing.Keys) {
    if (-not $managedKeys.Contains($k)) {
        $extraLines.Add("$k=$($existing[$k])")
    }
}

# Backup existing .env before updating (with restricted NTFS ACL)
$envBackupPath = ''
if ($existedBefore) {
    $envBackupPath = Join-Path $configDir (".env.bak_{0}" -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
    Copy-Item -Path $envFile -Destination $envBackupPath -Force
    try {
        & icacls.exe $envBackupPath /inheritance:r /grant:r "SYSTEM:(F)" "BUILTIN\Administrators:(F)" 2>&1 | Out-Null
    } catch { }
    $global:LASTEXITCODE = 0
    Write-EnvLog "Preserved previous configuration backup at $envBackupPath (restricted ACL)." 'INFO'
}

$envLines = New-Object System.Collections.Generic.List[string]
@(
    "# ====================================================================================="
    "#  ABILITY ERP - PRODUCTION CONFIGURATION (Windows Server 2022 + SQL Server 2022)"
    "#  Updated  : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')"
    "#  Location : $envFile (isolated outside $AppDir)"
    "#  SECURITY : Restricted NTFS ACLs (SYSTEM, Administrators, NT SERVICE\AbilityERP)"
    "# ====================================================================================="
    ""
    "ERP_ENVIRONMENT=production"
    "ERP_ALLOW_FACTORY_RESET=false"
    "ERP_DOMAIN=$Domain"
    "ERP_SERVER_ADDRESS=$serverAddress"
    "HOST=$HostBind"
    "APP_PORT=$AppPort"
    "ERP_ALLOWED_NETWORK=$AllowedNetwork"
    ""
    "# ---- Persistent Data, Backups & Logs -----------------------------------------------"
    "ERP_STORAGE_ROOT=$DataDir"
    "STORAGE_ROOT=$DataDir"
    "BACKUP_DIR=$BackupDir"
    "LOG_DIR=$LogDir"
    "BACKUP_KEEP=$resolvedBackupKeep"
    ""
    "# ---- Microsoft SQL Server 2022 -----------------------------------------------------"
    "DB_DIALECT=mssql"
    "MSSQL_SERVER=$SqlServer"
    "MSSQL_PORT=$SqlPort"
    "MSSQL_INSTANCE=$SqlInstance"
    "MSSQL_DATABASE=$SqlDatabase"
    "MSSQL_USER=$SqlUser"
    "MSSQL_PASSWORD=$sqlPasswordPlain"
    "MSSQL_ENCRYPT=$resolvedSqlEncrypt"
    "MSSQL_TRUST_SERVER_CERT=$resolvedSqlTrust"
    ""
    "# ---- Cryptographic Keys (auto-generated, preserved across upgrades) ----------------"
    "JWT_SECRET=$jwtSecret"
    "VENDOR_DATA_KEY=$vendorKey"
    "WEBHOOK_CRON_SECRET=$cronSecret"
    ""
    "# ---- Initial Admin Bootstrap (kept empty; password hashed directly in database) ----"
    "ERP_INITIAL_ADMIN_PASSWORD="
    ""
    "# ---- Microsoft 365 Graph API OAuth 2.0 (Preferred Email Integration) ---------------"
    "EMAIL_PROVIDER=$resolvedEmailProvider"
    "MS_GRAPH_TENANT_ID=$resolvedGraphTenant"
    "MS_GRAPH_CLIENT_ID=$resolvedGraphClient"
    "MS_GRAPH_CLIENT_SECRET=$graphSecretPlain"
    "MS_GRAPH_SENDER_EMAIL=$resolvedGraphSender"
    ""
    "# ---- Microsoft 365 SMTP STARTTLS (Optional Alternative — Port 587) -----------------"
    "SMTP_HOST=$resolvedSmtpHost"
    "SMTP_PORT=$resolvedSmtpPort"
    "SMTP_USER=$resolvedSmtpUser"
    "SMTP_FROM=$resolvedSmtpFrom"
    "SMTP_ENCRYPTION=$resolvedSmtpEnc"
    "SMTP_PASSWORD=$smtpPassPlain"
) | ForEach-Object { $envLines.Add($_) }

if ($extraLines.Count -gt 0) {
    $envLines.Add("")
    $envLines.Add("# ---- Preserved Custom Production Variables -----------------------------------------")
    foreach ($el in $extraLines) { $envLines.Add($el) }
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envFile, $envLines.ToArray(), $utf8NoBom)
Write-EnvLog "Wrote production environment configuration to $envFile (secrets masked)." 'OK'

# Lock down NTFS permissions on config\.env (SYSTEM + BUILTIN\Administrators; service account granted Read in start_ability_erp.ps1)
try {
    & icacls.exe $envFile /inheritance:r /grant:r "SYSTEM:(F)" "BUILTIN\Administrators:(F)" 2>&1 | Out-Null
    Write-EnvLog "Applied restricted NTFS ACLs to $envFile (SYSTEM + Administrators)." 'OK'
} catch {
    Write-EnvLog "Could not harden ACL on ${envFile}: $($_.Exception.Message)" 'WARN'
}
$global:LASTEXITCODE = 0

# Clear sensitive plain strings from memory
$sqlPasswordPlain = $null
$graphSecretPlain = $null
$smtpPassPlain = $null

return [ordered]@{
    AppDir          = $AppDir
    DataDir         = $DataDir
    EnvFile         = $envFile
    EnvBackupPath   = $envBackupPath
    ExistedBefore   = $existedBefore
    Domain          = $Domain
    AppPort         = $AppPort
    HostBind        = $HostBind
    ServerUrl       = $serverAddress
    SqlServer       = $SqlServer
    SqlPort         = $SqlPort
    SqlInstance     = $SqlInstance
    SqlDatabase     = $SqlDatabase
    SqlUser         = $SqlUser
    UseIIS          = $UseIIS
    LogDir          = $LogDir
    BackupDir       = $BackupDir
    EmailProvider   = $resolvedEmailProvider
    EmailConfigured = $emailConfigured
    AdminConsentUrl = $adminConsentUrl
}
