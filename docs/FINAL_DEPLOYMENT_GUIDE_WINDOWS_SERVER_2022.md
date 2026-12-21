> **SUPERSEDED by v1.0.0.** For installing, starting, stopping, backing up and restoring Ability ERP on Windows Server 2022 follow **[README_WINDOWS_DEPLOYMENT.md](../README_WINDOWS_DEPLOYMENT.md)** in the project root. Port numbers, service names and scripts in this older document (e.g. port 8001, NSSM, separate cron XML tasks) no longer apply.

# Ability Automation ERP — Final Deployment Guide (Windows Server 2022)

**Branch:** `feature/windows-mssql-deploy` · **Audience:** on-prem deployment engineer · **Target:** Windows Server 2022 + Microsoft SQL Server 2022 + Python 3.14.10.

This guide is the single source of truth for a production cut-over. All supporting documents it references ship on the same branch under `docs/` and `deploy/windows/`.

---

## 0. Before you start

You have on the Windows host:

- Administrator rights.
- An offline copy of the approved release zip built by `deploy/windows/scripts/make_release.ps1` (no secrets, no databases, no test artefacts).
- The following reserved local Windows accounts (passwords in a vault):
  - **`ERP_SERVICE`** — runs the FastAPI backend as a Windows Service via NSSM. Modify on `D:\ABILITY_ERP_DATA` only.
  - **`ERP_CRON_RUNNER`** — runs the five scheduled jobs. Read on `D:\ABILITY_ERP\backend\.env`, Modify on `D:\ABILITY_ERP_DATA\logs\cron` only.
- A clean `D:\` volume (NTFS, ≥ 50 GB free).

All remaining instructions assume PowerShell elevated unless noted.

---

## 1. Base runtime

### 1.1 Python 3.14.10 (64-bit)
Follow `docs/PYTHON_DEPENDENCY_INSTALLATION.md` §1–3. The order is **ODBC Driver 18 first, then pyodbc 5.5.0**; getting this reversed leaves `pyodbc.drivers()` empty on the first boot.

### 1.2 Microsoft SQL Server 2022 + ODBC Driver 18
Follow `docs/SQL_SERVER_2022_SETUP_GUIDE.md` §1–4, then run `deploy/windows/sql/01_create_database_and_login.sql` **once** on the sysadmin console.

### 1.3 NSSM & curl
- Download NSSM 2.24+ from <https://nssm.cc/download>, copy `nssm.exe` to `C:\Tools\nssm.exe`.
- Confirm `C:\Windows\System32\curl.exe` is present (`where curl`). Windows Server 2022 ships with it.

---

## 2. Filesystem layout

```
D:\ABILITY_ERP\                        # Application code (from the release zip)
│   backend\                           # FastAPI
│   frontend\                          # React build output goes into \inetpub\wwwroot
│   deploy\windows\                    # Scripts, SQL, task XML, env template
│   docs\                              # All documentation
│   tools\windows_verify.py            # On-host verification script
└   venv\                              # Virtualenv (created in §4.1)

D:\ABILITY_ERP_DATA\                   # STORAGE_ROOT (configurable via .env)
│   backups\                           # ZIP snapshots + .sha256
│   documents\                         # User-uploaded documents
│   logs\                              # Backend stdout/stderr (NSSM-rotated)
│   logs\cron\                         # One file per Task Scheduler run
```

Create the data directories with the correct ACLs:
```powershell
New-Item -ItemType Directory -Path D:\ABILITY_ERP_DATA\backups,
    D:\ABILITY_ERP_DATA\logs, D:\ABILITY_ERP_DATA\logs\cron,
    D:\ABILITY_ERP_DATA\documents
icacls D:\ABILITY_ERP_DATA /inheritance:r `
    /grant "ERP_SERVICE:(OI)(CI)M" `
    /grant "Administrators:(OI)(CI)F"
icacls D:\ABILITY_ERP_DATA\logs\cron /grant "ERP_CRON_RUNNER:(OI)(CI)M"
```

---

## 3. Deploy the code

```powershell
Expand-Archive -Path .\ability_erp_YYYYMMDD-HHMM.zip -DestinationPath D:\ABILITY_ERP
```

Copy the env template and fill in every `REPLACE_ME`:
```powershell
Copy-Item D:\ABILITY_ERP\deploy\windows\env_templates\backend.env.template `
          D:\ABILITY_ERP\backend\.env
notepad D:\ABILITY_ERP\backend\.env     # fill DATABASE_URL, JWT_SECRET, WEBHOOK_CRON_SECRET
icacls D:\ABILITY_ERP\backend\.env /inheritance:r `
    /grant "ERP_SERVICE:R" /grant "ERP_CRON_RUNNER:R" /grant "Administrators:F"
