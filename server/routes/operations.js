"use strict";

const express = require("express");
const { db, nextId, nextSeq, getDefaultFyCode, addAudit, saveNow, scheduleSave } = require("../store");
const { authRequired, requirePerm, userBrief } = require("../security");
const { generateStandardDocPdf, generatePackingListPdf, fmtINR } = require("../pdf");
const { buildPackingListData, normalizePackingItems } = require("../packingList");
const { buildAndSavePackingList } = require("../warrantyAndPackingEngine");
const { classifyWorkflowType, processOrderDispatch, advanceManufacturingAfterDrawingApproval } = require("../workflowEngine");
const { evaluateCustomerCreditGate, validateQaInstruments } = require("../advancedControlsEngine");

const router = express.Router();
router.use(authRequired);

const RETURN_REASONS = [
  { code: "SPARE", label: "Unused / spare material" },
  { code: "EXCESS_ISSUED", label: "Excess material issued" },
  { code: "DESIGN_CHANGE", label: "Engineering design revision" },
  { code: "DEFECTIVE", label: "Damaged / defective component" },
  { code: "WRONG_SPEC", label: "Incorrect specification / rating" },
  { code: "OTHER", label: "Other" },
];

function matchInventoryForBoqItem(bi) {
  if (!bi) return null;
  if (bi.inventory_item_id) {
    const exact = db.inventoryItems.find((i) => !i.deleted_at && i.id === Number(bi.inventory_item_id));
    if (exact) return exact;
  }
  const code = String(bi.item_code || "").trim().toLowerCase();
  const model = String(bi.model || "").trim().toLowerCase();
  return (
    db.inventoryItems.find(
      (i) =>
        !i.deleted_at &&
        ((code && String(i.item_code || "").toLowerCase() === code) ||
          (model && String(i.part_no || "").toLowerCase() === model))
    ) || null
  );
}

function suggestInventoryForBoqItem(bi) {
  if (!bi) return null;
  const desc = String(bi.description || "").trim().toLowerCase();
  if (!desc) return null;
  const prefix = desc.slice(0, 12);
  const hit = db.inventoryItems.find(
    (i) => !i.deleted_at && prefix && String(i.name || "").toLowerCase().includes(prefix)
  );
  return hit
    ? {
        id: hit.id,
        item_code: hit.item_code,
        name: hit.name,
        current_stock: Number(hit.current_stock || 0),
        unit: hit.unit || "Nos",
      }
    : null;
}

function getNetIssuedForBoqItem(orderId, orderItemId, boqItemId, invId) {
  const slips = db.workOrderIssueSlips.filter(
    (s) => s.order_id === orderId && s.order_item_id === orderItemId
  );
  let total = 0;
  for (const s of slips) {
    for (const l of s.lines || []) {
      if (l.boq_item_id === boqItemId || (invId && l.item_id === invId)) {
        const net = Math.max(0, Number(l.qty ?? l.quantity ?? 0) - Number(l.returned_qty || 0));
        total += net;
      }
    }
  }
  return total;
}

function serializeWorkOrderLine(line) {
  const ord = db.orders.find((o) => o.id === line.order_id);
  const item = ord?.items?.find((i) => i.id === line.order_item_id);
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const boq = line.boq_id ? db.boqs.find((b) => b.id === line.boq_id && !b.deleted_at) : null;
  const dwg = line.drawing_id ? db.drawings.find((d) => d.id === line.drawing_id && !d.deleted_at) : null;
  const slips = db.workOrderIssueSlips.filter(
    (s) => s.order_id === line.order_id && s.order_item_id === line.order_item_id
  );
  const rawJob = db.productionJobs.find(
    (j) =>
      !j.deleted_at &&
      j.order_id === line.order_id &&
      (j.order_item_id === line.order_item_id || (item && j.line_no === item.line_no))
  );
  const job = rawJob
    ? {
        id: rawJob.id,
        job_no: rawJob.job_no,
        status: rawJob.status || "PENDING",
        completed_quantity: Number(rawJob.completed_quantity || 0),
        planned_quantity: Number(rawJob.planned_quantity || item?.quantity || 1),
        progress_pct: rawJob.progress_pct ?? 0,
        progress_date: rawJob.progress_date || null,
      }
    : null;

  let material = null;
  if (boq) {
    const bItems = boq.items || [];
    let readyLines = 0;
    let shortLines = 0;
    let requiredQty = 0;
    let issuedQty = 0;
    let coveredQty = 0;
    for (const bi of bItems) {
      const inv = matchInventoryForBoqItem(bi);
      const reqQ = Number(bi.quantity || 0);
      const issQ = getNetIssuedForBoqItem(line.order_id, line.order_item_id, bi.id, inv?.id || null);
      const pendQ = Math.max(0, reqQ - issQ);
      const inStock = inv ? Number(inv.current_stock || 0) : 0;
      if (pendQ <= inStock) readyLines += 1;
      else shortLines += 1;
      requiredQty += reqQ;
      issuedQty += Math.min(reqQ, issQ);
      coveredQty += Math.min(reqQ, issQ + inStock);
    }
    const lineCount = bItems.length;
    material = {
      lines: lineCount,
      ready_lines: readyLines,
      short_lines: shortLines,
      required_qty: requiredQty,
      issued_qty: issuedQty,
      readiness_pct: requiredQty > 0 ? Math.min(100, Math.round((coveredQty / requiredQty) * 100)) : 100,
      issued_pct: requiredQty > 0 ? Math.min(100, Math.round((issuedQty / requiredQty) * 100)) : 0,
    };
  }

  const blockers = [];
  if (["DRAFT", "REJECTED"].includes(line.status)) {
    if (!boq) blockers.push("Link a BOQ to this line");
    else if (boq.status !== "APPROVED") blockers.push(`BOQ ${boq.boq_no} must be APPROVED`);
    if (!dwg) blockers.push("Link a drawing to this line");
  }

  const boqOk = Boolean(boq && boq.status === "APPROVED");
  const drawingOk = Boolean(dwg);
  const released = line.status === "RELEASED";
  const stockOk = material ? material.short_lines === 0 : null;
  const reasons = [...blockers];
  if (material && material.short_lines > 0) {
    reasons.push(`${material.short_lines} BOQ line(s) short of stock`);
  }
  let level = "green";
  if (!boqOk || !drawingOk) level = "red";
  else if (!released || stockOk === false) level = "amber";

  const subUser = userBrief(line.submitted_by);
  const appUser = userBrief(line.approved_by);
  const relUser = userBrief(line.released_by);
  const decUser = userBrief(line.decided_by || line.approved_by || line.rejected_by);

  return {
    ...line,
    wo_id: line.id,
    order_no: ord?.order_no || null,
    project_name: ord?.project_name || null,
    customer_name: cust?.name || null,
    line_no: item?.line_no || 1,
    description: item?.description || "Work Order Line",
    panel_type: item?.panel_type || "",
    quantity: item?.quantity || 1,
    unit: item?.unit || "Nos",
    boq: boq ? { id: boq.id, boq_no: boq.boq_no, title: boq.title, status: boq.status } : null,
    boq_missing: Boolean(line.boq_id && !boq),
    boq_no: boq?.boq_no || null,
    boq_title: boq?.title || null,
    drawing: dwg
      ? { id: dwg.id, drawing_no: dwg.drawing_no, title: dwg.title, drawing_type: dwg.drawing_type, status: dwg.status }
      : null,
    drawing_missing: Boolean(line.drawing_id && !dwg),
    drawing_no: dwg?.drawing_no || null,
    drawing_title: dwg?.title || null,
    issue_slip_count: slips.length,
    submitted_by_user: subUser,
    approved_by_user: appUser,
    released_by_user: relUser,
    submitted_by_name: subUser?.full_name || null,
    approved_by_name: appUser?.full_name || null,
    released_by_name: relUser?.full_name || null,
    decided_by_name: decUser?.full_name || null,
    release_remarks: line.release_remarks || "",
    reviews: Array.isArray(line.reviews) ? line.reviews : [],
    material,
    job,
    blockers,
    readiness: {
      level,
      label: level === "green" ? "Go" : level === "amber" ? "Hold" : "Blocked",
      boq_ok: boqOk,
      drawing_ok: drawingOk,
      released,
      stock_ok: stockOk,
      short_lines: material?.short_lines ?? 0,
      readiness_pct: material?.readiness_pct ?? null,
      progress_pct: job?.progress_pct ?? null,
      reasons,
    },
    can: {
      edit: ["DRAFT", "REJECTED"].includes(line.status),
      submit: ["DRAFT", "REJECTED"].includes(line.status),
      approve: line.status === "SUBMITTED",
      reject: line.status === "SUBMITTED",
      release: line.status === "APPROVED",
    },
  };
}

function canEditEngineeringWorkOrders(ctx) {
  return (
    ctx.isAdmin() ||
    ctx.dept?.code === "ENG" ||
    ctx.can("drawings", "edit") ||
    ctx.can("boq", "edit") ||
    ctx.can("orders", "edit")
  );
}

function canReleaseEngineeringWorkOrders(ctx) {
  return (
    ctx.isAdmin() ||
    ctx.dept?.code === "ENG" ||
    ctx.can("drawings", "approve") ||
    ctx.can("drawings", "edit") ||
    ctx.can("orders", "approve")
  );
}

function canApproveEngineeringWorkOrders(ctx) {
  return (
    ctx.isAdmin() ||
    ctx.dept?.code === "ENG" ||
    ctx.can("drawings", "approve") ||
    ctx.can("orders", "approve")
  );
}

function ensureWorkOrderLinesForOrder(ord) {
  if (!ord) return [];
  let created = false;
  for (const it of ord.items || []) {
    if (!db.workOrderLines.some((l) => l.order_id === ord.id && l.order_item_id === it.id)) {
      db.workOrderLines.push({
        id: nextId(),
        order_id: ord.id,
        order_item_id: it.id,
        boq_id: null,
        drawing_id: null,
        status: "DRAFT",
        revision: 0,
        engineering_remarks: "",
        management_remarks: "",
        release_remarks: "",
        reviews: [],
        updated_at: new Date().toISOString(),
      });
      created = true;
    }
  }
  if (created) scheduleSave();
  return db.workOrderLines.filter((l) => l.order_id === ord.id);
}

