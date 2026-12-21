# Python Version Compatibility Audit — Ability Automation Solutions ERP
**Target:** Windows Server 2022 (x64) · Microsoft SQL Server 2022 · Microsoft ODBC Driver 18 · pyodbc
**Audit date:** 21 Nov 2026 · **Mode:** read-only (no production code, dependency or schema changes)
**Test workspace:** `/root/compat` (isolated copy of the backend, throw-away SQLite DB + storage)

---

## 1. Development environment (facts)
| Item | Value |
|---|---|
| Python used in development | **CPython 3.11.18** (`/root/.venv`, Linux aarch64, glibc 2.36) |
| `pip check` | No broken requirements |
| Pinned packages in `backend/requirements.txt` | 140 (incl. 1 URL wheel: litellm 1.80.0) |
| Packages the ERP code actually imports | 15 top-level (+ their dependencies) — see §2 |
| `pyodbc` | **NOT in requirements.txt and NOT installed** (preview runs on SQLite) |

The remaining ~110 pins are hosting-template packages that the ERP never imports
(motor, pymongo, boto3, stripe, litellm, openai, google-*, playwright, numpy, pandas,
tokenizers, mypy, black, flake8, …). They are not needed on the Windows server.

## 2. ERP runtime dependency set (what production really needs)
| Package | Pinned | Purpose | Windows x64 wheel for cp311 / 312 / 313 / 314 / 315 |
|---|---|---|---|
| fastapi | 0.110.1 | web framework | ✅ all (pure Python) |
| starlette | 0.37.2 | ASGI toolkit | ✅ all |
| pydantic / pydantic_core | 2.14.3 / 2.50.4 | validation (compiled core) | ✅ native cp311…cp315 |
| uvicorn | 0.25.0 | ASGI server | ✅ all |
| SQLAlchemy | 2.1.9 | ORM + `mssql+pyodbc` dialect | ✅ native cp311…cp315 |
| greenlet | 3.5.6 | SQLAlchemy dependency | ✅ native cp311…cp315 |
| **pyodbc** | **(missing) → 5.5.0 latest** | SQL Server driver bridge | ✅ native cp311…cp315 |
| python-multipart | 0.0.34 | file uploads | ✅ all |
| python-dotenv | 1.2.4 | `.env` loading | ✅ all |
| bcrypt | 4.1.3 | password hashing | ✅ abi3 (cp39-abi3-win_amd64) |
| PyJWT | 2.15.1 | session tokens | ✅ all |
| PyOTP | 2.12.1 | optional 2-step (TOTP) | ✅ all |
| qrcode | 8.2 | QR stickers / MFA | ✅ all |
| pillow | 13.0.0 | images / logo | ✅ native cp311…cp315 |
| pypdf | 7.1.1 | PDF watermark/read | ✅ all |
| pypdfium2 | 5.15.2 | PDF → PNG previews | ✅ py3-none-win_amd64 |
| openpyxl / et_xmlfile | 3.1.5 / 2.0.0 | Excel import/export | ✅ all |
| xlrd | 2.0.2 | legacy .xls preview | ✅ all |
| httpx / httpcore | 0.28.1 / 1.0.9 | (email module – disabled) | ✅ all |
| **tzdata** | 2026.6 | **required on Windows** for `ZoneInfo("Asia/Kolkata")` | ✅ all |
| anyio, sniffio, idna, h11, click, certifi, typing_extensions, typing-inspection, annotated-types | as pinned | transitive | ✅ all |

## 3. Full requirements.txt (140 pins) — Windows x64 wheel availability
Checked with `pip download --platform win_amd64 --only-binary=:all: --python-version 3.X` for every pin.
* **135 / 139** PyPI pins: wheels exist for **3.11, 3.12, 3.13, 3.14 and 3.15**.
* **No cp315 Windows wheel** (would need a C/Rust compiler on the server): `numpy 2.4.6` (also not in latest),
  `fastuuid 0.14.0` (also not in latest), `PyYAML 6.0.3` (fixed in 6.0.4), `pymongo 4.18.2` (fixed in 4.20.1).
  None of these is imported by the ERP, but it shows the 3.15 ecosystem is still catching up.

## 4. Test results in isolated environments (exact pinned versions + pyodbc 5.5.0)
Each venv was built with `uv` from the pins above; the suite ran against a copy of the backend.

