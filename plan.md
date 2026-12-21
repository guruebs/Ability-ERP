# plan.md — Recycle Bin + Data Wipe (MVP) + GRN Traceability (Phase 5) + Serial Lifecycle (Phase 6) + Drawing Pack / FAT / Type-wise Numbering (Phase 9) + **Windows Server 2022 Deployment Prep (v1.0.0)**

## 1) Objectives

### A) Recycle Bin + Data Wipe (MVP) ✅ COMPLETE
- Add **soft delete (Recycle Bin)** for core business entities.
- Access: **System Administrator + Management only** for delete/restore/purge.
- **Deletion is blocked if linked children exist** (no unsafe cascade).
- Provide a **safe data-wipe utility** that removes transactional/operational data (including inventory & stores) while preserving master configuration.
- Deliver a **clean production-ready starting point** with only the intended admin user(s) remaining active.

**Current status:** Recycle Bin is complete and tested. **Clear Business Data** (admin API + router registration + admin UI + OTP gating + audit-safe wipe) is **complete and verified**.

Key behavior (as delivered):
- Endpoint: `POST /api/admin/clear-business-data` (OTP gated; full-access admin only)
- Preserves configuration tables (users/roles/permissions/departments/system settings/numbering/FY/FG numbering config)
- Clears all operational data including **Inventory & Stores**
- **Deactivates all users except `kailash.kumar`** (when `only_keep_me_active=true`)
- Wipes uploaded files under storage root, preserving protected folders: `backups`, `15_BACKUP_STAGING`, `logs`
- Wipes `audit_logs` and `login_history` when `keep_audit=false`, **but still writes a fresh post-wipe AuditLog entry** so the action is always traceable

---

### B) GRN Traceability, Reversal, Print Slip, Low-Stock Alerts (Phase 5) ✅ COMPLETE
- **Receipt History on PO**: show every past GRN under a Purchase Order.
- **GRN Print Slip**: branded one-page PDF.
- **Low-Stock Alert**: flag below reorder level.
- **Reverse a Receipt**: reverse a specific GRN; deduct stock and reopen PO pending quantities.

**Current status:** Implemented end-to-end (backend + frontend) and validated.

---

### C) Item-wise Serial Number Lifecycle (Phase 6) ✅ COMPLETE (Baseline) / 🔧 Hardening optional
> Note: The original plan described Phase 6 as “new / not started”. In this project state, the core serial system exists and is actively used across GRN + production + challans, with FG server-side auto-numbering already delivered.

Delivered serial compliance components:
- Purchased components: **manual serial entry enforced** at GRN
- Finished goods: **server-side auto serial generation** tied to BOM/production completion (FGNumberingConfig)
- Serial delete-safety: deletion hooks release/return serials appropriately (Production Jobs + Challans + GRN)

Optional future hardening (still listed as Phase 6 continuation):
- One unified “serial timeline” UI combining GRN → Issue → Production consumption → FG → Dispatch/Challan → Customer → Warranty.

---

### D) Challans, Proforma & Accounts delete safety ✅ COMPLETE
- Returnable/Non-returnable Delivery Challans with approval gating, stock deduction, return overdue alerts, PDF.
- Proforma Invoices (PI) generation + PDF + 1-click conversion to Tax Invoice.
- Admin delete hooks through Recycle Bin:
  - Production Jobs (undo stock + release serials)
  - Delivery Challans (undo stock + serial moves)
  - GRNs (reverse stock + serials + reopen PO)
  - Customer Invoices (blocked if receipts/amount exist)
  - Vendor Bills (blocked if payments/amount exist)
  - Customer Receipts (undo amount allocation and recompute invoice status; restore re-applies)

---

### E) Drawings Upgrade: new types + delete + type-wise numbering + Drawing Pack checklist + FAT sign-off (Phase 9) ✅ COMPLETE
**Goal:** Treat Engineering deliverables as a controlled “Drawing Pack” per order and provide FAT sign-off workflows.

User-confirmed business rules / choices:
- **FAT lock on dispatch:** **WARN ONLY** (never block dispatch)
- **FAT sign-off methods:** support **all three**
  1) staff record sign-off (name, date, remarks)
  2) print sheet + upload signed scan
  3) customer portal approve
- **Type-wise numbering format:** `AASPL/{TYPE}/{FY}/0001/R0` (sequence per FY per drawing type)
  - Codes: `GA`, `SLD`, `BOM`, `FAT`, `CD` (Control Desk), `FDN`, `WIR`, `TRM`, `OTH`
  - Existing drawings numbering unaffected (no production drawings assumed)
- **Drawing pack checklist:** the five key types `GA/IGA`, `SLD/System Configuration`, `BOM`, `FAT`, `Control Desk` are required by default but can be marked **Not Needed** per order with a reason.

**Current status:** Completed, integrated (backend + frontend + portal + dispatch), and tested (iteration_20). Any temporary test data used for verification was removed afterwards.

Delivered in this phase:
- Drawing types list updated and renamed:
  - `GA` displayed as **GA / IGA**
  - `SLD` displayed as **SLD / System Configuration**
  - Added: **BOM**, **FAT**, **Control Desk**
  - Existing: Foundation/Wiring/Termination/Other preserved
