"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const nodemailer = require("nodemailer");
const { encryptSensitive, decryptSensitive } = require("./vendorCrypto");

const OFFICIAL_COMPANY_EMAIL = "sales@ability-automation.com";
const DEFAULT_SMTP_HOST = "smtp.office365.com";
const DEFAULT_SMTP_PORT = 587;
const DEFAULT_SMTP_ENCRYPTION = "STARTTLS";

const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];

const DEFAULT_NOTIFICATION_TOGGLES = {
  enquiry_lead: true,
  quotation: true,
  sales_order: true,
  purchase_order: true,
  service_commissioning: true,
  reports_alerts: true,
  vendor_portal: true,
};

const ERP_EMAIL_TEMPLATES = [
  {
    event_key: "ENQUIRY_CREATED",
    name: "New Enquiry / Lead Logged",
    category: "ENQUIRY",
    enabled: true,
    subject: "New Enquiry {{enquiry_no}} — {{customer_name}}",
    body: "Hello Team,\n\nA new sales enquiry / lead has been registered in ABILITY ERP.\n\nEnquiry No: {{enquiry_no}}\nCustomer: {{customer_name}}\nContact: {{contact_person}} ({{contact_email}})\nProject / Requirement: {{project_name}}\nSegment: {{segment}}\nEstimated Value: {{estimated_value}}\nAssigned To: {{assigned_to}}\n\nPlease review and follow up in ABILITY ERP: {{erp_url}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "QUOTATION_SENT",
    name: "Quotation Sent to Customer",
    category: "QUOTATION",
    enabled: true,
    subject: "Quotation {{quotation_no}} ({{revision_label}}) — {{project_name}} | {{company_name}}",
    body: "Dear {{customer_name}},\n\nPlease find our quotation {{quotation_no}} ({{revision_label}}) for {{project_name}}.\n\nGrand Total: {{grand_total}}\nValidity: {{validity_days}} days\nRemarks: {{remarks}}\n\nFor any technical or commercial clarification, please reply to {{sender_email}}.\n\nWarm regards,\nSales Team\n{{company_name}}",
  },
  {
    event_key: "SALES_ORDER_CREATED",
    name: "Sales Order Created / Registered",
    category: "SALES_ORDER",
    enabled: true,
    subject: "Sales Order {{order_no}} Registered — {{customer_name}}",
    body: "Hello Team,\n\nSales Order {{order_no}} has been created in ABILITY ERP.\n\nCustomer: {{customer_name}}\nProject: {{project_name}}\nOrder Type: {{order_type}}\nCustomer PO: {{customer_po_no}}\nDelivery Date: {{delivery_date}}\n\nOpen Order in ERP: {{erp_url}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "SALES_ORDER_APPROVED",
    name: "Sales Order Approved for Execution",
    category: "SALES_ORDER",
    enabled: true,
    subject: "Sales Order {{order_no}} Approved — {{project_name}}",
    body: "Dear {{recipient_name}},\n\nSales Order {{order_no}} for {{customer_name}} ({{project_name}}) has been approved and released into departmental workflow.\n\nOrder Type: {{order_type}}\nDelivery Date: {{delivery_date}}\nApproved By: {{approved_by}}\n\nOpen Order in ERP: {{erp_url}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "PURCHASE_ORDER_ISSUED",
    name: "Purchase Order Issued to Vendor",
    category: "PURCHASE_ORDER",
    enabled: true,
    subject: "Purchase Order {{po_no}} — {{company_name}}",
    body: "Dear {{vendor_name}},\n\nPlease find Purchase Order {{po_no}} issued by {{company_name}}.\n\nPO Number: {{po_no}}\nOrder / Project Ref: {{order_no}}\nTotal Value: {{total_value}}\nExpected Delivery: {{delivery_date}}\nRemarks: {{remarks}}\n\nKindly acknowledge receipt and confirm delivery schedule.\n\nRegards,\nPurchase Department\n{{company_name}}",
  },
  {
    event_key: "SERVICE_TICKET_CREATED",
    name: "Service Ticket Logged",
    category: "SERVICE",
    enabled: true,
    subject: "Service Ticket {{ticket_no}} Logged — {{subject}}",
    body: "Dear {{recipient_name}},\n\nA service ticket has been logged in ABILITY ERP.\n\nTicket No: {{ticket_no}}\nCustomer: {{customer_name}}\nSubject: {{subject}}\nPriority: {{priority}}\nSite Location: {{site_location}}\n\nOur Service Engineering team will attend to this promptly.\n\nRegards,\nService & Support\n{{company_name}}",
  },
  {
    event_key: "COMMISSIONING_COMPLETED",
    name: "Site Commissioning Completed",
    category: "COMMISSIONING",
    enabled: true,
    subject: "Commissioning Completed — Order {{order_no}} ({{project_name}})",
    body: "Dear {{recipient_name}},\n\nSite commissioning for Order {{order_no}} ({{project_name}}) has been completed.\n\nSite Location: {{site_location}}\nCommissioning Date: {{commissioning_date}}\nEngineer: {{engineer_name}}\nRemarks: {{remarks}}\n\nRegards,\nProjects & Commissioning Team\n{{company_name}}",
  },
  {
    event_key: "WEEKLY_DIGEST_REPORT",
    name: "Weekly ERP Management Digest Report",
    category: "REPORTS",
    enabled: true,
    subject: "ABILITY ERP Management Digest — {{report_date}}",
    body: "Hello {{recipient_name}},\n\nHere is your automated ABILITY ERP management summary as of {{report_date}}:\n\n{{summary_text}}\n\nSign in for full interactive dashboards and exports: {{erp_url}}\n\nRegards,\n{{company_name}}",
  },
  {
    event_key: "ERP_ALERT_NOTIFICATION",
    name: "Automated ERP System / Operational Alert",
    category: "ALERTS",
    enabled: true,
    subject: "[ABILITY ERP Alert] {{alert_title}}",
    body: "Hello Team,\n\nAlert: {{alert_title}}\nModule: {{module_name}}\nSeverity: {{severity}}\nDetails:\n{{alert_details}}\n\nView in ABILITY ERP: {{erp_url}}\n\nRegards,\n{{company_name}}",
  },
];

