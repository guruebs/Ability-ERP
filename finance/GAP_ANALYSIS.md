# Financial Year & Financial Settings — Gap Analysis

**Branch:** `feature/financial-year-mgmt` *(new, based on `main`; Phase 1 branch `feature/windows-mssql-deploy` and Phase 2 branch `feature/phase2-mobile-planning` are untouched)*
**Audience:** Finance + ERP administrators; approver before any coding starts.
**Status:** Planning only — no code written yet. Awaiting written approval of the approach in §4–§7.

---

## 1. Executive summary

The Phase 1 ERP **already contains strong, battle-tested financial-year infrastructure** at the *data* layer:

- Every transactional entity (Sales Order, Quotation, RFQ, Purchase Order, Dispatch, Invoice, Enquiry, Project, etc.) carries a `financial_year` string column (format `YY-YY`, e.g. `26-27`).
- A `financial_year(d)` utility function derives the FY from any transaction date using Apr 1 → Mar 31 boundaries.
- Numbering counters live in a `sequences` table keyed by `(name, period)` where `period` is the FY string, so counters reset automatically on 1 April without any manual intervention.
- The SO number format is already `AASPL/26-27/KAI/0001`, with concurrency-safe `atomic_next_seq()` that eliminates duplicate-number races on both SQLite and MSSQL.
- Employee initials (`so_initials`) already strip honorifics (Dr., Er., Shri) correctly.
- `resolve_order_so_no()` reuses the SO number allotted at enquiry registration, so it stays stable across the enquiry → quotation → order → project lifecycle.

**What is missing is the control plane** — a named FY entity with explicit start/end dates and status, an admin screen to manage it, a dashboard FY selector, FY-close / reopen workflow, opening-balance carry-forward, and FY-aware report filters. These are the items this proposal implements, **without changing the existing data model or any historical records**.

---

## 2. What already exists (inventory)

### 2.1 Backend utilities (`backend/core/utils.py`)
```python
def financial_year(d: date | None = None) -> str
def fy_start_year(d: date | None = None) -> int
def atomic_next_seq(db, name: str, period: str = "ALL") -> int
def gen_so_no(db, user, d: date | None = None) -> tuple[str, str]
def resolve_order_so_no(db, user, enquiry_id, d)
def gen_project_code(db, d), gen_doc_no(db), gen_customer_code(db), gen_employee_code(db), gen_lead_no(db, d)
```
All already produce FY-stamped identifiers.

### 2.2 Transaction tables carrying `financial_year` column
From Phase 1 model files: `sales_orders`, `crm_enquiries`, `crm_quotations`, `rfqs`, `purchase_orders`, `dispatch_notes`, `customer_invoices`, `purchase_invoices`, `projects`, `expense_claims`, `payment_receipts`, `vendor_payments`, `quotation_revisions`, `boms`, `drawings`, `moms`, `commissioning_reports`, `qa_fat_reports`, `service_tickets`, `production_orders`.

### 2.3 Sequence table (`sequences`)
`(name, period, last_value)` with unique constraint on `(name, period)`. Currently seeded for: `SO`, `ORDER` (legacy), `PROJECT`, `DOCUMENT`, `CUSTOMER`, `EMPLOYEE`, `LEAD`.

### 2.4 Reports (observed)
Routes under `/api/*` that produce FY-related output use `?from=YYYY-MM-DD&to=YYYY-MM-DD` date ranges, not a `?fy=` parameter. FY is derived server-side for display but is not currently a filter.

---

## 3. Gap matrix (your Section-by-Section brief vs reality)

