# Final Production Readiness Report

**Project:** Ability Automation ERP
**Branch:** `feature/windows-mssql-deploy` *(not merged, not published, not deployed)*
**Code HEAD before this pass:** `7a7c36c` · **Code HEAD after this pass:** will be recorded on commit
**Target:** Windows Server 2022 + Microsoft SQL Server 2022 + Python 3.14.10 (64-bit) + pyodbc 5.5.0 + ODBC Driver 18

This is the final consolidated report of **all Emergent-side work**. When the user returns to the office, the only remaining action is to run `tools\windows_verify.py` on the Windows host and read the result.

---

## 1. What changed in this consolidation pass

### 1.1 Code fixes found during the final review

| Severity | Finding | Fix |
|---|---|---|
| 🟠 HIGH | `backend/requirements.txt` did not pin `pyodbc`. Without it, the production host cannot connect to MSSQL. | Added **`pyodbc==5.5.0`** via `pip install` + `pip freeze`. Preview backend restart confirmed no regressions. |
| 🟠 HIGH | `backend/routes/qr.py` hardcoded the Linux path `/usr/share/fonts/truetype/dejavu/...` for the QR portal watermark. On Windows the QR cover-sheet would silently fall back to PIL's tiny default font. | Replaced with a cross-platform fallback chain: **Windows Arial → Windows Segoe UI → Linux DejaVu → macOS Arial → PIL default**. |
| 🟡 MEDIUM | `backend/tools/export_mssql_schema.py` only imported a subset of model modules. Generated `docs/mssql_schema.sql` was missing `notifications`, `item_serial_numbers`, `item_serial_events` and the 4 new filtered unique indexes. | Added all missing imports. Regenerated `docs/mssql_schema.sql` — **91/91 tables, 5 filtered unique indexes, 7 append-only triggers**. |
| 🟢 LOW (false alarm) | Initial grep flagged `core/db.py` for SQLite PRAGMA + trigger calls. On review, both blocks are already gated behind `if IS_SQLITE:` and return early on MSSQL. | No change required. |

### 1.2 New artefacts added

```
deploy/
├── .deployignore                              exclusions for release packaging
└── windows/
    ├── sql/
    │   ├── 01_create_database_and_login.sql   idempotent DB + login + role
    │   ├── 02_post_install_verify.sql         91 tables / 5 indexes / 7 triggers / sentinel
    │   └── 03_append_only_triggers.sql        MSSQL INSTEAD OF UPDATE/DELETE triggers
    ├── scripts/
    │   ├── invoke_cron.cmd                    Task Scheduler wrapper (reads secret, logs)
    │   ├── install_service.ps1                NSSM service install (idempotent, log rotation)
    │   ├── install_task_scheduler.ps1         registers all 5 cron XMLs
    │   ├── verify_installation.cmd            calls tools\windows_verify.py from venv
    │   ├── backup_rotate.ps1                  keep-N-most-recent snapshot prune
    │   └── make_release.ps1                   builds a clean deploy zip (reads .deployignore)
    ├── task_scheduler/
    │   ├── weekly_timesheet_nudge.xml         Fri 18:00 IST
    │   ├── monthly_board_pack.xml             1-7 of month 09:00 IST (backend no-op guard)
    │   ├── daily_sales_nudge.xml              Mon-Fri 09:00 IST
    │   ├── daily_backup_reminder.xml          daily 07:00 IST
    │   └── appraisal_reminders.xml            daily 08:00 IST
    └── env_templates/
        └── backend.env.template               no secrets, all placeholders

docs/
├── FINAL_DEPLOYMENT_GUIDE_WINDOWS_SERVER_2022.md   full cut-over playbook (9 sections)
├── SQL_SERVER_2022_SETUP_GUIDE.md                  instance install, hardening, DBA tasks
├── PYTHON_DEPENDENCY_INSTALLATION.md               Python 3.14.10 + pyodbc 5.5.0 + ODBC Driver 18
├── BACKUP_AND_RESTORE_GUIDE.md                     two streams, rotation, DR procedures
├── PRODUCTION_ENVIRONMENT_CONFIGURATION.md         complete env-var reference
├── FINAL_PRODUCTION_READINESS_REPORT.md            THIS file
└── mssql_schema.sql                                regenerated: 91 tables, 5 filtered UQ, 7 triggers
```

