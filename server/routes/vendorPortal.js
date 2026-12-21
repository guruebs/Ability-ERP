"use strict";

const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const path = require("path");
const { db, nextId, nextSeq, getDefaultFyCode, saveUploadBuffer, readStoredFile, addAudit, scheduleSave, saveNow } = require("../store");
const { signToken, verifyToken, validatePasswordStrength } = require("../security");
const { encryptSensitive, maskAccountNumber, validateUploadedDocument } = require("../vendorCrypto");
const { validateVendorInvoiceSubmission, round2 } = require("../vendorValidation");
const { sendVendorNotificationEmail } = require("../vendorMailer");
const { generateVendorInvoiceAckPdf } = require("../pdf");

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function vendorUserById(id) {
  return (db.vendorUsers || []).find((u) => !u.deleted_at && Number(u.id) === Number(id)) || null;
}

function vendorById(id) {
  return (db.vendors || []).find((v) => !v.deleted_at && Number(v.id) === Number(id)) || null;
}

function vendorPortalMePayload(vu, vendor) {
  return {
    id: vu.id,
    vendor_id: vendor.id,
    vendor_code: vendor.vendor_code,
    company_name: vendor.name,
    registration_status: vendor.onboarding_status || (vendor.is_active ? "APPROVED" : "SUSPENDED"),
    username: vu.username,
    email: vu.email,
    contact_person: vu.full_name || vendor.contact_person,
    must_change_password: !!vu.must_change_password,
    last_login_at: vu.last_login_at || null,
    is_active: vu.is_active !== false && vendor.is_active !== false,
  };
}

function vendorAuthRequired(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!token) return res.status(401).json({ detail: "Not authenticated" });

  try {
    const data = verifyToken(token);
    if (data.typ !== "vendor_session") return res.status(401).json({ detail: "Invalid vendor session token" });
    const sess = db.vendorSessions?.get(data.sid);
    if (!sess || sess.revoked) return res.status(401).json({ detail: "Vendor session ended. Please sign in again." });

    const timeoutMins = parseInt(db.settings.session_timeout_minutes || "30", 10);
    if (sess.lastSeenAt && Date.now() - sess.lastSeenAt > timeoutMins * 60 * 1000) {
      sess.revoked = true;
      scheduleSave();
      return res.status(401).json({ detail: "Session expired due to inactivity. Please sign in again." });
    }

    const vu = vendorUserById(data.vuid);
    if (!vu || vu.is_active === false) return res.status(401).json({ detail: "Vendor login disabled or missing" });
    if (vu.locked_until && new Date(vu.locked_until).getTime() > Date.now()) {
      return res.status(423).json({ detail: "Account temporarily locked due to failed login attempts." });
    }

    const vendor = vendorById(vu.vendor_id);
    if (!vendor) return res.status(403).json({ detail: "Vendor master record not found" });
    if (vendor.is_active === false || String(vendor.onboarding_status || "").toUpperCase() === "SUSPENDED") {
      return res.status(403).json({ detail: "Your vendor account is currently suspended or inactive." });
    }

    const allowedDuringForcedRotation = ["/auth/me", "/auth/logout", "/auth/change-password"];
    if (vu.must_change_password && !allowedDuringForcedRotation.includes(req.path)) {
      return res.status(403).json({ detail: "Please change your temporary password before continuing." });
    }

    sess.lastSeenAt = Date.now();
    req.vctx = {
      vendorUser: vu,
      vendor,
      sessionId: data.sid,
      ip: req.ip || req.socket?.remoteAddress || "127.0.0.1",
    };
    return next();
  } catch {
    return res.status(401).json({ detail: "Vendor session expired. Please sign in again." });
  }
}

