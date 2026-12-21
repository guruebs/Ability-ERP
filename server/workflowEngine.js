"use strict";

const { db, nextId, nextSeq, addAudit, scheduleSave, saveNow } = require("./store");
const { deptById, userById, userBrief, custById } = require("./security");
const { buildAndSavePackingList, generateWarrantyCertificate } = require("./warrantyAndPackingEngine");
const { evaluateCustomerCreditGate } = require("./advancedControlsEngine");

const DEFAULT_WORKFLOW_CONFIG = {
  trading_auto_create_pr: true,
  trading_allow_partial_dispatch: true,
  trading_allow_partial_invoicing: false,
  trading_block_dispatch_unpaid_credit: false,
  trading_require_invoice_before_dispatch: true,
  amc_auto_create_contract: true,
  amc_auto_generate_schedule: true,
  amc_allow_periodic_billing: true,
  purchase_stages: [
    "INDENT_RECEIVED",
    "RFQ_IN_PROGRESS",
    "QUOTATION_RECEIVED",
    "UNDER_APPROVAL",
    "PURCHASE_ORDER_RELEASED",
    "MATERIAL_UNDER_PROCUREMENT",
    "PARTIALLY_RECEIVED",
    "FULLY_RECEIVED",
    "PURCHASE_COMPLETED",
  ],
  invoice_stages: [
    "PENDING",
    "UNDER_PREPARATION",
    "SUBMITTED_FOR_APPROVAL",
    "APPROVED",
    "GENERATED",
    "SENT_TO_CUSTOMER",
    "PARTIALLY_PAID",
    "FULLY_PAID",
    "CANCELLED",
  ],
};

function getWorkflowConfig() {
  const cfg = db.settings?.workflow_config;
  return {
    ...DEFAULT_WORKFLOW_CONFIG,
    ...(cfg && typeof cfg === "object" ? cfg : {}),
    purchase_stages: Array.isArray(cfg?.purchase_stages) && cfg.purchase_stages.length > 0
      ? cfg.purchase_stages
      : DEFAULT_WORKFLOW_CONFIG.purchase_stages,
    invoice_stages: Array.isArray(cfg?.invoice_stages) && cfg.invoice_stages.length > 0
      ? cfg.invoice_stages
      : DEFAULT_WORKFLOW_CONFIG.invoice_stages,
  };
}

function classifyWorkflowType(order) {
  const raw = String(order?.order_type || "").trim().toLowerCase();
  if (!raw) return order?.workflow_type || "GENERAL";
  if (raw === "trading" || raw.includes("trading")) return "TRADING";
  if (raw === "amc" || raw.includes("amc") || raw.includes("annual maintenance")) return "AMC";
  if (raw === "manufacturing" || raw.includes("manufactur")) return "MANUFACTURING";
  if (raw === "project" || raw.includes("project")) return "PROJECT";
  if (raw === "service" || raw.includes("service")) return "SERVICE";
  return order?.workflow_type || "GENERAL";
}

function ensureOrderDept(order, deptCode) {
  if (!deptCode) return;
  order.departments = Array.isArray(order.departments) ? order.departments : [];
  if (!order.departments.includes(deptCode)) order.departments.push(deptCode);
}

function findLeadUserForDept(deptCode) {
  const dept = (db.departments || []).find((d) => d.code === deptCode);
  if (!dept) return null;
  const users = (db.users || []).filter((u) => u.is_active && u.department_id === dept.id);
  if (users.length === 0) return null;
  const head = users.find((u) => {
    const r = (db.roles || []).find((rl) => rl.id === u.role_id);
    return r && String(r.level || "").toUpperCase() === "HEAD";
  });
  return (head || users[0]).id;
}

function notifyDepartmentOrUser({
  title,
  body,
  module = "orders",
  event = "WORKFLOW_UPDATE",
  severity = "INFO",
  target_department = null,
  target_user_id = null,
  order_id = null,
  link_path = null,
  actor = null,
}) {
  const n = {
    id: nextId(),
    created_at: new Date().toISOString(),
    severity,
    module,
    event,
    title: String(title || "Workflow notification").slice(0, 260),
    body: body || "",
    link_path: link_path || (order_id ? `/orders/${order_id}` : "/orders"),
    target_department: target_department || null,
    target_user_id: target_user_id ? Number(target_user_id) : null,
    order_id: order_id ? Number(order_id) : null,
    is_read: false,
    read_at: null,
    actions: [],
  };
  db.notifications = db.notifications || [];
  db.notifications.unshift(n);

  // Also queue non-blocking email outbox hook if SMTP recipients exist
  try {
    const emails = (db.users || [])
      .filter((u) => u.is_active && u.email && (
        (target_user_id && u.id === Number(target_user_id)) ||
        (target_department && deptById(u.department_id).code === target_department)
      ))
      .map((u) => u.email);
    if (emails.length > 0 && Array.isArray(db.emailOutbox)) {
      db.emailOutbox.unshift({
        id: nextId(),
        created_at: n.created_at,
        event_key: event,
        to: [...new Set(emails)].join(", "),
        subject: `[Ability ERP] ${n.title}`,
        body: n.body || n.title,
        status: process.env.SMTP_HOST ? "QUEUED" : "LOGGED_LOCAL",
        triggered_by: actor?.username || "system",
      });
    }
  } catch {
    // Non-blocking notification email hook
  }

  scheduleSave();
  return n;
}

function recordWorkflowTransition(order, {
  action,
  from_stage,
  to_stage,
  from_department,
  to_department,
  actorUser = null,
  is_override = false,
  remarks = "",
}) {
  const dept = actorUser ? deptById(actorUser.department_id) : null;
  const entry = {
    id: nextId(),
    order_id: Number(order.id),
    order_no: order.order_no,
    from_stage: from_stage || order.workflow_stage || null,
    to_stage: to_stage || order.workflow_stage || "UPDATED",
    from_department: from_department || order.current_department || null,
    to_department: to_department || order.current_department || null,
    action: action || "TRANSITION",
    actor_user_id: actorUser ? actorUser.id : null,
    actor_name: actorUser ? actorUser.full_name || actorUser.username : "System",
    actor_department: dept ? dept.code : "SYS",
    is_override: Boolean(is_override),
    remarks: remarks || "",
    created_at: new Date().toISOString(),
  };
  db.orderWorkflowHistory = db.orderWorkflowHistory || [];
  db.orderWorkflowHistory.unshift(entry);
  scheduleSave();
  return entry;
}

function findMatchingInventoryItem(orderItem) {
  const items = (db.inventoryItems || []).filter((i) => !i.deleted_at);
  if (orderItem?.inventory_item_id) {
    const byId = items.find((i) => i.id === Number(orderItem.inventory_item_id));
    if (byId) return byId;
  }
  if (orderItem?.item_code) {
    const code = String(orderItem.item_code).trim().toLowerCase();
    const byCode = items.find((i) => String(i.item_code || "").trim().toLowerCase() === code);
    if (byCode) return byCode;
  }
  return null;
}

function sumActiveReservedForInventoryItem(inventoryItemId, excludeOrderId = null) {
  let sum = 0;
  for (const r of db.orderStockReservations || []) {
    if (r.status !== "RESERVED") continue;
    if (Number(r.inventory_item_id) !== Number(inventoryItemId)) continue;
    if (excludeOrderId !== null && Number(r.order_id) === Number(excludeOrderId)) continue;
    sum += Math.max(0, Number(r.reserved_qty || 0) - Number(r.dispatched_qty || 0));
  }
  return Number(sum.toFixed(4));
}

function syncInventoryReservedSnapshot(inventoryItemId) {
  const item = (db.inventoryItems || []).find((i) => i.id === Number(inventoryItemId));
  if (!item) return;
  item.reserved_stock = sumActiveReservedForInventoryItem(item.id);
}

function sumDispatchedForOrderItem(orderId, orderItem) {
  let sum = 0;
  for (const dn of db.dispatchNotes || []) {
    if (dn.deleted_at) continue;
    if (Number(dn.order_id) !== Number(orderId)) continue;
    if (dn.status === "CANCELLED") continue;
    for (const di of dn.items || []) {
      const sameOrderItem = orderItem?.id && di.order_item_id && Number(di.order_item_id) === Number(orderItem.id);
      const sameInvItem = orderItem?.inventory_item_id && di.inventory_item_id && Number(di.inventory_item_id) === Number(orderItem.inventory_item_id);
      const sameCode = orderItem?.item_code && di.item_code && String(di.item_code).toLowerCase() === String(orderItem.item_code).toLowerCase();
      const sameDesc = !di.order_item_id && !di.inventory_item_id && String(di.description || "").trim().toLowerCase() === String(orderItem?.description || "").trim().toLowerCase();
      if (sameOrderItem || sameInvItem || sameCode || sameDesc) {
        sum += Number(di.dispatched_qty ?? di.qty ?? 0);
      }
    }
  }
  return Number(sum.toFixed(4));
}

function sumGrnAcceptedForOrderLine(orderId, orderItem, orderGrns = null) {
  const grns = orderGrns || (db.grns || []).filter((g) => Number(g.order_id) === Number(orderId) && g.inspection_status !== "REJECTED");
  const descKey = String(orderItem?.description || "").trim().toLowerCase();
  const codeKey = String(orderItem?.item_code || "").trim().toLowerCase();
  let sum = 0;
  for (const g of grns) {
    for (const gl of g.items || []) {
      if (orderItem?.inventory_item_id && gl.inventory_item_id) {
        if (Number(gl.inventory_item_id) === Number(orderItem.inventory_item_id)) {
          sum += Number(gl.accepted_qty ?? gl.quantity ?? 0);
        }
      } else if (codeKey && gl.item_code && String(gl.item_code).trim().toLowerCase() === codeKey) {
        sum += Number(gl.accepted_qty ?? gl.quantity ?? 0);
      } else if (descKey && String(gl.description || "").trim().toLowerCase() === descKey) {
        sum += Number(gl.accepted_qty ?? gl.quantity ?? 0);
      }
    }
  }
  return Number(sum.toFixed(4));
}

function computeOrderStockStatus(order) {
  const lines = [];
  let total_required = 0;
  let total_reserved = 0;
  let total_available = 0;
  let total_shortage = 0;
  let total_dispatched = 0;

  const allocPoIds = new Set(
    (db.poSoAllocations || [])
      .filter((a) => Number(a.order_id) === Number(order.id))
      .map((a) => Number(a.po_id))
  );
  const linkedPoIds = new Set(
    (db.purchaseOrders || [])
      .filter((po) => !po.deleted_at && (Number(po.order_id) === Number(order.id) || allocPoIds.has(Number(po.id))))
      .map((po) => Number(po.id))
  );
  const orderGrns = (db.grns || []).filter(
    (g) => (Number(g.order_id) === Number(order.id) || linkedPoIds.has(Number(g.po_id))) && g.inspection_status !== "REJECTED"
  );

  for (const it of order.items || []) {
    const inv = findMatchingInventoryItem(it);
    const required_qty = Number(it.qty ?? it.quantity ?? 0);
    const dispatched_qty = sumDispatchedForOrderItem(order.id, it);
    const remaining_needed = Math.max(0, Number((required_qty - dispatched_qty).toFixed(4)));

    const physical_stock = inv ? Number(inv.current_stock || 0) : 0;
    const total_reserved_stock = inv ? sumActiveReservedForInventoryItem(inv.id) : 0;
    const reserved_by_other_orders = inv ? sumActiveReservedForInventoryItem(inv.id, order.id) : 0;
    const reserved_for_this_order = inv
      ? Number(
          (db.orderStockReservations || [])
            .filter(
              (r) =>
                r.status === "RESERVED" &&
                Number(r.order_id) === Number(order.id) &&
                Number(r.inventory_item_id) === Number(inv.id) &&
                (!r.order_item_id || Number(r.order_item_id) === Number(it.id))
            )
            .reduce((s, r) => s + Math.max(0, Number(r.reserved_qty || 0) - Number(r.dispatched_qty || 0)), 0)
            .toFixed(4)
        )
      : 0;

    const grn_received_qty = sumGrnAcceptedForOrderLine(order.id, it, orderGrns);
    const grn_covered_unlinked = !inv ? Math.min(remaining_needed, grn_received_qty) : 0;

    // Available Balance = Physical Stock - Total Reserved Stock
    const available_balance = Math.max(0, Number((physical_stock - total_reserved_stock).toFixed(4)));
    const uncovered_need = Math.max(0, Number((remaining_needed - reserved_for_this_order - grn_covered_unlinked).toFixed(4)));
    const shortage_qty = Math.max(0, Number((uncovered_need - available_balance).toFixed(4)));

    total_required += required_qty;
    total_reserved += reserved_for_this_order;
    total_available += available_balance;
    total_shortage += shortage_qty;
    total_dispatched += dispatched_qty;

    lines.push({
      order_item_id: it.id,
      line_no: it.line_no,
      inventory_item_id: inv ? inv.id : it.inventory_item_id || null,
      item_code: inv?.item_code || it.item_code || null,
      description: it.description || inv?.name || "",
      material_description: it.description || inv?.name || "",
      unit: it.unit || inv?.unit || "Nos",
      required_qty,
      dispatched_qty,
      remaining_needed,
      remaining_to_dispatch: remaining_needed,
      physical_stock,
      reserved_stock: total_reserved_stock,
      total_reserved_stock,
      reserved_by_other_orders,
      reserved_for_this_order,
      reserved_for_order: reserved_for_this_order,
      grn_received_qty,
      available_balance,
      shortage_qty,
      is_fully_covered: uncovered_need <= 0,
    });
  }

  return {
    order_id: order.id,
    order_no: order.order_no,
    required_delivery_date: order.delivery_date || null,
    lines,
    items: lines,
    total_required: Number(total_required.toFixed(4)),
    total_reserved: Number(total_reserved.toFixed(4)),
    total_reserved_for_order: Number(total_reserved.toFixed(4)),
    total_available: Number(total_available.toFixed(4)),
    total_shortage: Number(total_shortage.toFixed(4)),
    total_dispatched: Number(total_dispatched.toFixed(4)),
    has_shortage: total_shortage > 0,
    all_covered: lines.length > 0 && lines.every((l) => l.is_fully_covered),
    all_dispatched: lines.length > 0 && lines.every((l) => l.dispatched_qty >= l.required_qty && l.required_qty > 0),
  };
}

function reserveOrderStock(order, ctx, { allocations = null, remarks = "" } = {}) {
  const status = computeOrderStockStatus(order);
  const nowIso = new Date().toISOString();
  const createdOrUpdated = [];

  for (const line of status.lines) {
    if (!line.inventory_item_id) continue;
    const inv = (db.inventoryItems || []).find((i) => i.id === Number(line.inventory_item_id) && !i.deleted_at);
    if (!inv) continue;

    // Live recalculation right before mutating to eliminate concurrency race
    const physical = Number(inv.current_stock || 0);
    const totalRes = sumActiveReservedForInventoryItem(inv.id);
    const avail = Math.max(0, Number((physical - totalRes).toFixed(4)));
    const uncovered = Math.max(0, Number((line.remaining_needed - line.reserved_for_this_order).toFixed(4)));

    let toReserve = Math.min(uncovered, avail);
    if (Array.isArray(allocations) && allocations.length > 0) {
      const match = allocations.find(
        (a) =>
          (a.order_item_id && Number(a.order_item_id) === Number(line.order_item_id)) ||
          (a.inventory_item_id && Number(a.inventory_item_id) === Number(inv.id))
      );
      if (!match) continue;
      const reqQty = Number(match.reserve_qty ?? match.qty ?? 0);
      if (reqQty < 0) return { ok: false, status: 400, detail: "Reservation quantity cannot be negative" };
      if (reqQty === 0) continue;
      if (reqQty > avail) {
        return {
          ok: false,
          status: 400,
          detail: `Cannot reserve ${reqQty} of ${inv.item_code} (${inv.name}): only ${avail} available after existing reservations`,
        };
      }
      if (reqQty > uncovered) {
        return {
          ok: false,
          status: 400,
          detail: `Cannot reserve ${reqQty} of ${inv.item_code}: only ${uncovered} remaining needed for this order`,
        };
      }
      toReserve = reqQty;
    }

    if (toReserve <= 0) continue;

    let resv = (db.orderStockReservations || []).find(
      (r) =>
        r.status === "RESERVED" &&
        Number(r.order_id) === Number(order.id) &&
        Number(r.inventory_item_id) === Number(inv.id) &&
        (!r.order_item_id || Number(r.order_item_id) === Number(line.order_item_id))
    );
    if (resv) {
      resv.reserved_qty = Number((Number(resv.reserved_qty || 0) + toReserve).toFixed(4));
      resv.required_qty = line.required_qty;
      resv.reserved_by = ctx?.user?.id || resv.reserved_by;
      resv.reserved_at = nowIso;
      if (remarks) resv.remarks = remarks;
    } else {
      resv = {
        id: nextId(),
        order_id: Number(order.id),
        order_item_id: line.order_item_id || null,
        inventory_item_id: inv.id,
        item_code: inv.item_code || line.item_code || null,
        required_qty: line.required_qty,
        reserved_qty: Number(toReserve.toFixed(4)),
        dispatched_qty: 0,
        status: "RESERVED",
        reserved_by: ctx?.user?.id || null,
        reserved_at: nowIso,
        released_at: null,
        remarks: remarks || `Reserved for Trading Order ${order.order_no}`,
      };
      db.orderStockReservations.push(resv);
    }
    syncInventoryReservedSnapshot(inv.id);
    createdOrUpdated.push(resv);
  }

  const afterStatus = computeOrderStockStatus(order);
  const fromStage = order.workflow_stage;
  if (afterStatus.all_covered) {
    order.workflow_stage = "STORE_STOCK_RESERVED";
  } else {
    order.workflow_stage = "STORE_STOCK_CHECK";
  }
  order.updated_at = nowIso;

  recordWorkflowTransition(order, {
    action: "STORE_RESERVE_STOCK",
    from_stage: fromStage,
    to_stage: order.workflow_stage,
    from_department: order.current_department || "STR",
    to_department: order.current_department || "STR",
    actorUser: ctx?.user,
    remarks: remarks || `Reserved stock (${createdOrUpdated.length} item line(s))`,
  });
  addAudit(ctx?.user, "inventory", "RESERVE_STOCK", order.order_no, order.order_no, null, { reserved_lines: createdOrUpdated.length }, remarks, ctx?.ip);
  saveNow();

  return { ok: true, reservations: createdOrUpdated, stock_status: afterStatus };
}