let graphTokenCache = { token: null, expiresAt: 0, cacheKey: "" };
let retryTimer = null;

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function textToEmailHtml(text, companyName) {
  const safeBody = escapeHtml(text).replace(/\r?\n/g, "<br />");
  const safeCompany = escapeHtml(companyName || "Ability Automation Solutions Pvt. Ltd.");
  return [
    '<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;background:#f8fafc;padding:24px;">',
    '<div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">',
    `<div style="background:#0f766e;color:#ffffff;padding:16px 20px;font-size:15px;font-weight:600;">${safeCompany} — ABILITY ERP</div>`,
    `<div style="padding:20px;font-size:14px;line-height:1.6;">${safeBody}</div>`,
    '<div style="padding:12px 20px;background:#f1f5f9;font-size:11px;color:#64748b;border-top:1px solid #e2e8f0;">Automated notification from ABILITY ERP (erp.abilityautomation.com)</div>',
    "</div></body></html>",
  ].join("");
}

function parseStoredEmailSettings() {
  const { db } = require("./store");
  const raw = db?.settings?.email_config;
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

function getEffectiveEmailConfig() {
  const stored = parseStoredEmailSettings();
  const providerRaw = String(process.env.EMAIL_PROVIDER || stored.provider || "microsoft_graph").trim().toLowerCase();
  const provider = ["microsoft_graph", "smtp", "auto"].includes(providerRaw) ? providerRaw : "microsoft_graph";

  const graphTenantId = String(process.env.MS_GRAPH_TENANT_ID || stored.graph_tenant_id || "").trim();
  const graphClientId = String(process.env.MS_GRAPH_CLIENT_ID || stored.graph_client_id || "").trim();
  const graphClientSecretEnv = String(process.env.MS_GRAPH_CLIENT_SECRET || "").trim();
  const graphClientSecretStored = stored.graph_client_secret_enc ? decryptSensitive(stored.graph_client_secret_enc) : "";
  const graphClientSecret = graphClientSecretEnv || graphClientSecretStored;
  const graphSenderEmail = String(
    process.env.MS_GRAPH_SENDER_EMAIL || stored.graph_sender_email || process.env.SMTP_FROM || OFFICIAL_COMPANY_EMAIL
  ).trim();

  const smtpHost = String(process.env.SMTP_HOST || stored.smtp_host || DEFAULT_SMTP_HOST).trim();
  const smtpPort = parseInt(String(process.env.SMTP_PORT || stored.smtp_port || DEFAULT_SMTP_PORT), 10) || DEFAULT_SMTP_PORT;
  const smtpUser = String(process.env.SMTP_USER || stored.smtp_user || OFFICIAL_COMPANY_EMAIL).trim();
  const smtpFrom = String(process.env.SMTP_FROM || stored.smtp_from || smtpUser || OFFICIAL_COMPANY_EMAIL).trim();
  const smtpEncryption = String(process.env.SMTP_ENCRYPTION || stored.smtp_encryption || DEFAULT_SMTP_ENCRYPTION).trim().toUpperCase();
  const smtpPasswordEnv = String(process.env.SMTP_PASSWORD || "").trim();
  const smtpPasswordStored = stored.smtp_password_enc ? decryptSensitive(stored.smtp_password_enc) : "";
  const smtpPassword = smtpPasswordEnv || smtpPasswordStored;

  const graphConfigured = Boolean(graphTenantId && graphClientId && graphClientSecret && isValidEmail(graphSenderEmail));
  const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPassword);

  const notifications = {
    ...DEFAULT_NOTIFICATION_TOGGLES,
    ...(stored.notifications && typeof stored.notifications === "object" ? stored.notifications : {}),
  };

  const alertRecipients = String(stored.alert_recipients || graphSenderEmail || OFFICIAL_COMPANY_EMAIL)
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(isValidEmail);

  const maxRetries = Math.min(5, Math.max(1, parseInt(String(stored.max_retries || 3), 10) || 3));

  let activeTransport = "unconfigured";
  if (provider === "microsoft_graph" && graphConfigured) activeTransport = "microsoft_graph";
  else if (provider === "smtp" && smtpConfigured) activeTransport = "smtp";
  else if (provider === "auto") {
    if (graphConfigured) activeTransport = "microsoft_graph";
    else if (smtpConfigured) activeTransport = "smtp";
  } else if (graphConfigured) {
    activeTransport = "microsoft_graph";
  } else if (smtpConfigured) {
    activeTransport = "smtp";
  }

  return {
    provider,
    active_transport: activeTransport,
    ready: activeTransport !== "unconfigured",
    graph: {
      tenant_id: graphTenantId,
      client_id: graphClientId,
      client_secret: graphClientSecret,
      sender_email: graphSenderEmail,
      configured: graphConfigured,
      secret_source: graphClientSecretEnv ? "environment" : graphClientSecretStored ? "encrypted_db" : "none",
    },
    smtp: {
      host: smtpHost,
      port: smtpPort,
      user: smtpUser,
      from: smtpFrom,
      encryption: smtpEncryption,
      password: smtpPassword,
      configured: smtpConfigured,
      secret_source: smtpPasswordEnv ? "environment" : smtpPasswordStored ? "encrypted_db" : "none",
    },
    notifications,
    alert_recipients: alertRecipients,
    max_retries: maxRetries,
  };
}

