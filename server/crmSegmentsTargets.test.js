"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const XLSX = require("xlsx");

const { DEFAULT_SEGMENT_CATALOG, REVENUE_TYPES } = require("./segmentCatalog");
const { loadMigrationFiles } = require("./db/migrator");

test("SQL Server 2022 migration 008 and rollback exist and validate cleanly", () => {
  const migrations = loadMigrationFiles();
  const m008 = migrations.find((m) => m.version === "008");
  assert.ok(m008, "Expected 008_segment_master_targets_crm_enhance.sql");
  assert.match(m008.sqlText, /business_segments/i);
  assert.match(m008.sqlText, /sales_targets/i);
  assert.match(m008.sqlText, /sales_target_revisions/i);
  assert.match(m008.sqlText, /revenue_type/i);

  const rollbackPath = path.join(__dirname, "db", "rollbacks", "008_segment_master_targets_crm_enhance_rollback.sql");
  assert.ok(fs.existsSync(rollbackPath), "Expected rollback script for migration 008");
});

test("Centralized segment catalog defines 6 categories, 63 deduplicated segments, and 8 strict revenue types", () => {
  assert.equal(DEFAULT_SEGMENT_CATALOG.length, 63);
  const categories = new Set(DEFAULT_SEGMENT_CATALOG.map((s) => s.category));
  assert.equal(categories.size, 6);
  const names = new Set(DEFAULT_SEGMENT_CATALOG.map((s) => s.name.toLowerCase()));
  assert.equal(names.size, 63);
  assert.deepEqual(REVENUE_TYPES, [
    "Product Sale",
    "Project",
    "Engineering",
    "Installation",
    "Commissioning",
    "Service",
    "AMC",
    "Maintenance",
  ]);
});

