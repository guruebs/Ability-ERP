import React, { useCallback, useEffect, useState } from "react";
import {
  Mail,
  Save,
  Send,
  RefreshCcw,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  ShieldCheck,
  RotateCcw,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import { Loading } from "@/components/erp/common";

const NOTIFICATION_LABELS = [
  ["enquiry_lead", "Enquiry & Lead Notifications", "Notify sales owner and alert inbox when new leads or enquiries are logged."],
  ["quotation", "Quotation Emails", "Email approved quotations to customers and track delivery status."],
  ["sales_order", "Sales Order Notifications", "Send alerts on Sales Order creation and approval."],
  ["purchase_order", "Purchase Order Emails", "Email issued and approved POs to vendors."],
  ["service_commissioning", "Service & Commissioning Alerts", "Notify engineers and customers on service tickets, updates, and commissioning reports."],
  ["reports_alerts", "Reports, Digests & ERP Alerts", "Weekly management digests, monthly board packs, and operational alerts."],
  ["vendor_portal", "Vendor Portal Notifications", "Vendor registration, approval, and invoice payment status emails."],
];

const STATUS_BADGE = {
  SENT: "bg-emerald-100 text-emerald-800 border-emerald-200",
  FAILED: "bg-red-100 text-red-800 border-red-200",
  RETRY_SCHEDULED: "bg-amber-100 text-amber-800 border-amber-200",
  LOGGED: "bg-slate-100 text-slate-700 border-slate-200",
  QUEUED: "bg-sky-100 text-sky-800 border-sky-200",
};

export default function EmailConfigPanel() {
  const { can } = useAuth();
  const editable = can("settings.edit");

  const [cfg, setCfg] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const [testRecipient, setTestRecipient] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const [logs, setLogs] = useState([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logStatus, setLogStatus] = useState("ALL");
  const [logQuery, setLogQuery] = useState("");
  const [retryingId, setRetryingId] = useState(null);
  const [retryingAll, setRetryingAll] = useState(false);

  const loadConfig = useCallback(async () => {
    const r = await api.get("/email/config");
    const d = r.data;
    setCfg(d);
    setForm({
      provider: d.provider || "microsoft_graph",
      graph_tenant_id: d.graph?.tenant_id || "",
      graph_client_id: d.graph?.client_id || "",
      graph_client_secret: "",
      graph_sender_email: d.graph?.sender_email || "sales@ability-automation.com",
      smtp_host: d.smtp?.host || "smtp.office365.com",
      smtp_port: String(d.smtp?.port || 587),
      smtp_user: d.smtp?.user || "sales@ability-automation.com",
      smtp_from: d.smtp?.from || "sales@ability-automation.com",
      smtp_encryption: d.smtp?.encryption || "STARTTLS",
      smtp_password: "",
      alert_recipients: Array.isArray(d.alert_recipients) ? d.alert_recipients.join(", ") : "",
      max_retries: String(d.max_retries || 3),
      notifications: { ...(d.notifications || {}) },
    });
    setTestRecipient((prev) => prev || d.graph?.sender_email || d.smtp?.from || "sales@ability-automation.com");
  }, []);

  const loadLogs = useCallback(async () => {
    const params = { limit: 50 };
    if (logStatus !== "ALL") params.status = logStatus;
    if (logQuery.trim()) params.q = logQuery.trim();
    const r = await api.get("/email/logs", { params });
    setLogs(r.data.items || []);
    setLogsTotal(r.data.total || 0);
  }, [logStatus, logQuery]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  if (!cfg || !form) return <Loading />;

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        provider: form.provider,
        graph_tenant_id: form.graph_tenant_id.trim(),
        graph_client_id: form.graph_client_id.trim(),
        graph_sender_email: form.graph_sender_email.trim(),
        smtp_host: form.smtp_host.trim(),
        smtp_port: Number(form.smtp_port) || 587,
        smtp_user: form.smtp_user.trim(),
        smtp_from: form.smtp_from.trim(),
        smtp_encryption: form.smtp_encryption,
        alert_recipients: form.alert_recipients,
        max_retries: Number(form.max_retries) || 3,
        notifications: form.notifications,
      };
      if (form.graph_client_secret.trim()) payload.graph_client_secret = form.graph_client_secret.trim();
      if (form.smtp_password.trim()) payload.smtp_password = form.smtp_password.trim();

      await api.put("/email/config", payload);
      toast.success("Microsoft 365 & Email configuration saved");
      await loadConfig();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const runTest = async (sendTest) => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.post("/email/test", {
        to_email: testRecipient.trim(),
        send_test: sendTest,
      });
      setTestResult(r.data);
      toast.success(r.data.details || "Email connection verified");
      loadLogs();
      loadConfig();
    } catch (e) {
      const data = e?.response?.data;
      setTestResult(data || { ok: false, details: errText(e) });
      toast.error(data?.details || errText(e));
      loadLogs();
    } finally {
      setTesting(false);
    }
  };

  const retrySingle = async (id) => {
    setRetryingId(id);
    try {
      const r = await api.post(`/email/logs/${id}/retry`);
      if (r.data.status === "SENT") toast.success("Email resent successfully");
      else toast.error(r.data.last_error || `Retry result: ${r.data.status}`);
      loadLogs();
      loadConfig();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setRetryingId(null);
    }
  };

  const retryAllFailed = async () => {
    setRetryingAll(true);
    try {
      const r = await api.post("/email/retry-failed");
      toast.success(`Retried ${r.data.attempted} message(s): ${r.data.sent} sent, ${r.data.failed} pending/failed`);
      loadLogs();
      loadConfig();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setRetryingAll(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="email-config-panel">
      {/* Status Summary Banner */}
      <div className="bg-card border rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${cfg.ready ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-base">Microsoft 365 Email Integration</span>
              <Badge variant="outline" className={cfg.ready ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"}>
                {cfg.active_transport === "microsoft_graph"
                  ? "Active: Microsoft Graph OAuth 2.0"
                  : cfg.active_transport === "smtp"
                  ? "Active: Office 365 SMTP STARTTLS"
                  : "Not Configured — Logging Only"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Official mailbox: <span className="font-mono font-medium text-foreground">{cfg.official_company_email}</span>.
              Microsoft Graph API (OAuth 2.0) is preferred; SMTP STARTTLS (port 587) is available as an optional fallback.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <div className="text-center px-3 py-1.5 rounded bg-muted/50">
            <div className="text-base font-semibold text-emerald-700">{cfg.stats?.sent ?? 0}</div>
            <div className="text-muted-foreground">Sent</div>
          </div>
          <div className="text-center px-3 py-1.5 rounded bg-muted/50">
            <div className="text-base font-semibold text-amber-700">{cfg.stats?.retry_scheduled ?? 0}</div>
            <div className="text-muted-foreground">Retrying</div>
          </div>
          <div className="text-center px-3 py-1.5 rounded bg-muted/50">
            <div className="text-base font-semibold text-red-700">{cfg.stats?.failed ?? 0}</div>
            <div className="text-muted-foreground">Failed</div>
          </div>
        </div>
      </div>

      {/* Transport Mode + General Delivery Options */}
      <div className="bg-card border rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold text-sm">Delivery Transport & Retry Policy</div>
            <div className="text-xs text-muted-foreground">Credentials are encrypted at rest (AES-256-GCM) or loaded from server environment variables.</div>
          </div>
          {editable && (
            <Button onClick={save} disabled={saving} data-testid="save-email-config-btn">
              <Save className="w-4 h-4 mr-1.5" />
              {saving ? "Saving..." : "Save Email Configuration"}
            </Button>
          )}
        </div>
        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">Preferred Email Provider</label>
            <select
              className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              disabled={!editable}
              value={form.provider}
              onChange={(e) => setForm({ ...form, provider: e.target.value })}
              data-testid="email-provider-select"
            >
              <option value="microsoft_graph">Microsoft 365 Graph API (OAuth 2.0 — Recommended)</option>
              <option value="auto">Auto (Graph API first, SMTP STARTTLS fallback)</option>
              <option value="smtp">Microsoft 365 SMTP (STARTTLS Port 587)</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">ERP Alert Recipients (comma-separated)</label>
            <Input
              disabled={!editable}
              value={form.alert_recipients}
              onChange={(e) => setForm({ ...form, alert_recipients: e.target.value })}
              placeholder="sales@ability-automation.com"
              data-testid="email-alert-recipients"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">Max Automatic Retry Attempts (1–5)</label>
            <Input
              type="number"
              min={1}
              max={5}
              disabled={!editable}
              value={form.max_retries}
              onChange={(e) => setForm({ ...form, max_retries: e.target.value })}
              data-testid="email-max-retries"
            />
          </div>
        </div>
      </div>

      {/* Microsoft 365 Graph API (OAuth 2.0) + SMTP Fallback side by side */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="bg-card border rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-primary" />
              <span className="font-semibold text-sm">Microsoft Graph API (OAuth 2.0)</span>
            </div>
            <Badge variant="outline" className={cfg.graph?.configured ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-600"}>
              {cfg.graph?.configured ? `Configured (${cfg.graph.secret_source})` : "Not Configured"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Requires a Microsoft Entra ID app registration with Application Permission <code className="font-mono">Mail.Send</code> and Global Administrator consent.
          </p>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Directory (Tenant) ID</label>
              <Input
                disabled={!editable}
                className="font-mono text-xs"
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                value={form.graph_tenant_id}
                onChange={(e) => setForm({ ...form, graph_tenant_id: e.target.value })}
                data-testid="graph-tenant-id"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Application (Client) ID</label>
              <Input
                disabled={!editable}
                className="font-mono text-xs"
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                value={form.graph_client_id}
                onChange={(e) => setForm({ ...form, graph_client_id: e.target.value })}
                data-testid="graph-client-id"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">
                Client Secret {cfg.graph?.has_client_secret ? "(stored securely — enter to rotate)" : ""}
              </label>
              <Input
                type="password"
                autoComplete="new-password"
                disabled={!editable}
                placeholder={cfg.graph?.has_client_secret ? "••••••••••••••••••••••••" : "Enter Microsoft Entra client secret"}
                value={form.graph_client_secret}
                onChange={(e) => setForm({ ...form, graph_client_secret: e.target.value })}
                data-testid="graph-client-secret"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Microsoft 365 Sender Mailbox</label>
              <Input
                disabled={!editable}
                value={form.graph_sender_email}
                onChange={(e) => setForm({ ...form, graph_sender_email: e.target.value })}
                placeholder="sales@ability-automation.com"
                data-testid="graph-sender-email"
              />
            </div>
            {cfg.graph?.admin_consent_url && (
              <div className="pt-1">
                <a
                  href={cfg.graph.admin_consent_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                  data-testid="ms-admin-consent-link"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Microsoft 365 Admin Consent Portal (Global Admin Approval)
                </a>
              </div>
            )}
          </div>
        </div>

        <div className="bg-card border rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-sm">Office 365 SMTP (Optional Alternative)</span>
            <Badge variant="outline" className={cfg.smtp?.configured ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-600"}>
              {cfg.smtp?.configured ? `Configured (${cfg.smtp.secret_source})` : "Not Configured"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Uses <code className="font-mono">smtp.office365.com</code> on port <code className="font-mono">587</code> with <code className="font-mono">STARTTLS</code> (subject to Microsoft 365 Authenticated SMTP tenant policy).
          </p>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="text-xs font-medium text-muted-foreground block mb-1">SMTP Host</label>
              <Input
                disabled={!editable}
                className="font-mono text-xs"
                value={form.smtp_host}
                onChange={(e) => setForm({ ...form, smtp_host: e.target.value })}
                data-testid="smtp-host"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Port</label>
              <Input
                type="number"
                disabled={!editable}
                value={form.smtp_port}
                onChange={(e) => setForm({ ...form, smtp_port: e.target.value })}
                data-testid="smtp-port"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">SMTP Username</label>
              <Input
                disabled={!editable}
                value={form.smtp_user}
                onChange={(e) => setForm({ ...form, smtp_user: e.target.value })}
                data-testid="smtp-user"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">From Address</label>
              <Input
                disabled={!editable}
                value={form.smtp_from}
                onChange={(e) => setForm({ ...form, smtp_from: e.target.value })}
                data-testid="smtp-from"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Encryption</label>
              <select
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                disabled={!editable}
                value={form.smtp_encryption}
                onChange={(e) => setForm({ ...form, smtp_encryption: e.target.value })}
                data-testid="smtp-encryption"
              >
                <option value="STARTTLS">STARTTLS (Port 587)</option>
                <option value="TLS">Implicit TLS (Port 465)</option>
                <option value="NONE">None (Local Relay Only)</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">
                SMTP Password {cfg.smtp?.has_password ? "(stored securely)" : ""}
              </label>
              <Input
                type="password"
                autoComplete="new-password"
                disabled={!editable}
                placeholder={cfg.smtp?.has_password ? "••••••••••••••••" : "Enter SMTP password / app password"}
                value={form.smtp_password}
                onChange={(e) => setForm({ ...form, smtp_password: e.target.value })}
                data-testid="smtp-password"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Notification Event Toggles & Test Email */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-card border rounded-lg p-5 space-y-3">
          <div className="font-semibold text-sm">Automated ERP Notification Channels</div>
          <div className="divide-y">
            {NOTIFICATION_LABELS.map(([key, label, desc]) => (
              <label key={key} className="flex items-start justify-between gap-4 py-2.5 cursor-pointer">
                <div>
                  <div className="text-sm font-medium">{label}</div>
                  <div className="text-xs text-muted-foreground">{desc}</div>
                </div>
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-primary"
                  disabled={!editable}
                  checked={form.notifications?.[key] !== false}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      notifications: { ...form.notifications, [key]: e.target.checked },
                    })
                  }
                  data-testid={`email-toggle-${key}`}
                />
              </label>
            ))}
          </div>
        </div>

        <div className="bg-card border rounded-lg p-5 space-y-3">
          <div className="font-semibold text-sm">Verify & Send Test Email</div>
          <p className="text-xs text-muted-foreground">
            Validate OAuth 2.0 / SMTP credentials and dispatch a live test message through the active transport.
          </p>
          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1">Test Recipient Email</label>
            <Input
              value={testRecipient}
              onChange={(e) => setTestRecipient(e.target.value)}
              placeholder="sales@ability-automation.com"
              data-testid="email-test-recipient"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Button
              variant="outline"
              disabled={testing || !editable}
              onClick={() => runTest(false)}
              data-testid="email-verify-conn-btn"
            >
              <CheckCircle2 className="w-4 h-4 mr-1.5" />
              {testing ? "Checking..." : "Test Connection Only"}
            </Button>
            <Button
              disabled={testing || !editable}
              onClick={() => runTest(true)}
              data-testid="email-send-test-btn"
            >
              <Send className="w-4 h-4 mr-1.5" />
              {testing ? "Sending..." : "Send Test Email"}
            </Button>
          </div>
          {testResult && (
            <div
              className={`rounded-md border p-3 text-xs flex items-start gap-2 ${
                testResult.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-red-50 border-red-200 text-red-900"
              }`}
              data-testid="email-test-result"
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              )}
              <div className="break-words">{testResult.details}</div>
            </div>
          )}
        </div>
      </div>

      {/* Email Delivery Logs & Retry Console */}
      <div className="bg-card border rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold text-sm">Email Delivery Logs ({logsTotal})</div>
            <div className="text-xs text-muted-foreground">
              Failed deliveries automatically retry with exponential backoff. You can also trigger manual retries below.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 w-48 text-xs"
                placeholder="Search recipient, ref, subject..."
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
              />
            </div>
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={logStatus}
              onChange={(e) => setLogStatus(e.target.value)}
              data-testid="email-log-status-filter"
            >
              <option value="ALL">All Statuses</option>
              <option value="SENT">Sent</option>
              <option value="RETRY_SCHEDULED">Retry Scheduled</option>
              <option value="FAILED">Failed</option>
              <option value="LOGGED">Logged Only</option>
            </select>
            <Button size="sm" variant="outline" onClick={loadLogs}>
              <RefreshCcw className="w-3.5 h-3.5 mr-1" />
              Refresh
            </Button>
            {editable && (
              <Button size="sm" variant="secondary" disabled={retryingAll} onClick={retryAllFailed} data-testid="email-retry-all-btn">
                <RotateCcw className="w-3.5 h-3.5 mr-1" />
                {retryingAll ? "Retrying..." : "Retry Failed"}
              </Button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto border rounded-md">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Timestamp</th>
                <th className="text-left px-3 py-2 font-medium">Category / Ref</th>
                <th className="text-left px-3 py-2 font-medium">Recipient</th>
                <th className="text-left px-3 py-2 font-medium">Subject</th>
                <th className="text-left px-3 py-2 font-medium">Transport</th>
                <th className="text-left px-3 py-2 font-medium">Status</th>
                <th className="text-right px-3 py-2 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                    No email delivery records match the selected filter.
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id} className="hover:bg-muted/20">
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{fmtDateTime(row.sent_at || row.created_at)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-medium">{row.category || row.event_key}</div>
                      {row.entity_ref && <div className="font-mono text-[11px] text-muted-foreground">{row.entity_ref}</div>}
                    </td>
                    <td className="px-3 py-2 max-w-[180px] truncate" title={row.to_email}>{row.to_email}</td>
                    <td className="px-3 py-2 max-w-[260px]">
                      <div className="truncate font-medium" title={row.subject}>{row.subject}</div>
                      {row.last_error && (
                        <div className="text-[11px] text-red-600 truncate" title={row.last_error}>
                          {row.last_error}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">{row.provider_used || "-"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${STATUS_BADGE[row.status] || "bg-slate-100 text-slate-700"}`}>
                        {row.status}
                        {row.attempt_count ? ` (${row.attempt_count}/${row.max_attempts || 3})` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {editable && row.status !== "SENT" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          disabled={retryingId === row.id}
                          onClick={() => retrySingle(row.id)}
                        >
                          <RotateCcw className="w-3 h-3 mr-1" />
                          Retry
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
