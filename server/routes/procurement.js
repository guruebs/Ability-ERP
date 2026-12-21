"use strict";

const express = require("express");
const { db, nextId, nextSeq, getDefaultFyCode, addAudit, scheduleSave } = require("../store");
const { authRequired, requirePerm, userBrief } = require("../security");
const { generateStandardDocPdf, fmtINR } = require("../pdf");
const { classifyWorkflowType, processPoGrnReceipt } = require("../workflowEngine");
const {
  syncPoSoAllocations,
  updatePoSoAllocationsOnGrn,
  buildProductSerialTraceDetail,
  buildMaterialSerialTraceDetail,
} = require("../manufacturingEngine");
const { getEffectiveEmailConfig, sendErpEmail, queueErpEmailAsync } = require("../mailEngine");

const router = express.Router();
router.use(authRequired);

const ALLOWED_VENDORS_VIEW = requirePerm("vendors", "view");
const ALLOWED_PO_VIEW = requirePerm("purchase_orders", "view");
const ALLOWED_INV_VIEW = requirePerm("inventory", "view");

function vendorById(id) {
  return db.vendors.find((v) => v.id === Number(id)) || null;
}

function itemById(id) {
  return db.inventoryItems.find((i) => i.id === Number(id)) || null;
}

function serializePo(p) {
  const v = vendorById(p.vendor_id);
  const o = db.orders.find((ord) => ord.id === p.order_id);
  const items = (p.items || []).map((it, idx) => ({
    ...it,
    line_no: it.line_no || idx + 1,
    received_quantity: Number(it.received_quantity || 0),
    remaining_quantity: Math.max(0, Number(it.quantity || 0) - Number(it.received_quantity || 0)),
  }));
  const canReceive = ["APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(p.status) && items.some((i) => i.remaining_quantity > 0);
  return {
    ...p,
    title: p.title || (o ? `${o.project_name} Procurement` : p.po_no),
    vendor: v ? { id: v.id, vendor_code: v.vendor_code, name: v.name, gstin: v.gstin, city: v.city, state: v.state } : null,
    vendor_name: v ? v.name : "—",
    order_no: o ? o.order_no : null,
    project_name: p.project_name || (o ? o.project_name : null),
    freight_amount: Number(p.freight_amount || 0),
    gst_percent: Number(p.gst_percent ?? 18),
    items,
    item_count: items.length,
    can: {
      edit: ["DRAFT", "REJECTED"].includes(p.status),
      submit: ["DRAFT", "REJECTED"].includes(p.status),
      approve: p.status === "SUBMITTED",
      reject: p.status === "SUBMITTED",
      send: p.status === "APPROVED",
      receive: canReceive,
      close: ["SENT", "PARTIALLY_RECEIVED", "RECEIVED"].includes(p.status),
      pdf: ["APPROVED", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"].includes(p.status),
    },
  };
}

function computeReservationRow(resRow) {
  const inv = resRow.inventory_item_id ? itemById(resRow.inventory_item_id) : null;
  const boq = db.boqs.find((b) => b.id === resRow.boq_id);
  const ord = db.orders.find((o) => o.id === resRow.order_id);
  const inStock = inv ? Number(inv.current_stock || 0) : 0;
  const allReservedOnItem = db.projectReservations
    .filter((r) => !r.deleted_at && r.inventory_item_id && r.inventory_item_id === resRow.inventory_item_id)
    .reduce((acc, r) => acc + Number(r.reserved_qty || 0), 0);
  const freeOther = Math.max(0, inStock - Math.max(0, allReservedOnItem - Number(resRow.reserved_qty || 0)));
  const required = Number(resRow.required_qty || 0);
  const reserved = Number(resRow.reserved_qty || 0);
  const issued = Number(resRow.issued_qty || 0);
  const pending = Math.max(0, required - reserved - issued);
  const shortage = Math.max(0, required - issued - Math.min(reserved + freeOther, required - issued));
  return {
    ...resRow,
    boq_no: boq ? boq.boq_no : resRow.boq_no || null,
    order_no: ord ? ord.order_no : null,
    project_name: resRow.project_name || ord?.project_name || boq?.project_name || "General",
    item_code: inv ? inv.item_code || inv.part_no : resRow.item_code || null,
    rack_number: inv ? inv.rack_number || null : null,
    slot_number: inv ? inv.slot_number || null : null,
    in_stock: inStock,
    free_stock_for_this_project: freeOther,
    pending_qty: pending,
    shortage_qty: shortage,
  };
}

// ---------- Vendors & Scorecard ----------
router.get("/vendors", ALLOWED_VENDORS_VIEW, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  let rows = db.vendors.filter((v) => !v.deleted_at);
  if (q) {
    rows = rows.filter((v) => `${v.vendor_code} ${v.name} ${v.category || ""} ${v.city || ""} ${v.gstin || ""}`.toLowerCase().includes(q));
  }
  res.json(rows);
});

router.get("/vendors/scorecard", ALLOWED_VENDORS_VIEW, (req, res) => {
  const { computeVendorScorecards } = require("../advancedControlsEngine");
  res.json({ items: computeVendorScorecards() });
});

router.post("/vendors", requirePerm("vendors", "create"), (req, res) => {
  const b = req.body || {};
  if (!String(b.name || "").trim()) return res.status(400).json({ detail: "Vendor name is required" });
  const id = nextId();
  const row = {
    id,
    vendor_code: b.vendor_code || nextSeq("VENDOR", getDefaultFyCode()),
    name: String(b.name).trim(),
    category: b.category || "General",
    gstin: b.gstin || "",
    city: b.city || "",
    state: b.state || "",
    contact_person: b.contact_person || "",
    contact_email: b.contact_email || "",
    contact_phone: b.contact_phone || "",
    payment_terms: b.payment_terms || "30 days credit",
    rating: Number(b.rating || 4.5),
    is_active: b.is_active !== false,
    created_at: new Date().toISOString(),
  };
  db.vendors.unshift(row);
  addAudit(req.ctx.user, "vendors", "CREATE", row.vendor_code, null, null, row, "Vendor created", req.ctx.ip);
  scheduleSave();
  res.status(201).json(row);
});

router.put("/vendors/:id", requirePerm("vendors", "edit"), (req, res) => {
  const v = vendorById(req.params.id);
  if (!v || v.deleted_at) return res.status(404).json({ detail: "Vendor not found" });
  Object.assign(v, req.body || {}, { id: v.id, vendor_code: v.vendor_code });
  addAudit(req.ctx.user, "vendors", "UPDATE", v.vendor_code, null, null, req.body, "Vendor updated", req.ctx.ip);
  scheduleSave();
  res.json(v);
});

// ---------- BOMs ----------
router.get("/boms", requirePerm("boms", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  let items = db.boms.filter((b) => !b.deleted_at);
  if (q) items = items.filter((b) => `${b.bom_no} ${b.title} ${b.project_name || ""}`.toLowerCase().includes(q));
  res.json({ items: items.map((b) => ({ ...b, item_count: (b.items || []).length })) });
});

router.post("/boms", requirePerm("boms", "create"), (req, res) => {
  const b = req.body || {};
  const id = nextId();
  const items = (b.items || []).map((it, idx) => {
    const qty = Number(it.quantity || 1);
    const rate = Number(it.unit_cost || 0);
    return { id: it.id || nextId(), line_no: idx + 1, ...it, quantity: qty, unit_cost: rate, total_cost: qty * rate };
  });
  const totalCost = items.reduce((a, i) => a + i.total_cost, 0);
  const row = {
    id,
    bom_no: nextSeq("BOM", b.financial_year || getDefaultFyCode()),
    title: b.title || `BOM #${id}`,
    quotation_id: b.quotation_id ? Number(b.quotation_id) : null,
    boq_id: b.boq_id ? Number(b.boq_id) : null,
    order_id: b.order_id ? Number(b.order_id) : null,
    customer_id: b.customer_id ? Number(b.customer_id) : null,
    project_name: b.project_name || "",
    notes: b.notes || "",
    status: "DRAFT",
    snapshot_quotation_total: 0,
    snapshot_cost_total: totalCost,
    snapshot_margin: 0,
    snapshot_margin_pct: 0,
    items,
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.boms.unshift(row);
  addAudit(req.ctx.user, "boms", "CREATE", row.bom_no, null, null, { title: row.title }, "BOM created", req.ctx.ip);
  scheduleSave();
  res.status(201).json(row);
});

router.post("/boms/import-from-quotation", requirePerm("boms", "create"), (req, res) => {
  const { quotation_id, title, overhead_percent } = req.body || {};
  const qtn = db.quotations.find((q) => q.id === Number(quotation_id) && !q.deleted_at);
  if (!qtn) return res.status(404).json({ detail: "Quotation not found" });
  const id = nextId();
  const items = (qtn.items || []).map((it, idx) => {
    const qty = Number(it.quantity || 1);
    const uc = Number(it.unit_cost || it.unit_price || 0);
    return {
      id: nextId(),
      line_no: idx + 1,
      item_code: it.hsn_code || `ITM-${idx + 1}`,
      description: it.description,
      quantity: qty,
      unit: it.unit || "Nos",
      unit_cost: uc,
      total_cost: qty * uc,
    };
  });
  const totalCost = items.reduce((a, i) => a + i.total_cost, 0);
  const qTotal = Number(qtn.grand_total || 0);
  const margin = qTotal - totalCost;
  const row = {
    id,
    bom_no: nextSeq("BOM", qtn.financial_year || getDefaultFyCode()),
    title: title || `${qtn.project_name} BOM`,
    quotation_id: qtn.id,
    order_id: null,
    customer_id: qtn.customer_id,
    project_name: qtn.project_name,
    overhead_percent: Number(overhead_percent || 0),
    status: "DRAFT",
    snapshot_quotation_total: qTotal,
    snapshot_cost_total: totalCost,
    snapshot_margin: margin,
    snapshot_margin_pct: qTotal ? Number(((margin / qTotal) * 100).toFixed(2)) : 0,
    items,
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.boms.unshift(row);
  addAudit(req.ctx.user, "boms", "IMPORT_QTN", row.bom_no, qtn.quotation_no, null, { items: items.length }, "Imported from quotation", req.ctx.ip);
  scheduleSave();
  res.status(201).json(row);
});

router.get("/boms/:id", requirePerm("boms", "view"), (req, res) => {
  const b = db.boms.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!b) return res.status(404).json({ detail: "BOM not found" });
  res.json(b);
});

router.put("/boms/:id", requirePerm("boms", "edit"), (req, res) => {
  const b = db.boms.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!b) return res.status(404).json({ detail: "BOM not found" });
  if (b.status === "FROZEN") return res.status(400).json({ detail: "Frozen BOM cannot be edited" });
  const body = req.body || {};
  const items = Array.isArray(body.items)
    ? body.items.map((it, idx) => {
        const qty = Number(it.quantity || 1);
        const rate = Number(it.unit_cost || 0);
        return { ...it, id: it.id || nextId(), line_no: idx + 1, quantity: qty, unit_cost: rate, total_cost: qty * rate };
      })
    : b.items;
  const cost = items.reduce((a, i) => a + Number(i.total_cost || 0), 0);
  Object.assign(b, body, { items, snapshot_cost_total: cost, updated_at: new Date().toISOString() });
  scheduleSave();
  res.json(b);
});

router.get("/boms/:id/suggest-vendors", requirePerm("boms", "view"), (req, res) => {
  const b = db.boms.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!b) return res.status(404).json({ detail: "BOM not found" });
  const activeVendors = db.vendors.filter((v) => !v.deleted_at && v.is_active);
  res.json({
    bom_id: b.id,
    vendors: activeVendors,
    suggestions: activeVendors.map((v) => ({
      vendor_id: v.id,
      name: v.name,
      vendor_name: v.name,
      vendor_code: v.vendor_code || v.code || `V-${v.id}`,
      city: v.city || "",
      category: v.category || "",
      rating: v.rating || 4.5,
      score: Math.round((v.rating || 4.5) * 20),
      reasons: [v.category || "Approved supplier", "Past PO match"],
    })),
  });
});