function serializeVendorInvoiceForPortal(inv) {
  const vendor = vendorById(inv.vendor_id);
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
  const history = (db.invoiceApprovalHistory || [])
    .filter((h) => Number(h.invoice_id) === Number(inv.id) && h.visibility !== "INTERNAL")
    .map((h) => ({
      id: h.id,
      stage: h.stage,
      action: h.action,
      status_from: h.status_from,
      status_to: h.status_to,
      actor_name: h.actor_name,
      actor_role: h.actor_role,
      remarks: h.remarks,
      created_at: h.created_at,
    }));
  const payments = (db.vendorPayments || [])
    .filter(
      (p) =>
        !p.deleted_at &&
        p.status === "RELEASED" &&
        Array.isArray(p.allocations) &&
        p.allocations.some((a) => Number(a.invoice_id) === Number(inv.id))
    )
    .map((p) => {
      const alloc = p.allocations.find((a) => Number(a.invoice_id) === Number(inv.id));
      return {
        id: p.id,
        payment_no: p.payment_no,
        payment_date: p.payment_date,
        utr_no: p.utr_no,
        paid_amount: round2(alloc?.paid_amount || 0),
        tds_deducted: round2(alloc?.tds_deducted || 0),
        other_deductions: round2(alloc?.other_deductions || 0),
        status: p.status,
      };
    });

  const paidAmount = round2(inv.paid_amount || 0);
  const approvedAmt = round2(inv.approved_amount ?? inv.total_amount);
  const outstanding = Math.max(0, round2(approvedAmt - paidAmount));
  const canEdit = ["DRAFT", "CLARIFICATION_REQUIRED"].includes(String(inv.status || "").toUpperCase());

  return {
    ...inv,
    vendor_code: vendor?.vendor_code || inv.vendor_code,
    vendor_name: vendor?.name || inv.vendor_name,
    approved_amount: approvedAmt,
    paid_amount: paidAmount,
    outstanding_amount: outstanding,
    can_edit: canEdit,
    documents: docs,
    history,
    payments,
  };
}

// ---------- Auth Endpoints ----------
router.post("/auth/login", (req, res) => {
  const b = req.body || {};
  const login = String(b.username || b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!login || !password) return res.status(400).json({ detail: "Email/Username and password are required" });

  const vu = (db.vendorUsers || []).find(
    (u) => !u.deleted_at && (String(u.username || "").toLowerCase() === login || String(u.email || "").toLowerCase() === login)
  );
  if (!vu) return res.status(401).json({ detail: "Invalid vendor credentials" });

  if (vu.locked_until && new Date(vu.locked_until).getTime() > Date.now()) {
    return res.status(423).json({ detail: "Account temporarily locked due to repeated failed attempts." });
  }
  if (vu.is_active === false) {
    return res.status(403).json({ detail: "Vendor portal login is disabled. Contact Purchase/Admin." });
  }

  const vendor = vendorById(vu.vendor_id);
  if (!vendor || vendor.is_active === false || String(vendor.onboarding_status || "").toUpperCase() === "SUSPENDED") {
    return res.status(403).json({ detail: "Vendor account is suspended or inactive." });
  }

  if (!bcrypt.compareSync(password, vu.password_hash || "")) {
    vu.failed_attempts = Number(vu.failed_attempts || 0) + 1;
    const maxFails = parseInt(db.settings.max_failed_logins || "5", 10);
    if (vu.failed_attempts >= maxFails) {
      const lockMins = parseInt(db.settings.lockout_minutes || "15", 10);
      vu.locked_until = new Date(Date.now() + lockMins * 60 * 1000).toISOString();
    }
    scheduleSave();
    return res.status(401).json({ detail: "Invalid vendor credentials" });
  }

  vu.failed_attempts = 0;
  vu.locked_until = null;
  vu.last_login_at = new Date().toISOString();

  const sid = crypto.randomBytes(18).toString("base64url");
  db.vendorSessions.set(sid, {
    id: sid,
    vendorUserId: vu.id,
    vendorId: vendor.id,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    revoked: false,
  });
  const token = signToken({ typ: "vendor_session", sid, vuid: vu.id, vid: vendor.id }, 480);

  addAudit(null, "vendor_portal", "VENDOR_LOGIN", vendor.vendor_code, null, null, { email: vu.email }, "Vendor portal login", req.ip);
  saveNow();
  res.json({
    access_token: token,
    vendor_user: vendorPortalMePayload(vu, vendor),
  });
});

router.post("/auth/logout", vendorAuthRequired, (req, res) => {
  const sess = db.vendorSessions?.get(req.vctx.sessionId);
  if (sess) sess.revoked = true;
  scheduleSave();
  res.json({ ok: true });
});

router.get("/auth/me", vendorAuthRequired, (req, res) => {
  res.json({ vendor_user: vendorPortalMePayload(req.vctx.vendorUser, req.vctx.vendor) });
});

router.post("/auth/change-password", vendorAuthRequired, (req, res) => {
  const b = req.body || {};
  const vu = req.vctx.vendorUser;
  if (!bcrypt.compareSync(String(b.current_password || ""), vu.password_hash || "")) {
    return res.status(400).json({ detail: "Current password is incorrect" });
  }
  const pwErr = validatePasswordStrength(b.new_password);
  if (pwErr) return res.status(400).json({ detail: pwErr });
  vu.password_hash = bcrypt.hashSync(String(b.new_password), 10);
  vu.must_change_password = false;
  vu.updated_at = new Date().toISOString();
  addAudit(null, "vendor_portal", "VENDOR_PASSWORD_CHANGED", req.vctx.vendor.vendor_code, null, null, { email: vu.email }, "Vendor changed portal password", req.vctx.ip);
  saveNow();
  res.json({ ok: true, vendor_user: vendorPortalMePayload(vu, req.vctx.vendor) });
});

