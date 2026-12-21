"use strict";

const { db, nextId, nextSeq, addAudit, scheduleSave, saveNow } = require("./store");
const { custById, userById, userBrief } = require("./security");
const {
  classifyWorkflowType,
  ensureOrderDept,
  notifyDepartmentOrUser,
  recordWorkflowTransition,
  findMatchingInventoryItem,
  sumActiveReservedForInventoryItem,
} = require("./workflowEngine");

function vendorById(id) {
  return (db.vendors || []).find((v) => Number(v.id) === Number(id)) || null;
}

function findLeadUser(deptCode) {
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

function getBomForOrderOrId(bomId, orderId) {
  if (bomId) {
    const byId = (db.boms || []).find((b) => !b.deleted_at && Number(b.id) === Number(bomId));
    if (byId) return byId;
  }
  if (orderId) {
    return (db.boms || []).find((b) => !b.deleted_at && Number(b.order_id) === Number(orderId)) || null;
  }
  return null;
}

function computeWorkOrderRawMaterialCheck(wo) {
  const bom = getBomForOrderOrId(wo.bom_id, wo.order_id);
  const bomItems = Array.isArray(wo.bom_items) && wo.bom_items.length > 0
    ? wo.bom_items
    : Array.isArray(bom?.items)
    ? bom.items
    : [];

  const plannedQty = Math.max(1, Number(wo.planned_qty || 1));
  const issues = (db.materialIssues || []).filter((m) => Number(m.work_order_id) === Number(wo.id));

  const lines = bomItems.map((bi, idx) => {
    const inv = findMatchingInventoryItem({
      inventory_item_id: bi.inventory_item_id || bi.item_id,
      item_code: bi.item_code || bi.part_no,
    });
    const qtyPerUnit = Number(bi.qty_per_unit ?? bi.quantity_per_unit ?? bi.quantity ?? bi.qty ?? 1);
    const reqQty = bi.total_required_qty != null ? Number(bi.total_required_qty) : Number((qtyPerUnit * plannedQty).toFixed(4));
    const physicalStock = inv ? Number(inv.current_stock || 0) : 0;
    const totalReserved = inv ? sumActiveReservedForInventoryItem(inv.id, wo.order_id) : 0;
    const availableStock = Math.max(0, Number((physicalStock - totalReserved).toFixed(4)));

    let issuedQty = 0;
    let returnedQty = 0;
    let scrappedQty = 0;
    for (const iss of issues) {
      for (const line of iss.items || []) {
        const sameInv = inv && line.inventory_item_id && Number(line.inventory_item_id) === Number(inv.id);
        const sameCode = (bi.item_code || inv?.item_code) && line.item_code && String(line.item_code).toLowerCase() === String(bi.item_code || inv?.item_code).toLowerCase();
        const sameDesc = String(line.description || "").trim().toLowerCase() === String(bi.description || bi.name || inv?.name || "").trim().toLowerCase();
        if (sameInv || sameCode || sameDesc) {
          const q = Number(line.qty ?? line.quantity ?? 0);
          if (iss.issue_type === "ISSUE") issuedQty += q;
          else if (iss.issue_type === "RETURN") returnedQty += q;
          else if (iss.issue_type === "SCRAP") scrappedQty += q;
        }
      }
    }
    const netIssued = Math.max(0, Number((issuedQty - returnedQty).toFixed(4)));
    const remainingToIssue = Math.max(0, Number((reqQty - (netIssued - scrappedQty)).toFixed(4)));
    const shortageQty = Math.max(0, Number((remainingToIssue - availableStock).toFixed(4)));

    return {
      line_no: idx + 1,
      inventory_item_id: inv ? inv.id : bi.inventory_item_id || bi.item_id || null,
      item_code: inv?.item_code || bi.item_code || bi.part_no || null,
      description: bi.description || bi.name || inv?.name || `Material #${idx + 1}`,
      unit: bi.unit || inv?.unit || "Nos",
      qty_per_unit: qtyPerUnit,
      required_qty: reqQty,
      physical_stock: physicalStock,
      available_stock: availableStock,
      issued_qty: Number(issuedQty.toFixed(4)),
      returned_qty: Number(returnedQty.toFixed(4)),
      scrapped_qty: Number(scrappedQty.toFixed(4)),
      net_issued_qty: netIssued,
      remaining_to_issue: remainingToIssue,
      shortage_qty: shortageQty,
      serial_tracked: Boolean(inv?.serial_tracked || bi.serial_tracked),
    };
  });

  const totalRequired = Number(lines.reduce((s, l) => s + l.required_qty, 0).toFixed(4));
  const totalShortage = Number(lines.reduce((s, l) => s + l.shortage_qty, 0).toFixed(4));
  const totalIssued = Number(lines.reduce((s, l) => s + l.issued_qty, 0).toFixed(4));
  const totalReturned = Number(lines.reduce((s, l) => s + l.returned_qty, 0).toFixed(4));
  const totalScrapped = Number(lines.reduce((s, l) => s + l.scrapped_qty, 0).toFixed(4));

  return {
    work_order_id: wo.id,
    work_order_no: wo.work_order_no,
    bom_id: bom?.id || wo.bom_id || null,
    bom_no: bom?.bom_no || wo.bom_no || null,
    lines,
    total_required: totalRequired,
    total_shortage: totalShortage,
    total_issued: totalIssued,
    total_returned: totalReturned,
    total_scrapped: totalScrapped,
    has_shortage: totalShortage > 0,
  };
}

function createManufacturingWorkOrder(order, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  const orderItem = payload.order_item_id
    ? (order.items || []).find((i) => Number(i.id) === Number(payload.order_item_id))
    : (order.items || [])[0] || null;

  const bom = getBomForOrderOrId(payload.bom_id, order.id);
  const plannedQty = Number(payload.planned_qty ?? orderItem?.qty ?? orderItem?.quantity ?? 1);
  if (!(plannedQty > 0)) {
    return { ok: false, status: 400, detail: "Planned production quantity must be greater than zero" };
  }

  let rawBomItems = [];
  if (Array.isArray(payload.bom_items) && payload.bom_items.length > 0) {
    rawBomItems = payload.bom_items;
  } else if (bom && Array.isArray(bom.items) && bom.items.length > 0) {
    rawBomItems = bom.items;
  }

  const fgInv = findMatchingInventoryItem({
    inventory_item_id: payload.inventory_item_id ?? orderItem?.inventory_item_id,
    item_code: payload.item_code ?? orderItem?.item_code,
  });

  const wo = {
    id: nextId(),
    work_order_no: payload.work_order_no || nextSeq("MFG_WO", order.financial_year),
    order_id: Number(order.id),
    order_no: order.order_no,
    bom_id: bom ? bom.id : payload.bom_id ? Number(payload.bom_id) : null,
    bom_no: bom ? bom.bom_no : payload.bom_no || null,
    order_item_id: orderItem ? orderItem.id : payload.order_item_id ? Number(payload.order_item_id) : null,
    inventory_item_id: fgInv ? fgInv.id : payload.inventory_item_id || orderItem?.inventory_item_id || null,
    item_code: fgInv?.item_code || payload.item_code || orderItem?.item_code || null,
    product_name: String(payload.product_name || orderItem?.description || order.project_name || "Manufactured Equipment").trim(),
    product_model: String(payload.product_model || bom?.panel_type || orderItem?.panel_type || "").trim(),
    unit: payload.unit || orderItem?.unit || fgInv?.unit || "Nos",
    planned_qty: plannedQty,
    produced_qty: 0,
    qa_approved_qty: 0,
    fg_transferred_qty: 0,
    scrapped_qty: 0,
    batch_count: 0,
    status: "PLANNED",
    workflow_stage: "MFG_RAW_MATERIAL_CHECK",
    target_date: payload.target_date || order.delivery_date || null,
    bom_items: rawBomItems.map((bi, idx) => ({
      line_no: idx + 1,
      inventory_item_id: bi.inventory_item_id || bi.item_id || null,
      item_code: bi.item_code || bi.part_no || null,
      description: bi.description || bi.name || `Material #${idx + 1}`,
      unit: bi.unit || "Nos",
      qty_per_unit: Number(bi.qty_per_unit ?? bi.quantity_per_unit ?? bi.quantity ?? bi.qty ?? 1),
      serial_tracked: Boolean(bi.serial_tracked),
    })),
    started_at: null,
    completed_at: null,
    created_by: ctx?.user?.id || null,
    remarks: payload.remarks || "",
    created_at: nowIso,
    updated_at: nowIso,
  };

  db.manufacturingWorkOrders = db.manufacturingWorkOrders || [];
  db.manufacturingWorkOrders.unshift(wo);

  const rmCheck = computeWorkOrderRawMaterialCheck(wo);
  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;
  order.status = order.status === "APPROVED" ? "IN_EXECUTION" : order.status;
  order.workflow_stage = "MFG_WORK_ORDER";
  order.current_department = "PRD";
  order.next_department = rmCheck.has_shortage ? "PUR" : "STR";
  order.current_responsible_user_id = findLeadUser("PRD");
  order.updated_at = nowIso;
  ensureOrderDept(order, "PRD");
  ensureOrderDept(order, "STR");
  ensureOrderDept(order, "QAC");

  recordWorkflowTransition(order, {
    action: "CREATE_MFG_WORK_ORDER",
    from_stage: fromStage,
    to_stage: "MFG_WORK_ORDER",
    from_department: fromDept || "STR",
    to_department: "PRD",
    actorUser: ctx?.user,
    remarks: `${wo.work_order_no} created for ${wo.planned_qty} ${wo.unit} of ${wo.product_name}`,
  });

  addAudit(ctx?.user, "production", "CREATE_MFG_WO", wo.work_order_no, order.order_no, null, { planned_qty: wo.planned_qty, bom_no: wo.bom_no }, wo.remarks, ctx?.ip);
  saveNow();
  return { ok: true, work_order: wo, raw_material_check: rmCheck, order };
}

function generateWorkOrderShortagePr(wo, ctx = {}, payload = {}) {
  const order = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id) && !o.deleted_at);
  if (!order) return { ok: false, status: 404, detail: "Linked Sales Order not found" };

  const rmCheck = computeWorkOrderRawMaterialCheck(wo);
  const nowIso = new Date().toISOString();
  const prItems = [];

  for (const line of rmCheck.lines) {
    if (line.shortage_qty <= 0) continue;
    const openPrQty = (db.purchaseRequisitions || [])
      .filter((pr) => Number(pr.order_id) === Number(order.id) && Number(pr.work_order_id || 0) === Number(wo.id) && !["CANCELLED", "CLOSED", "COMPLETED", "FULLY_RECEIVED"].includes(pr.status))
      .reduce((sum, pr) => {
        const matched = (pr.items || []).filter(
          (pi) =>
            (line.inventory_item_id && pi.inventory_item_id && Number(pi.inventory_item_id) === Number(line.inventory_item_id)) ||
            (line.item_code && pi.item_code && String(pi.item_code).toLowerCase() === String(line.item_code).toLowerCase()) ||
            String(pi.description || "").toLowerCase() === String(line.description || "").toLowerCase()
        );
        return sum + matched.reduce((s, m) => s + Math.max(0, Number(m.shortage_qty ?? m.qty ?? 0) - Number(m.received_qty || 0)), 0);
      }, 0);

    const netShortage = Math.max(0, Number((line.shortage_qty - openPrQty).toFixed(4)));
    if (netShortage <= 0) continue;

    prItems.push({
      id: nextId(),
      order_id: Number(order.id),
      work_order_id: Number(wo.id),
      inventory_item_id: line.inventory_item_id,
      item_code: line.item_code,
      description: line.description,
      required_qty: line.required_qty,
      available_stock: line.available_stock,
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
      detail: rmCheck.has_shortage
        ? "Active Purchase Requisitions already cover raw material shortages for this Work Order."
        : "No raw material shortage detected for this Work Order.",
    };
  }

  const pr = {
    id: nextId(),
    pr_no: nextSeq("PR", order.financial_year),
    pr_date: nowIso.slice(0, 10),
    title: `Mfg Shortage Indent — ${wo.work_order_no} (${order.order_no})`,
    order_id: Number(order.id),
    order_no: order.order_no,
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    project_name: order.project_name || null,
    requested_by: ctx?.user?.id || null,
    department_code: "STR",
    workflow_stage: "INDENT_RECEIVED",
    status: "APPROVED",
    priority: payload.priority || order.priority || "NORMAL",
    needed_by: wo.target_date || order.delivery_date || null,
    total_shortage: Number(prItems.reduce((s, i) => s + Number(i.shortage_qty || 0), 0).toFixed(4)),
    remarks: payload.remarks || `Raw material shortage indent for Work Order ${wo.work_order_no} / SO ${order.order_no}`,
    items: prItems,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.purchaseRequisitions = db.purchaseRequisitions || [];
  db.purchaseRequisitions.unshift(pr);

  const fromStage = order.workflow_stage;
  const fromDept = order.current_department;
  order.workflow_stage = "MFG_SHORTAGE_PROCUREMENT";
  order.current_department = "PUR";
  order.next_department = "STR";
  order.current_responsible_user_id = findLeadUser("PUR");
  order.updated_at = nowIso;
  wo.workflow_stage = "MFG_SHORTAGE_PROCUREMENT";
  wo.updated_at = nowIso;
  ensureOrderDept(order, "PUR");

  recordWorkflowTransition(order, {
    action: "GENERATE_MFG_SHORTAGE_PR",
    from_stage: fromStage,
    to_stage: "MFG_SHORTAGE_PROCUREMENT",
    from_department: fromDept || "STR",
    to_department: "PUR",
    actorUser: ctx?.user,
    remarks: `${pr.pr_no} linked to ${order.order_no} and ${wo.work_order_no}`,
  });

  notifyDepartmentOrUser({
    title: `Mfg Shortage PR ${pr.pr_no} (${wo.work_order_no})`,
    body: `Purchase Requisition ${pr.pr_no} raised for ${prItems.length} raw material line(s) on ${order.order_no}.`,
    module: "purchase_requisitions",
    event: "MFG_PR_CREATED",
    target_department: "PUR",
    target_user_id: order.current_responsible_user_id,
    order_id: order.id,
    link_path: "/po-tracking",
    actor: ctx?.user,
  });

  addAudit(ctx?.user, "purchase_requisitions", "CREATE_MFG_SHORTAGE", pr.pr_no, order.order_no, null, { work_order_no: wo.work_order_no, lines: prItems.length }, pr.remarks, ctx?.ip);
  saveNow();
  return { ok: true, pr, raw_material_check: computeWorkOrderRawMaterialCheck(wo) };
}

function issueRawMaterialsToWorkOrder(wo, payload = {}, ctx = {}) {
  const itemsIn = Array.isArray(payload.items) ? payload.items : [];
  if (itemsIn.length === 0) {
    return { ok: false, status: 400, detail: "At least one raw material line is required for issue" };
  }

  const nowIso = new Date().toISOString();
  const issueLines = [];
  for (const row of itemsIn) {
    const qty = Number(row.qty ?? row.quantity ?? 0);
    if (!(qty > 0)) continue;
    const inv = findMatchingInventoryItem({
      inventory_item_id: row.inventory_item_id ?? row.item_id,
      item_code: row.item_code,
    });
    if (inv) {
      const physical = Number(inv.current_stock || 0);
      if (physical + 1e-6 < qty) {
        return {
          ok: false,
          status: 400,
          detail: `Insufficient stock for ${inv.item_code} (${inv.name}): available ${physical}, requested ${qty}`,
        };
      }
    }

    let matSer = null;
    if (row.material_serial_id || row.material_serial_number) {
      matSer = (db.materialSerials || []).find(
        (m) =>
          (row.material_serial_id && Number(m.id) === Number(row.material_serial_id)) ||
          (row.material_serial_number && String(m.material_serial_number || "").toLowerCase() === String(row.material_serial_number).trim().toLowerCase())
      );
      if (matSer && matSer.tracking_type === "SERIAL" && Number(matSer.available_qty || 0) < qty - 1e-6) {
        return {
          ok: false,
          status: 400,
          detail: `Material serial ${matSer.material_serial_number} does not have ${qty} available quantity`,
        };
      }
    }

    issueLines.push({
      id: nextId(),
      inventory_item_id: inv ? inv.id : row.inventory_item_id || null,
      item_code: inv?.item_code || row.item_code || null,
      description: row.description || inv?.name || matSer?.material_description || "Raw Material",
      unit: row.unit || inv?.unit || "Nos",
      qty,
      material_serial_id: matSer?.id || row.material_serial_id || null,
      material_serial_number: matSer?.material_serial_number || row.material_serial_number || null,
      batch_number: matSer?.batch_number || row.batch_number || null,
      invRef: inv,
    });
  }

  if (issueLines.length === 0) {
    return { ok: false, status: 400, detail: "Enter at least one positive issue quantity" };
  }

  const issueNo = nextSeq("MATERIAL_ISSUE", null);
  for (const ln of issueLines) {
    if (ln.invRef) {
      ln.invRef.current_stock = Math.max(0, Number((Number(ln.invRef.current_stock || 0) - ln.qty).toFixed(4)));
      db.stockMovements.unshift({
        id: nextId(),
        created_at: nowIso,
        item_id: ln.invRef.id,
        item_code: ln.invRef.item_code,
        type: "MFG_RM_ISSUE",
        qty_change: -ln.qty,
        balance_after: ln.invRef.current_stock,
        ref_no: issueNo,
        order_id: wo.order_id,
        work_order_id: wo.id,
        by_user_id: ctx?.user?.id || null,
        remarks: `Issued to ${wo.work_order_no}`,
      });
    }
    delete ln.invRef;
  }

  const rec = {
    id: nextId(),
    issue_no: issueNo,
    issue_type: "ISSUE",
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    order_id: Number(wo.order_id),
    order_no: wo.order_no,
    batch_id: payload.batch_id ? Number(payload.batch_id) : null,
    issued_by: ctx?.user?.id || null,
    issued_by_name: ctx?.user?.full_name || "Store",
    reason: payload.reason || "PRODUCTION_ISSUE",
    remarks: payload.remarks || "",
    status: "POSTED",
    items: issueLines,
    created_at: nowIso,
  };
  db.materialIssues = db.materialIssues || [];
  db.materialIssues.unshift(rec);

  if (wo.status === "PLANNED") wo.status = "IN_PROGRESS";
  wo.started_at = wo.started_at || nowIso;
  wo.workflow_stage = "MFG_PRODUCTION_EXECUTION";
  wo.updated_at = nowIso;

  const ord = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id) && !o.deleted_at);
  if (ord) {
    const fromStage = ord.workflow_stage;
    ord.status = ord.status === "APPROVED" ? "IN_EXECUTION" : ord.status;
    ord.workflow_stage = "MFG_RAW_MATERIAL_ISSUE";
    ord.current_department = "PRD";
    ord.next_department = "QAC";
    ord.updated_at = nowIso;
    recordWorkflowTransition(ord, {
      action: "MFG_RAW_MATERIAL_ISSUE",
      from_stage: fromStage,
      to_stage: "MFG_RAW_MATERIAL_ISSUE",
      from_department: "STR",
      to_department: "PRD",
      actorUser: ctx?.user,
      remarks: `${issueNo}: ${issueLines.length} material line(s) issued to ${wo.work_order_no}`,
    });
  }

  addAudit(ctx?.user, "inventory", "MFG_RM_ISSUE", issueNo, wo.order_no, null, { work_order_no: wo.work_order_no, lines: issueLines.length }, rec.remarks, ctx?.ip);
  saveNow();
  return { ok: true, material_issue: rec, raw_material_check: computeWorkOrderRawMaterialCheck(wo) };
}

