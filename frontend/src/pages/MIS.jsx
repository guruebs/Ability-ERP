import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { TrendingUp, IndianRupee, ClipboardList, Wrench, AlertTriangle, Factory, Truck, ShieldPlus, Boxes, ArrowRight, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtINRShort } from "@/lib/format";
import { useFY } from "@/lib/fy";
import { useAuth } from "@/lib/auth";
import { useCanProductionDashboard } from "@/lib/canProductionDashboard";
import { ProductionDashboardSection } from "@/components/erp/ProductionDashboardSection";

export default function MIS() {
  const [d, setD] = useState(null);
  const { fy } = useFY();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canMis = can("mis.view");
  const canProd = useCanProductionDashboard();
  useEffect(() => {
    if (!fy || !canMis) return;
    api.get("/mis/overview", { params: { fy } })
      .then((r) => setD(r.data))
      .catch(() => setD({ financial_year: fy, financial_year_start: "", financial_year_end: "", orders: {}, accounts: {}, pipeline: {}, production: {}, dispatch: {}, service: {}, amc: {}, inventory: {}, readiness: {} }));
  }, [fy, canMis]);
  // Production team without MIS access: show only the Production Dashboard section
  // (no finance / sales KPIs).
  if (!canMis) {
    return (
      <div data-testid="mis-page">
        <PageHeader eyebrow="Production" title="Production Dashboard" subtitle="Material readiness, purchase follow-up and daily production progress." />
        {canProd && <ProductionDashboardSection />}
      </div>
    );
  }
  if (!d) return <Loading />;
  const orders = d.orders || {};
  const accounts = d.accounts || {};
  const pipeline = d.pipeline || {};
  const production = d.production || {};
  const dispatch = d.dispatch || {};
  const service = d.service || {};
  const amc = d.amc || {};
  const inventory = d.inventory || {};
  const fyLabel = d.financial_year || d.fy || fy;
  const stats = [
    [`Booking FY ${fyLabel} (INR Eq.)`, fmtINRShort(orders.booking_fy), IndianRupee, "text-emerald-700 bg-emerald-50"],
    [`Local Business FY ${fyLabel}`, fmtINRShort(orders.local_value ?? 0), ClipboardList, "text-teal-700 bg-teal-50"],
    [`Export Business FY ${fyLabel}`, fmtINRShort(orders.export_value ?? 0), TrendingUp, "text-indigo-700 bg-indigo-50"],
    [`Orders FY ${fyLabel}`, orders.fy_count ?? 0, ClipboardList, "text-sky-700 bg-sky-50"],
    [`Invoiced FY ${fyLabel}`, fmtINRShort(accounts.invoiced_fy), IndianRupee, "text-teal-700 bg-teal-50"],
    [`Purchase bills FY ${fyLabel}`, fmtINRShort(accounts.billed_fy), IndianRupee, "text-indigo-700 bg-indigo-50"],
    ["Open orders (INR Eq.)", fmtINRShort(orders.open_value), ClipboardList, "text-sky-700 bg-sky-50"],
    ["Delayed orders", orders.delayed ?? 0, AlertTriangle, "text-red-700 bg-red-50"],
    ["Active leads", pipeline.active_leads ?? 0, TrendingUp, "text-violet-700 bg-violet-50"],
    ["Production WIP", (production.IN_PROGRESS || 0) + (production.PLANNED || 0), Factory, "text-amber-700 bg-amber-50"],
    ["DNs dispatched", (dispatch.DISPATCHED || 0) + (dispatch.DELIVERED || 0), Truck, "text-cyan-700 bg-cyan-50"],
    ["Service open", service.open ?? 0, Wrench, "text-orange-700 bg-orange-50"],
    ["Critical tickets", service.critical_open ?? 0, AlertTriangle, "text-red-700 bg-red-50"],
    ["AMC active", amc.active ?? 0, ShieldPlus, "text-teal-700 bg-teal-50"],
    ["AMC expiring 30d", amc.expiring_30d ?? 0, AlertTriangle, "text-amber-700 bg-amber-50"],
    ["AR outstanding", fmtINRShort(accounts.ar_outstanding), IndianRupee, "text-emerald-700 bg-emerald-50"],
    ["AP outstanding", fmtINRShort(accounts.ap_outstanding), IndianRupee, "text-indigo-700 bg-indigo-50"],
    ["Low stock items", inventory.low_stock_items ?? 0, Boxes, "text-rose-700 bg-rose-50"],
  ];
  return (
    <div data-testid="mis-page">
      <PageHeader eyebrow="Phase 7" title="Management MIS Dashboard" subtitle={`FY ${fyLabel} (${d.financial_year_start || ""} to ${d.financial_year_end || ""}) · Cross-module KPI snapshot (Consolidated in INR). Change the year from the header.`} />
      {canProd && <ProductionDashboardSection />}
      {!canProd && d.readiness && d.readiness.total > 0 && (
        <div className="mb-4 border rounded-lg bg-white p-4" data-testid="mis-readiness-card">
          <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Production readiness</div>
              <div className="font-semibold flex items-center gap-2"><Factory className="h-4 w-4 text-primary" />Projects by material readiness</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => navigate("/production/readiness")} data-testid="mis-readiness-open">Open Readiness Board<ArrowRight className="h-3 w-3 ml-1" /></Button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Projects tracked</div><div className="text-2xl font-semibold">{d.readiness.total}</div></div>
            <div className="border rounded-lg p-3 bg-emerald-50 border-emerald-200"><div className="text-[11px] uppercase text-emerald-800 flex items-center gap-1"><CheckCircle2 className="h-3 w-3" />Ready to start</div><div className="text-2xl font-semibold text-emerald-700">{d.readiness.ready}</div></div>
            <div className="border rounded-lg p-3 bg-amber-50 border-amber-200"><div className="text-[11px] uppercase text-amber-800">Partially ready</div><div className="text-2xl font-semibold text-amber-700">{d.readiness.partial}</div></div>
            <div className="border rounded-lg p-3 bg-rose-50 border-rose-200"><div className="text-[11px] uppercase text-rose-800 flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Blocked</div><div className="text-2xl font-semibold text-rose-700">{d.readiness.blocked}</div></div>
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3" data-testid="mis-grid">
        {stats.map(([l, v, Icon, cls]) => (
          <div key={l} className="bg-card border rounded-lg p-4" data-testid={`mis-kpi-${l.toLowerCase().replace(/\s+/g, '-')}`}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{l}</span>
              <span className={`h-8 w-8 rounded-md flex items-center justify-center ${cls}`}><Icon className="h-4 w-4" /></span>
            </div>
            <div className="mt-2 text-2xl font-semibold tabular text-slate-900 font-heading">{v}</div>
          </div>))}
      </div>
      {Array.isArray(orders.by_order_type) && orders.by_order_type.length > 0 && (
        <div className="mt-4 bg-card border rounded-lg p-4" data-testid="mis-order-type-breakdown">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">FY {fyLabel} order value by Order Type (INR Equivalent)</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {orders.by_order_type.map((t) => (
              <div key={t.order_type} className="border rounded-md p-3">
                <div className="text-xs text-muted-foreground">{t.order_type}</div>
                <div className="text-lg font-semibold tabular mt-0.5">{fmtINRShort(t.inr_equivalent_value)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