// ---------- Dashboard ----------
router.get("/dashboard", vendorAuthRequired, (req, res) => {
  const vendor = req.vctx.vendor;
  const myInvoices = (db.vendorInvoices || []).filter((i) => !i.deleted_at && Number(i.vendor_id) === Number(vendor.id));
  const nonDraft = myInvoices.filter((i) => i.status !== "DRAFT");
  const pendingStatuses = new Set(["SUBMITTED", "UNDER_PURCHASE_REVIEW", "UNDER_PROJECT_REVIEW", "UNDER_ACCOUNTS_REVIEW", "CLARIFICATION_REQUIRED"]);
  const approvedStatuses = new Set(["APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID"]);

  const totalInvoices = nonDraft.length;
  const pendingInvoices = nonDraft.filter((i) => pendingStatuses.has(i.status)).length;
  const approvedInvoices = nonDraft.filter((i) => approvedStatuses.has(i.status)).length;
  const paidInvoices = nonDraft.filter((i) => i.status === "PAID").length;
  const rejectedInvoices = nonDraft.filter((i) => i.status === "REJECTED").length;
  const clarificationInvoices = nonDraft.filter((i) => i.status === "CLARIFICATION_REQUIRED").length;

  const totalClaimed = round2(nonDraft.filter((i) => i.status !== "REJECTED").reduce((s, i) => s + Number(i.total_amount || 0), 0));
  const totalPaid = round2(nonDraft.reduce((s, i) => s + Number(i.paid_amount || 0), 0));
  const outstandingAmount = round2(
    nonDraft
      .filter((i) => ["APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID"].includes(i.status))
      .reduce((s, i) => s + Math.max(0, Number(i.approved_amount ?? i.total_amount ?? 0) - Number(i.paid_amount || 0)), 0)
  );

  res.json({
    vendor_code: vendor.vendor_code,
    company_name: vendor.name,
    registration_status: vendor.onboarding_status || (vendor.is_active ? "APPROVED" : "SUSPENDED"),
    vendor_category: vendor.category || "General",
    kpis: {
      total_invoices: totalInvoices,
      pending_invoices: pendingInvoices,
      approved_invoices: approvedInvoices,
      paid_invoices: paidInvoices,
      rejected_invoices: rejectedInvoices,
      clarification_invoices: clarificationInvoices,
      total_claimed_amount: totalClaimed,
      total_paid_amount: totalPaid,
      outstanding_amount: outstandingAmount,
    },
    recent_invoices: myInvoices.slice(0, 8).map(serializeVendorInvoiceForPortal),
  });
});

// ---------- Company Profile & Change Requests ----------
router.get("/profile", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const contacts = (db.vendorContacts || []).filter((c) => Number(c.vendor_id) === Number(v.id));
  const addresses = (db.vendorAddresses || []).filter((a) => Number(a.vendor_id) === Number(v.id));
  const tax = (db.vendorTaxDetails || []).find((t) => Number(t.vendor_id) === Number(v.id)) || null;
  const bankRaw = (db.vendorBankDetails || []).find((b) => Number(b.vendor_id) === Number(v.id)) || null;
  const bank = bankRaw
    ? {
        id: bankRaw.id,
        account_holder_name: bankRaw.account_holder_name,
        bank_name: bankRaw.bank_name,
        branch_name: bankRaw.branch_name,
        account_number_masked: bankRaw.account_number_masked || maskAccountNumber(""),
        ifsc_code: bankRaw.ifsc_code_plain || "",
        account_type: bankRaw.account_type,
        verified_at: bankRaw.verified_at || null,
      }
    : null;

  const docs = (db.vendorDocuments || [])
    .filter((d) => !d.deleted_at && (Number(d.vendor_id) === Number(v.id) || (v.application_id && Number(d.application_id) === Number(v.application_id))))
    .map((d) => ({
      id: d.id,
      doc_type: d.doc_type,
      original_filename: d.original_filename,
      file_size: d.file_size,
      uploaded_at: d.uploaded_at,
    }));

  const changeRequests = (db.vendorChangeRequests || [])
    .filter((cr) => Number(cr.vendor_id) === Number(v.id))
    .map((cr) => ({
      id: cr.id,
      request_no: cr.request_no,
      change_type: cr.change_type,
      status: cr.status,
      requested_changes: cr.requested_changes_safe || cr.requested_changes,
      reason: cr.reason,
      admin_remarks: cr.admin_remarks || null,
      created_at: cr.created_at,
      reviewed_at: cr.reviewed_at || null,
    }));

  res.json({
    vendor: {
      id: v.id,
      vendor_code: v.vendor_code,
      name: v.name,
      business_type: v.business_type || "",
      category: v.category || "",
      gstin: v.gstin || "",
      pan: v.pan || "",
      address: v.address || "",
      city: v.city || "",
      state: v.state || "",
      pincode: v.pincode || "",
      country: v.country || "India",
      website: v.website || "",
      contact_person: v.contact_person || "",
      contact_email: v.contact_email || "",
      contact_phone: v.contact_phone || "",
      nature_of_business: v.nature_of_business || "",
      products_services: v.products_services || "",
      msme_registered: !!v.msme_registered,
      udyam_number: v.udyam_number || "",
      onboarding_status: v.onboarding_status || "APPROVED",
      is_active: v.is_active !== false,
    },
    contacts,
    addresses,
    tax,
    bank,
    documents: docs,
    change_requests: changeRequests,
  });
});

