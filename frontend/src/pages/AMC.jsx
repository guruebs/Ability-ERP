import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Plus, ShieldPlus, BellRing, CheckCircle2,
  Cpu, RotateCw, Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";
import { fmtDate, fmtINRShort, fmtINR } from "@/lib/format";

const COVERAGE_LABELS = [
  ["preventive_maintenance", "Preventive Maintenance"],
  ["breakdown_service", "Breakdown Service"],
  ["remote_support", "Remote Support"],
  ["labour", "Engineer Labour"],
  ["spare_parts", "Spare Parts Included"],
  ["consumables", "Consumables Included"],
  ["travel", "Travel Expenses"],
  ["accommodation", "Accommodation"],
  ["emergency_support", "24x7 Emergency Support"],
];

const RENEWAL_STATUSES = [
  "NOT_STARTED",
  "RENEWAL_DISCUSSION",
  "QUOTATION_PREPARED",
  "QUOTATION_SUBMITTED",
  "PO_AWAITED",
  "RENEWED",
  "NOT_RENEWED",
];

const EQUIP_CATEGORIES = ["PLC", "RTU", "PPC Panel", "SCADA Server", "HMI", "Industrial Router", "Communication Gateway", "Electrical Panel", "Solar Monitoring System", "Other"];

const DEFAULT_COV = {
  preventive_maintenance: true,
  breakdown_service: true,
  remote_support: true,
  labour: true,
  spare_parts: true,
  consumables: false,
  travel: false,
  accommodation: false,
  emergency_support: true,
};