function buildAdminConsentUrl(tenantId, clientId) {
  const safeTenant = String(tenantId || "").trim();
  const safeClient = String(clientId || "").trim();
  if (!/^[a-zA-Z0-9.-]{3,128}$/.test(safeTenant) || !/^[a-zA-Z0-9-]{8,64}$/.test(safeClient)) {
    return null;
  }
  return `https://login.microsoftonline.com/${encodeURIComponent(safeTenant)}/adminconsent?client_id=${encodeURIComponent(safeClient)}`;
}

function getPublicEmailConfig() {
  const cfg = getEffectiveEmailConfig();
  return {
    provider: cfg.provider,
    active_transport: cfg.active_transport,
    ready: cfg.ready,
    official_company_email: OFFICIAL_COMPANY_EMAIL,
    graph: {
      tenant_id: cfg.graph.tenant_id,
      client_id: cfg.graph.client_id,
      sender_email: cfg.graph.sender_email,
      has_client_secret: Boolean(cfg.graph.client_secret),
      secret_source: cfg.graph.secret_source,
      configured: cfg.graph.configured,
      admin_consent_url: buildAdminConsentUrl(cfg.graph.tenant_id, cfg.graph.client_id),
      required_permission: "Mail.Send (Microsoft Graph Application Permission)",
    },
    smtp: {
      host: cfg.smtp.host,
      port: cfg.smtp.port,
      user: cfg.smtp.user,
      from: cfg.smtp.from,
      encryption: cfg.smtp.encryption,
      has_password: Boolean(cfg.smtp.password),
      secret_source: cfg.smtp.secret_source,
      configured: cfg.smtp.configured,
    },
    notifications: cfg.notifications,
    alert_recipients: cfg.alert_recipients,
    max_retries: cfg.max_retries,
  };
}

