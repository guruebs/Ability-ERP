"use strict";

const crypto = require("crypto");
const express = require("express");
const multer = require("multer");
const path = require("path");
const { db, nextId, nextSeq, getDefaultFyCode, saveUploadBuffer, readStoredFile, addAudit, scheduleSave, saveNow } = require("../store");
const { encryptSensitive, maskAccountNumber, validateUploadedDocument } = require("../vendorCrypto");
const { validateVendorRegistrationPayload } = require("../vendorValidation");
const { sendVendorNotificationEmail } = require("../vendorMailer");
const { resolveRequestOrigin } = require("../qrHelper");

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const BUSINESS_TYPES = ["Private Limited", "Public Limited", "Partnership", "Proprietorship", "LLP", "Other"];
const GST_STATUSES = ["REGISTERED", "UNREGISTERED", "COMPOSITION", "EXEMPT"];
const GST_TYPES = ["Regular", "Composition", "SEZ", "Casual", "Unregistered"];
const ACCOUNT_TYPES = ["Current", "Savings", "Cash Credit", "Overdraft"];
const DOC_TYPES = [
  { key: "PAN_CARD", label: "PAN Card", required: true },
  { key: "GST_CERTIFICATE", label: "GST Registration Certificate", required_if_gst: true },
  { key: "CANCELLED_CHEQUE", label: "Cancelled Cheque / Bank Account Proof", required: true },
  { key: "COMPANY_REG", label: "Company Registration Certificate", required_if_company: true },
  { key: "MSME_CERTIFICATE", label: "MSME / Udyam Certificate", required: false },
  { key: "COMPANY_PROFILE", label: "Company Profile", required: false },
];

function sanitizePublicApplication(app) {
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
  const history = (db.vendorApprovalHistory || [])
    .filter((h) => Number(h.application_id) === Number(app.id) && h.visibility !== "INTERNAL")
    .map((h) => ({
      id: h.id,
      action: h.action,
      status_from: h.status_from,
      status_to: h.status_to,
      remarks: h.remarks,
      actor_name: h.actor_name,
      created_at: h.created_at,
    }));

  const canEdit = ["DRAFT", "CLARIFICATION_REQUIRED"].includes(String(app.status || "").toUpperCase());
  return {
    id: app.id,
    application_no: app.application_no,
    tracking_token: app.tracking_token,
    status: app.status,
    can_edit: canEdit,
    vendor_code: app.vendor_code || null,
    vendor_category: app.vendor_category || null,
    clarification_remarks: app.clarification_remarks || null,
    rejection_reason: app.rejection_reason || null,
    company_name: app.company_name,
    business_type: app.business_type,
    registered_address: app.registered_address,
    city: app.city,
    state: app.state,
    pincode: app.pincode,
    country: app.country,
    contact_person: app.contact_person,
    designation: app.designation,
    mobile: app.mobile,
    email: app.email,
    website: app.website || "",
    pan_number: app.pan_number,
    gst_status: app.gst_status,
    gstin: app.gstin || "",
    gst_type: app.gst_type || "",
    gst_address: app.gst_address || "",
    account_holder_name: app.account_holder_name,
    bank_name: app.bank_name,
    branch_name: app.branch_name,
    account_number_masked: app.account_number_masked || maskAccountNumber(app.account_number || ""),
    ifsc_code: app.ifsc_code_plain || "",
    account_type: app.account_type,
    nature_of_business: app.nature_of_business,
    products_services: app.products_services,
    major_customers: app.major_customers || "",
    years_of_experience: app.years_of_experience ?? "",
    msme_registered: !!app.msme_registered,
    udyam_number: app.udyam_number || "",
    declaration_accepted: !!app.declaration_accepted,
    submitted_at: app.submitted_at,
    updated_at: app.updated_at,
    created_at: app.created_at,
    documents: docs,
    history,
  };
}

