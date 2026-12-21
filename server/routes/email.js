"use strict";

const express = require("express");
const { db, addAudit, scheduleSave } = require("../store");
const { authRequired, requirePerm } = require("../security");
const {
  getPublicEmailConfig,
  updateEmailConfig,
  testEmailConnection,
  ensureAllEmailTemplates,
  attemptRecordDelivery,
  processDueEmailRetries,
  sendErpEmail,
} = require("../mailEngine");
const { ensureEmailTemplatesInState } = require("../vendorMailer");

const router = express.Router();
router.use(authRequired);

function ensureTemplates() {
  ensureEmailTemplatesInState(db);
  ensureAllEmailTemplates(db);
}

router.get("/email/config", requirePerm("settings", "view"), (_req, res) => {
  ensureTemplates();
  const outbox = Array.isArray(db.emailOutbox) ? db.emailOutbox : [];
  const stats = {
    total: outbox.length,
    sent: outbox.filter((x) => x.status === "SENT").length,
    failed: outbox.filter((x) => x.status === "FAILED").length,
    retry_scheduled: outbox.filter((x) => x.status === "RETRY_SCHEDULED").length,
    logged: outbox.filter((x) => x.status === "LOGGED" || x.status === "QUEUED" || x.status === "QUEUED_SMTP").length,
  };
  res.json({
    ...getPublicEmailConfig(),
    stats,
  });
});

router.put("/email/config", requirePerm("settings", "edit"), (req, res) => {
  try {
    const updated = updateEmailConfig(req.body || {});
    addAudit(
      req.ctx.user,
      "settings",
      "UPDATE_EMAIL_CONFIG",
      "email_config",
      null,
      null,
      {
        provider: updated.provider,
        active_transport: updated.active_transport,
        sender: updated.graph.sender_email,
        smtp_host: updated.smtp.host,
      },
      "Updated Microsoft 365 / SMTP email configuration",
      req.ctx.ip
    );
    res.json(updated);
  } catch (err) {
    res.status(400).json({ detail: err.message || "Invalid email configuration" });
  }
});

router.post("/email/test", requirePerm("settings", "edit"), async (req, res) => {
  const toEmail = String(req.body?.to_email || "").trim();
  const sendTest = req.body?.send_test !== false;
  const result = await testEmailConnection({ toEmail, sendTest });
  addAudit(
    req.ctx.user,
    "settings",
    "TEST_EMAIL_DELIVERY",
    toEmail || "connection_check",
    null,
    null,
    { ok: result.ok, transport: result.active_transport },
    result.details,
    req.ctx.ip
  );
  res.status(result.ok ? 200 : 400).json(result);
});

router.get("/email/logs", requirePerm("settings", "view"), (req, res) => {
  ensureTemplates();
  const statusFilter = String(req.query.status || "").trim().toUpperCase();
  const categoryFilter = String(req.query.category || "").trim().toUpperCase();
  const q = String(req.query.q || "").trim().toLowerCase();
  const limit = Math.min(200, Math.max(10, parseInt(String(req.query.limit || "100"), 10) || 100));

  let rows = Array.isArray(db.emailOutbox) ? db.emailOutbox : [];
  if (statusFilter && statusFilter !== "ALL") {
    rows = rows.filter((r) => String(r.status || "").toUpperCase() === statusFilter);
  }
  if (categoryFilter && categoryFilter !== "ALL") {
    rows = rows.filter((r) => String(r.category || "").toUpperCase() === categoryFilter);
  }
  if (q) {
    rows = rows.filter((r) =>
      `${r.to_email || ""} ${r.subject || ""} ${r.event_key || ""} ${r.entity_ref || ""} ${r.last_error || ""}`
        .toLowerCase()
        .includes(q)
    );
  }
  res.json({
    total: rows.length,
    items: rows.slice(0, limit),
  });
});

router.post("/email/logs/:id/retry", requirePerm("settings", "edit"), async (req, res) => {
  const id = Number(req.params.id);
  const rec = (db.emailOutbox || []).find((x) => Number(x.id) === id);
  if (!rec) return res.status(404).json({ detail: "Email delivery log entry not found" });
  rec.max_attempts = Math.max(Number(rec.max_attempts || 3), Number(rec.attempt_count || 0) + 1);
  const updated = await attemptRecordDelivery(rec);
  addAudit(req.ctx.user, "settings", "RETRY_EMAIL", String(id), null, null, { status: updated.status }, updated.last_error || "Manual retry", req.ctx.ip);
  res.json(updated);
});

router.post("/email/retry-failed", requirePerm("settings", "edit"), async (req, res) => {
  const failed = (db.emailOutbox || []).filter((x) => ["FAILED", "RETRY_SCHEDULED"].includes(x.status)).slice(0, 25);
  let sent = 0;
  let stillFailed = 0;
  for (const rec of failed) {
    rec.max_attempts = Math.max(Number(rec.max_attempts || 3), Number(rec.attempt_count || 0) + 1);
    await attemptRecordDelivery(rec);
    if (rec.status === "SENT") sent += 1;
    else stillFailed += 1;
  }
  const dueRes = await processDueEmailRetries();
  addAudit(req.ctx.user, "settings", "RETRY_FAILED_EMAILS", "batch", null, null, { attempted: failed.length, sent }, null, req.ctx.ip);
  res.json({ ok: true, attempted: failed.length, sent: sent + dueRes.sent, failed: stillFailed + dueRes.failed });
});

router.get("/email/templates", requirePerm("settings", "view"), (_req, res) => {
  ensureTemplates();
  res.json(db.emailTemplates);
});

router.put("/email/templates/:eventKey", requirePerm("settings", "edit"), (req, res) => {
  ensureTemplates();
  const tpl = db.emailTemplates.find((t) => t.event_key === req.params.eventKey);
  if (!tpl) return res.status(404).json({ detail: "Email template not found" });
  if (req.body?.subject !== undefined) tpl.subject = String(req.body.subject);
  if (req.body?.body !== undefined) tpl.body = String(req.body.body);
  if (req.body?.enabled !== undefined) tpl.enabled = Boolean(req.body.enabled);
  tpl.updated_at = new Date().toISOString();
  scheduleSave();
  addAudit(req.ctx.user, "settings", "UPDATE_EMAIL_TEMPLATE", tpl.event_key, null, null, { enabled: tpl.enabled }, "Updated ERP email template", req.ctx.ip);
  res.json(tpl);
});

router.post("/email/send-alert", requirePerm("settings", "edit"), async (req, res) => {
  const { to_email, title, details, module_name, severity } = req.body || {};
  const rec = await sendErpEmail({
    eventKey: "ERP_ALERT_NOTIFICATION",
    category: "ALERTS",
    toEmail: to_email || getPublicEmailConfig().alert_recipients,
    vars: {
      alert_title: String(title || "Operational Alert"),
      module_name: String(module_name || "ERP"),
      severity: String(severity || "INFO"),
      alert_details: String(details || ""),
    },
    immediate: true,
  });
  if (!rec) return res.status(400).json({ detail: "Valid recipient email is required" });
  res.json(rec);
});

module.exports = router;