// ---------- Work Orders ----------
router.get("/work-orders/orders", (req, res) => {
  const allowed =
    req.ctx.isAdmin() ||
    req.ctx.dept?.code === "ENG" ||
    req.ctx.can("drawings", "view") ||
    req.ctx.can("orders", "view");
  if (!allowed) return res.status(403).json({ detail: "Permission denied" });

  const q = String(req.query.q || "").trim().toLowerCase();
  const orders = db.orders
    .filter((o) => {
      if (o.deleted_at) return false;
      if (["CANCELLED", "REJECTED"].includes(o.status)) return false;
      const wfType = classifyWorkflowType(o);
      if (wfType === "TRADING") return false;
      if (!q) return true;
      const cust = db.customers.find((c) => c.id === o.customer_id);
      return (
        String(o.order_no || "").toLowerCase().includes(q) ||
        String(o.project_name || "").toLowerCase().includes(q) ||
        String(cust?.name || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => Number(b.id) - Number(a.id));

  const items = orders.map((ord) => {
    const rawLines = ensureWorkOrderLinesForOrder(ord);
    const cust = db.customers.find((c) => c.id === ord.customer_id);
    return {
      order_id: ord.id,
      order_no: ord.order_no,
      project_name: ord.project_name || "",
      customer_id: ord.customer_id || null,
      customer_name: cust?.name || "",
      order_type: ord.order_type || "Manufacturing",
      status: ord.status,
      workflow_stage: ord.workflow_stage || null,
      current_department: ord.current_department || null,
      delivery_date: ord.delivery_date || null,
      summary: {
        lines: rawLines.length,
        draft: rawLines.filter((l) => l.status === "DRAFT").length,
        submitted: rawLines.filter((l) => l.status === "SUBMITTED").length,
        rejected: rawLines.filter((l) => l.status === "REJECTED").length,
        approved: rawLines.filter((l) => l.status === "APPROVED").length,
        released: rawLines.filter((l) => l.status === "RELEASED").length,
      },
    };
  });

  res.json({
    items,
    can_release: canReleaseEngineeringWorkOrders(req.ctx),
    can_edit_lines: canEditEngineeringWorkOrders(req.ctx),
  });
});

router.get("/work-orders/approvals", (req, res) => {
  const allowed =
    req.ctx.isAdmin() ||
    req.ctx.dept?.code === "ENG" ||
    req.ctx.can("drawings", "view") ||
    req.ctx.can("orders", "view");
  if (!allowed) return res.status(403).json({ detail: "Permission denied" });
  const rows = db.workOrderLines.filter((l) => l.status === "SUBMITTED").map(serializeWorkOrderLine);
  res.json({ items: rows });
});

router.get("/work-orders/released", requirePerm("orders", "view"), (req, res) => {
  const rows = db.workOrderLines.filter((l) => l.status === "RELEASED").map(serializeWorkOrderLine);
  res.json({ items: rows });
});

router.get("/work-orders/return-reasons", requirePerm("inventory", "view"), (req, res) => {
  res.json({ items: RETURN_REASONS });
});

router.get("/work-orders/order/:orderId", (req, res) => {
  const allowed =
    req.ctx.isAdmin() ||
    req.ctx.dept?.code === "ENG" ||
    req.ctx.can("drawings", "view") ||
    req.ctx.can("orders", "view");
  if (!allowed) return res.status(403).json({ detail: "Permission denied" });
  const orderId = Number(req.params.orderId);
  const ord = db.orders.find((o) => o.id === orderId && !o.deleted_at);
  if (!ord) return res.status(404).json({ detail: "Order not found" });
  const lines = ensureWorkOrderLinesForOrder(ord).map(serializeWorkOrderLine);
  const summary = {
    lines: lines.length,
    draft: lines.filter((l) => l.status === "DRAFT").length,
    submitted: lines.filter((l) => l.status === "SUBMITTED").length,
    rejected: lines.filter((l) => l.status === "REJECTED").length,
    approved: lines.filter((l) => l.status === "APPROVED").length,
    released: lines.filter((l) => l.status === "RELEASED").length,
  };
  const boq_options = [...db.boqs]
    .filter((b) => !b.deleted_at)
    .sort((a, b) => {
      const aMatch = Number(a.order_id) === orderId ? 0 : !a.order_id ? 1 : 2;
      const bMatch = Number(b.order_id) === orderId ? 0 : !b.order_id ? 1 : 2;
      return aMatch - bMatch || Number(b.id) - Number(a.id);
    })
    .map((b) => ({ id: b.id, boq_no: b.boq_no, title: b.title, status: b.status, order_id: b.order_id || null }));
  const drawing_options = db.drawings
    .filter((d) => !d.deleted_at && (!d.order_id || d.order_id === orderId))
    .map((d) => {
      const it = ord.items?.find((x) => x.id === d.order_item_id);
      return {
        id: d.id,
        drawing_no: d.drawing_no,
        drawing_type: d.drawing_type,
        status: d.status,
        line_no: it?.line_no || null,
      };
    });
  const canEditEngLines = canEditEngineeringWorkOrders(req.ctx);
  const canApproveWo = canApproveEngineeringWorkOrders(req.ctx);
  const canReleaseWo = canReleaseEngineeringWorkOrders(req.ctx);
  res.json({
    order_id: ord.id,
    order_no: ord.order_no,
    project_name: ord.project_name,
    customer_id: ord.customer_id,
    summary,
    can_edit_lines: canEditEngLines,
    can_approve: canApproveWo,
    can_release: canReleaseWo,
    can_create_boq: req.ctx.isAdmin() || req.ctx.can("boq", "create") || req.ctx.dept?.code === "ENG",
    can_approve_boq: req.ctx.isAdmin() || req.ctx.can("boq", "approve") || req.ctx.dept?.code === "ENG",
    lines,
    boq_options,
    drawing_options,
    boqs: boq_options,
    drawings: drawing_options,
  });
});

router.put("/work-orders/order/:orderId/lines/:itemId", (req, res) => {
  if (!canEditEngineeringWorkOrders(req.ctx)) {
    return res.status(403).json({ detail: "Permission denied: Drawings / Engineering or Order edit permission required" });
  }
  const orderId = Number(req.params.orderId);
  const line = db.workOrderLines.find((l) => l.order_id === orderId && l.order_item_id === Number(req.params.itemId));
  if (!line) return res.status(404).json({ detail: "Work order line not found" });
  const allowed = {};
  if (req.body?.boq_id !== undefined) {
    allowed.boq_id = req.body.boq_id ? Number(req.body.boq_id) : null;
    if (allowed.boq_id) {
      const boq = db.boqs.find((b) => b.id === allowed.boq_id && !b.deleted_at);
      if (boq && !boq.order_id) boq.order_id = orderId;
    }
  }
  if (req.body?.drawing_id !== undefined) allowed.drawing_id = req.body.drawing_id ? Number(req.body.drawing_id) : null;
  if (req.body?.engineering_remarks !== undefined) allowed.engineering_remarks = String(req.body.engineering_remarks || "");
  Object.assign(line, allowed, { updated_at: new Date().toISOString() });
  saveNow();
  res.json(serializeWorkOrderLine(line));
});

router.post("/work-orders/order/:orderId/lines/:itemId/:action", (req, res) => {
  const canEditEngLines = canEditEngineeringWorkOrders(req.ctx);
  const canApproveWo = canApproveEngineeringWorkOrders(req.ctx);
  const canReleaseWo = canReleaseEngineeringWorkOrders(req.ctx);
  if (!canEditEngLines && !canApproveWo && !canReleaseWo) {
    return res.status(403).json({ detail: "Permission denied" });
  }
  const orderId = Number(req.params.orderId);
  const itemId = Number(req.params.itemId);
  const line = db.workOrderLines.find((l) => l.order_id === orderId && l.order_item_id === itemId);
  if (!line) return res.status(404).json({ detail: "Work order line not found" });
  const act = req.params.action;
  const now = new Date().toISOString();
  const remarks = String(req.body?.remarks || "").trim();
  line.reviews = Array.isArray(line.reviews) ? line.reviews : [];

  if (act === "submit") {
    line.status = "SUBMITTED";
    line.submitted_by = req.ctx.user.id;
    line.submitted_at = now;
    if (remarks) line.engineering_remarks = remarks;
    line.reviews.unshift({ action: "SUBMITTED", revision: line.revision || 0, remarks, action_by_name: req.ctx.user.full_name, action_at: now });
  } else if (act === "approve") {
    if (!canApproveWo) return res.status(403).json({ detail: "Approval permission required" });
    line.status = "APPROVED";
    line.approved_by = req.ctx.user.id;
    line.decided_by = req.ctx.user.id;
    line.approved_at = now;
    if (remarks) line.management_remarks = remarks;
    line.reviews.unshift({ action: "APPROVED", revision: line.revision || 0, remarks, action_by_name: req.ctx.user.full_name, action_at: now });
    const ord = db.orders.find((o) => o.id === orderId && !o.deleted_at);
    const dwg = line.drawing_id ? db.drawings.find((d) => d.id === line.drawing_id && !d.deleted_at) : null;
    if (
      ord &&
      ord.workflow_stage === "ENG_DRAWING_APPROVAL" &&
      dwg &&
      ["CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS"].includes(dwg.status)
    ) {
      advanceManufacturingAfterDrawingApproval(ord, req.ctx, {
        drawing: dwg,
        approval_source: "WORK_ORDER_LINE_APPROVED",
        remarks: remarks || `Work order line #${itemId} approved with client-approved drawing; moved to Stores & Production`,
      });
    }
  } else if (act === "reject") {
    const canRejectWo = canApproveWo || req.ctx.can("orders", "reject") || req.ctx.can("drawings", "reject");
    if (!canRejectWo) return res.status(403).json({ detail: "Rejection permission required" });
    line.status = "REJECTED";
    line.rejected_by = req.ctx.user.id;
    line.decided_by = req.ctx.user.id;
    line.revision = Number(line.revision || 0) + 1;
    if (remarks) line.management_remarks = remarks;
    line.reviews.unshift({ action: "REJECTED", revision: line.revision, remarks, action_by_name: req.ctx.user.full_name, action_at: now });
  } else if (act === "release") {
    if (!canReleaseWo) return res.status(403).json({ detail: "Drawings / Engineering work order release permission required" });
    const serializedBefore = serializeWorkOrderLine(line);
    if (["DRAFT", "REJECTED"].includes(line.status) && serializedBefore.blockers.length > 0) {
      return res.status(400).json({ detail: `Cannot release work order yet: ${serializedBefore.blockers.join(" | ")}` });
    }
    if (!line.submitted_by) {
      line.submitted_by = req.ctx.user.id;
      line.submitted_at = now;
    }
    if (!line.approved_by) {
      line.approved_by = req.ctx.user.id;
      line.decided_by = req.ctx.user.id;
      line.approved_at = now;
    }
    line.status = "RELEASED";
    line.released_by = req.ctx.user.id;
    line.released_at = now;
    if (remarks) line.release_remarks = remarks;
    let existingJob = db.productionJobs.find((j) => !j.deleted_at && j.order_id === orderId && j.order_item_id === itemId);
    let jobCreated = false;
    if (!existingJob) {
      const ord = db.orders.find((o) => o.id === orderId);
      const it = ord?.items?.find((i) => i.id === itemId);
      const id = nextId();
      existingJob = {
        id,
        job_no: nextSeq("JOB_CARD", ord?.financial_year || getDefaultFyCode()),
        order_id: orderId,
        order_item_id: itemId,
        title: it ? it.description : "Panel Production",
        status: "PENDING",
        planned_quantity: it?.quantity || 1,
        completed_quantity: 0,
        assigned_to: req.ctx.user.id,
        start_date: now.slice(0, 10),
        target_date: ord?.delivery_date || null,
        progress_pct: 0,
        progress_date: now,
      };
      db.productionJobs.unshift(existingJob);
      jobCreated = true;
    }
    line.reviews.unshift({ action: "RELEASED", revision: line.revision || 0, remarks, action_by_name: req.ctx.user.full_name, action_at: now });
    line.updated_at = now;
    addAudit(req.ctx.user, "orders", "WO_RELEASE", `WO-${orderId}-${itemId}`, null, null, { status: line.status, job_no: existingJob.job_no }, remarks || null, req.ctx.ip);
    saveNow();
    return res.json({ ...serializeWorkOrderLine(line), job_created: jobCreated, job_no: existingJob.job_no });
  } else if (act === "raise-pr") {
    const boq = line.boq_id ? db.boqs.find((b) => b.id === line.boq_id && !b.deleted_at) : null;
    const shortItems = (boq?.items || []).filter((bi) => {
      const inv = matchInventoryForBoqItem(bi);
      const issued = getNetIssuedForBoqItem(orderId, itemId, bi.id, inv?.id || null);
      const inStock = inv ? Number(inv.current_stock || 0) : 0;
      return Math.max(0, Number(bi.quantity || 0) - issued) > inStock;
    });
    const srcItems = shortItems.length ? shortItems : boq?.items || [];
    const pr = {
      id: nextId(),
      pr_no: nextSeq("PR", getDefaultFyCode()),
      order_id: orderId,
      boq_id: line.boq_id || null,
      requested_by: req.ctx.user.id,
      status: "SUBMITTED",
      needed_by: req.body?.needed_by || null,
      remarks: remarks || `Auto-PR from Work Order Line #${itemId}`,
      items: srcItems.map((it, idx) => ({
        id: nextId(),
        line_no: idx + 1,
        item_id: matchInventoryForBoqItem(it)?.id || null,
        description: it.description,
        quantity: it.quantity || 1,
        unit: it.unit || "Nos",
      })),
      created_at: now,
    };
    db.purchaseRequisitions.unshift(pr);
    saveNow();
    return res.status(201).json({ pr_no: pr.pr_no, pr_id: pr.id, item_count: pr.items.length, line: serializeWorkOrderLine(line) });
  } else {
    return res.status(400).json({ detail: "Unsupported work order action" });
  }
  line.updated_at = now;
  addAudit(req.ctx.user, "orders", `WO_${act.toUpperCase()}`, `WO-${orderId}-${itemId}`, null, null, { status: line.status }, remarks || null, req.ctx.ip);
  saveNow();
  res.json(serializeWorkOrderLine(line));
});

function buildSerializedSlips(orderId, orderItemId) {
  return db.workOrderIssueSlips
    .filter((s) => s.order_id === orderId && s.order_item_id === orderItemId)
    .map((s) => {
      const lines = (s.lines || []).map((l) => {
        const q = Number(l.qty ?? l.quantity ?? 0);
        const ret = Number(l.returned_qty || 0);
        return {
          ...l,
          qty: q,
          returned_qty: ret,
          net_qty: Math.max(0, q - ret),
        };
      });
      return {
        ...s,
        issued_at: s.issued_at || s.created_at,
        issued_by_name: s.issued_by_name || userBrief(s.issued_by)?.full_name || "Store",
        line_count: lines.length,
        qty: lines.reduce((a, l) => a + l.qty, 0),
        returned_qty: lines.reduce((a, l) => a + l.returned_qty, 0),
        lines,
      };
    });
}

function buildSerializedReturnNotes(orderId, orderItemId) {
  return db.workOrderReturnNotes
    .filter((r) => r.order_id === orderId && r.order_item_id === orderItemId)
    .map((r) => {
      const lines = (r.lines || []).map((l, idx) => ({
        ...l,
        id: l.id || idx + 1,
        qty: Number(l.qty ?? l.quantity ?? 0),
      }));
      const reasonObj = RETURN_REASONS.find((x) => x.code === r.reason);
      return {
        ...r,
        issue_slip_id: r.issue_slip_id || r.slip_id,
        issue_slip_no: r.issue_slip_no || r.slip_no,
        returned_at: r.returned_at || r.created_at,
        returned_by_name: r.returned_by_name || userBrief(r.created_by)?.full_name || "Production",
        reason_label: r.reason_label || reasonObj?.label || r.reason || "Spare return",
        line_count: lines.length,
        qty: lines.reduce((a, l) => a + l.qty, 0),
        lines,
      };
    });
}

router.get("/work-orders/order/:orderId/lines/:itemId/issue-sheet", requirePerm("inventory", "view"), (req, res) => {
  const orderId = Number(req.params.orderId);
  const itemId = Number(req.params.itemId);
  const ord = db.orders.find((o) => o.id === orderId && !o.deleted_at);
  if (!ord) return res.status(404).json({ detail: "Order not found" });
  const ordItem = ord.items?.find((i) => i.id === itemId);
  const woLine = db.workOrderLines.find((l) => l.order_id === orderId && l.order_item_id === itemId);
  const boq = woLine?.boq_id
    ? db.boqs.find((b) => b.id === woLine.boq_id && !b.deleted_at)
    : db.boqs.find((b) => !b.deleted_at && b.order_id === orderId);
  const rawJob = db.productionJobs.find(
    (j) => !j.deleted_at && j.order_id === orderId && (j.order_item_id === itemId || (ordItem && j.line_no === ordItem.line_no))
  );

  const sharedWithLines = boq
    ? db.workOrderLines
        .filter((l) => l.order_id === orderId && l.order_item_id !== itemId && l.boq_id === boq.id)
        .map((l) => ord.items?.find((x) => x.id === l.order_item_id)?.line_no)
        .filter(Boolean)
    : [];

  const slips = buildSerializedSlips(orderId, itemId);
  const returnSlips = buildSerializedReturnNotes(orderId, itemId);

  const rows = (boq?.items || []).map((bi) => {
    const inv = matchInventoryForBoqItem(bi);
    const suggested = inv ? null : suggestInventoryForBoqItem(bi);
    const reqQty = Number(bi.quantity || 0);
    const issuedQty = getNetIssuedForBoqItem(orderId, itemId, bi.id, inv?.id || null);
    const pendingQty = Math.max(0, reqQty - issuedQty);
    const availableStock = inv ? Number(inv.current_stock || 0) : 0;
    const issuableNow = inv ? availableStock : 0;
    const shortageQty = Math.max(0, pendingQty - issuableNow);
    return {
      reservation_id: bi.id,
      boq_item_id: bi.id,
      item_code: bi.item_code || inv?.item_code || null,
      description: bi.description,
      make: bi.make || inv?.make || "",
      unit: bi.unit || inv?.unit || "Nos",
      required_qty: reqQty,
      issued_qty: issuedQty,
      pending_qty: pendingQty,
      remaining_qty: pendingQty,
      inventory_item_id: inv?.id || null,
      inventory_name: inv?.name || null,
      suggested_item: suggested,
      rack: inv?.rack_number || null,
      slot: inv?.slot_number || null,
      rack_number: inv?.rack_number || null,
      slot_number: inv?.slot_number || null,
      available_stock: availableStock,
      in_stock: availableStock,
      issuable_now: issuableNow,
      shortage_qty: shortageQty,
    };
  });

  const totalRequired = rows.reduce((a, r) => a + r.required_qty, 0);
  const totalIssued = rows.reduce((a, r) => a + r.issued_qty, 0);
  const shortRows = rows.filter((r) => r.shortage_qty > 0).length;
  const unlinkedRows = rows.filter((r) => !r.inventory_item_id).length;

  const history = [];
  for (const s of slips) {
    for (const l of s.lines) {
      history.push({
        movement_no: `${s.slip_no}#${l.id}`,
        type: "ISSUE",
        item_code: l.item_code,
        description: l.description,
        quantity: l.qty,
        unit: l.unit,
        remarks: s.remarks ? `${s.slip_no} · ${s.remarks}` : s.slip_no,
        moved_by_name: s.issued_by_name,
        moved_at: s.issued_at,
      });
    }
  }
  for (const r of returnSlips) {
    for (const l of r.lines) {
      history.push({
        movement_no: l.movement_no || `${r.return_no}#${l.id}`,
        type: "ISSUE_RETURN",
        item_code: l.item_code,
        description: l.description,
        quantity: l.qty,
        unit: l.unit || "Nos",
        remarks: r.remarks ? `${r.return_no} (${r.reason_label}) · ${r.remarks}` : `${r.return_no} (${r.reason_label})`,
        moved_by_name: r.returned_by_name,
        moved_at: r.returned_at,
      });
    }
  }
  history.sort((a, b) => String(b.moved_at || "").localeCompare(String(a.moved_at || "")));

  res.json({
    order_id: orderId,
    order_no: ord.order_no,
    project_name: ord.project_name,
    order_item_id: itemId,
    line: {
      id: ordItem?.id || itemId,
      order_item_id: itemId,
      line_no: ordItem?.line_no || 1,
      description: ordItem?.description || "Work Order Line",
      panel_type: ordItem?.panel_type || "",
      quantity: ordItem?.quantity || 1,
      unit: ordItem?.unit || "Nos",
    },
    boq: boq ? { id: boq.id, boq_no: boq.boq_no, title: boq.title, status: boq.status } : null,
    boq_no: boq?.boq_no || null,
    job: rawJob ? { id: rawJob.id, job_no: rawJob.job_no, status: rawJob.status } : null,
    shared_with_lines: sharedWithLines,
    can_issue: req.ctx.can("inventory", "create"),
    can_override: req.ctx.isAdmin() || req.ctx.can("inventory", "approve"),
    totals: {
      required: totalRequired,
      issued: totalIssued,
      issued_pct: totalRequired > 0 ? Math.min(100, Math.round((totalIssued / totalRequired) * 100)) : 0,
      short_rows: shortRows,
      unlinked_rows: unlinkedRows,
    },
    rows,
    slips,
    return_slips: returnSlips,
    history,
  });
});

router.post("/work-orders/order/:orderId/lines/:itemId/issue-sheet/link-item", requirePerm("inventory", "edit"), (req, res) => {
  const boqItemId = Number(req.body?.boq_item_id ?? req.body?.reservation_id);
  const invId = Number(req.body?.inventory_item_id);
  const inv = db.inventoryItems.find((i) => !i.deleted_at && i.id === invId);
  if (!inv) return res.status(404).json({ detail: "Inventory item not found" });
  for (const boq of db.boqs) {
    const bi = (boq.items || []).find((i) => i.id === boqItemId);
    if (bi) {
      bi.inventory_item_id = inv.id;
      scheduleSave();
      return res.json({ ok: true, boq_item_id: bi.id, inventory_item_id: bi.inventory_item_id });
    }
  }
  res.status(404).json({ detail: "BOQ item not found" });
});

router.post("/work-orders/order/:orderId/lines/:itemId/issue", requirePerm("inventory", "create"), (req, res) => {
  const orderId = Number(req.params.orderId);
  const itemId = Number(req.params.itemId);
  const itemsIn = Array.isArray(req.body?.items)
    ? req.body.items
    : Array.isArray(req.body?.lines)
      ? req.body.lines
      : [];
  if (itemsIn.length === 0) return res.status(400).json({ detail: "Select at least one material line to issue" });

  const line = db.workOrderLines.find((l) => l.order_id === orderId && l.order_item_id === itemId);
  const boq = line?.boq_id
    ? db.boqs.find((b) => b.id === line.boq_id && !b.deleted_at)
    : db.boqs.find((b) => !b.deleted_at && b.order_id === orderId);

  const slipId = nextId();
  const slipNo = nextSeq("MATERIAL_ISSUE", getDefaultFyCode());
  const now = new Date().toISOString();
  const issuedLines = [];

  for (const ln of itemsIn) {
    const qty = Number(ln.qty ?? ln.quantity ?? 0);
    if (!(qty > 0)) continue;
    const rid = ln.reservation_id ?? ln.boq_item_id;
    const bi = rid && boq ? (boq.items || []).find((b) => b.id === Number(rid)) : null;
    const inv = ln.inventory_item_id || ln.item_id
      ? db.inventoryItems.find((i) => i.id === Number(ln.inventory_item_id || ln.item_id))
      : bi
        ? matchInventoryForBoqItem(bi)
        : null;
    if (!inv) return res.status(400).json({ detail: `Link "${bi?.description || "BOQ line"}" to a store item before issuing` });
    if (Number(inv.current_stock || 0) < qty) {
      return res.status(400).json({ detail: `Insufficient stock for ${inv.name} (${inv.current_stock} available)` });
    }
    inv.current_stock = Number(inv.current_stock || 0) - qty;
    db.stockMovements.unshift({
      id: nextId(),
      movement_no: `MOV-${String(nextId()).padStart(4, "0")}`,
      item_id: inv.id,
      movement_type: "ISSUE",
      quantity: qty,
      reference: slipNo,
      notes: req.body?.remarks || "",
      created_by: req.ctx.user.id,
      created_at: now,
    });
    issuedLines.push({
      id: nextId(),
      boq_item_id: bi?.id || ln.boq_item_id || null,
      item_id: inv.id,
      item_code: inv.item_code,
      description: inv.name,
      make: inv.make || bi?.make || "",
      qty,
      quantity: qty,
      returned_qty: 0,
      unit: inv.unit || "Nos",
    });
  }
  if (issuedLines.length === 0) return res.status(400).json({ detail: "Enter at least one positive quantity to issue" });

  const totalQty = issuedLines.reduce((a, l) => a + l.qty, 0);
  const slip = {
    id: slipId,
    slip_no: slipNo,
    order_id: orderId,
    order_item_id: itemId,
    issued_to: req.body?.issued_to || "Production Shopfloor",
    remarks: req.body?.remarks || "",
    override_reason: req.body?.override_reason || null,
    lines: issuedLines,
    line_count: issuedLines.length,
    qty: totalQty,
    returned_qty: 0,
    issued_by: req.ctx.user.id,
    issued_by_name: req.ctx.user.full_name,
    issued_at: now,
    created_at: now,
  };
  db.workOrderIssueSlips.unshift(slip);
  addAudit(req.ctx.user, "inventory", "MATERIAL_ISSUE", slipNo, null, null, { lines: issuedLines.length, qty: totalQty }, req.body?.remarks || null, req.ctx.ip);
  scheduleSave();
  res.status(201).json({
    slip_id: slip.id,
    slip_no: slip.slip_no,
    issued: issuedLines.map((l) => ({ item_code: l.item_code, description: l.description, qty: l.qty, unit: l.unit })),
    slip,
  });
});

router.get("/work-orders/issue-slips/:id", requirePerm("inventory", "view"), (req, res) => {
  const slip = db.workOrderIssueSlips.find((s) => s.id === Number(req.params.id));
  if (!slip) return res.status(404).json({ detail: "Issue slip not found" });
  const ord = db.orders.find((o) => o.id === slip.order_id);
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const ordItem = ord?.items?.find((i) => i.id === slip.order_item_id);
  const woLine = db.workOrderLines.find((l) => l.order_id === slip.order_id && l.order_item_id === slip.order_item_id);
  const boq = woLine?.boq_id ? db.boqs.find((b) => b.id === woLine.boq_id) : db.boqs.find((b) => b.order_id === slip.order_id);
  const job = db.productionJobs.find((j) => j.order_id === slip.order_id && (j.order_item_id === slip.order_item_id || (ordItem && j.line_no === ordItem.line_no)));
  const lines = (slip.lines || []).map((l) => {
    const q = Number(l.qty ?? l.quantity ?? 0);
    const ret = Number(l.returned_qty || 0);
    return {
      ...l,
      qty: q,
      returned_qty: ret,
      net_qty: Math.max(0, q - ret),
    };
  });
  const returns = [];
  for (const rn of db.workOrderReturnNotes.filter((r) => (r.issue_slip_id || r.slip_id) === slip.id)) {
    for (const rl of rn.lines || []) {
      returns.push({
        movement_no: rl.movement_no || rn.return_no,
        at: rn.returned_at || rn.created_at,
        item_code: rl.item_code,
        quantity: rl.qty ?? rl.quantity,
        unit: rl.unit || "Nos",
        by: rn.returned_by_name || userBrief(rn.created_by)?.full_name || "",
      });
    }
  }
  res.json({
    ...slip,
    order_no: ord?.order_no || null,
    customer_name: cust?.name || null,
    project_name: ord?.project_name || null,
    job_no: job?.job_no || null,
    boq_no: boq?.boq_no || null,
    line: {
      order_item_id: slip.order_item_id,
      line_no: ordItem?.line_no || 1,
      description: ordItem?.description || "Work Order Line",
      panel_type: ordItem?.panel_type || "",
      quantity: ordItem?.quantity || 1,
      unit: ordItem?.unit || "Nos",
    },
    issued_at: slip.issued_at || slip.created_at,
    issued_by_name: slip.issued_by_name || userBrief(slip.issued_by)?.full_name || "Store",
    line_count: lines.length,
    qty: lines.reduce((a, l) => a + l.qty, 0),
    returned_qty: lines.reduce((a, l) => a + l.returned_qty, 0),
    lines,
    returns,
  });
});

router.post("/work-orders/issue-slips/:id/return", requirePerm("inventory", "create"), (req, res) => {
  const slip = db.workOrderIssueSlips.find((s) => s.id === Number(req.params.id));
  if (!slip) return res.status(404).json({ detail: "Issue slip not found" });
  const linesIn = Array.isArray(req.body?.items)
    ? req.body.items
    : Array.isArray(req.body?.lines)
      ? req.body.lines
      : [];
  if (linesIn.length === 0) return res.status(400).json({ detail: "Enter return quantities first" });

  const reasonCode = String(req.body?.reason || "SPARE");
  const reasonLabel = RETURN_REASONS.find((r) => r.code === reasonCode)?.label || reasonCode;
  const now = new Date().toISOString();
  const noteId = nextId();
  const returnNo = nextSeq("MATERIAL_RETURN", getDefaultFyCode());
  const retLines = [];

  for (const ln of linesIn) {
    const qty = Number(ln.qty ?? ln.quantity ?? 0);
    const slipLine = (slip.lines || []).find((l) => l.id === Number(ln.line_id ?? ln.slip_line_id));
    if (!slipLine || !(qty > 0)) continue;
    const netAvail = Math.max(0, Number(slipLine.qty ?? slipLine.quantity ?? 0) - Number(slipLine.returned_qty || 0));
    if (qty > netAvail + 1e-6) {
      return res.status(400).json({ detail: `Cannot return more than net issued (${netAvail}) for ${slipLine.description}` });
    }
    const inv = db.inventoryItems.find((i) => i.id === slipLine.item_id);
    if (inv) inv.current_stock = Number(inv.current_stock || 0) + qty;
    slipLine.returned_qty = Number(slipLine.returned_qty || 0) + qty;
    const movNo = `MOV-${String(nextId()).padStart(4, "0")}`;
    db.stockMovements.unshift({
      id: nextId(),
      movement_no: movNo,
      item_id: slipLine.item_id,
      movement_type: "ISSUE_RETURN",
      quantity: qty,
      reference: returnNo,
      notes: req.body?.remarks || reasonLabel,
      created_by: req.ctx.user.id,
      created_at: now,
    });
    retLines.push({
      id: nextId(),
      item_id: slipLine.item_id,
      item_code: slipLine.item_code || inv?.item_code || "",
      description: slipLine.description,
      make: slipLine.make || inv?.make || "",
      unit: slipLine.unit || inv?.unit || "Nos",
      qty,
      quantity: qty,
      movement_no: movNo,
      reason: ln.reason || reasonCode,
    });
  }
  if (retLines.length === 0) return res.status(400).json({ detail: "No valid return quantities provided" });

  slip.returned_qty = (slip.lines || []).reduce((a, l) => a + Number(l.returned_qty || 0), 0);
  const note = {
    id: noteId,
    return_no: returnNo,
    order_id: slip.order_id,
    order_item_id: slip.order_item_id,
    slip_id: slip.id,
    issue_slip_id: slip.id,
    slip_no: slip.slip_no,
    issue_slip_no: slip.slip_no,
    reason: reasonCode,
    reason_label: reasonLabel,
    remarks: req.body?.remarks || "",
    lines: retLines,
    line_count: retLines.length,
    qty: retLines.reduce((a, l) => a + l.qty, 0),
    created_by: req.ctx.user.id,
    returned_by_name: req.ctx.user.full_name,
    returned_at: now,
    created_at: now,
  };
  db.workOrderReturnNotes.unshift(note);
  addAudit(req.ctx.user, "inventory", "MATERIAL_RETURN", returnNo, null, null, { slip_no: slip.slip_no, qty: note.qty }, reasonLabel, req.ctx.ip);
  scheduleSave();
  res.status(201).json({
    return_id: note.id,
    return_no: note.return_no,
    returned: retLines,
    note,
  });
});

router.get("/work-orders/return-notes/:id", requirePerm("inventory", "view"), (req, res) => {
  const note = db.workOrderReturnNotes.find((r) => r.id === Number(req.params.id));
  if (!note) return res.status(404).json({ detail: "Return note not found" });
  const slip = db.workOrderIssueSlips.find((s) => s.id === (note.issue_slip_id || note.slip_id));
  const orderId = note.order_id || slip?.order_id;
  const itemId = note.order_item_id || slip?.order_item_id;
  const ord = db.orders.find((o) => o.id === orderId);
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const ordItem = ord?.items?.find((i) => i.id === itemId);
  const woLine = db.workOrderLines.find((l) => l.order_id === orderId && l.order_item_id === itemId);
  const boq = woLine?.boq_id ? db.boqs.find((b) => b.id === woLine.boq_id) : db.boqs.find((b) => b.order_id === orderId);
  const job = db.productionJobs.find((j) => j.order_id === orderId && (j.order_item_id === itemId || (ordItem && j.line_no === ordItem.line_no)));
  const reasonLabel = note.reason_label || RETURN_REASONS.find((x) => x.code === note.reason)?.label || note.reason || "Spare return";
  res.json({
    ...note,
    order_id: orderId,
    order_no: ord?.order_no || null,
    customer_name: cust?.name || null,
    project_name: ord?.project_name || null,
    boq_no: boq?.boq_no || null,
    job_no: job?.job_no || null,
    issue_slip_id: note.issue_slip_id || note.slip_id || null,
    issue_slip_no: note.issue_slip_no || note.slip_no || null,
    issued_at: slip?.issued_at || slip?.created_at || null,
    issued_by_name: slip?.issued_by_name || (slip?.issued_by ? userBrief(slip.issued_by)?.full_name : null) || "Store",
    returned_at: note.returned_at || note.created_at,
    returned_by_name: note.returned_by_name || userBrief(note.created_by)?.full_name || "Production",
    reason_label: reasonLabel,
    line: {
      order_item_id: itemId,
      line_no: ordItem?.line_no || 1,
      description: ordItem?.description || "Work Order Line",
      panel_type: ordItem?.panel_type || "",
      quantity: ordItem?.quantity || 1,
      unit: ordItem?.unit || "Nos",
    },
    lines: (note.lines || []).map((l, idx) => ({
      ...l,
      id: l.id || idx + 1,
      qty: Number(l.qty ?? l.quantity ?? 0),
    })),
  });
});

// ---------- Production & Panels ----------
function istToday() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function canEnterProductionProgress(ctx) {
  const code = String(ctx?.role?.code || "").toUpperCase();
  return Boolean(ctx?.user?.is_superuser) || ["ADMIN", "MANAGEMENT", "PRODUCTION"].includes(code);
}

const DEFAULT_PROD_STAGES = [
  { label: "Material Prep" },
  { label: "Fabrication & Wiring" },
  { label: "Testing & QC" },
  { label: "FAT & Packing" },
];

function collectDrawingsForProdJob(j) {
  const orderId = Number(j.order_id || 0);
  if (!orderId) return { drawings: [], drawing_docs: [] };
  const woLine = db.workOrderLines.find(
    (l) => l.order_id === orderId && (!j.order_item_id || l.order_item_id === j.order_item_id)
  );
  const primaryDrawingId = woLine?.drawing_id ? Number(woLine.drawing_id) : null;

  const rawDrawings = (db.drawings || []).filter(
    (d) =>
      !d.deleted_at &&
      (Number(d.order_id) === orderId || (primaryDrawingId && Number(d.id) === primaryDrawingId))
  );

  const sortedDrawings = [...rawDrawings].sort((a, b) => {
    const aPrimary = primaryDrawingId && Number(a.id) === primaryDrawingId ? 0 : 1;
    const bPrimary = primaryDrawingId && Number(b.id) === primaryDrawingId ? 0 : 1;
    if (aPrimary !== bPrimary) return aPrimary - bPrimary;
    const aPanel = j.order_item_id && Number(a.order_item_id) === Number(j.order_item_id) ? 0 : 1;
    const bPanel = j.order_item_id && Number(b.order_item_id) === Number(j.order_item_id) ? 0 : 1;
    if (aPanel !== bPanel) return aPanel - bPanel;
    return Number(b.revision || 0) - Number(a.revision || 0) || Number(b.id) - Number(a.id);
  });

  const drawings = sortedDrawings.map((d) => ({
    id: d.id,
    source: "drawing",
    drawing_no: d.drawing_no,
    title: d.title,
    drawing_type: d.drawing_type || "GA",
    revision: Number(d.revision || 0),
    status: d.status || "DRAFT",
    filename: d.filename || `${d.drawing_no || `DWG-${d.id}`}.pdf`,
    mime_type: d.mime_type || "",
    file_size: Number(d.file_size || 0),
    order_item_id: d.order_item_id || null,
    is_primary: Boolean(primaryDrawingId && Number(d.id) === primaryDrawingId),
    updated_at: d.updated_at || d.created_at || null,
  }));

  const drawing_docs = (db.documents || [])
    .filter(
      (doc) =>
        !doc.deleted_at &&
        Number(doc.order_id) === orderId &&
        ["ENG_DRAW", "DRAW_APPR", "TECH_SPEC"].includes(doc.category_code) &&
        doc.status !== "ARCHIVED"
    )
    .sort((a, b) => Number(b.id) - Number(a.id))
    .map((doc) => {
      const latestVer = (db.documentVersions || [])
        .filter((v) => v.document_id === doc.id)
        .sort((a, b) => Number(b.revision || 0) - Number(a.revision || 0) || Number(b.id) - Number(a.id))[0];
      return {
        id: doc.id,
        version_id: latestVer?.id || doc.id,
        source: "document",
        doc_no: doc.doc_no || `DOC-${doc.id}`,
        title: doc.title || doc.original_filename || doc.filename || `Document #${doc.id}`,
        category_code: doc.category_code,
        version: doc.version || (latestVer ? `R${latestVer.revision}` : "1.0"),
        status: doc.status || "ACTIVE",
        filename: latestVer?.original_filename || doc.original_filename || doc.filename || `${doc.doc_no || `DOC-${doc.id}`}.pdf`,
        mime_type: latestVer?.mime_type || doc.mime_type || "",
        file_size: Number(latestVer?.file_size || doc.file_size || 0),
        updated_at: doc.updated_at || doc.created_at || null,
      };
    });

  return { drawings, drawing_docs };
}

function serializeProdJob(j) {
  const ord = db.orders.find((o) => o.id === j.order_id);
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const user = userBrief(j.assigned_to);
  const today = istToday();
  const stages = Array.isArray(j.stages) && j.stages.length ? j.stages : DEFAULT_PROD_STAGES;
  const plannedQty = Number(j.planned_quantity || (ord?.items || []).reduce((a, it) => a + Number(it.quantity || 0), 0) || 1);
  const pct = Number(j.progress_pct || 0);
  const completedQty = j.completed_quantity != null ? Number(j.completed_quantity) : Math.round((pct / 100) * plannedQty * 10) / 10;
  const stageIdx = Math.min(stages.length - 1, Math.floor((pct / 100) * stages.length));
  const currentStage = j.status === "COMPLETED" ? null : (j.current_stage || stages[stageIdx]?.label || null);
  const planFinish = j.plan_finish || j.target_date || null;
  const overdue = Boolean(planFinish && j.status !== "COMPLETED" && planFinish < today);
  const entries = (db.productionProgress || [])
    .filter((p) => p.job_id === j.id && !p.deleted_at)
    .sort((a, b) => String(b.entry_date || "").localeCompare(String(a.entry_date || "")) || b.id - a.id);
  const lastEntry = entries[0] || null;
  const lastEntryDate = lastEntry?.entry_date || null;
  const { drawings, drawing_docs } = collectDrawingsForProdJob(j);
  const orderItem = ord?.items?.find((it) => it.id === j.order_item_id);
  return {
    ...j,
    order_no: ord?.order_no || null,
    project_name: ord?.project_name || null,
    customer_name: cust?.name || null,
    panel_type: j.panel_type || orderItem?.panel_type || "",
    assigned_to_user: user,
    panel_count: (j.panels || []).length,
    stages,
    current_stage: currentStage,
    planned_quantity: plannedQty,
    completed_quantity: completedQty,
    plan_finish: planFinish,
    overdue,
    last_entry_date: lastEntryDate,
    last_progress_pct: lastEntry?.progress_pct != null ? lastEntry.progress_pct : (lastEntry ? pct : null),
    no_update_today: j.status !== "COMPLETED" && lastEntryDate !== today,
    drawings,
    drawing_docs,
    drawing_count: drawings.length + drawing_docs.length,
    primary_drawing: drawings[0] || null,
  };
}

function serializeProgressEntry(p) {
  const job = db.productionJobs.find((j) => j.id === p.job_id);
  const ord = job ? db.orders.find((o) => o.id === job.order_id) : null;
  const creator = userBrief(p.created_by || p.updated_by);
  return {
    ...p,
    entry_date: p.entry_date || String(p.created_at || "").slice(0, 10) || istToday(),
    job_no: p.job_no || job?.job_no || `JOB-${p.job_id}`,
    job_title: p.job_title || job?.title || "",
    project_name: p.project_name || ord?.project_name || "-",
    stage_label: p.stage_label ?? p.stage ?? null,
    units_completed: Number(p.units_completed || 0),
    progress_pct: p.progress_pct != null && p.progress_pct !== "" ? Number(p.progress_pct) : null,
    manpower: p.manpower != null && p.manpower !== "" ? Number(p.manpower) : null,
    remarks: p.remarks ?? p.notes ?? "",
    issues: p.issues || "",
    created_by: p.created_by || p.updated_by || null,
    created_by_name: p.created_by_name || creator?.full_name || null,
  };
}

router.get("/production", requirePerm("production", "view"), (req, res) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  let rows = db.productionJobs.filter((j) => !j.deleted_at);
  if (status) rows = rows.filter((j) => j.status === status);
  res.json(rows.map(serializeProdJob));
});

router.get("/production/:id/drawings", requirePerm("production", "view"), (req, res) => {
  const j = db.productionJobs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!j) return res.status(404).json({ detail: "Production job not found" });
  const ord = j.order_id ? db.orders.find((o) => o.id === j.order_id) : null;
  const { drawings, drawing_docs } = collectDrawingsForProdJob(j);
  res.json({
    job_id: j.id,
    job_no: j.job_no,
    title: j.title,
    order_id: j.order_id || null,
    order_no: ord?.order_no || null,
    drawings,
    drawing_docs,
    total: drawings.length + drawing_docs.length,
  });
});

router.post("/production", requirePerm("production", "create"), (req, res) => {
  const b = req.body || {};
  const id = nextId();
  const job = {
    id,
    job_no: nextSeq("JOB_CARD", b.financial_year || getDefaultFyCode()),
    order_id: b.order_id ? Number(b.order_id) : null,
    title: b.title || "Panel Assembly Job",
    status: "PENDING",
    assigned_to: b.assigned_to ? Number(b.assigned_to) : req.ctx.user.id,
    start_date: b.start_date || new Date().toISOString().slice(0, 10),
    target_date: b.target_date || null,
    progress_pct: 0,
    panels: [],
  };
  db.productionJobs.unshift(job);
  scheduleSave();
  res.status(201).json(serializeProdJob(job));
});

router.put("/production/:id", requirePerm("production", "edit"), (req, res) => {
  const j = db.productionJobs.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!j) return res.status(404).json({ detail: "Production job not found" });
  Object.assign(j, req.body || {}, { id: j.id });
  if (j.status === "COMPLETED") j.progress_pct = 100;
  scheduleSave();
  res.json(serializeProdJob(j));
});

