> **SUPERSEDED by v1.0.0.** For installing, starting, stopping, backing up and restoring Ability ERP on Windows Server 2022 follow **[README_WINDOWS_DEPLOYMENT.md](../README_WINDOWS_DEPLOYMENT.md)** in the project root. Port numbers, service names and scripts in this older document (e.g. port 8001, NSSM, separate cron XML tasks) no longer apply.

# Ability ERP — Backup, Security & Windows Server Deployment

_Last updated after Phase 4–8 build_

## 1. Backup strategy

Three deployment options are supported; pick one at go-live or leave the final choice for the deployment engineer and use the runbook as-is.

### Option A — Local disk + SMB network share (recommended)

- **Primary location:** `D:\ABILITY_ERP_DATA\backups\`
- **Secondary copy (off-host):** a dedicated SMB share, e.g. `\\<nas-host>\ability-erp-backups\`
- **Retention:** 14 daily + 12 monthly snapshots (admin configurable).
- **Scheduler:** Windows Task Scheduler runs a nightly job at 01:00 IST that calls `POST /api/backup` with scope `DB_AND_FILES`, target `LOCAL_DISK`, then copies the file to the SMB share using `robocopy` with retry.

### Option B — Local disk only

Simplest option; snapshots stay on `D:` only. Suitable for staging or temporary deployments. Risk: if the server disk fails, backups are lost with the data.

### Option C — Decide at deployment time

Use the runbook below but defer the SMB target until the customer provides the share path and credentials. The in-app Backup page still produces local snapshots on day 1, so there is no coverage gap while the external target is finalised.

### Backup runbook (common to all options)

1. In the ERP → Administration → Backup, click **Run snapshot** with scope **Database + Document files**.
2. Record the snapshot name, size and SHA-256 shown. The same metadata is written in `backup_snapshots` (DB) and audited.
3. Verify locally: `certutil -hashfile <file> SHA256` must match.
4. (If Option A) `robocopy D:\ABILITY_ERP_DATA\backups \\<nas-host>\ability-erp-backups /E /R:3 /W:10 /LOG+:D:\ability-erp-backups.log`.
5. Quarterly: perform a restore drill into a staging environment by extracting the zip:
   - `database/` contains the SQLite file or an MSSQL readme.
   - `storage/` mirrors `D:\ABILITY_ERP_DATA` document tree.

### Restore

- **SQLite (dev/preview):** Stop backend, replace `database/ability_erp.db`, start backend.
- **MSSQL (production):** Use the native `RESTORE DATABASE` (MSSQL backups are taken natively; this tool packages supporting files and acts as a secondary artefact).

## 2. Security testing checklist (pre-go-live)

| Area | What to test | How |
| --- | --- | --- |
| RBAC | Non-privileged users cannot access other departments' orders or documents. | Log in as `vikas.yadav` (Purchase) and attempt `/api/orders/<id>` for an order not assigned to Purchase — expect `403`. |
| Audit immutability | Audit rows cannot be edited/deleted. | Try `UPDATE audit_logs ...`; MSSQL triggers block it. |
| Session timeout | Idle sessions expire. | Leave browser idle for the configured session timeout; next call returns 401. |
| Account lockout | Locks after N failed logins. | Submit `max_failed_logins + 1` bad passwords; account locks for `lockout_minutes`. |
| File access | Cannot escape `D:\ABILITY_ERP_DATA`. | Attempt relative paths in `GET /api/documents/<id>/download` — server rejects. |
| Portal tokens | Portal JWT cannot open internal endpoints. | Call `/api/orders` with a portal token — expect 401. |
| QR tokens | Revoked QR tokens do not resolve. | Revoke a token from Admin → QR, scan it — expect 404. |

## 3. Windows Server deployment (summary)

1. **Prereqs:** Windows Server 2019/2022, IIS with URL Rewrite + ARR, Python 3.11, Node 20 LTS, MSSQL Server 2019+.
2. **Database:** create `AbilityERP` DB in MSSQL; create a SQL login with `db_owner` on it; set `DATABASE_URL` in `backend/.env` to `mssql+pyodbc://<user>:<pw>@<host>/AbilityERP?driver=ODBC+Driver+17+for+SQL+Server`.
3. **Storage root:** point `storage_root` setting (System Configuration) to `D:\ABILITY_ERP_DATA`. The `backups` sub-folder must exist and be writable by the backend service account.
4. **Backend:** install dependencies with `pip install -r backend/requirements.txt`. Host behind IIS/ARR reverse proxy using Uvicorn-as-Windows-Service.
5. **Frontend:** `yarn build` → serve `/build` via IIS static site. `REACT_APP_BACKEND_URL` baked in at build time to the ERP's public URL.
6. **MFA:** optional. Admins can toggle per user; no key management required.
7. **Email:** optional. Set `EMERGENT_EMAIL_KEY` (or configure another SMTP relay) to turn on real delivery. Until then, digests/alerts land in `backend.out.log` in log-only mode.
8. **Scheduler:** copy `.emergent/crons.yml` entries into Windows Task Scheduler as HTTP POST calls to `/api/cron/*` with the `WEBHOOK_CRON_SECRET` bearer header.
9. **Backups:** configure the chosen backup option from §1.
10. **Go-live checklist:** audit immutability triggers installed, admin user password rotated, MFA offered to key users, HTTPS certificate installed on the ARR front-end, backup drill rehearsed.

## 4. Data dictionary

Refer to `docs/DATA_DICTIONARY.md` and `docs/mssql_schema.sql` — both are regenerated by `backend/tools/export_mssql_schema.py` after each model change.