- Type-wise drawing numbering implemented:
  - Backend: `core/utils.gen_drawing_no(db, drawing_type, date)` now issues `AASPL/{CODE}/{FY}/{SEQ:04d}` per FY per type (`DWG_{CODE}` sequence namespace)
  - Drawings create/upload uses the selected type to allocate from the correct counter
- Drawing Pack checklist (per order):
  - Model: `DrawingPackWaiver(order_id, drawing_type, reason, created_by/at)`
  - API: `/api/drawing-pack/orders`, `/api/drawing-pack/orders/{id}`, waive/unwaive
  - UI: Drawings page **Drawing Pack** tab + per-order pack dialog
  - UI: Order Control Centre (Engineering tab) shows the pack panel
  - Upload dialog supports linking a drawing to an order, and is auto-prefilled when launched from the pack
- FAT sign-off workflow:
  - Model: `FatSignoff(signoff_no, order_id, drawing_id, status, method, signer fields, scan storage fields, recorded_by, portal_user_id)`
  - API: prepare sign-off from an approved FAT drawing; generate PDF sheet; sign via staff record; sign via signed-scan upload + download scan
  - Portal: customer can view and approve FAT sign-off sheets; approve requires explicit declaration tick
  - PDF: `core/pdf.build_fat_signoff_pdf` produces a printable / attachable sign-off sheet
- Dispatch warn-only integration:
  - Dispatch create returns `fat_warning` string when FAT is not signed off (never blocks)
  - Dispatch dialog shows amber banner when FAT is not signed; green banner when FAT signed
- Drawing delete via Recycle Bin:
  - New Recycle entity: `drawing` (revision-level delete)
  - Rules: only newest revision can be deleted (older revisions blocked by newer revision); revisions referenced by FAT sign-offs are blocked
  - Hook behavior:
    - deleting R1 restores R0 status back from `REVISED` to its pre-revise status derived from customer decision
    - restoring R1 marks the previous revision back to `REVISED`
  - Whole-drawing delete supported via `bulk-delete` newest-first revisions
- Recycle registry enhanced:
  - Added optional `before_restore` hook to validate restore prerequisites and rollback properly on restore failures

---

### F) **Windows Server 2022 Deployment Prep (v1.0.0)** ✅ COMPLETE (preview-side) / ⏳ Real-server validation required
**Goal:** Prepare the latest Ability ERP on branch `feature/serial-ui-fy-selector` for Windows Server 2022 deployment as **v1.0.0**, without merging into outdated `main`, and without removing any existing functionality.

**Deployment targets (as configured):**
- Server IP (default): `172.50.50.250`
- Employee URL: `http://172.50.50.250:3000`
- Backend API: `http://172.50.50.250:8000/api`
- Health check: `http://172.50.50.250:8000/api/health`
- Backend binds to `0.0.0.0` (configurable), correct CORS + firewall, **no database ports exposed**

**Branch / commit delivered:**
- Branch: `feature/serial-ui-fy-selector`
- Commit: `e90d60b60938ef36e86dd1cfec95c3d332c63d33`
- Note: No GitHub remote is configured in the workspace; push must be done via the user’s **Save to GitHub** flow.

**Delivered in this phase:**
- **Five one-click operator scripts (root):**
  - `INSTALL_ABILITY_ERP.bat`, `START_ABILITY_ERP.bat`, `STOP_ABILITY_ERP.bat`, `BACKUP_ABILITY_ERP.bat`, `RESTORE_ABILITY_ERP.bat`
  - Plus `STATUS_ABILITY_ERP.bat` (status/health/tasks)
  - All ASCII + CRLF, auto-elevate in production mode, no destructive overwrites of `.env` or data.