function buildProdProjectRow(boq) {
  const ord = boq.order_id ? db.orders.find((o) => o.id === boq.order_id) : null;
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : (boq.customer_id ? db.customers.find((c) => c.id === boq.customer_id) : null);
  let resRows = db.projectReservations.filter((r) => !r.deleted_at && r.boq_id === boq.id);
  if (resRows.length === 0 && Array.isArray(boq.items)) {
    resRows = boq.items.map((it) => {
      const inv = db.inventoryItems.find(
        (iv) => iv.part_no === it.model || iv.item_code === it.item_code || iv.name.toLowerCase().includes(String(it.description || "").toLowerCase().slice(0, 12))
      );
      return {
        inventory_item_id: inv ? inv.id : null,
        required_qty: Number(it.quantity || 1),
        reserved_qty: 0,
        issued_qty: 0,
      };
    });
  }
  let requiredQty = 0;
  let reservedQty = 0;
  let issuedQty = 0;
  let shortageQty = 0;
  let readyLines = 0;
  let unmatchedLines = 0;
  for (const r of resRows) {
    const reqQ = Number(r.required_qty || 0);
    const resQ = Number(r.reserved_qty || 0);
    const issQ = Number(r.issued_qty || 0);
    const inv = r.inventory_item_id ? db.inventoryItems.find((iv) => iv.id === r.inventory_item_id) : null;
    if (!inv) unmatchedLines += 1;
    const freeStock = inv ? Number(inv.current_stock || 0) : 0;
    const rem = Math.max(0, reqQ - issQ);
    const lineShort = Math.max(0, rem - Math.min(resQ + freeStock, rem));
    if (lineShort === 0) readyLines += 1;
    requiredQty += reqQ;
    reservedQty += resQ;
    issuedQty += issQ;
    shortageQty += lineShort;
  }
  const lines = resRows.length;
  const readyQty = reservedQty + issuedQty;
  const readinessPct = requiredQty > 0 ? Math.min(100, Math.round((readyQty / requiredQty) * 100)) : 100;
  const issuedPct = requiredQty > 0 ? Math.min(100, Math.round((issuedQty / requiredQty) * 100)) : 0;
  const pendingIssueQty = Math.max(0, requiredQty - issuedQty);
  const partialPct = 80;
  const stallDays = 7;
  const refDate = boq.updated_at || boq.boq_date || null;
  const daysElapsed = refDate && !Number.isNaN(Date.parse(refDate))
    ? Math.max(1, Math.floor((Date.now() - Date.parse(refDate)) / 86400000))
    : 9;
  const stalledDays = readinessPct < 100 ? daysElapsed : 0;
  const stalled = readinessPct < 100 && stalledDays >= stallDays;
  return {
    boq_id: boq.id,
    order_id: boq.order_id || null,
    order_no: ord?.order_no || null,
    boq_no: boq.boq_no,
    customer_name: cust?.name || null,
    project_name: boq.project_name || ord?.project_name || boq.title,
    readiness_pct: readinessPct,
    ready_lines: readyLines,
    lines,
    unmatched_lines: unmatchedLines,
    staging_ready: readinessPct >= partialPct && readinessPct < 100,
    stalled,
    stalled_days: stalledDays,
    issued_pct: issuedPct,
    issued_qty: issuedQty,
    required_qty: requiredQty,
    pending_issue_qty: pendingIssueQty,
    shortage_qty: shortageQty,
  };
}

