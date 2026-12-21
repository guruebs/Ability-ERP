"use strict";

const crypto = require("crypto");
const zlib = require("zlib");
const bcrypt = require("bcryptjs");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { ZipArchive } = require("archiver");
const { db, nextId, nextSeq, renderSeqNumber, getDefaultFyCode, ensureOrderQrToken, addAudit, saveNow, scheduleSave, saveUploadBuffer, readStoredFile } = require("../store");
const { resolveRequestOrigin, buildQrTargetUrl, renderQrPngBuffer } = require("../qrHelper");
const { authRequired, requirePerm, userBrief } = require("../security");
const { generateStandardDocPdf, generatePackingListPdf, fmtINR } = require("../pdf");
const { buildPackingListData, normalizePackingItems } = require("../packingList");
const { orderInrEquivalent, orderOriginalTotal, parseScaled, scaledToNumber, getCurrencyDecimals } = require("../orderCatalog");
const { transitionInvoiceWorkflow, classifyWorkflowType } = require("../workflowEngine");

const { resolveSegment, validateRevenueType } = require("../segmentTargetEngine");
const { getEffectiveEmailConfig, queueErpEmailAsync } = require("../mailEngine");

const router = express.Router();
router.use(authRequired);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

function serializeInvoice(inv) {
  const cust = db.customers.find((c) => c.id === inv.customer_id);
  const ord = inv.order_id ? db.orders.find((o) => o.id === inv.order_id) : null;
  const amc = inv.amc_contract_id ? (db.amcs || []).find((a) => Number(a.id) === Number(inv.amc_contract_id)) : null;
  const so = inv.service_order_id ? (db.serviceOrders || []).find((s) => Number(s.id) === Number(inv.service_order_id)) : null;
  const businessSegmentId = inv.business_segment_id ?? ord?.business_segment_id ?? amc?.business_segment_id ?? so?.business_segment_id ?? null;
  const businessSegment = inv.business_segment ?? ord?.business_segment ?? amc?.business_segment ?? so?.business_segment ?? null;
  const industry = inv.industry ?? ord?.industry ?? amc?.industry ?? so?.industry ?? cust?.industry ?? "";
  const revenueType = inv.revenue_type ?? ord?.revenue_type ?? (amc ? (amc.revenue_type || "AMC") : null) ?? so?.revenue_type ?? null;
  const grand = Number(inv.grand_total || 0);
  const paid = Number(inv.received_amount ?? inv.paid_amount ?? 0);
  const balance = Math.max(0, grand - paid);
  return {
    ...inv,
    customer_name: cust?.name || "Customer",
    order_no: ord?.order_no || null,
    business_segment_id: businessSegmentId,
    business_segment: businessSegment,
    industry,
    revenue_type: revenueType,
    project_name: inv.project_name || ord?.project_name || amc?.project_name || so?.project_name || "",
    invoice_type: inv.invoice_type || "TAX",
    workflow_status: inv.workflow_status || (inv.status === "PAID" ? "FULLY_PAID" : inv.status === "PARTIAL" ? "PARTIALLY_PAID" : "PENDING"),
    received_amount: paid,
    paid_amount: paid,
    balance,
  };
}

function recomputeInvoicePaid(inv) {
  const sum = db.receipts
    .filter((r) => !r.deleted_at && r.invoice_id === inv.id)
    .reduce((a, r) => a + Number(r.amount || 0), 0);
  inv.paid_amount = sum;
  inv.received_amount = sum;
  if (sum <= 0) {
    inv.status = "UNPAID";
  } else if (sum >= Number(inv.grand_total || 0)) {
    inv.status = "PAID";
    inv.workflow_status = "FULLY_PAID";
  } else {
    inv.status = "PARTIAL";
    inv.workflow_status = "PARTIALLY_PAID";
  }
  if (inv.billing_schedule_id) {
    const bs = (db.amcBillingSchedules || []).find((m) => m.id === Number(inv.billing_schedule_id));
    if (bs) bs.status = inv.status === "PAID" ? "PAID" : "INVOICED";
  }
}

function agingBuckets(records, amountFn) {
  const buckets = { current: 0, "0_30": 0, "31_60": 0, "61_90": 0, "90_plus": 0 };
  const details = [];
  const now = Date.now();
  for (const r of records) {
    const bal = Number(amountFn(r) || 0);
    if (bal <= 0) continue;
    const dueMs = r.due_date ? new Date(r.due_date).getTime() : now;
    const days = Math.floor((now - dueMs) / 86400000);
    let bucket = "current";
    if (days > 90) bucket = "90_plus";
    else if (days > 60) bucket = "61_90";
    else if (days > 30) bucket = "31_60";
    else if (days > 0) bucket = "0_30";
    buckets[bucket] += bal;
    details.push({ ...r, balance: bal, days_overdue: Math.max(0, days), bucket });
  }
  return { buckets, details };
}

// ---------- Accounts (AR / AP) ----------
router.get("/accounts/invoices", requirePerm("accounts", "view"), (req, res) => {
  res.json(db.invoices.filter((i) => !i.deleted_at).map(serializeInvoice));
});

router.post("/accounts/invoices", requirePerm("accounts", "create"), (req, res) => {
  const b = req.body || {};
  const items = (b.items || []).map((it, idx) => ({
    id: nextId(),
    line_no: idx + 1,
    description: it.description,
    quantity: Number(it.quantity || 1),
    unit: it.unit || "Nos",
    unit_price: Number(it.unit_price || 0),
    amount: Number(it.quantity || 1) * Number(it.unit_price || 0),
  }));
  const subtotal = items.reduce((a, i) => a + i.amount, 0);
  const tax = Math.round((subtotal * Number(b.gst_percent ?? 18)) / 100);
  const fy = b.financial_year || getDefaultFyCode();
  const ord = b.order_id ? db.orders.find((o) => o.id === Number(b.order_id)) : null;
  if (ord && classifyWorkflowType(ord) === "TRADING" && !ord.packing_confirmed && !(b.override_packing_gate && req.ctx.isAdmin())) {
    return res.status(400).json({
      detail: "Dispatch team must confirm material is packed & ready for dispatch before Accounts can proceed with invoicing.",
    });
  }
  const amc = b.amc_contract_id ? (db.amcs || []).find((a) => Number(a.id) === Number(b.amc_contract_id)) : null;
  const so = b.service_order_id ? (db.serviceOrders || []).find((s) => Number(s.id) === Number(b.service_order_id)) : null;
  const cust = db.customers.find((c) => c.id === Number(b.customer_id || ord?.customer_id || amc?.customer_id || so?.customer_id));

  let businessSegmentId = ord?.business_segment_id || amc?.business_segment_id || so?.business_segment_id || null;
  let businessSegment = ord?.business_segment || amc?.business_segment || so?.business_segment || null;
  if (b.business_segment || b.business_segment_id) {
    const segRes = resolveSegment(db, { business_segment_id: b.business_segment_id, business_segment: b.business_segment }, { allowInactive: false });
    if (!segRes.ok) return res.status(400).json({ detail: segRes.error });
    businessSegmentId = segRes.segment.id;
    businessSegment = segRes.segment.name;
  }
  let revenueType = b.revenue_type ?? ord?.revenue_type ?? amc?.revenue_type ?? so?.revenue_type ?? null;
  if (b.revenue_type !== undefined && String(b.revenue_type || "").trim() !== "") {
    const revRes = validateRevenueType(b.revenue_type);
    if (!revRes.ok) return res.status(400).json({ detail: revRes.error });
    revenueType = revRes.value;
  }
  const industry = b.industry ?? ord?.industry ?? amc?.industry ?? so?.industry ?? cust?.industry ?? "";

  const inv = {
    id: nextId(),
    invoice_no: nextSeq("INVOICE", fy),
    financial_year: fy,
    customer_id: Number(b.customer_id || ord?.customer_id || amc?.customer_id || so?.customer_id),
    order_id: b.order_id ? Number(b.order_id) : null,
    amc_contract_id: b.amc_contract_id ? Number(b.amc_contract_id) : null,
    service_order_id: b.service_order_id ? Number(b.service_order_id) : null,
    enquiry_id: b.enquiry_id ? Number(b.enquiry_id) : (ord?.enquiry_id || null),
    quotation_id: b.quotation_id ? Number(b.quotation_id) : (ord?.quotation_id || null),
    business_segment_id: businessSegmentId,
    business_segment: businessSegment,
    industry,
    revenue_type: revenueType,
    project_name: b.project_name || ord?.project_name || amc?.project_name || so?.project_name || "",
    invoice_type: b.invoice_type || "TAX",
    currency: b.currency || ord?.order_currency || ord?.currency || "INR",
    invoice_date: b.invoice_date || new Date().toISOString().slice(0, 10),
    due_date: b.due_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    subtotal,
    tax_amount: tax,
    grand_total: subtotal + tax,
    paid_amount: 0,
    received_amount: 0,
    status: "UNPAID",
    workflow_status: b.workflow_status || "PENDING",
    narration: b.narration || "",
    items,
  };
  db.invoices.unshift(inv);
  if (inv.workflow_status && inv.workflow_status !== "PENDING") {
    transitionInvoiceWorkflow(inv, inv.workflow_status, req.ctx, b.narration || "Invoice created");
  }
  scheduleSave();
  res.status(201).json(serializeInvoice(inv));
});

router.get("/accounts/invoices/from-dn/:dnId/preview", requirePerm("accounts", "view"), (req, res) => {
  const dn = db.dispatchNotes.find((d) => d.id === Number(req.params.dnId));
  if (!dn) return res.status(404).json({ detail: "Dispatch note not found" });
  const ord = db.orders.find((o) => o.id === dn.order_id);
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  res.json({
    dn_id: dn.id,
    dn_no: dn.dn_no,
    order_id: dn.order_id,
    customer_id: ord?.customer_id || null,
    customer_name: cust?.name || "",
    lines: (dn.items || ord?.items || []).map((it, idx) => ({
      line_no: idx + 1,
      description: it.description,
      quantity: it.quantity || 1,
      unit: it.unit || "Nos",
      unit_price: it.unit_price || 0,
    })),
  });
});

router.post("/accounts/invoices/from-dn/:dnId", requirePerm("accounts", "create"), (req, res) => {
  const dn = db.dispatchNotes.find((d) => d.id === Number(req.params.dnId));
  if (!dn) return res.status(404).json({ detail: "Dispatch note not found" });
  const ord = db.orders.find((o) => o.id === dn.order_id);
  const priceMap = new Map((req.body?.prices || []).map((p) => [Number(p.line_no), Number(p.unit_price || 0)]));
  const items = (dn.items || ord?.items || []).map((it, idx) => {
    const ln = idx + 1;
    const price = priceMap.has(ln) ? priceMap.get(ln) : Number(it.unit_price || 0);
    const qty = Number(it.quantity || 1);
    return { id: nextId(), line_no: ln, description: it.description, quantity: qty, unit: it.unit || "Nos", unit_price: price, amount: qty * price };
  });
  const subtotal = items.reduce((a, i) => a + i.amount, 0);
  const tax = Math.round(subtotal * 0.18);
  const fy = ord?.financial_year || getDefaultFyCode();
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const inv = {
    id: nextId(),
    invoice_no: nextSeq("INVOICE", fy),
    financial_year: fy,
    customer_id: ord?.customer_id || 1,
    order_id: ord?.id || null,
    dn_id: dn.id,
    enquiry_id: ord?.enquiry_id || null,
    quotation_id: ord?.quotation_id || null,
    business_segment_id: ord?.business_segment_id || null,
    business_segment: ord?.business_segment || null,
    industry: ord?.industry || cust?.industry || "",
    revenue_type: ord?.revenue_type || (ord?.order_type === "Trading" ? "Product Sale" : "Project"),
    project_name: ord?.project_name || "",
    invoice_type: "TAX",
    invoice_date: new Date().toISOString().slice(0, 10),
    due_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    subtotal,
    tax_amount: tax,
    grand_total: subtotal + tax,
    paid_amount: 0,
    received_amount: 0,
    status: "UNPAID",
    items,
  };
  db.invoices.unshift(inv);
  scheduleSave();
  res.status(201).json(serializeInvoice(inv));
});

