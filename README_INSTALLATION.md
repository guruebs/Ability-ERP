# ABILITY ERP — Windows Server 2022 One-Click Production Deployment Guide

- **Company:** Ability Automation Solutions Pvt. Ltd.
- **Production Domain:** `erp.abilityautomation.com`
- **Official Company Email:** `sales@ability-automation.com` (Microsoft 365)
- **Operating System:** Windows Server 2022 Standard
- **Runtime:** Node.js v20+ (verified compatible with v20 LTS, v22 LTS, and v26.13.1)
- **Database:** Microsoft SQL Server 2022 Express (`127.0.0.1:1433`, Instance `MSSQLSERVER`, Database `ABILITY_ERP`, Login `ability_erp_app`)
- **Application Port:** `3000` (bound to `127.0.0.1` behind IIS HTTPS Reverse Proxy)

---

## 1. Production Directory Structure

| Purpose | Path | Notes |
|---|---|---|
| Staging Source | `E:\ABILITY_ERP_STAGING` | Extract deployment ZIP here |
| Production Application | `E:\ABILITY_ERP` | Managed code & Windows Service binary |
| Persistent Data Root | `E:\ABILITY_ERP_DATA` | Never overwritten during install/update |
| Production Config | `E:\ABILITY_ERP_DATA\config\.env` | Restricted NTFS ACLs (`SYSTEM`, `Administrators`, `NT SERVICE\AbilityERP`) |
| SQL Server Database Files | `E:\ABILITY_ERP_DATA\database` | Existing `ABILITY_ERP.mdf` / `ABILITY_ERP_log.ldf` preserved |
| Backups | `E:\ABILITY_ERP_DATA\backups` | Verified SQL `.bak` + `files\` + SHA-256 `manifest.json` + `code_rollback_*` |
| Logs | `E:\ABILITY_ERP_DATA\logs` | Service logs, install logs, `install_state.json`, reports |
| Uploaded Documents | `E:\ABILITY_ERP_DATA\files` | Engineering drawings, PDFs, BOQs, vendor & service docs |

---

## 2. Deployment Fixes Included in This Release

1. **Cross-Platform React Production Build (Windows Fix):** Replaced Linux-only `NODE_ENV=production BABEL_ENV=production craco build` in `frontend/package.json` with a cross-platform Node.js launcher (`frontend/scripts/run-craco.js`) and hardened `scripts/build.js` (direct Node execution, `CI=false`, `GENERATE_SOURCEMAP=false`, `ERP_SAME_ORIGIN_API=true`, and Windows Defender lock-safe folder swap with retry).
2. **Synchronized npm Lockfiles:** Root `package-lock.json` is synchronized with all 10 production dependencies in `package.json` (`npm ci --omit=dev` verified), and `frontend/package-lock.json` is aligned with `frontend/package.json`.
3. **SQL Server 2022 Express Backup Compatibility:** `backup_database.ps1` automatically detects SQL Server Express (`SERVERPROPERTY('EngineEdition') = 4`) and omits unsupported `WITH COMPRESSION` (preventing SQL Error 1844) while retaining `COPY_ONLY, CHECKSUM, INIT` and `RESTORE VERIFYONLY WITH CHECKSUM`.
4. **Non-Destructive Existing 34-Table Database Protection:** `configure_database.ps1` NEVER drops or recreates `ABILITY_ERP`, preserves existing `ability_erp_app` credentials when authentication already works, runs `migrator.js --verify-only` before any temporary `db_ddladmin` elevation, and enforces least-privilege runtime roles (`db_datareader`, `db_datawriter`, `EXECUTE`).
5. **Safe Checkpoint & Resume Recovery:** `INSTALL_ABILITY_ERP.ps1` saves progress to `E:\ABILITY_ERP_DATA\logs\install_state.json`. If any stage fails, fix the cause and run `.\INSTALL_ABILITY_ERP.ps1 -Resume` without repeating already-completed backups or migrations.
6. **Clean PowerShell Exit-Code & ACL Handling:** Eliminates false `robocopy` exit code `1` failures across in-process script calls and enforces restricted NTFS ACLs on `.env` and `.env.bak_*`.

---

## 3. Exact Execution Instructions (Windows Server 2022)

### Step 1 — Extract Deployment Package to Staging
Extract `ABILITY_ERP_PRODUCTION_INSTALLER.zip` into `E:\ABILITY_ERP_STAGING`.

### Step 2 — Open PowerShell as Administrator
```powershell
Set-Location E:\ABILITY_ERP_STAGING
```

### Step 3 — (Recommended) Run Read-Only Pre-Install Audit
```powershell
.\PRE_INSTALL_CHECK.ps1
```
Confirms Windows Server 2022, Node.js/npm, disk space, `E:\ABILITY_ERP_DATA\config\.env`, SQL Server 2022 Express (`ABILITY_ERP` ONLINE + table count), IIS modules, and ensures TCP 1433 is not publicly exposed.

### Step 4 — Run One-Click Production Installer
```powershell
.\INSTALL_ABILITY_ERP.ps1
```
*(You may also run `.\install.ps1` or right-click `INSTALL_ABILITY_ERP.bat` -> Run as administrator.)*

During installation:
- Press **Enter** to accept the pre-filled defaults (`E:\ABILITY_ERP`, `E:\ABILITY_ERP_DATA`, `erp.abilityautomation.com`, `3000`, `127.0.0.1`, `ABILITY_ERP`, `ability_erp_app`).
- If `E:\ABILITY_ERP_DATA\config\.env` already exists, press **Y** to preserve your existing SQL password, encryption keys, and email configuration.
- When asked about initial admin provisioning, press **N** (default) to leave all existing administrator accounts and passwords in `ABILITY_ERP` untouched.

### Step 5 — Review Final Report & Verify Anytime
The installer automatically runs `VERIFY_ABILITY_ERP.ps1` and saves a timestamped report to:
`E:\ABILITY_ERP_DATA\logs\INSTALLATION_REPORT_<timestamp>.txt`

To re-verify production health anytime (including an optional live backup test):
```powershell
.\VERIFY_ABILITY_ERP.ps1
.\VERIFY_ABILITY_ERP.ps1 -TestBackup
```

---

## 4. Recovery, Resume & Rollback Commands

- **Resume after fixing an interrupted step:**
  ```powershell
  .\INSTALL_ABILITY_ERP.ps1 -Resume
  ```
- **Code-only rollback (instant, zero impact on SQL Server database or uploaded files):**
  ```powershell
  .\ROLLBACK_ABILITY_ERP.ps1
  ```
- **Full rollback (application code + verified SQL Server database & uploaded files):**
  ```powershell
  .\ROLLBACK_ABILITY_ERP.ps1 -IncludeDatabase
  ```
- **Manual verified backup anytime:**
  ```powershell
  .\backup_database.ps1 -Kind manual
  ```
- **Future zero-data-loss GitHub release update:**
  ```powershell
  .\update_ability_erp.ps1 -SourcePath "E:\Downloads\ABILITY_ERP_NEW_RELEASE.zip"
  ```

---

## 5. Included Deliverables

| File | Purpose |
|---|---|
| `INSTALL_ABILITY_ERP.ps1` | Master one-click installer (21 stages + checkpoint/resume + PASS/WARN/FAIL report) |
| `install.ps1` / `INSTALL_ABILITY_ERP.bat` | Entrypoint wrappers delegating directly to `INSTALL_ABILITY_ERP.ps1` |
| `PRE_INSTALL_CHECK.ps1` | Read-only pre-flight audit of OS, Node, SQL Server, directories, IIS & firewall |
| `VERIFY_ABILITY_ERP.ps1` / `VERIFY_ABILITY_ERP.bat` | Complete 12-point post-install & ongoing production health verification |
| `ROLLBACK_ABILITY_ERP.ps1` | Safe code-only or full database + files rollback utility |
| `configure_environment.ps1` | Preserves/updates `E:\ABILITY_ERP_DATA\config\.env` with restricted NTFS ACLs |
| `configure_database.ps1` | Non-destructive SQL Server 2022 verification, idempotent migrations & least-privilege roles |
| `start_ability_erp.ps1` | Compiles & starts Windows Service `AbilityERP` (`NT SERVICE\AbilityERP`) + Watchdog + NightlyBackup |
| `configure_iis.ps1` | Configures IIS reverse proxy (`erp.abilityautomation.com` -> `127.0.0.1:3000`) & HTTPS prerequisites |
| `backup_database.ps1` | SQL Server 2022 Express-compatible verified backup + uploaded documents + SHA-256 manifest |
| `restore_database.ps1` | SHA-256 + `RESTORE VERIFYONLY` validated restore with automatic `pre_restore` backup |
| `update_ability_erp.ps1` / `UPDATE_ABILITY_ERP.bat` | Zero-data-loss updater with automatic rollback on failed health check |
| `scripts/build.js` & `frontend/scripts/run-craco.js` | Cross-platform Windows/Linux React production build toolchain |
| `ABILITY_ERP_Employee_User_Manual.pdf` | 8-page employee SOP user manual covering all ERP modules |

---

## 6. Manual Steps Requiring Administrator Approval

1. **DNS Record:** Point `erp.abilityautomation.com` (`A` / `CNAME`) to the Windows Server 2022 IP address.
2. **TLS/SSL Certificate (HTTPS 443):** Import your commercial `.pfx` certificate (or run `win-acme`) into `LocalMachine\My` / IIS Server Certificates and re-run `.\configure_iis.ps1 -Domain erp.abilityautomation.com -AppPort 3000`.
3. **IIS Reverse Proxy Modules (if offline):** Install Microsoft **URL Rewrite 2.1** (`rewrite_amd64_en-US.msi`) and **ARR 3.0** (`requestRouter_amd64.msi`) if not already installed.
4. **Microsoft 365 Graph API Consent:** Approve `Mail.Send` application permission in Microsoft Entra ID for `sales@ability-automation.com` and configure credentials in **System Configuration -> Microsoft 365 & Email**.
5. **SQL Port 1433 Firewall:** Ensure Windows Firewall does NOT expose TCP 1433 publicly (verified automatically by `PRE_INSTALL_CHECK.ps1` and `VERIFY_ABILITY_ERP.ps1`).
6. **Off-Server Backup Copy:** Replicate `E:\ABILITY_ERP_DATA\backups` to external/NAS/cloud storage.
