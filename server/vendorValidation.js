"use strict";

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function round2(n) {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

function validateVendorRegistrationPayload(b = {}) {
  const errors = [];
  if (!String(b.company_name || "").trim()) errors.push("Company / Business Name is required");
  if (!String(b.business_type || "").trim()) errors.push("Business Type is required");
  if (!String(b.registered_address || "").trim()) errors.push("Registered Office Address is required");
  if (!String(b.city || "").trim()) errors.push("City is required");
  if (!String(b.state || "").trim()) errors.push("State is required");
  if (!/^[0-9A-Za-z\s-]{4,12}$/.test(String(b.pincode || "").trim())) errors.push("Valid PIN Code is required");
  if (!String(b.country || "").trim()) errors.push("Country is required");
  if (!String(b.contact_person || "").trim()) errors.push("Contact Person Name is required");
  if (!String(b.designation || "").trim()) errors.push("Designation is required");
  const mobile = String(b.mobile || "").replace(/\s+/g, "");
  if (mobile.length < 8 || !/^[+0-9()-]{8,18}$/.test(mobile)) errors.push("Valid Mobile Number is required");
  const email = String(b.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) errors.push("Valid Email Address is required");

  const pan = String(b.pan_number || "").trim().toUpperCase();
  if (!PAN_RE.test(pan)) errors.push("Valid 10-character PAN Number is required (e.g. ABCDE1234F)");

  const gstStatus = String(b.gst_status || "").trim().toUpperCase();
  if (!["REGISTERED", "UNREGISTERED", "COMPOSITION", "EXEMPT"].includes(gstStatus)) {
    errors.push("GST Registration Status is required");
  }
  const gstin = String(b.gstin || "").trim().toUpperCase();
  if (["REGISTERED", "COMPOSITION"].includes(gstStatus)) {
    if (!GSTIN_RE.test(gstin)) errors.push("Valid 15-character GSTIN is required");
    if (!String(b.gst_address || "").trim()) errors.push("Registered GST Address is required");
  }

  if (!String(b.account_holder_name || "").trim()) errors.push("Account Holder Name is required");
  if (!String(b.bank_name || "").trim()) errors.push("Bank Name is required");
  if (!String(b.branch_name || "").trim()) errors.push("Branch Name is required");
  const accNo = String(b.account_number || "").trim();
  if (!/^[0-9]{6,22}$/.test(accNo)) errors.push("Valid numeric Bank Account Number (6-22 digits) is required");
  const ifsc = String(b.ifsc_code || "").trim().toUpperCase();
  if (!IFSC_RE.test(ifsc)) errors.push("Valid 11-character IFSC Code is required (e.g. HDFC0000123)");
  if (!String(b.account_type || "").trim()) errors.push("Account Type is required");

  if (!String(b.nature_of_business || "").trim()) errors.push("Nature of Business is required");
  if (!String(b.products_services || "").trim()) errors.push("Products / Services Offered is required");
  const msme = Boolean(b.msme_registered === true || b.msme_registered === "true" || b.msme_registered === "Yes");
  if (msme && !String(b.udyam_number || "").trim()) {
    errors.push("Udyam Registration Number is required when MSME is Yes");
  }
  if (!b.declaration_accepted) errors.push("Declaration must be accepted before submitting");

  return errors;
}

function validateVendorInvoiceSubmission({
  vendor,
  payload = {},
  existingInvoices = [],
  purchaseOrders = [],
  attachments = [],
  requirePoByDefault = true,
}) {
  const errors = [];
  if (!vendor || vendor.deleted_at) {
    return ["Vendor account does not exist"];
  }
  if (vendor.is_active === false || String(vendor.status || "APPROVED").toUpperCase() === "SUSPENDED") {
    return ["Vendor account is inactive or suspended. Contact Purchase/Admin."];
  }
  if (vendor.onboarding_status && String(vendor.onboarding_status).toUpperCase() !== "APPROVED") {
    return ["Vendor registration is not approved yet"];
  }

  const invNo = String(payload.invoice_number || "").trim();
  if (!invNo) errors.push("Invoice Number is required");
  else {
    const dup = existingInvoices.find(
      (i) =>
        !i.deleted_at &&
        Number(i.vendor_id) === Number(vendor.id) &&
        Number(i.id) !== Number(payload.id || 0) &&
        !["REJECTED", "CANCELLED"].includes(String(i.status || "").toUpperCase()) &&
        String(i.invoice_number || "").trim().toLowerCase() === invNo.toLowerCase()
    );
    if (dup) errors.push(`Duplicate Invoice Number "${invNo}" already exists (${dup.erp_invoice_ref})`);
  }

  const invDate = String(payload.invoice_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invDate)) {
    errors.push("Valid Invoice Date (YYYY-MM-DD) is required");
  } else {
    const dt = new Date(`${invDate}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) errors.push("Invalid Invoice Date");
    const maxFuture = Date.now() + 7 * 86400000;
    if (dt.getTime() > maxFuture) errors.push("Invoice Date cannot be more than 7 days in the future");
  }

  const invType = String(payload.invoice_type || "PO_BASED").trim().toUpperCase();
  const poMandatory = invType === "PO_BASED" || (requirePoByDefault && invType !== "NON_PO" && invType !== "ADVANCE_NO_PO");
  const poNumber = String(payload.po_number || "").trim();
  let matchedPo = null;
  if (poMandatory || poNumber) {
    if (!poNumber) {
      errors.push("Purchase Order Number is mandatory for this invoice type");
    } else {
      matchedPo = purchaseOrders.find(
        (p) =>
          !p.deleted_at &&
          Number(p.vendor_id) === Number(vendor.id) &&
          (String(p.po_no || "").trim().toLowerCase() === poNumber.toLowerCase() || Number(p.id) === Number(payload.po_id || 0))
      );
      if (!matchedPo) {
        errors.push(`Purchase Order "${poNumber}" was not found for your vendor code`);
      } else if (["DRAFT", "REJECTED", "CANCELLED"].includes(String(matchedPo.status || "").toUpperCase())) {
        errors.push(`Purchase Order "${matchedPo.po_no}" is in ${matchedPo.status} status and cannot be billed`);
      }
    }
  }

  const basic = round2(payload.basic_amount);
  const cgst = round2(payload.cgst_amount);
  const sgst = round2(payload.sgst_amount);
  const igst = round2(payload.igst_amount);
  const other = round2(payload.other_charges);
  const tds = round2(payload.tds_amount);
  const total = round2(payload.total_amount);

  if (!(basic > 0)) errors.push("Invoice Basic Amount must be greater than 0");
  if (cgst < 0 || sgst < 0 || igst < 0 || other < 0 || tds < 0) errors.push("Tax, charges, and TDS cannot be negative");
  if (igst > 0 && (cgst > 0 || sgst > 0)) errors.push("Cannot combine IGST with CGST/SGST on the same invoice");

  const expectedNet = round2(basic + cgst + sgst + igst + other - tds);
  const expectedGross = round2(basic + cgst + sgst + igst + other);
  if (Math.abs(total - expectedNet) > 0.5 && Math.abs(total - expectedGross) > 0.5) {
    errors.push(`Total Invoice Amount (${total.toFixed(2)}) does not match Basic + Taxes + Charges - TDS (${expectedNet.toFixed(2)})`);
  }

  const hasPdf = attachments.some((a) => String(a.doc_role || "").toUpperCase() === "INVOICE_PDF");
  if (!hasPdf) errors.push("Invoice PDF attachment is required");

  return { errors, matchedPo, computedGross: expectedGross, computedNet: expectedNet };
}

function checkApprovalAuthority({ user, role, dept, amount, limitsConfig = {} }) {
  const amt = round2(amount);
  const deptCode = String(dept?.code || "").toUpperCase();
  const roleName = String(role?.name || "");
  if (roleName === "Managing Director" || roleName === "System Administrator" || deptCode === "MGT" || deptCode === "ITA") {
    return { allowed: true, limit: null };
  }
  const roleLimitRaw = limitsConfig[roleName];
  if (roleLimitRaw === null || roleLimitRaw === undefined || roleLimitRaw === "") {
    if (String(role?.level || "").toUpperCase() === "HEAD") {
      const defaultHeadLimit = Number(limitsConfig.default_head_limit || 500000);
      return amt <= defaultHeadLimit
        ? { allowed: true, limit: defaultHeadLimit }
        : { allowed: false, limit: defaultHeadLimit, reason: `Amount exceeds your role approval limit of INR ${defaultHeadLimit.toLocaleString("en-IN")}` };
    }
    return { allowed: false, limit: 0, reason: "Your role does not have final payment approval authority" };
  }
  const numLimit = Number(roleLimitRaw);
  if (Number.isFinite(numLimit) && amt > numLimit) {
    return { allowed: false, limit: numLimit, reason: `Amount exceeds your approval limit of INR ${numLimit.toLocaleString("en-IN")}. Escalate to Managing Director.` };
  }
  return { allowed: true, limit: numLimit };
}

function checkSeparationOfDuties(requestedByUserId, approvingUserId) {
  if (Number(requestedByUserId) && Number(requestedByUserId) === Number(approvingUserId)) {
    return "Separation of duties: you cannot approve your own payment request";
  }
  return null;
}

module.exports = {
  PAN_RE,
  GSTIN_RE,
  IFSC_RE,
  EMAIL_RE,
  round2,
  validateVendorRegistrationPayload,
  validateVendorInvoiceSubmission,
  checkApprovalAuthority,
  checkSeparationOfDuties,
};
