"use strict";

const crypto = require("crypto");
const path = require("path");
const { db, nextId, nextSeq, getDefaultFyCode, addAudit, saveNow, saveUploadBuffer, readStoredFile } = require("./store");
const { userById, userBrief, custById } = require("./security");
const { generateStandardDocPdf } = require("./pdf");
const { resolveSegmentFromState, validateRevenueType } = require("./segmentCatalog");

function mapServiceTypeToRevenueType(serviceType) {
  const st = String(serviceType || "").toUpperCase();
  if (st === "INSTALLATION") return "Installation";
  if (st === "COMMISSIONING") return "Commissioning";
  if (st === "AMC_PREVENTIVE_MAINTENANCE" || st === "AMC_BREAKDOWN_SERVICE") return "AMC";
  if (st === "INSPECTION" || st === "MODIFICATION_UPGRADATION") return "Maintenance";
  return "Service";
}

const AMC_TYPES = ["C_AMC", "NC_AMC", "REMOTE_ONLY"];
const AMC_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "ACTIVE",
  "EXPIRING_SOON",
  "EXPIRED",
  "RENEWED",
  "SUSPENDED",
  "CANCELLED",
  "COMPLETED",
];
const RENEWAL_STATUSES = [
  "NOT_STARTED",
  "RENEWAL_DISCUSSION",
  "QUOTATION_PREPARED",
  "QUOTATION_SUBMITTED",
  "PO_AWAITED",
  "RENEWED",
  "NOT_RENEWED",
];
const SERVICE_ORDER_TYPES = [
  "AMC_PREVENTIVE_MAINTENANCE",
  "AMC_BREAKDOWN_SERVICE",
  "WARRANTY_SERVICE",
  "PAID_SERVICE",
  "COMMISSIONING",
  "INSTALLATION",
  "INSPECTION",
  "REMOTE_SUPPORT",
  "MODIFICATION_UPGRADATION",
];
const SERVICE_PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const SERVICE_STATUSES = [
  "OPEN",
  "COMMERCIAL_REVIEW",
  "ASSIGNED",
  "EN_ROUTE",
  "CHECKED_IN",
  "IN_PROGRESS",
  "SPARES_REQUESTED",
  "PENDING_APPROVAL",
  "OTP_VERIFIED",
  "COMPLETED",
  "CLOSED",
  "CANCELLED",
];
const BACKUP_TYPES = ["PLC", "SCADA", "HMI", "RTU", "PPC", "GATEWAY", "OTHER"];
const BLOCKED_EXECUTABLE_EXT = new Set([
  ".exe", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".msi", ".dll", ".scr", ".sh", ".com", ".pif",
]);

