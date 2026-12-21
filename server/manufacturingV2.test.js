"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

const { loadMigrationFiles } = require("./db/migrator");

test("SQL Server migrations 005 & 006 load cleanly with V2.0 and Task Manager tables", () => {
  const migrations = loadMigrationFiles();
  const m005 = migrations.find((m) => m.version === "005");
  const m006 = migrations.find((m) => m.version === "006");
  assert.ok(m005, "Expected migration 005_manufacturing_traceability_v2.sql");
  assert.ok(m006, "Expected migration 006_internal_task_manager.sql");

  for (const needle of [
    "manufacturing_work_orders",
    "production_batches",
    "material_issues",
    "quality_inspections",
    "finished_goods_receipts",
    "product_serials",
    "material_serials",
    "serial_allocations",
    "po_so_allocations",
    "packing_lists",
    "warranty_terms_policies",
    "warranty_certificates",
  ]) {
    assert.match(m005.sqlText, new RegExp(needle, "i"), `Migration 005 missing ${needle}`);
  }

  for (const needle of ["internal_tasks", "internal_task_activities"]) {
    assert.match(m006.sqlText, new RegExp(needle, "i"), `Migration 006 missing ${needle}`);
  }
});

test("End-to-end Recycle Bin (enquiry fix), Manufacturing V2.0, Traceability, Auto-Docs & Internal Task Manager", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ability_v2_e2e_"));
  process.env.ERP_STORAGE_ROOT = tmpRoot;
  process.env.DB_DIALECT = "json";
  process.env.JWT_SECRET = "test-secret-v2-2026";

  for (const modPath of [
    "./store",
    "./security",
    "./workflowEngine",
    "./manufacturingEngine",
    "./warrantyAndPackingEngine",
    "./routes/auth",
    "./routes/core",
    "./routes/crm",
    "./routes/procurement",
    "./routes/operations",
    "./routes/finance_hr",
    "./routes/workflow",
    "./routes/manufacturing",
    "./routes/tasks",
  ]) {
    delete require.cache[require.resolve(modPath)];
  }

  const store = require("./store");
  store.ensureDirs();
  await store.initDatabase();

  const authRouter = require("./routes/auth");
  const coreRouter = require("./routes/core");
  const crmRouter = require("./routes/crm");
  const procurementRouter = require("./routes/procurement");
  const operationsRouter = require("./routes/operations");
  const financeHrRouter = require("./routes/finance_hr");
  const workflowRouter = require("./routes/workflow");
  const manufacturingRouter = require("./routes/manufacturing");
  const tasksRouter = require("./routes/tasks");

  const app = express();
  app.use(express.json({ limit: "15mb" }));
  app.use("/api", authRouter);
  app.use("/api", coreRouter);
  app.use("/api", crmRouter);
  app.use("/api", procurementRouter);
  app.use("/api", operationsRouter);
  app.use("/api", financeHrRouter);
  app.use("/api", workflowRouter);
  app.use("/api", manufacturingRouter);
  app.use("/api", tasksRouter);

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
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/pdf") || opts.rawBuffer) {
      return { status: res.status, buffer: buf, headers: res.headers };
    }
    const text = buf.toString("utf8");
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, data: json, headers: res.headers };
  };

  try {
    const login = await reqJson("/auth/login", {
      method: "POST",
      body: { username: "admin", password: process.env.ERP_INITIAL_ADMIN_PASSWORD || "Ability@2026" },
    });
    assert.equal(login.status, 200);
    const adminToken = login.data.token;

    // ---------------------------------------------------------
    // 1. RECYCLE BIN FIX: enquiry + lead + bom + internal_task
    // ---------------------------------------------------------
    const custRes = await reqJson("/customers", {
      method: "POST",
      token: adminToken,
      body: { name: "SolarGrid Infra Pvt Ltd", city: "Noida", state: "UP", country: "India" },
    });
    assert.equal(custRes.status, 200);
    const customerId = custRes.data.id;

    const enqRes = await reqJson("/crm/enquiries", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "ENQ Delete Check Project",
        business_segment: "Solar PPC",
        order_type: "Manufacturing",
        items: [{ description: "PPC Control Panel", quantity: 2, unit: "Nos" }],
      },
    });
    assert.equal(enqRes.status, 200);
    const enqId = enqRes.data.id;
    const enqNo = enqRes.data.enquiry_no;

    const prevEnq = await reqJson(`/recycle/preview/enquiry/${enqId}`, { token: adminToken });
    assert.equal(prevEnq.status, 200);
    assert.equal(prevEnq.data.entity_type, "enquiry");
    assert.equal(prevEnq.data.label, enqNo);
    assert.equal(prevEnq.data.can_delete, true);

    const delEnq = await reqJson(`/recycle/enquiry/${enqId}`, {
      method: "DELETE",
      token: adminToken,
      body: { reason: "Test enquiry recycle fix" },
    });
    assert.equal(delEnq.status, 200);
    assert.ok(delEnq.data.bin_id);

    const binList = await reqJson("/recycle/items?entity_type=enquiry", { token: adminToken });
    assert.equal(binList.status, 200);
    assert.ok(binList.data.some((b) => b.entity_id === enqId && b.entity_label === enqNo));

    const restoreEnq = await reqJson(`/recycle/${delEnq.data.bin_id}/restore`, { method: "POST", token: adminToken });
    assert.equal(restoreEnq.status, 200);
    assert.ok(store.db.enquiries.some((e) => e.id === enqId));

    // Also verify lead preview works
    const leadRes = await reqJson("/crm/leads", {
      method: "POST",
      token: adminToken,
      body: { company_name: "Vertex Power", contact_name: "Rohan", business_segment: "Solar PPC", order_type: "Manufacturing" },
    });
    assert.equal(leadRes.status, 200);
    const prevLead = await reqJson(`/recycle/preview/lead/${leadRes.data.id}`, { token: adminToken });
    assert.equal(prevLead.status, 200);

    // ---------------------------------------------------------
    // 2. MANUFACTURING V2.0 SEQUENTIAL WORKFLOW & PO-SO LINKAGE
    // ---------------------------------------------------------
    const vendRes = await reqJson("/vendors", {
      method: "POST",
      token: adminToken,
      body: { vendor_code: "V-MFG-01", name: "ABB Industrial Components", city: "Bengaluru", state: "Karnataka" },
    });
    assert.equal(vendRes.status, 201);
    const vendorId = vendRes.data.id;

    // Seed Raw Material (stock = 1, will trigger shortage) & FG Item (stock = 0)
    const rmInv = await reqJson("/inventory/items", {
      method: "POST",
      token: adminToken,
      body: { item_code: "RM-INV-100", name: "MPPT Controller Card", category: "Electronics", current_stock: 1, unit: "Nos", standard_cost: 12000, serial_tracked: true },
    });
    assert.equal(rmInv.status, 201);

    const fgInv = await reqJson("/inventory/items", {
      method: "POST",
      token: adminToken,
      body: { item_code: "FG-PPC-500", name: "PPC 500kW Control Cabinet", category: "Finished Goods", current_stock: 0, unit: "Nos", standard_cost: 95000, serial_tracked: true },
    });
    assert.equal(fgInv.status, 201);

    // Create two Manufacturing Sales Orders (SO1 qty=2 -> needs 4 RM cards, SO2 qty=1 -> needs 2 RM cards)
    const so1Res = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "500kW PPC Solar Plant",
        end_customer: "NTPC Solar Park",
        business_segment: "Solar PPC",
        business_type: "LOCAL",
        order_type: "Manufacturing",
        order_currency: "INR",
        basic_value: 250000,
        warranty_start_policy: "DISPATCH",
        warranty_period_months: 24,
        customer_po_no: "CPO-MFG-001",
        items: [{ inventory_item_id: fgInv.data.id, item_code: fgInv.data.item_code, description: fgInv.data.name, qty: 2, unit: "Nos", unit_rate: 125000 }],
      },
    });
    assert.equal(so1Res.status, 200);
    const so1 = so1Res.data;
    assert.equal(so1.workflow_type, "MANUFACTURING");
    assert.equal(so1.warranty_period_months, 24);

    const { signToken } = require("./security");
    const makeDeptToken = (deptCode) => {
      const dept = store.db.departments.find((d) => d.code === deptCode);
      assert.ok(dept, `Department ${deptCode} must exist`);
      const role =
        store.db.roles.find((r) => r.department_id === dept.id && r.level === "MANAGER") ||
        store.db.roles.find((r) => r.department_id === dept.id) ||
        store.db.roles[0];
      const uid = store.nextId();
      store.db.users.push({
        id: uid,
        employee_code: `EMP-${deptCode}-${uid}`,
        username: `test_${deptCode.toLowerCase()}_${uid}`,
        full_name: `${deptCode} Test User`,
        email: `test_${deptCode.toLowerCase()}_${uid}@abilityautomation.in`,
        department_id: dept.id,
        role_id: role.id,
        password_hash: "x",
        is_active: true,
        must_change_password: false,
        created_at: new Date().toISOString(),
      });
      const sid = `sid-${deptCode}-${uid}`;
      store.db.sessions.set(sid, { id: sid, userId: uid, revoked: false, lastSeenAt: Date.now() });
      return signToken({ typ: "session", sid, uid }, 60);
    };
    const engToken = makeDeptToken("ENG");
    const strToken = makeDeptToken("STR");
    const prdToken = makeDeptToken("PRD");

    await reqJson(`/orders/${so1.id}/submit`, { method: "POST", token: adminToken, body: {} });
    const so1App = await reqJson(`/orders/${so1.id}/approve`, { method: "POST", token: adminToken, body: { remarks: "Approve Mfg SO1" } });
    assert.equal(so1App.status, 200);
    assert.equal(so1App.data.current_department, "ENG");
    assert.equal(so1App.data.workflow_stage, "ENG_DRAWING_APPROVAL");
    assert.equal(so1App.data.drawing_approved, false);

    const so2Res = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Reserve PPC Plant 2",
        business_segment: "Solar PPC",
        business_type: "LOCAL",
        order_type: "Manufacturing",
        order_currency: "INR",
        basic_value: 125000,
        customer_po_no: "CPO-MFG-002",
        items: [{ inventory_item_id: fgInv.data.id, item_code: fgInv.data.item_code, description: fgInv.data.name, qty: 1, unit: "Nos", unit_rate: 125000 }],
      },
    });
    assert.equal(so2Res.status, 200);
    const so2 = so2Res.data;
    await reqJson(`/orders/${so2.id}/submit`, { method: "POST", token: adminToken, body: {} });
    const so2App = await reqJson(`/orders/${so2.id}/approve`, { method: "POST", token: adminToken, body: {} });
    assert.equal(so2App.status, 200);
    assert.equal(so2App.data.current_department, "ENG");

    // Before drawing approval: appears in ENG dashboard, NOT in STR or PRD dashboards
    const engWfBefore = await reqJson("/workflow/dashboard?dept=ENG", { token: engToken });
    const strWfBefore = await reqJson("/workflow/dashboard?dept=STR", { token: strToken });
    const prdWfBefore = await reqJson("/workflow/dashboard?dept=PRD", { token: prdToken });
    const engMainBefore = await reqJson("/dashboard", { token: engToken });
    const strMainBefore = await reqJson("/dashboard", { token: strToken });
    const prdMainBefore = await reqJson("/dashboard", { token: prdToken });

    assert.ok(engWfBefore.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must appear in ENG workflow dashboard after PO confirmation");
    assert.ok(engMainBefore.data.recent_orders.some((o) => o.order_no === so1.order_no), "SO1 must appear in ENG main dashboard");
    assert.ok(!strWfBefore.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must NOT appear in STR workflow dashboard before drawing approval");
    assert.ok(!prdWfBefore.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must NOT appear in PRD workflow dashboard before drawing approval");
    assert.ok(!strMainBefore.data.recent_orders.some((o) => o.order_no === so1.order_no), "SO1 must NOT appear in STR main dashboard before drawing approval");
    assert.ok(!prdMainBefore.data.recent_orders.some((o) => o.order_no === so1.order_no), "SO1 must NOT appear in PRD main dashboard before drawing approval");

    // Upload, submit, and approve drawing for SO1 -> automatically moves SO1 to Stores & Production
    const dwgFd = new FormData();
    dwgFd.append("title", "GA Panel Drawing 500kW");
    dwgFd.append("drawing_type", "GA");
    dwgFd.append("order_id", String(so1.id));
    dwgFd.append("customer_id", String(customerId));
    dwgFd.append("file", new Blob([Buffer.from("%PDF-1.4\n%GA Drawing\n")], { type: "application/pdf" }), "ga_500kw.pdf");
    const dwgCreateRes = await fetch(`${baseUrl}/drawings`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: dwgFd,
    });
    assert.equal(dwgCreateRes.status, 200);
    const dwg = await dwgCreateRes.json();

    const dwgSub = await reqJson(`/drawings/${dwg.id}/submit`, { method: "POST", token: adminToken, body: { remarks: "Submitted for approval" } });
    assert.equal(dwgSub.status, 200);

    const dwgApprove = await reqJson(`/drawings/${dwg.id}/approve`, { method: "POST", token: adminToken, body: { remarks: "Internal check passed" } });
    assert.equal(dwgApprove.status, 200);
    assert.equal(dwgApprove.data.status, "INTERNAL_APPROVED");
    assert.equal(dwgApprove.data.workflow_transition?.advanced, false, "Internal approve must NOT move SO out of Drawings before client approval");

    // Still in ENG and NOT yet in PRD/STR after internal approve & send-to-customer
    const dwgSend = await reqJson(`/drawings/${dwg.id}/send-customer`, { method: "POST", token: adminToken, body: { remarks: "Sent to client for approval" } });
    assert.equal(dwgSend.status, 200);
    assert.equal(dwgSend.data.status, "SENT_TO_CUSTOMER");
    const engBeforeClient = await reqJson("/workflow/dashboard?dept=ENG", { token: engToken });
    const prdBeforeClient = await reqJson("/workflow/dashboard?dept=PRD", { token: prdToken });
    assert.ok(engBeforeClient.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must stay in Drawings/ENG while awaiting client approval");
    assert.ok(!prdBeforeClient.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must NOT move to Production before client approval");

    // Client approves drawing -> automatically removes SO1 from Drawings/ENG and moves to Production & Store
    const dwgClientApp = await reqJson(`/drawings/${dwg.id}/record-decision`, {
      method: "POST",
      token: adminToken,
      body: { decision: "APPROVED", remarks: "Client approved GA drawing for manufacturing" },
    });
    assert.equal(dwgClientApp.status, 200);
    assert.equal(dwgClientApp.data.status, "CUSTOMER_APPROVED");
    assert.equal(dwgClientApp.data.workflow_transition?.advanced, true);
    assert.equal(dwgClientApp.data.workflow_transition?.order?.order_no, so1.order_no);
    assert.equal(dwgClientApp.data.workflow_transition?.order?.workflow_stage, "MFG_RAW_MATERIAL_CHECK");

    // Also confirm client drawing approval for SO2 via workflow drawing release endpoint (ENG user)
    const so2DwgRel = await reqJson(`/workflow/orders/${so2.id}/approve-drawings`, {
      method: "POST",
      token: engToken,
      body: { remarks: "Client drawing approval confirmed for SO2" },
    });
    assert.equal(so2DwgRel.status, 200);
    assert.equal(so2DwgRel.data.advanced, true);

    // Also verify ENG_DRAW doc approval does NOT advance before client approval, whereas DRAW_APPR (Client Drawing Approval) DOES move SO3 to Production & Store
    const so3Res = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Doc-Approval Mfg Plant 3",
        business_segment: "Solar PPC",
        business_type: "LOCAL",
        order_type: "Manufacturing",
        order_currency: "INR",
        basic_value: 95000,
        customer_po_no: "CPO-MFG-003",
        items: [{ inventory_item_id: fgInv.data.id, item_code: fgInv.data.item_code, description: fgInv.data.name, qty: 1, unit: "Nos", unit_rate: 95000 }],
      },
    });
    assert.equal(so3Res.status, 200);
    const so3 = so3Res.data;
    await reqJson(`/orders/${so3.id}/submit`, { method: "POST", token: adminToken, body: {} });
    const so3App = await reqJson(`/orders/${so3.id}/approve`, { method: "POST", token: adminToken, body: {} });
    assert.equal(so3App.status, 200);
    assert.equal(so3App.data.workflow_stage, "ENG_DRAWING_APPROVAL");

    const engDocFd = new FormData();
    engDocFd.append("order_id", String(so3.id));
    engDocFd.append("category_code", "ENG_DRAW");
    engDocFd.append("title", "SO3 Internal GA Drawing");
    engDocFd.append("file", new Blob([Buffer.from("%PDF-1.4\n%SO3 GA\n")], { type: "application/pdf" }), "so3_ga.pdf");
    const engDocCreate = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: engDocFd,
    });
    assert.equal(engDocCreate.status, 200);
    const engDoc = await engDocCreate.json();
    await reqJson(`/documents/${engDoc.id}/submit`, { method: "POST", token: adminToken, body: {} });
    const engDocApp = await reqJson(`/documents/${engDoc.id}/approve`, { method: "POST", token: adminToken, body: { remarks: "Internal ENG doc checked" } });
    assert.equal(engDocApp.status, 200);
    assert.equal(engDocApp.data.workflow_transition, null, "Internal ENG_DRAW doc must not advance SO before client approval");

    const apprDocFd = new FormData();
    apprDocFd.append("order_id", String(so3.id));
    apprDocFd.append("category_code", "DRAW_APPR");
    apprDocFd.append("title", "SO3 Client Signed Drawing Approval");
    apprDocFd.append("file", new Blob([Buffer.from("%PDF-1.4\n%SO3 Client Approval\n")], { type: "application/pdf" }), "so3_client_appr.pdf");
    const apprDocCreate = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: apprDocFd,
    });
    assert.equal(apprDocCreate.status, 200);
    const apprDoc = await apprDocCreate.json();
    await reqJson(`/documents/${apprDoc.id}/submit`, { method: "POST", token: adminToken, body: {} });
    const apprDocApp = await reqJson(`/documents/${apprDoc.id}/approve`, { method: "POST", token: adminToken, body: { remarks: "Client approval letter verified" } });
    assert.equal(apprDocApp.status, 200);
    assert.equal(apprDocApp.data.workflow_transition?.advanced, true);
    assert.equal(apprDocApp.data.workflow_transition?.order?.workflow_stage, "MFG_RAW_MATERIAL_CHECK");

    // After client drawing approval: removed from ENG pending queue, automatically visible in BOTH STR & PRD dashboards
    const engWfAfter = await reqJson("/workflow/dashboard?dept=ENG", { token: engToken });
    const strWfAfter = await reqJson("/workflow/dashboard?dept=STR", { token: strToken });
    const prdWfAfter = await reqJson("/workflow/dashboard?dept=PRD", { token: prdToken });
    const strMainAfter = await reqJson("/dashboard", { token: strToken });
    const prdMainAfter = await reqJson("/dashboard", { token: prdToken });

    assert.ok(!engWfAfter.data.orders.some((o) => o.order_no === so1.order_no), "SO1 should leave ENG pending queue after client drawing approval");
    assert.ok(!engWfAfter.data.orders.some((o) => o.order_no === so2.order_no), "SO2 should leave ENG pending queue after client drawing approval");
    assert.ok(!engWfAfter.data.orders.some((o) => o.order_no === so3.order_no), "SO3 should leave ENG pending queue after DRAW_APPR client approval");
    assert.ok(strWfAfter.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must automatically appear in Stores workflow dashboard");
    assert.ok(prdWfAfter.data.orders.some((o) => o.order_no === so1.order_no), "SO1 must automatically appear in Production workflow dashboard");
    assert.ok(strWfAfter.data.orders.some((o) => o.order_no === so2.order_no), "SO2 must automatically appear in Stores workflow dashboard");
    assert.ok(prdWfAfter.data.orders.some((o) => o.order_no === so2.order_no), "SO2 must automatically appear in Production workflow dashboard");
    assert.ok(strWfAfter.data.orders.some((o) => o.order_no === so3.order_no), "SO3 must automatically appear in Stores workflow dashboard after DRAW_APPR client approval");
    assert.ok(prdWfAfter.data.orders.some((o) => o.order_no === so3.order_no), "SO3 must automatically appear in Production workflow dashboard after DRAW_APPR client approval");
    assert.ok(strMainAfter.data.recent_orders.some((o) => o.order_no === so1.order_no), "SO1 must appear in Stores main dashboard");
    assert.ok(prdMainAfter.data.recent_orders.some((o) => o.order_no === so1.order_no), "SO1 must appear in Production main dashboard");

    // Create BOM requiring 2 x RM-INV-100 per FG cabinet
    const bomRes = await reqJson("/boms", {
      method: "POST",
      token: adminToken,
      body: {
        product_name: fgInv.data.name,
        panel_type: "Outdoor IP65",
        items: [{ inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, qty_per_unit: 2, unit: "Nos" }],
      },
    });
    assert.equal(bomRes.status, 201);

    // Create Work Order for SO1 (planned_qty = 2 -> requires 4 RM-INV-100, physical stock = 1, shortage = 3)
    const woRes = await reqJson("/manufacturing/work-orders", {
      method: "POST",
      token: adminToken,
      body: {
        order_id: so1.id,
        bom_id: bomRes.data.id,
        product_name: fgInv.data.name,
        product_model: "PPC-500-OUT",
        planned_qty: 2,
      },
    });
    assert.equal(woRes.status, 201);
    const wo1 = woRes.data.work_order;
    assert.equal(wo1.raw_material_check.total_required, 4);
    assert.equal(wo1.raw_material_check.total_shortage, 3);

    // Generate Shortage PR against WO1
    const prRes = await reqJson(`/manufacturing/work-orders/${wo1.id}/shortage-pr`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Procure 3 MPPT Controller Cards" },
    });
    assert.equal(prRes.status, 201);
    const pr = prRes.data.pr;
    assert.equal(pr.order_id, so1.id);
    assert.equal(pr.work_order_id, wo1.id);
    assert.equal(pr.total_shortage, 3);

    // Create 1 PO purchasing 5 RM-INV-100 and split allocation across SO1 (3 units) + SO2 (2 units)
    const poRes = await reqJson("/purchase-orders", {
      method: "POST",
      token: adminToken,
      body: {
        vendor_id: vendorId,
        order_id: so1.id,
        work_order_id: wo1.id,
        pr_id: pr.id,
        po_date: new Date().toISOString().slice(0, 10),
        expected_delivery_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        items: [{ inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, qty: 5, unit: "Nos", unit_rate: 12000 }],
      },
    });
    assert.equal(poRes.status, 201);
    const po1 = poRes.data;

    const allocSync = await reqJson(`/purchase-orders/${po1.id}/so-allocations`, {
      method: "POST",
      token: adminToken,
      body: {
        allocations: [
          { order_id: so1.id, work_order_id: wo1.id, pr_id: pr.id, inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, required_qty: 4, allocated_qty: 3, unit_rate: 12000 },
          { order_id: so2.id, inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, required_qty: 2, allocated_qty: 2, unit_rate: 12000 },
        ],
      },
    });
    assert.equal(allocSync.status, 200);
    assert.equal(allocSync.data.allocations.length, 2);

    // Post Partial GRN #1 (3 accepted) -> stock should go 1 + 3 = 4 (NO duplication!)
    const grn1 = await reqJson(`/workflow/purchase-orders/${po1.id}/grn`, {
      method: "POST",
      token: adminToken,
      body: {
        receipt_date: new Date().toISOString().slice(0, 10),
        challan_no: "DC-ABB-01",
        items: [{ po_item_index: 0, inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, received_qty: 3, accepted_qty: 3, rejected_qty: 0 }],
      },
    });
    assert.equal(grn1.status, 200);
    const rmAfterGrn1 = store.db.inventoryItems.find((i) => i.id === rmInv.data.id);
    assert.equal(rmAfterGrn1.current_stock, 4);

    // Post Partial GRN #2 (2 accepted) -> stock should go 4 + 2 = 6, PO becomes RECEIVED
    const grn2 = await reqJson(`/workflow/purchase-orders/${po1.id}/grn`, {
      method: "POST",
      token: adminToken,
      body: {
        receipt_date: new Date().toISOString().slice(0, 10),
        challan_no: "DC-ABB-02",
        items: [{ po_item_index: 0, inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, received_qty: 2, accepted_qty: 2, rejected_qty: 0 }],
      },
    });
    assert.equal(grn2.status, 200);
    const rmAfterGrn2 = store.db.inventoryItems.find((i) => i.id === rmInv.data.id);
    assert.equal(rmAfterGrn2.current_stock, 6);

    const poTrack = await reqJson(`/po-tracking?order_id=${so1.id}`, { token: adminToken });
    assert.equal(poTrack.status, 200);
    assert.ok(poTrack.data.items.some((r) => r.so_no === so1.order_no && r.po_no === po1.po_no));

    // Register Material Serials & Verify Duplicate Serial Blocking
    const matSerReg = await reqJson("/serials/material", {
      method: "POST",
      token: adminToken,
      body: {
        items: [
          { material_serial_number: "MPPT-SER-1001", material_code: rmInv.data.item_code, material_description: rmInv.data.name, inventory_item_id: rmInv.data.id, manufacturer: "ABB", batch_number: "ABB-B26", po_id: po1.id, po_no: po1.po_no, grn_no: grn1.data.grn.grn_no },
          { material_serial_number: "MPPT-SER-1002", material_code: rmInv.data.item_code, material_description: rmInv.data.name, inventory_item_id: rmInv.data.id, manufacturer: "ABB", batch_number: "ABB-B26", po_id: po1.id, po_no: po1.po_no, grn_no: grn1.data.grn.grn_no },
          { material_serial_number: "MPPT-SER-1003", material_code: rmInv.data.item_code, material_description: rmInv.data.name, inventory_item_id: rmInv.data.id, manufacturer: "ABB", batch_number: "ABB-B26", po_id: po1.id, po_no: po1.po_no, grn_no: grn1.data.grn.grn_no },
          { material_serial_number: "MPPT-SER-1004", material_code: rmInv.data.item_code, material_description: rmInv.data.name, inventory_item_id: rmInv.data.id, manufacturer: "ABB", batch_number: "ABB-B26", po_id: po1.id, po_no: po1.po_no, grn_no: grn1.data.grn.grn_no },
        ],
      },
    });
    assert.equal(matSerReg.status, 201);
    assert.equal(matSerReg.data.items.length, 4);

    const dupMatSer = await reqJson("/serials/material", {
      method: "POST",
      token: adminToken,
      body: { material_serial_number: "MPPT-SER-1001", material_description: rmInv.data.name },
    });
    assert.ok(dupMatSer.status === 400 || dupMatSer.status === 409);

    // Issue 5 RM to WO1 (stock 6 -> 1), Return 1 unused (stock 1 -> 2), Scrap 1 damaged (stock stays 2, usable not inflated!)
    const issRes = await reqJson(`/manufacturing/work-orders/${wo1.id}/material-issue`, {
      method: "POST",
      token: adminToken,
      body: { items: [{ inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, qty: 5 }] },
    });
    assert.equal(issRes.status, 201);
    assert.equal(store.db.inventoryItems.find((i) => i.id === rmInv.data.id).current_stock, 1);

    const retRes = await reqJson(`/manufacturing/work-orders/${wo1.id}/material-return`, {
      method: "POST",
      token: adminToken,
      body: { items: [{ inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, qty: 1 }], remarks: "Unused spare returned" },
    });
    assert.equal(retRes.status, 201);
    assert.equal(store.db.inventoryItems.find((i) => i.id === rmInv.data.id).current_stock, 2);

    const scrapRes = await reqJson(`/manufacturing/work-orders/${wo1.id}/material-scrap`, {
      method: "POST",
      token: adminToken,
      body: { items: [{ inventory_item_id: rmInv.data.id, item_code: rmInv.data.item_code, description: rmInv.data.name, qty: 1 }], reason: "Solder burn damage" },
    });
    assert.equal(scrapRes.status, 201);
    assert.equal(store.db.inventoryItems.find((i) => i.id === rmInv.data.id).current_stock, 2);

    // Production Batch Recording (Batch 1: qty=2)
    const batchRes = await reqJson(`/manufacturing/work-orders/${wo1.id}/batches`, {
      method: "POST",
      token: adminToken,
      body: { completed_qty: 2, remarks: "Assembly and wiring complete" },
    });
    assert.equal(batchRes.status, 201);
    const batch1 = batchRes.data.batch;

    // QA Gate Enforcement: Cannot transfer batch BEFORE QA approval
    const blockedFg = await reqJson(`/manufacturing/work-orders/${wo1.id}/fg-receipt`, {
      method: "POST",
      token: adminToken,
      body: { batch_id: batch1.id, accepted_qty: 2 },
    });
    assert.equal(blockedFg.status, 400);

    // QA Rejection keeps batch blocked
    const qaRej = await reqJson(`/manufacturing/work-orders/${wo1.id}/quality-inspections`, {
      method: "POST",
      token: adminToken,
      body: { batch_id: batch1.id, status: "REJECTED", approve: false, inspected_qty: 2, passed_qty: 0, rejected_qty: 2, remarks: "Tighten busbar torque" },
    });
    assert.equal(qaRej.status, 201);
    const stillBlockedFg = await reqJson(`/manufacturing/work-orders/${wo1.id}/fg-receipt`, {
      method: "POST",
      token: adminToken,
      body: { batch_id: batch1.id, accepted_qty: 2 },
    });
    assert.equal(stillBlockedFg.status, 400);

    // QA Approval unlocks FG Transfer
    const qaApp = await reqJson(`/manufacturing/work-orders/${wo1.id}/quality-inspections`, {
      method: "POST",
      token: adminToken,
      body: { batch_id: batch1.id, status: "APPROVED", approve: true, inspected_qty: 2, passed_qty: 2, rejected_qty: 0, checklist: [{ check: "Hi-Pot & Burn-In", pass: true }] },
    });
    assert.equal(qaApp.status, 201);

    // Mint 2 custom FG Serials + Reject Duplicate FG Serial
    const fgMint = await reqJson("/serials/product", {
      method: "POST",
      token: adminToken,
      body: { work_order_id: wo1.id, order_id: so1.id, serial_numbers: ["PPC-FG-26-0001", "PPC-FG-26-0002"] },
    });
    assert.equal(fgMint.status, 201);
    const [fgSer1, fgSer2] = fgMint.data.serials;

    const dupFgMint = await reqJson("/serials/product", {
      method: "POST",
      token: adminToken,
      body: { work_order_id: wo1.id, order_id: so1.id, serial_numbers: ["PPC-FG-26-0001"] },
    });
    assert.ok(dupFgMint.status === 400 || dupFgMint.status === 409);

    // Allocate unique material serials to FG-0001; block double-allocation of same unique SERIAL
    const alloc1 = await reqJson("/serials/allocate", {
      method: "POST",
      token: adminToken,
      body: { product_serial_id: fgSer1.id, material_serial_id: matSerReg.data.items[0].id, quantity_used: 1 },
    });
    assert.equal(alloc1.status, 201);

    const dupAlloc = await reqJson("/serials/allocate", {
      method: "POST",
      token: adminToken,
      body: { product_serial_id: fgSer2.id, material_serial_id: matSerReg.data.items[0].id, quantity_used: 1 },
    });
    assert.ok(dupAlloc.status === 400 || dupAlloc.status === 409);

    const alloc2 = await reqJson("/serials/allocate", {
      method: "POST",
      token: adminToken,
      body: { product_serial_id: fgSer2.id, material_serial_id: matSerReg.data.items[1].id, quantity_used: 1 },
    });
    assert.equal(alloc2.status, 201);

    // FG Receipt Transfer -> moves FG stock 0 -> 2 and marks serials IN_FG_STOCK
    const fgrRes = await reqJson(`/manufacturing/work-orders/${wo1.id}/fg-receipt`, {
      method: "POST",
      token: adminToken,
      body: { batch_id: batch1.id, accepted_qty: 2, serial_numbers: ["PPC-FG-26-0001", "PPC-FG-26-0002"] },
    });
    assert.equal(fgrRes.status, 201);
    assert.equal(store.db.inventoryItems.find((i) => i.id === fgInv.data.id).current_stock, 2);

    // Accounts Invoice (required before dispatch)
    const invRes = await reqJson(`/workflow/orders/${so1.id}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 250000, tax_amount: 45000, workflow_status: "GENERATED" },
    });
    assert.equal(invRes.status, 200);
    const inv1 = invRes.data.invoice;

    // Dispatch with Packing List packages & FG serials -> auto-creates Packing List + Warranty Certificate
    const dispRes = await reqJson(`/workflow/orders/${so1.id}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: {
        transporter: "BlueDart Surface",
        vehicle_no: "UP16AB9999",
        lr_no: "LR-8821",
        total_packages: 2,
        net_weight_kg: 320,
        gross_weight_kg: 365,
        serial_nos: ["PPC-FG-26-0001", "PPC-FG-26-0002"],
        items: [{ inventory_item_id: fgInv.data.id, item_code: fgInv.data.item_code, description: fgInv.data.name, qty: 2 }],
      },
    });
    assert.equal(dispRes.status, 200);
    const dn1 = dispRes.data.dispatch_note;
    assert.ok(dn1.packing_list_id, "Dispatch should auto-generate Packing List");
    assert.ok(dn1.warranty_cert_id, "Dispatch should auto-generate Warranty Certificate");
    assert.equal(store.db.inventoryItems.find((i) => i.id === fgInv.data.id).current_stock, 0);

    // Packing List PDF & Warranty PDF return valid %PDF
    const plPdf = await reqJson(`/packing-lists/${dn1.packing_list_id}/pdf`, { token: adminToken, rawBuffer: true });
    assert.equal(plPdf.status, 200);
    assert.equal(plPdf.buffer.subarray(0, 4).toString("utf8"), "%PDF");

    const wcPdf = await reqJson(`/warranty-certificates/${dn1.warranty_cert_id}/pdf`, { token: adminToken, rawBuffer: true });
    assert.equal(wcPdf.status, 200);
    assert.equal(wcPdf.buffer.subarray(0, 4).toString("utf8"), "%PDF");

    // Duplicate Warranty Certificate blocked without create_revision
    const dupWc = await reqJson("/warranty-certificates", {
      method: "POST",
      token: adminToken,
      body: { order_id: so1.id, product_serial_no: "PPC-FG-26-0001" },
    });
    assert.equal(dupWc.status, 409);

    // Revision without mandatory reason blocked (400), with reason succeeds (201)
    const revFail = await reqJson(`/warranty-certificates/${dn1.warranty_cert_id}/revise`, {
      method: "POST",
      token: adminToken,
      body: { start_policy: "COMMISSIONING" },
    });
    assert.equal(revFail.status, 400);

    const revOk = await reqJson(`/warranty-certificates/${dn1.warranty_cert_id}/revise`, {
      method: "POST",
      token: adminToken,
      body: { start_policy: "COMMISSIONING", warranty_period_months: 36, revision_reason: "Extended SLA approved by MD" },
    });
    assert.equal(revOk.status, 201);
    assert.equal(revOk.data.revision_no, 1);

    // Bidirectional Traceability Search (forward from FG Serial, reverse from Material Serial, SO#, Invoice#)
    const traceFwd = await reqJson("/trace/search?q=PPC-FG-26-0001", { token: adminToken });
    assert.equal(traceFwd.status, 200);
    assert.equal(traceFwd.data.product_serial_results.length, 1);
    assert.ok(traceFwd.data.product_serial_results[0].component_allocations.some((m) => m.material_serial_number === "MPPT-SER-1001"));

    const traceRev = await reqJson("/trace/search?q=MPPT-SER-1001", { token: adminToken });
    assert.equal(traceRev.status, 200);
    assert.equal(traceRev.data.material_serial_results.length, 1);
    assert.ok(traceRev.data.material_serial_results[0].finished_products.some((p) => p.product_serial?.serial_no === "PPC-FG-26-0001"));

    const traceInv = await reqJson(`/trace/search?invoice_no=${encodeURIComponent(inv1.invoice_no)}`, { token: adminToken });
    assert.equal(traceInv.status, 200);
    assert.ok(traceInv.data.product_serial_results.length >= 1);

    // ---------------------------------------------------------
    // 3. INTERNAL TASK MANAGER: 7-STAGE WORKFLOW
    // ---------------------------------------------------------
    // Create unassigned task -> CREATED
    const taskCreate = await reqJson("/tasks", {
      method: "POST",
      token: adminToken,
      body: {
        title: "Verify Earthing & FAT Checklist for SolarGrid",
        description: "Complete FAT checklist and upload signed protocol",
        category: "Quality",
        priority: "HIGH",
        order_id: so1.id,
        due_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
        checklist: [{ text: "Hi-Pot pass sheet" }, { text: "Customer witness signoff" }],
      },
    });
    assert.equal(taskCreate.status, 201);
    const task = taskCreate.data;
    assert.equal(task.status, "CREATED");

    // Stage 2: Assign to Admin / Production department -> ASSIGNED
    const taskAssign = await reqJson(`/tasks/${task.id}/assign`, {
      method: "POST",
      token: adminToken,
      body: { assigned_to_user_id: login.data.user.id, notes: "Assigning to QA/Eng lead" },
    });
    assert.equal(taskAssign.status, 200);
    assert.equal(taskAssign.data.status, "ASSIGNED");

    // Progress blocked before Acceptance
    const progEarly = await reqJson(`/tasks/${task.id}/progress`, {
      method: "POST",
      token: adminToken,
      body: { progress_pct: 25 },
    });
    assert.equal(progEarly.status, 400);

    // Stage 3: Accept & confirm deadline -> ACCEPTED
    const confirmedDeadline = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
    const taskAccept = await reqJson(`/tasks/${task.id}/accept`, {
      method: "POST",
      token: adminToken,
      body: { confirmed_deadline: confirmedDeadline, notes: "Accepted timeline" },
    });
    assert.equal(taskAccept.status, 200);
    assert.equal(taskAccept.data.status, "ACCEPTED");
    assert.equal(taskAccept.data.confirmed_deadline, confirmedDeadline);

    // Stage 4: Progress update -> IN_PROGRESS
    const taskProg = await reqJson(`/tasks/${task.id}/progress`, {
      method: "POST",
      token: adminToken,
      body: {
        progress_pct: 60,
        progress_note: "Hi-Pot sheet done",
        checklist: taskAccept.data.checklist.map((c, idx) => ({ ...c, done: idx === 0 })),
      },
    });
    assert.equal(taskProg.status, 200);
    assert.equal(taskProg.data.status, "IN_PROGRESS");
    assert.equal(taskProg.data.progress_pct, 60);

    // Upload Evidence file (multipart FormData)
    const evForm = new FormData();
    evForm.append("note", "Signed FAT Report PDF");
    evForm.append("files", new Blob([Buffer.from("%PDF-1.4\n%Mock FAT Evidence\n")], { type: "application/pdf" }), "FAT_Protocol.pdf");
    const evRes = await fetch(`${baseUrl}/tasks/${task.id}/evidence`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: evForm,
    });
    assert.equal(evRes.status, 201);
    const evJson = await evRes.json();
    assert.equal(evJson.added.length, 1);

    // Stage 5: Submit for Review -> UNDER_REVIEW
    const taskSub = await reqJson(`/tasks/${task.id}/submit-review`, {
      method: "POST",
      token: adminToken,
      body: { completion_summary: "All tests completed and FAT protocol attached", evidence_summary: "FAT_Protocol.pdf uploaded" },
    });
    assert.equal(taskSub.status, 200);
    assert.equal(taskSub.data.status, "UNDER_REVIEW");

    // Stage 6 (Alternative): Return for Correction (requires mandatory reason)
    const taskRetFail = await reqJson(`/tasks/${task.id}/return-for-correction`, {
      method: "POST",
      token: adminToken,
      body: {},
    });
    assert.equal(taskRetFail.status, 400);

    const taskRetOk = await reqJson(`/tasks/${task.id}/return-for-correction`, {
      method: "POST",
      token: adminToken,
      body: { reason: "Please also attach customer witness photo" },
    });
    assert.equal(taskRetOk.status, 200);
    assert.equal(taskRetOk.data.status, "RETURNED_FOR_CORRECTION");

    // Re-submit for review -> UNDER_REVIEW -> Approve -> COMPLETED
    await reqJson(`/tasks/${task.id}/submit-review`, {
      method: "POST",
      token: adminToken,
      body: { completion_summary: "Witness signoff verified and uploaded" },
    });

    const taskApprove = await reqJson(`/tasks/${task.id}/approve`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Approved & closed" },
    });
    assert.equal(taskApprove.status, 200);
    assert.equal(taskApprove.data.status, "COMPLETED");
    assert.ok(taskApprove.data.completion_date);
    assert.ok(taskApprove.data.approved_by_name);

    // Task Recycle Bin Preview & Soft Delete Check
    const taskPrev = await reqJson(`/recycle/preview/internal_task/${task.id}`, { token: adminToken });
    assert.equal(taskPrev.status, 200);
    assert.equal(taskPrev.data.label, task.task_no);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
