import React, { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams, Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Pencil, Send, CheckCircle2, XCircle, GitBranch, PackageOpen, Users, Lock, Check, AlertTriangle, ChevronDown, ChevronRight, Receipt, QrCode, Printer, ExternalLink, Upload, FileText, Download, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { api, errText, downloadFile } from "@/lib/api";
import { useMeta } from "@/lib/meta";
import { fmtINR, fmtDate, fmtDateTime, fmtBytes, titleCase, parseJSON } from "@/lib/format";
import { businessTypeLabel, formatCurrencyAmount } from "@/lib/orderCatalog";
import { StatusBadge, PriorityTag, KV, Loading } from "@/components/erp/common";
import { RemarksDialog } from "@/components/erp/RemarksDialog";
import { OrderQrDialog } from "@/components/erp/OrderQrDialog";
import CategoryDocs from "@/components/erp/CategoryDocs";
import ActivityFeed from "@/components/erp/ActivityFeed";
import { cn } from "@/lib/utils";
import { WorkOrderReleasePanel } from "@/components/erp/WorkOrderReleasePanel";
import { WorkflowTimeline } from "@/components/erp/WorkflowTimeline";
import { OrderWorkflowWorkspace } from "@/components/erp/OrderWorkflowWorkspace";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "workflow", label: "Workflow & Execution" },
  { key: "customer", label: "Customer & PO", cats: ["PO_WO"] },
  { key: "boq", label: "BOQ & Costing", cats: ["CUST_BOQ", "QUOTE_COST"], module_keys: ["boms"], module_route: "/boq", module_label: "Open Bill of Quantities" },
  { key: "engineering", label: "Engineering & Drawings", cats: ["ENG_DRAW", "TECH_SPEC", "DRAW_APPR"], module_keys: ["drawings", "boms"], module_route: "/engineering/drawings", module_label: "Open Drawings" },
  { key: "purchase", label: "Purchase", cats: ["PUR_DOC"], module_keys: ["rfqs", "purchase_orders"], module_route: "/purchase-orders", module_label: "Open Purchase Orders" },
  { key: "inventory", label: "Inventory", cats: [], module_keys: ["stock_movements"], module_route: "/inventory", module_label: "Open Inventory" },
  { key: "production", label: "Production", cats: ["PRD_DOC"], module_keys: ["production_jobs"], module_route: "/production", module_label: "Open Production" },
  { key: "quality", label: "Quality & FAT", cats: ["QA_FAT"], module_keys: ["qa_fat"], module_route: "/qa", module_label: "Open QA / FAT" },
  { key: "dispatch", label: "Dispatch", cats: ["DSP_DOC"], module_keys: ["dispatch"], module_route: "/dispatch", module_label: "Open Dispatch" },
  { key: "project", label: "Project & Site", cats: ["SITE_PHOTO", "INST_RPT"], module_keys: ["projects"], module_route: "/projects", module_label: "Open Projects & Site" },
  { key: "mom", label: "MOM", cats: ["CUST_MOM", "INT_MOM"], module_keys: ["mom"], module_route: "/mom", module_label: "Open Minutes of Meeting" },
  { key: "timesheets", label: "Timesheets", cats: ["TIMESHEET"], module_keys: ["timesheets"], module_route: "/timesheets", module_label: "Open Timesheets" },
  { key: "service", label: "Service", cats: ["SRV_MOM"], module_keys: ["service"], module_route: "/service", module_label: "Open Service Desk" },
  { key: "commissioning", label: "Commissioning", cats: ["COMM_RPT"] },
  { key: "warranty", label: "Warranty", cats: ["WARR_CERT", "AMC_DOC"], module_keys: ["warranty"], module_route: "/amc", module_label: "Open Warranty & AMC" },
  { key: "accounts", label: "Accounts", cats: [], module_keys: ["accounts"], module_route: "/accounts", module_label: "Open Accounts" },
  { key: "documents", label: "Documents" },
  { key: "timeline", label: "Activity Timeline" },
  { key: "audit", label: "Audit History" },
];
const TRADING_HIDDEN_TABS = new Set(["engineering", "production", "quality", "project", "mom", "timesheets", "service", "commissioning"]);
const PIPE = ["DRAFT", "SUBMITTED", "APPROVED", "IN_EXECUTION", "COMPLETED", "CLOSED"];

