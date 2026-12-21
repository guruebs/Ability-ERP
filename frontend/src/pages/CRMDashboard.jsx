import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Users, ClipboardList, FileSpreadsheet, TrendingUp, ArrowRight, Download,
  AlertTriangle, Target, Flame, Layers, BarChart3, RotateCcw, FileCheck2,
} from "lucide-react";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useMeta } from "@/lib/meta";
import { useFY } from "@/lib/fy";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { PageHeader, Loading, StatusBadge, EmptyState } from "@/components/erp/common";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";
import { fmtINRShort, fmtINR, fmtDate, timeAgo } from "@/lib/format";

const STAGE_COLORS = {
  NEW: "bg-sky-500", CONTACTED: "bg-indigo-500", QUALIFIED: "bg-violet-500",
  CONVERTED: "bg-emerald-500", LOST: "bg-rose-500",
  DRAFT: "bg-slate-400", QUOTED: "bg-teal-500", WON: "bg-emerald-600",
};

const FY_MONTH_OPTIONS = [
  { value: "4", label: "Apr (M04)" },
  { value: "5", label: "May (M05)" },
  { value: "6", label: "Jun (M06)" },
  { value: "7", label: "Jul (M07)" },
  { value: "8", label: "Aug (M08)" },
  { value: "9", label: "Sep (M09)" },
  { value: "10", label: "Oct (M10)" },
  { value: "11", label: "Nov (M11)" },
  { value: "12", label: "Dec (M12)" },
  { value: "1", label: "Jan (M01)" },
  { value: "2", label: "Feb (M02)" },
  { value: "3", label: "Mar (M03)" },
];

const DEFAULT_FYS = ["2024-25", "2025-26", "2026-27", "2027-28"];

function PipelineBar({ data, total }) {
  if (!total) return <div className="text-sm text-muted-foreground">No data yet</div>;
  return (
    <div className="space-y-2" data-testid="pipeline-bar">
      {data.map((r) => {
        const pct = total ? Math.round((r.count / total) * 100) : 0;
        return (
          <div key={r.stage} className="flex items-center gap-3 text-sm">
            <div className="w-24 text-xs font-medium uppercase tracking-wide text-slate-600">{r.stage}</div>
            <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className={`h-full ${STAGE_COLORS[r.stage] || "bg-slate-400"}`} style={{ width: `${pct}%` }} />
            </div>
            <div className="w-12 text-right tabular-nums font-medium">{r.count}</div>
          </div>
        );
      })}
    </div>
  );
}