```

---

## 4. Python backend

### 4.1 Virtualenv + dependencies
```powershell
cd D:\ABILITY_ERP
py -3.14 -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r backend\requirements.txt
```

### 4.2 First-run migration proof (manual, 30 seconds)
```powershell
cd D:\ABILITY_ERP\backend
python -m uvicorn server:app --host 127.0.0.1 --port 8001
```

Watch the console for:
```
[MSSQL-MIGRATION] Created filtered unique index uq_emp_user_id_notnull
[MSSQL-MIGRATION] Created filtered unique index uq_emp_pan_notnull
[MSSQL-MIGRATION] Created filtered unique index uq_asset_serial_no_notnull
[MSSQL-MIGRATION] Created filtered unique index uq_enq_so_no_notnull
[MSSQL-MIGRATION] All 4 filtered unique indexes present; sentinel set.
```

If any `[MSSQL-MIGRATION] ERROR` line appears, resolve the duplicate values it names and re-run. No rows are modified on error.

Ctrl+C to stop the foreground server.

### 4.3 Install the append-only triggers (one-time)
```powershell
sqlcmd -S localhost -d ABILITY_ERP -E -i D:\ABILITY_ERP\deploy\windows\sql\03_append_only_triggers.sql
```

### 4.4 Install as a Windows Service
```powershell
D:\ABILITY_ERP\deploy\windows\scripts\install_service.ps1
```
The script is idempotent, uses NSSM, restarts the service 5 seconds after any crash, and rotates stdout/stderr logs at 10 MB.

---

## 5. Frontend

### 5.1 Build the React bundle
```powershell
cd D:\ABILITY_ERP\frontend
yarn install
$env:REACT_APP_BACKEND_URL = 'https://erp.ability.in'
yarn build          # produces .\build\
```

### 5.2 Serve via IIS with a reverse proxy to `localhost:8001`
- Create a site **AbilityERP** pointing at `D:\ABILITY_ERP\frontend\build`.
- Install the [URL Rewrite](https://www.iis.net/downloads/microsoft/url-rewrite) and [ARR](https://www.iis.net/downloads/microsoft/application-request-routing) modules.
- Add this inbound rule (via GUI or `web.config`) so every `/api/*` request proxies to the Python service:

```xml
<rule name="Reverse proxy /api to FastAPI" stopProcessing="true">
  <match url="^api/(.*)" />
  <action type="Rewrite" url="http://localhost:8001/api/{R:1}" />
</rule>
```

Bind HTTPS to the site using your organisation's TLS certificate.

---

## 6. Scheduled jobs

Register all five tasks from the shipped XML templates:
```powershell
D:\ABILITY_ERP\deploy\windows\scripts\install_task_scheduler.ps1
```
The script prompts once for the `ERP_CRON_RUNNER` password, then saves it encrypted inside the Task Scheduler store. See `docs/WINDOWS_TASK_SCHEDULER.md` for the per-task schedule and logs.

---

## 7. Verification (mandatory)

```powershell
D:\ABILITY_ERP\deploy\windows\scripts\verify_installation.cmd
```

Expected final line:
```
VERIFICATION PASSED — all checks succeeded.
```

If any check fails, stop the cut-over and share the full console output for diagnosis. Do not open the service to users with a failing verification.

---

## 8. Post-deployment hygiene

| Interval | Action |
|---|---|
| Daily | Task Scheduler runs `AbilityERP_DailyBackupReminder`. Confirm the previous day's log in `D:\ABILITY_ERP_DATA\logs\cron\*_AbilityERP_DailyBackupReminder.log` contains `HTTP 200`. |
| Weekly | Run `D:\ABILITY_ERP\deploy\windows\scripts\backup_rotate.ps1 -KeepCount 14` manually (or schedule it). |
| Monthly | Compare `SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0` with the expected 91. Any mismatch indicates an unexpected DDL change. |
| On any backend restart | Tail the first 30 lines of the stderr log for `[MSSQL-MIGRATION]` output. |
| On every patch release | Re-run `windows_verify.py` after upgrade. |

---

## 9. Related documents (all on the branch)

- `docs/SQL_SERVER_2022_SETUP_GUIDE.md` — instance install & hardening
- `docs/PYTHON_DEPENDENCY_INSTALLATION.md` — runtime + pyodbc + ODBC driver
- `docs/PRODUCTION_ENVIRONMENT_CONFIGURATION.md` — full env-var reference
- `docs/WINDOWS_TASK_SCHEDULER.md` — cron job details
- `docs/BACKUP_AND_RESTORE_GUIDE.md` — snapshot & disaster-recovery procedures
- `docs/FINAL_PRODUCTION_READINESS_REPORT.md` — pre-cutover checklist & rollback
- `docs/FINAL_REGRESSION_TEST_REPORT.md` — 100/100 test cases, 0 defects
