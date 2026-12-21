"use strict";

const DEFAULT_EMAIL_TEMPLATES = [
  {
    event_key: "VENDOR_REG_SUBMITTED",
    name: "Vendor Registration Submitted",
    category: "VENDOR_REGISTRATION",
    enabled: true,
    subject: "Application Received ({{application_no}}) – {{company_name}}",
    body: "Dear {{contact_person}},\n\nThank you for submitting your Vendor Registration with {{company_name}}.\n\nApplication Number: {{application_no}}\nCompany: {{vendor_name}}\nTrack Status Link: {{tracking_url}}\n\nOur Purchase team will verify your details and documents shortly.\n\nRegards,\nVendor Management Team\n{{company_name}}",
  },
  {
    event_key: "VENDOR_CLARIFICATION_REQUIRED",
    name: "Vendor Additional Information Required",
    category: "VENDOR_REGISTRATION",
    enabled: true,
    subject: "Action Required: Clarification on Vendor Application {{application_no}}",
    body: "Dear {{contact_person}},\n\nAdditional information or corrected documents are required for your vendor application ({{application_no}}).\n\nRemarks from Review Team:\n{{remarks}}\n\nPlease update and resubmit your application here:\n{{tracking_url}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "VENDOR_APPROVED",
    name: "Vendor Approved & Portal Activated",
    category: "VENDOR_REGISTRATION",
    enabled: true,
    subject: "Vendor Approved ({{vendor_code}}) – Portal Access Activated",
    body: "Dear {{contact_person}},\n\nCongratulations! {{vendor_name}} has been approved as a registered vendor with {{company_name}}.\n\nVendor Code: {{vendor_code}}\nVendor Portal URL: {{login_url}}\nLogin Email / Username: {{username}}\nTemporary Password: {{temp_password}}\n\nPlease sign in and change your temporary password on first login to submit invoices and track payments.\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "VENDOR_REJECTED",
    name: "Vendor Application Rejected",
    category: "VENDOR_REGISTRATION",
    enabled: true,
    subject: "Update on Vendor Application {{application_no}}",
    body: "Dear {{contact_person}},\n\nWe regret to inform you that your vendor registration application ({{application_no}}) has not been approved at this time.\n\nReason:\n{{remarks}}\n\nYou may contact our Purchase team for further queries.\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "INVOICE_SUBMITTED",
    name: "Vendor Invoice Submitted",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "Invoice Submitted ({{erp_invoice_ref}}) – Inv #{{invoice_no}}",
    body: "Dear {{vendor_name}},\n\nYour invoice {{invoice_no}} for INR {{amount}} has been submitted successfully.\n\nERP Invoice Reference: {{erp_invoice_ref}}\nPO Number: {{po_no}}\n\nYou can track approval progress inside the Vendor Portal.\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "INVOICE_RECEIVED",
    name: "ERP Invoice Received",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "ERP Invoice Received ({{erp_invoice_ref}}) – Inv #{{invoice_no}}",
    body: "Dear {{vendor_name}},\n\nYour invoice {{invoice_no}} (Ref: {{erp_invoice_ref}}) has been logged as received in ERP and queued for Purchase Department verification.\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "INVOICE_CLARIFICATION_REQUIRED",
    name: "Invoice Clarification Required",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "Clarification Required on Invoice {{invoice_no}} ({{erp_invoice_ref}})",
    body: "Dear {{vendor_name}},\n\nYour invoice {{invoice_no}} (Ref: {{erp_invoice_ref}}) has been returned for correction/clarification.\n\nRemarks:\n{{remarks}}\n\nPlease sign in to the Vendor Portal to update details or upload supporting documents.\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "INVOICE_APPROVED",
    name: "Invoice Final Approved",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "Invoice Approved for Payment ({{erp_invoice_ref}}) – Inv #{{invoice_no}}",
    body: "Dear {{vendor_name}},\n\nYour invoice {{invoice_no}} (Ref: {{erp_invoice_ref}}) for INR {{amount}} has received final authorised approval and is now eligible for payment processing.\n\nRemarks: {{remarks}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "INVOICE_REJECTED",
    name: "Invoice Rejected",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "Invoice Rejected ({{erp_invoice_ref}}) – Inv #{{invoice_no}}",
    body: "Dear {{vendor_name}},\n\nYour invoice {{invoice_no}} (Ref: {{erp_invoice_ref}}) has been rejected.\n\nReason:\n{{remarks}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "PAYMENT_PROCESSED",
    name: "Vendor Payment Processed (Partial / Release)",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "Payment Released (Ref: {{payment_no}}) – Inv #{{invoice_no}}",
    body: "Dear {{vendor_name}},\n\nA payment of INR {{paid_amount}} has been approved and released against Invoice {{invoice_no}} ({{erp_invoice_ref}}).\n\nPayment Reference: {{payment_no}}\nUTR / Bank Ref: {{utr_no}}\nPayment Date: {{payment_date}}\nTDS Deducted: INR {{tds_amount}}\nRemaining Balance: INR {{balance_amount}}\n\nRegards,\nAccounts & Finance\n{{company_name}}",
  },
  {
    event_key: "PAYMENT_COMPLETED",
    name: "Vendor Invoice Payment Completed",
    category: "INVOICE_MANAGEMENT",
    enabled: true,
    subject: "Invoice Paid in Full ({{erp_invoice_ref}}) – Inv #{{invoice_no}}",
    body: "Dear {{vendor_name}},\n\nPayment for Invoice {{invoice_no}} ({{erp_invoice_ref}}) is now completed in full.\n\nPayment Reference: {{payment_no}}\nUTR / Bank Ref: {{utr_no}}\nPayment Date: {{payment_date}}\n\nThank you for your business.\n\nRegards,\nAccounts & Finance\n{{company_name}}",
  },
];

