"use strict";

const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");

const { db, nextId, nextSeq, addAudit, saveNow, saveUploadBuffer, readStoredFile } = require("../store");
const { authRequired, requirePerm, userById } = require("../security");
const {
  getWorkflowConfig,
  classifyWorkflowType,
  computeOrderStockStatus,
  reserveOrderStock,
  releaseOrderReservations,
  generateShortageIndentForOrder,
  issueTradingMaterialToDispatch,
  confirmDispatchPackingReady,
  markStoreReadyForAccounts,
  updatePurchaseWorkflowStage,
  processPoGrnReceipt,
  verifyOrderCommercials,
  transitionInvoiceWorkflow,
  processOrderDispatch,
  ensureAmcContractForOrder,
  generateAmcSchedule,
  assignAmcResources,
  recordAmcVisit,
  createAmcBillingMilestone,
  triggerAmcBillingToAccounts,
  closeAmcContract,
  advanceManufacturingAfterDrawingApproval,
  returnOrderForCorrection,
  overrideOrderWorkflow,
  buildOrderWorkflowSummary,
  buildDepartmentDashboard,
} = require("../workflowEngine");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

function canAccessOrderForWorkflow(order, ctx) {
  if (!order || order.deleted_at) return false;
  if (ctx.isAdmin()) return true;
  if (ctx.dept.data_scope === "ALL" || ctx.dept.data_scope === "ALL_ORDERS") return true;
  return (
    (Array.isArray(order.departments) && order.departments.includes(ctx.dept.code)) ||
    order.current_department === ctx.dept.code ||
    order.assigned_department === ctx.dept.code ||
    order.created_by === ctx.user.id ||
    order.sales_owner_id === ctx.user.id ||
    order.project_manager_id === ctx.user.id ||
    order.service_manager_id === ctx.user.id ||
    order.assigned_engineer_id === ctx.user.id ||
    order.current_responsible_user_id === ctx.user.id
  );
}

function resolveOrder(req, res) {
  const ord = db.orders.find((o) => o.id === Number(req.params.id) && !o.deleted_at);
  if (!ord) {
    res.status(404).json({ detail: "Order not found" });
    return null;
  }
  if (!canAccessOrderForWorkflow(ord, req.ctx)) {
    res.status(403).json({ detail: "Access denied for this order" });
    return null;
  }
  return ord;
}

function attachSupportingFiles(order, files, { module_stage, doc_category, title, remarks, userId }) {
  const nowIso = new Date().toISOString();
  const created = [];
  db.orderSupportingDocuments = db.orderSupportingDocuments || [];
  const subdir = module_stage === "PURCHASE" ? "purchase" : module_stage === "AMC" ? "amc" : module_stage === "GRN" ? "grn" : "orders";
  for (const f of files || []) {
    const saved = saveUploadBuffer(subdir, f.originalname, f.buffer);
    const rec = {
      id: nextId(),
      order_id: Number(order.id),
      module_stage: module_stage || "ORDER",
      doc_category: doc_category || "SUPPORTING",
      title: title || saved.originalFilename,
      original_filename: saved.originalFilename,
      mime_type: f.mimetype || "application/octet-stream",
      file_size: saved.fileSize,
      rel_path: saved.relPath,
      sha256: saved.sha256,
      remarks: remarks || "",
      uploaded_by: userId || null,
      uploaded_at: nowIso,
    };
    db.orderSupportingDocuments.unshift(rec);
    created.push(rec);
  }
  return created;
}

// --- Configurable Workflow Settings ---
router.get("/workflow/config", authRequired, (_req, res) => {
  res.json(getWorkflowConfig());
});

