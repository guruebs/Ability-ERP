"use strict";

function formatDisplayDate(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  return s;
}

function round2(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function formatWeight(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num === 0) return "";
  return num.toFixed(2);
}

function normalizePackingItems(rawItems = []) {
  return (Array.isArray(rawItems) ? rawItems : []).map((it, idx) => {
    const qty = Number(it.quantity ?? it.qty ?? 0);
    const unit = String(it.unit || "Nos").trim() || "Nos";
    const unitWtRaw = it.unit_wt_kg ?? it.unit_weight ?? it.unit_wt ?? "";
    const unitWt = unitWtRaw === "" || unitWtRaw === null || unitWtRaw === undefined ? null : round2(unitWtRaw);
    const totalWtRaw = it.total_wt_kg ?? it.total_weight ?? it.total_wt ?? "";
    let totalWt = totalWtRaw === "" || totalWtRaw === null || totalWtRaw === undefined ? null : round2(totalWtRaw);
    if (totalWt === null && unitWt !== null) {
      const unitLower = unit.toLowerCase();
      if (["mtr", "mtr.", "m", "lot", "ls", "set"].includes(unitLower)) {
        totalWt = round2(unitWt);
      } else {
        totalWt = round2((qty || 1) * unitWt);
      }
    }
    return {
      id: it.id || idx + 1,
      line_no: it.line_no || idx + 1,
      item_code: String(it.item_code || "").trim(),
      description: String(it.description || "").trim(),
      quantity: Number.isFinite(qty) ? qty : 0,
      unit,
      unit_wt_kg: unitWt,
      total_wt_kg: totalWt,
      serial_no: String(it.serial_no || it.serial_nos || "").trim(),
      package_no: String(it.package_no || "").trim(),
      dimensions: String(it.dimensions || "").trim(),
      packing_remarks: String(it.packing_remarks || it.remarks || "").trim(),
    };
  });
}

function detectUniformUnit(items) {
  const units = Array.from(
    new Set(
      (items || [])
        .map((it) => String(it.unit || "").trim())
        .filter(Boolean)
    )
  );
  if (units.length === 1) return units[0];
  if (units.length > 1) return "Unit";
  return "Nos";
}

function buildCustomerAddress(cust) {
  if (!cust) return "";
  return [cust.address, cust.city, cust.state, cust.pincode, cust.country || (cust.address || cust.city ? "India" : "")]
    .filter((x) => String(x || "").trim())
    .join(", ");
}

function buildPackingListData({ dn = null, invoice = null, order = null, customer = null, settings = {} } = {}) {
  const srcItems =
    (Array.isArray(dn?.items) && dn.items.length > 0 ? dn.items : null) ||
    (Array.isArray(invoice?.items) && invoice.items.length > 0 ? invoice.items : null) ||
    (Array.isArray(order?.items) ? order.items : []);

  const items = normalizePackingItems(srcItems);
  const totalWeightKg = round2(items.reduce((sum, it) => sum + Number(it.total_wt_kg || 0), 0));

  const pkgCountRaw = dn?.total_packages ?? dn?.total_packings ?? (items.length > 0 ? items.length : 0);
  const totalPackings = Math.max(0, Number(pkgCountRaw || 0));

  const companyName = settings.company_name || "Ability Automation Solutions Pvt. Ltd.";
  const companyAddress = settings.company_address || "";
  const companyGstin = settings.company_gstin || "";

  const custFullAddr = buildCustomerAddress(customer);
  const buyerName = dn?.buyer_name || customer?.name || "";
  const buyerAddress = dn?.buyer_address || custFullAddr;
  const buyerGstin = dn?.buyer_gstin || customer?.gstin || "";

  const consigneeName = dn?.consignee_name || customer?.contact_person || customer?.name || "";
  const consigneeAddress = dn?.consignee_address || dn?.dispatch_address || custFullAddr;
  const consigneeGstin = dn?.consignee_gstin || customer?.gstin || "";
  const consigneeContact = dn?.consignee_contact || customer?.contact_person || "";
  const consigneePhone = dn?.consignee_phone || customer?.contact_phone || "";

  const invoiceNo = dn?.invoice_no || invoice?.invoice_no || dn?.dn_no || order?.order_no || "";
  const invoiceDateRaw = dn?.invoice_date || invoice?.invoice_date || dn?.dispatch_date || "";

  const packingListNo = String(dn?.packing_list_no || invoice?.packing_list_no || "1").trim() || "1";
  const packageUnit = String(dn?.package_unit || (detectUniformUnit(items) === "Mtr" || detectUniformUnit(items) === "Mtr." ? "Roll" : "Nos")).trim();
  const netWeightKg = round2(dn?.net_weight_kg ?? totalWeightKg);
  const grossWeightKg = round2(dn?.gross_weight_kg ?? (netWeightKg > 0 ? netWeightKg : totalWeightKg));
  const serialSet = new Set();
  for (const it of items) {
    if (it.serial_no) {
      it.serial_no.split(",").map((s) => s.trim()).filter(Boolean).forEach((s) => serialSet.add(s));
    }
  }
  if (Array.isArray(dn?.product_serials)) {
    dn.product_serials.forEach((s) => { if (s) serialSet.add(String(s).trim()); });
  }

  return {
    packing_list_no: packingListNo,
    dn_id: dn?.id || null,
    dn_no: dn?.dn_no || null,
    order_id: order?.id || dn?.order_id || invoice?.order_id || null,
    order_no: order?.order_no || dn?.so_no || null,
    customer_po_no: order?.customer_po_no || dn?.customer_po_no || "",
    end_customer: order?.end_customer || dn?.end_customer || "",
    project_name: order?.project_name || dn?.project_name || "",
    dispatch_date: dn?.dispatch_date || "",
    dispatch_date_display: formatDisplayDate(dn?.dispatch_date || ""),
    invoice_id: invoice?.id || null,
    invoice_no: invoiceNo,
    invoice_date: invoiceDateRaw ? String(invoiceDateRaw).slice(0, 10) : "",
    invoice_date_display: formatDisplayDate(invoiceDateRaw),
    consignor: {
      name: companyName.startsWith("M/s") ? companyName : `M/s ${companyName}`,
      raw_name: companyName,
      address: companyAddress,
      gstin: companyGstin,
    },
    consignee: {
      name: consigneeName,
      address: consigneeAddress,
      gstin: consigneeGstin,
      contact_person: consigneeContact,
      mobile: consigneePhone,
    },
    buyer: {
      name: buyerName ? (buyerName.startsWith("M/s") ? buyerName : `M/s ${buyerName}`) : "",
      raw_name: buyerName,
      address: buyerAddress,
      gstin: buyerGstin,
    },
    qty_unit_header: detectUniformUnit(items),
    package_unit: packageUnit,
    total_packings: totalPackings,
    total_packings_padded: String(totalPackings).padStart(2, "0"),
    total_weight_kg: totalWeightKg,
    total_weight_display: totalWeightKg.toFixed(2),
    net_weight_kg: netWeightKg,
    gross_weight_kg: grossWeightKg,
    product_serials: Array.from(serialSet),
    packages: Array.isArray(dn?.packages) ? dn.packages : [],
    prepared_by_name: dn?.prepared_by_name || "",
    approved_by_name: dn?.approved_by_name || "",
    transporter: dn?.transporter || "",
    lr_no: dn?.lr_no || "",
    vehicle_no: dn?.vehicle_no || "",
    items,
  };
}

module.exports = {
  formatDisplayDate,
  formatWeight,
  round2,
  normalizePackingItems,
  detectUniformUnit,
  buildPackingListData,
};
