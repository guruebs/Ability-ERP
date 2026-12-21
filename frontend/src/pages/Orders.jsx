import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Plus,
  Search,
  Download,
  AlertTriangle,
  ClipboardList,
  ChevronLeft,
  ChevronRight,
  QrCode,
  BarChart3,
  Building2,
  Globe2,
  IndianRupee,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useMeta } from "@/lib/meta";
import { fmtINR, fmtINRShort, fmtDate, titleCase } from "@/lib/format";
import {
  BUSINESS_TYPES,
  DEFAULT_ORDER_TYPES,
  FALLBACK_COUNTRIES,
  FALLBACK_CURRENCIES,
  formatCurrencyAmount,
} from "@/lib/orderCatalog";
import { PageHeader, StatusBadge, PriorityTag, EmptyState, Loading } from "@/components/erp/common";
import { SearchableSelect } from "@/components/erp/SearchableSelect";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { BulkDeleteBar } from "@/components/erp/BulkDeleteBar";
import { OrderQrDialog } from "@/components/erp/OrderQrDialog";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";
import { useCanDelete } from "@/lib/canDelete";

export default function Orders() {
  const { can, user } = useAuth();
  const canDelete = useCanDelete();
  const meta = useMeta();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [data, setData] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [q, setQ] = useState(() => sp.get("q") || "");
  const [selected, setSelected] = useState(() => new Set());
  const [qrOrder, setQrOrder] = useState(null);

  const view = sp.get("view") === "reports" ? "reports" : "list";
  const status = sp.get("status") || "all";
  const fy = sp.get("fy") || "all";
  const segment = sp.get("segment") || "all";
  const industry = sp.get("industry") || "all";
  const revenueType = sp.get("revenue_type") || "all";
  const businessType = sp.get("business_type") || "all";
  const country = sp.get("country") || "all";
  const orderType = sp.get("order_type") || "all";
  const workflowType = sp.get("workflow_type") || "all";
  const currentDept = sp.get("current_department") || "all";
  const orderCurrency = sp.get("order_currency") || "all";
  const customerId = sp.get("customer_id") || "all";
  const dateFrom = sp.get("date_from") || "";
  const dateTo = sp.get("date_to") || "";
  const delayed = sp.get("delayed") === "1";
  const page = Number(sp.get("page") || 1);
  const com = user.department.commercial_access;

  const setParam = (k, v) => {
    const n = new URLSearchParams(sp);
    if (!v || v === "all") n.delete(k);
    else n.set(k, v);
    if (k !== "page") n.delete("page");
    setSp(n);
  };

  const resetFilters = () => {
    setQ("");
    const n = new URLSearchParams();
    if (view === "reports") n.set("view", "reports");
    setSp(n);
  };

  useEffect(() => {
    api.get("/customers").then((r) => setCustomers(r.data || [])).catch(() => {});
  }, []);

  const queryParams = useMemo(
    () => ({
      q: q || undefined,
      status: status === "all" ? undefined : status,
      fy: fy === "all" ? undefined : fy,
      segment: segment === "all" ? undefined : segment,
      industry: industry === "all" ? undefined : industry,
      revenue_type: revenueType === "all" ? undefined : revenueType,
      business_type: businessType === "all" ? undefined : businessType,
      country: country === "all" ? undefined : country,
      order_type: orderType === "all" ? undefined : orderType,
      workflow_type: workflowType === "all" ? undefined : workflowType,
      current_department: currentDept === "all" ? undefined : currentDept,
      order_currency: orderCurrency === "all" ? undefined : orderCurrency,
      customer_id: customerId === "all" ? undefined : customerId,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      delayed: delayed || undefined,
      page,
      page_size: 25,
    }),
    [q, status, fy, segment, industry, revenueType, businessType, country, orderType, workflowType, currentDept, orderCurrency, customerId, dateFrom, dateTo, delayed, page]
  );

  const load = useCallback(async () => {
    const r = await api.get("/orders", { params: queryParams });
    setData(r.data);
    setSelected((prev) => {
      const ids = new Set((r.data.items || []).map((o) => o.id));
      const next = new Set();
      prev.forEach((id) => {
        if (ids.has(id)) next.add(id);
      });
      return next;
    });
    if (view === "reports") {
      const ar = await api.get("/orders/analytics", { params: { ...queryParams, page: undefined, page_size: undefined } });
      setAnalytics(ar.data);
    }
  }, [queryParams, view]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const rowIds = (data?.items || []).map((o) => o.id);
  const allOnPageSelected = rowIds.length > 0 && rowIds.every((id) => selected.has(id));
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) rowIds.forEach((id) => next.delete(id));
      else rowIds.forEach((id) => next.add(id));
      return next;
    });
  const toggleRow = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const labelFor = (id) => {
    const o = (data?.items || []).find((x) => x.id === id);
    return o ? `${o.order_no} — ${o.customer_name || ""}` : `#${id}`;
  };

  const countryFilterOptions = useMemo(() => {
    const list = meta?.countries?.length ? meta.countries : FALLBACK_COUNTRIES;
    return [{ value: "all", label: "All countries", keywords: "all countries" }, ...list.map((c) => ({ value: c, label: c, keywords: c }))];
  }, [meta?.countries]);

  const currencyFilterOptions = useMemo(() => {
    const list = meta?.currencies?.length ? meta.currencies : FALLBACK_CURRENCIES;
    return [
      { value: "all", label: "All currencies", keywords: "all currencies" },
      ...list.map((c) => ({ value: c.code, label: `${c.code} — ${c.name}`, keywords: `${c.code} ${c.name}` })),
    ];
  }, [meta?.currencies]);

  const customerFilterOptions = useMemo(
    () => [
      { value: "all", label: "All customers", keywords: "all customers" },
      ...customers.map((c) => ({ value: String(c.id), label: c.name, keywords: `${c.name} ${c.customer_code || ""}` })),
    ],
    [customers]
  );

  const orderTypes = meta?.order_types?.length ? meta.order_types : DEFAULT_ORDER_TYPES;
  const hasActiveFilters =
    q ||
    status !== "all" ||
    fy !== "all" ||
    segment !== "all" ||
    industry !== "all" ||
    revenueType !== "all" ||
    businessType !== "all" ||
    country !== "all" ||
    orderType !== "all" ||
    workflowType !== "all" ||
    currentDept !== "all" ||
    orderCurrency !== "all" ||
    customerId !== "all" ||
    dateFrom ||
    dateTo ||
    delayed;

  return (
    <div data-testid="orders-page">
      <PageHeader
        eyebrow="Sales & Orders"
        title="Order Management"
        subtitle={user.department.data_scope === "ASSIGNED" ? "Orders assigned to your department." : "Domestic & export orders with multi-currency tracking, INR equivalent consolidation, and Customer PO control."}
      >
        {can("orders.export") && (
          <Button
            variant="outline"
            onClick={() => downloadFile("/orders/export", { ...queryParams, page: undefined, page_size: undefined }, "orders_export.xlsx")}
            data-testid="orders-export-button"
          >
            <Download className="h-4 w-4 mr-1.5" />Excel
          </Button>
        )}
        {can("orders.create") && (
          <Button onClick={() => nav("/orders/new")} data-testid="orders-new-button">
            <Plus className="h-4 w-4 mr-1.5" />New order
          </Button>
        )}
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Tabs value={view} onValueChange={(v) => setParam("view", v === "list" ? null : "reports")}>
          <TabsList>
            <TabsTrigger value="list" data-testid="orders-view-list">Orders List</TabsTrigger>
            <TabsTrigger value="reports" data-testid="orders-view-reports"><BarChart3 className="h-3.5 w-3.5 mr-1.5" />Business &amp; Currency Reports</TabsTrigger>
          </TabsList>
        </Tabs>
        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={resetFilters} data-testid="orders-reset-filters">
            <RotateCcw className="h-3.5 w-3.5 mr-1.5" />Clear filters
          </Button>
        )}
      </div>

      <div className="bg-card border rounded-lg">
        {/* Search & Filters Toolbar */}
        <div className="p-3 border-b space-y-2.5" data-testid="table-toolbar">
          <div className="flex flex-col lg:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="Search Order Number, Customer PO Number, Project, Customer…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                data-testid="orders-search-input"
              />
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <Select value={businessType} onValueChange={(v) => setParam("business_type", v)}>
                <SelectTrigger className="w-44" data-testid="orders-business-type-filter"><SelectValue placeholder="Business Type" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All business types</SelectItem>
                  {BUSINESS_TYPES.map((bt) => <SelectItem key={bt.value} value={bt.value}>{bt.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={orderType} onValueChange={(v) => setParam("order_type", v)}>
                <SelectTrigger className="w-40" data-testid="orders-type-filter"><SelectValue placeholder="Order Type" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All order types</SelectItem>
                  {orderTypes.map((ot) => <SelectItem key={ot} value={ot}>{ot}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={workflowType} onValueChange={(v) => setParam("workflow_type", v)}>
                <SelectTrigger className="w-40" data-testid="orders-workflow-filter"><SelectValue placeholder="Workflow" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All workflows</SelectItem>
                  <SelectItem value="TRADING">Trading Workflow</SelectItem>
                  <SelectItem value="AMC">AMC Workflow</SelectItem>
                  <SelectItem value="STANDARD">Standard Workflow</SelectItem>
                </SelectContent>
              </Select>
              <Select value={currentDept} onValueChange={(v) => setParam("current_department", v)}>
                <SelectTrigger className="w-40" data-testid="orders-dept-filter"><SelectValue placeholder="Current Dept" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All depts</SelectItem>
                  {(meta?.departments || []).map((d) => <SelectItem key={d.code} value={d.code}>{d.name} ({d.code})</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={status} onValueChange={(v) => setParam("status", v)}>
                <SelectTrigger className="w-44" data-testid="orders-status-filter"><SelectValue placeholder="Status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {(meta?.order_statuses || []).map((s) => <SelectItem key={s} value={s}>{titleCase(s)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={fy} onValueChange={(v) => setParam("fy", v)}>
                <SelectTrigger className="w-28" data-testid="orders-fy-filter"><SelectValue placeholder="FY" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All FY</SelectItem>
                  {(data?.financial_years || []).map((f) => <SelectItem key={f} value={f}>FY {f}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <div className="w-48">
              <SearchableSelect
                options={countryFilterOptions}
                value={country}
                onValueChange={(v) => setParam("country", v)}
                placeholder="All countries"
                searchPlaceholder="Filter country…"
                testId="orders-country-filter"
              />
            </div>
            <div className="w-48">
              <SearchableSelect
                options={currencyFilterOptions}
                value={orderCurrency}
                onValueChange={(v) => setParam("order_currency", v)}
                placeholder="All currencies"
                searchPlaceholder="Filter currency…"
                testId="orders-currency-filter"
              />
            </div>
            <div className="w-52">
              <SearchableSelect
                options={customerFilterOptions}
                value={customerId}
                onValueChange={(v) => setParam("customer_id", v)}
                placeholder="All customers"
                searchPlaceholder="Filter customer…"
                testId="orders-customer-filter"
              />
            </div>
            <div className="w-56">
              <SegmentSelect
                includeAll
                allowInactive
                value={segment}
                onValueChange={(v) => setParam("segment", v)}
                testId="orders-segment-filter"
              />
            </div>
            <Select value={industry} onValueChange={(v) => setParam("industry", v)}>
              <SelectTrigger className="w-44" data-testid="orders-industry-filter"><SelectValue placeholder="All industries" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All industries</SelectItem>
                {(data?.filter_options?.industries || []).map((ind) => <SelectItem key={ind} value={ind}>{ind}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="w-44">
              <RevenueTypeSelect
                includeAll
                value={revenueType}
                onValueChange={(v) => setParam("revenue_type", v)}
                testId="orders-revenue-type-filter"
              />
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>From</span>
              <Input type="date" value={dateFrom} onChange={(e) => setParam("date_from", e.target.value)} className="w-36 h-9" data-testid="orders-date-from-filter" />
              <span>To</span>
              <Input type="date" value={dateTo} onChange={(e) => setParam("date_to", e.target.value)} className="w-36 h-9" data-testid="orders-date-to-filter" />
            </div>
            <label className="flex items-center gap-2 text-sm px-2">
              <Switch checked={delayed} onCheckedChange={(v) => setParam("delayed", v ? "1" : null)} data-testid="orders-delayed-filter" />
              Delayed only
            </label>
          </div>
        </div>

        {view === "reports" ? (
          <div className="p-4 space-y-5" data-testid="orders-analytics-view">
            {!analytics ? (
              <Loading text="Calculating consolidated business reports…" />
            ) : (() => {
              const localSum = analytics.local_summary || analytics.local || { count: 0, inr_equivalent_value: 0 };
              const exportSum = analytics.export_summary || analytics.export || { count: 0, inr_equivalent_value: 0 };
              const exportCountries = analytics.export_by_country || analytics.by_country_export || [];
              const orderTypesList = analytics.by_order_type || [];
              const currenciesList = analytics.by_currency || [];
              const customersList = analytics.by_customer || [];
              const monthlyList = analytics.monthly || [];
              const yearlyList = analytics.yearly || [];
              return (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="border rounded-lg p-4 bg-emerald-50/40">
                    <div className="flex items-center justify-between text-xs uppercase font-semibold text-emerald-900">
                      <span>Total Local Business Value</span>
                      <Building2 className="h-4 w-4 text-emerald-700" />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tabular" data-testid="analytics-local-total">
                      {com ? fmtINRShort(localSum.inr_equivalent_value ?? 0) : `${localSum.count} orders`}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">{localSum.count} Local (Indian Business) orders</div>
                  </div>
                  <div className="border rounded-lg p-4 bg-indigo-50/40">
                    <div className="flex items-center justify-between text-xs uppercase font-semibold text-indigo-900">
                      <span>Total Export Business Value</span>
                      <Globe2 className="h-4 w-4 text-indigo-700" />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tabular" data-testid="analytics-export-total">
                      {com ? fmtINRShort(exportSum.inr_equivalent_value ?? 0) : `${exportSum.count} orders`}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">{exportSum.count} Export orders (Consolidated INR Eq.)</div>
                  </div>
                  <div className="border rounded-lg p-4 bg-slate-50">
                    <div className="flex items-center justify-between text-xs uppercase font-semibold text-slate-800">
                      <span>Consolidated Order Value (INR Eq.)</span>
                      <IndianRupee className="h-4 w-4 text-primary" />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tabular" data-testid="analytics-consolidated-total">
                      {com ? fmtINRShort(analytics.consolidated_inr_value ?? 0) : `${analytics.total_orders ?? 0} orders`}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">{analytics.total_orders ?? 0} total orders · Stored exchange rates preserved</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Order Type-wise */}
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-order-type">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Order Type-wise Business Value</div>
                    <Table>
                      <TableHeader><TableRow><TableHead>Order Type</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                      <TableBody>
                        {orderTypesList.map((r) => (
                          <TableRow key={r.order_type}>
                            <TableCell className="font-medium">{r.order_type}</TableCell>
                            <TableCell className="text-right tabular">{r.count}</TableCell>
                            {com && <TableCell className="text-right tabular font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Currency-wise */}
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-currency">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Currency-wise Order Value (No Cross-Currency Addition)</div>
                    <Table>
                      <TableHeader><TableRow><TableHead>Currency</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">Original Currency Total</TableHead>}{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                      <TableBody>
                        {currenciesList.map((r) => (
                          <TableRow key={r.currency}>
                            <TableCell className="font-mono font-semibold">{r.currency}</TableCell>
                            <TableCell className="text-right tabular">{r.count}</TableCell>
                            {com && <TableCell className="text-right tabular">{formatCurrencyAmount(r.currency, r.total_original_value ?? r.original_total ?? 0)}</TableCell>}
                            {com && <TableCell className="text-right tabular font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                          </TableRow>
                        ))}
                        {currenciesList.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground py-4">No orders match</TableCell></TableRow>}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Country-wise Export */}
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-export-country">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Country-wise Export Business</div>
                    <Table>
                      <TableHeader><TableRow><TableHead>Destination Country</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                      <TableBody>
                        {exportCountries.map((r) => (
                          <TableRow key={r.country}>
                            <TableCell className="font-medium">{r.country}</TableCell>
                            <TableCell className="text-right tabular">{r.count}</TableCell>
                            {com && <TableCell className="text-right tabular font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                          </TableRow>
                        ))}
                        {exportCountries.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No export orders match</TableCell></TableRow>}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Customer-wise */}
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-customer">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Customer-wise Order Value</div>
                    <div className="max-h-72 overflow-y-auto">
                      <Table>
                        <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                        <TableBody>
                          {customersList.map((r) => (
                            <TableRow key={r.customer_id}>
                              <TableCell className="font-medium">{r.customer_name}</TableCell>
                              <TableCell className="text-right tabular">{r.count}</TableCell>
                              {com && <TableCell className="text-right tabular font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                            </TableRow>
                          ))}
                          {customersList.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No orders match</TableCell></TableRow>}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>

                {/* Monthly & Yearly */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-monthly">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Monthly Order Report</div>
                    <div className="max-h-64 overflow-y-auto">
                      <Table>
                        <TableHeader><TableRow><TableHead>Month</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                        <TableBody>
                          {monthlyList.map((r) => (
                            <TableRow key={r.month}>
                              <TableCell className="font-mono text-xs">{r.month}</TableCell>
                              <TableCell className="text-right tabular">{r.count}</TableCell>
                              {com && <TableCell className="text-right tabular font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                            </TableRow>
                          ))}
                          {monthlyList.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No monthly data</TableCell></TableRow>}
                        </TableBody>
                      </Table>
                    </div>
                  </div>

                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-yearly">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Yearly Order Report</div>
                    <Table>
                      <TableHeader><TableRow><TableHead>Financial Year</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                      <TableBody>
                        {yearlyList.map((r) => {
                          const fyName = r.financial_year || r.year || "Unknown";
                          return (
                          <TableRow key={fyName}>
                            <TableCell className="font-mono font-medium">{fyName}</TableCell>
                            <TableCell className="text-right tabular">{r.count}</TableCell>
                            {com && <TableCell className="text-right tabular font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                          </TableRow>
                          );
                        })}
                        {yearlyList.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No yearly data</TableCell></TableRow>}
                      </TableBody>
                    </Table>
                  </div>
                </div>
                {/* Business Segment, Industry & Revenue Type Analytics */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-segment">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Business Segment-wise Value</div>
                    <div className="max-h-64 overflow-y-auto">
                      <Table>
                        <TableHeader><TableRow><TableHead>Segment</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                        <TableBody>
                          {(analytics.by_segment || []).map((r) => (
                            <TableRow key={r.business_segment}>
                              <TableCell className="font-medium text-xs">{r.business_segment}</TableCell>
                              <TableCell className="text-right tabular-nums text-xs">{r.count}</TableCell>
                              {com && <TableCell className="text-right tabular-nums text-xs font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                            </TableRow>
                          ))}
                          {(analytics.by_segment || []).length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No segment data</TableCell></TableRow>}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-industry">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Customer Industry-wise Value</div>
                    <div className="max-h-64 overflow-y-auto">
                      <Table>
                        <TableHeader><TableRow><TableHead>Industry</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                        <TableBody>
                          {(analytics.by_industry || []).map((r) => (
                            <TableRow key={r.industry}>
                              <TableCell className="font-medium text-xs">{r.industry}</TableCell>
                              <TableCell className="text-right tabular-nums text-xs">{r.count}</TableCell>
                              {com && <TableCell className="text-right tabular-nums text-xs font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                            </TableRow>
                          ))}
                          {(analytics.by_industry || []).length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No industry data</TableCell></TableRow>}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                  <div className="border rounded-lg overflow-hidden" data-testid="analytics-by-revenue-type">
                    <div className="px-4 py-2.5 bg-slate-50 border-b font-semibold text-sm">Revenue Type-wise Value</div>
                    <div className="max-h-64 overflow-y-auto">
                      <Table>
                        <TableHeader><TableRow><TableHead>Revenue Type</TableHead><TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">INR Equivalent</TableHead>}</TableRow></TableHeader>
                        <TableBody>
                          {(analytics.by_revenue_type || []).map((r) => (
                            <TableRow key={r.revenue_type}>
                              <TableCell className="font-medium text-xs">{r.revenue_type}</TableCell>
                              <TableCell className="text-right tabular-nums text-xs">{r.count}</TableCell>
                              {com && <TableCell className="text-right tabular-nums text-xs font-medium">{fmtINR(r.inr_equivalent_value)}</TableCell>}
                            </TableRow>
                          ))}
                          {(analytics.by_revenue_type || []).length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground py-4">No revenue type data</TableCell></TableRow>}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>
              </>
              );
            })()}
          </div>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <div className="p-6"><EmptyState icon={ClipboardList} title="No orders match" text="Change the filters, or create a new order." /></div>
        ) : (
          <div className="overflow-x-auto">
            <Table data-testid="orders-table">
              <TableHeader>
                <TableRow className="bg-slate-50">
                  {canDelete && (
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allOnPageSelected}
                        onCheckedChange={toggleAll}
                        aria-label="Select all on this page"
                        data-testid="orders-select-all"
                      />
                    </TableHead>
                  )}
                  <TableHead className="whitespace-nowrap">Order No</TableHead>
                  <TableHead className="whitespace-nowrap">Order Date</TableHead>
                  <TableHead className="min-w-[180px]">Customer Name</TableHead>
                  <TableHead className="min-w-[200px]">Project Name</TableHead>
                  <TableHead className="whitespace-nowrap">Business Type</TableHead>
                  <TableHead className="whitespace-nowrap">Country</TableHead>
                  <TableHead className="whitespace-nowrap">Order Type</TableHead>
                  <TableHead className="whitespace-nowrap">Segment / Revenue</TableHead>
                  {com && <TableHead className="whitespace-nowrap">Currency</TableHead>}
                  {com && <TableHead className="text-right whitespace-nowrap">Total Order Value</TableHead>}
                  {com && <TableHead className="text-right whitespace-nowrap">INR Equivalent</TableHead>}
                  <TableHead className="whitespace-nowrap">Customer PO</TableHead>
                  <TableHead className="whitespace-nowrap">Dept / Stage</TableHead>
                  <TableHead className="whitespace-nowrap">Status</TableHead>
                  <TableHead className="whitespace-nowrap">Priority</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((o) => {
                  const curr = o.order_currency || o.currency || "INR";
                  const origTotal = o.total_order_value ?? o.order_value;
                  return (
                    <TableRow
                      key={o.id}
                      className={"cursor-pointer " + (selected.has(o.id) ? "bg-red-50/40" : "")}
                      onClick={() => nav(`/orders/${o.id}`)}
                      data-testid={`order-row-${o.id}`}
                    >
                      {canDelete && (
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={selected.has(o.id)}
                            onCheckedChange={() => toggleRow(o.id)}
                            aria-label={`Select ${o.order_no}`}
                            data-testid={`order-select-${o.id}`}
                          />
                        </TableCell>
                      )}
                      <TableCell className="font-mono text-xs whitespace-nowrap font-semibold text-slate-800">
                        {o.order_no}
                        <div className="font-normal text-[11px] text-muted-foreground">{o.project_code}</div>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {fmtDate(o.order_date)}
                        {o.is_delayed && (
                          <div className="inline-flex items-center text-red-700 text-[10px] font-semibold mt-0.5">
                            <AlertTriangle className="h-3 w-3 mr-0.5" />Delayed
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-sm font-medium">
                        {o.customer_name}
                        {o.industry && <div className="text-[11px] text-muted-foreground font-normal">{o.industry}</div>}
                      </TableCell>
                      <TableCell className="text-xs text-slate-700">{o.project_name}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {o.business_type === "LOCAL" ? (
                          <span className="inline-flex items-center rounded bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 font-medium">Local</span>
                        ) : o.business_type === "EXPORT" ? (
                          <span className="inline-flex items-center rounded bg-indigo-50 text-indigo-800 border border-indigo-200 px-1.5 py-0.5 font-medium">Export</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{o.country || "—"}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{o.order_type || "—"}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <div className="font-medium">{o.business_segment || <span className="text-amber-700">Unclassified</span>}</div>
                        <div className="text-[11px] text-muted-foreground">{o.revenue_type || "—"}</div>
                      </TableCell>
                      {com && <TableCell className="font-mono text-xs font-semibold whitespace-nowrap">{curr}</TableCell>}
                      {com && (
                        <TableCell className="text-right tabular text-sm whitespace-nowrap font-medium">
                          {formatCurrencyAmount(curr, origTotal)}
                        </TableCell>
                      )}
                      {com && (
                        <TableCell className="text-right tabular text-sm whitespace-nowrap text-slate-700">
                          {fmtINR(o.inr_equivalent_value ?? o.order_value)}
                        </TableCell>
                      )}
                      <TableCell className="text-xs font-mono whitespace-nowrap">{o.customer_po_no || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {o.current_department && <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted border">{o.current_department}</span>}
                          {o.workflow_stage && <StatusBadge status={o.workflow_stage} />}
                        </div>
                      </TableCell>
                      <TableCell><StatusBadge status={o.status} /></TableCell>
                      <TableCell><PriorityTag priority={o.priority} /></TableCell>
                      <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-[hsl(188_78%_28%)] hover:bg-teal-50"
                            title="Panel QR Sticker & Customer Docs"
                            aria-label={`Panel QR for ${o.order_no}`}
                            onClick={() => setQrOrder(o)}
                            data-testid={`order-qr-${o.id}`}
                          >
                            <QrCode className="h-4 w-4" />
                          </Button>
                          <DeleteBinButton entityType="sales_order" entityId={o.id} label={o.order_no} onDeleted={() => setParam("_", String(Date.now()))} />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {view === "list" && data && data.total > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5 border-t text-sm text-muted-foreground">
            <span data-testid="orders-total">{data.total} order(s)</span>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="outline" className="h-8 w-8" disabled={page <= 1} onClick={() => setParam("page", String(page - 1))} data-testid="orders-prev-page">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="tabular">Page {page} / {pages}</span>
              <Button size="icon" variant="outline" className="h-8 w-8" disabled={page >= pages} onClick={() => setParam("page", String(page + 1))} data-testid="orders-next-page">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>

      <BulkDeleteBar
        entityType="sales_order"
        entityLabel="order"
        selected={[...selected]}
        labelFor={labelFor}
        onClear={() => setSelected(new Set())}
        onDeleted={load}
      />
      <OrderQrDialog
        open={Boolean(qrOrder)}
        onOpenChange={(v) => !v && setQrOrder(null)}
        orderId={qrOrder?.id}
        orderNo={qrOrder?.order_no}
      />
    </div>
  );
}