function updateEmailConfig(payload = {}) {
  const { db, scheduleSave } = require("./store");
  const prev = parseStoredEmailSettings();
  const next = { ...prev };

  if (payload.provider && ["microsoft_graph", "smtp", "auto"].includes(String(payload.provider).toLowerCase())) {
    next.provider = String(payload.provider).toLowerCase();
  }
  if (payload.graph_tenant_id !== undefined) {
    const t = String(payload.graph_tenant_id || "").trim();
    if (t && !/^[a-zA-Z0-9.-]{3,128}$/.test(t)) throw new Error("Invalid Microsoft Tenant ID format");
    next.graph_tenant_id = t;
  }
  if (payload.graph_client_id !== undefined) {
    const c = String(payload.graph_client_id || "").trim();
    if (c && !/^[a-zA-Z0-9-]{8,64}$/.test(c)) throw new Error("Invalid Microsoft Client (Application) ID format");
    next.graph_client_id = c;
  }
  if (payload.graph_sender_email !== undefined) {
    const s = String(payload.graph_sender_email || "").trim();
    if (s && !isValidEmail(s)) throw new Error("Invalid Microsoft 365 sender email address");
    next.graph_sender_email = s || OFFICIAL_COMPANY_EMAIL;
  }
  if (payload.graph_client_secret !== undefined && String(payload.graph_client_secret).trim() !== "") {
    next.graph_client_secret_enc = encryptSensitive(String(payload.graph_client_secret).trim());
    graphTokenCache = { token: null, expiresAt: 0, cacheKey: "" };
  }
  if (payload.clear_graph_secret === true) {
    delete next.graph_client_secret_enc;
    graphTokenCache = { token: null, expiresAt: 0, cacheKey: "" };
  }

  if (payload.smtp_host !== undefined) next.smtp_host = String(payload.smtp_host || DEFAULT_SMTP_HOST).trim();
  if (payload.smtp_port !== undefined) {
    const p = parseInt(String(payload.smtp_port), 10);
    if (!Number.isFinite(p) || p < 1 || p > 65535) throw new Error("Invalid SMTP port");
    next.smtp_port = p;
  }
  if (payload.smtp_user !== undefined) next.smtp_user = String(payload.smtp_user || OFFICIAL_COMPANY_EMAIL).trim();
  if (payload.smtp_from !== undefined) next.smtp_from = String(payload.smtp_from || OFFICIAL_COMPANY_EMAIL).trim();
  if (payload.smtp_encryption !== undefined) {
    const enc = String(payload.smtp_encryption || "STARTTLS").trim().toUpperCase();
    if (!["STARTTLS", "TLS", "NONE"].includes(enc)) throw new Error("SMTP encryption must be STARTTLS, TLS, or NONE");
    next.smtp_encryption = enc;
  }
  if (payload.smtp_password !== undefined && String(payload.smtp_password).trim() !== "") {
    next.smtp_password_enc = encryptSensitive(String(payload.smtp_password).trim());
  }
  if (payload.clear_smtp_password === true) {
    delete next.smtp_password_enc;
  }

  if (payload.notifications && typeof payload.notifications === "object") {
    next.notifications = { ...DEFAULT_NOTIFICATION_TOGGLES, ...(prev.notifications || {}) };
    for (const key of Object.keys(DEFAULT_NOTIFICATION_TOGGLES)) {
      if (payload.notifications[key] !== undefined) {
        next.notifications[key] = Boolean(payload.notifications[key]);
      }
    }
  }
  if (payload.alert_recipients !== undefined) {
    const list = Array.isArray(payload.alert_recipients)
      ? payload.alert_recipients
      : String(payload.alert_recipients || "").split(/[,;\s]+/);
    next.alert_recipients = list.map((x) => String(x || "").trim()).filter(isValidEmail).join(", ");
  }
  if (payload.max_retries !== undefined) {
    next.max_retries = Math.min(5, Math.max(1, parseInt(String(payload.max_retries), 10) || 3));
  }

  next.updated_at = new Date().toISOString();
  db.settings.email_config = JSON.stringify(next);
  scheduleSave();
  return getPublicEmailConfig();
}

