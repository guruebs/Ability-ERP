"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { db } = require("./store");
const mailEngine = require("./mailEngine");

function resetEmailTestState() {
  delete db.settings.email_config;
  db.emailOutbox = [];
  for (const k of [
    "EMAIL_PROVIDER",
    "MS_GRAPH_TENANT_ID",
    "MS_GRAPH_CLIENT_ID",
    "MS_GRAPH_CLIENT_SECRET",
    "MS_GRAPH_SENDER_EMAIL",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_FROM",
    "SMTP_ENCRYPTION",
    "SMTP_PASSWORD",
  ]) {
    delete process.env[k];
  }
}

test("Microsoft 365 Graph OAuth 2.0 configuration encrypts secrets, masks public responses, and generates Admin Consent URL", () => {
  resetEmailTestState();
  const updated = mailEngine.updateEmailConfig({
    provider: "microsoft_graph",
    graph_tenant_id: "11111111-2222-3333-4444-555555555555",
    graph_client_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    graph_client_secret: "SuperSecretGraphValue#2026",
    graph_sender_email: "sales@ability-automation.com",
    alert_recipients: "sales@ability-automation.com, ops@ability-automation.com",
  });

  assert.equal(updated.provider, "microsoft_graph");
  assert.equal(updated.active_transport, "microsoft_graph");
  assert.equal(updated.ready, true);
  assert.equal(updated.graph.sender_email, "sales@ability-automation.com");
  assert.equal(updated.graph.has_client_secret, true);
  assert.equal(updated.graph.secret_source, "encrypted_db");
  assert.equal(updated.graph.client_secret, undefined, "Public config must never leak client_secret");
  assert.equal(
    updated.graph.admin_consent_url,
    "https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/adminconsent?client_id=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
  );

  // Stored DB JSON must not contain plaintext secret
  assert.doesNotMatch(db.settings.email_config, /SuperSecretGraphValue#2026/);
  resetEmailTestState();
});

test("Microsoft Graph sendMail delivers via OAuth 2.0 pinned endpoints and logs SENT", async () => {
  resetEmailTestState();
  mailEngine.updateEmailConfig({
    provider: "microsoft_graph",
    graph_tenant_id: "tenant-ability-123",
    graph_client_id: "client-ability-456",
    graph_client_secret: "GraphSecret#Test1",
    graph_sender_email: "sales@ability-automation.com",
  });

  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body });
    if (url.includes("/oauth2/v2.0/token")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: "mock-graph-token-xyz", expires_in: 3600 }),
      };
    }
    if (url.includes("/sendMail")) {
      return {
        ok: true,
        status: 202,
        headers: { get: (k) => (k === "request-id" ? "graph-req-9988" : null) },
        text: async () => "",
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const rec = await mailEngine.sendErpEmail({
    eventKey: "QUOTATION_SENT",
    category: "QUOTATION",
    toEmail: "buyer@clientcorp.com",
    entityRef: "AASPL/26-27/QT/0001/R0",
    vars: {
      quotation_no: "AASPL/26-27/QT/0001/R0",
      customer_name: "Client Corp",
      project_name: "PLC Automation Panel",
      grand_total: "₹12,50,000",
      valid_until: "2026-12-31",
      sender_name: "Ability Sales",
    },
    fetchImpl: mockFetch,
  });

  assert.equal(rec.status, "SENT");
  assert.equal(rec.provider_used, "microsoft_graph");
  assert.equal(rec.message_id, "graph-req-9988");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://login.microsoftonline.com/tenant-ability-123/oauth2/v2.0/token");
  assert.equal(calls[1].url, "https://graph.microsoft.com/v1.0/users/sales%40ability-automation.com/sendMail");
  resetEmailTestState();
});

test("Failed email delivery schedules automatic retry and recovers via processDueEmailRetries", async () => {
  resetEmailTestState();
  mailEngine.updateEmailConfig({
    provider: "smtp",
    smtp_host: "smtp.office365.com",
    smtp_port: 587,
    smtp_user: "sales@ability-automation.com",
    smtp_from: "sales@ability-automation.com",
    smtp_encryption: "STARTTLS",
    smtp_password: "SmtpTestPassword#2026",
    max_retries: 3,
  });

  let shouldFail = true;
  const mockTransporterFactory = (cfg) => {
    assert.equal(cfg.host, "smtp.office365.com");
    assert.equal(cfg.port, 587);
    assert.equal(cfg.requireTLS, true);
    return {
      sendMail: async () => {
        if (shouldFail) throw new Error("Temporary 421 throttling from Office 365");
        return { messageId: "<smtp-msg-777@ability-automation.com>" };
      },
      verify: async () => true,
    };
  };

  const rec = await mailEngine.sendErpEmail({
    eventKey: "PURCHASE_ORDER_ISSUED",
    category: "PURCHASE_ORDER",
    toEmail: "orders@vendor-example.com",
    entityRef: "AASPL/26-27/PO/0007",
    vars: {
      po_no: "AASPL/26-27/PO/0007",
      vendor_name: "Siemens Partner",
      grand_total: "₹4,20,000",
      delivery_date: "2026-12-20",
      payment_terms: "30 days",
    },
    transporterFactory: mockTransporterFactory,
  });

  assert.equal(rec.status, "RETRY_SCHEDULED");
  assert.equal(rec.attempt_count, 1);
  assert.ok(rec.next_retry_at, "Failed delivery must schedule next_retry_at");
  assert.match(rec.last_error, /421 throttling/);

  // Simulate retry window elapsed and provider recovery
  rec.next_retry_at = new Date(Date.now() - 1000).toISOString();
  shouldFail = false;
  const retryRes = await mailEngine.processDueEmailRetries({ transporterFactory: mockTransporterFactory });
  assert.equal(retryRes.processed, 1);
  assert.equal(retryRes.sent, 1);
  assert.equal(rec.status, "SENT");
  assert.equal(rec.attempt_count, 2);
  assert.equal(rec.provider_used, "smtp");
  resetEmailTestState();
});
