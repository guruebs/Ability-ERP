"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

const { loadMigrationFiles } = require("./db/migrator");

test("SQL Server 2022 migration 004 loads cleanly and includes Trading/AMC workflow tables", () => {
  const migrations = loadMigrationFiles();
  const m004 = migrations.find((m) => m.version === "004");
  assert.ok(m004, "Expected migration 004_order_workflow_automation.sql");
  for (const needle of [
    "workflow_type",
    "workflow_stage",
    "order_stock_reservations",
    "order_workflow_history",
    "order_supporting_documents",
    "amc_contracts",
    "amc_service_visits",
    "amc_billing_schedules",
    "dbo\\.grns",
    "dispatch_notes",
    "dbo\\.notifications",
  ]) {
    assert.match(m004.sqlText, new RegExp(needle, "i"), `Migration 004 missing ${needle}`);
  }
});

test("End-to-end Trading & AMC Order Workflow Automation (scenarios 1-12)", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ability_wf_e2e_"));
  process.env.ERP_STORAGE_ROOT = tmpRoot;
  process.env.DB_DIALECT = "json";
  process.env.JWT_SECRET = "test-secret-workflow-2026";

  for (const modPath of [
    "./store",
    "./security",
    "./workflowEngine",
    "./routes/auth",
    "./routes/core",
    "./routes/crm",
    "./routes/procurement",
    "./routes/operations",
    "./routes/finance_hr",
    "./routes/workflow",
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

  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", authRouter);
  app.use("/api", coreRouter);
  app.use("/api", crmRouter);
  app.use("/api", procurementRouter);
  app.use("/api", operationsRouter);
  app.use("/api", financeHrRouter);
  app.use("/api", workflowRouter);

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
    return { status: res.status, data: json };
  };

  try {
    const login = await reqJson("/auth/login", {
      method: "POST",
      body: { username: "admin", password: process.env.ERP_INITIAL_ADMIN_PASSWORD || "Ability@2026" },
    });
    assert.equal(login.status, 200);
    const adminToken = login.data.token;

    // Customer & Vendor
    const custRes = await reqJson("/customers", {
      method: "POST",
      token: adminToken,
      body: { name: "Apex Automation Industries", city: "Bengaluru", state: "Karnataka", country: "India" },
    });
    assert.equal(custRes.status, 200);
    const customerId = custRes.data.id;

    const vendRes = await reqJson("/vendors", {
      method: "POST",
      token: adminToken,
      body: { vendor_code: "V-TEST-01", name: "Schneider Electric India", city: "Pune", state: "Maharashtra" },
    });
    assert.equal(vendRes.status, 201);
    const vendorId = vendRes.data.id;

    // Seed two inventory items
    const itemARes = await reqJson("/inventory/items", {
      method: "POST",
      token: adminToken,
      body: { item_code: "VFD-75KW-TR", name: "75kW VFD Drive", current_stock: 10, unit: "Nos", standard_cost: 42000 },
    });
    assert.equal(itemARes.status, 201);
    const itemA = itemARes.data;

    const itemBRes = await reqJson("/inventory/items", {
      method: "POST",
      token: adminToken,
      body: { item_code: "PLC-CPU-TR", name: "Safety PLC CPU", current_stock: 3, unit: "Nos", standard_cost: 65000 },
    });
    assert.equal(itemBRes.status, 201);
    const itemB = itemBRes.data;

    // 1. Draft -> Submit -> Return for Correction (requires remarks) -> Resubmit -> Approve Trading (routes to STR)
    const ord1Res = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Credit Trading Stock-Available Order",
        end_customer: "Bosch Bengaluru",
        business_segment: "VFD Panels",
        business_type: "LOCAL",
        order_type: "Trading",
        order_currency: "INR",
        basic_value: 210000,
        requires_advance_payment: false,
        customer_po_no: "PO-TR-001",
        items: [{ inventory_item_id: itemA.id, item_code: itemA.item_code, description: itemA.name, qty: 4, unit: "Nos", unit_rate: 52500 }],
      },
    });
    assert.equal(ord1Res.status, 200);
    const ord1Id = ord1Res.data.id;
    assert.equal(ord1Res.data.workflow_type, "TRADING");

    const sub1 = await reqJson(`/orders/${ord1Id}/submit`, { method: "POST", token: adminToken, body: { remarks: "Ready for review" } });
    assert.equal(sub1.status, 200);
    assert.equal(sub1.data.status, "SUBMITTED");

    const retFail = await reqJson(`/orders/${ord1Id}/return-for-correction`, { method: "POST", token: adminToken, body: {} });
    assert.equal(retFail.status, 400);

    const retOk = await reqJson(`/orders/${ord1Id}/return-for-correction`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Please add site contact details" },
    });
    assert.equal(retOk.status, 200);
    assert.equal(retOk.data.workflow_stage, "RETURNED_FOR_CORRECTION");

    await reqJson(`/orders/${ord1Id}/submit`, { method: "POST", token: adminToken, body: { remarks: "Corrected and resubmitted" } });
    const app1 = await reqJson(`/orders/${ord1Id}/approve`, { method: "POST", token: adminToken, body: { remarks: "Approved by Sales Head" } });
    assert.equal(app1.status, 200);
    assert.equal(app1.data.current_department, "STR");
    assert.equal(app1.data.workflow_stage, "STORE_STOCK_CHECK");

    // Newly approved Trading order must appear immediately in both Store (STR) and Dispatch (DSP) queues
    const strDash1 = await reqJson("/workflow/dashboard?dept=STR", { token: adminToken });
    const dspDash1 = await reqJson("/workflow/dashboard?dept=DSP", { token: adminToken });
    assert.ok(strDash1.data.orders.some((o) => o.id === ord1Id), "Approved Trading SO must appear in Store dashboard");
    const dspCardBefore = dspDash1.data.orders.find((o) => o.id === ord1Id);
    assert.ok(dspCardBefore, "Approved Trading SO must appear in Dispatch pipeline");
    assert.equal(dspCardBefore.dispatch_queue_group, "UPCOMING");

    // 2. Full stock available -> Reserve -> Store Issues to Dispatch -> Dispatch Confirms Packing -> Accounts Invoicing -> Credit Dispatch
    const res1 = await reqJson(`/workflow/orders/${ord1Id}/reserve-stock`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Reserved 4 drives from Store" },
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.data.stock_status.all_covered, true);
    assert.equal(res1.data.stock_status.total_shortage, 0);

    // Accounts cannot invoice before Store issues to Dispatch & Dispatch confirms packing ready
    const invEarlyFail = await reqJson(`/workflow/orders/${ord1Id}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 210000, tax_amount: 37800, workflow_status: "APPROVED" },
    });
    assert.equal(invEarlyFail.status, 400);

    const issued1 = await reqJson(`/workflow/orders/${ord1Id}/issue-to-dispatch`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Material issued from Store to Dispatch" },
    });
    assert.equal(issued1.status, 200);
    assert.equal(issued1.data.workflow.current_department, "DSP");
    assert.equal(issued1.data.workflow.workflow_stage, "DISPATCH_PACKING");
    assert.equal(issued1.data.workflow.material_issued_to_dispatch, true);
    assert.equal(issued1.data.workflow.packing_confirmed, false);
    const dspDashIssued = await reqJson("/workflow/dashboard?dept=DSP", { token: adminToken });
    const dspCardIssued = dspDashIssued.data.orders.find((o) => o.id === ord1Id);
    assert.equal(dspCardIssued?.dispatch_queue_group, "ACTION_REQUIRED");

    // Accounts still blocked until Dispatch confirms material packed & ready
    const invBeforePackFail = await reqJson(`/workflow/orders/${ord1Id}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 210000, tax_amount: 37800, workflow_status: "APPROVED" },
    });
    assert.equal(invBeforePackFail.status, 400);

    const packed1 = await reqJson(`/workflow/orders/${ord1Id}/confirm-packing`, {
      method: "POST",
      token: adminToken,
      body: { total_packages: 2, net_weight_kg: 18, gross_weight_kg: 21, remarks: "Wooden box packed & sealed" },
    });
    assert.equal(packed1.status, 200);
    assert.equal(packed1.data.workflow.current_department, "ACC");
    assert.equal(packed1.data.workflow.workflow_stage, "ACCOUNTS_INVOICING");
    assert.equal(packed1.data.workflow.packing_confirmed, true);

    const ver1 = await reqJson(`/workflow/orders/${ord1Id}/verify-commercials`, {
      method: "POST",
      token: adminToken,
      body: { commercial_verified: true, remarks: "GST & Credit 30d verified" },
    });
    assert.equal(ver1.status, 200);

    const inv1 = await reqJson(`/workflow/orders/${ord1Id}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 210000, tax_amount: 37800, workflow_status: "APPROVED", remarks: "Tax invoice approved" },
    });
    assert.equal(inv1.status, 200);
    assert.equal(inv1.data.workflow.current_department, "DSP");
    assert.equal(inv1.data.workflow.dispatch_gate.allowed, true);

    // Dispatch full qty on Credit order WITHOUT recording any customer payment
    const dsp1 = await reqJson(`/workflow/orders/${ord1Id}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: { transporter: "BlueDart Freight", vehicle_no: "KA-01-AB-1234", challan_no: "DC-001", remarks: "Credit dispatch" },
    });
    assert.equal(dsp1.status, 200);
    assert.equal(dsp1.data.workflow.workflow_stage, "ORDER_COMPLETED");
    const ord1Get = await reqJson(`/orders/${ord1Id}`, { token: adminToken });
    assert.equal(ord1Get.data.status, "COMPLETED");
    // Inventory stock deducted from 10 to 6
    const invAObj = store.db.inventoryItems.find((i) => i.id === itemA.id);
    assert.equal(invAObj.current_stock, 6);

    // 3. Advance-payment order blocks Dispatch before payment, succeeds once paid
    const ordAdvRes = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Advance Payment Trading Order",
        business_segment: "VFD Panels",
        business_type: "LOCAL",
        order_type: "Trading",
        order_currency: "INR",
        basic_value: 100000,
        requires_advance_payment: true,
        items: [{ inventory_item_id: itemA.id, item_code: itemA.item_code, description: itemA.name, qty: 2, unit: "Nos", unit_rate: 50000 }],
      },
    });
    const ordAdvId = ordAdvRes.data.id;
    await reqJson(`/orders/${ordAdvId}/approve`, { method: "POST", token: adminToken });
    await reqJson(`/workflow/orders/${ordAdvId}/reserve-stock`, { method: "POST", token: adminToken });
    await reqJson(`/workflow/orders/${ordAdvId}/store-ready`, { method: "POST", token: adminToken });
    await reqJson(`/workflow/orders/${ordAdvId}/confirm-packing`, { method: "POST", token: adminToken, body: { remarks: "Packed" } });
    const advInv = await reqJson(`/workflow/orders/${ordAdvId}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 100000, tax_amount: 18000, workflow_status: "GENERATED" },
    });
    assert.equal(advInv.data.workflow.dispatch_gate.allowed, false);
    const blockedDsp = await reqJson(`/workflow/orders/${ordAdvId}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: { transporter: "DHL" },
    });
    assert.equal(blockedDsp.status, 400);
    assert.match(blockedDsp.data.detail, /advance/i);

    // Record full customer payment & verify dispatch succeeds
    const rcpRes = await reqJson("/accounts/receipts", {
      method: "POST",
      token: adminToken,
      body: { customer_id: customerId, invoice_id: advInv.data.invoice.id, mode: "NEFT", reference: "UTR-998877", amount: 118000 },
    });
    assert.equal(rcpRes.status, 201);
    const okAdvDsp = await reqJson(`/workflow/orders/${ordAdvId}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: { transporter: "DHL", remarks: "Advance paid in full" },
    });
    assert.equal(okAdvDsp.status, 200);
    assert.equal(okAdvDsp.data.workflow.workflow_stage, "ORDER_COMPLETED");
    // Item A stock now 6 - 2 = 4
    assert.equal(store.db.inventoryItems.find((i) => i.id === itemA.id).current_stock, 4);

    // 4 & 5. Shortage -> Concurrent double-reservation check -> PR ONLY for shortage -> Multiple POs -> Partial GRN + Rejection -> Final GRN auto-reserves & routes to ACC
    // Item B has current_stock = 3. Order 3 requests qty = 8 -> reserve 3, net shortage = 5.
    const ordShortRes = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Shortage & Multi-PO GRN Trading Order",
        business_segment: "PLC Automation",
        business_type: "LOCAL",
        order_type: "Trading",
        order_currency: "INR",
        basic_value: 520000,
        items: [{ inventory_item_id: itemB.id, item_code: itemB.item_code, description: itemB.name, qty: 8, unit: "Nos", unit_rate: 65000 }],
      },
    });
    const ordShortId = ordShortRes.data.id;
    await reqJson(`/orders/${ordShortId}/approve`, { method: "POST", token: adminToken });

    // Competing order checks stock availability: balance should drop to 0 once ordShort reserves all 3
    await reqJson(`/workflow/orders/${ordShortId}/reserve-stock`, { method: "POST", token: adminToken });
    const competingOrd = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Competing Order Double-Reserve Guard",
        business_segment: "PLC Automation",
        business_type: "LOCAL",
        order_type: "Trading",
        order_currency: "INR",
        basic_value: 65000,
        items: [{ inventory_item_id: itemB.id, item_code: itemB.item_code, description: itemB.name, qty: 2, unit: "Nos", unit_rate: 65000 }],
      },
    });
    await reqJson(`/orders/${competingOrd.data.id}/approve`, { method: "POST", token: adminToken });
    const doubleResCheck = await reqJson(`/workflow/orders/${competingOrd.data.id}/stock-check`, { token: adminToken });
    assert.equal(doubleResCheck.data.lines[0].available_balance, 0);
    const doubleResTry = await reqJson(`/workflow/orders/${competingOrd.data.id}/reserve-stock`, {
      method: "POST",
      token: adminToken,
      body: { allocations: [{ inventory_item_id: itemB.id, reserve_qty: 2 }] },
    });
    assert.equal(doubleResTry.status, 400);

    // Cancel competing order cleanly
    await reqJson(`/orders/${competingOrd.data.id}/stage`, { method: "POST", token: adminToken, body: { status: "CANCELLED", remarks: "Test competing cancel" } });

    // Generate shortage PR -> should ONLY request 5 Nos
    const prRes = await reqJson(`/workflow/orders/${ordShortId}/generate-pr`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Only 3 in stock, need 5 more" },
    });
    assert.equal(prRes.status, 200);
    assert.equal(prRes.data.pr.total_shortage, 5);
    assert.equal(prRes.data.workflow.current_department, "PUR");

    // Create two vendor POs covering the 5 shortage units (3 + 2)
    const po1Res = await reqJson("/purchase-orders", {
      method: "POST",
      token: adminToken,
      body: {
        vendor_id: vendorId,
        order_id: ordShortId,
        pr_id: prRes.data.pr.id,
        title: "PO #1 for PLC CPU",
        status: "SENT",
        items: [{ inventory_item_id: itemB.id, item_code: itemB.item_code, description: itemB.name, qty: 3, unit: "Nos", unit_price: 55000 }],
      },
    });
    assert.equal(po1Res.status, 201);

    const poStageRes = await reqJson(`/workflow/purchase-orders/${po1Res.data.id}/stage`, {
      method: "PUT",
      token: adminToken,
      body: { workflow_stage: "MATERIAL_UNDER_PROCUREMENT", remarks: "Vendor dispatched batch 1" },
    });
    assert.equal(poStageRes.status, 200);
    assert.equal(poStageRes.data.workflow_stage, "MATERIAL_UNDER_PROCUREMENT");

    // Partial GRN on PO1: received 3, accepted 2, rejected 1 (pending 1)
    const grn1 = await reqJson(`/workflow/purchase-orders/${po1Res.data.id}/grn`, {
      method: "POST",
      token: adminToken,
      body: {
        challan_no: "CH-101",
        items: [{ po_item_index: 0, ordered_qty: 3, received_qty: 3, accepted_qty: 2, rejected_qty: 1 }],
      },
    });
    assert.equal(grn1.status, 200);
    assert.equal(grn1.data.grn.items[0].pending_qty, 1);
    assert.equal(grn1.data.po.status, "PARTIAL");
    assert.equal(grn1.data.po.workflow_stage, "PARTIALLY_RECEIVED");
    // Stock incremented by accepted=2 (3 -> 5), shortage drops from 5 -> 3
    assert.equal(store.db.inventoryItems.find((i) => i.id === itemB.id).current_stock, 5);
    assert.equal(grn1.data.stock_status.total_shortage, 3);

    // Remaining GRN on PO1 (1) + PO2 (2) clears all 3 remaining shortage
    const grn1b = await reqJson(`/workflow/purchase-orders/${po1Res.data.id}/grn`, {
      method: "POST",
      token: adminToken,
      body: { challan_no: "CH-102", items: [{ po_item_index: 0, ordered_qty: 3, received_qty: 1, accepted_qty: 1, rejected_qty: 0 }] },
    });
    assert.equal(grn1b.status, 200);
    assert.equal(grn1b.data.po.status, "RECEIVED");

    const po2Res = await reqJson("/purchase-orders", {
      method: "POST",
      token: adminToken,
      body: {
        vendor_id: vendorId,
        order_id: ordShortId,
        pr_id: prRes.data.pr.id,
        title: "PO #2 for remaining PLC CPUs",
        status: "SENT",
        items: [{ inventory_item_id: itemB.id, item_code: itemB.item_code, description: itemB.name, qty: 2, unit: "Nos", unit_price: 56000 }],
      },
    });
    const grn2 = await reqJson(`/workflow/purchase-orders/${po2Res.data.id}/grn`, {
      method: "POST",
      token: adminToken,
      body: { challan_no: "CH-201", items: [{ po_item_index: 0, ordered_qty: 2, received_qty: 2, accepted_qty: 2, rejected_qty: 0 }] },
    });
    assert.equal(grn2.status, 200);
    // Shortage hits 0 -> remains in STR (STORE_MATERIAL_RECEIPT) so Store explicitly issues material to Dispatch!
    assert.equal(grn2.data.stock_status.total_shortage, 0);
    assert.equal(grn2.data.workflow.current_department, "STR");
    assert.equal(grn2.data.workflow.workflow_stage, "STORE_MATERIAL_RECEIPT");

    const shortIssued = await reqJson(`/workflow/orders/${ordShortId}/issue-to-dispatch`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "GRN complete — issued to Dispatch" },
    });
    assert.equal(shortIssued.status, 200);
    assert.equal(shortIssued.data.workflow.workflow_stage, "DISPATCH_PACKING");
    assert.equal(shortIssued.data.workflow.current_department, "DSP");

    const shortPacked = await reqJson(`/workflow/orders/${ordShortId}/confirm-packing`, {
      method: "POST",
      token: adminToken,
      body: { total_packages: 1, remarks: "All 8 PLCs packed & ready" },
    });
    assert.equal(shortPacked.status, 200);
    assert.equal(shortPacked.data.workflow.workflow_stage, "ACCOUNTS_INVOICING");
    assert.equal(shortPacked.data.workflow.current_department, "ACC");

    // 6. Partial Dispatches + negative-stock guard + auto-completes at 100%
    await reqJson(`/workflow/orders/${ordShortId}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 520000, tax_amount: 93600, workflow_status: "APPROVED" },
    });
    const overDsp = await reqJson(`/workflow/orders/${ordShortId}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: { items: [{ item_code: itemB.item_code, dispatched_qty: 99 }] },
    });
    assert.equal(overDsp.status, 400);

    const partDsp1 = await reqJson(`/workflow/orders/${ordShortId}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: { challan_no: "DC-P1", items: [{ item_code: itemB.item_code, dispatched_qty: 5 }] },
    });
    assert.equal(partDsp1.status, 200);
    assert.notEqual(partDsp1.data.workflow.workflow_stage, "ORDER_COMPLETED");
    assert.equal(store.db.inventoryItems.find((i) => i.id === itemB.id).current_stock, 3);

    const partDsp2 = await reqJson(`/workflow/orders/${ordShortId}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: { challan_no: "DC-P2", items: [{ item_code: itemB.item_code, dispatched_qty: 3 }] },
    });
    assert.equal(partDsp2.status, 200);
    assert.equal(partDsp2.data.workflow.workflow_stage, "ORDER_COMPLETED");
    assert.equal(store.db.inventoryItems.find((i) => i.id === itemB.id).current_stock, 0);

    // 6b. Unlinked (free-text) Trading spare item (like PM554) clears shortage upon GRN and flows through Issue -> Pack -> Invoice -> Dispatch
    const unlinkedOrd = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Unlinked Spare Trading Order",
        business_segment: "PLC Automation",
        business_type: "LOCAL",
        order_type: "Trading",
        order_currency: "INR",
        basic_value: 25000,
        items: [{ description: "PM554", qty: 1, unit: "Nos", unit_rate: 25000 }],
      },
    });
    const unlinkedId = unlinkedOrd.data.id;
    await reqJson(`/orders/${unlinkedId}/approve`, { method: "POST", token: adminToken });
    const unlinkedPr = await reqJson(`/workflow/orders/${unlinkedId}/generate-pr`, { method: "POST", token: adminToken });
    assert.equal(unlinkedPr.status, 200);
    const unlinkedPo = await reqJson("/purchase-orders", {
      method: "POST",
      token: adminToken,
      body: {
        vendor_id: vendorId,
        order_id: unlinkedId,
        pr_id: unlinkedPr.data.pr.id,
        title: "PO for PM554",
        status: "SENT",
        items: [{ description: "PM554", qty: 1, unit: "Nos", unit_price: 20000 }],
      },
    });
    const unlinkedGrn = await reqJson(`/workflow/purchase-orders/${unlinkedPo.data.id}/grn`, {
      method: "POST",
      token: adminToken,
      body: { challan_no: "CH-PM554", items: [{ po_item_index: 0, ordered_qty: 1, received_qty: 1, accepted_qty: 1, rejected_qty: 0 }] },
    });
    assert.equal(unlinkedGrn.status, 200);
    assert.equal(unlinkedGrn.data.stock_status.total_shortage, 0);
    assert.equal(unlinkedGrn.data.stock_status.all_covered, true);
    assert.equal(unlinkedGrn.data.workflow.workflow_stage, "STORE_MATERIAL_RECEIPT");
    assert.equal(unlinkedGrn.data.workflow.current_department, "STR");

    await reqJson(`/workflow/orders/${unlinkedId}/issue-to-dispatch`, { method: "POST", token: adminToken });
    await reqJson(`/workflow/orders/${unlinkedId}/confirm-packing`, { method: "POST", token: adminToken, body: { total_packages: 1 } });
    await reqJson(`/workflow/orders/${unlinkedId}/invoices`, { method: "POST", token: adminToken, body: { subtotal: 25000, tax_amount: 4500, workflow_status: "GENERATED" } });
    const unlinkedDisp = await reqJson(`/workflow/orders/${unlinkedId}/dispatch`, { method: "POST", token: adminToken, body: { transporter: "DTDC" } });
    assert.equal(unlinkedDisp.status, 200);
    assert.equal(unlinkedDisp.data.workflow.workflow_stage, "ORDER_COMPLETED");

    // 7. Order cancellation releases active stock reservations cleanly
    const ordCancelRes = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Cancel Reservation Release Order",
        business_segment: "VFD Panels",
        business_type: "LOCAL",
        order_type: "Trading",
        order_currency: "INR",
        basic_value: 80000,
        items: [{ inventory_item_id: itemA.id, item_code: itemA.item_code, description: itemA.name, qty: 2, unit: "Nos", unit_rate: 40000 }],
      },
    });
    const ordCancelId = ordCancelRes.data.id;
    await reqJson(`/orders/${ordCancelId}/approve`, { method: "POST", token: adminToken });
    await reqJson(`/workflow/orders/${ordCancelId}/reserve-stock`, { method: "POST", token: adminToken });
    const stockCheckRes = await reqJson(`/workflow/orders/${ordCancelId}/stock-check`, { token: adminToken });
    assert.equal(stockCheckRes.data.lines[0].reserved_for_this_order, 2);

    await reqJson(`/orders/${ordCancelId}/stage`, { method: "POST", token: adminToken, body: { status: "CANCELLED", remarks: "Customer dropped" } });
    const releasedCheck = await reqJson(`/workflow/orders/${ordCancelId}/stock-check`, { token: adminToken });
    assert.equal(releasedCheck.data.lines[0].reserved_for_this_order, 0);
    assert.equal(releasedCheck.data.lines[0].available_balance, 4);

    // 8, 9, 10. AMC Order auto-creates Contract + PM Visits + Billing Milestones; visits & independent periodic billing; explicit close
    const amcOrdRes = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "Annual VFD Plant Maintenance",
        business_segment: "Annual Maintenance Contract (AMC)",
        business_type: "LOCAL",
        order_type: "AMC",
        order_currency: "INR",
        basic_value: 240000,
        amc_start_date: "2026-04-01",
        amc_end_date: "2027-03-31",
        service_frequency: "QUARTERLY",
        planned_pm_visits: 4,
        amc_sla: "24h response / 48h resolution",
        amc_scope: "Quarterly preventive maintenance + breakdown support",
      },
    });
    assert.equal(amcOrdRes.status, 200);
    const amcOrdId = amcOrdRes.data.id;
    assert.equal(amcOrdRes.data.workflow_type, "AMC");

    const amcApp = await reqJson(`/orders/${amcOrdId}/approve`, { method: "POST", token: adminToken, body: { remarks: "Confirm AMC" } });
    assert.equal(amcApp.status, 200);
    assert.equal(amcApp.data.current_department, "SRV");

    const amcWf = await reqJson(`/orders/${amcOrdId}/workflow`, { token: adminToken });
    assert.equal(amcWf.status, 200);
    assert.ok(amcWf.data.amc_contract, "Expected auto-created AMC contract");
    assert.equal(amcWf.data.amc_visits.length, 4);
    assert.equal(amcWf.data.amc_billing_schedules.length, 4);

    const amcId = amcWf.data.amc_contract.id;
    // Trigger periodic billing BEFORE completing any PM visit
    const milestone1 = amcWf.data.amc_billing_schedules[0];
    const trigInv = await reqJson(`/workflow/amc/billing-schedules/${milestone1.id}/trigger-invoice`, {
      method: "POST",
      token: adminToken,
      body: {},
    });
    assert.equal(trigInv.status, 200);
    assert.ok(trigInv.data.invoice.invoice_no);
    // AMC stays active after billing & after logging a visit
    const visit1 = amcWf.data.amc_visits[0];
    const logVisit = await reqJson(`/workflow/amc/${amcId}/visits`, {
      method: "POST",
      token: adminToken,
      body: { visit_id: visit1.id, visit_type: "PM", status: "COMPLETED", technician_notes: "Q1 check clean" },
    });
    assert.equal(logVisit.status, 200);
    assert.equal(logVisit.data.amc.status, "ACTIVE");

    // Explicit close completes AMC contract & order
    const closeAmc = await reqJson(`/workflow/amc/${amcId}/close`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Annual contract term completed" },
    });
    assert.equal(closeAmc.status, 200);
    assert.equal(closeAmc.data.amc.status, "COMPLETED");
    assert.equal(closeAmc.data.workflow.workflow_stage, "AMC_COMPLETED");

    // 11. Management / MD override requires mandatory remarks and rejects non-admin
    const ovFail = await reqJson(`/orders/${ordCancelId}/workflow/override`, {
      method: "POST",
      token: adminToken,
      body: { to_stage: "STORE_STOCK_CHECK", to_department: "STR" },
    });
    assert.equal(ovFail.status, 400);

    const strDept = store.db.departments.find((d) => d.code === "STR");
    const strRole = store.db.roles.find((r) => r.department_id === strDept.id && r.level === "EXECUTIVE")
      || store.db.roles.find((r) => r.department_id === strDept.id);
    const nonAdminUser = {
      id: store.nextId(),
      employee_code: "EMP-9999",
      username: "store_exec_test",
      full_name: "Store Exec Test",
      email: "store_exec_test@abilityautomation.in",
      department_id: strDept.id,
      role_id: strRole.id,
      password_hash: "x",
      is_active: true,
      must_change_password: false,
      created_at: new Date().toISOString(),
    };
    store.db.users.push(nonAdminUser);
    const { signToken } = require("./security");
    const nonAdminSid = "test-nonadmin-sid";
    store.db.sessions.set(nonAdminSid, { id: nonAdminSid, userId: nonAdminUser.id, revoked: false, lastSeenAt: Date.now() });
    const engTok = signToken({ typ: "session", sid: nonAdminSid, uid: nonAdminUser.id }, 60);
    const ov403 = await reqJson(`/orders/${ordCancelId}/workflow/override`, {
      method: "POST",
      token: engTok,
      body: { to_stage: "STORE_STOCK_CHECK", remarks: "Unauthorized test" },
    });
    assert.equal(ov403.status, 403);

    const ovOk = await reqJson(`/orders/${ordCancelId}/workflow/override`, {
      method: "POST",
      token: adminToken,
      body: { to_stage: "DISPATCH_EXECUTION", to_department: "DSP", new_status: "IN_EXECUTION", remarks: "MD approved expedite" },
    });
    assert.equal(ovOk.status, 200);
    assert.equal(ovOk.data.workflow_stage, "DISPATCH_EXECUTION");
    assert.ok(ovOk.data.workflow_history.some((h) => h.is_override === true));

    // 12. Supporting document upload/download/delete
    const fd = new FormData();
    fd.append("module_stage", "ORDER");
    fd.append("doc_category", "TECHNICAL_SPEC");
    fd.append("files", new Blob([Buffer.from("%PDF-1.4\n%Workflow Doc\n")], { type: "application/pdf" }), "panel_spec.pdf");
    const upDoc = await fetch(`${baseUrl}/orders/${ord1Id}/supporting-documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fd,
    });
    assert.equal(upDoc.status, 200);
    const upDocJson = await upDoc.json();
    assert.equal(upDocJson.items.length, 1);
    const docId = upDocJson.items[0].id;

    const dlDoc = await fetch(`${baseUrl}/order-supporting-documents/${docId}/file`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dlDoc.status, 200);
    assert.match(dlDoc.headers.get("content-disposition") || "", /^attachment;/i);

    const viewDoc = await fetch(`${baseUrl}/order-supporting-documents/${docId}/file?inline=true`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(viewDoc.status, 200);
    assert.match(viewDoc.headers.get("content-disposition") || "", /^inline;/i);
    assert.match(viewDoc.headers.get("content-type") || "", /application\/pdf/i);

    const prevDoc = await reqJson(`/order-supporting-documents/${docId}/preview`, { token: adminToken });
    assert.equal(prevDoc.status, 200);
    assert.equal(prevDoc.data.kind, "pdf");

    const delDoc = await reqJson(`/order-supporting-documents/${docId}`, { method: "DELETE", token: adminToken });
    assert.equal(delDoc.status, 200);

    // Department dashboard sanity check
    const dashAcc = await reqJson("/workflow/dashboard?dept=ACC", { token: adminToken });
    assert.equal(dashAcc.status, 200);
    assert.equal(dashAcc.data.department, "ACC");

    // Lead order_type propagates to Enquiry -> Order
    const leadRes = await reqJson("/crm/leads", {
      method: "POST",
      token: adminToken,
      body: { company_name: "Delta Switchgear", business_segment: "Annual Maintenance Contract (AMC)", order_type: "AMC", expected_value: 250000 },
    });
    assert.equal(leadRes.status, 200);
    assert.equal(leadRes.data.order_type, "AMC");
    const convLead = await reqJson(`/crm/leads/${leadRes.data.id}/convert`, {
      method: "POST",
      token: adminToken,
      body: { customer_id: customerId },
    });
    assert.equal(convLead.status, 200);
    assert.equal(convLead.data.enquiry.order_type, "AMC");

    // Enquiry convert-to-order works even when legacy enquiry items lack stored item IDs
    const enqRes = await reqJson("/crm/enquiries", {
      method: "POST",
      token: adminToken,
      body: {
        customer_id: customerId,
        project_name: "SLDC Telemetry Enquiry",
        business_segment: "SLDC and Grid Automation",
        order_type: "Trading",
        items: [{ description: "Sldc", panel_type: "", quantity: 1, unit: "Nos", remarks: "" }],
      },
    });
    assert.equal(enqRes.status, 200);
    assert.equal(enqRes.data.order_type, "Trading");
    // Simulate legacy item without id stored in DB
    const storedEnq = store.db.enquiries.find((x) => x.id === enqRes.data.id);
    delete storedEnq.items[0].id;
    const enqDetail = await reqJson(`/crm/enquiries/${storedEnq.id}`, { token: adminToken });
    assert.equal(enqDetail.status, 200);
    assert.equal(enqDetail.data.items[0].id, 1);

    const convEnqRes = await reqJson(`/crm/enquiries/${storedEnq.id}/convert-to-order`, {
      method: "POST",
      token: adminToken,
      body: {
        items: [{ enquiry_item_id: enqDetail.data.items[0].id, quantity: 1, unit_price: 45000 }],
        business_type: "LOCAL",
      },
    });
    assert.equal(convEnqRes.status, 200);
    const convOrder = store.db.orders.find((o) => o.id === convEnqRes.data.order_id);
    assert.equal(convOrder.workflow_stage, "ORDER_DRAFT");
    assert.equal(convOrder.order_type, "Trading");
    assert.equal(convOrder.workflow_type, "TRADING");
    assert.equal(convOrder.business_type, "LOCAL");
    assert.equal(convOrder.country, "India");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    delete process.env.ERP_STORAGE_ROOT;
  }
});
