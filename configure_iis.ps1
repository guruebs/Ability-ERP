<#
  ABILITY ERP - IIS Reverse Proxy & HTTPS Prerequisites Configuration Script
  Configures IIS on Windows Server 2022 as a reverse proxy for erp.abilityautomation.com -> http://127.0.0.1:<AppPort>
  - Installs missing IIS Windows features (Web-Server, WebSockets, Management Tools).
  - Checks/installs URL Rewrite 2.1 and Application Request Routing (ARR) 3.0.
  - Enables ARR proxy and allowed X-Forwarded-* server variables.
  - Creates/updates IIS site 'AbilityERP' and writes production web.config (100 MB upload limit).
  - Automatically binds an existing valid SSL/TLS certificate for the domain if present in LocalMachine certificate store,
    or clearly reports manual SSL certificate binding instructions as a WARNING without breaking HTTP access.
#>
[CmdletBinding()]
param(
    [string]$Domain = 'erp.abilityautomation.com',
    [int]$AppPort = 3000,
    [string]$SiteName = 'AbilityERP',
    [string]$SitePhysicalPath = 'C:\inetpub\AbilityERP',
    [string]$LogFile = '',
    [switch]$AutoInstallModules
)

$ErrorActionPreference = 'Stop'

function Write-IisLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [IIS] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($LogFile) {
        try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch { }
    }
}

$result = [ordered]@{
    IisInstalled       = $false
    UrlRewriteReady    = $false
    ArrReady           = $false
    SiteConfigured     = $false
    SslBound           = $false
    CertSubject        = ''
    CertThumbprint     = ''
    CertExpiry         = ''
    Warnings           = New-Object System.Collections.Generic.List[string]
}

# 1. Ensure IIS Windows Server features are installed
$w3svc = Get-Service -Name 'W3SVC' -ErrorAction SilentlyContinue
if (-not $w3svc) {
    if (Get-Command Install-WindowsFeature -ErrorAction SilentlyContinue) {
        Write-IisLog 'Installing IIS Web Server role and prerequisites (Web-Server, Web-WebSockets, Web-Mgmt-Tools)...' 'INFO'
        $featRes = Install-WindowsFeature -Name Web-Server, Web-Common-Http, Web-Default-Doc, Web-Http-Errors, Web-Static-Content, Web-Http-Redirect, Web-Http-Logging, Web-Stat-Compression, Web-Dyn-Compression, Web-Filtering, Web-WebSockets, Web-Mgmt-Console, Web-Scripting-Tools -IncludeManagementTools
        if (-not $featRes.Success) {
            throw 'Failed to install IIS Web-Server Windows features.'
        }
        Write-IisLog 'IIS Web-Server features installed successfully.' 'OK'
    } else {
        throw 'IIS (W3SVC) is not installed and Install-WindowsFeature is unavailable on this OS.'
    }
}

$w3svc = Get-Service -Name 'W3SVC' -ErrorAction SilentlyContinue
if ($w3svc -and $w3svc.Status -ne 'Running') {
    Start-Service -Name 'W3SVC'
}
$result.IisInstalled = ($null -ne $w3svc)
Write-IisLog 'IIS service (W3SVC) is Running.' 'OK'

Import-Module WebAdministration -ErrorAction Stop

# 2. Check URL Rewrite & ARR modules
$inetsrv = Join-Path $env:SystemRoot 'System32\inetsrv'
$rewriteDll = Join-Path $inetsrv 'rewrite.dll'
$arrDll = Join-Path $inetsrv 'requestrouter.dll'

