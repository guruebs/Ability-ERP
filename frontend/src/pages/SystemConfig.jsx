import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Save, Database, Server, CheckCircle2, Target, Mail, Send, Eye, RefreshCcw, ShieldAlert, AlertTriangle, FileSpreadsheet as FileSpreadsheetIcon, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText, BACKEND_BASE } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, fmtINRShort, titleCase } from "@/lib/format";
import { PageHeader, KV, Loading, EmptyState, Field } from "@/components/erp/common";
import BusinessSegmentsManager from "@/components/erp/BusinessSegmentsManager";
import EmailConfigPanel from "@/components/erp/EmailConfigPanel";
import { cn } from "@/lib/utils";

function General() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [vals, setVals] = useState({});
  const load = useCallback(async () => { const r = await api.get("/settings"); setRows(r.data); setVals(Object.fromEntries(r.data.map((x) => [x.key, x.value]))); }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <Loading />;
  const changed = rows.filter((r) => r.editable && vals[r.key] !== r.value);
  const save = async () => {
    try { await api.put("/settings", { values: Object.fromEntries(changed.map((r) => [r.key, vals[r.key]])) }); toast.success("Settings saved"); load(); } catch (e) { toast.error(errText(e)); }
  };
  return (
    <div className="bg-card border rounded-lg">
      <div className="divide-y" data-testid="settings-form">
        {rows.map((r) => (
          <div key={r.key} className="grid md:grid-cols-[320px_1fr] gap-2 md:gap-6 px-5 py-3.5 items-center">
            <div><div className="text-sm font-medium">{titleCase(r.key)}</div><div className="text-xs text-muted-foreground">{r.description}</div></div>
            <div>
              <Input value={vals[r.key] ?? ""} disabled={!r.editable || !can("settings.edit")} onChange={(e) => setVals({ ...vals, [r.key]: e.target.value })} data-testid={`setting-${r.key}`} className={cn("max-w-xl", r.key === "storage_root" && "font-mono text-xs")} />
              {r.key === "storage_root" && <div className="text-[11px] text-muted-foreground mt-1">Change from Storage Management so all document references are verified.</div>}
              {r.key === "id_prefix" && <div className="text-[11px] text-muted-foreground mt-1">Applies to new IDs only, e.g. {vals.id_prefix}/ORD/26-27/00001. Existing IDs never change.</div>}
              {r.updated_at && <div className="text-[11px] text-muted-foreground mt-1">Last updated {fmtDateTime(r.updated_at)}</div>}
            </div>
          </div>
        ))}
      </div>
      {can("settings.edit") && <div className="px-5 py-3 border-t flex justify-end"><Button disabled={!changed.length} onClick={save} data-testid="settings-save-button"><Save className="h-4 w-4 mr-1.5" />Save {changed.length ? `(${changed.length})` : ""}</Button></div>}
    </div>
  );
}