router.get("/production-dashboard", requirePerm("production", "view"), (req, res) => {
  const today = istToday();
  const allJobs = db.productionJobs.filter((j) => !j.deleted_at).map(serializeProdJob);
  const activeJobs = allJobs.filter((j) => j.status !== "COMPLETED");
  const cutoffMs = Date.now() - 14 * 86400000;
  const progressLogs = (db.productionProgress || [])
    .filter((p) => !p.deleted_at)
    .map(serializeProgressEntry)
    .filter((p) => !p.entry_date || Date.parse(p.entry_date) >= cutoffMs - 86400000 * 30)
    .sort((a, b) => String(b.entry_date || "").localeCompare(String(a.entry_date || "")) || b.id - a.id);

  const projects = db.boqs
    .filter((b) => !b.deleted_at && ["APPROVED", "REVISED"].includes(b.status))
    .map(buildProdProjectRow);

  const openPrs = db.purchaseRequisitions
    .filter((pr) => !pr.deleted_at && !["CLOSED", "CANCELLED", "REJECTED"].includes(pr.status))
    .map((pr) => {
      const ord = pr.order_id ? db.orders.find((o) => o.id === pr.order_id) : null;
      const lines = (pr.items || []).length;
      const totalQty = (pr.items || []).reduce((a, i) => a + Number(i.quantity || 0), 0);
      const ordQty = (pr.items || []).reduce((a, i) => a + Number(i.ordered_quantity || 0), 0);
      const orderedPct = totalQty > 0 ? Math.min(100, Math.round((ordQty / totalQty) * 100)) : 0;
      const priority = pr.priority || (/urgent/i.test(pr.remarks || "") ? "URGENT" : "NORMAL");
      return {
        id: pr.id,
        pr_no: pr.pr_no,
        lines,
        project_name: ord?.project_name || pr.project_name || pr.remarks || "-",
        title: pr.title || pr.remarks || pr.pr_no,
        priority,
        needed_by: pr.needed_by || null,
        overdue: Boolean(pr.needed_by && pr.needed_by < today),
        ordered_pct: orderedPct,
        status: pr.status,
      };
    });

  const incomingPos = db.purchaseOrders
    .filter((po) => !po.deleted_at && ["APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(po.status))
    .map((po) => {
      const vend = db.vendors.find((v) => v.id === po.vendor_id);
      const ord = po.order_id ? db.orders.find((o) => o.id === po.order_id) : null;
      const items = po.items || [];
      const orderedQty = items.reduce((a, i) => a + Number(i.quantity || 0), 0);
      const receivedQty = items.reduce((a, i) => a + Number(i.received_quantity || 0), 0);
      const pendingQty = Math.max(0, orderedQty - receivedQty);
      const pendingLines = items.filter((i) => Number(i.quantity || 0) > Number(i.received_quantity || 0)).length;
      return {
        id: po.id,
        po_no: po.po_no,
        pending_lines: pendingLines,
        total_lines: items.length,
        vendor_name: vend?.name || null,
        project_name: ord?.project_name || null,
        delivery_date: po.delivery_date || null,
        overdue: Boolean(po.delivery_date && po.delivery_date < today && pendingQty > 0),
        ordered_qty: orderedQty,
        received_qty: receivedQty,
        pending_qty: pendingQty,
      };
    })
    .filter((po) => po.pending_qty > 0);

  const recentGrns = (db.grns || [])
    .filter((g) => !g.deleted_at && (!g.receipt_date || Date.parse(g.receipt_date) >= cutoffMs))
    .map((g) => {
      const po = db.purchaseOrders.find((p) => p.id === g.po_id);
      const vend = po ? db.vendors.find((v) => v.id === po.vendor_id) : null;
      return {
        id: g.id,
        grn_no: g.grn_no,
        receipt_date: g.receipt_date || String(g.created_at || "").slice(0, 10),
        po_no: po?.po_no || g.po_no || null,
        vendor_name: vend?.name || g.vendor_name || null,
        quantity: (g.items || []).reduce((a, i) => a + Number(i.quantity || 0), 0),
        lines: (g.items || []).length,
        serials_pending: Boolean(g.serials_pending),
      };
    });

  const todayLogs = progressLogs.filter((p) => p.entry_date === today);
  const readyProjects = projects.filter((p) => p.readiness_pct >= 100).length;
  const blockedProjects = projects.filter((p) => p.readiness_pct < 100 && !p.staging_ready).length;
  res.json({
    today,
    can_enter: canEnterProductionProgress(req.ctx),
    thresholds: { partial_pct: 80, stall_days: 7 },
    projects,
    purchase_requisitions: openPrs,
    incoming_pos: incomingPos,
    recent_grns: recentGrns,
    jobs: activeJobs,
    progress: progressLogs,
    summary: {
      projects: projects.length,
      ready_projects: readyProjects,
      blocked_projects: blockedProjects,
      staging_ready: projects.filter((p) => p.staging_ready).length,
      stalled_projects: projects.filter((p) => p.stalled).length,
      open_prs: openPrs.length,
      urgent_prs: openPrs.filter((r) => r.priority === "URGENT").length,
      incoming_pos: incomingPos.length,
      overdue_pos: incomingPos.filter((p) => p.overdue).length,
      grns_recent: recentGrns.length,
      entries_today: todayLogs.length,
      units_today: todayLogs.reduce((a, p) => a + Number(p.units_completed || 0), 0),
      jobs_without_update_today: activeJobs.filter((j) => j.no_update_today).length,
      total: allJobs.length,
      pending: allJobs.filter((j) => j.status === "PENDING").length,
      in_progress: allJobs.filter((j) => j.status === "IN_PROGRESS").length,
      completed: allJobs.filter((j) => j.status === "COMPLETED").length,
    },
  });
});

router.get("/production-dashboard/progress", requirePerm("production", "view"), (req, res) => {
  const jobId = req.query.job_id ? Number(req.query.job_id) : null;
  const rows = (db.productionProgress || [])
    .filter((p) => !p.deleted_at && (!jobId || p.job_id === jobId))
    .map(serializeProgressEntry)
    .sort((a, b) => String(b.entry_date || "").localeCompare(String(a.entry_date || "")) || b.id - a.id);
  res.json({
    items: rows,
    can_enter: canEnterProductionProgress(req.ctx),
  });
});

router.post("/production-dashboard/progress", requirePerm("production", "edit"), (req, res) => {
  db.productionProgress = db.productionProgress || [];
  const b = req.body || {};
  const jobId = Number(b.job_id);
  const job = db.productionJobs.find((j) => j.id === jobId && !j.deleted_at);
  if (!job) return res.status(404).json({ detail: "Production job not found" });
  const ord = db.orders.find((o) => o.id === job.order_id);
  const pct = b.progress_pct !== undefined && b.progress_pct !== null && b.progress_pct !== "" ? Number(b.progress_pct) : null;
  const entry = {
    id: nextId(),
    job_id: jobId,
    job_no: job.job_no,
    job_title: job.title,
    project_name: ord?.project_name || "-",
    entry_date: b.entry_date || istToday(),
    stage_label: b.stage_label || b.stage || null,
    units_completed: Number(b.units_completed || 0),
    progress_pct: pct,
    manpower: b.manpower !== undefined && b.manpower !== null && b.manpower !== "" ? Number(b.manpower) : null,
    remarks: b.remarks ?? b.notes ?? "",
    issues: b.issues || "",
    created_by: req.ctx.user.id,
    created_by_name: req.ctx.user.full_name,
    created_at: new Date().toISOString(),
  };
  db.productionProgress.unshift(entry);
  if (entry.stage_label) job.current_stage = entry.stage_label;
  if (entry.units_completed > 0) job.completed_quantity = Number(job.completed_quantity || 0) + entry.units_completed;
  if (pct != null) {
    job.progress_pct = pct;
    if (pct >= 100) job.status = "COMPLETED";
    else if (pct > 0 && job.status === "PENDING") job.status = "IN_PROGRESS";
  }
  scheduleSave();
  res.status(201).json(serializeProgressEntry(entry));
});

router.put("/production-dashboard/progress/:id", requirePerm("production", "edit"), (req, res) => {
  db.productionProgress = db.productionProgress || [];
  const p = db.productionProgress.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!p) return res.status(404).json({ detail: "Progress entry not found" });
  const b = req.body || {};
  Object.assign(p, {
    ...(b.entry_date ? { entry_date: b.entry_date } : {}),
    ...(b.stage_label !== undefined ? { stage_label: b.stage_label } : {}),
    ...(b.units_completed !== undefined ? { units_completed: Number(b.units_completed || 0) } : {}),
    ...(b.progress_pct !== undefined ? { progress_pct: b.progress_pct === null || b.progress_pct === "" ? null : Number(b.progress_pct) } : {}),
    ...(b.manpower !== undefined ? { manpower: b.manpower === null || b.manpower === "" ? null : Number(b.manpower) } : {}),
    ...(b.remarks !== undefined ? { remarks: b.remarks || "" } : {}),
    ...(b.issues !== undefined ? { issues: b.issues || "" } : {}),
  });
  const job = db.productionJobs.find((j) => j.id === p.job_id);
  if (job && p.progress_pct != null) {
    job.progress_pct = p.progress_pct;
    if (p.progress_pct >= 100) job.status = "COMPLETED";
    else if (p.progress_pct > 0 && job.status === "PENDING") job.status = "IN_PROGRESS";
  }
  scheduleSave();
  res.json(serializeProgressEntry(p));
});

router.get("/production-jobs/:id/panels", requirePerm("production", "view"), (req, res) => {
  const j = db.productionJobs.find((x) => x.id === Number(req.params.id));
  if (!j) return res.status(404).json({ detail: "Job not found" });
  res.json(j.panels || []);
});

router.post("/production-jobs/:id/panels", requirePerm("production", "create"), (req, res) => {
  const j = db.productionJobs.find((x) => x.id === Number(req.params.id));
  if (!j) return res.status(404).json({ detail: "Job not found" });
  j.panels = j.panels || [];
  const count = Math.max(1, Math.min(50, Number(req.body?.count || 1)));
  const created = [];
  for (let i = 0; i < count; i++) {
    const p = {
      id: nextId(),
      job_id: j.id,
      panel_no: `${j.job_no}-P${String(j.panels.length + 1).padStart(2, "0")}`,
      status: "IN_ASSEMBLY",
      finished_item_id: null,
      allocations: [],
    };
    j.panels.push(p);
    created.push(p);
  }
  scheduleSave();
  res.status(201).json(created);
});

router.get("/production-jobs/:id/required-components", requirePerm("production", "view"), (req, res) => {
  const j = db.productionJobs.find((x) => x.id === Number(req.params.id));
  if (!j) return res.status(404).json({ detail: "Job not found" });
  const boq = db.boqs.find((b) => b.order_id === j.order_id);
  res.json({ job_id: j.id, items: boq?.items || [] });
});

function findPanel(panelId) {
  for (const j of db.productionJobs) {
    const p = (j.panels || []).find((x) => x.id === Number(panelId));
    if (p) return { job: j, panel: p };
  }
  return null;
}

router.get("/production-jobs/panels/:panelId", requirePerm("production", "view"), (req, res) => {
  const found = findPanel(req.params.panelId);
  if (!found) return res.status(404).json({ detail: "Panel not found" });
  res.json(found.panel);
});

router.patch("/production-jobs/panels/:panelId", requirePerm("production", "edit"), (req, res) => {
  const found = findPanel(req.params.panelId);
  if (!found) return res.status(404).json({ detail: "Panel not found" });
  Object.assign(found.panel, req.body || {}, { id: found.panel.id });
  scheduleSave();
  res.json(found.panel);
});

router.post("/production-jobs/panels/:panelId/allocate", requirePerm("production", "edit"), (req, res) => {
  const found = findPanel(req.params.panelId);
  if (!found) return res.status(404).json({ detail: "Panel not found" });
  found.panel.allocations = found.panel.allocations || [];
  const alloc = { id: nextId(), ...req.body, allocated_at: new Date().toISOString() };
  found.panel.allocations.push(alloc);
  scheduleSave();
  res.status(201).json(alloc);
});

router.post("/production-jobs/panels/:panelId/deallocate", requirePerm("production", "edit"), (req, res) => {
  const found = findPanel(req.params.panelId);
  if (!found) return res.status(404).json({ detail: "Panel not found" });
  const ids = Array.isArray(req.body?.allocation_ids) ? req.body.allocation_ids.map(Number) : [];
  found.panel.allocations = (found.panel.allocations || []).filter((a) => !ids.includes(a.id));
  scheduleSave();
  res.json({ ok: true });
});

router.post("/production-jobs/panels/:panelId/finish", requirePerm("production", "edit"), (req, res) => {
  const found = findPanel(req.params.panelId);
  if (!found) return res.status(404).json({ detail: "Panel not found" });
  found.panel.status = "FINISHED";
  found.panel.finished_at = new Date().toISOString();
  scheduleSave();
  res.json(found.panel);
});

// ---------- QA / FAT ----------
router.get("/qa", requirePerm("qa_fat", "view"), (req, res) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  let rows = db.qaReports.filter((r) => !r.deleted_at);
  if (status) rows = rows.filter((r) => r.status === status);
  res.json(
    rows.map((r) => {
      const ord = db.orders.find((o) => o.id === r.order_id);
      return { ...r, order_no: ord?.order_no || null, project_name: ord?.project_name || null };
    })
  );
});

