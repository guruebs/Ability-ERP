"use strict";

const fs = require("fs");
const { db, readStoredFile } = require("./store");
const { syncInventoryReservedSnapshot } = require("./workflowEngine");

/**
 * Defines all child collections linked directly or transitively to a Sales Order.
 * Order matters only for display; matching computes transitive parent IDs first.
 */
function buildOrderScope(order) {
  const oid = Number(order.id);
  const orderNo = String(order.order_no || "").trim();

  // Direct / transitive parent ID sets
  const ownedPoIds = new Set(
    (db.purchaseOrders || []).filter((p) => Number(p.order_id) === oid).map((p) => Number(p.id))
  );
  const ownedPoNos = new Set(
    (db.purchaseOrders || []).filter((p) => ownedPoIds.has(Number(p.id))).map((p) => String(p.po_no || "")).filter(Boolean)
  );

  const ownedPrIds = new Set(
    (db.purchaseRequisitions || []).filter((p) => Number(p.order_id) === oid).map((p) => Number(p.id))
  );
  const ownedRfqIds = new Set(
    (db.rfqs || [])
      .filter((r) => Number(r.order_id) === oid || ownedPrIds.has(Number(r.pr_id)))
      .map((r) => Number(r.id))
  );

  const ownedGrns = (db.grns || []).filter(
    (g) => Number(g.order_id) === oid || ownedPoIds.has(Number(g.po_id))
  );
  const ownedGrnIds = new Set(ownedGrns.map((g) => Number(g.id)));
  const ownedGrnNos = new Set(ownedGrns.map((g) => String(g.grn_no || "")).filter(Boolean));

  const ownedVendorInvIds = new Set(
    (db.vendorInvoices || [])
      .filter((vi) => Number(vi.order_id) === oid || ownedPoIds.has(Number(vi.po_id)))
      .map((vi) => Number(vi.id))
  );
  const ownedVendorPayIds = new Set(
    (db.vendorPayments || [])
      .filter(
        (vp) =>
          Number(vp.order_id) === oid ||
          ownedPoIds.has(Number(vp.po_id)) ||
          ownedVendorInvIds.has(Number(vp.vendor_invoice_id))
      )
      .map((vp) => Number(vp.id))
  );

  const ownedInvoiceIds = new Set(
    (db.invoices || []).filter((i) => Number(i.order_id) === oid).map((i) => Number(i.id))
  );
  const ownedDnList = (db.dispatchNotes || []).filter((d) => Number(d.order_id) === oid);
  const ownedDnIds = new Set(ownedDnList.map((d) => Number(d.id)));
  const ownedDnNos = new Set(ownedDnList.map((d) => String(d.dn_no || "")).filter(Boolean));

  const ownedChallanList = (db.challans || []).filter((c) => Number(c.order_id) === oid);
  const ownedChallanNos = new Set(ownedChallanList.map((c) => String(c.challan_no || "")).filter(Boolean));

  const ownedBoqIds = new Set(
    (db.boqs || []).filter((b) => Number(b.order_id) === oid).map((b) => Number(b.id))
  );
  const ownedDrawingIds = new Set(
    (db.drawings || []).filter((d) => Number(d.order_id) === oid).map((d) => Number(d.id))
  );
  const ownedMfgWoIds = new Set(
    (db.manufacturingWorkOrders || []).filter((w) => Number(w.order_id) === oid).map((w) => Number(w.id))
  );
  const ownedIssueSlips = (db.workOrderIssueSlips || []).filter((s) => Number(s.order_id) === oid);
  const ownedIssueSlipIds = new Set(ownedIssueSlips.map((s) => Number(s.id)));
  const ownedIssueSlipNos = new Set(ownedIssueSlips.map((s) => String(s.slip_no || "")).filter(Boolean));
  const ownedReturnNotes = (db.workOrderReturnNotes || []).filter(
    (n) => Number(n.order_id) === oid || ownedIssueSlipIds.has(Number(n.issue_slip_id || n.slip_id))
  );
  const ownedReturnNos = new Set(ownedReturnNotes.map((n) => String(n.return_no || "")).filter(Boolean));

  const ownedMaterialIssues = (db.materialIssues || []).filter(
    (m) => Number(m.order_id) === oid || ownedMfgWoIds.has(Number(m.work_order_id))
  );
  const ownedMaterialIssueNos = new Set(
    ownedMaterialIssues.map((m) => String(m.issue_no || m.return_no || "")).filter(Boolean)
  );
  const ownedFgReceipts = (db.finishedGoodsReceipts || []).filter(
    (f) => Number(f.order_id) === oid || ownedMfgWoIds.has(Number(f.work_order_id))
  );
  const ownedFgReceiptNos = new Set(ownedFgReceipts.map((f) => String(f.receipt_no || "")).filter(Boolean));

  const ownedAmcIds = new Set(
    (db.amcs || [])
      .filter((a) => Number(a.order_id) === oid || Number(a.id) === Number(order.amc_contract_id || -1))
      .map((a) => Number(a.id))
  );
  const ownedServiceOrderIds = new Set(
    (db.serviceOrders || [])
      .filter((s) => Number(s.order_id) === oid || ownedAmcIds.has(Number(s.amc_contract_id)))
      .map((s) => Number(s.id))
  );
  const ownedTicketIds = new Set(
    (db.serviceTickets || []).filter((t) => Number(t.order_id) === oid).map((t) => Number(t.id))
  );
  const ownedDocIds = new Set(
    (db.documents || []).filter((d) => Number(d.order_id) === oid).map((d) => Number(d.id))
  );

  const isOwnedMovement = (m) => {
    if (Number(m.order_id) === oid) return true;
    const ref = String(m.ref_no || m.reference || "").trim();
    if (!ref) return false;
    if (orderNo && ref.includes(orderNo)) return true;
    for (const no of ownedGrnNos) if (ref.includes(no)) return true;
    for (const no of ownedPoNos) if (ref.includes(no)) return true;
    for (const no of ownedDnNos) if (ref.includes(no)) return true;
    for (const no of ownedChallanNos) if (ref.includes(no)) return true;
    for (const no of ownedIssueSlipNos) if (ref.includes(no)) return true;
    for (const no of ownedReturnNos) if (ref.includes(no)) return true;
    for (const no of ownedMaterialIssueNos) if (ref.includes(no)) return true;
    for (const no of ownedFgReceiptNos) if (ref.includes(no)) return true;
    return false;
  };

  // Match specs across every order-linked collection
  const specs = [
    { key: "purchaseRequisitions", label: "Purchase Requisitions (PR)", match: (x) => Number(x.order_id) === oid },
    { key: "rfqs", label: "RFQs", match: (x) => ownedRfqIds.has(Number(x.id)) },
    { key: "vendorQuotes", label: "Vendor Quotations", match: (x) => Number(x.order_id) === oid || ownedRfqIds.has(Number(x.rfq_id)) },
    { key: "purchaseOrders", label: "Purchase Orders (PO)", match: (x) => ownedPoIds.has(Number(x.id)) },
    { key: "poSoAllocations", label: "PO-to-SO Allocations", match: (x) => Number(x.order_id) === oid || ownedPoIds.has(Number(x.po_id)) },
    { key: "grns", label: "Goods Receipt Notes (GRN)", match: (x) => ownedGrnIds.has(Number(x.id)) },
    { key: "vendorInvoices", label: "Vendor Invoices", match: (x) => ownedVendorInvIds.has(Number(x.id)) },
    { key: "vendorInvoiceDocuments", label: "Vendor Invoice Documents", match: (x) => ownedVendorInvIds.has(Number(x.vendor_invoice_id)) },
    { key: "invoiceApprovalHistory", label: "Vendor Invoice Approvals", match: (x) => ownedVendorInvIds.has(Number(x.vendor_invoice_id)) },
    { key: "vendorPayments", label: "Vendor Payments", match: (x) => ownedVendorPayIds.has(Number(x.id)) },
    { key: "paymentApprovalHistory", label: "Vendor Payment Approvals", match: (x) => ownedVendorPayIds.has(Number(x.payment_id)) },
    { key: "vendorBills", label: "Vendor Bills", match: (x) => Number(x.order_id) === oid || ownedPoIds.has(Number(x.po_id)) },

    { key: "proformas", label: "Proforma Invoices (PI)", match: (x) => Number(x.order_id) === oid },
    { key: "invoices", label: "Customer Invoices", match: (x) => ownedInvoiceIds.has(Number(x.id)) },
    { key: "receipts", label: "Customer Receipts", match: (x) => Number(x.order_id) === oid || ownedInvoiceIds.has(Number(x.invoice_id)) },

    { key: "dispatchNotes", label: "Dispatch Notes", match: (x) => ownedDnIds.has(Number(x.id)) },
    { key: "packingLists", label: "Packing Lists", match: (x) => Number(x.order_id) === oid || ownedDnIds.has(Number(x.dispatch_note_id)) },
    { key: "challans", label: "Delivery Challans", match: (x) => Number(x.order_id) === oid },
    { key: "warrantyCertificates", label: "Warranty Certificates", match: (x) => Number(x.order_id) === oid || ownedDnIds.has(Number(x.dispatch_note_id)) },
    { key: "warranties", label: "Warranty Records", match: (x) => Number(x.order_id) === oid },

    { key: "orderStockReservations", label: "Order Stock Reservations", match: (x) => Number(x.order_id) === oid },
    { key: "stockMovements", label: "Inventory Stock Movements", match: isOwnedMovement },
    { key: "serialAllocations", label: "Serial Allocations", match: (x) => Number(x.order_id) === oid },
    { key: "productSerials", label: "Finished Product Serials", match: (x) => Number(x.order_id) === oid },
    { key: "materialSerials", label: "Material Serials", match: (x) => Number(x.order_id) === oid || ownedGrnIds.has(Number(x.grn_id)) },
    { key: "serials", label: "Store Item Serials", match: (x) => Number(x.order_id) === oid || ownedGrnNos.has(String(x.grn_no || "")) },

    { key: "boqs", label: "Bills of Quantities (BOQ)", match: (x) => Number(x.order_id) === oid },
    { key: "boms", label: "Bills of Materials (BOM)", match: (x) => Number(x.order_id) === oid },
    { key: "projectReservations", label: "Project Store Reservations", match: (x) => Number(x.order_id) === oid || ownedBoqIds.has(Number(x.boq_id)) },
    { key: "drawings", label: "Engineering Drawings", match: (x) => Number(x.order_id) === oid },
    { key: "drawingHistory", label: "Drawing Revision History", match: (x) => Number(x.order_id) === oid || ownedDrawingIds.has(Number(x.drawing_id)) },
    { key: "drawingWaivers", label: "Drawing Waivers", match: (x) => Number(x.order_id) === oid },

    { key: "manufacturingWorkOrders", label: "Manufacturing Work Orders", match: (x) => ownedMfgWoIds.has(Number(x.id)) },
    { key: "workOrderLines", label: "Work Order Lines", match: (x) => Number(x.order_id) === oid },
    { key: "workOrderIssueSlips", label: "Work Order Issue Slips", match: (x) => ownedIssueSlipIds.has(Number(x.id)) },
    { key: "workOrderReturnNotes", label: "Work Order Return Notes", match: (x) => Number(x.order_id) === oid || ownedIssueSlipIds.has(Number(x.issue_slip_id || x.slip_id)) },
    { key: "materialIssues", label: "Production Material Issues", match: (x) => Number(x.order_id) === oid || ownedMfgWoIds.has(Number(x.work_order_id)) },
    { key: "productionJobs", label: "Production Jobs", match: (x) => Number(x.order_id) === oid },
    { key: "productionProgress", label: "Production Progress Logs", match: (x) => Number(x.order_id) === oid },
    { key: "productionBatches", label: "Production Batches", match: (x) => Number(x.order_id) === oid || ownedMfgWoIds.has(Number(x.work_order_id)) },
    { key: "qualityInspections", label: "Quality Inspections", match: (x) => Number(x.order_id) === oid || ownedMfgWoIds.has(Number(x.work_order_id)) },
    { key: "qaReports", label: "QA Reports", match: (x) => Number(x.order_id) === oid },
    { key: "fatSignoffs", label: "FAT Sign-offs", match: (x) => Number(x.order_id) === oid },
    { key: "finishedGoodsReceipts", label: "Finished Goods Receipts", match: (x) => Number(x.order_id) === oid || ownedMfgWoIds.has(Number(x.work_order_id)) },

    { key: "amcs", label: "AMC Contracts", match: (x) => ownedAmcIds.has(Number(x.id)) },
    { key: "amcEquipment", label: "AMC Equipment", match: (x) => Number(x.order_id) === oid || ownedAmcIds.has(Number(x.amc_contract_id)) },
    { key: "amcAlertLogs", label: "AMC Alert Logs", match: (x) => Number(x.order_id) === oid || ownedAmcIds.has(Number(x.amc_contract_id)) },
    { key: "amcDocuments", label: "AMC Documents", match: (x) => Number(x.order_id) === oid || ownedAmcIds.has(Number(x.amc_contract_id)) },
    { key: "amcServiceVisits", label: "AMC Service Visits", match: (x) => Number(x.order_id) === oid || ownedAmcIds.has(Number(x.amc_contract_id)) },
    { key: "amcBillingSchedules", label: "AMC Billing Schedules", match: (x) => Number(x.order_id) === oid || ownedAmcIds.has(Number(x.amc_contract_id)) },

    { key: "serviceOrders", label: "Service Orders", match: (x) => ownedServiceOrderIds.has(Number(x.id)) },
    { key: "serviceOrderReassignments", label: "Service Reassignments", match: (x) => ownedServiceOrderIds.has(Number(x.service_order_id)) },
    { key: "serviceOrderVisits", label: "Service Engineer Visits", match: (x) => Number(x.order_id) === oid || ownedServiceOrderIds.has(Number(x.service_order_id)) },
    { key: "serviceOrderSpares", label: "Service Spares", match: (x) => Number(x.order_id) === oid || ownedServiceOrderIds.has(Number(x.service_order_id)) },
    { key: "plcScadaBackups", label: "PLC/SCADA Backups", match: (x) => Number(x.order_id) === oid || ownedServiceOrderIds.has(Number(x.service_order_id)) },
    { key: "serviceClosureOtps", label: "Service Closure OTPs", match: (x) => ownedServiceOrderIds.has(Number(x.service_order_id)) },
    { key: "serviceOrderCharges", label: "Service Order Charges", match: (x) => Number(x.order_id) === oid || ownedServiceOrderIds.has(Number(x.service_order_id)) },
    { key: "serviceTickets", label: "Service Tickets", match: (x) => ownedTicketIds.has(Number(x.id)) },
    { key: "serviceUpdates", label: "Service Ticket Updates", match: (x) => Number(x.order_id) === oid || ownedTicketIds.has(Number(x.ticket_id)) },
    { key: "serviceAttachments", label: "Service Ticket Attachments", match: (x) => Number(x.order_id) === oid || ownedTicketIds.has(Number(x.ticket_id)) },
    { key: "commissioningReports", label: "Commissioning Reports", match: (x) => Number(x.order_id) === oid },

    { key: "projectTasks", label: "Project Tasks", match: (x) => Number(x.order_id) === oid },
    { key: "moms", label: "Minutes of Meeting", match: (x) => Number(x.order_id) === oid },
    { key: "timesheets", label: "Timesheets", match: (x) => Number(x.order_id) === oid },
    { key: "documents", label: "Order Documents", match: (x) => ownedDocIds.has(Number(x.id)) },
    { key: "documentVersions", label: "Order Document Versions", match: (x) => ownedDocIds.has(Number(x.document_id)) },
    { key: "orderPoDocuments", label: "Customer PO Documents", match: (x) => Number(x.order_id) === oid },
    { key: "orderSupportingDocuments", label: "Supporting Documents", match: (x) => Number(x.order_id) === oid },
    { key: "orderWorkflowHistory", label: "Workflow Stage History", match: (x) => Number(x.order_id) === oid },
    { key: "qrTokens", label: "QR Panel Tokens", match: (x) => Number(x.order_id) === oid || (String(x.entity_type || "").toUpperCase() === "ORDER" && Number(x.entity_id) === oid) },
    { key: "internalTasks", label: "Internal Tasks", match: (x) => Number(x.order_id) === oid },
    { key: "notifications", label: "Order Notifications", match: (x) => Number(x.order_id) === oid },
    { key: "slaEscalationLogs", label: "SLA Escalation Logs", match: (x) => Number(x.order_id) === oid },
  ];

  const linkedQuotations = (db.quotations || []).filter(
    (q) => Number(q.converted_order_id) === oid || Number(q.order_id) === oid
  );

  return { specs, linkedQuotations };
}

