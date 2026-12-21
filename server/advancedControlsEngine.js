"use strict";

const { db, nextId, addAudit, saveNow } = require("./store");
const { custById, userById } = require("./security");

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function daysBetween(d1, d2) {
  if (!d1 || !d2) return 0;
  const t1 = new Date(`${String(d1).slice(0, 10)}T00:00:00Z`).getTime();
  const t2 = new Date(`${String(d2).slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 0;
  return Math.round((t2 - t1) / 86400000);
}

// ============================================================================
// 1. AUTOMATED SLA & ESCALATION ENGINE
// ============================================================================
function createEscalationTaskAndLog({ entityType, entityId, entityRef, bucket, title, description, deptCode, priority, assigneeId, linkPath, ctx }) {
  db.slaEscalationLogs = db.slaEscalationLogs || [];
  db.internalTasks = db.internalTasks || [];
  db.notifications = db.notifications || [];

  const today = todayIso();
  const already = db.slaEscalationLogs.some(
    (l) =>
      String(l.entity_type) === entityType &&
      Number(l.entity_id) === Number(entityId) &&
      String(l.sla_bucket) === bucket &&
      String(l.escalation_date) === today
  );
  if (already) return null;

  const nowIso = new Date().toISOString();
  const taskNo = `SLA-${today.replace(/-/g, "")}-${String(nextId()).padStart(4, "0")}`;
  const task = {
    id: nextId(),
    task_no: taskNo,
    title,
    description,
    department_code: deptCode || "MGT",
    priority: priority || "HIGH",
    status: "OPEN",
    due_date: today,
    assigned_to_user_id: assigneeId || null,
    created_by: ctx?.user?.id || null,
    source_type: entityType,
    source_id: entityId,
    source_ref: entityRef,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.internalTasks.unshift(task);

  const notif = {
    id: nextId(),
    created_at: nowIso,
    severity: priority === "CRITICAL" ? "CRITICAL" : "WARNING",
    module: entityType === "SERVICE_ORDER" ? "service" : entityType === "PURCHASE_ORDER" ? "purchase_orders" : "orders",
    event: `SLA_${bucket}`,
    title,
    body: description,
    link_path: linkPath || "/tasks",
    target_department: deptCode || "MGT",
    target_user_id: assigneeId || null,
    is_read: false,
    read_at: null,
  };
  db.notifications.unshift(notif);

  const log = {
    id: nextId(),
    entity_type: entityType,
    entity_id: Number(entityId),
    entity_ref: entityRef,
    sla_bucket: bucket,
    escalation_date: today,
    task_id: task.id,
    created_at: nowIso,
  };
  db.slaEscalationLogs.unshift(log);
  return { log, task };
}

function runSlaEscalationScan(ctx = null) {
  const now = new Date();
  const today = todayIso();
  const created = [];

  // A. Service Orders SLA Breaches (Response & Resolution)
  for (const so of db.serviceOrders || []) {
    if (so.deleted_at || ["CLOSED", "COMPLETED", "CANCELLED"].includes(so.status)) continue;
    if (!so.first_response_at && so.sla_response_due_at && new Date(so.sla_response_due_at).getTime() < now.getTime()) {
      const res = createEscalationTaskAndLog({
        entityType: "SERVICE_ORDER",
        entityId: so.id,
        entityRef: so.so_no,
        bucket: "RESPONSE_BREACHED",
        title: `SLA Response Breach: ${so.so_no} (${so.customer_name || ""})`,
        description: `Response SLA overdue since ${so.sla_response_due_at}. Priority: ${so.priority}`,
        deptCode: "SRV",
        priority: so.priority === "CRITICAL" ? "CRITICAL" : "HIGH",
        assigneeId: so.assigned_coordinator_id || so.assigned_engineer_id || null,
        linkPath: "/service",
        ctx,
      });
      if (res) created.push(res.log);
    }
    if (so.sla_resolution_due_at && new Date(so.sla_resolution_due_at).getTime() < now.getTime()) {
      const res = createEscalationTaskAndLog({
        entityType: "SERVICE_ORDER",
        entityId: so.id,
        entityRef: so.so_no,
        bucket: "RESOLUTION_BREACHED",
        title: `SLA Resolution Breach: ${so.so_no}`,
        description: `Target resolution deadline ${so.sla_resolution_due_at} passed for ${so.customer_name || "customer"}.`,
        deptCode: "MGT",
        priority: "CRITICAL",
        assigneeId: so.assigned_coordinator_id || null,
        linkPath: "/service",
        ctx,
      });
      if (res) created.push(res.log);
    }
  }

  // B. Overdue Purchase Orders
  for (const po of db.purchaseOrders || []) {
    if (po.deleted_at || ["RECEIVED", "CLOSED", "CANCELLED"].includes(po.status)) continue;
    const dueDate = po.expected_delivery_date || po.delivery_date;
    if (dueDate && dueDate < today) {
      const res = createEscalationTaskAndLog({
        entityType: "PURCHASE_ORDER",
        entityId: po.id,
        entityRef: po.po_no,
        bucket: "PO_DELIVERY_OVERDUE",
        title: `Overdue PO Delivery: ${po.po_no}`,
        description: `Expected delivery ${dueDate} passed (${daysBetween(dueDate, today)} days overdue). Vendor: ${po.vendor_name || ""}`,
        deptCode: "PUR",
        priority: "HIGH",
        assigneeId: po.created_by || null,
        linkPath: "/purchase/orders",
        ctx,
      });
      if (res) created.push(res.log);
    }
  }

  // C. Sales Orders near/past delivery
  for (const ord of db.orders || []) {
    if (ord.deleted_at || ["COMPLETED", "CLOSED", "CANCELLED"].includes(ord.status)) continue;
    if (ord.delivery_date && ord.delivery_date < today) {
      const res = createEscalationTaskAndLog({
        entityType: "ORDER",
        entityId: ord.id,
        entityRef: ord.order_no,
        bucket: "ORDER_DELIVERY_OVERDUE",
        title: `Order Delivery Overdue: ${ord.order_no}`,
        description: `Committed delivery date ${ord.delivery_date} missed at stage ${ord.workflow_stage || ord.status}.`,
        deptCode: ord.current_department || "MGT",
        priority: "CRITICAL",
        assigneeId: ord.current_responsible_user_id || null,
        linkPath: `/orders/${ord.id}`,
        ctx,
      });
      if (res) created.push(res.log);
    }
  }

  if (created.length > 0) saveNow();
  return {
    ok: true,
    created_count: created.length,
    created,
    total_logs: (db.slaEscalationLogs || []).length,
  };
}

function getSlaSummary() {
  const now = new Date();
  const today = todayIso();
  const breachedServiceOrders = (db.serviceOrders || [])
    .filter(
      (so) =>
        !so.deleted_at &&
        !["CLOSED", "COMPLETED", "CANCELLED"].includes(so.status) &&
        ((!so.first_response_at && so.sla_response_due_at && new Date(so.sla_response_due_at) < now) ||
          (so.sla_resolution_due_at && new Date(so.sla_resolution_due_at) < now))
    )
    .map((s) => ({
      id: s.id,
      so_no: s.so_no,
      customer_name: s.customer_name,
      priority: s.priority,
      status: s.status,
      sla_response_due_at: s.sla_response_due_at,
      sla_resolution_due_at: s.sla_resolution_due_at,
    }));
  const overduePos = (db.purchaseOrders || [])
    .filter((p) => !p.deleted_at && !["RECEIVED", "CLOSED", "CANCELLED"].includes(p.status) && (p.expected_delivery_date || p.delivery_date) && (p.expected_delivery_date || p.delivery_date) < today)
    .map((p) => ({ id: p.id, po_no: p.po_no, vendor_name: p.vendor_name, delivery_date: p.expected_delivery_date || p.delivery_date }));
  const overdueOrders = (db.orders || [])
    .filter((o) => !o.deleted_at && !["COMPLETED", "CLOSED", "CANCELLED"].includes(o.status) && o.delivery_date && o.delivery_date < today)
    .map((o) => ({ id: o.id, order_no: o.order_no, project_name: o.project_name, delivery_date: o.delivery_date, stage: o.workflow_stage }));

  return {
    breached_service_orders: breachedServiceOrders,
    overdue_purchase_orders: overduePos,
    overdue_sales_orders: overdueOrders,
    recent_escalations: (db.slaEscalationLogs || []).slice(0, 30),
  };
}

// ============================================================================
// 2. CUSTOMER CREDIT HOLD & AR AGING DISPATCH GATE
// ============================================================================
function evaluateCustomerCreditGate(customerId, extraExposureAmount = 0) {
  const cust = customerId ? custById(customerId) : null;
  if (!cust) {
    return { blocked: false, reasons: [], credit_hold: false, ar_outstanding: 0, max_overdue_days_actual: 0 };
  }
  const today = todayIso();
  const invs = (db.invoices || []).filter(
    (i) => !i.deleted_at && Number(i.customer_id) === Number(cust.id) && !["PAID", "CANCELLED"].includes(String(i.status || "").toUpperCase())
  );
  let arOutstanding = 0;
  let maxOverdueActual = 0;
  for (const inv of invs) {
    const bal = Math.max(0, Number(inv.grand_total || 0) - Number(inv.paid_amount ?? inv.received_amount ?? 0));
    arOutstanding += bal;
    if (bal > 0 && inv.due_date && inv.due_date < today) {
      maxOverdueActual = Math.max(maxOverdueActual, daysBetween(inv.due_date, today));
    }
  }
  arOutstanding = round2(arOutstanding);
  const creditLimit = Number(cust.credit_limit || 0);
  const allowedOverdueDays = Number(cust.max_overdue_days ?? 60);
  const reasons = [];

  if (cust.credit_hold) {
    reasons.push(`Customer "${cust.name}" is placed on Credit Hold${cust.credit_hold_reason ? `: ${cust.credit_hold_reason}` : ""}.`);
  }
  if (creditLimit > 0 && arOutstanding + Number(extraExposureAmount || 0) > creditLimit) {
    reasons.push(`Outstanding AR (${arOutstanding.toFixed(2)}) exceeds Credit Limit (${creditLimit.toFixed(2)}).`);
  }
  if (allowedOverdueDays > 0 && maxOverdueActual > allowedOverdueDays) {
    reasons.push(`Oldest unpaid invoice is ${maxOverdueActual} days overdue (allowed limit: ${allowedOverdueDays} days).`);
  }

  return {
    blocked: reasons.length > 0,
    reasons,
    customer_id: cust.id,
    customer_name: cust.name,
    credit_hold: Boolean(cust.credit_hold),
    credit_hold_reason: cust.credit_hold_reason || "",
    credit_limit: creditLimit,
    ar_outstanding: arOutstanding,
    max_overdue_days: allowedOverdueDays,
    max_overdue_days_actual: maxOverdueActual,
  };
}

function setCustomerCreditControl({ customerId, payload = {}, ctx = {} }) {
  const cust = custById(customerId);
  if (!cust) return { ok: false, status: 404, detail: "Customer not found." };
  if (!(ctx?.isAdmin?.() || ["MGT", "ACC", "ITA"].includes(ctx?.dept?.code))) {
    return { ok: false, status: 403, detail: "Only Accounts, Management, or Admin can modify Customer Credit Control." };
  }
  const b = payload || {};
  const prev = { credit_hold: Boolean(cust.credit_hold), credit_limit: cust.credit_limit, max_overdue_days: cust.max_overdue_days };
  if (b.credit_hold !== undefined) {
    cust.credit_hold = Boolean(b.credit_hold);
    cust.credit_hold_reason = cust.credit_hold ? String(b.credit_hold_reason || "Placed on credit hold by Accounts/Management") : "";
    cust.credit_hold_by = ctx?.user?.id || null;
    cust.credit_hold_at = new Date().toISOString();
  }
  if (b.credit_limit !== undefined && b.credit_limit !== "") cust.credit_limit = Number(b.credit_limit);
  if (b.max_overdue_days !== undefined && b.max_overdue_days !== "") cust.max_overdue_days = Number(b.max_overdue_days);
  cust.updated_at = new Date().toISOString();

  addAudit(ctx?.user, "customers", "UPDATE_CREDIT_HOLD", cust.customer_code, null, prev, { credit_hold: cust.credit_hold, credit_hold_reason: cust.credit_hold_reason }, cust.credit_hold_reason, ctx?.ip);
  saveNow();
  return { ok: true, customer: cust, credit_gate: evaluateCustomerCreditGate(cust.id, 0) };
}

// ============================================================================
// 3. QA CALIBRATION TEST INSTRUMENTS & EXPIRY GATE
// ============================================================================
function serializeQaInstrument(inst) {
  const today = todayIso();
  let effectiveStatus = String(inst.status || "CALIBRATED").toUpperCase();
  if (inst.is_active === false || effectiveStatus === "RETIRED") {
    effectiveStatus = "RETIRED";
  } else if (!inst.calibration_due_date || inst.calibration_due_date < today) {
    effectiveStatus = "EXPIRED";
  } else if (daysBetween(today, inst.calibration_due_date) <= 30) {
    effectiveStatus = "DUE_SOON";
  } else {
    effectiveStatus = "CALIBRATED";
  }
  return {
    ...inst,
    effective_status: effectiveStatus,
    days_to_due: inst.calibration_due_date ? daysBetween(today, inst.calibration_due_date) : null,
  };
}

function registerOrUpdateQaInstrument({ id = null, payload = {}, ctx = {} }) {
  db.qaInstruments = db.qaInstruments || [];
  const existing = id ? db.qaInstruments.find((x) => Number(x.id) === Number(id)) : null;
  if (id && !existing) return { ok: false, status: 404, detail: "Calibration instrument not found." };
  const b = payload || {};
  const name = String(b.name ?? b.instrument_name ?? existing?.name ?? "").trim();
  if (!name) return { ok: false, status: 400, detail: "Instrument Name is required." };
  const dueDate = String(b.calibration_due_date ?? existing?.calibration_due_date ?? "").slice(0, 10);
  if (!dueDate) return { ok: false, status: 400, detail: "Calibration Due Date is required." };

  const nowIso = new Date().toISOString();
  const rec = existing || {
    id: nextId(),
    instrument_code: b.instrument_code ? String(b.instrument_code).trim() : `CAL-${String(nextId()).padStart(4, "0")}`,
    created_at: nowIso,
  };

  Object.assign(rec, {
    name,
    category: b.category ?? existing?.category ?? "Electrical Testing",
    make: b.make ?? existing?.make ?? "",
    model: b.model ?? existing?.model ?? "",
    serial_no: b.serial_no ?? existing?.serial_no ?? "",
    last_calibrated_date: b.last_calibrated_date ?? b.calibration_date ?? existing?.last_calibrated_date ?? todayIso(),
    calibration_due_date: dueDate,
    certificate_no: b.certificate_no ?? existing?.certificate_no ?? "",
    cal_agency: b.cal_agency ?? existing?.cal_agency ?? "",
    status: String(b.status || existing?.status || "CALIBRATED").toUpperCase(),
    is_active: b.is_active !== undefined ? Boolean(b.is_active) : existing?.is_active !== false,
    updated_at: nowIso,
  });

  if (!existing) db.qaInstruments.unshift(rec);
  addAudit(ctx?.user, "qa_fat", existing ? "CALIBRATION_UPDATE" : "CALIBRATION_CREATE", rec.instrument_code, null, null, { calibration_due_date: rec.calibration_due_date, status: rec.status }, null, ctx?.ip);
  saveNow();
  return { ok: true, instrument: serializeQaInstrument(rec) };
}

function validateQaInstruments(instrumentIds) {
  if (!Array.isArray(instrumentIds) || instrumentIds.length === 0) {
    return { ok: true, instruments: [] };
  }
  const today = todayIso();
  const resolved = [];
  for (const rawId of instrumentIds) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || id <= 0) continue;
    const inst = (db.qaInstruments || []).find((x) => Number(x.id) === id);
    if (!inst) return { ok: false, status: 400, detail: `Calibration instrument #${id} not found.` };
    if (inst.is_active === false || String(inst.status || "").toUpperCase() === "RETIRED") {
      return { ok: false, status: 400, detail: `Calibration instrument ${inst.instrument_code} (${inst.name}) is inactive or retired.` };
    }
    if (!inst.calibration_due_date || inst.calibration_due_date < today) {
      return {
        ok: false,
        status: 400,
        detail: `Calibration expired for ${inst.instrument_code} (${inst.name}) — due date ${inst.calibration_due_date || "missing"}. Re-calibrate before QA approval.`,
      };
    }
    resolved.push(serializeQaInstrument(inst));
  }
  return { ok: true, instruments: resolved };
}

