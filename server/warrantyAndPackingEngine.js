"use strict";

const { db, nextId, nextSeq, addAudit, saveNow } = require("./store");
const { custById, userById } = require("./security");
const { buildPackingListData, normalizePackingItems, round2 } = require("./packingList");

function addMonthsExact(dateStr, months) {
  const clean = String(dateStr || "").slice(0, 10);
  const dt = clean ? new Date(`${clean}T00:00:00Z`) : new Date();
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  const target = new Date(dt.getTime());
  target.setUTCMonth(target.getUTCMonth() + Number(months || 12));
  target.setUTCDate(target.getUTCDate() - 1);
  return target.toISOString().slice(0, 10);
}

function buildAndSavePackingList({ dn = null, invoice = null, order = null, customer = null, payload = {}, ctx = {} } = {}) {
  db.packingLists = db.packingLists || [];
  const nowIso = new Date().toISOString();
  const resolvedOrd = order || (dn?.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(dn.order_id)) : null);
  const resolvedCust = customer || (resolvedOrd ? custById(resolvedOrd.customer_id) : null);
  const resolvedInv =
    invoice ||
    (dn?.invoice_id ? (db.invoices || []).find((i) => Number(i.id) === Number(dn.invoice_id)) : null) ||
    (resolvedOrd ? (db.invoices || []).find((i) => !i.deleted_at && Number(i.order_id) === Number(resolvedOrd.id) && i.status !== "CANCELLED") : null);

  const plData = buildPackingListData({
    dn: dn || payload,
    invoice: resolvedInv,
    order: resolvedOrd,
    customer: resolvedCust,
    settings: db.settings || {},
  });

  // Preserve explicit or generate formatted PL number when storing V2 record
  let plNo = payload.packing_list_no || dn?.packing_list_no || "";
  if (!plNo || /^\d+$/.test(String(plNo).trim())) {
    plNo = nextSeq("PACKING_LIST", resolvedOrd?.financial_year);
  }
  const displayPlNo = payload.packing_list_no || dn?.packing_list_no || plNo;

  const productSerials = [];
  if (Array.isArray(payload.product_serials) && payload.product_serials.length > 0) {
    productSerials.push(...payload.product_serials);
  } else if (Array.isArray(dn?.serial_nos) && dn.serial_nos.length > 0) {
    productSerials.push(...dn.serial_nos);
  } else if (dn?.id) {
    const linkedPs = (db.productSerials || []).filter((ps) => Number(ps.dispatch_id) === Number(dn.id));
    for (const ps of linkedPs) productSerials.push(ps.serial_no);
  }

  let packages = Array.isArray(payload.packages) && payload.packages.length > 0
    ? payload.packages.map((p, idx) => ({
        id: p.id || nextId(),
        package_no: p.package_no || `PKG-${String(idx + 1).padStart(2, "0")}`,
        dimensions: p.dimensions || "",
        net_weight_kg: round2(p.net_weight_kg ?? p.net_wt_kg ?? 0),
        gross_weight_kg: round2(p.gross_weight_kg ?? p.gross_wt_kg ?? p.net_weight_kg ?? 0),
        total_qty: Number(p.total_qty ?? p.qty ?? 0),
        serial_numbers: Array.isArray(p.serial_numbers) ? p.serial_numbers : [],
        items: Array.isArray(p.items) ? normalizePackingItems(p.items) : [],
        remarks: p.remarks || "",
      }))
    : null;

  if (!packages) {
    const netWt = round2(payload.net_weight_kg ?? dn?.net_weight_kg ?? plData.total_weight_kg);
    const grossWt = round2(payload.gross_weight_kg ?? dn?.gross_weight_kg ?? (netWt > 0 ? netWt * 1.05 : 0));
    const pkgCount = Math.max(1, Number(payload.total_packages ?? dn?.total_packages ?? plData.total_packings ?? 1));
    packages = [
      {
        id: nextId(),
        package_no: "PKG-01",
        dimensions: payload.dimensions || dn?.dimensions || "Standard Export Crating",
        net_weight_kg: netWt,
        gross_weight_kg: grossWt,
        total_qty: plData.items.reduce((s, i) => s + Number(i.quantity || 0), 0),
        serial_numbers: productSerials,
        items: plData.items,
        remarks: "",
      },
    ];
    if (pkgCount > 1 && plData.items.length >= pkgCount) {
      packages = plData.items.map((it, idx) => ({
        id: nextId(),
        package_no: `PKG-${String(idx + 1).padStart(2, "0")}`,
        dimensions: it.dimensions || payload.dimensions || "Standard Box",
        net_weight_kg: round2(it.total_wt_kg || 0),
        gross_weight_kg: round2((it.total_wt_kg || 0) * 1.05),
        total_qty: Number(it.quantity || 0),
        serial_numbers: it.serial_no ? it.serial_no.split(",").map((s) => s.trim()).filter(Boolean) : [],
        items: [it],
        remarks: it.packing_remarks || "",
      }));
    }
  }

  const totalPackages = Number(payload.total_packages ?? dn?.total_packages ?? packages.length);
  const netWeightKg = round2(payload.net_weight_kg ?? packages.reduce((s, p) => s + Number(p.net_weight_kg || 0), 0) ?? plData.total_weight_kg);
  const grossWeightKg = round2(payload.gross_weight_kg ?? packages.reduce((s, p) => s + Number(p.gross_weight_kg || 0), 0) ?? netWeightKg);
  const preparedUser = ctx?.user || (dn?.prepared_by ? userById(dn.prepared_by) : null) || (dn?.created_by ? userById(dn.created_by) : null);
  const approvedUser = payload.approved_by ? userById(payload.approved_by) : dn?.approved_by ? userById(dn.approved_by) : preparedUser;

  let existing = dn?.packing_list_id
    ? db.packingLists.find((p) => Number(p.id) === Number(dn.packing_list_id))
    : dn?.id
    ? db.packingLists.find((p) => Number(p.dn_id) === Number(dn.id))
    : null;

  const recordFields = {
    packing_list_no: plNo,
    display_packing_list_no: displayPlNo,
    dn_id: dn?.id || null,
    dn_no: dn?.dn_no || null,
    order_id: resolvedOrd?.id || null,
    so_no: resolvedOrd?.order_no || null,
    customer_po_no: resolvedOrd?.customer_po_no || payload.customer_po_no || "",
    customer_id: resolvedCust?.id || resolvedOrd?.customer_id || null,
    customer_name: resolvedCust?.name || plData.buyer?.raw_name || "",
    end_customer: resolvedOrd?.end_customer || payload.end_customer || "",
    project_name: resolvedOrd?.project_name || payload.project_name || "",
    invoice_id: resolvedInv?.id || null,
    invoice_no: resolvedInv?.invoice_no || plData.invoice_no || "",
    total_packages: totalPackages,
    net_weight_kg: netWeightKg,
    gross_weight_kg: grossWeightKg,
    dispatch_date: dn?.dispatch_date || payload.dispatch_date || nowIso.slice(0, 10),
    prepared_by: preparedUser?.id || null,
    prepared_by_name: preparedUser?.full_name || "Dispatch Store",
    approved_by: approvedUser?.id || null,
    approved_by_name: approvedUser?.full_name || "Authorized Signatory",
    status: payload.status || "FINALIZED",
    product_serials: productSerials,
    packages,
    items: plData.items,
    consignor: plData.consignor,
    consignee: plData.consignee,
    buyer: plData.buyer,
    transporter: dn?.transporter || payload.transporter || "",
    lr_no: dn?.lr_no || payload.lr_no || "",
    vehicle_no: dn?.vehicle_no || payload.vehicle_no || "",
    updated_at: nowIso,
  };

  if (existing) {
    Object.assign(existing, recordFields);
  } else {
    existing = {
      id: nextId(),
      created_at: nowIso,
      ...recordFields,
    };
    db.packingLists.unshift(existing);
  }

  if (dn) {
    dn.packing_list_id = existing.id;
    if (!dn.packing_list_no) dn.packing_list_no = displayPlNo;
    dn.net_weight_kg = netWeightKg;
    dn.gross_weight_kg = grossWeightKg;
    dn.total_packages = totalPackages;
    dn.prepared_by = existing.prepared_by;
    dn.approved_by = existing.approved_by;
  }

  saveNow();
  return existing;
}