function movementSignedDelta(sm) {
  if (sm.qty_change !== undefined && sm.qty_change !== null && sm.qty_change !== "") {
    return Number(sm.qty_change || 0);
  }
  const qty = Math.abs(Number(sm.quantity || 0));
  const mType = String(sm.movement_type || sm.type || "").toUpperCase();
  if (["ISSUE", "DISPATCH_OUT", "MFG_RM_ISSUE", "OUT"].includes(mType)) return -qty;
  return qty;
}

function previewOrderCascade(order) {
  if (!order) return { cascades: [], null_backrefs: [], notes: [] };
  const { specs, linkedQuotations } = buildOrderScope(order);

  const cascades = [];
  let hasStockImpact = false;
  for (const sp of specs) {
    const arr = db[sp.key];
    if (!Array.isArray(arr) || arr.length === 0) continue;
    const count = arr.filter(sp.match).length;
    if (count > 0) {
      cascades.push({ key: sp.key, label: sp.label, count });
      if (sp.key === "stockMovements" || sp.key === "orderStockReservations") {
        hasStockImpact = true;
      }
    }
  }

  const null_backrefs = [];
  if (linkedQuotations.length > 0) {
    null_backrefs.push({
      collection: "quotations",
      label: "Linked Quotations (converted order link cleared)",
      count: linkedQuotations.length,
    });
  }

  const notes = [];
  if (cascades.length > 0) {
    notes.push("All linked transactions across Purchase, Stores, Production, Dispatch, Accounts, Service/AMC, and Documents will be deleted automatically with this order.");
  }
  if (hasStockImpact) {
    notes.push("Inventory physical and reserved stock changes created by this order will be reversed cleanly (and re-applied on Undo/Restore).");
  }

  return { cascades, null_backrefs, notes };
}