export default function CRMDashboard() {
  const { user, can } = useAuth();
  const meta = useMeta();
  const { fy: activeFy, years } = useFY();
  const [sp, setSp] = useSearchParams();

  const tab = ["performance", "targets"].includes(sp.get("tab")) ? sp.get("tab") : "overview";
  const setTab = (nextTab) => {
    const n = new URLSearchParams(sp);
    if (nextTab === "overview") n.delete("tab");
    else n.set("tab", nextTab);
    setSp(n, { replace: true });
  };

  // Overview data
  const [d, setD] = useState(null);
  const [drift, setDrift] = useState(null);
  const [tracker, setTracker] = useState(null);
  const [quickClose, setQuickClose] = useState(null);
  const [exporting, setExporting] = useState(false);

  // Enhanced Performance & Target Attainment filters
  const fyOptions = useMemo(() => {
    const list = (years || []).map((y) => y.code).filter(Boolean);
    return list.length ? list : DEFAULT_FYS;
  }, [years]);

  const [perfFilters, setPerfFilters] = useState({
    fy: "",
    quarter: "ALL",
    month: "ALL",
    salesperson_id: "all",
    business_segment: "all",
    industry: "all",
    revenue_type: "all",
  });

  useEffect(() => {
    setPerfFilters((prev) => (prev.fy ? prev : { ...prev, fy: activeFy || fyOptions[fyOptions.length - 2] || "2026-27" }));
  }, [activeFy, fyOptions]);

  const [perf, setPerf] = useState(null);
  const [perfLoading, setPerfLoading] = useState(false);

  // Historical classification audit & fix modal
  const [histSummary, setHistSummary] = useState(null);
  const [histOpen, setHistOpen] = useState(false);
  const [histEdits, setHistEdits] = useState({});
  const [histReason, setHistReason] = useState("Controlled historical classification backfill");
  const [histBusy, setHistBusy] = useState(false);

  const isMgmtOrSalesHead = useMemo(() => {
    const dept = String(user?.department?.code || "").toUpperCase();
    const roleLevel = String(user?.role?.level || "").toUpperCase();
    const roleName = String(user?.role?.name || "");
    return ["MGT", "ITA"].includes(dept) || ["ADMIN", "HEAD", "MANAGER"].includes(roleLevel) || ["Managing Director", "System Administrator", "Sales Head"].includes(roleName);
  }, [user]);

  useEffect(() => {
    api.get("/crm/dashboard").then((r) => setD(r.data)).catch((e) => toast.error(errText(e)));
    api.get("/crm/cost-drift").then((r) => setDrift(r.data)).catch(() => setDrift(null));
    api.get("/crm/target-tracker").then((r) => setTracker(r.data)).catch(() => setTracker(null));
    api.get("/crm/quick-close").then((r) => setQuickClose(r.data)).catch(() => setQuickClose(null));
    if (isMgmtOrSalesHead) {
      api.get("/crm/historical-classification").then((r) => setHistSummary(r.data)).catch(() => setHistSummary(null));
    }
  }, [isMgmtOrSalesHead]);

  const perfParams = useMemo(() => {
    if (!perfFilters.fy) return null;
    const p = { fy: perfFilters.fy };
    if (perfFilters.quarter !== "ALL") p.quarter = perfFilters.quarter;
    if (perfFilters.month !== "ALL") p.month = perfFilters.month;
    if (perfFilters.salesperson_id !== "all") p.salesperson_id = perfFilters.salesperson_id;
    if (perfFilters.business_segment !== "all") p.business_segment = perfFilters.business_segment;
    if (perfFilters.industry !== "all") p.industry = perfFilters.industry;
    if (perfFilters.revenue_type !== "all") p.revenue_type = perfFilters.revenue_type;
    return p;
  }, [perfFilters]);

  const loadPerf = useCallback(async () => {
    if (!perfParams) return;
    setPerfLoading(true);
    try {
      const r = await api.get("/crm/sales-performance", { params: perfParams });
      setPerf(r.data);
    } catch (e) {
      toast.error(errText(e, "Failed to load sales performance analytics"));
    } finally {
      setPerfLoading(false);
    }
  }, [perfParams]);

  useEffect(() => {
    if (tab !== "overview") {
      loadPerf();
    }
  }, [tab, loadPerf]);

  const resetPerfFilters = () => {
    setPerfFilters({
      fy: activeFy || fyOptions[fyOptions.length - 2] || "2026-27",
      quarter: "ALL",
      month: "ALL",
      salesperson_id: "all",
      business_segment: "all",
      industry: "all",
      revenue_type: "all",
    });
  };

  const exportPdf = async () => {
    setExporting(true);
    try {
      const r = await api.get("/crm/export-pdf", { responseType: "blob" });
      const blob = new Blob([r.data], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const cd = r.headers["content-disposition"] || "";
      const m = /filename=([^;]+)/.exec(cd);
      a.download = m ? m[1].trim() : "CRM_Board_Pack.pdf";
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      toast.success("CRM board pack downloaded");
    } catch (e) { toast.error(errText(e, "Unable to export PDF")); }
    setExporting(false);
  };

  const submitHistoricalFixes = async () => {
    const updates = [];
    for (const item of histSummary?.items || []) {
      const key = `${item.entity_type}:${item.id}`;
      const ed = histEdits[key];
      if (!ed) continue;
      if (ed.business_segment || ed.industry || ed.revenue_type) {
        updates.push({
          entity_type: item.entity_type,
          id: item.id,
          business_segment: ed.business_segment || undefined,
          industry: ed.industry || undefined,
          revenue_type: ed.revenue_type || undefined,
          reason: histReason.trim() || "Historical classification correction",
        });
      }
    }
    if (!updates.length) {
      toast.error("Assign at least one Business Segment, Industry, or Revenue Type before saving");
      return;
    }
    setHistBusy(true);
    try {
      const r = await api.post("/crm/historical-classification/fix", { updates });
      toast.success(`Updated ${r.data.updated_count || updates.length} historical record(s)`);
      setHistEdits({});
      setHistOpen(false);
      const [hRes] = await Promise.all([
        api.get("/crm/historical-classification"),
        loadPerf(),
      ]);
      setHistSummary(hRes.data);
    } catch (e) {
      toast.error(errText(e, "Failed to update historical records"));
    } finally {
      setHistBusy(false);
    }
  };

  if (!d) return <Loading text="Loading CRM pipeline…" />;
  const leadTotal = d.lead_pipeline.reduce((s, x) => s + x.count, 0);
  const enqTotal = d.enquiry_pipeline.reduce((s, x) => s + x.count, 0);

  const FilterToolbar = () => (
    <div className="bg-card border rounded-lg p-3 flex flex-wrap gap-2 items-center" data-testid="crm-perf-filters">
      <Select value={perfFilters.fy} onValueChange={(v) => setPerfFilters((p) => ({ ...p, fy: v }))}>
        <SelectTrigger className="w-32 h-9" data-testid="perf-filter-fy"><SelectValue /></SelectTrigger>
        <SelectContent>{fyOptions.map((c) => <SelectItem key={c} value={c}>FY {c}</SelectItem>)}</SelectContent>
      </Select>
      <Select value={perfFilters.quarter} onValueChange={(v) => setPerfFilters((p) => ({ ...p, quarter: v, month: v === "ALL" ? p.month : "ALL" }))}>
        <SelectTrigger className="w-28 h-9" data-testid="perf-filter-quarter"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All Qtrs</SelectItem>
          <SelectItem value="Q1">Q1 (Apr–Jun)</SelectItem>
          <SelectItem value="Q2">Q2 (Jul–Sep)</SelectItem>
          <SelectItem value="Q3">Q3 (Oct–Dec)</SelectItem>
          <SelectItem value="Q4">Q4 (Jan–Mar)</SelectItem>
        </SelectContent>
      </Select>
      <Select value={perfFilters.month} onValueChange={(v) => setPerfFilters((p) => ({ ...p, month: v, quarter: v === "ALL" ? p.quarter : "ALL" }))}>
        <SelectTrigger className="w-36 h-9" data-testid="perf-filter-month"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All Months</SelectItem>
          {FY_MONTH_OPTIONS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {isMgmtOrSalesHead && (
        <Select value={perfFilters.salesperson_id} onValueChange={(v) => setPerfFilters((p) => ({ ...p, salesperson_id: v }))}>
          <SelectTrigger className="w-48 h-9" data-testid="perf-filter-sp"><SelectValue placeholder="All salespersons" /></SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="all">All salespersons</SelectItem>
            {(meta?.users || []).map((u) => (
              <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <div className="w-56">
        <SegmentSelect
          includeAll
          allowInactive
          value={perfFilters.business_segment}
          onValueChange={(v) => setPerfFilters((p) => ({ ...p, business_segment: v }))}
          testId="perf-filter-segment"
        />
      </div>
      <Select value={perfFilters.industry} onValueChange={(v) => setPerfFilters((p) => ({ ...p, industry: v }))}>
        <SelectTrigger className="w-44 h-9" data-testid="perf-filter-industry"><SelectValue placeholder="All industries" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All industries</SelectItem>
          {(perf?.available_industries || []).map((ind) => <SelectItem key={ind} value={ind}>{ind}</SelectItem>)}
        </SelectContent>
      </Select>
      <div className="w-44">
        <RevenueTypeSelect
          includeAll
          value={perfFilters.revenue_type}
          onValueChange={(v) => setPerfFilters((p) => ({ ...p, revenue_type: v }))}
          testId="perf-filter-revenue-type"
        />
      </div>
      <Button type="button" variant="ghost" size="sm" onClick={resetPerfFilters} data-testid="perf-filter-reset">
        <RotateCcw className="h-3.5 w-3.5 mr-1" />Reset
      </Button>
      <div className="ml-auto flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => downloadFile("/crm/sales-performance/export.xlsx", perfParams || {}, `ability_sales_performance_${perfFilters.fy || "all"}.xlsx`)}
          data-testid="perf-export-xlsx-btn"
        >
          <Download className="h-3.5 w-3.5 mr-1.5" />Export Excel
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Phase 2 — CRM &amp; Sales Analytics"
        title="CRM &amp; Sales Performance"
        subtitle="Leads, enquiries, quotations, invoicing, collections, business segment attribution, and manual target attainment."
      >
        {can("settings.view") && (
          <Button asChild variant="outline" data-testid="crm-segments-link">
            <Link to="/admin/settings?tab=segments"><Layers className="h-4 w-4 mr-1.5" />Business Segments</Link>
          </Button>
        )}
        <Button asChild variant="outline" data-testid="crm-sales-targets-link">
          <Link to="/sales-targets"><Target className="h-4 w-4 mr-1.5" />Sales Targets</Link>
        </Button>
        <Button onClick={exportPdf} disabled={exporting} variant="outline" data-testid="crm-export-pdf-button">
          <Download className="h-4 w-4 mr-1.5" />{exporting ? "Preparing…" : "Export board PDF"}
        </Button>
        <Button asChild variant="outline" data-testid="crm-leads-link"><Link to="/crm/leads">Leads</Link></Button>
        <Button asChild variant="outline" data-testid="crm-enquiries-link"><Link to="/crm/enquiries">Enquiries</Link></Button>
        <Button asChild data-testid="crm-quotations-link"><Link to="/quotations">Quotations</Link></Button>
      </PageHeader>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="crm-tab-overview">Pipeline Overview</TabsTrigger>
          <TabsTrigger value="performance" data-testid="crm-tab-performance">
            <BarChart3 className="h-3.5 w-3.5 mr-1.5" />Sales Performance
          </TabsTrigger>
          <TabsTrigger value="targets" data-testid="crm-tab-targets">
            <Target className="h-3.5 w-3.5 mr-1.5" />Targets &amp; Attainment
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: EXISTING PIPELINE OVERVIEW */}
        <TabsContent value="overview" className="mt-4">
          {quickClose && quickClose.quotation && quickClose.gap > 0 && (
            <div className="mb-4 rounded-lg border border-amber-300 bg-gradient-to-r from-amber-50 to-rose-50 p-4" data-testid="crm-quick-close">
              <div className="flex flex-wrap items-center gap-4 justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-full bg-amber-500 flex items-center justify-center shrink-0"><Flame className="h-4 w-4 text-white" /></div>
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-amber-900">Today's quick-close — {fmtINRShort(quickClose.gap)} still to hit your target</div>
                    <div className="text-xs text-amber-900/80 mt-0.5">Focus on <b className="text-amber-900" data-testid="quick-close-quotation-no">{quickClose.quotation.quotation_no}</b> — {quickClose.quotation.project_name} • {fmtINRShort(quickClose.quotation.grand_total)} @ {quickClose.quotation.confidence_pct}% confidence{quickClose.quotation.stale_days > 5 && <span className="text-rose-700 font-semibold"> • ⚠ no update for {quickClose.quotation.stale_days} days</span>}</div>
                  </div>
                </div>
                <Button asChild variant="outline" className="border-amber-400 hover:bg-amber-100" data-testid="quick-close-open">
                  <Link to={`/quotations?id=${quickClose.quotation.id}`}>Open quotation <ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
                </Button>
              </div>
            </div>
          )}
          {tracker && tracker.target > 0 && (
            <Card className="mb-5 border-primary/30" data-testid="crm-target-tracker">
              <CardHeader className="flex flex-row items-start justify-between pb-3">
                <div>
                  <CardTitle className="text-sm flex items-center gap-2"><Target className="h-4 w-4 text-primary" />Target tracker — {tracker.month_label}</CardTitle>
                  <div className="text-xs text-muted-foreground mt-1">Won month-to-date against your monthly target. Open quotations below are ranked by weighted value until the gap is covered.</div>
                </div>
                <div className="flex gap-6 text-right">
                  <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">Target</div><div className="text-xl font-bold tabular-nums text-primary" data-testid="target-tracker-target">{fmtINRShort(tracker.target)}</div></div>
                  <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">Won MTD</div><div className={`text-xl font-bold tabular-nums ${tracker.attainment_pct >= 100 ? "text-emerald-700" : tracker.attainment_pct >= 60 ? "text-amber-700" : "text-rose-700"}`}>{fmtINRShort(tracker.won_mtd)} <span className="text-xs">({tracker.attainment_pct}%)</span></div></div>
                  <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">Still needed</div><div className="text-xl font-bold tabular-nums text-rose-700" data-testid="target-tracker-gap">{fmtINRShort(tracker.gap)}</div></div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="h-3 rounded-full bg-slate-100 overflow-hidden mb-3">
                  <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, tracker.attainment_pct)}%` }} />
                </div>
                {tracker.open_quotations.length > 0 && (
                  <>
                    <div className="text-[11px] uppercase tracking-wide text-slate-600 font-semibold mb-1">Open quotations to close the gap ({tracker.critical_path_count} on critical path)</div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm" data-testid="target-tracker-table">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                            <th className="text-left py-2 pr-3">Quotation</th>
                            <th className="text-left py-2 pr-3">Project</th>
                            <th className="text-left py-2">Status</th>
                            <th className="text-right py-2 px-3">Value</th>
                            <th className="text-right py-2 px-3">Weighted</th>
                            <th className="text-right py-2 pl-3">Confidence</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tracker.open_quotations.slice(0, 6).map((o) => (
                            <tr key={o.quotation_id} className={`border-b last:border-b-0 ${o.on_critical_path ? "bg-emerald-50/40" : ""}`} data-testid={`target-row-${o.quotation_id}`}>
                              <td className="py-2 pr-3 font-mono text-xs">{o.quotation_no}{o.on_critical_path && <span className="ml-1 text-[9px] font-semibold text-emerald-700 bg-emerald-100 px-1 py-0.5 rounded">CRITICAL PATH</span>}</td>
                              <td className="py-2 pr-3 truncate max-w-[280px]">{o.project_name}</td>
                              <td className="py-2"><StatusBadge status={o.status} /></td>
                              <td className="py-2 px-3 text-right tabular-nums">{fmtINRShort(o.grand_total)}</td>
                              <td className="py-2 px-3 text-right tabular-nums font-medium text-emerald-700">{fmtINRShort(o.weighted_value)}</td>
                              <td className="py-2 pl-3 text-right text-xs">{o.confidence_pct}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          )}
          {drift && drift.at_risk_count > 0 && (
            <Card className="mb-5 border-amber-300 bg-amber-50/40" data-testid="crm-cost-drift-card">
              <CardHeader className="flex flex-row items-start justify-between pb-3">
                <div>
                  <CardTitle className="text-sm flex items-center gap-2 text-amber-900"><AlertTriangle className="h-4 w-4 text-amber-700" />Cost drift — {drift.at_risk_count} live quotation{drift.at_risk_count === 1 ? "" : "s"} at risk</CardTitle>
                  <div className="text-xs text-amber-900/80 mt-1">Frozen BOM cost has moved OR current margin is below the {drift.threshold_pct}% floor. Review before dispatch or new orders.</div>
                </div>
                <Button asChild variant="outline" size="sm"><Link to="/purchase/boms" data-testid="crm-cost-drift-review">Review BOMs</Link></Button>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" data-testid="crm-cost-drift-table">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-wide text-amber-900/80 border-b border-amber-200">
                        <th className="text-left py-2 pr-4">Quotation</th>
                        <th className="text-left py-2 pr-4">Project</th>
                        <th className="text-right py-2 px-3">Sell</th>
                        <th className="text-right py-2 px-3">Cost at freeze</th>
                        <th className="text-right py-2 px-3">Live cost</th>
                        <th className="text-right py-2 px-3">Live margin</th>
                        <th className="text-right py-2 pl-3">Severity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drift.at_risk.slice(0, 8).map((r) => {
                        const sev = r.severity === "HIGH" ? "bg-rose-600 text-white" : r.severity === "MEDIUM" ? "bg-amber-500 text-white" : "bg-slate-300 text-slate-900";
                        const mCls = r.live.margin_pct < drift.threshold_pct ? "text-rose-700 font-semibold" : "text-slate-700";
                        return (
                          <tr key={r.quotation_id} className="border-b border-amber-100/70 last:border-b-0" data-testid={`crm-cost-drift-row-${r.quotation_id}`}>
                            <td className="py-2 pr-4 font-mono text-xs text-slate-800">{r.quotation_no}</td>
                            <td className="py-2 pr-4 truncate max-w-[280px]">{r.project_name || "—"}</td>
                            <td className="py-2 px-3 text-right tabular-nums">{fmtINRShort(r.grand_total)}</td>
                            <td className="py-2 px-3 text-right tabular-nums">{fmtINRShort(r.snapshot.cost)}</td>
                            <td className={`py-2 px-3 text-right tabular-nums ${r.cost_drift > 0 ? "text-rose-700 font-semibold" : ""}`}>{fmtINRShort(r.live.cost)}{r.cost_drift !== 0 && <span className="text-[10px] ml-1">({r.cost_drift > 0 ? "+" : ""}{fmtINRShort(r.cost_drift)})</span>}</td>
                            <td className={`py-2 px-3 text-right tabular-nums ${mCls}`}>{fmtINRShort(r.live.margin)} <span className="text-xs">({r.live.margin_pct}%)</span></td>
                            <td className="py-2 pl-3 text-right"><span className={`inline-block text-[10px] px-2 py-0.5 rounded font-semibold ${sev}`}>{r.severity}</span></td>
                          </tr>
                        );
                      })}
                      {drift.at_risk.length > 8 && <tr><td colSpan={7} className="pt-2 text-xs text-amber-800/80 text-center">+ {drift.at_risk.length - 8} more…</td></tr>}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-5">
            <Card data-testid="crm-kpi-leads">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total Leads</div>
                  <Users className="h-4 w-4 text-primary" />
                </div>
                <div className="text-3xl font-semibold mt-2 tabular-nums">{leadTotal}</div>
                <div className="text-xs text-muted-foreground mt-1">Open value {fmtINRShort(d.open_lead_value)}</div>
              </CardContent>
            </Card>
            <Card data-testid="crm-kpi-enquiries">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Enquiries</div>
                  <ClipboardList className="h-4 w-4 text-primary" />
                </div>
                <div className="text-3xl font-semibold mt-2 tabular-nums">{enqTotal}</div>
                <div className="text-xs text-muted-foreground mt-1">Open value {fmtINRShort(d.open_enquiry_value)}</div>
              </CardContent>
            </Card>
            <Card data-testid="crm-kpi-pipeline">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pipeline Value</div>
                  <TrendingUp className="h-4 w-4 text-primary" />
                </div>
                <div className="text-3xl font-semibold mt-2 tabular-nums">{fmtINRShort(d.open_lead_value + d.open_enquiry_value)}</div>
                <div className="text-xs text-muted-foreground mt-1">Leads + open enquiries</div>
              </CardContent>
            </Card>
            <Card data-testid="crm-kpi-converted">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Converted</div>
                  <FileSpreadsheet className="h-4 w-4 text-primary" />
                </div>
                <div className="text-3xl font-semibold mt-2 tabular-nums">{d.lead_pipeline.find((x) => x.stage === "CONVERTED")?.count || 0}</div>
                <div className="text-xs text-muted-foreground mt-1">Leads turned into enquiries</div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
            <Card data-testid="crm-lead-pipeline">
              <CardHeader><CardTitle className="text-sm">Lead Pipeline</CardTitle></CardHeader>
              <CardContent><PipelineBar data={d.lead_pipeline} total={leadTotal} /></CardContent>
            </Card>
            <Card data-testid="crm-enq-pipeline">
              <CardHeader><CardTitle className="text-sm">Enquiry Pipeline</CardTitle></CardHeader>
              <CardContent><PipelineBar data={d.enquiry_pipeline} total={enqTotal} /></CardContent>
            </Card>
          </div>

          {d.insights && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mb-5">
              <Card data-testid="crm-insight-winrate">
                <CardHeader><CardTitle className="text-sm">Win rate</CardTitle></CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2"><div className="text-4xl font-semibold tabular-nums text-emerald-700">{d.insights.win_rate}%</div><div className="text-xs text-muted-foreground">({d.insights.won_count} won / {d.insights.decided_count} decided)</div></div>
                  <div className="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, d.insights.win_rate)}%` }} />
                  </div>
                  <div className="text-xs text-muted-foreground mt-2">{d.insights.lost_count} lost</div>
                </CardContent>
              </Card>
              <Card data-testid="crm-insight-avg-deal">
                <CardHeader><CardTitle className="text-sm">Average deal size</CardTitle></CardHeader>
                <CardContent>
                  <div className="text-4xl font-semibold tabular-nums text-primary">{fmtINRShort(d.insights.avg_deal_size)}</div>
                  <div className="text-xs text-muted-foreground mt-1">Total won value {fmtINRShort(d.insights.won_value)}</div>
                </CardContent>
              </Card>
              <Card data-testid="crm-insight-conv-time">
                <CardHeader><CardTitle className="text-sm">Average conversion time</CardTitle></CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2"><div className="text-4xl font-semibold tabular-nums">{d.insights.avg_conversion_days}</div><div className="text-sm text-muted-foreground">days</div></div>
                  <div className="text-xs text-muted-foreground mt-1">From enquiry creation to WIN</div>
                </CardContent>
              </Card>
            </div>
          )}

          {d.insights?.leaderboard?.length > 0 && (
            <Card className="mb-5" data-testid="crm-leaderboard">
              <CardHeader><CardTitle className="text-sm">Top sales owners (by won value)</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {d.insights.leaderboard.map((row, i) => (
                  <div key={i} className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-slate-50">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-6 h-6 rounded-full bg-primary/10 text-primary font-semibold text-xs flex items-center justify-center shrink-0">{i + 1}</div>
                      <div className="font-medium text-sm truncate">{row.owner?.full_name || "—"}</div>
                    </div>
                    <div className="flex items-center gap-4 text-sm tabular-nums">
                      <span className="text-xs text-muted-foreground">{row.won_count} wins</span>
                      <span className="font-semibold text-emerald-700">{fmtINRShort(row.won_value)}</span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {d.forecast && (
            <Card className="mb-5" data-testid="crm-forecast">
              <CardHeader className="flex flex-row items-start justify-between pb-3">
                <div>
                  <CardTitle className="text-sm">Pipeline forecast vs target — next {d.forecast.months} months</CardTitle>
                  <div className="text-xs text-muted-foreground mt-1">
                    Weighted by stage × historical win rate ({d.forecast.win_rate}%). Avg deal {fmtINRShort(d.forecast.avg_deal_size)}.
                  </div>
                </div>
                <div className="flex gap-6 text-right">
                  <div>
                    <div className="text-xs font-semibold uppercase text-muted-foreground">Total forecast</div>
                    <div className="text-xl font-bold text-emerald-700 tabular-nums">{fmtINRShort(d.forecast.total_forecast)}</div>
                  </div>
                  {d.forecast.total_target > 0 && (
                    <div data-testid="crm-forecast-target">
                      <div className="text-xs font-semibold uppercase text-muted-foreground">Target</div>
                      <div className="text-xl font-bold text-primary tabular-nums">{fmtINRShort(d.forecast.total_target)}</div>
                      <div className={`text-[11px] font-medium mt-0.5 ${d.forecast.total_attainment_pct >= 100 ? "text-emerald-700" : d.forecast.total_attainment_pct >= 60 ? "text-amber-700" : "text-rose-700"}`}>
                        {d.forecast.total_attainment_pct}% of target
                      </div>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {(() => {
                  const max = Math.max(...d.forecast.buckets.map((b) => Math.max(b.open_value, b.forecast_value, b.target_value || 0)), 1);
                  const hasTargets = d.forecast.buckets.some((b) => b.target_value > 0);
                  return (
                    <div className="space-y-2" data-testid="forecast-chart">
                      {d.forecast.buckets.map((b, i) => {
                        const att = b.attainment_pct || 0;
                        const attCls = att >= 100 ? "text-emerald-700" : att >= 60 ? "text-amber-700" : "text-rose-700";
                        const targetPct = b.target_value ? (b.target_value / max) * 100 : 0;
                        return (
                          <div key={i} className="grid grid-cols-12 gap-2 items-center text-xs" data-testid={`forecast-bucket-${b.month}`}>
                            <div className="col-span-2 font-medium text-slate-700">{b.label}</div>
                            <div className="col-span-6 relative h-7 bg-slate-50 rounded overflow-hidden border">
                              <div className="absolute inset-y-0 left-0 bg-primary/15 border-r border-primary/30" style={{ width: `${(b.open_value / max) * 100}%` }} title={`Open value: ${fmtINRShort(b.open_value)}`} />
                              <div className="absolute inset-y-0 left-0 bg-emerald-500/80" style={{ width: `${(b.forecast_value / max) * 100}%` }} title={`Weighted forecast: ${fmtINRShort(b.forecast_value)}`} />
                              {b.target_value > 0 && (
                                <div className="absolute top-0 bottom-0 w-[3px] bg-rose-500 shadow z-10" style={{ left: `calc(${targetPct}% - 1.5px)` }} title={`Target: ${fmtINRShort(b.target_value)}`}>
                                  <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2 h-2 rotate-45 bg-rose-500" />
                                </div>
                              )}
                            </div>
                            <div className="col-span-2 text-right tabular-nums font-semibold text-emerald-700">{fmtINRShort(b.forecast_value)}</div>
                            <div className="col-span-1 text-right tabular-nums text-slate-700">{b.target_value > 0 ? fmtINRShort(b.target_value) : "—"}</div>
                            <div className={`col-span-1 text-right tabular-nums font-medium ${attCls}`}>{b.target_value > 0 ? `${att}%` : "—"}</div>
                          </div>
                        );
                      })}
                      <div className="grid grid-cols-12 gap-2 text-[10px] text-muted-foreground uppercase tracking-wide pt-1 border-t">
                        <div className="col-span-2">Month</div>
                        <div className="col-span-6">Forecast progress</div>
                        <div className="col-span-2 text-right">Forecast</div>
                        <div className="col-span-1 text-right">Target</div>
                        <div className="col-span-1 text-right">Attain.</div>
                      </div>
                      <div className="flex items-center gap-4 text-[11px] text-muted-foreground mt-2 pl-[16.67%]">
                        <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-primary/15 border border-primary/30 inline-block" />Open value</span>
                        <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-emerald-500 inline-block" />Weighted forecast</span>
                        {hasTargets && <span className="inline-flex items-center gap-1" data-testid="forecast-target-legend"><span className="w-[3px] h-3 bg-rose-500 inline-block" />Monthly target</span>}
                      </div>
                      {!hasTargets && (
                        <div className="text-xs mt-2 bg-sky-50 border border-sky-200 rounded px-3 py-2" data-testid="forecast-no-target">
                          Set monthly sales targets in <Link to="/sales-targets" className="font-semibold underline">Sales Targets</Link> or System Configuration to overlay the target line on this chart.
                        </div>
                      )}
                      {d.forecast.unscheduled.value > 0 && (
                        <div className="text-xs mt-2 bg-amber-50 border border-amber-200 rounded px-3 py-2" data-testid="forecast-unscheduled">
                          ⚠ Unscheduled enquiry value (no closure date or past): <b>{fmtINRShort(d.forecast.unscheduled.value)}</b> across {d.forecast.unscheduled.count} enquiries.
                        </div>
                      )}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between"><CardTitle className="text-sm">Recent Leads</CardTitle>
                <Button variant="ghost" size="sm" asChild><Link to="/crm/leads" className="text-xs">View all <ArrowRight className="h-3 w-3 ml-1 inline" /></Link></Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {d.recent_leads.length === 0 ? <EmptyState icon={Users} title="No leads yet" text="Create your first lead to start the pipeline." /> : d.recent_leads.map((l) => (
                  <Link key={l.id} to={`/crm/leads?open=${l.id}`} className="flex items-center justify-between py-2 border-b last:border-b-0 hover:bg-slate-50 rounded px-2" data-testid={`crm-recent-lead-${l.id}`}>
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">{l.company_name}</div>
                      <div className="text-[11px] text-muted-foreground">{l.lead_no} · {l.business_segment || l.city || "—"} · {timeAgo(l.created_at)}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm tabular-nums font-medium">{fmtINRShort(l.expected_value)}</span>
                      <StatusBadge status={l.stage} />
                    </div>
                  </Link>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between"><CardTitle className="text-sm">Recent Enquiries</CardTitle>
                <Button variant="ghost" size="sm" asChild><Link to="/crm/enquiries" className="text-xs">View all <ArrowRight className="h-3 w-3 ml-1 inline" /></Link></Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {d.recent_enquiries.length === 0 ? <EmptyState icon={ClipboardList} title="No enquiries yet" text="Convert a lead or create one directly." /> : d.recent_enquiries.map((e) => (
                  <Link key={e.id} to={`/crm/enquiries?open=${e.id}`} className="flex items-center justify-between py-2 border-b last:border-b-0 hover:bg-slate-50 rounded px-2" data-testid={`crm-recent-enq-${e.id}`}>
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">{e.project_name}</div>
                      <div className="text-[11px] text-muted-foreground">{e.enquiry_no} · {e.customer_name} · {e.business_segment || fmtDate(e.enquiry_date)}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm tabular-nums font-medium">{fmtINRShort(e.expected_value)}</span>
                      <StatusBadge status={e.stage} />
                    </div>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: MANAGEMENT SALES PERFORMANCE */}
        <TabsContent value="performance" className="mt-4 space-y-4" data-testid="crm-performance-panel">
          <FilterToolbar />

          {isMgmtOrSalesHead && histSummary && histSummary.total > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3" data-testid="crm-historical-banner">
              <div className="text-xs text-amber-900">
                <b>{histSummary.total} historical record(s)</b> across Leads, Enquiries, Quotations, Orders, AMCs, or Service Orders are missing Business Segment, Industry, or Revenue Type classification.
              </div>
              <Button size="sm" variant="outline" className="border-amber-400 bg-white" onClick={() => setHistOpen(true)} data-testid="crm-open-historical-fix">
                <FileCheck2 className="h-3.5 w-3.5 mr-1.5" />Review &amp; Classify Historical Data
              </Button>
            </div>
          )}

          {perfLoading && !perf ? (
            <Loading text="Calculating Sales Performance…" />
          ) : perf ? (
            <>
              {/* 8 Sales Performance KPIs */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="perf-kpis">
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total Leads</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{perf.sales_performance.total_leads}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total Enquiries</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{perf.sales_performance.total_enquiries}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total Quotations</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{perf.sales_performance.total_quotations}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total Orders &amp; Value</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-primary">{perf.sales_performance.total_orders}</div>
                  <div className="text-xs text-muted-foreground tabular-nums">{fmtINRShort(perf.sales_performance.total_order_value)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total Invoiced Value</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{fmtINRShort(perf.sales_performance.total_invoiced_value)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total Collection</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700">{fmtINRShort(perf.sales_performance.total_collection)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Open Pipeline</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{fmtINRShort(perf.sales_performance.open_pipeline)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Weighted Pipeline</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-indigo-700">{fmtINRShort(perf.sales_performance.weighted_pipeline)}</div>
                </div>
              </div>

              {/* Segment-wise Performance Matrix */}
              <div className="bg-card border rounded-lg overflow-hidden" data-testid="perf-segment-table">
                <div className="px-4 py-3 border-b bg-slate-50 font-semibold text-sm">
                  Business Segment-wise Performance
                </div>
                {(perf.segment_performance || []).length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No records match the current filters.</div>
                ) : (
                  <div className="overflow-x-auto max-h-96 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Business Segment</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead className="text-right">Leads</TableHead>
                          <TableHead className="text-right">Enquiries</TableHead>
                          <TableHead className="text-right">Quotes</TableHead>
                          <TableHead className="text-right">Orders</TableHead>
                          <TableHead className="text-right">Order Value</TableHead>
                          <TableHead className="text-right">Invoiced</TableHead>
                          <TableHead className="text-right">Collection</TableHead>
                          <TableHead className="text-right">Open Pipeline</TableHead>
                          <TableHead className="text-right">Weighted Pipeline</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {perf.segment_performance.map((r) => (
                          <TableRow key={r.business_segment}>
                            <TableCell className="font-medium text-xs whitespace-nowrap">{r.business_segment}</TableCell>
                            <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{r.category}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.leads}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.enquiries}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.quotations}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-medium">{r.orders}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINRShort(r.order_value)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{fmtINRShort(r.invoiced_value)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-emerald-700">{fmtINRShort(r.collection)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{fmtINRShort(r.open_pipeline)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-indigo-700">{fmtINRShort(r.weighted_pipeline)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>

              {/* Salesperson Scorecard */}
              <div className="bg-card border rounded-lg overflow-hidden" data-testid="perf-salesperson-table">
                <div className="px-4 py-3 border-b bg-slate-50 font-semibold text-sm">
                  Salesperson Performance Scorecard
                </div>
                {(perf.salesperson_scorecard || []).length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No salesperson activity for selected filters.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Salesperson</TableHead>
                          <TableHead>Dept</TableHead>
                          <TableHead className="text-right">Leads</TableHead>
                          <TableHead className="text-right">Enquiries</TableHead>
                          <TableHead className="text-right">Quotes</TableHead>
                          <TableHead className="text-right">Orders</TableHead>
                          <TableHead className="text-right">Order Value</TableHead>
                          <TableHead className="text-right">Invoiced</TableHead>
                          <TableHead className="text-right">Collection</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {perf.salesperson_scorecard.map((s, idx) => (
                          <TableRow key={s.salesperson_id || idx}>
                            <TableCell className="font-medium text-xs">{s.salesperson_name}</TableCell>
                            <TableCell className="text-xs font-mono text-muted-foreground">{s.department}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{s.leads}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{s.enquiries}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{s.quotations}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-medium">{s.orders}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINRShort(s.order_value)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{fmtINRShort(s.invoiced_value)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-emerald-700">{fmtINRShort(s.collection)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>

              {/* Industry & Revenue Type Separation Breakdowns */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-card border rounded-lg overflow-hidden" data-testid="perf-industry-table">
                  <div className="px-4 py-3 border-b bg-slate-50 font-semibold text-sm">
                    Customer Industry Breakdown
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Customer Industry</TableHead>
                          <TableHead className="text-right">Leads / Enq</TableHead>
                          <TableHead className="text-right">Orders</TableHead>
                          <TableHead className="text-right">Order Value</TableHead>
                          <TableHead className="text-right">Collection</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(perf.industry_breakdown || []).map((r) => (
                          <TableRow key={r.industry}>
                            <TableCell className="text-xs font-medium">{r.industry}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.leads} / {r.enquiries}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.orders}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINRShort(r.order_value)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-emerald-700">{fmtINRShort(r.collection)}</TableCell>
                          </TableRow>
                        ))}
                        {(perf.industry_breakdown || []).length === 0 && (
                          <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-4 text-xs">No data</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                <div className="bg-card border rounded-lg overflow-hidden" data-testid="perf-revenue-type-table">
                  <div className="px-4 py-3 border-b bg-slate-50 font-semibold text-sm">
                    Revenue Type Breakdown
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Revenue Type</TableHead>
                          <TableHead className="text-right">Leads / Enq</TableHead>
                          <TableHead className="text-right">Orders</TableHead>
                          <TableHead className="text-right">Order Value</TableHead>
                          <TableHead className="text-right">Collection</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(perf.revenue_type_breakdown || []).map((r) => (
                          <TableRow key={r.revenue_type}>
                            <TableCell className="text-xs font-medium">{r.revenue_type}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.leads} / {r.enquiries}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{r.orders}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINRShort(r.order_value)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-emerald-700">{fmtINRShort(r.collection)}</TableCell>
                          </TableRow>
                        ))}
                        {(perf.revenue_type_breakdown || []).length === 0 && (
                          <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-4 text-xs">No data</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </TabsContent>

        {/* TAB 3: TARGETS & ATTAINMENT */}
        <TabsContent value="targets" className="mt-4 space-y-4" data-testid="crm-targets-panel">
          <FilterToolbar />

          {perfLoading && !perf ? (
            <Loading text="Calculating Target Attainment…" />
          ) : perf ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3" data-testid="targets-kpis">
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Annual Target</div>
                  <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(perf.target_performance.annual_target)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Quarterly Target ({perf.target_performance.active_quarter})</div>
                  <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(perf.target_performance.quarterly_target)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Monthly Target (M{String(perf.target_performance.active_month).padStart(2, "0")})</div>
                  <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(perf.target_performance.monthly_target)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Actual Achievement</div>
                  <div className="mt-1 text-xl font-semibold tabular-nums text-primary">{fmtINRShort(perf.target_performance.actual_achievement)}</div>
                  <div className="text-[10px] text-muted-foreground">Period Target: {fmtINRShort(perf.target_performance.period_target)}</div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Achievement %</div>
                  <div className={`mt-1 text-xl font-semibold tabular-nums ${perf.target_performance.achievement_pct >= 100 ? "text-emerald-700" : perf.target_performance.achievement_pct >= 60 ? "text-amber-700" : "text-rose-700"}`}>
                    {perf.target_performance.achievement_pct}%
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-600" style={{ width: `${Math.min(100, perf.target_performance.achievement_pct)}%` }} />
                  </div>
                </div>
                <div className="bg-card border rounded-lg p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Target Balance</div>
                  <div className="mt-1 text-xl font-semibold tabular-nums text-rose-700">{fmtINRShort(perf.target_performance.target_balance)}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-card border rounded-lg overflow-hidden" data-testid="targets-segment-attainment">
                  <div className="px-4 py-3 border-b bg-slate-50 flex items-center justify-between">
                    <span className="font-semibold text-sm">Segment Target vs Achievement</span>
                    <Button variant="ghost" size="sm" asChild>
                      <Link to="/sales-targets" className="text-xs">Edit manual targets →</Link>
                    </Button>
                  </div>
                  <div className="max-h-96 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Business Segment</TableHead>
                          <TableHead className="text-right">Period Target</TableHead>
                          <TableHead className="text-right">Actual Order</TableHead>
                          <TableHead className="text-right">Attainment</TableHead>
                          <TableHead className="text-right">Balance</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(perf.segment_performance || []).filter((r) => r.period_target > 0 || r.order_value > 0).map((r) => (
                          <TableRow key={r.business_segment}>
                            <TableCell className="text-xs font-medium">{r.business_segment}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{fmtINRShort(r.period_target)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINRShort(r.order_value)}</TableCell>
                            <TableCell className={`text-right tabular-nums text-xs font-semibold ${r.achievement_pct >= 100 ? "text-emerald-700" : r.achievement_pct >= 60 ? "text-amber-700" : "text-slate-600"}`}>
                              {r.period_target > 0 ? `${r.achievement_pct}%` : "—"}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-rose-700">{fmtINRShort(r.target_balance)}</TableCell>
                          </TableRow>
                        ))}
                        {(perf.segment_performance || []).filter((r) => r.period_target > 0 || r.order_value > 0).length === 0 && (
                          <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6 text-xs">No segment targets or orders in this period.</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                <div className="bg-card border rounded-lg overflow-hidden" data-testid="targets-salesperson-attainment">
                  <div className="px-4 py-3 border-b bg-slate-50 font-semibold text-sm">
                    Salesperson Target vs Achievement
                  </div>
                  <div className="max-h-96 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Salesperson</TableHead>
                          <TableHead className="text-right">Period Target</TableHead>
                          <TableHead className="text-right">Orders</TableHead>
                          <TableHead className="text-right">Actual Value</TableHead>
                          <TableHead className="text-right">Attainment</TableHead>
                          <TableHead className="text-right">Balance</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(perf.salesperson_scorecard || []).filter((s) => s.period_target > 0 || s.order_value > 0).map((s, idx) => (
                          <TableRow key={s.salesperson_id || idx}>
                            <TableCell className="text-xs font-medium">{s.salesperson_name}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{fmtINRShort(s.period_target)}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs">{s.orders}</TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINRShort(s.order_value)}</TableCell>
                            <TableCell className={`text-right tabular-nums text-xs font-semibold ${s.achievement_pct >= 100 ? "text-emerald-700" : s.achievement_pct >= 60 ? "text-amber-700" : "text-slate-600"}`}>
                              {s.period_target > 0 ? `${s.achievement_pct}%` : "—"}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-rose-700">{fmtINRShort(s.target_balance)}</TableCell>
                          </TableRow>
                        ))}
                        {(perf.salesperson_scorecard || []).filter((s) => s.period_target > 0 || s.order_value > 0).length === 0 && (
                          <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6 text-xs">No salesperson targets or orders in this period.</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </TabsContent>
      </Tabs>

      {/* Controlled Historical Classification Backfill Dialog */}
      <Dialog open={histOpen} onOpenChange={setHistOpen}>
        <DialogContent className="sm:max-w-4xl max-h-[88vh] overflow-y-auto" data-testid="historical-fix-dialog">
          <DialogHeader>
            <DialogTitle>Controlled Historical Data Classification</DialogTitle>
            <DialogDescription>
              Assign Business Segment, Customer Industry, and Revenue Type to legacy records missing classification. Every update is logged in the audit trail.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              value={histReason}
              onChange={(e) => setHistReason(e.target.value)}
              placeholder="Audit reason for classification update…"
              className="text-xs"
              data-testid="hist-fix-reason"
            />
            <div className="border rounded-md overflow-x-auto max-h-96 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type &amp; Doc #</TableHead>
                    <TableHead>Label / Customer</TableHead>
                    <TableHead className="min-w-[200px]">Business Segment</TableHead>
                    <TableHead className="min-w-[140px]">Industry</TableHead>
                    <TableHead className="min-w-[150px]">Revenue Type</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(histSummary?.items || []).slice(0, 40).map((it) => {
                    const key = `${it.entity_type}:${it.id}`;
                    const ed = histEdits[key] || {};
                    return (
                      <TableRow key={key}>
                        <TableCell className="text-xs whitespace-nowrap">
                          <div className="font-mono font-semibold">{it.doc_no}</div>
                          <div className="text-[10px] text-muted-foreground">{it.entity_type}</div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium truncate max-w-[180px]">{it.label}</div>
                          <div className="text-[11px] text-muted-foreground">{it.customer_name || "—"}</div>
                        </TableCell>
                        <TableCell>
                          <SegmentSelect
                            value={ed.business_segment ?? (it.business_segment || "")}
                            onValueChange={(v) => setHistEdits((p) => ({ ...p, [key]: { ...p[key], business_segment: v } }))}
                            placeholder="Keep Unclassified…"
                          />
                        </TableCell>
                        <TableCell>
                          <Input
                            className="h-9 text-xs"
                            value={ed.industry ?? (it.industry || "")}
                            onChange={(e) => setHistEdits((p) => ({ ...p, [key]: { ...p[key], industry: e.target.value } }))}
                            placeholder="e.g. Sugar"
                          />
                        </TableCell>
                        <TableCell>
                          <RevenueTypeSelect
                            value={ed.revenue_type ?? (it.revenue_type || "")}
                            onValueChange={(v) => setHistEdits((p) => ({ ...p, [key]: { ...p[key], revenue_type: v } }))}
                            placeholder="Revenue Type"
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHistOpen(false)}>Cancel</Button>
            <Button onClick={submitHistoricalFixes} disabled={histBusy} data-testid="hist-fix-submit">
              {histBusy ? "Applying…" : "Apply Audit-Logged Classification"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
