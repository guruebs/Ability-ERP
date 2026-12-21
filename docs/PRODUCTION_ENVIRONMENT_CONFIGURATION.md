> **SUPERSEDED by v1.0.0.** For installing, starting, stopping, backing up and restoring Ability ERP on Windows Server 2022 follow **[README_WINDOWS_DEPLOYMENT.md](../README_WINDOWS_DEPLOYMENT.md)** in the project root. Port numbers, service names and scripts in this older document (e.g. port 8001, NSSM, separate cron XML tasks) no longer apply.

# Production Environment Configuration Reference

All environment variables are read at process start. Change any value → restart the backend (`nssm restart AbilityERP_Backend`).

The source of truth is `backend/.env` on the production host. The template is at `deploy/windows/env_templates/backend.env.template`. **Never commit a filled-in `.env` to source control.**

---

## 1. Required in production

| Variable | Example | Notes |
|---|---|---|
| `ERP_ENVIRONMENT` | `production` | Flips production-only guards on. Allowed values: `production`, `staging`, `development`. |
| `DATABASE_URL` | `mssql+pyodbc://erp_user:***@localhost/ABILITY_ERP?driver=ODBC+Driver+18+for+SQL+Server&Encrypt=yes&TrustServerCertificate=no` | SQLAlchemy URL. Requires pyodbc 5.5.0 and ODBC Driver 18. |
| `JWT_SECRET` | 48 random bytes (base64 / hex) | Session signing key. The backend refuses to start in production with a short or default value. |
| `WEBHOOK_CRON_SECRET` | 32+ random bytes | Bearer token used by the 5 Task Scheduler jobs. Shared with `deploy\windows\scripts\invoke_cron.cmd`. |
| `STORAGE_ROOT` | `D:\ABILITY_ERP_DATA` | Root for backups / documents / logs. Must exist and be writable by `ERP_SERVICE`. |
| `BACKUP_DIR` | `D:\ABILITY_ERP_DATA\backups` | Backup output directory. Defaults to `$STORAGE_ROOT\backups`. |
| `LOG_DIR` | `D:\ABILITY_ERP_DATA\logs` | Application log directory. Defaults to `$STORAGE_ROOT\logs`. |
| `CORS_ORIGINS` | `https://erp.ability.in` | Comma-separated list of trusted frontend origins. Never use `*` in production. |

---

## 2. Safety switches

| Variable | Default | Effect |
|---|---|---|
| `ERP_ALLOW_FACTORY_RESET` | `false` | Factory-reset endpoint returns 403 unless set to `true`. Must remain `false` outside of DR exercises. |
| `TRUST_HOSTS` | *(unset)* | If set (comma-separated), FastAPI adds `TrustedHostMiddleware`. Use when the ERP sits behind a reverse proxy with known hostnames only. |

---

## 3. Optional integrations

| Variable | Purpose |
|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Outbound email. If unset, the ERP uses only its in-app notification tray. |
| `COMPANY_LOGO_PATH` | Override auto-discovery. If unset, the backend looks under `STORAGE_ROOT\documents\branding\logo.png` (or `.jpg`). |
| `COMPANY_WATERMARK_TEXT` | PDF watermark label. Default: empty. |

---

## 4. Preview-only (NOT required on Windows)

These live in the Emergent preview `.env` for the Linux sandbox. They are safe to omit on the Windows host.

- `MONGO_URL` — unused by this application.
- `EMERGENT_LLM_KEY` — unused by this application.
- `STRIPE_API_KEY` — unused by this application.

---

## 5. Validating configuration without starting the service

```powershell
.\venv\Scripts\python.exe -c @"
import os, sys
required = ['ERP_ENVIRONMENT','DATABASE_URL','JWT_SECRET','WEBHOOK_CRON_SECRET','STORAGE_ROOT']
missing = [k for k in required if not os.environ.get(k)]
if missing:
    print('MISSING:', missing); sys.exit(1)
print('All required env vars set.')
"@
```

Or simply run `python tools\windows_verify.py` — the first section checks for every required variable.

---

## 6. Secret rotation playbook

- **`JWT_SECRET`** — rotating this logs every active user out. Plan a maintenance window; after rotation, restart the service and communicate the sign-in prompt to users.
- **`WEBHOOK_CRON_SECRET`** — rotate in lockstep with the Task Scheduler jobs. The wrapper script `invoke_cron.cmd` reads it from `backend/.env` on every run, so a single update file is sufficient; no task re-registration required.
- **Database password** — use `ALTER LOGIN erp_user WITH PASSWORD = N'<new>'` then update `DATABASE_URL`. Restart the backend.