function getNetIssuedForMaterial(woId, line) {
  let issued = 0;
  let returned = 0;
  let scrapped = 0;
  for (const m of db.materialIssues || []) {
    if (Number(m.work_order_id) !== Number(woId)) continue;
    for (const it of m.items || []) {
      const sameInv = line.inventory_item_id && it.inventory_item_id && Number(it.inventory_item_id) === Number(line.inventory_item_id);
      const sameCode = line.item_code && it.item_code && String(it.item_code).toLowerCase() === String(line.item_code).toLowerCase();
      const sameDesc = line.description && it.description && String(it.description).toLowerCase() === String(line.description).toLowerCase();
      if (sameInv || sameCode || sameDesc) {
        const q = Number(it.qty ?? it.quantity ?? 0);
        if (m.issue_type === "ISSUE") issued += q;
        else if (m.issue_type === "RETURN") returned += q;
        else if (m.issue_type === "SCRAP") scrapped += q;
      }
    }
  }
  return {
    issued: Number(issued.toFixed(4)),
    returned: Number(returned.toFixed(4)),
    scrapped: Number(scrapped.toFixed(4)),
    returnable: Math.max(0, Number((issued - returned - scrapped).toFixed(4))),
  };
}

function returnUnusedRawMaterials(wo, payload = {}, ctx = {}) {
  const itemsIn = Array.isArray(payload.items) ? payload.items : [];
  if (itemsIn.length === 0) return { ok: false, status: 400, detail: "At least one return line is required" };

  const nowIso = new Date().toISOString();
  const returnLines = [];
  for (const row of itemsIn) {
    const qty = Number(row.qty ?? row.quantity ?? 0);
    if (!(qty > 0)) continue;
    const inv = findMatchingInventoryItem({
      inventory_item_id: row.inventory_item_id ?? row.item_id,
      item_code: row.item_code,
    });
    const balance = getNetIssuedForMaterial(wo.id, {
      inventory_item_id: inv ? inv.id : row.inventory_item_id,
      item_code: inv?.item_code || row.item_code,
      description: row.description || inv?.name,
    });
    if (qty > balance.returnable + 1e-6) {
      return {
        ok: false,
        status: 400,
        detail: `Cannot return ${qty} of ${row.description || inv?.name || row.item_code}: only ${balance.returnable} net issued unused material available`,
      };
    }
    returnLines.push({
      id: nextId(),
      inventory_item_id: inv ? inv.id : row.inventory_item_id || null,
      item_code: inv?.item_code || row.item_code || null,
      description: row.description || inv?.name || "Raw Material",
      unit: row.unit || inv?.unit || "Nos",
      qty,
      invRef: inv,
    });
  }
  if (returnLines.length === 0) return { ok: false, status: 400, detail: "Enter positive quantities to return" };

  const returnNo = nextSeq("MATERIAL_RETURN", null);
  for (const ln of returnLines) {
    if (ln.invRef) {
      ln.invRef.current_stock = Number((Number(ln.invRef.current_stock || 0) + ln.qty).toFixed(4));
      db.stockMovements.unshift({
        id: nextId(),
        created_at: nowIso,
        item_id: ln.invRef.id,
        item_code: ln.invRef.item_code,
        type: "MFG_RM_RETURN",
        qty_change: +ln.qty,
        balance_after: ln.invRef.current_stock,
        ref_no: returnNo,
        order_id: wo.order_id,
        work_order_id: wo.id,
        by_user_id: ctx?.user?.id || null,
        remarks: `Unused material returned from ${wo.work_order_no}`,
      });
    }
    delete ln.invRef;
  }

  const rec = {
    id: nextId(),
    issue_no: returnNo,
    issue_type: "RETURN",
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    order_id: Number(wo.order_id),
    order_no: wo.order_no,
    batch_id: payload.batch_id ? Number(payload.batch_id) : null,
    issued_by: ctx?.user?.id || null,
    issued_by_name: ctx?.user?.full_name || "Production",
    reason: payload.reason || "UNUSED_RETURN",
    remarks: payload.remarks || "Unused raw material returned to Store",
    status: "POSTED",
    items: returnLines,
    created_at: nowIso,
  };
  db.materialIssues = db.materialIssues || [];
  db.materialIssues.unshift(rec);

  addAudit(ctx?.user, "inventory", "MFG_RM_RETURN", returnNo, wo.order_no, null, { work_order_no: wo.work_order_no, lines: returnLines.length }, rec.remarks, ctx?.ip);
  saveNow();
  return { ok: true, material_return: rec, raw_material_check: computeWorkOrderRawMaterialCheck(wo) };
}

