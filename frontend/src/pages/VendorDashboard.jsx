import React, { useCallback, useEffect, useState } from "react";
import { BarChart3, Mail, RefreshCw, Settings, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Field, Loading, PageHeader, StatusBadge } from "@/components/erp/common";

const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function VendorDashboard() {
  const { can } = useAuth();
  const [tab, setTab] = useState("kpis");
  const [data, setData] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [cfg, setCfg] = useState(null);

  const [vendorId, setVendorId] = useState("all");
  const [dept, setDept] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [project, setProject] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [busy, setBusy] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const r = await api.get("/vendor-admin/dashboard", {
        params: {
          vendor_id: vendorId !== "all" ? vendorId : undefined,
          department: dept !== "ALL" ? dept : undefined,
          status: status !== "ALL" ? status : undefined,
          project: project || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
        },
      });
      setData(r.data);
    } catch (e) { toast.error(errText(e)); }
  }, [vendorId, dept, status, project, dateFrom, dateTo]);

  const loadNotificationsAndSettings = useCallback(async () => {
    try {
      const reqs = [api.get("/vendor-admin/email-outbox"), api.get("/vendor-admin/settings")];
      if (can("settings.view")) reqs.push(api.get("/vendor-admin/email-templates"));
      const [outRes, cfgRes, tplRes] = await Promise.all(reqs);
      setOutbox(outRes.data || []);
      setCfg(cfgRes.data);
      if (tplRes) setTemplates(tplRes.data || []);
    } catch { /* ignore if non-settings role */ }
  }, [can]);

  useEffect(() => {
    loadDashboard();
    loadNotificationsAndSettings();
  }, [loadDashboard, loadNotificationsAndSettings]);

  const saveTemplate = async (tpl) => {
    setBusy(true);
    try {
      await api.put(`/vendor-admin/email-templates/${tpl.event_key}`, {
        subject: tpl.subject,
        body: tpl.body,
        enabled: tpl.enabled,
      });
      toast.success(`Template "${tpl.name}" updated`);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const saveSettings = async () => {
    if (!cfg) return;
    setBusy(true);
    try {
      await api.put("/vendor-admin/settings", cfg);
      toast.success("Vendor portal & approval limit settings updated");
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Management & Purchase · Overview" title="Vendor Management & Invoice Dashboard" subtitle="Live onboarding pipeline, invoice approvals, outstanding vendor payables, and configurable email notifications.">
        <Button variant="outline" onClick={() => { loadDashboard(); loadNotificationsAndSettings(); }} data-testid="vd-refresh">
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
        </Button>
      </PageHeader>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "kpis" ? "default" : "outline"} onClick={() => setTab("kpis")} data-testid="vd-tab-kpis">
          <BarChart3 className="h-4 w-4 mr-1.5" />KPI Dashboard
        </Button>
        <Button size="sm" variant={tab === "outbox" ? "default" : "outline"} onClick={() => setTab("outbox")} data-testid="vd-tab-outbox">
          <Mail className="h-4 w-4 mr-1.5" />Notification Outbox ({outbox.length})
        </Button>
        {can("settings.view") && (
          <Button size="sm" variant={tab === "templates" ? "default" : "outline"} onClick={() => setTab("templates")} data-testid="vd-tab-templates">
            <Mail className="h-4 w-4 mr-1.5" />Email Templates ({templates.length})
          </Button>
        )}
        {can("settings.edit") && (
          <Button size="sm" variant={tab === "config" ? "default" : "outline"} onClick={() => setTab("config")} data-testid="vd-tab-config">
            <Settings className="h-4 w-4 mr-1.5" />Approval Limits & Upload Rules
          </Button>
        )}
      </div>

      {/* KPI DASHBOARD */}
      {tab === "kpis" && (
        !data ? <Loading /> : (
          <div className="space-y-5" data-testid="vd-kpis-view">
            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-white border rounded-lg p-3">
              <Select value={vendorId} onValueChange={setVendorId}>
                <SelectTrigger data-testid="vd-filter-vendor"><SelectValue placeholder="All Vendors" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Vendors</SelectItem>
                  {(data.vendors_list || []).map((v) => <SelectItem key={v.id} value={String(v.id)}>{v.vendor_code} · {v.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={dept} onValueChange={setDept}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Departments</SelectItem>
                  <SelectItem value="PUR">Purchase</SelectItem>
                  <SelectItem value="PRJ">Projects</SelectItem>
                  <SelectItem value="ACC">Accounts</SelectItem>
                </SelectContent>
              </Select>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["ALL", "UNDER_PURCHASE_REVIEW", "UNDER_PROJECT_REVIEW", "UNDER_ACCOUNTS_REVIEW", "CLARIFICATION_REQUIRED", "APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID", "PAID", "REJECTED"].map((s) => (
                    <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input placeholder="Filter Project…" value={project} onChange={(e) => setProject(e.target.value)} className="min-w-0" />
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} title="From Date" aria-label="From Date" className="min-w-0" />
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} title="To Date" aria-label="To Date" className="min-w-0" />
            </div>

            {/* 11 Required KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                ["Total Registered Vendors", data.kpis.total_registered_vendors, "text-slate-900"],
                ["Pending Vendor Approvals", data.kpis.pending_vendor_approvals, "text-amber-700"],
                ["Approved Vendors", data.kpis.approved_vendors, "text-emerald-700"],
                ["Rejected Vendors", data.kpis.rejected_vendors, "text-red-700"],
                ["Suspended Vendors", data.kpis.suspended_vendors, "text-zinc-600"],
                ["Total Invoices Received", data.kpis.total_invoices_received, "text-slate-900"],
                ["Invoices Pending Approval", data.kpis.invoices_pending_approval, "text-amber-700"],
                ["Invoices Approved", data.kpis.invoices_approved, "text-teal-700"],
                ["Invoices Rejected", data.kpis.invoices_rejected, "text-red-700"],
                ["Pending Payment Proposals", data.pending_payment_proposals, "text-indigo-700"],
              ].map(([lbl, val, cls]) => (
                <Card key={lbl}>
                  <CardContent className="pt-4">
                    <div className="text-xs text-slate-500">{lbl}</div>
                    <div className={`text-2xl font-bold mt-1 ${cls}`}>{val}</div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="border-amber-200 bg-amber-50/40">
                <CardContent className="pt-4">
                  <div className="text-xs font-medium uppercase tracking-wide text-amber-900">Total Outstanding Vendor Payments</div>
                  <div className="text-2xl font-mono font-bold text-amber-800 mt-1" data-testid="vd-outstanding-amt">{inr(data.kpis.total_outstanding_vendor_payments)}</div>
                </CardContent>
              </Card>
              <Card className="border-emerald-200 bg-emerald-50/40">
                <CardContent className="pt-4">
                  <div className="text-xs font-medium uppercase tracking-wide text-emerald-900">Payments Made This Month</div>
                  <div className="text-2xl font-mono font-bold text-emerald-800 mt-1" data-testid="vd-month-paid-amt">{inr(data.kpis.payments_made_this_month)}</div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Filtered Vendor Invoices</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>ERP Ref</TableHead><TableHead>Vendor</TableHead><TableHead>Invoice #</TableHead><TableHead>Project</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {(data.recent_invoices || []).length === 0 ? (
                      <TableRow><TableCell colSpan={7} className="text-center py-6 text-slate-500">No invoices matching current filters.</TableCell></TableRow>
                    ) : data.recent_invoices.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell className="font-mono text-xs">{i.erp_invoice_ref}</TableCell>
                        <TableCell className="text-xs">{i.vendor_name}</TableCell>
                        <TableCell className="text-xs">{i.invoice_number}</TableCell>
                        <TableCell className="text-xs">{i.project_name || "—"}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{inr(i.total_amount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-emerald-700">{inr(i.paid_amount)}</TableCell>
                        <TableCell><StatusBadge status={i.status} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )
      )}

      {/* EMAIL OUTBOX */}
      {tab === "outbox" && (
        <div className="border rounded-lg bg-white overflow-x-auto" data-testid="vd-outbox-table">
          <Table>
            <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Event</TableHead><TableHead>Recipient</TableHead><TableHead>Subject</TableHead><TableHead>Preview</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {outbox.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-8 text-slate-500">No vendor notifications sent yet.</TableCell></TableRow>
              ) : outbox.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-xs whitespace-nowrap">{String(m.created_at || "").replace("T", " ").slice(0, 16)}</TableCell>
                  <TableCell className="font-mono text-[11px]">{m.event_key}</TableCell>
                  <TableCell className="text-xs">{m.to_email}</TableCell>
                  <TableCell className="text-xs font-medium">{m.subject}</TableCell>
                  <TableCell className="text-xs max-w-md truncate text-slate-600">{m.body}</TableCell>
                  <TableCell><span className="text-[11px] bg-slate-100 px-2 py-0.5 rounded font-semibold">{m.status}</span></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* CONFIGURABLE EMAIL TEMPLATES */}
      {tab === "templates" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="vd-templates-grid">
          {templates.map((tpl, idx) => (
            <Card key={tpl.event_key}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">{tpl.name}</CardTitle>
                    <CardDescription className="font-mono text-[11px]">{tpl.event_key}</CardDescription>
                  </div>
                  <Switch
                    checked={tpl.enabled !== false}
                    onCheckedChange={(c) => {
                      const next = [...templates];
                      next[idx] = { ...tpl, enabled: c };
                      setTemplates(next);
                    }}
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5">
                <Field label="Subject">
                  <Input value={tpl.subject} onChange={(e) => { const n = [...templates]; n[idx] = { ...tpl, subject: e.target.value }; setTemplates(n); }} />
                </Field>
                <Field label="Email Body">
                  <Textarea rows={4} value={tpl.body} onChange={(e) => { const n = [...templates]; n[idx] = { ...tpl, body: e.target.value }; setTemplates(n); }} className="font-mono text-xs" />
                </Field>
                <div className="flex justify-end">
                  <Button size="sm" disabled={busy} onClick={() => saveTemplate(tpl)}><Save className="h-3.5 w-3.5 mr-1" />Save Template</Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* SETTINGS & APPROVAL LIMITS */}
      {tab === "config" && cfg && (
        <Card data-testid="vd-config-card">
          <CardHeader>
            <CardTitle className="text-base">File Upload Limits, PO Policy & Approval Authority Limits</CardTitle>
            <CardDescription>Configure allowed vendor file sizes, mandatory PO rules, and role-wise financial approval ceilings.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Max Upload File Size (MB)">
              <Input type="number" min="1" max="25" value={cfg.vendor_max_upload_mb} onChange={(e) => setCfg({ ...cfg, vendor_max_upload_mb: Number(e.target.value) })} />
            </Field>
            <Field label="Allowed Extensions">
              <Input value={cfg.vendor_allowed_extensions} onChange={(e) => setCfg({ ...cfg, vendor_allowed_extensions: e.target.value })} />
            </Field>
            <Field label="PO Mandatory for Vendor Invoices">
              <div className="flex items-center gap-2 py-2">
                <Switch checked={!!cfg.vendor_po_mandatory} onCheckedChange={(c) => setCfg({ ...cfg, vendor_po_mandatory: c })} />
                <span className="text-sm">{cfg.vendor_po_mandatory ? "Mandatory by default" : "Optional"}</span>
              </div>
            </Field>
            <Field label="Accounts Manager / Head Limit (INR)">
              <Input
                type="number"
                value={cfg.vendor_approval_limits?.["Accounts Head"] ?? 500000}
                onChange={(e) => setCfg({
                  ...cfg,
                  vendor_approval_limits: {
                    ...(cfg.vendor_approval_limits || {}),
                    "Accounts Head": Number(e.target.value),
                    "Accounts Manager": Number(e.target.value),
                  },
                })}
              />
            </Field>
            <Field label="Purchase Manager / Head Limit (INR)">
              <Input
                type="number"
                value={cfg.vendor_approval_limits?.["Purchase Head"] ?? 250000}
                onChange={(e) => setCfg({
                  ...cfg,
                  vendor_approval_limits: {
                    ...(cfg.vendor_approval_limits || {}),
                    "Purchase Head": Number(e.target.value),
                    "Purchase Manager": Number(e.target.value),
                  },
                })}
              />
            </Field>
            <div className="md:col-span-3 flex justify-end pt-2">
              <Button disabled={busy} onClick={saveSettings} data-testid="vd-save-config"><Save className="h-4 w-4 mr-1.5" />Save Configuration</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