function appendEmailDeliveryLogFile(entry) {
  try {
    const { LOG_DIR, ensureDirs } = require("./store");
    ensureDirs();
    const logPath = path.join(LOG_DIR, "email-delivery.log");
    const safeLine = JSON.stringify({
      ts: new Date().toISOString(),
      id: entry.id,
      event_key: entry.event_key,
      category: entry.category,
      to: entry.to_email,
      status: entry.status,
      provider: entry.provider_used,
      attempts: entry.attempt_count,
      error: entry.last_error || null,
    });
    fs.appendFileSync(logPath, safeLine + "\n", "utf8");
  } catch {
    // Non-fatal if filesystem log directory is temporarily unavailable
  }
}

async function acquireGraphAccessToken(graphCfg, fetchImpl = global.fetch) {
  const { tenant_id, client_id, client_secret } = graphCfg;
  if (!/^[a-zA-Z0-9.-]{3,128}$/.test(String(tenant_id || ""))) {
    throw new Error("Invalid Microsoft Entra ID Tenant ID");
  }
  if (!client_id || !client_secret) {
    throw new Error("Microsoft Graph Client ID and Client Secret are required");
  }
  const cacheKey = crypto.createHash("sha256").update(`${tenant_id}:${client_id}:${client_secret}`).digest("hex");
  if (graphTokenCache.token && graphTokenCache.cacheKey === cacheKey && Date.now() < graphTokenCache.expiresAt - 60_000) {
    return graphTokenCache.token;
  }

  // Strictly pinned to Microsoft official OAuth 2.0 endpoint (blocks SSRF)
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenant_id)}/oauth2/v2.0/token`;
  const form = new URLSearchParams({
    client_id,
    client_secret,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });

  const resp = await fetchImpl(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const errDesc = data.error_description || data.error || `HTTP ${resp.status}`;
    throw new Error(`Microsoft OAuth 2.0 token request failed: ${errDesc}`);
  }

  const expiresInSec = Number(data.expires_in || 3600);
  graphTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    cacheKey,
  };
  return data.access_token;
}

async function deliverViaMicrosoftGraph(graphCfg, mail, fetchImpl = global.fetch) {
  const accessToken = await acquireGraphAccessToken(graphCfg, fetchImpl);
  const sender = graphCfg.sender_email || OFFICIAL_COMPANY_EMAIL;
  if (!isValidEmail(sender)) {
    throw new Error("Invalid Microsoft 365 sender mailbox address");
  }

  const toRecipients = (Array.isArray(mail.to) ? mail.to : [mail.to])
    .map((x) => String(x || "").trim())
    .filter(isValidEmail)
    .map((address) => ({ emailAddress: { address } }));

  if (!toRecipients.length) {
    throw new Error("At least one valid recipient email address is required");
  }

  const ccRecipients = (Array.isArray(mail.cc) ? mail.cc : [])
    .map((x) => String(x || "").trim())
    .filter(isValidEmail)
    .map((address) => ({ emailAddress: { address } }));

  const attachments = (Array.isArray(mail.attachments) ? mail.attachments : []).map((att) => ({
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: String(att.filename || "attachment.pdf"),
    contentType: String(att.contentType || "application/octet-stream"),
    contentBytes: Buffer.isBuffer(att.content)
      ? att.content.toString("base64")
      : Buffer.from(String(att.content || ""), "utf8").toString("base64"),
  }));

  const payload = {
    message: {
      subject: String(mail.subject || "ABILITY ERP Notification"),
      body: {
        contentType: "HTML",
        content: mail.html || textToEmailHtml(mail.body || "", mail.companyName),
      },
      toRecipients,
      ...(ccRecipients.length ? { ccRecipients } : {}),
      ...(attachments.length ? { attachments } : {}),
    },
    saveToSentItems: true,
  };

  // Strictly pinned to Microsoft Graph v1.0 endpoint (blocks SSRF)
  const sendUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`;
  const resp = await fetchImpl(sendUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Microsoft Graph sendMail failed (HTTP ${resp.status}): ${errText.slice(0, 300)}`);
  }

  return {
    provider: "microsoft_graph",
    message_id: resp.headers?.get?.("request-id") || `msgraph_${crypto.randomUUID()}`,
  };
}

async function deliverViaSmtp(smtpCfg, mail, transporterFactory = nodemailer.createTransport) {
  const isImplicitTls = smtpCfg.encryption === "TLS" || smtpCfg.port === 465;
  const requireTls = smtpCfg.encryption === "STARTTLS";

  const transporter = transporterFactory({
    host: smtpCfg.host,
    port: smtpCfg.port,
    secure: isImplicitTls,
    requireTLS: requireTls,
    auth: {
      user: smtpCfg.user,
      pass: smtpCfg.password,
    },
    tls: {
      minVersion: "TLSv1.2",
    },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });

  const toList = (Array.isArray(mail.to) ? mail.to : [mail.to])
    .map((x) => String(x || "").trim())
    .filter(isValidEmail);
  if (!toList.length) throw new Error("At least one valid recipient email address is required");

  const ccList = (Array.isArray(mail.cc) ? mail.cc : [])
    .map((x) => String(x || "").trim())
    .filter(isValidEmail);

  const info = await transporter.sendMail({
    from: `"${mail.companyName || "ABILITY ERP"}" <${smtpCfg.from || smtpCfg.user || OFFICIAL_COMPANY_EMAIL}>`,
    to: toList.join(", "),
    ...(ccList.length ? { cc: ccList.join(", ") } : {}),
    subject: String(mail.subject || "ABILITY ERP Notification"),
    text: String(mail.body || ""),
    html: mail.html || textToEmailHtml(mail.body || "", mail.companyName),
    attachments: Array.isArray(mail.attachments) ? mail.attachments : [],
  });

  return {
    provider: "smtp",
    message_id: info?.messageId || `smtp_${crypto.randomUUID()}`,
  };
}

function ensureAllEmailTemplates(state) {
  state.emailTemplates = Array.isArray(state.emailTemplates) ? state.emailTemplates : [];
  for (const tpl of ERP_EMAIL_TEMPLATES) {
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

async function attemptRecordDelivery(record, { attachments = [], fetchImpl = global.fetch, transporterFactory = nodemailer.createTransport } = {}) {
  const { db, scheduleSave } = require("./store");
  const cfg = getEffectiveEmailConfig();
  const companyName = db?.settings?.company_name || "Ability Automation Solutions Pvt. Ltd.";

  if (!cfg.ready) {
    record.status = "LOGGED";
    record.provider_used = "logged";
    record.last_error = "No Microsoft 365 Graph or SMTP credentials configured yet — logged in outbox only.";
    appendEmailDeliveryLogFile(record);
    scheduleSave();
    return record;
  }

  const transportOrder = [];
  if (cfg.provider === "microsoft_graph") {
    if (cfg.graph.configured) transportOrder.push("microsoft_graph");
    else if (cfg.smtp.configured) transportOrder.push("smtp");
  } else if (cfg.provider === "smtp") {
    if (cfg.smtp.configured) transportOrder.push("smtp");
    else if (cfg.graph.configured) transportOrder.push("microsoft_graph");
  } else {
    if (cfg.graph.configured) transportOrder.push("microsoft_graph");
    if (cfg.smtp.configured) transportOrder.push("smtp");
  }

  record.attempt_count = Number(record.attempt_count || 0) + 1;
  record.last_attempt_at = new Date().toISOString();

  let lastErr = null;
  for (const transport of transportOrder) {
    try {
      const mailObj = {
        to: record.to_email.split(/[,;\s]+/).filter(isValidEmail),
        cc: record.cc_emails ? record.cc_emails.split(/[,;\s]+/).filter(isValidEmail) : [],
        subject: record.subject,
        body: record.body,
        html: record.html || textToEmailHtml(record.body, companyName),
        companyName,
        attachments,
      };
      const delivered =
        transport === "microsoft_graph"
          ? await deliverViaMicrosoftGraph(cfg.graph, mailObj, fetchImpl)
          : await deliverViaSmtp(cfg.smtp, mailObj, transporterFactory);

      record.status = "SENT";
      record.provider_used = delivered.provider;
      record.message_id = delivered.message_id;
      record.sent_at = new Date().toISOString();
      record.last_error = null;
      record.next_retry_at = null;
      appendEmailDeliveryLogFile(record);
      scheduleSave();
      return record;
    } catch (err) {
      lastErr = err;
    }
  }

  record.last_error = lastErr ? String(lastErr.message || lastErr) : "Unknown email delivery error";
  record.provider_used = transportOrder[transportOrder.length - 1] || cfg.provider;
  const maxAttempts = Number(record.max_attempts || cfg.max_retries || 3);
  if (record.attempt_count < maxAttempts) {
    const delayMs = RETRY_DELAYS_MS[Math.min(record.attempt_count - 1, RETRY_DELAYS_MS.length - 1)];
    record.status = "RETRY_SCHEDULED";
    record.next_retry_at = new Date(Date.now() + delayMs).toISOString();
  } else {
    record.status = "FAILED";
    record.next_retry_at = null;
  }
  appendEmailDeliveryLogFile(record);
  scheduleSave();
  return record;
}

function isCategoryEnabled(category, cfg) {
  const n = cfg.notifications || DEFAULT_NOTIFICATION_TOGGLES;
  switch (String(category || "").toUpperCase()) {
    case "ENQUIRY":
      return n.enquiry_lead !== false;
    case "QUOTATION":
      return n.quotation !== false;
    case "SALES_ORDER":
      return n.sales_order !== false;
    case "PURCHASE_ORDER":
      return n.purchase_order !== false;
    case "SERVICE":
    case "COMMISSIONING":
      return n.service_commissioning !== false;
    case "REPORTS":
    case "ALERTS":
      return n.reports_alerts !== false;
    case "VENDOR_REGISTRATION":
    case "INVOICE_MANAGEMENT":
    case "VENDOR":
      return n.vendor_portal !== false;
    default:
      return true;
  }
}

async function sendErpEmail({
  eventKey = "ERP_NOTIFICATION",
  category = "ALERTS",
  toEmail,
  ccEmails = [],
  subject = "",
  body = "",
  html = "",
  vars = {},
  entityRef = null,
  attachments = [],
  immediate = true,
  fetchImpl = global.fetch,
  transporterFactory = nodemailer.createTransport,
} = {}) {
  const { db, nextId, scheduleSave } = require("./store");
  ensureAllEmailTemplates(db);
  const cfg = getEffectiveEmailConfig();

  const recipients = (Array.isArray(toEmail) ? toEmail : String(toEmail || "").split(/[,;\s]+/))
    .map((x) => String(x || "").trim())
    .filter(isValidEmail);
  if (!recipients.length) return null;

  if (!isCategoryEnabled(category, cfg) && category !== "TEST") {
    return null;
  }

  const tpl = db.emailTemplates.find((t) => t.event_key === eventKey);
  if (tpl && tpl.enabled === false && category !== "TEST") {
    return null;
  }

  const companyName = db?.settings?.company_name || "Ability Automation Solutions Pvt. Ltd.";
  const erpUrl = process.env.ERP_SERVER_ADDRESS || `https://${process.env.ERP_DOMAIN || "erp.abilityautomation.com"}`;
  const mergedVars = {
    company_name: companyName,
    sender_email: cfg.graph.sender_email || cfg.smtp.from || OFFICIAL_COMPANY_EMAIL,
    erp_url: erpUrl,
    ...vars,
  };

  const finalSubject = subject || (tpl ? renderTemplateText(tpl.subject, mergedVars) : `ABILITY ERP — ${eventKey}`);
  const finalBody = body || (tpl ? renderTemplateText(tpl.body, mergedVars) : "");

  const record = {
    id: nextId(),
    event_key: eventKey,
    category: String(category || tpl?.category || "ALERTS").toUpperCase(),
    template_name: tpl ? tpl.name : eventKey,
    to_email: recipients.join(", "),
    cc_emails: (Array.isArray(ccEmails) ? ccEmails : []).filter(isValidEmail).join(", "),
    subject: finalSubject,
    body: finalBody,
    ...(html ? { html } : {}),
    entity_ref: entityRef || null,
    status: cfg.ready ? "QUEUED" : "LOGGED",
    provider_used: cfg.active_transport,
    attempt_count: 0,
    max_attempts: cfg.max_retries || 3,
    next_retry_at: null,
    last_error: null,
    message_id: null,
    sent_at: null,
    created_at: new Date().toISOString(),
  };

  db.emailOutbox.unshift(record);
  if (db.emailOutbox.length > 1000) db.emailOutbox.length = 1000;
  scheduleSave();

  if (immediate) {
    return attemptRecordDelivery(record, { attachments, fetchImpl, transporterFactory });
  }
  return record;
}