router.get("/accounts/invoices/:id/pdf", requirePerm("accounts", "download"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const cust = db.customers.find((c) => c.id === inv.customer_id);
  const buf = await generateStandardDocPdf({
    docTitle: "TAX INVOICE",
    docNo: inv.invoice_no,
    docDate: inv.invoice_date,
    status: inv.status,
    partyLabel: "Billed To",
    partyName: cust?.name || "Customer",
    partyLines: [cust?.address || "", cust?.gstin ? `GSTIN: ${cust.gstin}` : ""],
    items: inv.items || [],
    totals: [
      { label: "Subtotal", value: fmtINR(inv.subtotal) },
      { label: "GST", value: fmtINR(inv.tax_amount) },
      { label: "Grand Total", value: fmtINR(inv.grand_total), bold: true },
    ],
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${inv.invoice_no.replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

function resolveInvoicePackingContext(inv) {
  const dn =
    (inv.dn_id ? (db.dispatchNotes || []).find((d) => !d.deleted_at && Number(d.id) === Number(inv.dn_id)) : null) ||
    (inv.order_id ? (db.dispatchNotes || []).find((d) => !d.deleted_at && Number(d.order_id) === Number(inv.order_id)) : null) ||
    null;
  const ord = inv.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(inv.order_id)) : null;
  const cust = (db.customers || []).find((c) => Number(c.id) === Number(inv.customer_id)) || null;
  const mergedDn = dn || {
    ...(inv.packing_meta || {}),
    items: (inv.packing_meta && Array.isArray(inv.packing_meta.items) ? inv.packing_meta.items : inv.items) || [],
  };
  return { dn, mergedDn, ord, cust };
}

router.get("/accounts/invoices/:id/packing-list", requirePerm("accounts", "view"), (req, res) => {
  const inv = db.invoices.find((i) => i.id === Number(req.params.id) && !i.deleted_at);
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const { mergedDn, ord, cust } = resolveInvoicePackingContext(inv);
  res.json(buildPackingListData({ dn: mergedDn, invoice: inv, order: ord, customer: cust, settings: db.settings }));
});

router.put("/accounts/invoices/:id/packing-list", requirePerm("accounts", "edit"), (req, res) => {
  const inv = db.invoices.find((i) => i.id === Number(req.params.id) && !i.deleted_at);
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const b = req.body || {};
  const { dn, ord, cust } = resolveInvoicePackingContext(inv);
  const target = dn || (inv.packing_meta = inv.packing_meta || {});
  const fields = [
    "packing_list_no", "package_unit", "total_packages", "transporter", "lr_no", "vehicle_no",
    "consignee_name", "consignee_address", "consignee_gstin", "consignee_contact", "consignee_phone",
    "buyer_name", "buyer_address", "buyer_gstin", "invoice_no", "invoice_date",
  ];
  for (const k of fields) {
    if (b[k] !== undefined) {
      target[k] = k === "total_packages" ? (b[k] === "" || b[k] === null ? null : Number(b[k])) : b[k];
    }
  }
  if (Array.isArray(b.items)) {
    target.items = normalizePackingItems(b.items);
  }
  saveNow();
  res.json(buildPackingListData({ dn: target, invoice: inv, order: ord, customer: cust, settings: db.settings }));
});

router.get("/accounts/invoices/:id/packing-list/pdf", requirePerm("accounts", "download"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === Number(req.params.id) && !i.deleted_at);
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const { mergedDn, ord, cust } = resolveInvoicePackingContext(inv);
  const pl = buildPackingListData({ dn: mergedDn, invoice: inv, order: ord, customer: cust, settings: db.settings });
  const buf = await generatePackingListPdf(pl, db.settings);
  const fnameBase = String(pl.invoice_no || inv.invoice_no || `INV_${inv.id}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Packing_List_${fnameBase}.pdf"`);
  res.send(buf);
});

router.get("/accounts/receipts", requirePerm("accounts", "view"), (req, res) => {
  res.json(
    db.receipts.filter((r) => !r.deleted_at).map((r) => {
      const cust = db.customers.find((c) => c.id === r.customer_id);
      const inv = r.invoice_id ? db.invoices.find((i) => i.id === r.invoice_id) : null;
      const ord = (r.order_id || inv?.order_id) ? db.orders.find((o) => o.id === (r.order_id || inv?.order_id)) : null;
      return {
        ...r,
        customer_name: cust?.name || "Customer",
        invoice_no: inv?.invoice_no || null,
        order_id: r.order_id || inv?.order_id || null,
        order_no: ord?.order_no || null,
        business_segment_id: r.business_segment_id || inv?.business_segment_id || ord?.business_segment_id || null,
        business_segment: r.business_segment || inv?.business_segment || ord?.business_segment || null,
        industry: r.industry || inv?.industry || ord?.industry || cust?.industry || "",
        revenue_type: r.revenue_type || inv?.revenue_type || ord?.revenue_type || null,
      };
    })
  );
});

router.post("/accounts/receipts", requirePerm("accounts", "create"), (req, res) => {
  const b = req.body || {};
  const inv = b.invoice_id ? db.invoices.find((i) => i.id === Number(b.invoice_id)) : null;
  const ord = (b.order_id || inv?.order_id) ? db.orders.find((o) => o.id === Number(b.order_id || inv?.order_id)) : null;
  const cust = db.customers.find((c) => c.id === Number(b.customer_id || inv?.customer_id || ord?.customer_id));
  const invSer = inv ? serializeInvoice(inv) : null;
  const row = {
    id: nextId(),
    receipt_no: nextSeq("RECEIPT", getDefaultFyCode()),
    customer_id: Number(b.customer_id || inv?.customer_id || ord?.customer_id),
    invoice_id: b.invoice_id ? Number(b.invoice_id) : null,
    order_id: b.order_id ? Number(b.order_id) : (inv?.order_id || null),
    business_segment_id: b.business_segment_id ? Number(b.business_segment_id) : (invSer?.business_segment_id || ord?.business_segment_id || null),
    business_segment: b.business_segment || invSer?.business_segment || ord?.business_segment || null,
    industry: b.industry || invSer?.industry || ord?.industry || cust?.industry || "",
    revenue_type: b.revenue_type || invSer?.revenue_type || ord?.revenue_type || null,
    receipt_date: b.receipt_date || new Date().toISOString().slice(0, 10),
    amount: Number(b.amount || 0),
    mode: b.mode || "NEFT",
    reference: b.reference || "",
  };
  db.receipts.unshift(row);
  if (row.invoice_id && inv) {
    recomputeInvoicePaid(inv);
  }
  scheduleSave();
  res.status(201).json(row);
});

router.patch("/accounts/receipts/:id", requirePerm("accounts", "edit"), (req, res) => {
  const r = db.receipts.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "Receipt not found" });
  const prevInvId = r.invoice_id;
  Object.assign(r, req.body || {}, { id: r.id });
  if (prevInvId) {
    const prevInv = db.invoices.find((i) => i.id === prevInvId);
    if (prevInv) recomputeInvoicePaid(prevInv);
  }
  if (r.invoice_id) {
    const inv = db.invoices.find((i) => i.id === Number(r.invoice_id));
    if (inv) recomputeInvoicePaid(inv);
  }
  scheduleSave();
  res.json(r);
});

router.get("/accounts/vendor-bills", requirePerm("accounts", "view"), (req, res) => {
  res.json(
    db.vendorBills.filter((b) => !b.deleted_at).map((b) => {
      const v = db.vendors.find((x) => x.id === b.vendor_id);
      return { ...b, vendor_name: v?.name || "Vendor", balance: Math.max(0, Number(b.grand_total || 0) - Number(b.paid_amount || 0)) };
    })
  );
});

router.post("/accounts/vendor-bills", requirePerm("accounts", "create"), (req, res) => {
  const b = req.body || {};
  const subtotal = Number(b.subtotal || 0);
  const gst = Number(b.gst_percent ?? 18);
  const tax = Math.round((subtotal * gst) / 100);
  const row = {
    id: nextId(),
    bill_no: b.vendor_ref_no || `BILL-${nextId()}`,
    vendor_id: Number(b.vendor_id),
    po_id: b.po_id ? Number(b.po_id) : null,
    bill_date: b.bill_date || new Date().toISOString().slice(0, 10),
    due_date: b.due_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    subtotal,
    tax_amount: tax,
    grand_total: subtotal + tax,
    paid_amount: 0,
    status: "UNPAID",
    notes: b.notes || "",
  };
  db.vendorBills.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.post("/accounts/vendor-bills/:id/pay", requirePerm("accounts", "edit"), (req, res) => {
  const b = db.vendorBills.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "Vendor bill not found" });
  const amt = Number(req.body?.amount ?? Number(b.grand_total || 0) - Number(b.paid_amount || 0));
  b.paid_amount = Number(b.paid_amount || 0) + amt;
  b.status = b.paid_amount >= Number(b.grand_total || 0) ? "PAID" : "PARTIAL";
  scheduleSave();
  res.json(b);
});

router.get("/accounts/ar-aging", requirePerm("accounts", "view"), (req, res) => {
  const rows = db.invoices.filter((i) => !i.deleted_at).map((i) => {
    const ser = serializeInvoice(i);
    const cust = db.customers.find((c) => c.id === Number(i.customer_id));
    return {
      ...ser,
      credit_hold: Boolean(cust?.credit_hold),
      credit_hold_reason: cust?.credit_hold_reason || "",
      credit_limit: cust?.credit_limit ?? null,
    };
  });
  res.json(agingBuckets(rows, (i) => i.balance));
});

router.get("/accounts/ap-aging", requirePerm("accounts", "view"), (req, res) => {
  const rows = db.vendorBills.filter((b) => !b.deleted_at).map((b) => {
    const v = db.vendors.find((x) => x.id === b.vendor_id);
    return { ...b, vendor_name: v?.name || "Vendor", balance: Math.max(0, Number(b.grand_total || 0) - Number(b.paid_amount || 0)) };
  });
  res.json(agingBuckets(rows, (b) => b.balance));
});

// ---------- Financial Years, Document Sequences, Opening Balances & MIS/Reports ----------
router.get("/finance/options", (req, res) => {
  const defaultCode = db.financialYears.find((f) => f.is_default)?.code || "2026-27";
  const todayCode = db.financialYears.find((f) => f.is_current)?.code || defaultCode;
  const activeFy = db.userFyPref.get(req.ctx.user.id) || defaultCode;
  res.json({
    selected_code: activeFy,
    years: db.financialYears,
    default_code: defaultCode,
    today_code: todayCode,
    active_fy: activeFy,
    financial_years: db.financialYears,
    can_manage: req.ctx.can("finance_admin", "edit"),
  });
});

router.put("/me/financial-year", (req, res) => {
  const code = String(req.body?.fy_code || req.body?.code || "2026-27");
  db.userFyPref.set(req.ctx.user.id, code);
  scheduleSave();
  res.json({ ok: true, fy_code: code });
});

const DOC_SEQ_META = {
  SALES_ORDER: { label: "Sales Order", scope: "FY", code_segment: "SO", notes: "Sales order / customer PO reference numbering" },
  QUOTATION: { label: "Quotation", scope: "FY", code_segment: "QTN", notes: "Technical and commercial quotation numbering" },
  ENQUIRY: { label: "Sales Enquiry", scope: "FY", code_segment: "ENQ", notes: "CRM enquiry numbering" },
  LEAD: { label: "CRM Lead", scope: "FY", code_segment: "LEAD", notes: "CRM lead numbering" },
  PROJECT: { label: "Project Code", scope: "FY", code_segment: "PRJ", notes: "Project tracking code sequence" },
  BOQ: { label: "Bill of Quantities", scope: "FY", code_segment: "BOQ", notes: "Engineering BOQ revision numbering" },
  BOM: { label: "Bill of Materials", scope: "FY", code_segment: "BOM", notes: "Manufacturing BOM numbering" },
  DRAWING: { label: "Engineering Drawing", scope: "FY", code_segment: "DWG", notes: "Drawing register numbering" },
  DOCUMENT: { label: "Control Document", scope: "FY", code_segment: "DOC", notes: "Uploaded control document numbering" },
  RFQ: { label: "Purchase RFQ", scope: "FY", code_segment: "RFQ", notes: "Request for quotation to vendors" },
  PR: { label: "Purchase Requisition", scope: "FY", code_segment: "PR", notes: "Internal material requisition sequence" },
  PURCHASE_ORDER: { label: "Purchase Order", scope: "FY", code_segment: "PO", notes: "Vendor purchase order numbering" },
  GRN: { label: "Goods Receipt Note", scope: "FY", code_segment: "GRN", notes: "Stores inward GRN numbering" },
  JOB_CARD: { label: "Production Job Card", scope: "FY", code_segment: "JOB", notes: "Shop-floor production job card numbering" },
  MATERIAL_ISSUE: { label: "Material Issue Slip", scope: "FY", code_segment: "ISS", notes: "Stores material issue slip numbering" },
  MATERIAL_RETURN: { label: "Material Return Note", scope: "FY", code_segment: "RET", notes: "Stores material return note numbering" },
  QA_REPORT: { label: "QA / FAT Report", scope: "FY", code_segment: "QA", notes: "Internal QC and customer FAT reports" },
  DISPATCH: { label: "Dispatch Note", scope: "FY", code_segment: "DN", notes: "Finished goods dispatch note" },
  CHALLAN: { label: "Delivery Challan", scope: "FY", code_segment: "DC", notes: "Returnable / non-returnable challan" },
  PROFORMA: { label: "Proforma Invoice", scope: "FY", code_segment: "PI", notes: "Advance and full PI numbering" },
  INVOICE: { label: "Tax / Advance Invoice", scope: "FY", code_segment: "INV", notes: "GST sales invoice sequence" },
  RECEIPT: { label: "Payment Receipt", scope: "FY", code_segment: "RCPT", notes: "Customer payment receipt voucher" },
  SERVICE: { label: "Service Ticket", scope: "FY", code_segment: "SRV", notes: "Field service & commissioning ticket" },
  COMMISSIONING: { label: "Commissioning Report", scope: "FY", code_segment: "COMM", notes: "Site commissioning report numbering" },
  WARRANTY: { label: "Warranty Certificate", scope: "FY", code_segment: "WARR", notes: "Customer warranty certificate numbering" },
  AMC: { label: "AMC Contract", scope: "FY", code_segment: "AMC", notes: "Annual maintenance contract numbering" },
  EXPENSE: { label: "Expense Claim", scope: "FY", code_segment: "EXP", notes: "Employee expense claim numbering" },
  CUSTOMER: { label: "Customer Code", scope: "GLOBAL", code_segment: "CUST", notes: "Customer master code numbering" },
  VENDOR: { label: "Vendor Code", scope: "GLOBAL", code_segment: "VND", notes: "Vendor master code numbering" },
  ITEM: { label: "Inventory Item Code", scope: "GLOBAL", code_segment: "INV", notes: "Inventory part/item code numbering" },
  MFG_WO: { label: "Manufacturing Work Order", scope: "FY", code_segment: "MWO", notes: "Manufacturing work order sequence" },
  BATCH: { label: "Production Batch", scope: "FY", code_segment: "BAT", notes: "Production batch numbering" },
  QC_INSP: { label: "Quality Inspection", scope: "FY", code_segment: "QCI", notes: "Quality inspection report numbering" },
  FG_RECEIPT: { label: "Finished Goods Receipt", scope: "FY", code_segment: "FGR", notes: "Finished goods transfer receipt numbering" },
  FG_SERIAL: { label: "Finished Product Serial", scope: "FY", code_segment: "FG", notes: "Finished goods unique serial sequence" },
  PACKING_LIST: { label: "Packing List", scope: "FY", code_segment: "PL", notes: "Dispatch packing list sequence" },
  MAT_SCRAP: { label: "Material Scrap Note", scope: "FY", code_segment: "SCR", notes: "Scrapped or rejected material note numbering" },
  TASK: { label: "Internal Task", scope: "FY", code_segment: "TSK", notes: "Internal task manager numbering" },
};

function serializeFy(f) {
  if (!f) return null;
  const code = f.code;
  const salesOrders = db.orders.filter((o) => !o.deleted_at && (o.financial_year === code || (!o.financial_year && code === "2026-27"))).length;
  const invoices = db.invoices.filter((i) => !i.deleted_at && (i.financial_year === code || (!i.financial_year && code === "2026-27"))).length;
  const purchaseOrders = db.purchaseOrders.filter((p) => !p.deleted_at && (p.financial_year === code || (!p.financial_year && code === "2026-27"))).length;
  return {
    ...f,
    status: f.status === "OPEN" ? "ACTIVE" : (f.status || "ACTIVE"),
    transactions: {
      sales_orders: salesOrders,
      invoices,
      purchase_orders: purchaseOrders,
    },
    events: Array.isArray(f.events) ? f.events : [],
  };
}

function recordFyEvent(fy, eventType, user, reason = "") {
  fy.events = Array.isArray(fy.events) ? fy.events : [];
  fy.events.unshift({
    id: nextId(),
    event_type: eventType,
    username: user?.username || "admin",
    reason: reason || "",
    created_at: new Date().toISOString(),
  });
}

function serializeDocSeq(s, fyOverride = null) {
  const meta = DOC_SEQ_META[s.doc_type] || {};
  const padWidth = Number(s.pad_width ?? s.padding ?? 4);
  const seqNum = Math.max(1, Number(s.next_seq || 1));
  const counter = Math.max(0, seqNum - 1);
  const codeSeg = s.code_segment || meta.code_segment || s.doc_type;
  const effFy = fyOverride || s.financial_year || getDefaultFyCode();
  const preview = renderSeqNumber({ ...s, code_segment: codeSeg, pad_width: padWidth }, effFy, seqNum);
  return {
    ...s,
    label: s.label || meta.label || s.doc_type,
    notes: s.notes || meta.notes || `Counter: ${s.doc_type}`,
    sequence_name: s.sequence_name || `${s.doc_type}_${s.financial_year || "GLOBAL"}`,
    scope: s.scope || meta.scope || "FY",
    code_segment: codeSeg,
    prefix: s.prefix || `${codeSeg}-{FY_COMPACT}-`,
    pad_width: padWidth,
    padding: padWidth,
    next_seq: seqNum,
    current_counter: counter,
    company_prefix: db?.settings?.id_prefix || "AASPL",
    next_number_preview: preview,
    is_locked: false,
    is_live: true,
  };
}

function summarizeOpeningBalances(items) {
  const byKind = new Map();
  for (const it of items) {
    const k = it.kind || "OTHER";
    if (!byKind.has(k)) byKind.set(k, { kind: k, amount: 0, count: 0, approved: 0 });
    const row = byKind.get(k);
    row.amount += Number(it.amount || 0);
    row.count += 1;
    if (it.status === "APPROVED") row.approved += 1;
  }
  return Array.from(byKind.values());
}

router.get("/finance/financial-years", requirePerm("finance_admin", "view"), (req, res) => {
  res.json(db.financialYears.map(serializeFy));
});

router.post("/finance/financial-years", requirePerm("finance_admin", "create"), (req, res) => {
  const b = req.body || {};
  let code = b.code;
  if (!code && b.start_date && b.end_date) {
    code = `${String(b.start_date).slice(0, 4)}-${String(b.end_date).slice(2, 4)}`;
  }
  const status = b.activate ? "ACTIVE" : "DRAFT";
  const row = {
    id: nextId(),
    code: code || "2027-28",
    label: b.label || `FY ${code || "2027-28"}`,
    start_date: b.start_date,
    end_date: b.end_date,
    status,
    is_default: false,
    is_current: false,
    notes: b.notes || "",
    events: [],
  };
  recordFyEvent(row, b.activate ? "CREATED_AND_ACTIVATED" : "CREATED_DRAFT", req.ctx.user, b.notes || "");
  db.financialYears.push(row);
  scheduleSave();
  res.status(201).json(serializeFy(row));
});

router.get("/finance/financial-years/:id", requirePerm("finance_admin", "view"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  res.json(serializeFy(fy));
});

router.patch("/finance/financial-years/:id", requirePerm("finance_admin", "edit"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  Object.assign(fy, req.body || {}, { id: fy.id });
  recordFyEvent(fy, "UPDATED", req.ctx.user, req.body?.notes || "");
  scheduleSave();
  res.json(serializeFy(fy));
});

router.post("/finance/financial-years/:id/activate", requirePerm("finance_admin", "edit"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  fy.status = "ACTIVE";
  recordFyEvent(fy, "ACTIVATED", req.ctx.user);
  scheduleSave();
  res.json(serializeFy(fy));
});

router.post("/finance/financial-years/:id/set-default", requirePerm("finance_admin", "edit"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  for (const other of db.financialYears) {
    other.is_default = other.id === fy.id;
    other.is_current = other.id === fy.id;
  }
  recordFyEvent(fy, "SET_AS_DEFAULT", req.ctx.user);
  scheduleSave();
  res.json(serializeFy(fy));
});

router.get("/finance/financial-years/:id/close-checklist", requirePerm("finance_admin", "view"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  const unpaidInvoices = db.invoices.filter((i) => !i.deleted_at && (i.financial_year || "2026-27") === fy.code && i.status !== "PAID");
  const unpaidBills = db.vendorBills.filter((b) => !b.deleted_at && b.status !== "PAID");
  const openOrders = db.orders.filter((o) => !o.deleted_at && (o.financial_year || "2026-27") === fy.code && !["COMPLETED", "CANCELLED", "CLOSED"].includes(o.status));
  const pendingExpenses = db.expenses.filter((e) => !e.deleted_at && ["SUBMITTED", "DRAFT"].includes(e.status));
  const items = [
    {
      key: "unpaid_invoices",
      label: "Unpaid customer invoices",
      hint: "Receivables still open against tax invoices",
      count: unpaidInvoices.length,
      amount: unpaidInvoices.reduce((s, i) => s + Math.max(0, Number(i.grand_total || 0) - Number(i.received_amount ?? i.paid_amount ?? 0)), 0),
    },
    {
      key: "unpaid_bills",
      label: "Unpaid vendor bills",
      hint: "Payables pending settlement with suppliers",
      count: unpaidBills.length,
      amount: unpaidBills.reduce((s, b) => s + Math.max(0, Number(b.grand_total || 0) - Number(b.paid_amount || 0)), 0),
    },
    {
      key: "open_orders",
      label: "Open sales orders",
      hint: "Active orders carried forward to next financial year",
      count: openOrders.length,
      amount: openOrders.reduce((s, o) => s + Number(o.order_value || 0), 0),
    },
    {
      key: "pending_expenses",
      label: "Pending expense claims",
      hint: "Staff expense claims awaiting approval or settlement",
      count: pendingExpenses.length,
      amount: pendingExpenses.reduce((s, e) => s + Number(e.total_amount || 0), 0),
    },
  ];
  const pending_total = items.reduce((s, i) => s + Number(i.count || 0), 0);
  res.json({ fy_code: fy.code, ready: pending_total === 0, pending_total, items });
});

router.post("/finance/financial-years/:id/close", requirePerm("finance_admin", "approve"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  fy.status = "CLOSED";
  fy.closed_at = new Date().toISOString();
  fy.close_reason = req.body?.reason || "Closed";
  recordFyEvent(fy, "CLOSED", req.ctx.user, fy.close_reason);
  scheduleSave();
  res.json(serializeFy(fy));
});

router.post("/finance/financial-years/:id/reopen", requirePerm("finance_admin", "approve"), (req, res) => {
  const fy = db.financialYears.find((f) => f.id === Number(req.params.id));
  if (!fy) return res.status(404).json({ detail: "Financial year not found" });
  fy.status = "ACTIVE";
  fy.closed_at = null;
  recordFyEvent(fy, "REOPENED", req.ctx.user, req.body?.reason || "");
  scheduleSave();
  res.json(serializeFy(fy));
});

router.delete("/finance/financial-years/:id", requirePerm("finance_admin", "delete"), (req, res) => {
  const idx = db.financialYears.findIndex((f) => f.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ detail: "Financial year not found" });
  db.financialYears.splice(idx, 1);
  scheduleSave();
  res.json({ ok: true });
});