export default function AMC() {
  const { user, can } = useAuth();
  const [dash, setDash] = useState(null);
  const [equipment, setEquipment] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [warrs, setWarrs] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [meta, setMeta] = useState({ engineers: [] });

  const [filters, setFilters] = useState({ customer_id: "all", amc_type: "all", status: "all", business_segment: "all", revenue_type: "all", q: "" });
  const [amcOpen, setAmcOpen] = useState(false);
  const [editingAmc, setEditingAmc] = useState(null);
  const [eqOpen, setEqOpen] = useState(false);
  const [renewTarget, setRenewTarget] = useState(null);
  const [warrOpen, setWarrOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const today = new Date().toISOString().slice(0, 10);
  const nextYearDate = new Date(); nextYearDate.setFullYear(nextYearDate.getFullYear() + 1);
  const nextYear = nextYearDate.toISOString().slice(0, 10);

  const emptyAmcForm = {
    amc_no: "",
    customer_id: "",
    order_id: "",
    amc_title: "",
    amc_type: "C_AMC",
    business_segment: "",
    industry: "",
    revenue_type: "AMC",
    project_name: "",
    plant_name: "",
    site_location: "",
    service_address: "",
    customer_po_no: "",
    quotation_no: "",
    agreement_no: "",
    start_date: today,
    end_date: nextYear,
    basic_value: 0,
    gst_percent: 18,
    advance_amount: 0,
    payment_terms: "Quarterly in advance",
    billing_frequency: "QUARTERLY",
    planned_visits: 4,
    visit_frequency: "QUARTERLY",
    response_sla_hours: 4,
    resolution_target_hours: 24,
    service_coordinator_id: "",
    assigned_engineer_id: "",
    excluded_items: "",
    contract_conditions: "",
    coverage: { ...DEFAULT_COV },
    overlap_exception_approved: false,
    overlap_exception_reason: "",
  };

  const [af, setAf] = useState(emptyAmcForm);
  const [ef, setEf] = useState({
    amc_contract_id: "",
    customer_id: "",
    equipment_name: "",
    equipment_category: "PLC",
    make: "",
    model: "",
    serial_number: "",
    qty: 1,
    installed_location: "",
    warranty_end_date: "",
    equipment_condition: "OPERATIONAL",
  });
  const [rf, setRf] = useState({ new_start_date: today, new_end_date: nextYear, renewal_value: "", renewal_quotation_no: "", renewal_po_no: "" });
  const [wf, setWf] = useState({ order_id: "", coverage: "Standard equipment warranty", start_basis: "DISPATCH", starts_on: today, ends_on: nextYear, terms: "" });

  const load = useCallback(async () => {
    const params = {};
    if (filters.customer_id !== "all") params.customer_id = filters.customer_id;
    if (filters.amc_type !== "all") params.amc_type = filters.amc_type;
    if (filters.status !== "all") params.status = filters.status;
    if (filters.business_segment !== "all") params.business_segment = filters.business_segment;
    if (filters.revenue_type !== "all") params.revenue_type = filters.revenue_type;
    const [d, eq, al, w, c, o, m] = await Promise.all([
      api.get("/amc/dashboard", { params }),
      api.get("/amc/equipment").catch(() => ({ data: { items: [] } })),
      api.get("/amc/alerts").catch(() => ({ data: { items: [] } })),
      api.get("/warranty"),
      api.get("/customers"),
      api.get("/orders", { params: { page_size: 100 } }),
      api.get("/amc/meta").catch(() => ({ data: { engineers: [] } })),
    ]);
    setDash(d.data);
    setEquipment(eq.data?.items || []);
    setAlerts(al.data?.items || []);
    setWarrs(w.data || []);
    setCustomers(c.data || []);
    setOrders(o.data?.items || []);
    setMeta(m.data || { engineers: [] });
  }, [filters.customer_id, filters.amc_type, filters.status, filters.business_segment, filters.revenue_type]);

  useEffect(() => { load(); }, [load]);

  const openNewAmc = () => {
    setEditingAmc(null);
    setAf(emptyAmcForm);
    setAmcOpen(true);
  };

  const openEditAmc = (c) => {
    setEditingAmc(c);
    setAf({
      ...emptyAmcForm,
      ...c,
      customer_id: String(c.customer_id || ""),
      order_id: c.order_id ? String(c.order_id) : "",
      business_segment: c.business_segment || "",
      industry: c.industry || "",
      revenue_type: c.revenue_type || "AMC",
      service_coordinator_id: c.service_coordinator_id ? String(c.service_coordinator_id) : "",
      assigned_engineer_id: c.assigned_engineer_id ? String(c.assigned_engineer_id) : "",
      coverage: { ...DEFAULT_COV, ...(c.coverage || {}) },
      overlap_exception_approved: Boolean(c.overlap_exception_approved),
      overlap_exception_reason: c.overlap_exception_reason || "",
    });
    setAmcOpen(true);
  };

  const saveAmc = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        ...af,
        customer_id: Number(af.customer_id),
        order_id: af.order_id ? Number(af.order_id) : null,
        service_coordinator_id: af.service_coordinator_id ? Number(af.service_coordinator_id) : null,
        assigned_engineer_id: af.assigned_engineer_id ? Number(af.assigned_engineer_id) : null,
        basic_value: Number(af.basic_value || 0),
        gst_percent: Number(af.gst_percent || 18),
        advance_amount: Number(af.advance_amount || 0),
        planned_visits: Number(af.planned_visits || 4),
        response_sla_hours: Number(af.response_sla_hours || 4),
        resolution_target_hours: Number(af.resolution_target_hours || 24),
        submit_for_approval: true,
      };
      if (!payload.amc_no) delete payload.amc_no;
      if (editingAmc) {
        await api.put(`/amc/contracts/${editingAmc.id}`, payload);
        toast.success("AMC contract updated");
      } else {
        const r = await api.post("/amc/contracts", payload);
        toast.success(`AMC ${r.data.amc_no} registered (Pending Approval)`);
      }
      setAmcOpen(false);
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  const approveContract = async (amc, approve = true) => {
    try {
      await api.post(`/amc/contracts/${amc.id}/approve`, { approve });
      toast.success(approve ? `AMC ${amc.amc_no} activated` : `AMC ${amc.amc_no} returned to draft`);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const saveEquipment = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post("/amc/equipment", {
        ...ef,
        amc_contract_id: ef.amc_contract_id ? Number(ef.amc_contract_id) : null,
        customer_id: ef.customer_id ? Number(ef.customer_id) : null,
        qty: Number(ef.qty || 1),
      });
      toast.success("Equipment registered");
      setEqOpen(false);
      setEf({ amc_contract_id: "", customer_id: "", equipment_name: "", equipment_category: "PLC", make: "", model: "", serial_number: "", qty: 1, installed_location: "", warranty_end_date: "", equipment_condition: "OPERATIONAL" });
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  const scanExpiryAlerts = async () => {
    try {
      const r = await api.post("/amc/alerts/scan", {});
      toast.success(`Expiry scan complete: ${r.data.count || 0} alert(s) triggered`);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const updateRenewalStage = async (amc, renewal_status) => {
    try {
      await api.put(`/amc/contracts/${amc.id}/renewal-status`, { renewal_status });
      toast.success(`Renewal status set to ${renewal_status.replace(/_/g, " ")}`);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const submitRenewal = async (e) => {
    e.preventDefault();
    if (!renewTarget) return;
    setBusy(true);
    try {
      const r = await api.post(`/amc/contracts/${renewTarget.id}/renew`, {
        new_start_date: rf.new_start_date,
        new_end_date: rf.new_end_date,
        renewal_value: rf.renewal_value ? Number(rf.renewal_value) : undefined,
        renewal_quotation_no: rf.renewal_quotation_no,
        renewal_po_no: rf.renewal_po_no,
      });
      toast.success(`Renewal contract ${r.data.new_amc?.amc_no} created (Pending Approval)`);
      setRenewTarget(null);
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  const saveWarr = async (e) => {
    e.preventDefault();
    try {
      await api.post("/warranty", { ...wf, order_id: Number(wf.order_id) });
      toast.success("Warranty issued");
      setWarrOpen(false);
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
  };

  if (!dash) return <Loading />;

  const sum = dash.summary || {};
  const contracts = (dash.contracts || []).filter((c) => {
    if (!filters.q.trim()) return true;
    const t = filters.q.toLowerCase();
    return [c.amc_no, c.amc_title, c.customer_name, c.project_name, c.site_location].some((x) => String(x || "").toLowerCase().includes(t));
  });
  const canApprove = ["ITA", "MGT"].includes(user?.department?.code) || user?.role?.level === "HEAD" || can("amc.approve");

  return (
    <div data-testid="amc-page" className="space-y-4">
      <PageHeader eyebrow="AMC &amp; Lifecycle" title="AMC Contract Master &amp; Register" subtitle="Configurable Comprehensive / Non-Comprehensive AMCs, equipment coverage, expiry alerts, and renewals.">
        <Button variant="outline" onClick={scanExpiryAlerts} data-testid="amc-scan-alerts-btn">
          <BellRing className="h-4 w-4 mr-1.5" />Run Expiry Scan
        </Button>
        {can("warranty.create") && (
          <Button variant="outline" onClick={() => setWarrOpen(true)} data-testid="new-warr-btn">
            <Plus className="h-4 w-4 mr-1.5" />New Warranty
          </Button>
        )}
        {can("amc.create") && (
          <Button onClick={openNewAmc} data-testid="new-amc-btn">
            <Plus className="h-4 w-4 mr-1.5" />Register AMC
          </Button>
        )}
      </PageHeader>

      {/* Dashboard KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="amc-kpi-grid">
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Active AMCs</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700">{sum.active_amc ?? 0} <span className="text-xs font-normal text-muted-foreground">/ {sum.total_contracts ?? 0}</span></div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Expiring ≤30 / 60 / 90d</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-amber-700">{sum.expiring_within_30_days ?? 0} · {sum.expiring_within_60_days ?? 0} · {sum.expiring_within_90_days ?? 0}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Expired / Renewals Due</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-red-700">{sum.expired_amc ?? 0} <span className="text-xs font-normal text-muted-foreground">/ {sum.pending_renewals ?? 0} due</span></div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Total AMC Value</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(sum.total_contract_value || 0)}</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">Outstanding: {fmtINRShort(sum.outstanding_payments || 0)}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Upcoming PM Visits</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-indigo-700">{sum.upcoming_pm_visits ?? 0}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search AMC #, customer, project, site…" value={filters.q} onChange={(e) => setFilters((p) => ({ ...p, q: e.target.value }))} data-testid="amc-search" />
        </div>
        <Select value={filters.customer_id} onValueChange={(v) => setFilters((p) => ({ ...p, customer_id: v }))}>
          <SelectTrigger className="w-[180px]"><SelectValue placeholder="All customers" /></SelectTrigger>
          <SelectContent><SelectItem value="all">All customers</SelectItem>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={filters.amc_type} onValueChange={(v) => setFilters((p) => ({ ...p, amc_type: v }))}>
          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All AMC types</SelectItem><SelectItem value="C_AMC">Comprehensive (C-AMC)</SelectItem><SelectItem value="NC_AMC">Non-Comprehensive</SelectItem><SelectItem value="REMOTE_ONLY">Remote Only</SelectItem></SelectContent>
        </Select>
        <Select value={filters.status} onValueChange={(v) => setFilters((p) => ({ ...p, status: v }))}>
          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All statuses</SelectItem>{["PENDING_APPROVAL", "ACTIVE", "EXPIRING_SOON", "EXPIRED", "RENEWED", "DRAFT"].map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
        </Select>
        <div className="w-56">
          <SegmentSelect
            includeAll
            allowInactive
            value={filters.business_segment}
            onValueChange={(v) => setFilters((p) => ({ ...p, business_segment: v }))}
            testId="amc-segment-filter"
          />
        </div>
        <div className="w-44">
          <RevenueTypeSelect
            includeAll
            value={filters.revenue_type}
            onValueChange={(v) => setFilters((p) => ({ ...p, revenue_type: v }))}
            testId="amc-revenue-type-filter"
          />
        </div>
      </div>

      <Tabs defaultValue="amc">
        <TabsList>
          <TabsTrigger value="amc" data-testid="amc-tab-contracts">AMC Contracts ({contracts.length})</TabsTrigger>
          <TabsTrigger value="equipment" data-testid="amc-tab-equipment">Equipment Register ({equipment.length})</TabsTrigger>
          <TabsTrigger value="alerts" data-testid="amc-tab-alerts">Expiry Alerts &amp; Renewals ({alerts.length})</TabsTrigger>
          <TabsTrigger value="warranty" data-testid="amc-tab-warranty">Legacy Warranties ({warrs.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="amc" className="mt-3">
          {contracts.length === 0 ? (
            <EmptyState icon={ShieldPlus} title="No AMC contracts found" text="Register a Comprehensive or Non-Comprehensive AMC contract." />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>AMC #</TableHead>
                    <TableHead>Customer &amp; Site</TableHead>
                    <TableHead>Type &amp; Spares</TableHead>
                    <TableHead>Period &amp; SLA</TableHead>
                    <TableHead className="text-right">Value / Cost</TableHead>
                    <TableHead>Status &amp; Renewal</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contracts.map((a) => (
                    <TableRow key={a.id} data-testid={`amc-row-${a.id}`}>
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-primary">{a.amc_no}</div>
                        <div className="text-xs text-muted-foreground max-w-[160px] truncate">{a.amc_title || a.title}</div>
                        {a.order_id && <Link to={`/orders/${a.order_id}?tab=workflow`} className="text-[11px] font-mono text-primary hover:underline">Order #{a.order_id}</Link>}
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-sm">{a.customer_name}</div>
                        <div className="text-xs text-muted-foreground">{[a.project_name, a.site_location].filter(Boolean).join(" · ") || "—"}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {a.equipment_count || 0} equipment · {a.service_order_count || 0} SOs
                          {a.industry ? ` · ${a.industry}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        <div className="font-semibold">{a.amc_type}{a.revenue_type ? ` · ${a.revenue_type}` : ""}</div>
                        {a.business_segment && <div className="text-[11px] text-slate-700 max-w-[190px] truncate">{a.business_segment}</div>}
                        <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap ${a.coverage?.spare_parts ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"}`}>
                          {a.coverage?.spare_parts ? "Spares Covered" : "Spares Chargeable"}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap tabular-nums">
                        <div>{fmtDate(a.start_date)} → {fmtDate(a.end_date)}</div>
                        <div className={a.days_to_expiry !== null && a.days_to_expiry <= 30 ? "text-red-700 font-semibold" : "text-muted-foreground"}>
                          {a.days_to_expiry !== null ? (a.days_to_expiry < 0 ? `Expired ${Math.abs(a.days_to_expiry)}d ago` : `${a.days_to_expiry}d left`) : "—"} · Visits {a.completed_visits || 0}/{a.planned_visits || 0}
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums whitespace-nowrap">
                        <div className="font-semibold">{fmtINR(a.total_contract_value || a.contract_value || 0)}</div>
                        <div className="text-muted-foreground">SO Cost: {fmtINR(a.service_cost || 0)}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          <StatusBadge status={a.effective_status || a.status} />
                          {can("amc.edit") && (
                            <Select value={a.renewal_status || "NOT_STARTED"} onValueChange={(v) => updateRenewalStage(a, v)}>
                              <SelectTrigger className="h-7 w-40 text-[11px]" data-testid={`amc-renewal-sel-${a.id}`}><SelectValue /></SelectTrigger>
                              <SelectContent>{RENEWAL_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                            </Select>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="flex justify-end gap-1">
                          {canApprove && a.effective_status === "PENDING_APPROVAL" && (
                            <Button size="sm" onClick={() => approveContract(a, true)} data-testid={`amc-approve-${a.id}`}>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" />Activate
                            </Button>
                          )}
                          {can("amc.edit") && (
                            <Button size="sm" variant="outline" onClick={() => openEditAmc(a)} data-testid={`amc-edit-${a.id}`}>Edit</Button>
                          )}
                          {can("amc.create") && ["ACTIVE", "EXPIRING_SOON", "EXPIRED"].includes(a.effective_status) && (
                            <Button size="sm" variant="outline" onClick={() => { setRenewTarget(a); setRf({ new_start_date: today, new_end_date: nextYear, renewal_value: String(a.basic_value || ""), renewal_quotation_no: a.renewal_quotation_no || "", renewal_po_no: a.renewal_po_no || "" }); }} data-testid={`amc-renew-${a.id}`}>
                              <RotateCw className="h-3.5 w-3.5 mr-1" />Renew
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="equipment" className="mt-3 space-y-3">
          <div className="flex justify-between items-center">
            <div className="text-xs text-muted-foreground">Equipment linked to AMC contracts with serial numbers, warranty validity, and coverage rules.</div>
            {can("amc.create") && (
              <Button size="sm" onClick={() => setEqOpen(true)} data-testid="new-equipment-btn">
                <Cpu className="h-4 w-4 mr-1.5" />Add Equipment
              </Button>
            )}
          </div>
          {equipment.length === 0 ? (
            <EmptyState icon={Cpu} title="No equipment registered" text="Add PLC, RTU, PPC panels, SCADA servers, or routers to AMC contracts." />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Equip ID</TableHead><TableHead>Name &amp; Category</TableHead><TableHead>Make / Model / S/N</TableHead><TableHead>AMC #</TableHead><TableHead>Location</TableHead><TableHead>Condition</TableHead></TableRow></TableHeader>
                <TableBody>
                  {equipment.map((eq) => (
                    <TableRow key={eq.id} data-testid={`eq-row-${eq.id}`}>
                      <TableCell className="font-mono text-xs">{eq.equipment_code}</TableCell>
                      <TableCell><div className="font-medium text-sm">{eq.equipment_name}</div><div className="text-xs text-muted-foreground">{eq.equipment_category} · Qty {eq.qty}</div></TableCell>
                      <TableCell className="text-xs">{[eq.make, eq.model].filter(Boolean).join(" / ") || "—"}<div className="font-mono text-muted-foreground">S/N: {eq.serial_number || "—"}</div></TableCell>
                      <TableCell className="font-mono text-xs">{eq.amc_contract_id ? `#${eq.amc_contract_id}` : "Unlinked"}</TableCell>
                      <TableCell className="text-xs">{eq.installed_location || "—"}</TableCell>
                      <TableCell><StatusBadge status={eq.equipment_condition || "OPERATIONAL"} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="alerts" className="mt-3">
          {alerts.length === 0 ? (
            <EmptyState icon={BellRing} title="No expiry alerts triggered yet" text="Click 'Run Expiry Scan' to check 90/60/30/7/0 day AMC expiry thresholds." />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>AMC #</TableHead><TableHead>Threshold</TableHead><TableHead>Days Remaining</TableHead><TableHead>Alert Date</TableHead></TableRow></TableHeader>
                <TableBody>
                  {alerts.map((al) => (
                    <TableRow key={al.id}>
                      <TableCell className="font-mono text-xs font-semibold">{al.amc_no}</TableCell>
                      <TableCell><StatusBadge status={al.alert_bucket} /></TableCell>
                      <TableCell className="tabular-nums text-xs">{al.days_to_expiry} day(s)</TableCell>
                      <TableCell className="text-xs">{fmtDate(al.alert_date)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="warranty" className="mt-3">
          {warrs.length === 0 ? <EmptyState icon={ShieldPlus} title="No warranties" text="Issue warranty certificates when orders are dispatched or commissioned." /> : (
            <div className="bg-card border rounded-lg overflow-hidden">
              <Table><TableHeader><TableRow><TableHead>Cert #</TableHead><TableHead>Order</TableHead><TableHead>Basis</TableHead><TableHead>Starts</TableHead><TableHead>Ends</TableHead><TableHead>Days left</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>{warrs.map((w) => (<TableRow key={w.id} data-testid={`warr-row-${w.id}`}>
                  <TableCell className="font-mono text-xs">{w.cert_no}</TableCell><TableCell className="font-mono text-xs">#{w.order_id}</TableCell>
                  <TableCell className="text-xs">{w.start_basis}</TableCell><TableCell>{fmtDate(w.starts_on)}</TableCell>
                  <TableCell>{fmtDate(w.ends_on)}</TableCell><TableCell className={`tabular-nums ${w.days_remaining < 30 ? "text-red-700 font-semibold" : ""}`}>{w.days_remaining}</TableCell>
                  <TableCell><StatusBadge status={w.status} /></TableCell>
                </TableRow>))}</TableBody></Table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Register / Edit AMC Dialog */}
      <Dialog open={amcOpen} onOpenChange={setAmcOpen}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="amc-dialog">
          <DialogHeader>
            <DialogTitle>{editingAmc ? `Edit AMC ${editingAmc.amc_no}` : "Register AMC Contract"}</DialogTitle>
            <DialogDescription>Contracts enter Pending Approval until explicitly activated by Management or Service Head.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveAmc} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Customer" required className="sm:col-span-2">
              <Select
                value={String(af.customer_id || "")}
                onValueChange={(v) => {
                  const cust = customers.find((x) => String(x.id) === v);
                  setAf((prev) => ({ ...prev, customer_id: v, industry: prev.industry || cust?.industry || "" }));
                }}
              >
                <SelectTrigger data-testid="amc-customer"><SelectValue placeholder="Pick customer" /></SelectTrigger>
                <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="AMC Number (auto if blank)">
              <Input value={af.amc_no} onChange={(e) => setAf({ ...af, amc_no: e.target.value })} placeholder="Auto-generated" data-testid="amc-no-input" />
            </Field>
            <Field label="AMC Title" required className="sm:col-span-2">
              <Input value={af.amc_title} onChange={(e) => setAf({ ...af, amc_title: e.target.value })} data-testid="amc-title" required />
            </Field>
            <Field label="AMC Type">
              <Select value={af.amc_type} onValueChange={(v) => setAf({ ...af, amc_type: v, coverage: { ...af.coverage, spare_parts: v === "C_AMC" } })}>
                <SelectTrigger data-testid="amc-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="C_AMC">Comprehensive (C-AMC)</SelectItem>
                  <SelectItem value="NC_AMC">Non-Comprehensive (NC-AMC)</SelectItem>
                  <SelectItem value="REMOTE_ONLY">Remote Only</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Related Sales Order">
              <Select
                value={String(af.order_id || "none")}
                onValueChange={(v) => {
                  if (v === "none") {
                    setAf((prev) => ({ ...prev, order_id: "" }));
                    return;
                  }
                  const ord = orders.find((x) => String(x.id) === v);
                  setAf((prev) => ({
                    ...prev,
                    order_id: v,
                    customer_id: prev.customer_id || (ord?.customer_id ? String(ord.customer_id) : ""),
                    project_name: prev.project_name || ord?.project_name || "",
                    site_location: prev.site_location || ord?.project_location || "",
                    business_segment: prev.business_segment || ord?.business_segment || "",
                    industry: prev.industry || ord?.industry || "",
                  }));
                }}
              >
                <SelectTrigger data-testid="amc-order-select"><SelectValue placeholder="Optional Sales Order" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No linked order</SelectItem>
                  {orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Business Segment">
              <SegmentSelect
                value={af.business_segment || ""}
                onValueChange={(v) => setAf((prev) => ({ ...prev, business_segment: v }))}
                allowInactive={Boolean(editingAmc)}
                testId="amc-segment-select"
              />
            </Field>
            <Field label="Customer Industry">
              <Input
                value={af.industry || ""}
                onChange={(e) => setAf({ ...af, industry: e.target.value })}
                placeholder="e.g. Solar, Sugar, Cement"
                data-testid="amc-industry-input"
              />
            </Field>
            <Field label="Revenue Type">
              <RevenueTypeSelect
                value={af.revenue_type || "AMC"}
                onValueChange={(v) => setAf((prev) => ({ ...prev, revenue_type: v }))}
                testId="amc-revenue-type-select"
              />
            </Field>
            <Field label="Project Name"><Input value={af.project_name} onChange={(e) => setAf({ ...af, project_name: e.target.value })} /></Field>
            <Field label="Plant Name"><Input value={af.plant_name} onChange={(e) => setAf({ ...af, plant_name: e.target.value })} /></Field>
            <Field label="Site Location"><Input value={af.site_location} onChange={(e) => setAf({ ...af, site_location: e.target.value })} data-testid="amc-site" /></Field>
            <Field label="Start Date" required><Input type="date" value={af.start_date} onChange={(e) => setAf({ ...af, start_date: e.target.value })} data-testid="amc-start" required /></Field>
            <Field label="End Date" required><Input type="date" value={af.end_date} onChange={(e) => setAf({ ...af, end_date: e.target.value })} data-testid="amc-end" required /></Field>
            <Field label="Customer PO #"><Input value={af.customer_po_no} onChange={(e) => setAf({ ...af, customer_po_no: e.target.value })} /></Field>
            <Field label="Basic Value (INR)"><Input type="number" min="0" value={af.basic_value} onChange={(e) => setAf({ ...af, basic_value: e.target.value })} data-testid="amc-value" /></Field>
            <Field label="GST %"><Input type="number" min="0" value={af.gst_percent} onChange={(e) => setAf({ ...af, gst_percent: e.target.value })} /></Field>
            <Field label="Visits / Year"><Input type="number" min="1" value={af.planned_visits} onChange={(e) => setAf({ ...af, planned_visits: e.target.value })} data-testid="amc-visits" /></Field>
            <Field label="Response SLA (hrs)"><Input type="number" min="1" value={af.response_sla_hours} onChange={(e) => setAf({ ...af, response_sla_hours: e.target.value })} /></Field>
            <Field label="Resolution Target (hrs)"><Input type="number" min="1" value={af.resolution_target_hours} onChange={(e) => setAf({ ...af, resolution_target_hours: e.target.value })} /></Field>
            <Field label="Primary Engineer">
              <Select value={String(af.assigned_engineer_id || "")} onValueChange={(v) => setAf({ ...af, assigned_engineer_id: v })}>
                <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                <SelectContent>{(meta.engineers || []).map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <div className="sm:col-span-3 border rounded-md p-3 bg-muted/20 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wide">Configurable Contract Coverage</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {COVERAGE_LABELS.map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={Boolean(af.coverage?.[key])} onCheckedChange={(v) => setAf((p) => ({ ...p, coverage: { ...p.coverage, [key]: Boolean(v) } }))} data-testid={`amc-cov-${key}`} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
            <Field label="Excluded Items / Conditions" className="sm:col-span-3">
              <Textarea rows={2} value={af.excluded_items} onChange={(e) => setAf({ ...af, excluded_items: e.target.value })} />
            </Field>
            <DialogFooter className="sm:col-span-3">
              <Button type="button" variant="outline" onClick={() => setAmcOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy} data-testid="amc-save">{busy ? "Saving…" : "Save AMC Contract"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Equipment Register Dialog */}
      <Dialog open={eqOpen} onOpenChange={setEqOpen}>
        <DialogContent className="sm:max-w-2xl" data-testid="equipment-dialog">
          <DialogHeader><DialogTitle>Register AMC Equipment</DialogTitle></DialogHeader>
          <form onSubmit={saveEquipment} className="grid grid-cols-2 gap-3">
            <Field label="AMC Contract">
              <Select value={String(ef.amc_contract_id || "")} onValueChange={(v) => { const c = (dash?.contracts || []).find((x) => String(x.id) === v); setEf({ ...ef, amc_contract_id: v, customer_id: c ? String(c.customer_id) : ef.customer_id }); }}>
                <SelectTrigger><SelectValue placeholder="Pick AMC" /></SelectTrigger>
                <SelectContent>{(dash?.contracts || []).map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.amc_no} · {c.customer_name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Customer">
              <Select value={String(ef.customer_id || "")} onValueChange={(v) => setEf({ ...ef, customer_id: v })}>
                <SelectTrigger><SelectValue placeholder="Pick customer" /></SelectTrigger>
                <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Equipment Name" required><Input value={ef.equipment_name} onChange={(e) => setEf({ ...ef, equipment_name: e.target.value })} data-testid="eq-name" required /></Field>
            <Field label="Category">
              <Select value={ef.equipment_category} onValueChange={(v) => setEf({ ...ef, equipment_category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{EQUIP_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Make"><Input value={ef.make} onChange={(e) => setEf({ ...ef, make: e.target.value })} /></Field>
            <Field label="Model"><Input value={ef.model} onChange={(e) => setEf({ ...ef, model: e.target.value })} /></Field>
            <Field label="Serial Number"><Input value={ef.serial_number} onChange={(e) => setEf({ ...ef, serial_number: e.target.value })} data-testid="eq-serial" /></Field>
            <Field label="Installed Location"><Input value={ef.installed_location} onChange={(e) => setEf({ ...ef, installed_location: e.target.value })} /></Field>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setEqOpen(false)}>Cancel</Button><Button type="submit" disabled={busy} data-testid="eq-save">Register Equipment</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Renewal Dialog */}
      <Dialog open={Boolean(renewTarget)} onOpenChange={(v) => !v && setRenewTarget(null)}>
        <DialogContent className="sm:max-w-lg" data-testid="amc-renew-dialog">
          <DialogHeader>
            <DialogTitle>Renew AMC {renewTarget?.amc_no}</DialogTitle>
            <DialogDescription>Expired contracts are never auto-extended. Creates a new renewal contract pending approval.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitRenewal} className="grid grid-cols-2 gap-3">
            <Field label="New Start Date" required><Input type="date" value={rf.new_start_date} onChange={(e) => setRf({ ...rf, new_start_date: e.target.value })} required /></Field>
            <Field label="New End Date" required><Input type="date" value={rf.new_end_date} onChange={(e) => setRf({ ...rf, new_end_date: e.target.value })} required /></Field>
            <Field label="Renewal Basic Value (INR)"><Input type="number" min="0" value={rf.renewal_value} onChange={(e) => setRf({ ...rf, renewal_value: e.target.value })} /></Field>
            <Field label="Renewal Quotation #"><Input value={rf.renewal_quotation_no} onChange={(e) => setRf({ ...rf, renewal_quotation_no: e.target.value })} /></Field>
            <Field label="Renewal PO #" className="col-span-2"><Input value={rf.renewal_po_no} onChange={(e) => setRf({ ...rf, renewal_po_no: e.target.value })} /></Field>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setRenewTarget(null)}>Cancel</Button><Button type="submit" disabled={busy} data-testid="amc-renew-submit">Create Renewal Contract</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Warranty Dialog */}
      <Dialog open={warrOpen} onOpenChange={setWarrOpen}>
        <DialogContent className="sm:max-w-xl" data-testid="warr-dialog">
          <DialogHeader><DialogTitle>New warranty certificate</DialogTitle></DialogHeader>
          <form onSubmit={saveWarr} className="grid grid-cols-2 gap-3">
            <Field label="Order" required className="col-span-2">
              <Select value={String(wf.order_id || "")} onValueChange={(v) => setWf({ ...wf, order_id: v })}><SelectTrigger data-testid="warr-order"><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.customer_name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label="Basis"><Select value={wf.start_basis} onValueChange={(v) => setWf({ ...wf, start_basis: v })}><SelectTrigger data-testid="warr-basis"><SelectValue /></SelectTrigger><SelectContent>{["DISPATCH", "COMMISSIONING"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Coverage"><Input value={wf.coverage} onChange={(e) => setWf({ ...wf, coverage: e.target.value })} data-testid="warr-cov" /></Field>
            <Field label="Starts on" required><Input type="date" value={wf.starts_on} onChange={(e) => setWf({ ...wf, starts_on: e.target.value })} data-testid="warr-start" required /></Field>
            <Field label="Ends on" required><Input type="date" value={wf.ends_on} onChange={(e) => setWf({ ...wf, ends_on: e.target.value })} data-testid="warr-end" required /></Field>
            <Field label="Terms" className="col-span-2"><Textarea rows={2} value={wf.terms} onChange={(e) => setWf({ ...wf, terms: e.target.value })} data-testid="warr-terms" /></Field>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setWarrOpen(false)}>Cancel</Button><Button type="submit" data-testid="warr-save">Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
