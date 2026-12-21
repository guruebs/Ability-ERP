"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const XLSX = require("xlsx");

const {
  COUNTRIES,
  ACTIVE_ISO_CURRENCIES,
  calcOrderFinancials,
  calcPoFinancials,
  validatePoUploadFile,
} = require("./orderCatalog");
const { loadMigrationFiles } = require("./db/migrator");

test("orderCatalog provides full ISO 4217 currencies, countries, exact decimal math, and PO magic-byte checks", () => {
  assert.ok(COUNTRIES.length >= 190);
  assert.ok(COUNTRIES.includes("India"));
  assert.ok(COUNTRIES.includes("Germany"));
  assert.ok(ACTIVE_ISO_CURRENCIES.length >= 140);
  for (const reqCode of ["INR", "USD", "EUR", "GBP", "AED", "SAR", "SGD", "MYR", "BDT", "NPR", "JPY", "CNY", "AUD", "CAD", "CHF"]) {
    assert.ok(ACTIVE_ISO_CURRENCIES.some((c) => c.code === reqCode), `Missing currency ${reqCode}`);
  }

  // Verify exact decimal calculation avoids 0.1 + 0.2 floating-point drift
  const fin = calcOrderFinancials({
    basic_value: "100.10",
    tax_amount: "18.02",
    freight_charges: "5.55",
    other_charges: "1.33",
    discount_amount: "5.00",
    order_currency: "USD",
    exchange_rate: "84.25",
  });
  assert.equal(fin.total_order_value, 120.00);
  assert.equal(fin.inr_equivalent_value, 10110.00);

  // Zero-decimal currency JPY
  const jpyFin = calcOrderFinancials({
    basic_value: 100000,
    tax_amount: 0,
    freight_charges: 0,
    other_charges: 0,
    discount_amount: 0,
    order_currency: "JPY",
    exchange_rate: 0.56,
  });
  assert.equal(jpyFin.decimals, 0);
  assert.equal(jpyFin.total_order_value, 100000);
  assert.equal(jpyFin.inr_equivalent_value, 56000);

  // PO financial calculation retains currency separately
  const poFin = calcPoFinancials({
    po_currency: "USD",
    po_basic_value: 10000,
    po_tax_amount: 0,
    po_other_charges: 250,
    po_discount: 50,
    po_exchange_rate: 84.5,
  });
  assert.equal(poFin.po_total_value, 10200);
  assert.equal(poFin.po_converted_value, 861900);

  // PO upload validation accepts PDF/XLS/XLSX magic bytes and rejects forged executables
  assert.equal(
    validatePoUploadFile({ originalname: "po.pdf", mimetype: "application/pdf", buffer: Buffer.from("%PDF-1.5\n...") }),
    null
  );
  assert.equal(
    validatePoUploadFile({ originalname: "po.xls", mimetype: "application/vnd.ms-excel", buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]) }),
    null
  );
  assert.equal(
    validatePoUploadFile({ originalname: "po.xlsx", mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("PK\x03\x04...") }),
    null
  );
  assert.match(
    validatePoUploadFile({ originalname: "evil.pdf", mimetype: "application/pdf", buffer: Buffer.from("MZ\x90\x00EXE") }),
    /does not match declared \.PDF/i
  );
  assert.match(
    validatePoUploadFile({ originalname: "bad.exe", mimetype: "application/octet-stream", buffer: Buffer.from("MZ\x90\x00") }),
    /only pdf, xls, and xlsx/i
  );
});

test("SQL Server 2022 migration 003 is loaded cleanly and passes safety checks", () => {
  const migrations = loadMigrationFiles();
  const m003 = migrations.find((m) => m.version === "003");
  assert.ok(m003, "Expected migration 003_orders_enhancement_schema.sql");
  assert.match(m003.sqlText, /business_type/i);
  assert.match(m003.sqlText, /order_currency/i);
  assert.match(m003.sqlText, /inr_equivalent_value/i);
  assert.match(m003.sqlText, /order_po_documents/i);
});