| # | Your requirement | Already there? | Gap to close |
|---|---|---|---|
| 2 | View / create / activate / close FY, prevent overlap | ❌ — no FY master table | **Build new table + CRUD + admin UI** |
| 2 | Example FYs 2025–26 … 2027–28 pre-created | ❌ | Seed initial FY rows in the migration |
| 3 | Dashboard FY selector | ❌ | New header component + backend endpoint |
| 3 | Reports respect selected FY | ❌ (date-range only) | Add optional `?fy=YY-YY` on every existing report |
| 3 | Selecting a FY must not mutate data | ✅ (impossible by design; reports are read-only) | — |
| 4 | FY auto-derived from transaction date | **✅ already** (`financial_year(d)`) | — |
| 5 | SO number format `AASPL/26-27/KAI/0001` | **✅ already** | — |
| 5 | Counter resets on 1 April | **✅ already** (period column) | — |
| 5 | No duplicate on concurrency | **✅ already** (`atomic_next_seq`) | — |
| 5 | Existing SO numbers must never change | **✅ already** | — |
| 5 | Employee initials in SO number | **✅ already** | — |
| 6 | FY-based numbering for Sales invoices | ✅ via existing `financial_year` column + sequence pattern | Expose as configurable (label, prefix, counter) |
| 6 | Credit notes, debit notes, payment vouchers, receipt vouchers, journal vouchers, delivery challans | ⚠️ entities partly exist (receipts, vendor payments); JV/credit note tables may not exist yet | **Confirm scope** — see §7 open items |
| 6 | Each document type has own sequence config | ⚠️ sequences exist in `sequences` table but there is no UI to view/edit config | **Build settings UI** |
| 6 | Existing document numbers must never change | ✅ immutable by design | — |
| 7 | FY close with pre-close checklist | ❌ | **Build** |
| 7 | Closed FY read-only for ordinary users | ❌ | **Add FY-close guard middleware** |
| 7 | Reopen with reason + audit | ❌ | **Build** |
| 8 | Opening balances carry-forward (customer/vendor outstanding, inventory valuation, assets) | ❌ | **Build** — this is the largest single scope item |
| 8 | Opening balances traceable to prior-year closing | ❌ | New `opening_balances` table with provenance |
| 9 | FY filters on all reports | ❌ | Add `?fy=` parameter to each report endpoint |
| 9 | Date-wise / monthly / annual comparisons | ⚠️ some views exist | Audit each report; extend as needed |
| 9 | Excel + PDF export | ✅ already across most reports | — |
| 10 | Admin-only for FY create/activate/close/reopen/numbering/opening balances | ❌ (RBAC module not yet defined) | Create `finance_admin` module with granular actions |
| 10 | Audit trail of every FY-admin action | ✅ framework exists (`audit_logs` + append-only trigger) | Just add `write_audit` calls |
| 11 | MSSQL 2022 compatible | ✅ by inheritance from Phase 1 | — |
| 11 | Safe migrations | ✅ by inheritance | — |
| 11 | Automated tests for FY boundary + concurrent numbering | Partially (`atomic_next_seq` has unit coverage) | **Add new tests** for close/reopen, overlap prevention, carry-forward |

**Legend** — ✅ already there · ⚠️ partial · ❌ to build.

---

## 4. Proposed database changes (additive, non-destructive)

### 4.1 New table — `financial_years`
```
financial_years (
    id              INT IDENTITY PK,
    code            NVARCHAR(10) NOT NULL UNIQUE,     -- "25-26", "26-27"
    label           NVARCHAR(40) NOT NULL,            -- "FY 2025-26"
    start_date      DATE NOT NULL,                     -- 2025-04-01
    end_date        DATE NOT NULL,                     -- 2026-03-31
    status          NVARCHAR(10) NOT NULL DEFAULT 'DRAFT',
                      -- DRAFT | ACTIVE | CLOSED | REOPENED
    is_default      BIT NOT NULL DEFAULT 0,
    opened_at       DATETIME2,
    opened_by       INT NULL REFERENCES users(id),
    closed_at       DATETIME2 NULL,
    closed_by       INT NULL REFERENCES users(id),
    close_reason    NVARCHAR(500) NULL,
    reopened_at     DATETIME2 NULL,
    reopened_by     INT NULL REFERENCES users(id),
    reopen_reason   NVARCHAR(500) NULL,
    notes           NVARCHAR(MAX) NULL,
    created_at      DATETIME2 DEFAULT GETUTCDATE(),
    updated_at      DATETIME2 DEFAULT GETUTCDATE()
);

-- Overlap prevention (cannot have two FYs covering the same day):
CREATE UNIQUE INDEX uq_fy_start ON financial_years(start_date);
CREATE UNIQUE INDEX uq_fy_end   ON financial_years(end_date);
-- Business rule: new row must have start_date > MAX(end_date) of any existing row.
-- Enforced in the API + a CHECK constraint in MSSQL.

-- Exactly one default FY:
CREATE UNIQUE INDEX uq_fy_default_notnull ON financial_years(is_default)
    WHERE is_default = 1;
```