function recordScrapOrRejection(wo, payload = {}, ctx = {}) {
  const itemsIn = Array.isArray(payload.items) ? payload.items : [];
  if (itemsIn.length === 0) return { ok: false, status: 400, detail: "At least one scrapped/rejected material line is required" };

  const nowIso = new Date().toISOString();
  const scrapLines = [];
  let totalScrap = 0;

  for (const row of itemsIn) {
    const qty = Number(row.qty ?? row.quantity ?? 0);
    if (!(qty > 0)) continue;
    const inv = findMatchingInventoryItem({
      inventory_item_id: row.inventory_item_id ?? row.item_id,
      item_code: row.item_code,
    });
    if (inv || row.item_code || row.description) {
      const balance = getNetIssuedForMaterial(wo.id, {
        inventory_item_id: inv ? inv.id : row.inventory_item_id,
        item_code: inv?.item_code || row.item_code,
        description: row.description || inv?.name,
      });
      if (balance.issued > 0 && qty > balance.returnable + 1e-6) {
        return {
          ok: false,
          status: 400,
          detail: `Scrap qty (${qty}) for ${row.description || inv?.name || row.item_code} exceeds unconsumed issued qty (${balance.returnable})`,
        };
      }
    }
    totalScrap += qty;
    scrapLines.push({
      id: nextId(),
      inventory_item_id: inv ? inv.id : row.inventory_item_id || null,
      item_code: inv?.item_code || row.item_code || null,
      description: row.description || inv?.name || "Scrapped Material",
      unit: row.unit || inv?.unit || "Nos",
      qty,
      disposition: String(row.disposition || payload.disposition || "SCRAP").toUpperCase(),
      defect_reason: row.defect_reason || payload.reason || "Rejected / Damaged during manufacturing",
    });
  }
  if (scrapLines.length === 0) return { ok: false, status: 400, detail: "Enter positive scrap/rejection quantity" };

  const scrapNo = nextSeq("MAT_SCRAP", null);
  const rec = {
    id: nextId(),
    issue_no: scrapNo,
    issue_type: "SCRAP",
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    order_id: Number(wo.order_id),
    order_no: wo.order_no,
    batch_id: payload.batch_id ? Number(payload.batch_id) : null,
    issued_by: ctx?.user?.id || null,
    issued_by_name: ctx?.user?.full_name || "Production",
    reason: payload.reason || "MANUFACTURING_SCRAP",
    remarks: payload.remarks || "Scrapped material logged (excluded from usable stock)",
    status: "SCRAPPED",
    items: scrapLines,
    created_at: nowIso,
  };
  db.materialIssues = db.materialIssues || [];
  db.materialIssues.unshift(rec);

  wo.scrapped_qty = Number((Number(wo.scrapped_qty || 0) + totalScrap).toFixed(4));
  wo.updated_at = nowIso;
  if (payload.batch_id) {
    const batch = (db.productionBatches || []).find((b) => Number(b.id) === Number(payload.batch_id));
    if (batch) {
      batch.scrapped_qty = Number((Number(batch.scrapped_qty || 0) + totalScrap).toFixed(4));
      batch.updated_at = nowIso;
    }
  }

  // Note: Scrapped items NEVER return to usable current_stock
  addAudit(ctx?.user, "production", "MFG_SCRAP_LOGGED", scrapNo, wo.order_no, null, { work_order_no: wo.work_order_no, qty: totalScrap }, rec.remarks, ctx?.ip);
  saveNow();
  return { ok: true, scrap_log: rec, raw_material_check: computeWorkOrderRawMaterialCheck(wo) };
}

function recordProductionBatch(wo, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  const completedQty = Number(payload.completed_qty ?? payload.qty ?? 0);
  const plannedQty = Number(payload.planned_qty ?? completedQty ?? 0);
  if (!(completedQty > 0)) {
    return { ok: false, status: 400, detail: "Completed batch production quantity must be greater than zero" };
  }

  const remainingAllowed = Math.max(0, Number((Number(wo.planned_qty || 0) - Number(wo.produced_qty || 0)).toFixed(4)));
  if (completedQty > remainingAllowed + 1e-6) {
    return {
      ok: false,
      status: 400,
      detail: `Batch completed qty (${completedQty}) exceeds remaining planned Work Order qty (${remainingAllowed})`,
    };
  }

  const batch = {
    id: nextId(),
    batch_no: payload.batch_no || nextSeq("BATCH", null),
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    order_id: Number(wo.order_id),
    order_no: wo.order_no,
    planned_qty: plannedQty,
    completed_qty: completedQty,
    accepted_qty: 0,
    rejected_qty: Number(payload.rejected_qty || 0),
    scrapped_qty: Number(payload.scrapped_qty || 0),
    fg_transferred_qty: 0,
    status: completedQty > 0 ? "COMPLETED" : "IN_PROGRESS",
    qa_status: "PENDING",
    fg_transferred: false,
    operator_name: payload.operator_name || ctx?.user?.full_name || "",
    started_at: payload.started_at || wo.started_at || nowIso,
    completed_at: payload.completed_at || nowIso,
    remarks: payload.remarks || "",
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.productionBatches = db.productionBatches || [];
  db.productionBatches.unshift(batch);

  wo.produced_qty = Number((Number(wo.produced_qty || 0) + completedQty).toFixed(4));
  wo.batch_count = (db.productionBatches || []).filter((b) => Number(b.work_order_id) === Number(wo.id)).length;
  wo.status = wo.produced_qty >= Number(wo.planned_qty || 0) ? "PRODUCED_AWAITING_QA" : "IN_PROGRESS";
  wo.workflow_stage = "MFG_QUALITY_INSPECTION";
  wo.started_at = wo.started_at || nowIso;
  wo.updated_at = nowIso;

  const ord = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id) && !o.deleted_at);
  if (ord) {
    const fromStage = ord.workflow_stage;
    ord.status = "IN_EXECUTION";
    ord.workflow_stage = "MFG_QUALITY_INSPECTION";
    ord.current_department = "QAC";
    ord.next_department = "STR";
    ord.current_responsible_user_id = findLeadUser("QAC");
    ord.updated_at = nowIso;
    ensureOrderDept(ord, "QAC");

    recordWorkflowTransition(ord, {
      action: "MFG_BATCH_COMPLETED",
      from_stage: fromStage,
      to_stage: "MFG_QUALITY_INSPECTION",
      from_department: "PRD",
      to_department: "QAC",
      actorUser: ctx?.user,
      remarks: `Batch ${batch.batch_no} completed ${completedQty} unit(s) -> QA Inspection`,
    });
    notifyDepartmentOrUser({
      title: `QA Inspection Required: ${batch.batch_no} (${wo.work_order_no})`,
      body: `Production batch ${batch.batch_no} completed ${completedQty} ${wo.unit} of ${wo.product_name} on SO ${ord.order_no}.`,
      module: "qa_fat",
      event: "MFG_BATCH_READY_QA",
      target_department: "QAC",
      target_user_id: ord.current_responsible_user_id,
      order_id: ord.id,
      link_path: "/manufacturing",
      actor: ctx?.user,
    });
  }

  addAudit(ctx?.user, "production", "MFG_BATCH_COMPLETE", batch.batch_no, wo.order_no, null, { completed_qty: completedQty, work_order_no: wo.work_order_no }, batch.remarks, ctx?.ip);
  saveNow();
  return { ok: true, batch, work_order: wo };
}