function Stepper({ status }) {
  const off = ["REJECTED", "ON_HOLD", "CANCELLED"].includes(status);
  const idx = { REJECTED: 1, ON_HOLD: 3, CANCELLED: -1 }[status] ?? PIPE.indexOf(status);
  return (
    <div className="flex items-center gap-1 overflow-x-auto scroll-thin pb-1" data-testid="order-control-centre-stage-stepper">
      {PIPE.map((s, i) => {
        const done = i < idx || (i === idx && !off);
        const current = i === idx;
        return (
          <React.Fragment key={s}>
            <div className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap",
              done ? "bg-[hsl(188_78%_28%)] text-white border-transparent" : current && off ? "bg-orange-50 text-orange-800 border-orange-300" : "bg-white text-slate-500")}>
              {done ? <Check className="h-3 w-3" /> : <span className="tabular">{i + 1}</span>}
              {current && off ? status.replace(/_/g, " ") : s.replace(/_/g, " ")}
            </div>
            {i < PIPE.length - 1 && <div className={cn("h-px w-4 shrink-0", i < idx ? "bg-[hsl(188_78%_28%)]" : "bg-slate-300")} />}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function PhaseLinks({ tab, modules }) {
  const keys = tab.module_keys || [];
  if (!keys.length || !modules) return null;
  const items = keys.map((k) => modules[k]).filter(Boolean);
  if (items.length === 0) return null;
  const total = items.reduce((s, m) => s + (m.count || 0), 0);
  return (
    <div className="rounded-lg border border-[hsl(188_60%_80%)] bg-[hsl(188_90%_96%)] px-4 py-3 mb-4" data-testid={`phase-links-${tab.key}`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-sm text-[hsl(188_78%_18%)]">
          <ArrowRight className="h-4 w-4 shrink-0" />
          <span>
            <b>{total}</b> structured record{total === 1 ? "" : "s"} attached to this order in the live
            {" "}
            <b>{tab.label}</b>
            {" "}module.
          </span>
        </div>
        <div className="flex flex-wrap gap-2 ml-auto">
          {items.map((m) => (
            <Link to={m.route} key={m.route}
              className="inline-flex items-center gap-1.5 rounded-full border bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
              data-testid={`phase-link-${tab.key}-${m.route.split("?")[0].slice(1)}`}>
              {m.label}
              <span className="rounded-full bg-[hsl(188_78%_28%)] text-white text-[10px] px-1.5 py-0.5 tabular">{m.count}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function AuditTable({ rows }) {
  const [open, setOpen] = useState(null);
  if (!rows.length) return <div className="text-sm text-muted-foreground p-4">No audit entries.</div>;
  return (
    <div className="border rounded-lg overflow-x-auto bg-card" data-testid="order-audit-table">
      <table className="w-full text-sm min-w-[900px]">
        <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="w-6" /><th className="px-3 py-2">Audit ID</th><th className="px-3 py-2">Time (IST)</th><th className="px-3 py-2">User</th><th className="px-3 py-2">Module</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">IP</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <React.Fragment key={a.id}>
              <tr className="border-b hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(open === a.id ? null : a.id)}>
                <td className="pl-2">{open === a.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                <td className="px-3 py-2 font-mono text-xs">#{a.id}</td><td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(a.created_at)}</td>
                <td className="px-3 py-2">{a.username}<span className="text-xs text-muted-foreground"> · {a.department}</span></td>
                <td className="px-3 py-2">{a.module}</td><td className="px-3 py-2 font-medium">{a.event_type}</td><td className="px-3 py-2 font-mono text-xs">{a.record_id}</td><td className="px-3 py-2 font-mono text-xs">{a.ip_address}</td>
              </tr>
              {open === a.id && (
                <tr className="bg-slate-50 border-b"><td /><td colSpan={7} className="px-3 py-3">
                  <div className="grid md:grid-cols-2 gap-3">
                    <div><div className="text-[11px] font-semibold uppercase text-muted-foreground mb-1">Previous value</div><pre className="text-xs bg-white border rounded p-2 overflow-auto max-h-48 whitespace-pre-wrap">{a.previous_value ? JSON.stringify(parseJSON(a.previous_value), null, 2) : "—"}</pre></div>
                    <div><div className="text-[11px] font-semibold uppercase text-muted-foreground mb-1">New value</div><pre className="text-xs bg-white border rounded p-2 overflow-auto max-h-48 whitespace-pre-wrap">{a.new_value ? JSON.stringify(parseJSON(a.new_value), null, 2) : "—"}</pre></div>
                  </div>
                  <div className="text-xs text-muted-foreground mt-2 break-all">{a.remarks && <>Remarks: {a.remarks} · </>}Device: {a.device_info} · Hash: <span className="font-mono">{a.entry_hash}</span></div>
                </td></tr>
              )}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function OrderControlCentre() {
  const { can: authCan, user } = useAuth();
  const { id } = useParams();
  const nav = useNavigate();
  const meta = useMeta();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") || "overview";
  const [o, setO] = useState(null);
  const [wf, setWf] = useState(null);
  const [err, setErr] = useState("");
  const [dialog, setDialog] = useState(null);
  const [stage, setStage] = useState("");
  const [overrideData, setOverrideData] = useState({ workflow_stage: "", current_department: "", remarks: "" });
  const [deptOpen, setDeptOpen] = useState(false);
  const [depts, setDepts] = useState([]);
  const [timeline, setTimeline] = useState(null);
  const [audit, setAudit] = useState(null);
  const [related, setRelated] = useState(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [uploadingPoDoc, setUploadingPoDoc] = useState(false);
  const [poPreview, setPoPreview] = useState(null);

  const load = useCallback(async () => {
    try {
      const [ordRes, wfRes] = await Promise.all([
        api.get(`/orders/${id}`),
        api.get(`/orders/${id}/workflow`).catch(() => ({ data: null })),
      ]);
      setO(ordRes.data);
      setWf(wfRes.data);
    } catch (e) { setErr(errText(e, "Unable to open order")); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (tab === "timeline") api.get(`/orders/${id}/timeline`).then((r) => setTimeline(r.data));
    if (tab === "audit" && o?.can.view_audit) api.get(`/orders/${id}/audit`).then((r) => setAudit(r.data));
  }, [tab, id, o]);
  useEffect(() => {
    api.get(`/orders/${id}/related`).then((r) => setRelated(r.data)).catch(() => {});
  }, [id]);

  if (err) return <div className="max-w-lg mx-auto mt-16 text-center" data-testid="order-access-error"><Lock className="h-10 w-10 mx-auto text-amber-600" /><h2 className="text-xl font-semibold mt-3">Order unavailable</h2><p className="text-sm text-muted-foreground mt-1">{err}</p><Button className="mt-4" variant="outline" onClick={() => nav("/orders")}>Back to orders</Button></div>;
  if (!o) return <Loading text="Opening Order Control Centre…" />;

  const can = o.can;
  const perm = authCan;
  const com = can.commercials;
  const orderCurr = o.order_currency || o.currency || "INR";
  const orderTotal = o.total_order_value ?? o.order_value;
  const poCurr = o.po_currency || orderCurr;

  const act = async (path, body, msg) => {
    try { await api.post(`/orders/${o.id}/${path}`, body); toast.success(msg); await load(); } catch (e) { toast.error(errText(e)); throw e; }
  };
  const pct = Math.round((o.completeness.filled / o.completeness.total) * 100);
  const isTrading =
    String(wf?.workflow_type || o.workflow_type || "").toUpperCase() === "TRADING" ||
    String(o.order_type || "").trim().toLowerCase().includes("trading");
  const visibleTabs = isTrading ? TABS.filter((t) => !TRADING_HIDDEN_TABS.has(t.key)) : TABS;
  const activeTab = visibleTabs.some((t) => t.key === tab) ? tab : "overview";
  const current = visibleTabs.find((t) => t.key === activeTab) || visibleTabs[0];
  const setTab = (k) => { const n = new URLSearchParams(sp); n.set("tab", k); setSp(n, { replace: true }); };
  const tabCount = (t) => t.cats ? t.cats.reduce((s, c) => s + (o.categories.find((x) => x.code === c)?.total || 0), 0) : null;
  const saveDepts = async () => {
    try { await api.put(`/orders/${o.id}/assignments`, { department_codes: depts }); toast.success("Department access updated"); setDeptOpen(false); load(); } catch (e) { toast.error(errText(e)); }
  };

  const handlePoDocUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const ext = "." + String(file.name || "").split(".").pop().toLowerCase();
    if (![".pdf", ".xls", ".xlsx"].includes(ext)) {
      toast.error("Only PDF, XLS, and XLSX Customer PO documents are allowed");
      return;
    }
    setUploadingPoDoc(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      await api.post(`/orders/${o.id}/po-documents`, fd);
      toast.success("Customer PO document uploaded");
      await load();
    } catch (err2) {
      toast.error(errText(err2, "PO document upload failed"));
    } finally {
      setUploadingPoDoc(false);
    }
  };

  const handleDeletePoDoc = async (docId) => {
    try {
      await api.delete(`/orders/${o.id}/po-documents/${docId}`);
      toast.success("Customer PO document deleted");
      await load();
    } catch (err2) {
      toast.error(errText(err2, "Unable to delete PO document"));
    }
  };

  return (
    <div data-testid="order-control-centre">
      <button onClick={() => nav("/orders")} className="text-sm text-muted-foreground hover:text-slate-900 flex items-center gap-1 mb-3" data-testid="occ-back-button"><ArrowLeft className="h-4 w-4" />Orders</button>
      <div className="bg-card border rounded-lg overflow-hidden" data-testid="order-control-centre-header">
        <div className="p-5 space-y-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-[15px] font-semibold text-slate-900 whitespace-nowrap" data-testid="occ-order-no">{o.order_no}</span>
              <StatusBadge status={o.status} testId="occ-status-badge" /><PriorityTag priority={o.priority} />
              {o.business_type && (
                <span className="inline-flex items-center whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200" data-testid="occ-business-type">
                  {businessTypeLabel(o.business_type)}{o.country ? ` · ${o.country}` : ""}
                </span>
              )}
              {o.order_type && (
                <span className="inline-flex items-center whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200" data-testid="occ-order-type">
                  {o.order_type}
                </span>
              )}
              {o.is_delayed && <span className="text-[11px] font-semibold text-red-700 inline-flex items-center whitespace-nowrap"><AlertTriangle className="h-3 w-3 mr-0.5" />DELAYED</span>}
            </div>
            <h1 className="text-xl md:text-2xl font-semibold tracking-tight text-slate-900 break-words">{o.project_name}</h1>
            <div className="text-sm text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{o.customer?.name}</span>
              {o.project_location && (
                <>
                  <span aria-hidden>·</span>
                  <span>{o.project_location}</span>
                </>
              )}
              {o.project_code && (
                <>
                  <span aria-hidden>·</span>
                  <span className="font-mono text-xs">{o.project_code}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            {perm("proforma.create") && <Button variant="outline" size="sm" onClick={() => nav(`/proforma?source=order&id=${o.id}`)} data-testid="occ-generate-pi"><Receipt className="h-4 w-4 mr-1.5" />Generate PI</Button>}
            {can.edit && <Button variant="outline" size="sm" onClick={() => nav(`/orders/${o.id}/edit`)} data-testid="occ-edit-button"><Pencil className="h-4 w-4 mr-1.5" />Edit</Button>}
            {can.submit && <Button size="sm" onClick={() => setDialog("submit")} data-testid="occ-submit-button"><Send className="h-4 w-4 mr-1.5" />Submit for approval</Button>}
            {can.approve && <Button size="sm" className="bg-emerald-700 hover:bg-emerald-800" onClick={() => setDialog("approve")} data-testid="occ-approve-button"><CheckCircle2 className="h-4 w-4 mr-1.5" />Approve</Button>}
            {(can.approve || can.reject || can.edit) && ["SUBMITTED", "IN_EXECUTION", "APPROVED"].includes(o.status) && (
              <Button size="sm" variant="outline" className="border-orange-300 text-orange-700 hover:bg-orange-50" onClick={() => setDialog("return_correction")} data-testid="occ-return-correction-button">
                Return for Correction
              </Button>
            )}
            {can.reject && <Button size="sm" variant="destructive" onClick={() => setDialog("reject")} data-testid="occ-reject-button"><XCircle className="h-4 w-4 mr-1.5" />Reject</Button>}
            {(["ITA", "MGT"].includes(String(user?.department?.code || "").toUpperCase()) || ["System Administrator", "Managing Director"].includes(user?.role?.name) || user?.role?.level === "ADMIN") && (
              <Button size="sm" variant="outline" onClick={() => { setOverrideData({ workflow_stage: wf?.workflow_stage || "", current_department: wf?.current_department || "", remarks: "" }); setDialog("override"); }} data-testid="occ-override-button">
                MD Override
              </Button>
            )}
            {can.stage && can.stage_options.length > 0 && <Button size="sm" variant="outline" onClick={() => { setStage(""); setDialog("stage"); }} data-testid="occ-stage-button"><GitBranch className="h-4 w-4 mr-1.5" />Change stage</Button>}
            {can.edit && <Button size="sm" variant="outline" onClick={() => { setDepts(o.departments); setDeptOpen(true); }} data-testid="occ-departments-button"><Users className="h-4 w-4 mr-1.5" />Departments</Button>}
            <Button size="sm" variant="outline" onClick={() => setQrOpen(true)} data-testid="occ-qr-button"><QrCode className="h-4 w-4 mr-1.5" />Panel QR</Button>
            {can.export_zip && <Button size="sm" variant="outline" data-testid="occ-export-zip-button" onClick={() => downloadFile(`/orders/${o.id}/export-zip`, {}, "documents.zip").then(() => toast.success("ZIP export downloaded")).catch(async (e) => toast.error(errText(e, "Export failed")))}><PackageOpen className="h-4 w-4 mr-1.5" />Export ZIP</Button>}
            <DeleteBinButton
              entityType="sales_order"
              entityId={o.id}
              label={o.order_no}
              size="sm"
              variant="outline"
              iconOnly={false}
              testIdPrefix="occ-delete-order"
              onDeleted={() => nav("/orders")}
            />
          </div>
        </div>
        <div className="px-5 pb-4 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-4 border-b">
          <KV label="Customer PO" value={o.customer_po_no} mono testId="occ-po-no" />
          <KV label="Order date" value={fmtDate(o.order_date)} />
          <KV label="Delivery date" value={fmtDate(o.delivery_date)} />
          <KV
            label={`Total order value (${orderCurr})`}
            value={com ? (
              <div>
                <div className="font-semibold tabular">{formatCurrencyAmount(orderCurr, orderTotal)}</div>
                {o.inr_equivalent_value != null && (
                  <div className="text-[11px] text-muted-foreground tabular">INR Eq.: {fmtINR(o.inr_equivalent_value)}</div>
                )}
              </div>
            ) : <span className="text-muted-foreground flex items-center gap-1"><Lock className="h-3 w-3" />Restricted</span>}
            testId="occ-order-value"
          />
          <KV label="Sales owner" value={o.sales_owner?.full_name} />
          <div data-testid="order-control-centre-doc-completeness">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Document folders</div>
            <div className="flex items-center gap-2 mt-1.5"><Progress value={pct} className="h-2" /><span className="text-xs tabular whitespace-nowrap">{o.completeness.filled}/{o.completeness.total}</span></div>
          </div>
        </div>
        <div className="px-5 py-3 space-y-3">
          {wf ? <WorkflowTimeline summary={wf} /> : <Stepper status={o.status} />}
        </div>
      </div>

      {related && (related.quotation || related.boqs?.length > 0) && (
        <div className="mt-4 border rounded-lg bg-white p-3 flex flex-wrap gap-3 items-center" data-testid="occ-related-panel">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Linked</div>
          {related.quotation && (
            <Link to={`/quotations?open=${related.quotation.id}`} className="flex items-center gap-2 border rounded px-2.5 py-1.5 hover:bg-slate-50" data-testid="occ-linked-quotation">
              <span className="text-[11px] font-semibold uppercase text-primary">Quotation</span>
              <span className="font-mono text-xs">{related.quotation.quotation_no}</span>
              <StatusBadge status={related.quotation.status} />
            </Link>
          )}
          {related.boqs?.map((b) => (
            <Link key={b.id} to={`/boq?open=${b.id}`} className="flex items-center gap-2 border rounded px-2.5 py-1.5 hover:bg-slate-50" data-testid={`occ-linked-boq-${b.id}`}>
              <span className="text-[11px] font-semibold uppercase text-primary">BOQ</span>
              <span className="font-mono text-xs">{b.boq_no}</span>
              <span className="text-xs text-muted-foreground">{b.item_count} items</span>
              <StatusBadge status={b.status} />
            </Link>
          ))}
        </div>
      )}

      <div className="mt-4 bg-card border rounded-lg">
        <div className="overflow-x-auto scroll-thin border-b" data-testid="order-control-centre-tabs">
          <div className="flex min-w-max px-2">
            {visibleTabs.map((t, i) => {
              const n = tabCount(t);
              return (
                <button key={t.key} onClick={() => setTab(t.key)} data-testid={`occ-tab-${t.key}`}
                  className={cn("relative px-3 py-3 text-[13px] whitespace-nowrap flex items-center gap-1.5 transition-colors",
                    activeTab === t.key ? "text-primary font-semibold" : "text-slate-600 hover:text-slate-900")}>
                  <span className="text-[10px] text-slate-400 tabular">{String(i + 1).padStart(2, "0")}</span>{t.label}
                  {n > 0 && <span className="text-[10px] rounded-full bg-slate-100 px-1.5 tabular">{n}</span>}
                  {activeTab === t.key && <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-primary rounded-full" />}
                </button>
              );
            })}
          </div>
        </div>
        <div className="p-4 md:p-5" data-testid={`occ-panel-${activeTab}`}>
          {current.module_keys && <PhaseLinks tab={current} modules={related?.modules} />}
          {activeTab === "workflow" && (
            <OrderWorkflowWorkspace order={o} summary={wf} onRefresh={load} />
          )}
          {!isTrading && activeTab === "engineering" && perm("drawings.view") && (
            <div className="mb-5"><WorkOrderReleasePanel orderId={o.id} /></div>
          )}
          {!isTrading && activeTab === "production" && (
            <div className="mb-5"><WorkOrderReleasePanel orderId={o.id} /></div>
          )}
          {activeTab === "overview" && (
            <div className="grid xl:grid-cols-3 gap-5">
              <div className="xl:col-span-2 space-y-5">
                <div>
                  <div className="font-semibold text-sm mb-2">Scope of supply</div>
                  <div className="border rounded-lg overflow-x-auto">
                    <table className="w-full text-sm" data-testid="occ-items-table">
                      <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="px-3 py-2">#</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Type</th><th className="px-3 py-2 text-right">Qty</th>{com && <th className="px-3 py-2 text-right">Unit price ({orderCurr})</th>}{com && <th className="px-3 py-2 text-right">Amount ({orderCurr})</th>}</tr></thead>
                      <tbody>{o.items.map((i) => <tr key={i.id} className="border-b last:border-0"><td className="px-3 py-2 tabular text-muted-foreground">{i.line_no}</td><td className="px-3 py-2">{i.description}</td><td className="px-3 py-2 text-xs font-semibold">{i.panel_type}</td><td className="px-3 py-2 text-right tabular">{i.quantity} {i.unit}</td>{com && <td className="px-3 py-2 text-right tabular">{formatCurrencyAmount(orderCurr, i.unit_price)}</td>}{com && <td className="px-3 py-2 text-right tabular">{formatCurrencyAmount(orderCurr, i.amount)}</td>}</tr>)}
                        {o.items.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">No line items yet</td></tr>}</tbody>
                    </table>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <KV label="Business Type" value={o.business_type ? businessTypeLabel(o.business_type) : "Unclassified"} />
                  <KV label="Country" value={o.country || "—"} />
                  <KV label="Order Type" value={o.order_type || "—"} />
                  <KV label="Business segment" value={o.business_segment || "Unclassified"} />
                  <KV label="Customer industry" value={o.industry || o.customer?.industry || "—"} />
                  <KV label="Revenue type" value={o.revenue_type || "—"} />
                  <KV label="Project manager" value={o.project_manager?.full_name} />
                  <KV label="Created by" value={`${o.created_by_user?.full_name || "—"} · ${fmtDateTime(o.created_at)}`} />
                  <KV label="Approved by" value={o.approved_by_user ? `${o.approved_by_user.full_name} · ${fmtDateTime(o.approved_at)}` : "Not yet approved"} />
                  <div className="sm:col-span-2"><KV label="Technical specifications" value={o.technical_specs} /></div>
                  <div className="sm:col-span-2"><KV label="Server folder" value={o.folder_path} mono /></div>
                </div>
                <div>
                  <div className="font-semibold text-sm mb-2">Document folders</div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2" data-testid="occ-category-grid">
                    {o.categories.map((c) => (
                      <div key={c.code} className={cn("border rounded-md px-3 py-2 text-xs flex items-center gap-2", !c.visible && "bg-slate-50 text-slate-400")}>
                        {!c.visible ? <Lock className="h-3.5 w-3.5" /> : c.total > 0 ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <span className="h-3.5 w-3.5 rounded-full border border-slate-300" />}
                        <span className="flex-1 truncate">{c.name}</span>{c.visible && <span className="tabular">{c.total}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="space-y-5">
                <div className="border rounded-lg p-4 bg-slate-50/70 space-y-2.5" data-testid="occ-panel-qr-card">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-sm flex items-center gap-1.5">
                      <QrCode className="h-4 w-4 text-[hsl(188_78%_28%)]" />
                      Customer Panel QR
                    </div>
                    <span className="text-[11px] font-mono text-slate-500">{o.order_no}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Paste this SO QR code inside the panel so customers can scan and download all uploaded documents &amp; drawings.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    <Button size="sm" variant="outline" onClick={() => setQrOpen(true)} data-testid="occ-open-qr-dialog">
                      <QrCode className="h-3.5 w-3.5 mr-1.5" />View Sticker
                    </Button>
                    <Button size="sm" variant="outline" asChild data-testid="occ-print-qr-link">
                      <Link to={`/qr/print?type=ORDER&ids=${o.id}`} target="_blank" rel="noreferrer">
                        <Printer className="h-3.5 w-3.5 mr-1.5" />Print
                      </Link>
                    </Button>
                    {o.qr_token && (
                      <Button size="sm" variant="ghost" asChild data-testid="occ-customer-docs-link">
                        <Link to={`/panel-docs/${o.qr_token}`} target="_blank" rel="noreferrer">
                          <ExternalLink className="h-3.5 w-3.5 mr-1" />Customer Page
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
                <div><div className="font-semibold text-sm mb-2">Assigned departments</div><div className="flex flex-wrap gap-1.5" data-testid="occ-assigned-departments">{o.assignments.map((a) => <span key={a.code} className="text-xs border rounded-md px-2 py-1 bg-slate-50">{a.name}</span>)}</div></div>
                <div>
                  <div className="font-semibold text-sm mb-2">Status history</div>
                  <ol className="relative border-l ml-2 space-y-3" data-testid="occ-status-history">
                    {[...o.status_history].reverse().map((h, i) => (
                      <li key={i} className="ml-4"><span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-white bg-primary" />
                        <div className="text-sm">{h.from ? `${titleCase(h.from)} → ` : ""}<b>{titleCase(h.to)}</b></div>
                        <div className="text-xs text-muted-foreground">{h.by?.full_name} · {fmtDateTime(h.at)}</div>{h.remarks && <div className="text-xs text-slate-600 italic">“{h.remarks}”</div>}</li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          )}
          {activeTab === "customer" && (
            <div className="space-y-5">
              <div className="grid md:grid-cols-2 gap-5">
                <div className="border rounded-lg p-4 grid grid-cols-2 gap-3"><div className="col-span-2 font-semibold text-sm">Customer</div>
                  <KV label="Name" value={o.customer.name} /><KV label="Code" value={o.customer.customer_code} mono /><KV label="GSTIN" value={o.customer.gstin} mono /><KV label="Type" value={o.customer.customer_type} />
                  <div className="col-span-2"><KV label="Address" value={[o.customer.address, o.customer.city, o.customer.state, o.customer.pincode].filter(Boolean).join(", ")} /></div>
                  <KV label="Contact" value={o.customer.contact_person} /><KV label="Phone / email" value={[o.customer.contact_phone, o.customer.contact_email].filter(Boolean).join(" · ")} /></div>
                <div className="border rounded-lg p-4 grid grid-cols-2 gap-3" data-testid="occ-customer-po-card">
                  <div className="col-span-2 font-semibold text-sm">Customer Purchase Order Details</div>
                  <KV label="Customer PO Number" value={o.customer_po_no} mono />
                  <KV label="Customer PO Date" value={fmtDate(o.customer_po_date)} />
                  {com && (
                    <>
                      <KV label="PO Currency" value={poCurr} mono />
                      <KV label="PO Total Value" value={<b>{formatCurrencyAmount(poCurr, o.po_total_value)}</b>} testId="occ-po-total-value" />
                      <KV label="PO Basic Value" value={formatCurrencyAmount(poCurr, o.po_basic_value)} />
                      <KV label="PO GST / Tax Amount" value={formatCurrencyAmount(poCurr, o.po_tax_amount)} />
                      <KV label="PO Freight / Other Charges" value={formatCurrencyAmount(poCurr, o.po_other_charges)} />
                      <KV label="PO Discount" value={formatCurrencyAmount(poCurr, o.po_discount)} />
                      {o.po_exchange_rate && (
                        <>
                          <KV label="PO Exchange Rate" value={o.po_exchange_rate} />
                          <KV label="PO Converted Value" value={formatCurrencyAmount(o.po_converted_currency || "INR", o.po_converted_value)} />
                        </>
                      )}
                    </>
                  )}
                  <KV label="Delivery date" value={fmtDate(o.delivery_date)} />
                  <KV label="Delivery terms" value={o.delivery_terms} />
                  <div className="col-span-2"><KV label="Warranty terms" value={o.warranty_terms} /></div>
                </div>
              </div>

              <div className="border rounded-lg p-4" data-testid="occ-po-documents-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <div className="font-semibold text-sm">Customer PO Documents (PDF / XLS / XLSX)</div>
                    <div className="text-xs text-muted-foreground">Authorised upload, preview, and download linked permanently to {o.order_no}.</div>
                  </div>
                  {can.upload_po_doc && (
                    <label className="inline-flex items-center gap-1.5 rounded-md border bg-white px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-slate-50">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingPoDoc ? "Uploading…" : "Upload PO File"}
                      <input
                        type="file"
                        accept=".pdf,.xls,.xlsx,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        disabled={uploadingPoDoc}
                        onChange={handlePoDocUpload}
                        className="hidden"
                        data-testid="occ-po-doc-upload-input"
                      />
                    </label>
                  )}
                </div>
                {(o.po_documents || []).length === 0 ? (
                  <div className="text-xs text-muted-foreground py-3 border border-dashed rounded text-center">No Customer PO documents uploaded yet.</div>
                ) : (
                  <div className="space-y-2">
                    {o.po_documents.map((doc) => (
                      <div key={doc.id} className="flex items-center justify-between border rounded-md px-3 py-2 text-xs bg-slate-50/60" data-testid={`occ-po-doc-${doc.id}`}>
                        <div className="min-w-0 flex-1 flex items-center gap-2">
                          <FileText className="h-4 w-4 text-primary shrink-0" />
                          <div className="truncate">
                            <span className="font-medium text-slate-900">{doc.original_filename}</span>
                            <span className="text-muted-foreground ml-2">{fmtBytes(doc.file_size)} · {doc.uploaded_by_name} · {fmtDateTime(doc.uploaded_at)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {can.download_po_doc && doc.original_filename?.toLowerCase().endsWith(".pdf") && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={async () => {
                                try {
                                  const res = await api.get(`/orders/${o.id}/po-documents/${doc.id}/file`, { params: { inline: 1 }, responseType: "blob" });
                                  const url = URL.createObjectURL(res.data);
                                  setPoPreview({ name: doc.original_filename, url });
                                } catch (err2) { toast.error(errText(err2, "Unable to preview PDF")); }
                              }}
                              data-testid={`occ-po-doc-view-${doc.id}`}
                            >
                              <ExternalLink className="h-3.5 w-3.5 mr-1" />View
                            </Button>
                          )}
                          {can.download_po_doc && (
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => downloadFile(`/orders/${o.id}/po-documents/${doc.id}/file`, {}, doc.original_filename)} data-testid={`occ-po-doc-download-${doc.id}`}>
                              <Download className="h-3.5 w-3.5 mr-1" />Download
                            </Button>
                          )}
                          {can.upload_po_doc && (
                            <Button size="icon" variant="ghost" className="h-7 w-7 text-slate-400 hover:text-red-600" onClick={() => handleDeletePoDoc(doc.id)} data-testid={`occ-po-doc-delete-${doc.id}`}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <CategoryDocs order={o} codes={current.cats} onChanged={load} />
            </div>
          )}
          {activeTab === "inventory" && (
            <div className="border rounded-lg p-4"><div className="font-semibold text-sm mb-2">Material scope from order line items</div>
              <ul className="text-sm space-y-1">{o.items.map((i) => <li key={i.id}>• {i.description} — <span className="tabular">{i.quantity} {i.unit}</span></li>)}</ul></div>
          )}
          {activeTab === "accounts" && (
            com ? (
              <div className="grid md:grid-cols-2 gap-5" data-testid="occ-accounts-summary">
                <div className="border rounded-lg p-4 grid grid-cols-2 gap-3">
                  <div className="col-span-2 font-semibold text-sm">Order Financial Breakdown</div>
                  <KV label="Order Currency" value={orderCurr} mono />
                  <KV label="Exchange Rate (→ INR)" value={o.exchange_rate ?? (orderCurr === "INR" ? 1 : "—")} />
                  <KV label="Basic Order Value" value={formatCurrencyAmount(orderCurr, o.basic_value ?? o.order_value)} />
                  <KV label="GST / Tax Amount" value={formatCurrencyAmount(orderCurr, o.tax_amount ?? 0)} />
                  <KV label="Freight Charges" value={formatCurrencyAmount(orderCurr, o.freight_charges ?? 0)} />
                  <KV label="Other Charges" value={formatCurrencyAmount(orderCurr, o.other_charges ?? 0)} />
                  <KV label="Discount" value={formatCurrencyAmount(orderCurr, o.discount_amount ?? 0)} />
                  <KV label={`Total Order Value (${orderCurr})`} value={<b>{formatCurrencyAmount(orderCurr, orderTotal)}</b>} />
                  <div className="col-span-2 pt-2 border-t">
                    <KV label="INR Equivalent Value (Stored Historical)" value={<b className="text-emerald-800">{fmtINR(o.inr_equivalent_value ?? o.order_value)}</b>} />
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="border rounded-lg p-4 grid grid-cols-2 gap-3">
                    <div className="col-span-2 font-semibold text-sm">Customer PO Financial Summary</div>
                    <KV label="PO Currency" value={poCurr} mono />
                    <KV label="PO Total Value" value={<b>{formatCurrencyAmount(poCurr, o.po_total_value)}</b>} />
                    <KV label="PO Basic" value={formatCurrencyAmount(poCurr, o.po_basic_value)} />
                    <KV label="PO Tax" value={formatCurrencyAmount(poCurr, o.po_tax_amount)} />
                  </div>
                  <div className="border rounded-lg p-4 space-y-3">
                    <div className="font-semibold text-sm">Commercial terms</div>
                    <KV label="Payment terms" value={o.payment_terms} />
                    <KV label="Liquidated damages" value={o.ld_terms} />
                    <KV label="Other terms" value={o.other_terms} />
                  </div>
                </div>
              </div>
            ) : <div className="text-sm text-muted-foreground flex items-center gap-2 border rounded-lg p-4"><Lock className="h-4 w-4" />Commercial information is restricted to Management, Sales and Accounts.</div>
          )}
          {current.cats && current.cats.length > 0 && activeTab !== "customer" && <CategoryDocs order={o} codes={current.cats} onChanged={load} />}
          {activeTab === "documents" && <CategoryDocs order={o} onChanged={load} />}
          {activeTab === "timeline" && (timeline ? <div className="max-w-3xl"><ActivityFeed items={timeline} testId="occ-timeline" /></div> : <Loading />)}
          {activeTab === "audit" && (!can.view_audit ? <div className="text-sm text-muted-foreground flex items-center gap-2"><Lock className="h-4 w-4" />Audit history requires Audit → View permission.</div> : audit ? <AuditTable rows={audit} /> : <Loading />)}
        </div>
      </div>

      <RemarksDialog open={dialog === "submit"} onOpenChange={(v) => !v && setDialog(null)} title="Submit order for confirmation" description="The order will be locked for Sales verification & Management approval." confirmLabel="Submit" onConfirm={(r) => act("submit", { remarks: r }, "Order submitted for approval")} testId="order-submit-dialog" />
      <RemarksDialog open={dialog === "approve"} onOpenChange={(v) => !v && setDialog(null)} title="Approve order" description="Approval confirms commercial and technical acceptance and auto-routes to Store (Trading) or Service (AMC)." confirmLabel="Approve" onConfirm={(r) => act("approve", { remarks: r }, "Order approved & routed")} testId="order-approve-dialog" />
      <RemarksDialog open={dialog === "return_correction"} onOpenChange={(v) => !v && setDialog(null)} title="Return order for correction" description="Returns order to Sales with mandatory correction remarks." confirmLabel="Return for Correction" requireRemarks onConfirm={(r) => act("return-for-correction", { remarks: r }, "Order returned to Sales for correction")} testId="order-return-correction-dialog" />
      <RemarksDialog open={dialog === "reject"} onOpenChange={(v) => !v && setDialog(null)} title="Reject order" description="Rejects order with audit remarks." confirmLabel="Reject" requireRemarks destructive onConfirm={(r) => act("reject", { remarks: r }, "Order rejected")} testId="order-reject-dialog" />
      <RemarksDialog
        open={dialog === "override"}
        onOpenChange={(v) => !v && setDialog(null)}
        title="MD / Management Workflow Override"
        description="Directly override workflow stage or responsible department. Mandatory remarks are audited."
        confirmLabel="Apply Override"
        requireRemarks
        onConfirm={async (r) => {
          await act("workflow/override", {
            workflow_stage: overrideData.workflow_stage || undefined,
            current_department: overrideData.current_department || undefined,
            remarks: r,
          }, "Workflow stage overridden");
        }}
        testId="order-override-dialog"
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium block mb-1">Target Workflow Stage</label>
            <Select value={overrideData.workflow_stage || undefined} onValueChange={(v) => setOverrideData((p) => ({ ...p, workflow_stage: v }))}>
              <SelectTrigger data-testid="override-stage-select"><SelectValue placeholder="Keep current stage" /></SelectTrigger>
              <SelectContent>
                {[
                  "ORDER_DRAFT", "PENDING_CONFIRMATION", "RETURNED_FOR_CORRECTION", "STORE_STOCK_CHECK",
                  "PURCHASE_SHORTAGE_PROCUREMENT", "STORE_MATERIAL_RECEIPT", "DISPATCH_PACKING",
                  "ACCOUNTS_INVOICING", "DISPATCH_EXECUTION", "PARTIALLY_DISPATCHED", "ORDER_COMPLETED",
                  "SERVICE_ASSIGNED", "AMC_ACTIVE", "AMC_COMPLETED",
                ].map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">Target Responsible Department</label>
            <Select value={overrideData.current_department || undefined} onValueChange={(v) => setOverrideData((p) => ({ ...p, current_department: v }))}>
              <SelectTrigger data-testid="override-dept-select"><SelectValue placeholder="Keep current dept" /></SelectTrigger>
              <SelectContent>
                {(meta?.departments || []).map((d) => <SelectItem key={d.code} value={d.code}>{d.name} ({d.code})</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      </RemarksDialog>
      <RemarksDialog open={dialog === "stage"} onOpenChange={(v) => !v && setDialog(null)} title="Change order stage" confirmLabel="Update stage" requireRemarks={["ON_HOLD", "CANCELLED"].includes(stage)}
        onConfirm={async (r) => { if (!stage) { toast.error("Select a stage"); throw new Error("stage"); } await act("stage", { status: stage, remarks: r }, `Order moved to ${titleCase(stage)}`); }} testId="order-stage-dialog">
        <Select value={stage} onValueChange={setStage}>
          <SelectTrigger data-testid="order-stage-select"><SelectValue placeholder="Select new stage" /></SelectTrigger>
          <SelectContent>{can.stage_options.map((s) => <SelectItem key={s} value={s}>{titleCase(s)}</SelectItem>)}</SelectContent>
        </Select>
      </RemarksDialog>
      <Dialog open={deptOpen} onOpenChange={setDeptOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="order-departments-dialog">
          <DialogHeader><DialogTitle>Department access</DialogTitle><DialogDescription>Departments with assigned-order scope can open this order only when ticked. Changes are audited.</DialogDescription></DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {(meta?.departments || []).filter((d) => !["MGT", "ITA"].includes(d.code)).map((d) => (
              <label key={d.code} className="flex items-center gap-2 border rounded-md px-3 py-2 text-sm cursor-pointer">
                <Checkbox checked={depts.includes(d.code) || d.code === "SAL"} disabled={d.code === "SAL"} data-testid={`occ-dept-${d.code}`}
                  onCheckedChange={() => setDepts(depts.includes(d.code) ? depts.filter((x) => x !== d.code) : [...depts, d.code])} />{d.name}
              </label>
            ))}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setDeptOpen(false)}>Cancel</Button><Button onClick={saveDepts} data-testid="occ-departments-save-button">Save access</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <OrderQrDialog open={qrOpen} onOpenChange={setQrOpen} orderId={o.id} orderNo={o.order_no} />
      <Dialog
        open={Boolean(poPreview)}
        onOpenChange={(open) => {
          if (!open && poPreview?.url) URL.revokeObjectURL(poPreview.url);
          if (!open) setPoPreview(null);
        }}
      >
        <DialogContent className="max-w-4xl h-[80vh] flex flex-col">
          <DialogHeader><DialogTitle>{poPreview?.name || "Customer PO Preview"}</DialogTitle></DialogHeader>
          {poPreview?.url && <iframe title={poPreview.name} src={poPreview.url} className="w-full flex-1 rounded border" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