router.post("/documents/upload", vendorAuthRequired, upload.single("file"), (req, res) => {
  const err = validateUploadedDocument(req.file, db.settings);
  if (err) return res.status(400).json({ detail: err });

  const docType = String(req.body?.doc_type || "OTHER").trim().toUpperCase();
  const saved = saveUploadBuffer("vendor_docs", req.file.originalname, req.file.buffer);
  const rec = {
    id: nextId(),
    application_id: req.vctx.vendor.application_id || null,
    vendor_id: req.vctx.vendor.id,
    doc_type: docType,
    original_filename: saved.originalFilename,
    mime_type: String(req.file.mimetype || "application/octet-stream"),
    file_size: saved.fileSize,
    sha256: saved.sha256,
    rel_path: saved.relPath,
    status: "VENDOR_UPLOADED",
    uploaded_by: req.vctx.vendorUser.email,
    uploaded_at: new Date().toISOString(),
  };
  db.vendorDocuments.push(rec);
  scheduleSave();
  res.status(201).json({
    id: rec.id,
    doc_type: rec.doc_type,
    original_filename: rec.original_filename,
    file_size: rec.file_size,
    uploaded_at: rec.uploaded_at,
  });
});

router.get("/documents/:docId/download", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const doc = (db.vendorDocuments || []).find(
    (d) =>
      !d.deleted_at &&
      Number(d.id) === Number(req.params.docId) &&
      (Number(d.vendor_id) === Number(v.id) || (v.application_id && Number(d.application_id) === Number(v.application_id)))
  );
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored document file missing" });
  const safeFilename = path.basename(doc.original_filename || "document.pdf").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", doc.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

router.post("/profile/change-request", vendorAuthRequired, (req, res) => {
  const b = req.body || {};
  const changeType = String(b.change_type || "COMPANY").trim().toUpperCase();
  if (!["COMPANY", "GST", "BANK", "DOCUMENTS"].includes(changeType)) {
    return res.status(400).json({ detail: "Invalid change request type" });
  }
  const reason = String(b.reason || "").trim();
  if (!reason) return res.status(400).json({ detail: "Reason for change is required" });

  const vendor = req.vctx.vendor;
  const changes = b.changes || {};
  const safeChanges = { ...changes };
  let bankEncrypted = null;

  if (changeType === "BANK") {
    const accNo = String(changes.account_number || "").trim();
    const ifsc = String(changes.ifsc_code || "").trim().toUpperCase();
    if (!/^[0-9]{6,22}$/.test(accNo)) return res.status(400).json({ detail: "Valid numeric Bank Account Number is required" });
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return res.status(400).json({ detail: "Valid 11-character IFSC Code is required" });
    if (!String(changes.bank_name || "").trim() || !String(changes.account_holder_name || "").trim()) {
      return res.status(400).json({ detail: "Bank Name and Account Holder Name are required" });
    }
    bankEncrypted = {
      account_holder_name: String(changes.account_holder_name).trim(),
      bank_name: String(changes.bank_name).trim(),
      branch_name: String(changes.branch_name || "").trim(),
      account_type: String(changes.account_type || "Current").trim(),
      account_number_enc: encryptSensitive(accNo),
      account_number_masked: maskAccountNumber(accNo),
      ifsc_code_enc: encryptSensitive(ifsc),
      ifsc_code_plain: ifsc,
    };
    safeChanges.account_number = maskAccountNumber(accNo);
  }

  const docIds = Array.isArray(b.doc_ids)
    ? b.doc_ids
        .map((id) => Number(id))
        .filter((id) =>
          (db.vendorDocuments || []).some((d) => !d.deleted_at && Number(d.id) === id && Number(d.vendor_id) === Number(vendor.id))
        )
    : [];

  if (changeType === "BANK" && docIds.length === 0) {
    return res.status(400).json({ detail: "Please upload updated Cancelled Cheque / Bank Proof for bank detail change" });
  }

  const cr = {
    id: nextId(),
    request_no: `VCR-${Date.now().toString().slice(-6)}`,
    vendor_id: vendor.id,
    vendor_code: vendor.vendor_code,
    vendor_name: vendor.name,
    change_type: changeType,
    requires_admin_approval: true,
    requested_changes: bankEncrypted || safeChanges,
    requested_changes_safe: safeChanges,
    doc_ids: docIds,
    reason,
    status: "PENDING_APPROVAL",
    requested_by_vendor_user: req.vctx.vendorUser.id,
    created_at: new Date().toISOString(),
  };

  db.vendorChangeRequests.unshift(cr);
  db.notifications.unshift({
    id: nextId(),
    created_at: new Date().toISOString(),
    severity: changeType === "BANK" ? "WARNING" : "INFO",
    module: "vendor_onboarding",
    event: "VENDOR_CHANGE_REQUEST",
    title: `Vendor ${changeType} Change Request: ${vendor.name} (${vendor.vendor_code})`,
    body: `${vendor.name} requested a ${changeType} update (${cr.request_no}). Admin / Purchase Manager approval required.`,
    link_path: "/purchase/vendor-onboarding",
    target_department: "PUR",
    is_read: false,
    read_at: null,
    actions: [],
  });
  addAudit(null, "vendor_onboarding", "CHANGE_REQUEST", vendor.vendor_code, null, null, { request_no: cr.request_no, change_type: changeType }, reason, req.vctx.ip);
  saveNow();

  res.status(201).json({ ok: true, change_request: { ...cr, requested_changes: cr.requested_changes_safe } });
});

// ---------- Purchase Orders (Own Vendor Read-only) ----------
router.get("/purchase-orders", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const rows = (db.purchaseOrders || [])
    .filter(
      (po) =>
        !po.deleted_at &&
        Number(po.vendor_id) === Number(v.id) &&
        !["DRAFT", "REJECTED", "CANCELLED"].includes(String(po.status || "").toUpperCase())
    )
    .map((po) => ({
      id: po.id,
      po_no: po.po_no,
      po_date: String(po.po_date || po.created_at || "").slice(0, 10),
      project_name: po.project_name || po.title || "",
      project_location: po.delivery_location || po.site_location || "",
      grand_total: round2(po.grand_total || 0),
      status: po.status,
    }));
  res.json(rows);
});