// ============================================================================
// 4. REAL VENDOR PERFORMANCE SCORECARD
// ============================================================================
function computeVendorScorecards() {
  const vendors = (db.vendors || []).filter((v) => !v.deleted_at);
  return vendors.map((v) => {
    const pos = (db.purchaseOrders || []).filter((p) => !p.deleted_at && Number(p.vendor_id) === Number(v.id));
    const poIds = new Set(pos.map((p) => Number(p.id)));
    const poValue = round2(pos.reduce((acc, p) => acc + Number(p.grand_total || p.total_amount || 0), 0));

    const bills = (db.vendorBills || []).filter((b) => !b.deleted_at && Number(b.vendor_id) === Number(v.id));
    const billedValue = round2(bills.reduce((acc, b) => acc + Number(b.grand_total || 0), 0));

    const grns = (db.grns || []).filter(
      (g) => !g.deleted_at && (Number(g.vendor_id) === Number(v.id) || poIds.has(Number(g.po_id)))
    );

    let onTimeCount = 0;
    let deliverySample = 0;
    for (const g of grns) {
      const po = pos.find((p) => Number(p.id) === Number(g.po_id));
      if (po && po.delivery_date && (g.received_date || g.receipt_date || g.grn_date)) {
        deliverySample += 1;
        const rDate = g.received_date || g.receipt_date || g.grn_date;
        if (rDate <= po.delivery_date) onTimeCount += 1;
      }
    }
    if (deliverySample === 0 && pos.length > 0) {
      deliverySample = pos.length;
      onTimeCount = pos.filter((p) => ["RECEIVED", "CLOSED", "PARTIALLY_RECEIVED"].includes(p.status)).length;
    }
    const onTimePct = deliverySample > 0 ? Math.round((onTimeCount / deliverySample) * 100) : 100;

    let totalOrdered = 0;
    let totalReceived = 0;
    let totalRejected = 0;
    for (const g of grns) {
      for (const it of g.items || []) {
        const ordQ = Number(it.ordered_qty ?? it.po_qty ?? it.quantity ?? 0);
        const recQ = Number(it.received_qty ?? it.accepted_qty ?? it.quantity ?? 0);
        const rejQ = Number(it.rejected_qty || 0);
        totalOrdered += ordQ;
        totalReceived += recQ;
        totalRejected += rejQ;
      }
    }
    const shortageRatePct =
      totalOrdered > 0 ? round2(Math.max(0, ((totalOrdered - totalReceived) / totalOrdered) * 100)) : 0;
    const totalInspected = totalReceived + totalRejected;
    const qaRejectionRatePct = totalInspected > 0 ? round2((totalRejected / totalInspected) * 100) : 0;

    const rfqs = (db.rfqs || []).filter(
      (r) => !r.deleted_at && Array.isArray(r.vendor_ids) && r.vendor_ids.some((id) => Number(id) === Number(v.id))
    );
    const quotes = (db.vendorQuotes || []).filter((q) => Number(q.vendor_id) === Number(v.id));
    const quotesAwarded = quotes.filter((q) => ["SELECTED", "AWARDED", "CONVERTED_TO_PO"].includes(String(q.status || "").toUpperCase())).length;

    const qaPassScore = Math.max(0, 100 - qaRejectionRatePct * 2);
    const baseRatingScore = Math.min(100, Math.round(Number(v.rating || 4.2) * 20));
    const qualityScore = grns.length > 0 ? Math.round(qaPassScore * 0.7 + baseRatingScore * 0.3) : baseRatingScore;

    const responseBonus = rfqs.length > 0 ? Math.min(100, Math.round((quotes.length / rfqs.length) * 100)) : 100;
    const compositeScore = Math.max(
      0,
      Math.min(100, Math.round(onTimePct * 0.4 + qualityScore * 0.4 + Math.max(0, 100 - shortageRatePct * 2) * 0.1 + responseBonus * 0.1))
    );
    const stars = Math.max(1, Math.min(5, round2((compositeScore / 100) * 5)));

    let badge = "new";
    let verdict = "New";
    if (pos.length > 0 || grns.length > 0 || quotes.length > 0) {
      if (compositeScore >= 85) {
        badge = "preferred";
        verdict = "Preferred";
      } else if (compositeScore >= 65) {
        badge = "approved";
        verdict = "Approved";
      } else {
        badge = "watch";
        verdict = "Under Review";
      }
    }

    return {
      vendor_id: v.id,
      vendor_code: v.vendor_code,
      name: v.name,
      category: v.category || "General",
      city: v.city || "",
      po_count: pos.length,
      grn_count: grns.length,
      po_value: poValue,
      billed_value: billedValue,
      on_time_pct: onTimePct,
      shortage_rate_pct: shortageRatePct,
      qa_rejection_rate_pct: qaRejectionRatePct,
      rfq_invites: rfqs.length,
      quotes_submitted: quotes.length,
      quotes_awarded: quotesAwarded,
      quality_score: qualityScore,
      composite_score: compositeScore,
      overall_score: compositeScore,
      rating: v.rating || stars,
      stars,
      badge,
      verdict,
    };
  });
}

module.exports = {
  runSlaEscalationScan,
  getSlaSummary,
  evaluateCustomerCreditGate,
  setCustomerCreditControl,
  serializeQaInstrument,
  registerOrUpdateQaInstrument,
  validateQaInstruments,
  computeVendorScorecards,
};