function recordQualityInspection(wo, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  const batch = payload.batch_id
    ? (db.productionBatches || []).find((b) => Number(b.id) === Number(payload.batch_id) && Number(b.work_order_id) === Number(wo.id))
    : null;
  if (payload.batch_id && !batch) {
    return { ok: false, status: 404, detail: "Production batch not found for this Work Order" };
  }

  const inspectedQty = Number(payload.inspected_qty ?? batch?.completed_qty ?? wo.produced_qty ?? 0);
  const passedQty = Number(payload.passed_qty ?? 0);
  const rejectedQty = Number(payload.rejected_qty ?? 0);
  const reworkQty = Number(payload.rework_qty ?? 0);

  if (inspectedQty <= 0) {
    return { ok: false, status: 400, detail: "Inspected quantity must be greater than zero" };
  }
  if (passedQty < 0 || rejectedQty < 0 || reworkQty < 0) {
    return { ok: false, status: 400, detail: "Inspection quantities cannot be negative" };
  }
  if (passedQty + rejectedQty + reworkQty > inspectedQty + 1e-6) {
    return { ok: false, status: 400, detail: "Passed + Rejected + Rework quantities cannot exceed Inspected quantity" };
  }
  if (batch && passedQty + Number(batch.accepted_qty || 0) > Number(batch.completed_qty || 0) + 1e-6) {
    return {
      ok: false,
      status: 400,
      detail: `Cumulative passed quantity cannot exceed batch completed quantity (${batch.completed_qty})`,
    };
  }

  const approvedFlag = payload.approve !== false && passedQty > 0 && String(payload.status || "APPROVED").toUpperCase() !== "REJECTED";
  const result = passedQty === 0 ? "FAIL" : rejectedQty > 0 || reworkQty > 0 ? "PARTIAL_PASS" : "PASS";
  const status = approvedFlag ? "APPROVED" : "REJECTED";

  const qc = {
    id: nextId(),
    inspection_no: nextSeq("QC_INSP", null),
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    batch_id: batch ? batch.id : null,
    batch_no: batch ? batch.batch_no : null,
    order_id: Number(wo.order_id),
    order_no: wo.order_no,
    inspected_qty: inspectedQty,
    passed_qty: passedQty,
    rejected_qty: rejectedQty,
    rework_qty: reworkQty,
    result,
    status,
    checklist: Array.isArray(payload.checklist) ? payload.checklist : [],
    inspector_id: ctx?.user?.id || null,
    inspector_name: ctx?.user?.full_name || "QA Inspector",
    inspected_at: payload.inspected_at || nowIso.slice(0, 10),
    approved_by: approvedFlag ? (ctx?.user?.id || null) : null,
    approved_at: approvedFlag ? nowIso : null,
    remarks: payload.remarks || "",
    created_at: nowIso,
  };
  db.qualityInspections = db.qualityInspections || [];
  db.qualityInspections.unshift(qc);

  if (batch) {
    batch.accepted_qty = Number((Number(batch.accepted_qty || 0) + (approvedFlag ? passedQty : 0)).toFixed(4));
    batch.rejected_qty = Number((Number(batch.rejected_qty || 0) + rejectedQty).toFixed(4));
    batch.qa_status = approvedFlag ? "APPROVED" : "REJECTED";
    batch.updated_at = nowIso;
  }

  if (approvedFlag) {
    wo.qa_approved_qty = Number((Number(wo.qa_approved_qty || 0) + passedQty).toFixed(4));
    wo.workflow_stage = "MFG_FINISHED_GOODS_RECEIPT";
  } else {
    wo.workflow_stage = "MFG_QA_REJECTED";
  }
  wo.updated_at = nowIso;

  const ord = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id) && !o.deleted_at);
  if (ord) {
    const fromStage = ord.workflow_stage;
    if (approvedFlag) {
      ord.workflow_stage = "MFG_FINISHED_GOODS_RECEIPT";
      ord.current_department = "STR";
      ord.next_department = "ACC";
      ord.current_responsible_user_id = findLeadUser("STR");
    }
    ord.updated_at = nowIso;
    recordWorkflowTransition(ord, {
      action: approvedFlag ? "MFG_QA_APPROVED" : "MFG_QA_REJECTED",
      from_stage: fromStage,
      to_stage: ord.workflow_stage,
      from_department: "QAC",
      to_department: ord.current_department,
      actorUser: ctx?.user,
      remarks: `${qc.inspection_no} (${result}): Passed ${passedQty}, Rejected ${rejectedQty}`,
    });
  }

  addAudit(ctx?.user, "qa_fat", "MFG_QA_INSPECTION", qc.inspection_no, wo.order_no, null, { result, status, passedQty, rejectedQty }, qc.remarks, ctx?.ip);
  saveNow();
  return { ok: true, quality_inspection: qc, batch, work_order: wo };
}

function mintProductSerials({
  workOrder = null,
  batch = null,
  fgr = null,
  order = null,
  serialNumbers = [],
  count = 0,
  prefix = null,
  productName = null,
  productModel = null,
  inventoryItemId = null,
  itemCode = null,
  status = "PRODUCED",
  remarks = "",
} = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  db.productSerials = db.productSerials || [];
  const ord = order || (workOrder?.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(workOrder.order_id)) : null);

  let requested = Array.isArray(serialNumbers)
    ? serialNumbers.map((s) => String(s || "").trim()).filter(Boolean)
    : [];

  if (requested.length === 0 && Number(count) > 0) {
    const n = Math.min(500, Math.max(1, Math.floor(Number(count))));
    for (let i = 0; i < n; i += 1) {
      if (prefix) {
        let candidate = `${prefix}-${String(db.productSerials.length + i + 1).padStart(4, "0")}`;
        while (db.productSerials.some((ps) => String(ps.serial_no).toLowerCase() === candidate.toLowerCase())) {
          candidate = `${prefix}-${nextId()}`;
        }
        requested.push(candidate);
      } else {
        requested.push(nextSeq("FG_SERIAL", ord?.financial_year));
      }
    }
  }

  if (requested.length === 0) {
    return { ok: false, status: 400, detail: "Provide serial_numbers array or positive count to generate finished product serials" };
  }

  // Enforce strict uniqueness across request and existing Product Serials
  const seen = new Set();
  for (const sn of requested) {
    const lower = sn.toLowerCase();
    if (seen.has(lower)) {
      return { ok: false, status: 400, detail: `Duplicate finished product serial number in request: ${sn}` };
    }
    seen.add(lower);
    const dup = db.productSerials.find((ps) => String(ps.serial_no || "").trim().toLowerCase() === lower);
    if (dup) {
      return {
        ok: false,
        status: 400,
        detail: `Duplicate finished product serial number rejected: '${sn}' is already registered (${dup.work_order_no || dup.order_no || "Registry"})`,
      };
    }
  }

  const created = [];
  for (const sn of requested) {
    const rec = {
      id: nextId(),
      serial_no: sn,
      inventory_item_id: inventoryItemId || workOrder?.inventory_item_id || null,
      item_code: itemCode || workOrder?.item_code || null,
      product_name: productName || workOrder?.product_name || "Finished Product",
      product_model: productModel || workOrder?.product_model || "",
      work_order_id: workOrder ? Number(workOrder.id) : null,
      work_order_no: workOrder?.work_order_no || null,
      batch_id: batch ? Number(batch.id) : null,
      batch_no: batch?.batch_no || null,
      fgr_id: fgr ? Number(fgr.id) : null,
      fgr_no: fgr?.fgr_no || null,
      order_id: ord ? Number(ord.id) : null,
      order_no: ord?.order_no || null,
      customer_id: ord?.customer_id || null,
      status,
      dispatch_id: null,
      dn_no: null,
      invoice_id: null,
      invoice_no: null,
      warranty_cert_id: null,
      remarks: remarks || "",
      created_by: ctx?.user?.id || null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.productSerials.unshift(rec);
    created.push(rec);
  }

  addAudit(ctx?.user, "inventory", "MINT_FG_SERIALS", created[0]?.serial_no, ord?.order_no || null, null, { count: created.length, work_order_no: workOrder?.work_order_no }, remarks, ctx?.ip);
  saveNow();
  return { ok: true, serials: created };
}

