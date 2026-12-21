import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell } from "recharts";
import { IndianRupee, ClipboardList, Clock, AlertTriangle, FolderOpen, FileClock, Plus, ArrowRight, Building2, Wallet, Banknote, Receipt, Globe2, Briefcase, GitBranch, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { fmtINRShort, fmtDate, titleCase } from "@/lib/format";
import { formatCurrencyAmount } from "@/lib/orderCatalog";
import { PageHeader, StatusBadge, Loading } from "@/components/erp/common";
import ActivityFeed from "@/components/erp/ActivityFeed";
import GettingStarted from "@/components/erp/GettingStarted";
import CelebrationsBanner from "@/components/erp/CelebrationsBanner";
import { LowStockPanel } from "@/components/erp/LowStockPanel";
import { useFY } from "@/lib/fy";

const STATUS_COLOR = { DRAFT: "#94a3b8", SUBMITTED: "#d97706", APPROVED: "#059669", REJECTED: "#dc2626", IN_EXECUTION: "#0284c7",
  ON_HOLD: "#ea580c", COMPLETED: "#0f766e", CLOSED: "#475569", CANCELLED: "#a1a1aa", RETURNED_FOR_CORRECTION: "#e11d48" };

const DEPT_TABS = [
  ["", "My Queue"],
  ["SAL", "Sales"],
  ["ENG", "Engineering"],
  ["STR", "Store"],
  ["PUR", "Purchase"],
  ["PRD", "Production"],
  ["QAC", "QA / QC"],
  ["ACC", "Accounts"],
  ["DSP", "Dispatch"],
  ["SRV", "Service / AMC"],
  ["MGT", "Management"],
];

function Kpi({ icon: Icon, label, value, sub, tone = "text-primary bg-accent", testId, onClick }) {
  return (
    <button onClick={onClick} data-testid={testId} className="text-left bg-card border rounded-lg p-4 hover:shadow-sm hover:border-slate-300 dark:hover:border-slate-700 transition-all">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
        <span className={`h-8 w-8 rounded-md flex items-center justify-center ${tone}`}><Icon className="h-4 w-4" /></span>
      </div>
      <div className="mt-2 text-2xl font-semibold tabular text-slate-900 font-heading">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </button>
  );
}

export default function Dashboard() {
  const { user, can } = useAuth();
  const { theme } = useTheme();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [fin, setFin] = useState(null);
  const [wfDept, setWfDept] = useState("");
  const [wfDash, setWfDash] = useState(null);
  const { fy } = useFY();
  const isAdmin = ["MGT", "ITA"].includes(user?.department?.code) || String(user?.role?.level || "").toUpperCase() === "ADMIN";

  useEffect(() => { if (!fy) return; api.get("/dashboard", { params: { fy } }).then((r) => setD(r.data)); }, [fy]);
  useEffect(() => {
    api.get("/workflow/dashboard", { params: wfDept ? { dept: wfDept } : undefined })
      .then((r) => setWfDash(r.data))
      .catch(() => setWfDash(null));
  }, [wfDept]);
  useEffect(() => {
    if (can("expenses.view")) {
      api.get("/expenses/finance-dashboard").then((r) => setFin(r.data)).catch(() => setFin(null));
    }
  }, [can]);
  if (!d) return <Loading />;
  const k = d.kpis;
  const oa = d.order_analytics;
  const hour = new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" });
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const gridStroke = theme === "dark" ? "#334155" : "#e2e8f0";
  const axisTick = theme === "dark" ? "#94a3b8" : "#64748b";
  const cursorFill = theme === "dark" ? "rgba(51,65,85,0.4)" : "#f1f5f9";

  return (
    <div data-testid="dashboard-page">
      <PageHeader eyebrow={`FY ${d.financial_year} · ${user.department.name}`} title={`${greet}, ${user.full_name.split(" ")[0]}`}
        subtitle={user.department.data_scope === "ASSIGNED" ? "Showing orders assigned to your department." : "Company-wide view of orders and documents."}>
        {can("orders.create") && <Button onClick={() => nav("/orders/new")} data-testid="dashboard-new-order-button"><Plus className="h-4 w-4 mr-1.5" />New order</Button>}
      </PageHeader>

      <CelebrationsBanner />
      <GettingStarted />
      {can("inventory.view") && <LowStockPanel />}

      <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-3" data-testid="dashboard-kpi-grid">
        {d.commercials && <Kpi icon={IndianRupee} label={`Order booking FY ${d.financial_year}`} value={fmtINRShort(k.fy_order_value)} sub={`${k.fy_orders} orders · Consolidated INR`} testId="kpi-fy-order-value" onClick={() => nav("/orders")} />}
        {d.commercials && <Kpi icon={IndianRupee} label="Open order value" value={fmtINRShort(k.open_order_value)} sub="Consolidated INR excl. closed" testId="kpi-open-order-value" tone="text-sky-700 bg-sky-50" onClick={() => nav("/orders")} />}
        <Kpi icon={ClipboardList} label="Active orders" value={k.active_orders} sub={`${k.total_orders} total visible`} testId="kpi-active-orders" onClick={() => nav("/orders")} />
        <Kpi icon={Clock} label="Orders awaiting approval" value={k.pending_order_approvals} tone="text-amber-700 bg-amber-50" testId="kpi-pending-order-approvals" onClick={() => nav("/orders?status=SUBMITTED")} />
        <Kpi icon={AlertTriangle} label="Delayed orders" value={k.delayed_orders} sub="Past delivery date" tone="text-red-700 bg-red-50" testId="kpi-delayed-orders" onClick={() => nav("/orders?delayed=1")} />
        <Kpi icon={FileClock} label="Documents pending approval" value={k.pending_document_approvals} sub={`${k.documents} documents · ${k.archive_requests} archival requests`} tone="text-violet-700 bg-violet-50" testId="kpi-pending-doc-approvals" onClick={() => nav("/documents?status=SUBMITTED")} />
        {!d.commercials && <Kpi icon={FolderOpen} label="Documents" value={k.documents} testId="kpi-documents" onClick={() => nav("/documents")} />}
        {!d.commercials && <Kpi icon={Building2} label="Active customers" value={k.customers} testId="kpi-customers" onClick={() => can("customers.view") && nav("/customers")} />}
      </div>

      {wfDash && (
        <section className="mt-4 bg-card border rounded-lg p-4" data-testid="dashboard-workflow-queue">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold">Department Workflow Action Queue · <span className="font-mono text-xs text-primary">{wfDash.department}</span></h2>
            </div>
            {isAdmin && (
              <div className="flex flex-wrap gap-1">
                {DEPT_TABS.map(([code, label]) => (
                  <button
                    key={code || "ME"}
                    onClick={() => setWfDept(code)}
                    data-testid={`wf-dept-tab-${code || "ME"}`}
                    className={`px-2.5 py-1 rounded text-xs border transition-colors ${wfDept === code ? "bg-primary text-primary-foreground border-primary font-medium" : "bg-background hover:bg-slate-100 text-slate-600"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-3">
            {(wfDash.cards || []).map((c) => (
              <div key={c.key} className="border rounded-md px-3 py-2 bg-slate-50/60">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">{c.label}</div>
                <div className="text-xl font-semibold tabular mt-0.5">{c.value}</div>
              </div>
            ))}
          </div>
          {(wfDash.orders || []).length > 0 ? (
            <div className="border rounded-md divide-y max-h-56 overflow-y-auto scroll-thin">
              {wfDash.orders.slice(0, 8).map((o) => (
                <Link key={o.id} to={`/orders/${o.id}?tab=workflow`} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50 text-xs" data-testid={`wf-queue-order-${o.id}`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-semibold text-primary">{o.order_no}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium">{o.workflow_type || o.order_type || "ORDER"}</span>
                      {o.workflow_stage && <StatusBadge status={o.workflow_stage} />}
                    </div>
                    <div className="truncate font-medium mt-0.5">{o.project_name} · <span className="text-muted-foreground font-normal">{o.customer_name}</span></div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {o.delivery_date && <span className="text-muted-foreground hidden sm:inline">{fmtDate(o.delivery_date)}</span>}
                    <StatusBadge status={o.status} />
                    <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground py-2">No pending workflow orders in {wfDash.department} right now.</div>
          )}
        </section>
      )}

      {d.commercials && oa && (
        <section className="mt-4" data-testid="dashboard-business-mix">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi
              icon={Building2}
              label="Local (Indian Business)"
              value={fmtINRShort((oa.local_summary || oa.local)?.inr_equivalent_value || 0)}
              sub={`${(oa.local_summary || oa.local)?.count || 0} domestic orders`}
              tone="text-emerald-700 bg-emerald-50"
              testId="kpi-local-business"
              onClick={() => nav("/orders?business_type=LOCAL")}
            />
            <Kpi
              icon={Globe2}
              label="Export Business"
              value={fmtINRShort((oa.export_summary || oa.export)?.inr_equivalent_value || 0)}
              sub={`${(oa.export_summary || oa.export)?.count || 0} export orders · INR eq.`}
              tone="text-indigo-700 bg-indigo-50"
              testId="kpi-export-business"
              onClick={() => nav("/orders?business_type=EXPORT")}
            />
            <div className="bg-card border rounded-lg p-3.5" data-testid="dashboard-order-types-card">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Order type breakdown</span>
                <Briefcase className="h-4 w-4 text-primary" />
              </div>
              <div className="space-y-1 text-xs">
                {(oa.by_order_type || []).filter((t) => t.count > 0 || ["Manufacturing", "AMC", "Service", "Trading"].includes(t.order_type)).slice(0, 4).map((t) => (
                  <div key={t.order_type} className="flex justify-between">
                    <span className="text-slate-700 truncate mr-2">{t.order_type} ({t.count})</span>
                    <span className="tabular font-medium text-slate-900">{fmtINRShort(t.inr_equivalent_value)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-card border rounded-lg p-3.5" data-testid="dashboard-currency-summary-card">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Currency &amp; consolidated INR</span>
                <button onClick={() => nav("/orders?view=reports")} className="text-[11px] text-primary hover:underline">Full reports</button>
              </div>
              <div className="space-y-1 text-xs">
                {(oa.by_currency || []).slice(0, 4).map((c) => (
                  <div key={c.currency} className="flex justify-between gap-2">
                    <span className="font-mono text-slate-700">{c.currency} ({c.count})</span>
                    <span className="tabular text-slate-600 truncate">
                      {formatCurrencyAmount(c.currency, c.total_original_value ?? c.original_total ?? 0)} · <b className="text-slate-900">{fmtINRShort(c.inr_equivalent_value)}</b>
                    </span>
                  </div>
                ))}
                {(oa.by_currency || []).length === 0 && <div className="text-muted-foreground">No orders yet</div>}
              </div>
            </div>
          </div>
        </section>
      )}

      {fin?.visible && (
        <section className="mt-5" data-testid="dashboard-finance-strip">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Finance &mdash; expense claims</h2>
            <button onClick={() => nav("/expenses")} className="text-xs text-primary hover:underline inline-flex items-center gap-1" data-testid="dashboard-finance-open">
              Open expenses <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi icon={Clock} label="Pending approval" value={fin.pending_approval.count}
                 sub={fmtINRShort(fin.pending_approval.amount)}
                 tone="text-sky-700 bg-sky-50"
                 testId="finance-kpi-pending"
                 onClick={() => nav("/expenses?status=SUBMITTED")} />
            <Kpi icon={Wallet} label="Approved — unpaid" value={fin.approved_unpaid.count}
                 sub={fmtINRShort(fin.approved_unpaid.amount)}
                 tone="text-amber-700 bg-amber-50"
                 testId="finance-kpi-unpaid"
                 onClick={() => nav("/expenses?status=APPROVED")} />
            <Kpi icon={Banknote} label={`Reimbursed · ${fin.period_label}`} value={fin.this_month_reimbursed.count}
                 sub={fmtINRShort(fin.this_month_reimbursed.amount)}
                 tone="text-emerald-700 bg-emerald-50"
                 testId="finance-kpi-month"
                 onClick={() => nav("/expenses?status=REIMBURSED")} />
            <Kpi icon={Receipt} label="Rejected (need revision)" value={fin.rejected.count}
                 sub={fmtINRShort(fin.rejected.amount)}
                 tone="text-red-700 bg-red-50"
                 testId="finance-kpi-rejected"
                 onClick={() => nav("/expenses?status=REJECTED")} />
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mt-4">
        <div className="xl:col-span-2 bg-card border rounded-lg p-4" data-testid="dashboard-monthly-booking-chart">
          <div className="flex items-center justify-between mb-3">
            <div className="font-semibold text-sm">Monthly order booking</div>
            <div className="text-xs text-muted-foreground">{d.commercials ? "Consolidated INR Value (₹ lakh)" : "Number of orders"}</div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.monthly.map((m) => ({ ...m, v: d.commercials ? +(m.value / 1e5).toFixed(2) : m.count }))}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: axisTick }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: axisTick }} axisLine={false} tickLine={false} width={48} />
                <Tooltip formatter={(v) => (d.commercials ? [`₹${v} L (INR Eq.)`, "Booking"] : [v, "Orders"])} cursor={{ fill: cursorFill }} />
                <Bar dataKey="v" fill="hsl(188 78% 28%)" radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="bg-card border rounded-lg p-4" data-testid="dashboard-orders-by-status-chart">
          <div className="font-semibold text-sm mb-3">Orders by status</div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.by_status} layout="vertical" margin={{ left: 10 }}>
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis type="category" dataKey="status" tickFormatter={titleCase} tick={{ fontSize: 11, fill: axisTick }} width={92} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v) => [v, "Orders"]} labelFormatter={titleCase} cursor={{ fill: cursorFill }} />
                <Bar dataKey="count" radius={[0, 4, 4, 0]} maxBarSize={18}>
                  {d.by_status.map((s) => <Cell key={s.status} fill={STATUS_COLOR[s.status] || "#64748b"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mt-4">
        <div className="xl:col-span-2 bg-card border rounded-lg">
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <div className="font-semibold text-sm">Recent orders</div>
            <Link to="/orders" className="text-xs text-primary font-medium flex items-center gap-1" data-testid="dashboard-view-all-orders">View all<ArrowRight className="h-3 w-3" /></Link>
          </div>
          <div className="divide-y" data-testid="dashboard-recent-orders">
            {d.recent_orders.length === 0 && <div className="p-6 text-sm text-muted-foreground text-center">No orders visible to your department yet.</div>}
            {d.recent_orders.map((o) => {
              const curr = o.order_currency || o.currency || "INR";
              const totalVal = o.total_order_value ?? o.order_value;
              return (
                <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50" data-testid={`dashboard-order-${o.id}`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs text-slate-600">{o.order_no}</span>
                      {o.business_type && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">{o.business_type === "LOCAL" ? "Local" : `Export · ${o.country || ""}`}</span>}
                      {o.order_type && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-teal-50 text-teal-800">{o.order_type}</span>}
                    </div>
                    <div className="text-sm font-medium truncate">{o.project_name}</div>
                    <div className="text-xs text-muted-foreground truncate">{o.customer_name}</div>
                  </div>
                  {d.commercials && (
                    <div className="text-right hidden sm:block">
                      <div className="text-sm tabular font-medium">{formatCurrencyAmount(curr, totalVal)}</div>
                      {curr !== "INR" && o.inr_equivalent_value != null && (
                        <div className="text-[11px] text-muted-foreground tabular">≈ {fmtINRShort(o.inr_equivalent_value)}</div>
                      )}
                    </div>
                  )}
                  <StatusBadge status={o.status} />
                </Link>
              );
            })}
          </div>
          <div className="grid sm:grid-cols-2 border-t">
            <div className="p-4 sm:border-r">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Upcoming deliveries</div>
              {d.upcoming_deliveries.length === 0 ? <div className="text-sm text-muted-foreground">None scheduled</div> :
                d.upcoming_deliveries.map((o) => (
                  <Link key={o.id} to={`/orders/${o.id}`} className="flex justify-between text-sm py-1 hover:text-primary"><span className="truncate mr-2">{o.project_name}</span><span className="tabular text-muted-foreground whitespace-nowrap">{fmtDate(o.delivery_date)}</span></Link>
                ))}
            </div>
            <div className="p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Business segments</div>
              {d.by_segment.slice(0, 6).map((s) => (
                <div key={s.segment} className="flex justify-between text-sm py-1"><span className="truncate mr-2">{s.segment}</span><span className="tabular text-muted-foreground whitespace-nowrap">{d.commercials ? fmtINRShort(s.value) : `${s.count} orders`}</span></div>
              ))}
            </div>
          </div>
        </div>
        <div className="bg-card border rounded-lg">
          <div className="px-4 py-3 border-b font-semibold text-sm">Recent activity</div>
          <div className="px-4 max-h-[520px] overflow-y-auto scroll-thin" data-testid="dashboard-activity-feed"><ActivityFeed items={d.recent_activity} compact /></div>
        </div>
      </div>
    </div>
  );
}