function queueErpEmailAsync(opts) {
  sendErpEmail({ ...opts, immediate: true }).catch((err) => {
    console.error("[MAIL-ENGINE] Background delivery error:", err?.message || err);
  });
}

async function processDueEmailRetries({ fetchImpl = global.fetch, transporterFactory = nodemailer.createTransport } = {}) {
  const { db } = require("./store");
  if (!Array.isArray(db.emailOutbox)) return { processed: 0, sent: 0, failed: 0 };
  const now = Date.now();
  const due = db.emailOutbox.filter(
    (e) => e.status === "RETRY_SCHEDULED" && (!e.next_retry_at || new Date(e.next_retry_at).getTime() <= now)
  );
  let sent = 0;
  let failed = 0;
  for (const rec of due) {
    await attemptRecordDelivery(rec, { fetchImpl, transporterFactory });
    if (rec.status === "SENT") sent += 1;
    else failed += 1;
  }
  return { processed: due.length, sent, failed };
}

function startEmailRetryWorker() {
  if (retryTimer) return;
  retryTimer = setInterval(() => {
    processDueEmailRetries().catch(() => {});
  }, 60_000);
  if (typeof retryTimer.unref === "function") retryTimer.unref();
}

async function testEmailConnection({ toEmail = "", sendTest = false, fetchImpl = global.fetch, transporterFactory = nodemailer.createTransport } = {}) {
  const cfg = getEffectiveEmailConfig();
  const target = isValidEmail(toEmail) ? toEmail.trim() : cfg.graph.sender_email || cfg.smtp.from || OFFICIAL_COMPANY_EMAIL;
  const report = {
    ok: false,
    active_transport: cfg.active_transport,
    provider: cfg.provider,
    graph_configured: cfg.graph.configured,
    smtp_configured: cfg.smtp.configured,
    details: "",
    test_email_id: null,
  };

  if (!cfg.ready) {
    report.details = "Neither Microsoft Graph API nor SMTP credentials are configured yet. Configure Microsoft Entra ID credentials (recommended) or SMTP password first.";
    return report;
  }

  try {
    if (cfg.active_transport === "microsoft_graph") {
      await acquireGraphAccessToken(cfg.graph, fetchImpl);
      report.ok = true;
      report.details = `Microsoft Graph OAuth 2.0 token acquired for tenant ${cfg.graph.tenant_id} (sender: ${cfg.graph.sender_email}).`;
    } else if (cfg.active_transport === "smtp") {
      const transporter = transporterFactory({
        host: cfg.smtp.host,
        port: cfg.smtp.port,
        secure: cfg.smtp.encryption === "TLS" || cfg.smtp.port === 465,
        requireTLS: cfg.smtp.encryption === "STARTTLS",
        auth: { user: cfg.smtp.user, pass: cfg.smtp.password },
        tls: { minVersion: "TLSv1.2" },
        connectionTimeout: 15_000,
      });
      await transporter.verify();
      report.ok = true;
      report.details = `SMTP STARTTLS handshake succeeded with ${cfg.smtp.host}:${cfg.smtp.port} as ${cfg.smtp.user}.`;
    }

    if (sendTest) {
      const rec = await sendErpEmail({
        eventKey: "ERP_TEST_EMAIL",
        category: "TEST",
        toEmail: target,
        subject: `ABILITY ERP Test Email (${cfg.active_transport})`,
        body: `This is a live production verification email sent from ABILITY ERP (${process.env.ERP_DOMAIN || "erp.abilityautomation.com"}) using ${cfg.active_transport} at ${new Date().toISOString()}.`,
        immediate: true,
        fetchImpl,
        transporterFactory,
      });
      report.test_email_id = rec?.id || null;
      if (rec?.status !== "SENT") {
        report.ok = false;
        report.details = rec?.last_error || "Test email failed to deliver";
      } else {
        report.details = `Test email sent successfully to ${target} via ${rec.provider_used} (ID: ${rec.message_id}).`;
      }
    }
  } catch (err) {
    report.ok = false;
    report.details = String(err?.message || err);
  }
  return report;
}

module.exports = {
  OFFICIAL_COMPANY_EMAIL,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  DEFAULT_SMTP_ENCRYPTION,
  ERP_EMAIL_TEMPLATES,
  DEFAULT_NOTIFICATION_TOGGLES,
  isValidEmail,
  textToEmailHtml,
  getEffectiveEmailConfig,
  getPublicEmailConfig,
  updateEmailConfig,
  buildAdminConsentUrl,
  ensureAllEmailTemplates,
  renderTemplateText,
  acquireGraphAccessToken,
  deliverViaMicrosoftGraph,
  deliverViaSmtp,
  attemptRecordDelivery,
  sendErpEmail,
  queueErpEmailAsync,
  processDueEmailRetries,
  startEmailRetryWorker,
  testEmailConnection,
};