function transferBatchToFinishedGoods(wo, payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  const batch = payload.batch_id
    ? (db.productionBatches || []).find((b) => Number(b.id) === Number(payload.batch_id) && Number(b.work_order_id) === Number(wo.id))
    : null;
  if (payload.batch_id && !batch) {
    return { ok: false, status: 404, detail: "Production batch not found for this Work Order" };
  }

  let qc = payload.quality_inspection_id
    ? (db.qualityInspections || []).find((q) => Number(q.id) === Number(payload.quality_inspection_id) && Number(q.work_order_id) === Number(wo.id))
    : (db.qualityInspections || []).find(
        (q) =>
          Number(q.work_order_id) === Number(wo.id) &&
          (!batch || Number(q.batch_id) === Number(batch.id)) &&
          q.status === "APPROVED" &&
          Number(q.passed_qty || 0) > 0
      );

  // CRITICAL GATE: Block any unapproved or rejected production from entering FG inventory
  if (!qc || qc.status !== "APPROVED" || Number(qc.passed_qty || 0) <= 0) {
    return {
      ok: false,
      status: 400,
      detail: "Quality inspection approval is required before transferring finished goods into inventory. Unapproved production cannot enter Finished Goods Inventory.",
    };
  }
  if (batch && batch.qa_status !== "APPROVED") {
    return {
      ok: false,
      status: 400,
      detail: `Batch ${batch.batch_no} has QA status '${batch.qa_status}' and cannot enter Finished Goods Inventory until approved.`,
    };
  }

  const alreadyTransferredForWo = Number(wo.fg_transferred_qty || 0);
  const maxEligibleWo = Math.max(0, Number((Number(wo.qa_approved_qty || 0) - alreadyTransferredForWo).toFixed(4)));
  const maxEligibleBatch = batch
    ? Math.max(0, Number((Number(batch.accepted_qty || 0) - Number(batch.fg_transferred_qty || 0)).toFixed(4)))
    : maxEligibleWo;

  const qty = Number(payload.accepted_qty ?? payload.qty ?? (batch ? maxEligibleBatch : maxEligibleWo));
  if (!(qty > 0)) {
    return { ok: false, status: 400, detail: "No pending QA-approved finished goods quantity left to transfer" };
  }
  if (qty > maxEligibleBatch + 1e-6 || qty > maxEligibleWo + 1e-6) {
    return {
      ok: false,
      status: 400,
      detail: `FG Receipt quantity (${qty}) exceeds QA-approved pending quantity (${Math.min(maxEligibleBatch, maxEligibleWo)})`,
    };
  }

  // Resolve or auto-create Finished Goods Inventory item
  let fgInv = findMatchingInventoryItem({
    inventory_item_id: payload.inventory_item_id ?? wo.inventory_item_id,
    item_code: payload.item_code ?? wo.item_code,
  });
  if (!fgInv) {
    fgInv = {
      id: nextId(),
      item_code: wo.item_code || nextSeq("ITEM", null),
      part_no: wo.product_model || wo.item_code || `FG-${wo.id}`,
      name: wo.product_name,
      category: "Finished Goods",
      make: "Ability Automation",
      unit: wo.unit || "Nos",
      hsn_code: "853710",
      standard_cost: 0,
      current_stock: 0,
      reorder_level: 0,
      serial_tracked: true,
      is_active: true,
    };
    db.inventoryItems.unshift(fgInv);
    wo.inventory_item_id = fgInv.id;
    wo.item_code = fgInv.item_code;
  }

  const fgrNo = nextSeq("FG_RECEIPT", null);
  const fgr = {
    id: nextId(),
    fgr_no: fgrNo,
    work_order_id: Number(wo.id),
    work_order_no: wo.work_order_no,
    batch_id: batch ? batch.id : null,
    batch_no: batch ? batch.batch_no : null,
    quality_inspection_id: qc.id,
    inspection_no: qc.inspection_no,
    order_id: Number(wo.order_id),
    order_no: wo.order_no,
    inventory_item_id: fgInv.id,
    item_code: fgInv.item_code,
    product_name: wo.product_name,
    accepted_qty: qty,
    serial_numbers: [],
    posted_to_inventory: true,
    received_by: ctx?.user?.id || null,
    received_by_name: ctx?.user?.full_name || "Store",
    receipt_date: payload.receipt_date || nowIso.slice(0, 10),
    remarks: payload.remarks || "",
    created_at: nowIso,
  };

  // Handle serial numbers: either link existing PRODUCED/QA_PASSED serials OR mint unique serials for integer qty
  const ord = (db.orders || []).find((o) => Number(o.id) === Number(wo.order_id) && !o.deleted_at);
  let fgSerials = [];
  if (Array.isArray(payload.serial_numbers) && payload.serial_numbers.length > 0) {
    // Check if any already exist in PRODUCED/QA_PASSED status on this WO
    const existingToPromote = [];
    const toMint = [];
    for (const rawSn of payload.serial_numbers) {
      const clean = String(rawSn || "").trim();
      if (!clean) continue;
      const existing = (db.productSerials || []).find((ps) => String(ps.serial_no || "").toLowerCase() === clean.toLowerCase());
      if (existing) {
        if (Number(existing.work_order_id) !== Number(wo.id)) {
          return { ok: false, status: 400, detail: `Serial number '${clean}' belongs to another Work Order (${existing.work_order_no || existing.id})` };
        }
        existingToPromote.push(existing);
      } else {
        toMint.push(clean);
      }
    }
    if (toMint.length > 0) {
      const minted = mintProductSerials(
        {
          workOrder: wo,
          batch,
          fgr,
          order: ord,
          serialNumbers: toMint,
          inventoryItemId: fgInv.id,
          itemCode: fgInv.item_code,
          status: "IN_FG_STOCK",
        },
        ctx
      );
      if (!minted.ok) return minted;
      fgSerials.push(...minted.serials);
    }
    for (const ex of existingToPromote) {
      ex.status = "IN_FG_STOCK";
      ex.fgr_id = fgr.id;
      ex.fgr_no = fgr.fgr_no;
      ex.inventory_item_id = fgInv.id;
      ex.item_code = fgInv.item_code;
      ex.updated_at = nowIso;
      fgSerials.push(ex);
    }
  } else if (payload.auto_generate_serials !== false && Math.floor(qty) >= 1) {
    const existingProduced = (db.productSerials || []).filter(
      (ps) => Number(ps.work_order_id) === Number(wo.id) && (!batch || Number(ps.batch_id) === Number(batch.id)) && ["PRODUCED", "QA_PASSED"].includes(ps.status)
    );
    const takeExisting = existingProduced.slice(0, Math.floor(qty));
    for (const ex of takeExisting) {
      ex.status = "IN_FG_STOCK";
      ex.fgr_id = fgr.id;
      ex.fgr_no = fgr.fgr_no;
      ex.inventory_item_id = fgInv.id;
      ex.item_code = fgInv.item_code;
      ex.updated_at = nowIso;
      fgSerials.push(ex);
    }
    const needMint = Math.floor(qty) - takeExisting.length;
    if (needMint > 0) {
      const minted = mintProductSerials(
        {
          workOrder: wo,
          batch,
          fgr,
          order: ord,
          count: needMint,
          inventoryItemId: fgInv.id,
          itemCode: fgInv.item_code,
          status: "IN_FG_STOCK",
        },
        ctx
      );
      if (!minted.ok) return minted;
      fgSerials.push(...minted.serials);
    }
  }

  fgr.serial_numbers = fgSerials.map((s) => s.serial_no);
  db.finishedGoodsReceipts = db.finishedGoodsReceipts || [];
  db.finishedGoodsReceipts.unshift(fgr);

  // Increment Finished Goods stock strictly once
  fgInv.current_stock = Number((Number(fgInv.current_stock || 0) + qty).toFixed(4));
  db.stockMovements.unshift({
    id: nextId(),
    created_at: nowIso,
    item_id: fgInv.id,
    item_code: fgInv.item_code,
    type: "FG_RECEIPT_IN",
    qty_change: qty,
    balance_after: fgInv.current_stock,
    ref_no: fgrNo,
    order_id: wo.order_id,
    work_order_id: wo.id,
    by_user_id: ctx?.user?.id || null,
    remarks: `Finished goods received from ${wo.work_order_no}${batch ? ` (${batch.batch_no})` : ""} after QA ${qc.inspection_no}`,
  });

  if (batch) {
    batch.fg_transferred_qty = Number((Number(batch.fg_transferred_qty || 0) + qty).toFixed(4));
    batch.fg_transferred = batch.fg_transferred_qty >= Number(batch.accepted_qty || 0);
    batch.updated_at = nowIso;
  }

  wo.fg_transferred_qty = Number((Number(wo.fg_transferred_qty || 0) + qty).toFixed(4));
  if (wo.fg_transferred_qty >= Number(wo.planned_qty || 0)) {
    wo.status = "FG_COMPLETED";
    wo.workflow_stage = "MFG_FG_INVENTORY_READY";
    wo.completed_at = wo.completed_at || nowIso;
  } else {
    wo.status = "PARTIAL_FG_READY";
    wo.workflow_stage = "MFG_FG_INVENTORY_READY";
  }
  wo.updated_at = nowIso;

  // Also ensure the Sales Order line has matching inventory_item_id so dispatch stock checks resolve cleanly
  if (ord && wo.order_item_id) {
    const oi = (ord.items || []).find((i) => Number(i.id) === Number(wo.order_item_id));
    if (oi) {
      if (!oi.inventory_item_id) oi.inventory_item_id = fgInv.id;
      if (!oi.item_code) oi.item_code = fgInv.item_code;
    }
  }

  if (ord) {
    const fromStage = ord.workflow_stage;
    const fromDept = ord.current_department;
    ord.workflow_stage = "ACCOUNTS_INVOICING";
    ord.current_department = "ACC";
    ord.next_department = "DSP";
    ord.current_responsible_user_id = findLeadUser("ACC");
    ord.updated_at = nowIso;
    ensureOrderDept(ord, "STR");
    ensureOrderDept(ord, "ACC");
    ensureOrderDept(ord, "DSP");

    recordWorkflowTransition(ord, {
      action: "MFG_FG_RECEIVED_TO_INVENTORY",
      from_stage: fromStage,
      to_stage: "ACCOUNTS_INVOICING",
      from_department: fromDept || "STR",
      to_department: "ACC",
      actorUser: ctx?.user,
      remarks: `${fgrNo}: ${qty} ${fgInv.unit || "Nos"} transferred to Finished Goods Inventory -> Accounts Invoicing`,
    });
    notifyDepartmentOrUser({
      title: `FG Ready for Invoicing: ${ord.order_no} (${fgrNo})`,
      body: `${qty} unit(s) of ${wo.product_name} passed QA and entered Finished Goods Inventory.`,
      module: "accounts",
      event: "MFG_FG_READY_INVOICE",
      target_department: "ACC",
      target_user_id: ord.current_responsible_user_id,
      order_id: ord.id,
      link_path: `/orders/${ord.id}`,
      actor: ctx?.user,
    });
  }

  addAudit(ctx?.user, "inventory", "FG_RECEIPT", fgrNo, wo.order_no, null, { work_order_no: wo.work_order_no, qty, serials: fgr.serial_numbers }, fgr.remarks, ctx?.ip);
  saveNow();
  return { ok: true, fgr, fg_serials: fgSerials, fg_item: fgInv, work_order: wo };
}

