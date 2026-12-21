"use strict";

const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const bcrypt = require("bcryptjs");

const { db, nextId, addAudit, saveNow, saveUploadBuffer, readStoredFile } = require("../store");
const { authRequired, requirePerm, signToken, verifyToken, userById, deptById, custById } = require("../security");
const { REVENUE_TYPES } = require("../segmentCatalog");
const {
  AMC_TYPES,
  AMC_STATUSES,
  RENEWAL_STATUSES,
  SERVICE_ORDER_TYPES,
  SERVICE_PRIORITIES,
  SERVICE_STATUSES,
  BACKUP_TYPES,
  COVERAGE_KEYS,
  serializeAmcContract,
  registerOrUpdateAmcContract,
  approveAmcContract,
  registerOrUpdateEquipment,
  buildAmcDashboard,
  scanAndDispatchAmcExpiryAlerts,
  updateAmcRenewalTracking,
  renewAmcContract,
  evaluateServiceCoverage,
  serializeServiceOrder,
  createServiceOrder,
  assignOrReassignEngineer,
  decideEngineerReassignment,
  recordFieldAction,
  requestServiceSpares,
  issueServiceSpares,
  returnServiceSpares,
  uploadPlcScadaBackup,
  getPlcScadaBackupDownload,
  generateCustomerClosureOtp,
  getCustomerPortalOtps,
  verifyCustomerClosureOtp,
  generateServiceBilling,
  generateServiceOrderReportPdf,
} = require("../amcServiceEngine");
const {
  runSlaEscalationScan,
  getSlaSummary,
  evaluateCustomerCreditGate,
  setCustomerCreditControl,
  serializeQaInstrument,
  registerOrUpdateQaInstrument,
  computeVendorScorecards,
} = require("../advancedControlsEngine");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// ============================================================================
// CUSTOMER PORTAL AUTH & CLOSURE OTP DELIVERY (never uses internal ERP auth)
// ============================================================================
function portalAuth(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!token) return res.status(401).json({ detail: "Portal authentication required." });
  try {
    const data = verifyToken(token);
    if (data.typ !== "portal") return res.status(401).json({ detail: "Invalid portal token." });
    const pu = (db.portalUsers || []).find((u) => Number(u.id) === Number(data.puid) && u.is_active !== false);
    if (!pu) return res.status(401).json({ detail: "Portal user account disabled or not found." });
    req.portalUser = pu;
    return next();
  } catch {
    return res.status(401).json({ detail: "Portal session expired. Please sign in again." });
  }
}

router.post("/portal/auth/login", (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  const pw = String(b.password || "");
  if (!email || !pw) return res.status(400).json({ detail: "Email and password are required." });

  const pu = (db.portalUsers || []).find((u) => String(u.email || "").trim().toLowerCase() === email && u.is_active !== false);
  if (!pu) return res.status(401).json({ detail: "Invalid customer portal credentials." });

  let valid = false;
  if (pu.password_hash) {
    try { valid = bcrypt.compareSync(pw, pu.password_hash); } catch { valid = false; }
  } else if (pu.temp_password) {
    valid = pw === pu.temp_password;
  }
  if (!valid) return res.status(401).json({ detail: "Invalid customer portal credentials." });

  const token = signToken({ typ: "portal", puid: pu.id, cid: pu.customer_id }, 720);
  const cust = custById(pu.customer_id);
  res.json({
    token,
    user: {
      id: pu.id,
      full_name: pu.full_name || cust?.name || email,
      email: pu.email,
      customer_id: pu.customer_id,
      customer_name: cust?.name || "",
    },
  });
});

router.post("/portal/auth/logout", (_req, res) => {
  res.json({ ok: true });
});

router.get("/portal/coverage", portalAuth, (req, res) => {
  const cid = Number(req.portalUser.customer_id);
  const amc_contracts = (db.amcs || []).filter((a) => Number(a.customer_id) === cid).map(serializeAmcContract);
  const warranties = (db.warrantyCertificates || []).filter((w) => w.is_latest !== false && Number(w.customer_id) === cid);
  res.json({ amc_contracts, warranties });
});