router.post("/qa", requirePerm("qa_fat", "create"), (req, res) => {
  const b = req.body || {};
  const instIds = Array.isArray(b.instrument_ids) ? b.instrument_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
  const calCheck = validateQaInstruments(instIds);
  if (!calCheck.ok) return res.status(calCheck.status || 400).json({ detail: calCheck.detail });

  const id = nextId();
  const row = {
    id,
    report_no: nextSeq("QA_REPORT", b.financial_year || getDefaultFyCode()),
    order_id: b.order_id ? Number(b.order_id) : null,
    job_id: b.job_id ? Number(b.job_id) : null,
    inspection_type: b.inspection_type || "INTERNAL_QC",
    status: "DRAFT",
    inspector_id: req.ctx.user.id,
    inspected_at: b.inspected_at || new Date().toISOString().slice(0, 10),
    remarks: b.remarks || "",
    checklist: b.checklist || [],
    instrument_ids: instIds,
  };
  db.qaReports.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.post("/qa/:id/submit", requirePerm("qa_fat", "submit"), (req, res) => {
  const r = db.qaReports.find((x) => x.id === Number(req.params.id));
  if (!r) return res.status(404).json({ detail: "QA report not found" });
  const instIds = Array.isArray(req.body?.instrument_ids) ? req.body.instrument_ids : r.instrument_ids || [];
  const calCheck = validateQaInstruments(instIds);
  if (!calCheck.ok) return res.status(calCheck.status || 400).json({ detail: calCheck.detail });
  if (Array.isArray(req.body?.instrument_ids)) r.instrument_ids = instIds.map(Number);
  r.status = "SUBMITTED";
  scheduleSave();
  res.json(r);
});

router.post("/qa/:id/approve", requirePerm("qa_fat", "approve"), (req, res) => {
  const r = db.qaReports.find((x) => x.id === Number(req.params.id));
  if (!r) return res.status(404).json({ detail: "QA report not found" });
  const instIds = Array.isArray(req.body?.instrument_ids) ? req.body.instrument_ids : r.instrument_ids || [];
  const calCheck = validateQaInstruments(instIds);
  if (!calCheck.ok) return res.status(calCheck.status || 400).json({ detail: calCheck.detail });
  if (Array.isArray(req.body?.instrument_ids)) r.instrument_ids = instIds.map(Number);
  r.status = "APPROVED";
  r.approved_by = req.ctx.user.id;
  r.approved_at = new Date().toISOString();
  scheduleSave();
  res.json(r);
});

// ---------- Dispatch & Packing Lists ----------
function resolveDnLinkedInvoice(dn) {
  if (!dn) return null;
  return (
    (db.invoices || []).find((i) => !i.deleted_at && Number(i.dn_id) === Number(dn.id)) ||
    (dn.order_id ? (db.invoices || []).find((i) => !i.deleted_at && Number(i.order_id) === Number(dn.order_id)) : null) ||
    null
  );
}

router.get("/dispatch", requirePerm("dispatch", "view"), (req, res) => {
  res.json(
    db.dispatchNotes.filter((d) => !d.deleted_at).map((d) => {
      const ord = db.orders.find((o) => o.id === d.order_id);
      const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
      const inv = resolveDnLinkedInvoice(d);
      const pl = buildPackingListData({ dn: d, invoice: inv, order: ord, customer: cust, settings: db.settings });
      const storedPl = d.packing_list_id
        ? (db.packingLists || []).find((p) => Number(p.id) === Number(d.packing_list_id))
        : (db.packingLists || []).find((p) => Number(p.dn_id) === Number(d.id));
      return {
        ...d,
        order_no: ord?.order_no || null,
        project_name: ord?.project_name || null,
        customer_name: cust?.name || null,
        invoice_id: inv?.id || null,
        invoice_no: d.invoice_no || inv?.invoice_no || null,
        packing_list_id: storedPl?.id || d.packing_list_id || null,
        packing_list_no: storedPl?.packing_list_no || pl.packing_list_no,
        warranty_cert_id: d.warranty_cert_id || null,
        serial_nos: d.serial_nos || [],
        package_unit: pl.package_unit,
        total_packages: pl.total_packings,
        total_weight_kg: pl.total_weight_kg,
        net_weight_kg: d.net_weight_kg ?? pl.net_weight_kg ?? pl.total_weight_kg,
        gross_weight_kg: d.gross_weight_kg ?? pl.gross_weight_kg ?? pl.total_weight_kg,
      };
    })
  );
});

router.post("/dispatch", requirePerm("dispatch", "create"), (req, res) => {
  const b = req.body || {};
  const ord = db.orders.find((o) => o.id === Number(b.order_id));
  if (ord && ["TRADING", "MANUFACTURING"].includes(classifyWorkflowType(ord))) {
    const out = processOrderDispatch(ord, b, req.ctx);
    if (!out.ok) return res.status(out.status || 400).json({ detail: out.detail });
    return res.status(201).json({
      ...out.dispatch_note,
      packing_list: out.packing_list || null,
      warranty_certificate: out.warranty_certificate || null,
    });
  }
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const custId = ord?.customer_id || (b.customer_id ? Number(b.customer_id) : null);
  let creditOverrideMeta = null;
  if (custId) {
    const creditGate = evaluateCustomerCreditGate(custId, 0);
    if (creditGate.blocked) {
      const wantOverride = Boolean(b.credit_override || b.override_gate);
      const reason = String(b.credit_override_reason || b.override_reason || "").trim();
      const isAuth = Boolean(req.ctx.isAdmin() || ["MGT", "ACC"].includes(req.ctx.dept?.code));
      if (!wantOverride) {
        return res.status(400).json({ detail: creditGate.reasons[0] || "Dispatch blocked by Customer Credit Control / AR Aging gate." });
      }
      if (!isAuth || reason.length < 5) {
        return res.status(403).json({ detail: "Only Management, Accounts, or Admin can override Credit Hold with a reason (min 5 characters)." });
      }
      creditOverrideMeta = {
        credit_override_by: req.ctx.user.id,
        credit_override_reason: reason,
      };
    }
  }
  const rawItems = Array.isArray(b.items) && b.items.length ? b.items : ord?.items || [];
  const items = normalizePackingItems(rawItems);
  const row = {
    id: nextId(),
    ...(creditOverrideMeta || {}),
    dn_no: nextSeq("DISPATCH", ord?.financial_year || getDefaultFyCode()),
    packing_list_no: String(b.packing_list_no || "1").trim() || "1",
    order_id: b.order_id ? Number(b.order_id) : null,
    dispatch_date: b.dispatch_date || new Date().toISOString().slice(0, 10),
    transporter: b.transporter || "",
    lr_no: b.lr_no || "",
    vehicle_no: b.vehicle_no || "",
    eway_bill_no: b.eway_bill_no || "",
    dispatch_address: b.dispatch_address || "",
    total_packages: b.total_packages != null && b.total_packages !== "" ? Number(b.total_packages) : items.length,
    package_unit: b.package_unit || "",
    consignee_name: b.consignee_name || cust?.contact_person || cust?.name || "",
    consignee_address: b.consignee_address || b.dispatch_address || "",
    consignee_gstin: b.consignee_gstin || cust?.gstin || "",
    consignee_contact: b.consignee_contact || b.consignee_contact_person || cust?.contact_person || "",
    consignee_phone: b.consignee_phone || b.consignee_mobile || cust?.contact_phone || "",
    buyer_name: b.buyer_name || cust?.name || "",
    buyer_address: b.buyer_address || "",
    buyer_gstin: b.buyer_gstin || cust?.gstin || "",
    invoice_no: b.invoice_no || "",
    invoice_date: b.invoice_date || "",
    notes: b.notes || "",
    status: b.status || "PACKED",
    invoice_value: Number(b.invoice_value || ord?.order_value || 0),
    items,
    created_by: req.ctx.user.id,
    created_at: new Date().toISOString(),
  };
  db.dispatchNotes.unshift(row);
  saveNow();
  res.status(201).json(row);
});

router.put("/dispatch/:id", requirePerm("dispatch", "edit"), (req, res) => {
  const d = db.dispatchNotes.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Dispatch note not found" });
  const patch = { ...(req.body || {}) };
  if (Array.isArray(patch.items)) patch.items = normalizePackingItems(patch.items);
  Object.assign(d, patch, { id: d.id });
  saveNow();
  res.json(d);
});

router.get("/dispatch/:id/packing-list", requirePerm("dispatch", "view"), (req, res) => {
  const dn = db.dispatchNotes.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!dn) return res.status(404).json({ detail: "Dispatch note not found" });
  const ord = dn.order_id ? db.orders.find((o) => o.id === dn.order_id) : null;
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const inv = resolveDnLinkedInvoice(dn);
  res.json(buildPackingListData({ dn, invoice: inv, order: ord, customer: cust, settings: db.settings }));
});

router.put("/dispatch/:id/packing-list", requirePerm("dispatch", "edit"), (req, res) => {
  const dn = db.dispatchNotes.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!dn) return res.status(404).json({ detail: "Dispatch note not found" });
  const b = req.body || {};
  const fields = [
    "packing_list_no", "package_unit", "total_packages", "transporter", "lr_no", "vehicle_no",
    "consignee_name", "consignee_address", "consignee_gstin", "consignee_contact", "consignee_phone",
    "buyer_name", "buyer_address", "buyer_gstin", "invoice_no", "invoice_date",
  ];
  for (const k of fields) {
    if (b[k] !== undefined) {
      dn[k] = k === "total_packages" ? (b[k] === "" || b[k] === null ? null : Number(b[k])) : b[k];
    }
  }
  if (Array.isArray(b.items)) {
    dn.items = normalizePackingItems(b.items);
  }
  dn.updated_at = new Date().toISOString();
  const ord = dn.order_id ? db.orders.find((o) => o.id === dn.order_id) : null;
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const inv = resolveDnLinkedInvoice(dn);
  const storedPl = buildAndSavePackingList({ dn, invoice: inv, order: ord, customer: cust, payload: b, ctx: req.ctx });
  addAudit(req.ctx.user, "dispatch", "PACKING_LIST_UPDATE", dn.dn_no, null, null, { packing_list_no: dn.packing_list_no, packing_list_id: storedPl?.id }, null, req.ctx.ip);
  saveNow();
  res.json({
    ...buildPackingListData({ dn, invoice: inv, order: ord, customer: cust, settings: db.settings }),
    packing_list_id: storedPl?.id || dn.packing_list_id || null,
    packages: storedPl?.packages || [],
  });
});