function cascadeDeleteOrderTransactions(order) {
  const { specs, linkedQuotations } = buildOrderScope(order);
  const cascaded_records = {};
  const cascade_summary = [];
  let total_cascaded = 0;

  for (const sp of specs) {
    const arr = db[sp.key];
    if (!Array.isArray(arr) || arr.length === 0) continue;
    const matched = [];
    const kept = [];
    for (const row of arr) {
      if (sp.match(row)) matched.push(row);
      else kept.push(row);
    }
    if (matched.length > 0) {
      db[sp.key] = kept;
      cascaded_records[sp.key] = matched;
      cascade_summary.push({ key: sp.key, label: sp.label, count: matched.length });
      total_cascaded += matched.length;
    }
  }

  // Reverse physical stock impacts from deleted stockMovements (plus any approved challans lacking movements)
  const stockDeltaByItem = new Map();
  const movedRefs = new Set();
  for (const sm of cascaded_records.stockMovements || []) {
    const ref = String(sm.ref_no || sm.reference || "").trim();
    if (ref) movedRefs.add(ref);
    const iid = Number(sm.item_id);
    if (!iid) continue;
    const delta = movementSignedDelta(sm);
    if (delta !== 0) {
      // To undo the movement's effect, subtract delta from current_stock
      stockDeltaByItem.set(iid, Number(((stockDeltaByItem.get(iid) || 0) - delta).toFixed(4)));
    }
  }
  for (const ch of cascaded_records.challans || []) {
    if (String(ch.status || "").toUpperCase() !== "APPROVED") continue;
    if (movedRefs.has(String(ch.challan_no || "").trim())) continue;
    for (const it of ch.items || []) {
      const iid = Number(it.item_id);
      if (!iid) continue;
      const netIssued = Math.max(0, Number(it.quantity || 0) - Number(it.returned_qty ?? it.returned_quantity ?? 0));
      if (netIssued > 0) {
        stockDeltaByItem.set(iid, Number(((stockDeltaByItem.get(iid) || 0) + netIssued).toFixed(4)));
      }
    }
  }

  const stock_adjustments = [];
  const touchedInvIds = new Set();
  for (const [iid, deltaToUndo] of stockDeltaByItem.entries()) {
    const inv = (db.inventoryItems || []).find((i) => Number(i.id) === Number(iid));
    if (!inv || deltaToUndo === 0) continue;
    const prevStock = Number(inv.current_stock || 0);
    const nextStock = Math.max(0, Number((prevStock + deltaToUndo).toFixed(4)));
    const actualApplied = Number((nextStock - prevStock).toFixed(4));
    inv.current_stock = nextStock;
    stock_adjustments.push({ item_id: iid, delta_applied_on_delete: actualApplied });
    touchedInvIds.add(iid);
  }

  // Sync reserved_stock snapshot on every inventory item touched by deleted reservations or movements
  for (const r of cascaded_records.orderStockReservations || []) {
    if (r.inventory_item_id) touchedInvIds.add(Number(r.inventory_item_id));
  }
  for (const iid of touchedInvIds) {
    syncInventoryReservedSnapshot(iid);
  }

  // Clear quotation back-links cleanly & store previous values for Undo/Restore
  const null_backrefs = [];
  const oid = Number(order.id);
  for (const q of linkedQuotations) {
    const prev = {};
    if (Number(q.converted_order_id) === oid) {
      prev.converted_order_id = q.converted_order_id;
      q.converted_order_id = null;
    }
    if (Number(q.order_id) === oid) {
      prev.order_id = q.order_id;
      q.order_id = null;
    }
    if (Object.keys(prev).length > 0) {
      null_backrefs.push({ collection: "quotations", id: q.id, previous: prev });
    }
  }

  return {
    cascaded_records,
    stock_adjustments,
    null_backrefs,
    cascade_summary,
    total_cascaded,
  };
}