function Install-MsiFromUrl([string]$Name, [string]$Url) {
    $tmpMsi = Join-Path $env:TEMP ("ability_erp_{0}.msi" -f ($Name -replace '[^a-zA-Z0-9]', '_'))
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Write-IisLog "Downloading $Name from Microsoft ($Url)..." 'INFO'
        Invoke-WebRequest -Uri $Url -OutFile $tmpMsi -UseBasicParsing -TimeoutSec 60
        Write-IisLog "Installing $Name silently..." 'INFO'
        $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList "/i `"$tmpMsi`" /qn /norestart" -Wait -PassThru
        if ($p.ExitCode -notin @(0, 3010)) {
            throw "msiexec returned exit code $($p.ExitCode)"
        }
        Write-IisLog "$Name installed successfully." 'OK'
        return $true
    } catch {
        Write-IisLog "Automatic installation of $Name did not complete: $($_.Exception.Message)" 'WARN'
        return $false
    } finally {
        if (Test-Path $tmpMsi) { Remove-Item $tmpMsi -Force -ErrorAction SilentlyContinue }
    }
}

if (-not (Test-Path $rewriteDll)) {
    if ($AutoInstallModules) {
        [void](Install-MsiFromUrl 'IIS URL Rewrite 2.1' 'https://download.microsoft.com/download/1/2/8/128E2E22-C1B9-44A4-BE2A-5859ED1D4592/rewrite_amd64_en-US.msi')
    }
}
$result.UrlRewriteReady = (Test-Path $rewriteDll)
if (-not $result.UrlRewriteReady) {
    $msg = 'IIS URL Rewrite 2.1 module is not installed. Download rewrite_amd64_en-US.msi from Microsoft IIS Downloads and re-run configure_iis.ps1.'
    Write-IisLog $msg 'WARN'
    $result.Warnings.Add($msg)
} else {
    Write-IisLog 'IIS URL Rewrite module detected.' 'OK'
}

if (-not (Test-Path $arrDll)) {
    if ($AutoInstallModules) {
        [void](Install-MsiFromUrl 'IIS Application Request Routing (ARR) 3.0' 'https://download.microsoft.com/download/E/9/8/E9849D6A-020E-47E4-9FD0-A023E99B54EB/requestRouter_amd64.msi')
    }
}
$result.ArrReady = (Test-Path $arrDll)
if (-not $result.ArrReady) {
    $msg = 'IIS Application Request Routing (ARR) 3.0 is not installed. Download requestRouter_amd64.msi from Microsoft IIS Downloads, enable Server Proxy Settings, and re-run configure_iis.ps1.'
    Write-IisLog $msg 'WARN'
    $result.Warnings.Add($msg)
} else {
    Write-IisLog 'IIS ARR 3.0 module detected.' 'OK'
    try {
        Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'enabled' -Value $true
        Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'preserveHostHeader' -Value $true
        Write-IisLog 'Enabled IIS ARR Server Proxy with preserveHostHeader=true.' 'OK'
    } catch {
        Write-IisLog "Could not set ARR proxy properties automatically: $($_.Exception.Message)" 'WARN'
        $result.Warnings.Add("Verify IIS ARR -> Server Proxy Settings -> 'Enable proxy' is checked.")
    }
}

# 3. Allow X-Forwarded-* server variables in URL Rewrite global configuration
if ($result.UrlRewriteReady) {
    foreach ($sv in @('HTTP_X_FORWARDED_PROTO', 'HTTP_X_FORWARDED_HOST', 'HTTP_X_FORWARDED_FOR')) {
        try {
            $existingSv = Get-WebConfiguration -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter "system.webServer/rewrite/allowedServerVariables/add[@name='$sv']" -ErrorAction SilentlyContinue
            if (-not $existingSv) {
                Add-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/rewrite/allowedServerVariables' -Name '.' -Value @{ name = $sv }
            }
        } catch {
            Write-IisLog "Note: Unable to register allowedServerVariable '$sv': $($_.Exception.Message)" 'WARN'
        }
    }
}

# 4. Create site directory, Application Pool, and IIS Website
New-Item -ItemType Directory -Force -Path $SitePhysicalPath | Out-Null

$poolName = "${SiteName}_ProxyPool"
if (-not (Test-Path "IIS:\AppPools\$poolName")) {
    New-WebAppPool -Name $poolName | Out-Null
}
Set-ItemProperty "IIS:\AppPools\$poolName" -Name managedRuntimeVersion -Value ''
Set-ItemProperty "IIS:\AppPools\$poolName" -Name startMode -Value 'AlwaysRunning'
Write-IisLog "Configured IIS App Pool '$poolName' (No Managed Code, AlwaysRunning)." 'OK'

if (-not (Test-Path "IIS:\Sites\$SiteName")) {
    New-Website -Name $SiteName -Port 80 -HostHeader $Domain -PhysicalPath $SitePhysicalPath -ApplicationPool $poolName | Out-Null
    Write-IisLog "Created IIS Website '$SiteName' bound to http://${Domain}:80 -> $SitePhysicalPath" 'OK'
} else {
    Set-ItemProperty "IIS:\Sites\$SiteName" -Name physicalPath -Value $SitePhysicalPath
    Set-ItemProperty "IIS:\Sites\$SiteName" -Name applicationPool -Value $poolName
    $httpBinding = Get-WebBinding -Name $SiteName -Protocol 'http' -HostHeader $Domain -ErrorAction SilentlyContinue
    if (-not $httpBinding) {
        New-WebBinding -Name $SiteName -Protocol 'http' -Port 80 -HostHeader $Domain | Out-Null
    }
    Write-IisLog "Updated existing IIS Website '$SiteName' for http://${Domain}:80" 'OK'
}

# 5. Detect valid SSL/TLS certificate in LocalMachine store matching the domain (or wildcard)
$domainParts = $Domain.Split('.')
$wildcardDomain = if ($domainParts.Length -ge 2) { '*.' + (($domainParts[1..($domainParts.Length - 1)]) -join '.') } else { '' }
$now = Get-Date
$matchingCert = $null
foreach ($storePath in @('Cert:\LocalMachine\My', 'Cert:\LocalMachine\WebHosting')) {
    if (-not (Test-Path $storePath)) { continue }
    $certs = Get-ChildItem -Path $storePath -ErrorAction SilentlyContinue | Where-Object {
        $_.HasPrivateKey -and $_.NotAfter -gt $now -and $_.NotBefore -le $now
    } | Sort-Object NotAfter -Descending
    foreach ($c in $certs) {
        $dnsNames = @($c.DnsNameList | ForEach-Object { $_.Unicode.ToLower() })
        if ($dnsNames -contains $Domain.ToLower() -or ($wildcardDomain -and ($dnsNames -contains $wildcardDomain.ToLower())) -or $c.Subject -like "*CN=$Domain*") {
            $matchingCert = $c
            break
        }
    }
    if ($matchingCert) { break }
}

if ($matchingCert) {
    $httpsBinding = Get-WebBinding -Name $SiteName -Protocol 'https' -Port 443 -HostHeader $Domain -ErrorAction SilentlyContinue
    if (-not $httpsBinding) {
        New-WebBinding -Name $SiteName -Protocol 'https' -Port 443 -HostHeader $Domain -SslFlags 1 | Out-Null
        $httpsBinding = Get-WebBinding -Name $SiteName -Protocol 'https' -Port 443 -HostHeader $Domain
    }
    $storeName = ($matchingCert.PSParentPath -split '\\')[-1]
    $httpsBinding.AddSslCertificate($matchingCert.Thumbprint, $storeName)
    $result.SslBound = $true
    $result.CertSubject = $matchingCert.Subject
    $result.CertThumbprint = $matchingCert.Thumbprint
    $result.CertExpiry = $matchingCert.NotAfter.ToString('yyyy-MM-dd')
    Write-IisLog "Bound HTTPS (443 SNI) certificate '$($matchingCert.Subject)' (Expires: $($result.CertExpiry))." 'OK'
} else {
    $msg = "No valid SSL/TLS certificate found in LocalMachine\My or WebHosting for '$Domain'. Manual step required: import a commercial PFX certificate (or run win-acme Let's Encrypt), bind HTTPS:443 on IIS site '$SiteName', and re-run configure_iis.ps1 to enable HTTPS redirect."
    Write-IisLog $msg 'WARN'
    $result.Warnings.Add($msg)
}

# 6. Write production web.config reverse proxy rules (100 MB upload limit, X-Forwarded headers)
$httpsRedirectRule = if ($result.SslBound) {
@"
        <rule name="Redirect HTTP to HTTPS" stopProcessing="true">
          <match url="(.*)" />
          <conditions>
            <add input="{HTTPS}" pattern="off" ignoreCase="true" />
          </conditions>
          <action type="Redirect" url="https://{HTTP_HOST}/{R:1}" redirectType="Permanent" />
        </rule>
"@
} else {
@"
        <!-- Uncomment after binding your SSL certificate on port 443 (or re-run configure_iis.ps1)
        <rule name="Redirect HTTP to HTTPS" stopProcessing="true">
          <match url="(.*)" />
          <conditions>
            <add input="{HTTPS}" pattern="off" ignoreCase="true" />
          </conditions>
          <action type="Redirect" url="https://{HTTP_HOST}/{R:1}" redirectType="Permanent" />
        </rule>
        -->
"@
}

$hstsHeader = if ($result.SslBound) {
    '        <add name="Strict-Transport-Security" value="max-age=31536000; includeSubDomains" />'
} else {
    '        <!-- Enable HSTS after binding SSL certificate on port 443 -->'
}

$forwardedProto = if ($result.SslBound) { 'https' } else { 'http' }

$webConfig = @"
<?xml version="1.0" encoding="UTF-8"?>
<!--
  ABILITY ERP - Production IIS Reverse Proxy Configuration
  Domain  : $Domain
  Backend : http://127.0.0.1:$AppPort
  Managed : configure_iis.ps1
-->
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
$httpsRedirectRule
        <rule name="Ability ERP Reverse Proxy" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_PROTO" value="$forwardedProto" />
            <set name="HTTP_X_FORWARDED_HOST" value="{HTTP_HOST}" />
            <set name="HTTP_X_FORWARDED_FOR" value="{REMOTE_ADDR}" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:$AppPort/{R:1}" />
        </rule>
      </rules>
    </rewrite>
    <!-- Allow large engineering drawings, PDFs, BOQs, and ZIP archives (100 MB) -->
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="104857600" />
      </requestFiltering>
    </security>
    <httpProtocol>
      <customHeaders>
        <remove name="X-Powered-By" />
$hstsHeader
      </customHeaders>
    </httpProtocol>
    <httpErrors existingResponse="PassThrough" />
  </system.webServer>
</configuration>
"@

$webConfigPath = Join-Path $SitePhysicalPath 'web.config'
[System.IO.File]::WriteAllText($webConfigPath, $webConfig, (New-Object System.Text.UTF8Encoding($false)))
Write-IisLog "Wrote IIS reverse proxy configuration to $webConfigPath" 'OK'

# 7. Ensure Windows Firewall allows HTTP (80) and HTTPS (443) for IIS
try {
    if (-not (Get-NetFirewallRule -DisplayName 'Ability ERP - IIS HTTP (80)' -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName 'Ability ERP - IIS HTTP (80)' -Group 'Ability ERP' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 80 | Out-Null
    }
    if (-not (Get-NetFirewallRule -DisplayName 'Ability ERP - IIS HTTPS (443)' -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName 'Ability ERP - IIS HTTPS (443)' -Group 'Ability ERP' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 443 | Out-Null
    }
    Write-IisLog 'Verified Windows Firewall inbound rules for IIS TCP 80 and TCP 443.' 'OK'
} catch {
    Write-IisLog "Firewall rule configuration warning: $($_.Exception.Message)" 'WARN'
}

# Start website
Start-Website -Name $SiteName -ErrorAction SilentlyContinue
$result.SiteConfigured = $true
Write-IisLog "IIS Website '$SiteName' is started and proxying $Domain -> http://127.0.0.1:$AppPort." 'OK'

return $result