router.get("/dispatch/:id/packing-list/pdf", requirePerm("dispatch", "view"), async (req, res) => {
  const dn = db.dispatchNotes.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!dn) return res.status(404).json({ detail: "Dispatch note not found" });
  const ord = dn.order_id ? db.orders.find((o) => o.id === dn.order_id) : null;
  const cust = ord ? db.customers.find((c) => c.id === ord.customer_id) : null;
  const inv = resolveDnLinkedInvoice(dn);
  const pl = buildPackingListData({ dn, invoice: inv, order: ord, customer: cust, settings: db.settings });
  const buf = await generatePackingListPdf(pl, db.settings);
  const fnameBase = String(pl.invoice_no || dn.dn_no || `DN_${dn.id}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Packing_List_${fnameBase}.pdf"`);
  res.send(buf);
});

// ---------- Delivery Challans ----------
function resolveChallanParty(b, existing = {}) {
  const partyType = String(b.party_type || existing.party_type || "CUSTOMER").toUpperCase();
  const vendorId = b.vendor_id != null ? Number(b.vendor_id) : existing.vendor_id || null;
  const customerId = b.customer_id != null ? Number(b.customer_id) : existing.customer_id || null;
  const siteId = b.site_id != null ? Number(b.site_id) : existing.site_id || null;
  let partyObj = null;
  if (partyType === "VENDOR" && vendorId) partyObj = db.vendors.find((v) => v.id === vendorId);
  else if (partyType === "SITE" && siteId) partyObj = (db.challanSites || []).find((s) => s.id === siteId);
  else if (customerId) partyObj = db.customers.find((c) => c.id === customerId);
  return {
    party_type: partyType,
    vendor_id: partyType === "VENDOR" ? vendorId : null,
    customer_id: partyType === "CUSTOMER" ? customerId : null,
    site_id: partyType === "SITE" ? siteId : null,
    party_id: vendorId || customerId || siteId || existing.party_id || null,
    party_name: b.party_name || partyObj?.name || existing.party_name || "Customer",
    party_address: b.party_address ?? partyObj?.address ?? existing.party_address ?? "",
    party_gstin: b.party_gstin ?? partyObj?.gstin ?? existing.party_gstin ?? "",
    party_state: b.party_state ?? partyObj?.state ?? existing.party_state ?? "",
  };
}