router.put("/workflow/config", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const b = req.body || {};
  db.settings = db.settings || {};
  const prev = getWorkflowConfig();
  const nextCfg = { ...prev };
  for (const boolKey of [
    "trading_auto_create_pr",
    "trading_allow_partial_dispatch",
    "trading_allow_partial_invoicing",
    "trading_block_dispatch_unpaid_credit",
    "trading_require_invoice_before_dispatch",
    "amc_auto_create_contract",
    "amc_auto_generate_schedule",
    "amc_allow_periodic_billing",
  ]) {
    if (b[boolKey] !== undefined) nextCfg[boolKey] = Boolean(b[boolKey]);
  }
  if (Array.isArray(b.purchase_stages) && b.purchase_stages.length > 0) {
    nextCfg.purchase_stages = b.purchase_stages.map((s) => String(s).trim().toUpperCase()).filter(Boolean);
  }
  if (Array.isArray(b.invoice_stages) && b.invoice_stages.length > 0) {
    nextCfg.invoice_stages = b.invoice_stages.map((s) => String(s).trim().toUpperCase()).filter(Boolean);
  }
  db.settings.workflow_config = nextCfg;
  addAudit(req.ctx.user, "settings", "UPDATE_WORKFLOW_CONFIG", "workflow_config", null, prev, nextCfg, b.remarks || "Updated workflow rules", req.ctx.ip);
  saveNow();
  res.json(nextCfg);
});

// --- Department Workspace Dashboard ---
router.get("/workflow/dashboard", authRequired, (req, res) => {
  const requestedDept = String(req.query.dept || req.ctx.dept.code || "MGT").toUpperCase();
  const effectiveDept = req.ctx.isAdmin() ? requestedDept : req.ctx.dept.code;
  res.json(buildDepartmentDashboard(effectiveDept, req.ctx));
});

// --- Order Workflow Summary & Actions ---
router.get("/orders/:id/workflow", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  res.json(buildOrderWorkflowSummary(ord, req.ctx));
});

router.post("/orders/:id/return-for-correction", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("orders", "reject") || req.ctx.can("orders", "edit") || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: cannot return order for correction" });
  }
  const out = returnOrderForCorrection(ord, req.ctx, req.body?.remarks || req.body?.reason);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(buildOrderWorkflowSummary(ord, req.ctx));
});

router.post("/orders/:id/workflow/override", authRequired, (req, res) => {
  if (!req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Managing Director or System Administrator can override workflow stages." });
  }
  const ord = resolveOrder(req, res);
  if (!ord) return;
  const out = overrideOrderWorkflow(ord, req.ctx, req.body || {});
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(buildOrderWorkflowSummary(ord, req.ctx));
});

