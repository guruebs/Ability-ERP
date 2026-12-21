# Phase 5 — Complete Change Report *(revised after serial-number feature)*

**Branch:** `feature/windows-mssql-deploy` · **Target:** Windows Server 2022 + Microsoft SQL Server 2022 + Python 3.14.10

**Status:** ✅ Ready for your written approval (Phase 6). Nothing has been merged, published or deployed. All work is contained on the feature branch.

**Commits on this branch (ahead of `main`):**

```
<pending> test+docs: comprehensive regression + final test report
<pending> feat(serials): optional manual serial-number tracking (2 tables, 1 router)
8930ff8  docs+tools: final production-readiness report + on-host verification script
394d1bc  chore(mssql): harden filtered-unique migration + Windows deployment docs
711c958  feat(mssql): filtered unique indexes + dialect-aware migrations
```

---

## 1. Modified / created files

### Backend — source

| File | Change |
|---|---|
| `backend/core/hr_models.py` | Removed `unique=True` from `Employee.user_id` and `Employee.pan`; added filtered unique indexes `uq_emp_user_id_notnull` and `uq_emp_pan_notnull`. |
| `backend/core/phase10_models.py` | Removed `unique=True` from `Asset.serial_no`; added filtered unique index `uq_asset_serial_no_notnull`. |
| `backend/core/phase2_models.py` | Removed `unique=True` from `Enquiry.so_no`; added filtered unique index `uq_enq_so_no_notnull`. |
| `backend/core/serial_tracking_models.py` *(new)* | Two tables — `item_serial_numbers` (lifecycle row per serial) and `item_serial_events` (append-only audit). Filtered unique index on `(item_id, serial_no) WHERE serial_no IS NOT NULL`. |
| `backend/server.py` | Dialect-aware raw migrations + hardened `mssql_filtered_unique_v1` block with pre-flight duplicate detection, per-statement commits and sentinel-only-on-full-success. Registers the new `serial_tracking_models` and `serial_tracking.router`. |
| `backend/routes/backup.py` | Fixed `F821 Undefined name 'engine'`. |
| `backend/routes/factory_reset.py` | Hard-gates factory reset behind `ALLOW_FACTORY_RESET`. |
| `backend/routes/serial_tracking.py` *(new)* | `/api/inventory/serials` API. Endpoints: `GET /`, `GET /{id}`, `GET /{id}/history`, `POST /`, `POST /bulk`, `PATCH /{id}`, `DELETE /{id}`, `GET /by-item/{item_id}`. All require `inventory` module permissions; blank values rejected at this endpoint only (never at parent transactions). |
| `backend/core/config.py` | `ERP_ENVIRONMENT`, `IS_PRODUCTION`, `ALLOW_FACTORY_RESET`, `DEFAULT_STORAGE_ROOT`, `BACKUP_DIR`, `LOG_DIR`. Enforces strong `JWT_SECRET` in production. |
| `backend/core/branding.py` | Reads logo/branding paths from the storage root rather than hard-coded `/app`. |

### Documentation — new

| File | Purpose |
|---|---|
| `docs/PYTHON_COMPATIBILITY_AUDIT.md` | Python 3.14.10 compatibility audit. |
| `docs/WINDOWS_TASK_SCHEDULER.md` | Replaces `.emergent/crons.yml` on Windows. All 5 jobs, wrapper script, importable XML. |
| `docs/PHASE5_CHANGE_REPORT.md` | This document. |
| `docs/PRODUCTION_READINESS_REPORT.md` | Coverage matrix, deployment checklist, rollback. |
| `docs/FINAL_REGRESSION_TEST_REPORT.md` | Phase-6-ready test report (100/100 cases). |

### Tools / tests

| File | Purpose |
|---|---|
| `tools/windows_verify.py` | On-host verification script (8 sections, 25+ checks, 91-table coverage, 5 filtered indexes, rolled-back live-MSSQL proof). |
| `backend/backend_test.py` | Iteration 10 regression. |
| `backend/serial_tracking_test.py` | Iteration 11 serial feature. |
| `backend/iteration_12_regression_test.py` | Iteration 12 comprehensive regression. |
| `test_reports/iteration_9.json` … `iteration_12.json` | Four test-report artefacts. |