function normalizeChallanDateDiff(expectedReturnDate, status) {
  if (!expectedReturnDate || !["ISSUED", "PARTIALLY_RETURNED", "APPROVED"].includes(status)) {
    return { is_overdue: false, overdue_days: 0, days_left: 0 };
  }
  const today = istToday();
  const t0 = new Date(`${today}T00:00:00Z`).getTime();
  const t1 = new Date(`${String(expectedReturnDate).slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(t0) || Number.isNaN(t1)) return { is_overdue: false, overdue_days: 0, days_left: 0 };
  const diffDays = Math.round((t1 - t0) / 86400000);
  if (diffDays < 0) return { is_overdue: true, overdue_days: Math.abs(diffDays), days_left: 0 };
  return { is_overdue: false, overdue_days: 0, days_left: diffDays };
}

function serializeChallan(c) {
  const status = c.status === "APPROVED" ? "ISSUED" : (c.status || "DRAFT");
  const challanDate = c.challan_date || c.issue_date || (c.created_at ? String(c.created_at).slice(0, 10) : istToday());
  const creator = c.created_by ? db.users.find((u) => u.id === c.created_by) : null;
  const approver = c.approved_by ? db.users.find((u) => u.id === c.approved_by) : null;
  const rejector = c.rejected_by ? db.users.find((u) => u.id === c.rejected_by) : null;
  const items = (c.items || []).map((it, idx) => {
    const inv = it.item_id ? db.inventoryItems.find((i) => i.id === Number(it.item_id)) : null;
    const qty = Number(it.quantity || 0);
    const returnedQty = Number(it.returned_qty ?? it.returned_quantity ?? 0);
    const writtenOffQty = Number(it.written_off_qty ?? 0);
    const outstandingQty = Math.max(0, qty - returnedQty - writtenOffQty);
    const serialsList = Array.isArray(it.serials)
      ? it.serials.map((s) => ({
          serial_id: Number(s.serial_id ?? s.id),
          serial_no: s.serial_no || db.serials.find((x) => x.id === Number(s.serial_id ?? s.id))?.serial_no || String(s.serial_id ?? s.id),
          state: s.state || "OUT",
          serial_status: s.serial_status || s.state || "OUT",
        }))
      : Array.isArray(it.serial_ids)
      ? it.serial_ids.map((sid) => {
          const found = db.serials.find((x) => x.id === Number(sid));
          return {
            serial_id: Number(sid),
            serial_no: found?.serial_no || String(sid),
            state: "OUT",
            serial_status: found?.status || "OUT",
          };
        })
      : [];
    return {
      ...it,
      line_no: it.line_no || idx + 1,
      item_code: it.item_code || inv?.item_code || null,
      hsn_code: it.hsn_code || inv?.hsn_code || "",
      unit: it.unit || inv?.unit || "Nos",
      serial_tracked: Boolean(it.serial_tracked ?? inv?.serial_tracked),
      quantity: qty,
      returned_qty: returnedQty,
      returned_quantity: returnedQty,
      written_off_qty: writtenOffQty,
      outstanding_qty: outstandingQty,
      pending_return_qty: outstandingQty,
      serials: serialsList,
    };
  });
  const totalQty = items.reduce((s, l) => s + Number(l.quantity || 0), 0);
  const outstandingQty = items.reduce((s, l) => s + Number(l.outstanding_qty || 0), 0);
  const dateDiff = c.challan_type === "RETURNABLE"
    ? normalizeChallanDateDiff(c.expected_return_date, status)
    : { is_overdue: false, overdue_days: 0, days_left: 0 };

  return {
    ...c,
    status,
    challan_date: challanDate,
    purpose: c.purpose || "JOB_WORK",
    party_type: c.party_type || "CUSTOMER",
    alert_on_overdue: c.alert_on_overdue ?? true,
    created_by_name: c.created_by_name || creator?.full_name || "Admin",
    approved_by_name: c.approved_by_name || approver?.full_name || null,
    rejected_by_name: c.rejected_by_name || rejector?.full_name || null,
    can_approve: status === "SUBMITTED" && reqCanApprove(c),
    total_qty: totalQty,
    outstanding_qty: outstandingQty,
    is_overdue: dateDiff.is_overdue,
    overdue_days: dateDiff.overdue_days,
    returns: Array.isArray(c.returns) ? c.returns : [],
    items,
  };
}
function reqCanApprove() {
  return true;
}

router.get("/challans/lookup/items", requirePerm("challans", "view"), (req, res) => {
  res.json(
    db.inventoryItems
      .filter((i) => !i.deleted_at)
      .map((i) => ({
        id: i.id,
        item_code: i.item_code,
        name: i.name,
        hsn_code: i.hsn_code || "",
        unit: i.unit || "Nos",
        current_stock: i.current_stock ?? 0,
        standard_cost: i.standard_cost ?? 0,
        serial_tracked: Boolean(i.serial_tracked),
      }))
  );
});

router.get("/challans/lookup/parties", requirePerm("challans", "view"), (req, res) => {
  const pt = String(req.query.party_type || "CUSTOMER").toUpperCase();
  if (pt === "VENDOR") {
    return res.json(db.vendors.map((v) => ({ id: v.id, code: v.code || "", name: v.name, address: v.address || "", city: v.city || "", state: v.state || "", gstin: v.gstin || "" })));
  }
  if (pt === "SITE") {
    const sites = db.challanSites || [];
    return res.json(sites);
  }
  return res.json(db.customers.map((c) => ({ id: c.id, code: c.code || "", name: c.name, address: c.address || "", city: c.city || "", state: c.state || "", gstin: c.gstin || "" })));
});

router.get("/challans/lookup/serials", requirePerm("challans", "view"), (req, res) => {
  const itemId = Number(req.query.item_id);
  res.json(db.serials.filter((s) => s.item_id === itemId && s.status === "IN_STOCK"));
});

router.post("/challans/sites", requirePerm("challans", "create"), (req, res) => {
  db.challanSites = db.challanSites || [];
  const s = { id: nextId(), ...req.body };
  db.challanSites.push(s);
  scheduleSave();
  res.status(201).json(s);
});

router.get("/challans/summary", requirePerm("challans", "view"), (req, res) => {
  const all = db.challans.filter((c) => !c.deleted_at).map(serializeChallan);
  const awaiting = all.filter((c) => c.status === "SUBMITTED").length;
  const openReturnable = all.filter((c) => c.challan_type === "RETURNABLE" && ["ISSUED", "PARTIALLY_RETURNED"].includes(c.status)).length;
  const overdue = all.filter((c) => c.is_overdue).length;
  const drafts = all.filter((c) => ["DRAFT", "REJECTED"].includes(c.status)).length;
  res.json({
    total: all.length,
    pending_approval: awaiting,
    awaiting_approval: awaiting,
    open_returnable: openReturnable,
    overdue,
    drafts,
    total_value: all.reduce((a, c) => a + Number(c.total_value || 0), 0),
  });
});

router.get("/challans/pending-returns", requirePerm("challans", "view"), (req, res) => {
  const challans = db.challans
    .filter((c) => !c.deleted_at && c.challan_type === "RETURNABLE")
    .map(serializeChallan)
    .filter((c) => ["ISSUED", "PARTIALLY_RETURNED"].includes(c.status));
  const pendingLines = [];
  for (const c of challans) {
    const diff = normalizeChallanDateDiff(c.expected_return_date, c.status);
    for (const l of c.items || []) {
      if (Number(l.outstanding_qty || 0) <= 0) continue;
      pendingLines.push({
        challan_item_id: l.id,
        challan_id: c.id,
        challan_no: c.challan_no,
        purpose: c.purpose,
        party_name: c.party_name,
        description: l.description,
        item_code: l.item_code || null,
        sent_qty: l.quantity,
        returned_qty: l.returned_qty,
        outstanding_qty: l.outstanding_qty,
        unit: l.unit || "Nos",
        serials_out: (l.serials || []).filter((s) => s.state === "OUT").map((s) => s.serial_no),
        expected_return_date: c.expected_return_date,
        is_overdue: diff.is_overdue,
        overdue_days: diff.overdue_days,
        days_left: diff.days_left,
      });
    }
  }
  res.json(pendingLines);
});

router.get("/challans", requirePerm("challans", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const ctype = req.query.challan_type ? String(req.query.challan_type).toUpperCase() : null;
  const overdueOnly = String(req.query.overdue || "").toLowerCase() === "true";
  let rows = db.challans.filter((c) => !c.deleted_at).map(serializeChallan);
  if (q) rows = rows.filter((c) => `${c.challan_no} ${c.party_name || ""} ${c.vehicle_no || ""}`.toLowerCase().includes(q));
  if (ctype && ctype !== "ALL") rows = rows.filter((c) => c.challan_type === ctype);
  if (status && status !== "ALL") {
    const allowed = status.split(",").map((s) => s.trim()).filter(Boolean);
    rows = rows.filter((c) => allowed.includes(c.status));
  }
  if (overdueOnly) {
    rows = rows.filter((c) => c.is_overdue);
  }
  res.json(rows);
});

function buildChallanItems(rawItems = []) {
  return rawItems.map((it, idx) => {
    const inv = it.item_id ? db.inventoryItems.find((i) => i.id === Number(it.item_id)) : null;
    const serialIds = Array.isArray(it.serial_ids) ? it.serial_ids.map(Number) : [];
    const serials = serialIds.map((sid) => {
      const found = db.serials.find((s) => s.id === sid);
      return { serial_id: sid, serial_no: found?.serial_no || String(sid), state: "OUT" };
    });
    return {
      id: it.id || nextId(),
      line_no: idx + 1,
      item_id: it.item_id ? Number(it.item_id) : null,
      item_code: inv?.item_code || null,
      description: it.description || inv?.name || "",
      hsn_code: it.hsn_code || inv?.hsn_code || "",
      unit: it.unit || inv?.unit || "Nos",
      quantity: Number(it.quantity || 0),
      rate: it.rate != null && it.rate !== "" ? Number(it.rate) : null,
      gst_rate: it.gst_rate != null && it.gst_rate !== "" ? Number(it.gst_rate) : null,
      remarks: it.remarks || "",
      returned_qty: Number(it.returned_qty ?? it.returned_quantity ?? 0),
      returned_quantity: Number(it.returned_qty ?? it.returned_quantity ?? 0),
      written_off_qty: Number(it.written_off_qty ?? 0),
      serial_ids: serialIds,
      serials,
    };
  });
}

router.post("/challans", requirePerm("challans", "create"), (req, res) => {
  const b = req.body || {};
  const party = resolveChallanParty(b);
  const items = buildChallanItems(b.items || []);
  const totalValue = items.reduce((a, i) => a + Number(i.quantity || 0) * Number(i.rate || 0), 0);
  const c = {
    id: nextId(),
    challan_no: nextSeq("CHALLAN", b.financial_year || getDefaultFyCode()),
    challan_type: b.challan_type || "RETURNABLE",
    purpose: b.purpose || "JOB_WORK",
    ...party,
    contact_person: b.contact_person || null,
    contact_phone: b.contact_phone || null,
    order_id: b.order_id ? Number(b.order_id) : null,
    challan_date: b.challan_date || b.issue_date || istToday(),
    issue_date: b.challan_date || b.issue_date || istToday(),
    expected_return_date: b.expected_return_date || null,
    alert_on_overdue: b.alert_on_overdue ?? true,
    transporter: b.transporter || null,
    vehicle_no: b.vehicle_no || null,
    eway_bill_no: b.eway_bill_no || null,
    place_of_supply: b.place_of_supply || null,
    remarks: b.remarks || null,
    status: b.submit ? "SUBMITTED" : "DRAFT",
    total_value: totalValue,
    returns: [],
    items,
    created_by: req.ctx.user.id,
    created_by_name: req.ctx.user.full_name,
    created_at: new Date().toISOString(),
  };
  db.challans.unshift(c);
  scheduleSave();
  res.status(201).json(serializeChallan(c));
});

router.get("/challans/:id", requirePerm("challans", "view"), (req, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!c) return res.status(404).json({ detail: "Challan not found" });
  res.json(serializeChallan(c));
});

router.put("/challans/:id", requirePerm("challans", "edit"), (req, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!c) return res.status(404).json({ detail: "Challan not found" });
  const b = req.body || {};
  const party = resolveChallanParty(b, c);
  const items = Array.isArray(b.items) ? buildChallanItems(b.items) : c.items;
  const totalValue = (items || []).reduce((a, i) => a + Number(i.quantity || 0) * Number(i.rate || 0), 0);
  Object.assign(c, {
    ...b,
    ...party,
    items,
    total_value: totalValue,
    challan_date: b.challan_date || c.challan_date || c.issue_date,
    issue_date: b.challan_date || c.issue_date,
    status: b.submit ? "SUBMITTED" : c.status,
    id: c.id,
  });
  scheduleSave();
  res.json(serializeChallan(c));
});

for (const [act, st] of [
  ["submit", "SUBMITTED"],
  ["approve", "ISSUED"],
  ["reject", "REJECTED"],
  ["cancel", "CANCELLED"],
  ["close", "CLOSED"],
]) {
  router.post(`/challans/:id/${act}`, requirePerm("challans", act === "submit" || act === "cancel" ? "edit" : "approve"), (req, res) => {
    const c = db.challans.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
    if (!c) return res.status(404).json({ detail: "Challan not found" });
    c.status = st;
    if (act === "reject") {
      c.decision_remarks = req.body?.remarks || req.body?.reason || "";
      c.rejected_by = req.ctx.user.id;
      c.rejected_by_name = req.ctx.user.full_name;
    } else if (act === "close") {
      c.close_reason = req.body?.reason || req.body?.remarks || "Short-closed";
      for (const it of c.items || []) {
        const ret = Number(it.returned_qty ?? it.returned_quantity ?? 0);
        const rem = Math.max(0, Number(it.quantity || 0) - ret);
        it.written_off_qty = rem;
      }
    } else if (req.body?.remarks || req.body?.reason) {
      c.remarks = req.body.remarks || req.body.reason;
    }
    if (act === "approve") {
      c.approved_by = req.ctx.user.id;
      c.approved_by_name = req.ctx.user.full_name;
      c.approved_at = new Date().toISOString();
      for (const it of c.items || []) {
        if (it.item_id) {
          const inv = db.inventoryItems.find((i) => i.id === Number(it.item_id));
          if (inv) inv.current_stock = Math.max(0, Number(inv.current_stock || 0) - Number(it.quantity || 0));
        }
        for (const s of it.serials || []) {
          const sr = db.serials.find((x) => x.id === Number(s.serial_id));
          if (sr) sr.status = "ISSUED";
        }
      }
    }
    scheduleSave();
    res.json(serializeChallan(c));
  });
}

router.post("/challans/:id/returns", requirePerm("challans", "edit"), (req, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!c) return res.status(404).json({ detail: "Challan not found" });
  const b = req.body || {};
  c.returns = c.returns || [];
  const retLines = [];
  for (const ln of b.lines || []) {
    const it = (c.items || []).find((i) => i.id === Number(ln.challan_item_id || ln.line_id || ln.id));
    const qty = Number(ln.quantity || 0);
    if (it && qty > 0) {
      it.returned_qty = Number(it.returned_qty ?? it.returned_quantity ?? 0) + qty;
      it.returned_quantity = it.returned_qty;
      if (it.item_id) {
        const inv = db.inventoryItems.find((x) => x.id === Number(it.item_id));
        if (inv) inv.current_stock = Number(inv.current_stock || 0) + qty;
      }
      const returnedSerialIds = Array.isArray(ln.serial_ids) ? ln.serial_ids.map(Number) : [];
      for (const s of it.serials || []) {
        if (returnedSerialIds.includes(Number(s.serial_id))) {
          s.state = "RETURNED";
          const sr = db.serials.find((x) => x.id === Number(s.serial_id));
          if (sr) sr.status = "IN_STOCK";
        }
      }
      retLines.push({
        challan_item_id: it.id,
        description: it.description,
        quantity: qty,
        condition: ln.condition || "OK",
      });
    }
  }
  const returnNo = `DCR-${c.challan_no}-${String(c.returns.length + 1).padStart(2, "0")}`;
  c.returns.unshift({
    id: nextId(),
    return_no: returnNo,
    return_date: b.return_date || istToday(),
    party_reference: b.party_reference || "",
    remarks: b.remarks || "",
    received_by_name: req.ctx.user.full_name,
    lines: retLines,
  });
  const allReturned = (c.items || []).every(
    (i) => Number(i.returned_qty ?? i.returned_quantity ?? 0) + Number(i.written_off_qty ?? 0) >= Number(i.quantity || 0)
  );
  c.status = allReturned ? "CLOSED" : "PARTIALLY_RETURNED";
  scheduleSave();
  res.json({ ...serializeChallan(c), return_no: returnNo });
});

router.get("/challans/:id/pdf", requirePerm("challans", "download"), async (req, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!c) return res.status(404).json({ detail: "Challan not found" });
  const sc = serializeChallan(c);
  const buf = await generateStandardDocPdf({
    docTitle: req.query.format === "gatepass" ? `GATE PASS (${sc.challan_type})` : `DELIVERY CHALLAN (${sc.challan_type})`,
    docNo: sc.challan_no,
    docDate: sc.challan_date,
    status: sc.status,
    partyLabel: "Consignee / Party",
    partyName: sc.party_name || "Customer",
    items: (sc.items || []).map((i, idx) => ({
      line_no: idx + 1,
      description: i.description,
      quantity: i.quantity,
      unit: i.unit || "Nos",
      unit_price: i.rate || 0,
      amount: Number(i.quantity || 1) * Number(i.rate || 0),
    })),
    totals: [{ label: "Declared Value", value: fmtINR(sc.total_value), bold: true }],
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${sc.challan_no.replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

// ---------- Proforma Invoices ----------
function isIntraState(cust) {
  const companyState = String(db.settings?.company_state || "Uttar Pradesh").trim().toLowerCase();
  const custState = String(cust?.state || "").trim().toLowerCase();
  return !custState || custState === companyState;
}

function serializeProforma(p) {
  const cust = db.customers.find((c) => c.id === p.customer_id);
  const ord = p.order_id ? db.orders.find((o) => o.id === p.order_id) : null;
  const quot = p.quotation_id ? db.quotations.find((q) => q.id === p.quotation_id) : null;
  const sourceType = p.source_type || (p.quotation_id && !p.order_id ? "QUOTATION" : "ORDER");
  const sourceNo = p.source_no || (sourceType === "QUOTATION" ? quot?.quotation_no : ord?.order_no) || "-";
  const amountMode = p.amount_mode || (p.advance_percent ? "ADVANCE" : "FULL");
  const grandTotal = Number(p.grand_total || 0);
  const payableAmount = Number(
    p.payable_amount ?? (amountMode === "ADVANCE" && p.advance_percent ? Math.round((grandTotal * Number(p.advance_percent)) / 100) : grandTotal)
  );
  const validUntil = p.valid_until || p.pi_date;
  const today = new Date().toISOString().slice(0, 10);
  const isExpired = p.status === "ISSUED" && validUntil ? validUntil < today : false;
  const intra = isIntraState(cust);
  const taxAmt = Number(p.tax_amount || 0);
  const cgst = p.cgst ?? (intra ? Math.round((taxAmt / 2) * 100) / 100 : 0);
  const sgst = p.sgst ?? (intra ? Math.round((taxAmt - cgst) * 100) / 100 : 0);
  const igst = p.igst ?? (intra ? 0 : taxAmt);
  const convInv = p.invoice_id ? db.invoices.find((i) => i.id === p.invoice_id) : null;
  const creator = p.created_by ? userBrief(p.created_by) : null;

  const segId = p.business_segment_id ?? ord?.business_segment_id ?? quot?.business_segment_id ?? null;
  const segName = p.business_segment ?? ord?.business_segment ?? quot?.business_segment ?? null;
  const industry = p.industry ?? ord?.industry ?? quot?.industry ?? cust?.industry ?? "";
  const revType = p.revenue_type ?? ord?.revenue_type ?? quot?.revenue_type ?? null;

  return {
    ...p,
    business_segment_id: segId,
    business_segment: segName,
    industry,
    revenue_type: revType,
    project_name: p.project_name || ord?.project_name || quot?.project_name || "",
    customer_name: cust?.name || "Customer",
    bill_to_name: cust?.name || "Customer",
    bill_to_gstin: cust?.gstin || "",
    source_type: sourceType,
    source_no: sourceNo,
    amount_mode: amountMode,
    advance_percent: p.advance_percent ?? null,
    payable_amount: payableAmount,
    valid_until: validUntil,
    is_expired: isExpired,
    cgst,
    sgst,
    igst,
    converted_invoice_no: p.converted_invoice_no || convInv?.invoice_no || null,
    created_by_name: p.created_by_name || creator?.full_name || "Admin",
    bank: {
      bank_name: db.settings?.bank_name || "",
      bank_account_name: db.settings?.bank_account_name || "",
      bank_account_no: db.settings?.bank_account_no || "",
      bank_ifsc: db.settings?.bank_ifsc || "",
      bank_branch: db.settings?.bank_branch || "",
    },
    items: Array.isArray(p.items) ? p.items : [],
  };
}

router.get("/proforma/sources", requirePerm("proforma", "view"), (req, res) => {
  const st = String(req.query.source_type || "ORDER").toUpperCase();
  if (st === "QUOTATION") {
    return res.json(
      db.quotations
        .filter((q) => !q.deleted_at && ["APPROVED", "SENT", "WON"].includes(String(q.status || "").toUpperCase()))
        .map((q) => {
          const cust = db.customers.find((c) => c.id === q.customer_id);
          return {
            id: q.id,
            no: q.quotation_no,
            customer: cust?.name || "Customer",
            title: q.project_name || "",
            label: `${q.quotation_no} — ${q.project_name}`,
          };
        })
    );
  }
  return res.json(
    db.orders
      .filter((o) => !o.deleted_at)
      .map((o) => {
        const cust = db.customers.find((c) => c.id === o.customer_id);
        return {
          id: o.id,
          no: o.order_no,
          customer: cust?.name || "Customer",
          title: o.project_name || "",
          label: `${o.order_no} — ${o.project_name}`,
        };
      })
  );
});

router.get("/proforma/preview", requirePerm("proforma", "view"), (req, res) => {
  const st = String(req.query.source_type || "ORDER").toUpperCase();
  const sid = Number(req.query.source_id);
  const src = st === "QUOTATION" ? db.quotations.find((q) => q.id === sid) : db.orders.find((o) => o.id === sid);
  if (!src) return res.status(404).json({ detail: "Source not found" });
  const cust = db.customers.find((c) => c.id === src.customer_id);
  const intra = isIntraState(cust);
  const lines = (src.items || []).map((it, idx) => ({
    line_no: idx + 1,
    description: it.description,
    hsn_code: it.hsn_code || "853710",
    quantity: Number(it.quantity || 1),
    unit: it.unit || "Nos",
    unit_price: Number(it.unit_price || 0),
    amount: Number(it.amount ?? Number(it.quantity || 1) * Number(it.unit_price || 0)),
  }));
  const existingPis = db.proformas
    .filter((p) => !p.deleted_at && p.status !== "CANCELLED" && ((st === "ORDER" && p.order_id === src.id) || (st === "QUOTATION" && p.quotation_id === src.id)))
    .map((p) => {
      const sp = serializeProforma(p);
      return { id: sp.id, pi_no: sp.pi_no, mode: sp.amount_mode, payable: sp.payable_amount, status: sp.status };
    });

  res.json({
    source: {
      id: src.id,
      type: st,
      no: st === "QUOTATION" ? src.quotation_no : src.order_no,
      payment_terms: src.payment_terms || cust?.payment_terms || "",
    },
    customer: cust
      ? { id: cust.id, name: cust.name, gstin: cust.gstin || "", state: cust.state || "" }
      : { id: src.customer_id, name: "Customer", gstin: "", state: "" },
    customer_id: src.customer_id,
    customer_name: cust?.name || "",
    order_id: st === "ORDER" ? src.id : (src.order_id || null),
    gst_percent: Number(src.gst_percent ?? 18),
    totals: { intra_state: intra },
    existing_pis: existingPis,
    lines,
    items: lines,
  });
});

router.get("/proforma", requirePerm("proforma", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  let rows = db.proformas.filter((p) => !p.deleted_at).map(serializeProforma);
  if (q) rows = rows.filter((p) => `${p.pi_no} ${p.bill_to_name} ${p.source_no} ${p.notes || ""}`.toLowerCase().includes(q));
  if (status) rows = rows.filter((p) => p.status === status);
  res.json(rows);
});

router.post("/proforma", requirePerm("proforma", "create"), (req, res) => {
  const b = req.body || {};
  const sourceType = String(b.source_type || (b.quotation_id && !b.order_id ? "QUOTATION" : "ORDER")).toUpperCase();
  const sourceId = Number(b.source_id || (sourceType === "QUOTATION" ? b.quotation_id : b.order_id) || 0);
  const src = sourceType === "QUOTATION"
    ? db.quotations.find((q) => q.id === sourceId)
    : db.orders.find((o) => o.id === sourceId);

  const items = (b.items || []).map((it, idx) => ({
    id: nextId(),
    line_no: idx + 1,
    description: it.description,
    hsn_code: it.hsn_code || "853710",
    quantity: Number(it.quantity || 1),
    unit: it.unit || "Nos",
    unit_price: Number(it.unit_price || 0),
    amount: Number(it.quantity || 1) * Number(it.unit_price || 0),
  }));
  const subtotal = Number(b.subtotal ?? items.reduce((a, i) => a + i.amount, 0));
  const gstPct = Number(b.gst_percent ?? src?.gst_percent ?? 18);
  const tax = Number(b.tax_amount ?? Math.round((subtotal * gstPct) / 100));
  const grandTotal = subtotal + tax;
  const amountMode = String(b.amount_mode || "FULL").toUpperCase();
  const advancePercent = amountMode === "ADVANCE" ? Number(b.advance_percent || 30) : null;
  const payableAmount = amountMode === "ADVANCE" ? Math.round((grandTotal * advancePercent) / 100) : grandTotal;
  const piDate = b.pi_date || new Date().toISOString().slice(0, 10);

  const cust = db.customers.find((c) => c.id === Number(b.customer_id || src?.customer_id || 1));
  const fy = b.financial_year || getDefaultFyCode();
  const row = {
    id: nextId(),
    pi_no: nextSeq("PROFORMA", fy),
    financial_year: fy,
    source_type: sourceType,
    source_no: sourceType === "QUOTATION" ? (src?.quotation_no || "-") : (src?.order_no || "-"),
    customer_id: Number(b.customer_id || src?.customer_id || 1),
    order_id: b.order_id ? Number(b.order_id) : (sourceType === "ORDER" && src ? src.id : (src?.order_id || null)),
    quotation_id: sourceType === "QUOTATION" && src ? src.id : (src?.quotation_id || null),
    enquiry_id: b.enquiry_id ? Number(b.enquiry_id) : (src?.enquiry_id || null),
    business_segment_id: b.business_segment_id ? Number(b.business_segment_id) : (src?.business_segment_id || null),
    business_segment: b.business_segment || src?.business_segment || null,
    industry: b.industry || src?.industry || cust?.industry || "",
    revenue_type: b.revenue_type || src?.revenue_type || null,
    project_name: b.project_name || src?.project_name || "",
    pi_date: piDate,
    valid_until: b.valid_until || new Date(new Date(piDate).getTime() + 15 * 86400000).toISOString().slice(0, 10),
    amount_mode: amountMode,
    advance_percent: advancePercent,
    gst_percent: gstPct,
    payment_terms: b.payment_terms || src?.payment_terms || "",
    subtotal,
    tax_amount: tax,
    grand_total: grandTotal,
    payable_amount: payableAmount,
    status: "ISSUED",
    notes: b.notes || "",
    created_by: req.ctx.user.id,
    created_by_name: req.ctx.user.full_name,
    items,
  };
  db.proformas.unshift(row);
  scheduleSave();
  res.status(201).json(serializeProforma(row));
});

router.get("/proforma/:id", requirePerm("proforma", "view"), (req, res) => {
  const p = db.proformas.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!p) return res.status(404).json({ detail: "Proforma not found" });
  res.json(serializeProforma(p));
});

router.post("/proforma/:id/cancel", requirePerm("proforma", "edit"), (req, res) => {
  const p = db.proformas.find((x) => x.id === Number(req.params.id));
  if (!p) return res.status(404).json({ detail: "Proforma not found" });
  p.status = "CANCELLED";
  p.cancel_reason = req.body?.reason || "";
  scheduleSave();
  res.json(serializeProforma(p));
});

router.post("/proforma/:id/convert", requirePerm("accounts", "create"), (req, res) => {
  const p = db.proformas.find((x) => x.id === Number(req.params.id));
  if (!p) return res.status(404).json({ detail: "Proforma not found" });
  const sp = serializeProforma(p);
  const invDate = req.body?.invoice_date || new Date().toISOString().slice(0, 10);
  const invType = sp.amount_mode === "ADVANCE" ? "ADVANCE" : "TAX";
  const targetTotal = invType === "ADVANCE" ? sp.payable_amount : Number(sp.grand_total || 0);
  const ratio = sp.grand_total ? targetTotal / sp.grand_total : 1;
  const sub = Math.round(Number(sp.subtotal || 0) * ratio);
  const tax = Math.max(0, targetTotal - sub);

  const recordPayment = Boolean(req.body?.record_payment);
  const amountReceived = recordPayment ? Number(req.body?.amount_received ?? targetTotal) : 0;
  const paidAmt = Math.min(targetTotal, Math.max(0, amountReceived));
  const invStatus = paidAmt <= 0 ? "UNPAID" : paidAmt >= targetTotal ? "PAID" : "PARTIAL";

  const fy = p.financial_year || getDefaultFyCode();
  const ord = p.order_id ? db.orders.find((o) => o.id === p.order_id) : null;
  const quot = p.quotation_id ? db.quotations.find((q) => q.id === p.quotation_id) : null;
  const cust = db.customers.find((c) => c.id === p.customer_id);
  const businessSegmentId = sp.business_segment_id || ord?.business_segment_id || quot?.business_segment_id || null;
  const businessSegment = sp.business_segment || ord?.business_segment || quot?.business_segment || null;
  const industry = sp.industry || ord?.industry || quot?.industry || cust?.industry || "";
  const revenueType = sp.revenue_type || ord?.revenue_type || quot?.revenue_type || null;

  const inv = {
    id: nextId(),
    invoice_no: nextSeq("INVOICE", fy),
    financial_year: fy,
    customer_id: p.customer_id,
    order_id: p.order_id || null,
    quotation_id: p.quotation_id || ord?.quotation_id || null,
    enquiry_id: p.enquiry_id || ord?.enquiry_id || quot?.enquiry_id || null,
    business_segment_id: businessSegmentId,
    business_segment: businessSegment,
    industry,
    revenue_type: revenueType,
    project_name: sp.project_name || ord?.project_name || "",
    invoice_type: invType,
    invoice_date: invDate,
    due_date: new Date(new Date(invDate).getTime() + 30 * 86400000).toISOString().slice(0, 10),
    subtotal: sub,
    tax_amount: tax,
    grand_total: targetTotal,
    paid_amount: paidAmt,
    received_amount: paidAmt,
    status: invStatus,
    items: p.items || [],
  };
  db.invoices.unshift(inv);

  let receipt = null;
  if (recordPayment && amountReceived > 0) {
    receipt = {
      id: nextId(),
      receipt_no: nextSeq("RECEIPT", fy),
      invoice_id: inv.id,
      order_id: inv.order_id || null,
      customer_id: p.customer_id,
      business_segment_id: inv.business_segment_id || null,
      business_segment: inv.business_segment || null,
      industry: inv.industry || "",
      revenue_type: inv.revenue_type || null,
      receipt_date: invDate,
      amount: amountReceived,
      mode: req.body?.mode || "NEFT",
      reference: req.body?.reference || "",
      created_by: req.ctx.user.id,
    };
    db.receipts.unshift(receipt);
  }

  p.status = "CONVERTED";
  p.invoice_id = inv.id;
  p.converted_invoice_no = inv.invoice_no;
  scheduleSave();
  res.status(201).json({
    invoice_type: inv.invoice_type,
    invoice_no: inv.invoice_no,
    receipt_no: receipt?.receipt_no || null,
    proforma: serializeProforma(p),
    invoice: inv,
  });
});

router.get("/proforma/:id/pdf", requirePerm("proforma", "download"), async (req, res) => {
  const p = db.proformas.find((x) => x.id === Number(req.params.id));
  if (!p) return res.status(404).json({ detail: "Proforma not found" });
  const cust = db.customers.find((c) => c.id === p.customer_id);
  const buf = await generateStandardDocPdf({
    docTitle: "PROFORMA INVOICE",
    docNo: p.pi_no,
    docDate: p.pi_date,
    status: p.status,
    partyLabel: "Customer",
    partyName: cust?.name || "Customer",
    items: p.items || [],
    totals: [
      { label: "Subtotal", value: fmtINR(p.subtotal) },
      { label: "GST", value: fmtINR(p.tax_amount) },
      { label: "Grand Total", value: fmtINR(p.grand_total), bold: true },
    ],
    notes: p.notes,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${p.pi_no.replace(/\//g, "_")}.pdf"`);
  res.send(buf);
});