const COVERAGE_KEYS = [
  "preventive_maintenance",
  "breakdown_service",
  "remote_support",
  "labour",
  "spare_parts",
  "consumables",
  "travel",
  "accommodation",
  "emergency_support",
];

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function calcDaysBetween(d1Str, d2Str) {
  if (!d1Str || !d2Str) return null;
  const t1 = new Date(`${String(d1Str).slice(0, 10)}T00:00:00Z`).getTime();
  const t2 = new Date(`${String(d2Str).slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(t1) || Number.isNaN(t2)) return null;
  return Math.round((t2 - t1) / 86400000);
}

function addDaysIso(dateStr, days) {
  const base = dateStr ? new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return todayIso();
  base.setUTCDate(base.getUTCDate() + Number(days || 0));
  return base.toISOString().slice(0, 10);
}

function normalizeCoverage(raw = {}, amcType = "C_AMC") {
  const base = {
    preventive_maintenance: true,
    breakdown_service: true,
    remote_support: true,
    labour: true,
    spare_parts: amcType === "C_AMC",
    consumables: false,
    travel: false,
    accommodation: false,
    emergency_support: amcType !== "REMOTE_ONLY",
  };
  if (raw && typeof raw === "object") {
    for (const k of COVERAGE_KEYS) {
      if (raw[k] !== undefined && raw[k] !== null) {
        base[k] = Boolean(raw[k]);
      }
    }
  }
  return base;
}

function notifyDepartmentOrUser({
  title,
  body,
  module = "amc",
  event = "ALERT",
  severity = "INFO",
  target_department = null,
  target_user_id = null,
  link_path = null,
  actor = null,
}) {
  db.notifications = db.notifications || [];
  const item = {
    id: nextId(),
    created_at: new Date().toISOString(),
    severity,
    module,
    event,
    title: String(title || "Notification").slice(0, 260),
    body: body || null,
    link_path: link_path || null,
    target_department,
    target_user_id: target_user_id ? Number(target_user_id) : null,
    actor_user_id: actor?.id || null,
    is_read: false,
    read_at: null,
  };
  db.notifications.unshift(item);
  if (db.notifications.length > 500) db.notifications.length = 500;
  return item;
}

function getEffectiveAmcStatus(amc) {
  if (!amc) return "DRAFT";
  const s = String(amc.status || "DRAFT").toUpperCase();
  if (["CANCELLED", "COMPLETED", "SUSPENDED", "RENEWED", "DRAFT", "PENDING_APPROVAL"].includes(s)) {
    return s;
  }
  const today = todayIso();
  if (amc.end_date && String(amc.end_date).slice(0, 10) < today) {
    return "EXPIRED";
  }
  const dLeft = amc.end_date ? calcDaysBetween(today, amc.end_date) : null;
  if (dLeft !== null && dLeft >= 0 && dLeft <= 30 && s === "ACTIVE") {
    return "ACTIVE";
  }
  return s;
}

function serializeAmcContract(a) {
  const cust = a.customer_id ? custById(a.customer_id) : null;
  const ord = a.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(a.order_id)) : null;
  const effectiveStatus = getEffectiveAmcStatus(a);
  const today = todayIso();
  const daysToExpiry = a.end_date ? calcDaysBetween(today, a.end_date) : null;
  const durationDays = a.start_date && a.end_date ? calcDaysBetween(a.start_date, a.end_date) + 1 : null;
  const equipment = (db.amcEquipment || []).filter(
    (eq) =>
      Number(eq.amc_contract_id) === Number(a.id) ||
      (Array.isArray(a.equipment_ids) && a.equipment_ids.some((eid) => Number(eid) === Number(eq.id)))
  );
  const visits = (db.amcServiceVisits || []).filter((v) => Number(v.amc_contract_id) === Number(a.id));
  const billing = (db.amcBillingSchedules || []).filter((b) => Number(b.amc_contract_id) === Number(a.id));
  const serviceOrders = (db.serviceOrders || []).filter((so) => Number(so.amc_contract_id) === Number(a.id) && !so.deleted_at);
  const documents = (db.amcDocuments || []).filter((d) => Number(d.amc_contract_id) === Number(a.id));

  const soCost = serviceOrders.reduce((sum, so) => {
    const sparesCost = (db.serviceOrderSpares || [])
      .filter((sp) => Number(sp.service_order_id) === Number(so.id))
      .reduce((s, sp) => s + Number(sp.qty_consumed || sp.qty_issued || 0) * Number(sp.unit_price || 0), 0);
    return sum + sparesCost;
  }, 0);

  return {
    ...a,
    amc_no: a.amc_no || a.contract_no,
    contract_no: a.contract_no || a.amc_no,
    amc_type: a.amc_type || "C_AMC",
    effective_status: effectiveStatus,
    days_to_expiry: daysToExpiry,
    duration_days: durationDays,
    order_no: ord?.order_no || null,
    project_code: a.project_code || ord?.project_code || "",
    project_name: a.project_name || ord?.project_name || "",
    business_segment_id: a.business_segment_id ?? ord?.business_segment_id ?? null,
    business_segment: a.business_segment ?? ord?.business_segment ?? null,
    industry: a.industry ?? ord?.industry ?? cust?.industry ?? "",
    revenue_type: a.revenue_type || "AMC",
    customer_name: cust?.name || a.customer_name || "",
    customer_gstin: a.customer_gstin || cust?.gstin || "",
    coverage: normalizeCoverage(a.coverage, a.amc_type || "C_AMC"),
    service_coordinator: a.service_coordinator_id ? userBrief(a.service_coordinator_id) : null,
    primary_engineer: a.assigned_engineer_id ? userBrief(a.assigned_engineer_id) : null,
    backup_engineer: a.backup_engineer_id ? userBrief(a.backup_engineer_id) : null,
    equipment_items: equipment,
    equipment_count: equipment.length,
    visits,
    visit_count: visits.length,
    completed_visits: visits.filter((v) => v.status === "COMPLETED").length,
    billing_schedules: billing,
    service_order_count: serviceOrders.length,
    service_cost: round2(soCost),
    documents,
  };
}

// ============================================================================
// PHASE 1: AMC CONTRACT MASTER & EQUIPMENT REGISTER
// ============================================================================
function registerOrUpdateAmcContract({ id = null, payload = {}, ctx = {} }) {
  db.amcs = db.amcs || [];
  db.amcEquipment = db.amcEquipment || [];
  const existing = id ? db.amcs.find((a) => Number(a.id) === Number(id)) : null;
  if (id && !existing) return { ok: false, status: 404, detail: "AMC Contract not found." };

  const b = payload || {};
  const customerId = b.customer_id !== undefined ? Number(b.customer_id) : existing?.customer_id;
  const cust = customerId ? custById(customerId) : null;
  if (!cust) return { ok: false, status: 400, detail: "Valid Customer is required for AMC Contract." };

  const startDate = b.start_date !== undefined ? String(b.start_date || "").slice(0, 10) : existing?.start_date;
  const endDate = b.end_date !== undefined ? String(b.end_date || "").slice(0, 10) : existing?.end_date;
  if (!startDate || !endDate) return { ok: false, status: 400, detail: "AMC Start Date and End Date are required." };
  if (startDate > endDate) return { ok: false, status: 400, detail: "AMC Start Date cannot be later than End Date." };

  const amcType = String(b.amc_type || existing?.amc_type || "C_AMC").toUpperCase();
  if (!AMC_TYPES.includes(amcType)) {
    return { ok: false, status: 400, detail: `Invalid AMC Type. Allowed: ${AMC_TYPES.join(", ")}` };
  }

  const linkedOrderId = b.order_id ? Number(b.order_id) : existing?.order_id || null;
  const linkedOrder = linkedOrderId ? (db.orders || []).find((o) => Number(o.id) === linkedOrderId && !o.deleted_at) : null;

  let businessSegmentId = existing?.business_segment_id ?? linkedOrder?.business_segment_id ?? null;
  let businessSegment = existing?.business_segment ?? linkedOrder?.business_segment ?? null;
  if (b.business_segment || b.business_segment_id) {
    const keepingSame =
      existing?.business_segment &&
      ((b.business_segment_id && Number(b.business_segment_id) === Number(existing.business_segment_id)) ||
        (b.business_segment && String(b.business_segment).trim().toLowerCase() === String(existing.business_segment).trim().toLowerCase()));
    const segRes = resolveSegmentFromState(db, { business_segment_id: b.business_segment_id, business_segment: b.business_segment }, { allowInactive: Boolean(keepingSame) });
    if (!segRes.ok) return { ok: false, status: 400, detail: segRes.error };
    businessSegmentId = segRes.segment.id;
    businessSegment = segRes.segment.name;
  }

  let revenueType = existing?.revenue_type || "AMC";
  if (b.revenue_type !== undefined && String(b.revenue_type || "").trim() !== "") {
    const revRes = validateRevenueType(b.revenue_type, { required: false });
    if (!revRes.ok) return { ok: false, status: 400, detail: revRes.error };
    revenueType = revRes.value;
  }
  const industry = b.industry !== undefined ? String(b.industry || "").trim() : (existing?.industry ?? linkedOrder?.industry ?? cust.industry ?? "");

  const rawAmcNo = b.amc_no ? String(b.amc_no).trim() : (existing?.amc_no || nextSeq("AMC", getDefaultFyCode()));
  const dup = db.amcs.find(
    (a) =>
      String(a.amc_no || a.contract_no || "").trim().toLowerCase() === rawAmcNo.toLowerCase() &&
      (!existing || Number(a.id) !== Number(existing.id))
  );
  if (dup) {
    return { ok: false, status: 409, detail: `Duplicate AMC Number "${rawAmcNo}" is not allowed.` };
  }

  const equipmentIds = Array.isArray(b.equipment_ids)
    ? b.equipment_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : existing?.equipment_ids || [];

  // Check overlapping active AMC contracts for any referenced equipment
  const overlapExceptionApproved = Boolean(b.overlap_exception_approved);
  const overlapReason = String(b.overlap_exception_reason || "").trim();
  const isAuthorizedForOverlap = Boolean(ctx?.isAdmin?.() || ctx?.role?.level === "HEAD");
  if (equipmentIds.length > 0) {
    const overlapping = [];
    for (const eqId of equipmentIds) {
      for (const other of db.amcs) {
        if (existing && Number(other.id) === Number(existing.id)) continue;
        if (Number(existing?.renewed_from_id) === Number(other.id)) continue;
        const st = getEffectiveAmcStatus(other);
        if (!["ACTIVE", "EXPIRING_SOON"].includes(st)) continue;
        const otherEqMatch =
          (Array.isArray(other.equipment_ids) && other.equipment_ids.some((x) => Number(x) === eqId)) ||
          db.amcEquipment.some((eq) => Number(eq.id) === eqId && Number(eq.amc_contract_id) === Number(other.id));
        if (!otherEqMatch) continue;
        if (other.start_date <= endDate && other.end_date >= startDate) {
          overlapping.push(`${other.amc_no} (${other.start_date} to ${other.end_date})`);
        }
      }
    }
    if (overlapping.length > 0) {
      if (!(overlapExceptionApproved && isAuthorizedForOverlap && overlapReason.length >= 5)) {
        return {
          ok: false,
          status: 409,
          detail: `Overlapping active AMC exists for selected equipment (${overlapping.join(", ")}). Manager/Admin overlap exception with reason (min 5 chars) required.`,
        };
      }
    }
  }

  // Commercial calculations
  const basicValue = round2(b.basic_value ?? b.contract_value ?? existing?.basic_value ?? 0);
  const gstPercent = Number(b.gst_percent ?? existing?.gst_percent ?? 18);
  const gstAmount = round2(b.gst_amount ?? (basicValue * gstPercent) / 100);
  const totalContractValue = round2(b.total_contract_value ?? basicValue + gstAmount);
  const advanceAmount = round2(b.advance_amount ?? existing?.advance_amount ?? 0);
  const outstandingAmount = round2(b.outstanding_amount ?? Math.max(0, totalContractValue - advanceAmount));

  const coverage = normalizeCoverage(b.coverage !== undefined ? b.coverage : existing?.coverage, amcType);
  const nowIso = new Date().toISOString();

  // Never auto-activate without explicit approval flow
  let status = existing ? existing.status : (String(b.submit_for_approval) === "true" || b.submit_for_approval === true ? "PENDING_APPROVAL" : "PENDING_APPROVAL");
  if (!existing && b.save_as_draft) status = "DRAFT";
  if (existing && b.submit_for_approval && existing.status === "DRAFT") status = "PENDING_APPROVAL";

  const rec = existing || {
    id: nextId(),
    amc_no: rawAmcNo,
    contract_no: rawAmcNo,
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
  };

  Object.assign(rec, {
    amc_no: rawAmcNo,
    contract_no: rawAmcNo,
    amc_title: b.amc_title ?? existing?.amc_title ?? `${cust.name} — ${amcType === "C_AMC" ? "Comprehensive" : "Non-Comprehensive"} AMC`,
    amc_type: amcType,
    status,
    customer_id: customerId,
    customer_name: cust.name,
    customer_gstin: b.customer_gstin ?? existing?.customer_gstin ?? cust.gstin ?? "",
    billing_address: b.billing_address ?? existing?.billing_address ?? cust.billing_address ?? cust.address ?? "",
    service_address: b.service_address ?? existing?.service_address ?? b.site_location ?? existing?.site_location ?? cust.shipping_address ?? cust.address ?? "",
    project_name: b.project_name ?? existing?.project_name ?? "",
    plant_name: b.plant_name ?? existing?.plant_name ?? "",
    site_location: b.site_location ?? b.service_address ?? existing?.site_location ?? "",
    contact_person: b.contact_person ?? existing?.contact_person ?? cust.contact_person ?? "",
    contact_phone: b.contact_phone ?? existing?.contact_phone ?? cust.contact_phone ?? "",
    contact_email: b.contact_email ?? existing?.contact_email ?? cust.contact_email ?? "",
    customer_po_no: b.customer_po_no ?? existing?.customer_po_no ?? "",
    po_date: b.po_date ?? existing?.po_date ?? null,
    quotation_no: b.quotation_no ?? existing?.quotation_no ?? "",
    quotation_date: b.quotation_date ?? existing?.quotation_date ?? null,
    agreement_no: b.agreement_no ?? existing?.agreement_no ?? "",
    order_id: linkedOrderId,
    project_code: b.project_code ?? existing?.project_code ?? linkedOrder?.project_code ?? "",
    project_name: b.project_name || existing?.project_name || linkedOrder?.project_name || "",
    business_segment_id: businessSegmentId,
    business_segment: businessSegment,
    industry,
    revenue_type: revenueType,
    start_date: startDate,
    end_date: endDate,
    duration_days: calcDaysBetween(startDate, endDate) + 1,
    renewal_date: b.renewal_date ?? existing?.renewal_date ?? endDate,
    renewal_reminder_date: b.renewal_reminder_date ?? existing?.renewal_reminder_date ?? addDaysIso(endDate, -30),
    basic_value: basicValue,
    gst_percent: gstPercent,
    gst_amount: gstAmount,
    total_contract_value: totalContractValue,
    contract_value: totalContractValue,
    value: totalContractValue,
    currency: b.currency || existing?.currency || "INR",
    payment_terms: b.payment_terms ?? existing?.payment_terms ?? "Quarterly in advance",
    billing_frequency: String(b.billing_frequency || existing?.billing_frequency || "QUARTERLY").toUpperCase(),
    advance_amount: advanceAmount,
    outstanding_amount: outstandingAmount,
    payment_status: outstandingAmount <= 0 ? "PAID" : advanceAmount > 0 ? "PARTIAL" : "UNPAID",
    coverage,
    excluded_items: b.excluded_items ?? existing?.excluded_items ?? "",
    contract_conditions: b.contract_conditions ?? existing?.contract_conditions ?? "",
    planned_visits: Number(b.planned_visits ?? b.visits_per_year ?? existing?.planned_visits ?? 4),
    visit_frequency: String(b.visit_frequency || b.frequency || existing?.visit_frequency || "QUARTERLY").toUpperCase(),
    frequency: String(b.visit_frequency || b.frequency || existing?.frequency || "QUARTERLY").toUpperCase(),
    support_days: b.support_days ?? existing?.support_days ?? "Mon-Sat",
    support_hours: b.support_hours ?? existing?.support_hours ?? "09:00 - 18:00 IST",
    response_sla_hours: Number(b.response_sla_hours ?? existing?.response_sla_hours ?? 4),
    resolution_target_hours: Number(b.resolution_target_hours ?? existing?.resolution_target_hours ?? 24),
    escalation_contact: b.escalation_contact ?? existing?.escalation_contact ?? "",
    service_coordinator_id: b.service_coordinator_id ? Number(b.service_coordinator_id) : existing?.service_coordinator_id || ctx?.user?.id || null,
    responsible_department: b.responsible_department ?? existing?.responsible_department ?? "SRV",
    assigned_engineer_id: b.assigned_engineer_id ? Number(b.assigned_engineer_id) : existing?.assigned_engineer_id || null,
    backup_engineer_id: b.backup_engineer_id ? Number(b.backup_engineer_id) : existing?.backup_engineer_id || null,
    renewal_status: b.renewal_status ?? existing?.renewal_status ?? "NOT_STARTED",
    renewal_quotation_no: b.renewal_quotation_no ?? existing?.renewal_quotation_no ?? "",
    renewal_value: b.renewal_value !== undefined ? Number(b.renewal_value) : existing?.renewal_value || null,
    renewal_po_no: b.renewal_po_no ?? existing?.renewal_po_no ?? "",
    renewed_from_id: b.renewed_from_id ?? existing?.renewed_from_id ?? null,
    equipment_ids: equipmentIds,
    overlap_exception_approved: overlapExceptionApproved,
    overlap_exception_reason: overlapReason || null,
    updated_at: nowIso,
  });

  if (!existing) {
    db.amcs.unshift(rec);
  }

  // Only link unowned equipment to draft/pending AMC; active equipment links wait for approval
  for (const eqId of equipmentIds) {
    const eq = db.amcEquipment.find((x) => Number(x.id) === Number(eqId));
    if (eq) {
      const currentLinked = eq.amc_contract_id ? db.amcs.find((a) => Number(a.id) === Number(eq.amc_contract_id)) : null;
      const currentActive = currentLinked && getEffectiveAmcStatus(currentLinked) === "ACTIVE" && Number(currentLinked.id) !== Number(rec.id);
      if (!currentActive) {
        eq.amc_contract_id = rec.id;
        eq.updated_at = nowIso;
      }
    }
  }

  addAudit(ctx?.user, "amc", existing ? "UPDATE_AMC" : "REGISTER_AMC", rec.amc_no, null, null, { amc_type: rec.amc_type, status: rec.status }, b.remarks || null, ctx?.ip);
  saveNow();
  return { ok: true, amc: serializeAmcContract(rec) };
}

function approveAmcContract({ amcId, approve = true, reason = "", ctx = {} }) {
  const amc = (db.amcs || []).find((a) => Number(a.id) === Number(amcId));
  if (!amc) return { ok: false, status: 404, detail: "AMC contract not found." };
  if (!(ctx?.isAdmin?.() || ctx?.role?.level === "HEAD" || ctx?.can?.("amc", "approve"))) {
    return { ok: false, status: 403, detail: "Permission denied: Management, Department Head, or amc.approve required." };
  }
  const nowIso = new Date().toISOString();
  if (approve) {
    const today = todayIso();
    amc.status = amc.end_date && amc.end_date < today ? "EXPIRED" : "ACTIVE";
    amc.approved_by = ctx?.user?.id || null;
    amc.approved_by_name = ctx?.user?.full_name || null;
    amc.approved_at = nowIso;
    if (amc.status === "ACTIVE") {
      for (const eqId of amc.equipment_ids || []) {
        const eq = (db.amcEquipment || []).find((x) => Number(x.id) === Number(eqId));
        if (eq) {
          eq.amc_contract_id = amc.id;
          eq.updated_at = nowIso;
        }
      }
      if (amc.renewed_from_id) {
        const prevAmc = db.amcs.find((x) => Number(x.id) === Number(amc.renewed_from_id));
        if (prevAmc) {
          prevAmc.status = "RENEWED";
          prevAmc.renewal_status = "RENEWED";
          prevAmc.updated_at = nowIso;
        }
      }
    }
    notifyDepartmentOrUser({
      title: `AMC ${amc.amc_no} Approved & Activated`,
      body: `${amc.customer_name} (${amc.start_date} to ${amc.end_date})`,
      module: "amc",
      event: "AMC_APPROVED",
      severity: "INFO",
      target_department: "SRV",
      target_user_id: amc.service_coordinator_id,
      link_path: "/amc",
      actor: ctx?.user,
    });
  } else {
    amc.status = "DRAFT";
    amc.rejected_reason = reason || "Returned for changes";
  }
  amc.updated_at = nowIso;
  addAudit(ctx?.user, "amc", approve ? "APPROVE_AMC" : "RETURN_AMC", amc.amc_no, null, null, { status: amc.status }, reason, ctx?.ip);
  saveNow();
  return { ok: true, amc: serializeAmcContract(amc) };
}

function registerOrUpdateEquipment({ id = null, payload = {}, ctx = {} }) {
  db.amcEquipment = db.amcEquipment || [];
  const existing = id ? db.amcEquipment.find((x) => Number(x.id) === Number(id)) : null;
  if (id && !existing) return { ok: false, status: 404, detail: "Equipment record not found." };

  const b = payload || {};
  const name = String(b.equipment_name ?? existing?.equipment_name ?? "").trim();
  if (!name) return { ok: false, status: 400, detail: "Equipment Name is required." };

  const nowIso = new Date().toISOString();
  const code = b.equipment_code ? String(b.equipment_code).trim() : (existing?.equipment_code || `EQ-${String(nextId()).padStart(4, "0")}`);
  const rec = existing || { id: nextId(), equipment_code: code, created_at: nowIso };
  const amcId = b.amc_contract_id !== undefined ? (b.amc_contract_id ? Number(b.amc_contract_id) : null) : existing?.amc_contract_id || null;

  Object.assign(rec, {
    amc_contract_id: amcId,
    customer_id: b.customer_id !== undefined ? (b.customer_id ? Number(b.customer_id) : null) : existing?.customer_id || null,
    equipment_name: name,
    equipment_category: b.equipment_category ?? existing?.equipment_category ?? "PLC",
    make: b.make ?? existing?.make ?? "",
    model: b.model ?? existing?.model ?? "",
    serial_number: b.serial_number ?? existing?.serial_number ?? "",
    qty: Number(b.qty ?? existing?.qty ?? 1),
    installed_location: b.installed_location ?? existing?.installed_location ?? "",
    installation_date: b.installation_date ?? existing?.installation_date ?? null,
    warranty_start_date: b.warranty_start_date ?? existing?.warranty_start_date ?? null,
    warranty_end_date: b.warranty_end_date ?? existing?.warranty_end_date ?? null,
    amc_coverage: b.amc_coverage ?? existing?.amc_coverage ?? "STANDARD",
    coverage_override: b.coverage_override !== undefined ? b.coverage_override : existing?.coverage_override || null,
    equipment_condition: b.equipment_condition ?? existing?.equipment_condition ?? "OPERATIONAL",
    remarks: b.remarks ?? existing?.remarks ?? "",
    updated_at: nowIso,
  });

  if (!existing) db.amcEquipment.unshift(rec);
  if (amcId) {
    const amc = (db.amcs || []).find((a) => Number(a.id) === amcId);
    if (amc) {
      amc.equipment_ids = Array.from(new Set([...(amc.equipment_ids || []), rec.id]));
    }
  }
  addAudit(ctx?.user, "amc", existing ? "UPDATE_EQUIPMENT" : "ADD_EQUIPMENT", rec.equipment_code, null, null, { equipment_name: rec.equipment_name, serial_number: rec.serial_number }, null, ctx?.ip);
  saveNow();
  return { ok: true, equipment: rec };
}

// ============================================================================
// PHASE 2: AMC DASHBOARD, EXPIRY ALERTS & NON-AUTO-EXTENDING RENEWALS
// ============================================================================
function buildAmcDashboard(filters = {}) {
  let contracts = (db.amcs || []).map(serializeAmcContract);
  if (filters.customer_id) contracts = contracts.filter((c) => Number(c.customer_id) === Number(filters.customer_id));
  if (filters.amc_type) contracts = contracts.filter((c) => String(c.amc_type) === String(filters.amc_type).toUpperCase());
  if (filters.status) contracts = contracts.filter((c) => String(c.effective_status) === String(filters.status).toUpperCase());
  if (filters.project_name) contracts = contracts.filter((c) => String(c.project_name || "").toLowerCase().includes(String(filters.project_name).toLowerCase()));
  if (filters.site_location) contracts = contracts.filter((c) => String(c.site_location || "").toLowerCase().includes(String(filters.site_location).toLowerCase()));
  if (filters.business_segment) contracts = contracts.filter((c) => String(c.business_segment || "").toLowerCase() === String(filters.business_segment).trim().toLowerCase());
  if (filters.industry) contracts = contracts.filter((c) => String(c.industry || "").toLowerCase() === String(filters.industry).trim().toLowerCase());
  if (filters.revenue_type) contracts = contracts.filter((c) => String(c.revenue_type || "").toLowerCase() === String(filters.revenue_type).trim().toLowerCase());
  if (filters.start_date) contracts = contracts.filter((c) => c.start_date >= filters.start_date);
  if (filters.end_date) contracts = contracts.filter((c) => c.end_date <= filters.end_date);

  const active = contracts.filter((c) => c.effective_status === "ACTIVE");
  const expired = contracts.filter((c) => c.effective_status === "EXPIRED");
  const expiring30 = active.filter((c) => c.days_to_expiry !== null && c.days_to_expiry >= 0 && c.days_to_expiry <= 30);
  const expiring60 = active.filter((c) => c.days_to_expiry !== null && c.days_to_expiry >= 0 && c.days_to_expiry <= 60);
  const expiring90 = active.filter((c) => c.days_to_expiry !== null && c.days_to_expiry >= 0 && c.days_to_expiry <= 90);
  const pendingRenewals = contracts.filter((c) => ["EXPIRED", "ACTIVE"].includes(c.effective_status) && (c.days_to_expiry === null || c.days_to_expiry <= 90) && c.renewal_status !== "RENEWED");

  const contractIds = new Set(contracts.map((c) => Number(c.id)));
  const today = todayIso();
  const upcomingPmVisits = (db.amcServiceVisits || [])
    .filter((v) => contractIds.has(Number(v.amc_contract_id)) && v.status === "SCHEDULED" && (!v.scheduled_date || v.scheduled_date >= today))
    .sort((a, b) => String(a.scheduled_date || "").localeCompare(String(b.scheduled_date || "")));

  const totalContractValue = round2(contracts.reduce((s, c) => s + Number(c.total_contract_value || c.contract_value || 0), 0));
  const outstandingPayments = round2(contracts.reduce((s, c) => s + Number(c.outstanding_amount || 0), 0));

  return {
    summary: {
      total_contracts: contracts.length,
      active_amc: active.length,
      pending_approval: contracts.filter((c) => c.effective_status === "PENDING_APPROVAL").length,
      expiring_within_30_days: expiring30.length,
      expiring_within_60_days: expiring60.length,
      expiring_within_90_days: expiring90.length,
      expired_amc: expired.length,
      pending_renewals: pendingRenewals.length,
      total_contract_value: totalContractValue,
      outstanding_payments: outstandingPayments,
      upcoming_pm_visits: upcomingPmVisits.length,
    },
    upcoming_pm_visits: upcomingPmVisits.slice(0, 20),
    amc_wise_service_metrics: contracts.map((c) => ({
      amc_id: c.id,
      amc_no: c.amc_no,
      customer_name: c.customer_name,
      amc_type: c.amc_type,
      effective_status: c.effective_status,
      days_to_expiry: c.days_to_expiry,
      service_order_count: c.service_order_count,
      service_cost: c.service_cost,
    })),
    contracts,
  };
}

function scanAndDispatchAmcExpiryAlerts(ctx = null) {
  db.amcAlertLogs = db.amcAlertLogs || [];
  const today = todayIso();
  const createdAlerts = [];
  const nowIso = new Date().toISOString();

  for (const amc of db.amcs || []) {
    if (!["ACTIVE", "EXPIRING_SOON", "EXPIRED"].includes(getEffectiveAmcStatus(amc))) continue;
    if (amc.renewal_status === "RENEWED" || amc.status === "RENEWED" || amc.status === "CANCELLED") continue;
    if (!amc.end_date) continue;

    const dLeft = calcDaysBetween(today, amc.end_date);
    if (dLeft === null) continue;

    let bucket = null;
    let severity = "INFO";
    if (dLeft <= 0) {
      bucket = "ON_OR_PAST_EXPIRY";
      severity = "CRITICAL";
    } else if (dLeft <= 7) {
      bucket = "7_DAYS";
      severity = "CRITICAL";
    } else if (dLeft <= 30) {
      bucket = "30_DAYS";
      severity = "WARNING";
    } else if (dLeft <= 60) {
      bucket = "60_DAYS";
      severity = "WARNING";
    } else if (dLeft <= 90) {
      bucket = "90_DAYS";
      severity = "INFO";
    }
    if (!bucket) continue;

    const already = db.amcAlertLogs.some((l) => Number(l.amc_contract_id) === Number(amc.id) && l.alert_bucket === bucket);
    if (already) continue;

    const coordinatorId = amc.service_coordinator_id || amc.service_manager_id || null;
    const log = {
      id: nextId(),
      amc_contract_id: amc.id,
      amc_no: amc.amc_no,
      alert_bucket: bucket,
      alert_date: today,
      days_to_expiry: dLeft,
      notified_user_id: coordinatorId,
      created_at: nowIso,
    };
    db.amcAlertLogs.unshift(log);
    notifyDepartmentOrUser({
      title: `AMC ${amc.amc_no} Expiry Alert (${bucket.replace(/_/g, " ")})`,
      body: `${amc.customer_name || "Customer"} — ${dLeft <= 0 ? `Expired (${amc.end_date})` : `${dLeft} day(s) remaining until ${amc.end_date}`}`,
      module: "amc",
      event: `AMC_EXPIRY_${bucket}`,
      severity,
      target_department: "SRV",
      target_user_id: coordinatorId,
      link_path: "/amc",
      actor: ctx?.user,
    });
    createdAlerts.push(log);
  }
  if (createdAlerts.length > 0) saveNow();
  return { ok: true, count: createdAlerts.length, alerts: createdAlerts };
}

function updateAmcRenewalTracking({ amcId, payload = {}, ctx = {} }) {
  const amc = (db.amcs || []).find((a) => Number(a.id) === Number(amcId));
  if (!amc) return { ok: false, status: 404, detail: "AMC contract not found." };
  const b = payload || {};
  if (b.renewal_status) {
    const rs = String(b.renewal_status).toUpperCase();
    if (!RENEWAL_STATUSES.includes(rs)) return { ok: false, status: 400, detail: `Invalid renewal status.` };
    amc.renewal_status = rs;
  }
  if (b.renewal_quotation_no !== undefined) amc.renewal_quotation_no = b.renewal_quotation_no;
  if (b.renewal_value !== undefined) amc.renewal_value = b.renewal_value === "" || b.renewal_value === null ? null : Number(b.renewal_value);
  if (b.renewal_po_no !== undefined) amc.renewal_po_no = b.renewal_po_no;
  amc.updated_at = new Date().toISOString();
  addAudit(ctx?.user, "amc", "UPDATE_RENEWAL_STATUS", amc.amc_no, null, null, { renewal_status: amc.renewal_status }, null, ctx?.ip);
  saveNow();
  return { ok: true, amc: serializeAmcContract(amc) };
}

function renewAmcContract({ amcId, payload = {}, ctx = {} }) {
  const prev = (db.amcs || []).find((a) => Number(a.id) === Number(amcId));
  if (!prev) return { ok: false, status: 404, detail: "Previous AMC contract not found." };
  const b = payload || {};
  const newStart = String(b.new_start_date || b.start_date || "").slice(0, 10);
  const newEnd = String(b.new_end_date || b.end_date || "").slice(0, 10);
  if (!newStart || !newEnd || newStart > newEnd) {
    return { ok: false, status: 400, detail: "Valid New Start Date and New End Date are required (Start <= End)." };
  }
  const createRes = registerOrUpdateAmcContract({
    id: null,
    payload: {
      customer_id: prev.customer_id,
      order_id: prev.order_id || null,
      business_segment_id: b.business_segment_id ?? prev.business_segment_id ?? null,
      business_segment: b.business_segment ?? prev.business_segment ?? null,
      industry: b.industry ?? prev.industry ?? "",
      revenue_type: b.revenue_type ?? prev.revenue_type ?? "AMC",
      project_code: prev.project_code || "",
      amc_title: b.amc_title || `${prev.amc_title || prev.amc_no} (Renewal)`,
      amc_type: b.amc_type || prev.amc_type || "C_AMC",
      project_name: prev.project_name,
      plant_name: prev.plant_name,
      site_location: prev.site_location,
      service_address: prev.service_address,
      billing_address: prev.billing_address,
      contact_person: prev.contact_person,
      contact_phone: prev.contact_phone,
      contact_email: prev.contact_email,
      quotation_no: b.renewal_quotation_no || prev.renewal_quotation_no || "",
      customer_po_no: b.renewal_po_no || prev.renewal_po_no || "",
      start_date: newStart,
      end_date: newEnd,
      basic_value: b.renewal_value ?? prev.renewal_value ?? prev.basic_value,
      gst_percent: b.gst_percent ?? prev.gst_percent ?? 18,
      coverage: b.coverage || prev.coverage,
      planned_visits: b.planned_visits ?? prev.planned_visits ?? 4,
      visit_frequency: b.visit_frequency || prev.visit_frequency || "QUARTERLY",
      service_coordinator_id: prev.service_coordinator_id,
      assigned_engineer_id: prev.assigned_engineer_id,
      backup_engineer_id: prev.backup_engineer_id,
      equipment_ids: Array.isArray(b.equipment_ids) ? b.equipment_ids : prev.equipment_ids,
      renewed_from_id: prev.id,
      overlap_exception_approved: true,
      overlap_exception_reason: `Renewal of ${prev.amc_no}`,
    },
    ctx,
  });
  if (!createRes.ok) return createRes;

  prev.renewal_quotation_no = b.renewal_quotation_no || prev.renewal_quotation_no || "";
  prev.renewal_po_no = b.renewal_po_no || prev.renewal_po_no || "";
  prev.renewal_value = b.renewal_value ?? prev.renewal_value;
  prev.renewal_status = "PO_AWAITED";
  saveNow();
  return { ok: true, previous_amc: serializeAmcContract(prev), new_amc: createRes.amc };
}

// ============================================================================
// PHASE 3: SERVICE ORDER MASTER, AUTO COVERAGE VALIDATION & ASSIGNMENT
// ============================================================================
function evaluateServiceCoverage({ customerId, siteAddress, equipmentId, equipmentSerialNo, serviceType }) {
  const today = todayIso();
  const amcs = (db.amcs || []).filter((a) => Number(a.customer_id) === Number(customerId));
  let matchedEq = null;
  if (equipmentId) matchedEq = (db.amcEquipment || []).find((e) => Number(e.id) === Number(equipmentId));
  if (!matchedEq && equipmentSerialNo) {
    matchedEq = (db.amcEquipment || []).find(
      (e) => String(e.serial_number || "").trim().toLowerCase() === String(equipmentSerialNo).trim().toLowerCase()
    );
  }

  let matchedAmc = null;
  if (matchedEq?.amc_contract_id) {
    const candidate = amcs.find((a) => Number(a.id) === Number(matchedEq.amc_contract_id));
    if (candidate && getEffectiveAmcStatus(candidate) === "ACTIVE") matchedAmc = candidate;
  }
  if (!matchedAmc) {
    const activeAmcs = amcs.filter((a) => getEffectiveAmcStatus(a) === "ACTIVE" && a.start_date <= today && a.end_date >= today);
    matchedAmc =
      activeAmcs.find((a) => siteAddress && a.service_address && a.service_address.toLowerCase().includes(siteAddress.toLowerCase())) ||
      activeAmcs[0] ||
      null;
  }
  if (!matchedAmc && amcs.length > 0) {
    // Check if there's an expired/pending AMC for diagnostic visibility
    matchedAmc = amcs[0];
  }

  if (matchedAmc) {
    const effStatus = getEffectiveAmcStatus(matchedAmc);
    const baseCov = normalizeCoverage(matchedAmc.coverage, matchedAmc.amc_type || "C_AMC");
    const eqCov = matchedEq?.coverage_override && typeof matchedEq.coverage_override === "object"
      ? { ...baseCov, ...matchedEq.coverage_override }
      : baseCov;

    const withinPeriod = matchedAmc.start_date <= today && matchedAmc.end_date >= today && effStatus === "ACTIVE";
    const isPm = serviceType === "AMC_PREVENTIVE_MAINTENANCE";
    const isBreakdown = serviceType === "AMC_BREAKDOWN_SERVICE";
    const isRemote = serviceType === "REMOTE_SUPPORT";
    const isMod = serviceType === "MODIFICATION_UPGRADATION";

    const serviceCoveredByContract =
      withinPeriod &&
      ((isPm && eqCov.preventive_maintenance) ||
        (isBreakdown && eqCov.breakdown_service) ||
        (isRemote && eqCov.remote_support) ||
        (!isPm && !isBreakdown && !isRemote && !isMod && eqCov.labour));

    if (withinPeriod && serviceCoveredByContract) {
      return {
        coverage_status: "AMC_COVERED",
        chargeable: false,
        commercial_review_status: "NOT_REQUIRED",
        amc_contract_id: matchedAmc.id,
        amc_no: matchedAmc.amc_no,
        amc_type: matchedAmc.amc_type || "C_AMC",
        amc_start_date: matchedAmc.start_date,
        amc_end_date: matchedAmc.end_date,
        amc_validity_status: "VALID",
        effective_coverage: eqCov,
        spares_covered: Boolean(eqCov.spare_parts),
        reason: `Covered under active ${matchedAmc.amc_type} (${matchedAmc.amc_no})`,
      };
    }

    return {
      coverage_status: withinPeriod ? "AMC_EXCLUSION_CHARGEABLE" : "AMC_EXPIRED_CHARGEABLE",
      chargeable: true,
      commercial_review_status: "PENDING_COMMERCIAL_REVIEW",
      amc_contract_id: matchedAmc.id,
      amc_no: matchedAmc.amc_no,
      amc_type: matchedAmc.amc_type || "C_AMC",
      amc_start_date: matchedAmc.start_date,
      amc_end_date: matchedAmc.end_date,
      amc_validity_status: withinPeriod ? "EXCLUDED_SERVICE" : "EXPIRED",
      effective_coverage: eqCov,
      spares_covered: false,
      reason: withinPeriod
        ? `Service type ${serviceType} is excluded/chargeable under ${matchedAmc.amc_no}. Classified for Commercial Review.`
        : `AMC ${matchedAmc.amc_no} expired on ${matchedAmc.end_date}. Registered for Commercial Review / Paid Service.`,
    };
  }

  // Fallback check: active Warranty Certificate
  const wCert = (db.warrantyCertificates || []).find(
    (w) =>
      w.is_latest !== false &&
      Number(w.customer_id) === Number(customerId) &&
      w.warranty_expiry_date &&
      w.warranty_expiry_date >= today &&
      (!equipmentSerialNo || String(w.product_serial_no || "").toLowerCase() === String(equipmentSerialNo).toLowerCase())
  );
  if (wCert && ["WARRANTY_SERVICE", "AMC_BREAKDOWN_SERVICE", "REMOTE_SUPPORT", "INSPECTION"].includes(serviceType)) {
    return {
      coverage_status: "WARRANTY_COVERED",
      chargeable: false,
      commercial_review_status: "NOT_REQUIRED",
      warranty_cert_id: wCert.id,
      warranty_certificate_no: wCert.certificate_no,
      amc_validity_status: "NO_AMC_UNDER_WARRANTY",
      effective_coverage: { labour: true, spare_parts: true, breakdown_service: true },
      spares_covered: true,
      reason: `Covered under active Warranty Certificate ${wCert.certificate_no} (valid till ${wCert.warranty_expiry_date}).`,
    };
  }

  return {
    coverage_status: "NON_AMC_CHARGEABLE",
    chargeable: true,
    commercial_review_status: "PENDING_COMMERCIAL_REVIEW",
    amc_contract_id: null,
    amc_no: null,
    amc_type: null,
    amc_start_date: null,
    amc_end_date: null,
    amc_validity_status: "NO_ACTIVE_AMC",
    effective_coverage: { labour: false, spare_parts: false },
    spares_covered: false,
    reason: "No valid AMC or Warranty found. Marked as Non-AMC Service for Paid-Service Commercial Review.",
  };
}

function serializeServiceOrder(so) {
  const cust = so.customer_id ? custById(so.customer_id) : null;
  const ord = so.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(so.order_id)) : null;
  const amc = so.amc_contract_id ? (db.amcs || []).find((a) => Number(a.id) === Number(so.amc_contract_id)) : null;
  const spares = (db.serviceOrderSpares || []).filter((sp) => Number(sp.service_order_id) === Number(so.id));
  const visits = (db.serviceOrderVisits || []).filter((v) => Number(v.service_order_id) === Number(so.id));
  const reassignments = (db.serviceOrderReassignments || []).filter((r) => Number(r.service_order_id) === Number(so.id));
  const backups = (db.plcScadaBackups || []).filter((b) => Number(b.service_order_id) === Number(so.id));
  const charges = (db.serviceOrderCharges || []).filter((c) => Number(c.service_order_id) === Number(so.id));
  const otpActive = (db.serviceClosureOtps || []).find(
    (o) => Number(o.service_order_id) === Number(so.id) && ["ACTIVE", "LOCKED"].includes(o.status)
  );
  return {
    ...so,
    customer_name: cust?.name || so.customer_name || "",
    order_no: ord?.order_no || null,
    project_code: so.project_code || ord?.project_code || amc?.project_code || "",
    project_name: so.project_name || ord?.project_name || amc?.project_name || "",
    business_segment_id: so.business_segment_id ?? amc?.business_segment_id ?? ord?.business_segment_id ?? null,
    business_segment: so.business_segment ?? amc?.business_segment ?? ord?.business_segment ?? null,
    industry: so.industry ?? amc?.industry ?? ord?.industry ?? cust?.industry ?? "",
    revenue_type: so.revenue_type || mapServiceTypeToRevenueType(so.service_type),
    assigned_engineer: so.assigned_engineer_id ? userBrief(so.assigned_engineer_id) : null,
    assigned_coordinator: so.assigned_coordinator_id ? userBrief(so.assigned_coordinator_id) : null,
    spares,
    visits,
    reassignments,
    backups_count: backups.length,
    charges,
    has_active_otp: Boolean(otpActive && otpActive.status === "ACTIVE"),
    otp_status: otpActive?.status || null,
  };
}

function createServiceOrder({ payload = {}, ctx = {} }) {
  db.serviceOrders = db.serviceOrders || [];
  const b = payload || {};
  const customerId = b.customer_id ? Number(b.customer_id) : null;
  const cust = customerId ? custById(customerId) : null;
  if (!cust) return { ok: false, status: 400, detail: "Valid Customer is required to register a Service Order." };

  const serviceType = String(b.service_type || "AMC_BREAKDOWN_SERVICE").toUpperCase();
  if (!SERVICE_ORDER_TYPES.includes(serviceType)) {
    return { ok: false, status: 400, detail: `Invalid Service Type.` };
  }
  const priority = String(b.priority || "MEDIUM").toUpperCase();
  const effPriority = SERVICE_PRIORITIES.includes(priority) ? priority : "MEDIUM";

  const eqId = b.equipment_id ? Number(b.equipment_id) : null;
  const eq = eqId ? (db.amcEquipment || []).find((e) => Number(e.id) === eqId) : null;
  const coverageInfo = evaluateServiceCoverage({
    customerId,
    siteAddress: b.site_address || eq?.installed_location || "",
    equipmentId: eqId,
    equipmentSerialNo: b.equipment_serial_no || eq?.serial_number || "",
    serviceType,
  });

  const now = new Date();
  const nowIso = now.toISOString();
  const soNo = `SO-${now.getUTCFullYear()}-${String(nextId()).padStart(5, "0")}`;

  const matchedAmc = coverageInfo.amc_contract_id
    ? (db.amcs || []).find((a) => Number(a.id) === Number(coverageInfo.amc_contract_id))
    : null;
  const linkedOrder = b.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(b.order_id) && !o.deleted_at) : null;

  let businessSegmentId = matchedAmc?.business_segment_id ?? linkedOrder?.business_segment_id ?? null;
  let businessSegment = matchedAmc?.business_segment ?? linkedOrder?.business_segment ?? null;
  if (b.business_segment || b.business_segment_id) {
    const segRes = resolveSegmentFromState(db, { business_segment_id: b.business_segment_id, business_segment: b.business_segment }, { allowInactive: false });
    if (!segRes.ok) return { ok: false, status: 400, detail: segRes.error };
    businessSegmentId = segRes.segment.id;
    businessSegment = segRes.segment.name;
  }

  let revenueType = mapServiceTypeToRevenueType(serviceType);
  if (b.revenue_type !== undefined && String(b.revenue_type || "").trim() !== "") {
    const revRes = validateRevenueType(b.revenue_type, { required: false });
    if (!revRes.ok) return { ok: false, status: 400, detail: revRes.error };
    revenueType = revRes.value;
  }
  const industry = b.industry !== undefined ? String(b.industry || "").trim() : (matchedAmc?.industry ?? linkedOrder?.industry ?? cust.industry ?? "");

  const respHours = Number(matchedAmc?.response_sla_hours || (effPriority === "CRITICAL" ? 2 : effPriority === "HIGH" ? 4 : 8));
  const resHours = Number(matchedAmc?.resolution_target_hours || (effPriority === "CRITICAL" ? 8 : effPriority === "HIGH" ? 24 : 48));

  const coordinatorId = b.assigned_coordinator_id
    ? Number(b.assigned_coordinator_id)
    : matchedAmc?.service_coordinator_id || ctx?.user?.id || null;
  const engineerId = b.assigned_engineer_id
    ? Number(b.assigned_engineer_id)
    : matchedAmc?.assigned_engineer_id || null;

  const row = {
    id: nextId(),
    so_no: soNo,
    request_date: b.request_date || nowIso.slice(0, 10),
    request_time: b.request_time || nowIso.slice(11, 16),
    customer_id: customerId,
    customer_name: cust.name,
    customer_contact_person: b.customer_contact_person || cust.contact_person || "",
    contact_phone: b.contact_phone || cust.contact_phone || "",
    contact_email: b.contact_email || cust.contact_email || "",
    order_id: b.order_id ? Number(b.order_id) : (matchedAmc?.order_id || null),
    project_code: b.project_code || matchedAmc?.project_code || linkedOrder?.project_code || "",
    project_name: b.project_name || matchedAmc?.project_name || linkedOrder?.project_name || "",
    plant_name: b.plant_name || matchedAmc?.plant_name || "",
    site_address: b.site_address || matchedAmc?.service_address || eq?.installed_location || cust.shipping_address || cust.address || "",
    business_segment_id: businessSegmentId,
    business_segment: businessSegment,
    industry,
    revenue_type: revenueType,
    equipment_id: eq?.id || eqId || null,
    equipment_name: b.equipment_name || eq?.equipment_name || "",
    equipment_serial_no: b.equipment_serial_no || eq?.serial_number || "",
    amc_contract_id: coverageInfo.amc_contract_id || null,
    amc_no: coverageInfo.amc_no || null,
    amc_type: coverageInfo.amc_type || null,
    amc_start_date: coverageInfo.amc_start_date || null,
    amc_end_date: coverageInfo.amc_end_date || null,
    amc_validity_status: coverageInfo.amc_validity_status,
    warranty_cert_id: coverageInfo.warranty_cert_id || null,
    service_type: serviceType,
    priority: effPriority,
    complaint_description: b.complaint_description || b.description || "",
    requested_visit_date: b.requested_visit_date || nowIso.slice(0, 10),
    assigned_coordinator_id: coordinatorId,
    assigned_engineer_id: engineerId,
    department_code: "SRV",
    coverage_status: coverageInfo.coverage_status,
    coverage_reason: coverageInfo.reason,
    spares_covered: Boolean(coverageInfo.spares_covered),
    chargeable: Boolean(coverageInfo.chargeable),
    commercial_review_status: coverageInfo.commercial_review_status,
    paid_service_approved: !coverageInfo.chargeable,
    sla_response_due_at: new Date(now.getTime() + respHours * 3600000).toISOString(),
    sla_resolution_due_at: new Date(now.getTime() + resHours * 3600000).toISOString(),
    first_response_at: null,
    status: engineerId ? "ASSIGNED" : coverageInfo.chargeable ? "COMMERCIAL_REVIEW" : "OPEN",
    diagnosis: "",
    work_performed: "",
    pending_work: "",
    service_remarks: "",
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  db.serviceOrders.unshift(row);
  if (engineerId) {
    notifyDepartmentOrUser({
      title: `Service Order ${row.so_no} Assigned`,
      body: `${row.customer_name} · ${row.service_type.replace(/_/g, " ")} (${row.priority})`,
      module: "service",
      event: "SO_ASSIGNED",
      severity: effPriority === "CRITICAL" ? "CRITICAL" : "INFO",
      target_department: "SRV",
      target_user_id: engineerId,
      link_path: "/service-engineer",
      actor: ctx?.user,
    });
  }
  addAudit(ctx?.user, "service", "CREATE_SERVICE_ORDER", row.so_no, null, null, { coverage_status: row.coverage_status, amc_no: row.amc_no, chargeable: row.chargeable }, null, ctx?.ip);
  saveNow();
  return { ok: true, service_order: serializeServiceOrder(row) };
}

function assignOrReassignEngineer({ soId, payload = {}, ctx = {} }) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return { ok: false, status: 404, detail: "Service Order not found." };
  const b = payload || {};
  const toEngineerId = Number(b.assigned_engineer_id || b.to_engineer_id);
  const eng = userById(toEngineerId);
  if (!eng || !eng.is_active) return { ok: false, status: 400, detail: "Valid active Engineer is required." };

  const nowIso = new Date().toISOString();
  const isFirstAssign = !so.assigned_engineer_id;
  const isManager = Boolean(ctx?.isAdmin?.() || ctx?.role?.level === "HEAD" || ctx?.can?.("service", "approve"));

  if (isFirstAssign || Number(so.assigned_engineer_id) === toEngineerId) {
    so.assigned_engineer_id = toEngineerId;
    if (b.assigned_coordinator_id) so.assigned_coordinator_id = Number(b.assigned_coordinator_id);
    if (b.planned_visit_date) so.planned_visit_date = b.planned_visit_date;
    if (b.expected_completion_date) so.expected_completion_date = b.expected_completion_date;
    if (b.engineer_instructions !== undefined) so.engineer_instructions = b.engineer_instructions;
    if (so.status === "OPEN" || so.status === "COMMERCIAL_REVIEW") so.status = "ASSIGNED";
    so.updated_at = nowIso;
    notifyDepartmentOrUser({
      title: `Assigned Service Job ${so.so_no}`,
      body: `${so.customer_name} · Visit ${so.planned_visit_date || "TBD"}`,
      module: "service",
      event: "SO_ASSIGNED",
      target_department: "SRV",
      target_user_id: toEngineerId,
      link_path: "/service-engineer",
      actor: ctx?.user,
    });
    addAudit(ctx?.user, "service", "ASSIGN_ENGINEER", so.so_no, null, null, { assigned_engineer_id: toEngineerId }, b.reason || null, ctx?.ip);
    saveNow();
    return { ok: true, mode: "ASSIGNED", service_order: serializeServiceOrder(so) };
  }

  // Reassignment requires Manager/Admin approval
  db.serviceOrderReassignments = db.serviceOrderReassignments || [];
  const reassignRec = {
    id: nextId(),
    service_order_id: so.id,
    from_engineer_id: so.assigned_engineer_id,
    from_engineer_name: userById(so.assigned_engineer_id)?.full_name || "Engineer",
    to_engineer_id: toEngineerId,
    to_engineer_name: eng.full_name,
    requested_by: ctx?.user?.id || null,
    approved_by: isManager ? ctx?.user?.id || null : null,
    status: isManager ? "APPROVED" : "PENDING_APPROVAL",
    reason: String(b.reason || "Workload / Skill reassignment"),
    planned_visit_date: b.planned_visit_date || so.planned_visit_date || null,
    expected_completion_date: b.expected_completion_date || so.expected_completion_date || null,
    engineer_instructions: b.engineer_instructions || "",
    created_at: nowIso,
    decided_at: isManager ? nowIso : null,
  };
  db.serviceOrderReassignments.unshift(reassignRec);

  if (isManager) {
    so.assigned_engineer_id = toEngineerId;
    if (b.planned_visit_date) so.planned_visit_date = b.planned_visit_date;
    if (b.expected_completion_date) so.expected_completion_date = b.expected_completion_date;
    if (b.engineer_instructions !== undefined) so.engineer_instructions = b.engineer_instructions;
    so.updated_at = nowIso;
    notifyDepartmentOrUser({
      title: `Reassigned Service Job ${so.so_no}`,
      body: `Reassigned to ${eng.full_name} (${reassignRec.reason})`,
      module: "service",
      event: "SO_REASSIGNED",
      target_department: "SRV",
      target_user_id: toEngineerId,
      link_path: "/service-engineer",
      actor: ctx?.user,
    });
  }
  addAudit(ctx?.user, "service", "REASSIGN_REQUEST", so.so_no, null, { from: reassignRec.from_engineer_id }, { to: toEngineerId, status: reassignRec.status }, reassignRec.reason, ctx?.ip);
  saveNow();
  return { ok: true, mode: reassignRec.status, reassignment: reassignRec, service_order: serializeServiceOrder(so) };
}

function decideEngineerReassignment({ reassignId, approve = true, remarks = "", ctx = {} }) {
  const r = (db.serviceOrderReassignments || []).find((x) => Number(x.id) === Number(reassignId));
  if (!r) return { ok: false, status: 404, detail: "Reassignment request not found." };
  if (!(ctx?.isAdmin?.() || ctx?.role?.level === "HEAD" || ctx?.can?.("service", "approve"))) {
    return { ok: false, status: 403, detail: "Manager or Admin approval required." };
  }
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(r.service_order_id));
  const nowIso = new Date().toISOString();
  r.status = approve ? "APPROVED" : "REJECTED";
  r.approved_by = ctx?.user?.id || null;
  r.decision_remarks = remarks || "";
  r.decided_at = nowIso;
  if (approve && so) {
    so.assigned_engineer_id = r.to_engineer_id;
    if (r.planned_visit_date) so.planned_visit_date = r.planned_visit_date;
    if (r.expected_completion_date) so.expected_completion_date = r.expected_completion_date;
    so.updated_at = nowIso;
  }
  addAudit(ctx?.user, "service", approve ? "APPROVE_REASSIGNMENT" : "REJECT_REASSIGNMENT", so?.so_no || String(r.service_order_id), null, null, r, remarks, ctx?.ip);
  saveNow();
  return { ok: true, reassignment: r, service_order: so ? serializeServiceOrder(so) : null };
}

// ============================================================================
// PHASE 4: FIELD PORTAL, STORES SPARES, BACKUP VAULT, OTP CLOSURE & BILLING
// ============================================================================
function recordFieldAction({ soId, action, payload = {}, ctx = {} }) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return { ok: false, status: 404, detail: "Service Order not found." };
  const b = payload || {};
  const nowIso = new Date().toISOString();
  db.serviceOrderVisits = db.serviceOrderVisits || [];

  const act = String(action || "").toUpperCase();
  if (act === "ACCEPT") {
    so.engineer_accepted_at = nowIso;
    if (!so.first_response_at) so.first_response_at = nowIso;
    so.status = "ASSIGNED";
  } else if (act === "CHECK_IN") {
    if (!so.first_response_at) so.first_response_at = nowIso;
    const visit = {
      id: nextId(),
      service_order_id: so.id,
      engineer_id: ctx?.user?.id || so.assigned_engineer_id,
      visit_no: `SV-${so.so_no}-${(db.serviceOrderVisits.filter((v) => v.service_order_id === so.id).length + 1)}`,
      planned_date: so.planned_visit_date || nowIso.slice(0, 10),
      check_in_at: nowIso,
      check_in_location: b.location || so.site_address || "",
      status: "CHECKED_IN",
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.serviceOrderVisits.unshift(visit);
    so.status = "CHECKED_IN";
  } else if (act === "WORK_UPDATE") {
    if (b.diagnosis !== undefined) so.diagnosis = b.diagnosis;
    if (b.work_performed !== undefined) so.work_performed = b.work_performed;
    if (b.pending_work !== undefined) so.pending_work = b.pending_work;
    if (b.service_remarks !== undefined) so.service_remarks = b.service_remarks;
    const latestVisit = db.serviceOrderVisits.find((v) => Number(v.service_order_id) === Number(so.id) && v.status !== "COMPLETED");
    if (latestVisit) {
      latestVisit.diagnosis = so.diagnosis;
      latestVisit.work_performed = so.work_performed;
      latestVisit.pending_work = so.pending_work;
      latestVisit.remarks = so.service_remarks;
      latestVisit.updated_at = nowIso;
    }
    so.status = "IN_PROGRESS";
  } else if (act === "CHECK_OUT" || act === "SUBMIT_FOR_APPROVAL") {
    const latestVisit = db.serviceOrderVisits.find((v) => Number(v.service_order_id) === Number(so.id) && !v.check_out_at);
    if (latestVisit) {
      latestVisit.check_out_at = nowIso;
      latestVisit.diagnosis = b.diagnosis ?? so.diagnosis;
      latestVisit.work_performed = b.work_performed ?? so.work_performed;
      latestVisit.pending_work = b.pending_work ?? so.pending_work;
      latestVisit.remarks = b.service_remarks ?? so.service_remarks;
      latestVisit.status = "COMPLETED";
      latestVisit.updated_at = nowIso;
    }
    if (b.diagnosis !== undefined) so.diagnosis = b.diagnosis;
    if (b.work_performed !== undefined) so.work_performed = b.work_performed;
    if (b.pending_work !== undefined) so.pending_work = b.pending_work;
    if (b.service_remarks !== undefined) so.service_remarks = b.service_remarks;
    so.status = "PENDING_APPROVAL";
  }
  so.updated_at = nowIso;
  addAudit(ctx?.user, "service", `FIELD_${act}`, so.so_no, null, null, { status: so.status }, null, ctx?.ip);
  saveNow();
  return { ok: true, service_order: serializeServiceOrder(so) };
}

function requestServiceSpares({ soId, items = [], ctx = {} }) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return { ok: false, status: 404, detail: "Service Order not found." };
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, status: 400, detail: "At least one spare part item is required." };
  }
  db.serviceOrderSpares = db.serviceOrderSpares || [];
  const nowIso = new Date().toISOString();
  const created = [];

  for (const it of items) {
    const inv = (db.inventoryItems || []).find(
      (i) => !i.deleted_at && (Number(i.id) === Number(it.inventory_item_id) || (it.item_code && String(i.item_code).toLowerCase() === String(it.item_code).toLowerCase()))
    );
    if (!inv) return { ok: false, status: 400, detail: `Inventory item not found for spare request.` };
    const reqQty = Number(it.qty_requested ?? it.qty ?? 0);
    if (!Number.isFinite(reqQty) || reqQty <= 0) return { ok: false, status: 400, detail: "Requested quantity must be > 0." };

    const rec = {
      id: nextId(),
      service_order_id: so.id,
      inventory_item_id: inv.id,
      item_code: inv.item_code,
      item_name: inv.name,
      qty_requested: reqQty,
      qty_issued: 0,
      qty_consumed: 0,
      qty_returned: 0,
      unit: inv.unit || "Nos",
      unit_price: Number(it.unit_price ?? inv.standard_cost ?? 0),
      chargeable: it.chargeable !== undefined ? Boolean(it.chargeable) : !so.spares_covered,
      stores_status: "REQUESTED",
      remarks: it.remarks || "",
      created_at: nowIso,
    };
    db.serviceOrderSpares.unshift(rec);
    created.push(rec);
  }
  so.status = "SPARES_REQUESTED";
  so.updated_at = nowIso;
  notifyDepartmentOrUser({
    title: `Spares Requested for ${so.so_no}`,
    body: `${created.length} spare line(s) awaiting Stores Issue approval`,
    module: "inventory",
    event: "SO_SPARES_REQUEST",
    target_department: "STR",
    link_path: "/service",
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "service", "REQUEST_SPARES", so.so_no, null, null, { count: created.length }, null, ctx?.ip);
  saveNow();
  return { ok: true, items: created, service_order: serializeServiceOrder(so) };
}

function issueServiceSpares({ spareId, qtyIssued = null, ctx = {} }) {
  if (!(ctx?.isAdmin?.() || ctx?.dept?.code === "STR" || ctx?.can?.("inventory", "edit") || ctx?.can?.("inventory", "approve"))) {
    return { ok: false, status: 403, detail: "Stores / Inventory permission required to approve and issue spares." };
  }
  const sp = (db.serviceOrderSpares || []).find((x) => Number(x.id) === Number(spareId));
  if (!sp) return { ok: false, status: 404, detail: "Spare request line not found." };
  if (sp.stores_status === "ISSUED" || sp.stores_status === "PARTIALLY_RETURNED") {
    return { ok: false, status: 400, detail: "Spare line already issued from Stores." };
  }
  const inv = (db.inventoryItems || []).find((i) => Number(i.id) === Number(sp.inventory_item_id));
  if (!inv) return { ok: false, status: 404, detail: "Linked inventory item missing." };

  const qty = Number(qtyIssued ?? sp.qty_requested);
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, status: 400, detail: "Issued quantity must be > 0." };
  if (Number(inv.current_stock || 0) < qty) {
    return { ok: false, status: 400, detail: `Insufficient stock for ${inv.item_code} (${inv.name}): available ${inv.current_stock || 0}, requested ${qty}.` };
  }

  const nowIso = new Date().toISOString();
  inv.current_stock = Number((Number(inv.current_stock || 0) - qty).toFixed(4));
  inv.updated_at = nowIso;
  sp.qty_issued = qty;
  sp.qty_consumed = qty;
  sp.stores_status = "ISSUED";
  sp.issued_by = ctx?.user?.id || null;
  sp.issued_at = nowIso;

  db.stockMovements = db.stockMovements || [];
  db.stockMovements.unshift({
    id: nextId(),
    item_id: inv.id,
    item_code: inv.item_code,
    movement_type: "OUT",
    qty: -qty,
    reference_type: "SERVICE_SPARE_ISSUE",
    reference_id: sp.service_order_id,
    remarks: `Issued spare for Service Order #${sp.service_order_id}`,
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
  });

  addAudit(ctx?.user, "inventory", "ISSUE_SERVICE_SPARE", inv.item_code, null, null, { service_order_id: sp.service_order_id, qty_issued: qty }, null, ctx?.ip);
  saveNow();
  return { ok: true, spare: sp, inventory_stock: inv.current_stock };
}