function registerMaterialSerials(entries = [], ctx = {}) {
  const nowIso = new Date().toISOString();
  db.materialSerials = db.materialSerials || [];
  const input = Array.isArray(entries) ? entries : [];
  if (input.length === 0) {
    return { ok: false, status: 400, detail: "Provide at least one material serial or batch record" };
  }

  const created = [];
  for (const row of input) {
    const trackingType = String(row.tracking_type || (row.batch_number && !row.material_serial_number ? "BATCH" : "SERIAL")).toUpperCase();
    const serNo = row.material_serial_number ? String(row.material_serial_number).trim() : "";
    const batchNo = row.batch_number ? String(row.batch_number).trim() : "";
    if (trackingType === "SERIAL" && !serNo) {
      return { ok: false, status: 400, detail: "material_serial_number is required for SERIAL-tracked material" };
    }
    if (trackingType === "BATCH" && !batchNo && !serNo) {
      return { ok: false, status: 400, detail: "batch_number is required for BATCH-tracked material" };
    }
    if (serNo) {
      const exists = db.materialSerials.find(
        (m) => m.material_serial_number && String(m.material_serial_number).trim().toLowerCase() === serNo.toLowerCase()
      );
      if (exists) {
        return {
          ok: false,
          status: 400,
          detail: `Duplicate material serial number rejected: '${serNo}' already exists (${exists.material_code || exists.material_description})`,
        };
      }
    }

    const inv = findMatchingInventoryItem({
      inventory_item_id: row.inventory_item_id ?? row.item_id,
      item_code: row.material_code ?? row.item_code,
    });
    const vendor = row.supplier_id ? vendorById(row.supplier_id) : null;
    const totalQty = trackingType === "SERIAL" ? 1 : Math.max(1, Number(row.total_qty ?? row.qty ?? 1));

    const rec = {
      id: nextId(),
      tracking_type: trackingType,
      material_code: row.material_code || row.item_code || inv?.item_code || null,
      material_description: String(row.material_description || row.description || inv?.name || "Component").trim(),
      inventory_item_id: inv ? inv.id : row.inventory_item_id || null,
      manufacturer: String(row.manufacturer || inv?.make || "").trim(),
      brand: String(row.brand || row.make || inv?.make || "").trim(),
      model_number: String(row.model_number || row.model || inv?.part_no || "").trim(),
      supplier_id: vendor ? vendor.id : row.supplier_id ? Number(row.supplier_id) : null,
      supplier_name: String(row.supplier_name || row.supplier || vendor?.name || "").trim(),
      supplier_invoice_grn_ref: String(row.supplier_invoice_grn_ref || row.grn_no || row.supplier_invoice_no || "").trim(),
      grn_id: row.grn_id ? Number(row.grn_id) : null,
      grn_no: row.grn_no || null,
      material_serial_number: serNo || null,
      batch_number: batchNo || null,
      total_qty: totalQty,
      available_qty: totalQty,
      allocated_qty: 0,
      status: "IN_STOCK",
      received_date: row.received_date || nowIso.slice(0, 10),
      remarks: row.remarks || "",
      created_by: ctx?.user?.id || null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.materialSerials.unshift(rec);
    created.push(rec);
  }

  addAudit(ctx?.user, "inventory", "REGISTER_MATERIAL_SERIALS", created[0]?.material_serial_number || created[0]?.batch_number, null, null, { count: created.length }, null, ctx?.ip);
  saveNow();
  return { ok: true, items: created };
}

function allocateMaterialToProductSerial(payload = {}, ctx = {}) {
  const nowIso = new Date().toISOString();
  db.serialAllocations = db.serialAllocations || [];
  db.productSerials = db.productSerials || [];
  db.materialSerials = db.materialSerials || [];

  const fgSerial =
    (payload.product_serial_id
      ? db.productSerials.find((ps) => Number(ps.id) === Number(payload.product_serial_id))
      : null) ||
    (payload.finished_product_serial_number || payload.product_serial_no
      ? db.productSerials.find(
          (ps) =>
            String(ps.serial_no || "").toLowerCase() ===
            String(payload.finished_product_serial_number || payload.product_serial_no).trim().toLowerCase()
        )
      : null);

  if (!fgSerial) {
    return { ok: false, status: 404, detail: "Finished product serial not found" };
  }

  const lines = Array.isArray(payload.materials) && payload.materials.length > 0 ? payload.materials : [payload];
  const created = [];

  for (const row of lines) {
    let matSer = null;
    if (row.material_serial_id) {
      matSer = db.materialSerials.find((m) => Number(m.id) === Number(row.material_serial_id));
      if (!matSer) return { ok: false, status: 404, detail: `Material serial/batch #${row.material_serial_id} not found` };
    } else if (row.material_serial_number) {
      matSer = db.materialSerials.find(
        (m) => m.material_serial_number && String(m.material_serial_number).toLowerCase() === String(row.material_serial_number).trim().toLowerCase()
      );
    } else if (row.batch_number) {
      matSer = db.materialSerials.find(
        (m) =>
          m.batch_number &&
          String(m.batch_number).toLowerCase() === String(row.batch_number).trim().toLowerCase() &&
          (!row.material_code || String(m.material_code || "").toLowerCase() === String(row.material_code).toLowerCase())
      );
    }

    const qtyConsumed = Number(row.qty_consumed ?? row.qty ?? 1);
    if (!(qtyConsumed > 0)) {
      return { ok: false, status: 400, detail: "Consumed quantity must be positive" };
    }

    if (matSer) {
      if (matSer.tracking_type === "SERIAL") {
        // Strict: one unique serial component cannot be allocated twice
        const alreadyAllocated = db.serialAllocations.find(
          (sa) => sa.status === "ACTIVE" && Number(sa.material_serial_id) === Number(matSer.id)
        );
        if (alreadyAllocated || Number(matSer.available_qty || 0) < 1) {
          return {
            ok: false,
            status: 400,
            detail: `Duplicate serial allocation rejected: Material serial '${matSer.material_serial_number}' is already allocated to finished product '${alreadyAllocated?.finished_product_serial_number || "another unit"}'`,
          };
        }
        if (qtyConsumed > 1) {
          return { ok: false, status: 400, detail: `Serial-tracked component '${matSer.material_serial_number}' can only consume 1 unit` };
        }
      } else {
        if (Number(matSer.available_qty || 0) + 1e-6 < qtyConsumed) {
          return {
            ok: false,
            status: 400,
            detail: `Insufficient remaining qty in batch '${matSer.batch_number}': available ${matSer.available_qty}, requested ${qtyConsumed}`,
          };
        }
      }
    }

    const alloc = {
      id: nextId(),
      product_serial_id: fgSerial.id,
      finished_product_serial_number: fgSerial.serial_no,
      work_order_id: fgSerial.work_order_id || (payload.work_order_id ? Number(payload.work_order_id) : null),
      production_work_order: fgSerial.work_order_no || payload.production_work_order || null,
      batch_id: fgSerial.batch_id || null,
      material_serial_id: matSer ? matSer.id : null,
      material_code: row.material_code || matSer?.material_code || null,
      material_description: row.material_description || matSer?.material_description || "Component",
      manufacturer: row.manufacturer || matSer?.manufacturer || "",
      brand: row.brand || matSer?.brand || "",
      model_number: row.model_number || matSer?.model_number || "",
      supplier: row.supplier || matSer?.supplier_name || "",
      supplier_invoice_grn_ref: row.supplier_invoice_grn_ref || matSer?.supplier_invoice_grn_ref || "",
      material_serial_number: matSer?.material_serial_number || row.material_serial_number || null,
      batch_number: matSer?.batch_number || row.batch_number || null,
      qty_consumed: qtyConsumed,
      customer_so_id: fgSerial.order_id || null,
      customer_so_number: fgSerial.order_no || null,
      dispatch_id: fgSerial.dispatch_id || null,
      dispatch_reference: fgSerial.dn_no || null,
      status: "ACTIVE",
      allocated_by: ctx?.user?.id || null,
      allocated_at: nowIso,
      deallocated_at: null,
      remarks: row.remarks || payload.remarks || "",
    };

    if (matSer) {
      matSer.allocated_qty = Number((Number(matSer.allocated_qty || 0) + qtyConsumed).toFixed(4));
      matSer.available_qty = Math.max(0, Number((Number(matSer.total_qty || 0) - matSer.allocated_qty).toFixed(4)));
      matSer.status = matSer.available_qty <= 0 ? "ALLOCATED" : "PARTIALLY_ALLOCATED";
      matSer.updated_at = nowIso;
    }

    db.serialAllocations.unshift(alloc);
    created.push(alloc);
  }

  addAudit(ctx?.user, "inventory", "ALLOCATE_MATERIAL_SERIAL", fgSerial.serial_no, fgSerial.order_no, null, { count: created.length }, payload.remarks, ctx?.ip);
  saveNow();
  return { ok: true, product_serial: fgSerial, allocations: created };
}

function syncPoSoAllocations(po, explicitAllocations = null, ctx = {}) {
  const nowIso = new Date().toISOString();
  db.poSoAllocations = db.poSoAllocations || [];
  const vend = po.vendor_id ? vendorById(po.vendor_id) : null;
  const vendorName = po.vendor_name || vend?.name || "";
  const pr = po.pr_id ? (db.purchaseRequisitions || []).find((p) => Number(p.id) === Number(po.pr_id)) : null;

  let allocs = Array.isArray(explicitAllocations) && explicitAllocations.length > 0
    ? explicitAllocations
    : Array.isArray(po.so_allocations) && po.so_allocations.length > 0
    ? po.so_allocations
    : null;

  if (!allocs && po.order_id) {
    const ord = (db.orders || []).find((o) => Number(o.id) === Number(po.order_id) && !o.deleted_at);
    if (ord) {
      const wo = po.work_order_id
        ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(po.work_order_id))
        : pr?.work_order_id
        ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(pr.work_order_id))
        : null;
      allocs = (po.items || []).map((pi) => ({
        order_id: ord.id,
        work_order_id: wo?.id || po.work_order_id || null,
        pr_id: pr?.id || po.pr_id || null,
        inventory_item_id: pi.inventory_item_id || pi.item_id || null,
        item_code: pi.item_code || null,
        material_description: pi.description || "Material",
        required_qty: Number(pi.required_qty ?? pi.qty ?? pi.quantity ?? 0),
        available_stock: Number(pi.available_stock ?? 0),
        shortage_qty: Number(pi.shortage_qty ?? pi.qty ?? pi.quantity ?? 0),
        allocated_qty: Number(pi.qty ?? pi.quantity ?? 0),
        unit: pi.unit || "Nos",
        unit_rate: Number(pi.unit_price ?? pi.unit_rate ?? 0),
      }));
    }
  }

  if (!allocs || allocs.length === 0) return [];

  // Replace open untouched allocations if explicit array sent, or upsert cleanly
  const saved = [];
  for (const al of allocs) {
    const ord = (db.orders || []).find((o) => Number(o.id) === Number(al.order_id) && !o.deleted_at);
    if (!ord) continue;
    const wo = al.work_order_id
      ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(al.work_order_id))
      : null;
    const alPr = al.pr_id ? (db.purchaseRequisitions || []).find((p) => Number(p.id) === Number(al.pr_id)) : pr;

    const inv = findMatchingInventoryItem({
      inventory_item_id: al.inventory_item_id,
      item_code: al.item_code,
    });
    const availStock = al.available_stock !== undefined
      ? Number(al.available_stock)
      : inv
      ? Math.max(0, Number(inv.current_stock || 0) - sumActiveReservedForInventoryItem(inv.id, ord.id))
      : 0;

    const allocQty = Number(al.allocated_qty ?? al.qty ?? 0);
    if (!(allocQty > 0)) continue;
    const reqQty = Number(al.required_qty ?? allocQty);
    const shortQty = al.shortage_qty !== undefined ? Number(al.shortage_qty) : Math.max(0, Number((reqQty - availStock).toFixed(4)));
    const rate = Number(al.unit_rate ?? al.unit_price ?? 0);
    const existing = al.id
      ? db.poSoAllocations.find((x) => Number(x.id) === Number(al.id))
      : db.poSoAllocations.find(
          (x) =>
            Number(x.po_id) === Number(po.id) &&
            Number(x.order_id) === Number(ord.id) &&
            Number(x.work_order_id || 0) === Number(wo?.id || 0) &&
            String(x.item_code || x.material_description || "").toLowerCase() === String(al.item_code || inv?.item_code || al.material_description || "").toLowerCase()
        );

    const recQty = Number(existing?.received_qty || 0);
    const pendQty = Math.max(0, Number((allocQty - recQty).toFixed(4)));

    if (existing) {
      existing.required_qty = reqQty;
      existing.available_stock = availStock;
      existing.shortage_qty = shortQty;
      existing.allocated_qty = allocQty;
      existing.pending_qty = pendQty;
      existing.unit_rate = rate;
      existing.total_value = Number((allocQty * rate).toFixed(2));
      existing.expected_delivery_date = po.expected_delivery_date || po.delivery_date || existing.expected_delivery_date;
      existing.status = pendQty <= 0 ? "RECEIVED" : recQty > 0 ? "PARTIALLY_RECEIVED" : "OPEN";
      existing.updated_at = nowIso;
      saved.push(existing);
    } else {
      const row = {
        id: nextId(),
        po_id: Number(po.id),
        po_no: po.po_no,
        po_date: po.po_date || nowIso.slice(0, 10),
        expected_delivery_date: po.expected_delivery_date || po.delivery_date || null,
        vendor_id: po.vendor_id ? Number(po.vendor_id) : null,
        vendor_name: vendorName,
        pr_id: alPr?.id || null,
        pr_no: alPr?.pr_no || null,
        order_id: Number(ord.id),
        so_no: ord.order_no,
        work_order_id: wo?.id || null,
        work_order_no: wo?.work_order_no || null,
        inventory_item_id: inv ? inv.id : al.inventory_item_id || null,
        item_code: inv?.item_code || al.item_code || null,
        material_description: al.material_description || inv?.name || "Material",
        required_qty: reqQty,
        available_stock: availStock,
        shortage_qty: shortQty,
        allocated_qty: allocQty,
        received_qty: 0,
        pending_qty: allocQty,
        unit: al.unit || inv?.unit || "Nos",
        unit_rate: rate,
        total_value: Number((allocQty * rate).toFixed(2)),
        status: "OPEN",
        remarks: al.remarks || "",
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.poSoAllocations.unshift(row);
      saved.push(row);
    }

    ensureOrderDept(ord, "PUR");
    ensureOrderDept(ord, "STR");
  }

  saveNow();
  return saved;
}