// ---------- Vendor Invoices ----------
router.post("/invoices/upload", vendorAuthRequired, upload.single("file"), (req, res) => {
  const err = validateUploadedDocument(req.file, db.settings);
  if (err) return res.status(400).json({ detail: err });

  const docRole = String(req.body?.doc_role || "SUPPORTING_DOC").trim().toUpperCase();
  if (docRole === "INVOICE_PDF" && path.extname(req.file.originalname || "").toLowerCase() !== ".pdf") {
    return res.status(400).json({ detail: "Main Invoice document must be a PDF file" });
  }
  const saved = saveUploadBuffer("vendor_invoices", req.file.originalname, req.file.buffer);
  const uploadToken = crypto.randomBytes(16).toString("base64url");
  const rec = {
    id: nextId(),
    invoice_id: null,
    vendor_id: req.vctx.vendor.id,
    doc_role: docRole,
    original_filename: saved.originalFilename,
    mime_type: String(req.file.mimetype || "application/octet-stream"),
    file_size: saved.fileSize,
    sha256: saved.sha256,
    rel_path: saved.relPath,
    upload_token: uploadToken,
    uploaded_by: req.vctx.vendorUser.email,
    uploaded_at: new Date().toISOString(),
  };
  db.vendorInvoiceDocuments.push(rec);
  scheduleSave();
  res.status(201).json({
    doc_id: rec.id,
    upload_token: uploadToken,
    doc_role: rec.doc_role,
    original_filename: rec.original_filename,
    file_size: rec.file_size,
  });
});

function bindInvoiceStagedDocs(tokens = [], invoiceId, vendorId) {
  if (!Array.isArray(tokens)) return;
  for (const t of tokens) {
    const docId = Number(t?.doc_id || t?.id || 0);
    const tok = String(t?.upload_token || "");
    const doc = (db.vendorInvoiceDocuments || []).find(
      (d) =>
        !d.deleted_at &&
        Number(d.id) === docId &&
        Number(d.vendor_id) === Number(vendorId) &&
        ((tok && d.upload_token === tok) || Number(d.invoice_id) === Number(invoiceId))
    );
    if (doc) {
      doc.invoice_id = Number(invoiceId);
      if (t.doc_role) doc.doc_role = String(t.doc_role).toUpperCase();
    }
  }
}