function returnServiceSpares({ spareId, qtyReturned, ctx = {} }) {
  if (!(ctx?.isAdmin?.() || ctx?.dept?.code === "STR" || ctx?.dept?.code === "SRV" || ctx?.can?.("inventory", "edit"))) {
    return { ok: false, status: 403, detail: "Stores/Service permission required." };
  }
  const sp = (db.serviceOrderSpares || []).find((x) => Number(x.id) === Number(spareId));
  if (!sp) return { ok: false, status: 404, detail: "Spare line not found." };
  const retQty = Number(qtyReturned || 0);
  const maxReturnable = Math.max(0, Number(sp.qty_issued || 0) - Number(sp.qty_returned || 0));
  if (!Number.isFinite(retQty) || retQty <= 0 || retQty > maxReturnable) {
    return { ok: false, status: 400, detail: `Return qty must be > 0 and <= ${maxReturnable}.` };
  }
  const inv = (db.inventoryItems || []).find((i) => Number(i.id) === Number(sp.inventory_item_id));
  const nowIso = new Date().toISOString();
  if (inv) {
    inv.current_stock = Number((Number(inv.current_stock || 0) + retQty).toFixed(4));
    inv.updated_at = nowIso;
    db.stockMovements = db.stockMovements || [];
    db.stockMovements.unshift({
      id: nextId(),
      item_id: inv.id,
      item_code: inv.item_code,
      movement_type: "IN",
      qty: retQty,
      reference_type: "SERVICE_SPARE_RETURN",
      reference_id: sp.service_order_id,
      remarks: `Returned unused spare from Service Order #${sp.service_order_id}`,
      created_by: ctx?.user?.id || null,
      created_at: nowIso,
    });
  }
  sp.qty_returned = Number((Number(sp.qty_returned || 0) + retQty).toFixed(4));
  sp.qty_consumed = Math.max(0, Number((Number(sp.qty_issued || 0) - sp.qty_returned).toFixed(4)));
  sp.stores_status = sp.qty_returned >= sp.qty_issued ? "RETURNED" : "PARTIALLY_RETURNED";
  sp.returned_at = nowIso;
  addAudit(ctx?.user, "inventory", "RETURN_SERVICE_SPARE", inv?.item_code || String(sp.inventory_item_id), null, null, { qty_returned: retQty, qty_consumed: sp.qty_consumed }, null, ctx?.ip);
  saveNow();
  return { ok: true, spare: sp, inventory_stock: inv?.current_stock ?? null };
}