- **Main Windows launcher:** `deploy/windows/launcher/AbilityERP.ps1` (~614 lines)
  - Implements: install, supervise, start/stop (graceful shutdown), backup/restore, cron webhook caller, status.
  - Duplicate prevention: global mutex `Global\AbilityERP_Supervisor`.
  - Logging + log rotation (10MB, keep 5).
  - Task Scheduler: registers **8 jobs** under `\AbilityERP\`:
    - `Server` (startup supervisor), `Watchdog` (ensure supervisor), `NightlyBackup` (01:30), and 5 cron jobs.
  - Firewall rules:
    - Inbound TCP 3000 and 8000 allowed only from `LocalSubnet` by default.
    - SQL Server port is **never** opened.
- **Frontend server / proxy:** `deploy/windows/frontend_server.js`
  - Static serve of production build.
  - Reverse proxy `/api/*` → backend.
  - Build-dir traversal protection fixed.
- **Environment templates:** `deploy/windows/env_templates/`
  - Separate production vs development templates.
  - Secrets injected at install, and `backend\.env` ACL’d to **Administrators + SYSTEM**.
- **Optional IIS HTTPS reverse-proxy template:** `deploy/windows/iis/web.config`
  - For company-network HTTPS termination + same-origin API.
- **Backend Windows runtime support:**
  - `backend/requirements-windows.txt` (runtime pinned set incl. `pyodbc`)
  - `backend/run_server.py`
  - `backend/tools/erp_backup.py` (DB + documents + checksum manifest; pre-restore safety backup)
  - `backend/tools/fresh_db_check.py` (fresh DB + seed/login sanity check)
- **Frontend v1.0.0 build readiness (Node 20 LTS):**
  - `frontend/package.json` version = `1.0.0`
  - committed `frontend/package-lock.json`
  - clean install requirement met: `npm ci` (no `--force`, no `--legacy-peer-deps`)
  - `react-day-picker` upgraded 8 → 9; `calendar.jsx` rewritten for v9 API
  - Centralized API base: `frontend/src/lib/api.js` exports `BACKEND_BASE` derived from `REACT_APP_BACKEND_URL` (supports empty same-origin)
  - Updated pages to use `BACKEND_BASE`: `Portal.jsx`, `QRAdmin.jsx`, `SystemConfig.jsx`, `HR/Employees.jsx`
  - Footer displays `Ability ERP v1.0.0` with `data-testid=app-version`
- **Backend safety guards (production protection):**
  - Reject development server DB URLs in production mode
  - Reject wildcard CORS (`*`) in production mode
  - Reject short cron secrets
  - `/api/health` and `/api/` include version + database type
- **Git hygiene:**
  - `.gitignore` updated to exclude `.env` files, SQLite DBs, `ABILITY_ERP_DATA`, uploads, backups, logs, `run/`, `venv/`, `node_modules/`, `build/`.
  - Verified: no sensitive files currently tracked.
  - Note: older Git history previously contained DB/doc samples; ignoring does not remove history (history rewrite procedure documented in README).
- **Operator guide:** `README_WINDOWS_DEPLOYMENT.md` at repo root.

**Tests passed (preview + offline simulation):**
- Node 20: `npm ci` + production build (direct and same-origin API modes).
- AJV layout check (`schema-utils` → `ajv@8`).
- Fresh DB install/seed + one-time admin login + forced password-change flow.
- Production guards: dev DB url rejected, wildcard CORS rejected, short secret rejected.
- Backup → verify → restore (SQLite + documents + SHA-256 manifest + pre-restore safety backup).
- Graceful shutdown + `.stop` file behavior; PID/stop files cleaned.
- Live preview regression: `test_reports/iteration_24.json` (26 modules render, forced-password-change 403 + unblock, version badge).

**Not yet verified (must be tested on the real Windows server before go-live):**
- Install on clean Windows Server 2022 (`172.50.50.250`).
- SQL Server 2022 end-to-end (schema create, Alembic migration `upgrade head`, restart, rollback).
- Reboot autostart: ERP up within 60–90 seconds.
- LAN access from a second computer.
- Backup/restore on the real production data folder.
- IIS + company certificate HTTPS reverse proxy (if required).

---

## 2) Implementation Steps

### Phase 1 — Core POC (Backend only): prove the hardest flow works ✅ DONE
(unchanged)

---

### Phase 2 — V1 App Development (Backend + Frontend): expand to all entities ✅ DONE
(unchanged)

---

### Phase 3 — Data Wipe (Dry-run first, then gated execution) ✅ COMPLETE (Admin API + UI)
**What is complete**
- `/app/backend/routes/clear_data.py` implements business-data wipe
- Registered in `/app/backend/server.py`
- UI exposed in `/app/frontend/src/pages/SystemConfig.jsx` under **Danger zone**

**Final implementation details (as shipped)**
- Backup (SQLite): `VACUUM INTO backups/pre_clear_*.db`
- Dependency-safe deletion: `reversed(Base.metadata.sorted_tables)`
- Trigger bypass: temporary drop + reinstall of `IMMUTABLE_TABLES` triggers
- Sequence reset: clears `sqlite_sequence`
- Users preserved; deactivates all users except requester when configured
- Audit/login history wiped if configured; post-wipe audit entry written
- Files wiped if configured except protected folders
- Security: requires `settings.edit`, `ctx.full_access`, OTP gating

---

### Phase 4 — Enquiry → Sales Order + PO → GRN receiving (partial) ✅ DONE
(unchanged)

---

### Phase 5 — GRN Traceability, Reversal, Print Slip, Low-Stock Alerts ✅ COMPLETE
(unchanged)

---

### Phase 6 — Serial Number Lifecycle (Procure → Build → Dispatch → Customer Trace) ✅ COMPLETE (baseline)
**Delivered:** strict purchased-component serial entry, FG auto-numbering, delete-safe reversals.

**Optional follow-on hardening:** unified serial lifecycle timeline UI + stricter cross-module reconciliation.

---

## Phase 7 — FG Serial Compliance Audit ✅ COMPLETED
- FG serials auto-generated server-side at panel finish (FGNumberingConfig, atomic_next_seq), locked in UI, configurable in System Config > FG numbering.
- Python runtime upgrade not possible on platform (locked to 3.11).

---

## Phase 8 — Returnable & Non-Returnable Delivery Challans ✅ COMPLETED
(unchanged)

## Phase 8.1 — Admin delete for challans / production ✅ COMPLETED
(unchanged)

---

## Phase 9 — Drawings Upgrade: Drawing Pack, FAT Sign-off, Type-wise Numbering, Drawing Delete ✅ COMPLETED

### 9.1 Type-wise Drawing Numbering (per FY per type) ✅ DONE
**Objective:** implement `AASPL/{TYPE}/{FY}/0001/R0` numbering per drawing type.

**Delivered backend changes**
- `core/utils.gen_drawing_no(db, drawing_type, date)` issues per-FY per-type sequences.
- Type code mapping implemented: GA/SLD/BOM/FAT/CD/FDN/WIR/TRM/OTH.
- Drawings create/upload now allocates the correct number based on selected `drawing_type`.

**Delivered frontend changes**
- No special UI migration needed; numbers display as usual.

---

### 9.2 Drawing Pack Checklist per Order ✅ DONE
**Objective:** show which of the 5 key deliverables are present and approved.

**Delivered data model**
- `core/drawing_pack_models.py`
  - `DrawingPackWaiver(order_id, drawing_type)` unique constraint + reason + who/when.

**Delivered backend endpoints** (`/api/drawing-pack/*`)
- `GET /api/drawing-pack/orders`: overview for many orders (supports search + incomplete-only)
- `GET /api/drawing-pack/orders/{order_id}`: full checklist summary + FAT section
- `POST /api/drawing-pack/orders/{order_id}/waive`: mark Not Needed with mandatory reason
- `DELETE /api/drawing-pack/orders/{order_id}/waive/{dtype}`: remove waiver

**Delivered frontend**
- Drawings page: new **Drawing Pack** tab with overview table and order drill-down.
- Per-order checklist panel with quick actions:
  - Upload missing type (pre-fills type + order)
  - Mark missing type “Not Needed” + reason
  - Undo waiver
- Order Control Centre (Engineering tab): embeds the same `DrawingPackPanel`.

---

### 9.3 FAT Sign-off workflow ✅ DONE
**Objective:** produce a customer sign-off sheet from an internally approved FAT drawing and track sign-off.

**Business rule:** Dispatch is **warn-only** when FAT sign-off missing.

**Delivered data model**
- `FatSignoff` with PENDING/SIGNED state, STAFF/SCAN/PORTAL methods, signer metadata, scan file metadata.

**Delivered backend endpoints** (`/api/drawing-pack/*`)
- `POST /api/drawing-pack/fat/from-drawing/{drawing_id}`: prepare (idempotent while pending)
- `GET /api/drawing-pack/fat/{signoff_id}/sheet`: PDF sheet
- `POST /api/drawing-pack/fat/{signoff_id}/sign-staff`: staff-recorded sign-off
- `POST /api/drawing-pack/fat/{signoff_id}/sign-scan`: upload signed scan (pdf/image)
- `GET /api/drawing-pack/fat/{signoff_id}/scan`: download scan
- `GET /api/drawing-pack/orders/{order_id}/fat-status`: status summary for UI + dispatch warnings

**Delivered portal endpoints**
- `GET /api/portal/fat-signoffs`
- `GET /api/portal/fat-signoffs/{id}/sheet`
- `POST /api/portal/fat-signoffs/{id}/approve` (requires explicit declaration accept=true)

**Delivered PDF**
- `core/pdf.build_fat_signoff_pdf()` builds the sign-off sheet.

---

### 9.4 Dispatch integration (warn-only) ✅ DONE
- Dispatch create endpoint now returns `fat_warning` string when FAT is not signed.
- Dispatch UI shows a warning banner (`dn-fat-warning`) but allows creation.

---

### 9.5 Drawing Delete (wrong revision / whole drawing) via Recycle Bin ✅ DONE
**Objective:** allow admins to delete drawings safely (including wrong revision uploads).

**Recycle Bin entity**
- `entity_type = drawing` (revision-level)
- Owned children: `drawing_history` rows
- Files kept until purge to support safe restore

**Blockers**
- Newer revision exists (cannot delete older revision out-of-order)
- FAT sign-offs reference that revision

**Hooks**
- `before_delete`: if a later revision is deleted, previous revision is reactivated (status restored from customer decision)
- `before_restore`: ensures revision chain can be restored safely (prevents inconsistent chains)
- `after_restore`: marks previous revision back to `REVISED`

**UI**
- Drawing detail: admin **Delete revision** button (DeleteBinButton)
- Drawing detail: admin **Delete whole drawing** (bulk-delete newest-first revisions)

---

## 3) Next Actions (immediate)

### Completed (already done)
1. Recycle Bin implementation + UI ✅
2. Clear Business Data utility + UI (OTP gated) ✅
3. GRN phase 5 (history + reversal + PDF + low-stock) ✅
4. FG numbering config + strict server-side FG serial generation ✅
5. Delivery Challans + PDF + overdue returns + delete safety ✅
6. Proforma invoices + PDF + conversion ✅
7. Admin delete safety via Recycle Bin: Production Jobs, Challans, GRNs, Customer Invoices, Vendor Bills ✅
8. Customer Receipt delete safety (reconcile invoice received_amount/status) ✅
9. Drawings Upgrade Phase 9 (type-wise numbering + Drawing Pack + FAT sign-off + dispatch warn-only + drawing delete) ✅
10. Readiness alerts (100% + 80% + stall warning) ✅
11. **Windows Server 2022 deployment prep v1.0.0 (preview-side)** ✅
   - One-click `.bat` scripts + `AbilityERP.ps1`
   - Task Scheduler + firewall rules
   - Backup/restore tool
   - Frontend production build & dependency fixes
   - Documentation (`README_WINDOWS_DEPLOYMENT.md`)
   - Regression testing (`iteration_24.json`) ✅

### Next (required before go-live on Windows)
> These items are **not** claimable as “production-ready” until they are executed on the actual server.

1. **Clean Windows install test** on Windows Server 2022 (no existing Python/node env assumed):
   - Run `INSTALL_ABILITY_ERP.bat` as Administrator
   - Confirm `http://172.50.50.250:3000` loads
   - Confirm `http://172.50.50.250:8000/api/health` returns `version=1.0.0`
2. **LAN test** from a second computer:
   - Frontend at `http://172.50.50.250:3000`
   - API at `http://172.50.50.250:8000/api` (direct) OR same-origin via IIS reverse proxy
3. **Reboot test:** restart Windows; verify ERP autostarts via Task Scheduler within 60–90 seconds.
4. **SQL Server 2022 production DB test (end-to-end):**
   - Create DB/login, set `DATABASE_URL` (ODBC Driver 18)
   - Run migrations (`alembic upgrade head`), restart, and verify all modules operate
   - Rollback test on a non-production copy: `alembic downgrade -1`
5. **Backup/restore drill** on Windows with real data folder:
   - Manual backup while in use
   - Verify restore prompt + pre-restore safety backup
   - Restore to a test folder or maintenance window
6. **Security hardening review:**
   - Confirm firewall scope is correct (`LocalSubnet` or explicit range)
   - Confirm database ports not exposed
   - Confirm `.env` ACL and data folder permissions
7. **HTTPS enablement (if required):**
   - Configure IIS + certificate + reverse proxy
   - Switch to same-origin mode (no LAN exposure of 3000/8000)

### Next (optional backlog)
- Add a consolidated Engineering dashboard that shows:
  - Drawing Pack completion % per order
  - pending customer approvals
  - pending FAT sign-offs
- Improve drawing-number migration rules if legacy drawings exist in a live deployment.
- Add file purge hooks to ensure drawing files are removed on Recycle purge (if not already handled by current storage cleanup).

---

## 4) Success Criteria

### Recycle Bin + Data Wipe ✅ Achieved
- Recycle Bin works and is role gated.
- Clear Business Data endpoint is registered and callable (`POST /api/admin/clear-business-data`).
- After clear (with production-preferred settings):
  - All business/operational data including Inventory & Stores is removed.
  - System configuration remains.
  - `kailash.kumar` remains active; all other users become inactive.
  - Uploaded files wiped except protected folders.
  - Audit/login history wiped if configured; post-wipe audit entry exists.

### GRN Phase 5 ✅ Achieved
- Receipt history exists under PO.
- GRN PDF prints.
- Reversal reopens PO pending quantities and updates stock safely.

### Accounts delete safety ✅ Achieved
- Customer receipts can be deleted/restored with invoice reconciliation.
- Customer invoice and vendor bill deletes are blocked when money movements exist.

### Drawings Upgrade Phase 9 ✅ Achieved
- Drawings are numbered per type per FY: `AASPL/{TYPE}/{FY}/0001/R0`.
- Each order shows a Drawing Pack checklist for the five key types with per-order waiver.
- FAT sign-off sheet can be generated and signed via staff/scan/portal.
- Dispatch shows a clear FAT warning when sign-off is missing (no hard block).
- Admin can delete a wrong drawing revision safely via Recycle Bin; system prevents out-of-order revision deletes.

### Drawings Upgrade Phase 10 ✅ Achieved
- **Pack Reminders** (weekly cron, replaced monthly board pack slot):
  - `.emergent/crons.yml` entry `weekly-drawing-pack` fires Monday 09:00 IST.
  - Endpoint `/api/cron/drawing-pack-reminder` acks immediately and queues background fan-out.
  - Admin-triggered run via `/api/drawing-pack/send-reminder-now` and preview via `/api/drawing-pack/reminder-preview`.
  - Each active order (CONFIRMED / IN_PROGRESS / PRODUCTION / READY_TO_DISPATCH / PARTIALLY_DISPATCHED) with any missing or unapproved GA/SLD/BOM/FAT/Control Desk (and no "not needed" waiver) is included.
  - Bells go to every Engineering Head (ENG dept, role level HEAD) and every management user (MGT dept) with one bell per recipient per day (idempotent by `record_ref`).
  - "Send reminder now" button added to Drawing Pack admin view (Drawings page -> Drawing Pack tab).
- **Portal Drawing Approval** (GA/IGA + SLD/System Configuration):
  - `/api/portal/drawings`: lists customer's own GA/SLD drawings with sent-to-customer timestamp.
  - `/api/portal/drawings/{id}/download`: watermarked download of the attached file.
  - `/api/portal/drawings/{id}/decision`: Approve (with declaration tick), Approve with comments, or Request changes (remarks required).
  - Records customer decision with signer name/designation into `Drawing.customer_decision`, `customer_remarks` and a `DrawingHistory` entry; posts in-app bells to ENG heads + management + the staff who sent it.
  - Full audit trail (`PORTAL_APPROVED` / `PORTAL_APPROVED_WITH_COMMENTS` / `PORTAL_REJECTED` / `PORTAL_DOWNLOAD`).
  - Customer Portal home now has an "Engineering drawings for your approval" section with a Review dialog mirroring the FAT sign-off UX.

### Drawings Upgrade Phase 11 ✅ Achieved — Pack Snapshot PDF
- New `build_drawing_pack_snapshot_pdf` in `core/pdf.py` renders a one-page PDF listing every pending order, its project, status, and the specific pack types missing or unapproved, plus a per-type tally.
- Weekly cron (`send_pack_reminders`) now also emails that PDF to engineering heads + management through Emergent Managed Email when `EMERGENT_EMAIL_KEY` is configured. When the key is absent (current state) the in-app bell is still sent and the email step is skipped silently (logged).
- Admin UI (Drawings → Drawing Pack): added a **Snapshot PDF** download button right next to **Send reminder now**. The same PDF is what the email attaches.
- `/api/drawing-pack/send-reminder-now` and `/api/drawing-pack/reminder-preview` now return `email_configured`, `mails_sent`, and `mail_errors` so the UI can tell the user whether the email part went out.
- `/api/drawing-pack/snapshot.pdf` streams the same PDF for ad-hoc download.

### Accounts Receipts: Edit + Bulk Delete ✅ Achieved
- `PATCH /api/accounts/receipts/{rid}` lets admins (`accounts.edit`) fix mode / reference / notes / date. Amount, customer and linked invoice are intentionally not editable here — those still require delete + re-create so invoice `received_amount` and status stay consistent.
- Mode validation is enforced server-side: `NEFT, RTGS, IMPS, UPI, CHEQUE, DD, CASH, CARD, OTHER`.
- FY lock is honoured (`ensure_fy_writable`) on both the original and new dates.
- Full edit is captured in audit (`RECEIPT_EDIT`) with previous + new values so it can be traced in Audit Explorer.
- Frontend: Accounts → Receipts tab now has
  - row checkboxes + header "select all" with a selection toolbar showing count + total
  - **Delete selected (N)** destructive button (requires an audit reason) that calls the existing `/api/recycle/bulk-delete` with `entity_type=customer_receipt`
  - per-row **Edit** button that opens a dialog pre-filled with date / mode / reference / notes
- Deletion still goes through the Recycle Bin, so each receipt can be restored and each invoice reconciled back exactly like a single delete.

### Drawing Pack: inline delete ✅ Achieved
- Each drawing chip in the per-order Drawing Pack dialog now shows a red bin icon beside the status badge (admin / drawings.delete only). Clicking it uses the same Recycle Bin preview + reason flow as the "All drawings" tab, with full restore + revision safety rules.
- Each FAT customer sign-off sheet in the Drawing Pack row also gets a bin icon while it is PENDING. Signed FAT sheets are refused at delete time with a friendly 409 — "If it was signed by mistake, record a new sheet instead."
- New entity type `fat_signoff` registered in `core/recycle_registry.py` with:
  - `before_delete` that blocks SIGNED sheets and writes a `FAT_SHEET_DELETED` history entry on the parent drawing.
  - `after_restore` that puts the sheet back as PENDING and writes a `FAT_SHEET_RESTORED` history entry.
  - Uploaded signed scans stay attached and come back on restore.

### Recycle Bin: Why-blocked hyperlinks ✅ Achieved
- `EntitySpec.blocks` now accepts an optional 4th element — a link template (`"/inventory?tab=moves&item={id}"`) or a callable returning a path.
- `find_blocking` returns `link_path` per blocker when configured.
- `DeleteBinButton` renders the blocker label as a clickable `<Link>` (with an external-link icon) when `link_path` is present. The dialog closes on navigation so the user lands straight on the referenced segment.
- Added link hints to Inventory Item (Stock Movements, Serial Numbers, Delivery Challan lines), Customer and Vendor so users can jump to any blocker in one click.
- Copy updated: "Open each segment below, remove or re-assign the linked rows, then try again."

### Recycle Bin: Blockers everywhere + Lock preview ✅ Achieved
- All five requested master entities now carry link templates on their blockers:
  Sales Order (21 blocker modules), Purchase Order (3), Quotation (3), BOQ (3), RFQ (2).
  Plus Customer Invoice (Receipts) and Vendor Bill (Payments) for consistency.
- `POST /api/recycle/blockers` is a lightweight bulk check: input `{entity_type, ids[]}`, output one row per id with `blocked: bool` and the list of blockers. Capped at 500 ids per call.
- Inventory → Items table calls it on load and renders a small amber lock badge beside the item name when any blocker exists. Hovering the lock pops a tooltip "Cannot delete yet — Linked to: Stock Movements (N)".
- The lock badge is admin/management-only (uses `useCanDelete`).

### Inventory Movements: delete option ✅ Achieved
- New lifecycle module `routes/stock_movement_delete.py` reverses a movement's impact on `InventoryItem.current_stock` on delete and re-applies it on restore.
- New entity type `stock_movement` registered with `extra_blockers` so the preview dialog warns the user **before** they click:
  - Parent GRN → reverse the parent GRN instead (link to `/purchase/grn?grn={id}`).
  - Parent Production Job → reverse the parent job instead.
  - Automatic GRN_REVERSAL entries → restore the parent GRN from the Bin.
- `EntitySpec` now supports a `extra_blockers(db, row)` callable so dynamic rules (not just FK counts) can block a delete and show up in `find_blocking` / `delete_preview`.
- Inventory → Movements table has a per-row red bin icon that opens the standard Recycle Bin preview with the stock impact clearly shown.

### Inventory Item delete: FK error fix ✅ Achieved
- Root cause of the reported `FOREIGN KEY constraint failed` on inventory_items delete: the registry only listed 3 of the 7 real FK references.
- Expanded `inventory_item` spec:
  - `owned_children` (cascade on delete, restore on undo):
    - `item_serial_configs` (serial-tracking flag per item)
    - `fg_numbering_configs` (per-item FG numbering override)
  - `blocks` (with click-through links):
    - `goods_receipt_note_items.item_id` → `/purchase/grn?item={id}`
    - `bom_serial_allocations.component_item_id` → `/purchase/boms?item={id}`
    - `production_panels.finished_item_id` → `/production?item={id}`
    - plus the three original blockers (Stock Movements, Serial Numbers, Delivery Challan lines)
- End-to-end verified on item 12 (which previously blew up): delete + restore now works, config survives the round-trip.

### Passwords policy, Cloud file storage, Customer delete fix ✅ Achieved
- Passwords: Admin/IT set all passwords. Staff (non ITA/MGT/admin roles) cannot change their own (403 + menu item hidden); only admin-type users are forced to change a temp password.
- Emergent Object Storage: `core/objstore.py` mirrors every file under the storage root (write-through in save_file, read-through restore in abs_path, startup + manual sweep, backups and board packs mirrored). Ledger table `stored_objects`. Admin → Storage shows a Cloud copy card with Sync now. All 25 existing files migrated. NOTE: SQLite DB itself is still on local disk.
- Customer delete: projects (auto-created with orders) and portal logins now cascade with the customer; 12 more FK blockers with links added; new `project` entity registered.

### Phase 12 — Purchase Orders: Create / Edit / Admin approval / PDF ✅ Achieved
(unchanged)

### Phase 13 — Integrated Project BOQ / BOM → Store → Purchase workflow ✅ Phase 13a-c done
(unchanged)

### Phase 14 — Inventory fields · Shortage digest · Readiness on MIS · Project Report PDF ✅ Achieved
(unchanged)

### Phase 14b — BOQ Location Preview ✅ Achieved
(unchanged)

### Phase 13e — Issue To Production + Purchase Dashboard + PR Direct Edit + top-of-sidebar MIS ✅ Achieved
(unchanged)

### Phase 13d — PR → PO, GRN-aware project stock, Readiness board, Project report ✅ Achieved
(unchanged)

### Readiness Alerts — 100% / 80% pings + Stall Warning ✅ COMPLETE
(unchanged)

---

### Windows Deployment Prep v1.0.0 — Implementation Steps ✅ COMPLETE (preview-side)
1. Add Windows runtime packaging and dependency pins (`backend/requirements-windows.txt`). ✅
2. Add backend runner (`backend/run_server.py`) and fresh-DB check tool (`backend/tools/fresh_db_check.py`). ✅
3. Add backup/restore tool (`backend/tools/erp_backup.py`) with manifest verification and pre-restore safety backup. ✅
4. Build Windows frontend production server/proxy (`deploy/windows/frontend_server.js`) with traversal checks. ✅
5. Create production/development env templates (`deploy/windows/env_templates/*`) with install-time secret injection. ✅
6. Implement one launcher that powers all operations (`deploy/windows/launcher/AbilityERP.ps1`):
   - install/start/stop/status/supervise/ensure/backup/restore/cron ✅
   - Task Scheduler jobs under `\AbilityERP\` ✅
   - Firewall rules (LocalSubnet only) ✅
   - Duplicate prevention mutex ✅
   - Logs + rotation ✅
7. Ship root one-click `.bat` wrappers. ✅
8. Frontend dependency resolution for Node 20:
   - committed `package-lock.json`, clean `npm ci` ✅
   - `react-day-picker` v9 migration + `calendar.jsx` rewrite ✅
9. Add API base abstraction for same-origin or direct mode (`BACKEND_BASE`) and update pages. ✅
10. Version badge + versioned health endpoints. ✅
11. Update `.gitignore` and remove tracked business data/documents from the working tree. ✅
12. Produce operator documentation `README_WINDOWS_DEPLOYMENT.md`. ✅
13. Run regression test on preview (iteration_24). ✅

**Remaining implementation work happens only on the real Windows server (validation), not in the repo.**

## Phase 31: Production Dashboard (Status: COMPLETED in preview - awaiting user confirmation)
- Section on the Management MIS Dashboard (/mis); Production dept, Management, IT/Admin only
  (department-based; production.view/mis.view are too broad). Production-only users see just this section.
- Widgets: project material readiness %, issued vs pending per project, staging 80%+/stalled,
  pending PRs, incoming POs, GRNs (14 days), active jobs, daily progress log.
- New table production_daily_progress (log only; never changes job quantities/stages);
  entry: Production + Admin; Management view-only; edit own (admin/mgmt any); delete via Recycle Bin
  (owned child of production_job, restores with it). Audit: DAILY_PROGRESS_ADDED / EDITED.
- Tests: 46/46 isolated backend checks + job delete/restore cycle; testing agent iteration_25 all pass.
- Windows ZIP NOT rebuilt (user: rebuild only after final confirmation). Current published ZIP
  (SHA-256 38fc0386...) does NOT include this dashboard.

## Phase 33: Line-item Work Order flow (Status: COMPLETED - awaiting user acceptance)
- Per-panel Work Order Release on the same SO: Engineering links/uploads BOQ (Excel) + drawing per line -> single-click Submit -> Management Approve / Send back (revision bump) -> Release (job card + Production/Store/Purchase alerts).
- Drawings carry order_item_id; upload dialog has Panel (line item) dropdown that fills the title.
- Store: "Released Work Orders" page + per-panel Material Issue sheet (/stores/issue/:orderId/:itemId): item code, description, required, available stock, previously issued, pending, issue qty; one slip (AASPL/MIS/xxxxx) posts all lines; stock debited via StockMovement ISSUE linked to the job card; guards: no issue above BOQ pending without Management/Admin reason, no issue above free stock, unlinked items blocked (one-click link on exact item-code match).
- Windows ZIP NOT rebuilt (user gate: final confirmation required).

## Phase 34: Panel Progress + Issue Slip Print + Return to Store (Status: COMPLETED - awaiting user acceptance)
- **Panel Progress** on the job card: Production click "Progress" on any row in /production (or from the Released Work Orders list) to log date, overall % done, units completed today, stage worked on, manpower, remarks and any issue/hold-up. Reuses existing `ProductionDailyProgress` (no new table), so dashboard and MIS numbers stay in-sync. The latest % now shows on the sales-order line in the Order Control Centre (Production tab), the Released Work Orders list and the production job list with a small progress bar (`ProgressMeter`). New endpoint: `GET /api/production-dashboard/progress?job_id=...` returns history + `can_enter`.
- **Issue Slip Print** (`/print/issue-slip/:id`): A4 printable Material Issue Slip with Ability header/logo, SO/customer/project/line/BOQ block, numbered lines (item code, description, make, unit, issued qty, and - if any returns exist - returned + net columns), remarks, and signature boxes for **Store keeper** (name auto-filled from `issued_by`) and **Production receiver**; adds an "Authorised by - Management" box when the slip was posted with an over-BOQ reason. New API: `GET /api/work-orders/issue-slips/{id}` returns everything the print page needs. Issue sheet now shows an "Issue slips" table with Print + Return actions per slip; the toast after a fresh issue has a direct "Print slip" link.
- **Return to Store**: `POST /api/work-orders/issue-slips/{id}/return` lets Production return any unused quantity against the originating slip. Returns an `ISSUE_RETURN` stock movement (reference `RET-<slip_no>`), bumps store stock back up, drops the reservation's `issued_qty` by the same amount (BOQ "issued" stays accurate), and refuses over-returns per line. Issue-sheet history now carries a Type column (Issued / Returned) so the full audit is visible on one screen. Admin/Store/Management (anyone with `inventory.edit`) can post returns.
- New DB tables created at startup: `material_issue_slips`, `material_issue_slip_lines` (phase33_models.py). No FK into orders/boq/jobs (soft refs) so Recycle Bin stays unblocked.
- Smoke-tested end-to-end on live preview: issue 2 -> stock -1 -2, slip created; return 1 -> stock back +1, issued -1; over-return (999) blocked; issue sheet shows both ISSUE and ISSUE_RETURN; progress 42% flows to released list, production list, and the WO line panel. Test rows cleaned up afterwards.
- Windows ZIP NOT rebuilt (user gate: final confirmation required).

## Phase 35: Return Reason Picker + Printable Return Note + Shared BOQ split (Status: COMPLETED - awaiting user acceptance)
- **Return Reason Picker** on the Return to Store dialog: dropdown (`Spare / not used`, `Damaged on site`, `Wrong item issued`, `Over-issued`, `Other`) + free-text remarks. `Other` requires a remark. Options come from `GET /api/work-orders/return-reasons` so Admin can extend them in one place later. The reason is persisted on the Return slip and stamped on the `ISSUE_RETURN` stock movement's remarks.
- **Material Return Note** (new `material_return_slips` + `material_return_slip_lines` tables): every "Return to store" action now creates an auditable return note (`AASPL/MRS/00001`) carrying the reason, remarks, user and all returned lines. New printable page `/print/return-note/:id` (A4, Ability header, SO/customer/project/line/BOQ block, line table with `Returned` column, remarks and signature boxes for **Returned by - Production** + **Received by - Store keeper**). New API: `GET /api/work-orders/return-notes/{id}`.
- **Issue sheet** gained a "Return notes" table listing every return note against the panel with reason + Print note button; the toast after a return now has a "Print note" action that opens the new page in a new tab. The issue-slip detail payload also exposes `return_slips`.
- **Panel-wise BOQ split on AASPL/26-27/KAI/00006** executed: BOQ 1 kept on panel 1 (MCR), 3 new APPROVED BOQs cloned for panels 2-4 (PCC, ICR type 1, ICR type 2) at the same items/quantities, each panel's released WO re-linked to its own BOQ. 24 new reservations created (8 per clone), zero stock movement. Each BOQ title now ends with `[Panel - line X: <desc>]` so it is unambiguous in every list. A reusable one-off script `backend/scripts/split_shared_boq.py` is now available (`--order <SO> [--apply]`) for any future shared BOQ, with hard safety checks (refuses the split if the parent BOQ already has reserved/issued qty or open PR links).
- Smoke-tested end-to-end: reason endpoint returns the 5 options; `Other` without remark blocked; invalid reason blocked; Damaged return generated note `AASPL/MRS/00001`; print payload complete (returned by, received by, reason label, panel line); issue sheet on panel 2 isolated (no sibling leakage after the split); stock -1 and issued_qty -1 reconciled; cleanup restored all rows. Windows ZIP NOT rebuilt (user gate: final confirmation required).