function bindStagedDocuments(tokens = [], applicationId) {
  if (!Array.isArray(tokens) || !tokens.length) return;
  for (const item of tokens) {
    const docId = Number(item?.doc_id || item?.id || 0);
    const tok = String(item?.upload_token || "");
    if (!docId || !tok) continue;
    const doc = (db.vendorDocuments || []).find(
      (d) => !d.deleted_at && Number(d.id) === docId && d.upload_token === tok && (!d.application_id || Number(d.application_id) === Number(applicationId))
    );
    if (doc) {
      doc.application_id = Number(applicationId);
      if (item.doc_type) doc.doc_type = String(item.doc_type).toUpperCase();
      doc.status = "ATTACHED";
    }
  }
}

function validateRequiredDocsForApp(app, documentTokens = []) {
  const attached = (db.vendorDocuments || []).filter((d) => !d.deleted_at && Number(d.application_id) === Number(app.id));
  const tokenDocs = Array.isArray(documentTokens) ? documentTokens : [];
  const typesPresent = new Set([
    ...attached.map((d) => String(d.doc_type || "").toUpperCase()),
    ...tokenDocs
      .filter((t) => {
        const d = (db.vendorDocuments || []).find((x) => !x.deleted_at && Number(x.id) === Number(t.doc_id) && x.upload_token === t.upload_token);
        return Boolean(d);
      })
      .map((t) => String(t.doc_type || "").toUpperCase()),
  ]);

  const errors = [];
  if (!typesPresent.has("PAN_CARD")) errors.push("PAN Card upload is required");
  if (!typesPresent.has("CANCELLED_CHEQUE")) errors.push("Cancelled Cheque / Bank Account Proof upload is required");
  if (["REGISTERED", "COMPOSITION"].includes(String(app.gst_status || "").toUpperCase()) && !typesPresent.has("GST_CERTIFICATE")) {
    errors.push("GST Registration Certificate upload is required for registered/composition vendors");
  }
  if (["Private Limited", "Public Limited", "LLP", "Partnership"].includes(String(app.business_type || "")) && !typesPresent.has("COMPANY_REG")) {
    errors.push("Company Registration Certificate upload is required for incorporated/partnership businesses");
  }
  return errors;
}

router.get("/config", (_req, res) => {
  res.json({
    company_name: db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.",
    max_upload_mb: Number(db.settings.vendor_max_upload_mb || 10),
    allowed_extensions: String(db.settings.vendor_allowed_extensions || "pdf,jpg,jpeg,png").split(",").map((s) => s.trim()),
    business_types: BUSINESS_TYPES,
    gst_statuses: GST_STATUSES,
    gst_types: GST_TYPES,
    account_types: ACCOUNT_TYPES,
    document_types: DOC_TYPES,
  });
});

router.post("/upload", upload.single("file"), (req, res) => {
  const file = req.file;
  const err = validateUploadedDocument(file, db.settings);
  if (err) return res.status(400).json({ detail: err });

  const docType = String(req.body?.doc_type || "OTHER").trim().toUpperCase();
  const saved = saveUploadBuffer("vendor_docs", file.originalname, file.buffer);
  const uploadToken = crypto.randomBytes(18).toString("base64url");
  const rec = {
    id: nextId(),
    application_id: null,
    vendor_id: null,
    doc_type: docType,
    original_filename: saved.originalFilename,
    mime_type: String(file.mimetype || "application/octet-stream"),
    file_size: saved.fileSize,
    sha256: saved.sha256,
    rel_path: saved.relPath,
    upload_token: uploadToken,
    status: "STAGED",
    uploaded_by: "vendor_applicant",
    uploaded_at: new Date().toISOString(),
  };
  db.vendorDocuments.push(rec);
  scheduleSave();
  res.status(201).json({
    doc_id: rec.id,
    upload_token: uploadToken,
    doc_type: rec.doc_type,
    original_filename: rec.original_filename,
    file_size: rec.file_size,
    uploaded_at: rec.uploaded_at,
  });
});