### 4.2 New table — `document_sequences_config`
```
document_sequences_config (
    id              INT IDENTITY PK,
    doc_type        NVARCHAR(30) UNIQUE NOT NULL,     -- "SO", "QUOTATION", "SI", "CN", "DN", "PV", "RV", "JV", "DC"
    label           NVARCHAR(60) NOT NULL,
    prefix_template NVARCHAR(100) NOT NULL,            -- e.g. "{id_prefix}/{fy}/{initials}/{counter:05d}"
    pad_width       TINYINT DEFAULT 5,
    scope           NVARCHAR(10) NOT NULL,             -- "FY" | "GLOBAL" | "MONTHLY"
    is_active       BIT DEFAULT 1,
    last_edited_at  DATETIME2,
    last_edited_by  INT NULL REFERENCES users(id)
);
-- Seeded with current working formats so NOTHING changes on day one.
```

### 4.3 New table — `opening_balances`
```
opening_balances (
    id                 INT IDENTITY PK,
    financial_year_id  INT NOT NULL REFERENCES financial_years(id),
    kind               NVARCHAR(30) NOT NULL,
                        -- CUSTOMER_OUTSTANDING | VENDOR_OUTSTANDING |
                        -- INVENTORY_VALUATION | FIXED_ASSET | OTHER
    party_id           INT NULL,                        -- customer / vendor / item / asset id
    party_type         NVARCHAR(30) NULL,               -- 'customers' | 'vendors' | 'inventory_items' | 'assets'
    amount             DECIMAL(18,2) NOT NULL,
    quantity           DECIMAL(18,3) NULL,
    source_fy_id       INT NULL REFERENCES financial_years(id),  -- previous-year provenance
    source_note        NVARCHAR(500) NULL,
    approved_at        DATETIME2 NULL,
    approved_by        INT NULL REFERENCES users(id),
    created_at         DATETIME2 DEFAULT GETUTCDATE(),
    updated_at         DATETIME2 DEFAULT GETUTCDATE()
);
```

### 4.4 Columns added to `users` table (nullable)
```
ALTER TABLE users ADD preferred_financial_year_code NVARCHAR(10) NULL;
```
This stores the user's dashboard-selector choice. **Does not** change any transaction's actual `financial_year`.

### 4.5 No existing tables altered
`sales_orders`, `customer_invoices`, `sequences`, and all other Phase 1 tables are **not touched**. Historical numbers stay, FY tagging on existing rows stays.

### 4.6 Append-only audit coverage
`financial_years`, `opening_balances`, `document_sequences_config` are listed in `IMMUTABLE_TABLES` only for update/delete events we want frozen; status transitions use event rows rather than in-place updates to the parent row (explicit history table — see §5.2).

---

## 5. Proposed API surface