function updatePoSoAllocationsOnGrn(po, grnLines = [], ctx = {}) {
  const nowIso = new Date().toISOString();
  const rows = (db.poSoAllocations || []).filter((x) => Number(x.po_id) === Number(po.id) && x.status !== "RECEIVED");
  if (rows.length === 0) return [];

  const touchedOrderIds = new Set();
  for (const gl of grnLines) {
    let rem = Number(gl.accepted_qty ?? gl.received_qty ?? gl.quantity ?? 0);
    if (!(rem > 0)) continue;
    for (const al of rows) {
      if (rem <= 0) break;
      const sameInv = gl.inventory_item_id && al.inventory_item_id && Number(gl.inventory_item_id) === Number(al.inventory_item_id);
      const sameCode = gl.item_code && al.item_code && String(gl.item_code).toLowerCase() === String(al.item_code).toLowerCase();
      const sameDesc = String(gl.description || "").toLowerCase() === String(al.material_description || "").toLowerCase();
      if (!sameInv && !sameCode && !sameDesc) continue;

      const pend = Math.max(0, Number(al.allocated_qty || 0) - Number(al.received_qty || 0));
      const take = Math.min(rem, pend);
      if (take > 0) {
        al.received_qty = Number((Number(al.received_qty || 0) + take).toFixed(4));
        al.pending_qty = Math.max(0, Number((Number(al.allocated_qty || 0) - al.received_qty).toFixed(4)));
        al.status = al.pending_qty <= 0 ? "RECEIVED" : "PARTIALLY_RECEIVED";
        al.updated_at = nowIso;
        rem = Number((rem - take).toFixed(4));
        touchedOrderIds.add(Number(al.order_id));
      }
    }
  }

  for (const oid of touchedOrderIds) {
    const ord = (db.orders || []).find((o) => Number(o.id) === oid && !o.deleted_at);
    if (ord && classifyWorkflowType(ord) === "MANUFACTURING") {
      const ordAllocs = (db.poSoAllocations || []).filter((x) => Number(x.order_id) === oid);
      const anyPending = ordAllocs.some((x) => Number(x.pending_qty || 0) > 0);
      if (!anyPending && ["MFG_SHORTAGE_PROCUREMENT", "MFG_MATERIAL_RECEIPT"].includes(ord.workflow_stage)) {
        const fromStage = ord.workflow_stage;
        ord.workflow_stage = "MFG_MATERIAL_RECEIPT";
        ord.current_department = "PRD";
        ord.next_department = "QAC";
        ord.current_responsible_user_id = findLeadUser("PRD");
        ord.updated_at = nowIso;
        recordWorkflowTransition(ord, {
          action: "MFG_PO_MATERIAL_RECEIVED",
          from_stage: fromStage,
          to_stage: "MFG_MATERIAL_RECEIPT",
          from_department: "STR",
          to_department: "PRD",
          actorUser: ctx?.user,
          remarks: `All allocated PO material received via GRN for ${po.po_no}`,
        });
      }
    }
  }

  saveNow();
  return rows;
}

function getPoSoTrackingReport(filters = {}) {
  const orderId = filters.order_id ? Number(filters.order_id) : null;
  const poId = filters.po_id ? Number(filters.po_id) : null;
  const workOrderId = filters.work_order_id ? Number(filters.work_order_id) : null;
  const vendorId = filters.vendor_id ? Number(filters.vendor_id) : null;
  const q = String(filters.q || "").trim().toLowerCase();

  let rows = [...(db.poSoAllocations || [])];
  // Also synthesize virtual rows for legacy POs that have order_id without explicit poSoAllocations
  const coveredPoIds = new Set(rows.map((r) => Number(r.po_id)));
  for (const po of db.purchaseOrders || []) {
    if (po.deleted_at || !po.order_id || coveredPoIds.has(Number(po.id))) continue;
    const ord = (db.orders || []).find((o) => Number(o.id) === Number(po.order_id));
    if (!ord) continue;
    const vend = po.vendor_id ? vendorById(po.vendor_id) : null;
    const pr = po.pr_id ? (db.purchaseRequisitions || []).find((p) => Number(p.id) === Number(po.pr_id)) : null;
    const wo = po.work_order_id
      ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(po.work_order_id))
      : null;
    for (const pi of po.items || []) {
      const qty = Number(pi.qty ?? pi.quantity ?? 0);
      const rec = Number(pi.received_quantity || 0);
      const rate = Number(pi.unit_price || 0);
      rows.push({
        id: `legacy-${po.id}-${pi.id || 0}`,
        po_id: po.id,
        po_no: po.po_no,
        po_date: po.po_date || String(po.created_at || "").slice(0, 10),
        expected_delivery_date: po.expected_delivery_date || po.delivery_date || null,
        vendor_id: po.vendor_id || null,
        vendor_name: po.vendor_name || vend?.name || "",
        pr_id: pr?.id || po.pr_id || null,
        pr_no: pr?.pr_no || null,
        order_id: ord.id,
        so_no: ord.order_no,
        work_order_id: wo?.id || null,
        work_order_no: wo?.work_order_no || null,
        inventory_item_id: pi.inventory_item_id || pi.item_id || null,
        item_code: pi.item_code || null,
        material_description: pi.description || "",
        required_qty: qty,
        available_stock: 0,
        shortage_qty: qty,
        allocated_qty: qty,
        received_qty: rec,
        pending_qty: Math.max(0, Number((qty - rec).toFixed(4))),
        unit: pi.unit || "Nos",
        unit_rate: rate,
        total_value: Number((qty * rate).toFixed(2)),
        status: rec >= qty ? "RECEIVED" : rec > 0 ? "PARTIALLY_RECEIVED" : "OPEN",
      });
    }
  }

  if (orderId) rows = rows.filter((r) => Number(r.order_id) === orderId);
  if (poId) rows = rows.filter((r) => Number(r.po_id) === poId);
  if (workOrderId) rows = rows.filter((r) => Number(r.work_order_id) === workOrderId);
  if (vendorId) rows = rows.filter((r) => Number(r.vendor_id) === vendorId);
  if (q) {
    rows = rows.filter((r) =>
      `${r.so_no || ""} ${r.po_no || ""} ${r.pr_no || ""} ${r.work_order_no || ""} ${r.vendor_name || ""} ${r.item_code || ""} ${r.material_description || ""}`
        .toLowerCase()
        .includes(q)
    );
  }

  const enriched = rows.map((r) => {
    const ord = (db.orders || []).find((o) => Number(o.id) === Number(r.order_id));
    const cust = ord ? custById(ord.customer_id) : null;
    return {
      ...r,
      customer_name: cust?.name || "",
      project_name: ord?.project_name || "",
      vendor: r.vendor_name || "",
    };
  });

  const totalValue = Number(enriched.reduce((s, r) => s + Number(r.total_value || 0), 0).toFixed(2));
  const totalAllocatedQty = Number(enriched.reduce((s, r) => s + Number(r.allocated_qty || 0), 0).toFixed(4));
  const totalReceivedQty = Number(enriched.reduce((s, r) => s + Number(r.received_qty || 0), 0).toFixed(4));
  const totalPendingQty = Number(enriched.reduce((s, r) => s + Number(r.pending_qty || 0), 0).toFixed(4));

  return {
    items: enriched,
    summary: {
      row_count: enriched.length,
      distinct_pos: new Set(enriched.map((r) => r.po_no)).size,
      distinct_sos: new Set(enriched.map((r) => r.so_no)).size,
      distinct_vendors: new Set(enriched.map((r) => r.vendor_name).filter(Boolean)).size,
      total_value: totalValue,
      total_allocated_qty: totalAllocatedQty,
      total_received_qty: totalReceivedQty,
      total_pending_qty: totalPendingQty,
    },
  };
}