function uploadPlcScadaBackup({ soId = null, file, metadata = {}, ctx = {} }) {
  if (!file || !file.buffer) return { ok: false, status: 400, detail: "Backup file is required." };
  const ext = path.extname(String(file.originalname || "")).toLowerCase();
  if (BLOCKED_EXECUTABLE_EXT.has(ext)) {
    return { ok: false, status: 400, detail: `Executable/script extension "${ext}" is blocked from the PLC/SCADA Backup Vault.` };
  }

  db.plcScadaBackups = db.plcScadaBackups || [];
  const so = soId ? (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId)) : null;
  const backupType = String(metadata.backup_type || "PLC").toUpperCase();
  const effType = BACKUP_TYPES.includes(backupType) ? backupType : "PLC";
  const systemName = String(metadata.system_name || so?.equipment_name || "Control System").trim();
  const equipmentId = metadata.equipment_id ? Number(metadata.equipment_id) : so?.equipment_id || null;
  const amcId = metadata.amc_contract_id ? Number(metadata.amc_contract_id) : so?.amc_contract_id || null;
  const customerId = metadata.customer_id ? Number(metadata.customer_id) : so?.customer_id || null;

  const prior = db.plcScadaBackups.filter(
    (b) =>
      String(b.backup_type) === effType &&
      ((equipmentId && Number(b.equipment_id) === equipmentId) ||
        (!equipmentId && Number(b.service_order_id) === Number(soId) && String(b.system_name || "").toLowerCase() === systemName.toLowerCase()))
  );
  const nextVer = prior.reduce((m, x) => Math.max(m, Number(x.version_no || 0)), 0) + 1;
  for (const p of prior) p.is_latest = false;

  const stored = saveUploadBuffer("service", file.originalname, file.buffer);
  const rec = {
    id: nextId(),
    service_order_id: so?.id || (soId ? Number(soId) : null),
    amc_contract_id: amcId,
    customer_id: customerId,
    equipment_id: equipmentId,
    backup_type: effType,
    system_name: systemName,
    controller_model: metadata.controller_model || "",
    version_no: nextVer,
    change_summary: metadata.change_summary || "",
    original_filename: stored.originalFilename,
    mime_type: file.mimetype || "application/octet-stream",
    file_size: stored.fileSize,
    rel_path: stored.relPath,
    sha256: stored.sha256,
    is_latest: true,
    uploaded_by: ctx?.user?.id || null,
    uploaded_by_name: ctx?.user?.full_name || "Engineer",
    uploaded_at: new Date().toISOString(),
  };
  db.plcScadaBackups.unshift(rec);
  addAudit(ctx?.user, "service", "UPLOAD_PLC_SCADA_BACKUP", `${systemName} v${nextVer}`, so?.so_no || null, null, { backup_type: effType, sha256: stored.sha256 }, rec.change_summary, ctx?.ip);
  saveNow();
  return { ok: true, backup: rec };
}

