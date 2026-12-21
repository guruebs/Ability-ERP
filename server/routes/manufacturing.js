"use strict";

const express = require("express");
const { db, nextId, addAudit, saveNow, scheduleSave } = require("../store");
const { authRequired, requirePerm, custById } = require("../security");
const {
  computeWorkOrderRawMaterialCheck,
  createManufacturingWorkOrder,
  generateWorkOrderShortagePr,
  issueRawMaterialsToWorkOrder,
  returnUnusedRawMaterials,
  recordScrapOrRejection,
  recordProductionBatch,
  recordQualityInspection,
  mintProductSerials,
  transferBatchToFinishedGoods,
  registerMaterialSerials,
  allocateMaterialToProductSerial,
  syncPoSoAllocations,
  getPoSoTrackingReport,
  searchTraceability,
} = require("../manufacturingEngine");
const {
  buildAndSavePackingList,
  generateWarrantyCertificate,
} = require("../warrantyAndPackingEngine");
const { generatePackingListPdf, generateWarrantyCertificatePdf } = require("../pdf");

const router = express.Router();
router.use(authRequired);

function serializeWorkOrder(wo, includeDetails = false) {
  const ord = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id));
  const cust = ord ? custById(ord.customer_id) : null;
  const rmCheck = includeDetails ? computeWorkOrderRawMaterialCheck(wo) : null;
  const batches = (db.productionBatches || []).filter((b) => Number(b.work_order_id) === Number(wo.id));
  const inspections = (db.qualityInspections || []).filter((q) => Number(q.work_order_id) === Number(wo.id));
  const fgrs = (db.finishedGoodsReceipts || []).filter((f) => Number(f.work_order_id) === Number(wo.id));
  const fgSerials = (db.productSerials || []).filter((s) => Number(s.work_order_id) === Number(wo.id));
  return {
    ...wo,
    customer_name: cust?.name || null,
    customer_po_no: ord?.customer_po_no || null,
    project_name: ord?.project_name || null,
    order_status: ord?.status || null,
    order_workflow_stage: ord?.workflow_stage || null,
    batches_count: batches.length,
    approved_batches_count: batches.filter((b) => b.qa_status === "APPROVED").length,
    inspections_count: inspections.length,
    fg_receipts_count: fgrs.length,
    product_serials_count: fgSerials.length,
    ...(rmCheck ? { raw_material_check: rmCheck } : {}),
  };
}

// ---------- Manufacturing Work Orders ----------
router.get("/manufacturing/work-orders", requirePerm("production", "view"), (req, res) => {
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  const status = String(req.query.status || "").trim().toUpperCase();
  const q = String(req.query.q || "").trim().toLowerCase();
  const includeDetails = req.query.include_details === "true";

  let rows = (db.manufacturingWorkOrders || []).map((w) => serializeWorkOrder(w, includeDetails));
  if (orderId) rows = rows.filter((w) => Number(w.order_id) === orderId);
  if (status) rows = rows.filter((w) => String(w.status || "").toUpperCase() === status);
  if (q) {
    rows = rows.filter((w) =>
      [w.work_order_no, w.order_no, w.product_name, w.product_model, w.customer_name, w.bom_no]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }

  const all = db.manufacturingWorkOrders || [];
  res.json({
    items: rows,
    summary: {
      total: all.length,
      planned: all.filter((w) => w.status === "PLANNED").length,
      in_progress: all.filter((w) => ["IN_PROGRESS", "RM_ISSUED", "PRODUCED_AWAITING_QA"].includes(w.status)).length,
      qa_approved: all.filter((w) => ["QA_APPROVED", "PARTIALLY_TRANSFERRED"].includes(w.status)).length,
      completed: all.filter((w) => w.status === "COMPLETED").length,
      total_planned_qty: all.reduce((s, w) => s + Number(w.planned_qty || 0), 0),
      total_fg_transferred_qty: all.reduce((s, w) => s + Number(w.fg_transferred_qty || 0), 0),
    },
  });
});

router.post("/manufacturing/work-orders", requirePerm("production", "create"), (req, res) => {
  const b = req.body || {};
  const ord = (db.orders || []).find((o) => Number(o.id) === Number(b.order_id) && !o.deleted_at);
  if (!ord) return res.status(404).json({ detail: "Linked Sales Order not found" });

  const out = createManufacturingWorkOrder(ord, b, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json({
    ...out,
    work_order: serializeWorkOrder(out.work_order, true),
  });
});

router.get("/manufacturing/work-orders/:id", requirePerm("production", "view"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });

  const ord = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id));
  const cust = ord ? custById(ord.customer_id) : null;
  const rmCheck = computeWorkOrderRawMaterialCheck(wo);
  const materialIssues = (db.materialIssues || []).filter((m) => Number(m.work_order_id) === Number(wo.id));
  const batches = (db.productionBatches || []).filter((b) => Number(b.work_order_id) === Number(wo.id));
  const qualityInspections = (db.qualityInspections || []).filter((q) => Number(q.work_order_id) === Number(wo.id));
  const fgReceipts = (db.finishedGoodsReceipts || []).filter((f) => Number(f.work_order_id) === Number(wo.id));
  const productSerials = (db.productSerials || []).filter((s) => Number(s.work_order_id) === Number(wo.id));
  const shortagePrs = (db.purchaseRequisitions || []).filter(
    (p) => !p.deleted_at && (Number(p.work_order_id) === Number(wo.id) || Number(p.order_id) === Number(wo.order_id))
  );
  const poAllocations = (db.poSoAllocations || []).filter(
    (a) => Number(a.work_order_id) === Number(wo.id) || Number(a.order_id) === Number(wo.order_id)
  );
  const packingLists = (db.packingLists || []).filter((p) => Number(p.order_id) === Number(wo.order_id));
  const warrantyCerts = (db.warrantyCertificates || []).filter(
    (wc) => Number(wc.work_order_id) === Number(wo.id) || Number(wc.order_id) === Number(wo.order_id)
  );

  res.json({
    work_order: serializeWorkOrder(wo, true),
    order: ord ? { ...ord, customer_name: cust?.name || null } : null,
    raw_material_check: rmCheck,
    material_issues: materialIssues,
    batches,
    quality_inspections: qualityInspections,
    finished_goods_receipts: fgReceipts,
    product_serials: productSerials,
    shortage_prs: shortagePrs,
    po_allocations: poAllocations,
    packing_lists: packingLists,
    warranty_certificates: warrantyCerts,
  });
});

