"use strict";

const express = require("express");
const { db, addAudit, saveNow } = require("../store");
const { authRequired } = require("../security");
const {
  SEGMENT_CATEGORIES,
  REVENUE_TYPES,
  ensureBusinessSegmentsInitialized,
  canManageSegments,
  canManageSalesTargets,
  canFixHistoricalClassification,
  createBusinessSegment,
  updateBusinessSegment,
  toggleBusinessSegmentStatus,
  getSalesTargets,
  upsertSalesTargets,
  getSalesTargetRevisions,
  reconcileGranularWithLegacyTargets,
  buildSalesPerformanceAnalytics,
  exportSalesPerformanceXlsx,
  listUnclassifiedHistoricalRecords,
  fixHistoricalRecordClassification,
} = require("../segmentTargetEngine");

const router = express.Router();
router.use(authRequired);

// ============================================================================
// Centralized Business Segment Master
// ============================================================================
router.get("/segments", (req, res) => {
  const list = ensureBusinessSegmentsInitialized(db);
  const category = String(req.query.category || "").trim();
  const activeOnly = req.query.active === "true" || req.query.active === "1";
  const q = String(req.query.q || "").trim().toLowerCase();

  let items = [...list].sort(
    (a, b) => Number(a.display_order || 0) - Number(b.display_order || 0) || a.id - b.id
  );
  if (category && category !== "ALL") {
    items = items.filter((s) => s.category === category);
  }
  if (activeOnly) {
    items = items.filter((s) => s.is_active !== false);
  }
  if (q) {
    items = items.filter((s) =>
      [s.name, s.code, s.category, s.description].some((v) => String(v || "").toLowerCase().includes(q))
    );
  }

  res.json({
    categories: SEGMENT_CATEGORIES,
    revenue_types: REVENUE_TYPES,
    can_manage: canManageSegments(req.ctx),
    total: list.length,
    active_count: list.filter((s) => s.is_active !== false).length,
    items,
  });
});

router.post("/segments", (req, res) => {
  if (!canManageSegments(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Management or IT/Admin access required to add segments." });
  }
  const out = createBusinessSegment(req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.segment);
});

router.put("/segments/:id", (req, res) => {
  if (!canManageSegments(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Management or IT/Admin access required to edit segments." });
  }
  const out = updateBusinessSegment(req.params.id, req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.segment);
});

router.patch("/segments/:id/status", (req, res) => {
  if (!canManageSegments(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Management or IT/Admin access required to change segment status." });
  }
  if (req.body?.is_active === undefined) {
    return res.status(400).json({ detail: "is_active boolean is required." });
  }
  const out = toggleBusinessSegmentStatus(req.params.id, req.body.is_active, req.ctx, req.body?.reason || "");
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.segment);
});

// Explicitly block hard deletion of historical segments
router.delete("/segments/:id", (_req, res) => {
  return res.status(405).json({ detail: "Business Segments cannot be deleted to preserve historical data. Deactivate the segment instead." });
});

// ============================================================================
// Granular Manual Sales Target Management (FY x Salesperson x Business Segment)
// ============================================================================
router.get("/sales-targets", (req, res) => {
  res.json(getSalesTargets(db, req.query || {}, req.ctx));
});

router.put("/sales-targets", (req, res) => {
  const out = upsertSalesTargets(req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.data);
});

router.get("/sales-targets/revisions", (req, res) => {
  res.json({
    items: getSalesTargetRevisions(db, req.query || {}, req.ctx),
  });
});

router.delete("/sales-targets/:id", (req, res) => {
  if (!canManageSalesTargets(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Salespersons cannot edit or delete targets." });
  }
  const idx = (db.salesTargets || []).findIndex((t) => Number(t.id) === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ detail: "Sales target entry not found." });
  const [removed] = db.salesTargets.splice(idx, 1);
  const nowIso = new Date().toISOString();
  db.salesTargetRevisions = db.salesTargetRevisions || [];
  db.salesTargetRevisions.unshift({
    id: Date.now(),
    target_id: removed.id,
    financial_year: removed.financial_year,
    salesperson_id: removed.salesperson_id,
    salesperson_name: removed.salesperson_name,
    business_segment_id: removed.business_segment_id,
    business_segment_name: removed.business_segment_name,
    action: "DELETE",
    previous_months_json: JSON.stringify(removed),
    new_months_json: JSON.stringify({}),
    previous_annual_target: Number(removed.annual_target || 0),
    new_annual_target: 0,
    changed_by_user_id: req.ctx.user.id,
    changed_by_name: req.ctx.user.full_name || req.ctx.user.username,
    reason: String(req.body?.reason || "Manual target row removed"),
    created_at: nowIso,
  });
  addAudit(req.ctx.user, "crm", "DELETE_SALES_TARGET", `${removed.financial_year}/${removed.salesperson_id}`, null, removed, null, req.body?.reason || null, req.ctx.ip);
  reconcileGranularWithLegacyTargets(db, removed.financial_year);
  saveNow();
  res.json({ ok: true });
});

// ============================================================================
// Management Sales Performance Dashboard Analytics & Excel Export
// ============================================================================
router.get("/crm/sales-performance", (req, res) => {
  res.json(buildSalesPerformanceAnalytics(db, req.query || {}, req.ctx));
});

router.get("/crm/sales-performance/export.xlsx", (req, res) => {
  const analytics = buildSalesPerformanceAnalytics(db, req.query || {}, req.ctx);
  const buf = exportSalesPerformanceXlsx(analytics);
  addAudit(req.ctx.user, "crm", "EXPORT_SALES_PERFORMANCE", analytics.filters.fy, null, null, analytics.filters, null, req.ctx.ip);
  saveNow();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="ability_erp_sales_performance_${analytics.filters.fy}.xlsx"`
  );
  res.send(buf);
});

// ============================================================================
// Controlled Historical Data Classification Inspection & Fix
// ============================================================================
router.get("/crm/historical-classification", (req, res) => {
  if (!canFixHistoricalClassification(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Management or Sales Head access required." });
  }
  res.json(listUnclassifiedHistoricalRecords(db));
});

router.post("/crm/historical-classification/fix", (req, res) => {
  const out = fixHistoricalRecordClassification(req.body || {}, req.ctx);
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

module.exports = router;
