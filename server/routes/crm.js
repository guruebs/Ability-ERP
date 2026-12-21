"use strict";

const crypto = require("crypto");
const fs = require("fs");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");

const { db, saveNow, nextId, nextSeq, getDefaultFyCode, ensureOrderQrToken, addAudit, saveUploadBuffer, readStoredFile } = require("../store");
const { generateStandardDocPdf, fmtINR } = require("../pdf");
const { authRequired, requirePerm, custById, userBrief } = require("../security");
const { orderInrEquivalent, calcOrderFinancials, COUNTRIES, COUNTRY_SET, getOrderTypes, isValidCurrencyCode } = require("../orderCatalog");
const { classifyWorkflowType, advanceManufacturingAfterDrawingApproval } = require("../workflowEngine");
const {
  resolveSegment,
  validateRevenueType,
  computeFixedTargetTracker,
  canManageSalesTargets,
  ensureBusinessSegmentsInitialized,
  REVENUE_TYPES,
} = require("../segmentTargetEngine");
const { getEffectiveEmailConfig, sendErpEmail, queueErpEmailAsync } = require("../mailEngine");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

function deriveRevenueTypeFromOrderType(orderType) {
  const s = String(orderType || "").toLowerCase();
  if (s === "amc") return "AMC";
  if (s === "service") return "Service";
  if (s === "trading") return "Product Sale";
  if (s === "engineering") return "Engineering";
  if (s === "installation") return "Installation";
  if (s === "commissioning") return "Commissioning";
  if (s === "maintenance") return "Maintenance";
  if (s === "manufacturing" || s === "project") return "Project";
  return null;
}

function normalizeOrderType(val) {
  const s = String(val || "").trim();
  if (!s) return null;
  const allowed = getOrderTypes(db);
  const matched = allowed.find((t) => t.toLowerCase() === s.toLowerCase());
  return matched || s;
}

function normalizeEnquiryItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map((it, idx) => ({
    ...it,
    id: it.id != null && Number(it.id) > 0 ? Number(it.id) : nextId(),
    line_no: it.line_no != null ? Number(it.line_no) : idx + 1,
    quantity: Number(it.quantity || 0),
    converted_quantity: Number(it.converted_quantity || 0),
  }));
}

function pipelineCounts(rows, key) {
  const out = {};
  for (const r of rows) {
    const k = r[key] || "DRAFT";
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

// --- CRM Dashboard & Leads ---
router.get("/crm/dashboard", authRequired, (_req, res) => {
  ensureBusinessSegmentsInitialized(db);
  const openLeads = db.leads.filter((l) => !["CONVERTED", "LOST"].includes(l.stage));
  const openEnq = db.enquiries.filter((e) => !["WON", "LOST"].includes(e.stage));
  const lead_pipeline = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"].map((s) => ({
    stage: s,
    count: db.leads.filter((l) => l.stage === s).length,
  }));
  const enquiry_pipeline = ["DRAFT", "QUALIFIED", "QUOTED", "WON", "LOST"].map((s) => ({
    stage: s,
    count: db.enquiries.filter((e) => e.stage === s).length,
  }));
  const wonEnq = db.enquiries.filter((e) => e.stage === "WON");
  const lostEnq = db.enquiries.filter((e) => e.stage === "LOST");
  const decidedCount = wonEnq.length + lostEnq.length;
  const winRate = decidedCount ? Math.round((wonEnq.length / decidedCount) * 100) : 0;
  const wonValue = wonEnq.reduce((s, e) => s + Number(e.expected_value || 0), 0);
  const avgDealSize = wonEnq.length ? Math.round(wonValue / wonEnq.length) : 0;

  const ownerMap = new Map();
  for (const e of wonEnq) {
    const key = e.owner_id || 0;
    if (!ownerMap.has(key)) ownerMap.set(key, { owner: userBrief(e.owner_id), won_count: 0, won_value: 0 });
    const row = ownerMap.get(key);
    row.won_count += 1;
    row.won_value += Number(e.expected_value || 0);
  }
  const leaderboard = Array.from(ownerMap.values()).sort((a, b) => b.won_value - a.won_value).slice(0, 5);

  const openLeadVal = openLeads.reduce((s, l) => s + Number(l.expected_value || 0), 0);
  const openEnqVal = openEnq.reduce((s, e) => s + Number(e.expected_value || 0), 0);

  res.json({
    leads_count: db.leads.length,
    enquiries_count: db.enquiries.length,
    quotations_count: db.quotations.length,
    open_lead_value: openLeadVal,
    open_enquiry_value: openEnqVal,
    pipeline_value: openLeadVal + openEnqVal,
    lead_pipeline,
    enquiry_pipeline,
    leads_by_stage: lead_pipeline,
    enquiries_by_stage: enquiry_pipeline,
    insights: {
      win_rate: winRate,
      won_count: wonEnq.length,
      lost_count: lostEnq.length,
      decided_count: decidedCount,
      avg_deal_size: avgDealSize,
      won_value: wonValue,
      avg_conversion_days: 18,
      leaderboard,
    },
    revenue_types: REVENUE_TYPES,
    recent_leads: db.leads.slice(0, 8),
    recent_enquiries: db.enquiries.slice(0, 8).map((e) => ({ ...e, customer_name: custById(e.customer_id)?.name || "" })),
  });
});