function resolveWarrantyStartDate({ policyBasis, order, invoice, dispatch, commissioning, customStartDate }) {
  const basis = String(policyBasis || order?.warranty_start_policy || "DISPATCH").toUpperCase();
  const today = new Date().toISOString().slice(0, 10);

  if (basis === "CUSTOM" && (customStartDate || order?.warranty_custom_start_date)) {
    return { basis, start_date: String(customStartDate || order.warranty_custom_start_date).slice(0, 10) };
  }
  if (basis === "INVOICE" && (invoice?.invoice_date || invoice?.created_at)) {
    return { basis, start_date: String(invoice.invoice_date || invoice.created_at).slice(0, 10) };
  }
  if (basis === "COMMISSIONING" && (commissioning?.commissioning_date || commissioning?.completed_at || commissioning?.created_at)) {
    return { basis, start_date: String(commissioning.commissioning_date || commissioning.completed_at || commissioning.created_at).slice(0, 10) };
  }
  if (basis === "DELIVERY" && (dispatch?.delivery_date || dispatch?.dispatch_date)) {
    return { basis, start_date: String(dispatch.delivery_date || dispatch.dispatch_date).slice(0, 10) };
  }
  if (dispatch?.dispatch_date || dispatch?.created_at) {
    return { basis: basis || "DISPATCH", start_date: String(dispatch.dispatch_date || dispatch.created_at).slice(0, 10) };
  }
  if (invoice?.invoice_date) {
    return { basis, start_date: String(invoice.invoice_date).slice(0, 10) };
  }
  return { basis, start_date: today };
}