function getPlcScadaBackupDownload({ backupId, ctx = {} }) {
  const b = (db.plcScadaBackups || []).find((x) => Number(x.id) === Number(backupId));
  if (!b) return { ok: false, status: 404, detail: "Backup version not found." };
  if (!(ctx?.isAdmin?.() || ctx?.can?.("service", "download") || ["SRV", "ENG", "MGT", "ITA"].includes(ctx?.dept?.code))) {
    return { ok: false, status: 403, detail: "Permission denied: Service/Engineering/Admin access required to download PLC/SCADA backups." };
  }
  const absPath = readStoredFile(b.rel_path);
  if (!absPath) return { ok: false, status: 404, detail: "Backup file missing on storage." };
  return { ok: true, backup: b, absPath };
}

// Customer OTP Closure (HMAC-SHA256 + per-OTP salt; OTP shown ONLY to Customer Portal, never to Engineers)
function computeOtpHash(otpPlain, salt) {
  const secret = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET || "ability-service-otp-hmac-key";
  return crypto.createHmac("sha256", secret).update(`${salt}:${String(otpPlain).trim()}`).digest("hex");
}

function generateCustomerClosureOtp({ soId, ttlMinutes = 30, ctx = {} }) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return { ok: false, status: 404, detail: "Service Order not found." };

  db.serviceClosureOtps = db.serviceClosureOtps || [];
  // Supersede prior ACTIVE or LOCKED OTPs when an authorized coordinator/admin issues a fresh OTP
  for (const prev of db.serviceClosureOtps) {
    if (Number(prev.service_order_id) === Number(so.id) && ["ACTIVE", "LOCKED"].includes(prev.status)) {
      prev.status = "SUPERSEDED";
    }
  }

  const otpPlain = String(crypto.randomInt(100000, 999999));
  const salt = crypto.randomBytes(16).toString("hex");
  const otpHash = computeOtpHash(otpPlain, salt);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Number(ttlMinutes || 30) * 60000).toISOString();

  const portalUsers = (db.portalUsers || []).filter((u) => u.is_active !== false && Number(u.customer_id) === Number(so.customer_id));

  const otpRec = {
    id: nextId(),
    service_order_id: so.id,
    so_no: so.so_no,
    customer_id: so.customer_id,
    portal_user_id: portalUsers[0]?.id || null,
    otp_salt: salt,
    otp_hash: otpHash,
    // Delivered securely ONLY to Customer Portal endpoint (/api/portal/service-orders/otp)
    portal_delivery_code: otpPlain,
    expires_at: expiresAt,
    attempts: 0,
    max_attempts: 5,
    status: "ACTIVE",
    created_by: ctx?.user?.id || null,
    created_at: now.toISOString(),
  };
  db.serviceClosureOtps.unshift(otpRec);

  // Do NOT include otpPlain inside audit or internal notifications!
  addAudit(ctx?.user, "service", "ISSUE_CLOSURE_OTP", so.so_no, null, null, { otp_id: otpRec.id, expires_at: expiresAt }, "Issued Customer Closure OTP to Customer Portal", ctx?.ip);
  saveNow();

  return {
    ok: true,
    otp_id: otpRec.id,
    so_no: so.so_no,
    expires_at: expiresAt,
    customer_portal_recipients: portalUsers.length,
    message: "6-digit Customer Closure OTP generated and delivered exclusively to Customer Portal.",
  };
}