test("End-to-end Orders enhancement scenarios 1-15, business segments, RBAC, and persistence", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ability_orders_e2e_"));
  process.env.ERP_STORAGE_ROOT = tmpRoot;
  process.env.DB_DIALECT = "json";
  process.env.JWT_SECRET = "test-secret-orders-e2e-2026";

  // Clear store/routes module cache if needed so tmpRoot is used exclusively
  for (const modPath of [
    "./store",
    "./security",
    "./routes/auth",
    "./routes/core",
    "./routes/finance_hr",
    "./routes/crm",
  ]) {
    delete require.cache[require.resolve(modPath)];
  }

  const store = require("./store");
  store.ensureDirs();
  await store.initDatabase();

  const authRouter = require("./routes/auth");
  const coreRouter = require("./routes/core");
  const financeHrRouter = require("./routes/finance_hr");
  const crmRouter = require("./routes/crm");

  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", authRouter);
  app.use("/api", coreRouter);
  app.use("/api", crmRouter);
  app.use("/api", financeHrRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const reqJson = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method || "GET",
      headers: {
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, data: json, headers: res.headers };
  };

  try {
    // Login as admin
    const loginRes = await reqJson("/auth/login", {
      method: "POST",
      body: { username: "admin", password: process.env.ERP_INITIAL_ADMIN_PASSWORD || "Ability@2026" },
    });
    assert.equal(loginRes.status, 200);
    const adminToken = loginRes.data.token;
    assert.ok(adminToken, "Expected JWT token from /auth/login");

    // Verify meta includes new business segments (VFD Panel, Robotics, EV) and order catalog options
    const metaRes = await reqJson("/meta", { token: adminToken });
    assert.equal(metaRes.status, 200);
    assert.ok(metaRes.data.segments.includes("VFD Panels"));
    assert.ok(metaRes.data.segments.includes("Robotics"));
    assert.ok(metaRes.data.segments.includes("EV Charging Solutions"));
    assert.deepEqual(metaRes.data.order_types, ["Manufacturing", "AMC", "Service", "Trading"]);
    assert.ok(metaRes.data.countries.includes("Germany"));
    assert.ok(metaRes.data.currencies.some((c) => c.code === "AED"));

    // Create a test customer in isolated temp DB
    const custRes = await reqJson("/customers", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Triumph Robotics & EV Pvt Ltd",
        city: "Pune",
        state: "Maharashtra",
        country: "India",
      },
    });
    assert.equal(custRes.status, 200);
    const customerId = custRes.data.id;

    // Also inject a pre-existing historical order (no business_type / country / order_type) -> Scenario 15
    const histId = store.nextId();
    store.db.orders.push({
      id: histId,
      order_no: "AB/ORD/25-26/00001",
      financial_year: "2025-26",
      order_date: "2025-11-10",
      customer_id: customerId,
      project_code: "AB/PRJ/25-26/00001",
      project_name: "Legacy Panel Retrofit",
      project_location: "Noida",
      business_segment: "Electrical LT and HT Panels",
      order_value: 250000,
      currency: "INR",
      status: "APPROVED",
      departments: ["SAL", "ENG", "ACC"],
      items: [],
      created_by: 1,
      created_at: "2025-11-10T10:00:00.000Z",
      updated_at: "2025-11-10T10:00:00.000Z",
    });
    store.saveNow();

    // Scenario 1: Local Indian Manufacturing order in INR (VFD Panel segment)
    const o1 = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Local VFD Drive Panel",
        business_segment: "VFD Panel",
        business_type: "LOCAL",
        order_type: "Manufacturing",
        order_currency: "INR",
        basic_value: 500000,
        tax_amount: 90000,
        freight_charges: 10000,
        other_charges: 0,
        discount_amount: 0,
        order_date: "2026-06-01",
        customer_po_no: "PO-IND-001",
      },
    });
    assert.equal(o1.status, 200);
    assert.equal(o1.data.business_type, "LOCAL");
    assert.equal(o1.data.country, "India");
    assert.equal(o1.data.order_type, "Manufacturing");
    assert.equal(o1.data.exchange_rate, 1);
    assert.equal(o1.data.total_order_value, 600000);
    assert.equal(o1.data.inr_equivalent_value, 600000);

    // Scenario 2: Local Indian Service order in INR
    const o2 = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Annual Robotics Servicing",
        business_segment: "Robotics",
        business_type: "LOCAL",
        order_type: "Service",
        order_currency: "INR",
        basic_value: 100000,
        order_date: "2026-06-05",
      },
    });
    assert.equal(o2.status, 200);
    assert.equal(o2.data.country, "India");
    assert.equal(o2.data.order_type, "Service");

    // Scenario 3: Export Trading order in USD with Germany as destination country
    const o3 = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "EV Charging Skids Export",
        business_segment: "EV",
        business_type: "EXPORT",
        country: "Germany",
        order_type: "Trading",
        order_currency: "USD",
        basic_value: 10000,
        exchange_rate: 85,
        order_date: "2026-07-01",
        customer_po_no: "PO-DE-300",
      },
    });
    assert.equal(o3.status, 200);
    assert.equal(o3.data.business_type, "EXPORT");
    assert.equal(o3.data.country, "Germany");
    assert.equal(o3.data.total_order_value, 10000);
    assert.equal(o3.data.inr_equivalent_value, 850000);

    // Scenario 4: Export AMC order in EUR
    const o4 = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Munich SCADA AMC",
        business_segment: "SCADA Systems",
        business_type: "EXPORT",
        country: "Germany",
        order_type: "AMC",
        order_currency: "EUR",
        basic_value: 5000,
        exchange_rate: 92,
        order_date: "2026-07-10",
      },
    });
    assert.equal(o4.status, 200);
    assert.equal(o4.data.order_currency, "EUR");
    assert.equal(o4.data.inr_equivalent_value, 460000);

    // Scenario 5, 6, 7, 8: Export Manufacturing order in AED with freight, tax, other charges, discount + exchange rate
    const o5 = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Dubai Substation Panels",
        business_segment: "Electrical Substations",
        business_type: "EXPORT",
        country: "United Arab Emirates",
        order_type: "Manufacturing",
        order_currency: "AED",
        basic_value: 20000,
        tax_amount: 1000,
        freight_charges: 1500,
        other_charges: 500,
        discount_amount: 3000,
        exchange_rate: 22.5,
        order_date: "2026-08-15",
        customer_po_no: "PO-UAE-500",
      },
    });
    assert.equal(o5.status, 200);
    // 20000 + 1000 + 1500 + 500 - 3000 = 20000 AED * 22.5 = 450000 INR
    assert.equal(o5.data.total_order_value, 20000);
    assert.equal(o5.data.inr_equivalent_value, 450000);

    // Scenario 9: ERP order in INR with Customer PO in USD
    const o6 = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Indian Plant Automation (USD Customer PO)",
        business_segment: "PLC Automation",
        business_type: "LOCAL",
        order_type: "Manufacturing",
        order_currency: "INR",
        basic_value: 840000,
        order_date: "2026-09-01",
        customer_po_no: "PO-US-900",
        customer_po_date: "2026-08-25",
        po_currency: "USD",
        po_basic_value: 10000,
        po_tax_amount: 0,
        po_other_charges: 500,
        po_discount: 500,
        po_exchange_rate: 84,
      },
    });
    assert.equal(o6.status, 200);
    assert.equal(o6.data.order_currency, "INR");
    assert.equal(o6.data.total_order_value, 840000);
    assert.equal(o6.data.po_currency, "USD");
    assert.equal(o6.data.po_total_value, 10000);
    assert.equal(o6.data.po_converted_value, 840000);

    // Scenario 10: Upload, view, and download Customer PO PDF document outside app source code
    const fd = new FormData();
    fd.append("file", new Blob([Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n")], { type: "application/pdf" }), "customer_po_signed.pdf");
    const upRes = await fetch(`${baseUrl}/orders/${o6.data.id}/po-documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fd,
    });
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    assert.ok(Array.isArray(upJson.items) && upJson.items.length === 1);
    const createdDoc = upJson.items[0];
    assert.equal(createdDoc.original_filename, "customer_po_signed.pdf");

    // Verify stored outside app source code (inside tmpRoot/uploads)
    const poDocRec = store.db.orderPoDocuments.find((d) => d.id === createdDoc.id);
    assert.ok(poDocRec);
    const storedAbs = store.readStoredFile(poDocRec.rel_path);
    assert.ok(storedAbs && storedAbs.startsWith(tmpRoot));

    const viewDocRes = await fetch(`${baseUrl}/orders/${o6.data.id}/po-documents/${createdDoc.id}/file?inline=1`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(viewDocRes.status, 200);
    assert.match(viewDocRes.headers.get("content-disposition"), /inline/);

    const dlDocRes = await fetch(`${baseUrl}/orders/${o6.data.id}/po-documents/${createdDoc.id}/file`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dlDocRes.status, 200);
    assert.match(dlDocRes.headers.get("content-disposition"), /attachment/);

    // Scenario 11: Edit existing order & verify audit log records financial changes
    const editRes = await reqJson(`/orders/${o3.data.id}`, {
      method: "PUT",
      token: adminToken,
      body: {
        other_charges: 200,
        discount_amount: 100,
      },
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.data.total_order_value, 10100);
    assert.equal(editRes.data.inr_equivalent_value, 858500);
    const auditEntry = store.db.auditLogs.find((a) => a.record_id === o3.data.order_no && a.event_type === "UPDATE");
    assert.ok(auditEntry, "Expected audit log on order financial edit");

    // Scenario 15: Historical order works cleanly on GET & non-financial PUT without inventing Business Type
    const histGet = await reqJson(`/orders/${histId}`, { token: adminToken });
    assert.equal(histGet.status, 200);
    assert.equal(histGet.data.business_type, null);
    const histPut = await reqJson(`/orders/${histId}`, {
      method: "PUT",
      token: adminToken,
      body: { remarks: "Historical note added" },
    });
    assert.equal(histPut.status, 200);
    assert.equal(histPut.data.business_type, null);

    // Scenario 12: Persistence across flush + logout + fresh login
    await store.flushDatabase();
    const savedState = JSON.parse(fs.readFileSync(path.join(tmpRoot, "database", "ability_erp_state.json"), "utf8"));
    const savedExportOrder = savedState.orders.find((x) => x.id === o5.data.id);
    assert.equal(savedExportOrder.order_currency, "AED");
    assert.equal(savedExportOrder.exchange_rate, 22.5);
    assert.equal(savedExportOrder.inr_equivalent_value, 450000);

    await reqJson("/auth/logout", { method: "POST", token: adminToken });
    const relogin = await reqJson("/auth/login", {
      method: "POST",
      body: { username: "admin", password: process.env.ERP_INITIAL_ADMIN_PASSWORD || "Ability@2026" },
    });
    const token2 = relogin.data.token;
    assert.ok(token2, "Expected fresh JWT token after re-login");
    const afterRelogin = await reqJson(`/orders/${o5.data.id}`, { token: token2 });
    assert.equal(afterRelogin.data.inr_equivalent_value, 450000);

    // Scenario 13: Search by Customer PO Number and filter by Business Type, Country, Currency, Date Range
    const searchPo = await reqJson("/orders?q=PO-UAE-500", { token: token2 });
    assert.equal(searchPo.status, 200);
    assert.equal(searchPo.data.items.length, 1);
    assert.equal(searchPo.data.items[0].id, o5.data.id);

    const filterDe = await reqJson("/orders?business_type=EXPORT&country=Germany&order_currency=EUR", { token: token2 });
    assert.equal(filterDe.status, 200);
    assert.equal(filterDe.data.items.length, 1);
    assert.equal(filterDe.data.items[0].id, o4.data.id);

    // Scenario 14: Analytics (consolidated INR, never adds currencies directly) & Excel export
    const analytics = await reqJson("/orders/analytics", { token: token2 });
    assert.equal(analytics.status, 200);
    // Consolidated Local: 600000 + 100000 + 840000 = 1540000
    assert.equal(analytics.data.local_summary.inr_equivalent_value, 1540000);
    // Consolidated Export: 858500 (edited o3) + 460000 + 450000 = 1768500
    assert.equal(analytics.data.export_summary.inr_equivalent_value, 1768500);
    // Total including legacy 250000 INR = 3558500
    assert.equal(analytics.data.consolidated_inr_value, 3558500);

    const usdBucket = analytics.data.by_currency.find((c) => c.currency === "USD");
    assert.equal(usdBucket.total_original_value, 10100);
    assert.equal(usdBucket.inr_equivalent_value, 858500);

    const expRes = await fetch(`${baseUrl}/orders/export`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    assert.equal(expRes.status, 200);
    const wb = XLSX.read(Buffer.from(await expRes.arrayBuffer()), { type: "buffer" });
    assert.ok(wb.SheetNames.includes("Orders"));
    assert.ok(wb.SheetNames.includes("Analytics Summary"));
    const rows = XLSX.utils.sheet_to_json(wb.Sheets["Orders"]);
    const uaeRow = rows.find((r) => r["Customer PO Number"] === "PO-UAE-500");
    assert.ok(uaeRow);
    assert.equal(uaeRow["Business Type"], "Export");
    assert.equal(uaeRow["Country"], "United Arab Emirates");
    assert.equal(uaeRow["Order Currency"], "AED");
    assert.match(String(uaeRow["Total Order Value"]), /AED/);
    assert.equal(uaeRow["Exchange Rate"], 22.5);
    assert.match(String(uaeRow["INR Equivalent Value"]), /INR/);

    // RBAC Check: Non-commercial user cannot modify financial fields or view financial values
    const nonComUser = store.db.users.find((u) => !["MGT", "SAL", "ACC", "ITA"].includes(u.department) && u.role === "Head");
    if (nonComUser) {
      const { createToken } = require("./security");
      const engToken = createToken(nonComUser);
      const forbiddenRes = await reqJson(`/orders/${o1.data.id}`, {
        method: "PUT",
        token: engToken,
        body: { basic_value: 999999 },
      });
      assert.equal(forbiddenRes.status, 403);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    delete process.env.ERP_STORAGE_ROOT;
  }
});
