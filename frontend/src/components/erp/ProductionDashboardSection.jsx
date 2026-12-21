import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Factory, CheckCircle2, Layers, AlertTriangle, ShoppingCart, Truck, ClipboardCheck,
  Plus, Pencil, RefreshCw, ArrowRight, PackageCheck, Users,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCanDelete } from "@/lib/canDelete";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, Field } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

const qty = (v) => (v == null ? "-" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 }));
const fmtDate = (s) => (s ? new Date(s + (s.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const daysAgo = (iso, n) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

function Kpi({ label, value, sub, icon: Icon, tone = "slate", testId }) {
  const tones = {
    slate: "text-slate-700 bg-slate-100",
    emerald: "text-emerald-700 bg-emerald-50",
    amber: "text-amber-700 bg-amber-50",
    rose: "text-rose-700 bg-rose-50",
    sky: "text-sky-700 bg-sky-50",
    indigo: "text-indigo-700 bg-indigo-50",
  };
  return (
    <div className="bg-card border rounded-lg p-3" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
        <span className={`h-7 w-7 rounded-md flex items-center justify-center ${tones[tone]}`}><Icon className="h-4 w-4" /></span>
      </div>
      <div className="text-2xl font-semibold mt-1 tabular-nums" data-testid={`${testId}-value`}>{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

function ReadinessBadges({ p, thresholds }) {
  if (p.readiness_pct >= 100) return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Ready</Badge>;
  return (
    <div className="flex flex-wrap gap-1">
      {p.staging_ready && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Staging {thresholds?.partial_pct ?? 80}%+</Badge>}
      {p.stalled && <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">Stalled {p.stalled_days}d</Badge>}
      {!p.staging_ready && !p.stalled && <Badge variant="outline">{p.readiness_pct > 0 ? "Partial" : "Blocked"}</Badge>}
    </div>
  );
}

const EMPTY_FORM = { job_id: "", entry_date: "", stage_label: "", units_completed: "", progress_pct: "", manpower: "", remarks: "", issues: "" };

export function ProductionDashboardSection() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const adminOrMgmt = useCanDelete();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setBusy(true); setErr(null);
    api.get("/production-dashboard")
      .then((r) => setD(r.data))
      .catch((e) => setErr(e?.response?.data?.detail || "Could not load the Production Dashboard."))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const projects = useMemo(() => {
    if (!d) return [];
    if (filter === "staging") return d.projects.filter((p) => p.staging_ready);
    if (filter === "stalled") return d.projects.filter((p) => p.stalled);
    if (filter === "ready") return d.projects.filter((p) => p.readiness_pct >= 100);
    if (filter === "pending") return d.projects.filter((p) => p.pending_issue_qty > 0);
    return d.projects;
  }, [d, filter]);

  const jobOptions = useMemo(() => {
    if (!d) return [];
    const list = [...d.jobs];
    if (editId) {
      const e = d.progress.find((x) => x.id === editId);
      if (e && !list.some((j) => j.id === e.job_id)) list.push({ id: e.job_id, job_no: e.job_no, title: e.job_title, stages: [] });
    }
    return list;
  }, [d, editId]);
  const selectedJob = jobOptions.find((j) => String(j.id) === String(form.job_id));

  const openNew = (jobId) => {
    setEditId(null);
    const pick = jobId || (d?.jobs.length === 1 ? d.jobs[0].id : null);
    setForm({ ...EMPTY_FORM, job_id: pick ? String(pick) : "", entry_date: d?.today || "",
      stage_label: (pick && d?.jobs.find((j) => j.id === pick)?.current_stage) || "" });
    setOpen(true);
  };
  const openEdit = (e) => {
    setEditId(e.id);
    setForm({ job_id: String(e.job_id), entry_date: e.entry_date, stage_label: e.stage_label || "",
      units_completed: e.units_completed ? String(e.units_completed) : "", progress_pct: e.progress_pct ?? "",
      manpower: e.manpower ?? "", remarks: e.remarks || "", issues: e.issues || "" });
    setOpen(true);
  };
  const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev?.target ? ev.target.value : ev }));

  const pctNum = form.progress_pct === "" ? null : Number(form.progress_pct);
  const invalid = !form.job_id || !form.entry_date
    || (pctNum != null && (Number.isNaN(pctNum) || pctNum < 0 || pctNum > 100))
    || (form.units_completed !== "" && Number(form.units_completed) < 0)
    || (form.manpower !== "" && Number(form.manpower) < 0)
    || (!form.remarks.trim() && !Number(form.units_completed) && pctNum == null);

  const save = async () => {
    setSaving(true);
    const body = {
      job_id: Number(form.job_id), entry_date: form.entry_date, stage_label: form.stage_label || null,
      units_completed: form.units_completed === "" ? 0 : Number(form.units_completed),
      progress_pct: pctNum, manpower: form.manpower === "" ? null : Number(form.manpower),
      remarks: form.remarks || null, issues: form.issues || null,
    };
    try {
      if (editId) await api.put(`/production-dashboard/progress/${editId}`, body);
      else await api.post("/production-dashboard/progress", body);
      toast.success(editId ? "Progress entry updated" : "Daily progress recorded");
      setOpen(false); load();
    } catch (e) {
      const det = e?.response?.data?.detail;
      toast.error(Array.isArray(det) ? "Please check the values entered." : det || "Could not save the progress entry.");
    } finally { setSaving(false); }
  };

  if (err && !d) {
    return (
      <div className="mb-4 border rounded-lg bg-white p-4" data-testid="prod-dash-error">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm text-rose-700 flex items-center gap-2"><AlertTriangle className="h-4 w-4" />{err}</div>
          <Button size="sm" variant="outline" onClick={load} data-testid="prod-dash-retry"><RefreshCw className="h-3 w-3 mr-1" />Retry</Button>
        </div>
      </div>
    );
  }
  if (!d) {
    return (
      <div className="mb-4 border rounded-lg bg-white p-4 space-y-3" data-testid="prod-dash-loading">
        <Skeleton className="h-6 w-56" />
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">{Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
        <Skeleton className="h-40" />
      </div>
    );
  }
  const s = d.summary;
  const canEditEntry = (e) => d.can_enter && (e.created_by === user?.id || adminOrMgmt);

  return (
    <section className="mb-4 border rounded-lg bg-white p-4" data-testid="prod-dash">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Production Dashboard</div>
          <h2 className="font-semibold flex items-center gap-2"><Factory className="h-4 w-4 text-primary" />Material readiness, purchase follow-up and daily progress</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Visible to Production, Management and Admin only.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={load} disabled={busy} data-testid="prod-dash-refresh"><RefreshCw className={`h-3 w-3 mr-1 ${busy ? "animate-spin" : ""}`} />Refresh</Button>
          <Button size="sm" variant="outline" onClick={() => navigate("/production/readiness")} data-testid="prod-dash-open-readiness">Readiness Board<ArrowRight className="h-3 w-3 ml-1" /></Button>
          {d.can_enter && d.jobs.length > 0 && (
            <Button size="sm" onClick={() => openNew()} data-testid="prod-dash-add-progress"><Plus className="h-3 w-3 mr-1" />Record today's progress</Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-4" data-testid="prod-dash-kpis">
        <Kpi label="Projects tracked" value={s.projects} sub={`${s.blocked_projects} blocked`} icon={Layers} testId="prod-kpi-projects" />
        <Kpi label="Ready (100%)" value={s.ready_projects} icon={CheckCircle2} tone="emerald" testId="prod-kpi-ready" />
        <Kpi label={`Staging (${d.thresholds?.partial_pct ?? 80}%+)`} value={s.staging_ready} icon={PackageCheck} tone="amber" testId="prod-kpi-staging" />
        <Kpi label="Stalled" value={s.stalled_projects} sub={`below 100% for ${d.thresholds?.stall_days ?? 7}+ days`} icon={AlertTriangle} tone="rose" testId="prod-kpi-stalled" />
        <Kpi label="Open PRs" value={s.open_prs} sub={`${s.urgent_prs} urgent`} icon={ShoppingCart} tone="indigo" testId="prod-kpi-prs" />
        <Kpi label="Incoming POs" value={s.incoming_pos} sub={`${s.overdue_pos} overdue · ${s.grns_recent} GRN(s) in 14d`} icon={Truck} tone="sky" testId="prod-kpi-incoming" />
        <Kpi label="Updates today" value={s.entries_today} sub={`${qty(s.units_today)} unit(s) · ${s.jobs_without_update_today} job(s) pending`} icon={ClipboardCheck} tone="emerald" testId="prod-kpi-today" />
      </div>

      <Tabs defaultValue="projects" data-testid="prod-dash-tabs">
        <TabsList>
          <TabsTrigger value="projects" data-testid="prod-tab-projects">Projects &amp; materials</TabsTrigger>
          <TabsTrigger value="purchase" data-testid="prod-tab-purchase">Purchase &amp; GRN</TabsTrigger>
          <TabsTrigger value="progress" data-testid="prod-tab-progress">Daily progress</TabsTrigger>
        </TabsList>

        <TabsContent value="projects" className="mt-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-xs text-muted-foreground">Readiness = BOQ lines fully covered by stock. Issued = material already handed to Production by Store.</div>
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-48 h-8" data-testid="prod-projects-filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                <SelectItem value="ready">Ready (100%)</SelectItem>
                <SelectItem value="staging">Staging (80%+)</SelectItem>
                <SelectItem value="stalled">Stalled</SelectItem>
                <SelectItem value="pending">Material still to issue</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {projects.length === 0 ? (
            <EmptyState icon={Layers} title={d.projects.length ? "No projects match this filter" : "No projects tracked yet"}
              text={d.projects.length ? "Choose another filter to see more projects." : "Projects appear here once a BOQ is approved and its material is reserved."} testId="prod-projects-empty" />
          ) : (
            <div className="border rounded-md overflow-x-auto">
              <Table data-testid="prod-projects-table">
                <TableHeader><TableRow>
                  <TableHead>Project</TableHead><TableHead className="w-44">Material readiness</TableHead>
                  <TableHead>Status</TableHead><TableHead className="w-44">Issued to Production</TableHead>
                  <TableHead className="text-right">Still to issue</TableHead><TableHead className="text-right">Shortage</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {projects.map((p) => (
                    <TableRow key={p.boq_id} data-testid={`prod-project-row-${p.boq_id}`}>
                      <TableCell>
                        <div className="font-medium">{p.project_name}</div>
                        <div className="text-xs text-muted-foreground">{[p.order_no, p.boq_no, p.customer_name].filter(Boolean).join(" · ") || "-"}</div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2"><Progress value={p.readiness_pct} className="h-2" /><span className="text-xs tabular-nums w-12 text-right">{p.readiness_pct}%</span></div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">{p.ready_lines}/{p.lines} lines ready{p.unmatched_lines ? ` · ${p.unmatched_lines} not in inventory` : ""}</div>
                      </TableCell>
                      <TableCell><ReadinessBadges p={p} thresholds={d.thresholds} /></TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2"><Progress value={p.issued_pct} className="h-2" /><span className="text-xs tabular-nums w-12 text-right">{p.issued_pct}%</span></div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">{qty(p.issued_qty)} of {qty(p.required_qty)} issued</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{qty(p.pending_issue_qty)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${p.shortage_qty > 0 ? "text-rose-700 font-medium" : ""}`}>{qty(p.shortage_qty)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="purchase" className="mt-3 space-y-4">
          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><ShoppingCart className="h-4 w-4 text-indigo-700" />Pending purchase requests</h3>
            {d.purchase_requisitions.length === 0 ? (
              <EmptyState icon={ShoppingCart} title="No pending purchase requests" text="Shortage PRs raised for projects show here until they are closed." testId="prod-prs-empty" />
            ) : (
              <div className="border rounded-md overflow-x-auto"><Table data-testid="prod-prs-table">
                <TableHeader><TableRow><TableHead>PR</TableHead><TableHead>Project</TableHead><TableHead>Priority</TableHead><TableHead>Needed by</TableHead><TableHead className="w-44">Ordered</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>{d.purchase_requisitions.map((r) => (
                  <TableRow key={r.id} data-testid={`prod-pr-row-${r.id}`}>
                    <TableCell><div className="font-medium">{r.pr_no}</div><div className="text-xs text-muted-foreground">{r.lines} line(s)</div></TableCell>
                    <TableCell>{r.project_name || r.title}</TableCell>
                    <TableCell>{r.priority === "URGENT" ? <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">Urgent</Badge> : <Badge variant="outline">Normal</Badge>}</TableCell>
                    <TableCell className={r.overdue ? "text-rose-700 font-medium" : ""}>{fmtDate(r.needed_by)}{r.overdue ? " · overdue" : ""}</TableCell>
                    <TableCell><div className="flex items-center gap-2"><Progress value={r.ordered_pct} className="h-2" /><span className="text-xs tabular-nums w-12 text-right">{r.ordered_pct}%</span></div></TableCell>
                    <TableCell><Badge variant="outline">{r.status}</Badge></TableCell>
                  </TableRow>))}
                </TableBody></Table></div>
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Truck className="h-4 w-4 text-sky-700" />Incoming material (approved / sent POs)</h3>
            {d.incoming_pos.length === 0 ? (
              <EmptyState icon={Truck} title="Nothing on order right now" text="Approved or sent purchase orders with quantity still to receive show here." testId="prod-incoming-empty" />
            ) : (
              <div className="border rounded-md overflow-x-auto"><Table data-testid="prod-incoming-table">
                <TableHeader><TableRow><TableHead>PO</TableHead><TableHead>Vendor</TableHead><TableHead>Project</TableHead><TableHead>Delivery due</TableHead><TableHead className="w-44">Received</TableHead><TableHead className="text-right">Still to receive</TableHead></TableRow></TableHeader>
                <TableBody>{d.incoming_pos.map((p) => (
                  <TableRow key={p.id} data-testid={`prod-incoming-row-${p.id}`}>
                    <TableCell><div className="font-medium">{p.po_no}</div><div className="text-xs text-muted-foreground">{p.pending_lines}/{p.total_lines} line(s) open</div></TableCell>
                    <TableCell>{p.vendor_name || "-"}</TableCell>
                    <TableCell>{p.project_name || "-"}</TableCell>
                    <TableCell className={p.overdue ? "text-rose-700 font-medium" : ""}>{fmtDate(p.delivery_date)}{p.overdue ? " · overdue" : ""}</TableCell>
                    <TableCell><div className="flex items-center gap-2"><Progress value={p.ordered_qty ? (100 * p.received_qty) / p.ordered_qty : 0} className="h-2" /><span className="text-xs tabular-nums whitespace-nowrap">{qty(p.received_qty)}/{qty(p.ordered_qty)}</span></div></TableCell>
                    <TableCell className="text-right tabular-nums font-medium">{qty(p.pending_qty)}</TableCell>
                  </TableRow>))}
                </TableBody></Table></div>
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><PackageCheck className="h-4 w-4 text-emerald-700" />Goods received in the last 14 days</h3>
            {d.recent_grns.length === 0 ? (
              <EmptyState icon={PackageCheck} title="No goods received recently" text="GRNs posted by Store in the last two weeks show here." testId="prod-grns-empty" />
            ) : (
              <div className="border rounded-md overflow-x-auto"><Table data-testid="prod-grns-table">
                <TableHeader><TableRow><TableHead>GRN</TableHead><TableHead>Date</TableHead><TableHead>PO</TableHead><TableHead>Vendor</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{d.recent_grns.map((g) => (
                  <TableRow key={g.id} data-testid={`prod-grn-row-${g.id}`}>
                    <TableCell className="font-medium">{g.grn_no}</TableCell><TableCell>{fmtDate(g.receipt_date)}</TableCell>
                    <TableCell>{g.po_no || "-"}</TableCell><TableCell>{g.vendor_name || "-"}</TableCell>
                    <TableCell className="text-right tabular-nums">{qty(g.quantity)} <span className="text-xs text-muted-foreground">({g.lines} line{g.lines === 1 ? "" : "s"})</span></TableCell>
                    <TableCell>{g.serials_pending && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Serials pending</Badge>}</TableCell>
                  </TableRow>))}
                </TableBody></Table></div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="progress" className="mt-3 space-y-4">
          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Factory className="h-4 w-4 text-primary" />Active production jobs</h3>
            {d.jobs.length === 0 ? (
              <EmptyState icon={Factory} title="No active production jobs" text="Jobs that are planned, in progress or on hold show here." testId="prod-jobs-empty" />
            ) : (
              <div className="border rounded-md overflow-x-auto"><Table data-testid="prod-jobs-table">
                <TableHeader><TableRow><TableHead>Job</TableHead><TableHead>Project</TableHead><TableHead>Stage now</TableHead><TableHead>Units done</TableHead><TableHead>Plan finish</TableHead><TableHead>Last update</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{d.jobs.map((j) => (
                  <TableRow key={j.id} data-testid={`prod-job-row-${j.id}`}>
                    <TableCell><div className="font-medium">{j.job_no}</div><div className="text-xs text-muted-foreground">{j.title}</div></TableCell>
                    <TableCell><div>{j.project_name || "-"}</div><div className="text-xs text-muted-foreground">{j.order_no}</div></TableCell>
                    <TableCell>{j.current_stage || <span className="text-muted-foreground">All stages done</span>}</TableCell>
                    <TableCell className="tabular-nums">{qty(j.completed_quantity)} / {qty(j.planned_quantity)}</TableCell>
                    <TableCell className={j.overdue ? "text-rose-700 font-medium" : ""}>{fmtDate(j.plan_finish)}{j.overdue ? " · late" : ""}</TableCell>
                    <TableCell>
                      {j.last_entry_date ? <span>{fmtDate(j.last_entry_date)}{j.last_progress_pct != null ? ` · ${j.last_progress_pct}%` : ""}</span> : <span className="text-muted-foreground">Never</span>}
                      {j.no_update_today && <Badge variant="outline" className="ml-2 text-amber-800 border-amber-300">No update today</Badge>}
                    </TableCell>
                    <TableCell className="text-right">{d.can_enter && <Button size="sm" variant="outline" onClick={() => openNew(j.id)} data-testid={`prod-job-add-${j.id}`}><Plus className="h-3 w-3 mr-1" />Add</Button>}</TableCell>
                  </TableRow>))}
                </TableBody></Table></div>
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><ClipboardCheck className="h-4 w-4 text-emerald-700" />Progress log - last 14 days</h3>
            {d.progress.length === 0 ? (
              <EmptyState icon={ClipboardCheck} title="No progress recorded yet" text={d.can_enter ? "Use 'Record today's progress' to log the work done on each job." : "Production records the work done on each job here every day."} testId="prod-progress-empty" />
            ) : (
              <div className="border rounded-md overflow-x-auto"><Table data-testid="prod-progress-table">
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Job</TableHead><TableHead>Stage</TableHead><TableHead className="text-right">Units</TableHead><TableHead className="text-right">Overall</TableHead><TableHead className="text-right"><Users className="h-3 w-3 inline" /></TableHead><TableHead>Work done / issues</TableHead><TableHead>By</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{d.progress.map((e) => (
                  <TableRow key={e.id} data-testid={`prod-progress-row-${e.id}`}>
                    <TableCell className="whitespace-nowrap">{fmtDate(e.entry_date)}</TableCell>
                    <TableCell><div className="font-medium">{e.job_no}</div><div className="text-xs text-muted-foreground">{e.project_name}</div></TableCell>
                    <TableCell>{e.stage_label || "-"}</TableCell>
                    <TableCell className="text-right tabular-nums">{qty(e.units_completed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.progress_pct != null ? `${e.progress_pct}%` : "-"}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.manpower ?? "-"}</TableCell>
                    <TableCell className="max-w-xs">
                      {e.remarks && <div className="text-sm">{e.remarks}</div>}
                      {e.issues && <div className="text-xs text-rose-700 flex items-start gap-1 mt-0.5"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{e.issues}</div>}
                    </TableCell>
                    <TableCell className="text-xs">{e.created_by_name || "-"}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {canEditEntry(e) && <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => openEdit(e)} aria-label="Edit progress entry" data-testid={`prod-progress-edit-${e.id}`}><Pencil className="h-3.5 w-3.5" /></Button>}
                      <DeleteBinButton entityType="production_progress" entityId={e.id} label={`${e.job_no} ${e.entry_date}`} onDeleted={load} />
                    </TableCell>
                  </TableRow>))}
                </TableBody></Table></div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg" data-testid="prod-progress-dialog">
          <DialogHeader>
            <DialogTitle>{editId ? "Edit progress entry" : "Record daily production progress"}</DialogTitle>
            <DialogDescription>This is a progress log. It does not change the job card's quantities or stage status.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Production job" required className="col-span-2">
              <Select value={form.job_id} onValueChange={(v) => setForm((f) => ({ ...f, job_id: v, stage_label: jobOptions.find((j) => String(j.id) === v)?.current_stage || "" }))}>
                <SelectTrigger data-testid="prod-progress-job"><SelectValue placeholder="Choose a job" /></SelectTrigger>
                <SelectContent>{jobOptions.map((j) => <SelectItem key={j.id} value={String(j.id)}>{j.job_no} - {j.title}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Date" required>
              <Input type="date" value={form.entry_date} max={d.today} min={daysAgo(d.today, 30)} onChange={set("entry_date")} data-testid="prod-progress-date" />
            </Field>
            <Field label="Stage">
              {selectedJob?.stages?.length ? (
                <Select value={form.stage_label || "__none"} onValueChange={(v) => setForm((f) => ({ ...f, stage_label: v === "__none" ? "" : v }))}>
                  <SelectTrigger data-testid="prod-progress-stage"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Not specified</SelectItem>
                    {selectedJob.stages.map((st) => <SelectItem key={st.label} value={st.label}>{st.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : (
                <Input value={form.stage_label} onChange={set("stage_label")} maxLength={100} placeholder="e.g. Wiring" data-testid="prod-progress-stage-text" />
              )}
            </Field>
            <Field label="Units completed today">
              <Input type="number" min="0" step="any" value={form.units_completed} onChange={set("units_completed")} placeholder="0" data-testid="prod-progress-units" />
            </Field>
            <Field label="Overall job progress %">
              <Input type="number" min="0" max="100" value={form.progress_pct} onChange={set("progress_pct")} placeholder="0-100" aria-invalid={pctNum != null && (pctNum < 0 || pctNum > 100)} data-testid="prod-progress-pct" />
            </Field>
            <Field label="People on the job">
              <Input type="number" min="0" value={form.manpower} onChange={set("manpower")} data-testid="prod-progress-manpower" />
            </Field>
            <Field label="Work done" className="col-span-2">
              <Textarea rows={2} maxLength={500} value={form.remarks} onChange={set("remarks")} placeholder="e.g. Wired 2 panels, started testing" data-testid="prod-progress-remarks" />
            </Field>
            <Field label="Issues / waiting on" className="col-span-2">
              <Textarea rows={2} maxLength={500} value={form.issues} onChange={set("issues")} placeholder="e.g. Waiting for MCBs from Store" data-testid="prod-progress-issues" />
            </Field>
          </div>
          {invalid && form.job_id && <p className="text-xs text-muted-foreground">Enter the work done, units completed or overall progress % (0-100).</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} data-testid="prod-progress-cancel">Cancel</Button>
            <Button onClick={save} disabled={invalid || saving} data-testid="prod-progress-save">{saving ? "Saving..." : editId ? "Save changes" : "Save progress"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