router.post("/manufacturing/work-orders/:id/shortage-pr", requirePerm("inventory", "create"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = generateWorkOrderShortagePr(wo, req.ctx, req.body || {});
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/manufacturing/work-orders/:id/material-issue", requirePerm("inventory", "create"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = issueRawMaterialsToWorkOrder(wo, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/manufacturing/work-orders/:id/material-return", requirePerm("inventory", "create"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = returnUnusedRawMaterials(wo, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/manufacturing/work-orders/:id/material-scrap", requirePerm("production", "edit"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = recordScrapOrRejection(wo, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/manufacturing/work-orders/:id/batches", requirePerm("production", "create"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = recordProductionBatch(wo, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/manufacturing/work-orders/:id/quality-inspections", requirePerm("qa_fat", "create"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = recordQualityInspection(wo, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/manufacturing/work-orders/:id/fg-receipt", requirePerm("inventory", "create"), (req, res) => {
  const wo = (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wo) return res.status(404).json({ detail: "Manufacturing Work Order not found" });
  const out = transferBatchToFinishedGoods(wo, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

// ---------- PO-to-SO Item-Level Tracking ----------
router.get("/po-tracking", requirePerm("purchase_orders", "view"), (req, res) => {
  const report = getPoSoTrackingReport({
    order_id: req.query.order_id,
    po_id: req.query.po_id,
    vendor_id: req.query.vendor_id,
    status: req.query.status,
    q: req.query.q,
  });
  res.json(report);
});

router.post("/purchase-orders/:id/so-allocations", requirePerm("purchase_orders", "edit"), (req, res) => {
  const po = (db.purchaseOrders || []).find((p) => Number(p.id) === Number(req.params.id) && !p.deleted_at);
  if (!po) return res.status(404).json({ detail: "Purchase order not found" });
  const allocations = Array.isArray(req.body?.allocations) ? req.body.allocations : req.body;
  if (!Array.isArray(allocations) || allocations.length === 0) {
    return res.status(400).json({ detail: "Provide at least one SO allocation row" });
  }
  const rows = syncPoSoAllocations(po, allocations, req.ctx);
  res.json({ ok: true, po_id: po.id, po_no: po.po_no, allocations: rows });
});

// ---------- Bidirectional Serial Traceability & Allocations ----------
router.get("/serials/product", requirePerm("inventory", "view"), (req, res) => {
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  const woId = req.query.work_order_id ? Number(req.query.work_order_id) : null;
  const q = String(req.query.q || "").trim().toLowerCase();

  let rows = (db.productSerials || []).map((ps) => {
    const ord = ps.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(ps.order_id)) : null;
    const cust = ord ? custById(ord.customer_id) : null;
    const allocCount = (db.serialAllocations || []).filter(
      (sa) => sa.status === "ACTIVE" && Number(sa.product_serial_id) === Number(ps.id)
    ).length;
    return {
      ...ps,
      customer_name: cust?.name || null,
      allocated_components_count: allocCount,
    };
  });
  if (orderId) rows = rows.filter((r) => Number(r.order_id) === orderId);
  if (woId) rows = rows.filter((r) => Number(r.work_order_id) === woId);
  if (q) {
    rows = rows.filter((r) =>
      [r.serial_no, r.product_name, r.order_no, r.work_order_no, r.customer_name, r.dn_no]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  res.json(rows);
});

router.post("/serials/product", requirePerm("inventory", "create"), (req, res) => {
  const b = req.body || {};
  const wo = b.work_order_id ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(b.work_order_id)) : null;
  const ord = b.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(b.order_id)) : null;
  const out = mintProductSerials(
    {
      workOrder: wo,
      order: ord,
      serialNumbers: b.serial_numbers,
      count: b.count,
      prefix: b.prefix,
      productName: b.product_name,
      productModel: b.product_model,
      inventoryItemId: b.inventory_item_id,
      itemCode: b.item_code,
      status: b.status || "PRODUCED",
      remarks: b.remarks || "",
    },
    req.ctx
  );
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.get("/serials/material", requirePerm("inventory", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = String(req.query.status || "").trim().toUpperCase();
  let rows = [...(db.materialSerials || [])];
  if (status) rows = rows.filter((m) => String(m.status || "").toUpperCase() === status);
  if (q) {
    rows = rows.filter((m) =>
      [m.material_serial_number, m.batch_number, m.material_code, m.material_description, m.manufacturer, m.supplier_name, m.supplier_invoice_grn_ref]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  res.json(rows);
});

router.post("/serials/material", requirePerm("inventory", "create"), (req, res) => {
  const entries = Array.isArray(req.body?.items) ? req.body.items : Array.isArray(req.body) ? req.body : [req.body];
  const out = registerMaterialSerials(entries, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/serials/allocate", requirePerm("production", "edit"), (req, res) => {
  const out = allocateMaterialToProductSerial(req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.get("/trace/search", requirePerm("inventory", "view"), (req, res) => {
  res.json(
    searchTraceability({
      q: req.query.q || req.query.serial_no,
      product_serial: req.query.product_serial,
      material_serial: req.query.material_serial,
      so_no: req.query.so_no,
      customer: req.query.customer,
      invoice_no: req.query.invoice_no,
    })
  );
});

// ---------- Packing Lists ----------
router.get("/packing-lists", requirePerm("dispatch", "view"), (req, res) => {
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  let rows = [...(db.packingLists || [])];
  if (orderId) rows = rows.filter((p) => Number(p.order_id) === orderId);
  res.json(rows);
});

router.get("/packing-lists/:id", requirePerm("dispatch", "view"), (req, res) => {
  const pl = (db.packingLists || []).find((p) => Number(p.id) === Number(req.params.id));
  if (!pl) return res.status(404).json({ detail: "Packing list not found" });
  res.json(pl);
});

router.post("/packing-lists", requirePerm("dispatch", "create"), (req, res) => {
  const b = req.body || {};
  const dn = b.dn_id ? (db.dispatchNotes || []).find((d) => Number(d.id) === Number(b.dn_id)) : null;
  const ord = b.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(b.order_id)) : null;
  const inv = b.invoice_id ? (db.invoices || []).find((i) => Number(i.id) === Number(b.invoice_id)) : null;
  const pl = buildAndSavePackingList({ dn, order: ord, invoice: inv, payload: b, ctx: req.ctx });
  addAudit(req.ctx.user, "dispatch", "PACKING_LIST_SAVE", pl.packing_list_no, pl.so_no, null, { total_packages: pl.total_packages, net_weight_kg: pl.net_weight_kg }, null, req.ctx.ip);
  res.status(201).json(pl);
});

router.get("/packing-lists/:id/pdf", requirePerm("dispatch", "view"), async (req, res) => {
  const pl = (db.packingLists || []).find((p) => Number(p.id) === Number(req.params.id));
  if (!pl) return res.status(404).json({ detail: "Packing list not found" });
  const buf = await generatePackingListPdf(pl, db.settings || {});
  const fname = String(pl.packing_list_no || `PL_${pl.id}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Packing_List_${fname}.pdf"`);
  res.send(buf);
});

// ---------- Warranty Policies & Certificates ----------
router.get("/warranty-policies", requirePerm("warranty", "view"), (_req, res) => {
  res.json(db.warrantyPolicies || []);
});

router.post("/warranty-policies", requirePerm("warranty", "create"), (req, res) => {
  const b = req.body || {};
  const name = String(b.policy_name || "").trim();
  const basis = String(b.start_basis || "DISPATCH").toUpperCase();
  const months = Number(b.duration_months || 12);
  if (!name) return res.status(400).json({ detail: "policy_name is required" });
  db.warrantyPolicies = db.warrantyPolicies || [];
  if (b.is_default) {
    db.warrantyPolicies.forEach((p) => { p.is_default = false; });
  }
  const policy = {
    id: nextId(),
    policy_code: String(b.policy_code || `WP_${basis}_${months}_${nextId()}`).toUpperCase(),
    policy_name: name,
    start_basis: basis,
    duration_months: months,
    terms_text: b.terms_text || `${months} months warranty from ${basis.toLowerCase()} date against manufacturing defects.`,
    is_default: Boolean(b.is_default),
    is_active: true,
    created_at: new Date().toISOString(),
  };
  db.warrantyPolicies.push(policy);
  saveNow();
  res.status(201).json(policy);
});

router.get("/warranty-certificates", requirePerm("warranty", "view"), (req, res) => {
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  const serialNo = String(req.query.serial_no || "").trim().toLowerCase();
  const includeSuperseded = req.query.include_superseded === "true";
  const q = String(req.query.q || "").trim().toLowerCase();

  let rows = [...(db.warrantyCertificates || [])];
  if (!includeSuperseded) rows = rows.filter((w) => w.is_latest !== false);
  if (orderId) rows = rows.filter((w) => Number(w.order_id) === orderId);
  if (serialNo) rows = rows.filter((w) => String(w.product_serial_no || "").toLowerCase().includes(serialNo));
  if (q) {
    rows = rows.filter((w) =>
      [w.certificate_no, w.so_no, w.customer_name, w.product_name, w.product_serial_no, w.invoice_no, w.dn_no]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  res.json(rows);
});

router.get("/warranty-certificates/:id", requirePerm("warranty", "view"), (req, res) => {
  const wc = (db.warrantyCertificates || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wc) return res.status(404).json({ detail: "Warranty certificate not found" });
  res.json(wc);
});

router.post("/warranty-certificates", requirePerm("warranty", "create"), (req, res) => {
  const out = generateWarrantyCertificate({ payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) {
    return res.status(out.status || 400).json({
      detail: out.detail,
      duplicate: Boolean(out.duplicate),
      existing_certificate: out.existing_certificate || null,
    });
  }
  res.status(201).json(out.certificate);
});

router.post("/warranty-certificates/:id/revise", requirePerm("warranty", "edit"), (req, res) => {
  const existing = (db.warrantyCertificates || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!existing) return res.status(404).json({ detail: "Warranty certificate not found" });
  const out = generateWarrantyCertificate({
    payload: {
      ...(req.body || {}),
      order_id: req.body?.order_id ?? existing.order_id,
      work_order_id: req.body?.work_order_id ?? existing.work_order_id,
      product_serial_id: req.body?.product_serial_id ?? existing.product_serial_id,
      product_serial_no: req.body?.product_serial_no ?? existing.product_serial_no,
      product_name: req.body?.product_name ?? existing.product_name,
      product_model: req.body?.product_model ?? existing.product_model,
      start_policy: req.body?.start_policy ?? existing.start_policy,
      warranty_period_months: req.body?.warranty_period_months ?? existing.warranty_period_months,
      create_revision: true,
    },
    ctx: req.ctx,
  });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.certificate);
});

router.get("/warranty-certificates/:id/pdf", requirePerm("warranty", "view"), async (req, res) => {
  const wc = (db.warrantyCertificates || []).find((w) => Number(w.id) === Number(req.params.id));
  if (!wc) return res.status(404).json({ detail: "Warranty certificate not found" });
  const buf = await generateWarrantyCertificatePdf(wc, db.settings || {});
  const fname = String(wc.certificate_no || `WARR_${wc.id}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Warranty_Certificate_${fname}.pdf"`);
  res.send(buf);
});

module.exports = router;
