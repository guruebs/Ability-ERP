"use strict";

const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const path = require("path");
const { db, nextId, nextSeq, getDefaultFyCode, saveUploadBuffer, readStoredFile, addAudit, scheduleSave, saveNow } = require("../store");
const { authRequired, requirePerm } = require("../security");
const { encryptSensitive, decryptSensitive, maskAccountNumber, validateUploadedDocument } = require("../vendorCrypto");
const { checkApprovalAuthority, checkSeparationOfDuties, round2 } = require("../vendorValidation");
const { sendVendorNotificationEmail, ensureEmailTemplatesInState } = require("../vendorMailer");
const { resolveRequestOrigin } = require("../qrHelper");

const router = express.Router();
router.use(authRequired);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function isAuthorisedVendorApprover(ctx) {
  if (ctx.isAdmin()) return true;
  return ctx.dept.code === "PUR" && ctx.can("vendor_onboarding", "approve");
}

function generateTempPassword() {
  const token = crypto.randomBytes(6).toString("base64url").replace(/[^a-zA-Z0-9]/g, "A");
  return `Vnd@${token.slice(0, 6)}9!`;
}

function serializeApplicationForAdmin(app, includeBankPlain = false) {
  const docs = (db.vendorDocuments || [])
    .filter((d) => !d.deleted_at && Number(d.application_id) === Number(app.id))
    .map((d) => ({
      id: d.id,
      doc_type: d.doc_type,
      original_filename: d.original_filename,
      mime_type: d.mime_type,
      file_size: d.file_size,
      uploaded_at: d.uploaded_at,
    }));
  const history = (db.vendorApprovalHistory || []).filter((h) => Number(h.application_id) === Number(app.id));
  const decryptedAcc = includeBankPlain ? decryptSensitive(app.account_number_enc) : "";
  const decryptedIfsc = includeBankPlain ? (decryptSensitive(app.ifsc_code_enc) || app.ifsc_code_plain || "") : (app.ifsc_code_plain || "");

  return {
    ...app,
    account_number_plain: includeBankPlain ? decryptedAcc : undefined,
    ifsc_code: decryptedIfsc,
    account_number_masked: app.account_number_masked || maskAccountNumber(decryptedAcc),
    documents: docs,
    history,
    tracking_path: `/vendor-register/status/${app.tracking_token}`,
  };
}

function computeInvoicePaymentSummary(inv) {
  const approvedAmt = round2(inv.approved_amount ?? inv.total_amount ?? 0);
  const previousPaid = round2(inv.paid_amount || 0);
  const pendingProposalAmt = round2(
    (db.vendorPayments || [])
      .filter((p) => !p.deleted_at && p.status === "PENDING_APPROVAL")
      .flatMap((p) => p.allocations || [])
      .filter((a) => Number(a.invoice_id) === Number(inv.id))
      .reduce((s, a) => s + Number(a.paid_amount || 0) + Number(a.other_deductions || 0), 0)
  );
  const outstanding = Math.max(0, round2(approvedAmt - previousPaid));
  return { approvedAmt, previousPaid, pendingProposalAmt, outstanding };
}

function serializeInvoiceForAdmin(inv) {
  const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(inv.vendor_id)) || null;
  const po = inv.po_id
    ? (db.purchaseOrders || []).find((p) => Number(p.id) === Number(inv.po_id))
    : inv.po_number
      ? (db.purchaseOrders || []).find((p) => !p.deleted_at && String(p.po_no || "").toLowerCase() === String(inv.po_number).toLowerCase())
      : null;
  const docs = (db.vendorInvoiceDocuments || [])
    .filter((d) => !d.deleted_at && Number(d.invoice_id) === Number(inv.id))
    .map((d) => ({
      id: d.id,
      doc_role: d.doc_role,
      original_filename: d.original_filename,
      mime_type: d.mime_type,
      file_size: d.file_size,
      uploaded_at: d.uploaded_at,
    }));
  const history = (db.invoiceApprovalHistory || []).filter((h) => Number(h.invoice_id) === Number(inv.id));
  const paySummary = computeInvoicePaymentSummary(inv);
  return {
    ...inv,
    vendor_code: vendor?.vendor_code || inv.vendor_code,
    vendor_name: vendor?.name || inv.vendor_name,
    vendor_gstin: vendor?.gstin || "",
    vendor_pan: vendor?.pan || "",
    approved_amount: paySummary.approvedAmt,
    paid_amount: paySummary.previousPaid,
    pending_proposal_amount: paySummary.pendingProposalAmt,
    outstanding_amount: paySummary.outstanding,
    po_details: po
      ? {
          id: po.id,
          po_no: po.po_no,
          status: po.status,
          grand_total: round2(po.grand_total || 0),
          project_name: po.project_name || po.title || "",
          created_at: po.created_at,
          items: po.items || [],
        }
      : null,
    documents: docs,
    history,
  };
}

// =========================================================================
// 1. VENDOR ONBOARDING & APPROVAL WORKFLOW
// =========================================================================

router.get("/applications", requirePerm("vendor_onboarding", "view"), (req, res) => {
  const status = String(req.query.status || "").trim().toUpperCase();
  const q = String(req.query.q || "").trim().toLowerCase();
  const category = String(req.query.category || "").trim().toLowerCase();

  let rows = (db.vendorApplications || []).filter((a) => !a.deleted_at);
  if (status && status !== "ALL") rows = rows.filter((a) => String(a.status || "").toUpperCase() === status);
  if (category && category !== "all") rows = rows.filter((a) => String(a.vendor_category || "").toLowerCase() === category);
  if (q) {
    rows = rows.filter((a) =>
      `${a.application_no} ${a.company_name} ${a.pan_number} ${a.gstin} ${a.email} ${a.contact_person} ${a.vendor_code || ""}`
        .toLowerCase()
        .includes(q)
    );
  }
  res.json(rows.map((a) => serializeApplicationForAdmin(a, false)));
});

router.get("/applications/:id", requirePerm("vendor_onboarding", "view"), (req, res) => {
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  const canDecryptBank = req.ctx.isAdmin() || ["PUR", "ACC"].includes(req.ctx.dept.code);
  res.json(serializeApplicationForAdmin(app, canDecryptBank));
});

router.get("/applications/:id/documents/:docId/download", requirePerm("vendor_onboarding", "download"), (req, res) => {
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  const doc = (db.vendorDocuments || []).find(
    (d) =>
      !d.deleted_at &&
      Number(d.id) === Number(req.params.docId) &&
      (Number(d.application_id) === Number(app.id) || (app.vendor_id && Number(d.vendor_id) === Number(app.vendor_id)))
  );
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored document file missing" });
  const safeFilename = path.basename(doc.original_filename || "vendor_doc.pdf").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", doc.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

router.post("/applications/:id/start-review", requirePerm("vendor_onboarding", "edit"), (req, res) => {
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  if (!["SUBMITTED", "RESUBMITTED"].includes(app.status)) {
    return res.status(400).json({ detail: `Cannot move to Under Review from "${app.status}"` });
  }
  const prev = app.status;
  app.status = "UNDER_REVIEW";
  app.updated_at = new Date().toISOString();
  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: app.id,
    action: "UNDER_REVIEW",
    status_from: prev,
    status_to: "UNDER_REVIEW",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    remarks: String(req.body?.remarks || "Review started by Purchase/Admin").trim(),
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });
  addAudit(req.ctx.user, "vendor_onboarding", "UNDER_REVIEW", app.application_no, null, { status: prev }, { status: "UNDER_REVIEW" }, "Started vendor application review", req.ctx.ip);
  saveNow();
  res.json(serializeApplicationForAdmin(app, true));
});