function getCustomerPortalOtps({ customerId }) {
  const nowIso = new Date().toISOString();
  return (db.serviceClosureOtps || [])
    .filter((o) => Number(o.customer_id) === Number(customerId) && o.status === "ACTIVE" && o.expires_at >= nowIso)
    .map((o) => ({
      id: o.id,
      service_order_id: o.service_order_id,
      so_no: o.so_no,
      otp: o.portal_delivery_code,
      expires_at: o.expires_at,
      attempts: o.attempts,
      max_attempts: o.max_attempts,
      created_at: o.created_at,
    }));
}

function verifyCustomerClosureOtp({ soId, otp, managerOverride = false, exceptionReason = "", ctx = {} }) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return { ok: false, status: 404, detail: "Service Order not found." };
  const nowIso = new Date().toISOString();

  if (managerOverride) {
    const isManager = Boolean(ctx?.isAdmin?.() || ctx?.role?.level === "HEAD" || ctx?.can?.("service", "approve"));
    const cleanReason = String(exceptionReason || "").trim();
    if (!isManager || cleanReason.length < 8) {
      return { ok: false, status: 403, detail: "Only Service Head / Management / Admin can apply Exception Closure with a reason (min 8 chars)." };
    }
    so.status = "CLOSED";
    so.closure_mode = "MANAGER_EXCEPTION_OVERRIDE";
    so.closure_exception_reason = cleanReason;
    so.closed_at = nowIso;
    so.closed_by = ctx?.user?.id || null;
    so.updated_at = nowIso;
    addAudit(ctx?.user, "service", "SO_EXCEPTION_CLOSE", so.so_no, null, null, { closure_mode: so.closure_mode }, cleanReason, ctx?.ip);
    saveNow();
    return { ok: true, closure_mode: so.closure_mode, service_order: serializeServiceOrder(so) };
  }

  const latestOtp = (db.serviceClosureOtps || []).find(
    (o) => Number(o.service_order_id) === Number(so.id) && ["ACTIVE", "LOCKED"].includes(o.status)
  );
  if (!latestOtp) {
    return { ok: false, status: 400, detail: "No active closure OTP found for this Service Order. Request an OTP first." };
  }
  if (latestOtp.status === "LOCKED" || latestOtp.attempts >= latestOtp.max_attempts) {
    latestOtp.status = "LOCKED";
    return { ok: false, status: 429, detail: "Closure OTP locked after 5 failed attempts. Re-issue OTP or use Manager Exception Override." };
  }
  if (latestOtp.expires_at < nowIso) {
    latestOtp.status = "EXPIRED";
    saveNow();
    return { ok: false, status: 400, detail: "Closure OTP has expired. Issue a new OTP." };
  }

  const candidateHash = computeOtpHash(otp, latestOtp.otp_salt);
  const match =
    candidateHash.length === latestOtp.otp_hash.length &&
    crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(latestOtp.otp_hash));

  if (!match) {
    latestOtp.attempts += 1;
    if (latestOtp.attempts >= latestOtp.max_attempts) {
      latestOtp.status = "LOCKED";
      saveNow();
      return { ok: false, status: 429, detail: "Invalid OTP. Maximum 5 attempts reached — OTP is now LOCKED." };
    }
    saveNow();
    return {
      ok: false,
      status: 400,
      detail: `Invalid OTP (${latestOtp.max_attempts - latestOtp.attempts} attempt(s) remaining).`,
    };
  }

  latestOtp.status = "VERIFIED";
  latestOtp.verified_at = nowIso;
  latestOtp.verified_by = ctx?.user?.id || null;
  so.status = "CLOSED";
  so.closure_mode = "CUSTOMER_OTP_VERIFIED";
  so.closed_at = nowIso;
  so.closed_by = ctx?.user?.id || null;
  so.updated_at = nowIso;
  addAudit(ctx?.user, "service", "SO_OTP_VERIFIED_CLOSE", so.so_no, null, null, { otp_id: latestOtp.id }, "Closed after Customer OTP verification", ctx?.ip);
  saveNow();
  return { ok: true, closure_mode: so.closure_mode, service_order: serializeServiceOrder(so) };
}

