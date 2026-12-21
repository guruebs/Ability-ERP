"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ability-erp-adv-test-"));
process.env.ERP_STORAGE_ROOT = isolatedRoot;
process.env.DB_DIALECT = "json";
process.env.MSSQL_ENABLED = "false";

const { ensureDirs, initDatabase } = require("./store");
const authRouter = require("./routes/auth");
const coreRouter = require("./routes/core");
const financeHrRouter = require("./routes/finance_hr");
const procurementRouter = require("./routes/procurement");
const operationsRouter = require("./routes/operations");
const workflowRouter = require("./routes/workflow");
const serviceAmcRouter = require("./routes/serviceAmc");

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use("/api", authRouter);
app.use("/api", serviceAmcRouter);
app.use("/api", coreRouter);
app.use("/api", financeHrRouter);
app.use("/api", procurementRouter);
app.use("/api", operationsRouter);
app.use("/api", workflowRouter);

let server;
let baseUrl;

test.before(async () => {
  ensureDirs();
  await initDatabase();
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(isolatedRoot, { recursive: true, force: true });
});

async function apiReq(urlPath, { method = "GET", token = null, body = null, isForm = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== null && body !== undefined) {
    if (isForm) {
      payload = body;
    } else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("application/json")
    ? await res.json()
    : ct.includes("application/pdf")
      ? Buffer.from(await res.arrayBuffer())
      : await res.text();
  return { status: res.status, data, headers: res.headers };
}

test("Migration 007 SQL script covers all Phase 1-5 tables and columns", () => {
  const sql = fs.readFileSync(path.join(__dirname, "db/migrations/007_advanced_amc_service_and_controls.sql"), "utf8");
  for (const tbl of [
    "dbo.amc_equipment",
    "dbo.amc_alert_logs",
    "dbo.service_orders",
    "dbo.service_order_reassignments",
    "dbo.service_order_visits",
    "dbo.service_order_spares",
    "dbo.plc_scada_backups",
    "dbo.service_closure_otps",
    "dbo.service_order_charges",
    "dbo.qa_calibration_instruments",
    "dbo.sla_escalation_logs",
  ]) {
    assert.ok(sql.includes(tbl), `Expected migration 007 to define ${tbl}`);
  }
  assert.ok(sql.includes("credit_hold"), "Expected customers.credit_hold in migration 007");
});

test("Full E2E Integration across Phases 1 to 5", async () => {
  // 1. Authenticate Admin (Seed user: admin / Ability@2026)
  const loginRes = await apiReq("/auth/login", { method: "POST", body: { username: "admin", password: process.env.ERP_INITIAL_ADMIN_PASSWORD || "Ability@2026" } });
  assert.equal(loginRes.status, 200);
  const adminToken = loginRes.data.token;
  assert.ok(adminToken);

  // Create Engineer & Service Head users + Customer + Portal User + Inventory + Vendor
  const rolesRes = await apiReq("/roles", { token: adminToken });
  const deptsRes = await apiReq("/departments", { token: adminToken });
  const srvDept = deptsRes.data.find((d) => d.code === "SRV");
  const srvRole = rolesRes.data.find((r) => Number(r.department_id) === Number(srvDept.id)) || rolesRes.data[0];

  const engCreate = await apiReq("/users", {
    method: "POST",
    token: adminToken,
    body: {
      full_name: "Field Engineer One",
      username: "eng1",
      email: "eng1@ability.local",
      department_id: srvDept.id,
      role_id: srvRole.id,
      password: "EngPassword123!",
    },
  });
  assert.ok([200, 201].includes(engCreate.status), `Expected 200/201 for /users, got ${engCreate.status}`);
  const engId = engCreate.data.id;

  const engLogin = await apiReq("/auth/login", { method: "POST", body: { username: "eng1", password: "EngPassword123!" } });
  assert.equal(engLogin.status, 200);
  let engToken = engLogin.data.token;
  if (engLogin.data.user?.must_change_password) {
    const chg = await apiReq("/auth/change-password", {
      method: "POST",
      token: engToken,
      body: { current_password: "EngPassword123!", new_password: "EngPassword456!" },
    });
    assert.equal(chg.status, 200);
    const engLogin2 = await apiReq("/auth/login", { method: "POST", body: { username: "eng1", password: "EngPassword456!" } });
    engToken = engLogin2.data.token;
  }

  const custRes = await apiReq("/customers", {
    method: "POST",
    token: adminToken,
    body: {
      name: "SolarGrid Industrial Utility Ltd",
      customer_type: "Utility",
      gstin: "09AABCS9999F1Z5",
      city: "Noida",
      state: "Uttar Pradesh",
      contact_person: "Rajesh Verma",
      contact_email: "ops@solargrid.test",
      contact_phone: "9810011223",
      credit_limit: 500000,
    },
  });
  assert.ok([200, 201].includes(custRes.status), `Expected 200/201 for /customers, got ${custRes.status}`);
  const customerId = custRes.data.id;

  // Create Portal User for OTP delivery verification
  const pUserRes = await apiReq("/portal/users", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      full_name: "Rajesh Verma Portal",
      email: "portal-ops@solargrid.test",
      password: "PortalUser123!",
    },
  });
  assert.ok([200, 201].includes(pUserRes.status), `Expected 200/201 for /portal/users, got ${pUserRes.status}`);

  const pLoginRes = await apiReq("/portal/auth/login", {
    method: "POST",
    body: { email: "portal-ops@solargrid.test", password: "PortalUser123!" },
  });
  assert.equal(pLoginRes.status, 200);
  const portalToken = pLoginRes.data.token;

  // Create spare inventory item (stock 10)
  const invRes = await apiReq("/inventory/items", {
    method: "POST",
    token: adminToken,
    body: {
      item_code: "PLC-AI-MODULE-01",
      name: "Siemens S7-1500 8AI Card",
      category: "PLC Modules",
      unit: "Nos",
      current_stock: 10,
      min_stock: 2,
      standard_cost: 12000,
    },
  });
  assert.ok([200, 201].includes(invRes.status), `Expected 200/201 for /inventory/items, got ${invRes.status}`);
  const spareInvId = invRes.data.id;

  // =========================================================================
  // PHASE 1 & 2: AMC MASTER, VALIDATION, EQUIPMENT, ALERTS & RENEWAL
  // =========================================================================
  // Invalid Start > End blocked
  const badDates = await apiReq("/amc/contracts", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      amc_no: "AMC-2026-BAD",
      amc_type: "C_AMC",
      start_date: "2026-12-31",
      end_date: "2026-01-01",
    },
  });
  assert.equal(badDates.status, 400);

  // Register Equipment first
  const eqRes = await apiReq("/amc/equipment", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      equipment_name: "Main Solar PPC Panel",
      equipment_category: "PPC Panel",
      make: "Siemens",
      model: "S7-1500",
      serial_number: "SN-PPC-9901",
      installed_location: "Bhadla Solar Park Block A",
    },
  });
  assert.equal(eqRes.status, 201);
  const equipmentId = eqRes.data.id;

  // Register C-AMC with configurable coverage (explicitly spare_parts: false to ensure never hardcoded!)
  const amcRes = await apiReq("/amc/contracts", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      amc_no: "AMC-2026-SG-001",
      amc_title: "Bhadla PPC & SCADA Comprehensive AMC",
      amc_type: "C_AMC",
      project_name: "Bhadla 50MW PPC",
      site_location: "Bhadla Solar Park Block A",
      start_date: "2025-01-01",
      end_date: "2027-01-01",
      basic_value: 240000,
      gst_percent: 18,
      equipment_ids: [equipmentId],
      assigned_engineer_id: engId,
      coverage: {
        preventive_maintenance: true,
        breakdown_service: true,
        remote_support: true,
        labour: true,
        spare_parts: false,
      },
    },
  });
  assert.equal(amcRes.status, 201);
  assert.equal(amcRes.data.status, "PENDING_APPROVAL"); // Never auto-activated!
  assert.equal(amcRes.data.coverage.spare_parts, false);
  const amcId = amcRes.data.id;

  // Duplicate AMC number rejected
  const dupAmc = await apiReq("/amc/contracts", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      amc_no: "AMC-2026-SG-001",
      amc_type: "NC_AMC",
      start_date: "2026-01-01",
      end_date: "2027-01-01",
    },
  });
  assert.equal(dupAmc.status, 409);

  // Activate AMC
  const actRes = await apiReq(`/amc/contracts/${amcId}/approve`, {
    method: "POST",
    token: adminToken,
    body: { approve: true },
  });
  assert.equal(actRes.status, 200);
  assert.equal(actRes.data.status, "ACTIVE");

  // Overlapping equipment AMC rejected unless Head/Admin overlap_exception_approved + reason
  const overlapBlocked = await apiReq("/amc/contracts", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      amc_no: "AMC-2026-OVL-002",
      amc_type: "NC_AMC",
      start_date: "2026-03-01",
      end_date: "2026-12-31",
      equipment_ids: [equipmentId],
    },
  });
  assert.equal(overlapBlocked.status, 409);

  // Expired contract does NOT auto-extend; alerts detect expiring/expired & renewal creates new record
  const expAmcRes = await apiReq("/amc/contracts", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      amc_no: "AMC-EXPIRED-100",
      amc_type: "NC_AMC",
      start_date: "2024-01-01",
      end_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
    },
  });
  assert.equal(expAmcRes.status, 201);
  await apiReq(`/amc/contracts/${expAmcRes.data.id}/approve`, { method: "POST", token: adminToken, body: { approve: true } });

  const scanAlerts = await apiReq("/amc/alerts/scan", { method: "POST", token: adminToken, body: {} });
  assert.equal(scanAlerts.status, 200);
  assert.ok(scanAlerts.data.count >= 1);

  const renewRes = await apiReq(`/amc/contracts/${expAmcRes.data.id}/renew`, {
    method: "POST",
    token: adminToken,
    body: { new_start_date: "2027-01-02", new_end_date: "2028-01-01", renewal_value: 260000 },
  });
  assert.equal(renewRes.status, 201);
  assert.equal(renewRes.data.new_amc.status, "PENDING_APPROVAL");

  const dashRes = await apiReq("/amc/dashboard", { token: adminToken });
  assert.equal(dashRes.status, 200);
  assert.ok(dashRes.data.summary.total_contracts >= 2);

  // =========================================================================
  // PHASE 3 & 4: SERVICE ORDER, COVERAGE, ENGINEER PORTAL, SPARES, BACKUP, OTP & BILL
  // =========================================================================
  // Coverage check on active AMC (labour covered, spare_parts chargeable)
  const covRes = await apiReq("/service-orders/validate-coverage", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      equipment_id: equipmentId,
      equipment_serial_no: "SN-PPC-9901",
      service_type: "AMC_BREAKDOWN_SERVICE",
    },
  });
  assert.equal(covRes.status, 200);
  assert.equal(covRes.data.coverage_status, "AMC_COVERED");
  assert.equal(covRes.data.spares_covered, false);

  // Register Service Order under active AMC
  const soRes = await apiReq("/service-orders", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      equipment_id: equipmentId,
      service_type: "AMC_BREAKDOWN_SERVICE",
      priority: "CRITICAL",
      complaint_description: "Analog input module ch-3 fault on PPC panel",
      assigned_engineer_id: engId,
    },
  });
  assert.equal(soRes.status, 201);
  assert.ok(soRes.data.so_no.startsWith("SO-"));
  const soId = soRes.data.id;

  // Non-AMC / Uncovered customer NEVER rejected — marked for Commercial Review
  const nonAmcCust = await apiReq("/customers", {
    method: "POST",
    token: adminToken,
    body: { name: "WalkIn Plant Co", city: "Pune", state: "Maharashtra" },
  });
  const nonAmcSo = await apiReq("/service-orders", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: nonAmcCust.data.id,
      service_type: "PAID_SERVICE",
      priority: "MEDIUM",
      complaint_description: "Ad-hoc SCADA alarm tuning",
    },
  });
  assert.equal(nonAmcSo.status, 201);
  assert.equal(nonAmcSo.data.coverage_status, "NON_AMC_CHARGEABLE");
  assert.equal(nonAmcSo.data.status, "COMMERCIAL_REVIEW");

  // Engineer portal sees assigned job
  const myJobsRes = await apiReq("/service-orders/my-jobs", { token: engToken });
  assert.equal(myJobsRes.status, 200);
  assert.ok(myJobsRes.data.items.some((x) => Number(x.id) === Number(soId)));

  // Field Check-in & Work Log
  const ciRes = await apiReq(`/service-orders/${soId}/field-action`, {
    method: "POST",
    token: engToken,
    body: { action: "CHECK_IN", location: "Bhadla Block A Substation" },
  });
  assert.equal(ciRes.status, 200);
  assert.equal(ciRes.data.status, "CHECKED_IN");

  // Request 3 spare cards -> Stores Issue (stock 10 -> 7) -> Return 1 (stock 7 -> 8)
  const spReqRes = await apiReq(`/service-orders/${soId}/spares/request`, {
    method: "POST",
    token: engToken,
    body: { items: [{ inventory_item_id: spareInvId, qty_requested: 3 }] },
  });
  assert.equal(spReqRes.status, 201);
  const spareLineId = spReqRes.data.items[0].id;

  const spIssueRes = await apiReq(`/service-orders/spares/${spareLineId}/issue`, {
    method: "POST",
    token: adminToken,
    body: { qty_issued: 3 },
  });
  assert.equal(spIssueRes.status, 200);
  assert.equal(spIssueRes.data.inventory_stock, 7);

  const spRetRes = await apiReq(`/service-orders/spares/${spareLineId}/return`, {
    method: "POST",
    token: adminToken,
    body: { qty_returned: 1 },
  });
  assert.equal(spRetRes.status, 200);
  assert.equal(spRetRes.data.inventory_stock, 8);
  assert.equal(spRetRes.data.spare.qty_consumed, 2);

  // Versioned PLC/SCADA Backup Vault: block .exe, allow valid .zap17 twice (v1 then v2)
  const badFd = new FormData();
  badFd.append("file", new Blob(["MZ_FAKE_EXE"], { type: "application/octet-stream" }), "malware.exe");
  badFd.append("backup_type", "PLC");
  const badBkRes = await apiReq(`/service-orders/${soId}/backups`, { method: "POST", token: engToken, body: badFd, isForm: true });
  assert.equal(badBkRes.status, 400);

  const fd1 = new FormData();
  fd1.append("file", new Blob(["PLC_PROJECT_V1"], { type: "application/octet-stream" }), "PPC_Bhadla_v1.zap17");
  fd1.append("backup_type", "PLC");
  fd1.append("system_name", "Main PPC PLC");
  const bk1 = await apiReq(`/service-orders/${soId}/backups`, { method: "POST", token: engToken, body: fd1, isForm: true });
  assert.equal(bk1.status, 201);
  assert.equal(bk1.data.version_no, 1);

  const fd2 = new FormData();
  fd2.append("file", new Blob(["PLC_PROJECT_V2"], { type: "application/octet-stream" }), "PPC_Bhadla_v2.zap17");
  fd2.append("backup_type", "PLC");
  fd2.append("system_name", "Main PPC PLC");
  const bk2 = await apiReq(`/service-orders/${soId}/backups`, { method: "POST", token: engToken, body: fd2, isForm: true });
  assert.equal(bk2.status, 201);
  assert.equal(bk2.data.version_no, 2);

  // OTP Generation must NEVER return plain OTP to Engineer, ONLY on Customer Portal
  const otpGen = await apiReq(`/service-orders/${soId}/otp/generate`, { method: "POST", token: engToken, body: {} });
  assert.equal(otpGen.status, 200);
  assert.equal(otpGen.data.otp, undefined);

  const portalOtps = await apiReq("/portal/service-orders/otp", { token: portalToken });
  assert.equal(portalOtps.status, 200);
  const activeOtp = portalOtps.data.items.find((o) => Number(o.service_order_id) === Number(soId));
  assert.ok(activeOtp && /^\d{6}$/.test(activeOtp.otp));

  // Verify wrong OTP 5 times -> Locked (429), then reissue & verify real OTP cleanly
  for (let i = 0; i < 4; i++) {
    const wrong = await apiReq(`/service-orders/${soId}/otp/verify-close`, { method: "POST", token: engToken, body: { otp: "000000" } });
    assert.equal(wrong.status, 400);
  }
  const locked = await apiReq(`/service-orders/${soId}/otp/verify-close`, { method: "POST", token: engToken, body: { otp: "000000" } });
  assert.equal(locked.status, 429);

  await apiReq(`/service-orders/${soId}/otp/generate`, { method: "POST", token: adminToken, body: {} });
  const portalOtps2 = await apiReq("/portal/service-orders/otp", { token: portalToken });
  const realOtp = portalOtps2.data.items.find((o) => Number(o.service_order_id) === Number(soId)).otp;

  const verifyOk = await apiReq(`/service-orders/${soId}/otp/verify-close`, { method: "POST", token: engToken, body: { otp: realOtp } });
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.data.closure_mode, "CUSTOMER_OTP_VERIFIED");

  // Chargeable Bill & PDF
  const billRes = await apiReq(`/service-orders/${soId}/generate-bill`, {
    method: "POST",
    token: adminToken,
    body: { doc_type: "INVOICE", labour_amount: 0, travel_amount: 2500, gst_percent: 18 },
  });
  assert.equal(billRes.status, 201);
  assert.ok(billRes.data.invoice.invoice_no);

  const pdfRes = await apiReq(`/service-orders/${soId}/report.pdf`, { token: adminToken });
  assert.equal(pdfRes.status, 200);
  assert.ok(Buffer.isBuffer(pdfRes.data) && pdfRes.data.slice(0, 4).toString() === "%PDF");

  // =========================================================================
  // PHASE 5: SLA SCAN, CUSTOMER CREDIT HOLD GATE, QA INSTRUMENTS & VENDOR SCORECARD
  // =========================================================================
  const slaScan = await apiReq("/controls/sla/scan", { method: "POST", token: adminToken, body: {} });
  assert.equal(slaScan.status, 200);

  // Put customer on Credit Hold -> verify Order Dispatch blocked -> override with reason works
  const chRes = await apiReq(`/customers/${customerId}/credit-hold`, {
    method: "PUT",
    token: adminToken,
    body: { credit_hold: true, credit_hold_reason: "Overdue invoice pending verification", max_overdue_days: 60 },
  });
  assert.equal(chRes.status, 200);

  const ordRes = await apiReq("/orders", {
    method: "POST",
    token: adminToken,
    body: {
      customer_id: customerId,
      project_name: "PPC Panel Dispatch Test",
      business_segment: "Solar PPC",
      industry: "Power Generation",
      revenue_type: "Service",
      business_type: "LOCAL",
      order_type: "Service",
      basic_value: 25000,
      items: [{ description: "PPC Interface Panel", qty: 1, unit: "Nos", unit_price: 25000 }],
    },
  });
  assert.ok([200, 201].includes(ordRes.status), `Expected 200/201 for /orders, got ${ordRes.status}`);
  const orderId = ordRes.data.id;

  const dispBlocked = await apiReq("/dispatch", {
    method: "POST",
    token: adminToken,
    body: {
      order_id: orderId,
      items: [{ description: "PPC Interface Panel", quantity: 1, unit: "Nos" }],
    },
  });
  assert.equal(dispBlocked.status, 400);

  const dispOverride = await apiReq("/dispatch", {
    method: "POST",
    token: adminToken,
    body: {
      order_id: orderId,
      credit_override: true,
      credit_override_reason: "CFO approved milestone release against PDC",
      items: [{ description: "PPC Interface Panel", quantity: 1, unit: "Nos" }],
    },
  });
  assert.ok([200, 201].includes(dispOverride.status), `Expected 200/201 for /dispatch override, got ${dispOverride.status}`);

  // QA Calibration Instrument Gate (expired instrument blocks QA submit/approve)
  const expInstRes = await apiReq("/qa/instruments", {
    method: "POST",
    token: adminToken,
    body: {
      instrument_name: "Fluke 1507 Insulation Tester",
      make: "Fluke",
      serial_no: "FLK-EXPIRED-01",
      calibration_date: "2024-01-01",
      calibration_due_date: "2025-01-01",
    },
  });
  assert.equal(expInstRes.status, 201);
  assert.equal(expInstRes.data.effective_status, "EXPIRED");

  // Creating QA report directly referencing an expired instrument is blocked immediately (400)
  const qaCreateBlocked = await apiReq("/qa", {
    method: "POST",
    token: adminToken,
    body: {
      order_id: orderId,
      inspection_type: "INTERNAL_QC",
      remarks: "High Voltage & Insulation Test",
      instrument_ids: [expInstRes.data.id],
      checklist: [{ seq: 1, parameter: "IR", expected: ">500M", result: "PASS" }],
    },
  });
  assert.equal(qaCreateBlocked.status, 400);

  // Register a valid instrument, create DRAFT QA report, let instrument expire -> submit blocked -> recalibrate -> submit succeeds
  await apiReq(`/qa/instruments/${expInstRes.data.id}`, {
    method: "PUT",
    token: adminToken,
    body: { calibration_date: "2026-04-01", calibration_due_date: "2027-04-01" },
  });
  const qaCreate = await apiReq("/qa", {
    method: "POST",
    token: adminToken,
    body: {
      order_id: orderId,
      inspection_type: "INTERNAL_QC",
      remarks: "High Voltage & Insulation Test",
      instrument_ids: [expInstRes.data.id],
      checklist: [{ seq: 1, parameter: "IR", expected: ">500M", result: "PASS" }],
    },
  });
  assert.equal(qaCreate.status, 201);

  await apiReq(`/qa/instruments/${expInstRes.data.id}`, {
    method: "PUT",
    token: adminToken,
    body: { calibration_due_date: "2025-01-01" },
  });
  const qaBlockedSubmit = await apiReq(`/qa/${qaCreate.data.id}/submit`, { method: "POST", token: adminToken, body: {} });
  assert.equal(qaBlockedSubmit.status, 400);

  // Recalibrate & verify submission succeeds
  await apiReq(`/qa/instruments/${expInstRes.data.id}`, {
    method: "PUT",
    token: adminToken,
    body: { calibration_date: "2026-04-01", calibration_due_date: "2027-04-01" },
  });
  const qaOkSubmit = await apiReq(`/qa/${qaCreate.data.id}/submit`, { method: "POST", token: adminToken, body: {} });
  assert.equal(qaOkSubmit.status, 200);

  // Vendor Scorecard real computation
  const scRes = await apiReq("/vendors/scorecard", { token: adminToken });
  assert.equal(scRes.status, 200);
  assert.ok(Array.isArray(scRes.data.items));
});
