"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

test("Admin deleting a Sales Order cascade-deletes all linked transactions & restores cleanly on Undo", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ability_order_cascade_"));
  process.env.ERP_STORAGE_ROOT = tmpRoot;
  process.env.DB_DIALECT = "json";
  process.env.JWT_SECRET = "test-secret-cascade-2026";

  for (const modPath of [
    "./store",
    "./security",
    "./orderCascade",
    "./workflowEngine",
    "./manufacturingEngine",
    "./routes/auth",
    "./routes/core",
    "./routes/crm",
    "./routes/procurement",
    "./routes/operations",
    "./routes/finance_hr",
    "./routes/workflow",
    "./routes/manufacturing",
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

  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", authRouter);
  app.use("/api", coreRouter);
  app.use("/api", crmRouter);
  app.use("/api", procurementRouter);
  app.use("/api", operationsRouter);
  app.use("/api", financeHrRouter);
  app.use("/api", workflowRouter);
  app.use("/api", manufacturingRouter);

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

    // Seed a non-admin user to verify 403 restriction on order deletion
    const bcrypt = require("bcryptjs");
    const salesDept = store.db.departments.find((d) => !["ITA", "MGT"].includes(d.code));
    const nonAdminRole = store.db.roles.find(
      (r) => !["System Administrator", "Managing Director"].includes(r.name) && r.level !== "ADMIN"
    );
    const nonAdmin = {
      id: store.nextId(),
      username: "sales_exec_test",
      password_hash: bcrypt.hashSync("SalesExec@2026", 4),
      full_name: "Sales Exec Test",
      department_id: salesDept?.id || 2,
      role_id: nonAdminRole?.id || 2,
      is_active: true,
    };
    store.db.users.push(nonAdmin);
    const nonAdminLogin = await reqJson("/auth/login", {
      method: "POST",
      body: { username: "sales_exec_test", password: "SalesExec@2026" },
    });
    assert.equal(nonAdminLogin.status, 200);
    const nonAdminToken = nonAdminLogin.data.token;

    // 1. Create Customer, Vendor, Inventory Item (initial stock = 5), & Quotation
    const custRes = await reqJson("/customers", {
      method: "POST",
      token: adminToken,
      body: { name: "Cascade Test Corp", city: "Noida", state: "Uttar Pradesh", country: "India" },
    });
    assert.equal(custRes.status, 200);

    const vendRes = await reqJson("/vendors", {
      method: "POST",
      token: adminToken,
      body: { vendor_code: "V-CASC-01", name: "Cascade Vendor", city: "Pune", state: "Maharashtra" },
    });
    assert.equal(vendRes.status, 201);

    const invRes = await reqJson("/inventory/items", {
      method: "POST",
      token: adminToken,
      body: {
        item_code: "PLC-CASC-01",
        name: "Cascade PLC CPU",
        category: "PLC",
        unit: "Nos",
        current_stock: 5,
        standard_cost: 20000,
      },
    });
    assert.equal(invRes.status, 201);
    const invId = invRes.data.id;

    // 2. Create Trading Order (qty 5 -> we'll auto-create PR, PO, GRN (+5), Stock Reservations, Invoice, Receipt, Dispatch, PackingList, Warranty, Docs, Task, Notification)
    const ordRes = await reqJson("/orders", {
      method: "POST",
      token: adminToken,
      body: {
        order_type: "Trading",
        business_type: "LOCAL",
        business_segment: "VFD Panels",
        order_currency: "INR",
        basic_value: 150000,
        customer_id: custRes.data.id,
        end_customer: "Cascade End Customer",
        project_name: "Cascade Deletion Trading Order",
        customer_po_no: "PO-CASC-99",
        items: [
          {
            line_no: 1,
            inventory_item_id: invId,
            item_code: "PLC-CASC-01",
            description: "Cascade PLC CPU",
            qty: 5,
            unit: "Nos",
            unit_rate: 30000,
          },
        ],
      },
    });
    assert.equal(ordRes.status, 200);
    const orderId = ordRes.data.id;

    // Link a quotation backref as well
    const quoteId = store.nextId();
    store.db.quotations.push({
      id: quoteId,
      quotation_no: "QT-CASC-01",
      customer_id: custRes.data.id,
      status: "WON",
      converted_order_id: orderId,
      order_id: orderId,
    });

    // Submit + Approve order (Trading routes to Store)
    assert.equal((await reqJson(`/orders/${orderId}/submit`, { method: "POST", token: adminToken, body: {} })).status, 200);
    assert.equal((await reqJson(`/orders/${orderId}/approve`, { method: "POST", token: adminToken, body: {} })).status, 200);

    // Reserve existing stock (5 available, 5 required) -> wait, let's reserve 2 by keeping only 2 free first? Or reserve all 5 via initial 2 free:
    // Actually initial stock = 5 so reserve-stock reserves 5; let's create an extra PO + GRN (+5) linked to orderId too so we test PR + PO + GRN + movement cascade!
    const resvRes = await reqJson(`/workflow/orders/${orderId}/reserve-stock`, {
      method: "POST",
      token: adminToken,
      body: { remarks: "Reserve from store" },
    });
    assert.equal(resvRes.status, 200);

    const poRes = await reqJson("/purchase-orders", {
      method: "POST",
      token: adminToken,
      body: {
        vendor_id: vendRes.data.id,
        order_id: orderId,
        po_date: "2026-12-01",
        items: [{ inventory_item_id: invId, item_code: "PLC-CASC-01", description: "Cascade PLC CPU", quantity: 5, unit_price: 20000, unit: "Nos" }],
      },
    });
    assert.equal(poRes.status, 201);
    const poId = poRes.data.id;

    const grnRes = await reqJson(`/purchase-orders/${poId}/receive`, {
      method: "POST",
      token: adminToken,
      body: {
        received_date: "2026-12-05",
        items: [{ po_item_id: poRes.data.items[0].id, quantity: 5, accepted_qty: 5 }],
      },
    });
    assert.equal(grnRes.status, 201);

    // Current stock should now be 5 (initial) + 5 (GRN) = 10; reserved_stock should be 5
    const invBeforeDelete = store.db.inventoryItems.find((i) => i.id === invId);
    assert.equal(invBeforeDelete.current_stock, 10);
    assert.equal(invBeforeDelete.reserved_stock, 5);

    // Issue to dispatch, pack ready, invoice, receipt, dispatch!
    assert.equal((await reqJson(`/workflow/orders/${orderId}/issue-to-dispatch`, { method: "POST", token: adminToken, body: { remarks: "Issued" } })).status, 200);
    assert.equal((await reqJson(`/workflow/orders/${orderId}/confirm-packing`, { method: "POST", token: adminToken, body: { total_packages: 1, remarks: "Packed" } })).status, 200);
    assert.equal((await reqJson(`/workflow/orders/${orderId}/verify-commercials`, { method: "POST", token: adminToken, body: { commercial_verified: true } })).status, 200);

    const invCustRes = await reqJson(`/workflow/orders/${orderId}/invoices`, {
      method: "POST",
      token: adminToken,
      body: { subtotal: 150000, tax_amount: 27000, workflow_status: "APPROVED" },
    });
    assert.equal(invCustRes.status, 200);
    const custInvoiceId = invCustRes.data.invoice.id;

    const rcptRes = await reqJson("/accounts/receipts", {
      method: "POST",
      token: adminToken,
      body: { invoice_id: custInvoiceId, customer_id: custRes.data.id, amount: 50000, mode: "NEFT" },
    });
    assert.equal(rcptRes.status, 201);

    const dispRes = await reqJson(`/workflow/orders/${orderId}/dispatch`, {
      method: "POST",
      token: adminToken,
      body: {
        transporter: "BlueDart",
        challan_no: "DC-CASC-01",
        remarks: "Dispatched",
      },
    });
    assert.equal(dispRes.status, 200);

    // Stock after dispatch: 10 - 5 = 5, reserved = 0
    assert.equal(invBeforeDelete.current_stock, 5);

    // Also attach a task + supporting doc + mom row to verify complete cleanup across miscellaneous tables
    store.db.internalTasks.push({ id: store.nextId(), order_id: orderId, title: "Order task" });
    store.db.orderSupportingDocuments.push({ id: store.nextId(), order_id: orderId, file_name: "support.pdf" });
    store.db.moms.push({ id: store.nextId(), order_id: orderId, title: "Kickoff MOM" });

    // Non-admin must get 403 when attempting preview or delete of sales_order
    const unauthPrev = await reqJson(`/recycle/preview/sales_order/${orderId}`, { token: nonAdminToken });
    assert.equal(unauthPrev.status, 403);
    const unauthDel = await reqJson(`/recycle/sales_order/${orderId}`, { method: "DELETE", token: nonAdminToken, body: { reason: "hack" } });
    assert.equal(unauthDel.status, 403);

    // Admin previews cascade delete
    const prevRes = await reqJson(`/recycle/preview/sales_order/${orderId}`, { token: adminToken });
    assert.equal(prevRes.status, 200);
    assert.equal(prevRes.data.can_delete, true);
    assert.ok(prevRes.data.cascades.some((c) => c.key === "purchaseOrders" && c.count >= 1));
    assert.ok(prevRes.data.cascades.some((c) => c.key === "grns" && c.count >= 1));
    assert.ok(prevRes.data.cascades.some((c) => c.key === "invoices" && c.count >= 1));
    assert.ok(prevRes.data.cascades.some((c) => c.key === "receipts" && c.count >= 1));
    assert.ok(prevRes.data.cascades.some((c) => c.key === "dispatchNotes" && c.count >= 1));
    assert.ok(prevRes.data.cascades.some((c) => c.key === "packingLists" && c.count >= 1));
    assert.ok(prevRes.data.null_backrefs.some((n) => n.collection === "quotations" && n.count === 1));

    // Admin deletes Sales Order -> ALL linked transactions automatically deleted!
    const delRes = await reqJson(`/recycle/sales_order/${orderId}`, {
      method: "DELETE",
      token: adminToken,
      body: { reason: "Duplicate test order cleanup" },
    });
    assert.equal(delRes.status, 200);
    assert.ok(delRes.data.bin_id);
    assert.ok(delRes.data.total_cascaded >= 10, `Expected >=10 cascaded records, got ${delRes.data.total_cascaded}`);

    // Verify order AND every linked collection has 0 rows for orderId
    assert.equal(store.db.orders.some((o) => o.id === orderId), false);
    for (const coll of [
      "purchaseRequisitions",
      "purchaseOrders",
      "grns",
      "invoices",
      "receipts",
      "dispatchNotes",
      "packingLists",
      "warrantyCertificates",
      "orderStockReservations",
      "orderWorkflowHistory",
      "orderSupportingDocuments",
      "internalTasks",
      "moms",
      "notifications",
    ]) {
      const remaining = (store.db[coll] || []).filter((r) => Number(r.order_id) === orderId);
      assert.equal(remaining.length, 0, `Expected 0 remaining rows in ${coll} for deleted order`);
    }
    assert.equal(store.db.stockMovements.filter((m) => Number(m.order_id) === orderId).length, 0);

    // Inventory physical & reserved stock cleanly reverted back to initial (5, 0)
    assert.equal(invBeforeDelete.current_stock, 5);
    assert.equal(invBeforeDelete.reserved_stock, 0);

    // Linked quotation kept, but converted_order_id / order_id cleared
    const qAfterDel = store.db.quotations.find((q) => q.id === quoteId);
    assert.ok(qAfterDel);
    assert.equal(qAfterDel.converted_order_id, null);
    assert.equal(qAfterDel.order_id, null);

    // 3. Restore from Recycle Bin -> everything returns intact!
    const restoreRes = await reqJson(`/recycle/${delRes.data.bin_id}/restore`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal(restoreRes.status, 200);
    assert.equal(store.db.orders.some((o) => o.id === orderId), true);
    assert.equal(store.db.purchaseOrders.some((p) => Number(p.order_id) === orderId), true);
    assert.equal(store.db.grns.some((g) => Number(g.order_id) === orderId || Number(g.po_id) === poId), true);
    assert.equal(store.db.invoices.some((i) => Number(i.order_id) === orderId), true);
    assert.equal(store.db.receipts.some((r) => Number(r.invoice_id) === custInvoiceId), true);
    assert.equal(store.db.dispatchNotes.some((d) => Number(d.order_id) === orderId), true);
    assert.equal(store.db.packingLists.some((p) => Number(p.order_id) === orderId), true);
    assert.equal(store.db.internalTasks.some((t) => Number(t.order_id) === orderId), true);
    assert.equal(store.db.moms.some((m) => Number(m.order_id) === orderId), true);
    assert.equal(qAfterDel.converted_order_id, orderId);
    assert.equal(invBeforeDelete.current_stock, 5);

    // 4. Bulk-delete + Purge works cleanly too
    const bulkDelRes = await reqJson("/recycle/bulk-delete", {
      method: "POST",
      token: adminToken,
      body: { entity_type: "sales_order", ids: [orderId], reason: "Bulk cleanup" },
    });
    assert.equal(bulkDelRes.status, 200);
    assert.deepEqual(bulkDelRes.data.deleted, [orderId]);
    assert.equal(store.db.orders.some((o) => o.id === orderId), false);
    assert.equal(store.db.invoices.some((i) => Number(i.order_id) === orderId), false);

    const binRow = store.db.recycleBin.find((b) => b.entity_type === "sales_order" && b.status === "ACTIVE");
    assert.ok(binRow);
    const purgeRes = await reqJson(`/recycle/items/${binRow.id}/purge`, { method: "POST", token: adminToken });
    assert.equal(purgeRes.status, 200);
    assert.equal(binRow.status, "PURGED");
    assert.equal(binRow.snapshot, null);
    assert.equal(binRow.cascaded_records, null);
  } finally {
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