function generateServiceBilling({ soId, payload = {}, ctx = {} }) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return { ok: false, status: 404, detail: "Service Order not found." };
  const b = payload || {};
  const docType = String(b.doc_type || "INVOICE").toUpperCase();
  if (!["QUOTATION", "INVOICE"].includes(docType)) {
    return { ok: false, status: 400, detail: "doc_type must be QUOTATION or INVOICE." };
  }

  const chargeableSpares = (db.serviceOrderSpares || []).filter(
    (sp) => Number(sp.service_order_id) === Number(so.id) && sp.chargeable && Number(sp.qty_consumed || 0) > 0
  );
  const sparesAmount = round2(
    b.spares_amount ?? chargeableSpares.reduce((s, sp) => s + Number(sp.qty_consumed || 0) * Number(sp.unit_price || 0), 0)
  );
  const labourAmount = round2(b.labour_amount ?? (so.chargeable ? 3500 : 0));
  const travelAmount = round2(b.travel_amount ?? 0);
  const otherAmount = round2(b.other_amount ?? 0);
  const subtotal = round2(labourAmount + sparesAmount + travelAmount + otherAmount);
  const gstPercent = Number(b.gst_percent ?? 18);
  const taxAmount = round2((subtotal * gstPercent) / 100);
  const grandTotal = round2(subtotal + taxAmount);

  const nowIso = new Date().toISOString();
  const soSer = serializeServiceOrder(so);
  let invoice = null;
  let quotation = null;

  if (docType === "INVOICE") {
    db.invoices = db.invoices || [];
    invoice = {
      id: nextId(),
      invoice_no: nextSeq("INVOICE", getDefaultFyCode()),
      customer_id: so.customer_id,
      order_id: so.order_id || null,
      service_order_id: so.id,
      amc_contract_id: so.amc_contract_id || null,
      business_segment_id: b.business_segment_id ?? soSer.business_segment_id ?? null,
      business_segment: b.business_segment ?? soSer.business_segment ?? null,
      industry: b.industry ?? soSer.industry ?? "",
      revenue_type: b.revenue_type ?? soSer.revenue_type ?? "Service",
      project_name: soSer.project_name || "",
      invoice_date: b.invoice_date || nowIso.slice(0, 10),
      due_date: b.due_date || addDaysIso(nowIso.slice(0, 10), 30),
      currency: "INR",
      subtotal,
      tax_amount: taxAmount,
      grand_total: grandTotal,
      paid_amount: 0,
      received_amount: 0,
      status: "UNPAID",
      workflow_status: "GENERATED",
      notes: b.notes || `Chargeable service & spares for ${so.so_no}`,
      created_by: ctx?.user?.id || null,
      created_at: nowIso,
    };
    db.invoices.unshift(invoice);
  } else {
    db.quotations = db.quotations || [];
    const qNo = nextSeq("QUOTATION", getDefaultFyCode());
    quotation = {
      id: nextId(),
      quotation_no: qNo,
      quote_no: qNo,
      customer_id: so.customer_id,
      service_order_id: so.id,
      business_segment_id: b.business_segment_id ?? soSer.business_segment_id ?? null,
      business_segment: b.business_segment ?? soSer.business_segment ?? null,
      industry: b.industry ?? soSer.industry ?? "",
      revenue_type: b.revenue_type ?? soSer.revenue_type ?? "Service",
      project_name: soSer.project_name || "",
      subject: `Paid Service Quote — ${so.so_no}`,
      subtotal,
      tax_amount: taxAmount,
      grand_total: grandTotal,
      total_amount: grandTotal,
      status: "DRAFT",
      created_by: ctx?.user?.id || null,
      created_at: nowIso,
    };
    db.quotations.unshift(quotation);
  }

  db.serviceOrderCharges = db.serviceOrderCharges || [];
  const charge = {
    id: nextId(),
    service_order_id: so.id,
    doc_type: docType,
    invoice_id: invoice?.id || null,
    quotation_id: quotation?.id || null,
    labour_amount: labourAmount,
    spares_amount: sparesAmount,
    travel_amount: travelAmount,
    other_amount: otherAmount,
    subtotal,
    gst_percent: gstPercent,
    tax_amount: taxAmount,
    grand_total: grandTotal,
    status: "GENERATED",
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
  };
  db.serviceOrderCharges.unshift(charge);
  addAudit(ctx?.user, "service", `GENERATE_SERVICE_${docType}`, so.so_no, null, null, { grand_total: grandTotal }, null, ctx?.ip);
  saveNow();
  return { ok: true, charge, invoice, quotation };
}