function restoreOrderCascade(binItem) {
  // 1. Restore the order itself
  if (binItem.snapshot) {
    const exists = (db.orders || []).some((o) => Number(o.id) === Number(binItem.snapshot.id));
    if (!exists) db.orders.unshift(binItem.snapshot);
  }

  // 2. Restore every cascaded child collection record (avoiding duplicate IDs)
  const cascaded = binItem.cascaded_records || {};
  const touchedInvIds = new Set();
  for (const [collKey, rows] of Object.entries(cascaded)) {
    if (!Array.isArray(rows) || rows.length === 0) continue;
    if (!Array.isArray(db[collKey])) db[collKey] = [];
    const existingIds = new Set(db[collKey].map((x) => x && x.id).filter((id) => id !== undefined && id !== null));
    // Push in original order without duplicating existing IDs
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (!row) continue;
      if (row.id !== undefined && row.id !== null && existingIds.has(row.id)) continue;
      db[collKey].unshift(row);
      if (collKey === "orderStockReservations" && row.inventory_item_id) {
        touchedInvIds.add(Number(row.inventory_item_id));
      }
    }
  }

  // 3. Reverse the stock adjustments that were applied at delete time
  for (const adj of binItem.stock_adjustments || []) {
    const inv = (db.inventoryItems || []).find((i) => Number(i.id) === Number(adj.item_id));
    if (!inv) continue;
    const prevStock = Number(inv.current_stock || 0);
    inv.current_stock = Math.max(0, Number((prevStock - Number(adj.delta_applied_on_delete || 0)).toFixed(4)));
    touchedInvIds.add(Number(adj.item_id));
  }
  for (const iid of touchedInvIds) {
    syncInventoryReservedSnapshot(iid);
  }

  // 4. Restore backrefs (e.g. quotation converted_order_id)
  for (const ref of binItem.null_backrefs || []) {
    const arr = db[ref.collection];
    if (!Array.isArray(arr)) continue;
    const row = arr.find((x) => Number(x.id) === Number(ref.id));
    if (row && ref.previous) {
      Object.assign(row, ref.previous);
    }
  }
}