function generateWarrantyCertificate({
  order = null,
  workOrder = null,
  productSerial = null,
  invoice = null,
  dispatch = null,
  payload = {},
  ctx = {},
} = {}) {
  db.warrantyCertificates = db.warrantyCertificates || [];
  db.warrantyPolicies = db.warrantyPolicies || [];
  const nowIso = new Date().toISOString();

  const resolvedOrder = order || (payload.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(payload.order_id) && !o.deleted_at) : null);
  const resolvedSerial =
    productSerial ||
    (payload.product_serial_id ? (db.productSerials || []).find((ps) => Number(ps.id) === Number(payload.product_serial_id)) : null) ||
    (payload.product_serial_no ? (db.productSerials || []).find((ps) => String(ps.serial_no).toLowerCase() === String(payload.product_serial_no).trim().toLowerCase()) : null);

  const resolvedWo =
    workOrder ||
    (resolvedSerial?.work_order_id ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(resolvedSerial.work_order_id)) : null) ||
    (payload.work_order_id ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(payload.work_order_id)) : null) ||
    (resolvedOrder ? (db.manufacturingWorkOrders || []).find((w) => Number(w.order_id) === Number(resolvedOrder.id)) : null);

  const resolvedInv =
    invoice ||
    (payload.invoice_id ? (db.invoices || []).find((i) => Number(i.id) === Number(payload.invoice_id)) : null) ||
    (resolvedSerial?.invoice_id ? (db.invoices || []).find((i) => Number(i.id) === Number(resolvedSerial.invoice_id)) : null) ||
    (resolvedOrder ? (db.invoices || []).find((i) => !i.deleted_at && Number(i.order_id) === Number(resolvedOrder.id) && i.status !== "CANCELLED") : null);

  const resolvedDn =
    dispatch ||
    (payload.dispatch_id ? (db.dispatchNotes || []).find((d) => Number(d.id) === Number(payload.dispatch_id)) : null) ||
    (resolvedSerial?.dispatch_id ? (db.dispatchNotes || []).find((d) => Number(d.id) === Number(resolvedSerial.dispatch_id)) : null) ||
    (resolvedOrder ? (db.dispatchNotes || []).find((d) => !d.deleted_at && Number(d.order_id) === Number(resolvedOrder.id)) : null);

  const cust = resolvedOrder
    ? custById(resolvedOrder.customer_id)
    : payload.customer_id
    ? custById(payload.customer_id)
    : null;

  const comm = resolvedOrder
    ? (db.commissioningReports || []).find((c) => Number(c.order_id) === Number(resolvedOrder.id))
    : null;

  const productName = payload.product_name || resolvedSerial?.product_name || resolvedWo?.product_name || resolvedOrder?.items?.[0]?.description || resolvedOrder?.project_name || "Equipment";
  const productModel = payload.product_model || resolvedSerial?.product_model || resolvedWo?.product_model || resolvedOrder?.items?.[0]?.panel_type || "";
  const productSerialNo = payload.product_serial_no || resolvedSerial?.serial_no || "";

  // Duplicate prevention guard unless authorized revision is requested
  const existingLatest = db.warrantyCertificates.find((wc) => {
    if (wc.is_latest === false) return false;
    if (resolvedSerial && wc.product_serial_id && Number(wc.product_serial_id) === Number(resolvedSerial.id)) return true;
    if (productSerialNo && wc.product_serial_no && String(wc.product_serial_no).toLowerCase() === String(productSerialNo).toLowerCase()) return true;
    if (!productSerialNo && resolvedOrder && Number(wc.order_id) === Number(resolvedOrder.id) && String(wc.product_name || "").toLowerCase() === String(productName).toLowerCase()) return true;
    return false;
  });

  if (existingLatest && !payload.create_revision) {
    return {
      ok: false,
      status: 409,
      duplicate: true,
      existing_certificate: existingLatest,
      detail: `Warranty Certificate ${existingLatest.certificate_no} already exists for ${productSerialNo || productName}. Request an authorized revision to supersede it.`,
    };
  }

  let revisionNo = 0;
  let parentCertId = null;
  let baseCertNo = null;
  if (existingLatest && payload.create_revision) {
    const canRevise = Boolean(ctx?.isAdmin?.() || ctx?.can?.("warranty", "approve") || ctx?.can?.("warranty", "edit"));
    if (!canRevise) {
      return { ok: false, status: 403, detail: "Authorized permission required to issue a Warranty Certificate revision" };
    }
    const reason = String(payload.revision_reason || "").trim();
    if (!reason) {
      return { ok: false, status: 400, detail: "Revision reason is mandatory when creating a revised Warranty Certificate" };
    }
    existingLatest.is_latest = false;
    existingLatest.status = "SUPERSEDED";
    existingLatest.updated_at = nowIso;
    revisionNo = Number(existingLatest.revision_no || 0) + 1;
    parentCertId = existingLatest.id;
    baseCertNo = String(existingLatest.certificate_no).replace(/-R\d+$/, "");
  }

  const defaultPolicy = db.warrantyPolicies.find((p) => p.is_default) || db.warrantyPolicies[0];
  const policyBasis = String(payload.start_policy || resolvedOrder?.warranty_start_policy || defaultPolicy?.start_basis || "DISPATCH").toUpperCase();
  const periodMonths = Number(payload.warranty_period_months ?? resolvedOrder?.warranty_period_months ?? defaultPolicy?.duration_months ?? 12);

  const startResolution = resolveWarrantyStartDate({
    policyBasis,
    order: resolvedOrder,
    invoice: resolvedInv,
    dispatch: resolvedDn,
    commissioning: comm,
    customStartDate: payload.warranty_start_date,
  });

  const warrantyStartDate = payload.warranty_start_date ? String(payload.warranty_start_date).slice(0, 10) : startResolution.start_date;
  const warrantyExpiryDate = payload.warranty_expiry_date ? String(payload.warranty_expiry_date).slice(0, 10) : addMonthsExact(warrantyStartDate, periodMonths);
  const termsText = payload.terms_conditions || resolvedOrder?.warranty_terms || defaultPolicy?.terms_text || "12 months standard warranty against manufacturing defects.";

  // Gather component traceability (from serialAllocations, else BOM)
  let components = [];
  if (resolvedSerial) {
    components = (db.serialAllocations || [])
      .filter((sa) => sa.status === "ACTIVE" && Number(sa.product_serial_id) === Number(resolvedSerial.id))
      .map((sa) => ({
        material_code: sa.material_code || "",
        material_description: sa.material_description,
        component_model: sa.model_number || "",
        manufacturer: sa.manufacturer || sa.brand || "",
        material_serial_number: sa.material_serial_number || sa.batch_number || "-",
        supplier_ref: sa.supplier_invoice_grn_ref || "",
      }));
  }
  if (components.length === 0 && resolvedWo) {
    const bom = resolvedWo.bom_id ? (db.boms || []).find((b) => Number(b.id) === Number(resolvedWo.bom_id)) : null;
    const bomItems = (resolvedWo.bom_items?.length ? resolvedWo.bom_items : bom?.items) || [];
    components = bomItems.slice(0, 20).map((bi) => ({
      material_code: bi.item_code || "",
      material_description: bi.description || bi.name || "",
      component_model: bi.part_no || bi.model || "",
      manufacturer: bi.make || "",
      material_serial_number: "As built",
      supplier_ref: "",
    }));
  }

  const rawCertNo = baseCertNo ? `${baseCertNo}-R${revisionNo}` : nextSeq("WARRANTY", resolvedOrder?.financial_year);
  const cert = {
    id: nextId(),
    certificate_no: rawCertNo,
    revision_no: revisionNo,
    parent_certificate_id: parentCertId,
    revision_reason: payload.revision_reason || null,
    is_latest: true,
    order_id: resolvedOrder?.id || null,
    so_no: resolvedOrder?.order_no || payload.so_no || "",
    customer_po_no: resolvedOrder?.customer_po_no || payload.customer_po_no || "",
    customer_id: cust?.id || resolvedOrder?.customer_id || null,
    customer_name: cust?.name || payload.customer_name || "",
    project_name: resolvedOrder?.project_name || payload.project_name || "",
    work_order_id: resolvedWo?.id || null,
    work_order_no: resolvedWo?.work_order_no || "",
    bom_id: resolvedWo?.bom_id || null,
    product_name: productName,
    product_model: productModel,
    product_serial_id: resolvedSerial?.id || null,
    product_serial_no: productSerialNo,
    invoice_id: resolvedInv?.id || null,
    invoice_no: resolvedInv?.invoice_no || "",
    invoice_date: resolvedInv?.invoice_date || "",
    dispatch_id: resolvedDn?.id || null,
    dn_no: resolvedDn?.dn_no || "",
    dispatch_date: resolvedDn?.dispatch_date || "",
    start_policy: startResolution.basis,
    warranty_start_date: warrantyStartDate,
    warranty_period_months: periodMonths,
    warranty_expiry_date: warrantyExpiryDate,
    terms_conditions: termsText,
    authorized_signatory: payload.authorized_signatory || ctx?.user?.full_name || "Quality & Service Head",
    components,
    status: "ACTIVE",
    generated_by: ctx?.user?.id || null,
    generated_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  };

  db.warrantyCertificates.unshift(cert);
  if (resolvedSerial) {
    resolvedSerial.warranty_cert_id = cert.id;
    resolvedSerial.updated_at = nowIso;
  }
  if (resolvedDn && !resolvedDn.warranty_cert_id) {
    resolvedDn.warranty_cert_id = cert.id;
  }

  addAudit(
    ctx?.user,
    "warranty",
    revisionNo > 0 ? "REVISE_CERTIFICATE" : "GENERATE_CERTIFICATE",
    cert.certificate_no,
    resolvedOrder?.order_no || null,
    parentCertId ? { parent_certificate_id: parentCertId } : null,
    { serial_no: productSerialNo, start_policy: cert.start_policy, expiry: cert.warranty_expiry_date },
    cert.revision_reason || "Warranty Certificate generated",
    ctx?.ip
  );
  saveNow();
  return { ok: true, certificate: cert };
}

module.exports = {
  addMonthsExact,
  buildAndSavePackingList,
  resolveWarrantyStartDate,
  generateWarrantyCertificate,
};