router.post("/workflow/orders/:id/approve-drawings", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  const canApproveDrawing =
    req.ctx.isAdmin() ||
    req.ctx.dept.code === "ENG" ||
    req.ctx.can("drawings", "approve") ||
    req.ctx.can("drawings", "record_decision") ||
    req.ctx.can("orders", "approve");
  if (!canApproveDrawing) {
    return res.status(403).json({ detail: "Permission denied: Engineering or drawing approval permission required" });
  }
  const drawing = req.body?.drawing_id
    ? (db.drawings || []).find((d) => Number(d.id) === Number(req.body.drawing_id) && !d.deleted_at)
    : (db.drawings || []).find((d) => Number(d.order_id) === Number(ord.id) && !d.deleted_at && ["CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS"].includes(d.status)) || null;
  const out = advanceManufacturingAfterDrawingApproval(ord, req.ctx, {
    drawing,
    approval_source: "ORDER_WORKFLOW_CLIENT_DRAWING_RELEASE",
    remarks: req.body?.remarks || "Client drawing approval confirmed; moved to Production & Stores",
  });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({ ok: true, advanced: out.advanced, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

// --- Order Supporting Documents (multi-stage attachments) ---
router.get("/orders/:id/supporting-documents", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  const docs = (db.orderSupportingDocuments || [])
    .filter((d) => Number(d.order_id) === Number(ord.id))
    .map((d) => ({
      ...d,
      uploaded_by_name: d.uploaded_by ? userById(d.uploaded_by)?.full_name || "User" : null,
    }));
  res.json({ items: docs });
});

router.post("/orders/:id/supporting-documents", authRequired, upload.array("files", 15), (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  const files = Array.isArray(req.files) ? req.files : [];
  if (files.length === 0) return res.status(400).json({ detail: "At least one file is required" });
  const created = attachSupportingFiles(ord, files, {
    module_stage: req.body?.module_stage || "ORDER",
    doc_category: req.body?.doc_category || "SUPPORTING",
    title: req.body?.title,
    remarks: req.body?.remarks,
    userId: req.ctx.user.id,
  });
  addAudit(req.ctx.user, "orders", "UPLOAD_SUPPORTING_DOC", ord.order_no, ord.order_no, null, { count: created.length, stage: req.body?.module_stage || "ORDER" }, req.body?.remarks, req.ctx.ip);
  saveNow();
  res.json({ items: created });
});

function inferSupportingMime(filename, fallback) {
  const ext = path.extname(String(filename || "")).toLowerCase();
  const map = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".log": "text/plain; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
  };
  return map[ext] || fallback || "application/octet-stream";
}

router.get("/order-supporting-documents/:docId/file", authRequired, (req, res) => {
  const doc = (db.orderSupportingDocuments || []).find((d) => d.id === Number(req.params.docId));
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const ord = db.orders.find((o) => o.id === Number(doc.order_id) && !o.deleted_at);
  if (ord && !canAccessOrderForWorkflow(ord, req.ctx)) return res.status(403).json({ detail: "Access denied" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored file missing on disk" });
  const isInline = ["true", "1", "yes"].includes(String(req.query.inline || "").toLowerCase());
  const safeName = path.basename(doc.original_filename || "file").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", inferSupportingMime(doc.original_filename, doc.mime_type));
  res.setHeader("Content-Disposition", `${isInline ? "inline" : "attachment"}; filename="${safeName}"`);
  return fs.createReadStream(abs).pipe(res);
});

router.get("/order-supporting-documents/:docId/preview", authRequired, (req, res) => {
  const doc = (db.orderSupportingDocuments || []).find((d) => d.id === Number(req.params.docId));
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const ord = db.orders.find((o) => o.id === Number(doc.order_id) && !o.deleted_at);
  if (ord && !canAccessOrderForWorkflow(ord, req.ctx)) return res.status(403).json({ detail: "Access denied" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored file missing on disk" });

  const ext = path.extname(String(doc.original_filename || "")).toLowerCase();
  if ([".xlsx", ".xls", ".csv"].includes(ext)) {
    try {
      const wb = XLSX.readFile(abs);
      const sheets = wb.SheetNames.slice(0, 8).map((name) => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "" }).slice(0, 300);
        return { name, rows: rows.map((r) => r.map((c) => (c == null ? "" : String(c)))) };
      });
      return res.json({ id: doc.id, filename: doc.original_filename, kind: "table", sheets });
    } catch (e) {
      return res.status(400).json({ detail: `Unable to parse spreadsheet: ${e.message}` });
    }
  }

  if ([".txt", ".log", ".json", ".md"].includes(ext)) {
    const raw = fs.readFileSync(abs, "utf8");
    const text = raw.length > 200000 ? `${raw.slice(0, 200000)}\n\n… (truncated for preview)` : raw;
    return res.json({ id: doc.id, filename: doc.original_filename, kind: "text", text });
  }

  return res.json({
    id: doc.id,
    filename: doc.original_filename,
    kind: ext === ".pdf" ? "pdf" : "file",
    file_url: `/api/order-supporting-documents/${doc.id}/file?inline=true`,
  });
});

router.delete("/order-supporting-documents/:docId", authRequired, (req, res) => {
  const idx = (db.orderSupportingDocuments || []).findIndex((d) => d.id === Number(req.params.docId));
  if (idx === -1) return res.status(404).json({ detail: "Document not found" });
  const doc = db.orderSupportingDocuments[idx];
  const ord = db.orders.find((o) => o.id === Number(doc.order_id) && !o.deleted_at);
  if (ord && !canAccessOrderForWorkflow(ord, req.ctx)) return res.status(403).json({ detail: "Access denied" });
  if (!(req.ctx.isAdmin() || doc.uploaded_by === req.ctx.user.id || req.ctx.can("orders", "edit"))) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  const abs = readStoredFile(doc.rel_path);
  if (abs && fs.existsSync(abs)) {
    try { fs.unlinkSync(abs); } catch { /* ignore unlink race */ }
  }
  db.orderSupportingDocuments.splice(idx, 1);
  addAudit(req.ctx.user, "orders", "DELETE_SUPPORTING_DOC", doc.original_filename, ord?.order_no || null, null, null, "Deleted supporting attachment", req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

// --- Trading Step 1: Store Stock Check, Reservation & Shortage PR ---
router.get("/workflow/orders/:id/stock-check", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  res.json(computeOrderStockStatus(ord));
});

router.post("/workflow/orders/:id/reserve-stock", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("inventory", "edit") || req.ctx.can("orders", "edit") || req.ctx.dept.code === "STR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Store/Inventory access required to reserve stock" });
  }
  const out = reserveOrderStock(ord, req.ctx, {
    allocations: req.body?.allocations,
    remarks: req.body?.remarks,
  });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({ ok: true, reservations: out.reservations, stock_status: out.stock_status, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.post("/workflow/orders/:id/release-reservations", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("inventory", "edit") || req.ctx.can("orders", "edit") || req.ctx.dept.code === "STR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Store/Inventory access required" });
  }
  const out = releaseOrderReservations(ord, req.ctx, req.body?.remarks || "Manual reservation release");
  res.json({ ok: true, released_count: out.releasedCount, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.post("/workflow/orders/:id/generate-pr", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("inventory", "edit") || req.ctx.can("purchase_orders", "create") || req.ctx.dept.code === "STR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Store access required to raise shortage PR" });
  }
  const out = generateShortageIndentForOrder(ord, req.ctx, { remarks: req.body?.remarks });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({ ok: true, pr: out.pr, stock_status: out.stock_status, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.post("/workflow/orders/:id/issue-to-dispatch", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("inventory", "edit") || req.ctx.can("orders", "edit") || req.ctx.dept.code === "STR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Store access required to issue material to Dispatch" });
  }
  const out = issueTradingMaterialToDispatch(ord, req.ctx, {
    remarks: req.body?.remarks,
    partial_invoicing_approved: req.body?.partial_invoicing_approved,
  });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({ ok: true, stock_status: out.stock_status, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.post("/workflow/orders/:id/store-ready", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("inventory", "edit") || req.ctx.can("orders", "edit") || req.ctx.dept.code === "STR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Store access required" });
  }
  const out = markStoreReadyForAccounts(ord, req.ctx, {
    remarks: req.body?.remarks,
    partial_invoicing_approved: req.body?.partial_invoicing_approved,
  });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({ ok: true, stock_status: out.stock_status, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.post("/workflow/orders/:id/confirm-packing", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("dispatch", "create") || req.ctx.can("dispatch", "edit") || req.ctx.dept.code === "DSP" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Dispatch access required to confirm packing ready" });
  }
  const out = confirmDispatchPackingReady(ord, req.ctx, req.body || {});
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({ ok: true, stock_status: out.stock_status, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

// --- Trading Step 2 & 3: Purchase Stage Tracking & Material Receipt (GRN) ---
router.put("/workflow/purchase-orders/:id/stage", authRequired, (req, res) => {
  if (!(req.ctx.can("purchase_orders", "edit") || req.ctx.dept.code === "PUR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Purchase access required" });
  }
  const po = (db.purchaseOrders || []).find((p) => p.id === Number(req.params.id));
  if (!po) return res.status(404).json({ detail: "Purchase Order not found" });
  const out = updatePurchaseWorkflowStage(po, req.body?.workflow_stage || req.body?.stage, req.ctx, req.body?.remarks);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.po);
});

router.get("/workflow/grns", authRequired, (req, res) => {
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  const poId = req.query.po_id ? Number(req.query.po_id) : null;
  let rows = db.grns || [];
  if (orderId) rows = rows.filter((g) => Number(g.order_id) === orderId);
  if (poId) rows = rows.filter((g) => Number(g.po_id) === poId);
  res.json({ items: rows });
});

router.post("/workflow/purchase-orders/:id/grn", authRequired, upload.array("files", 10), (req, res) => {
  if (!(req.ctx.can("inventory", "edit") || req.ctx.can("purchase_orders", "edit") || req.ctx.dept.code === "STR" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Store/Purchase access required to post GRN" });
  }
  const po = (db.purchaseOrders || []).find((p) => p.id === Number(req.params.id));
  if (!po) return res.status(404).json({ detail: "Purchase Order not found" });

  let payload = req.body || {};
  if (typeof payload.items === "string") {
    try { payload.items = JSON.parse(payload.items); } catch { payload.items = []; }
  }
  const out = processPoGrnReceipt(po, payload, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });

  if (out.order && Array.isArray(req.files) && req.files.length > 0) {
    attachSupportingFiles(out.order, req.files, {
      module_stage: "GRN",
      doc_category: payload.doc_category || "GRN_CHALLAN_INVOICE",
      title: `GRN ${out.grn.grn_no}`,
      remarks: payload.remarks || `Challan ${payload.challan_no || ""}`,
      userId: req.ctx.user.id,
    });
    saveNow();
  }
  res.json({
    ok: true,
    grn: out.grn,
    po: out.po,
    stock_status: out.stock_status,
    workflow: out.order ? buildOrderWorkflowSummary(out.order, req.ctx) : null,
  });
});

// --- Trading Step 4 & 5 / AMC Billing: Accounts Commercial Check & Invoice Lifecycle ---
router.post("/workflow/orders/:id/verify-commercials", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("accounts", "edit") || req.ctx.dept.code === "ACC" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Accounts access required" });
  }
  const out = verifyOrderCommercials(ord, req.ctx, req.body || {});
  res.json({ ok: true, workflow: buildOrderWorkflowSummary(out.order, req.ctx) });
});

router.post("/workflow/orders/:id/invoices", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("accounts", "create") || req.ctx.can("accounts", "edit") || req.ctx.dept.code === "ACC" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Accounts access required to create invoice" });
  }
  const b = req.body || {};
  if (classifyWorkflowType(ord) === "TRADING" && !ord.packing_confirmed && !(b.override_packing_gate && req.ctx.isAdmin())) {
    return res.status(400).json({
      detail: "Dispatch team must confirm material is packed & ready for dispatch before Accounts can proceed with invoicing.",
    });
  }
  const nowIso = new Date().toISOString();
  const subtotal = Number(b.subtotal ?? ord.basic_value ?? ord.total_order_value ?? ord.order_value ?? 0);
  const tax_amount = Number(b.tax_amount ?? ord.tax_amount ?? 0);
  const grand_total = Number(b.grand_total ?? (subtotal + tax_amount));

  const amc = ord.amc_contract_id ? (db.amcs || []).find((a) => Number(a.id) === Number(ord.amc_contract_id)) : null;
  const cust = (db.customers || []).find((c) => Number(c.id) === Number(ord.customer_id));
  const inv = {
    id: nextId(),
    invoice_no: nextSeq("INVOICE", ord.financial_year),
    order_id: ord.id,
    customer_id: ord.customer_id,
    amc_contract_id: ord.amc_contract_id || null,
    billing_schedule_id: b.billing_schedule_id ? Number(b.billing_schedule_id) : null,
    business_segment_id: b.business_segment_id ? Number(b.business_segment_id) : (ord.business_segment_id || amc?.business_segment_id || null),
    business_segment: b.business_segment || ord.business_segment || amc?.business_segment || null,
    industry: b.industry || ord.industry || amc?.industry || cust?.industry || "",
    revenue_type: b.revenue_type || ord.revenue_type || amc?.revenue_type || (ord.order_type === "Trading" ? "Product Sale" : ord.order_type === "AMC" ? "AMC" : ord.order_type === "Service" ? "Service" : "Project"),
    enquiry_id: ord.enquiry_id || null,
    quotation_id: ord.quotation_id || null,
    project_name: ord.project_name || amc?.project_name || "",
    invoice_date: b.invoice_date || nowIso.slice(0, 10),
    due_date: b.due_date || b.invoice_date || nowIso.slice(0, 10),
    currency: b.currency || ord.order_currency || ord.currency || "INR",
    subtotal: Number(subtotal.toFixed(2)),
    tax_amount: Number(tax_amount.toFixed(2)),
    grand_total: Number(grand_total.toFixed(2)),
    paid_amount: 0,
    received_amount: 0,
    status: "UNPAID",
    workflow_status: "PENDING",
    notes: b.notes || b.remarks || "",
    created_by: req.ctx.user.id,
    created_at: nowIso,
  };
  db.invoices.unshift(inv);

  if (b.workflow_status && b.workflow_status !== "PENDING") {
    const tOut = transitionInvoiceWorkflow(inv, b.workflow_status, req.ctx, b.remarks);
    if (!tOut.ok) return res.status(tOut.status || 400).json({ detail: tOut.detail });
  } else {
    addAudit(req.ctx.user, "accounts", "CREATE_INVOICE", inv.invoice_no, ord.order_no, null, { grand_total: inv.grand_total }, b.remarks, req.ctx.ip);
    saveNow();
  }
  res.json({ ok: true, invoice: inv, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.put("/workflow/invoices/:id/stage", authRequired, (req, res) => {
  if (!(req.ctx.can("accounts", "edit") || req.ctx.can("accounts", "approve") || req.ctx.dept.code === "ACC" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Accounts access required" });
  }
  const inv = (db.invoices || []).find((i) => !i.deleted_at && i.id === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const target = req.body?.workflow_status || req.body?.stage;
  if (["APPROVED", "GENERATED", "CANCELLED"].includes(String(target).toUpperCase())) {
    if (!(req.ctx.can("accounts", "approve") || req.ctx.role.level === "HEAD" || req.ctx.dept.code === "ACC" || req.ctx.isAdmin())) {
      return res.status(403).json({ detail: "Permission denied for invoice approval stage" });
    }
  }
  const out = transitionInvoiceWorkflow(inv, target, req.ctx, req.body?.remarks);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json({
    ok: true,
    invoice: out.invoice,
    workflow: out.order ? buildOrderWorkflowSummary(out.order, req.ctx) : null,
  });
});

// --- Trading Step 6 & 7: Dispatch Execution & Order Completion ---
router.post("/workflow/orders/:id/dispatch", authRequired, upload.array("files", 10), (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("dispatch", "create") || req.ctx.can("dispatch", "edit") || req.ctx.dept.code === "DSP" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Dispatch access required" });
  }
  let payload = req.body || {};
  if (typeof payload.items === "string") {
    try { payload.items = JSON.parse(payload.items); } catch { payload.items = []; }
  }
  if (payload.override_gate && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Management/Admin can override dispatch gates" });
  }
  if (payload.credit_override && !(req.ctx.isAdmin() || req.ctx.dept?.code === "ACC")) {
    return res.status(403).json({ detail: "Only Accounts, Management, or Admin can override Credit Hold" });
  }
  const out = processOrderDispatch(ord, payload, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });

  if (Array.isArray(req.files) && req.files.length > 0) {
    attachSupportingFiles(ord, req.files, {
      module_stage: "DISPATCH",
      doc_category: payload.doc_category || "DISPATCH_CHALLAN_EWAY",
      title: `Dispatch ${out.dispatch_note.dn_no}`,
      remarks: payload.remarks || `Challan ${payload.challan_no || ""}`,
      userId: req.ctx.user.id,
    });
    saveNow();
  }
  res.json({
    ok: true,
    dispatch_note: out.dispatch_note,
    stock_status: out.stock_status,
    workflow: buildOrderWorkflowSummary(ord, req.ctx),
  });
});

// --- Module 3: AMC Contract, Service Schedule, Visits & Periodic Billing ---
router.post("/workflow/orders/:id/amc-contract", authRequired, (req, res) => {
  const ord = resolveOrder(req, res);
  if (!ord) return;
  if (!(req.ctx.can("amc", "create") || req.ctx.can("service", "edit") || req.ctx.dept.code === "SRV" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Service/AMC access required" });
  }
  const amc = ensureAmcContractForOrder(ord, req.ctx, req.body || {});
  res.json({ ok: true, amc, workflow: buildOrderWorkflowSummary(ord, req.ctx) });
});

router.put("/workflow/amc/:id/assign", authRequired, (req, res) => {
  if (!(req.ctx.can("amc", "edit") || req.ctx.can("service", "edit") || req.ctx.dept.code === "SRV" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Service access required" });
  }
  const amc = (db.amcs || []).find((a) => a.id === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found" });
  const updated = assignAmcResources(amc, req.body || {}, req.ctx);
  const ord = updated.order_id ? db.orders.find((o) => o.id === Number(updated.order_id) && !o.deleted_at) : null;
  res.json({ ok: true, amc: updated, workflow: ord ? buildOrderWorkflowSummary(ord, req.ctx) : null });
});

router.post("/workflow/amc/:id/generate-schedule", authRequired, (req, res) => {
  if (!(req.ctx.can("amc", "edit") || req.ctx.can("service", "edit") || req.ctx.dept.code === "SRV" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Service access required" });
  }
  const amc = (db.amcs || []).find((a) => a.id === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found" });
  const out = generateAmcSchedule(amc, req.ctx, req.body || {});
  res.json({ ok: true, ...out });
});

router.post("/workflow/amc/:id/visits", authRequired, upload.array("files", 10), (req, res) => {
  if (!(req.ctx.can("amc", "edit") || req.ctx.can("service", "edit") || req.ctx.dept.code === "SRV" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied: Service access required" });
  }
  const amc = (db.amcs || []).find((a) => a.id === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found" });
  const payload = { ...(req.body || {}) };
  if (Array.isArray(req.files) && req.files.length > 0) {
    payload.report_filename = req.files[0].originalname;
  }
  const out = recordAmcVisit(amc, payload, req.ctx);
  const ord = amc.order_id ? db.orders.find((o) => o.id === Number(amc.order_id) && !o.deleted_at) : null;
  if (ord && Array.isArray(req.files) && req.files.length > 0) {
    attachSupportingFiles(ord, req.files, {
      module_stage: "AMC",
      doc_category: payload.doc_category || "AMC_SERVICE_REPORT",
      title: `${out.visit.visit_no} Service Report`,
      remarks: payload.technician_notes || "",
      userId: req.ctx.user.id,
    });
    saveNow();
  }
  res.json({ ok: true, visit: out.visit, amc: out.amc, workflow: ord ? buildOrderWorkflowSummary(ord, req.ctx) : null });
});

router.post("/workflow/amc/:id/billing-schedules", authRequired, (req, res) => {
  if (!(req.ctx.can("amc", "edit") || req.ctx.can("accounts", "edit") || req.ctx.dept.code === "SRV" || req.ctx.dept.code === "ACC" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  const amc = (db.amcs || []).find((a) => a.id === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found" });
  const milestone = createAmcBillingMilestone(amc, req.body || {}, req.ctx);
  res.json({ ok: true, milestone });
});

router.post("/workflow/amc/billing-schedules/:milestoneId/trigger-invoice", authRequired, (req, res) => {
  if (!(req.ctx.can("amc", "edit") || req.ctx.can("service", "edit") || req.ctx.can("accounts", "create") || ["SRV", "ACC"].includes(req.ctx.dept.code) || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  const milestone = (db.amcBillingSchedules || []).find((m) => m.id === Number(req.params.milestoneId));
  if (!milestone) return res.status(404).json({ detail: "AMC billing milestone not found" });
  const out = triggerAmcBillingToAccounts(milestone, req.ctx, req.body || {});
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  const ord = out.amc.order_id ? db.orders.find((o) => o.id === Number(out.amc.order_id) && !o.deleted_at) : null;
  res.json({ ok: true, invoice: out.invoice, milestone: out.milestone, workflow: ord ? buildOrderWorkflowSummary(ord, req.ctx) : null });
});

router.post("/workflow/amc/:id/close", authRequired, (req, res) => {
  if (!(req.ctx.can("amc", "edit") || req.ctx.can("service", "approve") || req.ctx.dept.code === "SRV" || req.ctx.isAdmin())) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  const amc = (db.amcs || []).find((a) => a.id === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found" });
  const out = closeAmcContract(amc, req.ctx, req.body?.remarks);
  res.json({ ok: true, amc: out.amc, workflow: out.order ? buildOrderWorkflowSummary(out.order, req.ctx) : null });
});

module.exports = router;
