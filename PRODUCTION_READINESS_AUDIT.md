# ABILITY ERP — Final Production-Readiness Audit Report

**Target Deployment:** Windows Server 2022 · Microsoft SQL Server 2022 · IIS Reverse Proxy (HTTPS)  
**Production Domain:** `erp.abilityautomation.com`  
**Official Email Integration:** `sales@ability-automation.com` (Microsoft 365 Graph API OAuth 2.0 preferred + Office 365 SMTP STARTTLS:587 optional)  
**Default Backup & Log Paths:** `D:\ABILITY_ERP\Backups` · `D:\ABILITY_ERP\Logs`

---

## 1. Inspected Application Architecture

| Layer | Verified Implementation |
|---|---|
| Backend Runtime | Node.js 20 LTS + Express 5 (`server.js`, modular route routers in `server/routes/*.js`) |
| Frontend SPA | React 19 + Tailwind CSS + CRACO production bundle (`frontend/build`), served directly by `server.js` |
| Database | Microsoft SQL Server 2022 (`server/db/mssqlAdapter.js`, `server/db/migrations/001_initial_schema.sql`, checksum-verified forward-only `server/db/migrator.js`) with local JSON fallback for dev |
| Reverse Proxy & TLS | IIS 10 (`configure_iis.ps1`) with URL Rewrite 2.1 + ARR 3.0 proxying `erp.abilityautomation.com` -> `127.0.0.1:3000` (`app.set("trust proxy", "loopback")`) |
| Process Supervisor | Native .NET 4.x Windows Service (`AbilityERPService.cs` -> `AbilityERP` running as least-privilege `NT SERVICE\AbilityERP`) + 5-min Watchdog + 02:00 AM Nightly Backup |
| Email Engine | `server/mailEngine.js` + `server/routes/email.js` + `EmailConfigPanel.jsx` (Microsoft Graph API OAuth 2.0 Client Credentials + `nodemailer` Office 365 SMTP STARTTLS, encrypted secret storage, delivery logs, exponential-backoff retries) |

---

## 2. ERP Module Verification Matrix

| Module | Backend Route(s) & Capabilities Verified | Status |
|---|---|---|
| **Authentication & RBAC** | `POST /api/auth/login`, `/api/auth/me`, TOTP MFA, bcrypt password hashing, JWT expiry, role/department matrix (`server/security.js`), first-run admin claim | PASS |
| **Dashboard & Executive Analytics** | `/api/dashboard`, KPIs, pipeline charts, pending approvals, FY filtering | PASS |
| **CRM (Enquiries & Leads)** | `/api/crm/leads`, `/api/crm/enquiries`, business segments, conversion to quotation/order, automated email notifications | PASS |
| **Sales, Quotations & Sales Targets** | `/api/quotations`, `/api/quotations/:id/send-email`, `/api/orders`, `/api/orders/:id/approve`, fixed monthly targets & achievement tracking | PASS |
| **Engineering, Drawings & BOQ** | `/api/drawings`, `/api/work-orders`, inline PDF/image drawing viewer, client drawing approval auto-routing to Production & Store, BOQ linking | PASS |
| **Purchase & Vendor Portal** | `/api/rfqs`, `/api/purchase-requisitions`, `/api/purchase-orders`, `/api/purchase-orders/:id/send-email`, vendor onboarding/invoice portal & automated emails | PASS |
| **Inventory & Stores** | `/api/inventory/items`, bins, stock movements, GRN receipts, serial number tracking, project stock reservations & shortage alerts | PASS |
| **Manufacturing & Production** | `/api/production`, job cards with drawing access/download, panel allocation, QA/FAT approvals, dispatch & delivery challans | PASS |
| **Accounts, Invoicing & Tally** | `/api/invoices`, `/api/proforma`, receipts/payments, aging reports, Tally XML export (`server/routes/finance_hr.js`) | PASS |
| **Service, AMC & Commissioning** | `/api/service`, `/api/service-orders`, `/api/amc`, `/api/warranty`, `/api/commissioning` + automated customer/engineer emails | PASS |
| **HR & Employee Management** | `/api/hr/*` employees, attendance, leave, payroll, timesheets (`server/routes/finance_hr.js`) | PASS |
| **Reports, Exports & QR** | PDF document generation, Excel/CSV exports, Weekly Digest, Monthly Board Pack, scannable QR stickers | PASS |
| **Microsoft 365 Email & Logs** | `/api/email/config`, `/api/email/test`, `/api/email/logs`, `/api/email/logs/:id/retry`, `/api/email/retry-failed`, `/api/email/templates`, background retry worker | PASS |

---

## 3. Security & Data Protection Safeguards

1. **Zero Hardcoded Secrets:** All runtime credentials (`MSSQL_PASSWORD`, `JWT_SECRET`, `VENDOR_DATA_KEY`, `WEBHOOK_CRON_SECRET`, `MS_GRAPH_CLIENT_SECRET`, `SMTP_PASSWORD`) are excluded from source code and `.gitignore`; `.env.example` contains placeholders only.
2. **Encrypted Email Credentials & SSRF Protection:** Email secrets entered through the Admin UI are encrypted at rest with AES-256-GCM (`server/vendorCrypto.js`) and never echoed back by API responses; Microsoft Graph OAuth/sendMail URLs are strictly pinned to `login.microsoftonline.com` and `graph.microsoft.com`.
3. **Production Database Protection:** `configure_database.ps1` never drops or overwrites an existing database, takes a verified `pre_upgrade` backup before migrations, enforces least-privilege SQL permissions (`db_datareader`, `db_datawriter`, `EXECUTE`), and `ERP_ALLOW_FACTORY_RESET=false` blocks factory resets in production.
4. **Zero-Data-Loss Updates:** Application code (`AppDir`) is strictly separated from persistent data (`DataDir`), backups (`D:\ABILITY_ERP\Backups`), and logs (`D:\ABILITY_ERP\Logs`); `UPDATE_ABILITY_ERP.bat` backs up before updating and rolls back code automatically if post-update `/api/health` fails.

---

## 4. Items Requiring Manual Administrator Approval

1. **Microsoft 365 Entra ID Admin Consent:** A Microsoft 365 Global Administrator must register the app, grant `Mail.Send` (Application permission) admin consent, and optionally apply an Exchange Online Application Access Policy restricting delivery to `sales@ability-automation.com`.
2. **DNS & TLS Certificate:** Point `erp.abilityautomation.com` to the server IP and import/bind the SSL certificate in IIS (PFX or `win-acme`) followed by re-running `configure_iis.ps1`.
3. **SQL Server 2022 Mixed Mode & TCP/IP:** Confirm SQL Server Mixed Mode authentication and TCP/IP port 1433 are active before running `INSTALL_ABILITY_ERP.bat`.
4. **Off-Server Backup Copy:** Replicate `D:\ABILITY_ERP\Backups` to external/NAS/cloud storage.

---

## 5. Final Readiness Verdict

**STATUS: READY FOR GITHUB EXPORT AND WINDOWS SERVER 2022 PRODUCTION DEPLOYMENT** (subject to completing the 4 external infrastructure/admin-consent items listed in Section 4).