router.get("/finance/document-sequences", requirePerm("finance_admin", "view"), (req, res) => {
  const fy = req.query.fy ? String(req.query.fy) : getDefaultFyCode();
  const orderKeys = Object.keys(DOC_SEQ_META);
  const rows = db.documentSequences
    .filter((s) => !fy || s.scope === "GLOBAL" || !s.financial_year || s.financial_year === fy || orderKeys.includes(s.doc_type))
    .map((s) => serializeDocSeq(s, fy));
  const seen = new Set();
  const deduped = [];
  for (const r of rows) {
    if (seen.has(r.doc_type)) continue;
    seen.add(r.doc_type);
    deduped.push(r);
  }
  deduped.sort((a, b) => {
    const ia = orderKeys.indexOf(a.doc_type);
    const ib = orderKeys.indexOf(b.doc_type);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  });
  res.json(deduped);
});

router.patch("/finance/document-sequences/:id", requirePerm("finance_admin", "edit"), (req, res) => {
  const seq = db.documentSequences.find((s) => s.id === Number(req.params.id));
  if (!seq) return res.status(404).json({ detail: "Sequence not found" });
  const b = req.body || {};
  const prevSnapshot = serializeDocSeq(seq);
  const padWidth = Math.max(1, Math.min(10, Number(b.pad_width ?? b.padding ?? seq.pad_width ?? seq.padding ?? 4)));
  const nextCounter = b.next_seq != null ? Math.max(1, Math.floor(Number(b.next_seq) || 1)) : Number(seq.next_seq || 1);
  const oldCode = seq.code_segment || DOC_SEQ_META[seq.doc_type]?.code_segment || seq.doc_type;
  const newCode = b.code_segment != null ? String(b.code_segment).trim() : oldCode;
  let newPrefix = b.prefix !== undefined ? String(b.prefix) : seq.prefix;
  if (b.prefix === undefined && b.code_segment && newPrefix && oldCode && newPrefix.includes(oldCode)) {
    newPrefix = newPrefix.replace(oldCode, newCode);
  }
  Object.assign(seq, {
    code_segment: newCode || oldCode,
    prefix: newPrefix,
    scope: b.scope === "GLOBAL" ? "GLOBAL" : (b.scope === "FY" ? "FY" : (seq.scope || "FY")),
    padding: padWidth,
    pad_width: padWidth,
    next_seq: nextCounter,
    notes: b.notes !== undefined ? String(b.notes) : seq.notes,
  });
  addAudit(req.ctx.user, "finance_admin", "UPDATE_DOC_SEQUENCE", seq.doc_type, null, { preview: prevSnapshot.next_number_preview }, { preview: serializeDocSeq(seq).next_number_preview }, b.reason || "Document format updated", req.ctx.ip);
  scheduleSave();
  res.json(serializeDocSeq(seq, b.fy || getDefaultFyCode()));
});

router.get("/finance/opening-balances", requirePerm("finance_admin", "view"), (req, res) => {
  const fy = String(req.query.fy || "2026-27");
  const fyObj = db.financialYears.find((f) => f.code === fy) || null;
  const pCode = prevFyCode(fy);
  const prevFyObj = pCode ? db.financialYears.find((f) => f.code === pCode) || null : null;
  const items = db.openingBalances.filter((o) => o.fy_code === fy);
  res.json({
    fy: serializeFy(fyObj),
    previous_fy: serializeFy(prevFyObj),
    items,
    summary: summarizeOpeningBalances(items),
  });
});

router.post("/finance/opening-balances", requirePerm("finance_admin", "create"), (req, res) => {
  const row = { id: nextId(), status: "DRAFT", source: "MANUAL", ...req.body, amount: Number(req.body?.amount || 0) };
  db.openingBalances.push(row);
  scheduleSave();
  res.status(201).json(row);
});

router.patch("/finance/opening-balances/:id", requirePerm("finance_admin", "edit"), (req, res) => {
  const o = db.openingBalances.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Opening balance not found" });
  Object.assign(o, req.body || {}, { id: o.id });
  scheduleSave();
  res.json(o);
});

router.delete("/finance/opening-balances/:id", requirePerm("finance_admin", "delete"), (req, res) => {
  const idx = db.openingBalances.findIndex((x) => x.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ detail: "Opening balance not found" });
  db.openingBalances.splice(idx, 1);
  scheduleSave();
  res.json({ ok: true });
});

router.get("/finance/opening-balances/carry-forward/preview", requirePerm("finance_admin", "view"), (req, res) => {
  const fy = String(req.query.fy || "2026-27");
  const targetFy = db.financialYears.find((f) => f.code === fy) || null;
  const pCode = prevFyCode(fy) || "2025-26";
  const sourceFy = db.financialYears.find((f) => f.code === pCode) || null;
  res.json({
    fy,
    source_fy: serializeFy(sourceFy) || { code: pCode, label: `FY ${pCode}` },
    target_fy: serializeFy(targetFy) || { code: fy, label: `FY ${fy}` },
    items: [],
  });
});

router.post("/finance/opening-balances/carry-forward", requirePerm("finance_admin", "create"), (req, res) => {
  const fy = String(req.body?.fy_code || "2026-27");
  const pCode = prevFyCode(fy) || "2025-26";
  res.json({ created: 0, source_fy: pCode });
});

router.post("/finance/opening-balances/approve", requirePerm("finance_admin", "approve"), (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : null;
  const fyCode = req.body?.fy_code ? String(req.body.fy_code) : null;
  let approved = 0;
  for (const o of db.openingBalances) {
    if ((ids && ids.includes(o.id)) || (!ids && (!fyCode || o.fy_code === fyCode))) {
      if (o.status !== "APPROVED") {
        o.status = "APPROVED";
        approved += 1;
      }
    }
  }
  scheduleSave();
  res.json({ approved });
});

function fyBounds(fyCode) {
  const code = String(fyCode || "2026-27");
  const fyObj = db.financialYears.find((f) => f.code === code) || db.financialYears.find((f) => f.is_default) || db.financialYears[0];
  return {
    code: fyObj?.code || code,
    label: fyObj?.label || `FY ${code}`,
    start: fyObj?.start_date || "2026-04-01",
    end: fyObj?.end_date || "2027-03-31",
  };
}

function prevFyCode(fyCode) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(fyCode || "2026-27"));
  if (!m) return null;
  const y1 = Number(m[1]) - 1;
  const y2 = String(y1 + 1).slice(-2);
  return `${y1}-${y2}`;
}