// ---------- Projects, MOM & Timesheets ----------
router.get("/projects/tasks", requirePerm("projects", "view"), (req, res) => {
  res.json(
    db.projectTasks.map((t) => {
      const ord = db.orders.find((o) => o.id === t.order_id);
      return { ...t, order_no: ord?.order_no || null, project_name: ord?.project_name || null };
    })
  );
});

router.post("/projects/tasks", requirePerm("projects", "create"), (req, res) => {
  const row = { id: nextId(), status: "PENDING", ...req.body, created_by: req.ctx.user.id, created_at: new Date().toISOString() };
  db.projectTasks.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.put("/projects/tasks/:id", requirePerm("projects", "edit"), (req, res) => {
  const t = db.projectTasks.find((x) => x.id === Number(req.params.id));
  if (!t) return res.status(404).json({ detail: "Task not found" });
  Object.assign(t, req.body || {}, { id: t.id });
  scheduleSave();
  res.json(t);
});

router.get("/mom", requirePerm("mom", "view"), (req, res) => {
  res.json(
    db.moms.map((m) => {
      const ord = db.orders.find((o) => o.id === m.order_id);
      return { ...m, order_no: ord?.order_no || null, project_name: ord?.project_name || null };
    })
  );
});

router.post("/mom", requirePerm("mom", "create"), (req, res) => {
  const row = { id: nextId(), ...req.body, created_by: req.ctx.user.id, created_at: new Date().toISOString() };
  db.moms.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.get("/timesheets", requirePerm("timesheets", "view"), (req, res) => {
  const rows = db.timesheets.map((t) => {
    const ord = db.orders.find((o) => o.id === t.order_id);
    const u = userBrief(t.user_id);
    return {
      ...t,
      order_no: ord?.order_no || null,
      project_name: ord?.project_name || null,
      user: u,
      user_name: u?.full_name || "Employee",
    };
  });
  res.json(rows);
});

router.get("/timesheets/week", requirePerm("timesheets", "view"), (req, res) => {
  const now = new Date();
  const mon = new Date(now);
  mon.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const weekStart = String(req.query.week_start || mon.toISOString().slice(0, 10));
  const endD = new Date(`${weekStart}T00:00:00Z`);
  endD.setUTCDate(endD.getUTCDate() + 6);
  const weekEnd = endD.toISOString().slice(0, 10);
  const statusFilter = req.query.status ? String(req.query.status).toUpperCase() : null;

  const entries = db.timesheets.filter((t) => {
    if (t.deleted_at) return false;
    if (t.work_date && (t.work_date < weekStart || t.work_date > weekEnd)) return false;
    if (statusFilter && t.status !== statusFilter) return false;
    return true;
  });

  const byUser = new Map();
  for (const e of entries) {
    if (!byUser.has(e.user_id)) byUser.set(e.user_id, []);
    byUser.get(e.user_id).push(e);
  }
  const groups = Array.from(byUser.entries()).map(([uid, list]) => ({
    user_id: uid,
    user: userBrief(uid),
    pending_count: list.filter((x) => x.status === "SUBMITTED").length,
    hours_total: list.reduce((a, x) => a + Number(x.hours || 0), 0),
    entries: list,
  }));
  const total_hours = entries.reduce((a, t) => a + Number(t.hours || 0), 0);
  res.json({ week_start: weekStart, week_end: weekEnd, groups, total_hours, entries });
});

router.post("/timesheets", requirePerm("timesheets", "create"), (req, res) => {
  const row = { id: nextId(), user_id: req.ctx.user.id, status: "DRAFT", ...req.body, hours: Number(req.body?.hours || 0), created_at: new Date().toISOString() };
  db.timesheets.unshift(row);
  scheduleSave();
  res.status(201).json(row);
});

router.post("/timesheets/:id/submit", requirePerm("timesheets", "submit"), (req, res) => {
  const t = db.timesheets.find((x) => x.id === Number(req.params.id));
  if (!t) return res.status(404).json({ detail: "Timesheet not found" });
  t.status = "SUBMITTED";
  scheduleSave();
  res.json(t);
});

router.post("/timesheets/:id/approve", requirePerm("timesheets", "approve"), (req, res) => {
  const t = db.timesheets.find((x) => x.id === Number(req.params.id));
  if (!t) return res.status(404).json({ detail: "Timesheet not found" });
  t.status = "APPROVED";
  scheduleSave();
  res.json(t);
});

router.post("/timesheets/bulk-approve", requirePerm("timesheets", "approve"), (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
  let count = 0;
  const usersNotified = new Set();
  for (const t of db.timesheets) {
    if (ids.includes(t.id)) {
      t.status = "APPROVED";
      count += 1;
      usersNotified.add(t.user_id);
    }
  }
  scheduleSave();
  res.json({ ok: true, approved: count, staff_notified: usersNotified.size });
});

router.post("/timesheets/bulk-reject", requirePerm("timesheets", "reject"), (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
  let count = 0;
  const usersNotified = new Set();
  for (const t of db.timesheets) {
    if (ids.includes(t.id)) {
      t.status = "REJECTED";
      t.remarks = req.body?.remarks || "";
      count += 1;
      usersNotified.add(t.user_id);
    }
  }
  scheduleSave();
  res.json({ ok: true, rejected: count, staff_notified: usersNotified.size });
});

router.post("/timesheets/nudge/run-now", requirePerm("timesheets", "edit"), (req, res) => {
  const activeUsers = db.users.filter((u) => u.is_active);
  const draftUsers = new Set(db.timesheets.filter((t) => t.status === "DRAFT").map((t) => t.user_id));
  const usersWithAny = new Set(db.timesheets.map((t) => t.user_id));
  const nudgedDrafts = draftUsers.size;
  const nudgedEmpty = activeUsers.filter((u) => !usersWithAny.has(u.id)).length;
  res.json({ ok: true, nudged: nudgedDrafts + nudgedEmpty, nudged_drafts: nudgedDrafts, nudged_empty: nudgedEmpty, already_nudged: 0 });
});

module.exports = router;