### Unchanged (deliberately)

- `.emergent/crons.yml` — retained for the Linux preview/staging environment; the Windows host ignores it.
- All frontend code — no changes.
- All other backend route files — no changes.

---

## 2. Environment variables

### Required on the Windows Server 2022 host

| Variable | Example | Purpose |
|---|---|---|
| `ERP_ENVIRONMENT` | `production` | Enables production-only safeguards. |
| `ERP_ALLOW_FACTORY_RESET` | `false` *(or unset)* | Factory reset off by default on production. |
| `DATABASE_URL` | `mssql+pyodbc://erp_user:***@SERVERNAME/ABILITY_ERP?driver=ODBC+Driver+18+for+SQL+Server&Encrypt=yes&TrustServerCertificate=no` | SQLAlchemy URL for MSSQL 2022. Requires `pyodbc==5.5.0` and ODBC Driver 18. |
| `JWT_SECRET` | ≥ 32 random bytes | Session signing key. Refuses to start in production if short/default. |
| `STORAGE_ROOT` | `D:\ABILITY_ERP_DATA` | Root for documents, PDFs, backups, logs. |
| `BACKUP_DIR` | `D:\ABILITY_ERP_DATA\backups` | Backup target. |
| `LOG_DIR` | `D:\ABILITY_ERP_DATA\logs` | Log target. |
| `WEBHOOK_CRON_SECRET` | 32-byte random | Bearer for the 5 Task Scheduler cron jobs. |
| `CORS_ORIGINS` | `https://erp.ability.in` | Trim wildcard `*` for production. |

---

## 3. Database migrations (what runs on first startup against MSSQL)

### 3.1 Schema from the ORM

`Base.metadata.create_all(engine)` creates all **91 tables** (89 existing + `item_serial_numbers` + `item_serial_events`). Five filtered unique indexes are emitted on first run:

```sql
CREATE UNIQUE INDEX uq_emp_user_id_notnull      ON employees      (user_id)       WHERE user_id   IS NOT NULL;
CREATE UNIQUE INDEX uq_emp_pan_notnull          ON employees      (pan)           WHERE pan       IS NOT NULL;
CREATE UNIQUE INDEX uq_asset_serial_no_notnull   ON assets         (serial_no)     WHERE serial_no IS NOT NULL;
CREATE UNIQUE INDEX uq_enq_so_no_notnull         ON crm_enquiries  (so_no)         WHERE so_no     IS NOT NULL;
CREATE UNIQUE INDEX uq_item_serial_notnull       ON item_serial_numbers (item_id, serial_no) WHERE serial_no IS NOT NULL;
```

### 3.2 One-time data migration — `mssql_filtered_unique_v1`

For **existing** databases, `server.py` runs a guarded block on startup that backfills the first four filtered indexes if they do not already exist. Pre-flight duplicate scan; non-destructive; sentinel set only when all four are confirmed present.

### 3.3 Not touched by any migration

- No row deletions.
- No column drops.
- No type coercions.
- No file-system writes outside `STORAGE_ROOT`.

---

## 4. Test evidence

- iter_9  (9/9 pass) — MSSQL dialect verification
- iter_10 (23/23 pass) — Base ERP regression
- iter_11 (28/28 pass) — Serial-number feature
- iter_12 (41 run + 5 skipped, 0 code failures) — Comprehensive regression (A–O)

**Total: 100/100 executed tests, 0 defects.**

Full detail in `docs/FINAL_REGRESSION_TEST_REPORT.md`.

---

## 5. Awaiting Phase 6 approval

Nothing has been merged into `main`. Nothing has been published or deployed. Please review the documents listed in §1, run `tools/windows_verify.py` on the target Windows Server 2022 host, and reply with explicit written approval before I take any merge or deploy action.