function inDateWindow(isoDate, from, to) {
  if (!isoDate) return false;
  const d = String(isoDate).slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

function computeFyTotals(fyCode, dateFrom = null, dateTo = null) {
  const b = fyBounds(fyCode);
  const from = dateFrom || b.start;
  const to = dateTo || b.end;
  const orders = db.orders.filter((o) => !o.deleted_at && (o.financial_year === b.code || inDateWindow(o.order_date || o.created_at, from, to)));
  const invs = db.invoices.filter((i) => !i.deleted_at && inDateWindow(i.invoice_date || i.created_at, from, to)).map(serializeInvoice);
  const bills = db.vendorBills.filter((v) => !v.deleted_at && inDateWindow(v.bill_date || v.created_at, from, to));
  const pos = db.purchaseOrders.filter((p) => !p.deleted_at && inDateWindow(p.po_date || p.created_at, from, to));
  const exps = db.expenses.filter((e) => !e.deleted_at && inDateWindow(e.submitted_at || e.created_at, from, to)).map(serializeExpense);
  const rcps = db.receipts.filter((r) => !r.deleted_at && inDateWindow(r.receipt_date || r.created_at, from, to));
  const billSum = bills.reduce((a, x) => a + Number(x.grand_total || 0), 0);
  const poSum = pos.reduce((a, x) => a + Number(x.grand_total || 0), 0);
  let bookedScaled = 0n;
  for (const o of orders) bookedScaled += parseScaled(orderInrEquivalent(o));
  return {
    bounds: { ...b, from, to },
    orders_booked: scaledToNumber(bookedScaled, 2),
    revenue: invs.reduce((a, i) => a + Number(i.grand_total || 0), 0),
    purchases: billSum || poSum,
    expenses: exps.reduce((a, e) => a + Number(e.total_amount || 0), 0),
    receipts: rcps.reduce((a, r) => a + Number(r.amount || 0), 0),
  };
}

router.get("/finance/reports", requirePerm("accounts", "view"), (req, res) => {
  res.json([
    { kind: "sales_orders", title: "Sales Orders Register (Multi-Currency & INR)" },
    { kind: "order_analytics", title: "Business Type, Order Type & Currency Summary" },
    { kind: "segment_revenue", title: "Business Segment Revenue, Invoicing & Collection" },
    { kind: "invoices", title: "Customer Invoices Register" },
    { kind: "purchases", title: "Purchase Bills & PO Register" },
    { kind: "expenses", title: "Employee Expense Claims" },
    { kind: "receipts", title: "Customer Receipts Register" },
    { kind: "ar-summary", title: "Accounts Receivable Summary" },
    { kind: "ap-summary", title: "Accounts Payable Summary" },
    { kind: "order-profitability", title: "Order Revenue (INR Eq.) & PO Cost Summary" },
  ]);
});

router.get("/finance/reports/overview", requirePerm("accounts", "view"), (req, res) => {
  const fy = String(req.query.fy || "2026-27");
  const cur = computeFyTotals(fy);
  const pCode = prevFyCode(fy);
  const prev = pCode ? computeFyTotals(pCode) : { orders_booked: 0, revenue: 0, purchases: 0, expenses: 0, receipts: 0 };
  const invs = db.invoices.filter((i) => !i.deleted_at).map(serializeInvoice);
  const bills = db.vendorBills.filter((b) => !b.deleted_at);
  res.json({
    fy,
    totals: {
      orders_booked: cur.orders_booked,
      revenue: cur.revenue,
      purchases: cur.purchases,
      expenses: cur.expenses,
      receipts: cur.receipts,
    },
    previous_totals: {
      orders_booked: prev.orders_booked,
      revenue: prev.revenue,
      purchases: prev.purchases,
      expenses: prev.expenses,
      receipts: prev.receipts,
    },
    invoiced_total: invs.reduce((a, i) => a + Number(i.grand_total || 0), 0),
    collected_total: invs.reduce((a, i) => a + Number(i.received_amount || 0), 0),
    ar_outstanding: invs.reduce((a, i) => a + Number(i.balance || 0), 0),
    ap_outstanding: bills.reduce((a, b) => a + Math.max(0, Number(b.grand_total || 0) - Number(b.paid_amount || 0)), 0),
  });
});

router.get("/finance/reports/:kind", requirePerm("accounts", "view"), async (req, res) => {
  const kind = req.params.kind;
  const fy = String(req.query.fy || "2026-27");
  const b = fyBounds(fy);
  const dateFrom = req.query.date_from || b.start;
  const dateTo = req.query.date_to || b.end;
  let title = "Financial Report";
  let columns = [];
  let rows = [];
  let totals = {};
  let notes = "";

  if (kind === "sales_orders") {
    title = "Sales Orders Register";
    columns = [
      { key: "order_no", label: "Order #", type: "text" },
      { key: "order_date", label: "Date", type: "date" },
      { key: "customer_name", label: "Customer", type: "text" },
      { key: "industry", label: "Industry", type: "text" },
      { key: "business_segment", label: "Business Segment", type: "text" },
      { key: "revenue_type", label: "Revenue Type", type: "text" },
      { key: "business_type", label: "Business Type", type: "text" },
      { key: "country", label: "Country", type: "text" },
      { key: "order_type", label: "Order Type", type: "text" },
      { key: "order_currency", label: "Currency", type: "text" },
      { key: "original_value", label: "Order Value (Orig.)", type: "text" },
      { key: "exchange_rate", label: "Ex. Rate", type: "number" },
      { key: "inr_equivalent_value", label: "INR Equivalent", type: "money" },
      { key: "status", label: "Status", type: "text" },
    ];
    let inrTotalScaled = 0n;
    rows = db.orders
      .filter((o) => !o.deleted_at && inDateWindow(o.order_date || o.created_at, dateFrom, dateTo))
      .map((o) => {
        const cust = db.customers.find((c) => c.id === o.customer_id);
        const curr = o.order_currency || o.currency || "INR";
        const dec = getCurrencyDecimals(curr);
        const orig = orderOriginalTotal(o);
        const inrEq = orderInrEquivalent(o);
        inrTotalScaled += parseScaled(inrEq);
        return {
          order_no: o.order_no,
          order_date: o.order_date,
          customer_name: cust?.name || "Customer",
          industry: o.industry || cust?.industry || "Unclassified",
          business_segment: o.business_segment || "Unclassified",
          revenue_type: o.revenue_type || "Unclassified",
          business_type: o.business_type === "LOCAL" ? "Local (India)" : o.business_type === "EXPORT" ? "Export" : "Unclassified",
          country: o.country || "—",
          order_type: o.order_type || "—",
          order_currency: curr,
          original_value: `${curr} ${orig.toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`,
          exchange_rate: Number(o.exchange_rate ?? (curr === "INR" ? 1 : 1)),
          inr_equivalent_value: inrEq,
          status: o.status,
        };
      });
    totals = { inr_equivalent_value: scaledToNumber(inrTotalScaled, 2) };
    notes = "Original currency values are preserved per order. Consolidated total uses stored INR Equivalent Values and historical exchange rates.";
  } else if (kind === "segment_revenue") {
    title = "Business Segment Revenue, Invoicing & Collection";
    columns = [
      { key: "business_segment", label: "Business Segment", type: "text" },
      { key: "orders_count", label: "Orders", type: "number" },
      { key: "order_value", label: "Order Book (INR)", type: "money" },
      { key: "invoiced_value", label: "Invoiced Value", type: "money" },
      { key: "collected_value", label: "Collection Received", type: "money" },
      { key: "outstanding", label: "AR Outstanding", type: "money" },
    ];
    const segBucket = new Map();
    const ensureBucket = (seg) => {
      const k = seg || "Unclassified";
      if (!segBucket.has(k)) {
        segBucket.set(k, { business_segment: k, orders_count: 0, order_value: 0, invoiced_value: 0, collected_value: 0, outstanding: 0 });
      }
      return segBucket.get(k);
    };
    for (const o of db.orders.filter((x) => !x.deleted_at && inDateWindow(x.order_date || x.created_at, dateFrom, dateTo))) {
      const bkt = ensureBucket(o.business_segment);
      bkt.orders_count += 1;
      bkt.order_value += Number(orderInrEquivalent(o) || 0);
    }
    for (const i of db.invoices.filter((x) => !x.deleted_at && inDateWindow(x.invoice_date || x.created_at, dateFrom, dateTo)).map(serializeInvoice)) {
      const bkt = ensureBucket(i.business_segment);
      bkt.invoiced_value += Number(i.grand_total || 0);
      bkt.outstanding += Number(i.balance || 0);
    }
    for (const r of db.receipts.filter((x) => !x.deleted_at && inDateWindow(x.receipt_date || x.created_at, dateFrom, dateTo))) {
      const inv = r.invoice_id ? db.invoices.find((i) => i.id === r.invoice_id) : null;
      const invSer = inv ? serializeInvoice(inv) : null;
      const ord = r.order_id ? db.orders.find((o) => o.id === r.order_id) : null;
      const seg = r.business_segment || invSer?.business_segment || ord?.business_segment;
      const bkt = ensureBucket(seg);
      bkt.collected_value += Number(r.amount || 0);
    }
    rows = Array.from(segBucket.values()).sort((a, b) => b.order_value + b.invoiced_value - (a.order_value + a.invoiced_value));
    totals = {
      orders_count: rows.reduce((a, r) => a + r.orders_count, 0),
      order_value: rows.reduce((a, r) => a + r.order_value, 0),
      invoiced_value: rows.reduce((a, r) => a + r.invoiced_value, 0),
      collected_value: rows.reduce((a, r) => a + r.collected_value, 0),
      outstanding: rows.reduce((a, r) => a + r.outstanding, 0),
    };
    notes = "Attribution preserves historical Unclassified records while attributing orders, invoices, and collections to their linked Business Segment.";
  } else if (kind === "order_analytics") {
    title = "Business Type, Order Type & Currency Summary";
    columns = [
      { key: "dimension", label: "Dimension", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "order_count", label: "Orders", type: "number" },
      { key: "original_value", label: "Original Currency Total", type: "text" },
      { key: "inr_equivalent_value", label: "Consolidated INR Equivalent", type: "money" },
    ];
    const filtered = db.orders.filter((o) => !o.deleted_at && inDateWindow(o.order_date || o.created_at, dateFrom, dateTo));
    const addBuckets = (dimLabel, keyFn, includeOrig = false) => {
      const map = new Map();
      for (const o of filtered) {
        const cat = keyFn(o);
        const cur = map.get(cat) || { count: 0, origScaled: 0n, inrScaled: 0n, curr: o.order_currency || o.currency || "INR" };
        cur.count += 1;
        cur.origScaled += parseScaled(orderOriginalTotal(o));
        cur.inrScaled += parseScaled(orderInrEquivalent(o));
        map.set(cat, cur);
      }
      for (const [cat, v] of map.entries()) {
        const dec = getCurrencyDecimals(v.curr);
        const origText = includeOrig ? `${v.curr} ${scaledToNumber(v.origScaled, dec).toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec })}` : "Mixed -> Consolidated INR";
        rows.push({
          dimension: dimLabel,
          category: cat,
          order_count: v.count,
          original_value: origText,
          inr_equivalent_value: scaledToNumber(v.inrScaled, 2),
        });
      }
    };
    addBuckets("Business Type", (o) => (o.business_type === "LOCAL" ? "Local (Indian Business)" : o.business_type === "EXPORT" ? "Export" : "Unclassified"));
    addBuckets("Order Type", (o) => o.order_type || "Unclassified");
    addBuckets("Currency", (o) => o.order_currency || o.currency || "INR", true);
    addBuckets("Export Country", (o) => (o.business_type === "EXPORT" ? (o.country || "Unspecified") : "India (Local)"));
    let allInr = 0n;
    for (const o of filtered) allInr += parseScaled(orderInrEquivalent(o));
    totals = { order_count: filtered.length, inr_equivalent_value: scaledToNumber(allInr, 2) };
    notes = "Different currencies are never summed directly; consolidated INR totals aggregate each order's stored INR Equivalent Value.";
  } else if (kind === "ap-summary" || kind === "purchases") {
    title = kind === "ap-summary" ? "Accounts Payable Summary" : "Purchase Bills Register";
    columns = [
      { key: "bill_no", label: "Bill #", type: "text" },
      { key: "bill_date", label: "Date", type: "date" },
      { key: "vendor_name", label: "Vendor", type: "text" },
      { key: "grand_total", label: "Grand Total", type: "money" },
      { key: "paid_amount", label: "Paid", type: "money" },
      { key: "balance", label: "Balance", type: "money" },
    ];
    rows = db.vendorBills
      .filter((v) => !v.deleted_at && inDateWindow(v.bill_date || v.created_at, dateFrom, dateTo))
      .map((v) => {
        const ven = db.vendors.find((x) => x.id === v.vendor_id);
        const gt = Number(v.grand_total || 0);
        const paid = Number(v.paid_amount || 0);
        return {
          bill_no: v.bill_no,
          bill_date: v.bill_date,
          vendor_name: ven?.name || "Vendor",
          grand_total: gt,
          paid_amount: paid,
          balance: Math.max(0, gt - paid),
        };
      });
    totals = {
      grand_total: rows.reduce((a, r) => a + r.grand_total, 0),
      paid_amount: rows.reduce((a, r) => a + r.paid_amount, 0),
      balance: rows.reduce((a, r) => a + r.balance, 0),
    };
  } else if (kind === "expenses") {
    title = "Employee Expense Claims";
    columns = [
      { key: "claim_no", label: "Claim #", type: "text" },
      { key: "employee_name", label: "Employee", type: "text" },
      { key: "title", label: "Purpose", type: "text" },
      { key: "status", label: "Status", type: "text" },
      { key: "total_amount", label: "Amount", type: "money" },
    ];
    rows = db.expenses
      .filter((e) => !e.deleted_at && inDateWindow(e.submitted_at || e.created_at, dateFrom, dateTo))
      .map(serializeExpense)
      .map((e) => ({
        claim_no: e.claim_no,
        employee_name: e.employee_name,
        title: e.title,
        status: e.status,
        total_amount: Number(e.total_amount || 0),
      }));
    totals = { total_amount: rows.reduce((a, r) => a + r.total_amount, 0) };
  } else if (kind === "receipts") {
    title = "Customer Receipts Register";
    columns = [
      { key: "receipt_no", label: "Receipt #", type: "text" },
      { key: "receipt_date", label: "Date", type: "date" },
      { key: "customer_name", label: "Customer", type: "text" },
      { key: "business_segment", label: "Business Segment", type: "text" },
      { key: "revenue_type", label: "Revenue Type", type: "text" },
      { key: "mode", label: "Mode", type: "text" },
      { key: "reference", label: "Reference", type: "text" },
      { key: "amount", label: "Amount", type: "money" },
    ];
    rows = db.receipts
      .filter((r) => !r.deleted_at && inDateWindow(r.receipt_date || r.created_at, dateFrom, dateTo))
      .map((r) => {
        const inv = r.invoice_id ? db.invoices.find((i) => i.id === r.invoice_id) : null;
        const invSer = inv ? serializeInvoice(inv) : null;
        return {
          receipt_no: r.receipt_no,
          receipt_date: r.receipt_date,
          customer_name: db.customers.find((c) => c.id === r.customer_id)?.name || "Customer",
          business_segment: r.business_segment || invSer?.business_segment || "Unclassified",
          revenue_type: r.revenue_type || invSer?.revenue_type || "Unclassified",
          mode: r.mode,
          reference: r.reference || "",
          amount: Number(r.amount || 0),
        };
      });
    totals = { amount: rows.reduce((a, r) => a + r.amount, 0) };
  } else if (kind === "order-profitability") {
    title = "Order Revenue (INR Eq.) & PO Cost Summary";
    columns = [
      { key: "order_no", label: "Order #", type: "text" },
      { key: "project_name", label: "Project", type: "text" },
      { key: "order_currency", label: "Currency", type: "text" },
      { key: "original_value", label: "Order Value (Orig.)", type: "text" },
      { key: "order_value", label: "INR Equivalent", type: "money" },
      { key: "po_committed", label: "PO Committed", type: "money" },
      { key: "margin", label: "Est. Margin", type: "money" },
    ];
    let inrSum = 0n;
    rows = db.orders
      .filter((o) => !o.deleted_at && inDateWindow(o.order_date || o.created_at, dateFrom, dateTo))
      .map((o) => {
        const curr = o.order_currency || o.currency || "INR";
        const dec = getCurrencyDecimals(curr);
        const orig = orderOriginalTotal(o);
        const val = orderInrEquivalent(o);
        inrSum += parseScaled(val);
        const po = db.purchaseOrders.filter((p) => p.order_id === o.id).reduce((a, p) => a + Number(p.grand_total || 0), 0);
        return {
          order_no: o.order_no,
          project_name: o.project_name,
          order_currency: curr,
          original_value: `${curr} ${orig.toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`,
          order_value: val,
          po_committed: po,
          margin: scaledToNumber(parseScaled(val) - parseScaled(po), 2),
        };
      });
    totals = {
      order_value: scaledToNumber(inrSum, 2),
      po_committed: rows.reduce((a, r) => a + r.po_committed, 0),
      margin: rows.reduce((a, r) => a + r.margin, 0),
    };
  } else {
    title = kind === "ar-summary" ? "Accounts Receivable Summary" : "Customer Invoices Register";
    columns = [
      { key: "invoice_no", label: "Invoice #", type: "text" },
      { key: "invoice_date", label: "Date", type: "date" },
      { key: "customer_name", label: "Customer", type: "text" },
      { key: "business_segment", label: "Business Segment", type: "text" },
      { key: "revenue_type", label: "Revenue Type", type: "text" },
      { key: "grand_total", label: "Grand Total", type: "money" },
      { key: "received_amount", label: "Received", type: "money" },
      { key: "balance", label: "Balance", type: "money" },
    ];
    rows = db.invoices
      .filter((i) => !i.deleted_at && inDateWindow(i.invoice_date || i.created_at, dateFrom, dateTo))
      .map(serializeInvoice)
      .map((i) => ({
        invoice_no: i.invoice_no,
        invoice_date: i.invoice_date,
        customer_name: i.customer_name,
        business_segment: i.business_segment || "Unclassified",
        revenue_type: i.revenue_type || "Unclassified",
        grand_total: Number(i.grand_total || 0),
        received_amount: Number(i.received_amount || 0),
        balance: Number(i.balance || 0),
      }));
    totals = {
      grand_total: rows.reduce((a, r) => a + r.grand_total, 0),
      received_amount: rows.reduce((a, r) => a + r.received_amount, 0),
      balance: rows.reduce((a, r) => a + r.balance, 0),
    };
  }

  const fmt = String(req.query.format || "").toLowerCase();
  if (fmt === "pdf") {
    const buf = await generateStandardDocPdf({
      docTitle: title.toUpperCase(),
      docNo: `${b.label} (${dateFrom} to ${dateTo})`,
      docDate: new Date().toISOString().slice(0, 10),
      status: "REPORT",
      partyLabel: "Scope",
      partyName: title,
      items: rows.map((r, idx) => ({
        line_no: idx + 1,
        description: columns.map((c) => `${c.label}: ${r[c.key] ?? "-"}`).join(" · "),
        quantity: 1,
        unit: "Row",
        unit_price: 0,
        amount: 0,
      })),
      totals: Object.entries(totals).map(([k, v]) => ({ label: k, value: fmtINR(v), bold: true })),
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${kind}_${b.code}.pdf"`);
    return res.send(buf);
  }
  if (fmt === "xlsx") {
    const wb = XLSX.utils.book_new();
    const sheetRows = rows.map((r) => {
      const obj = {};
      for (const c of columns) obj[c.label] = r[c.key] ?? "";
      return obj;
    });
    if (Object.keys(totals || {}).length > 0) {
      const totObj = {};
      columns.forEach((c, idx) => {
        if (idx === 0) totObj[c.label] = "TOTAL";
        else if (c.key in totals) totObj[c.label] = totals[c.key];
        else totObj[c.label] = "";
      });
      sheetRows.push(totObj);
    }
    const ws = XLSX.utils.json_to_sheet(sheetRows.length ? sheetRows : [{ Note: "No records" }]);
    XLSX.utils.book_append_sheet(wb, ws, "Report");
    const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${kind}_${b.code}.xlsx"`);
    return res.send(xlsxBuf);
  }
  if (fmt === "csv") {
    const header = columns.map((c) => `"${c.label.replace(/"/g, '""')}"`).join(",");
    const body = rows.map((r) => columns.map((c) => `"${String(r[c.key] ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${kind}_${b.code}.csv"`);
    return res.send(`${header}\n${body}`);
  }

  return res.json({
    kind,
    title,
    fy_label: b.label,
    date_from: dateFrom,
    date_to: dateTo,
    columns,
    rows,
    totals,
    notes,
  });
});

router.get("/mis/overview", requirePerm("mis", "view"), (req, res) => {
  const fy = String(req.query.fy || db.userFyPref.get(req.ctx.user.id) || "2026-27");
  const b = fyBounds(fy);
  const today = new Date().toISOString().slice(0, 10);
  const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const orders = db.orders.filter((o) => !o.deleted_at);
  const fyOrders = orders.filter((o) => o.financial_year === b.code || inDateWindow(o.order_date || o.created_at, b.start, b.end));
  const activeOrders = orders.filter((o) => !["CLOSED", "CANCELLED", "COMPLETED"].includes(o.status));
  const delayedOrders = activeOrders.filter((o) => o.delivery_date && o.delivery_date < today && o.status !== "DRAFT");

  const invoices = db.invoices.filter((i) => !i.deleted_at).map(serializeInvoice);
  const fyInvoices = invoices.filter((i) => inDateWindow(i.invoice_date || i.created_at, b.start, b.end));
  const bills = db.vendorBills.filter((v) => !v.deleted_at);
  const fyBills = bills.filter((v) => inDateWindow(v.bill_date || v.created_at, b.start, b.end));
  const pos = db.purchaseOrders.filter((p) => !p.deleted_at);

  const prodCounts = {};
  for (const j of db.productionJobs.filter((x) => !x.deleted_at)) {
    const st = j.status === "PENDING" ? "PLANNED" : j.status;
    prodCounts[st] = (prodCounts[st] || 0) + 1;
    prodCounts[j.status] = (prodCounts[j.status] || 0) + (st === j.status ? 0 : 1);
  }
  const dispCounts = {};
  for (const d of db.dispatchNotes.filter((x) => !x.deleted_at)) {
    dispCounts[d.status] = (dispCounts[d.status] || 0) + 1;
  }

  const tickets = db.serviceTickets.filter((t) => !t.deleted_at);
  const openTickets = tickets.filter((t) => ["OPEN", "ASSIGNED", "IN_PROGRESS"].includes(t.status));
  const activeAmcs = db.amcs.filter((a) => a.status === "ACTIVE");
  const expiringAmcs = activeAmcs.filter((a) => a.end_date && a.end_date >= today && a.end_date <= in30Days);
  const lowStockCount = db.inventoryItems.filter((i) => !i.deleted_at && Number(i.current_stock || 0) <= Number(i.reorder_level || 0)).length;

  const boqProjects = db.boqs.filter((q) => !q.deleted_at && q.status === "APPROVED");
  let rReady = 0;
  let rPartial = 0;
  let rBlocked = 0;
  for (const boq of boqProjects) {
    const rows = db.projectReservations.filter((r) => !r.deleted_at && r.boq_id === boq.id);
    if (!rows.length) { rBlocked += 1; continue; }
    const reqQty = rows.reduce((s, r) => s + Number(r.required_qty || 0), 0);
    const covQty = rows.reduce((s, r) => s + Number(r.reserved_qty || 0) + Number(r.issued_qty || 0), 0);
    const pct = reqQty > 0 ? Math.round((covQty / reqQty) * 100) : 100;
    if (pct >= 100) rReady += 1;
    else if (pct > 0) rPartial += 1;
    else rBlocked += 1;
  }

  let bookingFyScaled = 0n;
  let openValScaled = 0n;
  let localValScaled = 0n;
  let exportValScaled = 0n;
  let localCount = 0;
  let exportCount = 0;
  const orderTypeMap = new Map();
  for (const o of fyOrders) {
    const inrScaled = parseScaled(orderInrEquivalent(o));
    bookingFyScaled += inrScaled;
    if (o.business_type === "LOCAL") {
      localValScaled += inrScaled;
      localCount += 1;
    } else if (o.business_type === "EXPORT") {
      exportValScaled += inrScaled;
      exportCount += 1;
    }
    const ot = o.order_type || "Unclassified";
    orderTypeMap.set(ot, (orderTypeMap.get(ot) || 0n) + inrScaled);
  }
  for (const o of activeOrders) openValScaled += parseScaled(orderInrEquivalent(o));
  const bookingFy = scaledToNumber(bookingFyScaled, 2);
  const invoicedFy = fyInvoices.reduce((a, i) => a + Number(i.grand_total || 0), 0);
  const billedFy = fyBills.reduce((a, x) => a + Number(x.grand_total || 0), 0);
  const arOutstanding = invoices.reduce((a, i) => a + Number(i.balance || 0), 0);
  const apOutstanding = bills.reduce((a, x) => a + Math.max(0, Number(x.grand_total || 0) - Number(x.paid_amount || 0)), 0);

  res.json({
    fy: b.code,
    financial_year: b.code,
    financial_year_start: b.start,
    financial_year_end: b.end,
    orders: {
      booking_fy: bookingFy,
      fy_count: fyOrders.length,
      open_value: scaledToNumber(openValScaled, 2),
      delayed: delayedOrders.length,
      local_value: scaledToNumber(localValScaled, 2),
      local_count: localCount,
      export_value: scaledToNumber(exportValScaled, 2),
      export_count: exportCount,
      by_order_type: Array.from(orderTypeMap.entries()).map(([order_type, s]) => ({
        order_type,
        inr_equivalent_value: scaledToNumber(s, 2),
      })),
    },
    accounts: {
      invoiced_fy: invoicedFy,
      billed_fy: billedFy,
      ar_outstanding: arOutstanding,
      ap_outstanding: apOutstanding,
    },
    pipeline: {
      active_leads: db.leads.filter((l) => !["CONVERTED", "LOST"].includes(l.stage)).length,
    },
    production: prodCounts,
    dispatch: dispCounts,
    service: {
      open: openTickets.length,
      critical_open: openTickets.filter((t) => t.priority === "CRITICAL").length,
    },
    amc: {
      active: activeAmcs.length,
      expiring_30d: expiringAmcs.length,
    },
    inventory: {
      low_stock_items: lowStockCount,
    },
    readiness: {
      total: boqProjects.length,
      ready: rReady,
      partial: rPartial,
      blocked: rBlocked,
    },
    order_book: orders.reduce((a, o) => a + orderInrEquivalent(o), 0),
    order_count: orders.length,
    invoiced: invoices.reduce((a, i) => a + Number(i.grand_total || 0), 0),
    collected: invoices.reduce((a, i) => a + Number(i.received_amount || 0), 0),
    po_spend: pos.reduce((a, p) => a + Number(p.grand_total || 0), 0),
    inventory_value: db.inventoryItems.reduce((a, i) => a + Number(i.current_stock || 0) * Number(i.standard_cost || 0), 0),
  });
});

// ---------- Expenses ----------
function serializeExpense(exp) {
  const emp = db.employees.find((e) => e.id === exp.employee_id) || db.users.find((u) => u.id === exp.user_id);
  const ord = exp.order_id ? db.orders.find((o) => o.id === exp.order_id) : null;
  const items = exp.items || [];
  const total = items.reduce((a, i) => a + Number(i.amount || 0), 0);
  return {
    ...exp,
    employee_name: emp?.full_name || "Employee",
    department: emp?.department_name || "",
    order_no: ord?.order_no || null,
    project_name: ord?.project_name || null,
    total_amount: total || Number(exp.total_amount || 0),
    item_count: items.length,
  };
}

router.get("/expenses/options", (req, res) => {
  res.json({
    categories: ["Travel", "Hotel", "Meals", "Local Conveyance", "Site Material", "Courier", "Misc"],
    statuses: ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "REIMBURSED"],
    is_approver: req.ctx.can("expenses", "approve"),
    is_finance: req.ctx.can("expenses", "reimburse") || req.ctx.dept.code === "ACC",
  });
});

router.get("/expenses/summary", requirePerm("expenses", "view"), (req, res) => {
  const all = db.expenses.filter((e) => !e.deleted_at).map(serializeExpense);
  const by_status = {};
  const totals = {};
  for (const e of all) {
    by_status[e.status] = (by_status[e.status] || 0) + 1;
    totals[e.status] = (totals[e.status] || 0) + Number(e.total_amount || 0);
  }
  res.json({
    by_status,
    totals,
    count: all.length,
    total_amount: all.reduce((a, e) => a + Number(e.total_amount || 0), 0),
  });
});

router.get("/expenses/finance-dashboard", requirePerm("expenses", "view"), (req, res) => {
  const canSeeFinance =
    req.ctx.can("expenses", "approve") ||
    req.ctx.can("expenses", "reimburse") ||
    ["ACC", "MGT", "ITA"].includes(req.ctx.dept?.code);
  if (!canSeeFinance) return res.json({ visible: false });

  const now = new Date();
  const istMonthKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(now).slice(0, 7);
  const periodLabel = now.toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  const all = db.expenses.filter((e) => !e.deleted_at).map(serializeExpense);

  const bucket = (pred) => {
    const rows = all.filter(pred);
    return {
      count: rows.length,
      amount: rows.reduce((s, e) => s + Number(e.total_amount || 0), 0),
    };
  };

  res.json({
    visible: true,
    period_label: periodLabel,
    pending_approval: bucket((e) => e.status === "SUBMITTED"),
    approved_unpaid: bucket((e) => e.status === "APPROVED"),
    this_month_reimbursed: bucket((e) => e.status === "REIMBURSED" && (!e.reimbursed_at || String(e.reimbursed_at).startsWith(istMonthKey))),
    rejected: bucket((e) => e.status === "REJECTED"),
  });
});

router.get("/expenses/orders", (req, res) => {
  res.json(db.orders.filter((o) => !o.deleted_at).map((o) => ({ id: o.id, order_no: o.order_no, project_name: o.project_name })));
});

router.get("/expenses/me", (req, res) => {
  const mine = db.expenses.filter((e) => !e.deleted_at && e.user_id === req.ctx.user.id).map(serializeExpense);
  res.json(mine);
});

router.post("/expenses/me", (req, res) => {
  const b = req.body || {};
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  const id = nextId();
  const row = {
    id,
    claim_no: nextSeq("EXPENSE", getDefaultFyCode()),
    employee_id: emp ? emp.id : req.ctx.user.id,
    user_id: req.ctx.user.id,
    order_id: b.order_id ? Number(b.order_id) : null,
    title: b.title || "Expense Claim",
    status: "DRAFT",
    total_amount: 0,
    items: [],
    created_at: new Date().toISOString(),
  };
  db.expenses.unshift(row);
  scheduleSave();
  res.status(201).json(serializeExpense(row));
});

router.get("/expenses/export.csv", requirePerm("expenses", "export"), (req, res) => {
  const rows = db.expenses.filter((e) => !e.deleted_at).map(serializeExpense);
  const header = "claim_no,employee_name,title,status,total_amount\n";
  const body = rows.map((r) => `"${r.claim_no}","${r.employee_name}","${r.title.replace(/"/g, '""')}",${r.status},${r.total_amount}`).join("\n");
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", 'attachment; filename="expenses_tally.csv"');
  res.send(header + body);
});

router.get("/expenses", requirePerm("expenses", "view"), (req, res) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  let rows = db.expenses.filter((e) => !e.deleted_at).map(serializeExpense);
  if (status && status !== "ALL") rows = rows.filter((e) => e.status === status);
  res.json(rows);
});

router.get("/expenses/:id", (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id) && !e.deleted_at);
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  if (exp.user_id !== req.ctx.user.id && !req.ctx.can("expenses", "view")) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  res.json(serializeExpense(exp));
});

