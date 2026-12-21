# Ability ERP - Windows Server 2022 One-Click Production Deployment Guide

Complete operator and installation guide for **Ability ERP** on **Windows Server 2022** with **Microsoft SQL Server 2022 (`MSSQLSERVER`)**.

---

## 1. Target Production Architecture

| Component | Target Value |
|---|---|
| Operating System | Windows Server 2022 (64-bit) |
| Application Directory | `E:\ABILITY_ERP` (code & static frontend build only) |
| Data Directory | `E:\ABILITY_ERP_DATA` (documents, backups, logs, `config\.env`) |
| Server IP | `172.50.50.250` |
| Web & API URL | `http://172.50.50.250:3000` (port `3000`, scoped to `LocalSubnet`) |
| Health Check URL | `http://127.0.0.1:3000/api/health` |
| Node.js Runtime | **Node.js 20 LTS** (64-bit) |
| Python Prerequisite | **Python 3.12** (64-bit, on PATH) |
| Database Server | **Microsoft SQL Server 2022**, default instance **`MSSQLSERVER`** |
| Database Name | `ABILITY_ERP` |
| SQL Runtime Account | `ability_erp_app` (least-privilege: `db_datareader` + `db_datawriter` + `EXECUTE`) |
| Windows Service | `AbilityERP` (automatic boot start, `MSSQLSERVER` dependency, auto crash recovery) |

---

## 2. Step-by-Step One-Click Installation

### Step 1: Verify One-Time Prerequisites on Windows Server 2022
Ensure the server (`172.50.50.250`) has:
1. **Microsoft SQL Server 2022** installed on default instance `MSSQLSERVER` (Database Engine Services running).
2. **Node.js 20 LTS (x64)** installed and available on system `PATH` (`node -v` shows `v20.x.x`).
3. **Python 3.12 (x64)** installed with *Add python.exe to PATH* and *Install for all users* (`py -3.12 --version` shows `Python 3.12.x`).

### Step 2: Place Application Files in `E:\ABILITY_ERP`
Extract the release package into `E:\ABILITY_ERP` (or extract anywhere and let `INSTALL_ABILITY_ERP.bat` mirror the application files cleanly into `E:\ABILITY_ERP` without touching `E:\ABILITY_ERP_DATA`).

### Step 3: Run One-Click Installer (as Administrator)
Right-click **`INSTALL_ABILITY_ERP.bat`** -> **Run as administrator**.

*(Use `INSTALL_ABILITY_ERP.bat interactive` if you want to override `172.50.50.250`, `E:\ABILITY_ERP`, or `E:\ABILITY_ERP_DATA`.)*

The installer performs all steps automatically:
1. Checks OS, Administrator privileges, Node.js 20 LTS, Python 3.12, and `.NET 4.x csc.exe`.
2. Verifies `MSSQLSERVER` is installed, running, and reachable; ensures Mixed Mode authentication and local TCP port 1433 are active (without opening 1433 on the public firewall).
3. Creates database **`ABILITY_ERP`** ONLY if it does not already exist (existing databases and business records are never dropped or overwritten).
4. Creates least-privilege SQL login **`ability_erp_app`** with a randomly generated 32-character password stored solely in `E:\ABILITY_ERP_DATA\config\.env` (NTFS ACL locked to `Administrators` and `SYSTEM`).
5. Applies version-controlled, checksum-verified migrations from `server\db\migrations\` (`001_initial_erp_schema.sql`, `002_vendor_module_schema.sql`).
6. Installs backend Node dependencies (`npm ci`) and builds the production React frontend (`frontend\build\`).
7. Compiles and registers the native Windows Service **`AbilityERP`** (`AbilityERPService.exe`) with automatic startup, `MSSQLSERVER` dependency, crash recovery (`restart/10000/restart/30000/restart/60000`), and periodic `/api/health` supervision.
8. Creates a Windows Firewall inbound rule for TCP `3000` scoped to `LocalSubnet` (SQL Server port `1433` is never opened publicly).
9. Registers Task Scheduler jobs under `\AbilityERP\`:
   - `Watchdog` (runs every 5 minutes; restarts service unless stopped intentionally with `STOP_ABILITY_ERP.bat`).
   - `NightlyBackup` (runs daily at `01:30`; executes SQL Server `BACKUP DATABASE` + document archive + SHA-256 verification).
10. Starts `AbilityERP`, verifies `http://127.0.0.1:3000/api/health`, and writes a full diagnostic report to `E:\ABILITY_ERP_DATA\logs\INSTALLATION_REPORT_<timestamp>.txt`.