router.get("/invoices", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const rows = (db.vendorInvoices || [])
    .filter((i) => !i.deleted_at && Number(i.vendor_id) === Number(v.id))
    .map(serializeVendorInvoiceForPortal);
  res.json(rows);
});

router.get("/invoices/:id", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const inv = (db.vendorInvoices || []).find(
    (i) => !i.deleted_at && Number(i.id) === Number(req.params.id) && Number(i.vendor_id) === Number(v.id)
  );
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  res.json(serializeVendorInvoiceForPortal(inv));
});

router.post("/invoices", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const b = req.body || {};
  const mode = String(b.mode || "SUBMIT").toUpperCase() === "DRAFT" ? "DRAFT" : "SUBMIT";
  const tempId = nextId();

  const stagedDocs = (b.document_tokens || [])
    .map((t) => {
      const d = (db.vendorInvoiceDocuments || []).find(
        (x) => !x.deleted_at && Number(x.id) === Number(t.doc_id) && Number(x.vendor_id) === Number(v.id) && x.upload_token === t.upload_token
      );
      return d ? { ...d, doc_role: String(t.doc_role || d.doc_role || "").toUpperCase() } : null;
    })
    .filter(Boolean);

  let matchedPo = null;
  if (mode === "SUBMIT") {
    const check = validateVendorInvoiceSubmission({
      vendor: v,
      payload: b,
      existingInvoices: db.vendorInvoices || [],
      purchaseOrders: db.purchaseOrders || [],
      attachments: stagedDocs,
      requirePoByDefault: String(db.settings.vendor_po_mandatory || "true") === "true",
    });
    if (check.errors.length) return res.status(400).json({ detail: check.errors[0], errors: check.errors });
    matchedPo = check.matchedPo;
  } else if (b.po_number) {
    matchedPo = (db.purchaseOrders || []).find(
      (p) => !p.deleted_at && Number(p.vendor_id) === Number(v.id) && String(p.po_no || "").toLowerCase() === String(b.po_number).trim().toLowerCase()
    ) || null;
  }

  const now = new Date().toISOString();
  const erpRef = nextSeq("VENDOR_INV", getDefaultFyCode());
  const basic = round2(b.basic_amount);
  const cgst = round2(b.cgst_amount);
  const sgst = round2(b.sgst_amount);
  const igst = round2(b.igst_amount);
  const other = round2(b.other_charges);
  const tds = round2(b.tds_amount);
  const total = round2(b.total_amount || basic + cgst + sgst + igst + other - tds);

  const projectRequired = b.project_verification_required !== undefined ? Boolean(b.project_verification_required) : Boolean(String(b.project_name || matchedPo?.project_name || "").trim());

  const inv = {
    id: tempId,
    erp_invoice_ref: erpRef,
    vendor_id: v.id,
    vendor_code: v.vendor_code,
    vendor_name: v.name,
    invoice_number: String(b.invoice_number || "").trim(),
    invoice_date: String(b.invoice_date || "").trim(),
    po_id: matchedPo ? matchedPo.id : null,
    po_number: matchedPo ? matchedPo.po_no : String(b.po_number || "").trim(),
    po_date: String(b.po_date || (matchedPo?.created_at ? String(matchedPo.created_at).slice(0, 10) : "")).trim(),
    project_name: String(b.project_name || matchedPo?.project_name || "").trim(),
    project_location: String(b.project_location || matchedPo?.delivery_location || "").trim(),
    invoice_type: String(b.invoice_type || "PO_BASED").trim().toUpperCase(),
    basic_amount: basic,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
    other_charges: other,
    tds_amount: tds,
    total_amount: total,
    approved_amount: total,
    paid_amount: 0,
    remarks: String(b.remarks || "").trim(),
    project_verification_required: projectRequired,
    purchase_verified: false,
    project_verified: false,
    accounts_verified: false,
    payment_eligible: false,
    status: mode === "DRAFT" ? "DRAFT" : "UNDER_PURCHASE_REVIEW",
    due_date: b.due_date || null,
    submitted_at: mode === "SUBMIT" ? now : null,
    created_at: now,
    updated_at: now,
  };

  db.vendorInvoices.unshift(inv);
  bindInvoiceStagedDocs(b.document_tokens || [], inv.id, v.id);

  if (mode === "DRAFT") {
    db.invoiceApprovalHistory.unshift({
      id: nextId(),
      invoice_id: inv.id,
      stage: "VENDOR_DRAFT",
      action: "SAVED_DRAFT",
      status_from: null,
      status_to: "DRAFT",
      actor_name: req.vctx.vendorUser.full_name || v.name,
      actor_role: "Vendor",
      remarks: "Invoice saved as draft",
      visibility: "PUBLIC",
      created_at: now,
    });
  } else {
    db.invoiceApprovalHistory.unshift(
      {
        id: nextId(),
        invoice_id: inv.id,
        stage: "ERP_RECEIVED",
        action: "QUEUED_PURCHASE_VERIFICATION",
        status_from: "SUBMITTED",
        status_to: "UNDER_PURCHASE_REVIEW",
        actor_name: "Ability ERP",
        actor_role: "System",
        remarks: "ERP Invoice Received — queued for Purchase Department Verification",
        visibility: "PUBLIC",
        created_at: now,
      },
      {
        id: nextId(),
        invoice_id: inv.id,
        stage: "VENDOR_SUBMISSION",
        action: "SUBMITTED",
        status_from: null,
        status_to: "SUBMITTED",
        actor_name: req.vctx.vendorUser.full_name || v.name,
        actor_role: "Vendor",
        remarks: inv.remarks || "Vendor submitted invoice",
        visibility: "PUBLIC",
        created_at: now,
      }
    );

    const vars = {
      vendor_name: v.name,
      erp_invoice_ref: inv.erp_invoice_ref,
      invoice_no: inv.invoice_number,
      po_no: inv.po_number || "N/A",
      amount: inv.total_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    };
    sendVendorNotificationEmail("INVOICE_SUBMITTED", {
      toEmail: v.contact_email || req.vctx.vendorUser.email,
      vars,
    });
    sendVendorNotificationEmail("INVOICE_RECEIVED", {
      toEmail: v.contact_email || req.vctx.vendorUser.email,
      vars,
      targetDepartment: "PUR",
      internalTitle: `Vendor Invoice Received: ${inv.erp_invoice_ref} (${v.name})`,
      internalBody: `${v.name} submitted invoice ${inv.invoice_number} for INR ${vars.amount} (PO: ${vars.po_no}).`,
      linkPath: "/accounts/vendor-invoices",
      severity: "INFO",
    });
  }

  addAudit(null, "vendor_invoices", mode === "DRAFT" ? "DRAFT" : "SUBMIT", inv.erp_invoice_ref, null, null, { invoice_number: inv.invoice_number, total_amount: inv.total_amount, status: inv.status }, "Vendor invoice created", req.vctx.ip);
  saveNow();
  res.status(201).json({ ok: true, invoice: serializeVendorInvoiceForPortal(inv) });
});