function CategoryAccess() {
  const { can } = useAuth();
  const [cats, setCats] = useState(null);
  const [depts, setDepts] = useState([]);
  const [edits, setEdits] = useState({});
  const load = useCallback(async () => {
    const [c, m] = await Promise.all([api.get("/document-categories"), api.get("/meta")]);
    setCats(c.data); setDepts(m.data.departments.filter((d) => !["MGT", "ITA"].includes(d.code))); setEdits({});
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!cats) return <Loading />;
  const editable = can("settings.edit");
  // Backend returns view_departments / upload_departments as arrays; normalise
  // whatever we hold in edits so downstream logic can rely on arrays too.
  const toArr = (v) => Array.isArray(v) ? v : (typeof v === "string" ? v.split(",").filter(Boolean) : []);
  const cycle = (c, code) => {
    const key = c.code;
    const cur = edits[key] ?? { view: toArr(c.view_departments), upload: toArr(c.upload_departments) };
    const vd = new Set(toArr(cur.view));
    const ud = new Set(toArr(cur.upload));
    const next = vd.has(code) && ud.has(code) ? "-" : vd.has(code) ? "VU" : "V";
    if (next === "V") { vd.add(code); ud.delete(code); } else if (next === "VU") { vd.add(code); ud.add(code); } else { vd.delete(code); ud.delete(code); }
    setEdits({ ...edits, [key]: { view: [...vd], upload: [...ud] } });
  };
  const save = async () => {
    try {
      await Promise.all(Object.entries(edits).map(([code, v]) => api.put(`/document-categories/${code}`, {
        view_departments: toArr(v.view),
        upload_departments: toArr(v.upload),
      })));
      toast.success("Category access saved"); load();
    } catch (e) { toast.error(errText(e)); }
  };
  return (
    <div className="bg-card border rounded-lg p-5">
      <div className="mb-3 text-xs text-muted-foreground flex items-center gap-2">
        <span className="inline-flex items-center px-1.5 rounded border border-slate-300 bg-slate-50">V</span> view
        <span className="inline-flex items-center px-1.5 rounded border border-emerald-300 bg-emerald-50">VU</span> view + upload
        <span className="inline-flex items-center px-1.5 rounded border border-slate-200 bg-white text-slate-400">–</span> no access
        {editable && <Button size="sm" className="ml-auto" disabled={!Object.keys(edits).length} onClick={save} data-testid="category-access-save-button"><Save className="h-4 w-4 mr-1.5" />Save changes</Button>}
      </div>
      <div className="overflow-x-auto">
        <table className="text-sm min-w-full" data-testid="category-access-matrix">
          <thead><tr><th className="text-left py-2 pr-4 font-medium">Category</th>{depts.map((d) => <th key={d.code} className="px-2 py-2 text-xs font-semibold">{d.code}</th>)}</tr></thead>
          <tbody>{cats.map((c) => (
            <tr key={c.code} className="border-t"><td className="py-2 pr-4 whitespace-nowrap"><div className="font-medium">{c.name}</div><div className="text-[11px] text-muted-foreground">{c.folder_name}</div></td>
              {depts.map((d) => {
                const cur = edits[c.code] ?? { view: toArr(c.view_departments), upload: toArr(c.upload_departments) };
                const vd = toArr(cur.view);
                const ud = toArr(cur.upload);
                const state = vd.includes(d.code) && ud.includes(d.code) ? "VU" : vd.includes(d.code) ? "V" : "-";
                return <td key={d.code} className="px-2 py-2">
                  <button disabled={!editable} onClick={() => cycle(c, d.code)} data-testid={`cat-access-${c.code}-${d.code}`}
                    className={cn("w-9 h-6 rounded border text-[11px] font-semibold tabular-nums",
                      state === "VU" ? "bg-emerald-50 border-emerald-300 text-emerald-700" : state === "V" ? "bg-slate-50 border-slate-300 text-slate-700" : "bg-white border-slate-200 text-slate-300")}>{state}</button></td>; })}</tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}

function MonthlyTargets() {
  const { can } = useAuth();
  const editable = can("settings.edit");
  const [data, setData] = useState(null);
  const [edits, setEdits] = useState({});
  const [defaultVal, setDefaultVal] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/targets");
      setData(r.data);
      setDefaultVal(String(r.data.default_target || ""));
      setEdits({});
    } catch (e) { toast.error(errText(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return <Loading />;

  const draftFor = (m) => edits[m.month] !== undefined ? edits[m.month] : (m.has_override ? String(m.target_value) : "");
  const changedCount = (defaultVal !== String(data.default_target || "") ? 1 : 0) + Object.keys(edits).length;

  const save = async () => {
    setSaving(true);
    try {
      const entries = [];
      if (defaultVal !== String(data.default_target || ""))
        entries.push({ month: 0, target_value: parseFloat(defaultVal || "0"), notes: "FY default" });
      for (const [mStr, v] of Object.entries(edits)) {
        const n = parseFloat(v || "0");
        entries.push({ month: parseInt(mStr), target_value: n });
      }
      if (!entries.length) { setSaving(false); return; }
      await api.put("/targets", { financial_year: data.financial_year, entries });
      toast.success("Monthly targets saved");
      load();
    } catch (e) { toast.error(errText(e)); }
    setSaving(false);
  };

  const removeOverride = async (month) => {
    try {
      await api.delete(`/targets/${data.financial_year}/${month}`);
      toast.success("Override removed — FY default will apply");
      load();
    } catch (e) { toast.error(errText(e)); }
  };

  const totalAnnual = (data.months || []).reduce((s, m) => {
    const v = edits[m.month] !== undefined ? parseFloat(edits[m.month] || "0") : m.target_value;
    return s + (isFinite(v) ? v : 0);
  }, 0);

  return (
    <div className="space-y-4" data-testid="monthly-targets-tab">
      <div className="bg-card border rounded-lg p-5">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-semibold text-base"><Target className="h-4 w-4 text-primary" />FY {data.financial_year} default monthly target</div>
            <div className="text-xs text-muted-foreground mt-1">Applied to every month unless that month has an explicit override below. Enter the Indian rupee value, e.g. 5000000 for ₹50 L.</div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="text-right">
              <div className="text-[11px] uppercase text-muted-foreground">Annual target</div>
              <div className="text-xl font-semibold tabular-nums text-primary" data-testid="monthly-targets-annual">{fmtINRShort(totalAnnual)}</div>
            </div>
            <Button asChild size="sm" variant="outline" data-testid="open-granular-targets-link">
              <Link to="/sales-targets">Salesperson × Segment Targets <ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
            </Button>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Input inputMode="decimal" type="number" min="0" step="1000" value={defaultVal}
            disabled={!editable}
            onChange={(e) => setDefaultVal(e.target.value)}
            placeholder="e.g. 5000000"
            data-testid="target-default-input"
            className="max-w-sm font-mono" />
          <div className="text-xs text-muted-foreground">{data.default_updated_at ? `Last updated ${fmtDateTime(data.default_updated_at)}` : "Never saved"}</div>
        </div>
      </div>
      <div className="bg-card border rounded-lg">
        <div className="px-5 py-3 border-b flex items-center justify-between">
          <div>
            <div className="font-semibold text-sm">Monthly overrides — FY {data.financial_year}</div>
            <div className="text-xs text-muted-foreground">Leave blank to use the FY default. Overrides win over the default.</div>
          </div>
          {editable && (
            <Button disabled={!changedCount || saving} onClick={save} data-testid="monthly-targets-save-button">
              <Save className="h-4 w-4 mr-1.5" />{saving ? "Saving…" : `Save${changedCount ? ` (${changedCount})` : ""}`}
            </Button>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-0 divide-y md:divide-y-0 md:divide-x">
          {data.months.map((m) => {
            const effective = edits[m.month] !== undefined ? parseFloat(edits[m.month] || "0") : m.target_value;
            return (
              <div key={m.month} className="p-4" data-testid={`target-row-${m.month}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs text-muted-foreground uppercase tracking-wide">{m.label}</div>
                    <div className="text-sm font-medium">{m.has_override ? "Override" : "Using FY default"}</div>
                  </div>
                  <div className="text-sm tabular-nums font-semibold text-slate-700">{fmtINRShort(effective)}</div>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Input inputMode="decimal" type="number" min="0" step="1000"
                    disabled={!editable}
                    placeholder={`Default: ${data.default_target || 0}`}
                    value={draftFor(m)}
                    onChange={(e) => setEdits({ ...edits, [m.month]: e.target.value })}
                    data-testid={`target-input-${m.month}`}
                    className="font-mono text-sm" />
                  {m.has_override && editable && (
                    <Button size="sm" variant="outline" onClick={() => removeOverride(m.month)} data-testid={`target-clear-${m.month}`} title="Remove override; FY default will apply">Reset</Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function WeeklyDigest() {
  const { can } = useAuth();
  const editable = can("settings.edit");
  const [data, setData] = useState(null);
  const [boardStatus, setBoardStatus] = useState(null);
  const [sending, setSending] = useState(false);
  const [sendingBoard, setSendingBoard] = useState(false);
  const load = useCallback(async () => {
    try { const r = await api.get("/digest/preview"); setData(r.data); } catch (e) { toast.error(errText(e)); }
    try { const r2 = await api.get("/board-pack/status"); setBoardStatus(r2.data); } catch (e) { setBoardStatus({ email_available: false }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Loading />;
  const sendNow = async () => {
    setSending(true);
    try {
      await api.post("/digest/send-now");
      toast.success(`Digest queued to ${data.recipient_count} recipient(s)`);
      setTimeout(load, 1500);
    } catch (e) { toast.error(errText(e)); }
    setSending(false);
  };
  const sendBoardNow = async () => {
    setSendingBoard(true);
    try {
      await api.post("/board-pack/send-now");
      toast.success("Monthly board pack queued to management");
      setTimeout(load, 1500);
    } catch (e) { toast.error(errText(e)); }
    setSendingBoard(false);
  };
  return (
    <div className="space-y-4" data-testid="weekly-digest-tab">
      <div className="bg-card border rounded-lg p-5">
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-semibold text-base"><Mail className="h-4 w-4 text-primary" />Weekly management digest</div>
            <div className="text-xs text-muted-foreground mt-1">Delivered automatically every <b>Monday 09:00 IST</b> to management and department heads. Each recipient sees only the sections that matter to their team.</div>
          </div>
          <div className="flex items-center gap-3">
            <Badge variant={data.email_available ? "default" : "secondary"} className={data.email_available ? "bg-emerald-600 hover:bg-emerald-600" : ""} data-testid="digest-email-status">
              {data.email_available ? <><CheckCircle2 className="h-3 w-3 mr-1" />Email active</> : <><ShieldAlert className="h-3 w-3 mr-1" />Email not configured</>}
            </Badge>
            <Button variant="outline" size="sm" onClick={load} data-testid="digest-refresh-button"><RefreshCcw className="h-4 w-4 mr-1.5" />Refresh</Button>
            {editable && (
              <Button disabled={sending || !data.email_available} onClick={sendNow} data-testid="digest-send-now-button">
                <Send className="h-4 w-4 mr-1.5" />{sending ? "Queuing…" : "Send digest now"}
              </Button>
            )}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
          <KV label="Last run" value={data.last_run || "Never"} />
          <KV label="Recipients" value={`${data.recipient_count} user(s)`} />
          <KV label="From name" value={data.email_available ? "Emergent Managed Email" : "—"} />
          <KV label="Schedule" value="Monday 09:00 IST" />
        </div>
      </div>
      {boardStatus && (
        <div className="bg-card border rounded-lg p-5" data-testid="board-pack-panel">
          <div className="flex items-start justify-between flex-wrap gap-4">
            <div>
              <div className="flex items-center gap-2 font-semibold text-base"><FileSpreadsheetIcon className="h-4 w-4 text-primary" />Monthly CRM board pack</div>
              <div className="text-xs text-muted-foreground mt-1">The full CRM pipeline & forecast PDF is auto-emailed to management on the <b>first working day</b> of every month.</div>
            </div>
            {editable && (
              <Button disabled={sendingBoard || !boardStatus.email_available} variant="outline" onClick={sendBoardNow} data-testid="board-pack-send-now-button">
                <Send className="h-4 w-4 mr-1.5" />{sendingBoard ? "Queuing…" : "Send board pack now"}
              </Button>
            )}
          </div>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <KV label="Next scheduled" value={boardStatus.next_scheduled || "—"} />
            <KV label="Last sent" value={boardStatus.last_sent || "Never"} />
            <KV label="Schedule" value={boardStatus.schedule} />
          </div>
        </div>
      )}
      <div className="bg-card border rounded-lg">
        <div className="px-5 py-3 border-b flex items-center justify-between">
          <div className="font-semibold text-sm">Recipients ({data.recipient_count})</div>
          <div className="text-[11px] text-muted-foreground">Management receives all sections. Department heads receive only their team's sections.</div>
        </div>
        {data.recipients.length === 0 ? (
          <EmptyState icon={Mail} title="No eligible recipients" text="Add management or Head-level users with an email address to receive the digest." />
        ) : (
          <div className="divide-y">
            {data.recipients.map((r, i) => (
              <div key={i} className="flex items-center justify-between gap-4 px-5 py-2.5" data-testid={`digest-recipient-${i}`}>
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{r.name} <span className="text-xs text-muted-foreground">• {r.dept_name || r.dept}</span></div>
                  <div className="text-[11px] text-muted-foreground font-mono">{r.email}</div>
                </div>
                <div className="flex flex-wrap gap-1 justify-end">
                  {r.sections.map((s) => <Badge key={s} variant="secondary" className="text-[10px] uppercase tracking-wide">{s.replace(/_/g, " ")}</Badge>)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="bg-card border rounded-lg">
        <div className="px-5 py-3 border-b flex items-center justify-between">
          <div className="font-semibold text-sm flex items-center gap-2"><Eye className="h-4 w-4 text-primary" />Preview — as you would receive it</div>
          <div className="text-[11px] text-muted-foreground">Rendered from this week's live data</div>
        </div>
        <div className="p-4">
          <iframe title="Weekly digest preview" srcDoc={data.preview_html} className="w-full h-[560px] rounded border bg-slate-50" data-testid="digest-preview-frame" />
        </div>
      </div>
    </div>
  );
}

function SystemInfo() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get("/system/info").then((r) => setD(r.data)).catch((e) => toast.error(errText(e))); }, []);
  if (!d) return <Loading />;
  // Backend returns flat top-level keys (app_version, python, os, storage_root,
  // active_sessions). Compose the "Application" block from those so the panel
  // renders even when the API payload shape is flat.
  const appRows = [
    ["app_version", d.app_version ? `v${d.app_version}${d.release_date ? ` (${d.release_date})` : ""}` : "-"],
    ["release_date", d.release_date || d.build_date || "-"],
    ["runtime", d.node_version || d.python],
    ["os", d.os],
    ["storage_root", d.storage_root],
    ["active_sessions", d.active_sessions],
    ["sql_server_ready", d.sql_server_ready ? "Yes" : "No"],
  ];
  const tableCounts = d.table_counts || {};
  return (
    <div className="bg-card border rounded-lg p-5 space-y-4 text-sm" data-testid="system-info-panel">
      <div className="grid md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 font-semibold"><Database className="h-4 w-4 text-primary" />Database</div>
          <div className="grid grid-cols-2 gap-4"><KV label="Current engine" value={d.database_engine} testId="system-db-engine" /><KV label="Connection" value={d.database_url} mono /></div>
          <div className="text-xs text-muted-foreground">Table counts</div>
          <div className="grid grid-cols-3 gap-2">{Object.entries(tableCounts).map(([k, v]) => <div key={k} className="border rounded-md px-2.5 py-2"><div className="text-[10px] font-mono text-muted-foreground truncate">{k}</div><div className="text-lg font-semibold tabular">{v}</div></div>)}</div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-2 font-semibold"><Server className="h-4 w-4 text-primary" />Application</div>
          <div className="grid grid-cols-2 gap-4">{appRows.map(([k, v]) => <KV key={k} label={titleCase(k)} value={String(v ?? "-")} />)}</div>
        </div>
      </div>
      <div className="flex items-center gap-2 text-emerald-700 text-sm"><CheckCircle2 className="h-4 w-4" />System configuration persisted and MSSQL-ready.</div>
    </div>
  );
}

function WorkflowAutomation() {
  const { can } = useAuth();
  const editable = can("settings.edit");
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await api.get("/workflow/config");
      setCfg(r.data);
    } catch (e) { toast.error(errText(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!cfg) return <Loading />;

  const toggle = (key) => setCfg((prev) => ({ ...prev, [key]: !prev[key] }));
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put("/workflow/config", {
        ...cfg,
        purchase_stages: typeof cfg.purchase_stages === "string"
          ? cfg.purchase_stages.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean)
          : cfg.purchase_stages,
        invoice_stages: typeof cfg.invoice_stages === "string"
          ? cfg.invoice_stages.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean)
          : cfg.invoice_stages,
      });
      setCfg(r.data);
      toast.success("Workflow rules saved");
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const toggles = [
    ["trading_auto_create_pr", "Auto-raise Purchase Requisition on Stock Shortage", "Allows Store to generate shortage PR automatically for net uncovered qty."],
    ["trading_allow_partial_dispatch", "Allow Partial Dispatches", "Permit line-level partial deliveries until 100% of Trading Order qty is dispatched."],
    ["trading_allow_partial_invoicing", "Allow Partial Invoicing", "Permit Accounts to issue partial invoices ahead of complete material receipt."],
    ["trading_require_invoice_before_dispatch", "Require Approved Invoice Before Dispatch", "Trading Orders must have an Approved/Generated Accounts invoice before Dispatch."],
    ["trading_block_dispatch_unpaid_credit", "Block Even Credit Orders Until Fully Paid", "Keep unchecked to follow standard rule: Credit orders dispatch on Invoice approval; Advance orders always wait for payment."],
    ["amc_auto_create_contract", "Auto-create AMC Contract on Order Confirmation", "Automatically create an active AMC contract in Service when an AMC Order is approved."],
    ["amc_auto_generate_schedule", "Auto-generate AMC PM Schedule & Billing Milestones", "Pre-populate planned PM visits and periodic Accounts billing milestones from frequency & dates."],
    ["amc_allow_periodic_billing", "Allow Independent AMC Periodic Billing", "Accounts can issue periodic AMC invoices without waiting for service visits to complete."],
  ];

  return (
    <div className="space-y-4 max-w-4xl" data-testid="workflow-config-panel">
      <div className="bg-card border rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-base">Trading &amp; AMC Workflow Rules</h3>
            <p className="text-xs text-muted-foreground">Configure routing gates, stock reservation/shortage rules, dispatch gates, and AMC automation.</p>
          </div>
          {editable && (
            <Button onClick={save} disabled={busy} data-testid="workflow-config-save">
              <Save className="h-4 w-4 mr-1.5" />{busy ? "Saving…" : "Save workflow rules"}
            </Button>
          )}
        </div>
        <div className="divide-y border rounded-md">
          {toggles.map(([key, title, desc]) => (
            <label key={key} className="flex items-start gap-3 px-4 py-3 cursor-pointer hover:bg-slate-50/70">
              <input
                type="checkbox"
                className="mt-1"
                disabled={!editable}
                checked={Boolean(cfg[key])}
                onChange={() => toggle(key)}
                data-testid={`wf-cfg-${key}`}
              />
              <div>
                <div className="text-sm font-medium">{title}</div>
                <div className="text-xs text-muted-foreground">{desc}</div>
              </div>
            </label>
          ))}
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-card border rounded-lg p-4 space-y-2">
          <div className="text-sm font-semibold">Purchase Stages (one per line)</div>
          <Textarea
            rows={9}
            disabled={!editable}
            className="font-mono text-xs"
            value={Array.isArray(cfg.purchase_stages) ? cfg.purchase_stages.join("\n") : (cfg.purchase_stages || "")}
            onChange={(e) => setCfg({ ...cfg, purchase_stages: e.target.value })}
            data-testid="wf-cfg-purchase-stages"
          />
        </div>
        <div className="bg-card border rounded-lg p-4 space-y-2">
          <div className="text-sm font-semibold">Invoice Lifecycle Stages (one per line)</div>
          <Textarea
            rows={9}
            disabled={!editable}
            className="font-mono text-xs"
            value={Array.isArray(cfg.invoice_stages) ? cfg.invoice_stages.join("\n") : (cfg.invoice_stages || "")}
            onChange={(e) => setCfg({ ...cfg, invoice_stages: e.target.value })}
            data-testid="wf-cfg-invoice-stages"
          />
        </div>
      </div>
    </div>
  );
}

export default function SystemConfig() {
  const [sp, setSp] = useSearchParams();
  const initialTab = sp.get("tab") || "general";
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    const qTab = sp.get("tab");
    if (qTab && qTab !== tab) setTab(qTab);
  }, [sp, tab]);
  const selectTab = (k) => {
    setTab(k);
    const n = new URLSearchParams(sp);
    if (k === "general") n.delete("tab");
    else n.set("tab", k);
    setSp(n, { replace: true });
  };
  const tabs = [
    ["general", "General & security"],
    ["segments", "Business Segments"],
    ["workflow", "Workflow automation"],
    ["branding", "Branding"],
    ["targets", "Monthly targets"],
    ["email", "Microsoft 365 & Email"],
    ["digest", "Weekly digest"],
    ["categories", "Document category access"],
    ["fg", "FG numbering"],
    ["recycle", "Recycle Bin"],
    ["system", "System information"],
    ["danger", "Danger zone"],
  ];
  return (
    <div data-testid="system-config-page">
      <PageHeader eyebrow="Administration" title="System Configuration" subtitle="Company settings, Microsoft 365 email integration, centralized business segments, workflow rules, security policy, and category access." />
      <div className="flex gap-1 mb-4 border-b overflow-x-auto">
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => selectTab(k)} data-testid={`config-tab-${k}`} className={cn("px-4 py-2 text-sm -mb-px border-b-2 whitespace-nowrap", tab === k ? "border-primary text-primary font-semibold" : "border-transparent text-slate-600 hover:text-slate-900", k === "danger" && tab === k && "border-red-600 text-red-700")}>{l}</button>
        ))}
      </div>
      {tab === "general" && <General />}
      {tab === "segments" && <BusinessSegmentsManager />}
      {tab === "workflow" && <WorkflowAutomation />}
      {tab === "branding" && <Branding />}
      {tab === "targets" && <MonthlyTargets />}
      {tab === "email" && <EmailConfigPanel />}
      {tab === "digest" && <WeeklyDigest />}
      {tab === "categories" && <CategoryAccess />}
      {tab === "fg" && <FGNumbering />}
      {tab === "recycle" && <RecyclePolicy />}
      {tab === "system" && <SystemInfo />}
      {tab === "danger" && (
        <div className="space-y-6">
          <ClearBusinessDataZone />
          <DangerZone />
        </div>
      )}
    </div>
  );
}

function FGNumbering() {
  const { can } = useAuth();
  const editable = can("settings.edit");
  const [rows, setRows] = React.useState(null);
  const [preview, setPreview] = React.useState(null);
  const [draft, setDraft] = React.useState({ prefix: "FG", pattern: "{PREFIX}-{YYYY}-{SEQ}", digits: 5, reset: "YEARLY" });
  const [overrideItem, setOverrideItem] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const r = await api.get("/fg-numbering");
      setRows(r.data.items || []);
      const g = (r.data.items || []).find((x) => x.is_global);
      if (g) setDraft({ prefix: g.prefix, pattern: g.pattern, digits: g.digits, reset: g.reset });
    } catch (e) { toast.error(errText(e, "Could not load FG numbering")); }
  }, []);
  React.useEffect(() => { load(); }, [load]);

  const refreshPreview = React.useCallback(async (d) => {
    try {
      const r = await api.get("/fg-numbering/preview", { params: d });
      setPreview(r.data);
    } catch { setPreview(null); }
  }, []);
  React.useEffect(() => { refreshPreview(draft); }, [draft, refreshPreview]);

  const saveGlobal = async () => {
    setBusy(true);
    try {
      await api.put("/fg-numbering/global", draft);
      toast.success("Global finished-goods numbering saved");
      load();
    } catch (e) { toast.error(errText(e, "Save failed")); } finally { setBusy(false); }
  };

  const addItemOverride = async () => {
    const iid = Number(overrideItem);
    if (!iid) { toast.error("Enter an inventory item id"); return; }
    try {
      await api.put(`/fg-numbering/item/${iid}`, draft);
      toast.success(`Per-item override saved for item #${iid}`);
      setOverrideItem("");
      load();
    } catch (e) { toast.error(errText(e, "Could not save override")); }
  };

  const removeOverride = async (iid) => {
    try {
      await api.delete(`/fg-numbering/item/${iid}`);
      toast.success("Override removed; item will use global default");
      load();
    } catch (e) { toast.error(errText(e, "Delete failed")); }
  };

  if (!rows) return <Loading />;
  const globalRow = rows.find((x) => x.is_global) || null;
  const overrides = rows.filter((x) => !x.is_global);

  return (
    <div className="space-y-4" data-testid="fg-numbering-panel">
      <div className="bg-card border rounded-lg p-5">
        <h3 className="font-semibold mb-1">Finished-goods auto-numbering</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Every manufactured finished product receives an automatically generated unique serial number at the moment a panel is marked finished.
          The counter is drawn with a concurrency-safe increment, so parallel finishes never collide. Operators can never edit the finished serial.
        </p>
        <div className="grid sm:grid-cols-4 gap-3 max-w-3xl">
          <Field label="Prefix">
            <Input value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value })} disabled={!editable} data-testid="fg-prefix" />
          </Field>
          <Field label="Pattern">
            <Input value={draft.pattern} onChange={(e) => setDraft({ ...draft, pattern: e.target.value })} disabled={!editable} data-testid="fg-pattern" />
          </Field>
          <Field label="Sequence digits">
            <Input type="number" min={1} max={10} value={draft.digits} onChange={(e) => setDraft({ ...draft, digits: Number(e.target.value) })} disabled={!editable} data-testid="fg-digits" />
          </Field>
          <Field label="Reset cadence">
            <select value={draft.reset} onChange={(e) => setDraft({ ...draft, reset: e.target.value })} disabled={!editable} data-testid="fg-reset" className="w-full h-9 border rounded px-2 text-sm bg-white">
              <option value="YEARLY">Yearly</option>
              <option value="MONTHLY">Monthly</option>
              <option value="NEVER">Never (run forever)</option>
            </select>
          </Field>
        </div>
        <div className="mt-3 text-xs text-muted-foreground">
          Tokens: <code>{"{PREFIX}"}</code>, <code>{"{YYYY}"}</code>, <code>{"{YY}"}</code>, <code>{"{MM}"}</code>, <code>{"{SEQ}"}</code>
        </div>
        {preview && (
          <div className="mt-3 flex items-center gap-4 rounded border bg-slate-50 px-4 py-2" data-testid="fg-preview">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Next serial preview</div>
              <div className="font-mono text-sm text-primary">{preview.preview}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">If counter reached 1234</div>
              <div className="font-mono text-sm">{preview.example_next}</div>
            </div>
          </div>
        )}
        {editable && (
          <div className="mt-4 flex justify-end">
            <Button onClick={saveGlobal} disabled={busy} data-testid="fg-save-global"><Save className="h-4 w-4 mr-1.5" />Save global default</Button>
          </div>
        )}
        {globalRow && (
          <div className="mt-2 text-[11px] text-muted-foreground">
            Currently in force: <span className="font-mono">{globalRow.preview}</span> · resets {String(globalRow.reset).toLowerCase()} · last updated {fmtDateTime(globalRow.updated_at)}
          </div>
        )}
      </div>

      <div className="bg-card border rounded-lg p-5">
        <h3 className="font-semibold mb-1">Per-product overrides</h3>
        <p className="text-sm text-muted-foreground mb-3">
          Give a specific finished product its own numbering pattern. Products without an override follow the global default above.
        </p>
        {editable && (
          <div className="flex items-end gap-2 mb-3">
            <Field label="Inventory item id to override with the pattern above">
              <Input value={overrideItem} onChange={(e) => setOverrideItem(e.target.value)} placeholder="e.g. 42" className="w-40" data-testid="fg-override-item" />
            </Field>
            <Button variant="outline" onClick={addItemOverride} data-testid="fg-add-override"><Save className="h-4 w-4 mr-1.5" />Save override</Button>
          </div>
        )}
        {overrides.length === 0 ? (
          <div className="text-sm text-muted-foreground">No per-product overrides. Every product uses the global default.</div>
        ) : (
          <div className="border rounded bg-white overflow-hidden">
            <table className="w-full text-sm" data-testid="fg-overrides-table">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr><th className="text-left p-2">Item</th><th className="text-left p-2">Pattern</th><th className="text-left p-2">Preview</th><th className="text-left p-2">Reset</th><th></th></tr>
              </thead>
              <tbody>
                {overrides.map((o) => (
                  <tr key={o.id} className="border-t" data-testid={`fg-override-row-${o.item_id}`}>
                    <td className="p-2"><div className="font-medium">#{o.item_id} {o.item_code}</div><div className="text-xs text-muted-foreground">{o.item_name}</div></td>
                    <td className="p-2 font-mono text-xs">{o.pattern}</td>
                    <td className="p-2 font-mono text-xs text-primary">{o.preview}</td>
                    <td className="p-2 text-xs">{String(o.reset).toLowerCase()}</td>
                    <td className="p-2 text-right">
                      {editable && (
                        <Button size="sm" variant="ghost" className="h-7 text-red-700 hover:bg-red-50" onClick={() => removeOverride(o.item_id)} data-testid={`fg-remove-override-${o.item_id}`}>Remove</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function RecyclePolicy() {
  const [p, setP] = React.useState(null);
  const [days, setDays] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(async () => {
    try {
      const r = await api.get("/recycle/auto-purge/policy");
      setP(r.data);
      setDays(r.data.days);
    } catch (e) { toast.error(errText(e, "Could not load policy")); }
  }, []);
  React.useEffect(() => { load(); }, [load]);
  const save = async () => {
    setBusy(true);
    try {
      await api.put("/recycle/auto-purge/policy", { days: Math.max(0, Number(days || 0)) });
      toast.success("Recycle Bin policy saved");
      load();
    } catch (e) { toast.error(errText(e, "Save failed")); } finally { setBusy(false); }
  };
  if (!p) return <Loading />;
  return (
    <div className="bg-card border rounded-lg p-5 max-w-2xl" data-testid="recycle-policy-panel">
      <h3 className="font-semibold mb-1">Auto-purge policy</h3>
      <p className="text-sm text-muted-foreground mb-4">
        After the window below, rows sitting in the Recycle Bin are permanently removed by the daily housekeeping job (runs every morning at 7:00 am IST).
        Set to <b>0</b> to disable and keep every deleted record until an Admin purges it by hand.
      </p>
      <div className="flex items-end gap-3">
        <div>
          <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground block mb-1">Auto-purge after</label>
          <div className="flex items-center gap-2">
            <Input type="number" min={0} max={3650} value={days}
              onChange={(e) => setDays(e.target.value)}
              className="w-28 tabular-nums" data-testid="recycle-policy-days" />
            <span className="text-sm text-slate-700">days</span>
          </div>
        </div>
        <Button onClick={save} disabled={busy} data-testid="recycle-policy-save">
          <Save className="h-4 w-4 mr-1.5" />{busy ? "Saving\u2026" : "Save policy"}
        </Button>
      </div>
      <div className="mt-3 text-sm">
        Current state:{" "}
        {p.enabled ? (
          <span className="text-emerald-700 font-medium">Enabled \u2014 rows older than {p.days} days will be auto-purged.</span>
        ) : (
          <span className="text-slate-700 font-medium">Disabled \u2014 rows never auto-purge.</span>
        )}
      </div>
    </div>
  );
}

function Branding() {
  const [preview, setPreview] = React.useState(0); // cache-bust key
  const [busy, setBusy] = React.useState(false);
  const inputRef = React.useRef(null);
  const upload = async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    setBusy(true);
    try {
      await api.post("/branding/logo", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Letterhead uploaded. Every new PDF will carry your branding.");
      setPreview(Date.now());
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
    ev.target.value = "";
  };
  const remove = async () => {
    if (!window.confirm("Remove the current letterhead? PDFs will fall back to the default teal header.")) return;
    try {
      await api.delete("/branding/logo");
      toast.success("Letterhead removed");
      setPreview(Date.now());
    } catch (e) { toast.error(errText(e)); }
  };
  const base = BACKEND_BASE;
  return (
    <div className="max-w-4xl bg-card border rounded-lg p-5 space-y-4" data-testid="branding-panel">
      <div>
        <h2 className="text-base font-semibold">Company letterhead</h2>
        <p className="text-sm text-muted-foreground mt-1">Upload your letterhead as a <b>PNG or JPEG image</b> or as a <b>Word (.docx)</b> file that contains the logo. It will appear on every quote, PO, service report, welcome pack and salary slip.</p>
      </div>
      <div className="flex items-center gap-4">
        <div className="w-48 h-24 rounded-md border bg-white flex items-center justify-center overflow-hidden">
          <img src={`${base}/api/branding/logo?v=${preview}`} alt="logo preview"
               className="max-h-full max-w-full object-contain" data-testid="branding-preview"
               onError={(e) => { e.target.style.display = "none"; }} />
          {!preview && <span className="text-xs text-muted-foreground">No letterhead uploaded</span>}
        </div>
        <div className="flex flex-col gap-2">
          <input ref={inputRef} type="file" onChange={upload} accept=".png,.jpg,.jpeg,.docx,image/png,image/jpeg" className="hidden" data-testid="branding-file-input" />
          <Button onClick={() => inputRef.current?.click()} disabled={busy} data-testid="branding-upload-btn">{busy ? "Uploading\u2026" : "Upload letterhead"}</Button>
          <Button variant="outline" onClick={remove} data-testid="branding-remove-btn">Remove</Button>
        </div>
      </div>
      <div className="text-[11px] text-muted-foreground">Max 4 MB. For .docx we automatically pull out the largest embedded image as the logo.</div>
      <BrandingPreview refreshKey={preview} />
    </div>
  );
}

function BrandingPreview({ refreshKey }) {
  const [kind, setKind] = React.useState("quotation");
  const [url, setUrl] = React.useState(null);
  const [err, setErr] = React.useState(null);
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    let alive = true, made = null;
    setUrl(null); setErr(null);
    api.get(`/branding/preview/${kind}/image`, { responseType: "blob" })
      .then((r) => { if (!alive) return; made = URL.createObjectURL(r.data); setUrl(made); })
      .catch(() => alive && setErr("Could not build the sample PDF. Please try again."));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [kind, refreshKey, retry]);
  const openPdf = async () => {
    const w = window.open("", "_blank");
    try {
      const r = await api.get(`/branding/preview/${kind}`, { responseType: "blob" });
      const u = URL.createObjectURL(r.data);
      if (w) w.location.href = u; else window.location.href = u;
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    } catch (e) { if (w) w.close(); toast.error("Could not open the sample PDF"); }
  };
  return (
    <div className="border-t pt-4 space-y-3" data-testid="branding-preview-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Preview</h3>
          <p className="text-xs text-muted-foreground">Sample data only, nothing is saved. Updates when you upload or remove a letterhead.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={kind === "quotation" ? "default" : "outline"} onClick={() => setKind("quotation")}
                  aria-pressed={kind === "quotation"} data-testid="branding-preview-quotation-btn">Sample quote</Button>
          <Button size="sm" variant={kind === "payslip" ? "default" : "outline"} onClick={() => setKind("payslip")}
                  aria-pressed={kind === "payslip"} data-testid="branding-preview-payslip-btn">Sample payslip</Button>
          <Button size="sm" variant="ghost" onClick={openPdf} data-testid="branding-preview-open-pdf-btn">Open full PDF</Button>
        </div>
      </div>
      <div className="max-h-[640px] min-h-[240px] rounded-md border bg-muted/30 overflow-auto flex items-start justify-center p-3">
        {err ? (
          <div className="text-sm text-muted-foreground text-center space-y-2 self-center" data-testid="branding-preview-error">
            <p>{err}</p>
            <Button size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)} data-testid="branding-preview-retry-btn">Retry</Button>
          </div>
        ) : url ? (
          <img src={url} alt={`Sample ${kind === "quotation" ? "quotation" : "payslip"} with current letterhead`}
               className="w-full max-w-[640px] h-auto bg-white shadow-sm border" data-testid="branding-preview-frame" />
        ) : (
          <span className="text-sm text-muted-foreground self-center" data-testid="branding-preview-loading">Building sample…</span>
        )}
      </div>
    </div>
  );
}

function DangerZone() {
  const [confirm, setConfirm] = React.useState("");
  const [otp, setOtp] = React.useState("");
  const [alsoFiles, setAlsoFiles] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [otpBusy, setOtpBusy] = React.useState(false);
  const [otpSentAt, setOtpSentAt] = React.useState(null);
  const [secondsLeft, setSecondsLeft] = React.useState(0);

  React.useEffect(() => {
    if (!otpSentAt) return;
    const tick = () => {
      const elapsed = Math.floor((Date.now() - otpSentAt) / 1000);
      setSecondsLeft(Math.max(0, 300 - elapsed));
    };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [otpSentAt]);

  const sendOtp = async () => {
    setOtpBusy(true);
    try {
      const r = await api.post("/admin/factory-reset/request-otp");
      toast.success(r.data.message || "OTP sent to your notifications");
      setOtpSentAt(Date.now());
      setOtp("");
    } catch (e) { toast.error(errText(e)); }
    setOtpBusy(false);
  };

  const run = async () => {
    if (confirm !== "WIPE AND RESEED") { toast.error("Type the exact phrase to confirm"); return; }
    if (!/^\d{6}$/.test(otp)) { toast.error("Enter the 6-digit OTP from your notifications"); return; }
    if (!window.confirm("This will delete EVERY record and reseed with fresh demo data. Continue?")) return;
    setBusy(true);
    try {
      const r = await api.post("/admin/factory-reset", { confirm_phrase: confirm, otp: otp.trim(), also_wipe_storage: alsoFiles });
      toast.success(r.data.message || "Factory reset complete");
      setConfirm("");
      setOtp("");
      // Force re-login because sessions are now invalid
      setTimeout(() => { localStorage.clear(); window.location.href = "/login"; }, 1200);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const otpValid = otpSentAt && secondsLeft > 0;
  const phraseOk = confirm === "WIPE AND RESEED";
  const otpOk = /^\d{6}$/.test(otp);

  return (
    <div className="max-w-2xl bg-red-50 border-2 border-red-200 rounded-lg p-5" data-testid="danger-zone">
      <h2 className="text-base font-semibold text-red-900 flex items-center gap-2"><AlertTriangle className="h-5 w-5" />Factory reset</h2>
      <p className="text-sm text-red-900/90 mt-2">This <b>deletes every record</b> across every module &mdash; customers, orders, quotations, drawings, service tickets, invoices, notifications, audit logs &mdash; and reseeds the database with the demo dataset that ships with a fresh install. Default <code>admin / Ability@2026</code> login is restored.</p>

      <div className="mt-4 space-y-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={alsoFiles} onChange={(e) => setAlsoFiles(e.target.checked)} data-testid="reset-files" />Also wipe uploaded files under storage root (<code>E:\ABILITY_ERP_DATA</code>). Keeps the <code>backups</code> folder intact.</label>

        <div className="rounded-md border border-red-300 bg-white p-3">
          <div className="text-xs font-semibold text-red-900 mb-2">Step 1 &mdash; Request a 6-digit OTP</div>
          <div className="flex items-center gap-2">
            <Button onClick={sendOtp} disabled={otpBusy} data-testid="reset-otp-request" className="bg-red-700 hover:bg-red-800 text-white">
              {otpBusy ? "Sending\u2026" : (otpSentAt ? "Resend OTP" : "Send OTP to my inbox")}
            </Button>
            {otpSentAt && (
              <span className="text-xs text-red-900/80" data-testid="reset-otp-timer">
                {otpValid ? `Code valid for ${Math.floor(secondsLeft/60)}:${String(secondsLeft%60).padStart(2,"0")}` : "Code expired - request a new one"}
              </span>
            )}
          </div>
          <p className="text-[11px] text-red-900/70 mt-2">The OTP is delivered to the notification bell. Copy it from there into the field below.</p>
        </div>

        <div className="rounded-md border border-red-300 bg-white p-3">
          <div className="text-xs font-semibold text-red-900 mb-2">Step 2 &mdash; Enter the OTP</div>
          <Input
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="123456"
            inputMode="numeric"
            maxLength={6}
            disabled={!otpValid}
            data-testid="reset-otp-input"
            className="font-mono tracking-widest text-center text-lg"
          />
        </div>

        <div className="rounded-md border border-red-300 bg-white p-3">
          <div className="text-xs font-semibold text-red-900 mb-2">Step 3 &mdash; Type the confirmation phrase</div>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="WIPE AND RESEED" data-testid="reset-phrase" />
        </div>

        <Button
          variant="destructive"
          onClick={run}
          disabled={busy || !phraseOk || !otpOk || !otpValid}
          data-testid="reset-run"
          className="bg-red-700 hover:bg-red-800 text-white w-full"
        >
          {busy ? "Resetting\u2026" : "Wipe & reseed everything"}
        </Button>
      </div>

      <p className="text-[11px] text-red-900/70 mt-3">Every OTP request, failed attempt, and successful wipe is written to the audit log before the operation begins.</p>
    </div>
  );
}

function ClearBusinessDataZone() {
  const [confirm, setConfirm] = React.useState("");
  const [otp, setOtp] = React.useState("");
  const [onlyKeepMe, setOnlyKeepMe] = React.useState(true);
  const [wipeFiles, setWipeFiles] = React.useState(true);
  const [keepAudit, setKeepAudit] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [otpBusy, setOtpBusy] = React.useState(false);
  const [otpSentAt, setOtpSentAt] = React.useState(null);
  const [secondsLeft, setSecondsLeft] = React.useState(0);
  const [result, setResult] = React.useState(null);

  React.useEffect(() => {
    if (!otpSentAt) return;
    const tick = () => {
      const elapsed = Math.floor((Date.now() - otpSentAt) / 1000);
      setSecondsLeft(Math.max(0, 300 - elapsed));
    };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [otpSentAt]);

  const sendOtp = async () => {
    setOtpBusy(true);
    try {
      const r = await api.post("/admin/factory-reset/request-otp");
      toast.success(r.data.message || "OTP sent to your notifications");
      setOtpSentAt(Date.now());
      setOtp("");
    } catch (e) { toast.error(errText(e)); }
    setOtpBusy(false);
  };

  const run = async () => {
    if (confirm !== "CLEAR BUSINESS DATA") { toast.error("Type the exact phrase to confirm"); return; }
    if (!/^\d{6}$/.test(otp)) { toast.error("Enter the 6-digit OTP from your notifications"); return; }
    if (!window.confirm("This will delete ALL operational data (inventory, stores, sales, purchase, production, accounts, HR, challans, proforma, recycle bin, notifications). System configuration and your login are preserved. Continue?")) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await api.post("/admin/clear-business-data", {
        confirm_phrase: confirm,
        otp: otp.trim(),
        keep_audit: keepAudit,
        only_keep_me_active: onlyKeepMe,
        wipe_files: wipeFiles,
      });
      toast.success(`Business data cleared - ${r.data.rows_deleted ?? 0} rows removed`);
      setResult(r.data);
      setConfirm("");
      setOtp("");
      setOtpSentAt(null);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const otpValid = otpSentAt && secondsLeft > 0;
  const phraseOk = confirm === "CLEAR BUSINESS DATA";
  const otpOk = /^\d{6}$/.test(otp);

  return (
    <div className="max-w-2xl bg-amber-50 border-2 border-amber-300 rounded-lg p-5" data-testid="clear-business-zone">
      <h2 className="text-base font-semibold text-amber-900 flex items-center gap-2"><AlertTriangle className="h-5 w-5" />Clear business data</h2>
      <p className="text-sm text-amber-900/90 mt-2">Removes <b>all operational records</b> &mdash; customers, vendors, items, inventory &amp; stores, sales, purchase, production, challans, proforma, accounts, HR, notifications and the recycle bin &mdash; and resets document counters. <b>System configuration</b> (roles, permissions, departments, numbering, FY, FG numbering) and user logins are preserved. A pre-clear database backup is saved under <code>backups/</code>.</p>

      <div className="mt-4 space-y-4">
        <div className="rounded-md border border-amber-300 bg-white p-3 space-y-2">
          <div className="text-xs font-semibold text-amber-900 mb-1">Options</div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyKeepMe} onChange={(e) => setOnlyKeepMe(e.target.checked)} data-testid="clear-only-me" />
            Deactivate every user except me (I stay signed in)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={wipeFiles} onChange={(e) => setWipeFiles(e.target.checked)} data-testid="clear-wipe-files" />
            Wipe uploaded files under storage root (<code>backups</code>, <code>logs</code>, <code>15_BACKUP_STAGING</code> kept)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={keepAudit} onChange={(e) => setKeepAudit(e.target.checked)} data-testid="clear-keep-audit" />
            Keep audit log and login history (unchecked = wipe them too; a fresh audit entry for this clear is always written)
          </label>
        </div>

        <div className="rounded-md border border-amber-300 bg-white p-3">
          <div className="text-xs font-semibold text-amber-900 mb-2">Step 1 &mdash; Request a 6-digit OTP</div>
          <div className="flex items-center gap-2">
            <Button onClick={sendOtp} disabled={otpBusy} data-testid="clear-otp-request" className="bg-amber-700 hover:bg-amber-800 text-white">
              {otpBusy ? "Sending\u2026" : (otpSentAt ? "Resend OTP" : "Send OTP to my inbox")}
            </Button>
            {otpSentAt && (
              <span className="text-xs text-amber-900/80" data-testid="clear-otp-timer">
                {otpValid ? `Code valid for ${Math.floor(secondsLeft/60)}:${String(secondsLeft%60).padStart(2,"0")}` : "Code expired - request a new one"}
              </span>
            )}
          </div>
          <p className="text-[11px] text-amber-900/70 mt-2">OTP arrives in the notification bell at the top right.</p>
        </div>

        <div className="rounded-md border border-amber-300 bg-white p-3">
          <div className="text-xs font-semibold text-amber-900 mb-2">Step 2 &mdash; Enter the OTP</div>
          <Input
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="123456"
            inputMode="numeric"
            maxLength={6}
            disabled={!otpValid}
            data-testid="clear-otp-input"
            className="font-mono tracking-widest text-center text-lg"
          />
        </div>

        <div className="rounded-md border border-amber-300 bg-white p-3">
          <div className="text-xs font-semibold text-amber-900 mb-2">Step 3 &mdash; Type the confirmation phrase</div>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="CLEAR BUSINESS DATA" data-testid="clear-phrase" />
        </div>

        <Button
          onClick={run}
          disabled={busy || !phraseOk || !otpOk || !otpValid}
          data-testid="clear-run"
          className="bg-amber-700 hover:bg-amber-800 text-white w-full"
        >
          {busy ? "Clearing\u2026" : "Clear business data now"}
        </Button>

        {result && (
          <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900" data-testid="clear-result">
            <div className="font-semibold mb-1">Clear complete</div>
            <div>Rows removed: <b>{result.rows_deleted}</b> across <b>{result.tables_cleared}</b> tables</div>
            {result.folders_wiped > 0 && <div>Storage folders wiped: <b>{result.folders_wiped}</b></div>}
            {result.backup_file && <div className="text-xs mt-1 break-all">Backup file: <code>{result.backup_file}</code></div>}
          </div>
        )}
      </div>

      <p className="text-[11px] text-amber-900/70 mt-3">Unlike Factory reset, this preserves system configuration and your login. A fresh audit entry is written after the clear so the action is always traceable.</p>
    </div>
  );
}