### Step 4: First Login
- Open `http://172.50.50.250:3000`.
- Retrieve the generated initial password from `E:\ABILITY_ERP_DATA\logs\INITIAL_ADMIN_PASSWORD.txt`.
- Sign in as `admin`, immediately change the password when prompted, clear `ERP_INITIAL_ADMIN_PASSWORD` from `E:\ABILITY_ERP_DATA\config\.env`, and delete `INITIAL_ADMIN_PASSWORD.txt`.

---

## 3. Daily Operations & Scripts

| Script | Purpose |
|---|---|
| `INSTALL_ABILITY_ERP.bat` | One-click full production install or safe code upgrade (preserves `.env` and all DB/document data) |
| `START_ABILITY_ERP.bat` | Start `AbilityERP` service, wait for `/api/health`, and open the portal |
| `STOP_ABILITY_ERP.bat` | Gracefully stop `AbilityERP` (sets `STOPPED_BY_ADMIN` so watchdog does not restart it) |
| `STATUS_ABILITY_ERP.bat` | Show Windows service state, SQL Server connectivity, firewall posture, and `/api/health` |
| `VERIFY_ABILITY_ERP.bat` | Run all health & security checks and save a fresh `INSTALLATION_REPORT_*.txt` |
| `MIGRATE_DATABASE_ABILITY_ERP.bat` | Safely apply pending numbered SQL Server migrations |
| `BACKUP_ABILITY_ERP.bat` | Take an immediate verified backup (`ABILITY_ERP.bak` + `files\` + SHA-256 `manifest.json`) |
| `RESTORE_ABILITY_ERP.bat` | Verify backup checksums + `RESTORE VERIFYONLY`, take `pre_restore` safety backup, and restore |
| `UNINSTALL_ABILITY_ERP.bat` | Remove Windows service, scheduled tasks, and firewall rules **without deleting SQL DB or `E:\ABILITY_ERP_DATA`** |

---

## 4. Security Safeguards

- **No Hardcoded Passwords**: SQL password, `JWT_SECRET`, and `VENDOR_DATA_KEY` are generated randomly at install time and stored only in `E:\ABILITY_ERP_DATA\config\.env` (restricted to `Administrators` and `SYSTEM`).
- **Least-Privilege Runtime Login**: The running Node.js service connects using `ability_erp_app` (`db_datareader`, `db_datawriter`, `EXECUTE` only — cannot drop tables or databases).
- **Non-Destructive Migrations**: Migrations track SHA-256 checksums in `dbo.schema_migrations` and explicitly reject `DROP DATABASE`, `DROP TABLE`, or `TRUNCATE TABLE`.
- **SQL Port 1433 Isolation**: Windows Firewall only opens TCP `3000` for `LocalSubnet`. Port `1433` is never opened to public networks.
- **Data Separation**: All uploaded files (`E:\ABILITY_ERP_DATA\files`), backups (`E:\ABILITY_ERP_DATA\backups`), logs (`E:\ABILITY_ERP_DATA\logs`), and `.env` (`E:\ABILITY_ERP_DATA\config\.env`) remain completely separate from `E:\ABILITY_ERP`.

---

## 5. Backups & Recovery

- **Automatic Backups**: Task Scheduler `\AbilityERP\NightlyBackup` runs `deploy\windows\scripts\Backup-AbilityERP.ps1 -Kind auto` every night at `01:30`.
- **Verification**: Every backup executes `BACKUP DATABASE ... WITH COPY_ONLY, COMPRESSION, CHECKSUM` followed by `RESTORE VERIFYONLY` and hashes every document file in `manifest.json`.
- **Retention**: Automatic (`auto_*`) backups older than `BACKUP_KEEP` days (default `30`) are pruned; `manual_*` and `pre_restore_*` backups are retained indefinitely.
- **Secrets Exclusion**: `.env` is intentionally excluded from general backups; keep an offline/vaulted copy of `E:\ABILITY_ERP_DATA\config\.env`.

---

## 6. Troubleshooting

| Issue | Check & Resolution |
|---|---|
| Installer stops on prerequisite | Check `node -v` (`v20.x`), `py -3.12 --version` (`3.12.x`), and `Get-Service MSSQLSERVER`. |
| Cannot connect to SQL Server | Ensure `MSSQLSERVER` service is Running (`Start-Service MSSQLSERVER`) and installer ran as Administrator. Check `E:\ABILITY_ERP_DATA\logs\install.log`. |
| Service fails after start | Inspect `E:\ABILITY_ERP_DATA\logs\erp-service.log` and `erp-service.err.log`. Run `VERIFY_ABILITY_ERP.bat`. |
| Browser cannot open `http://172.50.50.250:3000` | Run `STATUS_ABILITY_ERP.bat`. Verify client PC is on `LocalSubnet` and `Ability ERP - Web & API (TCP 3000)` firewall rule is active. |
| Pending migration error on startup | Run `MIGRATE_DATABASE_ABILITY_ERP.bat` as Administrator to apply new numbered SQL migrations safely. |

---

## 7. Environment Variables Reference (No Google AI Studio Secrets Required)

All production secrets and database credentials are generated **locally** during `INSTALL_ABILITY_ERP.bat` and written to `E:\ABILITY_ERP_DATA\config\.env` (NTFS-locked to `Administrators` and `SYSTEM`, never committed to GitHub or embedded in frontend code).

| Variable | Development (Preview / Local) | Production (`E:\ABILITY_ERP_DATA\config\.env`) |
|---|---|---|
| `ERP_ENVIRONMENT` | `development` | `production` |
| `HOST` / `APP_PORT` | `0.0.0.0` / `3000` | `0.0.0.0` / `3000` (listens on `172.50.50.250:3000` + `127.0.0.1:3000`) |
| `ERP_SERVER_ADDRESS` | `localhost` | `172.50.50.250` (used for fallback QR & portal links) |
| `ERP_ALLOWED_NETWORK` | Not required | `LocalSubnet` (Windows Firewall TCP `3000` scope) |
| `ERP_ALLOW_FACTORY_RESET` | `true` (implicit in dev) | `false` (blocks destructive factory-reset endpoints) |
| `ERP_STORAGE_ROOT` / `STORAGE_ROOT` / `BACKUP_DIR` / `LOG_DIR` | `./ABILITY_ERP_DATA` | `E:\ABILITY_ERP_DATA` (+ `\backups`, `\logs`) |
| `ERP_ENV_FILE` | Optional | Auto-set by `AbilityERPService` to `E:\ABILITY_ERP_DATA\config\.env` |
| `BACKUP_KEEP` | `5` | `30` (days to keep `auto_*` backups) |
| `DB_DIALECT` | `json` | `mssql` |
| `MSSQL_SERVER` / `MSSQL_PORT` / `MSSQL_INSTANCE` | Not required in `json` mode | `127.0.0.1` / `1433` / `MSSQLSERVER` |
| `MSSQL_DATABASE` / `MSSQL_USER` / `MSSQL_PASSWORD` | Not required in `json` mode | `ABILITY_ERP` / `ability_erp_app` / `<auto-generated 32-char>` |
| `MSSQL_ENCRYPT` / `MSSQL_TRUST_SERVER_CERT` | Not required in `json` mode | `true` / `true` (local SQL Server self-signed TLS) |
| `JWT_SECRET` / `VENDOR_DATA_KEY` / `WEBHOOK_CRON_SECRET` | Ephemeral / local dev key fallback | Auto-generated 32–48 char secrets |
| `ERP_INITIAL_ADMIN_PASSWORD` | Optional | Auto-generated 16-char bootstrap password (clear after first login) |
| `SMTP_HOST` (optional) | Empty (logged in outbox) | Optional company SMTP relay for outbound email |
| `REACT_APP_BACKEND_URL` / `REACT_APP_VERSION` | Empty (same-origin `/api`) | Empty (same-origin `/api`) / `1.1.0` |