router.post("/register", (req, res) => {
  const b = req.body || {};
  const mode = String(b.mode || "SUBMIT").toUpperCase() === "DRAFT" ? "DRAFT" : "SUBMIT";
  if (mode === "DRAFT") {
    if (!String(b.company_name || "").trim() && !String(b.email || "").trim()) {
      return res.status(400).json({ detail: "Please enter at least Company Name or Email Address to save a draft" });
    }
  } else {
    const valErrors = validateVendorRegistrationPayload(b);
    if (valErrors.length) return res.status(400).json({ detail: valErrors[0], errors: valErrors });
  }

  const emailLower = String(b.email || "").trim().toLowerCase();
  if (mode === "SUBMIT" && emailLower) {
    const existingActive = (db.vendorUsers || []).find((u) => !u.deleted_at && String(u.email || "").toLowerCase() === emailLower);
    if (existingActive) {
      return res.status(409).json({ detail: "A registered vendor portal account already exists for this email address" });
    }
    const existingApp = (db.vendorApplications || []).find(
      (a) => !a.deleted_at && String(a.email || "").toLowerCase() === emailLower && !["REJECTED", "DRAFT"].includes(a.status)
    );
    if (existingApp) {
      return res.status(409).json({
        detail: `An active vendor registration (${existingApp.application_no}) already exists for this email. Use your tracking link to check status.`,
      });
    }
  }

  const id = nextId();
  const appNo = nextSeq("VENDOR_APP", getDefaultFyCode());
  const trackingToken = crypto.randomBytes(20).toString("base64url");
  const now = new Date().toISOString();
  const rawAccNo = String(b.account_number || "").trim();
  const rawIfsc = String(b.ifsc_code || "").trim().toUpperCase();

  const tempApp = {
    id,
    application_no: appNo,
    tracking_token: trackingToken,
    status: mode === "DRAFT" ? "DRAFT" : "SUBMITTED",
    company_name: String(b.company_name || "").trim(),
    business_type: String(b.business_type || "").trim(),
    registered_address: String(b.registered_address || "").trim(),
    city: String(b.city || "").trim(),
    state: String(b.state || "").trim(),
    pincode: String(b.pincode || "").trim(),
    country: String(b.country || "India").trim(),
    contact_person: String(b.contact_person || "").trim(),
    designation: String(b.designation || "").trim(),
    mobile: String(b.mobile || "").trim(),
    email: emailLower,
    website: String(b.website || "").trim(),
    pan_number: String(b.pan_number || "").trim().toUpperCase(),
    gst_status: String(b.gst_status || "REGISTERED").trim().toUpperCase(),
    gstin: String(b.gstin || "").trim().toUpperCase(),
    gst_type: String(b.gst_type || "").trim(),
    gst_address: String(b.gst_address || "").trim(),
    account_holder_name: String(b.account_holder_name || "").trim(),
    bank_name: String(b.bank_name || "").trim(),
    branch_name: String(b.branch_name || "").trim(),
    account_number_enc: rawAccNo ? encryptSensitive(rawAccNo) : "",
    account_number_masked: rawAccNo ? maskAccountNumber(rawAccNo) : "",
    ifsc_code_enc: rawIfsc ? encryptSensitive(rawIfsc) : "",
    ifsc_code_plain: rawIfsc,
    account_type: String(b.account_type || "Current").trim(),
    nature_of_business: String(b.nature_of_business || "").trim(),
    products_services: String(b.products_services || "").trim(),
    major_customers: String(b.major_customers || "").trim(),
    years_of_experience: b.years_of_experience !== undefined && b.years_of_experience !== "" ? Number(b.years_of_experience) : "",
    msme_registered: Boolean(b.msme_registered === true || b.msme_registered === "true" || b.msme_registered === "Yes"),
    udyam_number: String(b.udyam_number || "").trim().toUpperCase(),
    declaration_accepted: Boolean(b.declaration_accepted),
    verification: {
      pan_verified: false,
      gst_verified: false,
      bank_verified: false,
      docs_verified: false,
    },
    vendor_id: null,
    vendor_code: null,
    vendor_category: null,
    clarification_remarks: null,
    rejection_reason: null,
    submitted_at: mode === "SUBMIT" ? now : null,
    created_at: now,
    updated_at: now,
  };

  if (mode === "SUBMIT") {
    const docErrors = validateRequiredDocsForApp(tempApp, b.document_tokens || []);
    if (docErrors.length) return res.status(400).json({ detail: docErrors[0], errors: docErrors });
  }

  db.vendorApplications.unshift(tempApp);
  bindStagedDocuments(b.document_tokens || [], tempApp.id);

  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: tempApp.id,
    action: mode === "DRAFT" ? "SAVED_DRAFT" : "SUBMITTED",
    status_from: null,
    status_to: tempApp.status,
    actor_user_id: null,
    actor_name: tempApp.contact_person || tempApp.company_name || "Vendor Applicant",
    remarks: mode === "DRAFT" ? "Saved registration draft" : "Submitted vendor registration application",
    visibility: "PUBLIC",
    created_at: now,
  });

  if (mode === "SUBMIT") {
    const trackPath = `/vendor-register/status/${trackingToken}`;
    const originHint = String(req.headers.origin || resolveRequestOrigin(req) || "").replace(/\/+$/, "");
    const trackingUrl = originHint ? `${originHint}${trackPath}` : trackPath;

    sendVendorNotificationEmail("VENDOR_REG_SUBMITTED", {
      toEmail: tempApp.email,
      vars: {
        application_no: tempApp.application_no,
        vendor_name: tempApp.company_name,
        contact_person: tempApp.contact_person || "Partner",
        tracking_url: trackingUrl,
      },
      targetDepartment: "PUR",
      internalTitle: `New Vendor Registration: ${tempApp.company_name} (${tempApp.application_no})`,
      internalBody: `${tempApp.company_name} submitted vendor onboarding documents for review.`,
      linkPath: "/purchase/vendor-onboarding",
      severity: "INFO",
    });
  }

  addAudit(null, "vendor_onboarding", mode === "DRAFT" ? "DRAFT" : "SUBMIT", tempApp.application_no, null, null, { company_name: tempApp.company_name, status: tempApp.status }, "Public vendor portal registration", req.ip);
  saveNow();

  res.status(201).json({
    ok: true,
    application: sanitizePublicApplication(tempApp),
    tracking_path: `/vendor-register/status/${trackingToken}`,
  });
});

