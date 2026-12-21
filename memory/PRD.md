# PRD – Ability Automation Solutions Pvt. Ltd. Enterprise ERP

## Original problem statement (summary)
Complete, integrated, locally hosted (Windows Server, offline LAN) ERP covering enquiry → quotation → order → BOQ → engineering → BOM → purchase → inventory → production → QA/FAT → dispatch → projects → installation/commissioning → service → warranty/AMC → accounts. Centralized order record ("Order Control Centre", 19 tabs), local folder document storage (E:\ABILITY_ERP_DATA, 19 categories, revisions, approvals, SHA-256), department-wise permissions (13 departments, 10 actions), append-only audit trail, MFA, 15+ year retention, SQL Server preferred. Delivered in 8 phases; **Phase 1 = foundation, login, department permissions, Order Management, Document Management, audit history**.

## User choices
- Stack: FastAPI + React (platform), relational SQLAlchemy schema – SQLite in preview, MS SQL Server via DATABASE_URL
- MFA: authenticator app (TOTP) mandatory for everyone at first login
- Order ID: AASPL/ORD/YY-YY/NNNNN, resets every April (Indian FY), prefix configurable

## Architecture
- backend/core: config, db (SQLAlchemy + SQLite immutability triggers), models (19 tables), security (bcrypt, JWT, TOTP, QR), permissions (Ctx, scopes, category access), audit (hash chain), storage (folders, SHA-256), seed
- backend/routes: auth, admin (meta, departments, roles/permission matrix, users, login history, settings, categories, storage, system info), customers, orders, documents, audit_dashboard
- frontend: AppShell (sidebar + roadmap, Ctrl+K search, session pill), pages Login/MFA, Dashboard, Customers, Orders, OrderForm, OrderControlCentre (19 tabs), Documents, AuditHistory (+login history), UsersPermissions, SystemConfig, Storage
- docs: ARCHITECTURE_AND_DEPLOYMENT.md, mssql_schema.sql, DATA_DICTIONARY.md (Mermaid ER); tools/export_mssql_schema.py

## Implemented (Phase 1) – 2026-11
- Login + mandatory TOTP enrolment/verification, lockout, login history, idle timeout, forced password change
- Department data scope (ALL / ALL_ORDERS / ASSIGNED), commercial visibility flag, role × module × action matrix, category-level document access
- Customers CRUD + Excel export; Orders CRUD, FY numbering, auto project code, auto 19-category folders, submit/approve/reject, stage changes, dept assignment, Excel export, ZIP export
- Order Control Centre 19 tabs (later-phase tabs show linked document categories + phase notice)
- DMS: multi-file drag-drop upload, revisions (R0..), submit/approve/reject, archival request/approval (no delete), PDF/image/Excel/CSV preview, download with SHA-256 integrity, verify, search/filter, bulk ZIP
- Audit: append-only + hash chain verify, filters, Excel/CSV export, prev/new diff
- Settings, storage management (change root with copy/verify), system info

## Backlog (next phases)
- P2: CRM/enquiry, quotation & costing, BOQ upload with extraction/OCR + verification + revisions
- P3: engineering drawings register, multi-level BOM, purchase & vendors
- P4: inventory, production/job cards, QA/FAT · P5: dispatch, projects, MOM, timesheets
- P6: service, commissioning, warranty/AMC · P7: accounts, MIS · P8: QR portal, backup mgmt, security testing

## Delivery Challans (Returnable / Non-returnable) - added
- /challans page; manager approval; stock out on approval; returnable at-party tracking, part-returns, short-close; GST challan (3 copies) + gate pass PDFs; overdue bell alerts (daily cron piggyback); own sites master; company_gstin/company_state settings.
- Admin delete via Recycle Bin with stock/serial reversal; restore as draft.