router.put("/invoices/:id", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const inv = (db.vendorInvoices || []).find(
    (i) => !i.deleted_at && Number(i.id) === Number(req.params.id) && Number(i.vendor_id) === Number(v.id)
  );
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  if (!["DRAFT", "CLARIFICATION_REQUIRED"].includes(String(inv.status || "").toUpperCase())) {
    return res.status(400).json({ detail: `Invoice cannot be edited while in "${inv.status}" status` });
  }

  const b = req.body || {};
  const mode = String(b.mode || "SUBMIT").toUpperCase() === "DRAFT" ? "DRAFT" : "SUBMIT";
  const prevStatus = inv.status;

  bindInvoiceStagedDocs(b.document_tokens || [], inv.id, v.id);
  const currentDocs = (db.vendorInvoiceDocuments || []).filter((d) => !d.deleted_at && Number(d.invoice_id) === Number(inv.id));

  const candidate = {
    ...inv,
    ...b,
    id: inv.id,
  };

  let matchedPo = null;
  if (mode === "SUBMIT") {
    const check = validateVendorInvoiceSubmission({
      vendor: v,
      payload: candidate,
      existingInvoices: db.vendorInvoices || [],
      purchaseOrders: db.purchaseOrders || [],
      attachments: currentDocs,
      requirePoByDefault: String(db.settings.vendor_po_mandatory || "true") === "true",
    });
    if (check.errors.length) return res.status(400).json({ detail: check.errors[0], errors: check.errors });
    matchedPo = check.matchedPo;
  }

  const basic = round2(candidate.basic_amount);
  const cgst = round2(candidate.cgst_amount);
  const sgst = round2(candidate.sgst_amount);
  const igst = round2(candidate.igst_amount);
  const other = round2(candidate.other_charges);
  const tds = round2(candidate.tds_amount);
  const total = round2(candidate.total_amount || basic + cgst + sgst + igst + other - tds);

  Object.assign(inv, {
    invoice_number: String(candidate.invoice_number || "").trim(),
    invoice_date: String(candidate.invoice_date || "").trim(),
    po_id: matchedPo ? matchedPo.id : inv.po_id,
    po_number: matchedPo ? matchedPo.po_no : String(candidate.po_number || "").trim(),
    po_date: String(candidate.po_date || "").trim(),
    project_name: String(candidate.project_name || matchedPo?.project_name || "").trim(),
    project_location: String(candidate.project_location || "").trim(),
    invoice_type: String(candidate.invoice_type || inv.invoice_type || "PO_BASED").trim().toUpperCase(),
    basic_amount: basic,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
    other_charges: other,
    tds_amount: tds,
    total_amount: total,
    approved_amount: total,
    remarks: String(candidate.remarks || "").trim(),
    updated_at: new Date().toISOString(),
  });

  if (mode === "SUBMIT") {
    inv.status = "UNDER_PURCHASE_REVIEW";
    inv.submitted_at = inv.submitted_at || new Date().toISOString();
    inv.clarification_remarks = null;
  }

  db.invoiceApprovalHistory.unshift({
    id: nextId(),
    invoice_id: inv.id,
    stage: mode === "DRAFT" ? "VENDOR_DRAFT" : "VENDOR_RESUBMISSION",
    action: mode === "DRAFT" ? "UPDATED_DRAFT" : prevStatus === "CLARIFICATION_REQUIRED" ? "RESUBMITTED" : "SUBMITTED",
    status_from: prevStatus,
    status_to: inv.status,
    actor_name: req.vctx.vendorUser.full_name || v.name,
    actor_role: "Vendor",
    remarks: String(b.resubmit_note || inv.remarks || "Updated invoice"),
    visibility: "PUBLIC",
    created_at: new Date().toISOString(),
  });

  if (mode === "SUBMIT") {
    sendVendorNotificationEmail("INVOICE_RECEIVED", {
      toEmail: v.contact_email || req.vctx.vendorUser.email,
      vars: {
        vendor_name: v.name,
        erp_invoice_ref: inv.erp_invoice_ref,
        invoice_no: inv.invoice_number,
        po_no: inv.po_number || "N/A",
        amount: inv.total_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      },
      targetDepartment: "PUR",
      internalTitle: `Vendor Invoice Resubmitted: ${inv.erp_invoice_ref}`,
      internalBody: `${v.name} updated and submitted invoice ${inv.invoice_number} for verification.`,
      linkPath: "/accounts/vendor-invoices",
      severity: "INFO",
    });
  }

  addAudit(null, "vendor_invoices", "VENDOR_UPDATE", inv.erp_invoice_ref, null, { status: prevStatus }, { status: inv.status }, "Vendor updated invoice", req.vctx.ip);
  saveNow();
  res.json({ ok: true, invoice: serializeVendorInvoiceForPortal(inv) });
});