test("End-to-end Master ERP Enhancement: Segment Master, 3-Dimension CRM Continuity, Service/AMC, Manual Targets, RBAC, Dashboard & Excel", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ability_master_enhance_"));
  process.env.ERP_STORAGE_ROOT = tmpRoot;
  process.env.DB_DIALECT = "json";
  process.env.JWT_SECRET = "test-secret-master-enhance-2026";

  for (const modPath of [
    "./store",
    "./security",
    "./segmentTargetEngine",
    "./routes/auth",
    "./routes/core",
    "./routes/crm",
    "./routes/operations",
    "./routes/finance_hr",
    "./routes/workflow",
    "./routes/serviceAmc",
    "./routes/segmentsTargets",
  ]) {
    delete require.cache[require.resolve(modPath)];
  }

  const store = require("./store");
  const { signToken } = require("./security");
  store.ensureDirs();
  await store.initDatabase();

  const app = express();
  app.use(express.json({ limit: "15mb" }));
  app.use("/api", require("./routes/auth"));
  app.use("/api", require("./routes/core"));
  app.use("/api", require("./routes/crm"));
  app.use("/api", require("./routes/operations"));
  app.use("/api", require("./routes/finance_hr"));
  app.use("/api", require("./routes/workflow"));
  app.use("/api", require("./routes/serviceAmc"));
  app.use("/api", require("./routes/segmentsTargets"));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const reqApi = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method || "GET",
      headers: {
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (opts.raw) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, data: buf, headers: res.headers };
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, data: json, headers: res.headers };
  };

  try {
    const loginRes = await reqApi("/auth/login", {
      method: "POST",
      body: { username: "admin", password: process.env.ERP_INITIAL_ADMIN_PASSWORD || "Ability@2026" },
    });
    assert.equal(loginRes.status, 200);
    const adminToken = loginRes.data.token;

    // Create a Sales Executive user (SAL) for RBAC and target assignment tests
    const salDept = store.db.departments.find((d) => d.code === "SAL");
    const salExecRole = store.db.roles.find((r) => r.department_id === salDept.id && r.level === "EXECUTIVE")
      || store.db.roles.find((r) => r.department_id === salDept.id);
    const salUser = {
      id: store.nextId(),
      employee_code: "EMP-SAL-101",
      username: "sales_exec_one",
      full_name: "Priya Sharma (Sales)",
      email: "priya.sharma@abilityautomation.in",
      department_id: salDept.id,
      role_id: salExecRole.id,
      password_hash: "x",
      is_active: true,
      must_change_password: false,
      created_at: new Date().toISOString(),
    };
    store.db.users.push(salUser);
    const salSid = "test-sal-exec-sid";
    store.db.sessions.set(salSid, { id: salSid, userId: salUser.id, revoked: false, lastSeenAt: Date.now() });
    const salToken = signToken({ typ: "session", sid: salSid, uid: salUser.id }, 120);

    // ----------------------------------------------------------------------
    // 1. Centralized Business Segment Master CRUD, Deactivation, and RBAC
    // ----------------------------------------------------------------------
    const segListRes = await reqApi("/segments", { token: adminToken });
    assert.equal(segListRes.status, 200);
    assert.equal(segListRes.data.total, 63);
    assert.equal(segListRes.data.can_manage, true);
    assert.equal(segListRes.data.categories.length, 6);

    // Non-management SAL user sees can_manage=false and cannot mutate master
    const segSalView = await reqApi("/segments", { token: salToken });
    assert.equal(segSalView.status, 200);
    assert.equal(segSalView.data.can_manage, false);
    const segSalDeny = await reqApi("/segments", {
      method: "POST",
      token: salToken,
      body: { name: "Unauthorized Segment", category: "Products and Services" },
    });
    assert.equal(segSalDeny.status, 403);

    // Management creates custom segment, edits, deactivates, cannot DELETE, cannot assign inactive
    const createSeg = await reqApi("/segments", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Microgrid Controller Automation",
        category: "Energy, Power and Renewable",
        description: "Islanded microgrid controller solutions",
      },
    });
    assert.equal(createSeg.status, 201);
    const customSegId = createSeg.data.id;

    // Duplicate name rejected with 409
    const dupSeg = await reqApi("/segments", {
      method: "POST",
      token: adminToken,
      body: { name: "microgrid controller automation", category: "Energy, Power and Renewable" },
    });
    assert.equal(dupSeg.status, 409);

    // Edit segment description
    const editSeg = await reqApi(`/segments/${customSegId}`, {
      method: "PUT",
      token: adminToken,
      body: { description: "Updated microgrid automation scope" },
    });
    assert.equal(editSeg.status, 200);
    assert.equal(editSeg.data.description, "Updated microgrid automation scope");

    // Hard delete blocked with 405
    const delSeg = await reqApi(`/segments/${customSegId}`, { method: "DELETE", token: adminToken });
    assert.equal(delSeg.status, 405);

    // Deactivate segment
    const deactSeg = await reqApi(`/segments/${customSegId}/status`, {
      method: "PATCH",
      token: adminToken,
      body: { is_active: false, reason: "Temporarily retired" },
    });
    assert.equal(deactSeg.status, 200);
    assert.equal(deactSeg.data.is_active, false);

    // Active-only filter excludes deactivated segment
    const activeOnlySegs = await reqApi("/segments?active=true", { token: adminToken });
    assert.ok(!activeOnlySegs.data.items.some((s) => s.id === customSegId));

    // Create Sugar Industry Customer for 3-Dimension verification
    const custRes = await reqApi("/customers", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Balrampur Chini & Sugar Works",
        industry: "Sugar Industry",
        city: "Lucknow",
        state: "Uttar Pradesh",
        country: "India",
      },
    });
    assert.equal(custRes.status, 200);
    const customerId = custRes.data.id;

    // ----------------------------------------------------------------------
    // 2. Mandatory Segment Validation & Zero Silent Defaulting
    // ----------------------------------------------------------------------
    const badLead = await reqApi("/crm/leads", {
      method: "POST",
      token: adminToken,
      body: { company_name: "Blank Segment Lead", industry: "Sugar Industry" },
    });
    assert.equal(badLead.status, 400);

    const inactiveLead = await reqApi("/crm/leads", {
      method: "POST",
      token: adminToken,
      body: { company_name: "Inactive Seg Lead", business_segment: "Microgrid Controller Automation" },
    });
    assert.equal(inactiveLead.status, 400);

    const badEnq = await reqApi("/crm/enquiries", {
      method: "POST",
      token: adminToken,
      body: { customer_id: customerId, project_name: "No Segment Enq", order_type: "Manufacturing" },
    });
    assert.equal(badEnq.status, 400);

    const badQuote = await reqApi("/quotations", {
      method: "POST",
      token: adminToken,
      body: { customer_id: customerId, project_name: "No Segment Quote", items: [{ description: "PLC", qty: 1, unit_rate: 10000 }] },
    });
    assert.equal(badQuote.status, 400);

    const badOrder = await reqApi("/orders", {
      method: "POST",
      token: adminToken,
      body: { customer_id: customerId, project_name: "No Segment Order", order_type: "Manufacturing", basic_value: 50000 },
    });
    assert.equal(badOrder.status, 400);

    // ----------------------------------------------------------------------
    // 3. Lead -> Enquiry -> Quotation -> Order -> Invoice -> Receipt Continuity + Audit
    // ----------------------------------------------------------------------
    const leadCreate = await reqApi("/crm/leads", {
      method: "POST",
      token: salToken,
      body: {
        company_name: "Balrampur Chini & Sugar Works",
        contact_name: "A. Verma",
        designation: "Plant Head",
        phone: "9811002233",
        email: "averma@sugarworks.in",
        city: "Lucknow",
        state: "Uttar Pradesh",
        industry: "Sugar Industry",
        business_segment: "PLC Automation",
        lead_source: "Direct Referral",
        order_type: "Manufacturing",
        expected_value: 1500000,
        expected_closure_date: "2026-08-31",
        owner_id: salUser.id,
      },
    });
    assert.equal(leadCreate.status, 200);
    assert.equal(leadCreate.data.business_segment, "PLC Automation");
    assert.equal(leadCreate.data.industry, "Sugar Industry");
    assert.ok(leadCreate.data.business_segment_id > 0);
    const leadId = leadCreate.data.id;

    // Convert Lead -> Enquiry: inherits business_segment, business_segment_id, industry, lead references
    const convLeadRes = await reqApi(`/crm/leads/${leadId}/convert`, {
      method: "POST",
      token: salToken,
      body: {
        customer_id: customerId,
        project_name: "Boiling House PLC & SCADA Automation",
        project_location: "Balrampur Plant",
        revenue_type: "Project",
      },
    });
    assert.equal(convLeadRes.status, 200);
    const enqObj = convLeadRes.data.enquiry;
    assert.equal(enqObj.business_segment, "PLC Automation");
    assert.equal(enqObj.industry, "Sugar Industry");
    assert.equal(enqObj.revenue_type, "Project");
    assert.equal(enqObj.lead_id, leadId);

    // Edit Enquiry changing Business Segment -> logs CHANGE_BUSINESS_SEGMENT in audit
    const editEnqSeg = await reqApi(`/crm/enquiries/${enqObj.id}`, {
      method: "PUT",
      token: adminToken,
      body: {
        business_segment: "SCADA Systems",
        segment_change_reason: "Customer expanded scope to plant-wide SCADA",
      },
    });
    assert.equal(editEnqSeg.status, 200);
    assert.equal(editEnqSeg.data.business_segment, "SCADA Systems");
    assert.ok(
      store.db.auditLogs.some(
        (a) => a.event_type === "CHANGE_BUSINESS_SEGMENT" && a.record_id === enqObj.enquiry_no
      ),
      "Expected audit trail for enquiry business segment change"
    );

    // Create Quotation linked to Enquiry -> inherits SCADA Systems + Sugar Industry + Project
    const quoteCreate = await reqApi("/quotations", {
      method: "POST",
      token: salToken,
      body: {
        customer_id: customerId,
        enquiry_id: enqObj.id,
        salesperson_id: salUser.id,
        items: [{ description: "SCADA Control Desk & Server", quantity: 1, unit: "Lot", unit_price: 1200000 }],
      },
    });
    assert.equal(quoteCreate.status, 200);
    assert.equal(quoteCreate.data.business_segment, "SCADA Systems");
    assert.equal(quoteCreate.data.industry, "Sugar Industry");
    assert.equal(quoteCreate.data.revenue_type, "Project");

    // Submit & Approve Quotation, then Convert to Sales Order
    await reqApi(`/quotations/${quoteCreate.data.id}/submit`, { method: "POST", token: adminToken, body: {} });
    await reqApi(`/quotations/${quoteCreate.data.id}/approve`, { method: "POST", token: adminToken, body: {} });
    const convQuote = await reqApi(`/quotations/${quoteCreate.data.id}/convert-to-order`, {
      method: "POST",
      token: adminToken,
      body: {
        order_date: "2026-06-15",
        business_type: "LOCAL",
        order_type: "Manufacturing",
        salesperson_id: salUser.id,
      },
    });
    assert.equal(convQuote.status, 200);
    assert.ok(convQuote.data.order_id);
    const ordRes = await reqApi(`/orders/${convQuote.data.order_id}`, { token: adminToken });
    assert.equal(ordRes.status, 200);
    const ord = ordRes.data;
    assert.equal(ord.business_segment, "SCADA Systems");
    assert.equal(ord.industry, "Sugar Industry");
    assert.equal(ord.revenue_type, "Project");
    assert.equal(ord.quotation_id, quoteCreate.data.id);
    assert.equal(ord.enquiry_id, enqObj.id);

    // Create Invoice & Receipt from Order -> verify segment/industry/revenue propagation
    const invCreate = await reqApi("/accounts/invoices", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        order_id: ord.id,
        invoice_date: "2026-06-20",
        gst_percent: 18,
        items: [{ description: "SCADA Control Desk & Server", quantity: 1, unit: "Lot", unit_price: 1200000 }],
      },
    });
    assert.equal(invCreate.status, 201);
    assert.equal(invCreate.data.business_segment, "SCADA Systems");
    assert.equal(invCreate.data.industry, "Sugar Industry");
    assert.equal(invCreate.data.revenue_type, "Project");

    const rcpCreate = await reqApi("/accounts/receipts", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        invoice_id: invCreate.data.id,
        order_id: ord.id,
        receipt_date: "2026-06-25",
        amount: 600000,
        mode: "NEFT",
        reference: "NEFT-SCADA-01",
      },
    });
    assert.equal(rcpCreate.status, 201);
    assert.equal(rcpCreate.data.business_segment, "SCADA Systems");
    assert.equal(rcpCreate.data.industry, "Sugar Industry");
    assert.equal(rcpCreate.data.revenue_type, "Project");

    // ----------------------------------------------------------------------
    // 4. Service & AMC Dimension Separation + Billing Revenue Type
    // ----------------------------------------------------------------------
    const amcCreate = await reqApi("/amc/contracts", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        order_id: ord.id,
        amc_title: "Balrampur Sugar SCADA Annual Maintenance",
        amc_type: "C_AMC",
        start_date: "2026-07-01",
        end_date: "2027-06-30",
        basic_value: 240000,
        planned_visits: 4,
        business_segment: "SCADA Systems",
        industry: "Sugar Industry",
        revenue_type: "AMC",
        site_location: "Balrampur Unit-1",
      },
    });
    assert.equal(amcCreate.status, 201);
    assert.equal(amcCreate.data.business_segment, "SCADA Systems");
    assert.equal(amcCreate.data.industry, "Sugar Industry");
    assert.equal(amcCreate.data.revenue_type, "AMC");

    const amcDashFilter = await reqApi("/amc/dashboard?business_segment=SCADA%20Systems", { token: adminToken });
    assert.equal(amcDashFilter.status, 200);
    assert.equal(amcDashFilter.data.contracts.length, 1);

    const svcCreate = await reqApi("/service-orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        order_id: ord.id,
        service_type: "PAID_SERVICE",
        priority: "HIGH",
        business_segment: "PLC Automation",
        industry: "Sugar Industry",
        revenue_type: "Service",
        site_location: "Balrampur Boiler Section",
        complaint_description: "VFD harmonic calibration",
      },
    });
    assert.equal(svcCreate.status, 201);
    assert.equal(svcCreate.data.business_segment, "PLC Automation");
    assert.equal(svcCreate.data.industry, "Sugar Industry");
    assert.equal(svcCreate.data.revenue_type, "Service");

    // Generate Service Billing -> invoice carries Service revenue_type + Sugar Industry + PLC Automation
    const svcBill = await reqApi(`/service-orders/${svcCreate.data.id}/generate-bill`, {
      method: "POST",
      token: adminToken,
      body: { doc_type: "INVOICE", labour_amount: 15000, travel_amount: 5000, gst_percent: 18 },
    });
    assert.equal(svcBill.status, 201);
    assert.equal(svcBill.data.invoice.business_segment, "PLC Automation");
    assert.equal(svcBill.data.invoice.industry, "Sugar Industry");
    assert.equal(svcBill.data.invoice.revenue_type, "Service");

    // ----------------------------------------------------------------------
    // 5. Manual Sales Target Management (FY x Salesperson x Segment) & RBAC
    // ----------------------------------------------------------------------
    // Salesperson blocked from creating/revising/deleting granular or legacy targets
    const salUpsertDeny = await reqApi("/sales-targets", {
      method: "PUT",
      token: salToken,
      body: {
        financial_year: "2026-27",
        entries: [{ salesperson_id: salUser.id, business_segment: "SCADA Systems", m4: 500000 }],
      },
    });
    assert.equal(salUpsertDeny.status, 403);

    const salLegacyDeny = await reqApi("/targets", {
      method: "PUT",
      token: salToken,
      body: { financial_year: "2026-27", entries: [{ month: 4, target_value: 100000 }] },
    });
    assert.equal(salLegacyDeny.status, 403);

    // Admin sets manual monthly targets for salUser (SCADA Systems) + Admin user (PLC Automation)
    const scadaSeg = segListRes.data.items.find((s) => s.name === "SCADA Systems");
    const plcSeg = segListRes.data.items.find((s) => s.name === "PLC Automation");

    const tgtPut1 = await reqApi("/sales-targets", {
      method: "PUT",
      token: adminToken,
      body: {
        financial_year: "2026-27",
        reason: "Annual FY 2026-27 sales plan approval",
        entries: [
          {
            salesperson_id: salUser.id,
            business_segment_id: scadaSeg.id,
            m4: 300000, m5: 400000, m6: 500000, // Q1 = 1,200,000
            m7: 200000, m8: 200000, m9: 200000, // Q2 = 600,000
            m10: 100000, m11: 100000, m12: 100000, // Q3 = 300,000
            m1: 150000, m2: 150000, m3: 200000, // Q4 = 500,000
            notes: "Sugar & Industrial SCADA target",
          },
          {
            salesperson_id: 1,
            business_segment_id: plcSeg.id,
            m4: 100000, m5: 100000, m6: 100000,
          },
        ],
      },
    });
    assert.equal(tgtPut1.status, 200);
    const salScadaRow = tgtPut1.data.items.find(
      (r) => r.salesperson_id === salUser.id && r.business_segment_id === scadaSeg.id
    );
    assert.ok(salScadaRow);
    assert.equal(salScadaRow.q1_target, 1200000);
    assert.equal(salScadaRow.q2_target, 600000);
    assert.equal(salScadaRow.q3_target, 300000);
    assert.equal(salScadaRow.q4_target, 500000);
    assert.equal(salScadaRow.annual_target, 2600000);

    // Legacy /targets reconciled cleanly (Apr 2026 = 300,000 + 100,000 = 400,000)
    const legacyTgts = await reqApi("/targets?financial_year=2026-27", { token: adminToken });
    assert.equal(legacyTgts.status, 200);
    const aprLegacy = legacyTgts.data.months.find((m) => m.month === 4);
    assert.equal(aprLegacy.target_value, 400000);

    // Revise salUser SCADA June target 500,000 -> 800,000 -> verify REVISE audit history & rollup update
    const tgtRevise = await reqApi("/sales-targets", {
      method: "PUT",
      token: adminToken,
      body: {
        financial_year: "2026-27",
        reason: "Mid-Q1 upward revision for Balrampur contract",
        entries: [
          {
            salesperson_id: salUser.id,
            business_segment_id: scadaSeg.id,
            m4: 300000, m5: 400000, m6: 800000,
            m7: 200000, m8: 200000, m9: 200000,
            m10: 100000, m11: 100000, m12: 100000,
            m1: 150000, m2: 150000, m3: 200000,
          },
        ],
      },
    });
    assert.equal(tgtRevise.status, 200);
    const revisedRow = tgtRevise.data.items.find((r) => r.salesperson_id === salUser.id && r.business_segment_id === scadaSeg.id);
    assert.equal(revisedRow.q1_target, 1500000);
    assert.equal(revisedRow.annual_target, 2900000);

    const revHist = await reqApi("/sales-targets/revisions?financial_year=2026-27", { token: adminToken });
    assert.equal(revHist.status, 200);
    assert.ok(revHist.data.items.some((r) => r.action === "REVISE" && r.reason.includes("Balrampur")));

    // Salesperson sees ONLY own targets and revisions, and cannot delete
    const salViewOwn = await reqApi("/sales-targets?financial_year=2026-27", { token: salToken });
    assert.equal(salViewOwn.status, 200);
    assert.equal(salViewOwn.data.can_manage, false);
    assert.ok(salViewOwn.data.items.every((r) => r.salesperson_id === salUser.id));
    assert.equal(salViewOwn.data.items.length, 1);

    const salDelDeny = await reqApi(`/sales-targets/${revisedRow.id}`, { method: "DELETE", token: salToken });
    assert.equal(salDelDeny.status, 403);

    // ----------------------------------------------------------------------
    // 6. Fixed Target Tracker, Management Sales Performance Analytics & Excel Export
    // ----------------------------------------------------------------------
    const trackerRes = await reqApi("/crm/target-tracker?financial_year=2026-27", { token: adminToken });
    assert.equal(trackerRes.status, 200);
    assert.notEqual(trackerRes.data.target, 10000000);
    const itemsAnnualSum = (trackerRes.data.items || []).reduce((s, r) => s + Number(r.annual_target || 0), 0);
    assert.equal(itemsAnnualSum, 3200000); // 2,900,000 + 300,000

    const perfAll = await reqApi("/crm/sales-performance?fy=2026-27", { token: adminToken });
    assert.equal(perfAll.status, 200);
    assert.equal(perfAll.data.sales_performance.total_leads, 1);
    assert.equal(perfAll.data.sales_performance.total_enquiries, 1);
    assert.equal(perfAll.data.sales_performance.total_quotations, 1);
    assert.equal(perfAll.data.sales_performance.total_orders, 1);
    assert.equal(perfAll.data.sales_performance.total_order_value, 1200000);
    assert.equal(perfAll.data.sales_performance.total_collection, 600000);
    assert.equal(perfAll.data.target_performance.annual_target, 3200000);
    assert.ok(perfAll.data.industry_breakdown.some((i) => i.industry === "Sugar Industry"));
    assert.ok(perfAll.data.revenue_type_breakdown.some((r) => r.revenue_type === "Project"));
    assert.ok(perfAll.data.revenue_type_breakdown.some((r) => r.revenue_type === "Service"));

    const perfQ1 = await reqApi("/crm/sales-performance?fy=2026-27&quarter=Q1", { token: adminToken });
    assert.equal(perfQ1.status, 200);
    assert.equal(perfQ1.data.target_performance.quarterly_target, 1800000); // Q1: 1,500,000 + 300,000
    assert.equal(perfQ1.data.sales_performance.total_order_value, 1200000);

    // Filter by Revenue Type = Project excludes Service bill invoice value
    const perfProject = await reqApi("/crm/sales-performance?fy=2026-27&revenue_type=Project", { token: adminToken });
    assert.equal(perfProject.data.sales_performance.total_invoiced_value, 1416000);
    const perfService = await reqApi("/crm/sales-performance?fy=2026-27&revenue_type=Service", { token: adminToken });
    assert.equal(perfService.data.sales_performance.total_invoiced_value, 23600); // (15000+5000)*1.18

    // Excel export returns valid multi-sheet XLSX workbook
    const xlsxRes = await reqApi("/crm/sales-performance/export.xlsx?fy=2026-27", { token: adminToken, raw: true });
    assert.equal(xlsxRes.status, 200);
    assert.equal(xlsxRes.data.slice(0, 2).toString(), "PK");
    const wb = XLSX.read(xlsxRes.data, { type: "buffer" });
    assert.deepEqual(wb.SheetNames, [
      "Executive Summary",
      "By Business Segment",
      "By Salesperson",
      "By Revenue Type",
    ]);

    // ----------------------------------------------------------------------
    // 7. Controlled Historical Data Classification & Fix Process
    // ----------------------------------------------------------------------
    const legacyOrderId = store.nextId();
    store.db.orders.push({
      id: legacyOrderId,
      order_no: "AB/ORD/24-25/00099",
      financial_year: "2024-25",
      order_date: "2024-10-12",
      customer_id: customerId,
      project_name: "Legacy Unclassified Panel Order",
      order_type: "Manufacturing",
      basic_value: 150000,
      total_order_value: 150000,
      inr_equivalent_value: 150000,
      status: "APPROVED",
      business_segment: "",
      revenue_type: "",
      industry: "",
      created_by: 1,
      created_at: "2024-10-12T00:00:00.000Z",
    });
    store.saveNow();

    // Non-management user blocked from historical classification repair
    const histSalDeny = await reqApi("/crm/historical-classification", { token: salToken });
    assert.equal(histSalDeny.status, 403);

    const histList = await reqApi("/crm/historical-classification", { token: adminToken });
    assert.equal(histList.status, 200);
    assert.ok(histList.data.items.some((o) => o.entity_type === "order" && o.id === legacyOrderId));

    const histFix = await reqApi("/crm/historical-classification/fix", {
      method: "POST",
      token: adminToken,
      body: {
        entity_type: "order",
        id: legacyOrderId,
        business_segment: "PCC Panels",
        industry: "Sugar Industry",
        revenue_type: "Project",
        reason: "Backfill FY 24-25 order classification",
      },
    });
    assert.equal(histFix.status, 200);
    const fixedOrd = store.db.orders.find((o) => o.id === legacyOrderId);
    assert.equal(fixedOrd.business_segment, "PCC Panels");
    assert.equal(fixedOrd.industry, "Sugar Industry");
    assert.equal(fixedOrd.revenue_type, "Project");

    // Delete single Admin target row logs DELETE revision cleanly
    const delTgt = await reqApi(`/sales-targets/${revisedRow.id}`, { method: "DELETE", token: adminToken });
    assert.equal(delTgt.status, 200);
    const revAfterDel = await reqApi("/sales-targets/revisions?financial_year=2026-27", { token: adminToken });
    assert.ok(revAfterDel.data.items.some((r) => r.action === "DELETE" && r.target_id === revisedRow.id));
  } finally {
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