function unlinkStoredFileSafely(relPath) {
  if (!relPath) return;
  try {
    const abs = readStoredFile(relPath);
    if (abs && fs.existsSync(abs)) {
      fs.unlinkSync(abs);
    }
  } catch {
    // Ignore file unlink failures so purge completes cleanly
  }
}

function purgeOrderCascade(binItem) {
  const cascaded = binItem.cascaded_records || {};
  const fileCollections = [
    "orderPoDocuments",
    "orderSupportingDocuments",
    "documents",
    "documentVersions",
    "drawings",
    "vendorInvoiceDocuments",
    "serviceAttachments",
    "amcDocuments",
  ];
  for (const key of fileCollections) {
    for (const row of cascaded[key] || []) {
      const rel = row.file_path || row.rel_path || row.stored_path;
      if (rel) unlinkStoredFileSafely(rel);
      if (Array.isArray(row.attachments)) {
        for (const att of row.attachments) {
          unlinkStoredFileSafely(att?.file_path || att?.rel_path || att?.stored_path);
        }
      }
    }
  }
  binItem.snapshot = null;
  binItem.cascaded_records = null;
  binItem.stock_adjustments = null;
  binItem.null_backrefs = null;
}

module.exports = {
  previewOrderCascade,
  cascadeDeleteOrderTransactions,
  restoreOrderCascade,
  purgeOrderCascade,
};