function buildProductSerialTraceDetail(fgSerial) {
  const ord = fgSerial.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(fgSerial.order_id)) : null;
  const cust = ord ? custById(ord.customer_id) : null;
  const wo = fgSerial.work_order_id
    ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(fgSerial.work_order_id))
    : null;
  const batch = fgSerial.batch_id
    ? (db.productionBatches || []).find((b) => Number(b.id) === Number(fgSerial.batch_id))
    : null;
  const fgr = fgSerial.fgr_id
    ? (db.finishedGoodsReceipts || []).find((f) => Number(f.id) === Number(fgSerial.fgr_id))
    : null;
  const dn = fgSerial.dispatch_id
    ? (db.dispatchNotes || []).find((d) => Number(d.id) === Number(fgSerial.dispatch_id))
    : null;
  const inv = fgSerial.invoice_id
    ? (db.invoices || []).find((i) => Number(i.id) === Number(fgSerial.invoice_id))
    : ord
    ? (db.invoices || []).find((i) => !i.deleted_at && Number(i.order_id) === Number(ord.id) && i.status !== "CANCELLED")
    : null;
  const wc = fgSerial.warranty_cert_id
    ? (db.warrantyCertificates || []).find((w) => Number(w.id) === Number(fgSerial.warranty_cert_id))
    : (db.warrantyCertificates || []).find((w) => w.is_latest !== false && Number(w.product_serial_id) === Number(fgSerial.id));

  const componentAllocations = (db.serialAllocations || []).filter(
    (sa) => sa.status === "ACTIVE" && Number(sa.product_serial_id) === Number(fgSerial.id)
  );

  return {
    type: "FINISHED_PRODUCT_SERIAL",
    product_serial: {
      ...fgSerial,
      customer_name: cust?.name || null,
      project_name: ord?.project_name || null,
      customer_po_no: ord?.customer_po_no || null,
    },
    order: ord
      ? { id: ord.id, order_no: ord.order_no, customer_po_no: ord.customer_po_no, project_name: ord.project_name, customer_name: cust?.name || null }
      : null,
    work_order: wo || null,
    batch: batch || null,
    finished_goods_receipt: fgr || null,
    dispatch: dn || null,
    invoice: inv ? { id: inv.id, invoice_no: inv.invoice_no, invoice_date: inv.invoice_date, status: inv.status, workflow_status: inv.workflow_status } : null,
    warranty_certificate: wc || null,
    component_allocations: componentAllocations,
    // Compatibility fields matching legacy Trace.jsx UI expectations
    serial: {
      id: fgSerial.id,
      serial_no: fgSerial.serial_no,
      item_code: fgSerial.item_code || fgSerial.product_model || "FG",
      item_name: fgSerial.product_name,
      status: fgSerial.status,
      order_no: fgSerial.order_no,
      customer_name: cust?.name || null,
    },
    component_serials: componentAllocations.map((c) => ({
      id: c.id,
      serial_no: c.material_serial_number || c.batch_number || "-",
      item_code: c.material_code,
      item_name: c.material_description,
      manufacturer: c.manufacturer,
      brand: c.brand,
      model_number: c.model_number,
      supplier: c.supplier,
      supplier_invoice_grn_ref: c.supplier_invoice_grn_ref,
      qty_consumed: c.qty_consumed,
    })),
    events: [
      fgSerial.created_at ? { event: "SERIAL_MINTED", timestamp: fgSerial.created_at, notes: `${fgSerial.work_order_no || ""} ${fgSerial.batch_no || ""}`.trim() } : null,
      fgr ? { event: "FG_RECEIPT", timestamp: fgr.created_at, notes: `${fgr.fgr_no} transferred after QC ${fgr.inspection_no || ""}` } : null,
      dn ? { event: "DISPATCHED", timestamp: dn.created_at || dn.dispatch_date, notes: `${dn.dn_no}${inv ? ` · Inv ${inv.invoice_no}` : ""}` } : null,
      wc ? { event: "WARRANTY_ISSUED", timestamp: wc.generated_at, notes: `${wc.certificate_no} (${wc.warranty_start_date} to ${wc.warranty_expiry_date})` } : null,
    ].filter(Boolean),
  };
}

function buildMaterialSerialTraceDetail(matSer) {
  const allocations = (db.serialAllocations || []).filter(
    (sa) => sa.status === "ACTIVE" && Number(sa.material_serial_id) === Number(matSer.id)
  );
  const linkedProducts = allocations.map((al) => {
    const fg = (db.productSerials || []).find((ps) => Number(ps.id) === Number(al.product_serial_id));
    const ord = fg?.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(fg.order_id)) : null;
    const cust = ord ? custById(ord.customer_id) : null;
    return {
      allocation: al,
      product_serial: fg || null,
      so_no: ord?.order_no || al.customer_so_number || null,
      customer_name: cust?.name || null,
      dispatch_reference: fg?.dn_no || al.dispatch_reference || null,
      invoice_no: fg?.invoice_no || null,
    };
  });

  const firstLinked = linkedProducts[0] || null;
  return {
    type: "MATERIAL_SERIAL",
    material_serial: matSer,
    allocations,
    finished_products: linkedProducts,
    // Compatibility fields matching legacy Trace.jsx
    serial: {
      id: matSer.id,
      serial_no: matSer.material_serial_number || matSer.batch_number,
      item_code: matSer.material_code,
      item_name: matSer.material_description,
      status: matSer.status,
      manufacturer: matSer.manufacturer,
      brand: matSer.brand,
      model_number: matSer.model_number,
      supplier_name: matSer.supplier_name,
      grn_no: matSer.supplier_invoice_grn_ref || matSer.grn_no,
    },
    upstream: {
      grn_no: matSer.supplier_invoice_grn_ref || matSer.grn_no || null,
      vendor_name: matSer.supplier_name || null,
      received_date: matSer.received_date || null,
    },
    finished_in_panel: firstLinked?.product_serial
      ? {
          panel_no: firstLinked.product_serial.serial_no,
          serial_no: firstLinked.product_serial.serial_no,
          order_no: firstLinked.so_no,
          work_order_no: firstLinked.product_serial.work_order_no,
        }
      : null,
    dispatch: firstLinked?.dispatch_reference ? { dn_no: firstLinked.dispatch_reference } : null,
    events: [
      { event: "MATERIAL_RECEIVED", timestamp: matSer.created_at || matSer.received_date, notes: `${matSer.supplier_name || "Vendor"} · Ref: ${matSer.supplier_invoice_grn_ref || matSer.grn_no || "-"}` },
      ...linkedProducts.map((lp) => ({
        event: "ALLOCATED_TO_FG",
        timestamp: lp.allocation.allocated_at,
        notes: `Used in FG ${lp.allocation.finished_product_serial_number}${lp.so_no ? ` · SO ${lp.so_no}` : ""}${lp.customer_name ? ` (${lp.customer_name})` : ""}`,
      })),
    ],
  };
}

function searchTraceability(params = {}) {
  const q = String(params.q || params.serial_no || "").trim();
  const productSerialQuery = String(params.product_serial || "").trim();
  const materialSerialQuery = String(params.material_serial || "").trim();
  const soQuery = String(params.so_no || "").trim();
  const customerQuery = String(params.customer || "").trim();
  const invoiceQuery = String(params.invoice_no || "").trim();

  const productMatches = [];
  const materialMatches = [];

  if (productSerialQuery || q) {
    const target = (productSerialQuery || q).toLowerCase();
    for (const ps of db.productSerials || []) {
      if (`${ps.serial_no} ${ps.item_code || ""} ${ps.product_name || ""}`.toLowerCase().includes(target)) {
        productMatches.push(ps);
      }
    }
  }

  if (materialSerialQuery || q) {
    const target = (materialSerialQuery || q).toLowerCase();
    for (const ms of db.materialSerials || []) {
      if (`${ms.material_serial_number || ""} ${ms.batch_number || ""} ${ms.material_code || ""} ${ms.supplier_invoice_grn_ref || ""}`.toLowerCase().includes(target)) {
        materialMatches.push(ms);
      }
    }
  }

  if (soQuery || customerQuery || invoiceQuery) {
    const matchingOrderIds = new Set();
    for (const o of db.orders || []) {
      if (o.deleted_at) continue;
      const cust = custById(o.customer_id);
      if (soQuery && String(o.order_no || "").toLowerCase().includes(soQuery.toLowerCase())) {
        matchingOrderIds.add(o.id);
      }
      if (customerQuery && String(cust?.name || "").toLowerCase().includes(customerQuery.toLowerCase())) {
        matchingOrderIds.add(o.id);
      }
    }
    if (invoiceQuery) {
      for (const inv of db.invoices || []) {
        if (!inv.deleted_at && String(inv.invoice_no || "").toLowerCase().includes(invoiceQuery.toLowerCase())) {
          if (inv.order_id) matchingOrderIds.add(inv.order_id);
          for (const ps of db.productSerials || []) {
            if (Number(ps.invoice_id) === Number(inv.id) || String(ps.invoice_no || "").toLowerCase() === String(inv.invoice_no).toLowerCase()) {
              if (!productMatches.some((x) => x.id === ps.id)) productMatches.push(ps);
            }
          }
        }
      }
    }
    for (const ps of db.productSerials || []) {
      if (ps.order_id && matchingOrderIds.has(Number(ps.order_id)) && !productMatches.some((x) => x.id === ps.id)) {
        productMatches.push(ps);
      }
    }
  } else if (q) {
    // Also search SO#, customer name, invoice# via generic q
    const ql = q.toLowerCase();
    for (const ps of db.productSerials || []) {
      if (productMatches.some((x) => x.id === ps.id)) continue;
      const ord = ps.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(ps.order_id)) : null;
      const cust = ord ? custById(ord.customer_id) : null;
      const invNo = ps.invoice_no || (ord ? (db.invoices || []).find((i) => !i.deleted_at && Number(i.order_id) === Number(ord.id))?.invoice_no : "");
      if (
        `${ps.order_no || ""} ${cust?.name || ""} ${invNo || ""} ${ps.dn_no || ""}`.toLowerCase().includes(ql)
      ) {
        productMatches.push(ps);
      }
    }
  }

  return {
    query: params,
    product_serial_results: productMatches.map(buildProductSerialTraceDetail),
    material_serial_results: materialMatches.map(buildMaterialSerialTraceDetail),
    total_matches: productMatches.length + materialMatches.length,
  };
}

module.exports = {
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
  updatePoSoAllocationsOnGrn,
  getPoSoTrackingReport,
  buildProductSerialTraceDetail,
  buildMaterialSerialTraceDetail,
  searchTraceability,
};