| Check | 3.11.18 | 3.12.16 | 3.13.18 | 3.14.10 | 3.15.2 |
|---|---|---|---|---|---|
| Install of all runtime pins | ✅ | ✅ | ✅ | ✅ | ✅ |
| App import + startup (create tables, migrations, seed) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Login (bcrypt + JWT) | ✅ | ✅ | ✅ | ✅ | ✅ |
| 112 GET API endpoints (no 5xx; identical status map to 3.11) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Branded PDF builder + pypdf read + pypdfium2/pillow PNG preview | ✅ | ✅ | ✅ | ✅ | ✅ |
| bcrypt / TOTP / JWT, QR PNG, openpyxl round-trip, ZoneInfo IST | ✅ | ✅ | ✅ | ✅ | ✅ |
| Sales Order creation with `AASPL/26-27/XXX/00001` numbering | ✅ | ✅ | ✅ | ✅ | ✅ |
| Timesheet submit → bell approve → weekly nudge → cron auth | ✅ | ✅ | ✅ | ✅ | ✅ |
| All 89 tables compile to SQL Server DDL; OFFSET/FETCH paging | ✅ | ✅ | ✅ | ✅ | ✅ |
| pyodbc 5.5.0 + **ODBC Driver 18 (18.7.1.1)** load & attempt TDS login* | ✅ | ✅ | ✅ | ✅ | ✅ |
| Real `uvicorn` server process: /api/health 200 + login | – | – | – | ✅ | ✅ |
| **Total** | **14/14** | **14/14** | **14/14** | **14/14** | **14/14** |

\* No SQL Server instance is available in the test sandbox (SQL Server images are x86-64 only; sandbox is ARM64).
The driver was proven to load and reach the network layer on every version (`HYT00 Login timeout expired` against an
empty port, surfaced correctly by SQLAlchemy as `OperationalError`). A real login test must be done on the Windows server.

### Deprecation warnings observed
| Warning | Source | From | Impact |
|---|---|---|---|
| `datetime.utcnow()` deprecated | ERP code (12 call sites, e.g. `core/pdf.py:260`, `core/digest.py`, `core/watermark.py`, `routes/expenses.py`) | 3.12+ | Warning only; still works in 3.15 |
| `@app.on_event("startup")` deprecated | `server.py:73` | all | Warning only with pinned FastAPI |
| `asyncio.iscoroutinefunction` deprecated, **removed in 3.16** | FastAPI 0.110.1 internals | 3.14+ | **Blocks Python 3.16** until FastAPI is upgraded |
| `import multipart` → `python_multipart` | Starlette 0.37.2 | all | Warning only |
Production `JWT_SECRET` is 42 bytes (≥ 32 recommended) ✅.

## 5. Python release status (python.org devguide, Nov 2026)
| Version | Phase | Official Windows installer for latest patch | End of life |
|---|---|---|---|
| 3.11 (dev) | security-only | ❌ 3.11.18 is source-only (last Windows installer 3.11.9) | Oct 2027 |
| 3.12 | security-only | ❌ source-only (last Windows installer 3.12.10) | Oct 2028 |
| 3.13 | security-only | ❌ source-only | Oct 2029 |
| **3.14** | **bugfix** | ✅ **3.14.10** | **Oct 2030** |
| 3.15 (latest) | bugfix | ✅ 3.15.2 (released Oct 2026) | Oct 2031 |

## 6. SQL Server 2022 findings (independent of Python version — must be fixed before go-live)
These were found while auditing the MSSQL path. Not fixed (per instructions).
1. **Startup blocker:** `server.py` runs `CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_enquiries_so_no …` unguarded
   (`startup()` has `try/finally` without `except`). `IF NOT EXISTS` is invalid T-SQL → **the backend will not start on SQL Server.**
2. **Nullable UNIQUE columns:** `crm_enquiries.so_no`, `employees.user_id`, `employees.pan`, `assets.serial_no` are
   `unique=True` and nullable. SQL Server allows only **one NULL** in a UNIQUE constraint → the 2nd employee without PAN /
   login, 2nd asset without serial, 2nd enquiry without SO no. will be rejected. Needs filtered unique indexes
   (`… WHERE col IS NOT NULL`) — a schema change requiring your approval.
3. **Stale MSSQL script:** `docs/mssql_schema.sql` contains 39 tables; the application now has **89**. Must be regenerated
   (`tools/export_mssql_schema.py`) before building the production database.