router.get("/portal/orders", portalAuth, (req, res) => {
  const cid = Number(req.portalUser.customer_id);
  const orders = (db.orders || []).filter((o) => !o.deleted_at && Number(o.customer_id) === cid);
  res.json(orders);
});

router.get("/portal/tickets", portalAuth, (req, res) => {
  const cid = Number(req.portalUser.customer_id);
  const tickets = (db.serviceTickets || []).filter((t) => !t.deleted_at && Number(t.customer_id) === cid);
  res.json(tickets);
});

router.get("/portal/service-orders/otp", portalAuth, (req, res) => {
  const items = getCustomerPortalOtps({ customerId: req.portalUser.customer_id });
  res.json({ items });
});

router.get("/portal/service-orders", portalAuth, (req, res) => {
  const cid = Number(req.portalUser.customer_id);
  const rows = (db.serviceOrders || [])
    .filter((s) => !s.deleted_at && Number(s.customer_id) === cid)
    .map((s) => ({
      id: s.id,
      so_no: s.so_no,
      request_date: s.request_date,
      service_type: s.service_type,
      priority: s.priority,
      status: s.status,
      amc_no: s.amc_no,
      equipment_name: s.equipment_name,
      equipment_serial_no: s.equipment_serial_no,
      assigned_engineer_name: s.assigned_engineer_id ? userById(s.assigned_engineer_id)?.full_name || null : null,
      planned_visit_date: s.planned_visit_date,
      closure_mode: s.closure_mode,
      closed_at: s.closed_at,
    }));
  res.json({ items: rows });
});

// ============================================================================
// PHASE 1 & 2: AMC MASTER, EQUIPMENT REGISTER, DASHBOARD, ALERTS & RENEWALS
// ============================================================================
router.get("/amc/meta", authRequired, (_req, res) => {
  const engineers = (db.users || [])
    .filter((u) => u.is_active !== false)
    .map((u) => ({
      id: u.id,
      full_name: u.full_name,
      department: deptById(u.department_id)?.code || "",
    }));
  res.json({
    amc_types: AMC_TYPES,
    amc_statuses: AMC_STATUSES,
    renewal_statuses: RENEWAL_STATUSES,
    coverage_keys: COVERAGE_KEYS,
    revenue_types: REVENUE_TYPES,
    segments: db.SEGMENTS || [],
    engineers,
  });
});

router.get("/amc/dashboard", authRequired, requirePerm("amc", "view"), (req, res) => {
  res.json(buildAmcDashboard(req.query || {}));
});

router.get("/amc/contracts", authRequired, requirePerm("amc", "view"), (req, res) => {
  const dash = buildAmcDashboard(req.query || {});
  res.json({ items: dash.contracts });
});