function ensureEmailTemplatesInState(state) {
  state.emailTemplates = Array.isArray(state.emailTemplates) ? state.emailTemplates : [];
  for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
    if (!state.emailTemplates.some((t) => t.event_key === tpl.event_key)) {
      state.emailTemplates.push({
        id: state.emailTemplates.length + 1,
        ...tpl,
        updated_at: new Date().toISOString(),
      });
    }
  }
  state.emailOutbox = Array.isArray(state.emailOutbox) ? state.emailOutbox : [];
}

function renderTemplateText(str, vars = {}) {
  return String(str || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key) => {
    const v = vars[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

function sendVendorNotificationEmail(eventKey, { toEmail, vars = {}, targetDepartment = null, internalTitle = null, internalBody = null, linkPath = null, severity = "INFO" } = {}) {
  const { db, nextId, scheduleSave } = require("./store");
  const { sendErpEmail, attemptRecordDelivery, getEffectiveEmailConfig } = require("./mailEngine");
  ensureEmailTemplatesInState(db);
  const tpl = db.emailTemplates.find((t) => t.event_key === eventKey) || DEFAULT_EMAIL_TEMPLATES.find((t) => t.event_key === eventKey);
  const mergedVars = {
    company_name: db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.",
    ...vars,
  };
  let emailRecord = null;
  if (tpl && tpl.enabled !== false && toEmail) {
    const subject = renderTemplateText(tpl.subject, mergedVars);
    const body = renderTemplateText(tpl.body, mergedVars);
    const cfg = getEffectiveEmailConfig();
    emailRecord = {
      id: nextId(),
      event_key: eventKey,
      category: tpl.category || "VENDOR",
      template_name: tpl.name,
      to_email: String(toEmail).trim(),
      subject,
      body,
      status: cfg.ready ? "QUEUED" : (process.env.SMTP_HOST ? "QUEUED_SMTP" : "LOGGED"),
      provider_used: cfg.active_transport,
      attempt_count: 0,
      max_attempts: cfg.max_retries || 3,
      next_retry_at: null,
      last_error: null,
      message_id: null,
      sent_at: null,
      created_at: new Date().toISOString(),
    };
    db.emailOutbox.unshift(emailRecord);
    if (db.emailOutbox.length > 1000) db.emailOutbox.length = 1000;
    if (cfg.ready && typeof sendErpEmail === "function") {
      attemptRecordDelivery(emailRecord).catch(() => {});
    }
  }

  if (targetDepartment && (internalTitle || emailRecord)) {
    db.notifications.unshift({
      id: nextId(),
      created_at: new Date().toISOString(),
      severity,
      module: eventKey.startsWith("VENDOR_") ? "vendor_onboarding" : eventKey.startsWith("PAYMENT_") ? "vendor_payments" : "vendor_invoices",
      event: eventKey,
      title: internalTitle || emailRecord?.subject || eventKey,
      body: internalBody || emailRecord?.body?.slice(0, 220) || "",
      link_path: linkPath || null,
      target_department: targetDepartment,
      is_read: false,
      read_at: null,
      actions: [],
    });
  }

  scheduleSave();
  return emailRecord;
}

module.exports = {
  DEFAULT_EMAIL_TEMPLATES,
  ensureEmailTemplatesInState,
  renderTemplateText,
  sendVendorNotificationEmail,
};