router.post("/applications/:id/verify", requirePerm("vendor_onboarding", "edit"), (req, res) => {
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  const b = req.body || {};
  app.verification = {
    ...(app.verification || {}),
    pan_verified: b.pan_verified !== undefined ? Boolean(b.pan_verified) : Boolean(app.verification?.pan_verified),
    gst_verified: b.gst_verified !== undefined ? Boolean(b.gst_verified) : Boolean(app.verification?.gst_verified),
    bank_verified: b.bank_verified !== undefined ? Boolean(b.bank_verified) : Boolean(app.verification?.bank_verified),
    docs_verified: b.docs_verified !== undefined ? Boolean(b.docs_verified) : Boolean(app.verification?.docs_verified),
    verified_by: req.ctx.user.full_name,
    verified_at: new Date().toISOString(),
  };
  if (b.vendor_category) app.vendor_category = String(b.vendor_category).trim();
  if (b.internal_remarks !== undefined) app.internal_remarks = String(b.internal_remarks || "").trim();
  if (["SUBMITTED", "RESUBMITTED"].includes(app.status)) app.status = "UNDER_REVIEW";
  app.updated_at = new Date().toISOString();

  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: app.id,
    action: "VERIFICATION_UPDATED",
    status_from: app.status,
    status_to: app.status,
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    remarks: String(b.internal_remarks || "Updated verification checklist").trim(),
    visibility: "INTERNAL",
    created_at: new Date().toISOString(),
  });
  addAudit(req.ctx.user, "vendor_onboarding", "VERIFY", app.application_no, null, null, app.verification, b.internal_remarks || "Updated PAN/GST/Bank verification", req.ctx.ip);
  saveNow();
  res.json(serializeApplicationForAdmin(app, true));
});

router.post("/applications/:id/clarify", requirePerm("vendor_onboarding", "edit"), (req, res) => {
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  if (!["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"].includes(app.status)) {
    return res.status(400).json({ detail: `Cannot request clarification when status is "${app.status}"` });
  }
  const remarks = String(req.body?.remarks || "").trim();
  if (!remarks) return res.status(400).json({ detail: "Clarification remarks are required" });

  const prev = app.status;
  app.status = "CLARIFICATION_REQUIRED";
  app.clarification_remarks = remarks;
  app.updated_at = new Date().toISOString();

  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: app.id,
    action: "CLARIFICATION_REQUIRED",
    status_from: prev,
    status_to: "CLARIFICATION_REQUIRED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  const trackPath = `/vendor-register/status/${app.tracking_token}`;
  const originHint = String(req.headers.origin || resolveRequestOrigin(req) || "").replace(/\/+$/, "");
  const trackingUrl = originHint ? `${originHint}${trackPath}` : trackPath;

  sendVendorNotificationEmail("VENDOR_CLARIFICATION_REQUIRED", {
    toEmail: app.email,
    vars: {
      application_no: app.application_no,
      vendor_name: app.company_name,
      contact_person: app.contact_person || "Partner",
      remarks,
      tracking_url: trackingUrl,
    },
  });

  addAudit(req.ctx.user, "vendor_onboarding", "CLARIFICATION_REQUIRED", app.application_no, null, { status: prev }, { status: "CLARIFICATION_REQUIRED", remarks }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeApplicationForAdmin(app, true));
});

router.post("/applications/:id/approve", requirePerm("vendor_onboarding", "approve"), (req, res) => {
  if (!isAuthorisedVendorApprover(req.ctx)) {
    return res.status(403).json({ detail: "Only an authorised Admin or Purchase Manager can approve vendors" });
  }
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  if (!["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"].includes(app.status)) {
    return res.status(400).json({ detail: `Application cannot be approved from "${app.status}" status` });
  }

  const b = req.body || {};
  const category = String(b.vendor_category || app.vendor_category || "Electrical").trim();
  const remarks = String(b.remarks || "Vendor approved and onboarding completed").trim();
  const prevStatus = app.status;
  const now = new Date().toISOString();

  // Create or link Vendor Master in db.vendors (never duplicate master table)
  let vendor = app.vendor_id ? (db.vendors || []).find((v) => !v.deleted_at && Number(v.id) === Number(app.vendor_id)) : null;
  if (!vendor) {
    const vendorCode = nextSeq("VENDOR", getDefaultFyCode());
    vendor = {
      id: nextId(),
      vendor_code: vendorCode,
      application_id: app.id,
      name: app.company_name,
      business_type: app.business_type,
      category,
      gstin: app.gstin || "",
      pan: app.pan_number || "",
      address: app.registered_address || "",
      city: app.city || "",
      state: app.state || "",
      pincode: app.pincode || "",
      country: app.country || "India",
      website: app.website || "",
      contact_person: app.contact_person || "",
      contact_email: app.email || "",
      contact_phone: app.mobile || "",
      nature_of_business: app.nature_of_business || "",
      products_services: app.products_services || "",
      msme_registered: !!app.msme_registered,
      udyam_number: app.udyam_number || "",
      payment_terms: String(b.payment_terms || "30 days credit"),
      rating: 4.5,
      onboarding_status: "APPROVED",
      is_active: true,
      approved_by: req.ctx.user.id,
      approved_at: now,
      created_at: now,
    };
    db.vendors.unshift(vendor);
  } else {
    vendor.onboarding_status = "APPROVED";
    vendor.is_active = true;
    vendor.category = category;
    vendor.approved_by = req.ctx.user.id;
    vendor.approved_at = now;
  }

  // Relational tables: vendor_contacts, vendor_addresses, vendor_tax_details, vendor_bank_details
  if (!(db.vendorContacts || []).some((c) => Number(c.vendor_id) === Number(vendor.id))) {
    db.vendorContacts.push({
      id: nextId(),
      vendor_id: vendor.id,
      name: app.contact_person,
      designation: app.designation,
      mobile: app.mobile,
      email: app.email,
      is_primary: true,
      created_at: now,
    });
  }
  if (!(db.vendorAddresses || []).some((a) => Number(a.vendor_id) === Number(vendor.id))) {
    db.vendorAddresses.push({
      id: nextId(),
      vendor_id: vendor.id,
      address_type: "REGISTERED",
      address_line: app.registered_address,
      city: app.city,
      state: app.state,
      pincode: app.pincode,
      country: app.country || "India",
      created_at: now,
    });
  }
  if (!(db.vendorTaxDetails || []).some((t) => Number(t.vendor_id) === Number(vendor.id))) {
    db.vendorTaxDetails.push({
      id: nextId(),
      vendor_id: vendor.id,
      pan_number: app.pan_number,
      gst_status: app.gst_status,
      gstin: app.gstin,
      gst_type: app.gst_type,
      gst_address: app.gst_address,
      msme_registered: !!app.msme_registered,
      udyam_number: app.udyam_number,
      verified_by: req.ctx.user.full_name,
      verified_at: now,
    });
  }
  const existingBank = (db.vendorBankDetails || []).find((bk) => Number(bk.vendor_id) === Number(vendor.id));
  if (!existingBank) {
    db.vendorBankDetails.push({
      id: nextId(),
      vendor_id: vendor.id,
      account_holder_name: app.account_holder_name,
      bank_name: app.bank_name,
      branch_name: app.branch_name,
      account_number_enc: app.account_number_enc,
      account_number_masked: app.account_number_masked,
      ifsc_code_enc: app.ifsc_code_enc,
      ifsc_code_plain: app.ifsc_code_plain,
      account_type: app.account_type,
      verified_by: req.ctx.user.full_name,
      verified_at: now,
    });
  }

  // Link documents to permanent vendor_id
  for (const doc of db.vendorDocuments || []) {
    if (Number(doc.application_id) === Number(app.id)) doc.vendor_id = vendor.id;
  }

  // Create or activate Vendor Portal login user
  let vu = (db.vendorUsers || []).find((u) => !u.deleted_at && Number(u.vendor_id) === Number(vendor.id));
  const tempPassword = generateTempPassword();
  if (!vu) {
    vu = {
      id: nextId(),
      vendor_id: vendor.id,
      username: app.email,
      email: app.email,
      full_name: app.contact_person || app.company_name,
      password_hash: bcrypt.hashSync(tempPassword, 10),
      must_change_password: true,
      is_active: true,
      failed_attempts: 0,
      locked_until: null,
      created_by: req.ctx.user.id,
      created_at: now,
    };
    db.vendorUsers.push(vu);
  } else {
    vu.is_active = true;
    vu.password_hash = bcrypt.hashSync(tempPassword, 10);
    vu.must_change_password = true;
  }

  app.status = "APPROVED";
  app.vendor_id = vendor.id;
  app.vendor_code = vendor.vendor_code;
  app.vendor_category = category;
  app.approved_by = req.ctx.user.id;
  app.approved_at = now;
  app.updated_at = now;
  app.verification = {
    ...(app.verification || {}),
    pan_verified: true,
    gst_verified: true,
    bank_verified: true,
    docs_verified: true,
    verified_by: req.ctx.user.full_name,
    verified_at: now,
  };

  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: app.id,
    action: "APPROVED",
    status_from: prevStatus,
    status_to: "APPROVED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    remarks: `${remarks} · Vendor Code: ${vendor.vendor_code} · Category: ${category}`,
    visibility: "PUBLIC",
    created_at: now,
  });

  const originHint = String(req.headers.origin || resolveRequestOrigin(req) || "").replace(/\/+$/, "");
  const loginUrl = originHint ? `${originHint}/vendor-portal/login` : "/vendor-portal/login";
  sendVendorNotificationEmail("VENDOR_APPROVED", {
    toEmail: app.email,
    vars: {
      contact_person: app.contact_person || "Partner",
      vendor_name: app.company_name,
      vendor_code: vendor.vendor_code,
      login_url: loginUrl,
      username: vu.username,
      temp_password: tempPassword,
    },
  });

  addAudit(req.ctx.user, "vendor_onboarding", "APPROVE", app.application_no, null, { status: prevStatus }, { status: "APPROVED", vendor_code: vendor.vendor_code, category }, remarks, req.ctx.ip);
  saveNow();

  res.json({
    ok: true,
    application: serializeApplicationForAdmin(app, true),
    vendor,
    portal_invitation: {
      vendor_code: vendor.vendor_code,
      username: vu.username,
      temp_password: tempPassword,
      login_path: "/vendor-portal/login",
    },
  });
});