router.put("/expenses/:id", (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id) && !e.deleted_at);
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  if (exp.user_id !== req.ctx.user.id && !req.ctx.can("expenses", "edit")) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  Object.assign(exp, req.body || {}, { id: exp.id });
  scheduleSave();
  res.json(serializeExpense(exp));
});

router.delete("/expenses/:id", (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id) && !e.deleted_at);
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  if (exp.user_id !== req.ctx.user.id && !req.ctx.can("expenses", "delete")) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  exp.deleted_at = new Date().toISOString();
  scheduleSave();
  res.json({ ok: true });
});

router.post("/expenses/:id/items", upload.single("file"), (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id) && !e.deleted_at);
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  if (exp.user_id !== req.ctx.user.id && !req.ctx.can("expenses", "edit")) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  const b = req.body || {};
  let stored = null;
  if (req.file) stored = saveUploadBuffer("expenses", req.file.originalname, req.file.buffer);
  const item = {
    id: nextId(),
    category: b.category || "Travel",
    description: b.description || "",
    amount: Number(b.amount || 0),
    expense_date: b.expense_date || new Date().toISOString().slice(0, 10),
    rel_path: stored ? stored.relPath : null,
    receipt_filename: stored ? stored.originalFilename : null,
  };
  exp.items = exp.items || [];
  exp.items.push(item);
  exp.total_amount = exp.items.reduce((a, i) => a + Number(i.amount || 0), 0);
  scheduleSave();
  res.status(201).json(item);
});

router.delete("/expenses/:id/items/:itemId", (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id) && !e.deleted_at);
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  exp.items = (exp.items || []).filter((i) => i.id !== Number(req.params.itemId));
  exp.total_amount = exp.items.reduce((a, i) => a + Number(i.amount || 0), 0);
  scheduleSave();
  res.json({ ok: true });
});

router.get("/expenses/:id/items/:itemId/receipt", (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id) && !e.deleted_at);
  const item = exp?.items?.find((i) => i.id === Number(req.params.itemId));
  if (!item) return res.status(404).json({ detail: "Expense item not found" });
  const abs = readStoredFile(item.rel_path);
  if (abs) return res.download(abs, item.receipt_filename || "receipt.pdf");
  res.setHeader("Content-Type", "text/plain");
  res.send(`Receipt placeholder for ${exp.claim_no} / ${item.description}`);
});

router.post("/expenses/:id/submit", (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id));
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  exp.status = "SUBMITTED";
  exp.submitted_at = new Date().toISOString();
  scheduleSave();
  res.json(serializeExpense(exp));
});

router.post("/expenses/:id/approve", requirePerm("expenses", "approve"), (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id));
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  exp.status = "APPROVED";
  exp.approved_by = req.ctx.user.id;
  exp.approved_at = new Date().toISOString();
  scheduleSave();
  res.json(serializeExpense(exp));
});

router.post("/expenses/:id/reject", requirePerm("expenses", "reject"), (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id));
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  exp.status = "REJECTED";
  exp.reject_reason = req.body?.reason || "";
  scheduleSave();
  res.json(serializeExpense(exp));
});

router.post("/expenses/:id/reimburse", requirePerm("expenses", "reimburse"), (req, res) => {
  const exp = db.expenses.find((e) => e.id === Number(req.params.id));
  if (!exp) return res.status(404).json({ detail: "Expense claim not found" });
  exp.status = "REIMBURSED";
  exp.reimburse_ref = req.body?.reference || "";
  exp.reimbursed_at = req.body?.paid_on || new Date().toISOString().slice(0, 10);
  scheduleSave();
  res.json(serializeExpense(exp));
});

// ---------- HR ----------
const LEAVE_TYPES = [
  { id: 1, code: "CL", name: "Casual Leave", annual_quota: 12 },
  { id: 2, code: "SL", name: "Sick Leave", annual_quota: 10 },
  { id: 3, code: "EL", name: "Earned Leave", annual_quota: 15 },
];

