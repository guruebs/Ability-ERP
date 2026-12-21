> **SUPERSEDED by v1.0.0.** For installing, starting, stopping, backing up and restoring Ability ERP on Windows Server 2022 follow **[README_WINDOWS_DEPLOYMENT.md](../README_WINDOWS_DEPLOYMENT.md)** in the project root. Port numbers, service names and scripts in this older document (e.g. port 8001, NSSM, separate cron XML tasks) no longer apply.

# Ability Automation ERP – Architecture, Deployment & Handover (Phase 1)

## 1. Architecture
| Layer | Technology | Notes |
|---|---|---|
| Frontend | React 19 + Tailwind + shadcn/ui (static build) | Fonts bundled locally (no CDN) – works fully offline on LAN |
| Backend | Python 3.11 FastAPI (REST/JSON, OpenAPI at `/api/docs`) | Stateless, runs as a Windows service (NSSM / IIS HttpPlatformHandler) |
| ORM | SQLAlchemy 2.x | Same models run on SQLite (preview) and **Microsoft SQL Server** (production) |
| Database | MS SQL Server 2019/2022 via `mssql+pyodbc` | Change only `DATABASE_URL` |
| Documents | Local folders `D:\ABILITY_ERP_DATA\` | DB stores metadata + relative path + SHA-256 |
| Auth | bcrypt passwords + TOTP authenticator (mandatory) + server-side sessions with idle timeout | No internet needed |

ASP.NET Core was the preferred stack; this platform generates Python/React. The design keeps the same principles (REST API, relational SQL Server schema, IIS-hostable, no cloud dependency). The relational schema (docs/mssql_schema.sql) can be reused if the API is ever re-implemented in .NET.

## 2. Windows Server deployment (offline LAN)
1. Install SQL Server, create database `ABILITY_ERP` and a SQL login for the ERP service.
2. Run `docs/mssql_schema.sql` (or let the app create tables on first start).
3. Install Python 3.11 + `Microsoft ODBC Driver 18 for SQL Server`; `pip install -r backend/requirements.txt pyodbc`.
4. `backend/.env`:
   ```
   DATABASE_URL=mssql+pyodbc://erp_user:<password>@SERVERNAME/ABILITY_ERP?driver=ODBC+Driver+18+for+SQL+Server&TrustServerCertificate=yes
   STORAGE_ROOT=D:\ABILITY_ERP_DATA
   JWT_SECRET=<long random string>
   CORS_ORIGINS=https://erp.ability.local
   ```
5. Run backend: `uvicorn server:app --host 127.0.0.1 --port 8001` as a Windows service (NSSM).
6. Build frontend: `REACT_APP_BACKEND_URL=https://erp.ability.local yarn build`; host `build/` in IIS and reverse-proxy `/api/*` to port 8001 (URL Rewrite + ARR). Bind an HTTPS certificate from the internal CA.
7. NTFS: grant `D:\ABILITY_ERP_DATA` modify rights to the ERP service account only (employees download via the ERP, never via shares).
8. Remote access: VPN or zero-trust gateway in front of IIS only.

## 3. Backup (Phase 8 will add in-app backup management)
Primary server → NAS (nightly SQL full + hourly log backups, robocopy of `D:\ABILITY_ERP_DATA`) → encrypted off-site copy. Test restores quarterly.

## 4. Security controls in Phase 1
- bcrypt (12 rounds) password hashing, password policy, forced change of temporary passwords
- Mandatory TOTP MFA for every user; admin can reset
- Account lockout after N failed attempts (configurable), login history of every attempt
- Idle session timeout (configurable), server-side session revocation on logout/deactivation/password reset
- Role permission matrix (module × 10 actions), department data scope (ALL / ALL_ORDERS / ASSIGNED), department commercial visibility, per-category document access
- Append-only audit log with SHA-256 hash chain (DB triggers block UPDATE/DELETE) + chain verification
- Documents never deleted – archival requires approval; SHA-256 verified on every download

## 5. Regenerate schema docs
`cd backend && python tools/export_mssql_schema.py` → `docs/mssql_schema.sql`, `docs/DATA_DICTIONARY.md` (with Mermaid ER diagram).