router.post("/boms/:id/create-rfq", requirePerm("rfqs", "create"), (req, res) => {
  const b = db.boms.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!b) return res.status(404).json({ detail: "BOM not found" });
  const body = req.body || {};
  const id = nextId();
  const filterIds = Array.isArray(body.item_ids) && body.item_ids.length ? new Set(body.item_ids.map(Number)) : null;
  const srcItems = (b.items || []).filter((it) => !filterIds || filterIds.has(it.id));
  const rfq = {
    id,
    rfq_no: nextSeq("RFQ", body.financial_year || getDefaultFyCode()),
    title: body.title || `RFQ for ${b.title}`,
    bom_id: b.id,
    order_id: b.order_id || null,
    vendor_ids: body.vendor_ids || [],
    due_date: body.due_date || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    status: "DRAFT",
    items: srcItems.map((it, idx) => ({
      id: nextId(),
      line_no: idx + 1,
      item_id: it.item_id || null,
      description: it.description,
      quantity: it.quantity,
      unit: it.unit || "Nos",
      target_rate: it.unit_cost || 0,
    })),
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.rfqs.unshift(rfq);
  addAudit(req.ctx.user, "rfqs", "CREATE", rfq.rfq_no, null, null, { bom_no: b.bom_no }, "RFQ generated from BOM", req.ctx.ip);
  scheduleSave();
  res.status(201).json({ rfq_id: rfq.id, rfq_no: rfq.rfq_no, items: rfq.items.length, rfq });
});

router.get("/boms/:id/margin-report", requirePerm("boms", "view"), (req, res) => {
  const b = db.boms.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!b) return res.status(404).json({ detail: "BOM not found" });
  const actualCost = (b.items || []).reduce((a, i) => a + Number(i.total_cost || 0), 0);
  const rev = Number(b.snapshot_quotation_total || 0);
  const margin = rev - actualCost;
  res.json({
    bom_id: b.id,
    bom_no: b.bom_no,
    title: b.title,
    quotation_total: rev,
    estimated_cost: Number(b.snapshot_cost_total || actualCost),
    actual_committed_cost: actualCost,
    gross_margin: margin,
    margin_pct: rev ? Number(((margin / rev) * 100).toFixed(2)) : 0,
    lines: b.items || [],
  });
});

router.post("/boms/:id/freeze", requirePerm("boms", "approve"), (req, res) => {
  const b = db.boms.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!b) return res.status(404).json({ detail: "BOM not found" });
  b.status = "FROZEN";
  b.frozen_at = new Date().toISOString();
  addAudit(req.ctx.user, "boms", "FREEZE", b.bom_no, null, null, { status: "FROZEN" }, "BOM frozen", req.ctx.ip);
  scheduleSave();
  res.json(b);
});

// ---------- RFQs ----------
function serializeRfq(r) {
  const quotes = db.vendorQuotes.filter((vq) => vq.rfq_id === r.id).map((vq) => {
    const v = vendorById(vq.vendor_id);
    return { ...vq, vendor_name: v ? v.name : "Vendor" };
  });
  return {
    ...r,
    quotes,
    vendor_count: (r.vendor_ids || []).length,
    quote_count: quotes.length,
  };
}

router.get("/rfqs", requirePerm("rfqs", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const all = db.rfqs.filter((r) => !r.deleted_at);
  const pipeline = {};
  for (const r of all) pipeline[r.status] = (pipeline[r.status] || 0) + 1;
  let items = all;
  if (q) items = items.filter((r) => `${r.rfq_no} ${r.title}`.toLowerCase().includes(q));
  if (status) items = items.filter((r) => r.status === status);
  res.json({ items: items.map(serializeRfq), pipeline });
});