router.post("/applications/:id/reject", requirePerm("vendor_onboarding", "reject"), (req, res) => {
  if (!isAuthorisedVendorApprover(req.ctx)) {
    return res.status(403).json({ detail: "Only an authorised Admin or Purchase Manager can reject vendor applications" });
  }
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.id) === Number(req.params.id));
  if (!app) return res.status(404).json({ detail: "Vendor application not found" });
  if (["APPROVED", "REJECTED"].includes(app.status)) {
    return res.status(400).json({ detail: `Application is already ${app.status}` });
  }
  const remarks = String(req.body?.remarks || "").trim();
  if (!remarks) return res.status(400).json({ detail: "Rejection reason is required" });

  const prev = app.status;
  app.status = "REJECTED";
  app.rejection_reason = remarks;
  app.updated_at = new Date().toISOString();

  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: app.id,
    action: "REJECTED",
    status_from: prev,
    status_to: "REJECTED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  sendVendorNotificationEmail("VENDOR_REJECTED", {
    toEmail: app.email,
    vars: {
      contact_person: app.contact_person || "Partner",
      application_no: app.application_no,
      vendor_name: app.company_name,
      remarks,
    },
  });

  addAudit(req.ctx.user, "vendor_onboarding", "REJECT", app.application_no, null, { status: prev }, { status: "REJECTED", remarks }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeApplicationForAdmin(app, true));
});

router.post("/vendors/:vendorId/suspend", requirePerm("vendor_onboarding", "approve"), (req, res) => {
  if (!isAuthorisedVendorApprover(req.ctx)) {
    return res.status(403).json({ detail: "Only Admin or Purchase Manager can suspend vendors" });
  }
  const vendor = (db.vendors || []).find((v) => !v.deleted_at && Number(v.id) === Number(req.params.vendorId));
  if (!vendor) return res.status(404).json({ detail: "Vendor not found" });
  const remarks = String(req.body?.remarks || "Vendor suspended").trim();

  vendor.is_active = false;
  vendor.onboarding_status = "SUSPENDED";
  for (const vu of db.vendorUsers || []) {
    if (Number(vu.vendor_id) === Number(vendor.id)) vu.is_active = false;
  }
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.vendor_id) === Number(vendor.id));
  if (app) {
    const prev = app.status;
    app.status = "SUSPENDED";
    app.updated_at = new Date().toISOString();
    db.vendorApprovalHistory.unshift({
      id: nextId(),
      application_id: app.id,
      action: "SUSPENDED",
      status_from: prev,
      status_to: "SUSPENDED",
      actor_user_id: req.ctx.user.id,
      actor_name: req.ctx.user.full_name,
      remarks,
      visibility: "PUBLIC",
      created_at: new Date().toISOString(),
    });
  }
  addAudit(req.ctx.user, "vendor_onboarding", "SUSPEND", vendor.vendor_code, null, { is_active: true }, { is_active: false, status: "SUSPENDED" }, remarks, req.ctx.ip);
  saveNow();
  res.json({ ok: true, vendor });
});

router.post("/vendors/:vendorId/reactivate", requirePerm("vendor_onboarding", "approve"), (req, res) => {
  if (!isAuthorisedVendorApprover(req.ctx)) {
    return res.status(403).json({ detail: "Only Admin or Purchase Manager can reactivate vendors" });
  }
  const vendor = (db.vendors || []).find((v) => !v.deleted_at && Number(v.id) === Number(req.params.vendorId));
  if (!vendor) return res.status(404).json({ detail: "Vendor not found" });
  const remarks = String(req.body?.remarks || "Vendor reactivated").trim();

  vendor.is_active = true;
  vendor.onboarding_status = "APPROVED";
  for (const vu of db.vendorUsers || []) {
    if (Number(vu.vendor_id) === Number(vendor.id)) vu.is_active = true;
  }
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && Number(a.vendor_id) === Number(vendor.id));
  if (app) {
    const prev = app.status;
    app.status = "APPROVED";
    app.updated_at = new Date().toISOString();
    db.vendorApprovalHistory.unshift({
      id: nextId(),
      application_id: app.id,
      action: "REACTIVATED",
      status_from: prev,
      status_to: "APPROVED",
      actor_user_id: req.ctx.user.id,
      actor_name: req.ctx.user.full_name,
      remarks,
      visibility: "PUBLIC",
      created_at: new Date().toISOString(),
    });
  }
  addAudit(req.ctx.user, "vendor_onboarding", "REACTIVATE", vendor.vendor_code, null, { is_active: false }, { is_active: true, status: "APPROVED" }, remarks, req.ctx.ip);
  saveNow();
  res.json({ ok: true, vendor });
});

// Profile / Bank Change Requests
router.get("/change-requests", requirePerm("vendor_onboarding", "view"), (_req, res) => {
  const rows = (db.vendorChangeRequests || []).map((cr) => {
    const docs = (cr.doc_ids || [])
      .map((did) => (db.vendorDocuments || []).find((d) => Number(d.id) === Number(did)))
      .filter(Boolean)
      .map((d) => ({ id: d.id, doc_type: d.doc_type, original_filename: d.original_filename, application_id: d.application_id, vendor_id: d.vendor_id }));
    return {
      ...cr,
      requested_changes: cr.requested_changes_safe || cr.requested_changes,
      documents: docs,
    };
  });
  res.json(rows);
});