router.get("/crm/leads", authRequired, requirePerm("crm", "view"), (req, res) => {
  ensureBusinessSegmentsInitialized(db);
  const q = String(req.query.q || "").trim().toLowerCase();
  const stage = req.query.stage;
  const orderType = String(req.query.order_type || "").trim().toLowerCase();
  const segFilter = String(req.query.business_segment || "").trim().toLowerCase();
  const segIdFilter = req.query.business_segment_id ? Number(req.query.business_segment_id) : null;
  const industryFilter = String(req.query.industry || "").trim().toLowerCase();
  let rows = db.leads.map((l) => ({ ...l, owner: userBrief(l.owner_id) }));
  const pipeline = pipelineCounts(rows, "stage");
  if (stage) rows = rows.filter((l) => l.stage === stage);
  if (orderType) rows = rows.filter((l) => String(l.order_type || "").toLowerCase() === orderType);
  if (segIdFilter) rows = rows.filter((l) => Number(l.business_segment_id) === segIdFilter);
  if (segFilter) rows = rows.filter((l) => String(l.business_segment || "").toLowerCase() === segFilter);
  if (industryFilter) rows = rows.filter((l) => String(l.industry || "").toLowerCase() === industryFilter);
  if (q) {
    rows = rows.filter((l) =>
      [l.lead_no, l.company_name, l.contact_person, l.city, l.state, l.industry, l.business_segment, l.order_type]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  res.json({ items: rows, pipeline });
});

router.post("/crm/leads", authRequired, requirePerm("crm", "create"), (req, res) => {
  const b = req.body || {};
  if (!String(b.company_name || "").trim()) return res.status(400).json({ detail: "Company name required" });

  const segRes = resolveSegment(
    db,
    { business_segment_id: b.business_segment_id, business_segment: b.business_segment },
    { allowInactive: false }
  );
  if (!segRes.ok) return res.status(400).json({ detail: segRes.error });

  const fy = b.financial_year || getDefaultFyCode();
  const nowIso = new Date().toISOString();
  const lead = {
    id: nextId(),
    lead_no: nextSeq("LEAD", fy),
    financial_year: fy,
    stage: b.stage || "NEW",
    owner_id: b.owner_id ? Number(b.owner_id) : req.ctx.user.id,
    created_by: req.ctx.user.id,
    created_at: nowIso,
    updated_at: nowIso,
    ...b,
    company_name: String(b.company_name).trim(),
    contact_person: b.contact_person || "",
    designation: b.designation || "",
    phone: b.phone || "",
    email: b.email || "",
    city: b.city || "",
    state: b.state || "",
    industry: String(b.industry || "").trim(),
    business_segment_id: segRes.segment.id,
    business_segment: segRes.segment.name,
    lead_source: b.lead_source || "",
    expected_closure_date: b.expected_closure_date || null,
    expected_value: Number(b.expected_value || 0),
    order_type: normalizeOrderType(b.order_type),
    notes: b.notes || "",
  };
  db.leads.unshift(lead);
  addAudit(
    req.ctx.user,
    "crm",
    "CREATE_LEAD",
    lead.lead_no,
    null,
    null,
    {
      company: lead.company_name,
      business_segment: lead.business_segment,
      industry: lead.industry,
      order_type: lead.order_type,
    },
    null,
    req.ctx.ip
  );
  saveNow();
  const cfg = getEffectiveEmailConfig();
  const owner = db.users.find((u) => u.id === Number(lead.owner_id));
  const notifyTo = [owner?.email, ...(cfg.alert_recipients || [])].filter(Boolean);
  if (notifyTo.length) {
    queueErpEmailAsync({
      eventKey: "ENQUIRY_CREATED",
      category: "ENQUIRY",
      toEmail: notifyTo,
      entityRef: lead.lead_no,
      vars: {
        ref_no: lead.lead_no,
        customer_name: lead.company_name,
        project_name: lead.industry || lead.business_segment || "New Lead",
        business_segment: lead.business_segment || "",
        expected_value: fmtINR(lead.expected_value || 0),
        owner_name: owner?.full_name || req.ctx.user.full_name || "",
      },
    });
  }
  res.json(lead);
});

router.put("/crm/leads/:id", authRequired, requirePerm("crm", "edit"), (req, res) => {
  const l = db.leads.find((x) => x.id === Number(req.params.id));
  if (!l) return res.status(404).json({ detail: "Lead not found" });
  const b = req.body || {};
  const prevSeg = { business_segment_id: l.business_segment_id || null, business_segment: l.business_segment || null };

  let segPatch = {};
  if (Object.prototype.hasOwnProperty.call(b, "business_segment") || Object.prototype.hasOwnProperty.call(b, "business_segment_id")) {
    const segRes = resolveSegment(
      db,
      { business_segment_id: b.business_segment_id, business_segment: b.business_segment },
      { allowInactive: false }
    );
    if (!segRes.ok) return res.status(400).json({ detail: segRes.error });
    segPatch = { business_segment_id: segRes.segment.id, business_segment: segRes.segment.name };
  }

  Object.assign(l, b, segPatch, {
    ...(Object.prototype.hasOwnProperty.call(b, "order_type") ? { order_type: normalizeOrderType(b.order_type) } : {}),
    ...(Object.prototype.hasOwnProperty.call(b, "industry") ? { industry: String(b.industry || "").trim() } : {}),
    updated_at: new Date().toISOString(),
  });
  if (segPatch.business_segment && segPatch.business_segment !== prevSeg.business_segment) {
    addAudit(
      req.ctx.user,
      "crm",
      "CHANGE_BUSINESS_SEGMENT",
      l.lead_no,
      null,
      prevSeg,
      { business_segment_id: l.business_segment_id, business_segment: l.business_segment },
      b.segment_change_reason || null,
      req.ctx.ip
    );
  }
  saveNow();
  res.json(l);
});

router.post("/crm/leads/:id/convert", authRequired, requirePerm("crm", "create"), (req, res) => {
  const l = db.leads.find((x) => x.id === Number(req.params.id));
  if (!l) return res.status(404).json({ detail: "Lead not found" });
  const b = req.body || {};

  // Require valid active segment on lead or conversion override — never silently default
  const segInput = (b.business_segment_id || b.business_segment)
    ? { business_segment_id: b.business_segment_id, business_segment: b.business_segment }
    : { business_segment_id: l.business_segment_id, business_segment: l.business_segment };
  const segRes = resolveSegment(db, segInput, { allowInactive: false });
  if (!segRes.ok) {
    return res.status(400).json({ detail: `Cannot convert lead without valid active Business Segment: ${segRes.error}` });
  }

  let revType = null;
  if (b.revenue_type !== undefined && b.revenue_type !== "") {
    const rt = validateRevenueType(b.revenue_type);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revType = rt.value;
  } else {
    revType = deriveRevenueTypeFromOrderType(b.order_type || l.order_type);
  }

  let custId = b.customer_id ? Number(b.customer_id) : null;
  const industryVal = String(b.industry !== undefined ? b.industry : (l.industry || "")).trim();
  if (!custId) {
    const c = {
      id: nextId(),
      customer_code: nextSeq("CUSTOMER", getDefaultFyCode()),
      name: l.company_name,
      industry: industryVal || "",
      city: l.city || "",
      state: l.state || "",
      country: "India",
      contact_person: l.contact_person || "",
      contact_designation: l.designation || "",
      contact_email: l.email || "",
      contact_phone: l.phone || "",
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    db.customers.push(c);
    custId = c.id;
  }
  const cust = custById(custId);
  const enqFy = l.financial_year || getDefaultFyCode();
  const nowIso = new Date().toISOString();
  const enq = {
    id: nextId(),
    enquiry_no: nextSeq("ENQUIRY", enqFy),
    financial_year: enqFy,
    enquiry_date: nowIso.slice(0, 10),
    customer_id: custId,
    lead_id: l.id,
    lead_no: l.lead_no,
    business_segment_id: segRes.segment.id,
    business_segment: segRes.segment.name,
    industry: industryVal || cust?.industry || "",
    revenue_type: revType,
    project_name: b.project_name || `${l.company_name} Requirement`,
    project_location: b.project_location || [l.city, l.state].filter(Boolean).join(", "),
    order_type: normalizeOrderType(b.order_type || l.order_type),
    expected_value: Number(b.expected_value ?? l.expected_value ?? 0),
    expected_closure_date: b.expected_closure_date || l.expected_closure_date || null,
    priority: b.priority || "NORMAL",
    stage: "QUALIFIED",
    owner_id: l.owner_id || req.ctx.user.id,
    scope: b.scope || l.notes || "",
    remarks: b.remarks || "",
    items: [],
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.enquiries.unshift(enq);
  l.stage = "CONVERTED";
  l.converted_enquiry_id = enq.id;
  l.updated_at = nowIso;
  addAudit(
    req.ctx.user,
    "crm",
    "CONVERT_LEAD",
    enq.enquiry_no,
    null,
    { lead_no: l.lead_no, business_segment: l.business_segment },
    { enquiry_no: enq.enquiry_no, business_segment: enq.business_segment, industry: enq.industry, revenue_type: enq.revenue_type },
    b.remarks || null,
    req.ctx.ip
  );
  saveNow();
  res.json({ lead: l, enquiry: enq, enquiry_no: enq.enquiry_no, customer_id: custId });
});

// --- Enquiries ---
router.get("/crm/enquiries", authRequired, requirePerm("crm", "view"), (req, res) => {
  ensureBusinessSegmentsInitialized(db);
  const q = String(req.query.q || "").trim().toLowerCase();
  const stage = req.query.stage;
  const orderType = String(req.query.order_type || "").trim().toLowerCase();
  const segFilter = String(req.query.business_segment || "").trim().toLowerCase();
  const segIdFilter = req.query.business_segment_id ? Number(req.query.business_segment_id) : null;
  const industryFilter = String(req.query.industry || "").trim().toLowerCase();
  const revTypeFilter = String(req.query.revenue_type || "").trim().toLowerCase();
  let rows = db.enquiries.map((e) => {
    const cust = custById(e.customer_id);
    return {
      ...e,
      customer_name: cust?.name || "",
      industry: e.industry || cust?.industry || "",
      owner: userBrief(e.owner_id),
    };
  });
  const pipeline = pipelineCounts(rows, "stage");
  if (stage) rows = rows.filter((e) => e.stage === stage);
  if (orderType) rows = rows.filter((e) => String(e.order_type || "").toLowerCase() === orderType);
  if (segIdFilter) rows = rows.filter((e) => Number(e.business_segment_id) === segIdFilter);
  if (segFilter) rows = rows.filter((e) => String(e.business_segment || "").toLowerCase() === segFilter);
  if (industryFilter) rows = rows.filter((e) => String(e.industry || "").toLowerCase() === industryFilter);
  if (revTypeFilter) rows = rows.filter((e) => String(e.revenue_type || "").toLowerCase() === revTypeFilter);
  if (q) {
    rows = rows.filter((e) =>
      [e.enquiry_no, e.project_name, e.customer_name, e.rfq_reference, e.order_type, e.business_segment, e.industry, e.revenue_type]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  res.json({ items: rows, pipeline });
});

router.post("/crm/enquiries", authRequired, requirePerm("crm", "create"), (req, res) => {
  const b = req.body || {};
  const linkedLead = b.lead_id ? db.leads.find((x) => x.id === Number(b.lead_id)) : null;
  const segInput = (b.business_segment_id || b.business_segment)
    ? { business_segment_id: b.business_segment_id, business_segment: b.business_segment }
    : linkedLead
    ? { business_segment_id: linkedLead.business_segment_id, business_segment: linkedLead.business_segment }
    : {};
  const segRes = resolveSegment(db, segInput, { allowInactive: false });
  if (!segRes.ok) return res.status(400).json({ detail: segRes.error });

  let revType = null;
  if (b.revenue_type !== undefined && b.revenue_type !== "") {
    const rt = validateRevenueType(b.revenue_type);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revType = rt.value;
  } else {
    revType = deriveRevenueTypeFromOrderType(b.order_type || linkedLead?.order_type);
  }

  const cust = b.customer_id ? custById(b.customer_id) : null;
  const industry = String(b.industry !== undefined ? b.industry : (linkedLead?.industry || cust?.industry || "")).trim();
  const fy = b.financial_year || getDefaultFyCode();
  const nowIso = new Date().toISOString();
  const enq = {
    id: nextId(),
    enquiry_no: nextSeq("ENQUIRY", fy),
    financial_year: fy,
    enquiry_date: b.enquiry_date || nowIso.slice(0, 10),
    stage: b.stage || "DRAFT",
    owner_id: b.owner_id ? Number(b.owner_id) : req.ctx.user.id,
    created_at: nowIso,
    updated_at: nowIso,
    ...b,
    business_segment_id: segRes.segment.id,
    business_segment: segRes.segment.name,
    industry,
    revenue_type: revType,
    order_type: normalizeOrderType(b.order_type || linkedLead?.order_type),
    items: normalizeEnquiryItems(b.items),
  };
  db.enquiries.unshift(enq);
  addAudit(
    req.ctx.user,
    "crm",
    "CREATE_ENQUIRY",
    enq.enquiry_no,
    null,
    null,
    { project: enq.project_name, business_segment: enq.business_segment, industry: enq.industry, revenue_type: enq.revenue_type, order_type: enq.order_type },
    null,
    req.ctx.ip
  );
  saveNow();
  const cfg = getEffectiveEmailConfig();
  const owner = db.users.find((u) => u.id === Number(enq.owner_id));
  const notifyTo = [owner?.email, ...(cfg.alert_recipients || [])].filter(Boolean);
  if (notifyTo.length) {
    queueErpEmailAsync({
      eventKey: "ENQUIRY_CREATED",
      category: "ENQUIRY",
      toEmail: notifyTo,
      entityRef: enq.enquiry_no,
      vars: {
        ref_no: enq.enquiry_no,
        customer_name: cust?.name || enq.customer_name || "",
        project_name: enq.project_name || "",
        business_segment: enq.business_segment || "",
        expected_value: fmtINR(enq.expected_value || 0),
        owner_name: owner?.full_name || req.ctx.user.full_name || "",
      },
    });
  }
  res.json(enq);
});

router.get("/crm/enquiries/:id", authRequired, requirePerm("crm", "view"), (req, res) => {
  const e = db.enquiries.find((x) => x.id === Number(req.params.id));
  if (!e) return res.status(404).json({ detail: "Enquiry not found" });
  const items = (e.items || []).map((it, idx) => {
    const qty = Number(it.quantity || 0);
    const conv = Number(it.converted_quantity || 0);
    return {
      ...it,
      id: it.id != null ? Number(it.id) : idx + 1,
      line_no: it.line_no != null ? Number(it.line_no) : idx + 1,
      quantity: qty,
      converted_quantity: conv,
      remaining_quantity: Math.max(0, qty - conv),
    };
  });
  const cust = custById(e.customer_id);
  res.json({ ...e, items, industry: e.industry || cust?.industry || "", customer_name: cust?.name || "", customer: cust });
});

router.put("/crm/enquiries/:id", authRequired, requirePerm("crm", "edit"), (req, res) => {
  const e = db.enquiries.find((x) => x.id === Number(req.params.id));
  if (!e) return res.status(404).json({ detail: "Enquiry not found" });
  const b = req.body || {};
  const prevSeg = { business_segment_id: e.business_segment_id || null, business_segment: e.business_segment || null };

  let segPatch = {};
  if (Object.prototype.hasOwnProperty.call(b, "business_segment") || Object.prototype.hasOwnProperty.call(b, "business_segment_id")) {
    const segRes = resolveSegment(
      db,
      { business_segment_id: b.business_segment_id, business_segment: b.business_segment },
      { allowInactive: false }
    );
    if (!segRes.ok) return res.status(400).json({ detail: segRes.error });
    segPatch = { business_segment_id: segRes.segment.id, business_segment: segRes.segment.name };
  }

  let revPatch = {};
  if (Object.prototype.hasOwnProperty.call(b, "revenue_type")) {
    const rt = validateRevenueType(b.revenue_type);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revPatch = { revenue_type: rt.value };
  }

  Object.assign(e, b, segPatch, revPatch, {
    ...(Object.prototype.hasOwnProperty.call(b, "order_type") ? { order_type: normalizeOrderType(b.order_type) } : {}),
    ...(Object.prototype.hasOwnProperty.call(b, "industry") ? { industry: String(b.industry || "").trim() } : {}),
    ...(Array.isArray(b.items) ? { items: normalizeEnquiryItems(b.items) } : {}),
    updated_at: new Date().toISOString(),
  });
  if (segPatch.business_segment && segPatch.business_segment !== prevSeg.business_segment) {
    addAudit(
      req.ctx.user,
      "crm",
      "CHANGE_BUSINESS_SEGMENT",
      e.enquiry_no,
      null,
      prevSeg,
      { business_segment_id: e.business_segment_id, business_segment: e.business_segment },
      b.segment_change_reason || null,
      req.ctx.ip
    );
  }
  saveNow();
  res.json(e);
});

router.post("/crm/enquiries/:id/convert-to-order", authRequired, requirePerm("orders", "create"), (req, res) => {
  const e = db.enquiries.find((x) => x.id === Number(req.params.id));
  if (!e) return res.status(404).json({ detail: "Enquiry not found" });
  const b = req.body || {};
  const reqItems = Array.isArray(b.items) ? b.items : [];
  if (reqItems.length === 0) return res.status(400).json({ detail: "Select at least one line to convert" });

  const segInput = (b.business_segment_id || b.business_segment)
    ? { business_segment_id: b.business_segment_id, business_segment: b.business_segment }
    : { business_segment_id: e.business_segment_id, business_segment: e.business_segment };
  const segRes = resolveSegment(db, segInput, { allowInactive: false });
  if (!segRes.ok) {
    return res.status(400).json({ detail: `Cannot convert Enquiry without valid active Business Segment: ${segRes.error}` });
  }

  let revType = e.revenue_type || null;
  if (b.revenue_type !== undefined && b.revenue_type !== "") {
    const rt = validateRevenueType(b.revenue_type);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revType = rt.value;
  }

  const cust = custById(e.customer_id);
  const industryVal = String(b.industry !== undefined ? b.industry : (e.industry || cust?.industry || "")).trim();

  const orderItems = [];
  for (let idx = 0; idx < reqItems.length; idx += 1) {
    const pick = reqItems[idx];
    const srcIdx = (e.items || []).findIndex(
      (x, i) => Number(x.id != null ? x.id : i + 1) === Number(pick.enquiry_item_id)
    );
    const src = srcIdx >= 0 ? e.items[srcIdx] : null;
    if (!src) return res.status(400).json({ detail: `Enquiry line #${pick.enquiry_item_id} not found` });
    if (src.id == null) src.id = nextId();
    if (src.line_no == null) src.line_no = srcIdx + 1;
    const qty = Number(pick.quantity || 0);
    const rem = Math.max(0, Number(src.quantity || 0) - Number(src.converted_quantity || 0));
    if (!(qty > 0) || qty > rem + 1e-6) {
      return res.status(400).json({ detail: `Line ${src.line_no || idx + 1}: requested ${qty}, only ${rem} remaining` });
    }
    const unitPrice = Number(pick.unit_price || 0);
    src.converted_quantity = Number(src.converted_quantity || 0) + qty;
    orderItems.push({
      id: nextId(),
      line_no: orderItems.length + 1,
      description: src.description || "",
      panel_type: src.panel_type || "OTHER",
      quantity: qty,
      unit: src.unit || "Nos",
      unit_price: unitPrice,
      amount: qty * unitPrice,
      hsn_code: src.hsn_code || "853710",
    });
  }

  const orderValue = orderItems.reduce((s, it) => s + it.amount, 0);
  const nowIso = new Date().toISOString();
  const fy = b.financial_year || e.financial_year || getDefaultFyCode();
  const orderNo = nextSeq("SALES_ORDER", fy);
  const bType = b.business_type && ["LOCAL", "EXPORT"].includes(String(b.business_type).toUpperCase()) ? String(b.business_type).toUpperCase() : null;
  let countryVal = b.country ? String(b.country).trim() : null;
  if (bType === "LOCAL") countryVal = "India";
  else if (countryVal && COUNTRY_SET.has(countryVal.toLowerCase())) {
    countryVal = COUNTRIES.find((c) => c.toLowerCase() === countryVal.toLowerCase()) || countryVal;
  }
  const allowedTypes = getOrderTypes(db);
  const rawOrderType = b.order_type || e.order_type;
  const oType = rawOrderType && allowedTypes.includes(String(rawOrderType).trim()) ? String(rawOrderType).trim() : normalizeOrderType(rawOrderType);
  const oCurr = b.order_currency && isValidCurrencyCode(b.order_currency) ? String(b.order_currency).trim().toUpperCase() : "INR";
  const exRate = oCurr === "INR" ? 1 : (Number(b.exchange_rate) > 0 ? Number(b.exchange_rate) : 1);
  const fin = calcOrderFinancials({
    basic_value: orderValue,
    tax_amount: 0,
    freight_charges: 0,
    other_charges: 0,
    discount_amount: 0,
    order_currency: oCurr,
    exchange_rate: exRate,
  });
  const finalRevType = revType || deriveRevenueTypeFromOrderType(oType || allowedTypes[0] || "Manufacturing");
  const order = {
    id: nextId(),
    order_no: orderNo,
    financial_year: fy,
    order_date: nowIso.slice(0, 10),
    customer_id: e.customer_id,
    enquiry_id: e.id,
    project_code: nextSeq("PROJECT", fy),
    project_name: e.project_name || `Order from ${e.enquiry_no}`,
    project_location: e.project_location || "",
    business_segment_id: segRes.segment.id,
    business_segment: segRes.segment.name,
    industry: industryVal,
    revenue_type: finalRevType,
    business_type: bType || "LOCAL",
    country: countryVal || ((bType || "LOCAL") === "LOCAL" ? "India" : null),
    order_type: oType || allowedTypes[0] || "Manufacturing",
    assigned_department: oType === "Trading" ? "STR" : oType === "AMC" ? "SRV" : "ENG",
    workflow_type: classifyWorkflowType({ order_type: oType || allowedTypes[0] || "Manufacturing" }),
    workflow_stage: "ORDER_DRAFT",
    current_department: "SAL",
    next_department: oType === "Trading" ? "STR" : oType === "AMC" ? "SRV" : "ENG",
    sales_owner_id: e.owner_id || req.ctx.user.id,
    sales_person_id: e.owner_id || req.ctx.user.id,
    order_currency: fin.order_currency,
    currency: fin.order_currency,
    basic_value: fin.basic_value,
    tax_amount: 0,
    freight_charges: 0,
    other_charges: 0,
    discount_amount: 0,
    total_order_value: fin.total_order_value,
    exchange_rate: fin.exchange_rate,
    inr_equivalent_value: fin.inr_equivalent_value,
    customer_po_no: b.customer_po_no || "",
    customer_po_date: b.customer_po_date || null,
    order_value: fin.total_order_value,
    gst_percent: 18,
    delivery_date: b.delivery_date || null,
    priority: b.priority || e.priority || "NORMAL",
    remarks: b.remarks || "",
    status: "DRAFT",
    departments: ["SAL", "ENG", "PUR", "ACC", ...(oType === "Trading" ? ["STR", "DSP"] : []), ...(oType === "AMC" ? ["SRV"] : [])],
    items: orderItems,
    milestones: [],
    status_history: [{ from: null, to: "DRAFT", at: nowIso, by: userBrief(req.ctx.user.id), remarks: `Converted from ${e.enquiry_no}` }],
    workflow_history: [{
      id: nextId(),
      action: "CREATE_DRAFT",
      from_stage: null,
      to_stage: "ORDER_DRAFT",
      from_department: "SAL",
      to_department: "SAL",
      at: nowIso,
      by: userBrief(req.ctx.user.id),
      remarks: `Converted from ${e.enquiry_no}`,
    }],
    created_by: req.ctx.user.id,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.orders.unshift(order);
  ensureOrderQrToken(order);
  db.workOrderLines = db.workOrderLines || [];
  for (const it of order.items) {
    db.workOrderLines.push({
      id: it.id,
      order_id: order.id,
      order_item_id: it.id,
      boq_id: null,
      drawing_id: null,
      status: "DRAFT",
      revision: 0,
      engineering_remarks: "",
      management_remarks: "",
      updated_at: nowIso,
    });
  }
  e.stage = "WON";
  e.updated_at = nowIso;
  addAudit(req.ctx.user, "orders", "CONVERT_ENQUIRY", order.order_no, order.order_no, { enquiry_no: e.enquiry_no, business_segment: e.business_segment }, { order_value: orderValue, business_segment: order.business_segment, industry: order.industry, revenue_type: order.revenue_type }, b.remarks || null, req.ctx.ip);
  saveNow();
  res.json({ order_id: order.id, order_no: order.order_no });
});

router.get("/crm/target-tracker", authRequired, (req, res) => {
  res.json(computeFixedTargetTracker(db, req.ctx));
});
router.get("/crm/cost-drift", authRequired, (_req, res) => res.json({ at_risk_count: 0, threshold_pct: 15, at_risk: [], items: [] }));
router.get("/crm/quick-close", authRequired, (_req, res) => res.json({ gap: 0, quotation: null, items: [] }));
router.get("/crm/export-pdf", authRequired, async (_req, res) => {
  const buf = await generateStandardDocPdf(db.settings, {
    title: "CRM PIPELINE REPORT",
    docNo: "CRM-PIPELINE",
    date: new Date().toISOString().slice(0, 10),
    columns: ["Enquiry #", "Customer", "Project", "Stage", "Est. Value"],
    colWidths: [90, 140, 145, 70, 70],
    rows: db.enquiries.map((e) => [e.enquiry_no, custById(e.customer_id)?.name || "", e.project_name, e.stage, fmtINR(e.expected_value)]),
  });
  res.setHeader("Content-Type", "application/pdf");
  res.send(buf);
});

// --- Quotations ---
function computeQuoteTotals(b) {
  const items = (b.items || []).map((it, idx) => {
    const qty = Number(it.quantity || 0);
    const up = Number(it.unit_price || 0);
    return { ...it, id: it.id || nextId(), line_no: idx + 1, quantity: qty, unit_price: up, amount: qty * up };
  });
  const costing = (b.costing || b.costing_lines || []).map((c, idx) => {
    const qty = Number(c.quantity || 0);
    const uc = Number(c.unit_cost || 0);
    return { ...c, id: c.id || nextId(), line_no: idx + 1, quantity: qty, unit_cost: uc, amount: qty * uc };
  });
  const listPrice = items.reduce((s, it) => s + it.amount, 0);
  const discPct = Number(b.discount_percent || 0);
  const discountAmount = (listPrice * discPct) / 100;
  const netPrice = listPrice - discountAmount + Number(b.freight_amount || 0);
  const taxAmount = (netPrice * Number(b.gst_percent ?? 18)) / 100;
  const baseCost = costing.reduce((s, c) => s + c.amount, 0);
  return { items, costing, baseCost, listPrice, discountAmount, netPrice, taxAmount, grandTotal: netPrice + taxAmount };
}

function quoteDetail(q, ctx) {
  const discPct = Number(q.discount_percent || 0);
  return {
    ...q,
    customer_name: custById(q.customer_id)?.name || "",
    customer: custById(q.customer_id),
    required_approval: q.required_approval || (discPct > 10 ? "MD" : "Sales Head"),
    approvals: q.approvals || [],
    costing: q.costing_lines || q.costing || [],
    can: {
      pdf: ctx.can("quotations", "view"),
      edit: ctx.can("quotations", "edit") && ["DRAFT", "REJECTED"].includes(q.status),
      submit: ctx.can("quotations", "submit") && q.status === "DRAFT",
      approve: ctx.can("quotations", "approve") && q.status === "SUBMITTED",
      reject: ctx.can("quotations", "reject") && q.status === "SUBMITTED",
      mark_sent: ctx.can("quotations", "send_customer") && q.status === "APPROVED",
      mark_won: ctx.can("quotations", "edit") && ["APPROVED", "SENT"].includes(q.status),
      mark_lost: ctx.can("quotations", "edit") && ["APPROVED", "SENT"].includes(q.status),
      revise: ctx.can("quotations", "create") && !["DRAFT"].includes(q.status),
      send: ctx.can("quotations", "send_customer") && q.status === "APPROVED",
      convert: ctx.can("orders", "create") && ["APPROVED", "SENT", "WON"].includes(q.status),
      convert_order: ctx.can("orders", "create") && ["APPROVED", "SENT", "WON"].includes(q.status),
    },
  };
}

router.get("/quotations/email-status", authRequired, (_req, res) => {
  const cfg = getEffectiveEmailConfig();
  res.json({
    available: cfg.ready,
    configured: cfg.ready,
    provider: cfg.active_transport === "microsoft_graph" ? "Microsoft 365 Graph" : cfg.active_transport === "smtp" ? "SMTP STARTTLS" : "Not configured",
    active_transport: cfg.active_transport,
    sender: cfg.graph.sender_email || cfg.smtp.from,
  });
});

router.get("/quotations", authRequired, requirePerm("quotations", "view"), (req, res) => {
  ensureBusinessSegmentsInitialized(db);
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status;
  const segFilter = String(req.query.business_segment || "").trim().toLowerCase();
  const revFilter = String(req.query.revenue_type || "").trim().toLowerCase();
  let rows = db.quotations.map((qt) => {
    const cust = custById(qt.customer_id);
    return {
      ...qt,
      customer_name: cust?.name || "",
      industry: qt.industry || cust?.industry || "",
      required_approval: qt.required_approval || (Number(qt.discount_percent || 0) > 10 ? "MD" : "Sales Head"),
    };
  });
  const pipeline = pipelineCounts(rows, "status");
  const totalPipeline = rows.filter((x) => !["LOST", "REJECTED"].includes(x.status)).reduce((s, x) => s + Number(x.grand_total || 0), 0);
  if (status) rows = rows.filter((x) => x.status === status);
  if (segFilter) rows = rows.filter((x) => String(x.business_segment || "").toLowerCase() === segFilter);
  if (revFilter) rows = rows.filter((x) => String(x.revenue_type || "").toLowerCase() === revFilter);
  if (q) {
    rows = rows.filter((x) =>
      [x.quotation_no, x.project_name, x.customer_name, x.business_segment, x.industry, x.revenue_type]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  res.json({ items: rows, pipeline, total_pipeline: totalPipeline });
});

router.post("/quotations", authRequired, requirePerm("quotations", "create"), (req, res) => {
  const b = req.body || {};
  const linkedEnq = b.enquiry_id ? db.enquiries.find((x) => x.id === Number(b.enquiry_id)) : null;
  const segInput = (b.business_segment_id || b.business_segment)
    ? { business_segment_id: b.business_segment_id, business_segment: b.business_segment }
    : linkedEnq
    ? { business_segment_id: linkedEnq.business_segment_id, business_segment: linkedEnq.business_segment }
    : {};
  const segRes = resolveSegment(db, segInput, { allowInactive: false });
  if (!segRes.ok) return res.status(400).json({ detail: segRes.error });

  let revType = null;
  const rawRev = b.revenue_type !== undefined && b.revenue_type !== "" ? b.revenue_type : linkedEnq?.revenue_type;
  if (rawRev) {
    const rt = validateRevenueType(rawRev);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revType = rt.value;
  } else {
    revType = deriveRevenueTypeFromOrderType(b.order_type || linkedEnq?.order_type);
  }

  const customerId = Number(b.customer_id || linkedEnq?.customer_id || 0);
  const cust = custById(customerId);
  const industry = String(b.industry !== undefined ? b.industry : (linkedEnq?.industry || cust?.industry || "")).trim();
  const t = computeQuoteTotals(b);
  const fy = b.financial_year || linkedEnq?.financial_year || getDefaultFyCode();
  const baseNo = nextSeq("QUOTATION", fy).replace(/\/$/, "");
  const qt = {
    ...b,
    id: nextId(),
    quotation_no: `${baseNo}/R0`,
    base_no: baseNo,
    revision: 0,
    financial_year: fy,
    quotation_date: b.quotation_date || new Date().toISOString().slice(0, 10),
    customer_id: customerId,
    enquiry_id: b.enquiry_id ? Number(b.enquiry_id) : null,
    project_name: b.project_name || linkedEnq?.project_name || "",
    project_location: b.project_location || linkedEnq?.project_location || "",
    business_segment_id: segRes.segment.id,
    business_segment: segRes.segment.name,
    industry,
    revenue_type: revType,
    order_type: normalizeOrderType(b.order_type || linkedEnq?.order_type),
    status: "DRAFT",
    outcome: "PENDING",
    items: t.items,
    costing_lines: t.costing,
    base_cost: t.baseCost,
    list_price: t.listPrice,
    discount_amount: t.discountAmount,
    net_price: t.netPrice,
    tax_amount: t.taxAmount,
    grand_total: t.grandTotal,
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.quotations.unshift(qt);
  if (linkedEnq && linkedEnq.business_segment && linkedEnq.business_segment !== qt.business_segment) {
    addAudit(
      req.ctx.user,
      "quotations",
      "CHANGE_BUSINESS_SEGMENT",
      qt.quotation_no,
      null,
      { enquiry_no: linkedEnq.enquiry_no, business_segment: linkedEnq.business_segment },
      { business_segment_id: qt.business_segment_id, business_segment: qt.business_segment },
      b.segment_change_reason || "Changed from linked enquiry segment at quotation creation",
      req.ctx.ip
    );
  }
  addAudit(req.ctx.user, "quotations", "CREATE", qt.quotation_no, null, null, { grand_total: qt.grand_total, business_segment: qt.business_segment, revenue_type: qt.revenue_type }, null, req.ctx.ip);
  saveNow();
  res.json(quoteDetail(qt, req.ctx));
});

router.get("/quotations/:id", authRequired, requirePerm("quotations", "view"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  res.json(quoteDetail(q, req.ctx));
});

router.put("/quotations/:id", authRequired, requirePerm("quotations", "edit"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  const b = req.body || {};
  const prevSeg = { business_segment_id: q.business_segment_id || null, business_segment: q.business_segment || null };

  let segPatch = {};
  if (Object.prototype.hasOwnProperty.call(b, "business_segment") || Object.prototype.hasOwnProperty.call(b, "business_segment_id")) {
    const segRes = resolveSegment(
      db,
      { business_segment_id: b.business_segment_id, business_segment: b.business_segment },
      { allowInactive: false }
    );
    if (!segRes.ok) return res.status(400).json({ detail: segRes.error });
    segPatch = { business_segment_id: segRes.segment.id, business_segment: segRes.segment.name };
  }

  let revPatch = {};
  if (Object.prototype.hasOwnProperty.call(b, "revenue_type")) {
    const rt = validateRevenueType(b.revenue_type);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revPatch = { revenue_type: rt.value };
  }

  const t = computeQuoteTotals({ ...q, ...b });
  Object.assign(q, b, segPatch, revPatch, {
    ...(Object.prototype.hasOwnProperty.call(b, "industry") ? { industry: String(b.industry || "").trim() } : {}),
    items: t.items,
    costing_lines: t.costing,
    base_cost: t.baseCost,
    list_price: t.listPrice,
    discount_amount: t.discountAmount,
    net_price: t.netPrice,
    tax_amount: t.taxAmount,
    grand_total: t.grandTotal,
    updated_at: new Date().toISOString(),
  });
  if (segPatch.business_segment && segPatch.business_segment !== prevSeg.business_segment) {
    addAudit(
      req.ctx.user,
      "quotations",
      "CHANGE_BUSINESS_SEGMENT",
      q.quotation_no,
      null,
      prevSeg,
      { business_segment_id: q.business_segment_id, business_segment: q.business_segment },
      b.segment_change_reason || null,
      req.ctx.ip
    );
  }
  saveNow();
  res.json(quoteDetail(q, req.ctx));
});

router.post("/quotations/:id/submit", authRequired, requirePerm("quotations", "submit"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  q.status = "SUBMITTED";
  q.approvals = q.approvals || [];
  q.approvals.push({ action: "SUBMITTED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(quoteDetail(q, req.ctx));
});

router.post("/quotations/:id/approve", authRequired, requirePerm("quotations", "approve"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  q.status = "APPROVED";
  q.approvals = q.approvals || [];
  q.approvals.push({ action: "APPROVED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(quoteDetail(q, req.ctx));
});

router.post("/quotations/:id/reject", authRequired, requirePerm("quotations", "reject"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  q.status = "REJECTED";
  q.approvals = q.approvals || [];
  q.approvals.push({ action: "REJECTED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(quoteDetail(q, req.ctx));
});

router.post("/quotations/:id/mark-sent", authRequired, requirePerm("quotations", "send_customer"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  q.status = "SENT";
  q.approvals = q.approvals || [];
  q.approvals.push({ action: "MARKED_SENT", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(quoteDetail(q, req.ctx));
});

router.post("/quotations/:id/send-email", authRequired, requirePerm("quotations", "send_customer"), async (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  const toEmail = String(req.body?.to_email || "").trim();
  if (!toEmail.includes("@")) return res.status(400).json({ detail: "Valid recipient email is required" });
  const ccList = String(req.body?.cc_emails || "")
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.includes("@"));
  const cust = custById(q.customer_id);
  const mailRecord = await sendErpEmail({
    eventKey: "QUOTATION_SENT",
    category: "QUOTATION",
    toEmail,
    ccEmails: ccList,
    subject: req.body?.subject ? String(req.body.subject).trim() : "",
    body: req.body?.message ? String(req.body.message).trim() : "",
    entityRef: q.quotation_no,
    vars: {
      quotation_no: q.quotation_no,
      customer_name: cust?.name || "Valued Customer",
      project_name: q.project_name || "",
      grand_total: fmtINR(q.grand_total || 0),
      valid_until: q.valid_until || "30 days from date of quotation",
      sender_name: req.ctx.user.full_name || "Sales Team",
    },
  });
  const emailId = mailRecord?.id ? String(mailRecord.id) : crypto.randomUUID();
  q.approvals = q.approvals || [];
  q.approvals.push({
    action: "EMAILED_CUSTOMER",
    by: userBrief(req.ctx.user.id),
    at: new Date().toISOString(),
    remarks: `To ${toEmail} (${mailRecord?.status || "LOGGED"})`,
  });
  if (q.status === "APPROVED") q.status = "SENT";
  addAudit(
    req.ctx.user,
    "quotations",
    "EMAIL_CUSTOMER",
    q.quotation_no,
    null,
    null,
    { to_email: toEmail, email_id: emailId, delivery_status: mailRecord?.status || "LOGGED", provider: mailRecord?.provider_used || "logged" },
    req.body?.cc_remarks || null,
    req.ctx.ip
  );
  saveNow();
  res.json({
    ok: true,
    email_id: emailId,
    status: mailRecord?.status || "LOGGED",
    provider_used: mailRecord?.provider_used || "logged",
    error: mailRecord?.last_error || null,
  });
});

router.post("/quotations/:id/outcome", authRequired, requirePerm("quotations", "edit"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  q.outcome = req.body?.outcome || "WON";
  q.status = q.outcome;
  q.approvals = q.approvals || [];
  q.approvals.push({ action: `MARKED_${q.outcome}`, by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(quoteDetail(q, req.ctx));
});

router.post("/quotations/:id/revise", authRequired, requirePerm("quotations", "create"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  q.status = "REVISED";
  const nextRev = Number(q.revision || 0) + 1;
  const copy = {
    ...q,
    id: nextId(),
    revision: nextRev,
    quotation_no: `${q.base_no}/R${nextRev}`,
    status: "DRAFT",
    approvals: [{ action: "REVISED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || `Revised from R${q.revision || 0}` }],
    created_at: new Date().toISOString(),
  };
  db.quotations.unshift(copy);
  saveNow();
  res.json(quoteDetail(copy, req.ctx));
});

router.post("/quotations/:id/convert-to-order", authRequired, requirePerm("orders", "create"), (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  const b = req.body || {};

  const linkedEnq = q.enquiry_id ? db.enquiries.find((x) => x.id === Number(q.enquiry_id)) : null;
  const segInput = (b.business_segment_id || b.business_segment)
    ? { business_segment_id: b.business_segment_id, business_segment: b.business_segment }
    : (q.business_segment_id || q.business_segment)
    ? { business_segment_id: q.business_segment_id, business_segment: q.business_segment }
    : linkedEnq
    ? { business_segment_id: linkedEnq.business_segment_id, business_segment: linkedEnq.business_segment }
    : {};
  const segRes = resolveSegment(db, segInput, { allowInactive: false });
  if (!segRes.ok) {
    return res.status(400).json({ detail: `Cannot convert Quotation without valid active Business Segment: ${segRes.error}` });
  }

  let revType = q.revenue_type || linkedEnq?.revenue_type || null;
  if (b.revenue_type !== undefined && b.revenue_type !== "") {
    const rt = validateRevenueType(b.revenue_type);
    if (!rt.ok) return res.status(400).json({ detail: rt.error });
    revType = rt.value;
  }

  const cust = custById(q.customer_id);
  const industryVal = String(b.industry !== undefined ? b.industry : (q.industry || linkedEnq?.industry || cust?.industry || "")).trim();

  const nowIso = new Date().toISOString();
  const fy = b.financial_year || q.financial_year || getDefaultFyCode();
  const orderNo = nextSeq("SALES_ORDER", fy);
  const depts = Array.isArray(b.department_codes) ? Array.from(new Set(["SAL", ...b.department_codes])) : ["SAL", "ENG", "PUR", "ACC"];
  const orderItems = (q.items || []).map((it, idx) => ({ ...it, id: nextId(), line_no: idx + 1 }));
  const bType = b.business_type && ["LOCAL", "EXPORT"].includes(String(b.business_type).toUpperCase()) ? String(b.business_type).toUpperCase() : null;
  let countryVal = b.country ? String(b.country).trim() : null;
  if (bType === "LOCAL") countryVal = "India";
  else if (countryVal && COUNTRY_SET.has(countryVal.toLowerCase())) {
    countryVal = COUNTRIES.find((c) => c.toLowerCase() === countryVal.toLowerCase()) || countryVal;
  }
  const allowedTypes = getOrderTypes(db);
  const rawQOrderType = b.order_type || q.order_type || linkedEnq?.order_type;
  const oType = rawQOrderType && allowedTypes.includes(String(rawQOrderType).trim()) ? String(rawQOrderType).trim() : normalizeOrderType(rawQOrderType);
  const oCurr = b.order_currency && isValidCurrencyCode(b.order_currency) ? String(b.order_currency).trim().toUpperCase() : "INR";
  const exRate = oCurr === "INR" ? 1 : (Number(b.exchange_rate) > 0 ? Number(b.exchange_rate) : 1);
  const fin = calcOrderFinancials({
    basic_value: Number(q.net_price || q.grand_total || 0),
    tax_amount: 0,
    freight_charges: 0,
    other_charges: 0,
    discount_amount: 0,
    order_currency: oCurr,
    exchange_rate: exRate,
  });
  const finalRevType = revType || deriveRevenueTypeFromOrderType(oType || allowedTypes[0] || "Manufacturing");
  const order = {
    id: nextId(),
    order_no: orderNo,
    financial_year: fy,
    order_date: b.order_date || nowIso.slice(0, 10),
    customer_id: q.customer_id,
    enquiry_id: q.enquiry_id || null,
    quotation_id: q.id,
    project_code: nextSeq("PROJECT", fy),
    project_name: q.project_name,
    project_location: q.project_location || "",
    business_segment_id: segRes.segment.id,
    business_segment: segRes.segment.name,
    industry: industryVal,
    revenue_type: finalRevType,
    business_type: bType || "LOCAL",
    country: countryVal || ((bType || "LOCAL") === "LOCAL" ? "India" : null),
    order_type: oType || allowedTypes[0] || "Manufacturing",
    assigned_department: oType === "Trading" ? "STR" : oType === "AMC" ? "SRV" : "ENG",
    workflow_type: classifyWorkflowType({ order_type: oType || allowedTypes[0] || "Manufacturing" }),
    workflow_stage: "ORDER_DRAFT",
    current_department: "SAL",
    next_department: oType === "Trading" ? "STR" : oType === "AMC" ? "SRV" : "ENG",
    sales_owner_id: q.created_by || req.ctx.user.id,
    sales_person_id: q.created_by || req.ctx.user.id,
    order_currency: fin.order_currency,
    currency: fin.order_currency,
    basic_value: fin.basic_value,
    tax_amount: 0,
    freight_charges: 0,
    other_charges: 0,
    discount_amount: 0,
    total_order_value: fin.total_order_value,
    exchange_rate: fin.exchange_rate,
    inr_equivalent_value: fin.inr_equivalent_value,
    customer_po_no: b.customer_po_no || "",
    customer_po_date: b.customer_po_date || null,
    order_value: fin.total_order_value,
    gst_percent: q.gst_percent ?? 18,
    delivery_date: b.delivery_date || null,
    priority: b.priority || "NORMAL",
    payment_terms: q.payment_terms || "",
    delivery_terms: q.delivery_terms || "",
    warranty_terms: q.warranty_terms || "",
    status: "DRAFT",
    departments: depts,
    items: orderItems,
    milestones: [],
    status_history: [{ from: null, to: "DRAFT", at: nowIso, by: userBrief(req.ctx.user.id), remarks: `Converted from ${q.quotation_no}` }],
    created_by: req.ctx.user.id,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.orders.unshift(order);
  ensureOrderQrToken(order);

  db.workOrderLines = db.workOrderLines || [];
  for (const it of orderItems) {
    db.workOrderLines.push({
      id: it.id,
      order_id: order.id,
      order_item_id: it.id,
      boq_id: null,
      drawing_id: null,
      status: "DRAFT",
      revision: 0,
      engineering_remarks: "",
      management_remarks: "",
      updated_at: nowIso,
    });
  }

  const boqBase = nextSeq("BOQ", fy);
  const boq = {
    id: nextId(),
    boq_no: `${boqBase}/R0`,
    base_no: boqBase,
    revision: 0,
    financial_year: fy,
    boq_date: nowIso.slice(0, 10),
    title: `${order.project_name} — Initial BOQ`,
    customer_id: order.customer_id,
    quotation_id: q.id,
    order_id: order.id,
    project_name: order.project_name,
    status: "DRAFT",
    created_by: req.ctx.user.id,
    items: orderItems.map((it, idx) => ({
      id: nextId(),
      line_no: idx + 1,
      item_code: "",
      description: it.description,
      make: "",
      model: "",
      specification: "",
      quantity: Number(it.quantity || 1),
      unit: it.unit || "Nos",
      remarks: "",
    })),
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.boqs.unshift(boq);

  const bomNo = nextSeq("BOM", fy);
  const bom = {
    id: nextId(),
    bom_no: `${bomNo}/R0`,
    base_no: bomNo,
    revision: 0,
    title: `${order.project_name} — Assembly BOM`,
    order_id: order.id,
    boq_id: boq.id,
    status: "DRAFT",
    components: [],
    items: [],
    created_by: req.ctx.user.id,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.boms.unshift(bom);

  q.status = "WON";
  q.outcome = "WON";
  q.order_id = order.id;
  addAudit(req.ctx.user, "orders", "CONVERT_QUOTATION", order.order_no, order.order_no, { quotation_no: q.quotation_no }, { boq_no: boq.boq_no, bom_no: bom.bom_no }, null, req.ctx.ip);
  saveNow();
  res.json({ order_id: order.id, order_no: order.order_no, boq_id: boq.id, boq_no: boq.boq_no, bom_id: bom.id, bom_no: bom.bom_no });
});

router.get("/quotations/:id/pdf", authRequired, requirePerm("quotations", "view"), async (req, res) => {
  const q = db.quotations.find((x) => x.id === Number(req.params.id));
  if (!q) return res.status(404).json({ detail: "Quotation not found" });
  const cust = custById(q.customer_id);
  const buf = await generateStandardDocPdf(db.settings, {
    title: "TECHNICAL & COMMERCIAL QUOTATION",
    docNo: q.quotation_no,
    date: q.quotation_date,
    metaPairs: [
      ["Customer", cust?.name],
      ["Valid Until", q.valid_until],
      ["Project", q.project_name],
      ["Location", q.project_location],
    ],
    columns: ["#", "Description", "Qty", "Rate", "Amount"],
    colWidths: [30, 265, 60, 80, 80],
    rows: (q.items || []).map((it, i) => [i + 1, it.description, `${it.quantity} ${it.unit}`, fmtINR(it.unit_price), fmtINR(it.amount)]),
    totalsPairs: [
      ["Subtotal", fmtINR(q.list_price), false],
      [`Discount (${q.discount_percent || 0}%)`, fmtINR(q.discount_amount), false],
      [`GST (${q.gst_percent ?? 18}%)`, fmtINR(q.tax_amount), false],
      ["Grand Total", fmtINR(q.grand_total), true],
    ],
    notes: [q.payment_terms, q.delivery_terms, q.warranty_terms, q.exclusions].filter(Boolean).join("\n"),
  });
  res.setHeader("Content-Type", "application/pdf");
  res.send(buf);
});

// --- BOQs ---
router.get("/boq", authRequired, requirePerm("boq", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status;
  let rows = db.boqs.map((b) => ({
    ...b,
    customer_name: custById(b.customer_id)?.name || "",
    item_count: (b.items || []).length,
  }));
  const pipeline = pipelineCounts(rows, "status");
  if (status) {
    const allowed = String(status).split(",").map((s) => s.trim());
    rows = rows.filter((b) => allowed.includes(b.status));
  }
  if (q) rows = rows.filter((b) => [b.boq_no, b.title, b.project_name, b.customer_name].some((v) => String(v || "").toLowerCase().includes(q)));
  res.json({ items: rows, pipeline });
});

router.post("/boq", authRequired, requirePerm("boq", "create"), (req, res) => {
  const b = req.body || {};
  const fy = b.financial_year || getDefaultFyCode();
  const baseNo = nextSeq("BOQ", fy);
  const boq = {
    ...b,
    id: nextId(),
    boq_no: `${baseNo}/R0`,
    base_no: baseNo,
    revision: 0,
    financial_year: fy,
    boq_date: b.boq_date || new Date().toISOString().slice(0, 10),
    status: "DRAFT",
    created_by: req.ctx.user.id,
    items: (b.items || []).map((it, idx) => ({ id: nextId(), line_no: idx + 1, ...it })),
    created_at: new Date().toISOString(),
  };
  db.boqs.unshift(boq);
  saveNow();
  res.json(boq);
});

function computeBoqMaterialPlan(b) {
  const openPOs = (db.purchaseOrders || []).filter((p) => !p.deleted_at && !["CANCELLED", "CLOSED"].includes(p.status));
  const plan = (b.items || []).map((it, idx) => {
    const codeKey = String(it.item_code || it.model || "").trim().toLowerCase();
    const descKey = String(it.description || "").trim().toLowerCase();
    const inv = (db.inventoryItems || []).find(
      (i) =>
        !i.deleted_at &&
        ((codeKey && ((i.part_no && i.part_no.toLowerCase() === codeKey) || (i.item_code && i.item_code.toLowerCase() === codeKey))) ||
          (descKey && String(i.name || "").toLowerCase().includes(descKey.slice(0, 12))))
    );
    const inStock = inv ? Number(inv.current_stock || 0) : 0;
    const otherReserved = inv
      ? (db.projectReservations || [])
          .filter((r) => !r.deleted_at && r.boq_id !== b.id && r.inventory_item_id === inv.id)
          .reduce((s, r) => s + Number(r.reserved_qty || 0), 0)
      : 0;
    const freeStock = Math.max(0, inStock - otherReserved);
    const onOrder = inv
      ? openPOs.reduce((sum, po) => {
          const matches = (po.items || []).filter((pi) => pi.item_id === inv.id || (pi.description && pi.description === it.description));
          return sum + matches.reduce((s, pi) => s + Math.max(0, Number(pi.quantity || 0) - Number(pi.received_quantity || 0)), 0);
        }, 0)
      : 0;
    const reqQty = Number(it.quantity || 0);
    const netShortage = Math.max(0, reqQty - freeStock);
    return {
      ...it,
      boq_item_id: it.id || idx + 1,
      line_no: it.line_no || idx + 1,
      item_code: it.item_code || inv?.part_no || inv?.item_code || "",
      inventory_match: Boolean(inv),
      inventory_item_id: inv?.id || null,
      inventory_code: inv?.item_code || null,
      rack_number: inv?.rack_number || "",
      slot_number: inv?.slot_number || "",
      required_qty: reqQty,
      in_stock: inStock,
      free_stock: freeStock,
      on_order: onOrder,
      net_shortage: netShortage,
      shortfall: netShortage,
    };
  });
  const totals = {
    lines: plan.length,
    short_lines: plan.filter((p) => p.net_shortage > 0).length,
    unmatched: plan.filter((p) => !p.inventory_match).length,
    total_shortage_qty: plan.reduce((s, p) => s + p.net_shortage, 0),
  };
  return { plan, totals };
}

function parseBoqWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheetName =
    wb.SheetNames.find((s) => s.trim().toLowerCase() === "summarized parts list") ||
    wb.SheetNames.find((s) => s.toLowerCase().includes("parts")) ||
    wb.SheetNames[0];
  if (!sheetName) return { sheet: "", rows: [], blank_rows: 0, errors: [{ row: 1, msg: "No worksheet found in workbook" }] };
  const sheet = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
  let headerIdx = -1;
  let colMap = { partNo: -1, desc: -1, make: -1, qty: -1, unit: -1 };
  for (let i = 0; i < Math.min(rawRows.length, 25); i += 1) {
    const cells = rawRows[i].map((c) => String(c || "").trim().toLowerCase());
    const dIdx = cells.findIndex((c) => c.includes("description") || c === "item" || c === "particulars");
    const qIdx = cells.findIndex((c) => c === "qty" || c.includes("quantity"));
    if (dIdx !== -1 && qIdx !== -1) {
      headerIdx = i;
      colMap = {
        partNo: cells.findIndex((c) => c.includes("part") || c.includes("code") || c.includes("model")),
        desc: dIdx,
        make: cells.findIndex((c) => c.includes("make") || c.includes("brand") || c.includes("mfr")),
        qty: qIdx,
        unit: cells.findIndex((c) => c === "unit" || c === "uom"),
      };
      break;
    }
  }
  if (headerIdx === -1) {
    headerIdx = 0;
    colMap = { partNo: 0, desc: 1, make: 2, qty: 3, unit: 4 };
  }
  const rows = [];
  const errors = [];
  let blankRows = 0;
  for (let i = headerIdx + 1; i < rawRows.length; i += 1) {
    const r = rawRows[i];
    const nonEmpty = r.some((c) => String(c || "").trim() !== "");
    if (!nonEmpty) {
      blankRows += 1;
      continue;
    }
    const partNo = colMap.partNo >= 0 ? String(r[colMap.partNo] || "").trim() : "";
    const description = colMap.desc >= 0 ? String(r[colMap.desc] || "").trim() : "";
    const make = colMap.make >= 0 ? String(r[colMap.make] || "").trim() : "";
    const qtyRaw = colMap.qty >= 0 ? r[colMap.qty] : 0;
    const qty = Number(qtyRaw);
    const unit = colMap.unit >= 0 && String(r[colMap.unit] || "").trim() ? String(r[colMap.unit]).trim() : "Nos";
    if (!description) {
      errors.push({ row: i + 1, msg: "Missing description" });
      continue;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      errors.push({ row: i + 1, msg: `Invalid quantity "${qtyRaw}"` });
      continue;
    }
    const pLower = partNo.toLowerCase();
    const inv = pLower
      ? (db.inventoryItems || []).find(
          (x) => !x.deleted_at && ((x.part_no && x.part_no.toLowerCase() === pLower) || (x.item_code && x.item_code.toLowerCase() === pLower))
        )
      : null;
    rows.push({
      row: i + 1,
      part_no: partNo,
      item_code: partNo,
      description,
      make,
      quantity: qty,
      unit,
      inventory_match: Boolean(inv),
      inventory_item_id: inv?.id || null,
    });
  }
  return { sheet: sheetName, rows, blank_rows: blankRows, errors };
}

router.post("/boq/parse-xlsx", authRequired, requirePerm("boq", "create"), upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ detail: "Excel file is required" });
  try {
    res.json(parseBoqWorkbook(req.file.buffer));
  } catch (err) {
    res.status(400).json({ detail: `Could not parse Excel workbook: ${err.message}` });
  }
});

router.post("/boq/import-xlsx", authRequired, requirePerm("boq", "create"), upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ detail: "Excel file is required" });
  const parsed = parseBoqWorkbook(req.file.buffer);
  if (parsed.rows.length === 0) return res.status(400).json({ detail: "No valid rows found in workbook" });
  const b = req.body || {};
  const fy = b.financial_year || getDefaultFyCode();
  const baseNo = nextSeq("BOQ", fy);
  const nowIso = new Date().toISOString();
  const boq = {
    id: nextId(),
    boq_no: `${baseNo}/R0`,
    base_no: baseNo,
    revision: 0,
    financial_year: fy,
    boq_date: nowIso.slice(0, 10),
    title: String(b.title || req.file.originalname.replace(/\.[^.]+$/, "")).trim(),
    project_name: b.project_name || "",
    customer_id: b.customer_id ? Number(b.customer_id) : null,
    order_id: b.order_id ? Number(b.order_id) : null,
    status: "DRAFT",
    created_by: req.ctx.user.id,
    approvals: [{ action: "IMPORTED_XLSX", by: userBrief(req.ctx.user.id), at: nowIso, remarks: `${parsed.rows.length} rows from ${parsed.sheet}` }],
    items: parsed.rows.map((r, idx) => ({
      id: nextId(),
      line_no: idx + 1,
      item_code: r.part_no || r.item_code || "",
      description: r.description,
      make: r.make || "",
      model: r.part_no || "",
      specification: "",
      quantity: r.quantity,
      unit: r.unit || "Nos",
      remarks: "",
    })),
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.boqs.unshift(boq);
  addAudit(req.ctx.user, "boq", "IMPORT_XLSX", boq.boq_no, null, null, { rows: boq.items.length }, null, req.ctx.ip);
  saveNow();
  res.json({ ...boq, rows_imported: boq.items.length });
});

router.get("/boq/:id", authRequired, requirePerm("boq", "view"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  res.json({
    ...b,
    customer_name: custById(b.customer_id)?.name || "",
    approvals: b.approvals || [],
    can: {
      pdf: req.ctx.can("boq", "view"),
      edit: req.ctx.can("boq", "edit") && ["DRAFT", "REJECTED"].includes(b.status),
      submit: req.ctx.can("boq", "submit") && b.status === "DRAFT",
      approve: req.ctx.can("boq", "approve") && b.status === "SUBMITTED",
      reject: req.ctx.can("boq", "reject") && b.status === "SUBMITTED",
      revise: req.ctx.can("boq", "create") && b.status !== "DRAFT",
    },
  });
});

router.put("/boq/:id", authRequired, requirePerm("boq", "edit"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  Object.assign(b, req.body || {}, {
    items: (req.body?.items || b.items || []).map((it, idx) => ({ id: it.id || nextId(), line_no: idx + 1, ...it })),
    updated_at: new Date().toISOString(),
  });
  saveNow();
  res.json(b);
});

router.post("/boq/:id/submit", authRequired, requirePerm("boq", "submit"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  b.status = "SUBMITTED";
  b.approvals = b.approvals || [];
  b.approvals.push({ action: "SUBMITTED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(b);
});

router.post("/boq/:id/approve", authRequired, requirePerm("boq", "approve"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  b.status = "APPROVED";
  b.approved_by = req.ctx.user.id;
  b.approvals = b.approvals || [];
  b.approvals.push({ action: "APPROVED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(b);
});

router.post("/boq/:id/reject", authRequired, requirePerm("boq", "reject"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  b.status = "REJECTED";
  b.approvals = b.approvals || [];
  b.approvals.push({ action: "REJECTED", by: userBrief(req.ctx.user.id), at: new Date().toISOString(), remarks: req.body?.remarks || "" });
  saveNow();
  res.json(b);
});

router.post("/boq/:id/revise", authRequired, requirePerm("boq", "create"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  b.status = "REVISED";
  const nextRev = Number(b.revision || 0) + 1;
  const baseNo = b.base_no || String(b.boq_no || "").replace(/\/R\d+$/, "");
  const nowIso = new Date().toISOString();
  const copy = {
    ...b,
    id: nextId(),
    base_no: baseNo,
    revision: nextRev,
    boq_no: `${baseNo}/R${nextRev}`,
    status: "DRAFT",
    items: (b.items || []).map((it, idx) => ({ ...it, id: nextId(), line_no: idx + 1 })),
    approvals: [{ action: "REVISED", by: userBrief(req.ctx.user.id), at: nowIso, remarks: req.body?.remarks || `Revision R${nextRev}` }],
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.boqs.unshift(copy);
  saveNow();
  res.json(copy);
});

router.get("/boq/:id/pdf", authRequired, requirePerm("boq", "view"), async (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  const cust = custById(b.customer_id);
  const ord = db.orders.find((o) => o.id === b.order_id);
  const buf = await generateStandardDocPdf(db.settings, {
    title: "BILL OF QUANTITIES (BOQ)",
    docNo: b.boq_no,
    date: b.boq_date,
    metaPairs: [
      ["Title", b.title],
      ["Status", b.status],
      ["Customer", cust?.name || "-"],
      ["Order", ord?.order_no || b.project_name || "-"],
    ],
    columns: ["#", "Part / Code", "Description", "Make / Model", "Qty"],
    colWidths: [28, 95, 222, 105, 65],
    rows: (b.items || []).map((it, i) => [
      it.line_no || i + 1,
      it.item_code || "-",
      it.description || "",
      [it.make, it.model].filter(Boolean).join(" / ") || "-",
      `${it.quantity || 0} ${it.unit || "Nos"}`,
    ]),
    notes: b.notes || "",
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${String(b.boq_no || "boq").replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

router.get("/boq/:id/material-plan", authRequired, (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  const { plan, totals } = computeBoqMaterialPlan(b);
  res.json({ boq_id: b.id, boq_no: b.boq_no, status: b.status, totals, plan, lines: plan });
});

router.post("/boq/:id/generate-pr", authRequired, requirePerm("purchase_orders", "create"), (req, res) => {
  const b = db.boqs.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "BOQ not found" });
  const { plan } = computeBoqMaterialPlan(b);
  const shortRows = plan.filter((p) => p.net_shortage > 0);
  if (shortRows.length === 0) return res.status(400).json({ detail: "No material shortages found on this BOQ" });
  const pr = {
    id: nextId(),
    pr_no: nextSeq("PR", b.financial_year || getDefaultFyCode()),
    order_id: b.order_id || null,
    boq_id: b.id,
    project_name: b.project_name || b.title,
    requested_by: req.ctx.user.id,
    status: "DRAFT",
    needed_by: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    remarks: req.body?.remarks || `Generated from BOQ ${b.boq_no}`,
    items: shortRows.map((p, idx) => ({
      id: nextId(),
      line_no: idx + 1,
      item_id: p.inventory_item_id || null,
      item_code: p.item_code || "",
      description: p.description,
      make: p.make || "",
      quantity: p.net_shortage,
      unit: p.unit || "Nos",
    })),
    created_at: new Date().toISOString(),
  };
  db.purchaseRequisitions.unshift(pr);
  addAudit(req.ctx.user, "purchase_orders", "GENERATE_PR_FROM_BOQ", pr.pr_no, null, null, { boq_no: b.boq_no, lines: shortRows.length }, null, req.ctx.ip);
  saveNow();
  res.json({ pr_id: pr.id, pr_no: pr.pr_no, short_lines: shortRows.length });
});

// --- Drawings & Drawing Pack ---
const PACK_TYPES = [
  { code: "GA", label: "GA / IGA" },
  { code: "SLD", label: "SLD / System Configuration" },
  { code: "BOM", label: "BOM" },
  { code: "FAT", label: "FAT" },
  { code: "CONTROL_DESK", label: "Control Desk" },
];

function buildOrderPack(o, ctx) {
  const dwgs = db.drawings.filter((d) => !d.deleted_at && d.order_id === o.id);
  const waivers = (db.drawingWaivers || []).filter((w) => w.order_id === o.id);
  const signoffs = (db.fatSignoffs || []).filter((s) => !s.deleted_at && s.order_id === o.id);

  const items = PACK_TYPES.map((t) => {
    const matching = dwgs.filter((d) => d.drawing_type === t.code).map((d) => ({
      id: d.id,
      drawing_no: d.drawing_no,
      title: d.title,
      status: d.status,
      fat_signed: signoffs.some((s) => s.drawing_id === d.id && s.status === "SIGNED"),
    }));
    const waiver = waivers.find((w) => w.drawing_type === t.code);
    let state = "MISSING";
    if (waiver) state = "NOT_NEEDED";
    else if (matching.some((d) => ["INTERNAL_APPROVED", "CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS", "APPROVED"].includes(d.status))) state = "APPROVED";
    else if (matching.length > 0) state = "IN_REVIEW";
    return {
      drawing_type: t.code,
      label: t.label,
      state,
      drawings: matching,
      waiver: waiver ? { reason: waiver.reason, by: userBrief(waiver.by) } : null,
    };
  });

  const done = items.filter((it) => it.state === "APPROVED" || it.state === "NOT_NEEDED").length;
  const fatReady = dwgs.filter(
    (d) => d.drawing_type === "FAT" && ["INTERNAL_APPROVED", "SENT_TO_CUSTOMER", "CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS"].includes(d.status)
  );
  const fatFromQa = (db.qaReports || []).some((r) => r.order_id === o.id && (r.report_type === "FAT" || r.inspection_type === "FAT") && r.status === "APPROVED");
  let fatState = "NONE";
  if (signoffs.some((s) => s.status === "SIGNED") || fatFromQa) fatState = "SIGNED";
  else if (signoffs.some((s) => s.status === "PENDING")) fatState = "PENDING";

  return {
    order_id: o.id,
    order_no: o.order_no,
    project_name: o.project_name || "",
    customer_name: custById(o.customer_id)?.name || "",
    items,
    done,
    total: PACK_TYPES.length,
    complete: done === PACK_TYPES.length,
    fat_signoff: fatState,
    fat: {
      state: fatState,
      signoffs: signoffs.map((s) => ({ ...s, has_scan: Boolean(s.scan_rel_path) })),
    },
    fat_ready_drawings: fatReady.map((d) => ({ id: d.id, drawing_no: d.drawing_no, title: d.title, status: d.status })),
    can: {
      waive: ctx.can("drawings", "approve") || ctx.can("drawings", "edit"),
      prepare_fat: ctx.can("drawings", "create") || ctx.can("drawings", "edit"),
      sign_fat: ctx.can("drawings", "record_decision") || ctx.can("drawings", "approve"),
    },
  };
}

router.get("/drawings/order-line-items/:orderId", authRequired, (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.orderId));
  res.json({ items: o ? o.items || [] : [] });
});

router.get("/drawings", authRequired, requirePerm("drawings", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status;
  const dtype = req.query.dtype;
  let rows = db.drawings.map((d) => {
    const ord = db.orders.find((o) => o.id === d.order_id);
    const oi = d.order_item_id && ord ? (ord.items || []).find((x) => x.id === Number(d.order_item_id)) : null;
    return {
      ...d,
      order_no: ord?.order_no || "",
      customer_name: custById(d.customer_id || ord?.customer_id)?.name || "",
      order_item: oi ? { id: oi.id, line_no: oi.line_no, description: oi.description } : null,
      revision_label: `R${d.revision || 0}`,
    };
  });
  const pipeline = pipelineCounts(rows, "status");
  if (status) rows = rows.filter((d) => d.status === status);
  if (dtype) rows = rows.filter((d) => d.drawing_type === dtype);
  if (q) rows = rows.filter((d) => [d.drawing_no, d.base_no, d.title, d.project_name, d.order_no].some((v) => String(v || "").toLowerCase().includes(q)));
  res.json({ items: rows, pipeline });
});

router.post("/drawings", authRequired, requirePerm("drawings", "create"), upload.single("file"), (req, res) => {
  const b = req.body || {};
  const dwgNo = nextSeq("DRAWING", b.financial_year || getDefaultFyCode());
  const nowIso = new Date().toISOString();
  const saved = req.file ? saveUploadBuffer("drawings", req.file.originalname, req.file.buffer) : null;
  const d = {
    id: nextId(),
    drawing_no: dwgNo,
    base_no: dwgNo,
    revision: 0,
    title: b.title || "Untitled Drawing",
    drawing_type: b.drawing_type || "GA",
    order_id: b.order_id ? Number(b.order_id) : null,
    order_item_id: b.order_item_id ? Number(b.order_item_id) : null,
    customer_id: b.customer_id ? Number(b.customer_id) : null,
    boq_id: b.boq_id ? Number(b.boq_id) : null,
    project_name: b.project_name || "",
    description: b.description || "",
    status: "DRAFT",
    customer_decision: "PENDING",
    customer_remarks: "",
    filename: saved?.originalFilename || null,
    mime_type: req.file?.mimetype || "application/pdf",
    file_size: saved?.fileSize || 0,
    sha256: saved?.sha256 || null,
    rel_path: saved?.relPath || null,
    history: [{ action: "UPLOADED", by: userBrief(req.ctx.user.id), at: nowIso, remarks: "Initial R0 upload" }],
    created_by: req.ctx.user.id,
    updated_at: nowIso,
  };
  db.drawings.unshift(d);
  saveNow();
  res.json(d);
});

function canViewOrDownloadDrawing(ctx) {
  return (
    ctx.isAdmin() ||
    ctx.can("drawings", "view") ||
    ctx.can("drawings", "download") ||
    ctx.can("production", "view") ||
    ctx.dept?.code === "PRD" ||
    ctx.dept?.code === "QAC" ||
    ctx.dept?.code === "STR"
  );
}

router.get("/drawings/:id", authRequired, (req, res) => {
  if (!canViewOrDownloadDrawing(req.ctx)) return res.status(403).json({ detail: "Permission denied" });
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const o = db.orders.find((x) => x.id === d.order_id);
  res.json({
    ...d,
    order_no: o?.order_no || "",
    customer_name: custById(d.customer_id || o?.customer_id)?.name || "",
    original_filename: d.filename || null,
    file_size: d.file_size || 0,
    sha256_hash: d.sha256 || null,
    history: d.history || [],
    can: {
      download: canViewOrDownloadDrawing(req.ctx),
      submit: req.ctx.can("drawings", "submit") && d.status === "DRAFT",
      approve: req.ctx.can("drawings", "approve") && d.status === "SUBMITTED",
      reject: req.ctx.can("drawings", "reject") && d.status === "SUBMITTED",
      send_customer: req.ctx.can("drawings", "send_customer") && d.status === "INTERNAL_APPROVED",
      record_decision: req.ctx.can("drawings", "record_decision") && d.status === "SENT_TO_CUSTOMER",
      revise: req.ctx.can("drawings", "create") && d.status !== "DRAFT",
    },
  });
});

function inferDrawingMimeType(filename, fallbackMime) {
  const mime = String(fallbackMime || "").toLowerCase();
  if (mime && mime !== "application/octet-stream") return mime;
  const ext = String(filename || "").split(".").pop().toLowerCase();
  const map = {
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    txt: "text/plain; charset=utf-8",
    csv: "text/csv; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

function serveDrawingFile(req, res) {
  if (!canViewOrDownloadDrawing(req.ctx)) return res.status(403).json({ detail: "Permission denied" });
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const abs = readStoredFile(d.rel_path);
  const fname = d.filename || `${d.drawing_no}.pdf`;
  const inline = String(req.query.inline || "").toLowerCase();
  if (abs) {
    if (inline === "1" || inline === "true") {
      res.setHeader("Content-Type", inferDrawingMimeType(fname, d.mime_type));
      res.setHeader("Content-Disposition", `inline; filename="${String(fname).replace(/"/g, "")}"`);
      return res.sendFile(abs);
    }
    return res.download(abs, fname);
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.send(`Drawing ${d.drawing_no} (${d.title})`);
}

router.get("/drawings/:id/file", authRequired, serveDrawingFile);
router.get("/drawings/:id/download", authRequired, serveDrawingFile);

router.post("/drawings/:id/submit", authRequired, requirePerm("drawings", "submit"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const nowIso = new Date().toISOString();
  d.status = "SUBMITTED";
  d.updated_at = nowIso;
  d.history = d.history || [];
  d.history.push({ action: "SUBMITTED", by: userBrief(req.ctx.user.id), at: nowIso, remarks: req.body?.remarks || "" });
  saveNow();
  res.json(d);
});

router.post("/drawings/:id/approve", authRequired, requirePerm("drawings", "approve"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const nowIso = new Date().toISOString();
  d.status = "INTERNAL_APPROVED";
  d.updated_at = nowIso;
  d.history = d.history || [];
  d.history.push({ action: "INTERNAL_APPROVED", by: userBrief(req.ctx.user.id), at: nowIso, remarks: req.body?.remarks || "" });
  saveNow();
  res.json({
    ...d,
    workflow_transition: {
      advanced: false,
      reason: "AWAITING_CLIENT_APPROVAL",
      order: null,
    },
  });
});

router.post("/drawings/:id/reject", authRequired, requirePerm("drawings", "reject"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const nowIso = new Date().toISOString();
  d.status = "DRAFT";
  d.updated_at = nowIso;
  d.history = d.history || [];
  d.history.push({ action: "REJECTED", by: userBrief(req.ctx.user.id), at: nowIso, remarks: req.body?.remarks || "" });
  saveNow();
  res.json(d);
});

router.post("/drawings/:id/send-customer", authRequired, requirePerm("drawings", "send_customer"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const nowIso = new Date().toISOString();
  d.status = "SENT_TO_CUSTOMER";
  d.updated_at = nowIso;
  d.history = d.history || [];
  d.history.push({ action: "SENT_TO_CUSTOMER", by: userBrief(req.ctx.user.id), at: nowIso, remarks: req.body?.remarks || "" });
  saveNow();
  res.json(d);
});

router.post("/drawings/:id/record-decision", authRequired, requirePerm("drawings", "record_decision"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  const decision = String(req.body?.decision || "APPROVED").toUpperCase();
  const statusMap = {
    APPROVED: "CUSTOMER_APPROVED",
    APPROVED_WITH_COMMENTS: "APPROVED_WITH_COMMENTS",
    REJECTED: "CUSTOMER_REJECTED",
  };
  const nowIso = new Date().toISOString();
  d.customer_decision = decision;
  d.customer_remarks = req.body?.remarks || "";
  d.status = statusMap[decision] || "CUSTOMER_APPROVED";
  d.updated_at = nowIso;
  d.history = d.history || [];
  d.history.push({ action: `CUSTOMER_${decision}`, by: userBrief(req.ctx.user.id), at: nowIso, remarks: d.customer_remarks });
  let wfRes = null;
  if (d.order_id && ["APPROVED", "APPROVED_WITH_COMMENTS"].includes(decision)) {
    const ord = db.orders.find((o) => o.id === Number(d.order_id) && !o.deleted_at);
    if (ord) {
      const r = advanceManufacturingAfterDrawingApproval(ord, req.ctx, {
        drawing: d,
        approval_source: "DRAWING_CUSTOMER_APPROVED",
        remarks: d.customer_remarks || "",
      });
      wfRes = {
        advanced: Boolean(r?.advanced),
        reason: r?.reason || null,
        already_released: Boolean(r?.already_released),
        order: r?.order
          ? {
              id: r.order.id,
              order_no: r.order.order_no,
              workflow_stage: r.order.workflow_stage,
              current_department: r.order.current_department,
            }
          : null,
      };
    }
  }
  saveNow();
  res.json({ ...d, workflow_transition: wfRes });
});

router.post("/drawings/:id/revise", authRequired, requirePerm("drawings", "create"), upload.single("file"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  d.status = "REVISED";
  const nextRev = Number(d.revision || 0) + 1;
  const baseNo = d.base_no || String(d.drawing_no || "").replace(/\/R\d+$/, "");
  const nowIso = new Date().toISOString();
  const saved = req.file ? saveUploadBuffer("drawings", req.file.originalname, req.file.buffer) : null;
  const rev = {
    ...d,
    id: nextId(),
    base_no: baseNo,
    revision: nextRev,
    drawing_no: `${baseNo}/R${nextRev}`,
    status: "DRAFT",
    customer_decision: "PENDING",
    customer_remarks: "",
    filename: saved?.originalFilename || d.filename,
    mime_type: req.file?.mimetype || d.mime_type,
    file_size: saved?.fileSize ?? d.file_size,
    sha256: saved?.sha256 ?? d.sha256,
    rel_path: saved?.relPath ?? d.rel_path,
    history: [{ action: `REVISED_R${nextRev}`, by: userBrief(req.ctx.user.id), at: nowIso, remarks: req.body?.remarks || "" }],
    created_by: req.ctx.user.id,
    updated_at: nowIso,
  };
  db.drawings.unshift(rev);
  saveNow();
  res.json(rev);
});

router.get("/drawing-pack/orders", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const onlyIncomplete = String(req.query.only_incomplete || "").toLowerCase() === "true";
  let orders = db.orders
    .filter((o) => !o.deleted_at && classifyWorkflowType(o) !== "TRADING")
    .map((o) => ({ ...buildOrderPack(o, req.ctx), drawing_approved: Boolean(o.drawing_approved) }));
  if (q) orders = orders.filter((o) => `${o.order_no} ${o.project_name} ${o.customer_name}`.toLowerCase().includes(q));
  if (onlyIncomplete) orders = orders.filter((o) => !o.complete && !o.drawing_approved);
  res.json({ types: PACK_TYPES, orders });
});

router.get("/drawing-pack/orders/:orderId", authRequired, (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.orderId) && !x.deleted_at);
  if (!o) return res.status(404).json({ detail: "Order not found" });
  res.json(buildOrderPack(o, req.ctx));
});

router.post("/drawing-pack/orders/:orderId/waive", authRequired, requirePerm("drawings", "edit"), (req, res) => {
  const oid = Number(req.params.orderId);
  const code = String(req.body?.drawing_type || "").toUpperCase();
  const reason = String(req.body?.reason || "").trim();
  if (!reason) return res.status(400).json({ detail: "Waiver reason is required" });
  db.drawingWaivers = (db.drawingWaivers || []).filter((w) => !(w.order_id === oid && w.drawing_type === code));
  db.drawingWaivers.push({ id: nextId(), order_id: oid, drawing_type: code, reason, by: req.ctx.user.id, at: new Date().toISOString() });
  addAudit(req.ctx.user, "drawings", "WAIVE_PACK_ITEM", `${oid}:${code}`, null, null, { drawing_type: code, reason }, reason, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.delete("/drawing-pack/orders/:orderId/waive/:code", authRequired, requirePerm("drawings", "edit"), (req, res) => {
  const oid = Number(req.params.orderId);
  const code = String(req.params.code || "").toUpperCase();
  db.drawingWaivers = (db.drawingWaivers || []).filter((w) => !(w.order_id === oid && w.drawing_type === code));
  saveNow();
  res.json({ ok: true });
});

router.post("/drawing-pack/fat/from-drawing/:did", authRequired, requirePerm("drawings", "create"), (req, res) => {
  const d = db.drawings.find((x) => x.id === Number(req.params.did));
  if (!d) return res.status(404).json({ detail: "Drawing not found" });
  db.fatSignoffs = db.fatSignoffs || [];
  let existing = db.fatSignoffs.find((s) => !s.deleted_at && s.drawing_id === d.id);
  if (!existing) {
    existing = {
      id: nextId(),
      signoff_no: `FAT-SIGN-${String(db.fatSignoffs.length + 1).padStart(4, "0")}`,
      order_id: d.order_id,
      drawing_id: d.id,
      drawing_no: d.drawing_no,
      status: "PENDING",
      method: null,
      signed_by_name: "",
      signed_by_designation: "",
      signed_on: null,
      remarks: "",
      scan_rel_path: null,
      scan_filename: null,
      created_by: req.ctx.user.id,
      created_at: new Date().toISOString(),
    };
    db.fatSignoffs.unshift(existing);
    saveNow();
  }
  res.json({ ...existing, has_scan: Boolean(existing.scan_rel_path) });
});

router.get("/drawing-pack/fat/:sid/sheet", authRequired, async (req, res) => {
  const s = (db.fatSignoffs || []).find((x) => x.id === Number(req.params.sid) && !x.deleted_at);
  if (!s) return res.status(404).json({ detail: "FAT sign-off sheet not found" });
  const ord = db.orders.find((o) => o.id === s.order_id);
  const cust = ord ? custById(ord.customer_id) : null;
  const buf = await generateStandardDocPdf(db.settings, {
    title: "FACTORY ACCEPTANCE TEST (FAT) SIGN-OFF",
    docNo: s.signoff_no,
    date: s.signed_on || s.created_at?.slice(0, 10),
    metaPairs: [
      ["Order No", ord?.order_no || "-"],
      ["Customer", cust?.name || "-"],
      ["FAT Drawing", s.drawing_no],
      ["Status", s.status],
      ["Signed By", s.signed_by_name || "Pending customer signature"],
      ["Designation", s.signed_by_designation || "-"],
    ],
    columns: ["#", "Check Item", "Method", "Status", "Remarks"],
    colWidths: [28, 222, 95, 75, 95],
    rows: [[1, `FAT verification for drawing ${s.drawing_no}`, s.method || "PENDING", s.status, s.remarks || "-"]],
    notes: "Customer / Witness Signature: _________________________    Date: ____________",
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${s.signoff_no}.pdf"`);
  res.send(buf);
});

router.post("/drawing-pack/fat/:sid/sign-staff", authRequired, requirePerm("drawings", "record_decision"), (req, res) => {
  const s = (db.fatSignoffs || []).find((x) => x.id === Number(req.params.sid) && !x.deleted_at);
  if (!s) return res.status(404).json({ detail: "FAT sign-off sheet not found" });
  const b = req.body || {};
  if (!String(b.signed_by_name || "").trim()) return res.status(400).json({ detail: "Signed by name is required" });
  s.status = "SIGNED";
  s.method = "STAFF";
  s.signed_by_name = String(b.signed_by_name).trim();
  s.signed_by_designation = b.signed_by_designation || "";
  s.signed_on = b.signed_on || new Date().toISOString().slice(0, 10);
  s.remarks = b.remarks || "";
  saveNow();
  res.json({ ...s, has_scan: Boolean(s.scan_rel_path) });
});

router.post("/drawing-pack/fat/:sid/sign-scan", authRequired, requirePerm("drawings", "record_decision"), upload.single("file"), (req, res) => {
  const s = (db.fatSignoffs || []).find((x) => x.id === Number(req.params.sid) && !x.deleted_at);
  if (!s) return res.status(404).json({ detail: "FAT sign-off sheet not found" });
  if (!req.file) return res.status(400).json({ detail: "Signed copy file is required" });
  const b = req.body || {};
  const saved = saveUploadBuffer("qa", req.file.originalname, req.file.buffer);
  s.status = "SIGNED";
  s.method = "SCAN";
  s.signed_by_name = String(b.signed_by_name || "Customer").trim();
  s.signed_by_designation = b.signed_by_designation || "";
  s.signed_on = b.signed_on || new Date().toISOString().slice(0, 10);
  s.remarks = b.remarks || "";
  s.scan_rel_path = saved.relPath;
  s.scan_filename = saved.originalFilename;
  saveNow();
  res.json({ ...s, has_scan: true });
});

router.get("/drawing-pack/fat/:sid/scan", authRequired, (req, res) => {
  const s = (db.fatSignoffs || []).find((x) => x.id === Number(req.params.sid) && !x.deleted_at);
  if (!s || !s.scan_rel_path) return res.status(404).json({ detail: "Signed copy not found" });
  const abs = readStoredFile(s.scan_rel_path);
  if (!abs) return res.status(404).json({ detail: "Scan file missing on disk" });
  const fname = s.scan_filename || `${s.signoff_no}_scan.pdf`;
  const inline = String(req.query.inline || "").toLowerCase();
  if (inline === "1" || inline === "true") {
    res.setHeader("Content-Type", inferDrawingMimeType(fname, s.scan_mime_type));
    res.setHeader("Content-Disposition", `inline; filename="${String(fname).replace(/"/g, "")}"`);
    return res.sendFile(abs);
  }
  return res.download(abs, fname);
});

router.post("/drawing-pack/send-reminder-now", authRequired, requirePerm("drawings", "view"), (_req, res) => {
  const packs = db.orders.filter((o) => !o.deleted_at).map((o) => buildOrderPack(o, _req.ctx));
  const pending = packs.filter((p) => !p.complete);
  if (pending.length > 0) {
    db.notifications.unshift({
      id: nextId(),
      created_at: new Date().toISOString(),
      severity: "WARNING",
      module: "drawings",
      event: "DRAWING_PACK_REMINDER",
      title: `Drawing Pack Reminder (${pending.length} order(s) pending)`,
      body: `${pending.length} active order(s) have incomplete GA/SLD/BOM/FAT/Control Desk drawings.`,
      link_path: "/engineering/drawings?tab=pack",
      target_department: "ENG",
      is_read: false,
      read_at: null,
      actions: [],
    });
    saveNow();
  }
  res.json({
    orders_pending: pending.length,
    recipients: pending.length ? 1 : 0,
    sent: pending.length ? 1 : 0,
    mails_sent: 0,
    email_configured: Boolean(process.env.SMTP_HOST),
    mail_errors: [],
  });
});

router.get("/drawing-pack/snapshot.pdf", authRequired, async (req, res) => {
  const packs = db.orders.filter((o) => !o.deleted_at && classifyWorkflowType(o) !== "TRADING").map((o) => buildOrderPack(o, req.ctx));
  const buf = await generateStandardDocPdf(db.settings, {
    title: "DRAWING PACK SNAPSHOT",
    docNo: "DWG-PACK-STATUS",
    date: new Date().toISOString().slice(0, 10),
    columns: ["Order #", "Project", "Customer", "FAT", "Progress"],
    colWidths: [95, 165, 130, 65, 60],
    rows: packs.map((p) => [p.order_no, p.project_name || "-", p.customer_name || "-", p.fat_signoff, `${p.done}/${p.total}`]),
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", 'attachment; filename="drawing_pack_snapshot.pdf"');
  res.send(buf);
});

router.get("/drawing-pack/orders/:orderId/fat-status", authRequired, (req, res) => {
  const oid = Number(req.params.orderId);
  const signedSheet = (db.fatSignoffs || []).find((s) => !s.deleted_at && s.order_id === oid && s.status === "SIGNED");
  const fat = db.qaReports.find((r) => r.order_id === oid && (r.report_type === "FAT" || r.inspection_type === "FAT") && r.status === "APPROVED");
  res.json({
    signed: Boolean(signedSheet || fat),
    message: signedSheet
      ? `FAT ${signedSheet.signoff_no} signed off`
      : fat
      ? `FAT ${fat.report_no} signed off`
      : "No approved FAT report found for this order yet",
  });
});

// --- Targets ---
const FY_MONTHS = [
  { month: 4, short: "Apr", nextYear: false },
  { month: 5, short: "May", nextYear: false },
  { month: 6, short: "Jun", nextYear: false },
  { month: 7, short: "Jul", nextYear: false },
  { month: 8, short: "Aug", nextYear: false },
  { month: 9, short: "Sep", nextYear: false },
  { month: 10, short: "Oct", nextYear: false },
  { month: 11, short: "Nov", nextYear: false },
  { month: 12, short: "Dec", nextYear: false },
  { month: 1, short: "Jan", nextYear: true },
  { month: 2, short: "Feb", nextYear: true },
  { month: 3, short: "Mar", nextYear: true },
];

function buildTargetsPayload(fyCode) {
  const defaultFy = db.financialYears?.find((f) => f.is_default)?.code || "2026-27";
  const fy = String(fyCode || defaultFy);
  db.targetDefaults = db.targetDefaults || {};
  db.targetOverrides = db.targetOverrides || [];
  const startYear = Number((/^(\d{4})/.exec(fy) || [])[1] || 2026);
  const def = db.targetDefaults[fy] || { target_value: 0, updated_at: null };
  const defaultTarget = Number(def.target_value || 0);

  const months = FY_MONTHS.map((m) => {
    const ov = db.targetOverrides.find((x) => x.financial_year === fy && Number(x.month) === m.month);
    const yr = m.nextYear ? startYear + 1 : startYear;
    return {
      month: m.month,
      label: `${m.short} ${yr}`,
      target_value: ov ? Number(ov.target_value || 0) : defaultTarget,
      has_override: Boolean(ov),
    };
  });

  // Keep flat db.targets synced for /crm/target-tracker
  db.targets = months.map((m) => ({
    financial_year: fy,
    month: m.month,
    label: m.label,
    target_value: m.target_value,
    has_override: m.has_override,
  }));

  return {
    financial_year: fy,
    default_target: defaultTarget,
    default_updated_at: def.updated_at || null,
    months,
  };
}

router.get("/targets", authRequired, (req, res) => {
  res.json(buildTargetsPayload(req.query.financial_year));
});

router.put("/targets", authRequired, requirePerm("crm", "edit"), (req, res) => {
  if (!canManageSalesTargets(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Salespersons cannot edit sales targets." });
  }
  const defaultFy = db.financialYears?.find((f) => f.is_default)?.code || "2026-27";
  const fy = String(req.body?.financial_year || defaultFy);
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  const now = new Date().toISOString();
  db.targetDefaults = db.targetDefaults || {};
  db.targetOverrides = db.targetOverrides || [];

  for (const e of entries) {
    const m = Number(e.month);
    const val = Number(e.target_value || 0);
    if (m === 0) {
      db.targetDefaults[fy] = {
        target_value: Number.isFinite(val) ? val : 0,
        notes: e.notes || "",
        updated_at: now,
      };
    } else if (m >= 1 && m <= 12) {
      db.targetOverrides = db.targetOverrides.filter((x) => !(x.financial_year === fy && Number(x.month) === m));
      if (Number.isFinite(val) && e.target_value !== "" && e.target_value !== null && e.target_value !== undefined) {
        db.targetOverrides.push({
          financial_year: fy,
          month: m,
          target_value: val,
          notes: e.notes || "",
          updated_at: now,
        });
      }
    }
  }

  const payload = buildTargetsPayload(fy);
  saveNow();
  res.json(payload);
});

router.delete("/targets/:fy/:month", authRequired, requirePerm("crm", "edit"), (req, res) => {
  if (!canManageSalesTargets(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Salespersons cannot delete sales targets." });
  }
  const fy = String(req.params.fy || "2026-27");
  const m = Number(req.params.month);
  db.targetOverrides = (db.targetOverrides || []).filter((x) => !(x.financial_year === fy && Number(x.month) === m));
  const payload = buildTargetsPayload(fy);
  saveNow();
  res.json(payload);
});

module.exports = router;