async function generateServiceOrderReportPdf(soId) {
  const so = (db.serviceOrders || []).find((s) => Number(s.id) === Number(soId) && !s.deleted_at);
  if (!so) return null;
  const full = serializeServiceOrder(so);
  const items = (full.spares || []).map((sp) => ({
    description: `${sp.item_code || ""} ${sp.item_name} (${sp.chargeable ? "Chargeable" : "Covered"})`.trim(),
    qty: Number(sp.qty_consumed || sp.qty_issued || sp.qty_requested || 0),
    unit: sp.unit || "Nos",
    unit_price: sp.chargeable ? Number(sp.unit_price || 0) : 0,
    line_total: sp.chargeable ? round2(Number(sp.qty_consumed || sp.qty_issued || 0) * Number(sp.unit_price || 0)) : 0,
  }));
  const notes = [
    `Service Type: ${full.service_type} | Priority: ${full.priority} | Coverage: ${full.coverage_status}`,
    full.amc_no ? `AMC Contract: ${full.amc_no} (${full.amc_start_date} to ${full.amc_end_date})` : "AMC: Non-AMC / Direct",
    `Equipment: ${full.equipment_name || "—"} (S/N: ${full.equipment_serial_no || "—"})`,
    `Complaint: ${full.complaint_description || "—"}`,
    `Diagnosis: ${full.diagnosis || "—"}`,
    `Work Performed: ${full.work_performed || "—"}`,
    `Closure Mode: ${full.closure_mode || full.status}`,
  ].join("\n");
  return generateStandardDocPdf({
    docTitle: "FIELD SERVICE REPORT",
    docNo: full.so_no,
    docDate: full.request_date || todayIso(),
    status: full.status,
    partyLabel: "Customer & Site",
    partyName: `${full.customer_name} (${full.site_address || "Main Site"})`,
    items,
    totals: [],
    notes,
  });
}

module.exports = {
  AMC_TYPES,
  AMC_STATUSES,
  RENEWAL_STATUSES,
  SERVICE_ORDER_TYPES,
  SERVICE_PRIORITIES,
  SERVICE_STATUSES,
  BACKUP_TYPES,
  COVERAGE_KEYS,
  normalizeCoverage,
  getEffectiveAmcStatus,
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
};