router.get("/track/:token", (req, res) => {
  const token = String(req.params.token || "").trim();
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && a.tracking_token === token);
  if (!app) return res.status(404).json({ detail: "Application tracking link not found or expired" });
  res.json(sanitizePublicApplication(app));
});

router.get("/track/:token/documents/:docId/download", (req, res) => {
  const token = String(req.params.token || "").trim();
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && a.tracking_token === token);
  if (!app) return res.status(404).json({ detail: "Tracking link not found" });
  const doc = (db.vendorDocuments || []).find(
    (d) => !d.deleted_at && Number(d.id) === Number(req.params.docId) && Number(d.application_id) === Number(app.id)
  );
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored document file missing" });
  const safeFilename = path.basename(doc.original_filename || "document.pdf").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", doc.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

router.put("/track/:token/resubmit", (req, res) => {
  const token = String(req.params.token || "").trim();
  const app = (db.vendorApplications || []).find((a) => !a.deleted_at && a.tracking_token === token);
  if (!app) return res.status(404).json({ detail: "Tracking link not found" });
  if (!["DRAFT", "CLARIFICATION_REQUIRED"].includes(String(app.status || "").toUpperCase())) {
    return res.status(400).json({ detail: `Application cannot be modified in "${app.status}" status` });
  }

  const b = req.body || {};
  const mode = String(b.mode || "SUBMIT").toUpperCase() === "DRAFT" ? "DRAFT" : "SUBMIT";
  const prevStatus = app.status;

  // Build candidate merged state for validation without corrupting encrypted fields if masked
  const accInput = String(b.account_number || "").trim();
  const hasNewAcc = accInput && !/^X+[0-9*]+$/i.test(accInput) && !/^\*+$/.test(accInput);
  const candidate = {
    ...app,
    company_name: b.company_name !== undefined ? String(b.company_name || "").trim() : app.company_name,
    business_type: b.business_type !== undefined ? String(b.business_type || "").trim() : app.business_type,
    registered_address: b.registered_address !== undefined ? String(b.registered_address || "").trim() : app.registered_address,
    city: b.city !== undefined ? String(b.city || "").trim() : app.city,
    state: b.state !== undefined ? String(b.state || "").trim() : app.state,
    pincode: b.pincode !== undefined ? String(b.pincode || "").trim() : app.pincode,
    country: b.country !== undefined ? String(b.country || "India").trim() : app.country,
    contact_person: b.contact_person !== undefined ? String(b.contact_person || "").trim() : app.contact_person,
    designation: b.designation !== undefined ? String(b.designation || "").trim() : app.designation,
    mobile: b.mobile !== undefined ? String(b.mobile || "").trim() : app.mobile,
    email: b.email !== undefined ? String(b.email || "").trim().toLowerCase() : app.email,
    website: b.website !== undefined ? String(b.website || "").trim() : app.website,
    pan_number: b.pan_number !== undefined ? String(b.pan_number || "").trim().toUpperCase() : app.pan_number,
    gst_status: b.gst_status !== undefined ? String(b.gst_status || "").trim().toUpperCase() : app.gst_status,
    gstin: b.gstin !== undefined ? String(b.gstin || "").trim().toUpperCase() : app.gstin,
    gst_type: b.gst_type !== undefined ? String(b.gst_type || "").trim() : app.gst_type,
    gst_address: b.gst_address !== undefined ? String(b.gst_address || "").trim() : app.gst_address,
    account_holder_name: b.account_holder_name !== undefined ? String(b.account_holder_name || "").trim() : app.account_holder_name,
    bank_name: b.bank_name !== undefined ? String(b.bank_name || "").trim() : app.bank_name,
    branch_name: b.branch_name !== undefined ? String(b.branch_name || "").trim() : app.branch_name,
    account_number: hasNewAcc ? accInput : (app.account_number_enc ? "00000000" : ""),
    ifsc_code: b.ifsc_code !== undefined ? String(b.ifsc_code || "").trim().toUpperCase() : app.ifsc_code_plain,
    account_type: b.account_type !== undefined ? String(b.account_type || "").trim() : app.account_type,
    nature_of_business: b.nature_of_business !== undefined ? String(b.nature_of_business || "").trim() : app.nature_of_business,
    products_services: b.products_services !== undefined ? String(b.products_services || "").trim() : app.products_services,
    major_customers: b.major_customers !== undefined ? String(b.major_customers || "").trim() : app.major_customers,
    years_of_experience: b.years_of_experience !== undefined ? b.years_of_experience : app.years_of_experience,
    msme_registered: b.msme_registered !== undefined ? Boolean(b.msme_registered === true || b.msme_registered === "true" || b.msme_registered === "Yes") : app.msme_registered,
    udyam_number: b.udyam_number !== undefined ? String(b.udyam_number || "").trim().toUpperCase() : app.udyam_number,
    declaration_accepted: b.declaration_accepted !== undefined ? Boolean(b.declaration_accepted) : app.declaration_accepted,
  };

  if (mode === "SUBMIT") {
    const valErrors = validateVendorRegistrationPayload(candidate);
    if (valErrors.length) return res.status(400).json({ detail: valErrors[0], errors: valErrors });
    const docErrors = validateRequiredDocsForApp(candidate, b.document_tokens || []);
    if (docErrors.length) return res.status(400).json({ detail: docErrors[0], errors: docErrors });
  }

  Object.assign(app, {
    company_name: candidate.company_name,
    business_type: candidate.business_type,
    registered_address: candidate.registered_address,
    city: candidate.city,
    state: candidate.state,
    pincode: candidate.pincode,
    country: candidate.country,
    contact_person: candidate.contact_person,
    designation: candidate.designation,
    mobile: candidate.mobile,
    email: candidate.email,
    website: candidate.website,
    pan_number: candidate.pan_number,
    gst_status: candidate.gst_status,
    gstin: candidate.gstin,
    gst_type: candidate.gst_type,
    gst_address: candidate.gst_address,
    account_holder_name: candidate.account_holder_name,
    bank_name: candidate.bank_name,
    branch_name: candidate.branch_name,
    account_type: candidate.account_type,
    nature_of_business: candidate.nature_of_business,
    products_services: candidate.products_services,
    major_customers: candidate.major_customers,
    years_of_experience: candidate.years_of_experience,
    msme_registered: candidate.msme_registered,
    udyam_number: candidate.udyam_number,
    declaration_accepted: candidate.declaration_accepted,
    updated_at: new Date().toISOString(),
  });

  if (hasNewAcc) {
    app.account_number_enc = encryptSensitive(accInput);
    app.account_number_masked = maskAccountNumber(accInput);
  }
  if (b.ifsc_code !== undefined && String(b.ifsc_code || "").trim()) {
    const cleanIfsc = String(b.ifsc_code).trim().toUpperCase();
    app.ifsc_code_enc = encryptSensitive(cleanIfsc);
    app.ifsc_code_plain = cleanIfsc;
  }

  bindStagedDocuments(b.document_tokens || [], app.id);

  if (mode === "SUBMIT") {
    app.status = prevStatus === "CLARIFICATION_REQUIRED" ? "RESUBMITTED" : "SUBMITTED";
    app.submitted_at = app.submitted_at || new Date().toISOString();
    app.clarification_remarks = null;
  }

  db.vendorApprovalHistory.unshift({
    id: nextId(),
    application_id: app.id,
    action: mode === "DRAFT" ? "UPDATED_DRAFT" : prevStatus === "CLARIFICATION_REQUIRED" ? "RESUBMITTED" : "SUBMITTED",
    status_from: prevStatus,
    status_to: app.status,
    actor_user_id: null,
    actor_name: app.contact_person || app.company_name,
    remarks: String(b.vendor_note || (prevStatus === "CLARIFICATION_REQUIRED" ? "Clarification details and revised documents submitted" : "Submitted application")).trim(),
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  if (mode === "SUBMIT") {
    const trackPath = `/vendor-register/status/${app.tracking_token}`;
    const originHint = String(req.headers.origin || resolveRequestOrigin(req) || "").replace(/\/+$/, "");
    const trackingUrl = originHint ? `${originHint}${trackPath}` : trackPath;

    sendVendorNotificationEmail("VENDOR_REG_SUBMITTED", {
      toEmail: app.email,
      vars: {
        application_no: app.application_no,
        vendor_name: app.company_name,
        contact_person: app.contact_person || "Partner",
        tracking_url: trackingUrl,
      },
      targetDepartment: "PUR",
      internalTitle: `Vendor Application ${app.status === "RESUBMITTED" ? "Resubmitted" : "Submitted"}: ${app.company_name} (${app.application_no})`,
      internalBody: `${app.company_name} updated and submitted onboarding application ${app.application_no}.`,
      linkPath: "/purchase/vendor-onboarding",
      severity: "INFO",
    });
  }

  addAudit(null, "vendor_onboarding", app.status, app.application_no, null, { status: prevStatus }, { status: app.status }, "Vendor updated via tracking link", req.ip);
  saveNow();
  res.json({ ok: true, application: sanitizePublicApplication(app) });
});

module.exports = router;