router.get("/vendor-documents/:docId/download", requirePerm("vendor_onboarding", "download"), (req, res) => {
  const doc = (db.vendorDocuments || []).find((d) => !d.deleted_at && Number(d.id) === Number(req.params.docId));
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored document file missing" });
  const safeFilename = path.basename(doc.original_filename || "vendor_doc.pdf").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", doc.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

router.post("/change-requests/:id/decide", requirePerm("vendor_onboarding", "approve"), (req, res) => {
  if (!isAuthorisedVendorApprover(req.ctx)) {
    return res.status(403).json({ detail: "Only an authorised Admin or Purchase Manager can approve vendor profile/bank changes" });
  }
  const cr = (db.vendorChangeRequests || []).find((x) => Number(x.id) === Number(req.params.id));
  if (!cr) return res.status(404).json({ detail: "Change request not found" });
  if (cr.status !== "PENDING_APPROVAL") return res.status(400).json({ detail: "Change request already processed" });

  const decision = String(req.body?.decision || "").toUpperCase();
  if (!["APPROVE", "REJECT"].includes(decision)) return res.status(400).json({ detail: "Decision must be APPROVE or REJECT" });
  const remarks = String(req.body?.remarks || "").trim();
  const vendor = (db.vendors || []).find((v) => !v.deleted_at && Number(v.id) === Number(cr.vendor_id));

  if (decision === "APPROVE" && vendor) {
    const ch = cr.requested_changes || {};
    if (cr.change_type === "BANK") {
      let bk = (db.vendorBankDetails || []).find((b) => Number(b.vendor_id) === Number(vendor.id));
      if (!bk) {
        bk = { id: nextId(), vendor_id: vendor.id };
        db.vendorBankDetails.push(bk);
      }
      Object.assign(bk, {
        account_holder_name: ch.account_holder_name,
        bank_name: ch.bank_name,
        branch_name: ch.branch_name,
        account_type: ch.account_type,
        account_number_enc: ch.account_number_enc,
        account_number_masked: ch.account_number_masked,
        ifsc_code_enc: ch.ifsc_code_enc,
        ifsc_code_plain: ch.ifsc_code_plain,
        verified_by: req.ctx.user.full_name,
        verified_at: new Date().toISOString(),
      });
    } else if (cr.change_type === "GST") {
      if (ch.gstin !== undefined) vendor.gstin = String(ch.gstin).toUpperCase();
      const tax = (db.vendorTaxDetails || []).find((t) => Number(t.vendor_id) === Number(vendor.id));
      if (tax) Object.assign(tax, { gstin: ch.gstin ?? tax.gstin, gst_status: ch.gst_status ?? tax.gst_status, gst_address: ch.gst_address ?? tax.gst_address });
    } else if (cr.change_type === "COMPANY") {
      if (ch.address !== undefined) vendor.address = ch.address;
      if (ch.city !== undefined) vendor.city = ch.city;
      if (ch.state !== undefined) vendor.state = ch.state;
      if (ch.pincode !== undefined) vendor.pincode = ch.pincode;
      if (ch.contact_person !== undefined) vendor.contact_person = ch.contact_person;
      if (ch.contact_phone !== undefined) vendor.contact_phone = ch.contact_phone;
      if (ch.website !== undefined) vendor.website = ch.website;
    }
  }

  cr.status = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  cr.admin_remarks = remarks || (decision === "APPROVE" ? "Approved" : "Rejected");
  cr.reviewed_by = req.ctx.user.id;
  cr.reviewed_by_name = req.ctx.user.full_name;
  cr.reviewed_at = new Date().toISOString();

  addAudit(req.ctx.user, "vendor_onboarding", `CHANGE_REQ_${cr.status}`, cr.request_no, null, null, { change_type: cr.change_type, vendor_code: cr.vendor_code }, cr.admin_remarks, req.ctx.ip);
  saveNow();
  res.json({ ok: true, change_request: { ...cr, requested_changes: cr.requested_changes_safe } });
});

// =========================================================================
// 2. VENDOR INVOICE APPROVAL WORKFLOW
// =========================================================================

router.get("/invoices", requirePerm("vendor_invoices", "view"), (req, res) => {
  const { vendor_id, status, department, project, date_from, date_to, q } = req.query;
  let rows = (db.vendorInvoices || []).filter((i) => !i.deleted_at && i.status !== "DRAFT");

  if (vendor_id && vendor_id !== "all") rows = rows.filter((i) => Number(i.vendor_id) === Number(vendor_id));
  if (status && status !== "ALL") rows = rows.filter((i) => String(i.status || "").toUpperCase() === String(status).toUpperCase());
  if (project) rows = rows.filter((i) => String(i.project_name || "").toLowerCase().includes(String(project).toLowerCase()));
  if (date_from) rows = rows.filter((i) => String(i.invoice_date || "") >= String(date_from));
  if (date_to) rows = rows.filter((i) => String(i.invoice_date || "") <= String(date_to));
  if (department && department !== "ALL") {
    const dep = String(department).toUpperCase();
    if (dep === "PUR") rows = rows.filter((i) => ["SUBMITTED", "UNDER_PURCHASE_REVIEW"].includes(i.status));
    else if (dep === "PRJ") rows = rows.filter((i) => i.status === "UNDER_PROJECT_REVIEW");
    else if (dep === "ACC") rows = rows.filter((i) => ["UNDER_ACCOUNTS_REVIEW", "APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID"].includes(i.status));
  }
  if (q) {
    const ql = String(q).toLowerCase();
    rows = rows.filter((i) =>
      `${i.erp_invoice_ref} ${i.invoice_number} ${i.vendor_name} ${i.vendor_code} ${i.po_number || ""} ${i.project_name || ""}`
        .toLowerCase()
        .includes(ql)
    );
  }
  res.json(rows.map(serializeInvoiceForAdmin));
});

router.get("/invoices/:id", requirePerm("vendor_invoices", "view"), (req, res) => {
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  res.json(serializeInvoiceForAdmin(inv));
});

router.get("/invoices/:id/documents/:docId/download", requirePerm("vendor_invoices", "download"), (req, res) => {
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  const doc = (db.vendorInvoiceDocuments || []).find(
    (d) => !d.deleted_at && Number(d.id) === Number(req.params.docId) && Number(d.invoice_id) === Number(inv.id)
  );
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored file missing" });
  const safeFilename = path.basename(doc.original_filename || "invoice.pdf").replace(/["\r\n]/g, "_");
  const isInline = ["true", "1", "yes"].includes(String(req.query.inline || "").toLowerCase());
  const ext = path.extname(safeFilename).toLowerCase();
  const mime =
    doc.mime_type && doc.mime_type !== "application/octet-stream"
      ? doc.mime_type
      : ext === ".pdf"
      ? "application/pdf"
      : [".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext)
      ? `image/${ext.slice(1) === "jpg" ? "jpeg" : ext.slice(1)}`
      : "application/octet-stream";
  res.setHeader("Content-Type", mime);
  res.setHeader("Content-Disposition", `${isInline ? "inline" : "attachment"}; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

router.post("/invoices/:id/purchase-verify", requirePerm("vendor_invoices", "view"), (req, res) => {
  if (!req.ctx.isAdmin() && req.ctx.dept.code !== "PUR") {
    return res.status(403).json({ detail: "Purchase Department verification can only be completed by Purchase or Admin" });
  }
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  if (!["SUBMITTED", "UNDER_PURCHASE_REVIEW"].includes(inv.status)) {
    return res.status(400).json({ detail: `Purchase verification not valid in "${inv.status}" status` });
  }

  const b = req.body || {};
  const needProject = b.require_project_verification !== undefined ? Boolean(b.require_project_verification) : Boolean(inv.project_verification_required);
  const nextStatus = needProject ? "UNDER_PROJECT_REVIEW" : "UNDER_ACCOUNTS_REVIEW";
  const prevStatus = inv.status;

  inv.purchase_verified = true;
  inv.purchase_verified_by = req.ctx.user.id;
  inv.purchase_verified_at = new Date().toISOString();
  inv.project_verification_required = needProject;
  inv.status = nextStatus;
  inv.updated_at = new Date().toISOString();

  const remarks = String(b.remarks || "PO & commercial terms verified by Purchase").trim();
  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: "PURCHASE_VERIFICATION",
    action: "PURCHASE_VERIFIED",
    status_from: prevStatus,
    status_to: nextStatus,
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  db.notifications.unshift({
    id: nextId(),
    created_at: new Date().toISOString(),
    severity: "INFO",
    module: "vendor_invoices",
    event: "INVOICE_STAGE_UPDATE",
    title: `Invoice Ready for ${needProject ? "Project" : "Accounts"} Review: ${inv.erp_invoice_ref}`,
    body: `${inv.vendor_name} invoice ${inv.invoice_number} passed Purchase verification.`,
    link_path: "/accounts/vendor-invoices",
    target_department: needProject ? "PRJ" : "ACC",
    is_read: false,
    read_at: null,
    actions: [],
  });

  addAudit(req.ctx.user, "vendor_invoices", "PURCHASE_VERIFY", inv.erp_invoice_ref, null, { status: prevStatus }, { status: nextStatus }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeInvoiceForAdmin(inv));
});

router.post("/invoices/:id/project-verify", requirePerm("vendor_invoices", "view"), (req, res) => {
  if (!req.ctx.isAdmin() && req.ctx.dept.code !== "PRJ") {
    return res.status(403).json({ detail: "Project Department verification can only be completed by Projects or Admin" });
  }
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  if (inv.status !== "UNDER_PROJECT_REVIEW") {
    return res.status(400).json({ detail: `Project verification not valid in "${inv.status}" status` });
  }
  const prevStatus = inv.status;
  inv.project_verified = true;
  inv.project_verified_by = req.ctx.user.id;
  inv.project_verified_at = new Date().toISOString();
  inv.status = "UNDER_ACCOUNTS_REVIEW";
  inv.updated_at = new Date().toISOString();

  const remarks = String(req.body?.remarks || "Project / site delivery & milestone verified").trim();
  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: "PROJECT_VERIFICATION",
    action: "PROJECT_VERIFIED",
    status_from: prevStatus,
    status_to: "UNDER_ACCOUNTS_REVIEW",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  db.notifications.unshift({
    id: nextId(),
    created_at: new Date().toISOString(),
    severity: "INFO",
    module: "vendor_invoices",
    event: "INVOICE_STAGE_UPDATE",
    title: `Invoice Ready for Accounts Verification: ${inv.erp_invoice_ref}`,
    body: `${inv.vendor_name} invoice ${inv.invoice_number} passed Project verification.`,
    link_path: "/accounts/vendor-invoices",
    target_department: "ACC",
    is_read: false,
    read_at: null,
    actions: [],
  });

  addAudit(req.ctx.user, "vendor_invoices", "PROJECT_VERIFY", inv.erp_invoice_ref, null, { status: prevStatus }, { status: "UNDER_ACCOUNTS_REVIEW" }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeInvoiceForAdmin(inv));
});

router.post("/invoices/:id/accounts-verify", requirePerm("vendor_invoices", "view"), (req, res) => {
  if (!req.ctx.isAdmin() && req.ctx.dept.code !== "ACC") {
    return res.status(403).json({ detail: "Accounts verification can only be completed by Accounts or Admin" });
  }
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  if (inv.status !== "UNDER_ACCOUNTS_REVIEW") {
    return res.status(400).json({ detail: `Accounts verification not valid in "${inv.status}" status` });
  }
  const b = req.body || {};
  if (b.approved_amount !== undefined && b.approved_amount !== "") {
    const appAmt = round2(b.approved_amount);
    if (appAmt <= 0 || appAmt > round2(inv.total_amount)) {
      return res.status(400).json({ detail: "Approved amount must be > 0 and <= total invoice amount" });
    }
    inv.approved_amount = appAmt;
  }
  if (b.tds_amount !== undefined && b.tds_amount !== "") inv.tds_amount = round2(b.tds_amount);
  if (b.due_date) inv.due_date = String(b.due_date).slice(0, 10);

  inv.accounts_verified = true;
  inv.accounts_verified_by = req.ctx.user.id;
  inv.accounts_verified_at = new Date().toISOString();
  inv.updated_at = new Date().toISOString();

  const remarks = String(b.remarks || "GST, TDS & ledger verified by Accounts Department").trim();
  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: "ACCOUNTS_VERIFICATION",
    action: "ACCOUNTS_VERIFIED",
    status_from: "UNDER_ACCOUNTS_REVIEW",
    status_to: "UNDER_ACCOUNTS_REVIEW",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  addAudit(req.ctx.user, "vendor_invoices", "ACCOUNTS_VERIFY", inv.erp_invoice_ref, null, null, { approved_amount: inv.approved_amount, tds_amount: inv.tds_amount }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeInvoiceForAdmin(inv));
});

router.post("/invoices/:id/final-approve", requirePerm("vendor_invoices", "approve"), (req, res) => {
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  if (inv.status !== "UNDER_ACCOUNTS_REVIEW" || !inv.accounts_verified) {
    return res.status(400).json({ detail: "Invoice must complete Purchase, Project (if required), and Accounts verification before Final Authorised Approval" });
  }

  const authCheck = checkApprovalAuthority({
    user: req.ctx.user,
    role: req.ctx.role,
    dept: req.ctx.dept,
    amount: inv.approved_amount ?? inv.total_amount,
    limitsConfig: db.settings.vendor_approval_limits || {},
  });
  if (!authCheck.allowed) return res.status(403).json({ detail: authCheck.reason });

  const b = req.body || {};
  if (b.approved_amount !== undefined && b.approved_amount !== "") {
    inv.approved_amount = round2(b.approved_amount);
  }
  if (b.due_date) inv.due_date = String(b.due_date).slice(0, 10);

  const prevStatus = inv.status;
  inv.status = "APPROVED";
  inv.payment_eligible = true;
  inv.final_approved_by = req.ctx.user.id;
  inv.final_approved_at = new Date().toISOString();
  inv.updated_at = new Date().toISOString();

  const remarks = String(b.remarks || "Final authorised approval granted — invoice eligible for payment processing").trim();
  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: "FINAL_APPROVAL",
    action: "APPROVED",
    status_from: prevStatus,
    status_to: "APPROVED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(inv.vendor_id));
  sendVendorNotificationEmail("INVOICE_APPROVED", {
    toEmail: vendor?.contact_email,
    vars: {
      vendor_name: vendor?.name || inv.vendor_name,
      erp_invoice_ref: inv.erp_invoice_ref,
      invoice_no: inv.invoice_number,
      amount: round2(inv.approved_amount ?? inv.total_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      remarks,
    },
    targetDepartment: "ACC",
    internalTitle: `Invoice Approved (Payment Eligible): ${inv.erp_invoice_ref}`,
    internalBody: `Invoice ${inv.invoice_number} approved for payment processing (does NOT auto-transfer funds).`,
    linkPath: "/accounts/vendor-payments",
    severity: "INFO",
  });

  addAudit(req.ctx.user, "vendor_invoices", "FINAL_APPROVE", inv.erp_invoice_ref, null, { status: prevStatus }, { status: "APPROVED", approved_amount: inv.approved_amount }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeInvoiceForAdmin(inv));
});

router.post("/invoices/:id/clarify", requirePerm("vendor_invoices", "view"), (req, res) => {
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  if (!["SUBMITTED", "UNDER_PURCHASE_REVIEW", "UNDER_PROJECT_REVIEW", "UNDER_ACCOUNTS_REVIEW"].includes(inv.status)) {
    return res.status(400).json({ detail: `Cannot request clarification when status is "${inv.status}"` });
  }
  const remarks = String(req.body?.remarks || "").trim();
  if (!remarks) return res.status(400).json({ detail: "Clarification remarks are required" });

  const prev = inv.status;
  inv.status = "CLARIFICATION_REQUIRED";
  inv.clarification_remarks = remarks;
  inv.updated_at = new Date().toISOString();

  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: prev,
    action: "CLARIFICATION_REQUIRED",
    status_from: prev,
    status_to: "CLARIFICATION_REQUIRED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(inv.vendor_id));
  sendVendorNotificationEmail("INVOICE_CLARIFICATION_REQUIRED", {
    toEmail: vendor?.contact_email,
    vars: {
      vendor_name: vendor?.name || inv.vendor_name,
      erp_invoice_ref: inv.erp_invoice_ref,
      invoice_no: inv.invoice_number,
      remarks,
    },
  });

  addAudit(req.ctx.user, "vendor_invoices", "CLARIFY", inv.erp_invoice_ref, null, { status: prev }, { status: "CLARIFICATION_REQUIRED" }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeInvoiceForAdmin(inv));
});

router.post("/invoices/:id/reject", requirePerm("vendor_invoices", "reject"), (req, res) => {
  const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(req.params.id));
  if (!inv) return res.status(404).json({ detail: "Vendor invoice not found" });
  if (["PAID", "REJECTED"].includes(inv.status)) {
    return res.status(400).json({ detail: `Invoice cannot be rejected in "${inv.status}" status` });
  }
  const remarks = String(req.body?.remarks || "").trim();
  if (!remarks) return res.status(400).json({ detail: "Rejection reason is required" });

  const prev = inv.status;
  inv.status = "REJECTED";
  inv.rejection_reason = remarks;
  inv.payment_eligible = false;
  inv.updated_at = new Date().toISOString();

  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: prev,
    action: "REJECTED",
    status_from: prev,
    status_to: "REJECTED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(inv.vendor_id));
  sendVendorNotificationEmail("INVOICE_REJECTED", {
    toEmail: vendor?.contact_email,
    vars: {
      vendor_name: vendor?.name || inv.vendor_name,
      erp_invoice_ref: inv.erp_invoice_ref,
      invoice_no: inv.invoice_number,
      remarks,
    },
  });

  addAudit(req.ctx.user, "vendor_invoices", "REJECT", inv.erp_invoice_ref, null, { status: prev }, { status: "REJECTED" }, remarks, req.ctx.ip);
  saveNow();
  res.json(serializeInvoiceForAdmin(inv));
});

// =========================================================================
// 3. PAYMENT RELEASE MANAGEMENT (Finance + Separation of Duties)
// =========================================================================

router.get("/payments/eligible-invoices", requirePerm("vendor_payments", "view"), (_req, res) => {
  const eligible = (db.vendorInvoices || [])
    .filter((i) => !i.deleted_at && ["APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID", "PAID"].includes(i.status))
    .map((inv) => {
      const s = computeInvoicePaymentSummary(inv);
      const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(inv.vendor_id));
      return {
        id: inv.id,
        erp_invoice_ref: inv.erp_invoice_ref,
        vendor_id: inv.vendor_id,
        vendor_code: vendor?.vendor_code || inv.vendor_code,
        vendor_name: vendor?.name || inv.vendor_name,
        invoice_number: inv.invoice_number,
        po_number: inv.po_number || "N/A",
        invoice_date: inv.invoice_date,
        invoice_amount: round2(inv.total_amount),
        approved_amount: s.approvedAmt,
        tds_amount: round2(inv.tds_amount || 0),
        previous_payments: s.previousPaid,
        pending_proposal_amount: s.pendingProposalAmt,
        outstanding_amount: s.outstanding,
        due_date: inv.due_date || null,
        payment_status: inv.status,
      };
    });
  res.json(eligible);
});

router.get("/payments", requirePerm("vendor_payments", "view"), (req, res) => {
  const status = String(req.query.status || "").trim().toUpperCase();
  let rows = (db.vendorPayments || []).filter((p) => !p.deleted_at);
  if (status && status !== "ALL") rows = rows.filter((p) => p.status === status);
  const enriched = rows.map((p) => ({
    ...p,
    history: (db.paymentApprovalHistory || []).filter((h) => Number(h.payment_id) === Number(p.id)),
  }));
  res.json(enriched);
});

router.post("/payments/upload-proof", requirePerm("vendor_payments", "upload"), upload.single("file"), (req, res) => {
  const err = validateUploadedDocument(req.file, db.settings);
  if (err) return res.status(400).json({ detail: err });
  const saved = saveUploadBuffer("vendor_payments", req.file.originalname, req.file.buffer);
  const token = crypto.randomBytes(14).toString("base64url");
  res.status(201).json({
    rel_path: saved.relPath,
    original_filename: saved.originalFilename,
    mime_type: req.file.mimetype,
    file_size: saved.fileSize,
    proof_token: token,
  });
});

router.post("/payments", requirePerm("vendor_payments", "create"), (req, res) => {
  const b = req.body || {};
  const allocsInput = Array.isArray(b.allocations) ? b.allocations : [];
  if (!allocsInput.length) return res.status(400).json({ detail: "Select at least one approved invoice for payment" });

  const paymentDate = String(b.payment_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const utrNo = String(b.utr_no || "").trim();
  if (!utrNo) return res.status(400).json({ detail: "Bank Transaction / UTR Reference is required" });

  let vendorId = null;
  let totalPaid = 0;
  let totalDeductions = 0;
  const resolvedAllocations = [];

  for (const item of allocsInput) {
    const inv = (db.vendorInvoices || []).find((i) => !i.deleted_at && Number(i.id) === Number(item.invoice_id));
    if (!inv) return res.status(404).json({ detail: `Invoice #${item.invoice_id} not found` });
    if (!["APPROVED", "PARTIALLY_PAID", "PAYMENT_PENDING"].includes(inv.status)) {
      return res.status(400).json({ detail: `Invoice ${inv.erp_invoice_ref} is in "${inv.status}" status and not eligible` });
    }
    if (vendorId === null) vendorId = inv.vendor_id;
    else if (Number(vendorId) !== Number(inv.vendor_id)) {
      return res.status(400).json({ detail: "All invoices in one payment proposal must belong to the same vendor" });
    }

    const s = computeInvoicePaymentSummary(inv);
    const available = Math.max(0, round2(s.outstanding - s.pendingProposalAmt));
    const payAmt = round2(item.paid_amount);
    const tdsDed = round2(item.tds_deducted || 0);
    const otherDed = round2(item.other_deductions || 0);
    const settledAmt = round2(payAmt + otherDed);

    if (!(payAmt > 0)) return res.status(400).json({ detail: `Payment amount for ${inv.erp_invoice_ref} must be > 0` });
    if (settledAmt > available + 0.01) {
      return res.status(400).json({ detail: `Payment + deductions (${settledAmt}) exceeds remaining available balance (${available}) on ${inv.erp_invoice_ref}` });
    }

    totalPaid = round2(totalPaid + payAmt);
    totalDeductions = round2(totalDeductions + tdsDed + otherDed);
    resolvedAllocations.push({
      invoice_id: inv.id,
      erp_invoice_ref: inv.erp_invoice_ref,
      invoice_number: inv.invoice_number,
      po_number: inv.po_number || "",
      paid_amount: payAmt,
      tds_deducted: tdsDed,
      other_deductions: otherDed,
      mark_fully_paid: settledAmt >= available - 0.5,
    });
  }

  const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(vendorId));
  const now = new Date().toISOString();
  const paymentNo = nextSeq("VENDOR_PAY", getDefaultFyCode());
  const proposal = {
    id: nextId(),
    payment_no: paymentNo,
    vendor_id: vendorId,
    vendor_code: vendor?.vendor_code || "",
    vendor_name: vendor?.name || "",
    payment_date: paymentDate,
    utr_no: utrNo,
    payment_mode: String(b.payment_mode || "NEFT/RTGS").trim(),
    total_paid_amount: totalPaid,
    total_deductions: totalDeductions,
    proof_rel_path: b.proof_rel_path || null,
    proof_filename: b.proof_filename || null,
    proof_mime_type: b.proof_mime_type || null,
    remarks: String(b.remarks || "").trim(),
    allocations: resolvedAllocations,
    status: "PENDING_APPROVAL",
    requested_by: req.ctx.user.id,
    requested_by_name: req.ctx.user.full_name,
    requested_at: now,
    created_at: now,
  };

  db.vendorPayments.unshift(proposal);
  for (const al of resolvedAllocations) {
    const inv = (db.vendorInvoices || []).find((i) => Number(i.id) === Number(al.invoice_id));
    if (inv) {
      inv.prev_status_before_proposal = inv.status;
      inv.status = "PAYMENT_PENDING";
      inv.updated_at = now;
    }
  }

  db.paymentApprovalHistory.unshift({
    id: nextId(),
    payment_id: proposal.id,
    action: "PROPOSAL_CREATED",
    status_from: null,
    status_to: "PENDING_APPROVAL",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks: proposal.remarks || `Payment proposal ${paymentNo} created for INR ${totalPaid}`,
    created_at: now,
  });

  db.notifications.unshift({
    id: nextId(),
    created_at: now,
    severity: "WARNING",
    module: "vendor_payments",
    event: "PAYMENT_PROPOSAL_CREATED",
    title: `Payment Approval Required: ${paymentNo} (${vendor?.name || ""})`,
    body: `${req.ctx.user.full_name} created payment proposal for INR ${totalPaid.toLocaleString("en-IN")} (UTR: ${utrNo}). Authorised final approval required.`,
    link_path: "/accounts/vendor-payments",
    target_department: "MGT",
    is_read: false,
    read_at: null,
    actions: [],
  });

  addAudit(req.ctx.user, "vendor_payments", "CREATE_PROPOSAL", paymentNo, null, null, { total_paid_amount: totalPaid, utr_no: utrNo }, proposal.remarks, req.ctx.ip);
  saveNow();
  res.status(201).json(proposal);
});

router.post("/payments/:id/approve", requirePerm("vendor_payments", "approve"), (req, res) => {
  const proposal = (db.vendorPayments || []).find((p) => !p.deleted_at && Number(p.id) === Number(req.params.id));
  if (!proposal) return res.status(404).json({ detail: "Payment proposal not found" });
  if (proposal.status !== "PENDING_APPROVAL") {
    return res.status(400).json({ detail: `Payment proposal is already "${proposal.status}"` });
  }

  // Unconditional separation of duties — even Admin/MD cannot approve their own payment request
  const sodErr = checkSeparationOfDuties(proposal.requested_by, req.ctx.user.id);
  if (sodErr) return res.status(403).json({ detail: sodErr });

  const authCheck = checkApprovalAuthority({
    user: req.ctx.user,
    role: req.ctx.role,
    dept: req.ctx.dept,
    amount: proposal.total_paid_amount,
    limitsConfig: db.settings.vendor_approval_limits || {},
  });
  if (!authCheck.allowed) return res.status(403).json({ detail: authCheck.reason });

  const now = new Date().toISOString();
  const remarks = String(req.body?.remarks || "Payment release approved").trim();

  proposal.status = "RELEASED";
  proposal.approved_by = req.ctx.user.id;
  proposal.approved_by_name = req.ctx.user.full_name;
  proposal.approved_at = now;
  proposal.updated_at = now;

  const vendor = (db.vendors || []).find((v) => Number(v.id) === Number(proposal.vendor_id));

  for (const al of proposal.allocations || []) {
    const inv = (db.vendorInvoices || []).find((i) => Number(i.id) === Number(al.invoice_id));
    if (!inv) continue;
    const prevInvStatus = inv.status;
    inv.paid_amount = round2(Number(inv.paid_amount || 0) + Number(al.paid_amount || 0) + Number(al.other_deductions || 0));
    const approvedAmt = round2(inv.approved_amount ?? inv.total_amount ?? 0);
    const balance = Math.max(0, round2(approvedAmt - inv.paid_amount));
    inv.status = balance <= 0.5 ? "PAID" : "PARTIALLY_PAID";
    inv.last_payment_ref = proposal.payment_no;
    inv.last_utr_no = proposal.utr_no;
    inv.last_payment_date = proposal.payment_date;
    inv.updated_at = now;

    db.invoiceApprovalHistory.unshift({
      id: nextId(),
      invoice_id: inv.id,
      stage: "PAYMENT_RELEASE",
      action: inv.status,
      status_from: prevInvStatus,
      status_to: inv.status,
      actor_user_id: req.ctx.user.id,
      actor_name: req.ctx.user.full_name,
      actor_role: req.ctx.role.name,
      remarks: `Released ${proposal.payment_no} (UTR: ${proposal.utr_no}) · INR ${round2(al.paid_amount).toLocaleString("en-IN")}`,
      visibility: "PUBLIC",
      created_at: now,
    });

    const emailVars = {
      vendor_name: vendor?.name || proposal.vendor_name,
      erp_invoice_ref: inv.erp_invoice_ref,
      invoice_no: inv.invoice_number,
      payment_no: proposal.payment_no,
      utr_no: proposal.utr_no,
      payment_date: proposal.payment_date,
      paid_amount: round2(al.paid_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      tds_amount: round2(al.tds_deducted || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      balance_amount: balance.toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    };

    sendVendorNotificationEmail("PAYMENT_PROCESSED", {
      toEmail: vendor?.contact_email,
      vars: emailVars,
    });
    if (inv.status === "PAID") {
      sendVendorNotificationEmail("PAYMENT_COMPLETED", {
        toEmail: vendor?.contact_email,
        vars: emailVars,
      });
    }
  }

  db.paymentApprovalHistory.unshift({
    id: nextId(),
    payment_id: proposal.id,
    action: "RELEASED",
    status_from: "PENDING_APPROVAL",
    status_to: "RELEASED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    created_at: now,
  });

  addAudit(req.ctx.user, "vendor_payments", "APPROVE_RELEASE", proposal.payment_no, null, { status: "PENDING_APPROVAL" }, { status: "RELEASED", utr_no: proposal.utr_no }, remarks, req.ctx.ip);
  saveNow();
  res.json({ ok: true, payment: proposal });
});

router.post("/payments/:id/reject", requirePerm("vendor_payments", "reject"), (req, res) => {
  const proposal = (db.vendorPayments || []).find((p) => !p.deleted_at && Number(p.id) === Number(req.params.id));
  if (!proposal) return res.status(404).json({ detail: "Payment proposal not found" });
  if (proposal.status !== "PENDING_APPROVAL") {
    return res.status(400).json({ detail: `Payment proposal is already "${proposal.status}"` });
  }
  const remarks = String(req.body?.remarks || "").trim();
  if (!remarks) return res.status(400).json({ detail: "Rejection reason is required" });

  const now = new Date().toISOString();
  proposal.status = "REJECTED";
  proposal.rejected_by = req.ctx.user.id;
  proposal.rejected_by_name = req.ctx.user.full_name;
  proposal.rejection_reason = remarks;
  proposal.updated_at = now;

  for (const al of proposal.allocations || []) {
    const inv = (db.vendorInvoices || []).find((i) => Number(i.id) === Number(al.invoice_id));
    if (inv && inv.status === "PAYMENT_PENDING") {
      inv.status = Number(inv.paid_amount || 0) > 0 ? "PARTIALLY_PAID" : "APPROVED";
      inv.updated_at = now;
    }
  }

  db.paymentApprovalHistory.unshift({
    id: nextId(),
    payment_id: proposal.id,
    action: "REJECTED",
    status_from: "PENDING_APPROVAL",
    status_to: "REJECTED",
    actor_user_id: req.ctx.user.id,
    actor_name: req.ctx.user.full_name,
    actor_role: req.ctx.role.name,
    remarks,
    created_at: now,
  });

  addAudit(req.ctx.user, "vendor_payments", "REJECT_PROPOSAL", proposal.payment_no, null, { status: "PENDING_APPROVAL" }, { status: "REJECTED" }, remarks, req.ctx.ip);
  saveNow();
  res.json({ ok: true, payment: proposal });
});

router.get("/payments/:id/proof/download", requirePerm("vendor_payments", "download"), (req, res) => {
  const proposal = (db.vendorPayments || []).find((p) => !p.deleted_at && Number(p.id) === Number(req.params.id));
  if (!proposal || !proposal.proof_rel_path) return res.status(404).json({ detail: "Payment proof not found" });
  const abs = readStoredFile(proposal.proof_rel_path);
  if (!abs) return res.status(404).json({ detail: "Payment proof file missing" });
  const safeFilename = path.basename(proposal.proof_filename || "payment_proof.pdf").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", proposal.proof_mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

// =========================================================================
// 4. MANAGEMENT DASHBOARD, EMAIL TEMPLATES & CONFIG
// =========================================================================

router.get("/dashboard", requirePerm("vendor_onboarding", "view"), (req, res) => {
  const { vendor_id, date_from, date_to, department, project, status } = req.query;

  const activeVendors = (db.vendors || []).filter((v) => !v.deleted_at);
  const apps = (db.vendorApplications || []).filter((a) => !a.deleted_at);

  let invs = (db.vendorInvoices || []).filter((i) => !i.deleted_at && i.status !== "DRAFT");
  if (vendor_id && vendor_id !== "all") invs = invs.filter((i) => Number(i.vendor_id) === Number(vendor_id));
  if (project) invs = invs.filter((i) => String(i.project_name || "").toLowerCase().includes(String(project).toLowerCase()));
  if (date_from) invs = invs.filter((i) => String(i.invoice_date || "") >= String(date_from));
  if (date_to) invs = invs.filter((i) => String(i.invoice_date || "") <= String(date_to));
  if (status && status !== "ALL") invs = invs.filter((i) => i.status === status);
  if (department && department !== "ALL") {
    const dep = String(department).toUpperCase();
    if (dep === "PUR") invs = invs.filter((i) => ["SUBMITTED", "UNDER_PURCHASE_REVIEW"].includes(i.status));
    else if (dep === "PRJ") invs = invs.filter((i) => i.status === "UNDER_PROJECT_REVIEW");
    else if (dep === "ACC") invs = invs.filter((i) => ["UNDER_ACCOUNTS_REVIEW", "APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID"].includes(i.status));
  }

  const pendingVendorApprovals = apps.filter((a) => ["SUBMITTED", "UNDER_REVIEW", "CLARIFICATION_REQUIRED", "RESUBMITTED"].includes(a.status)).length;
  const approvedVendors = activeVendors.filter((v) => v.is_active !== false && String(v.onboarding_status || "APPROVED").toUpperCase() === "APPROVED").length;
  const rejectedVendors = apps.filter((a) => a.status === "REJECTED").length;
  const suspendedVendors = activeVendors.filter((v) => v.is_active === false || String(v.onboarding_status || "").toUpperCase() === "SUSPENDED").length;

  const invPendingStatuses = new Set(["SUBMITTED", "UNDER_PURCHASE_REVIEW", "UNDER_PROJECT_REVIEW", "UNDER_ACCOUNTS_REVIEW", "CLARIFICATION_REQUIRED"]);
  const invApprovedStatuses = new Set(["APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID", "PAID"]);

  const totalInvoicesReceived = invs.length;
  const invoicesPendingApproval = invs.filter((i) => invPendingStatuses.has(i.status)).length;
  const invoicesApproved = invs.filter((i) => invApprovedStatuses.has(i.status)).length;
  const invoicesRejected = invs.filter((i) => i.status === "REJECTED").length;

  const totalOutstandingPayments = round2(
    invs
      .filter((i) => ["APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID"].includes(i.status))
      .reduce((s, i) => s + Math.max(0, round2((i.approved_amount ?? i.total_amount ?? 0) - (i.paid_amount || 0))), 0)
  );

  const nowYm = new Date().toISOString().slice(0, 7);
  const paymentsThisMonth = round2(
    (db.vendorPayments || [])
      .filter((p) => !p.deleted_at && p.status === "RELEASED" && String(p.payment_date || "").startsWith(nowYm))
      .filter((p) => !vendor_id || vendor_id === "all" || Number(p.vendor_id) === Number(vendor_id))
      .reduce((s, p) => s + Number(p.total_paid_amount || 0), 0)
  );

  res.json({
    kpis: {
      total_registered_vendors: activeVendors.length,
      pending_vendor_approvals: pendingVendorApprovals,
      approved_vendors: approvedVendors,
      rejected_vendors: rejectedVendors,
      suspended_vendors: suspendedVendors,
      total_invoices_received: totalInvoicesReceived,
      invoices_pending_approval: invoicesPendingApproval,
      invoices_approved: invoicesApproved,
      invoices_rejected: invoicesRejected,
      total_outstanding_vendor_payments: totalOutstandingPayments,
      payments_made_this_month: paymentsThisMonth,
    },
    vendors_list: activeVendors.map((v) => ({ id: v.id, vendor_code: v.vendor_code, name: v.name })),
    pending_change_requests: (db.vendorChangeRequests || []).filter((c) => c.status === "PENDING_APPROVAL").length,
    pending_payment_proposals: (db.vendorPayments || []).filter((p) => !p.deleted_at && p.status === "PENDING_APPROVAL").length,
    recent_invoices: invs.slice(0, 10).map(serializeInvoiceForAdmin),
  });
});

router.get("/email-templates", requirePerm("settings", "view"), (_req, res) => {
  ensureEmailTemplatesInState(db);
  res.json(db.emailTemplates);
});

router.put("/email-templates/:eventKey", requirePerm("settings", "edit"), (req, res) => {
  ensureEmailTemplatesInState(db);
  const tpl = db.emailTemplates.find((t) => t.event_key === req.params.eventKey);
  if (!tpl) return res.status(404).json({ detail: "Email template not found" });
  const b = req.body || {};
  if (b.subject !== undefined) tpl.subject = String(b.subject);
  if (b.body !== undefined) tpl.body = String(b.body);
  if (b.enabled !== undefined) tpl.enabled = Boolean(b.enabled);
  tpl.updated_at = new Date().toISOString();
  addAudit(req.ctx.user, "settings", "UPDATE_EMAIL_TEMPLATE", tpl.event_key, null, null, { enabled: tpl.enabled }, "Updated vendor email template", req.ctx.ip);
  saveNow();
  res.json(tpl);
});

router.get("/email-outbox", requirePerm("vendor_onboarding", "view"), (_req, res) => {
  res.json((db.emailOutbox || []).slice(0, 100));
});

router.get("/settings", requirePerm("vendor_onboarding", "view"), (_req, res) => {
  res.json({
    vendor_max_upload_mb: Number(db.settings.vendor_max_upload_mb || 10),
    vendor_allowed_extensions: String(db.settings.vendor_allowed_extensions || "pdf,jpg,jpeg,png"),
    vendor_po_mandatory: String(db.settings.vendor_po_mandatory || "true") === "true",
    vendor_approval_limits: db.settings.vendor_approval_limits || {
      "Accounts Head": 500000,
      "Accounts Manager": 500000,
      "Purchase Head": 250000,
      "Purchase Manager": 250000,
      default_head_limit: 500000,
    },
  });
});

router.put("/settings", requirePerm("settings", "edit"), (req, res) => {
  const b = req.body || {};
  if (b.vendor_max_upload_mb !== undefined) {
    db.settings.vendor_max_upload_mb = String(Math.min(25, Math.max(1, Number(b.vendor_max_upload_mb || 10))));
  }
  if (b.vendor_allowed_extensions !== undefined) {
    db.settings.vendor_allowed_extensions = String(b.vendor_allowed_extensions || "pdf,jpg,jpeg,png");
  }
  if (b.vendor_po_mandatory !== undefined) {
    db.settings.vendor_po_mandatory = String(Boolean(b.vendor_po_mandatory));
  }
  if (b.vendor_approval_limits && typeof b.vendor_approval_limits === "object") {
    db.settings.vendor_approval_limits = {
      ...(db.settings.vendor_approval_limits || {}),
      ...b.vendor_approval_limits,
    };
  }
  addAudit(req.ctx.user, "settings", "UPDATE_VENDOR_CONFIG", "vendor_settings", null, null, b, "Updated vendor portal configuration", req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

module.exports = router;