### 5.1 Finance-admin endpoints (`finance_admin` module)
```
GET    /api/finance/financial-years                     list (filter: status, year)
POST   /api/finance/financial-years                     create (with overlap check)
GET    /api/finance/financial-years/{id}                detail
PATCH  /api/finance/financial-years/{id}                edit metadata (only DRAFT rows)
POST   /api/finance/financial-years/{id}/activate       set ACTIVE + optional make-default
POST   /api/finance/financial-years/{id}/close          run pre-close checklist, then close
POST   /api/finance/financial-years/{id}/reopen         reopen with mandatory reason
GET    /api/finance/financial-years/{id}/close-checklist   pre-close readiness report

GET    /api/finance/document-sequences                  list numbering configs
PATCH  /api/finance/document-sequences/{id}             edit prefix_template, pad_width, scope
GET    /api/finance/document-sequences/{id}/history     recent generated numbers (read-only audit)

GET    /api/finance/opening-balances?fy=25-26           list for a FY
POST   /api/finance/opening-balances                    create single
POST   /api/finance/opening-balances/bulk               bulk import from Excel
POST   /api/finance/opening-balances/{id}/approve       finance admin approval
```

### 5.2 User endpoints (dashboard selector)
```
GET    /api/me/financial-year                           returns the user's selected FY + the server default
PUT    /api/me/financial-year                           body: { fy_code: "26-27" }  — purely a UI preference
```

### 5.3 Report filter addition (no breaking change)
Every existing report endpoint gains an **optional** `?fy=` query parameter. When supplied, the server converts it to the same `start_date`/`end_date` it already understands internally. When omitted, the current behaviour is unchanged.

---

## 6. Proposed screens (desktop; follows Phase 1 design system)

| # | Screen | Who sees it | Primary action |
|---|---|---|---|
| F1 | **Settings → Financial Settings** (landing) | Admin | tiles: Financial Years, Numbering, Opening Balances, Reports |
| F2 | **Financial Years** list | Admin | view all; show status badges; "Create FY" button |
| F3 | Create / Edit FY dialog | Admin | start-date / end-date / label; overlap errors shown inline |
| F4 | Close-FY wizard | Finance admin | 4 steps: checklist → review pending items → confirm → audit |
| F5 | Reopen-FY dialog | Finance admin + role-step-up | mandatory reason |
| F6 | **Document Numbering** table | Admin | view per-doc-type template; edit shows warning about future numbers only |
| F7 | **Opening Balances** page | Finance admin | 4 tabs: Customer, Vendor, Inventory, Assets; Excel import |
| F8 | **Dashboard FY selector** (header dropdown) | Every user | right of the main nav; defaults to server's active FY |
| F9 | **Reports** page addendum | Every user | new FY dropdown next to existing date pickers |

All screens reuse the Shadcn component set and the existing audit-log page under "Administration → Audit Log".

---

## 7. Migration & rollout plan

### 7.1 Database migration (one-time on backend startup after upgrade)
1. `Base.metadata.create_all(engine)` adds the three new tables.
2. Idempotent sentinel migration `financial_year_mgmt_v1`:
   - Seeds `document_sequences_config` with the current working formats (SO, QUOTATION, PROJECT, LEAD, DOCUMENT, CUSTOMER, EMPLOYEE, SI, CN, DN, PV, RV, JV, DC) — zero change to existing numbers.
   - Seeds `financial_years` with every FY present as a DISTINCT value on existing transactions, status `ACTIVE`, start/end dates computed from the FY code. Sets `is_default = 1` on the FY that contains today's date.
   - Adds the `preferred_financial_year_code` column to `users`.
   - Does **not** touch any existing transaction rows.
   - Follows the same pre-flight pattern as Phase 1's `mssql_filtered_unique_v1`: clear ERROR on conflict, sentinel only set on full success.

### 7.2 Rollback (safe at any time before go-live)
- `DROP TABLE financial_years, document_sequences_config, opening_balances;`
- `ALTER TABLE users DROP COLUMN preferred_financial_year_code;`
- `DELETE FROM system_settings WHERE id = 'financial_year_mgmt_v1';`
- Existing ERP continues to work exactly as it did pre-upgrade because none of the Phase 1 FY logic depended on the new tables.

### 7.3 Compatibility with Phase 1 + Phase 2
- Phase 1 branch (`b9bed0e`) unaffected.
- Phase 2 planning branch (`cb656be`) unaffected. If Phase 2 proceeds, it will pick up the new tables through its own merge path.
- All Phase 1 numbering code (`gen_so_no`, `resolve_order_so_no`, `atomic_next_seq`) is reused as-is — this proposal **does not fork numbering logic**.