function istDateIso(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function buildCelebrationsForDate(targetIso, daysAway = 0) {
  const targetYear = Number(targetIso.slice(0, 4));
  const mmdd = targetIso.slice(5, 10);
  const items = [];
  for (const e of db.employees) {
    if (!e.is_active) continue;
    const hasLogin = Boolean(e.user_id && db.users.some((u) => u.id === e.user_id && u.is_active));
    if (e.date_of_birth && String(e.date_of_birth).slice(5, 10) === mmdd) {
      const wishNotif = db.notifications.find(
        (n) =>
          n.event === "CELEBRATION_WISH" &&
          n.target_user_id === e.user_id &&
          String(n.created_at || "").slice(0, 10) === targetIso &&
          n.record_ref === `BIRTHDAY-${e.id}`
      );
      items.push({
        employee_id: e.id,
        name: e.full_name,
        full_name: e.full_name,
        designation: e.designation || e.department_name || "",
        department: e.department_name || "",
        kind: "BIRTHDAY",
        years: 0,
        has_login: hasLogin,
        wished: Boolean(wishNotif),
        wished_by: wishNotif?.meta_by || null,
        date: targetIso,
        days_away: daysAway,
      });
    }
    if (e.joining_date && String(e.joining_date).slice(5, 10) === mmdd) {
      const joinYear = Number(String(e.joining_date).slice(0, 4));
      const years = targetYear - joinYear;
      if (years > 0) {
        const wishNotif = db.notifications.find(
          (n) =>
            n.event === "CELEBRATION_WISH" &&
            n.target_user_id === e.user_id &&
            String(n.created_at || "").slice(0, 10) === targetIso &&
            n.record_ref === `ANNIVERSARY-${e.id}`
        );
        items.push({
          employee_id: e.id,
          name: e.full_name,
          full_name: e.full_name,
          designation: e.designation || e.department_name || "",
          department: e.department_name || "",
          kind: "ANNIVERSARY",
          years,
          has_login: hasLogin,
          wished: Boolean(wishNotif),
          wished_by: wishNotif?.meta_by || null,
          date: targetIso,
          days_away: daysAway,
        });
      }
    }
  }
  return items;
}

router.get("/hr/celebrations/today", (req, res) => {
  const todayIso = istDateIso(0);
  const items = buildCelebrationsForDate(todayIso, 0);
  res.json({ visible: items.length > 0, date: todayIso, items });
});

router.get("/hr/celebrations/upcoming", (req, res) => {
  const days = Math.min(30, Math.max(1, Number(req.query.days || 7)));
  const items = [];
  for (let i = 1; i <= days; i += 1) {
    items.push(...buildCelebrationsForDate(istDateIso(i), i));
  }
  res.json({ visible: items.length > 0, items });
});

router.post("/hr/celebrations/wish", (req, res) => {
  const emp = db.employees.find((e) => e.id === Number(req.body?.employee_id));
  if (!emp) return res.status(404).json({ detail: "Employee not found" });
  const kind = String(req.body?.kind || "BIRTHDAY").toUpperCase();
  const todayIso = istDateIso(0);
  const recordRef = `${kind}-${emp.id}`;
  const already = db.notifications.find(
    (n) =>
      n.event === "CELEBRATION_WISH" &&
      n.target_user_id === emp.user_id &&
      n.record_ref === recordRef &&
      String(n.created_at || "").slice(0, 10) === todayIso
  );
  if (already) return res.status(409).json({ detail: "Already wished today" });
  if (emp.user_id) {
    db.notifications.unshift({
      id: nextId(),
      created_at: new Date().toISOString(),
      severity: "INFO",
      module: "hr",
      event: "CELEBRATION_WISH",
      record_ref: recordRef,
      meta_by: req.ctx.user.full_name,
      title: `Wishes from ${req.ctx.user.full_name}`,
      body: req.body?.message || "Warm wishes!",
      link_path: "/",
      target_user_id: emp.user_id,
      is_read: false,
      read_at: null,
      actions: [],
    });
    scheduleSave();
  }
  res.json({ ok: true });
});

router.get("/hr/employees", requirePerm("hr", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const activeOnly = String(req.query.active || "").toLowerCase() === "true";
  let rows = db.employees.map((e) => ({ ...e, employee_code: e.employee_code || e.employee_id || "", employee_id: e.employee_code || e.employee_id || "" }));
  if (activeOnly) rows = rows.filter((e) => e.is_active);
  if (q) rows = rows.filter((e) => `${e.employee_code} ${e.full_name} ${e.designation} ${e.department_name}`.toLowerCase().includes(q));
  res.json(rows);
});

router.post("/hr/employees", requirePerm("hr", "create"), (req, res) => {
  const b = req.body || {};
  const id = nextId();
  const dept = db.departments.find((d) => d.id === Number(b.department_id));
  const manualCode = String(b.employee_code || b.employee_id || "").trim();
  if (manualCode) {
    if (manualCode.length > 40) return res.status(400).json({ detail: "Employee ID must be 40 characters or less" });
    if (!/^[A-Za-z0-9._/-]+$/.test(manualCode)) return res.status(400).json({ detail: "Employee ID may only contain letters, numbers, -, _, ., /" });
    if (db.employees.some((e) => String(e.employee_code || e.employee_id || "").trim().toLowerCase() === manualCode.toLowerCase())) {
      return res.status(409).json({ detail: `Employee ID "${manualCode}" already exists` });
    }
  }
  const empCode = manualCode || `EMP-${String(id).padStart(4, "0")}`;
  const row = {
    id,
    employee_code: empCode,
    employee_id: empCode,
    full_name: b.full_name,
    email: b.email || "",
    phone: b.phone || "",
    department_id: Number(b.department_id || 1),
    department_name: dept?.name || "General",
    designation: b.designation || "",
    joining_date: b.joining_date || new Date().toISOString().slice(0, 10),
    date_of_birth: b.date_of_birth || null,
    basic_salary: Number(b.basic_salary || 40000),
    is_active: b.is_active !== false,
  };
  db.employees.push(row);
  scheduleSave();
  res.status(201).json(row);
});

router.get("/hr/employees/:id", requirePerm("hr", "view"), (req, res) => {
  const emp = db.employees.find((e) => e.id === Number(req.params.id));
  if (!emp) return res.status(404).json({ detail: "Employee not found" });
  const code = emp.employee_code || emp.employee_id || "";
  res.json({ ...emp, employee_code: code, employee_id: code });
});

router.put("/hr/employees/:id", requirePerm("hr", "edit"), (req, res) => {
  const emp = db.employees.find((e) => e.id === Number(req.params.id));
  if (!emp) return res.status(404).json({ detail: "Employee not found" });
  const b = req.body || {};
  if (b.employee_code !== undefined || b.employee_id !== undefined) {
    const nextCode = String(b.employee_code ?? b.employee_id ?? "").trim();
    if (nextCode) {
      if (nextCode.length > 40) return res.status(400).json({ detail: "Employee ID must be 40 characters or less" });
      if (!/^[A-Za-z0-9._/-]+$/.test(nextCode)) return res.status(400).json({ detail: "Employee ID may only contain letters, numbers, -, _, ., /" });
      if (db.employees.some((e) => e.id !== emp.id && String(e.employee_code || e.employee_id || "").trim().toLowerCase() === nextCode.toLowerCase())) {
        return res.status(409).json({ detail: `Employee ID "${nextCode}" already exists` });
      }
      emp.employee_code = nextCode;
      emp.employee_id = nextCode;
      if (emp.user_id) {
        const linkedUser = db.users.find((u) => Number(u.id) === Number(emp.user_id));
        if (linkedUser) linkedUser.employee_code = nextCode;
      }
    }
  }
  Object.assign(emp, b, { id: emp.id, employee_code: emp.employee_code || emp.employee_id, employee_id: emp.employee_code || emp.employee_id });
  scheduleSave();
  res.json(emp);
});

router.get("/hr/employees/:id/documents", requirePerm("hr", "view"), (req, res) => {
  const emp = db.employees.find((e) => e.id === Number(req.params.id));
  res.json(emp?.documents || []);
});

router.post("/hr/employees/:id/documents", requirePerm("hr", "upload"), upload.single("file"), (req, res) => {
  const emp = db.employees.find((e) => e.id === Number(req.params.id));
  if (!emp) return res.status(404).json({ detail: "Employee not found" });
  const stored = req.file ? saveUploadBuffer("documents", req.file.originalname, req.file.buffer) : null;
  emp.documents = emp.documents || [];
  const doc = { id: nextId(), title: req.body?.title || req.file?.originalname || "HR Doc", filename: stored?.originalFilename, rel_path: stored?.relPath, uploaded_at: new Date().toISOString() };
  emp.documents.push(doc);
  scheduleSave();
  res.status(201).json(doc);
});

router.get("/hr/leave-types", (req, res) => res.json(LEAVE_TYPES));

router.get("/hr/employees/:id/leave-balance", requirePerm("hr", "view"), (req, res) => {
  const empId = Number(req.params.id);
  const used = (code) => db.leaves.filter((l) => l.employee_id === empId && l.leave_type_code === code && l.status === "APPROVED").length;
  res.json(LEAVE_TYPES.map((lt) => ({ ...lt, used: used(lt.code), balance: lt.annual_quota - used(lt.code) })));
});

router.get("/hr/leaves", requirePerm("hr", "view"), (req, res) => {
  const st = req.query.status ? String(req.query.status).toUpperCase() : null;
  let rows = db.leaves;
  if (st) rows = rows.filter((l) => l.status === st);
  res.json(
    rows.map((l) => {
      const emp = db.employees.find((e) => e.id === l.employee_id);
      return { ...l, employee_name: emp?.full_name || "Employee" };
    })
  );
});

router.post("/hr/leaves", requirePerm("hr", "create"), (req, res) => {
  const b = req.body || {};
  const lt = LEAVE_TYPES.find((t) => t.id === Number(b.leave_type_id)) || LEAVE_TYPES[0];
  const row = { id: nextId(), employee_id: Number(b.employee_id), leave_type_id: lt.id, leave_type_code: lt.code, leave_type_name: lt.name, from_date: b.from_date, to_date: b.to_date, reason: b.reason || "", status: "PENDING", created_at: new Date().toISOString() };
  db.leaves.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.post("/hr/leaves/:id/decision", requirePerm("hr", "approve"), (req, res) => {
  const l = db.leaves.find((x) => x.id === Number(req.params.id));
  if (!l) return res.status(404).json({ detail: "Leave request not found" });
  l.status = String(req.body?.action || "approve").toLowerCase() === "reject" ? "REJECTED" : "APPROVED";
  l.remarks = req.body?.remarks || "";
  scheduleSave();
  res.json(l);
});

router.get("/hr/attendance", requirePerm("hr", "view"), (req, res) => {
  const empId = Number(req.query.employee_id);
  const year = Number(req.query.year || new Date().getFullYear());
  const month = Number(req.query.month || new Date().getMonth() + 1);
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  res.json(db.attendance.filter((a) => (!empId || a.employee_id === empId) && String(a.on_date || "").startsWith(prefix)));
});

router.post("/hr/attendance", requirePerm("hr", "edit"), (req, res) => {
  const { employee_id, on_date, status } = req.body || {};
  let rec = db.attendance.find((a) => a.employee_id === Number(employee_id) && a.on_date === on_date);
  if (rec) rec.status = status;
  else {
    rec = { id: nextId(), employee_id: Number(employee_id), on_date, status };
    db.attendance.push(rec);
  }
  scheduleSave();
  res.json(rec);
});

router.get("/hr/attendance/locks", requirePerm("hr", "view"), (req, res) => res.json(db.attendanceLocks || []));
router.post("/hr/attendance/lock-month", requirePerm("hr", "approve"), (req, res) => {
  db.attendanceLocks = db.attendanceLocks || [];
  const row = { id: nextId(), ...req.body, locked_at: new Date().toISOString() };
  db.attendanceLocks.push(row);
  scheduleSave();
  res.json(row);
});
router.post("/hr/attendance/unlock-month", requirePerm("hr", "approve"), (req, res) => {
  db.attendanceLocks = (db.attendanceLocks || []).filter((l) => !(l.year === req.body?.year && l.month === req.body?.month));
  scheduleSave();
  res.json({ ok: true });
});

router.get("/hr/payroll", requirePerm("hr", "view"), (req, res) => {
  const year = Number(req.query.year || new Date().getFullYear());
  const month = Number(req.query.month || new Date().getMonth() + 1);
  res.json(db.payrolls.filter((p) => p.year === year && p.month === month));
});

router.post("/hr/payroll/run", requirePerm("hr", "create"), (req, res) => {
  const year = Number(req.body?.year || new Date().getFullYear());
  const month = Number(req.body?.month || new Date().getMonth() + 1);
  const existing = db.payrolls.filter((p) => p.year === year && p.month === month);
  if (existing.length > 0) return res.json(existing);
  const rows = db.employees.filter((e) => e.is_active).map((e) => {
    const basic = Number(e.basic_salary || 45000);
    const hra = Math.round(basic * 0.4);
    const gross = basic + hra;
    const pf = Math.round(basic * 0.12);
    const p = { id: nextId(), employee_id: e.id, employee_name: e.full_name, year, month, basic, hra, gross, deductions: pf, net_pay: gross - pf, status: "DRAFT" };
    db.payrolls.push(p);
    return p;
  });
  scheduleSave();
  res.status(201).json(rows);
});

router.post("/hr/payroll/:id/finalize", requirePerm("hr", "approve"), (req, res) => {
  const p = db.payrolls.find((x) => x.id === Number(req.params.id));
  if (!p) return res.status(404).json({ detail: "Payroll record not found" });
  p.status = "FINALIZED";
  scheduleSave();
  res.json(p);
});

async function sendPayslipPdf(p, res) {
  const emp = db.employees.find((e) => e.id === p.employee_id) || {};
  const buf = await generateStandardDocPdf({
    docTitle: "SALARY PAYSLIP",
    docNo: `PAY-${p.year}-${String(p.month).padStart(2, "0")}-${p.id}`,
    docDate: new Date().toISOString().slice(0, 10),
    status: p.status || "FINALIZED",
    partyLabel: "Employee",
    partyName: `${p.employee_name || emp.full_name || "Employee"} (${emp.employee_code || "-"})`,
    meta: [
      { label: "Department", value: emp.department_name || "-" },
      { label: "Designation", value: emp.designation || "-" },
      { label: "Pay Period", value: `${String(p.month).padStart(2, "0")}/${p.year}` },
    ],
    items: [
      { line_no: 1, description: "Basic Salary", quantity: 1, unit: "Month", unit_price: p.basic || 0, amount: p.basic || 0 },
      { line_no: 2, description: "House Rent Allowance (HRA)", quantity: 1, unit: "Month", unit_price: p.hra || 0, amount: p.hra || 0 },
      { line_no: 3, description: "Less: PF / Deductions", quantity: 1, unit: "Month", unit_price: -(p.deductions || 0), amount: -(p.deductions || 0) },
    ],
    totals: [
      { label: "Gross Earnings", value: fmtINR(p.gross || 0) },
      { label: "Deductions", value: fmtINR(p.deductions || 0) },
      { label: "Net Pay", value: fmtINR(p.net_pay || 0), bold: true },
    ],
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="payslip_${p.year}_${p.month}_${p.id}.pdf"`);
  res.send(buf);
}

router.get("/hr/payroll/:id/pdf", requirePerm("hr", "view"), async (req, res) => {
  const p = db.payrolls.find((x) => x.id === Number(req.params.id));
  if (!p) return res.status(404).json({ detail: "Payroll record not found" });
  await sendPayslipPdf(p, res);
});

router.get("/hr/me/payslips/:id/pdf", async (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  const p = db.payrolls.find((x) => x.id === Number(req.params.id) && (req.ctx.isAdmin() || x.employee_id === emp?.id));
  if (!p) return res.status(404).json({ detail: "Payslip not found" });
  await sendPayslipPdf(p, res);
});

function parseStaffWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheetName = wb.SheetNames.find((s) => s.toLowerCase() === "staff") || wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  const rows = [];
  let ready = 0;
  let skip = 0;
  let errCount = 0;
  let logins = 0;

  raw.forEach((r, idx) => {
    const rowNum = idx + 2;
    const norm = {};
    for (const [k, v] of Object.entries(r)) {
      norm[String(k || "").trim().toLowerCase().replace(/\s+/g, "_")] = v;
    }
    const fullName = String(norm.full_name || norm.name || "").trim();
    const empCode = String(norm.employee_code || norm.emp_code || "").trim();
    const deptRaw = String(norm.department || norm.dept || "").trim();
    const designation = String(norm.designation || "").trim();
    const email = String(norm.email || "").trim();
    const phone = String(norm.phone || norm.mobile || "").trim();
    const basicSalary = Number(norm.basic_salary || norm.salary || 40000);
    const joiningDate = String(norm.joining_date || new Date().toISOString().slice(0, 10)).trim();
    const createLogin = ["yes", "true", "1", "y"].includes(String(norm.create_login || "").trim().toLowerCase());
    const username = String(norm.username || (email ? email.split("@")[0] : "")).trim().toLowerCase();
    const roleRaw = String(norm.role || "Employee").trim();

    const messages = [];
    let status = "READY";

    if (!fullName) {
      status = "ERROR";
      messages.push("full_name is required");
    }
    const deptObj =
      db.departments.find((d) => d.code.toLowerCase() === deptRaw.toLowerCase() || d.name.toLowerCase() === deptRaw.toLowerCase()) ||
      db.departments[0];
    if (deptRaw && !db.departments.some((d) => d.code.toLowerCase() === deptRaw.toLowerCase() || d.name.toLowerCase() === deptRaw.toLowerCase())) {
      messages.push(`Unknown department '${deptRaw}' — mapped to ${deptObj.code}`);
    }
    const roleObj =
      db.roles.find((rl) => rl.name.toLowerCase() === roleRaw.toLowerCase() || rl.code?.toLowerCase() === roleRaw.toLowerCase()) ||
      db.roles[db.roles.length - 1];

    const existingEmp = db.employees.find(
      (e) => (empCode && e.employee_code?.toLowerCase() === empCode.toLowerCase()) || (email && e.email?.toLowerCase() === email.toLowerCase())
    );
    if (status === "READY" && existingEmp) {
      status = "SKIP";
      messages.push(`Already exists (${existingEmp.employee_code})`);
    }
    if (status === "READY" && createLogin) {
      if (!username) {
        status = "ERROR";
        messages.push("username required when create_login is YES");
      } else if (db.users.some((u) => u.username.toLowerCase() === username)) {
        status = "ERROR";
        messages.push(`Username '${username}' already taken`);
      }
    }

    if (status === "READY") {
      ready += 1;
      if (createLogin) logins += 1;
    } else if (status === "SKIP") {
      skip += 1;
    } else {
      errCount += 1;
    }

    rows.push({
      row: rowNum,
      status,
      full_name: fullName,
      employee_code: empCode,
      department: deptObj.name,
      department_id: deptObj.id,
      department_code: deptObj.code,
      designation,
      email,
      phone,
      basic_salary: Number.isFinite(basicSalary) && basicSalary > 0 ? basicSalary : 40000,
      joining_date: joiningDate,
      create_login: createLogin,
      username,
      role: roleObj.name,
      role_id: roleObj.id,
      messages,
    });
  });

  return { counts: { READY: ready, SKIP: skip, ERROR: errCount }, logins, rows };
}

router.get("/hr/import/template", requirePerm("hr", "view"), (_req, res) => {
  const wb = XLSX.utils.book_new();
  const sample = [
    {
      full_name: "Priya Verma",
      employee_code: "EMP-0999",
      department: "ENG",
      designation: "Design Engineer",
      email: "priya.verma@abilityautomation.in",
      phone: "9811001122",
      basic_salary: 55000,
      joining_date: new Date().toISOString().slice(0, 10),
      create_login: "YES",
      username: "priya.verma",
      role: db.roles[db.roles.length - 1]?.name || "Engineer",
    },
  ];
  const help = [
    { Field: "full_name", Required: "YES", Notes: "Employee full name" },
    { Field: "employee_code", Required: "NO", Notes: "Auto-generated if blank" },
    { Field: "department", Required: "YES", Notes: `Codes: ${db.departments.map((d) => d.code).join(", ")}` },
    { Field: "create_login", Required: "NO", Notes: "YES or NO — creates ERP login with temporary password" },
    { Field: "role", Required: "NO", Notes: `Roles: ${db.roles.map((r) => r.name).join(", ")}` },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sample), "Staff");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(help), "Help");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", 'attachment; filename="staff_import_template.xlsx"');
  res.send(buf);
});

router.post("/hr/import/preview", requirePerm("hr", "create"), upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ detail: "Excel file is required" });
  try {
    res.json(parseStaffWorkbook(req.file.buffer));
  } catch (err) {
    res.status(400).json({ detail: `Could not read Excel file: ${err.message}` });
  }
});

router.post("/hr/import/commit", requirePerm("hr", "create"), upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ detail: "Excel file is required" });
  const parsed = parseStaffWorkbook(req.file.buffer);
  let created = 0;
  let loginsCreated = 0;
  const welcomeFiles = [];
  const resultsRows = [];

  for (const r of parsed.rows) {
    if (r.status !== "READY") {
      resultsRows.push({ Row: r.row, Name: r.full_name, Result: r.status, Notes: r.messages.join("; ") });
      continue;
    }
    const empId = nextId();
    const empCode = r.employee_code || `EMP-${String(empId).padStart(4, "0")}`;
    let userId = null;
    let tempPwd = "";
    if (r.create_login) {
      tempPwd = `Ab@${crypto.randomBytes(3).toString("hex")}!`;
      userId = nextId();
      db.users.push({
        id: userId,
        employee_code: empCode,
        username: r.username,
        full_name: r.full_name,
        email: r.email || `${r.username}@abilityautomation.in`,
        phone: r.phone || "",
        department_id: r.department_id,
        role_id: r.role_id,
        password_hash: bcrypt.hashSync(tempPwd, 10),
        must_change_password: true,
        is_active: true,
        failed_attempts: 0,
        locked_until: null,
        created_at: new Date().toISOString(),
      });
      loginsCreated += 1;
      welcomeFiles.push({
        name: `welcome_${r.username}.txt`,
        content: [
          `Ability ERP - Welcome Pack`,
          `Employee: ${r.full_name} (${empCode})`,
          `Department: ${r.department}`,
          `Login URL: ${req.body?.login_url || resolveRequestOrigin(req)}`,
          `Username: ${r.username}`,
          `Temporary Password: ${tempPwd}`,
          `Note: Change temporary password on first sign-in.`,
        ].join("\n"),
      });
    }
    db.employees.push({
      id: empId,
      user_id: userId,
      employee_code: empCode,
      full_name: r.full_name,
      email: r.email || "",
      phone: r.phone || "",
      department_id: r.department_id,
      department_name: r.department,
      designation: r.designation || "",
      joining_date: r.joining_date,
      basic_salary: r.basic_salary,
      is_active: true,
    });
    created += 1;
    resultsRows.push({ Row: r.row, Name: r.full_name, EmployeeCode: empCode, Result: "CREATED", Login: r.create_login ? r.username : "No" });
  }
  addAudit(req.ctx.user, "hr", "STAFF_IMPORT", "bulk_import", null, null, { created, loginsCreated }, null, req.ctx.ip);
  scheduleSave();

  const outWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(outWb, XLSX.utils.json_to_sheet(resultsRows), "Import Results");
  const outXlsx = XLSX.write(outWb, { type: "buffer", bookType: "xlsx" });

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="staff_import_results.zip"');
  res.setHeader("X-Import-Created", String(created));
  res.setHeader("X-Import-Skipped", String(parsed.counts.SKIP));
  res.setHeader("X-Import-Errors", String(parsed.counts.ERROR));
  res.setHeader("X-Import-Logins", String(loginsCreated));

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.pipe(res);
  archive.append(outXlsx, { name: "staff_import_results.xlsx" });
  for (const wf of welcomeFiles) {
    archive.append(wf.content, { name: wf.name });
  }
  archive.finalize();
});

// Self-service HR
router.get("/hr/me/profile", (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  if (!emp) {
    return res.json({
      linked: false,
      user_id: req.ctx.user.id,
      full_name: req.ctx.user.full_name || req.ctx.user.username,
      email: req.ctx.user.email || "",
    });
  }
  return res.json({ ...emp, linked: true });
});
router.get("/hr/me/leave-balance", (req, res) => {
  res.json(LEAVE_TYPES.map((lt) => ({ ...lt, used: 0, balance: lt.annual_quota })));
});
router.get("/hr/me/leaves", (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  res.json(db.leaves.filter((l) => l.employee_id === emp?.id));
});
router.post("/hr/me/leaves", (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  const b = req.body || {};
  const lt = LEAVE_TYPES.find((t) => t.id === Number(b.leave_type_id)) || LEAVE_TYPES[0];
  const row = { id: nextId(), employee_id: emp?.id || req.ctx.user.id, leave_type_id: lt.id, leave_type_code: lt.code, leave_type_name: lt.name, from_date: b.from_date, to_date: b.to_date, reason: b.reason || "", status: "PENDING" };
  db.leaves.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});
router.post("/hr/me/leaves/:id/cancel", (req, res) => {
  const l = db.leaves.find((x) => x.id === Number(req.params.id));
  if (l) {
    l.status = "CANCELLED";
    scheduleSave();
  }
  res.json({ ok: true });
});
router.get("/hr/me/attendance", (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  if (!emp) return res.json({ linked: false, summary: {}, records: [] });
  res.json({ linked: true, summary: {}, records: db.attendance.filter((a) => a.employee_id === emp.id) });
});
router.get("/hr/me/payslips", (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  res.json(db.payrolls.filter((p) => p.employee_id === emp?.id && p.status === "FINALIZED"));
});

// ---------- Assets ----------
router.get("/assets/options", (req, res) => {
  res.json({ categories: ["Laptop", "Mobile", "Test Equipment", "Tool Kit", "Vehicle", "Furniture"], statuses: ["AVAILABLE", "ASSIGNED", "MAINTENANCE", "RETIRED"] });
});
router.get("/assets/summary", requirePerm("assets", "view"), (req, res) => {
  const active = db.assets.filter((a) => !a.deleted_at);
  const by_status = {};
  for (const a of active) {
    const st = a.status === "ASSIGNED" ? "ISSUED" : a.status;
    by_status[a.status] = (by_status[a.status] || 0) + 1;
    if (st !== a.status) by_status[st] = (by_status[st] || 0) + 1;
  }
  res.json({
    total: active.length,
    assigned: active.filter((a) => a.status === "ASSIGNED" || a.status === "ISSUED").length,
    available: active.filter((a) => a.status === "AVAILABLE").length,
    value: active.reduce((s, a) => s + Number(a.purchase_cost || 0), 0),
    by_status,
  });
});
function serializeAsset(a) {
  return {
    ...a,
    asset_code: a.asset_code || a.asset_tag || `AST-${a.id}`,
    category: String(a.category || "OTHER").toUpperCase(),
    make: a.make || "",
    model: a.model || "",
    status: a.status === "ASSIGNED" ? "ISSUED" : (a.status || "AVAILABLE"),
  };
}

function getMyAssignedAssets(req) {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  return db.assets
    .filter((a) => !a.deleted_at && (a.assigned_to === req.ctx.user.id || (emp && a.assigned_to === emp.id)))
    .map(serializeAsset);
}

router.get("/assets/me", (req, res) => {
  res.json(getMyAssignedAssets(req));
});

router.get("/assets/me/current", (req, res) => {
  res.json(getMyAssignedAssets(req));
});

router.get("/assets/me/history", (req, res) => {
  const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
  const myName = String(emp?.full_name || req.ctx.user.full_name || "").toLowerCase();
  const rows = [];
  for (const a of db.assets) {
    if (a.deleted_at) continue;
    const assetCode = a.asset_code || a.asset_tag || `AST-${a.id}`;
    const hist = Array.isArray(a.history) ? a.history : [];
    for (const h of hist) {
      const matchesUser =
        h.employee_id === emp?.id ||
        h.user_id === req.ctx.user.id ||
        (h.to && String(h.to).toLowerCase() === myName) ||
        (h.from && String(h.from).toLowerCase() === myName);
      if (!matchesUser) continue;
      const isReturned = h.event === "RETURNED" || Boolean(h.return_date);
      rows.push({
        id: h.id || nextId(),
        is_open: !isReturned,
        asset_name: a.name,
        asset_code: assetCode,
        issue_date: h.issue_date || h.date || a.purchase_date,
        return_date: h.return_date || (h.event === "RETURNED" ? h.date : null),
        condition_on_return: h.condition_on_return || (isReturned ? "GOOD" : null),
      });
    }
  }
  res.json(rows);
});

router.get("/assets/stickers.pdf", requirePerm("assets", "download"), async (req, res) => {
  const buf = await generateStandardDocPdf({
    docTitle: "ASSET INVENTORY STICKERS",
    docNo: "AST-LABELS",
    docDate: new Date().toISOString().slice(0, 10),
    status: "ACTIVE",
    partyLabel: "Location",
    partyName: "Ability Automation Solutions - Noida",
    items: db.assets.filter((a) => !a.deleted_at).map((a, idx) => ({ line_no: idx + 1, description: `${a.asset_tag} — ${a.name} (${a.serial_no || "N/A"})`, quantity: 1, unit: "Nos", unit_price: a.purchase_cost || 0, amount: a.purchase_cost || 0 })),
    totals: [],
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", 'attachment; filename="asset_stickers.pdf"');
  res.send(buf);
});
router.get("/assets/assignments/:aid/handover-slip", requirePerm("assets", "download"), async (req, res) => {
  const buf = await generateStandardDocPdf({ docTitle: "ASSET HANDOVER SLIP", docNo: `AST-HND-${req.params.aid}`, docDate: new Date().toISOString().slice(0, 10), status: "ISSUED", partyLabel: "Employee", partyName: "Staff Member", items: [], totals: [] });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", 'attachment; filename="asset_handover.pdf"');
  res.send(buf);
});
router.get("/assets", requirePerm("assets", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const cat = req.query.category ? String(req.query.category).toUpperCase() : null;
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  let rows = db.assets.filter((a) => !a.deleted_at).map(serializeAsset);
  if (q) rows = rows.filter((a) => `${a.asset_code} ${a.asset_tag} ${a.name} ${a.serial_no || ""}`.toLowerCase().includes(q));
  if (cat && cat !== "ALL") rows = rows.filter((a) => a.category === cat);
  if (status && status !== "ALL") rows = rows.filter((a) => a.status === status);
  res.json(rows);
});
router.post("/assets", requirePerm("assets", "create"), (req, res) => {
  const b = req.body || {};
  const id = nextId();
  const tag = b.tag_no || b.asset_tag || b.asset_code || `AST-${id}`;
  const row = {
    id,
    asset_tag: tag,
    asset_code: tag,
    name: b.name,
    category: String(b.category || "LAPTOP").toUpperCase(),
    make: b.make || "",
    model: b.model || "",
    serial_no: b.serial_no || "",
    specifications: b.specifications || "",
    location: b.location || "",
    status: "AVAILABLE",
    assigned_to: null,
    assigned_name: null,
    purchase_date: b.purchase_date || new Date().toISOString().slice(0, 10),
    purchase_cost: Number(b.purchase_cost || 0),
    notes: b.notes || "",
  };
  db.assets.unshift(row);
  scheduleSave();
  res.status(201).json(serializeAsset(row));
});
router.get("/assets/:id", requirePerm("assets", "view"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!a) return res.status(404).json({ detail: "Asset not found" });
  res.json(serializeAsset(a));
});
router.put("/assets/:id", requirePerm("assets", "edit"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!a) return res.status(404).json({ detail: "Asset not found" });
  Object.assign(a, req.body || {}, { id: a.id });
  scheduleSave();
  res.json(serializeAsset(a));
});
router.delete("/assets/:id", requirePerm("assets", "delete"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id));
  if (!a) return res.status(404).json({ detail: "Asset not found" });
  a.deleted_at = new Date().toISOString();
  scheduleSave();
  res.json({ ok: true });
});
router.post("/assets/:id/assign", requirePerm("assets", "edit"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id));
  if (!a) return res.status(404).json({ detail: "Asset not found" });
  const emp = db.employees.find((e) => e.id === Number(req.body?.employee_id));
  a.assigned_to = emp?.id || Number(req.body?.employee_id);
  a.assigned_name = emp?.full_name || "Employee";
  a.status = "ISSUED";
  a.history = a.history || [];
  a.history.unshift({
    id: nextId(),
    event: "ASSIGNED",
    employee_id: emp?.id || null,
    user_id: emp?.user_id || null,
    to: a.assigned_name,
    issue_date: new Date().toISOString().slice(0, 10),
    date: new Date().toISOString(),
  });
  scheduleSave();
  res.json(serializeAsset(a));
});
router.post("/assets/:id/return", requirePerm("assets", "edit"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id));
  if (!a) return res.status(404).json({ detail: "Asset not found" });
  const emp = db.employees.find((e) => e.id === a.assigned_to);
  a.history = a.history || [];
  a.history.unshift({
    id: nextId(),
    event: "RETURNED",
    employee_id: emp?.id || a.assigned_to || null,
    user_id: emp?.user_id || null,
    from: a.assigned_name,
    issue_date: a.history[0]?.issue_date || a.purchase_date,
    return_date: new Date().toISOString().slice(0, 10),
    condition_on_return: req.body?.condition || "GOOD",
    date: new Date().toISOString(),
  });
  a.assigned_to = null;
  a.assigned_name = null;
  a.status = "AVAILABLE";
  scheduleSave();
  res.json(serializeAsset(a));
});
router.post("/assets/:id/move", requirePerm("assets", "edit"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id));
  if (!a) return res.status(404).json({ detail: "Asset not found" });
  a.location = req.body?.to_location;
  a.movements = a.movements || [];
  a.movements.unshift({ id: nextId(), to_location: a.location, remarks: req.body?.remarks || "", date: new Date().toISOString() });
  scheduleSave();
  res.json(serializeAsset(a));
});
router.get("/assets/:id/history", requirePerm("assets", "view"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id));
  res.json(a?.history || []);
});
router.get("/assets/:id/movements", requirePerm("assets", "view"), (req, res) => {
  const a = db.assets.find((x) => x.id === Number(req.params.id));
  res.json(a?.movements || []);
});

// ---------- Appraisals ----------
function normAppraisalStatus(s) {
  if (s === "SELF_PENDING") return "DRAFT";
  if (s === "MANAGER_PENDING") return "SELF_SUBMITTED";
  if (s === "HR_PENDING") return "MANAGER_REVIEWED";
  return s || "DRAFT";
}

function serializeAppraisalCycle(c) {
  const forms = db.appraisals.filter((f) => f.cycle_id === c.id);
  const by_status = {};
  for (const f of forms) {
    const st = normAppraisalStatus(f.status);
    by_status[st] = (by_status[st] || 0) + 1;
  }
  return {
    ...c,
    code: c.code || `CYC-${c.id}`,
    period: c.period || "ANNUAL",
    status: c.status === "ACTIVE" ? "OPEN" : (c.status || "OPEN"),
    total_forms: forms.length,
    by_status,
  };
}

function serializeAppraisalForm(f) {
  const emp = db.employees.find((e) => e.id === f.employee_id);
  const cyc = db.appraisalCycles.find((c) => c.id === f.cycle_id);
  const goals = Array.isArray(f.goals) ? f.goals : [];
  return {
    ...f,
    status: normAppraisalStatus(f.status),
    employee_name: f.employee_name || emp?.full_name || "Employee",
    employee_code: f.employee_code || emp?.employee_code || "",
    designation: f.designation || emp?.designation || "",
    cycle_code: cyc?.code || `CYC-${f.cycle_id}`,
    cycle_name: cyc?.name || "",
    cycle_start: cyc?.start_date || null,
    cycle_end: cyc?.end_date || null,
    reporting_to_name: f.reporting_to_name || null,
    goal_count: goals.length,
    goals,
  };
}

router.get("/appraisals/options", (req, res) => {
  const is_hr = req.ctx.isAdmin() || req.ctx.dept?.code === "HRD" || req.ctx.can("appraisals", "create");
  res.json({
    is_hr,
    periods: ["ANNUAL", "HALF_YEARLY", "QUARTERLY", "PROBATION"],
    recommendations: ["PROMOTION", "SALARY_REVISION", "BONUS", "TRAINING", "PIP", "NO_CHANGE"],
    statuses: ["DRAFT", "SELF_SUBMITTED", "MANAGER_REVIEWED", "FINALIZED"],
  });
});
router.get("/appraisals/cycles", requirePerm("appraisals", "view"), (req, res) => {
  res.json(db.appraisalCycles.map(serializeAppraisalCycle));
});
router.post("/appraisals/cycles", requirePerm("appraisals", "create"), (req, res) => {
  const id = nextId();
  const c = { id, code: req.body?.code || `CYC-${id}`, period: req.body?.period || "ANNUAL", status: "OPEN", ...req.body };
  c.status = "OPEN";
  db.appraisalCycles.unshift(c);
  scheduleSave();
  res.status(201).json(serializeAppraisalCycle(c));
});
router.post("/appraisals/cycles/:id/generate-forms", requirePerm("appraisals", "create"), (req, res) => {
  const cycleId = Number(req.params.id);
  let created = 0;
  for (const emp of db.employees.filter((e) => e.is_active)) {
    if (!db.appraisals.some((f) => f.cycle_id === cycleId && f.employee_id === emp.id)) {
      db.appraisals.push({
        id: nextId(),
        cycle_id: cycleId,
        employee_id: emp.id,
        employee_name: emp.full_name,
        employee_code: emp.employee_code,
        designation: emp.designation,
        status: "DRAFT",
        goals: [],
        self_highlights: "",
        self_challenges: "",
        self_development: "",
        manager_strengths: "",
        manager_improvements: "",
        manager_recommendation: "",
        manager_overall_rating: null,
        hr_comments: "",
        final_rating: null,
        final_score: null,
      });
      created += 1;
    }
  }
  scheduleSave();
  res.json({ created });
});
router.post("/appraisals/cycles/:id/close", requirePerm("appraisals", "approve"), (req, res) => {
  const c = db.appraisalCycles.find((x) => x.id === Number(req.params.id));
  if (!c) return res.status(404).json({ detail: "Cycle not found" });
  c.status = "CLOSED";
  scheduleSave();
  res.json(serializeAppraisalCycle(c));
});
router.get("/appraisals/forms", (req, res) => {
  const scope = String(req.query.scope || "mine");
  if (scope === "me" || scope === "mine") {
    const emp = db.employees.find((e) => e.user_id === req.ctx.user.id);
    return res.json(db.appraisals.filter((f) => f.employee_id === emp?.id).map(serializeAppraisalForm));
  }
  return res.json(db.appraisals.map(serializeAppraisalForm));
});
router.get("/appraisals/forms/:id", (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Appraisal form not found" });
  res.json(serializeAppraisalForm(f));
});
router.post("/appraisals/forms/:id/goals", (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  f.goals = Array.isArray(f.goals) ? f.goals : [];
  const g = { id: nextId(), ...req.body, self_score: null, manager_score: null };
  f.goals.push(g);
  scheduleSave();
  res.status(201).json(g);
});
router.put("/appraisals/forms/:id/goals/:gid/self-score", (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  const g = f?.goals?.find((x) => x.id === Number(req.params.gid));
  if (!g) return res.status(404).json({ detail: "Goal not found" });
  Object.assign(g, req.body || {});
  scheduleSave();
  res.json(g);
});
router.put("/appraisals/forms/:id/goals/:gid/manager-score", requirePerm("appraisals", "approve"), (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  const g = f?.goals?.find((x) => x.id === Number(req.params.gid));
  if (!g) return res.status(404).json({ detail: "Goal not found" });
  Object.assign(g, req.body || {});
  scheduleSave();
  res.json(g);
});
router.delete("/appraisals/forms/:id/goals/:gid", (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (f) f.goals = (f.goals || []).filter((x) => x.id !== Number(req.params.gid));
  scheduleSave();
  res.json({ ok: true });
});
router.put("/appraisals/forms/:id/self", (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  const b = req.body || {};
  if (b.highlights !== undefined) f.self_highlights = b.highlights;
  if (b.challenges !== undefined) f.self_challenges = b.challenges;
  if (b.development !== undefined) f.self_development = b.development;
  Object.assign(f, b);
  scheduleSave();
  res.json(serializeAppraisalForm(f));
});
router.put("/appraisals/forms/:id/manager", requirePerm("appraisals", "approve"), (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  const b = req.body || {};
  if (b.strengths !== undefined) f.manager_strengths = b.strengths;
  if (b.improvements !== undefined) f.manager_improvements = b.improvements;
  if (b.recommendation !== undefined) f.manager_recommendation = b.recommendation;
  if (b.overall_rating !== undefined) f.manager_overall_rating = b.overall_rating;
  Object.assign(f, b);
  scheduleSave();
  res.json(serializeAppraisalForm(f));
});
router.post("/appraisals/forms/:id/submit-self", (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  f.status = "SELF_SUBMITTED";
  scheduleSave();
  res.json(serializeAppraisalForm(f));
});
router.post("/appraisals/forms/:id/submit-manager", requirePerm("appraisals", "approve"), (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  f.status = "MANAGER_REVIEWED";
  scheduleSave();
  res.json(serializeAppraisalForm(f));
});
router.post("/appraisals/forms/:id/finalize", requirePerm("appraisals", "approve"), (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  const b = req.body || {};
  const goals = Array.isArray(f.goals) ? f.goals : [];
  const totalWeight = goals.reduce((s, g) => s + Number(g.weight || 0), 0);
  let calcScore = f.manager_overall_rating || 4;
  if (totalWeight > 0) {
    const weighted = goals.reduce((s, g) => s + Number(g.manager_score ?? g.self_score ?? 4) * Number(g.weight || 0), 0) / totalWeight;
    calcScore = Math.round(weighted * 10) / 10;
  }
  f.hr_comments = b.hr_comments ?? f.hr_comments;
  f.final_score = f.final_score ?? calcScore;
  f.final_rating = b.override_rating || f.final_rating || `${f.final_score}/5`;
  f.status = "FINALIZED";
  scheduleSave();
  res.json(serializeAppraisalForm(f));
});
router.get("/appraisals/forms/:id/report.pdf", async (req, res) => {
  const f = db.appraisals.find((x) => x.id === Number(req.params.id));
  if (!f) return res.status(404).json({ detail: "Form not found" });
  const buf = await generateStandardDocPdf({ docTitle: "APPRAISAL REPORT", docNo: `APR-${f.id}`, docDate: new Date().toISOString().slice(0, 10), status: normAppraisalStatus(f.status), partyLabel: "Employee", partyName: f.employee_name, items: [], totals: [] });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="appraisal_${f.id}.pdf"`);
  res.send(buf);
});

// ---------- Service, Warranty, AMC, Commissioning, Portal & QR ----------
router.get("/service/summary/dashboard", requirePerm("service", "view"), (req, res) => {
  const active = db.serviceTickets.filter((t) => !t.deleted_at);
  const by_status = {};
  const open_by_priority = {};
  for (const t of active) {
    by_status[t.status] = (by_status[t.status] || 0) + 1;
    if (["OPEN", "ASSIGNED", "IN_PROGRESS", "ON_HOLD"].includes(t.status)) {
      open_by_priority[t.priority || "NORMAL"] = (open_by_priority[t.priority || "NORMAL"] || 0) + 1;
    }
  }
  res.json({
    open: active.filter((t) => t.status === "OPEN").length,
    in_progress: active.filter((t) => t.status === "IN_PROGRESS").length,
    resolved: active.filter((t) => t.status === "RESOLVED" || t.status === "CLOSED").length,
    total: active.length,
    by_status,
    open_by_priority,
  });
});
router.get("/service", requirePerm("service", "view"), (req, res) => {
  res.json(db.serviceTickets.filter((t) => !t.deleted_at).map((t) => ({ ...t, customer_name: db.customers.find((c) => c.id === t.customer_id)?.name || "Customer", order_no: db.orders.find((o) => o.id === t.order_id)?.order_no || null })));
});
router.post("/service", requirePerm("service", "create"), (req, res) => {
  const b = req.body || {};
  const row = { id: nextId(), ticket_no: nextSeq("SERVICE", getDefaultFyCode()), customer_id: b.customer_id ? Number(b.customer_id) : null, order_id: b.order_id ? Number(b.order_id) : null, subject: b.subject || "Service Request", description: b.description || "", priority: b.priority || "NORMAL", status: "OPEN", assigned_to: b.assigned_to ? Number(b.assigned_to) : req.ctx.user.id, created_at: new Date().toISOString(), replies: [] };
  db.serviceTickets.unshift(row);
  scheduleSave();
  const mailCfg = getEffectiveEmailConfig();
  const cust = db.customers.find((c) => c.id === row.customer_id);
  const assignee = db.users.find((u) => u.id === Number(row.assigned_to));
  const notifyTo = [assignee?.email, cust?.email, ...(mailCfg.alert_recipients || [])].filter(Boolean);
  if (notifyTo.length) {
    queueErpEmailAsync({
      eventKey: "SERVICE_TICKET_CREATED",
      category: "SERVICE",
      toEmail: notifyTo,
      entityRef: row.ticket_no,
      vars: {
        ticket_no: row.ticket_no,
        customer_name: cust?.name || "Customer",
        subject: row.subject,
        priority: row.priority,
        assigned_engineer: assignee?.full_name || "Service Team",
      },
    });
  }
  res.status(201).json(row);
});
router.get("/service/:id", requirePerm("service", "view"), (req, res) => {
  const t = db.serviceTickets.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Ticket not found" });
  res.json({ ...t, attachments: db.serviceAttachments.filter((a) => a.ticket_id === t.id) });
});
router.put("/service/:id", requirePerm("service", "edit"), (req, res) => {
  const t = db.serviceTickets.find((x) => x.id === Number(req.params.id));
  if (!t) return res.status(404).json({ detail: "Ticket not found" });
  Object.assign(t, req.body || {}, { id: t.id });
  scheduleSave();
  res.json(t);
});
router.post("/service/:id/attachments", requirePerm("service", "upload"), upload.single("file"), (req, res) => {
  const t = db.serviceTickets.find((x) => x.id === Number(req.params.id));
  if (!t || !req.file) return res.status(400).json({ detail: "Ticket or file missing" });
  const stored = saveUploadBuffer("service", req.file.originalname, req.file.buffer);
  const att = { id: nextId(), ticket_id: t.id, filename: stored.originalFilename, rel_path: stored.relPath, file_size: stored.fileSize, uploaded_at: new Date().toISOString() };
  db.serviceAttachments.push(att);
  scheduleSave();
  res.status(201).json(att);
});
router.post("/service/:id/reply-to-customer", requirePerm("service", "edit"), (req, res) => {
  const t = db.serviceTickets.find((x) => x.id === Number(req.params.id));
  if (!t) return res.status(404).json({ detail: "Ticket not found" });
  t.replies = t.replies || [];
  t.replies.push({ id: nextId(), message: req.body?.message || "", by: req.ctx.user.full_name, created_at: new Date().toISOString() });
  scheduleSave();
  const cust = db.customers.find((c) => c.id === t.customer_id);
  const toEmail = String(req.body?.to_email || cust?.email || "").trim();
  if (toEmail.includes("@")) {
    queueErpEmailAsync({
      eventKey: "ERP_ALERT_NOTIFICATION",
      category: "SERVICE",
      toEmail,
      subject: `Service Update — ${t.ticket_no}: ${t.subject}`,
      body: `Dear ${cust?.name || "Customer"},\n\nUpdate on your service ticket ${t.ticket_no}:\n\n${req.body?.message || ""}\n\nRegards,\n${req.ctx.user.full_name}\nAbility Automation Solutions`,
      entityRef: t.ticket_no,
    });
  }
  res.json({ ok: true });
});
router.get("/service/:id/report.pdf", requirePerm("service", "download"), async (req, res) => {
  const t = db.serviceTickets.find((x) => x.id === Number(req.params.id));
  if (!t) return res.status(404).json({ detail: "Ticket not found" });
  const buf = await generateStandardDocPdf({ docTitle: "SERVICE REPORT", docNo: t.ticket_no, docDate: t.created_at.slice(0, 10), status: t.status, partyLabel: "Subject", partyName: t.subject, items: [], totals: [], notes: t.description });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${t.ticket_no.replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

router.get("/warranty", requirePerm("warranty", "view"), (req, res) => {
  const v2 = (db.warrantyCertificates || []).filter((w) => w.is_latest !== false);
  const legacy = (db.warranties || []).filter(
    (w) => !v2.some((c) => c.certificate_no === w.certificate_no)
  );
  res.json([...v2, ...legacy]);
});
router.post("/warranty", requirePerm("warranty", "create"), (req, res) => {
  const b = req.body || {};
  if (b.order_id || b.product_serial_id || b.product_serial_no) {
    const { generateWarrantyCertificate } = require("../warrantyAndPackingEngine");
    const out = generateWarrantyCertificate({ payload: b, ctx: req.ctx });
    if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
    return res.status(201).json(out.certificate);
  }
  const row = { id: nextId(), certificate_no: nextSeq("WARRANTY", getDefaultFyCode()), status: "ACTIVE", ...b };
  db.warranties.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.get("/amc", requirePerm("amc", "view"), (req, res) => {
  res.json(
    (db.amcs || []).map((a) => {
      const cust = db.customers.find((c) => c.id === Number(a.customer_id));
      const ord = a.order_id ? db.orders.find((o) => o.id === Number(a.order_id)) : null;
      const visits = (db.amcServiceVisits || []).filter((v) => Number(v.amc_contract_id) === Number(a.id));
      const billing = (db.amcBillingSchedules || []).filter((b) => Number(b.amc_contract_id) === Number(a.id));
      return {
        ...a,
        amc_no: a.amc_no || a.contract_no,
        contract_no: a.contract_no || a.amc_no,
        customer_name: cust?.name || a.customer_name || "",
        order_no: ord?.order_no || null,
        business_segment_id: a.business_segment_id || ord?.business_segment_id || null,
        business_segment: a.business_segment || ord?.business_segment || null,
        industry: a.industry || ord?.industry || cust?.industry || "",
        revenue_type: a.revenue_type || "AMC",
        project_code: a.project_code || ord?.project_code || "",
        project_name: a.project_name || ord?.project_name || "",
        visit_count: visits.length,
        completed_visits: visits.filter((v) => v.status === "COMPLETED").length,
        visits,
        billing_schedules: billing,
      };
    })
  );
});
router.post("/amc", requirePerm("amc", "create"), (req, res) => {
  const b = req.body || {};
  const ord = b.order_id ? db.orders.find((o) => o.id === Number(b.order_id)) : null;
  const cust = db.customers.find((c) => c.id === Number(b.customer_id || ord?.customer_id));
  let businessSegmentId = ord?.business_segment_id || null;
  let businessSegment = ord?.business_segment || null;
  if (b.business_segment || b.business_segment_id) {
    const segRes = resolveSegment(db, { business_segment_id: b.business_segment_id, business_segment: b.business_segment }, { allowInactive: false });
    if (!segRes.ok) return res.status(400).json({ detail: segRes.error });
    businessSegmentId = segRes.segment.id;
    businessSegment = segRes.segment.name;
  }
  const revRes = validateRevenueType(b.revenue_type || "AMC");
  if (!revRes.ok) return res.status(400).json({ detail: revRes.error });
  const no = nextSeq("AMC", getDefaultFyCode());
  const row = {
    id: nextId(),
    amc_no: no,
    contract_no: no,
    status: "ACTIVE",
    ...b,
    business_segment_id: businessSegmentId,
    business_segment: businessSegment,
    industry: b.industry || ord?.industry || cust?.industry || "",
    revenue_type: revRes.value || "AMC",
    project_code: b.project_code || ord?.project_code || "",
  };
  db.amcs.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.get("/commissioning", requirePerm("commissioning", "view"), (req, res) => res.json(db.commissioningReports));
router.post("/commissioning", requirePerm("commissioning", "create"), (req, res) => {
  const row = { id: nextId(), report_no: nextSeq("COMMISSIONING", getDefaultFyCode()), status: "DRAFT", ...req.body, created_at: new Date().toISOString() };
  db.commissioningReports.unshift(row);
  scheduleSave();
  const mailCfg = getEffectiveEmailConfig();
  const cust = db.customers.find((c) => c.id === Number(row.customer_id));
  const ord = row.order_id ? db.orders.find((o) => o.id === Number(row.order_id)) : null;
  const notifyTo = [cust?.email, ...(mailCfg.alert_recipients || [])].filter(Boolean);
  if (notifyTo.length) {
    queueErpEmailAsync({
      eventKey: "COMMISSIONING_COMPLETED",
      category: "COMMISSIONING",
      toEmail: notifyTo,
      entityRef: row.report_no,
      vars: {
        report_no: row.report_no,
        customer_name: cust?.name || row.customer_name || "Customer",
        project_name: ord?.project_name || row.project_name || "",
        site_location: row.site_location || ord?.project_location || "",
        engineer_name: row.engineer_name || req.ctx.user.full_name || "Commissioning Team",
      },
    });
  }
  res.status(201).json(row);
});

// Portal Admin
router.get("/portal/users", requirePerm("portal_admin", "view"), (req, res) => {
  res.json(db.portalUsers.map((u) => ({ ...u, customer_name: db.customers.find((c) => c.id === u.customer_id)?.name || "Customer" })));
});
router.post("/portal/users", requirePerm("portal_admin", "create"), (req, res) => {
  const tempPassword = req.body?.password ? String(req.body.password) : `AAS@${crypto.randomBytes(3).toString("hex")}`;
  const u = {
    id: nextId(),
    is_active: true,
    ...req.body,
    password_hash: bcrypt.hashSync(tempPassword, 8),
  };
  delete u.password;
  db.portalUsers.push(u);
  scheduleSave();
  res.status(201).json({ ...u, temp_password: tempPassword });
});
router.put("/portal/users/:id", requirePerm("portal_admin", "edit"), (req, res) => {
  const u = db.portalUsers.find((x) => x.id === Number(req.params.id));
  if (!u) return res.status(404).json({ detail: "Portal user not found" });
  Object.assign(u, req.body || {}, { id: u.id });
  const temp_password = req.body?.reset_password ? `AAS@${crypto.randomBytes(3).toString("hex")}` : undefined;
  if (temp_password) u.password_hash = bcrypt.hashSync(temp_password, 8);
  scheduleSave();
  res.json({ ...u, temp_password });
});
router.get("/portal/dashboard", (req, res) => {
  res.json({ orders: db.orders.slice(0, 3), service_tickets: db.serviceTickets.slice(0, 3) });
});

// QR (Real scannable QR PNGs + Sales Order panel documentation stickers)
function countOrderFiles(orderId) {
  const docCount = (db.documents || []).filter((d) => Number(d.order_id) === Number(orderId) && d.status !== "ARCHIVED").length;
  const dwgCount = (db.drawings || []).filter((d) => Number(d.order_id) === Number(orderId) && !d.deleted_at && Boolean(d.rel_path)).length;
  return docCount + dwgCount;
}

router.get("/qr", requirePerm("qr", "view"), (req, res) => {
  for (const o of db.orders || []) {
    if (!o.deleted_at) ensureOrderQrToken(o);
  }
  const typeFilter = String(req.query.entity_type || "").trim().toUpperCase();
  const origin = resolveRequestOrigin(req);
  let rows = (db.qrTokens || []).filter((t) => t.is_active !== false);
  if (typeFilter && typeFilter !== "ALL") {
    rows = rows.filter((t) => String(t.entity_type || "").toUpperCase() === typeFilter);
  }
  res.json(
    rows.map((t) => ({
      ...t,
      target_url: buildQrTargetUrl(t, origin),
    }))
  );
});

router.post("/qr", requirePerm("qr", "create"), (req, res) => {
  const b = req.body || {};
  const entityType = String(b.entity_type || "ORDER").toUpperCase();
  const entityId = Number(b.entity_id || 1);
  if (entityType === "ORDER") {
    const ord = (db.orders || []).find((o) => Number(o.id) === entityId && !o.deleted_at);
    if (ord) {
      const existing = ensureOrderQrToken(ord);
      saveNow();
      return res.status(201).json(existing);
    }
  }
  const token = crypto.randomBytes(8).toString("hex");
  const row = {
    id: nextId(),
    token,
    entity_type: entityType,
    entity_id: entityId,
    label: b.label || "",
    scan_count: 0,
    last_scanned_at: null,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  db.qrTokens.unshift(row);
  saveNow();
  res.status(201).json(row);
});

router.get("/qr/order/:orderId", requirePerm("orders", "view"), (req, res) => {
  const order = (db.orders || []).find((o) => Number(o.id) === Number(req.params.orderId) && !o.deleted_at);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  const qr = ensureOrderQrToken(order);
  saveNow();
  const cust = (db.customers || []).find((c) => Number(c.id) === Number(order.customer_id)) || null;
  const origin = resolveRequestOrigin(req);
  res.json({
    id: qr.id,
    token: qr.token,
    entity_type: "ORDER",
    entity_id: order.id,
    order_no: order.order_no,
    project_code: order.project_code,
    project_name: order.project_name,
    project_location: order.project_location || "",
    customer_name: cust ? cust.name : "",
    company_name: db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.",
    document_count: countOrderFiles(order.id),
    scan_count: qr.scan_count || 0,
    last_scanned_at: qr.last_scanned_at || null,
    panel_url: buildQrTargetUrl(qr, origin),
  });
});

router.post("/qr/order/:orderId/regenerate", requirePerm("qr", "edit"), (req, res) => {
  const order = (db.orders || []).find((o) => Number(o.id) === Number(req.params.orderId) && !o.deleted_at);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  for (const t of db.qrTokens || []) {
    if (String(t.entity_type || "").toUpperCase() === "ORDER" && Number(t.entity_id) === Number(order.id)) {
      t.is_active = false;
    }
  }
  const qr = ensureOrderQrToken(order);
  addAudit(req.ctx.user, "qr", "REGENERATE", order.order_no, order.order_no, null, { token: qr.token }, null, req.ctx.ip);
  saveNow();
  const origin = resolveRequestOrigin(req);
  res.json({
    ...qr,
    panel_url: buildQrTargetUrl(qr, origin),
  });
});

router.get("/qr/sticker-data", (req, res) => {
  const et = String(req.query.type || "ORDER").toUpperCase();
  const ids = String(req.query.ids || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const origin = resolveRequestOrigin(req);
  const companyName = db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.";

  const items = ids.map((id) => {
    if (et === "ORDER") {
      const order = (db.orders || []).find((o) => Number(o.id) === id && !o.deleted_at);
      if (!order) {
        return { id, entity_type: et, missing: true, company_name: companyName };
      }
      const qr = ensureOrderQrToken(order);
      const cust = (db.customers || []).find((c) => Number(c.id) === Number(order.customer_id)) || null;
      return {
        id: order.id,
        entity_type: "ORDER",
        token: qr.token,
        order_no: order.order_no,
        project_code: order.project_code,
        project_name: order.project_name,
        project_location: order.project_location || "",
        customer_name: cust ? cust.name : "",
        company_name: companyName,
        document_count: countOrderFiles(order.id),
        panel_url: buildQrTargetUrl(qr, origin),
      };
    }
    const existing = (db.qrTokens || []).find(
      (t) => t.is_active !== false && String(t.entity_type).toUpperCase() === et && Number(t.entity_id) === id
    );
    return {
      id,
      entity_type: et,
      token: existing?.token || null,
      label: existing?.label || `${et} #${id}`,
      company_name: companyName,
      panel_url: existing ? buildQrTargetUrl(existing, origin) : `${origin}/qr/${id}`,
    };
  });
  saveNow();
  res.json({ company_name: companyName, items });
});

router.get("/qr/image/:entityType/:id.png", async (req, res) => {
  try {
    const et = String(req.params.entityType || "ORDER").toUpperCase();
    const id = Number(req.params.id || 1);
    const origin = resolveRequestOrigin(req);
    let tokenRow = (db.qrTokens || []).find(
      (t) => t.is_active !== false && String(t.entity_type).toUpperCase() === et && Number(t.entity_id) === id
    );
    let order = null;
    if (et === "ORDER") {
      order = (db.orders || []).find((o) => Number(o.id) === id && !o.deleted_at);
      if (!tokenRow && order) {
        tokenRow = ensureOrderQrToken(order);
        saveNow();
      }
    }
    const targetUrl = tokenRow ? buildQrTargetUrl(tokenRow, origin) : `${origin}/orders/${id}`;
    const png = await renderQrPngBuffer(targetUrl);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "no-store");
    if (req.query.download === "1" || req.query.download === "true") {
      const baseName = order?.order_no ? String(order.order_no).replace(/[^a-zA-Z0-9._-]+/g, "_") : `${et}_${id}`;
      res.setHeader("Content-Disposition", `attachment; filename="QR_${baseName}.png"`);
    }
    res.send(png);
  } catch (err) {
    console.error("QR PNG render failed:", err.message);
    res.status(500).json({ detail: "Failed to render QR code" });
  }
});

router.get("/qr/resolve/:token", (req, res) => {
  const tok = String(req.params.token || "").trim();
  const q = (db.qrTokens || []).find((t) => t.token === tok && t.is_active !== false);
  if (!q) return res.status(404).json({ detail: "QR token not found or revoked" });
  const et = String(q.entity_type || "ORDER").toUpperCase();
  const routeMap = {
    ORDER: `/orders/${q.entity_id}`,
    ITEM: `/inventory`,
    INVENTORY: `/inventory`,
    ASSET: `/assets`,
    DRAWING: `/engineering/drawings?open=${q.entity_id}`,
    BOQ: `/boq?open=${q.entity_id}`,
  };
  res.json({
    entity_type: et,
    entity_id: q.entity_id,
    label: q.label || `${et} #${q.entity_id}`,
    redirect_path: routeMap[et] || `/orders/${q.entity_id}`,
    panel_docs_path: et === "ORDER" ? `/panel-docs/${q.token}` : null,
  });
});

router.post("/qr/:token/revoke", requirePerm("qr", "edit"), (req, res) => {
  const q = db.qrTokens.find((t) => t.token === req.params.token);
  if (q) q.is_active = false;
  scheduleSave();
  res.json({ ok: true });
});

module.exports = router;