router.get("/amc/contracts/:id", authRequired, requirePerm("amc", "view"), (req, res) => {
  const amc = (db.amcs || []).find((a) => Number(a.id) === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found." });
  res.json(serializeAmcContract(amc));
});

router.post("/amc/contracts", authRequired, requirePerm("amc", "create"), (req, res) => {
  const out = registerOrUpdateAmcContract({ id: null, payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.amc);
});

router.put("/amc/contracts/:id", authRequired, requirePerm("amc", "edit"), (req, res) => {
  const out = registerOrUpdateAmcContract({ id: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.amc);
});

router.post("/amc/contracts/:id/approve", authRequired, (req, res) => {
  const approve = req.body?.approve !== false;
  const out = approveAmcContract({ amcId: Number(req.params.id), approve, reason: req.body?.reason || "", ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.amc);
});

router.post("/amc/contracts/:id/documents", authRequired, requirePerm("amc", "upload"), upload.array("files", 10), (req, res) => {
  const amc = (db.amcs || []).find((a) => Number(a.id) === Number(req.params.id));
  if (!amc) return res.status(404).json({ detail: "AMC contract not found." });
  const files = Array.isArray(req.files) ? req.files : [];
  if (files.length === 0) return res.status(400).json({ detail: "At least one document file is required." });
  db.amcDocuments = db.amcDocuments || [];
  const created = [];
  for (const f of files) {
    const saved = saveUploadBuffer("amc", f.originalname, f.buffer);
    const rec = {
      id: nextId(),
      amc_contract_id: amc.id,
      doc_category: req.body?.doc_category || "AGREEMENT",
      title: req.body?.title || saved.originalFilename,
      original_filename: saved.originalFilename,
      mime_type: f.mimetype || "application/octet-stream",
      file_size: saved.fileSize,
      rel_path: saved.relPath,
      sha256: saved.sha256,
      uploaded_by: req.ctx.user.id,
      uploaded_at: new Date().toISOString(),
    };
    db.amcDocuments.unshift(rec);
    created.push(rec);
  }
  saveNow();
  res.status(201).json({ items: created });
});

router.post("/amc/alerts/scan", authRequired, requirePerm("amc", "view"), (req, res) => {
  res.json(scanAndDispatchAmcExpiryAlerts(req.ctx));
});

router.get("/amc/alerts", authRequired, requirePerm("amc", "view"), (_req, res) => {
  res.json({ items: db.amcAlertLogs || [] });
});

router.put("/amc/contracts/:id/renewal-status", authRequired, requirePerm("amc", "edit"), (req, res) => {
  const out = updateAmcRenewalTracking({ amcId: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.amc);
});

router.post("/amc/contracts/:id/renew", authRequired, requirePerm("amc", "create"), (req, res) => {
  const out = renewAmcContract({ amcId: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

// AMC Equipment Register
router.get("/amc/equipment", authRequired, requirePerm("amc", "view"), (req, res) => {
  let rows = db.amcEquipment || [];
  if (req.query.amc_contract_id) rows = rows.filter((e) => Number(e.amc_contract_id) === Number(req.query.amc_contract_id));
  if (req.query.customer_id) rows = rows.filter((e) => Number(e.customer_id) === Number(req.query.customer_id));
  if (req.query.serial_number) {
    rows = rows.filter((e) => String(e.serial_number || "").toLowerCase().includes(String(req.query.serial_number).toLowerCase()));
  }
  res.json({ items: rows });
});

router.post("/amc/equipment", authRequired, requirePerm("amc", "create"), (req, res) => {
  const out = registerOrUpdateEquipment({ id: null, payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.equipment);
});

router.put("/amc/equipment/:id", authRequired, requirePerm("amc", "edit"), (req, res) => {
  const out = registerOrUpdateEquipment({ id: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.equipment);
});

// ============================================================================
// PHASE 3 & 4: SERVICE ORDERS, AUTO COVERAGE, ASSIGNMENT, FIELD PORTAL,
// STORES SPARES, PLC/SCADA BACKUP VAULT, OTP CLOSURE & BILLING
// ============================================================================
router.get("/service-orders/meta", authRequired, (_req, res) => {
  const engineers = (db.users || [])
    .filter((u) => u.is_active !== false)
    .map((u) => ({
      id: u.id,
      full_name: u.full_name,
      department: deptById(u.department_id)?.code || "",
    }));
  res.json({
    service_types: SERVICE_ORDER_TYPES,
    priorities: SERVICE_PRIORITIES,
    statuses: SERVICE_STATUSES,
    backup_types: BACKUP_TYPES,
    revenue_types: REVENUE_TYPES,
    segments: db.SEGMENTS || [],
    engineers,
  });
});

router.post("/service-orders/validate-coverage", authRequired, requirePerm("service", "view"), (req, res) => {
  const b = req.body || {};
  const result = evaluateServiceCoverage({
    customerId: Number(b.customer_id || 0),
    siteAddress: b.site_address || "",
    equipmentId: b.equipment_id ? Number(b.equipment_id) : null,
    equipmentSerialNo: b.equipment_serial_no || "",
    serviceType: String(b.service_type || "AMC_BREAKDOWN_SERVICE").toUpperCase(),
  });
  res.json(result);
});

router.get("/service-orders", authRequired, requirePerm("service", "view"), (req, res) => {
  let rows = (db.serviceOrders || []).filter((s) => !s.deleted_at).map(serializeServiceOrder);
  if (req.query.status) rows = rows.filter((s) => String(s.status) === String(req.query.status).toUpperCase());
  if (req.query.priority) rows = rows.filter((s) => String(s.priority) === String(req.query.priority).toUpperCase());
  if (req.query.service_type) rows = rows.filter((s) => String(s.service_type) === String(req.query.service_type).toUpperCase());
  if (req.query.customer_id) rows = rows.filter((s) => Number(s.customer_id) === Number(req.query.customer_id));
  if (req.query.engineer_id) rows = rows.filter((s) => Number(s.assigned_engineer_id) === Number(req.query.engineer_id));
  if (req.query.business_segment) rows = rows.filter((s) => String(s.business_segment || "").toLowerCase() === String(req.query.business_segment).trim().toLowerCase());
  if (req.query.industry) rows = rows.filter((s) => String(s.industry || "").toLowerCase() === String(req.query.industry).trim().toLowerCase());
  if (req.query.revenue_type) rows = rows.filter((s) => String(s.revenue_type || "").toLowerCase() === String(req.query.revenue_type).trim().toLowerCase());
  if (req.query.mine === "true") rows = rows.filter((s) => Number(s.assigned_engineer_id) === Number(req.ctx.user.id));
  res.json({ items: rows });
});

router.get("/service-orders/my-jobs", authRequired, (req, res) => {
  const uid = Number(req.ctx.user.id);
  const rows = (db.serviceOrders || [])
    .filter((s) => !s.deleted_at && (Number(s.assigned_engineer_id) === uid || req.ctx.isAdmin()))
    .map(serializeServiceOrder);
  res.json({ items: rows });
});

router.get("/service-orders/:id", authRequired, requirePerm("service", "view"), (req, res) => {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(req.params.id) && !s.deleted_at);
  if (!so) return res.status(404).json({ detail: "Service Order not found." });
  res.json(serializeServiceOrder(so));
});

router.post("/service-orders", authRequired, requirePerm("service", "create"), (req, res) => {
  const out = createServiceOrder({ payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.service_order);
});

router.put("/service-orders/:id/assign", authRequired, requirePerm("service", "edit"), (req, res) => {
  const out = assignOrReassignEngineer({ soId: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

router.post("/service-orders/reassignments/:reassignId/decide", authRequired, (req, res) => {
  const approve = req.body?.approve !== false;
  const out = decideEngineerReassignment({ reassignId: Number(req.params.reassignId), approve, remarks: req.body?.remarks || "", ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

router.put("/service-orders/:id/commercial-approval", authRequired, requirePerm("service", "approve"), (req, res) => {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(req.params.id) && !s.deleted_at);
  if (!so) return res.status(404).json({ detail: "Service Order not found." });
  const approved = req.body?.approved !== false;
  so.paid_service_approved = approved;
  so.commercial_review_status = approved ? "APPROVED" : "REJECTED";
  if (approved && so.status === "COMMERCIAL_REVIEW") {
    so.status = so.assigned_engineer_id ? "ASSIGNED" : "OPEN";
  }
  so.updated_at = new Date().toISOString();
  addAudit(req.ctx.user, "service", "COMMERCIAL_REVIEW", so.so_no, null, null, { paid_service_approved: approved }, req.body?.remarks || null, req.ctx.ip);
  saveNow();
  res.json(serializeServiceOrder(so));
});

router.post("/service-orders/:id/field-action", authRequired, requirePerm("service", "edit"), (req, res) => {
  const out = recordFieldAction({ soId: Number(req.params.id), action: req.body?.action, payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.service_order);
});

// Spares & Stores Workflow
router.post("/service-orders/:id/spares/request", authRequired, requirePerm("service", "edit"), (req, res) => {
  const out = requestServiceSpares({ soId: Number(req.params.id), items: req.body?.items || [], ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.post("/service-orders/spares/:spareId/issue", authRequired, (req, res) => {
  const out = issueServiceSpares({ spareId: Number(req.params.spareId), qtyIssued: req.body?.qty_issued, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

router.post("/service-orders/spares/:spareId/return", authRequired, (req, res) => {
  const out = returnServiceSpares({ spareId: Number(req.params.spareId), qtyReturned: req.body?.qty_returned, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

// Versioned PLC / SCADA Backup Vault
router.get("/service-orders/:id/backups", authRequired, requirePerm("service", "view"), (req, res) => {
  const soId = Number(req.params.id);
  const items = (db.plcScadaBackups || []).filter((b) => Number(b.service_order_id) === soId);
  res.json({ items });
});

router.get("/plc-backups", authRequired, requirePerm("service", "view"), (req, res) => {
  let rows = db.plcScadaBackups || [];
  if (req.query.customer_id) rows = rows.filter((b) => Number(b.customer_id) === Number(req.query.customer_id));
  if (req.query.equipment_id) rows = rows.filter((b) => Number(b.equipment_id) === Number(req.query.equipment_id));
  if (req.query.backup_type) rows = rows.filter((b) => String(b.backup_type) === String(req.query.backup_type).toUpperCase());
  res.json({ items: rows });
});

router.post("/service-orders/:id/backups", authRequired, requirePerm("service", "upload"), upload.single("file"), (req, res) => {
  const out = uploadPlcScadaBackup({ soId: Number(req.params.id), file: req.file, metadata: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.backup);
});

router.get("/plc-backups/:backupId/download", authRequired, (req, res) => {
  const out = getPlcScadaBackupDownload({ backupId: Number(req.params.backupId), ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.setHeader("Content-Type", out.backup.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${path.basename(out.backup.original_filename || "backup.bin")}"`);
  return fs.createReadStream(out.absPath).pipe(res);
});

// Customer OTP Closure
router.post("/service-orders/:id/otp/generate", authRequired, requirePerm("service", "edit"), (req, res) => {
  const out = generateCustomerClosureOtp({ soId: Number(req.params.id), ttlMinutes: req.body?.ttl_minutes || 30, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

router.post("/service-orders/:id/otp/verify-close", authRequired, requirePerm("service", "edit"), (req, res) => {
  const out = verifyCustomerClosureOtp({
    soId: Number(req.params.id),
    otp: req.body?.otp,
    managerOverride: Boolean(req.body?.manager_override),
    exceptionReason: req.body?.exception_reason || "",
    ctx: req.ctx,
  });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

// Chargeable Service Billing & Service Report PDF
router.post("/service-orders/:id/generate-bill", authRequired, requirePerm("service", "edit"), (req, res) => {
  const out = generateServiceBilling({ soId: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out);
});

router.get("/service-orders/:id/report.pdf", authRequired, requirePerm("service", "download"), async (req, res) => {
  const buf = await generateServiceOrderReportPdf(Number(req.params.id));
  if (!buf) return res.status(404).json({ detail: "Service Order not found." });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="service-report-${req.params.id}.pdf"`);
  res.send(buf);
});

// ============================================================================
// PHASE 5: SLA ESCALATION, CREDIT CONTROL, QA CALIBRATION & VENDOR SCORECARD
// ============================================================================
router.get("/controls/sla/summary", authRequired, (_req, res) => {
  res.json(getSlaSummary());
});

router.post("/controls/sla/scan", authRequired, (req, res) => {
  res.json(runSlaEscalationScan(req.ctx));
});

router.get("/controls/customers/:id/credit-status", authRequired, (req, res) => {
  const extra = Number(req.query.extra_amount || 0);
  res.json(evaluateCustomerCreditGate(Number(req.params.id), extra));
});

router.put("/customers/:id/credit-hold", authRequired, (req, res) => {
  const out = setCustomerCreditControl({ customerId: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out);
});

router.get("/qa/instruments", authRequired, requirePerm("qa_fat", "view"), (_req, res) => {
  res.json({ items: (db.qaInstruments || []).map(serializeQaInstrument) });
});

router.post("/qa/instruments", authRequired, requirePerm("qa_fat", "create"), (req, res) => {
  const out = registerOrUpdateQaInstrument({ id: null, payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.status(201).json(out.instrument);
});

router.put("/qa/instruments/:id", authRequired, requirePerm("qa_fat", "edit"), (req, res) => {
  const out = registerOrUpdateQaInstrument({ id: Number(req.params.id), payload: req.body || {}, ctx: req.ctx });
  if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
  res.json(out.instrument);
});

router.get("/vendors/scorecard", authRequired, requirePerm("vendors", "view"), (_req, res) => {
  res.json({ items: computeVendorScorecards() });
});

module.exports = router;