4. **SQLite-only migrations:** `ALTER TABLE … ADD COLUMN …` (BOM snapshot, expense order_id) use SQLite syntax; they are
   wrapped in try/except so they won't crash, and on a fresh MSSQL DB `create_all` already creates those columns.
5. **Append-only audit triggers** are installed automatically only on SQLite; on MSSQL they must be applied from the
   (regenerated) schema script.

## 7. Windows Server findings
1. **Hard-coded Linux paths:** `core/branding.py` (`/app/ABILITY_ERP_DATA/...`), `routes/backup.py`, `routes/factory_reset.py`
   ignore `STORAGE_ROOT`. On Windows they resolve to `C:\app\ABILITY_ERP_DATA` instead of `D:\ABILITY_ERP_DATA`.
   The DB setting `branding_logo_path` also stores a Linux path → PDFs would print without the logo until updated.
2. **Scheduled jobs:** `.emergent/crons.yml` (5 jobs) only runs on the Emergent platform. On Windows Server these must be
   recreated in **Task Scheduler** (POST to `/api/cron/...` with `Authorization: Bearer <WEBHOOK_CRON_SECRET>`).
3. `tzdata` must be installed on Windows (Windows has no system IANA zone database) — already pinned ✅.
4. Run uvicorn as a Windows service (NSSM/WinSW) behind IIS/ARR or nginx; do not use `--reload` in production.

## 8. Recommendation
**Python 3.14.10 (64-bit, official python.org Windows installer).**
* Newest version that is both **in the bugfix phase with official Windows installers** and has a **fully mature wheel
  ecosystem** — every one of the 140 pins (and all ERP runtime packages + pyodbc 5.5.0) has native Windows x64 wheels.
* 14/14 isolated checks pass with the exact pinned versions; behaviour identical to the 3.11 development baseline.
* **No code changes required** to run on 3.14 (only non-blocking deprecation warnings).
* Supported until Oct 2030.

**Why not 3.15.2?** It also passes all ERP tests, but it was released ~6 weeks ago (2nd patch) and parts of the ecosystem
still lack Windows wheels (numpy, fastuuid). Re-evaluate after 3.15.4+ (early 2027).
**Why not 3.11 (dev version)?** Security-only; 3.11.18 has no Windows installer, so Windows would be stuck on 3.11.9 (2024)
without ~2.5 years of security fixes. Same applies to 3.12 and 3.13.
**Python 3.16:** not possible with FastAPI 0.110.1 (uses an asyncio API removed in 3.16).

### Proposed slim production requirements for Windows (NOT applied — for approval)
Same pinned versions as today, minus the template-only packages, plus pyodbc:
```
fastapi==0.110.1
starlette==0.37.2
pydantic==2.14.3
pydantic_core==2.50.4
annotated-types==0.8.0
typing_extensions==4.16.0
typing-inspection==0.4.5
anyio==4.16.0
sniffio==1.3.1
idna==3.20
uvicorn==0.25.0
h11==0.16.0
click==8.5.1
colorama==0.4.6        # click/uvicorn console colours on Windows
SQLAlchemy==2.1.9
greenlet==3.5.6
pyodbc==5.5.0
python-multipart==0.0.34
python-dotenv==1.2.4
bcrypt==4.1.3
PyJWT==2.15.1
PyOTP==2.12.1
qrcode==8.2
pillow==13.0.0
pypdf==7.1.1
pypdfium2==5.15.2
openpyxl==3.1.5
et_xmlfile==2.0.0
xlrd==2.0.2
httpx==0.28.1
httpcore==1.0.9
certifi==2026.10.23
tzdata==2026.6
```

### Suggested order of work (after your approval)
1. Fix the MSSQL startup blocker (§6.1) and add filtered unique indexes (§6.2).
2. Make branding/backup paths honour `STORAGE_ROOT` (§7.1).
3. Regenerate `docs/mssql_schema.sql` from the current 89-table model (§6.3).
4. Install Python 3.14.10 + ODBC Driver 18 on a staging Windows Server 2022, install the slim requirements, connect to
   SQL Server 2022 and run the smoke suite (`/root/compat/smoke.py` + `odbc_probe.py` can be reused).
5. Optional hygiene: replace `datetime.utcnow()` (12 sites) and migrate `on_event` → lifespan.