function releaseOrderReservations(order, ctx, reason = "Reservation released") {
  const nowIso = new Date().toISOString();
  let releasedCount = 0;
  const touchedItems = new Set();
  for (const r of db.orderStockReservations || []) {
    if (Number(r.order_id) === Number(order.id) && r.status === "RESERVED") {
      r.status = "RELEASED";
      r.released_at = nowIso;
      r.remarks = reason;
      touchedItems.add(r.inventory_item_id);
      releasedCount += 1;
    }
  }
  for (const iid of touchedItems) {
    syncInventoryReservedSnapshot(iid);
  }
  if (releasedCount > 0) {
    recordWorkflowTransition(order, {
      action: "STORE_RELEASE_RESERVATIONS",
      from_stage: order.workflow_stage,
      to_stage: order.workflow_stage,
      from_department: order.current_department || "STR",
      to_department: order.current_department || "STR",
      actorUser: ctx?.user,
      remarks: reason,
    });
    addAudit(ctx?.user, "inventory", "RELEASE_RESERVATIONS", order.order_no, order.order_no, null, { releasedCount }, reason, ctx?.ip);
    saveNow();
  }
  return { releasedCount };
}

function generateShortageIndentForOrder(order, ctx, { remarks = "" } = {}) {
  const stockStatus = computeOrderStockStatus(order);
  const nowIso = new Date().toISOString();
  const prItems = [];

  for (const line of stockStatus.lines) {
    if (line.shortage_qty <= 0) continue;
    // Subtract already open PR shortage qty for same order_item / description so duplicate PRs don't over-indent
    const alreadyOpenPrQty = (db.purchaseRequisitions || [])
      .filter((pr) => Number(pr.order_id) === Number(order.id) && !["CANCELLED", "CLOSED", "COMPLETED", "FULLY_RECEIVED"].includes(pr.status))
      .reduce((sum, pr) => {
        const matched = (pr.items || []).filter(
          (pi) =>
            (line.order_item_id && pi.order_item_id && Number(pi.order_item_id) === Number(line.order_item_id)) ||
            (line.inventory_item_id && pi.inventory_item_id && Number(pi.inventory_item_id) === Number(line.inventory_item_id))
        );
        return sum + matched.reduce((s, m) => s + Math.max(0, Number(m.shortage_qty || m.qty || 0) - Number(m.received_qty || 0)), 0);
      }, 0);

    const netShortage = Math.max(0, Number((line.shortage_qty - alreadyOpenPrQty).toFixed(4)));
    if (netShortage <= 0) continue;

    prItems.push({
      id: nextId(),
      order_id: Number(order.id),
      order_item_id: line.order_item_id || null,
      inventory_item_id: line.inventory_item_id || null,
      item_code: line.item_code || null,
      description: line.material_description,
      required_qty: line.required_qty,
      shortage_qty: netShortage,
      qty: netShortage,
      ordered_qty: 0,
      received_qty: 0,
      unit: line.unit || "Nos",
    });
  }

  if (prItems.length === 0) {
    return {
      ok: false,
      status: 400,
      detail: stockStatus.has_shortage
        ? "An active Purchase Requisition already covers the shortage quantities for this order."
        : "No material shortage detected. Reserve available stock and forward to Accounts.",
    };
  }

  const total_shortage = Number(prItems.reduce((s, x) => s + Number(x.shortage_qty || 0), 0).toFixed(4));
  const pr = {
    id: nextId(),
    pr_no: nextSeq("PR", order.financial_year),
    pr_date: nowIso.slice(0, 10),
    title: `Shortage Indent — ${order.order_no} (${order.project_name || "Trading"})`,
    order_id: Number(order.id),
    order_no: order.order_no,
    project_name: order.project_name || null,
    requested_by: ctx?.user?.id || null,
    department_code: "STR",
    workflow_stage: "INDENT_RECEIVED",
    status: "APPROVED",
    priority: order.priority || "NORMAL",
    needed_by: order.delivery_date || null,
    total_shortage,
    remarks: remarks || `Auto-generated shortage indent from Store for Trading Order ${order.order_no}`,
    items: prItems,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.purchaseRequisitions.unshift(pr);

  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;
  order.status = order.status === "APPROVED" ? "IN_EXECUTION" : order.status;
  order.workflow_stage = "PURCHASE_SHORTAGE_PROCUREMENT";
  order.current_department = "PUR";
  order.next_department = "STR";
  order.current_responsible_user_id = findLeadUserForDept("PUR");
  order.updated_at = nowIso;
  ensureOrderDept(order, "STR");
  ensureOrderDept(order, "PUR");

  recordWorkflowTransition(order, {
    action: "GENERATE_SHORTAGE_PR",
    from_stage: fromStage,
    to_stage: order.workflow_stage,
    from_department: fromDept,
    to_department: "PUR",
    actorUser: ctx?.user,
    remarks: `${pr.pr_no}: ${prItems.length} shortage line(s)`,
  });
  notifyDepartmentOrUser({
    title: `Shortage PR ${pr.pr_no} for ${order.order_no}`,
    body: `Store raised Purchase Requisition ${pr.pr_no} for ${prItems.length} shortage item(s).`,
    module: "purchase_requisitions",
    event: "PR_CREATED_FROM_ORDER",
    target_department: "PUR",
    target_user_id: order.current_responsible_user_id,
    order_id: order.id,
    link_path: `/purchase/requisitions`,
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "purchase_requisitions", "CREATE_FROM_SHORTAGE", pr.pr_no, order.order_no, null, { lines: prItems.length }, pr.remarks, ctx?.ip);
  saveNow();

  return { ok: true, pr, stock_status: computeOrderStockStatus(order) };
}

function issueTradingMaterialToDispatch(order, ctx, { remarks = "", partial_invoicing_approved = null } = {}) {
  if (partial_invoicing_approved !== null) {
    order.partial_invoicing_approved = Boolean(partial_invoicing_approved);
  }
  const stockStatus = computeOrderStockStatus(order);
  const cfg = getWorkflowConfig();
  const allowPartial = Boolean(order.partial_invoicing_approved || cfg.trading_allow_partial_invoicing);

  if (stockStatus.has_shortage && !allowPartial) {
    return {
      ok: false,
      status: 400,
      detail: `Shortage of ${stockStatus.total_shortage} unit(s) remains. Reserve full stock, complete material receipt (GRN), or approve partial issue before issuing to Dispatch.`,
    };
  }

  const nowIso = new Date().toISOString();
  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;
  order.status = order.status === "APPROVED" ? "IN_EXECUTION" : order.status;
  order.material_issued_to_dispatch = true;
  order.material_issued_to_dispatch_at = nowIso;
  order.material_issued_to_dispatch_by = ctx?.user?.id || null;
  order.packing_confirmed = false;
  order.workflow_stage = "DISPATCH_PACKING";
  order.current_department = "DSP";
  order.next_department = "ACC";
  order.current_responsible_user_id = findLeadUserForDept("DSP");
  order.updated_at = nowIso;
  ensureOrderDept(order, "STR");
  ensureOrderDept(order, "DSP");
  ensureOrderDept(order, "ACC");

  recordWorkflowTransition(order, {
    action: "STORE_ISSUE_TO_DISPATCH",
    from_stage: fromStage,
    to_stage: "DISPATCH_PACKING",
    from_department: fromDept || "STR",
    to_department: "DSP",
    actorUser: ctx?.user,
    remarks: remarks || (allowPartial && stockStatus.has_shortage ? "Store issued partial material to Dispatch" : "Store issued 100% received/reserved material to Dispatch for packing"),
  });
  notifyDepartmentOrUser({
    title: `Material Issued to Dispatch — ${order.order_no}`,
    body: `Store issued material for ${order.order_no}. Dispatch team: pack material and confirm Ready for Dispatch so Accounts can invoice.`,
    module: "dispatch",
    event: "MATERIAL_ISSUED_TO_DISPATCH",
    target_department: "DSP",
    target_user_id: order.current_responsible_user_id,
    order_id: order.id,
    link_path: `/orders/${order.id}?tab=workflow`,
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "orders", "ISSUE_TO_DISPATCH", order.order_no, order.order_no, { from_stage: fromStage }, { to_stage: "DISPATCH_PACKING" }, remarks, ctx?.ip);
  saveNow();

  return { ok: true, order, stock_status: stockStatus };
}

function confirmDispatchPackingReady(order, ctx, payload = {}) {
  const wfType = classifyWorkflowType(order);
  const stockStatus = computeOrderStockStatus(order);
  const cfg = getWorkflowConfig();
  const allowPartial = Boolean(order.partial_invoicing_approved || cfg.trading_allow_partial_invoicing);

  if (wfType === "TRADING" && !order.material_issued_to_dispatch) {
    return {
      ok: false,
      status: 400,
      detail: "Store must issue the material to Dispatch before confirming material packed & ready for dispatch.",
    };
  }
  if (wfType === "TRADING" && stockStatus.has_shortage && !allowPartial) {
    return {
      ok: false,
      status: 400,
      detail: `Shortage of ${stockStatus.total_shortage} unit(s) remains. Cannot confirm ready for dispatch.`,
    };
  }

  const nowIso = new Date().toISOString();
  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;
  const cleanRemarks = String(payload.remarks || "").trim();

  order.status = order.status === "APPROVED" ? "IN_EXECUTION" : order.status;
  order.packing_confirmed = true;
  order.packing_confirmed_at = nowIso;
  order.packing_confirmed_by = ctx?.user?.id || null;
  order.packing_details = {
    total_packages: payload.total_packages !== undefined && payload.total_packages !== "" && payload.total_packages !== null
      ? Number(payload.total_packages)
      : (order.packing_details?.total_packages ?? null),
    net_weight_kg: payload.net_weight_kg !== undefined && payload.net_weight_kg !== "" && payload.net_weight_kg !== null
      ? Number(payload.net_weight_kg)
      : (order.packing_details?.net_weight_kg ?? null),
    gross_weight_kg: payload.gross_weight_kg !== undefined && payload.gross_weight_kg !== "" && payload.gross_weight_kg !== null
      ? Number(payload.gross_weight_kg)
      : (order.packing_details?.gross_weight_kg ?? null),
    remarks: cleanRemarks || order.packing_details?.remarks || "",
  };
  order.workflow_stage = "ACCOUNTS_INVOICING";
  order.current_department = "ACC";
  order.next_department = "DSP";
  order.current_responsible_user_id = findLeadUserForDept("ACC");
  order.updated_at = nowIso;
  ensureOrderDept(order, "DSP");
  ensureOrderDept(order, "ACC");

  recordWorkflowTransition(order, {
    action: "DISPATCH_PACKING_CONFIRMED",
    from_stage: fromStage,
    to_stage: "ACCOUNTS_INVOICING",
    from_department: fromDept || "DSP",
    to_department: "ACC",
    actorUser: ctx?.user,
    remarks: cleanRemarks || "Material packed & confirmed ready for dispatch; handed over to Accounts for invoicing",
  });
  notifyDepartmentOrUser({
    title: `Material Ready for Dispatch — ${order.order_no} Ready for Invoicing`,
    body: `Dispatch team packed & confirmed ${order.order_no} ready for dispatch. Accounts team can now proceed with invoicing.`,
    module: "accounts",
    event: "PACKING_CONFIRMED_READY_FOR_INVOICE",
    target_department: "ACC",
    target_user_id: order.current_responsible_user_id,
    order_id: order.id,
    link_path: `/orders/${order.id}?tab=workflow`,
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "dispatch", "CONFIRM_PACKING_READY", order.order_no, order.order_no, { from_stage: fromStage }, { to_stage: "ACCOUNTS_INVOICING", packing_details: order.packing_details }, cleanRemarks, ctx?.ip);
  saveNow();

  return { ok: true, order, stock_status: stockStatus };
}

function markStoreReadyForAccounts(order, ctx, opts = {}) {
  if (classifyWorkflowType(order) === "TRADING") {
    return issueTradingMaterialToDispatch(order, ctx, opts);
  }
  const { remarks = "", partial_invoicing_approved = null } = opts || {};
  if (partial_invoicing_approved !== null) {
    order.partial_invoicing_approved = Boolean(partial_invoicing_approved);
  }
  const stockStatus = computeOrderStockStatus(order);
  const cfg = getWorkflowConfig();
  const allowPartial = Boolean(order.partial_invoicing_approved || cfg.trading_allow_partial_invoicing);

  if (stockStatus.has_shortage && !allowPartial) {
    return {
      ok: false,
      status: 400,
      detail: `Shortage of ${stockStatus.total_shortage} unit(s) remains. Reserve full stock, complete material receipt (GRN), or approve partial invoicing before routing to Accounts.`,
    };
  }

  const nowIso = new Date().toISOString();
  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;
  order.status = order.status === "APPROVED" ? "IN_EXECUTION" : order.status;
  order.workflow_stage = "ACCOUNTS_INVOICING";
  order.current_department = "ACC";
  order.next_department = "DSP";
  order.current_responsible_user_id = findLeadUserForDept("ACC");
  order.updated_at = nowIso;
  ensureOrderDept(order, "STR");
  ensureOrderDept(order, "ACC");

  recordWorkflowTransition(order, {
    action: "STORE_SEND_TO_ACCOUNTS",
    from_stage: fromStage,
    to_stage: "ACCOUNTS_INVOICING",
    from_department: fromDept || "STR",
    to_department: "ACC",
    actorUser: ctx?.user,
    remarks: remarks || (allowPartial && stockStatus.has_shortage ? "Routed with Partial Invoicing approved" : "100% material reserved & ready for invoicing"),
  });
  notifyDepartmentOrUser({
    title: `Order ${order.order_no} Ready for Invoicing`,
    body: `Store verified and reserved material for ${order.order_no}. Ready for Accounts verification & tax invoice.`,
    module: "accounts",
    event: "ORDER_READY_FOR_INVOICE",
    target_department: "ACC",
    target_user_id: order.current_responsible_user_id,
    order_id: order.id,
    link_path: `/accounts`,
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "orders", "ROUTE_TO_ACCOUNTS", order.order_no, order.order_no, { from_stage: fromStage }, { to_stage: "ACCOUNTS_INVOICING" }, remarks, ctx?.ip);
  saveNow();

  return { ok: true, order, stock_status: stockStatus };
}

function updatePurchaseWorkflowStage(po, stage, ctx, remarks = "") {
  const cfg = getWorkflowConfig();
  const validStages = cfg.purchase_stages || DEFAULT_WORKFLOW_CONFIG.purchase_stages;
  if (!validStages.includes(stage)) {
    return { ok: false, status: 400, detail: `Invalid purchase workflow stage '${stage}'. Allowed: ${validStages.join(", ")}` };
  }
  const prev = po.workflow_stage || po.status;
  po.workflow_stage = stage;
  if (stage === "PURCHASE_ORDER_RELEASED" && po.status === "DRAFT") po.status = "ISSUED";
  if (stage === "PURCHASE_COMPLETED") po.status = "RECEIVED";
  po.updated_at = new Date().toISOString();

  if (po.pr_id) {
    const pr = (db.purchaseRequisitions || []).find((p) => p.id === Number(po.pr_id));
    if (pr) {
      pr.workflow_stage = stage;
      pr.updated_at = po.updated_at;
    }
  }
  if (po.order_id) {
    const ord = db.orders.find((o) => o.id === Number(po.order_id) && !o.deleted_at);
    if (ord) {
      recordWorkflowTransition(ord, {
        action: "PURCHASE_STAGE_UPDATE",
        from_stage: prev,
        to_stage: stage,
        from_department: "PUR",
        to_department: stage === "PURCHASE_COMPLETED" ? "STR" : "PUR",
        actorUser: ctx?.user,
        remarks: `${po.po_no}: ${stage}${remarks ? ` — ${remarks}` : ""}`,
      });
    }
  }
  addAudit(ctx?.user, "purchase_orders", "WORKFLOW_STAGE", po.po_no, null, { prev }, { stage }, remarks, ctx?.ip);
  saveNow();
  return { ok: true, po };
}

function computePoPreviousReceived(poId) {
  const map = new Map();
  for (const g of db.grns || []) {
    if (Number(g.po_id) !== Number(poId)) continue;
    for (const gi of g.items || []) {
      const key = gi.inventory_item_id ? `id:${gi.inventory_item_id}` : `desc:${String(gi.description || "").toLowerCase()}`;
      map.set(key, (map.get(key) || 0) + Number(gi.accepted_qty ?? gi.received_qty ?? 0));
    }
  }
  return map;
}

function processPoGrnReceipt(po, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  if (payload.existing_grn_id) {
    const prevGrn = (db.grns || []).find((g) => Number(g.id) === Number(payload.existing_grn_id));
    if (prevGrn && prevGrn.posted_to_inventory) {
      return { ok: false, status: 400, detail: `GRN ${prevGrn.grn_no} is already posted to Inventory (duplicate posting blocked).` };
    }
  }

  const prevReceivedMap = computePoPreviousReceived(po.id);
  const poItems = Array.isArray(po.items) ? po.items : [];
  const inputItems = Array.isArray(payload.items) && payload.items.length > 0 ? payload.items : null;

  const grnLines = [];
  if (inputItems) {
    for (const row of inputItems) {
      const poLine = poItems.find(
        (pi, idx) =>
          (row.po_item_index !== undefined && idx === Number(row.po_item_index)) ||
          (row.inventory_item_id && pi.inventory_item_id && Number(pi.inventory_item_id) === Number(row.inventory_item_id)) ||
          (row.item_code && pi.item_code && String(pi.item_code).toLowerCase() === String(row.item_code).toLowerCase()) ||
          (row.description && String(pi.description || "").toLowerCase() === String(row.description).toLowerCase())
      ) || {};

      const inv = findMatchingInventoryItem({
        inventory_item_id: row.inventory_item_id ?? poLine.inventory_item_id,
        item_code: row.item_code ?? poLine.item_code,
      });
      const ordered_qty = Number(row.ordered_qty ?? poLine.qty ?? poLine.quantity ?? 0);
      const received_qty = Number(row.received_qty ?? 0);
      const rejected_qty = Number(row.rejected_qty ?? 0);
      const accepted_qty = row.accepted_qty !== undefined ? Number(row.accepted_qty) : Number((received_qty - rejected_qty).toFixed(4));

      if (received_qty < 0 || accepted_qty < 0 || rejected_qty < 0) {
        return { ok: false, status: 400, detail: "GRN quantities cannot be negative" };
      }
      if (accepted_qty + rejected_qty > received_qty + 1e-6) {
        return { ok: false, status: 400, detail: "Accepted + Rejected quantity cannot exceed Received quantity" };
      }
      if (received_qty === 0) continue;

      const key = inv ? `id:${inv.id}` : `desc:${String(row.description || poLine.description || "").toLowerCase()}`;
      const priorAcc = prevReceivedMap.get(key) || 0;
      const pending_qty = Math.max(0, Number((ordered_qty - (priorAcc + accepted_qty)).toFixed(4)));

      grnLines.push({
        id: nextId(),
        inventory_item_id: inv ? inv.id : row.inventory_item_id || poLine.inventory_item_id || null,
        item_code: inv?.item_code || row.item_code || poLine.item_code || null,
        description: row.description || poLine.description || inv?.name || "Material",
        ordered_qty,
        received_qty,
        accepted_qty,
        rejected_qty,
        pending_qty,
        unit: row.unit || poLine.unit || inv?.unit || "Nos",
        serials: Array.isArray(row.serials) ? row.serials : [],
        batch_number: row.batch_number || null,
        manufacturer: row.manufacturer || poLine.make || inv?.make || "",
        brand: row.brand || poLine.make || inv?.make || "",
        model_number: row.model_number || poLine.model || inv?.part_no || "",
      });
    }
  } else {
    for (const pi of poItems) {
      const inv = findMatchingInventoryItem(pi);
      const ordered_qty = Number(pi.qty ?? pi.quantity ?? 0);
      const key = inv ? `id:${inv.id}` : `desc:${String(pi.description || "").toLowerCase()}`;
      const priorAcc = prevReceivedMap.get(key) || 0;
      const remaining = Math.max(0, Number((ordered_qty - priorAcc).toFixed(4)));
      if (remaining <= 0) continue;
      grnLines.push({
        id: nextId(),
        inventory_item_id: inv ? inv.id : pi.inventory_item_id || null,
        item_code: inv?.item_code || pi.item_code || null,
        description: pi.description || inv?.name || "Material",
        ordered_qty,
        received_qty: remaining,
        accepted_qty: remaining,
        rejected_qty: 0,
        pending_qty: 0,
        unit: pi.unit || inv?.unit || "Nos",
        serials: [],
      });
    }
  }

  if (grnLines.length === 0) {
    return { ok: false, status: 400, detail: "No pending receipt quantities supplied for GRN" };
  }

  // Validate duplicate serials before mutating stock
  for (const gl of grnLines) {
    if (Array.isArray(gl.serials) && gl.serials.length > 0) {
      for (const sn of gl.serials) {
        const clean = String(sn || "").trim();
        if (!clean) continue;
        const dup = (db.materialSerials || []).find(
          (m) => m.material_serial_number && String(m.material_serial_number).toLowerCase() === clean.toLowerCase()
        );
        if (dup) {
          return { ok: false, status: 400, detail: `Duplicate material serial number rejected during GRN: '${clean}' already exists` };
        }
      }
    }
  }

  const grn = {
    id: nextId(),
    grn_no: nextSeq("GRN", po.financial_year),
    po_id: po.id,
    po_no: po.po_no,
    order_id: po.order_id || null,
    work_order_id: po.work_order_id || null,
    vendor_id: po.vendor_id || null,
    receipt_date: payload.receipt_date || payload.grn_date || nowIso.slice(0, 10),
    grn_date: payload.receipt_date || payload.grn_date || nowIso.slice(0, 10),
    challan_no: payload.challan_no || null,
    supplier_invoice_no: payload.supplier_invoice_no || null,
    inspection_status: payload.inspection_status || (grnLines.some((l) => l.rejected_qty > 0) ? "PARTIAL_REJECT" : "ACCEPTED"),
    posted_to_inventory: true,
    received_by: ctx?.user?.id || null,
    remarks: payload.remarks || "",
    items: grnLines,
    created_at: nowIso,
  };
  db.grns.unshift(grn);

  const ord = po.order_id ? db.orders.find((o) => o.id === Number(po.order_id) && !o.deleted_at) : null;
  const ordWfType = ord ? classifyWorkflowType(ord) : null;
  const { updatePoSoAllocationsOnGrn, registerMaterialSerials } = require("./manufacturingEngine");

  // Atomically update inventory by ACCEPTED quantity and auto-allocate to linked Trading order
  for (const line of grnLines) {
    if (line.accepted_qty <= 0) continue;
    let inv = line.inventory_item_id
      ? (db.inventoryItems || []).find((i) => i.id === Number(line.inventory_item_id) && !i.deleted_at)
      : findMatchingInventoryItem(line);

    if (inv) {
      inv.current_stock = Number((Number(inv.current_stock || 0) + line.accepted_qty).toFixed(4));
      db.stockMovements.unshift({
        id: nextId(),
        created_at: nowIso,
        item_id: inv.id,
        item_code: inv.item_code,
        type: "GRN_IN",
        qty_change: line.accepted_qty,
        balance_after: inv.current_stock,
        ref_no: grn.grn_no,
        order_id: po.order_id || null,
        by_user_id: ctx?.user?.id || null,
        remarks: `GRN ${grn.grn_no} against ${po.po_no}`,
      });

      // Auto-allocate newly accepted material up to linked Trading order's remaining need
      if (ord && ordWfType === "TRADING") {
        const orderItem = (ord.items || []).find(
          (oi) =>
            (oi.inventory_item_id && Number(oi.inventory_item_id) === Number(inv.id)) ||
            (oi.item_code && String(oi.item_code).toLowerCase() === String(inv.item_code || "").toLowerCase())
        );
        if (orderItem) {
          const dispatched = sumDispatchedForOrderItem(ord.id, orderItem);
          const alreadyRes = (db.orderStockReservations || [])
            .filter((r) => r.status === "RESERVED" && Number(r.order_id) === Number(ord.id) && Number(r.inventory_item_id) === Number(inv.id))
            .reduce((s, r) => s + Math.max(0, Number(r.reserved_qty || 0) - Number(r.dispatched_qty || 0)), 0);
          const remainingNeed = Math.max(0, Number(orderItem.qty || 0) - dispatched - alreadyRes);
          const totalRes = sumActiveReservedForInventoryItem(inv.id);
          const avail = Math.max(0, Number((inv.current_stock - totalRes).toFixed(4)));
          const allocQty = Math.min(remainingNeed, line.accepted_qty, avail);
          if (allocQty > 0) {
            let resv = (db.orderStockReservations || []).find(
              (r) =>
                r.status === "RESERVED" &&
                Number(r.order_id) === Number(ord.id) &&
                Number(r.inventory_item_id) === Number(inv.id)
            );
            if (resv) {
              resv.reserved_qty = Number((Number(resv.reserved_qty || 0) + allocQty).toFixed(4));
              resv.reserved_at = nowIso;
            } else {
              db.orderStockReservations.push({
                id: nextId(),
                order_id: ord.id,
                order_item_id: orderItem.id,
                inventory_item_id: inv.id,
                item_code: inv.item_code,
                required_qty: Number(orderItem.qty || 0),
                reserved_qty: allocQty,
                dispatched_qty: 0,
                status: "RESERVED",
                reserved_by: ctx?.user?.id || null,
                reserved_at: nowIso,
                released_at: null,
                remarks: `Auto-reserved on ${grn.grn_no}`,
              });
            }
            syncInventoryReservedSnapshot(inv.id);
          }
        }
      }
    }

    // Register material serials or batch if supplied during GRN
    if (Array.isArray(line.serials) && line.serials.length > 0) {
      const entries = line.serials
        .map((s) => String(s || "").trim())
        .filter(Boolean)
        .map((sn) => ({
          tracking_type: "SERIAL",
          inventory_item_id: line.inventory_item_id,
          material_code: line.item_code,
          material_description: line.description,
          manufacturer: line.manufacturer,
          brand: line.brand,
          model_number: line.model_number,
          supplier_id: po.vendor_id,
          supplier_invoice_grn_ref: grn.supplier_invoice_no || grn.grn_no,
          grn_id: grn.id,
          grn_no: grn.grn_no,
          material_serial_number: sn,
          received_date: grn.receipt_date,
        }));
      if (entries.length > 0) registerMaterialSerials(entries, ctx);
    } else if (line.batch_number) {
      registerMaterialSerials(
        [
          {
            tracking_type: "BATCH",
            inventory_item_id: line.inventory_item_id,
            material_code: line.item_code,
            material_description: line.description,
            manufacturer: line.manufacturer,
            brand: line.brand,
            model_number: line.model_number,
            supplier_id: po.vendor_id,
            supplier_invoice_grn_ref: grn.supplier_invoice_no || grn.grn_no,
            grn_id: grn.id,
            grn_no: grn.grn_no,
            batch_number: line.batch_number,
            total_qty: line.accepted_qty,
            received_date: grn.receipt_date,
          },
        ],
        ctx
      );
    }
  }

  // Update PO cumulative status
  const updatedRecMap = computePoPreviousReceived(po.id);
  const allPoItemsFulfilled = poItems.length > 0 && poItems.every((pi) => {
    const key = pi.inventory_item_id ? `id:${pi.inventory_item_id}` : `desc:${String(pi.description || "").toLowerCase()}`;
    return (updatedRecMap.get(key) || 0) >= Number(pi.qty ?? pi.quantity ?? 0) - 1e-6;
  });
  po.status = allPoItemsFulfilled ? "RECEIVED" : "PARTIAL";
  po.workflow_stage = allPoItemsFulfilled ? "FULLY_RECEIVED" : "PARTIALLY_RECEIVED";
  po.updated_at = nowIso;

  // Sync linked PR received qty
  if (po.pr_id) {
    const pr = (db.purchaseRequisitions || []).find((p) => p.id === Number(po.pr_id));
    if (pr) {
      for (const pri of pr.items || []) {
        const key = pri.inventory_item_id ? `id:${pri.inventory_item_id}` : `desc:${String(pri.description || "").toLowerCase()}`;
        if (updatedRecMap.has(key)) {
          pri.received_qty = Math.min(Number(pri.shortage_qty || pri.qty || 0), updatedRecMap.get(key));
        }
      }
      const prComplete = (pr.items || []).every((pri) => Number(pri.received_qty || 0) >= Number(pri.shortage_qty || pri.qty || 0) - 1e-6);
      pr.status = prComplete ? "COMPLETED" : "PARTIAL";
      pr.workflow_stage = prComplete ? "FULLY_RECEIVED" : "PARTIALLY_RECEIVED";
      pr.updated_at = nowIso;
    }
  }

  // Update PO-SO item allocations across one or multiple Sales Orders
  updatePoSoAllocationsOnGrn(po, grnLines, ctx);

  // Evaluate Trading or Manufacturing Order progression
  let orderStockStatus = null;
  if (ord && ordWfType === "TRADING") {
    orderStockStatus = computeOrderStockStatus(ord);
    const fromStage = ord.workflow_stage;
    const fromDept = ord.current_department;
    ord.workflow_stage = "STORE_MATERIAL_RECEIPT";
    ord.current_department = "STR";
    ord.next_department = "DSP";
    ord.current_responsible_user_id = findLeadUserForDept("STR");
    ensureOrderDept(ord, "STR");
    ensureOrderDept(ord, "DSP");
    if (!orderStockStatus.has_shortage || ord.partial_invoicing_approved) {
      notifyDepartmentOrUser({
        title: `GRN Complete — Issue ${ord.order_no} to Dispatch`,
        body: `${grn.grn_no} fulfilled material for ${ord.order_no}. Store must issue material to Dispatch.`,
        module: "inventory",
        event: "GRN_READY_FOR_ISSUE_TO_DISPATCH",
        target_department: "STR",
        target_user_id: ord.current_responsible_user_id,
        order_id: ord.id,
        link_path: `/orders/${ord.id}?tab=workflow`,
        actor: ctx?.user,
      });
    } else {
      notifyDepartmentOrUser({
        title: `Partial GRN ${grn.grn_no} Recorded for ${ord.order_no}`,
        body: `Accepted material posted to Inventory. Shortage of ${orderStockStatus.total_shortage} unit(s) remains.`,
        module: "inventory",
        event: "GRN_PARTIAL_RECORDED",
        target_department: "STR",
        target_user_id: ord.current_responsible_user_id,
        order_id: ord.id,
        link_path: `/orders/${ord.id}?tab=workflow`,
        actor: ctx?.user,
      });
    }
    ord.updated_at = nowIso;
    recordWorkflowTransition(ord, {
      action: "GRN_MATERIAL_RECEIPT",
      from_stage: fromStage,
      to_stage: ord.workflow_stage,
      from_department: fromDept || "PUR",
      to_department: ord.current_department,
      actorUser: ctx?.user,
      remarks: `${grn.grn_no} (${po.po_no}) — ${grnLines.length} line(s) received`,
    });
  } else if (ord && ordWfType === "MANUFACTURING") {
    const hasAlloc = (db.poSoAllocations || []).some((x) => Number(x.po_id) === Number(po.id) && Number(x.order_id) === Number(ord.id));
    if (!hasAlloc && ["MFG_RAW_MATERIAL_CHECK", "MFG_SHORTAGE_PROCUREMENT", "MFG_WORK_ORDER"].includes(ord.workflow_stage)) {
      const fromStage = ord.workflow_stage;
      ord.workflow_stage = "MFG_MATERIAL_RECEIPT";
      ord.current_department = "STR";
      ord.next_department = "PRD";
      ord.current_responsible_user_id = findLeadUserForDept("PRD") || findLeadUserForDept("STR");
      ord.updated_at = nowIso;
      recordWorkflowTransition(ord, {
        action: "MFG_PO_MATERIAL_RECEIVED",
        from_stage: fromStage,
        to_stage: "MFG_MATERIAL_RECEIPT",
        from_department: "PUR",
        to_department: "STR",
        actorUser: ctx?.user,
        remarks: `${grn.grn_no} (${po.po_no}) received raw materials for manufacturing`,
      });
    }
  }

  addAudit(ctx?.user, "grn", "CREATE", grn.grn_no, ord?.order_no || null, null, { po_no: po.po_no, lines: grnLines.length }, grn.remarks, ctx?.ip);
  saveNow();

  return { ok: true, grn, po, order: ord || null, stock_status: orderStockStatus };
}

function verifyOrderCommercials(order, ctx, payload = {}) {
  const nowIso = new Date().toISOString();
  order.commercial_verified = true;
  order.commercial_verified_by = ctx?.user?.id || null;
  order.commercial_verified_at = nowIso;
  if (payload.requires_advance_payment !== undefined) {
    order.requires_advance_payment = Boolean(payload.requires_advance_payment);
  }
  if (payload.partial_invoicing_approved !== undefined) {
    order.partial_invoicing_approved = Boolean(payload.partial_invoicing_approved);
  }
  if (payload.payment_terms !== undefined) order.payment_terms = String(payload.payment_terms || "");
  if (payload.delivery_terms !== undefined) order.delivery_terms = String(payload.delivery_terms || "");
  const isTradingWaitingPacking = classifyWorkflowType(order) === "TRADING" && !order.packing_confirmed;
  if (!isTradingWaitingPacking && (!order.workflow_stage || order.workflow_stage === "STORE_STOCK_CHECK" || order.workflow_stage === "STORE_MATERIAL_RECEIPT" || order.workflow_stage === "DISPATCH_PACKING")) {
    order.workflow_stage = "ACCOUNTS_INVOICING";
    order.current_department = "ACC";
  }
  order.updated_at = nowIso;

  recordWorkflowTransition(order, {
    action: "ACCOUNTS_COMMERCIAL_VERIFIED",
    from_stage: order.workflow_stage,
    to_stage: order.workflow_stage,
    from_department: "ACC",
    to_department: order.current_department || "ACC",
    actorUser: ctx?.user,
    remarks: payload.remarks || `Commercial terms verified (Advance payment required: ${order.requires_advance_payment ? "Yes" : "No"})`,
  });
  addAudit(ctx?.user, "accounts", "VERIFY_COMMERCIALS", order.order_no, order.order_no, null, { requires_advance_payment: order.requires_advance_payment }, payload.remarks, ctx?.ip);
  saveNow();
  return { ok: true, order };
}

function canOrderDispatchNow(order, opts = {}) {
  const cfg = getWorkflowConfig();
  const wfType = classifyWorkflowType(order);
  if (order?.customer_id && !opts.credit_override) {
    const creditGate = evaluateCustomerCreditGate(order.customer_id, 0);
    if (creditGate.blocked) {
      return {
        allowed: false,
        reason: creditGate.reasons[0] || "Dispatch blocked by Customer Credit Control / AR Aging gate.",
        credit_gate: creditGate,
      };
    }
  }
  if (!["TRADING", "MANUFACTURING"].includes(wfType)) return { allowed: true, reason: null };

  if (wfType === "TRADING" && (order.workflow_stage === "DISPATCH_PACKING" || (order.material_issued_to_dispatch && !order.packing_confirmed))) {
    return {
      allowed: false,
      reason: "Dispatch team must confirm material is packed & ready for dispatch before Accounts invoicing and final dispatch.",
    };
  }

  const orderInvoices = (db.invoices || []).filter(
    (inv) => !inv.deleted_at && Number(inv.order_id) === Number(order.id) && inv.workflow_status !== "CANCELLED" && inv.status !== "CANCELLED"
  );
  const readyStages = new Set(["APPROVED", "GENERATED", "SENT_TO_CUSTOMER", "PARTIALLY_PAID", "FULLY_PAID"]);
  const approvedInvoices = orderInvoices.filter((inv) => {
    const ws = String(inv.workflow_status || (inv.status === "PAID" ? "FULLY_PAID" : inv.status === "PARTIAL" ? "PARTIALLY_PAID" : "GENERATED")).toUpperCase();
    return readyStages.has(ws);
  });

  if (cfg.trading_require_invoice_before_dispatch && approvedInvoices.length === 0) {
    return {
      allowed: false,
      reason: `Customer invoice must be Approved / Generated by Accounts before ${wfType === "MANUFACTURING" ? "Manufacturing" : "Trading"} dispatch.`,
    };
  }

  // Credit vs Advance Rule:
  const blockUnpaid = Boolean(order.requires_advance_payment);
  if (blockUnpaid) {
    const allPaid = approvedInvoices.length > 0 && approvedInvoices.every((i) => i.status === "PAID" || i.workflow_status === "FULLY_PAID");
    if (!allPaid) {
      return {
        allowed: false,
        reason: "Advance payment is required before Dispatch for this order.",
      };
    }
  }

  // Manufacturing V2.0 Dispatch Validation Gate
  if (wfType === "MANUFACTURING") {
    const wos = (db.manufacturingWorkOrders || []).filter((w) => Number(w.order_id) === Number(order.id));
    if (wos.length > 0) {
      const anyFgTransferred = wos.some((w) => Number(w.fg_transferred_qty || 0) > 0);
      if (!anyFgTransferred) {
        return {
          allowed: false,
          reason: "Finished Goods Receipt after Quality Inspection approval is required before Manufacturing dispatch.",
        };
      }
    }
    const orderItems = Array.isArray(order.items) ? order.items : [];
    for (const oi of orderItems) {
      const alreadyDispatched = sumDispatchedForOrderItem(order.id, oi);
      const remaining = Math.max(0, Number((Number(oi.qty || 0) - alreadyDispatched).toFixed(4)));
      if (remaining <= 0) continue;
      const inv = findMatchingInventoryItem(oi);
      if (inv && Number(inv.current_stock || 0) <= 0) {
        return {
          allowed: false,
          reason: `Finished Goods stock unavailable for ${inv.item_code || oi.description} (current stock: ${inv.current_stock || 0}).`,
        };
      }
    }
    const orderSerials = (db.productSerials || []).filter((ps) => Number(ps.order_id) === Number(order.id));
    const availableSerials = orderSerials.filter((ps) => ["IN_FG_STOCK", "RESERVED"].includes(ps.status));
    if (Array.isArray(opts.serial_nos) && opts.serial_nos.length > 0) {
      for (const rawSn of opts.serial_nos) {
        const clean = String(rawSn || "").trim();
        if (!clean) continue;
        const ps = (db.productSerials || []).find((x) => String(x.serial_no || "").toLowerCase() === clean.toLowerCase());
        if (!ps) {
          return { allowed: false, reason: `Finished product serial '${clean}' is not registered in Finished Goods Inventory.` };
        }
        if (ps.status === "DISPATCHED") {
          return { allowed: false, reason: `Finished product serial '${clean}' is already DISPATCHED.` };
        }
        if (!["IN_FG_STOCK", "RESERVED"].includes(ps.status)) {
          return { allowed: false, reason: `Finished product serial '${clean}' has status '${ps.status}' and has not cleared QA/FG Receipt.` };
        }
      }
    } else if (orderSerials.length > 0 && availableSerials.length === 0) {
      return {
        allowed: false,
        reason: "No IN_FG_STOCK finished product serial numbers remain available to dispatch for this order.",
      };
    }
  }

  return { allowed: true, reason: null, invoices: approvedInvoices };
}

function transitionInvoiceWorkflow(inv, newStage, ctx, remarks = "") {
  const cfg = getWorkflowConfig();
  const validStages = cfg.invoice_stages || DEFAULT_WORKFLOW_CONFIG.invoice_stages;
  const targetStage = String(newStage || "").trim().toUpperCase();
  if (!validStages.includes(targetStage)) {
    return { ok: false, status: 400, detail: `Invalid invoice stage '${targetStage}'. Allowed: ${validStages.join(", ")}` };
  }

  const nowIso = new Date().toISOString();
  const prevStage = inv.workflow_status || inv.status;
  inv.workflow_status = targetStage;
  if (targetStage === "SENT_TO_CUSTOMER") inv.sent_to_customer_at = nowIso;
  if (targetStage === "CANCELLED") inv.status = "CANCELLED";
  if (targetStage === "FULLY_PAID") {
    inv.paid_amount = Number(inv.grand_total || inv.amount || 0);
    inv.received_amount = inv.paid_amount;
    inv.status = "PAID";
  }
  inv.updated_at = nowIso;

  // Update AMC billing schedule status if linked
  if (inv.billing_schedule_id) {
    const bs = (db.amcBillingSchedules || []).find((m) => m.id === Number(inv.billing_schedule_id));
    if (bs) {
      bs.status = targetStage === "FULLY_PAID" ? "PAID" : targetStage === "CANCELLED" ? "CANCELLED" : "INVOICED";
    }
  }

  const ord = inv.order_id ? db.orders.find((o) => o.id === Number(inv.order_id) && !o.deleted_at) : null;
  if (ord && ["TRADING", "MANUFACTURING"].includes(classifyWorkflowType(ord))) {
    const gate = canOrderDispatchNow(ord);
    const routableStages = [
      "ACCOUNTS_INVOICING",
      "STORE_STOCK_CHECK",
      "STORE_STOCK_RESERVED",
      "STORE_MATERIAL_RECEIPT",
      "PURCHASE_SHORTAGE_PROCUREMENT",
      "ORDER_CONFIRMED",
      "MFG_FINISHED_GOODS_RECEIPT",
      "MFG_FG_INVENTORY_READY",
    ];
    if (gate.allowed && routableStages.includes(ord.workflow_stage)) {
      const fromStage = ord.workflow_stage;
      const fromDept = ord.current_department;
      ord.status = ord.status === "APPROVED" ? "IN_EXECUTION" : ord.status;
      ord.workflow_stage = "DISPATCH_EXECUTION";
      ord.current_department = "DSP";
      ord.next_department = "SAL";
      ord.current_responsible_user_id = findLeadUserForDept("DSP");
      ord.updated_at = nowIso;
      ensureOrderDept(ord, "ACC");
      ensureOrderDept(ord, "DSP");
      recordWorkflowTransition(ord, {
        action: "INVOICE_READY_ROUTE_DISPATCH",
        from_stage: fromStage,
        to_stage: "DISPATCH_EXECUTION",
        from_department: fromDept || "ACC",
        to_department: "DSP",
        actorUser: ctx?.user,
        remarks: `${inv.invoice_no} reached ${targetStage}. ${remarks || "Routed to Dispatch (validation gate passed)."}`,
      });
      notifyDepartmentOrUser({
        title: `Dispatch Ready — ${ord.order_no} (${inv.invoice_no})`,
        body: `Invoice ${inv.invoice_no} is ${targetStage}. ${ord.order_no} is cleared for Dispatch.`,
        module: "dispatch",
        event: "ORDER_READY_FOR_DISPATCH",
        target_department: "DSP",
        target_user_id: ord.current_responsible_user_id,
        order_id: ord.id,
        link_path: `/dispatch`,
        actor: ctx?.user,
      });
    } else {
      recordWorkflowTransition(ord, {
        action: "INVOICE_STAGE_UPDATE",
        from_stage: ord.workflow_stage,
        to_stage: ord.workflow_stage,
        from_department: "ACC",
        to_department: ord.current_department || "ACC",
        actorUser: ctx?.user,
        remarks: `${inv.invoice_no}: ${prevStage} → ${targetStage}${!gate.allowed ? ` (Dispatch held: ${gate.reason})` : ""}`,
      });
    }
  }

  addAudit(ctx?.user, "accounts", "INVOICE_WORKFLOW", inv.invoice_no, ord?.order_no || null, { prev: prevStage }, { workflow_status: targetStage }, remarks, ctx?.ip);
  saveNow();
  return { ok: true, invoice: inv, order: ord };
}

function processOrderDispatch(order, payload = {}, ctx = {}) {
  const cfg = getWorkflowConfig();
  const wfType = classifyWorkflowType(order);

  if (payload.id) {
    const existingDn = (db.dispatchNotes || []).find((d) => Number(d.id) === Number(payload.id) && !d.deleted_at);
    if (existingDn && existingDn.stock_deducted) {
      return { ok: false, status: 400, detail: `Dispatch Note ${existingDn.dn_no} has already deducted Finished Goods stock (duplicate deduction blocked).` };
    }
  }

  const requestedSerials = [];
  const pushSerials = (val) => {
    if (Array.isArray(val)) {
      for (const s of val) {
        const clean = String(s || "").trim();
        if (clean) requestedSerials.push(clean);
      }
    } else if (typeof val === "string" && val.trim()) {
      for (const s of val.split(",")) {
        const clean = s.trim();
        if (clean) requestedSerials.push(clean);
      }
    }
  };
  pushSerials(payload.serial_nos);
  if (Array.isArray(payload.items)) {
    for (const r of payload.items) pushSerials(r.serial_nos);
  }

  const creditGate = order?.customer_id ? evaluateCustomerCreditGate(order.customer_id, 0) : { blocked: false };
  let creditOverrideMeta = null;
  if (creditGate.blocked) {
    const wantOverride = Boolean(payload.credit_override || payload.override_gate);
    const reason = String(payload.credit_override_reason || payload.override_reason || "").trim();
    const isAuth = Boolean(ctx?.isAdmin?.() || ["MGT", "ACC"].includes(ctx?.dept?.code));
    if (!wantOverride) {
      return { ok: false, status: 400, detail: creditGate.reasons[0] || "Customer dispatch blocked by Credit Hold / AR Aging gate.", credit_gate: creditGate };
    }
    if (!isAuth || reason.length < 5) {
      return { ok: false, status: 403, detail: "Only Management, Accounts, or Admin can override Credit Control gate with a reason (min 5 characters)." };
    }
    creditOverrideMeta = {
      credit_override_by: ctx?.user?.id || null,
      credit_override_by_name: ctx?.user?.full_name || null,
      credit_override_reason: reason,
    };
  }

  let gate = { allowed: true, invoices: [] };
  if (["TRADING", "MANUFACTURING"].includes(wfType) && !payload.override_gate) {
    gate = canOrderDispatchNow(order, { serial_nos: requestedSerials, credit_override: Boolean(creditOverrideMeta) });
    if (!gate.allowed) {
      return { ok: false, status: 400, detail: gate.reason };
    }
  } else {
    const readyInvoices = (db.invoices || []).filter(
      (i) => !i.deleted_at && Number(i.order_id) === Number(order.id) && i.status !== "CANCELLED"
    );
    gate.invoices = readyInvoices;
  }

  const orderItems = Array.isArray(order.items) ? order.items : [];
  const rawItems = Array.isArray(payload.items) && payload.items.length > 0 ? payload.items : null;
  const nowIso = new Date().toISOString();

  const dispatchLines = [];
  if (rawItems) {
    for (const r of rawItems) {
      const qty = Number(r.dispatched_qty ?? r.qty ?? r.quantity ?? 0);
      if (qty <= 0) continue;
      const ordItem = orderItems.find(
        (oi) =>
          (r.order_item_id && Number(oi.id) === Number(r.order_item_id)) ||
          (r.inventory_item_id && oi.inventory_item_id && Number(oi.inventory_item_id) === Number(r.inventory_item_id)) ||
          (r.item_code && oi.item_code && String(oi.item_code).toLowerCase() === String(r.item_code).toLowerCase()) ||
          (r.description && String(oi.description || "").toLowerCase() === String(r.description).toLowerCase())
      );
      const inv = findMatchingInventoryItem({
        inventory_item_id: r.inventory_item_id ?? ordItem?.inventory_item_id,
        item_code: r.item_code ?? ordItem?.item_code,
      });

      if (ordItem) {
        const alreadyDispatched = sumDispatchedForOrderItem(order.id, ordItem);
        const remaining = Math.max(0, Number((Number(ordItem.qty || 0) - alreadyDispatched).toFixed(4)));
        if (qty > remaining + 1e-6) {
          return {
            ok: false,
            status: 400,
            detail: `Dispatch quantity (${qty}) for '${ordItem.description}' exceeds remaining undelivered quantity (${remaining}).`,
          };
        }
      }

      if (inv) {
        const curStock = Number(inv.current_stock || 0);
        if (curStock - qty < -1e-6) {
          return {
            ok: false,
            status: 400,
            detail: `Insufficient physical stock for ${inv.item_code} (${inv.name}): available ${curStock}, requested ${qty}.`,
          };
        }
      }

      dispatchLines.push({
        id: nextId(),
        order_id: Number(order.id),
        order_item_id: ordItem ? ordItem.id : r.order_item_id || null,
        inventory_item_id: inv ? inv.id : r.inventory_item_id || ordItem?.inventory_item_id || null,
        item_code: inv?.item_code || r.item_code || ordItem?.item_code || null,
        description: r.description || ordItem?.description || inv?.name || "Item",
        dispatched_qty: qty,
        qty,
        unit: r.unit || ordItem?.unit || inv?.unit || "Nos",
        serial_nos: Array.isArray(r.serial_nos) ? r.serial_nos.join(", ") : r.serial_nos || "",
        package_no: r.package_no || "",
        dimensions: r.dimensions || "",
        net_wt_kg: Number(r.net_wt_kg ?? r.total_wt_kg ?? 0),
        gross_wt_kg: Number(r.gross_wt_kg ?? 0),
      });
    }
  } else {
    for (const oi of orderItems) {
      const alreadyDispatched = sumDispatchedForOrderItem(order.id, oi);
      const remaining = Math.max(0, Number((Number(oi.qty || 0) - alreadyDispatched).toFixed(4)));
      if (remaining <= 0) continue;
      const inv = findMatchingInventoryItem(oi);
      if (inv && Number(inv.current_stock || 0) - remaining < -1e-6) {
        return {
          ok: false,
          status: 400,
          detail: `Insufficient physical stock for ${inv.item_code} (${inv.name}): available ${inv.current_stock || 0}, requested ${remaining}.`,
        };
      }
      dispatchLines.push({
        id: nextId(),
        order_id: Number(order.id),
        order_item_id: oi.id,
        inventory_item_id: inv ? inv.id : oi.inventory_item_id || null,
        item_code: inv?.item_code || oi.item_code || null,
        description: oi.description,
        dispatched_qty: remaining,
        qty: remaining,
        unit: oi.unit || inv?.unit || "Nos",
        serial_nos: "",
      });
    }
  }

  if (dispatchLines.length === 0) {
    return { ok: false, status: 400, detail: "No pending dispatch quantities found for this order" };
  }

  if (wfType === "TRADING" && cfg.trading_allow_partial_dispatch === false && orderItems.length > 0) {
    const wouldCompleteAll = orderItems.every((oi) => {
      const prev = sumDispatchedForOrderItem(order.id, oi);
      const add = dispatchLines
        .filter((dl) => (dl.order_item_id && Number(dl.order_item_id) === Number(oi.id)) || (!dl.order_item_id && dl.description === oi.description))
        .reduce((s, d) => s + Number(d.dispatched_qty || 0), 0);
      return prev + add >= Number(oi.qty || 0) - 1e-6;
    });
    if (!wouldCompleteAll) {
      return { ok: false, status: 400, detail: "Partial dispatch is disabled in workflow rules. Dispatch full pending order quantities." };
    }
  }

  const linkedInv =
    (payload.invoice_id ? (db.invoices || []).find((i) => Number(i.id) === Number(payload.invoice_id)) : null) ||
    gate?.invoices?.[0] ||
    (db.invoices || []).find((i) => !i.deleted_at && Number(i.order_id) === Number(order.id) && i.status !== "CANCELLED") ||
    null;

  // Match FG Product Serials being dispatched
  const totalDispUnits = Math.max(1, Math.floor(dispatchLines.reduce((s, l) => s + Number(l.dispatched_qty || 0), 0)));
  let matchedProductSerials = [];
  if (requestedSerials.length > 0) {
    for (const sn of requestedSerials) {
      const ps = (db.productSerials || []).find((x) => String(x.serial_no || "").toLowerCase() === sn.toLowerCase());
      if (ps) matchedProductSerials.push(ps);
    }
  } else {
    const availableOrderSerials = (db.productSerials || []).filter(
      (ps) => Number(ps.order_id) === Number(order.id) && ["IN_FG_STOCK", "RESERVED"].includes(ps.status)
    );
    matchedProductSerials = availableOrderSerials.slice(0, totalDispUnits);
  }

  if (matchedProductSerials.length > 0) {
    const serText = matchedProductSerials.map((s) => s.serial_no).join(", ");
    if (!dispatchLines[0].serial_nos) dispatchLines[0].serial_nos = serText;
  }

  const dn = {
    id: nextId(),
    dn_no: nextSeq("DISPATCH", order.financial_year),
    packing_list_no: payload.packing_list_no || nextSeq("PACKING_LIST", order.financial_year),
    order_id: Number(order.id),
    invoice_id: linkedInv?.id || null,
    invoice_no: linkedInv?.invoice_no || payload.invoice_no || "",
    invoice_date: linkedInv?.invoice_date || payload.invoice_date || "",
    dispatch_date: payload.dispatch_date || nowIso.slice(0, 10),
    delivery_date: payload.delivery_date || null,
    challan_no: payload.challan_no || null,
    eway_bill_no: payload.eway_bill_no || null,
    transporter: payload.transporter || "",
    vehicle_no: payload.vehicle_no || "",
    lr_no: payload.lr_no || "",
    total_packages: payload.total_packages != null ? Number(payload.total_packages) : dispatchLines.length,
    net_weight_kg: payload.net_weight_kg != null ? Number(payload.net_weight_kg) : null,
    gross_weight_kg: payload.gross_weight_kg != null ? Number(payload.gross_weight_kg) : null,
    prepared_by: ctx?.user?.id || null,
    approved_by: payload.approved_by ? Number(payload.approved_by) : ctx?.user?.id || null,
    serial_nos: matchedProductSerials.map((s) => s.serial_no),
    status: "DISPATCHED",
    stock_deducted: true,
    items: dispatchLines,
    remarks: payload.remarks || "",
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
  };
  db.dispatchNotes.unshift(dn);

  // Atomically deduct physical inventory & consume reservations (strictly once)
  for (const dl of dispatchLines) {
    if (!dl.inventory_item_id) continue;
    const inv = (db.inventoryItems || []).find((i) => i.id === Number(dl.inventory_item_id) && !i.deleted_at);
    if (!inv) continue;

    inv.current_stock = Math.max(0, Number((Number(inv.current_stock || 0) - dl.dispatched_qty).toFixed(4)));

    let toRelease = dl.dispatched_qty;
    for (const r of db.orderStockReservations || []) {
      if (toRelease <= 0) break;
      if (r.status !== "RESERVED") continue;
      if (Number(r.order_id) !== Number(order.id) || Number(r.inventory_item_id) !== Number(inv.id)) continue;
      const resAvail = Math.max(0, Number(r.reserved_qty || 0) - Number(r.dispatched_qty || 0));
      const consume = Math.min(toRelease, resAvail);
      if (consume > 0) {
        r.dispatched_qty = Number((Number(r.dispatched_qty || 0) + consume).toFixed(4));
        if (r.dispatched_qty >= Number(r.reserved_qty || 0) - 1e-6) {
          r.status = "DISPATCHED";
          r.released_at = nowIso;
        }
        toRelease = Number((toRelease - consume).toFixed(4));
      }
    }
    syncInventoryReservedSnapshot(inv.id);

    db.stockMovements.unshift({
      id: nextId(),
      created_at: nowIso,
      item_id: inv.id,
      item_code: inv.item_code,
      type: "DISPATCH_OUT",
      qty_change: -dl.dispatched_qty,
      balance_after: inv.current_stock,
      ref_no: dn.dn_no,
      order_id: order.id,
      by_user_id: ctx?.user?.id || null,
      remarks: `Dispatched via ${dn.dn_no} for ${order.order_no}`,
    });
  }

  // Update dispatched Finished Product Serials & Serial Allocations
  for (const ps of matchedProductSerials) {
    ps.status = "DISPATCHED";
    ps.dispatch_id = dn.id;
    ps.dn_no = dn.dn_no;
    if (linkedInv) {
      ps.invoice_id = linkedInv.id;
      ps.invoice_no = linkedInv.invoice_no;
    }
    ps.updated_at = nowIso;
    for (const sa of db.serialAllocations || []) {
      if (Number(sa.product_serial_id) === Number(ps.id)) {
        sa.dispatch_id = dn.id;
        sa.dispatch_reference = dn.dn_no;
      }
    }
  }

  // Automated Packing List generation on Dispatch
  const packingList = buildAndSavePackingList({
    dn,
    invoice: linkedInv,
    order,
    payload: { ...payload, product_serials: dn.serial_nos },
    ctx,
  });

  // Automated Warranty Certificate generation on Dispatch
  const generatedWarranties = [];
  if (payload.auto_generate_warranty !== false) {
    if (matchedProductSerials.length > 0) {
      for (const ps of matchedProductSerials) {
        const wRes = generateWarrantyCertificate({
          order,
          productSerial: ps,
          invoice: linkedInv,
          dispatch: dn,
          payload: payload.warranty || {},
          ctx,
        });
        if (wRes.ok) generatedWarranties.push(wRes.certificate);
        else if (wRes.existing_certificate) generatedWarranties.push(wRes.existing_certificate);
      }
    } else if (wfType === "MANUFACTURING" || payload.auto_generate_warranty === true) {
      const wRes = generateWarrantyCertificate({
        order,
        invoice: linkedInv,
        dispatch: dn,
        payload: payload.warranty || {},
        ctx,
      });
      if (wRes.ok) generatedWarranties.push(wRes.certificate);
      else if (wRes.existing_certificate) generatedWarranties.push(wRes.existing_certificate);
    }
  }

  // Evaluate dispatch completion
  const afterStockStatus = computeOrderStockStatus(order);
  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;

  if (afterStockStatus.all_dispatched || (orderItems.length === 0 && dispatchLines.length > 0)) {
    order.status = "COMPLETED";
    order.workflow_stage = "ORDER_COMPLETED";
    order.current_department = "DSP";
    order.next_department = null;
    order.current_responsible_user_id = order.sales_owner_id || order.created_by || null;
    notifyDepartmentOrUser({
      title: `Order ${order.order_no} Completed & Dispatched`,
      body: `Dispatch Note ${dn.dn_no} completed 100% delivery of ${order.order_no} (Packing List ${packingList.display_packing_list_no}).`,
      module: "orders",
      event: "ORDER_COMPLETED",
      target_department: "SAL",
      target_user_id: order.sales_owner_id || order.created_by,
      order_id: order.id,
      link_path: `/orders/${order.id}`,
      actor: ctx?.user,
    });
  } else {
    order.status = "IN_EXECUTION";
    order.workflow_stage = "DISPATCH_EXECUTION";
    order.current_department = "DSP";
    order.next_department = "SAL";
    notifyDepartmentOrUser({
      title: `Partial Dispatch ${dn.dn_no} for ${order.order_no}`,
      body: `Partial dispatch completed (${afterStockStatus.total_dispatched}/${afterStockStatus.total_required} units delivered).`,
      module: "dispatch",
      event: "ORDER_PARTIAL_DISPATCHED",
      target_department: "SAL",
      order_id: order.id,
      link_path: `/orders/${order.id}`,
      actor: ctx?.user,
    });
  }
  order.updated_at = nowIso;

  recordWorkflowTransition(order, {
    action: afterStockStatus.all_dispatched ? "DISPATCH_COMPLETED_ORDER" : "DISPATCH_PARTIAL",
    from_stage: fromStage,
    to_stage: order.workflow_stage,
    from_department: fromDept || "DSP",
    to_department: order.current_department,
    actorUser: ctx?.user,
    remarks: `${dn.dn_no}${dn.challan_no ? ` · Challan ${dn.challan_no}` : ""}${dn.eway_bill_no ? ` · E-Way ${dn.eway_bill_no}` : ""} · PL ${packingList.display_packing_list_no}`,
  });
  addAudit(ctx?.user, "dispatch", "CREATE", dn.dn_no, order.order_no, null, { lines: dispatchLines.length, completed: afterStockStatus.all_dispatched, packing_list_no: packingList.display_packing_list_no, warranty_count: generatedWarranties.length }, payload.remarks, ctx?.ip);
  saveNow();

  return {
    ok: true,
    dispatch_note: dn,
    packing_list: packingList,
    warranty_certificates: generatedWarranties,
    order,
    stock_status: afterStockStatus,
  };
}

function addMonthsIso(startDateStr, monthsToAdd) {
  const base = startDateStr ? new Date(`${startDateStr}T00:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return new Date().toISOString().slice(0, 10);
  const d = new Date(base.getTime());
  d.setUTCMonth(d.getUTCMonth() + monthsToAdd);
  return d.toISOString().slice(0, 10);
}

function resolveFrequencyInterval(frequency, plannedVisits = null) {
  const f = String(frequency || "Quarterly").trim().toLowerCase();
  if (f.includes("month")) return { count: 12, intervalMonths: 1, label: "Monthly" };
  if (f.includes("quarter")) return { count: 4, intervalMonths: 3, label: "Quarterly" };
  if (f.includes("half")) return { count: 2, intervalMonths: 6, label: "Half-Yearly" };
  if (f.includes("year") || f.includes("annual")) return { count: 1, intervalMonths: 12, label: "Yearly" };
  const n = Math.max(1, Number(plannedVisits || 4));
  return { count: n, intervalMonths: Math.max(1, Math.round(12 / n)), label: frequency || "Custom" };
}

function generateAmcSchedule(amc, ctx = {}, options = {}) {
  const nowIso = new Date().toISOString();
  const start = amc.start_date || nowIso.slice(0, 10);
  const freq = resolveFrequencyInterval(amc.frequency || amc.visit_frequency, amc.planned_visits);
  const visitCount = Math.max(1, Number(options.planned_visits ?? amc.planned_visits ?? freq.count));
  const billingCount = Math.max(1, Number(options.billing_milestones ?? freq.count));

  db.amcServiceVisits = db.amcServiceVisits || [];
  db.amcBillingSchedules = db.amcBillingSchedules || [];

  const createdVisits = [];
  const existingVisits = db.amcServiceVisits.filter((v) => Number(v.amc_contract_id) === Number(amc.id));
  if (existingVisits.length === 0 || options.force_visits) {
    const startMs = new Date(`${start}T00:00:00Z`).getTime();
    const endDateStr = amc.end_date || addMonthsIso(start, 12);
    const endMs = new Date(`${endDateStr}T00:00:00Z`).getTime();
    const span = Math.max(86400000 * 30, endMs - startMs);

    for (let i = 0; i < visitCount; i += 1) {
      const ratio = visitCount === 1 ? 0 : i / Math.max(1, visitCount);
      const dt = new Date(startMs + Math.round(span * ratio)).toISOString().slice(0, 10);
      const engUser = amc.assigned_engineer_id ? userById(amc.assigned_engineer_id) : null;
      const v = {
        id: nextId(),
        amc_contract_id: amc.id,
        order_id: amc.order_id || null,
        visit_no: `${amc.amc_no}-PM-${String(i + 1).padStart(2, "0")}`,
        visit_type: "PM",
        scheduled_date: dt,
        completed_date: null,
        engineer_id: amc.assigned_engineer_id || null,
        engineer_name: engUser?.full_name || null,
        status: "SCHEDULED",
        technician_notes: "",
        mom_summary: "",
        report_filename: null,
        created_at: nowIso,
      };
      db.amcServiceVisits.push(v);
      createdVisits.push(v);
    }
  }

  const createdMilestones = [];
  const existingMilestones = db.amcBillingSchedules.filter((b) => Number(b.amc_contract_id) === Number(amc.id));
  if (existingMilestones.length === 0 || options.force_billing) {
    const totalMinor = Math.round(Number(amc.contract_value || amc.value || 0) * 100);
    const baseMinor = Math.floor(totalMinor / billingCount);
    let remMinor = totalMinor - baseMinor * billingCount;
    for (let i = 0; i < billingCount; i += 1) {
      const addOne = remMinor > 0 ? 1 : 0;
      if (remMinor > 0) remMinor -= 1;
      const amt = Number(((baseMinor + addOne) / 100).toFixed(2));
      const dueDate = addMonthsIso(start, i * freq.intervalMonths);
      const m = {
        id: nextId(),
        amc_contract_id: amc.id,
        order_id: amc.order_id || null,
        milestone_no: i + 1,
        milestone_label: `${freq.label} Billing #${i + 1}`,
        due_date: dueDate,
        amount: amt,
        currency: amc.currency || "INR",
        status: "PENDING",
        invoice_id: null,
        invoice_no: null,
        triggered_at: null,
        created_at: nowIso,
      };
      db.amcBillingSchedules.push(m);
      createdMilestones.push(m);
    }
  }

  saveNow();
  return {
    visits: db.amcServiceVisits.filter((v) => Number(v.amc_contract_id) === Number(amc.id)),
    billing_schedules: db.amcBillingSchedules.filter((b) => Number(b.amc_contract_id) === Number(amc.id)),
    created_visits_count: createdVisits.length,
    created_milestones_count: createdMilestones.length,
  };
}

function ensureAmcContractForOrder(order, ctx = {}, payload = {}) {
  const cfg = getWorkflowConfig();
  const nowIso = new Date().toISOString();
  let amc = (db.amcs || []).find(
    (a) => a.id === Number(order.amc_contract_id) || Number(a.order_id) === Number(order.id)
  );
  const startDate = payload.start_date || order.amc_start_date || order.order_date || nowIso.slice(0, 10);
  const endDate = payload.end_date || order.amc_end_date || addMonthsIso(startDate, 12);
  const frequency = payload.frequency || order.service_frequency || "Quarterly";
  const freqMeta = resolveFrequencyInterval(frequency, payload.planned_visits ?? order.planned_pm_visits);
  const plannedVisits = Number(payload.planned_visits ?? order.planned_pm_visits ?? freqMeta.count);
  const contractValue = Number(order.total_order_value ?? order.order_value ?? 0);

  const cust = custById(order.customer_id);
  const segId = payload.business_segment_id ?? order.business_segment_id ?? null;
  const segName = payload.business_segment ?? order.business_segment ?? null;
  const industry = payload.industry ?? order.industry ?? cust?.industry ?? "";
  const revenueType = payload.revenue_type ?? "AMC";

  if (!amc) {
    amc = {
      id: nextId(),
      amc_no: nextSeq("AMC", order.financial_year),
      order_id: order.id,
      customer_id: order.customer_id,
      business_segment_id: segId,
      business_segment: segName,
      industry,
      revenue_type: revenueType,
      project_code: order.project_code || "",
      project_name: order.project_name || "",
      site_location: order.project_location || "",
      start_date: startDate,
      end_date: endDate,
      visit_frequency: frequency,
      frequency,
      planned_visits: plannedVisits,
      completed_visits: 0,
      contract_value: contractValue,
      value: contractValue,
      tax_amount: Number(order.tax_amount || 0),
      currency: order.order_currency || order.currency || "INR",
      payment_terms: order.payment_terms || "",
      sla: order.amc_sla || payload.sla || "",
      scope: order.amc_scope || payload.scope || "",
      exclusions: order.amc_exclusions || payload.exclusions || "",
      service_manager_id: payload.service_manager_id ?? order.service_manager_id ?? findLeadUserForDept("SRV"),
      assigned_engineer_id: payload.assigned_engineer_id ?? order.assigned_engineer_id ?? null,
      status: "ACTIVE",
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.amcs.unshift(amc);
  } else {
    amc.order_id = order.id;
    amc.customer_id = order.customer_id;
    amc.business_segment_id = segId ?? amc.business_segment_id ?? null;
    amc.business_segment = segName ?? amc.business_segment ?? null;
    amc.industry = industry || amc.industry || "";
    amc.revenue_type = revenueType || amc.revenue_type || "AMC";
    amc.project_code = order.project_code || amc.project_code || "";
    amc.project_name = order.project_name || amc.project_name || "";
    amc.site_location = order.project_location || amc.site_location;
    amc.start_date = payload.start_date || order.amc_start_date || amc.start_date;
    amc.end_date = payload.end_date || order.amc_end_date || amc.end_date;
    amc.frequency = payload.frequency || order.service_frequency || amc.frequency;
    amc.visit_frequency = amc.frequency;
    amc.planned_visits = Number(payload.planned_visits ?? order.planned_pm_visits ?? amc.planned_visits ?? 4);
    amc.contract_value = contractValue || amc.contract_value;
    amc.value = amc.contract_value;
    amc.service_manager_id = payload.service_manager_id ?? order.service_manager_id ?? amc.service_manager_id;
    amc.assigned_engineer_id = payload.assigned_engineer_id ?? order.assigned_engineer_id ?? amc.assigned_engineer_id;
    amc.updated_at = nowIso;
  }

  order.amc_contract_id = amc.id;
  order.service_manager_id = amc.service_manager_id;
  order.assigned_engineer_id = amc.assigned_engineer_id;

  if (cfg.amc_auto_generate_schedule !== false) {
    generateAmcSchedule(amc, ctx);
  }
  saveNow();
  return amc;
}

function assignAmcResources(amc, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  if (payload.service_manager_id !== undefined) amc.service_manager_id = payload.service_manager_id ? Number(payload.service_manager_id) : null;
  if (payload.assigned_engineer_id !== undefined) amc.assigned_engineer_id = payload.assigned_engineer_id ? Number(payload.assigned_engineer_id) : null;
  if (payload.start_date) amc.start_date = payload.start_date;
  if (payload.end_date) amc.end_date = payload.end_date;
  if (payload.frequency) {
    amc.frequency = payload.frequency;
    amc.visit_frequency = payload.frequency;
  }
  if (payload.planned_visits !== undefined) amc.planned_visits = Number(payload.planned_visits);
  if (payload.sla !== undefined) amc.sla = payload.sla;
  if (payload.scope !== undefined) amc.scope = payload.scope;
  if (payload.exclusions !== undefined) amc.exclusions = payload.exclusions;
  amc.updated_at = nowIso;

  // Assign engineer to upcoming scheduled visits if unassigned
  if (amc.assigned_engineer_id) {
    const eng = userById(amc.assigned_engineer_id);
    for (const v of db.amcServiceVisits || []) {
      if (Number(v.amc_contract_id) === Number(amc.id) && v.status === "SCHEDULED" && !v.engineer_id) {
        v.engineer_id = amc.assigned_engineer_id;
        v.engineer_name = eng?.full_name || null;
      }
    }
  }

  const ord = amc.order_id ? db.orders.find((o) => o.id === Number(amc.order_id) && !o.deleted_at) : null;
  if (ord) {
    ord.service_manager_id = amc.service_manager_id;
    ord.assigned_engineer_id = amc.assigned_engineer_id;
    ord.status = ord.status === "APPROVED" ? "IN_EXECUTION" : ord.status;
    ord.workflow_stage = "SERVICE_EXECUTION_DOCS";
    ord.current_department = "SRV";
    ord.current_responsible_user_id = amc.assigned_engineer_id || amc.service_manager_id || ord.current_responsible_user_id;
    ord.updated_at = nowIso;

    recordWorkflowTransition(ord, {
      action: "AMC_ASSIGN_SERVICE_TEAM",
      from_stage: "AMC_CONTRACT_ACTIVATION",
      to_stage: "SERVICE_EXECUTION_DOCS",
      from_department: "SRV",
      to_department: "SRV",
      actorUser: ctx?.user,
      remarks: payload.remarks || `Assigned Service Engineer / Manager on ${amc.amc_no}`,
    });
    if (amc.assigned_engineer_id) {
      notifyDepartmentOrUser({
        title: `Assigned to AMC ${amc.amc_no} (${ord.order_no})`,
        body: `You have been assigned to AMC contract ${amc.amc_no} at ${amc.site_location || "customer site"}.`,
        module: "amc",
        event: "AMC_ENGINEER_ASSIGNED",
        target_department: "SRV",
        target_user_id: amc.assigned_engineer_id,
        order_id: ord.id,
        link_path: `/amc`,
        actor: ctx?.user,
      });
    }
  }
  saveNow();
  return amc;
}

function recordAmcVisit(amc, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  db.amcServiceVisits = db.amcServiceVisits || [];
  let visit = payload.visit_id
    ? db.amcServiceVisits.find((v) => v.id === Number(payload.visit_id) && Number(v.amc_contract_id) === Number(amc.id))
    : null;

  const engId = payload.engineer_id ? Number(payload.engineer_id) : amc.assigned_engineer_id || ctx?.user?.id || null;
  const eng = engId ? userById(engId) : null;

  if (!visit) {
    const idx = db.amcServiceVisits.filter((v) => Number(v.amc_contract_id) === Number(amc.id)).length + 1;
    const vt = String(payload.visit_type || "PM").toUpperCase();
    visit = {
      id: nextId(),
      amc_contract_id: amc.id,
      order_id: amc.order_id || null,
      visit_no: `${amc.amc_no}-${vt}-${String(idx).padStart(2, "0")}`,
      visit_type: vt,
      scheduled_date: payload.scheduled_date || nowIso.slice(0, 10),
      completed_date: null,
      engineer_id: engId,
      engineer_name: eng?.full_name || ctx?.user?.full_name || null,
      status: payload.status || "COMPLETED",
      technician_notes: "",
      mom_summary: "",
      report_filename: null,
      created_at: nowIso,
    };
    db.amcServiceVisits.push(visit);
  }

  if (payload.visit_type) visit.visit_type = String(payload.visit_type).toUpperCase();
  if (payload.status) visit.status = String(payload.status).toUpperCase();
  if (payload.completed_date !== undefined) visit.completed_date = payload.completed_date;
  else if (visit.status === "COMPLETED" && !visit.completed_date) visit.completed_date = nowIso.slice(0, 10);
  if (payload.technician_notes !== undefined) visit.technician_notes = payload.technician_notes;
  if (payload.mom_summary !== undefined) visit.mom_summary = payload.mom_summary;
  if (payload.report_filename !== undefined) visit.report_filename = payload.report_filename;
  if (engId) {
    visit.engineer_id = engId;
    visit.engineer_name = eng?.full_name || visit.engineer_name;
  }

  amc.completed_visits = db.amcServiceVisits.filter(
    (v) => Number(v.amc_contract_id) === Number(amc.id) && v.status === "COMPLETED"
  ).length;
  amc.updated_at = nowIso;

  // AMC remains active across periodic visits until expiry/closure
  const ord = amc.order_id ? db.orders.find((o) => o.id === Number(amc.order_id) && !o.deleted_at) : null;
  if (ord) {
    ord.status = "IN_EXECUTION";
    ord.workflow_stage = "SERVICE_EXECUTION_DOCS";
    ord.updated_at = nowIso;
    recordWorkflowTransition(ord, {
      action: "AMC_SERVICE_VISIT",
      from_stage: ord.workflow_stage,
      to_stage: "SERVICE_EXECUTION_DOCS",
      from_department: "SRV",
      to_department: "SRV",
      actorUser: ctx?.user,
      remarks: `${visit.visit_no} (${visit.visit_type}): ${visit.status}${visit.technician_notes ? ` — ${visit.technician_notes}` : ""}`,
    });
  }
  addAudit(ctx?.user, "amc", "VISIT_LOGGED", visit.visit_no, ord?.order_no || null, null, { status: visit.status }, visit.technician_notes, ctx?.ip);
  saveNow();
  return { ok: true, visit, amc };
}

function createAmcBillingMilestone(amc, payload = {}, ctx = {}) {
  db.amcBillingSchedules = db.amcBillingSchedules || [];
  const existing = db.amcBillingSchedules.filter((b) => Number(b.amc_contract_id) === Number(amc.id));
  const m = {
    id: nextId(),
    amc_contract_id: amc.id,
    order_id: amc.order_id || null,
    milestone_no: Number(payload.milestone_no || existing.length + 1),
    milestone_label: String(payload.milestone_label || `Periodic Billing #${existing.length + 1}`).trim(),
    due_date: payload.due_date || new Date().toISOString().slice(0, 10),
    amount: Number(payload.amount || 0),
    currency: payload.currency || amc.currency || "INR",
    status: "PENDING",
    invoice_id: null,
    invoice_no: null,
    triggered_at: null,
    created_at: new Date().toISOString(),
  };
  db.amcBillingSchedules.push(m);
  saveNow();
  return m;
}

function triggerAmcBillingToAccounts(milestone, ctx = {}, payload = {}) {
  if (milestone.invoice_id) {
    const existingInv = (db.invoices || []).find((i) => i.id === Number(milestone.invoice_id));
    if (existingInv) {
      return { ok: false, status: 400, detail: `Invoice ${existingInv.invoice_no} was already created for this billing milestone.` };
    }
  }
  const amc = (db.amcs || []).find((a) => a.id === Number(milestone.amc_contract_id));
  if (!amc) return { ok: false, status: 404, detail: "AMC contract not found" };
  const ord = amc.order_id ? db.orders.find((o) => o.id === Number(amc.order_id) && !o.deleted_at) : null;

  const nowIso = new Date().toISOString();
  const subtotal = Number(payload.subtotal ?? milestone.amount ?? 0);
  const taxRate = Number(payload.tax_rate ?? 18);
  const tax_amount = payload.tax_amount !== undefined ? Number(payload.tax_amount) : Number(((subtotal * taxRate) / 100).toFixed(2));
  const grand_total = payload.grand_total !== undefined ? Number(payload.grand_total) : Number((subtotal + tax_amount).toFixed(2));

  const amcCust = custById(amc.customer_id || ord?.customer_id);
  const inv = {
    id: nextId(),
    invoice_no: nextSeq("INVOICE", ord?.financial_year),
    order_id: amc.order_id || null,
    customer_id: amc.customer_id || ord?.customer_id || null,
    amc_contract_id: amc.id,
    billing_schedule_id: milestone.id,
    business_segment_id: payload.business_segment_id ?? ord?.business_segment_id ?? amc.business_segment_id ?? null,
    business_segment: payload.business_segment ?? ord?.business_segment ?? amc.business_segment ?? null,
    industry: payload.industry ?? ord?.industry ?? amc.industry ?? amcCust?.industry ?? "",
    revenue_type: payload.revenue_type ?? amc.revenue_type ?? "AMC",
    enquiry_id: ord?.enquiry_id || null,
    quotation_id: ord?.quotation_id || null,
    project_name: ord?.project_name || amc.project_name || "",
    invoice_date: payload.invoice_date || nowIso.slice(0, 10),
    due_date: payload.due_date || milestone.due_date || nowIso.slice(0, 10),
    currency: milestone.currency || amc.currency || "INR",
    subtotal,
    tax_amount,
    grand_total,
    paid_amount: 0,
    received_amount: 0,
    status: "UNPAID",
    workflow_status: "PENDING",
    notes: `AMC ${amc.amc_no} — ${milestone.milestone_label}`,
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
  };
  db.invoices.unshift(inv);

  milestone.status = "INVOICE_REQUESTED";
  milestone.invoice_id = inv.id;
  milestone.invoice_no = inv.invoice_no;
  milestone.triggered_at = nowIso;

  if (ord) {
    ensureOrderDept(ord, "ACC");
    ord.next_department = "ACC";
    if (!ord.workflow_stage || ord.workflow_stage === "AMC_CONTRACT_ACTIVATION") {
      ord.workflow_stage = "ACCOUNTS_PERIODIC_BILLING";
    }
    ord.updated_at = nowIso;
    recordWorkflowTransition(ord, {
      action: "AMC_TRIGGER_PERIODIC_BILLING",
      from_stage: ord.workflow_stage,
      to_stage: "ACCOUNTS_PERIODIC_BILLING",
      from_department: "SRV",
      to_department: "ACC",
      actorUser: ctx?.user,
      remarks: `${milestone.milestone_label} handed to Accounts -> ${inv.invoice_no}`,
    });
    notifyDepartmentOrUser({
      title: `AMC Billing Request: ${inv.invoice_no} (${amc.amc_no})`,
      body: `Service handed ${milestone.milestone_label} (${inv.currency} ${inv.grand_total}) to Accounts for invoice issuance.`,
      module: "accounts",
      event: "AMC_BILLING_TRIGGERED",
      target_department: "ACC",
      order_id: ord.id,
      link_path: `/accounts`,
      actor: ctx?.user,
    });
  }
  addAudit(ctx?.user, "accounts", "AMC_BILLING_INVOICE", inv.invoice_no, ord?.order_no || null, null, { milestone: milestone.milestone_label, grand_total }, null, ctx?.ip);
  saveNow();
  return { ok: true, invoice: inv, milestone, amc };
}

function closeAmcContract(amc, ctx = {}, remarks = "") {
  const nowIso = new Date().toISOString();
  amc.status = "COMPLETED";
  amc.closed_at = nowIso;
  amc.close_remarks = remarks || "AMC term completed";
  amc.updated_at = nowIso;

  const ord = amc.order_id ? db.orders.find((o) => o.id === Number(amc.order_id) && !o.deleted_at) : null;
  if (ord) {
    const fromStage = ord.workflow_stage;
    ord.status = "COMPLETED";
    ord.workflow_stage = "AMC_COMPLETED";
    ord.current_department = "SRV";
    ord.next_department = null;
    ord.updated_at = nowIso;
    recordWorkflowTransition(ord, {
      action: "AMC_CONTRACT_COMPLETED",
      from_stage: fromStage,
      to_stage: "AMC_COMPLETED",
      from_department: "SRV",
      to_department: "SRV",
      actorUser: ctx?.user,
      remarks: amc.close_remarks,
    });
  }
  addAudit(ctx?.user, "amc", "COMPLETE", amc.amc_no, ord?.order_no || null, null, { status: "COMPLETED" }, remarks, ctx?.ip);
  saveNow();
  return { ok: true, amc, order: ord };
}

function approveOrderWorkflow(order, ctx = {}, remarks = "") {
  const nowIso = new Date().toISOString();
  const wfType = classifyWorkflowType(order);
  order.workflow_type = wfType;
  order.status = "APPROVED";
  order.approved_by = ctx?.user?.id || order.approved_by;
  order.approved_at = nowIso;
  order.rejection_reason = null;
  order.updated_at = nowIso;

  const cfg = getWorkflowConfig();
  const fromStage = order.workflow_stage || "ORDER_SUBMITTED";
  const fromDept = order.current_department || "SAL";

  let amcContract = null;
  if (wfType === "TRADING") {
    order.workflow_stage = "STORE_STOCK_CHECK";
    order.current_department = "STR";
    order.next_department = "DSP";
    order.current_responsible_user_id = findLeadUserForDept("STR");
    ensureOrderDept(order, "SAL");
    ensureOrderDept(order, "STR");
    ensureOrderDept(order, "DSP");
    ensureOrderDept(order, "ACC");

    notifyDepartmentOrUser({
      title: `New Trading Order ${order.order_no} in Store`,
      body: `Sales confirmed Trading Order ${order.order_no}. Check stock, complete GRN if short, then issue material to Dispatch.`,
      module: "inventory",
      event: "TRADING_ORDER_TO_STORE",
      target_department: "STR",
      target_user_id: order.current_responsible_user_id,
      order_id: order.id,
      link_path: `/orders/${order.id}`,
      actor: ctx?.user,
    });
  } else if (wfType === "AMC") {
    order.workflow_stage = "AMC_CONTRACT_ACTIVATION";
    order.current_department = "SRV";
    order.next_department = "ACC";
    order.current_responsible_user_id = order.service_manager_id || order.assigned_engineer_id || findLeadUserForDept("SRV");
    ensureOrderDept(order, "SAL");
    ensureOrderDept(order, "SRV");
    ensureOrderDept(order, "ACC");

    if (cfg.amc_auto_create_contract !== false) {
      amcContract = ensureAmcContractForOrder(order, ctx);
    }

    notifyDepartmentOrUser({
      title: `New AMC Order ${order.order_no} Routed to Service`,
      body: `Sales confirmed AMC Order ${order.order_no}${amcContract ? ` (Contract ${amcContract.amc_no})` : ""}. Assign Service Engineer & review PM/billing schedules.`,
      module: "amc",
      event: "AMC_ORDER_TO_SERVICE",
      target_department: "SRV",
      target_user_id: order.current_responsible_user_id,
      order_id: order.id,
      link_path: `/orders/${order.id}`,
      actor: ctx?.user,
    });
  } else if (wfType === "MANUFACTURING") {
    order.workflow_stage = "ENG_DRAWING_APPROVAL";
    order.current_department = "ENG";
    order.next_department = "STR,PRD";
    order.current_responsible_user_id = order.assigned_engineer_id || findLeadUserForDept("ENG");
    order.drawing_approved = false;
    order.drawing_approved_at = null;
    order.drawing_approved_by = null;
    ensureOrderDept(order, "SAL");
    ensureOrderDept(order, "ENG");
    ensureOrderDept(order, "ACC");

    notifyDepartmentOrUser({
      title: `New Manufacturing Order ${order.order_no} in Engineering`,
      body: `PO confirmed for Manufacturing Order ${order.order_no}. Prepare & approve Engineering drawings to release automatically to Stores and Production.`,
      module: "drawings",
      event: "MFG_ORDER_TO_ENG",
      target_department: "ENG",
      target_user_id: order.current_responsible_user_id,
      order_id: order.id,
      link_path: `/orders/${order.id}`,
      actor: ctx?.user,
    });
  } else {
    order.workflow_stage = "ORDER_CONFIRMED";
    order.current_department = order.assigned_department || "ENG";
    order.next_department = "PRD";
    ensureOrderDept(order, order.current_department);
    notifyDepartmentOrUser({
      title: `Order ${order.order_no} Approved`,
      body: `${order.order_type || "Standard"} Order ${order.order_no} approved and routed to ${order.current_department}.`,
      module: "orders",
      event: "ORDER_APPROVED",
      target_department: order.current_department,
      order_id: order.id,
      link_path: `/orders/${order.id}`,
      actor: ctx?.user,
    });
  }

  recordWorkflowTransition(order, {
    action: "APPROVE_ORDER",
    from_stage: fromStage,
    to_stage: order.workflow_stage,
    from_department: fromDept,
    to_department: order.current_department,
    actorUser: ctx?.user,
    remarks: remarks || `Order approved & routed to ${order.current_department}`,
  });
  saveNow();
  return { order, amc_contract: amcContract };
}

function advanceManufacturingAfterDrawingApproval(order, ctx = {}, opts = {}) {
  if (!order || order.deleted_at) {
    return { ok: false, advanced: false, detail: "Order not found" };
  }
  const wfType = classifyWorkflowType(order);
  if (wfType !== "MANUFACTURING") {
    return { ok: true, advanced: false, reason: "NOT_MANUFACTURING" };
  }
  if (["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(order.status)) {
    return { ok: true, advanced: false, reason: `ORDER_STATUS_${order.status}` };
  }

  const nowIso = new Date().toISOString();
  const drawing = opts.drawing || null;
  const fromStage = order.workflow_stage || "ENG_DRAWING_APPROVAL";
  const fromDept = order.current_department || "ENG";

  const awaitingDrawingApproval =
    fromStage === "ENG_DRAWING_APPROVAL" ||
    fromDept === "ENG" ||
    !order.drawing_approved;

  if (!awaitingDrawingApproval) {
    ensureOrderDept(order, "STR");
    ensureOrderDept(order, "PRD");
    return { ok: true, advanced: false, already_released: true, order };
  }

  order.drawing_approved = true;
  order.drawing_approved_at = nowIso;
  order.drawing_approved_by = ctx?.user?.id || order.drawing_approved_by || null;
  if (drawing) {
    order.drawing_approved_drawing_id = drawing.id;
    order.drawing_approved_drawing_no = drawing.drawing_no;
  }

  // Only advance stage/department when still at the Engineering drawing gate (or pre-production start)
  const shouldMoveStage = ["ENG_DRAWING_APPROVAL", "ORDER_CONFIRMED", "ORDER_DRAFT", "ORDER_SUBMITTED", null, undefined, ""].includes(order.workflow_stage) || order.current_department === "ENG";
  if (shouldMoveStage) {
    order.workflow_stage = "MFG_RAW_MATERIAL_CHECK";
    order.current_department = "STR";
    order.next_department = "PRD";
    order.current_responsible_user_id = findLeadUserForDept("STR");
  }
  order.updated_at = nowIso;

  ensureOrderDept(order, "SAL");
  ensureOrderDept(order, "ENG");
  ensureOrderDept(order, "STR");
  ensureOrderDept(order, "PRD");
  ensureOrderDept(order, "QAC");
  ensureOrderDept(order, "ACC");
  ensureOrderDept(order, "DSP");

  const dwgLabel = drawing?.drawing_no ? ` (${drawing.drawing_no})` : "";
  const releaseRemarks = String(opts.remarks || "").trim() || `Drawing approved${dwgLabel}; released to Stores & Production`;

  recordWorkflowTransition(order, {
    action: "DRAWING_APPROVED_RELEASE",
    from_stage: fromStage,
    to_stage: order.workflow_stage,
    from_department: fromDept,
    to_department: "STR,PRD",
    actorUser: ctx?.user,
    remarks: releaseRemarks,
  });

  notifyDepartmentOrUser({
    title: `Drawing Approved: ${order.order_no} Ready for Stores`,
    body: `Engineering drawing${dwgLabel} approved for Manufacturing Order ${order.order_no}. Moved to Stores for RM availability check.`,
    module: "inventory",
    event: "MFG_DRAWING_APPROVED_TO_STR",
    target_department: "STR",
    target_user_id: findLeadUserForDept("STR"),
    order_id: order.id,
    link_path: `/orders/${order.id}`,
    actor: ctx?.user,
  });

  notifyDepartmentOrUser({
    title: `Drawing Approved: ${order.order_no} Ready for Production`,
    body: `Engineering drawing${dwgLabel} approved for Manufacturing Order ${order.order_no}. Released automatically to Production dashboard.`,
    module: "manufacturing",
    event: "MFG_DRAWING_APPROVED_TO_PRD",
    target_department: "PRD",
    target_user_id: findLeadUserForDept("PRD"),
    order_id: order.id,
    link_path: `/orders/${order.id}`,
    actor: ctx?.user,
  });

  addAudit(
    ctx?.user,
    "orders",
    "DRAWING_APPROVED_RELEASE",
    order.order_no,
    order.order_no,
    { workflow_stage: fromStage, current_department: fromDept },
    { workflow_stage: order.workflow_stage, current_department: order.current_department, drawing_no: drawing?.drawing_no || null },
    releaseRemarks,
    ctx?.ip
  );
  saveNow();
  return { ok: true, advanced: true, order };
}

function returnOrderForCorrection(order, ctx = {}, remarks = "") {
  const reason = String(remarks || "").trim();
  if (!reason) {
    return { ok: false, status: 400, detail: "Remarks are mandatory when returning an order for correction." };
  }
  const nowIso = new Date().toISOString();
  const fromStage = order.workflow_stage || order.status;
  const fromDept = order.current_department || "SAL";

  order.previous_status = order.status;
  order.status = "RETURNED_FOR_CORRECTION";
  order.workflow_stage = "RETURNED_FOR_CORRECTION";
  order.current_department = "SAL";
  order.next_department = order.assigned_department || "SAL";
  order.current_responsible_user_id = order.sales_owner_id || order.created_by || null;
  order.return_reason = reason;
  order.updated_at = nowIso;

  recordWorkflowTransition(order, {
    action: "RETURN_FOR_CORRECTION",
    from_stage: fromStage,
    to_stage: "RETURNED_FOR_CORRECTION",
    from_department: fromDept,
    to_department: "SAL",
    actorUser: ctx?.user,
    remarks: reason,
  });
  notifyDepartmentOrUser({
    title: `Order ${order.order_no} Returned for Correction`,
    body: reason,
    severity: "WARNING",
    module: "orders",
    event: "ORDER_RETURNED",
    target_department: "SAL",
    target_user_id: order.sales_owner_id || order.created_by,
    order_id: order.id,
    link_path: `/orders/${order.id}`,
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "orders", "RETURN_FOR_CORRECTION", order.order_no, order.order_no, { prev: fromStage }, { status: "RETURNED_FOR_CORRECTION" }, reason, ctx?.ip);
  saveNow();
  return { ok: true, order };
}

function overrideOrderWorkflow(order, ctx = {}, { to_stage, to_department, new_status, remarks } = {}) {
  const reason = String(remarks || "").trim();
  if (!reason) {
    return { ok: false, status: 400, detail: "Mandatory remarks are required for Management/MD workflow override." };
  }
  const nowIso = new Date().toISOString();
  const fromStage = order.workflow_stage || order.status;
  const fromDept = order.current_department || "SAL";

  if (to_stage) order.workflow_stage = String(to_stage).trim();
  if (to_department) {
    order.current_department = String(to_department).trim().toUpperCase();
    ensureOrderDept(order, order.current_department);
  }
  if (new_status) order.status = String(new_status).trim().toUpperCase();
  order.updated_at = nowIso;

  recordWorkflowTransition(order, {
    action: "MANAGEMENT_OVERRIDE",
    from_stage: fromStage,
    to_stage: order.workflow_stage,
    from_department: fromDept,
    to_department: order.current_department,
    actorUser: ctx?.user,
    is_override: true,
    remarks: reason,
  });
  notifyDepartmentOrUser({
    title: `MD Override on Order ${order.order_no}`,
    body: `${fromStage} (${fromDept}) → ${order.workflow_stage} (${order.current_department}): ${reason}`,
    severity: "WARNING",
    module: "orders",
    event: "WORKFLOW_OVERRIDE",
    target_department: order.current_department,
    order_id: order.id,
    link_path: `/orders/${order.id}`,
    actor: ctx?.user,
  });
  addAudit(ctx?.user, "orders", "WORKFLOW_OVERRIDE", order.order_no, order.order_no, { fromStage, fromDept }, { to_stage: order.workflow_stage, to_department: order.current_department, status: order.status }, reason, ctx?.ip);
  saveNow();
  return { ok: true, order };
}

function buildWorkflowTimeline(order, summaryData) {
  const wfType = classifyWorkflowType(order);
  const stage = order.workflow_stage || "";
  const status = order.status || "DRAFT";

  if (wfType === "TRADING") {
    const hasPR = (summaryData.purchase_requisitions || []).length > 0;
    const hasPO = (summaryData.purchase_orders || []).length > 0;
    const hasGRN = (summaryData.grns || []).length > 0;
    const hasApprovedInvoice = (summaryData.invoices || []).some((i) =>
      ["APPROVED", "GENERATED", "SENT_TO_CUSTOMER", "PARTIALLY_PAID", "FULLY_PAID"].includes(String(i.workflow_status || "").toUpperCase()) || i.status === "PAID"
    );
    const hasDispatch = (summaryData.dispatch_notes || []).length > 0;
    const isCompleted = status === "COMPLETED" || stage === "ORDER_COMPLETED";
    const issuedToDispatch = Boolean(order.material_issued_to_dispatch) || ["DISPATCH_PACKING", "ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage);
    const packingConfirmed = Boolean(order.packing_confirmed) || ["ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage);
    const pastStore = ["PURCHASE_SHORTAGE_PROCUREMENT", "STORE_MATERIAL_RECEIPT", "DISPATCH_PACKING", "ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage);
    const skippedPurchase = !hasPR && !hasPO && ["DISPATCH_PACKING", "ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage);
    const hasShortage = Boolean(summaryData.stock_status?.has_shortage);

    return [
      {
        key: "SALES",
        label: "Sales Confirmed",
        dept: "SAL",
        state: status === "REJECTED" ? "rejected" : status === "RETURNED_FOR_CORRECTION" ? "returned" : ["DRAFT", "SUBMITTED"].includes(status) ? "current" : "completed",
      },
      {
        key: "STORE",
        label: "Store Stock Check",
        dept: "STR",
        state: stage === "STORE_STOCK_CHECK" || stage === "STORE_STOCK_RESERVED" ? "current" : pastStore ? "completed" : "pending",
      },
      {
        key: "PURCHASE",
        label: skippedPurchase ? "Purchase (In Stock)" : "Purchase Shortage",
        dept: "PUR",
        state: skippedPurchase ? "skipped" : stage === "PURCHASE_SHORTAGE_PROCUREMENT" ? "current" : hasPR && ["STORE_MATERIAL_RECEIPT", "DISPATCH_PACKING", "ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage) ? "completed" : "pending",
      },
      {
        key: "GRN",
        label: skippedPurchase ? "Receipt (In Stock)" : "Material Receipt (GRN)",
        dept: "STR",
        state: skippedPurchase ? "skipped" : stage === "STORE_MATERIAL_RECEIPT" && hasShortage ? "current" : hasGRN && (["DISPATCH_PACKING", "ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage) || (stage === "STORE_MATERIAL_RECEIPT" && !hasShortage)) ? "completed" : "pending",
      },
      {
        key: "STORE_ISSUE",
        label: "Issue to Dispatch",
        dept: "STR",
        state: issuedToDispatch ? "completed" : stage === "STORE_MATERIAL_RECEIPT" && !hasShortage ? "current" : "pending",
      },
      {
        key: "DSP_PACKING",
        label: "Packing Ready",
        dept: "DSP",
        state: packingConfirmed ? "completed" : stage === "DISPATCH_PACKING" ? "current" : "pending",
      },
      {
        key: "ACCOUNTS",
        label: "Accounts & Invoice",
        dept: "ACC",
        state: stage === "ACCOUNTS_INVOICING" ? "current" : hasApprovedInvoice && ["DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage) ? "completed" : "pending",
      },
      {
        key: "DISPATCH",
        label: "Dispatch Execution",
        dept: "DSP",
        state: stage === "DISPATCH_EXECUTION" ? "current" : isCompleted ? "completed" : hasDispatch ? "current" : "pending",
      },
      {
        key: "COMPLETE",
        label: "Order Completed",
        dept: "DSP",
        state: isCompleted ? "completed" : "pending",
      },
    ];
  }

  if (wfType === "AMC") {
    const amc = summaryData.amc_contract;
    const visitsDone = (summaryData.amc_visits || []).filter((v) => v.status === "COMPLETED").length;
    const invoicesCount = (summaryData.invoices || []).length;
    const isCompleted = status === "COMPLETED" || stage === "AMC_COMPLETED" || amc?.status === "COMPLETED";
    return [
      {
        key: "SALES",
        label: "Sales Confirmed",
        dept: "SAL",
        state: status === "REJECTED" ? "rejected" : status === "RETURNED_FOR_CORRECTION" ? "returned" : ["DRAFT", "SUBMITTED"].includes(status) ? "current" : "completed",
      },
      {
        key: "CONTRACT",
        label: "AMC Activation",
        dept: "SRV",
        state: stage === "AMC_CONTRACT_ACTIVATION" ? "current" : amc ? "completed" : "pending",
      },
      {
        key: "SERVICE",
        label: "Service & Visits",
        dept: "SRV",
        state: isCompleted ? "completed" : stage === "SERVICE_EXECUTION_DOCS" ? "current" : visitsDone > 0 ? "current" : amc ? "current" : "pending",
      },
      {
        key: "BILLING",
        label: "Accounts Billing",
        dept: "ACC",
        state: isCompleted ? "completed" : stage === "ACCOUNTS_PERIODIC_BILLING" || invoicesCount > 0 ? "current" : "pending",
      },
      {
        key: "ACTIVE_CLOSE",
        label: isCompleted ? "AMC Completed" : "AMC Active",
        dept: "SRV",
        state: isCompleted ? "completed" : amc?.status === "ACTIVE" ? "current" : "pending",
      },
    ];
  }

  if (wfType === "MANUFACTURING") {
    const wos = summaryData.manufacturing_work_orders || [];
    const hasWO = wos.length > 0;
    const hasPR = (summaryData.purchase_requisitions || []).length > 0 || (summaryData.po_so_allocations || []).length > 0;
    const hasGRN = (summaryData.grns || []).length > 0;
    const hasRM = (summaryData.material_issues || []).some((m) => m.issue_type === "ISSUE");
    const hasBatch = (summaryData.production_batches || []).length > 0;
    const hasApprovedQA = (summaryData.quality_inspections || []).some((q) => q.status === "APPROVED");
    const hasFGR = (summaryData.finished_goods_receipts || []).length > 0;
    const hasApprovedInvoice = (summaryData.invoices || []).some((i) =>
      ["APPROVED", "GENERATED", "SENT_TO_CUSTOMER", "PARTIALLY_PAID", "FULLY_PAID"].includes(String(i.workflow_status || "").toUpperCase()) || i.status === "PAID"
    );
    const hasDispatch = (summaryData.dispatch_notes || []).length > 0;
    const isCompleted = status === "COMPLETED" || stage === "ORDER_COMPLETED";
    const drawingApproved =
      Boolean(order.drawing_approved) ||
      [
        "MFG_RAW_MATERIAL_CHECK",
        "MFG_SHORTAGE_PROCUREMENT",
        "MFG_MATERIAL_RECEIPT",
        "MFG_WORK_ORDER",
        "MFG_RAW_MATERIAL_ISSUE",
        "MFG_PRODUCTION_EXECUTION",
        "MFG_QUALITY_INSPECTION",
        "MFG_QA_REJECTED",
        "MFG_FINISHED_GOODS_RECEIPT",
        "ACCOUNTS_INVOICING",
        "DISPATCH_EXECUTION",
        "ORDER_COMPLETED",
      ].includes(stage) ||
      hasWO ||
      isCompleted;

    return [
      {
        key: "SALES",
        label: "Sales Confirmed",
        dept: "SAL",
        state: status === "REJECTED" ? "rejected" : status === "RETURNED_FOR_CORRECTION" ? "returned" : ["DRAFT", "SUBMITTED"].includes(status) ? "current" : "completed",
      },
      {
        key: "ENG_DRAWING",
        label: "Engg Drawing Approval",
        dept: "ENG",
        state: stage === "ENG_DRAWING_APPROVAL" ? "current" : drawingApproved ? "completed" : "pending",
      },
      {
        key: "STORE_RM",
        label: "Store RM Check",
        dept: "STR",
        state: stage === "MFG_RAW_MATERIAL_CHECK" ? "current" : hasWO || hasPR || hasRM || isCompleted ? "completed" : "pending",
      },
      {
        key: "PURCHASE",
        label: !hasPR && (hasRM || hasBatch || hasFGR) ? "Purchase (RM In Stock)" : "Purchase Shortage",
        dept: "PUR",
        state: !hasPR && (hasRM || hasBatch || hasFGR) ? "skipped" : stage === "MFG_SHORTAGE_PROCUREMENT" ? "current" : hasPR && (hasGRN || hasRM || hasFGR || isCompleted) ? "completed" : "pending",
      },
      {
        key: "GRN",
        label: !hasPR && (hasRM || hasBatch || hasFGR) ? "Receipt (In Stock)" : "Material Receipt (GRN)",
        dept: "STR",
        state: !hasPR && (hasRM || hasBatch || hasFGR) ? "skipped" : stage === "MFG_MATERIAL_RECEIPT" ? "current" : hasGRN ? "completed" : "pending",
      },
      {
        key: "MFG_WO",
        label: "Work Order & RM Issue",
        dept: "PRD",
        state: ["MFG_WORK_ORDER", "MFG_RAW_MATERIAL_ISSUE", "MFG_PRODUCTION_EXECUTION"].includes(stage) ? "current" : hasBatch || hasApprovedQA || hasFGR || isCompleted ? "completed" : hasWO ? "current" : "pending",
      },
      {
        key: "QA",
        label: "Quality Inspection",
        dept: "QAC",
        state: ["MFG_QUALITY_INSPECTION", "MFG_QA_REJECTED"].includes(stage) ? "current" : hasApprovedQA ? "completed" : "pending",
      },
      {
        key: "FG_RECEIPT",
        label: "FG Inventory",
        dept: "STR",
        state: stage === "MFG_FINISHED_GOODS_RECEIPT" ? "current" : hasFGR ? "completed" : "pending",
      },
      {
        key: "ACCOUNTS",
        label: "Accounts & Invoice",
        dept: "ACC",
        state: stage === "ACCOUNTS_INVOICING" ? "current" : hasApprovedInvoice && ["DISPATCH_EXECUTION", "ORDER_COMPLETED"].includes(stage) ? "completed" : "pending",
      },
      {
        key: "DISPATCH",
        label: "Dispatch & Auto-Docs",
        dept: "DSP",
        state: stage === "DISPATCH_EXECUTION" ? "current" : isCompleted ? "completed" : hasDispatch ? "current" : "pending",
      },
      {
        key: "COMPLETE",
        label: "Order Completed",
        dept: "DSP",
        state: isCompleted ? "completed" : "pending",
      },
    ];
  }

  return [
    { key: "SALES", label: "Order Confirmed", dept: "SAL", state: ["DRAFT", "SUBMITTED"].includes(status) ? "current" : status === "REJECTED" ? "rejected" : "completed" },
    { key: "EXEC", label: "Execution", dept: order.current_department || "ENG", state: ["IN_EXECUTION", "APPROVED"].includes(status) ? "current" : status === "COMPLETED" ? "completed" : "pending" },
    { key: "COMPLETE", label: "Completed", dept: order.current_department || "SAL", state: status === "COMPLETED" ? "completed" : "pending" },
  ];
}

function buildOrderWorkflowSummary(order, ctx = null) {
  const wfType = classifyWorkflowType(order);
  const stock_status = computeOrderStockStatus(order);
  const reservations = (db.orderStockReservations || []).filter((r) => Number(r.order_id) === Number(order.id));
  const purchase_requisitions = (db.purchaseRequisitions || []).filter((p) => Number(p.order_id) === Number(order.id));
  const po_so_allocations = (db.poSoAllocations || []).filter((a) => Number(a.order_id) === Number(order.id));
  const allocPoIds = new Set(po_so_allocations.map((a) => Number(a.po_id)));
  const purchase_orders = (db.purchaseOrders || []).filter((po) => !po.deleted_at && (Number(po.order_id) === Number(order.id) || allocPoIds.has(Number(po.id))));
  const grns = (db.grns || []).filter((g) => Number(g.order_id) === Number(order.id) || purchase_orders.some((po) => po.id === Number(g.po_id)));
  const invoices = (db.invoices || []).filter((i) => !i.deleted_at && Number(i.order_id) === Number(order.id));
  const dispatch_notes = (db.dispatchNotes || []).filter((d) => !d.deleted_at && Number(d.order_id) === Number(order.id));
  const packing_lists = (db.packingLists || []).filter((p) => Number(p.order_id) === Number(order.id));
  const warranty_certificates = (db.warrantyCertificates || []).filter((w) => Number(w.order_id) === Number(order.id));
  const manufacturing_work_orders = (db.manufacturingWorkOrders || []).filter((w) => Number(w.order_id) === Number(order.id));
  const material_issues = (db.materialIssues || []).filter((m) => Number(m.order_id) === Number(order.id));
  const production_batches = (db.productionBatches || []).filter((b) => Number(b.order_id) === Number(order.id));
  const quality_inspections = (db.qualityInspections || []).filter((q) => Number(q.order_id) === Number(order.id));
  const finished_goods_receipts = (db.finishedGoodsReceipts || []).filter((f) => Number(f.order_id) === Number(order.id));
  const product_serials = (db.productSerials || []).filter((s) => Number(s.order_id) === Number(order.id));
  const amc_contract = (db.amcs || []).find((a) => a.id === Number(order.amc_contract_id) || Number(a.order_id) === Number(order.id)) || null;
  const amc_visits = amc_contract
    ? (db.amcServiceVisits || []).filter((v) => Number(v.amc_contract_id) === Number(amc_contract.id))
    : [];
  const amc_billing_schedules = amc_contract
    ? (db.amcBillingSchedules || []).filter((b) => Number(b.amc_contract_id) === Number(amc_contract.id))
    : [];
  const supporting_documents = (db.orderSupportingDocuments || []).filter((d) => Number(d.order_id) === Number(order.id));
  const po_documents = (db.orderPoDocuments || []).filter((d) => Number(d.order_id) === Number(order.id));
  const workflow_history = (db.orderWorkflowHistory || []).filter((h) => Number(h.order_id) === Number(order.id));
  const dispatch_gate = canOrderDispatchNow(order);

  const summary = {
    order_id: order.id,
    order_no: order.order_no,
    order_type: order.order_type || null,
    workflow_type: wfType,
    workflow_stage: order.workflow_stage || null,
    current_department: order.current_department || null,
    next_department: order.next_department || null,
    current_responsible_user: order.current_responsible_user_id ? userBrief(order.current_responsible_user_id) : null,
    service_manager: order.service_manager_id ? userBrief(order.service_manager_id) : null,
    assigned_engineer: order.assigned_engineer_id ? userBrief(order.assigned_engineer_id) : null,
    requires_advance_payment: Boolean(order.requires_advance_payment),
    partial_invoicing_approved: Boolean(order.partial_invoicing_approved),
    commercial_verified: Boolean(order.commercial_verified),
    material_issued_to_dispatch: Boolean(order.material_issued_to_dispatch),
    material_issued_to_dispatch_at: order.material_issued_to_dispatch_at || null,
    packing_confirmed: Boolean(order.packing_confirmed),
    packing_confirmed_at: order.packing_confirmed_at || null,
    packing_details: order.packing_details || null,
    drawing_approved: Boolean(order.drawing_approved),
    drawing_approved_at: order.drawing_approved_at || null,
    drawing_approved_drawing_no: order.drawing_approved_drawing_no || null,
    warranty_start_policy: order.warranty_start_policy || "DISPATCH",
    warranty_period_months: Number(order.warranty_period_months || 12),
    warranty_custom_start_date: order.warranty_custom_start_date || null,
    stock_status,
    reservations,
    purchase_requisitions,
    purchase_orders,
    po_so_allocations,
    grns,
    invoices,
    dispatch_notes,
    packing_lists,
    warranty_certificates,
    manufacturing_work_orders,
    material_issues,
    production_batches,
    quality_inspections,
    finished_goods_receipts,
    product_serials,
    dispatch_gate,
    amc_contract,
    amc_visits,
    amc_billing_schedules,
    supporting_documents,
    po_documents,
    workflow_history,
    config: getWorkflowConfig(),
  };
  summary.timeline = buildWorkflowTimeline(order, summary);
  if (ctx && ctx.dept && !ctx.dept.commercial_access && !ctx.isAdmin()) {
    summary.invoices = summary.invoices.map((i) => ({
      id: i.id,
      invoice_no: i.invoice_no,
      invoice_date: i.invoice_date,
      status: i.status,
      workflow_status: i.workflow_status,
      currency: null,
    }));
  }
  return summary;
}

function buildDepartmentDashboard(deptCode, ctx) {
  const code = String(deptCode || ctx?.dept?.code || "MGT").toUpperCase();
  const activeOrders = (db.orders || []).filter((o) => !o.deleted_at);
  const custName = (cid) => custById(cid)?.name || `Customer #${cid}`;

  const mapOrderCard = (o) => ({
    id: o.id,
    order_no: o.order_no,
    customer_id: o.customer_id,
    customer_name: custName(o.customer_id),
    project_name: o.project_name,
    order_type: o.order_type,
    workflow_type: classifyWorkflowType(o),
    workflow_stage: o.workflow_stage,
    current_department: o.current_department,
    next_department: o.next_department,
    status: o.status,
    delivery_date: o.delivery_date,
    customer_po_no: o.customer_po_no,
    order_currency: o.order_currency || o.currency || "INR",
    total_order_value: ctx?.dept?.commercial_access || ctx?.isAdmin() ? (o.total_order_value ?? o.order_value ?? null) : null,
    updated_at: o.updated_at,
  });

  const notifications = (db.notifications || [])
    .filter((n) => !n.is_read && (!n.target_department || code === "MGT" || code === "ITA" || n.target_department === code))
    .slice(0, 10);

  if (code === "ENG") {
    const queue = activeOrders.filter(
      (o) =>
        !["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(o.status) &&
        (o.current_department === "ENG" || o.workflow_stage === "ENG_DRAWING_APPROVAL")
    );
    const activeEngOrderIds = new Set(queue.map((o) => o.id));
    const pendingDrawings = (db.drawings || []).filter(
      (d) => !d.deleted_at && !["CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS", "REVISED"].includes(d.status)
    );
    const approvedDrawings = (db.drawings || []).filter(
      (d) => !d.deleted_at && ["CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS"].includes(d.status)
    );
    const pendingBoqs = (db.boqs || []).filter((b) => !b.deleted_at && b.status !== "APPROVED");
    return {
      department: "ENG",
      cards: [
        { label: "SOs Awaiting Client Drawing Approval", value: queue.length, key: "eng_orders" },
        { label: "Drawings Pending Client Approval", value: pendingDrawings.filter((d) => !d.order_id || activeEngOrderIds.has(d.order_id)).length || pendingDrawings.length, key: "pending_drawings" },
        { label: "Client-Approved Drawings", value: approvedDrawings.length, key: "approved_drawings" },
        { label: "BOQs Pending Approval", value: pendingBoqs.length, key: "pending_boqs" },
      ],
      orders: queue.map(mapOrderCard),
      pending_drawings: pendingDrawings.slice(0, 20),
      notifications,
    };
  }

  if (code === "STR") {
    const queue = activeOrders.filter(
      (o) =>
        !["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(o.status) &&
        o.workflow_stage !== "ENG_DRAWING_APPROVAL" &&
        (o.current_department === "STR" ||
          ["STORE_STOCK_CHECK", "STORE_STOCK_RESERVED", "STORE_MATERIAL_RECEIPT", "MFG_RAW_MATERIAL_CHECK", "MFG_MATERIAL_RECEIPT", "MFG_FINISHED_GOODS_RECEIPT"].includes(o.workflow_stage) ||
          (classifyWorkflowType(o) === "TRADING" && o.workflow_stage === "PURCHASE_SHORTAGE_PROCUREMENT"))
    );
    const pendingGrnPos = (db.purchaseOrders || []).filter((po) => !["RECEIVED", "CLOSED", "CANCELLED"].includes(po.status));
    return {
      department: "STR",
      cards: [
        { label: "Pending Stock / FG Check", value: queue.length, key: "stock_check" },
        { label: "Active Reservations", value: (db.orderStockReservations || []).filter((r) => r.status === "RESERVED").length, key: "reservations" },
        { label: "POs Awaiting GRN", value: pendingGrnPos.length, key: "pending_grn" },
        { label: "FG Receipts Posted", value: (db.finishedGoodsReceipts || []).length, key: "fgrs" },
      ],
      orders: queue.map(mapOrderCard),
      pending_pos: pendingGrnPos,
      notifications,
    };
  }

  if (code === "PRD") {
    const mfgPostDrawingStages = new Set([
      "MFG_RAW_MATERIAL_CHECK",
      "MFG_SHORTAGE_PROCUREMENT",
      "MFG_MATERIAL_RECEIPT",
      "MFG_WORK_ORDER",
      "MFG_RAW_MATERIAL_ISSUE",
      "MFG_PRODUCTION_EXECUTION",
      "MFG_QUALITY_INSPECTION",
      "MFG_QA_REJECTED",
      "MFG_FINISHED_GOODS_RECEIPT",
    ]);
    const queue = activeOrders.filter(
      (o) =>
        !["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(o.status) &&
        !["ORDER_DRAFT", "ORDER_SUBMITTED", "RETURNED_FOR_CORRECTION", "ENG_DRAWING_APPROVAL", "ORDER_COMPLETED"].includes(o.workflow_stage) &&
        (o.current_department === "PRD" ||
          (classifyWorkflowType(o) === "MANUFACTURING" &&
            (Boolean(o.drawing_approved) ||
              mfgPostDrawingStages.has(o.workflow_stage) ||
              (db.manufacturingWorkOrders || []).some((w) => Number(w.order_id) === Number(o.id)))))
    );
    const openWos = (db.manufacturingWorkOrders || []).filter((w) => w.status !== "FG_COMPLETED");
    return {
      department: "PRD",
      cards: [
        { label: "Orders Released to Production", value: queue.length, key: "prd_orders" },
        { label: "Active Work Orders", value: openWos.length, key: "open_wos" },
        { label: "Production Batches", value: (db.productionBatches || []).length, key: "batches" },
        { label: "Material Issues", value: (db.materialIssues || []).filter((m) => m.issue_type === "ISSUE").length, key: "rm_issues" },
      ],
      orders: queue.map(mapOrderCard),
      work_orders: openWos,
      notifications,
    };
  }

  if (code === "QAC") {
    const pendingQcBatches = (db.productionBatches || []).filter((b) => b.qa_status !== "APPROVED");
    const queue = activeOrders.filter((o) => o.current_department === "QAC" || o.workflow_stage === "MFG_QUALITY_INSPECTION");
    return {
      department: "QAC",
      cards: [
        { label: "Batches Awaiting QA", value: pendingQcBatches.length, key: "pending_qa" },
        { label: "QA Inspections", value: (db.qualityInspections || []).length, key: "qa_total" },
        { label: "Orders in QA Stage", value: queue.length, key: "qa_orders" },
        { label: "Warranty Certificates", value: (db.warrantyCertificates || []).length, key: "warranties" },
      ],
      orders: queue.map(mapOrderCard),
      pending_batches: pendingQcBatches,
      notifications,
    };
  }

  if (code === "PUR") {
    const openPrs = (db.purchaseRequisitions || []).filter((p) => !["COMPLETED", "CLOSED", "CANCELLED"].includes(p.status));
    const activePos = (db.purchaseOrders || []).filter((po) => !["RECEIVED", "CLOSED", "CANCELLED"].includes(po.status));
    const queue = activeOrders.filter((o) => o.current_department === "PUR" || ["PURCHASE_SHORTAGE_PROCUREMENT", "MFG_SHORTAGE_PROCUREMENT"].includes(o.workflow_stage));
    return {
      department: "PUR",
      cards: [
        { label: "Shortage PRs Open", value: openPrs.length, key: "open_prs" },
        { label: "Active Vendor POs", value: activePos.length, key: "active_pos" },
        { label: "Orders in Procurement", value: queue.length, key: "pur_orders" },
        { label: "PO-SO Allocations", value: (db.poSoAllocations || []).length, key: "po_so_allocs" },
      ],
      orders: queue.map(mapOrderCard),
      open_prs: openPrs,
      active_pos: activePos,
      notifications,
    };
  }

  if (code === "ACC") {
    const queue = activeOrders.filter((o) => o.current_department === "ACC" || o.workflow_stage === "ACCOUNTS_INVOICING");
    const pendingInvoices = (db.invoices || []).filter((i) => !["FULLY_PAID", "CANCELLED"].includes(i.workflow_status) && i.status !== "PAID");
    const pendingMilestones = (db.amcBillingSchedules || []).filter((m) => m.status === "PENDING" || m.status === "INVOICE_REQUESTED");
    return {
      department: "ACC",
      cards: [
        { label: "Orders Ready to Invoice", value: queue.length, key: "ready_invoice" },
        { label: "Open Customer Invoices", value: pendingInvoices.length, key: "open_invoices" },
        { label: "AMC Billing Milestones", value: pendingMilestones.length, key: "amc_billing" },
        { label: "Total Invoices", value: (db.invoices || []).length, key: "total_invoices" },
      ],
      orders: queue.map(mapOrderCard),
      pending_invoices: pendingInvoices,
      pending_milestones: pendingMilestones,
      notifications,
    };
  }

  if (code === "DSP") {
    const actionQueue = activeOrders.filter(
      (o) =>
        !["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(o.status) &&
        (o.current_department === "DSP" || ["DISPATCH_PACKING", "DISPATCH_EXECUTION"].includes(o.workflow_stage))
    );
    const actionIds = new Set(actionQueue.map((o) => o.id));
    const upcomingTrading = activeOrders.filter(
      (o) =>
        !actionIds.has(o.id) &&
        classifyWorkflowType(o) === "TRADING" &&
        !["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(o.status) &&
        o.workflow_stage !== "ORDER_COMPLETED"
    );
    const allQueue = [...actionQueue, ...upcomingTrading];
    const readyNow = actionQueue.filter((o) => canOrderDispatchNow(o).allowed);
    const awaitingPacking = actionQueue.filter((o) => o.workflow_stage === "DISPATCH_PACKING");
    return {
      department: "DSP",
      cards: [
        { label: "Trading / Dispatch Pipeline", value: allQueue.length, key: "dispatch_queue" },
        { label: "Awaiting Packing Confirm", value: awaitingPacking.length, key: "awaiting_packing" },
        { label: "Cleared for Dispatch", value: readyNow.length, key: "ready_dispatch" },
        { label: "Total Dispatch Notes", value: (db.dispatchNotes || []).length, key: "dispatch_notes" },
      ],
      orders: allQueue.map((o) => ({
        ...mapOrderCard(o),
        dispatch_queue_group: actionIds.has(o.id) ? "ACTION_REQUIRED" : "UPCOMING",
      })),
      notifications,
    };
  }

  if (code === "SRV") {
    const activeAmcs = (db.amcs || []).filter((a) => a.status === "ACTIVE");
    const scheduledVisits = (db.amcServiceVisits || []).filter((v) => v.status !== "COMPLETED");
    const queue = activeOrders.filter((o) => classifyWorkflowType(o) === "AMC" && !["CLOSED", "CANCELLED"].includes(o.status));
    return {
      department: "SRV",
      cards: [
        { label: "Active AMC Contracts", value: activeAmcs.length, key: "active_amcs" },
        { label: "Scheduled PM Visits", value: scheduledVisits.length, key: "scheduled_visits" },
        { label: "AMC Orders", value: queue.length, key: "amc_orders" },
        { label: "Open Service Tickets", value: (db.serviceTickets || []).filter((t) => t.status !== "CLOSED").length, key: "tickets" },
      ],
      orders: queue.map(mapOrderCard),
      active_amcs: activeAmcs,
      scheduled_visits: scheduledVisits,
      notifications,
    };
  }

  if (code === "SAL") {
    const drafts = activeOrders.filter((o) => ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(o.status));
    const submitted = activeOrders.filter((o) => o.status === "SUBMITTED");
    return {
      department: "SAL",
      cards: [
        { label: "Draft / Returned Orders", value: drafts.length, key: "draft_returned" },
        { label: "Awaiting Confirmation", value: submitted.length, key: "submitted" },
        { label: "Trading Orders", value: activeOrders.filter((o) => classifyWorkflowType(o) === "TRADING").length, key: "trading_orders" },
        { label: "Mfg / AMC Orders", value: activeOrders.filter((o) => ["MANUFACTURING", "AMC"].includes(classifyWorkflowType(o))).length, key: "mfg_amc_orders" },
      ],
      orders: [...submitted, ...drafts].map(mapOrderCard),
      notifications,
    };
  }

  // Management / ITA / Executive cross-department bottleneck tracker
  const tradingOrders = activeOrders.filter((o) => classifyWorkflowType(o) === "TRADING");
  const mfgOrders = activeOrders.filter((o) => classifyWorkflowType(o) === "MANUFACTURING");
  const amcOrders = activeOrders.filter((o) => classifyWorkflowType(o) === "AMC");
  return {
    department: code,
    cards: [
      { label: "Total Active Orders", value: activeOrders.filter((o) => !["COMPLETED", "CLOSED", "CANCELLED"].includes(o.status)).length, key: "active_orders" },
      { label: "Trading Orders", value: tradingOrders.length, key: "trading_orders" },
      { label: "Manufacturing Orders", value: mfgOrders.length, key: "mfg_orders" },
      { label: "AMC Orders Active", value: amcOrders.filter((o) => o.status !== "COMPLETED").length, key: "amc_orders" },
    ],
    orders: activeOrders.slice(0, 25).map(mapOrderCard),
    notifications,
  };
}

module.exports = {
  DEFAULT_WORKFLOW_CONFIG,
  getWorkflowConfig,
  classifyWorkflowType,
  ensureOrderDept,
  notifyDepartmentOrUser,
  recordWorkflowTransition,
  findMatchingInventoryItem,
  sumActiveReservedForInventoryItem,
  syncInventoryReservedSnapshot,
  sumDispatchedForOrderItem,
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
  canOrderDispatchNow,
  transitionInvoiceWorkflow,
  processOrderDispatch,
  ensureAmcContractForOrder,
  generateAmcSchedule,
  assignAmcResources,
  recordAmcVisit,
  createAmcBillingMilestone,
  triggerAmcBillingToAccounts,
  closeAmcContract,
  approveOrderWorkflow,
  advanceManufacturingAfterDrawingApproval,
  returnOrderForCorrection,
  overrideOrderWorkflow,
  buildWorkflowTimeline,
  buildOrderWorkflowSummary,
  buildDepartmentDashboard,
};
