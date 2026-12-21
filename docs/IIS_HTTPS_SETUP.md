# IIS HTTPS Reverse Proxy for Ability ERP v1.0.0

This is a **separate step** performed only after the plain-HTTP install
(`INSTALL_ABILITY_ERP.bat`) is approved and running. It fronts the ERP with
IIS on port 443 using your company certificate, hides ports 3000/8000 from the
LAN, and lets browsers use a single HTTPS address.

## Prerequisites

- Ability ERP v1.0.0 installed and healthy on this server
  (`http://172.50.50.250:3000` works from the server itself).
- A company TLS certificate (`.pfx` + password) issued for the hostname
  employees will type (e.g. `erp.yourcompany.local`).
- Windows Server 2022 "Web Server (IIS)" role.
- Two free IIS modules:
  1. **URL Rewrite 2.1** - https://www.iis.net/downloads/microsoft/url-rewrite
  2. **Application Request Routing 3.0** (ARR) -
     https://www.iis.net/downloads/microsoft/application-request-routing

Both are official Microsoft downloads; install with their MSIs (no restart
needed).

## Step-by-step

### 1. Install IIS + modules

Open an **elevated PowerShell** and run:

```powershell
Install-WindowsFeature Web-Server, Web-Mgmt-Console, Web-Scripting-Tools -IncludeManagementTools
# Then run the two MSIs linked above and reboot IIS:
iisreset
```

### 2. Enable ARR proxying

```powershell
# IIS Manager -> server node -> Application Request Routing Cache ->
#   Server Proxy Settings -> tick "Enable proxy", click Apply.
# Or do it from the command line:
Import-Module WebAdministration
Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' `
  -Filter 'system.webServer/proxy' -Name 'enabled' -Value 'True'
```

### 3. Import the certificate

```powershell
# Replace the paths and password:
$pfx = 'C:\certs\erp.pfx'
$pw  = Read-Host 'PFX password' -AsSecureString
Import-PfxCertificate -FilePath $pfx -CertStoreLocation Cert:\LocalMachine\My -Password $pw
```

Note the certificate's **Thumbprint** from the output.

### 4. Create the ERP IIS site

Create an empty folder for the site root, e.g. `C:\inetpub\abilityerp\`, and
copy `deploy\windows\iis\web.config` (shipped with this package) into it. Then:

```powershell
$siteRoot = 'C:\inetpub\abilityerp'
New-Item -ItemType Directory -Force -Path $siteRoot | Out-Null
Copy-Item '<install dir>\deploy\windows\iis\web.config' $siteRoot -Force

# Remove the Default Web Site so port 443 is free, or change its binding.
Remove-Website -Name 'Default Web Site' -ErrorAction SilentlyContinue

New-Website -Name 'AbilityERP' -PhysicalPath $siteRoot -Port 443 -Ssl `
    -HostHeader 'erp.yourcompany.local'

# Bind the certificate by thumbprint:
$tp = '<THUMBPRINT_FROM_STEP_3>'
$bind = Get-WebBinding -Name 'AbilityERP' -Protocol https
$bind.AddSslCertificate($tp, 'My')
```

### 5. Switch the ERP to same-origin mode

Edit `backend\.env`:

```
ERP_SERVER_ADDRESS=erp.yourcompany.local
BACKEND_HOST=127.0.0.1
FRONTEND_HOST=127.0.0.1
ERP_API_MODE=same-origin
CORS_ORIGINS=https://erp.yourcompany.local
```

Re-run the installer to rebuild the frontend with same-origin API URLs and
refresh the firewall (which will now close 3000/8000 to the LAN):

```
INSTALL_ABILITY_ERP.bat
```

Then re-start:

```
STOP_ABILITY_ERP.bat
START_ABILITY_ERP.bat
```

### 6. Verify

From a client PC on the LAN:

```
https://erp.yourcompany.local/            # should show the ERP login
https://erp.yourcompany.local/api/health  # should return {"status":"ok","version":"1.0.0",...}
```

From the ERP server:

```
Test-NetConnection erp.yourcompany.local -Port 443
netstat -ano | find ":3000"   # listener should be bound to 127.0.0.1 only
netstat -ano | find ":8000"   # listener should be bound to 127.0.0.1 only
```

### 7. Optional hardening

Add HSTS and remove the IIS `Server` header via `web.config` inside the site
root (an example `<httpProtocol>` block is included in the shipped
`web.config`; uncomment it once you're sure HTTPS is working for everyone).

## Rollback

To revert to direct HTTP on 3000/8000:

1. `Remove-Website -Name 'AbilityERP'`
2. In `backend\.env`, restore:
   ```
   BACKEND_HOST=0.0.0.0
   FRONTEND_HOST=0.0.0.0
   ERP_API_MODE=direct
   ERP_SERVER_ADDRESS=172.50.50.250
   CORS_ORIGINS=http://172.50.50.250:3000
   ```
3. Re-run `INSTALL_ABILITY_ERP.bat` to rebuild the frontend + refresh firewall.