### 7.4 Regression test plan
| Suite | Cases (new) |
|---|---|
| FY CRUD | create / list / detail / activate / set default / close / reopen (happy path + authorization + overlap + reopen-without-reason) — 12 cases |
| Numbering preservation | generate SO on each side of 1-April boundary; confirm counter reset, format unchanged, existing SO numbers untouched — 6 cases |
| Concurrency | 20 simultaneous `POST /api/orders` across the FY boundary — 1 case, 20 parallel runs |
| FY close guard | regular user attempts to edit a transaction dated inside a CLOSED FY → 403 — 4 cases |
| FY close checklist | known-pending items populate each checklist row — 8 cases |
| Opening balances | create single / bulk import / approve / unapproved cannot be used in reports — 6 cases |
| Report FY filter | each report with `?fy=` returns identical totals to `?from=&to=` for the same period — 10 cases |
| **Total new test cases** | **~47** |

Plus a full re-run of the Phase 1 regression suite (iterations 9–12, 100 cases) to prove no existing workflow is affected.

---

## 8. Open items for business decision (before I code)

Please confirm or decide the following before I begin implementation.

1. **Document types in scope for the FY-numbering admin UI.** Phase 1 has active sequences for SO, QUOTATION, PROJECT, LEAD, DOCUMENT, CUSTOMER, EMPLOYEE. You listed Sales invoices, Purchase invoices, Credit notes, Debit notes, Payment vouchers, Receipt vouchers, Journal vouchers, Delivery challans. Not all of those are implemented entities in Phase 1 (e.g. standalone JV, credit/debit note). I propose:
   - Include in UI: SO, Quotation, Project, Lead, Document, Customer, Employee, Sales Invoice, Receipt Voucher, Delivery Challan.
   - Add placeholder config rows for Purchase Invoice, Credit Note, Debit Note, Payment Voucher, Journal Voucher that light up only when those entities ship in a later phase.
   - **Accept / amend this scope?**

2. **Who is allowed to reopen a closed FY?** Options:
   - a) Finance admin alone (recommended).
   - b) Finance admin + super admin role-step-up with MFA.
   - c) Only super admin.

3. **Opening-balance kinds for day one.** All four (customer outstanding, vendor outstanding, inventory valuation, fixed asset) or a subset for the first release?

4. **Carry-forward trigger.** Should opening balances be seeded automatically on FY activation (computed from the previous FY's closing figures) or always entered manually by finance? Industry practice is **manual with a one-click "Compute from previous FY" helper**. Accept?

5. **Dashboard FY selector default.** For users who have not picked one, default to:
   - a) Server-side active FY (recommended — everyone sees the same data on login).
   - b) The FY containing today's date (same thing 99% of the time; differs only if admin has temporarily set `is_default` elsewhere).

---

## 9. Development controls honoured

- ✅ New branch: `feature/financial-year-mgmt` (based on `main`).
- ✅ Phase 1 branch `feature/windows-mssql-deploy` @ `b9bed0e` is untouched.
- ✅ Phase 2 branch `feature/phase2-mobile-planning` @ `cb656be` is untouched.
- ✅ Production database not accessed or modified.
- ✅ No existing transaction records changed.
- ✅ No merge, publish, deploy.
- ✅ No code yet — this is planning only.

---

## 10. Next step — request for approval

Please read §4 (DB changes), §5 (API), §6 (screens), §7 (migration + testing) and reply with one of:

1. **Approve as-is** — I begin implementation on this branch, in the order: migration & models → finance-admin APIs → settings UI → dashboard selector → report filters → close workflow → opening balances → tests.
2. **Approve with changes** — list any revisions (particularly the five open items in §8) and I'll resubmit this gap analysis before touching code.
3. **Pause** — I hold the branch exactly where it is.