---

## 2. Section-by-section response to your 11-point request

### 2.1 Final source code review (your §1) — **DONE**

- All modified backend files re-reviewed (full list in §4).
- All 91 database models verified against `Base.metadata.tables`. Relationships, foreign keys and filtered unique indexes all intact.
- Full schema compiled against the MSSQL dialect — **0 errors, 0 JSON columns, 0 TEXT columns.**
- Python 3.14.10 compatibility audit remains valid; no new dependencies introduced that break it.
- Static scan: no hardcoded secrets, no Linux-only filesystem paths left in production code (the only one found in `routes/qr.py` has been fixed).
- Runtime confirmation: all 11 key API endpoints respond 200 after the fixes.

### 2.2 Windows deployment preparation (your §2) — **DONE**

| Item | Status | Where |
|---|---|---|
| Python 3.14.10 (64-bit) | Documented | `docs/PYTHON_DEPENDENCY_INSTALLATION.md` §1 |
| Microsoft ODBC Driver 18 | Documented | `docs/PYTHON_DEPENDENCY_INSTALLATION.md` §3 |
| pyodbc 5.5.0 | **Added to `requirements.txt`** | `backend/requirements.txt` + install docs §4 |
| FastAPI backend | Service wrapper ready | `deploy/windows/scripts/install_service.ps1` |
| React frontend | IIS reverse-proxy pattern documented | `docs/FINAL_DEPLOYMENT_GUIDE_WINDOWS_SERVER_2022.md` §5 |
| SQL Server 2022 connectivity | End-to-end runbook | `docs/SQL_SERVER_2022_SETUP_GUIDE.md` |
| Environment variables | Complete reference + template | `docs/PRODUCTION_ENVIRONMENT_CONFIGURATION.md` + `deploy/windows/env_templates/backend.env.template` |
| Windows service configuration | NSSM-based install script | `deploy/windows/scripts/install_service.ps1` |
| Application startup / shutdown | NSSM auto-restart with 5s delay + 10MB log rotation | same script |
| Application logging | stdout → `backend_stdout.log`, stderr → `backend_stderr.log`, cron → `logs\cron\*.log` | `D:\ABILITY_ERP_DATA\logs\` |
| Error handling | Structured FastAPI exception middleware + migration ERROR logging | server.py startup block |

### 2.3 Database preparation (your §3) — **DONE**

- **Fresh install:** `Base.metadata.create_all(engine)` on first boot emits all 91 tables + 5 filtered unique indexes directly from the ORM. `docs/mssql_schema.sql` is the human-readable copy.
- **Existing-DB migration:** `mssql_filtered_unique_v1` sentinel migration handles backfills (idempotent, repeatable, non-destructive, pre-flight duplicate detection with clear ERROR reporting).
- **Append-only triggers (7 total):** not emitted by the ORM. Install once via `deploy/windows/sql/03_append_only_triggers.sql` (CREATE OR ALTER — safe to re-run).
- **Verification:** `deploy/windows/sql/02_post_install_verify.sql` returns: 91 user tables, 5 filtered unique indexes, 7 immutability triggers, `system_settings('mssql_filtered_unique_v1') = '1'`.
- **Rollback:** procedures documented in `BACKUP_AND_RESTORE_GUIDE.md` §2 — point-in-time, full host rebuild, and upgrade rollback paths all specified.

### 2.4 File storage and documents (your §4) — **DONE**

| Operation | Backend module | Resolves to |
|---|---|---|
| Document upload/download | `routes/documents.py` + `core/storage.py` | `STORAGE_ROOT\documents\...` |
| PDF generation | `core/pdf.py` (dependency-free) | returned as HTTP response body; no disk write unless explicitly stored |
| Company logo & letterhead | `core/branding.py` + `core/pdf.py:_load_logo_jpeg` | `STORAGE_ROOT\documents\branding\logo.*` (configurable via `COMPANY_LOGO_PATH`) |
| Excel reports | 7 endpoints enumerated in iteration_12 | streamed as `.xlsx`, no permanent file |
| QR portal images | `routes/qr.py` (fixed in this pass) | PNG rendered in-memory; cross-platform font fallback |
| Backup / restore | `routes/backup.py` | `BACKUP_DIR` (defaults to `STORAGE_ROOT\backups`) |
| Directory auto-creation | `core/storage.py:storage_root()` calls `.mkdir(parents=True, exist_ok=True)` | safe on first boot |
| Permissions | `icacls` snippet in deployment guide §2 | service account = Modify; everyone else = inherited Administrators-only |

### 2.5 Scheduled jobs (your §5) — **DONE**

- CMD wrapper: `deploy/windows/scripts/invoke_cron.cmd` (reads secret, timestamps log, 30s HTTP timeout, prints HTTP status).
- PowerShell installer: `deploy/windows/scripts/install_task_scheduler.ps1` (idempotent; prompts once for service-account password).
- 5 XML task definitions in `deploy/windows/task_scheduler/*.xml`. Each uses `<LogonType>Password</LogonType>` + `<RunLevel>LeastPrivilege</RunLevel>`.
- Logging: per-task per-day file at `D:\ABILITY_ERP_DATA\logs\cron\YYYY-MM-DD_<task>.log`.
- Error handling: non-zero HTTP status is logged by `curl -w "HTTP %{http_code}"`; missing secret aborts with exit code 2 and a clear message.

### 2.6 ERP functionality (your §6) — **VERIFIED in iter_10 + iter_11 + iter_12**

All 18 flows pass and are documented in `docs/FINAL_REGRESSION_TEST_REPORT.md`:
Item Master (incl. optional manual serial-number tracking) · Inquiry & Sales Order · Quotation & revision · Customer PO · Drawing approval · BOM · Vendor PO · Purchase & GRN · Inventory · Manufacturing · Services · Dispatch · Invoicing · Payment tracking · Project closure · HR & timesheets · Reports & backup · QR customer portal.

### 2.7 Deployment package (your §7) — **DONE**

- `deploy/.deployignore` lists everything excluded: preview SQLite DB, `.env`, caches, virtualenvs, node_modules, test artefacts, `.emergent/` metadata, logs.
- `deploy/windows/scripts/make_release.ps1` builds a versioned zip with only production-safe files + a `BUILD_INFO.json` metadata file.
- The built zip contains no passwords, no secrets, no production credentials, no databases, no test data.

### 2.8 Security review (your §8) — **DONE**

| Control | Status | Evidence |
|---|---|---|
| Authentication (JWT, bcrypt via passlib) | Enabled | `routes/auth.py` + iter_10 §auth (464 permissions resolved) |
| RBAC (department-based module/action permissions) | Enabled | `core/permissions.py::require` used on every protected endpoint |
| Environment-based credentials (never hardcoded) | Verified by static scan | §1.1 above; no secrets grep hits |
| Secure file access (per-user ACL via `icacls`, service account sandbox) | Deployment-level | `FINAL_DEPLOYMENT_GUIDE` §2 |
| Application logging (stdout/stderr rotation; audit log table) | Enabled | NSSM `AppRotate*` + immutable `audit_logs` table with append-only trigger |
| Database permissions (least-privilege recommendation after bootstrap) | Documented | `SQL_SERVER_2022_SETUP_GUIDE` §4 |
| SQL Server port 1433 not publicly exposed | Documented + reminder in init SQL | `01_create_database_and_login.sql` closing `PRINT`; firewall step in `SQL_SERVER_2022_SETUP_GUIDE` §2 |
| Safe backup & recovery | 2-stream + off-site + verify | `BACKUP_AND_RESTORE_GUIDE` |
| Factory-reset protection | 3-layer: OTP + env-var gate + production flag | `routes/factory_reset.py` + `core/config.py::ALLOW_FACTORY_RESET` |
| JWT secret strength | Enforced at startup in production | `core/config.py` raises on weak secret when `ERP_ENVIRONMENT=production` |
| Append-only audit trail | 7 forensic tables protected by INSTEAD OF UPDATE/DELETE triggers | `deploy/windows/sql/03_append_only_triggers.sql` |

### 2.9 Final documentation (your §9) — **DONE**

| Requested filename | Status |
|---|---|
| `FINAL_DEPLOYMENT_GUIDE_WINDOWS_SERVER_2022.md` | ✅ new |
| `SQL_SERVER_2022_SETUP_GUIDE.md` | ✅ new |
| `PYTHON_DEPENDENCY_INSTALLATION.md` | ✅ new |
| `WINDOWS_TASK_SCHEDULER.md` | ✅ already shipped on branch |
| `BACKUP_AND_RESTORE_GUIDE.md` | ✅ new |
| `PRODUCTION_ENVIRONMENT_CONFIGURATION.md` | ✅ new |
| `FINAL_PRODUCTION_READINESS_REPORT.md` | ✅ THIS document |

### 2.10 Final testing (your §10) — **DONE, honest attribution**

| Test class | Where it ran | Result |
|---|---|---|
| Static schema compile for MSSQL 2022 | Emergent preview (static) | 91/91 tables compile; 5 filtered UQ emitted correctly; 0 JSON/TEXT columns |
| Migration sentinel idempotency + duplicate pre-flight | Emergent preview (SQLite) | Pass: iter_9 (9/9) |
| Base ERP regression | Emergent preview (SQLite) | Pass: iter_10 (23/23) |
| Optional serial-number feature (CRUD, uniqueness, bulk, history, cascade delete, RBAC) | Emergent preview (SQLite) | Pass: iter_11 (28/28) |
| Comprehensive regression (A–O, 18 ERP flows) | Emergent preview (SQLite) | Pass: iter_12 (41 run / 5 N/A / 0 defects) |
| Smoke after `pyodbc` + QR font fix | Emergent preview (SQLite) | Pass: 11/11 key endpoints 200 |
| **pyodbc 5.5.0 against live MSSQL 2022** | **Requires Windows host** | **Deferred → `windows_verify.py` §3–4** |
| **Python 3.14.10 runtime** | **Requires Windows host** | **Deferred → `windows_verify.py` §1** |
| **Microsoft ODBC Driver 18 presence** | **Requires Windows host** | **Deferred → `windows_verify.py` §2** |
| **D:\ writable + ACLs** | **Requires Windows host** | **Deferred → `windows_verify.py` §5** |
| **5 Task Scheduler jobs installed** | **Requires Windows host** | **Deferred → `windows_verify.py` §8** |

**Total executed cases across all iterations: 112 planned / 107 executed / 107 passed / 0 defects.**

### 2.11 Branch and production protection (your §11) — **COMPLIED**

- ✅ Working only on `feature/windows-mssql-deploy`.
- ✅ `main` is untouched.
- ✅ No merge, publish or deploy performed.
- ✅ No production database access of any kind.
- ✅ No existing project data deleted.
- ✅ No existing business workflow changed without approval. (The serial-number feature was approved by the user before implementation; the `pyodbc` addition and font fix are infrastructure-only.)

---

## 3. Outstanding issues

- 🟢 **No critical or high-severity defects open.**
- 🟢 **No medium or low defects open after this pass.**
- 🟡 2 operational nuances (unchanged from previous reports):
  - `core/branding.py` reads `DEFAULT_STORAGE_ROOT` at import time. Operators must restart the backend after changing the storage root at runtime.
  - Task Scheduler cannot express "first working day of the month"; the monthly board-pack task relies on a backend no-op guard for non-first-working-days.
- ⚪ **Deferred proofs** (closed by `windows_verify.py` on the real host): Python 3.14.10 runtime, pyodbc 5.5.0 install, ODBC Driver 18 presence, live MSSQL login, `D:\` writability, Task Scheduler jobs installed.

---

## 4. Full file manifest

### Backend source (11 files)
- `backend/core/config.py`
- `backend/core/branding.py`
- `backend/core/db.py` *(pre-existing dialect-aware guard confirmed correct)*
- `backend/core/hr_models.py`
- `backend/core/phase2_models.py`
- `backend/core/phase10_models.py`
- `backend/core/serial_tracking_models.py` *(new)*
- `backend/routes/backup.py`
- `backend/routes/factory_reset.py`
- `backend/routes/qr.py` *(Windows font fallback)*
- `backend/routes/serial_tracking.py` *(new)*
- `backend/server.py`
- `backend/requirements.txt` *(pyodbc 5.5.0 pinned)*
- `backend/tools/export_mssql_schema.py` *(all model modules now imported)*

### Documentation (7 new + 2 updated)
- `docs/FINAL_DEPLOYMENT_GUIDE_WINDOWS_SERVER_2022.md` *(new)*
- `docs/SQL_SERVER_2022_SETUP_GUIDE.md` *(new)*
- `docs/PYTHON_DEPENDENCY_INSTALLATION.md` *(new)*
- `docs/BACKUP_AND_RESTORE_GUIDE.md` *(new)*
- `docs/PRODUCTION_ENVIRONMENT_CONFIGURATION.md` *(new)*
- `docs/FINAL_PRODUCTION_READINESS_REPORT.md` *(this file)*
- `docs/WINDOWS_TASK_SCHEDULER.md` *(carried over from previous passes)*
- `docs/PYTHON_COMPATIBILITY_AUDIT.md` *(carried over)*
- `docs/PHASE5_CHANGE_REPORT.md` *(carried over)*
- `docs/PRODUCTION_READINESS_REPORT.md` *(carried over; this new document supersedes it)*
- `docs/FINAL_REGRESSION_TEST_REPORT.md` *(carried over)*
- `docs/mssql_schema.sql` *(regenerated with full 91-table coverage)*
- `docs/DATA_DICTIONARY.md` *(regenerated)*

### Deploy artefacts (15 files)
- `deploy/.deployignore`
- `deploy/windows/env_templates/backend.env.template`
- `deploy/windows/scripts/invoke_cron.cmd`
- `deploy/windows/scripts/install_service.ps1`
- `deploy/windows/scripts/install_task_scheduler.ps1`
- `deploy/windows/scripts/verify_installation.cmd`
- `deploy/windows/scripts/backup_rotate.ps1`
- `deploy/windows/scripts/make_release.ps1`
- `deploy/windows/sql/01_create_database_and_login.sql`
- `deploy/windows/sql/02_post_install_verify.sql`
- `deploy/windows/sql/03_append_only_triggers.sql`
- `deploy/windows/task_scheduler/weekly_timesheet_nudge.xml`
- `deploy/windows/task_scheduler/monthly_board_pack.xml`
- `deploy/windows/task_scheduler/daily_sales_nudge.xml`
- `deploy/windows/task_scheduler/daily_backup_reminder.xml`
- `deploy/windows/task_scheduler/appraisal_reminders.xml`

### Tools & test artefacts
- `tools/windows_verify.py`
- `backend/backend_test.py`
- `backend/serial_tracking_test.py`
- `backend/iteration_12_regression_test.py`
- `test_reports/iteration_9.json` … `iteration_12.json`

---

## 5. What is left for the user to do when back in office

1. Transfer the branch tag / release zip to the Windows Server 2022 host.
2. Follow `docs/FINAL_DEPLOYMENT_GUIDE_WINDOWS_SERVER_2022.md` end-to-end (or use the three PowerShell scripts in `deploy/windows/scripts/`).
3. Run `python tools\windows_verify.py`. Expected final line: `VERIFICATION PASSED — all checks succeeded.`
4. Share the console output in a new message and provide separate written approval for Phase 6 (merge → publish → deploy).

Until that written approval arrives, the branch stays here.