router.get("/invoices/:id/documents/:docId/download", vendorAuthRequired, (req, res) => {
  const v = req.vctx.vendor;
  const inv = (db.vendorInvoices || []).find(
    (i) => !i.deleted_at && Number(i.id) === Number(req.params.id) && Number(i.vendor_id) === Number(v.id)
  );
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const doc = (db.vendorInvoiceDocuments || []).find(
    (d) => !d.deleted_at && Number(d.id) === Number(req.params.docId) && Number(d.invoice_id) === Number(inv.id)
  );
  if (!doc) return res.status(404).json({ detail: "Document not found" });
  const abs = readStoredFile(doc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored document file missing" });
  const safeFilename = path.basename(doc.original_filename || "invoice.pdf").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", doc.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
  return res.sendFile(abs);
});

router.get("/invoices/:id/acknowledgement/pdf", vendorAuthRequired, async (req, res) => {
  const v = req.vctx.vendor;
  const inv = (db.vendorInvoices || []).find(
    (i) => !i.deleted_at && Number(i.id) === Number(req.params.id) && Number(i.vendor_id) === Number(v.id)
  );
  if (!inv) return res.status(404).json({ detail: "Invoice not found" });
  const po = inv.po_id ? (db.purchaseOrders || []).find((p) => Number(p.id) === Number(inv.po_id)) : null;
  const pdfBuf = await generateVendorInvoiceAckPdf(inv, v, po, db.settings);
  const safeRef = String(inv.erp_invoice_ref || `invoice_${inv.id}`).replace(/[^a-zA-Z0-9._-]/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${safeRef}_Acknowledgement.pdf"`);
  return res.send(pdfBuf);
});

module.exports = router;