router.post("/rfqs", requirePerm("rfqs", "create"), (req, res) => {
  const b = req.body || {};
  const id = nextId();
  const row = {
    id,
    rfq_no: nextSeq("RFQ", b.financial_year || getDefaultFyCode()),
    title: b.title || `Purchase RFQ #${id}`,
    bom_id: b.bom_id ? Number(b.bom_id) : null,
    order_id: b.order_id ? Number(b.order_id) : null,
    vendor_ids: Array.isArray(b.vendor_ids) ? b.vendor_ids.map(Number) : [],
    due_date: b.due_date || null,
    status: "DRAFT",
    items: (b.items || []).map((it, idx) => ({ id: nextId(), line_no: idx + 1, ...it })),
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.rfqs.unshift(row);
  addAudit(req.ctx.user, "rfqs", "CREATE", row.rfq_no, null, null, { title: row.title }, "RFQ created", req.ctx.ip);
  scheduleSave();
  res.status(201).json(serializeRfq(row));
});

router.get("/rfqs/:id", requirePerm("rfqs", "view"), (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  res.json(serializeRfq(r));
});

router.get("/rfqs/:id/comparison-pdf", requirePerm("rfqs", "view"), async (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  const quotes = db.vendorQuotes.filter((vq) => vq.rfq_id === r.id);
  const buf = await generateStandardDocPdf({
    docTitle: "RFQ VENDOR COMPARISON",
    docNo: r.rfq_no,
    docDate: (r.created_at || new Date().toISOString()).slice(0, 10),
    status: r.status,
    partyLabel: "Subject",
    partyName: r.title,
    items: quotes.map((q, idx) => {
      const v = vendorById(q.vendor_id);
      return {
        line_no: idx + 1,
        description: `${v?.name || "Vendor"} (${q.lead_time_days || 14}d lead${q.payment_terms ? ` · ${q.payment_terms}` : ""})`,
        quantity: 1,
        unit: "Quote",
        unit_price: Number(q.quoted_total || 0),
        amount: Number(q.quoted_total || 0),
      };
    }),
    totals: [],
    notes: `${(r.items || []).length} requested line(s).`,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="RFQ_Comparison_${String(r.rfq_no).replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

router.post("/rfqs/:id/submit", requirePerm("rfqs", "submit"), (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  r.status = "SENT";
  r.sent_at = new Date().toISOString();
  addAudit(req.ctx.user, "rfqs", "SUBMIT", r.rfq_no, null, null, { status: "SENT" }, "RFQ sent to vendors", req.ctx.ip);
  scheduleSave();
  res.json(serializeRfq(r));
});

router.post("/rfqs/:id/quotes", requirePerm("rfqs", "edit"), (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  const b = req.body || {};
  const q = {
    id: nextId(),
    rfq_id: r.id,
    vendor_id: Number(b.vendor_id),
    quoted_total: Number(b.quoted_total || b.total_amount || 0),
    lead_time_days: Number(b.lead_time_days || 14),
    payment_terms: b.payment_terms || "",
    notes: b.notes || "",
    items: b.items || [],
    created_at: new Date().toISOString(),
  };
  db.vendorQuotes.push(q);
  if (r.status === "DRAFT" || r.status === "SENT") r.status = "QUOTED";
  scheduleSave();
  res.status(201).json(q);
});

router.post("/rfqs/:id/award", requirePerm("rfqs", "award"), (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  r.awarded_vendor_id = Number(req.body?.vendor_id);
  r.status = "AWARDED";
  addAudit(req.ctx.user, "rfqs", "AWARD", r.rfq_no, null, null, { vendor_id: r.awarded_vendor_id }, "RFQ awarded", req.ctx.ip);
  scheduleSave();
  res.json(serializeRfq(r));
});

function createPoFromRfq(rfq, vendorId, user) {
  const items = (rfq.items || []).map((it, idx) => {
    const qty = Number(it.quantity || 1);
    const price = Number(it.unit_price || it.target_rate || 0);
    return {
      id: nextId(),
      line_no: idx + 1,
      item_id: it.item_id || null,
      description: it.description,
      quantity: qty,
      received_quantity: 0,
      unit: it.unit || "Nos",
      unit_price: price,
      amount: qty * price,
    };
  });
  const subtotal = items.reduce((a, i) => a + i.amount, 0);
  const tax = Math.round(subtotal * 0.18);
  const fy = rfq.financial_year || getDefaultFyCode();
  const po = {
    id: nextId(),
    po_no: nextSeq("PURCHASE_ORDER", fy),
    financial_year: fy,
    po_date: new Date().toISOString().slice(0, 10),
    title: `PO for ${rfq.title}`,
    vendor_id: Number(vendorId),
    order_id: rfq.order_id || null,
    rfq_id: rfq.id,
    status: "DRAFT",
    delivery_date: new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10),
    gst_percent: 18,
    freight_amount: 0,
    subtotal,
    tax_amount: tax,
    grand_total: subtotal + tax,
    items,
    created_by: user.id,
    created_at: new Date().toISOString(),
  };
  db.purchaseOrders.unshift(po);
  return po;
}

router.post("/rfqs/:id/award-and-po", requirePerm("rfqs", "award"), (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  const vid = Number(req.body?.vendor_id || r.awarded_vendor_id || r.vendor_ids?.[0]);
  if (!vid) return res.status(400).json({ detail: "Vendor required" });
  r.awarded_vendor_id = vid;
  r.status = "AWARDED";
  const po = createPoFromRfq(r, vid, req.ctx.user);
  r.po_id = po.id;
  scheduleSave();
  res.status(201).json({ rfq: serializeRfq(r), po: serializePo(po), po_no: po.po_no });
});

router.post("/rfqs/:id/generate-po", requirePerm("purchase_orders", "create"), (req, res) => {
  const r = db.rfqs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!r) return res.status(404).json({ detail: "RFQ not found" });
  const vid = Number(req.body?.vendor_id || r.awarded_vendor_id || r.vendor_ids?.[0]);
  if (!vid) return res.status(400).json({ detail: "Select a vendor first" });
  const po = createPoFromRfq(r, vid, req.ctx.user);
  r.po_id = po.id;
  scheduleSave();
  res.status(201).json({ po: serializePo(po), po_no: po.po_no });
});

// ---------- Purchase Requisitions ----------
function serializePr(pr) {
  const ord = db.orders.find((o) => o.id === pr.order_id);
  const reqBy = userBrief(pr.requested_by);
  return {
    ...pr,
    order_no: ord ? ord.order_no : null,
    project_name: pr.project_name || ord?.project_name || null,
    requested_by_user: reqBy,
    item_count: (pr.items || []).length,
    can: {
      edit: ["DRAFT", "REJECTED"].includes(pr.status),
      submit: ["DRAFT", "REJECTED"].includes(pr.status),
      approve: pr.status === "SUBMITTED",
      reject: pr.status === "SUBMITTED",
      close: ["APPROVED", "ORDERED"].includes(pr.status),
      create_po: pr.status === "APPROVED",
    },
  };
}

router.get("/purchase-requisitions", ALLOWED_PO_VIEW, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const all = db.purchaseRequisitions.filter((p) => !p.deleted_at);
  const pipeline = {};
  for (const p of all) pipeline[p.status] = (pipeline[p.status] || 0) + 1;
  let items = all;
  if (q) items = items.filter((p) => `${p.pr_no} ${p.remarks || ""}`.toLowerCase().includes(q));
  if (status) items = items.filter((p) => p.status === status);
  res.json({ items: items.map(serializePr), pipeline });
});

router.post("/purchase-requisitions", requirePerm("purchase_orders", "create"), (req, res) => {
  const b = req.body || {};
  const row = {
    id: nextId(),
    pr_no: nextSeq("PR", b.financial_year || getDefaultFyCode()),
    order_id: b.order_id ? Number(b.order_id) : null,
    boq_id: b.boq_id ? Number(b.boq_id) : null,
    requested_by: req.ctx.user.id,
    status: "DRAFT",
    needed_by: b.needed_by || null,
    remarks: b.remarks || "",
    items: (b.items || []).map((it, idx) => ({ id: nextId(), line_no: idx + 1, ...it })),
    created_at: new Date().toISOString(),
  };
  db.purchaseRequisitions.unshift(row);
  addAudit(req.ctx.user, "purchase_orders", "CREATE_PR", row.pr_no, null, null, row, "PR created", req.ctx.ip);
  scheduleSave();
  res.status(201).json(serializePr(row));
});

router.get("/purchase-requisitions/:id", ALLOWED_PO_VIEW, (req, res) => {
  const pr = db.purchaseRequisitions.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!pr) return res.status(404).json({ detail: "PR not found" });
  res.json(serializePr(pr));
});

router.get("/purchase-requisitions/:id/pdf", ALLOWED_PO_VIEW, async (req, res) => {
  const pr = db.purchaseRequisitions.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!pr) return res.status(404).json({ detail: "PR not found" });
  const ord = db.orders.find((o) => o.id === pr.order_id);
  const buf = await generateStandardDocPdf({
    docTitle: "PURCHASE REQUISITION",
    docNo: pr.pr_no,
    docDate: (pr.created_at || new Date().toISOString()).slice(0, 10),
    status: pr.status,
    partyLabel: "Project / Order",
    partyName: ord ? `${ord.order_no} — ${ord.project_name}` : pr.project_name || "General Stock",
    meta: [
      { label: "Requested By", value: userBrief(pr.requested_by)?.full_name || "-" },
      { label: "Needed By", value: pr.needed_by || "-" },
    ],
    items: (pr.items || []).map((it, idx) => ({
      line_no: it.line_no || idx + 1,
      description: [it.item_code, it.description, it.make].filter(Boolean).join(" — "),
      quantity: it.quantity || 0,
      unit: it.unit || "Nos",
      unit_price: 0,
      amount: 0,
    })),
    totals: [],
    notes: pr.remarks || "",
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${String(pr.pr_no).replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

router.put("/purchase-requisitions/:id", requirePerm("purchase_orders", "edit"), (req, res) => {
  const pr = db.purchaseRequisitions.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!pr) return res.status(404).json({ detail: "PR not found" });
  Object.assign(pr, req.body || {}, { id: pr.id, pr_no: pr.pr_no, updated_at: new Date().toISOString() });
  scheduleSave();
  res.json(serializePr(pr));
});

for (const [act, targetStatus, permAct] of [
  ["submit", "SUBMITTED", "submit"],
  ["approve", "APPROVED", "approve"],
  ["reject", "REJECTED", "reject"],
  ["close", "CLOSED", "edit"],
]) {
  router.post(`/purchase-requisitions/:id/${act}`, requirePerm("purchase_orders", permAct), (req, res) => {
    const pr = db.purchaseRequisitions.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
    if (!pr) return res.status(404).json({ detail: "PR not found" });
    pr.status = targetStatus;
    if (req.body?.remarks) pr.remarks = req.body.remarks;
    addAudit(req.ctx.user, "purchase_orders", `PR_${act.toUpperCase()}`, pr.pr_no, null, null, { status: targetStatus }, req.body?.remarks || null, req.ctx.ip);
    scheduleSave();
    res.json(serializePr(pr));
  });
}

// ---------- Purchase Orders & GRN ----------
router.get("/purchase-orders", ALLOWED_PO_VIEW, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const all = db.purchaseOrders.filter((p) => !p.deleted_at);
  const pipeline = {};
  for (const p of all) pipeline[p.status] = (pipeline[p.status] || 0) + 1;
  const total_spend = all
    .filter((p) => !["DRAFT", "CANCELLED", "REJECTED"].includes(p.status))
    .reduce((a, p) => a + Number(p.grand_total || 0), 0);
  let items = all;
  if (q) {
    items = items.filter((p) => {
      const v = vendorById(p.vendor_id);
      return `${p.po_no} ${p.title || ""} ${v ? v.name : ""}`.toLowerCase().includes(q);
    });
  }
  if (status) items = items.filter((p) => p.status === status);
  res.json({ items: items.map(serializePo), pipeline, total_spend });
});

router.post("/purchase-orders", requirePerm("purchase_orders", "create"), (req, res) => {
  const b = req.body || {};
  if (!b.vendor_id) return res.status(400).json({ detail: "Vendor is required" });
  const items = (b.items || []).map((it, idx) => {
    const qty = Number(it.quantity ?? it.qty ?? 1);
    const price = Number(it.unit_price || 0);
    return {
      id: nextId(),
      line_no: idx + 1,
      item_id: it.item_id ? Number(it.item_id) : it.inventory_item_id ? Number(it.inventory_item_id) : null,
      inventory_item_id: it.inventory_item_id ? Number(it.inventory_item_id) : it.item_id ? Number(it.item_id) : null,
      item_code: it.item_code || null,
      description: it.description,
      make: it.make || "",
      model: it.model || "",
      qty,
      quantity: qty,
      received_quantity: 0,
      unit: it.unit || "Nos",
      unit_price: price,
      amount: qty * price,
    };
  });
  const subtotal = items.reduce((a, i) => a + i.amount, 0);
  const freight = Number(b.freight_amount || 0);
  const gstPct = Number(b.gst_percent ?? 18);
  const tax = Math.round(((subtotal + freight) * gstPct) / 100);
  const fy = b.financial_year || getDefaultFyCode();
  const vend = vendorById(b.vendor_id);
  const po = {
    id: nextId(),
    po_no: nextSeq("PURCHASE_ORDER", fy),
    financial_year: fy,
    po_date: b.po_date || new Date().toISOString().slice(0, 10),
    title: b.title || "Material Purchase Order",
    vendor_id: Number(b.vendor_id),
    vendor_name: vend?.name || "",
    order_id: b.order_id ? Number(b.order_id) : null,
    pr_id: b.pr_id ? Number(b.pr_id) : null,
    workflow_stage: b.workflow_stage || "PURCHASE_ORDER_RELEASED",
    status: b.status || "DRAFT",
    delivery_date: b.delivery_date || null,
    gst_percent: gstPct,
    freight_amount: freight,
    subtotal,
    tax_amount: tax,
    grand_total: subtotal + freight + tax,
    payment_terms: b.payment_terms || "",
    notes: b.notes || "",
    items,
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.purchaseOrders.unshift(po);
  syncPoSoAllocations(po, b.so_allocations, req.ctx);
  addAudit(req.ctx.user, "purchase_orders", "CREATE", po.po_no, null, null, { grand_total: po.grand_total }, "PO created", req.ctx.ip);
  scheduleSave();
  res.status(201).json(serializePo(po));
});

router.post("/purchase-orders/from-pr", requirePerm("purchase_orders", "create"), (req, res) => {
  const b = req.body || {};
  const pr = db.purchaseRequisitions.find((p) => p.id === Number(b.pr_id) && !p.deleted_at);
  if (!pr) return res.status(404).json({ detail: "PR not found" });
  const vid = Number(b.vendor_id);
  if (!vid) return res.status(400).json({ detail: "Vendor is required" });
  const items = (pr.items || []).map((it, idx) => {
    const qty = Number(it.shortage_qty ?? it.quantity ?? it.qty ?? 1);
    const invId = it.inventory_item_id || it.item_id || null;
    const inv = invId ? itemById(invId) : null;
    const price = Number(b.prices?.[it.id] ?? inv?.standard_cost ?? 0);
    return {
      id: nextId(),
      line_no: idx + 1,
      item_id: invId,
      inventory_item_id: invId,
      item_code: it.item_code || inv?.item_code || null,
      description: it.description,
      qty,
      quantity: qty,
      received_quantity: 0,
      unit: it.unit || inv?.unit || "Nos",
      unit_price: price,
      amount: qty * price,
    };
  });
  const subtotal = items.reduce((a, i) => a + i.amount, 0);
  const tax = Math.round(subtotal * 0.18);
  const fy = b.financial_year || getDefaultFyCode();
  const vend = vendorById(vid);
  const po = {
    id: nextId(),
    po_no: nextSeq("PURCHASE_ORDER", fy),
    financial_year: fy,
    po_date: new Date().toISOString().slice(0, 10),
    title: `PO against ${pr.pr_no}`,
    vendor_id: vid,
    vendor_name: vend?.name || "",
    order_id: pr.order_id || null,
    work_order_id: pr.work_order_id || null,
    pr_id: pr.id,
    workflow_stage: "PURCHASE_ORDER_RELEASED",
    status: "DRAFT",
    delivery_date: b.delivery_date || pr.needed_by || null,
    gst_percent: 18,
    freight_amount: 0,
    subtotal,
    tax_amount: tax,
    grand_total: subtotal + tax,
    items,
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.purchaseOrders.unshift(po);
  syncPoSoAllocations(po, b.so_allocations, req.ctx);
  pr.status = "ORDERED";
  pr.workflow_stage = "PURCHASE_ORDER_RELEASED";
  addAudit(req.ctx.user, "purchase_orders", "FROM_PR", po.po_no, pr.pr_no, null, { po_no: po.po_no }, "PO created from PR", req.ctx.ip);
  scheduleSave();
  res.status(201).json(serializePo(po));
});

router.get("/purchase-orders/grns/:grnId", ALLOWED_PO_VIEW, (req, res) => {
  const grn = db.grns.find((g) => g.id === Number(req.params.grnId));
  if (!grn) return res.status(404).json({ detail: "GRN not found" });
  const po = db.purchaseOrders.find((p) => p.id === grn.po_id);
  const serialRows = db.serials.filter((s) => s.grn_no === grn.grn_no);
  res.json({ ...grn, po_no: po?.po_no || null, serials: serialRows });
});

router.get("/purchase-orders/grns/:grnId/pdf", ALLOWED_PO_VIEW, async (req, res) => {
  const grn = db.grns.find((g) => g.id === Number(req.params.grnId));
  if (!grn) return res.status(404).json({ detail: "GRN not found" });
  const po = db.purchaseOrders.find((p) => p.id === grn.po_id);
  const v = po ? vendorById(po.vendor_id) : null;
  const buf = await generateStandardDocPdf({
    docTitle: "GOODS RECEIPT NOTE (GRN)",
    docNo: grn.grn_no,
    docDate: grn.received_date || (grn.created_at || new Date().toISOString()).slice(0, 10),
    status: grn.reversed ? "REVERSED" : "RECEIVED",
    partyLabel: "Vendor",
    partyName: v?.name || "-",
    meta: [
      { label: "PO No", value: po?.po_no || "-" },
      { label: "Challan / Invoice", value: grn.vendor_invoice_no || grn.challan_no || "-" },
    ],
    items: (grn.lines || []).map((ln, idx) => ({
      line_no: idx + 1,
      description: ln.description || `Item #${ln.item_id || idx + 1}`,
      quantity: ln.quantity || 0,
      unit: ln.unit || "Nos",
      unit_price: 0,
      amount: 0,
    })),
    totals: [],
    notes: grn.remarks || "",
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${String(grn.grn_no).replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

router.post("/purchase-orders/grns/:grnId/serials", requirePerm("inventory", "edit"), (req, res) => {
  const grn = db.grns.find((g) => g.id === Number(req.params.grnId));
  if (!grn) return res.status(404).json({ detail: "GRN not found" });
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  let created = 0;
  for (const line of lines) {
    for (const sNo of line.serials || []) {
      const clean = String(sNo || "").trim();
      if (!clean) continue;
      if (!db.serials.some((s) => s.serial_no === clean && s.item_id === Number(line.item_id))) {
        db.serials.push({
          id: nextId(),
          item_id: Number(line.item_id),
          serial_no: clean,
          status: "IN_STOCK",
          order_id: null,
          grn_no: grn.grn_no,
          received_date: grn.received_date,
        });
        created += 1;
      }
    }
  }
  scheduleSave();
  res.json({ ok: true, created });
});

router.post("/purchase-orders/grns/:grnId/reverse", requirePerm("purchase_orders", "approve"), (req, res) => {
  const grn = db.grns.find((g) => g.id === Number(req.params.grnId));
  if (!grn) return res.status(404).json({ detail: "GRN not found" });
  if (grn.reversed) return res.status(400).json({ detail: "GRN already reversed" });
  const po = db.purchaseOrders.find((p) => p.id === grn.po_id);
  for (const line of grn.lines || []) {
    const poItem = po?.items.find((i) => i.id === line.po_item_id);
    if (poItem) {
      poItem.received_quantity = Math.max(0, Number(poItem.received_quantity || 0) - Number(line.quantity || 0));
    }
    if (line.item_id) {
      const inv = itemById(line.item_id);
      if (inv) inv.current_stock = Math.max(0, Number(inv.current_stock || 0) - Number(line.quantity || 0));
    }
  }
  grn.reversed = true;
  grn.reversed_reason = req.body?.reason || "GRN reversed";
  grn.reversed_at = new Date().toISOString();
  if (po) {
    const anyRecv = po.items.some((i) => Number(i.received_quantity || 0) > 0);
    po.status = anyRecv ? "PARTIALLY_RECEIVED" : "APPROVED";
  }
  addAudit(req.ctx.user, "purchase_orders", "GRN_REVERSE", grn.grn_no, po?.po_no || null, null, { reason: grn.reversed_reason }, grn.reversed_reason, req.ctx.ip);
  scheduleSave();
  res.json({ ok: true, grn });
});

router.get("/purchase-orders/:id", ALLOWED_PO_VIEW, (req, res) => {
  const po = db.purchaseOrders.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!po) return res.status(404).json({ detail: "Purchase order not found" });
  res.json(serializePo(po));
});

router.put("/purchase-orders/:id", requirePerm("purchase_orders", "edit"), (req, res) => {
  const po = db.purchaseOrders.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!po) return res.status(404).json({ detail: "Purchase order not found" });
  const b = req.body || {};
  const items = Array.isArray(b.items)
    ? b.items.map((it, idx) => {
        const qty = Number(it.quantity || 1);
        const price = Number(it.unit_price || 0);
        return { ...it, id: it.id || nextId(), line_no: idx + 1, quantity: qty, unit_price: price, amount: qty * price, received_quantity: Number(it.received_quantity || 0) };
      })
    : po.items;
  const subtotal = items.reduce((a, i) => a + Number(i.amount || 0), 0);
  const freight = Number(b.freight_amount ?? po.freight_amount ?? 0);
  const gst = Number(b.gst_percent ?? po.gst_percent ?? 18);
  const tax = Math.round(((subtotal + freight) * gst) / 100);
  Object.assign(po, b, { items, subtotal, freight_amount: freight, gst_percent: gst, tax_amount: tax, grand_total: subtotal + freight + tax, updated_at: new Date().toISOString() });
  if (Array.isArray(b.so_allocations) || b.order_id !== undefined || b.items) {
    syncPoSoAllocations(po, Array.isArray(b.so_allocations) ? b.so_allocations : null, req.ctx);
  }
  scheduleSave();
  res.json(serializePo(po));
});

for (const [act, targetStatus, permAct] of [
  ["submit", "SUBMITTED", "submit"],
  ["approve", "APPROVED", "approve"],
  ["reject", "REJECTED", "reject"],
  ["send", "SENT", "edit"],
  ["close", "CLOSED", "edit"],
]) {
  router.post(`/purchase-orders/:id/${act}`, requirePerm("purchase_orders", permAct), (req, res) => {
    const po = db.purchaseOrders.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
    if (!po) return res.status(404).json({ detail: "Purchase order not found" });
    po.status = targetStatus;
    addAudit(req.ctx.user, "purchase_orders", act.toUpperCase(), po.po_no, null, null, { status: targetStatus }, req.body?.remarks || null, req.ctx.ip);
    scheduleSave();
    if (act === "approve" || act === "send") {
      const vendor = vendorById(po.vendor_id);
      const mailCfg = getEffectiveEmailConfig();
      const recipients = [vendor?.email, ...(mailCfg.alert_recipients || [])].filter(Boolean);
      if (recipients.length) {
        queueErpEmailAsync({
          eventKey: "PURCHASE_ORDER_ISSUED",
          category: "PURCHASE_ORDER",
          toEmail: recipients,
          entityRef: po.po_no,
          vars: {
            po_no: po.po_no,
            vendor_name: vendor?.name || "Vendor",
            grand_total: fmtINR(po.grand_total || 0),
            delivery_date: po.expected_delivery_date || po.delivery_date || "As per PO terms",
            payment_terms: po.payment_terms || "Standard terms",
          },
        });
      }
    }
    res.json(serializePo(po));
  });
}

router.post("/purchase-orders/:id/send-email", requirePerm("purchase_orders", "edit"), async (req, res) => {
  const po = db.purchaseOrders.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!po) return res.status(404).json({ detail: "Purchase order not found" });
  const vendor = vendorById(po.vendor_id);
  const toEmail = String(req.body?.to_email || vendor?.email || "").trim();
  if (!toEmail.includes("@")) return res.status(400).json({ detail: "Valid vendor email address is required" });
  const rec = await sendErpEmail({
    eventKey: "PURCHASE_ORDER_ISSUED",
    category: "PURCHASE_ORDER",
    toEmail,
    subject: req.body?.subject ? String(req.body.subject).trim() : "",
    body: req.body?.message ? String(req.body.message).trim() : "",
    entityRef: po.po_no,
    vars: {
      po_no: po.po_no,
      vendor_name: vendor?.name || "Vendor",
      grand_total: fmtINR(po.grand_total || 0),
      delivery_date: po.expected_delivery_date || po.delivery_date || "As per PO terms",
      payment_terms: po.payment_terms || "Standard terms",
    },
  });
  addAudit(req.ctx.user, "purchase_orders", "EMAIL_VENDOR", po.po_no, null, null, { to_email: toEmail, status: rec?.status || "LOGGED" }, null, req.ctx.ip);
  scheduleSave();
  res.json({ ok: true, email_id: rec?.id || null, status: rec?.status || "LOGGED", provider_used: rec?.provider_used || "logged", error: rec?.last_error || null });
});

router.get("/purchase-orders/:id/grns", ALLOWED_PO_VIEW, (req, res) => {
  const id = Number(req.params.id);
  res.json(db.grns.filter((g) => g.po_id === id));
});

router.post("/purchase-orders/:id/receive", requirePerm("inventory", "create"), (req, res) => {
  const po = db.purchaseOrders.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!po) return res.status(404).json({ detail: "Purchase order not found" });
  const b = req.body || {};
  const linesIn = Array.isArray(b.lines) ? b.lines : (Array.isArray(b.items) ? b.items : []);
  if (linesIn.length === 0) return res.status(400).json({ detail: "No receive quantities provided" });

  const linkedOrd = po.order_id ? db.orders.find((o) => o.id === Number(po.order_id) && !o.deleted_at) : null;
  const hasPoAllocations = (db.poSoAllocations || []).some((a) => Number(a.po_id) === Number(po.id));
  if ((linkedOrd && ["TRADING", "MANUFACTURING"].includes(classifyWorkflowType(linkedOrd))) || hasPoAllocations) {
    const mappedItems = linesIn
      .map((ln) => {
        const idx = (po.items || []).findIndex((i) => i.id === Number(ln.po_item_id || ln.item_id));
        const pi = idx >= 0 ? po.items[idx] : null;
        if (!pi) return null;
        const recQty = Number(ln.received_qty ?? ln.quantity ?? 0);
        const rejQty = Number(ln.rejected_qty ?? 0);
        const accQty = ln.accepted_qty !== undefined ? Number(ln.accepted_qty) : Math.max(0, recQty - rejQty);
        return {
          po_item_index: idx,
          inventory_item_id: pi.inventory_item_id || pi.item_id || null,
          item_code: pi.item_code || null,
          description: pi.description,
          ordered_qty: Number(pi.qty ?? pi.quantity ?? 0),
          received_qty: recQty,
          accepted_qty: accQty,
          rejected_qty: rejQty,
          unit: pi.unit || "Nos",
          serials: Array.isArray(ln.serials) ? ln.serials : [],
          batch_number: ln.batch_number || null,
          manufacturer: ln.manufacturer || pi.make || "",
          brand: ln.brand || pi.make || "",
          model_number: ln.model_number || pi.model || "",
        };
      })
      .filter(Boolean);
    const out = processPoGrnReceipt(po, { ...b, items: mappedItems }, req.ctx);
    if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
    for (const ln of linesIn) {
      const pi = (po.items || []).find((i) => i.id === Number(ln.po_item_id || ln.item_id));
      const invId = pi?.inventory_item_id || pi?.item_id;
      if (invId && Array.isArray(ln.serials)) {
        for (const sNo of ln.serials) {
          const clean = String(sNo || "").trim();
          if (clean) {
            db.serials.push({
              id: nextId(),
              item_id: invId,
              serial_no: clean,
              status: "IN_STOCK",
              order_id: linkedOrd?.id || null,
              grn_no: out.grn.grn_no,
              received_date: out.grn.receipt_date,
            });
          }
        }
      }
    }
    for (const ln of mappedItems) {
      const pi = po.items[ln.po_item_index];
      if (pi) pi.received_quantity = Number(pi.received_quantity || 0) + ln.accepted_qty;
    }
    return res.status(201).json({ grn: out.grn, po: serializePo(out.po), order_stock: out.order_stock });
  }

  const grnNo = nextSeq("GRN", po.financial_year || getDefaultFyCode());
  const recvDate = b.received_date || new Date().toISOString().slice(0, 10);
  const recordedLines = [];

  for (const ln of linesIn) {
    const poItem = po.items.find((i) => i.id === Number(ln.po_item_id || ln.item_id));
    const qty = Number(ln.quantity || 0);
    if (!poItem || qty <= 0) continue;
    poItem.received_quantity = Number(poItem.received_quantity || 0) + qty;
    if (poItem.item_id) {
      const inv = itemById(poItem.item_id);
      if (inv) {
        inv.current_stock = Number(inv.current_stock || 0) + qty;
        db.stockMovements.unshift({
          id: nextId(),
          movement_no: `MOV-${String(nextId()).padStart(4, "0")}`,
          item_id: inv.id,
          movement_type: "GRN_IN",
          quantity: qty,
          reference: `${grnNo} / ${po.po_no}`,
          unit_cost: poItem.unit_price,
          created_by: req.ctx.user.id,
          created_at: new Date().toISOString(),
        });
      }
      for (const sNo of ln.serials || []) {
        const clean = String(sNo || "").trim();
        if (clean) {
          db.serials.push({
            id: nextId(),
            item_id: poItem.item_id,
            serial_no: clean,
            status: "IN_STOCK",
            order_id: null,
            grn_no: grnNo,
            received_date: recvDate,
          });
        }
      }
    }
    recordedLines.push({
      po_item_id: poItem.id,
      item_id: poItem.item_id || null,
      description: poItem.description,
      quantity: qty,
      unit: poItem.unit || "Nos",
      serials: ln.serials || [],
    });
  }

  if (recordedLines.length === 0) return res.status(400).json({ detail: "Enter at least one positive quantity to receive" });
  const allRecv = po.items.every((i) => Number(i.received_quantity || 0) >= Number(i.quantity || 0));
  po.status = allRecv ? "RECEIVED" : "PARTIALLY_RECEIVED";

  const grn = {
    id: nextId(),
    grn_no: grnNo,
    po_id: po.id,
    po_no: po.po_no,
    received_date: recvDate,
    challan_no: b.challan_no || "",
    remarks: b.remarks || "",
    lines: recordedLines,
    received_by: req.ctx.user.id,
    reversed: false,
    created_at: new Date().toISOString(),
  };
  db.grns.unshift(grn);
  updatePoSoAllocationsOnGrn(po, recordedLines.map((rl) => ({ ...rl, accepted_qty: rl.quantity, inventory_item_id: rl.item_id })), req.ctx);
  addAudit(req.ctx.user, "purchase_orders", "GRN_RECEIVE", grnNo, po.po_no, null, { lines: recordedLines.length, status: po.status }, b.remarks || null, req.ctx.ip);
  scheduleSave();
  res.status(201).json({ grn, po: serializePo(po) });
});

router.get("/purchase-orders/:id/pdf", ALLOWED_PO_VIEW, async (req, res) => {
  const po = db.purchaseOrders.find((p) => p.id === Number(req.params.id) && !p.deleted_at);
  if (!po) return res.status(404).json({ detail: "Purchase order not found" });
  const v = vendorById(po.vendor_id);
  const buf = await generateStandardDocPdf({
    docTitle: "PURCHASE ORDER",
    docNo: po.po_no,
    docDate: po.po_date,
    status: po.status,
    partyLabel: "Vendor",
    partyName: v ? v.name : "Vendor",
    partyLines: [v?.city && v?.state ? `${v.city}, ${v.state}` : "", v?.gstin ? `GSTIN: ${v.gstin}` : ""],
    meta: [
      { label: "Delivery Date", value: po.delivery_date || "-" },
      { label: "Payment Terms", value: po.payment_terms || v?.payment_terms || "-" },
    ],
    items: (po.items || []).map((i, idx) => ({
      line_no: idx + 1,
      description: i.description,
      quantity: i.quantity,
      unit: i.unit || "Nos",
      unit_price: i.unit_price || 0,
      amount: i.amount || 0,
    })),
    totals: [
      { label: "Subtotal", value: fmtINR(po.subtotal) },
      { label: `GST (${po.gst_percent || 18}%)`, value: fmtINR(po.tax_amount) },
      { label: "Grand Total", value: fmtINR(po.grand_total), bold: true },
    ],
    notes: po.notes,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${po.po_no.replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

// ---------- Inventory & Serials ----------
router.get("/inventory/lookup", ALLOWED_INV_VIEW, (req, res) => {
  const part = String(req.query.part_no || "").trim().toLowerCase();
  if (!part) return res.json({ found: false });
  const item = db.inventoryItems.find(
    (i) => !i.deleted_at && (String(i.part_no || "").toLowerCase() === part || String(i.item_code || "").toLowerCase() === part)
  );
  if (!item) return res.json({ found: false });
  res.json({
    found: true,
    id: item.id,
    part_no: item.part_no || item.item_code,
    item_code: item.item_code,
    description: item.name,
    make: item.make || "",
    unit: item.unit || "Nos",
    standard_cost: Number(item.standard_cost || 0),
  });
});

router.get("/inventory/items", ALLOWED_INV_VIEW, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  let rows = db.inventoryItems.filter((i) => !i.deleted_at);
  if (q) {
    rows = rows.filter((i) => `${i.item_code} ${i.part_no} ${i.name} ${i.make || ""} ${i.category || ""}`.toLowerCase().includes(q));
  }
  res.json(rows);
});

router.post("/inventory/items", requirePerm("inventory", "create"), (req, res) => {
  const b = req.body || {};
  if (!String(b.name || "").trim()) return res.status(400).json({ detail: "Item name required" });
  const id = nextId();
  const row = {
    id,
    item_code: b.item_code || nextSeq("ITEM", getDefaultFyCode()),
    part_no: b.part_no || b.item_code || `PN-${id}`,
    name: String(b.name).trim(),
    category: b.category || "General",
    make: b.make || "",
    unit: b.unit || "Nos",
    hsn_code: b.hsn_code || "853710",
    standard_cost: Number(b.standard_cost || 0),
    current_stock: Number(b.current_stock || 0),
    reorder_level: Number(b.reorder_level || 0),
    rack_number: b.rack_number || "",
    slot_number: b.slot_number || "",
    serial_tracked: !!b.serial_tracked,
    is_active: b.is_active !== false,
  };
  db.inventoryItems.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.put("/inventory/items/:id", requirePerm("inventory", "edit"), (req, res) => {
  const item = itemById(req.params.id);
  if (!item || item.deleted_at) return res.status(404).json({ detail: "Inventory item not found" });
  Object.assign(item, req.body || {}, { id: item.id });
  scheduleSave();
  res.json(item);
});

router.get("/inventory/bins", ALLOWED_INV_VIEW, (req, res) => {
  res.json(db.inventoryBins);
});

router.post("/inventory/bins", requirePerm("inventory", "create"), (req, res) => {
  const b = req.body || {};
  const row = { id: nextId(), code: b.code || `BIN-${nextId()}`, name: b.name || "New Bin", location: b.location || "", is_active: true };
  db.inventoryBins.push(row);
  scheduleSave();
  res.status(201).json(row);
});

router.get("/inventory/movements", ALLOWED_INV_VIEW, (req, res) => {
  const limit = Math.min(200, Number(req.query.limit || 50));
  const rows = db.stockMovements.filter((m) => !m.deleted_at).slice(0, limit).map((m) => {
    const it = itemById(m.item_id);
    return { ...m, item_code: it?.item_code, item_name: it?.name };
  });
  res.json(rows);
});

router.post("/inventory/movements", requirePerm("inventory", "create"), (req, res) => {
  const b = req.body || {};
  const it = itemById(b.item_id);
  if (!it) return res.status(404).json({ detail: "Inventory item not found" });
  const qty = Number(b.quantity || 0);
  if (!(qty > 0)) return res.status(400).json({ detail: "Quantity must be positive" });
  const mType = String(b.movement_type || "IN").toUpperCase();
  const isOut = ["OUT", "ISSUE", "CHALLAN_OUT", "DISPATCH"].includes(mType);
  if (isOut && Number(it.current_stock || 0) < qty) {
    return res.status(400).json({ detail: `Insufficient stock for ${it.name}` });
  }
  it.current_stock = isOut ? Number(it.current_stock || 0) - qty : Number(it.current_stock || 0) + qty;
  const mov = {
    id: nextId(),
    movement_no: `MOV-${String(nextId()).padStart(4, "0")}`,
    item_id: it.id,
    bin_id: b.bin_id ? Number(b.bin_id) : null,
    movement_type: mType,
    quantity: qty,
    reference: b.reference || "",
    unit_cost: b.unit_cost !== null && b.unit_cost !== undefined ? Number(b.unit_cost) : it.standard_cost,
    notes: b.notes || "",
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.stockMovements.unshift(mov);
  addAudit(req.ctx.user, "inventory", "MOVEMENT", mov.movement_no, it.item_code, null, { movement_type: mType, qty }, b.reference || null, req.ctx.ip);
  scheduleSave();
  res.status(201).json(mov);
});

router.get("/inventory/summary", ALLOWED_INV_VIEW, (req, res) => {
  const active = db.inventoryItems.filter((i) => !i.deleted_at && i.is_active !== false);
  const low_stock_items = active.filter((i) => Number(i.current_stock || 0) <= Number(i.reorder_level || 0));
  const total_value = active.reduce((a, i) => a + Number(i.current_stock || 0) * Number(i.standard_cost || 0), 0);
  const movements = db.stockMovements.filter((m) => !m.deleted_at).length;
  res.json({
    total_items: active.length,
    low_stock: low_stock_items.length,
    low_stock_preview: low_stock_items.slice(0, 8),
    low_stock_count: low_stock_items.length,
    low_stock_items,
    bins: db.inventoryBins.length,
    movements,
    total_value,
    total_serials: db.serials.length,
  });
});

router.get("/inventory/serials/config/tracked-items", ALLOWED_INV_VIEW, (req, res) => {
  res.json(db.inventoryItems.filter((i) => !i.deleted_at && i.serial_tracked).map((i) => i.id));
});

router.get("/inventory/serials/config/:itemId", ALLOWED_INV_VIEW, (req, res) => {
  const it = itemById(req.params.itemId);
  if (!it) return res.status(404).json({ detail: "Item not found" });
  res.json({ item_id: it.id, serial_tracked: !!it.serial_tracked });
});

router.put("/inventory/serials/config/:itemId", requirePerm("inventory", "edit"), (req, res) => {
  const it = itemById(req.params.itemId);
  if (!it) return res.status(404).json({ detail: "Item not found" });
  it.serial_tracked = !!req.body?.serial_tracked;
  scheduleSave();
  res.json({ item_id: it.id, serial_tracked: it.serial_tracked });
});

router.get("/inventory/serials", ALLOWED_INV_VIEW, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const itemId = req.query.item_id ? Number(req.query.item_id) : null;
  const limit = Math.min(1000, Number(req.query.limit || 500));
  let rows = db.serials;
  if (itemId) rows = rows.filter((s) => s.item_id === itemId);
  if (status) rows = rows.filter((s) => s.status === status);
  if (q) rows = rows.filter((s) => `${s.serial_no} ${s.grn_no || ""}`.toLowerCase().includes(q));
  res.json(
    rows.slice(0, limit).map((s) => {
      const it = itemById(s.item_id);
      const ord = s.order_id ? db.orders.find((o) => o.id === s.order_id) : null;
      return { ...s, item_code: it?.item_code, item_name: it?.name, order_no: ord?.order_no || null };
    })
  );
});

router.post("/inventory/serials/bulk", requirePerm("inventory", "create"), (req, res) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  const created = [];
  for (const e of entries) {
    const clean = String(e.serial_no || "").trim();
    if (!clean) continue;
    const row = {
      id: nextId(),
      item_id: Number(e.item_id),
      serial_no: clean,
      status: e.status || "IN_STOCK",
      order_id: e.order_id ? Number(e.order_id) : null,
      grn_no: e.grn_reference || e.grn_no || null,
      received_date: e.received_date || new Date().toISOString().slice(0, 10),
      notes: e.notes || "",
    };
    db.serials.unshift(row);
    created.push(row);
  }
  scheduleSave();
  res.status(201).json({ created: created.length, items: created });
});

router.patch("/inventory/serials/:id", requirePerm("inventory", "edit"), (req, res) => {
  const s = db.serials.find((x) => x.id === Number(req.params.id));
  if (!s) return res.status(404).json({ detail: "Serial not found" });
  Object.assign(s, req.body || {}, { id: s.id });
  scheduleSave();
  res.json(s);
});

router.delete("/inventory/serials/:id", requirePerm("inventory", "delete"), (req, res) => {
  const idx = db.serials.findIndex((x) => x.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ detail: "Serial not found" });
  db.serials.splice(idx, 1);
  scheduleSave();
  res.json({ ok: true });
});

router.get("/inventory/serials/:id/history", ALLOWED_INV_VIEW, (req, res) => {
  const s = db.serials.find((x) => x.id === Number(req.params.id));
  if (!s) return res.status(404).json({ detail: "Serial not found" });
  const events = [
    { event: "RECEIVED", date: s.received_date, reference: s.grn_no || "Opening Stock", notes: s.notes || "" },
  ];
  if (s.issued_date) {
    const ord = s.order_id ? db.orders.find((o) => o.id === s.order_id) : null;
    events.push({ event: s.status, date: s.issued_date, reference: ord ? ord.order_no : "Production Issue", notes: s.notes || "" });
  }
  res.json(events);
});

router.get("/trace/by-serial-text", ALLOWED_INV_VIEW, (req, res) => {
  const itemId = req.query.item_id ? Number(req.query.item_id) : null;
  const serialNo = String(req.query.serial_no || "").trim();
  const qLower = serialNo.toLowerCase();

  const fgMatch = (db.productSerials || []).find((ps) => String(ps.serial_no || "").toLowerCase() === qLower);
  if (fgMatch) return res.json(buildProductSerialTraceDetail(fgMatch));

  const matMatch = (db.materialSerials || []).find(
    (ms) =>
      (!itemId || Number(ms.inventory_item_id) === itemId) &&
      (String(ms.material_serial_number || "").toLowerCase() === qLower || String(ms.batch_number || "").toLowerCase() === qLower)
  );
  if (matMatch) return res.json(buildMaterialSerialTraceDetail(matMatch));

  const s = db.serials.find((x) => (!itemId || x.item_id === itemId) && x.serial_no.toLowerCase() === qLower);
  if (!s) return res.status(404).json({ detail: "Serial number not found" });
  const it = itemById(s.item_id);
  const ord = s.order_id ? db.orders.find((o) => o.id === s.order_id) : null;
  res.json({ serial: s, item: it, order: ord, timeline: [{ stage: "GRN", date: s.received_date, ref: s.grn_no }, s.issued_date ? { stage: s.status, date: s.issued_date, ref: ord?.order_no } : null].filter(Boolean) });
});

router.get("/trace/serial/:id", ALLOWED_INV_VIEW, (req, res) => {
  const id = Number(req.params.id);
  const fgMatch = (db.productSerials || []).find((ps) => Number(ps.id) === id);
  if (fgMatch) return res.json(buildProductSerialTraceDetail(fgMatch));

  const matMatch = (db.materialSerials || []).find((ms) => Number(ms.id) === id);
  if (matMatch) return res.json(buildMaterialSerialTraceDetail(matMatch));

  const s = db.serials.find((x) => x.id === id);
  if (!s) return res.status(404).json({ detail: "Serial number not found" });
  const it = itemById(s.item_id);
  const ord = s.order_id ? db.orders.find((o) => o.id === s.order_id) : null;
  res.json({ serial: s, item: it, order: ord, timeline: [{ stage: "GRN", date: s.received_date, ref: s.grn_no }, s.issued_date ? { stage: s.status, date: s.issued_date, ref: ord?.order_no } : null].filter(Boolean) });
});

// ---------- Project Reservations & Production Readiness ----------
function seedMissingReservationsFromBoqs() {
  for (const boq of db.boqs.filter((b) => !b.deleted_at && b.status === "APPROVED")) {
    const exists = db.projectReservations.some((r) => r.boq_id === boq.id);
    if (!exists) {
      for (const it of boq.items || []) {
        const inv = db.inventoryItems.find(
          (iv) => iv.part_no === it.model || iv.item_code === it.item_code || iv.name.toLowerCase().includes(String(it.description || "").toLowerCase().slice(0, 12))
        );
        db.projectReservations.push({
          id: nextId(),
          boq_id: boq.id,
          boq_no: boq.boq_no,
          order_id: boq.order_id || null,
          project_name: boq.project_name || boq.title,
          inventory_item_id: inv ? inv.id : null,
          item_code: it.item_code || null,
          description: it.description,
          make: it.make || "",
          unit: it.unit || "Nos",
          required_qty: Number(it.quantity || 1),
          reserved_qty: 0,
          issued_qty: 0,
          updated_at: new Date().toISOString(),
        });
      }
    }
  }
}

function buildReservationGroups(q = "", withShortageOnly = false) {
  seedMissingReservationsFromBoqs();
  let rows = db.projectReservations.filter((r) => !r.deleted_at).map(computeReservationRow);
  if (q) {
    const ql = q.toLowerCase();
    rows = rows.filter((r) => `${r.item_code || ""} ${r.description} ${r.project_name} ${r.make || ""}`.toLowerCase().includes(ql));
  }
  if (withShortageOnly) rows = rows.filter((r) => r.shortage_qty > 0);

  const map = new Map();
  for (const r of rows) {
    const key = `${r.order_id || 0}_${r.boq_id || 0}`;
    if (!map.has(key)) {
      map.set(key, {
        order_id: r.order_id,
        boq_id: r.boq_id,
        boq_no: r.boq_no,
        order_no: r.order_no,
        project_name: r.project_name,
        required: 0,
        reserved: 0,
        issued: 0,
        shortage: 0,
        rows: [],
      });
    }
    const g = map.get(key);
    g.required += r.required_qty;
    g.reserved += r.reserved_qty;
    g.issued += r.issued_qty;
    g.shortage += r.shortage_qty;
    g.rows.push(r);
  }
  const projects = Array.from(map.values());
  return {
    projects,
    totals: {
      rows: rows.length,
      short_rows: rows.filter((r) => r.shortage_qty > 0).length,
    },
  };
}

router.get("/project-reservations", ALLOWED_INV_VIEW, (req, res) => {
  const q = String(req.query.q || "").trim();
  const shortageOnly = String(req.query.with_shortage_only || "").toLowerCase() === "true";
  res.json(buildReservationGroups(q, shortageOnly));
});

router.post("/project-reservations/:id/:verb", requirePerm("inventory", "edit"), (req, res) => {
  const row = db.projectReservations.find((r) => r.id === Number(req.params.id) && !r.deleted_at);
  if (!row) return res.status(404).json({ detail: "Reservation line not found" });
  const verb = req.params.verb;
  const qty = Number(req.body?.qty || 0);
  if (!(qty > 0)) return res.status(400).json({ detail: "Enter a positive quantity" });
  const computed = computeReservationRow(row);

  if (verb === "reserve") {
    if (!row.inventory_item_id) return res.status(400).json({ detail: "Line is not linked to an inventory item" });
    if (qty > computed.free_stock_for_this_project) {
      return res.status(400).json({ detail: `Only ${computed.free_stock_for_this_project} available in store` });
    }
    row.reserved_qty = Number(row.reserved_qty || 0) + qty;
  } else if (verb === "release") {
    if (qty > Number(row.reserved_qty || 0)) return res.status(400).json({ detail: "Cannot release more than reserved" });
    row.reserved_qty = Number(row.reserved_qty || 0) - qty;
  } else if (verb === "issue") {
    if (!row.inventory_item_id) return res.status(400).json({ detail: "Line is not linked to an inventory item" });
    if (qty > Number(row.reserved_qty || 0)) return res.status(400).json({ detail: "Cannot issue more than reserved" });
    const inv = itemById(row.inventory_item_id);
    if (!inv || Number(inv.current_stock || 0) < qty) return res.status(400).json({ detail: "Insufficient physical stock" });
    inv.current_stock = Number(inv.current_stock || 0) - qty;
    row.reserved_qty = Number(row.reserved_qty || 0) - qty;
    row.issued_qty = Number(row.issued_qty || 0) + qty;
    db.stockMovements.unshift({
      id: nextId(),
      movement_no: `MOV-${String(nextId()).padStart(4, "0")}`,
      item_id: inv.id,
      movement_type: "ISSUE",
      quantity: qty,
      reference: row.boq_no || row.project_name,
      notes: req.body?.remarks || "Issued from project reservation",
      created_by: req.ctx.user.id,
      created_at: new Date().toISOString(),
    });
  } else {
    return res.status(400).json({ detail: "Unsupported reservation action" });
  }
  row.updated_at = new Date().toISOString();
  scheduleSave();
  res.json(computeReservationRow(row));
});

function computeBoardList() {
  const { projects } = buildReservationGroups("", false);
  const partialPct = 80;
  const stallDays = 7;
  const nowMs = Date.now();
  const boards = projects.map((g) => {
    const boq = g.boq_id ? db.boqs.find((b) => b.id === g.boq_id) : null;
    const reqQty = g.required || 0;
    const readyQty = g.reserved + g.issued;
    const readinessPct = reqQty > 0 ? Math.min(100, Math.round((readyQty / reqQty) * 100)) : 100;
    const lines = g.rows.length;
    const readyLines = g.rows.filter((r) => r.shortage_qty === 0).length;
    const shortLines = g.rows.filter((r) => r.shortage_qty > 0).length;
    const unmatchedLines = g.rows.filter((r) => !r.inventory_item_id).length;
    let status = "BLOCKED";
    if (readinessPct >= 100 && g.shortage === 0) status = "READY";
    else if (readinessPct >= partialPct) status = "PARTIALLY_READY";
    const refDate = boq?.updated_at || boq?.boq_date || null;
    const daysElapsed = refDate && !Number.isNaN(Date.parse(refDate))
      ? Math.max(1, Math.floor((nowMs - Date.parse(refDate)) / 86400000))
      : 9;
    const stalledDays = readinessPct < 100 ? daysElapsed : 0;
    const stalled = readinessPct < 100 && stalledDays >= stallDays;
    return {
      order_id: g.order_id,
      boq_id: g.boq_id,
      order_no: g.order_no,
      boq_no: g.boq_no,
      project_name: g.project_name,
      required: g.required,
      reserved: g.reserved,
      issued: g.issued,
      shortage: g.shortage,
      required_qty: g.required,
      reserved_qty: g.reserved,
      issued_qty: g.issued,
      shortage_qty: g.shortage,
      readiness_pct: readinessPct,
      status,
      staging_ready: readinessPct >= partialPct && readinessPct < 100,
      stalled,
      stalled_days: stalledDays,
      days_waiting: stalledDays,
      lines,
      line_count: lines,
      ready_lines: readyLines,
      short_lines: shortLines,
      unmatched_lines: unmatchedLines,
      _rows: g.rows,
    };
  });
  return { boards, partialPct, stallDays };
}

router.get("/project-reservations/readiness/board", ALLOWED_INV_VIEW, (req, res) => {
  const { boards, partialPct, stallDays } = computeBoardList();
  const cleanBoards = boards.map(({ _rows, ...rest }) => rest);
  res.json({
    boards: cleanBoards,
    totals: {
      projects: cleanBoards.length,
      ready_projects: cleanBoards.filter((b) => b.status === "READY").length,
      partially_ready: cleanBoards.filter((b) => b.status === "PARTIALLY_READY").length,
      blocked_projects: cleanBoards.filter((b) => b.status === "BLOCKED").length,
      staging_ready: cleanBoards.filter((b) => b.staging_ready).length,
      stalled_projects: cleanBoards.filter((b) => b.stalled).length,
    },
    thresholds: { partial_pct: partialPct, stall_days: stallDays },
  });
});

router.get("/project-reservations/readiness/stalled", ALLOWED_INV_VIEW, (req, res) => {
  const { boards, stallDays } = computeBoardList();
  const projects = boards
    .filter((b) => b.stalled)
    .map((b) => ({
      order_id: b.order_id,
      boq_id: b.boq_id,
      boq_no: b.boq_no,
      project_name: b.project_name,
      stalled_days: b.stalled_days,
      days_stalled: b.stalled_days,
      lines: b.lines,
      ready_lines: b.ready_lines,
      pct: b.readiness_pct,
      shortage_qty: b.shortage_qty,
      short_lines: b._rows
        .filter((r) => r.shortage_qty > 0)
        .map((r) => ({
          part_no: r.item_code || null,
          description: r.description,
          shortage: r.shortage_qty,
        })),
    }));
  res.json({
    projects,
    stall_days: stallDays,
    items: projects,
  });
});

router.post("/project-reservations/readiness/stall-check", requirePerm("inventory", "edit"), (req, res) => {
  const { boards } = computeBoardList();
  const stalledCount = boards.filter((b) => b.stalled).length;
  res.json({ ok: true, stalled_count: stalledCount, message: `Readiness check complete: ${stalledCount} project(s) stalled below 100%.` });
});

router.get("/project-reservations/digest/shortage", ALLOWED_INV_VIEW, (req, res) => {
  const { projects: rawProjects, totals } = buildReservationGroups("", true);
  const projects = rawProjects.map((g) => {
    const shortRows = g.rows.filter((r) => r.shortage_qty > 0).map((r) => ({
      ...r,
      inventory_match: !!r.inventory_item_id,
    }));
    const openPrs = db.purchaseRequisitions
      .filter((pr) => !pr.deleted_at && !["CLOSED", "CANCELLED", "REJECTED"].includes(pr.status) && ((g.boq_id && pr.boq_id === g.boq_id) || (g.order_id && pr.order_id === g.order_id)))
      .map((pr) => ({ id: pr.id, pr_no: pr.pr_no, status: pr.status }));
    return {
      ...g,
      short_rows: shortRows,
      open_prs: openPrs,
    };
  });
  res.json({
    projects,
    totals: {
      ...totals,
      projects_with_shortage: projects.length,
    },
    generated_at: new Date().toISOString(),
  });
});

router.post("/shortage-alert/send-reminder-now", requirePerm("inventory", "edit"), (req, res) => {
  const { totals } = buildReservationGroups("", true);
  db.notifications.unshift({
    id: nextId(),
    created_at: new Date().toISOString(),
    severity: "WARNING",
    module: "purchase_orders",
    event: "SHORTAGE_DIGEST",
    title: `Material shortage digest (${totals.short_rows} lines)`,
    body: `Shortage alert dispatched for ${totals.short_rows} pending material line(s).`,
    link_path: "/purchase-dashboard",
    target_department: "PUR",
    is_read: false,
    read_at: null,
    actions: [],
  });
  scheduleSave();
  res.json({ ok: true, message: `Shortage digest sent (${totals.short_rows} open lines)` });
});

router.get("/project-reservations/report/:boqId", ALLOWED_INV_VIEW, (req, res) => {
  const boq = db.boqs.find((b) => b.id === Number(req.params.boqId) && !b.deleted_at);
  if (!boq) return res.status(404).json({ detail: "BOQ not found" });
  const { projects } = buildReservationGroups("", false);
  const grp = projects.find((g) => g.boq_id === boq.id) || { boq_id: boq.id, boq_no: boq.boq_no, order_id: boq.order_id, project_name: boq.project_name || boq.title, rows: [], required: 0, reserved: 0, issued: 0, shortage: 0 };
  const linkedPOs = db.purchaseOrders.filter((p) => !p.deleted_at && (p.boq_id === boq.id || (boq.order_id && p.order_id === boq.order_id)));
  const openPOs = linkedPOs.filter((p) => !["CANCELLED", "CLOSED"].includes(p.status));
  const lines = (grp.rows || []).map((r) => {
    const onOrder = openPOs.reduce((sum, po) => {
      const match = (po.items || []).filter((it) => (r.inventory_item_id && it.item_id === r.inventory_item_id) || (it.description && it.description === r.description));
      return sum + match.reduce((s, it) => s + Math.max(0, Number(it.quantity || 0) - Number(it.received_quantity || 0)), 0);
    }, 0);
    return { ...r, on_order: onOrder };
  });
  const requisitions = db.purchaseRequisitions
    .filter((pr) => !pr.deleted_at && (pr.boq_id === boq.id || (boq.order_id && pr.order_id === boq.order_id)))
    .map((pr) => {
      const prLines = pr.items || [];
      const totalReq = prLines.reduce((a, i) => a + Number(i.quantity || 0), 0);
      const totalOrd = prLines.reduce((a, i) => a + Number(i.ordered_quantity || (["ORDERED", "CLOSED"].includes(pr.status) ? i.quantity || 0 : 0)), 0);
      return {
        pr_no: pr.pr_no,
        status: pr.status,
        lines: prLines.length,
        shortage: Math.max(0, totalReq - totalOrd),
        ordered: totalOrd,
      };
    });
  const purchaseOrders = linkedPOs.map((po) => {
    const ordQty = (po.items || []).reduce((a, i) => a + Number(i.quantity || 0), 0);
    const recQty = (po.items || []).reduce((a, i) => a + Number(i.received_quantity || 0), 0);
    return {
      po_no: po.po_no,
      status: po.status,
      grand_total: Number(po.grand_total || 0),
      received_pct: ordQty > 0 ? Math.min(100, Math.round((recQty / ordQty) * 100)) : 0,
    };
  });
  const totalOnOrder = lines.reduce((a, l) => a + Number(l.on_order || 0), 0);
  res.json({
    boq,
    ...grp,
    lines,
    requisitions,
    purchase_orders: purchaseOrders,
    totals: {
      required: grp.required || 0,
      reserved: grp.reserved || 0,
      issued: grp.issued || 0,
      on_order: totalOnOrder,
      shortage: grp.shortage || 0,
    },
  });
});

router.get("/project-reservations/report/:boqId/pdf", ALLOWED_INV_VIEW, async (req, res) => {
  const boq = db.boqs.find((b) => b.id === Number(req.params.boqId) && !b.deleted_at);
  if (!boq) return res.status(404).json({ detail: "BOQ not found" });
  const { projects } = buildReservationGroups("", false);
  const grp = projects.find((g) => g.boq_id === boq.id) || { rows: [] };
  const buf = await generateStandardDocPdf({
    docTitle: "PROJECT MATERIAL STATUS REPORT",
    docNo: boq.boq_no,
    docDate: boq.boq_date,
    status: boq.status,
    partyLabel: "Project",
    partyName: boq.project_name || boq.title,
    items: grp.rows.map((r, idx) => ({
      line_no: idx + 1,
      description: `${r.description} (Res: ${r.reserved_qty}, Iss: ${r.issued_qty}, Short: ${r.shortage_qty})`,
      quantity: r.required_qty,
      unit: r.unit,
      unit_price: 0,
      amount: 0,
    })),
    totals: [],
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Material_Report_${boq.boq_no.replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

module.exports = router;
