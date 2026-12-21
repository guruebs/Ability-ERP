import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Plus, Wrench, MessageSquareReply, Paperclip, FileDown, X, ShieldCheck, CalendarClock,
  UserPlus, KeyRound, ReceiptText, AlertTriangle, CheckCircle2, BellRing,
} from "lucide-react";
import { API, api, downloadFile, errText } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";
import { fmtDate, fmtINR } from "@/lib/format";

const CATS = ["SERVICE_CALL", "BREAKDOWN", "SPARES", "COMMISSIONING", "WARRANTY_CLAIM"];
const PRIS = ["LOW", "NORMAL", "HIGH", "CRITICAL"];
const STS = ["OPEN", "ASSIGNED", "IN_PROGRESS", "ON_HOLD", "RESOLVED", "CLOSED", "CANCELLED"];

const SO_TYPES = [
  "AMC_PREVENTIVE_MAINTENANCE",
  "AMC_BREAKDOWN_SERVICE",
  "WARRANTY_SERVICE",
  "PAID_SERVICE",
  "COMMISSIONING",
  "INSTALLATION",
  "INSPECTION",
  "REMOTE_SUPPORT",
  "MODIFICATION_UPGRADATION",
];
const SO_PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

export default function Service() {
  const { user, can } = useAuth();
  const [rows, setRows] = useState(null);
  const [serviceOrders, setServiceOrders] = useState([]);
  const [slaSummary, setSlaSummary] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [equipment, setEquipment] = useState([]);
  const [meta, setMeta] = useState({ engineers: [] });
  const [summary, setSummary] = useState(null);
  const [srvDash, setSrvDash] = useState(null);

  const [open, setOpen] = useState(false);
  const [soOpen, setSoOpen] = useState(false);
  const [soDetail, setSoDetail] = useState(null);
  const [detail, setDetail] = useState(null);
  const [filter, setFilter] = useState({ status: "all", priority: "all" });
  const [soFilter, setSoFilter] = useState({ business_segment: "all", revenue_type: "all" });

  // Service Order registration + live AMC coverage preview
  const EMPTY_SO_FORM = {
    customer_id: "",
    order_id: "",
    project_name: "",
    business_segment: "",
    industry: "",
    revenue_type: "Service",
    equipment_id: "",
    equipment_serial_no: "",
    equipment_name: "",
    site_address: "",
    service_type: "AMC_BREAKDOWN_SERVICE",
    priority: "HIGH",
    complaint_description: "",
    requested_visit_date: new Date().toISOString().slice(0, 10),
    assigned_engineer_id: "",
  };
  const [soForm, setSoForm] = useState(EMPTY_SO_FORM);
  const [covPreview, setCovPreview] = useState(null);
  const [assignForm, setAssignForm] = useState({ assigned_engineer_id: "", planned_visit_date: "", reason: "", engineer_instructions: "" });
  const [billForm, setBillForm] = useState({ doc_type: "INVOICE", labour_amount: 3500, travel_amount: 0, gst_percent: 18 });
  const [otpVerifyInput, setOtpVerifyInput] = useState("");
  const [exceptionReason, setExceptionReason] = useState("");
  const [busy, setBusy] = useState(false);

  // Legacy Ticket form
  const [f, setF] = useState({ customer_id: "", order_id: "", category: "SERVICE_CALL", priority: "NORMAL", subject: "", description: "", site_location: "", contact_name: "", contact_phone: "" });

  const load = useCallback(async () => {
    const params = {};
    if (filter.status !== "all") params.status = filter.status;
    if (filter.priority !== "all") params.priority = filter.priority;
    const soParams = {};
    if (soFilter.business_segment !== "all") soParams.business_segment = soFilter.business_segment;
    if (soFilter.revenue_type !== "all") soParams.revenue_type = soFilter.revenue_type;
    const [r, soRes, slaRes, c, o, eq, m, s, wfSrv] = await Promise.all([
      api.get("/service", { params }),
      api.get("/service-orders", { params: soParams }).catch(() => ({ data: { items: [] } })),
      api.get("/controls/sla/summary").catch(() => ({ data: null })),
      api.get("/customers"),
      api.get("/orders", { params: { page_size: 100 } }),
      api.get("/amc/equipment").catch(() => ({ data: { items: [] } })),
      api.get("/service-orders/meta").catch(() => ({ data: { engineers: [] } })),
      api.get("/service/summary/dashboard"),
      api.get("/workflow/dashboard", { params: { dept: "SRV" } }).catch(() => ({ data: null })),
    ]);
    setRows(r.data);
    setServiceOrders(soRes.data?.items || []);
    setSlaSummary(slaRes.data || null);
    setCustomers(c.data || []);
    setOrders(o.data?.items || []);
    setEquipment(eq.data?.items || []);
    setMeta(m.data || { engineers: [] });
    setSummary(s.data);
    setSrvDash(wfSrv?.data || null);
  }, [filter, soFilter]);

  useEffect(() => { load(); }, [load]);

  // Live AMC & Warranty coverage evaluation when Customer / Equipment / Service Type changes
  useEffect(() => {
    if (!soOpen || !soForm.customer_id) {
      setCovPreview(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await api.post("/service-orders/validate-coverage", {
          customer_id: Number(soForm.customer_id),
          equipment_id: soForm.equipment_id ? Number(soForm.equipment_id) : null,
          equipment_serial_no: soForm.equipment_serial_no,
          site_address: soForm.site_address,
          service_type: soForm.service_type,
        });
        setCovPreview(r.data);
      } catch {
        setCovPreview(null);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [soOpen, soForm.customer_id, soForm.equipment_id, soForm.equipment_serial_no, soForm.site_address, soForm.service_type]);

  const saveServiceOrder = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post("/service-orders", {
        ...soForm,
        customer_id: Number(soForm.customer_id),
        order_id: soForm.order_id ? Number(soForm.order_id) : null,
        equipment_id: soForm.equipment_id ? Number(soForm.equipment_id) : null,
        assigned_engineer_id: soForm.assigned_engineer_id ? Number(soForm.assigned_engineer_id) : null,
      });
      toast.success(`Service Order ${r.data.so_no} registered (${r.data.coverage_status})`);
      setSoForm(EMPTY_SO_FORM);
      setSoOpen(false);
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  const openSoDetail = async (so) => {
    try {
      const r = await api.get(`/service-orders/${so.id}`);
      setSoDetail(r.data);
      setAssignForm({
        assigned_engineer_id: r.data.assigned_engineer_id ? String(r.data.assigned_engineer_id) : "",
        planned_visit_date: r.data.planned_visit_date || "",
        reason: "",
        engineer_instructions: r.data.engineer_instructions || "",
      });
      setOtpVerifyInput("");
      setExceptionReason("");
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const approveCommercial = async (soId, approved = true) => {
    try {
      const r = await api.put(`/service-orders/${soId}/commercial-approval`, { approved });
      toast.success(approved ? "Paid service approved" : "Marked rejected");
      setSoDetail(r.data);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const submitAssign = async (e) => {
    e.preventDefault();
    if (!soDetail || !assignForm.assigned_engineer_id) return;
    try {
      const r = await api.put(`/service-orders/${soDetail.id}/assign`, {
        ...assignForm,
        assigned_engineer_id: Number(assignForm.assigned_engineer_id),
      });
      toast.success(`Engineer status: ${r.data.mode}`);
      setSoDetail(r.data.service_order);
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
  };

  const decideReassign = async (reassignId, approve = true) => {
    try {
      const r = await api.post(`/service-orders/reassignments/${reassignId}/decide`, { approve });
      toast.success(approve ? "Reassignment approved" : "Reassignment rejected");
      setSoDetail(r.data.service_order);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const issueSpareLine = async (spareId) => {
    try {
      await api.post(`/service-orders/spares/${spareId}/issue`, {});
      toast.success("Spares issued from Stores & inventory updated");
      openSoDetail(soDetail);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const returnSpareLine = async (spare) => {
    const qty = Number(spare.qty_issued || 0) - Number(spare.qty_returned || 0);
    if (qty <= 0) return;
    try {
      await api.post(`/service-orders/spares/${spare.id}/return`, { qty_returned: qty });
      toast.success("Unused spares returned to Stores stock");
      openSoDetail(soDetail);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const issueClosureOtp = async () => {
    if (!soDetail) return;
    try {
      const r = await api.post(`/service-orders/${soDetail.id}/otp/generate`, { ttl_minutes: 30 });
      toast.success(r.data.message || "OTP dispatched exclusively to Customer Portal");
      openSoDetail(soDetail);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const closeWithOtpOrOverride = async (managerOverride = false) => {
    if (!soDetail) return;
    try {
      const r = await api.post(`/service-orders/${soDetail.id}/otp/verify-close`, managerOverride ? { manager_override: true, exception_reason: exceptionReason } : { otp: otpVerifyInput });
      toast.success(`Closed (${r.data.closure_mode})`);
      setSoDetail(r.data.service_order);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const generateBill = async (e) => {
    e.preventDefault();
    if (!soDetail) return;
    try {
      const r = await api.post(`/service-orders/${soDetail.id}/generate-bill`, {
        doc_type: billForm.doc_type,
        labour_amount: Number(billForm.labour_amount || 0),
        travel_amount: Number(billForm.travel_amount || 0),
        gst_percent: Number(billForm.gst_percent || 18),
      });
      toast.success(`${billForm.doc_type} ${r.data.invoice?.invoice_no || r.data.quotation?.quote_no || ""} created`);
      openSoDetail(soDetail);
    } catch (e2) {
      toast.error(errText(e2));
    }
  };

  const runSlaScan = async () => {
    try {
      const r = await api.post("/controls/sla/scan", {});
      toast.success(`SLA scan completed: ${r.data.new_escalations || 0} new escalations (${r.data.open_sla_breaches || 0} total breaches)`);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  // Legacy Ticket helpers
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...f, customer_id: Number(f.customer_id), order_id: f.order_id ? Number(f.order_id) : null };
      const r = await api.post("/service", body);
      toast.success(`Ticket ${r.data.ticket_no} created`); setOpen(false);
      setF({ customer_id: "", order_id: "", category: "SERVICE_CALL", priority: "NORMAL", subject: "", description: "", site_location: "", contact_name: "", contact_phone: "" });
      load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const setStatus = async (t, status) => { try { await api.put(`/service/${t.id}`, { status }); load(); if (detail?.id === t.id) setDetail(null); } catch (e) { toast.error(errText(e)); } };
  const [reply, setReply] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyFiles, setReplyFiles] = useState([]);
  const uploadFile = async (file) => {
    const fd = new FormData(); fd.append("file", file);
    try {
      const r = await api.post(`/service/${detail.id}/attachments`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      setReplyFiles((prev) => [...prev, r.data]);
    } catch (e) { toast.error(errText(e)); }
  };
  const onFiles = (e) => { for (const file of (e.target.files || [])) uploadFile(file); e.target.value = ""; };
  const sendReply = async () => {
    if (!reply.trim() || !detail) return;
    setReplyBusy(true);
    try {
      await api.post(`/service/${detail.id}/reply-to-customer`, { message: reply, attachment_ids: replyFiles.map((x) => x.id) });
      toast.success("Reply visible to the customer in portal");
      setReply(""); setReplyFiles([]);
      const r = await api.get(`/service/${detail.id}`); setDetail(r.data);
    } catch (e) { toast.error(errText(e)); }
    setReplyBusy(false);
  };

  if (!rows) return <Loading />;

  const isManager = ["ITA", "MGT"].includes(user?.department?.code) || user?.role?.level === "HEAD" || can("service.approve");

  return (
    <div data-testid="service-page" className="space-y-4">
      <PageHeader eyebrow="Service Operations" title="Service Orders &amp; SLA Management" subtitle="Automated AMC validation, engineer dispatch, stores spares, PLC/SCADA backup vault, and OTP closure.">
        <Button variant="outline" onClick={runSlaScan} data-testid="sla-scan-btn">
          <BellRing className="h-4 w-4 mr-1.5" />Run SLA Breach Scan
        </Button>
        <Button variant="outline" asChild>
          <Link to="/service-engineer" data-testid="go-eng-portal-btn"><Wrench className="h-4 w-4 mr-1.5" />Engineer Portal</Link>
        </Button>
        {can("service.create") && (
          <>
            <Button variant="outline" onClick={() => setOpen(true)} data-testid="new-ticket-btn"><Plus className="h-4 w-4 mr-1.5" />New Ticket</Button>
            <Button onClick={() => setSoOpen(true)} data-testid="new-so-btn"><Plus className="h-4 w-4 mr-1.5" />New Service Order</Button>
          </>
        )}
      </PageHeader>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Service Orders</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{serviceOrders.length}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">SLA Breaches</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-red-700">{slaSummary?.open_sla_breaches ?? 0}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Pending Commercial</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-amber-700">{serviceOrders.filter((x) => x.status === "COMMERCIAL_REVIEW").length}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Active AMCs</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700">{srvDash?.active_amcs?.length ?? 0}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Pending PM Visits</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-indigo-700">{srvDash?.scheduled_visits?.length ?? 0}</div>
        </div>
      </div>

      <Tabs defaultValue="service-orders">
        <TabsList>
          <TabsTrigger value="service-orders" data-testid="tab-service-orders">Service Orders ({serviceOrders.length})</TabsTrigger>
          <TabsTrigger value="sla" data-testid="tab-sla">SLA &amp; Escalations ({slaSummary?.breaches?.length ?? 0})</TabsTrigger>
          <TabsTrigger value="tickets" data-testid="tab-tickets">Customer Tickets ({rows.length})</TabsTrigger>
          <TabsTrigger value="pm" data-testid="tab-pm">PM Schedule ({srvDash?.scheduled_visits?.length ?? 0})</TabsTrigger>
        </TabsList>

        {/* SERVICE ORDERS TAB */}
        <TabsContent value="service-orders" className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="w-60">
              <SegmentSelect
                includeAll
                allowInactive
                value={soFilter.business_segment}
                onValueChange={(v) => setSoFilter((p) => ({ ...p, business_segment: v }))}
                testId="so-segment-filter"
              />
            </div>
            <div className="w-48">
              <RevenueTypeSelect
                includeAll
                value={soFilter.revenue_type}
                onValueChange={(v) => setSoFilter((p) => ({ ...p, revenue_type: v }))}
                testId="so-revenue-type-filter"
              />
            </div>
          </div>
          {serviceOrders.length === 0 ? (
            <EmptyState icon={Wrench} title="No Service Orders yet" text="Create a Service Order with automatic AMC & Warranty coverage checking." />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>SO #</TableHead>
                    <TableHead>Customer &amp; Equipment</TableHead>
                    <TableHead>Segment / Revenue</TableHead>
                    <TableHead>Service Type &amp; Priority</TableHead>
                    <TableHead>Coverage / AMC</TableHead>
                    <TableHead>Assigned Engineer</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {serviceOrders.map((so) => (
                    <TableRow key={so.id} data-testid={`so-row-${so.id}`} className="cursor-pointer" onClick={() => openSoDetail(so)}>
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-primary">{so.so_no}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">{fmtDate(so.request_date)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-sm">{so.customer_name}</div>
                        <div className="text-xs text-muted-foreground">
                          {so.equipment_name || "Equipment"} {so.equipment_serial_no ? `(${so.equipment_serial_no})` : ""}
                          {so.industry ? ` · ${so.industry}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-medium max-w-[190px] truncate">{so.business_segment || "Unclassified"}</div>
                        <div className="text-[11px] text-muted-foreground">{so.revenue_type || "Service"}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div>{String(so.service_type || "").replace(/_/g, " ")}</div>
                        <div className={`font-semibold ${so.priority === "CRITICAL" ? "text-red-700" : so.priority === "HIGH" ? "text-orange-700" : "text-muted-foreground"}`}>{so.priority}</div>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap ${so.chargeable ? "bg-amber-50 text-amber-800 border-amber-200" : "bg-emerald-50 text-emerald-800 border-emerald-200"}`}>
                          {so.coverage_status?.replace(/_/g, " ")}
                        </span>
                        <div className="font-mono text-[11px] text-muted-foreground mt-0.5">{so.amc_no || "Non-AMC"}</div>
                      </TableCell>
                      <TableCell className="text-xs">{so.assigned_engineer?.full_name || "Unassigned"}</TableCell>
                      <TableCell><StatusBadge status={so.status} /></TableCell>
                      <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="outline" onClick={() => openSoDetail(so)} data-testid={`so-open-${so.id}`}>Manage</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        {/* SLA BREACHES & ESCALATIONS TAB */}
        <TabsContent value="sla" className="mt-3 space-y-3">
          {!slaSummary?.breaches?.length ? (
            <EmptyState icon={CheckCircle2} title="Zero active SLA breaches" text="Click 'Run SLA Breach Scan' to check Service Order response/resolution deadlines, overdue AMCs, and expiring QA instruments." />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Ref #</TableHead><TableHead>Kind</TableHead><TableHead>Severity</TableHead><TableHead>Details</TableHead><TableHead>Due / Timestamp</TableHead></TableRow></TableHeader>
                <TableBody>
                  {slaSummary.breaches.map((b, idx) => (
                    <TableRow key={idx}>
                      <TableCell className="font-mono text-xs font-semibold">{b.entity_ref}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{b.breach_kind.replace(/_/g, " ")}</TableCell>
                      <TableCell><StatusBadge status={b.severity} /></TableCell>
                      <TableCell className="text-xs">{b.details}</TableCell>
                      <TableCell className="text-xs tabular-nums whitespace-nowrap">{fmtDate(b.due_at || b.created_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        {/* LEGACY TICKETS TAB */}
        <TabsContent value="tickets" className="mt-3 space-y-3">
          <div className="flex gap-2">
            <Select value={filter.status} onValueChange={(v) => setFilter({ ...filter, status: v })}><SelectTrigger className="w-[180px]" data-testid="svc-status-filter"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{STS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
            <Select value={filter.priority} onValueChange={(v) => setFilter({ ...filter, priority: v })}><SelectTrigger className="w-[180px]" data-testid="svc-priority-filter"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All priorities</SelectItem>{PRIS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
          </div>
          {rows.length === 0 ? <EmptyState icon={Wrench} title="No tickets" text="Create a new ticket or ask customers to use the portal." /> : (
            <div className="bg-card border rounded-lg overflow-hidden">
              <Table><TableHeader><TableRow><TableHead>Ticket #</TableHead><TableHead>Date</TableHead><TableHead>Customer</TableHead><TableHead>Subject</TableHead><TableHead>Category</TableHead><TableHead>Priority</TableHead><TableHead>Source</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>{rows.map((t) => (<TableRow key={t.id} className="cursor-pointer" onClick={() => setDetail(t)} data-testid={`tkt-row-${t.id}`}>
                  <TableCell className="font-mono text-xs">{t.ticket_no}</TableCell><TableCell>{fmtDate(t.raised_date)}</TableCell>
                  <TableCell>{t.customer_name}</TableCell><TableCell>{t.subject}</TableCell>
                  <TableCell className="text-xs">{t.category}</TableCell>
                  <TableCell className={t.priority === "CRITICAL" ? "text-red-700 font-semibold" : t.priority === "HIGH" ? "text-orange-700" : ""}>{t.priority}</TableCell>
                  <TableCell className="text-xs">{t.source}</TableCell><TableCell><StatusBadge status={t.status} /></TableCell>
                </TableRow>))}</TableBody></Table>
            </div>)}
        </TabsContent>

        {/* PM SCHEDULE TAB */}
        <TabsContent value="pm" className="mt-3">
          <div className="bg-card border rounded-lg p-4">
            <div className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5 text-indigo-700 mb-3"><CalendarClock className="h-3.5 w-3.5" />Upcoming PM Visits ({srvDash?.scheduled_visits?.length || 0})</div>
            {(srvDash?.scheduled_visits || []).length === 0 ? (
              <div className="text-xs text-muted-foreground py-2">No pending scheduled PM visits.</div>
            ) : (
              <div className="space-y-1.5">
                {srvDash.scheduled_visits.map((v) => (
                  <Link key={v.id} to={v.order_id ? `/orders/${v.order_id}?tab=workflow` : "/amc"} className="flex items-center justify-between border rounded px-3 py-2 text-xs hover:bg-muted/30">
                    <div><span className="font-mono font-semibold mr-2">{v.visit_no}</span><span className="text-muted-foreground">{v.visit_type} · {fmtDate(v.scheduled_date)}</span></div>
                    <StatusBadge status={v.status} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* New Service Order Dialog (w/ Automatic AMC Coverage Preview) */}
      <Dialog open={soOpen} onOpenChange={setSoOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="so-create-dialog">
          <DialogHeader>
            <DialogTitle>Register Service Order</DialogTitle>
            <DialogDescription>Automatically checks active AMC contracts, equipment coverage, and warranty status. Never rejects non-AMC/expired calls.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveServiceOrder} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Customer" required>
              <Select
                value={soForm.customer_id}
                onValueChange={(v) => {
                  const cust = customers.find((x) => String(x.id) === v);
                  setSoForm((prev) => ({ ...prev, customer_id: v, industry: prev.industry || cust?.industry || "" }));
                }}
              >
                <SelectTrigger data-testid="so-customer"><SelectValue placeholder="Pick customer" /></SelectTrigger>
                <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Related Sales Order">
              <Select
                value={String(soForm.order_id || "none")}
                onValueChange={(v) => {
                  if (v === "none") {
                    setSoForm((prev) => ({ ...prev, order_id: "" }));
                    return;
                  }
                  const ord = orders.find((x) => String(x.id) === v);
                  setSoForm((prev) => ({
                    ...prev,
                    order_id: v,
                    customer_id: prev.customer_id || (ord?.customer_id ? String(ord.customer_id) : ""),
                    project_name: prev.project_name || ord?.project_name || "",
                    site_address: prev.site_address || ord?.project_location || "",
                    business_segment: prev.business_segment || ord?.business_segment || "",
                    industry: prev.industry || ord?.industry || "",
                  }));
                }}
              >
                <SelectTrigger data-testid="so-order-select"><SelectValue placeholder="Optional Sales Order" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No linked order</SelectItem>
                  {orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Equipment (from Register)">
              <Select value={soForm.equipment_id} onValueChange={(v) => { const eq = equipment.find((x) => String(x.id) === v); setSoForm((prev) => ({ ...prev, equipment_id: v, equipment_name: eq?.equipment_name || "", equipment_serial_no: eq?.serial_number || "", site_address: eq?.installed_location || prev.site_address })); }}>
                <SelectTrigger data-testid="so-equipment"><SelectValue placeholder="Optional / Enter manual S/N" /></SelectTrigger>
                <SelectContent>{equipment.filter((x) => !soForm.customer_id || String(x.customer_id) === String(soForm.customer_id)).map((eq) => <SelectItem key={eq.id} value={String(eq.id)}>{eq.equipment_name} ({eq.serial_number || eq.equipment_code})</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Service Type" required>
              <Select
                value={soForm.service_type}
                onValueChange={(v) => {
                  const inferredRev = v === "COMMISSIONING" ? "Commissioning" : v === "INSTALLATION" ? "Installation" : v.startsWith("AMC_") ? "AMC" : "Service";
                  setSoForm((prev) => ({ ...prev, service_type: v, revenue_type: inferredRev }));
                }}
              >
                <SelectTrigger data-testid="so-type"><SelectValue /></SelectTrigger>
                <SelectContent>{SO_TYPES.map((t) => <SelectItem key={t} value={t}>{t.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Business Segment">
              <SegmentSelect
                value={soForm.business_segment || ""}
                onValueChange={(v) => setSoForm((prev) => ({ ...prev, business_segment: v }))}
                testId="so-segment-select"
              />
            </Field>
            <Field label="Customer Industry">
              <Input
                value={soForm.industry || ""}
                onChange={(e) => setSoForm({ ...soForm, industry: e.target.value })}
                placeholder="e.g. Sugar, Cement, Solar"
                data-testid="so-industry-input"
              />
            </Field>
            <Field label="Revenue Type">
              <RevenueTypeSelect
                value={soForm.revenue_type || "Service"}
                onValueChange={(v) => setSoForm((prev) => ({ ...prev, revenue_type: v }))}
                testId="so-revenue-type-select"
              />
            </Field>
            <Field label="Priority">
              <Select value={soForm.priority} onValueChange={(v) => setSoForm({ ...soForm, priority: v })}>
                <SelectTrigger data-testid="so-priority"><SelectValue /></SelectTrigger>
                <SelectContent>{SO_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Project Name"><Input value={soForm.project_name || ""} onChange={(e) => setSoForm({ ...soForm, project_name: e.target.value })} /></Field>
            <Field label="Equipment Name"><Input value={soForm.equipment_name} onChange={(e) => setSoForm({ ...soForm, equipment_name: e.target.value })} /></Field>
            <Field label="Equipment Serial Number"><Input value={soForm.equipment_serial_no} onChange={(e) => setSoForm({ ...soForm, equipment_serial_no: e.target.value })} data-testid="so-serial-input" /></Field>
            <Field label="Site Address" className="sm:col-span-2"><Input value={soForm.site_address} onChange={(e) => setSoForm({ ...soForm, site_address: e.target.value })} /></Field>

            {covPreview && (
              <div className={`sm:col-span-2 rounded-md border p-3 text-xs ${covPreview.chargeable ? "bg-amber-50 border-amber-300 text-amber-900" : "bg-emerald-50 border-emerald-300 text-emerald-900"}`} data-testid="so-coverage-preview">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4" />
                  Automatic Coverage Check: {covPreview.coverage_status?.replace(/_/g, " ")} {covPreview.amc_no ? `(${covPreview.amc_no})` : ""}
                </div>
                <div className="mt-1">{covPreview.reason}</div>
                <div className="mt-1 font-medium">Spares Covered: {covPreview.spares_covered ? "Yes" : "No (Chargeable)"} · Commercial Review: {covPreview.commercial_review_status}</div>
              </div>
            )}

            <Field label="Complaint / Scope Description" className="sm:col-span-2">
              <Textarea rows={2} value={soForm.complaint_description} onChange={(e) => setSoForm({ ...soForm, complaint_description: e.target.value })} data-testid="so-desc" />
            </Field>
            <Field label="Requested Visit Date"><Input type="date" value={soForm.requested_visit_date} onChange={(e) => setSoForm({ ...soForm, requested_visit_date: e.target.value })} /></Field>
            <Field label="Assign Engineer">
              <Select value={soForm.assigned_engineer_id} onValueChange={(v) => setSoForm({ ...soForm, assigned_engineer_id: v })}>
                <SelectTrigger data-testid="so-engineer"><SelectValue placeholder="Assign later" /></SelectTrigger>
                <SelectContent>{(meta.engineers || []).map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setSoOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !soForm.customer_id} data-testid="so-save-btn">{busy ? "Registering…" : "Register Service Order"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Service Order Detail / Manage Modal */}
      <Dialog open={Boolean(soDetail)} onOpenChange={(v) => !v && setSoDetail(null)}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="so-detail-dialog">
          {soDetail && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <span className="font-mono">{soDetail.so_no}</span> · {soDetail.customer_name}
                  <StatusBadge status={soDetail.status} />
                </DialogTitle>
                <DialogDescription>
                  {String(soDetail.service_type || "").replace(/_/g, " ")} · {soDetail.coverage_status?.replace(/_/g, " ")} {soDetail.amc_no ? `(${soDetail.amc_no})` : ""}
                  {(soDetail.business_segment || soDetail.industry || soDetail.revenue_type) && (
                    <span> · {[soDetail.business_segment, soDetail.industry ? `Industry: ${soDetail.industry}` : null, soDetail.revenue_type ? `Revenue: ${soDetail.revenue_type}` : null].filter(Boolean).join(" | ")}</span>
                  )}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => downloadFile(`/service-orders/${soDetail.id}/report.pdf`, {}, `Service_Report_${soDetail.so_no}.pdf`)} data-testid="so-pdf-btn">
                    <FileDown className="h-3.5 w-3.5 mr-1" />Service Report PDF
                  </Button>
                  {soDetail.chargeable && !soDetail.paid_service_approved && isManager && (
                    <Button size="sm" onClick={() => approveCommercial(soDetail.id, true)} data-testid="so-commercial-approve-btn">
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />Approve Paid Service
                    </Button>
                  )}
                </div>

                {/* Engineer Assignment / Reassignment */}
                <div className="border rounded-md p-3 space-y-2 bg-muted/20">
                  <div className="font-semibold uppercase flex items-center gap-1.5"><UserPlus className="h-3.5 w-3.5 text-primary" />Engineer Assignment &amp; Reassignment</div>
                  <form onSubmit={submitAssign} className="grid sm:grid-cols-4 gap-2">
                    <Select value={assignForm.assigned_engineer_id} onValueChange={(v) => setAssignForm((p) => ({ ...p, assigned_engineer_id: v }))}>
                      <SelectTrigger><SelectValue placeholder="Pick engineer" /></SelectTrigger>
                      <SelectContent>{(meta.engineers || []).map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input type="date" value={assignForm.planned_visit_date} onChange={(e) => setAssignForm((p) => ({ ...p, planned_visit_date: e.target.value }))} />
                    <Input placeholder="Reassignment reason" value={assignForm.reason} onChange={(e) => setAssignForm((p) => ({ ...p, reason: e.target.value }))} />
                    <Button type="submit" size="sm" data-testid="so-assign-btn">Assign / Reassign</Button>
                  </form>
                  {(soDetail.reassignments || []).filter((r) => r.status === "PENDING_APPROVAL").map((r) => (
                    <div key={r.id} className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded p-2">
                      <span>Pending Reassignment: {r.from_engineer_name} → <b>{r.to_engineer_name}</b> ({r.reason})</span>
                      {isManager && (
                        <div className="flex gap-1">
                          <Button size="sm" className="h-6 px-2" onClick={() => decideReassign(r.id, true)}>Approve</Button>
                          <Button size="sm" variant="outline" className="h-6 px-2" onClick={() => decideReassign(r.id, false)}>Reject</Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Stores Spares Fulfillment */}
                <div className="border rounded-md p-3 space-y-2">
                  <div className="font-semibold uppercase">Stores Spare Issues &amp; Returns ({soDetail.spares?.length || 0})</div>
                  {(soDetail.spares || []).length === 0 ? (
                    <div className="text-muted-foreground">No spares requested for this Service Order yet.</div>
                  ) : (
                    <div className="divide-y border rounded">
                      {soDetail.spares.map((sp) => (
                        <div key={sp.id} className="p-2 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-semibold mr-1">{sp.item_code}</span>{sp.item_name}
                            <span className="text-muted-foreground ml-2 tabular-nums">Req: {sp.qty_requested} · Issued: {sp.qty_issued} · Consumed: {sp.qty_consumed}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <StatusBadge status={sp.stores_status} />
                            {sp.stores_status === "REQUESTED" && (
                              <Button size="sm" className="h-6 px-2" onClick={() => issueSpareLine(sp.id)} data-testid={`so-spare-issue-${sp.id}`}>Issue from Stores</Button>
                            )}
                            {sp.stores_status === "ISSUED" && (
                              <Button size="sm" variant="outline" className="h-6 px-2" onClick={() => returnSpareLine(sp)} data-testid={`so-spare-return-${sp.id}`}>Return Unused</Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Customer Closure OTP */}
                {soDetail.status !== "CLOSED" && (
                  <div className="border rounded-md p-3 space-y-2 bg-muted/20">
                    <div className="font-semibold uppercase flex items-center gap-1.5"><KeyRound className="h-3.5 w-3.5 text-primary" />Customer OTP Closure</div>
                    <div className="flex flex-wrap gap-2 items-center">
                      <Button size="sm" variant="outline" onClick={issueClosureOtp} data-testid="so-otp-issue-btn">Generate Customer Portal OTP</Button>
                      <Input className="w-36 h-8 font-mono" placeholder="6-digit OTP" value={otpVerifyInput} onChange={(e) => setOtpVerifyInput(e.target.value)} data-testid="so-otp-verify-input" />
                      <Button size="sm" onClick={() => closeWithOtpOrOverride(false)} data-testid="so-otp-close-btn">Verify &amp; Close</Button>
                    </div>
                    {isManager && (
                      <div className="flex flex-wrap gap-2 items-center pt-1">
                        <Input className="flex-1 h-8" placeholder="Manager Exception Closure Reason (min 8 chars)" value={exceptionReason} onChange={(e) => setExceptionReason(e.target.value)} />
                        <Button size="sm" variant="destructive" disabled={exceptionReason.trim().length < 8} onClick={() => closeWithOtpOrOverride(true)} data-testid="so-exception-close-btn">
                          <AlertTriangle className="h-3.5 w-3.5 mr-1" />Exception Override Close
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {/* Chargeable Service Billing / Quotation */}
                <div className="border rounded-md p-3 space-y-2">
                  <div className="font-semibold uppercase flex items-center gap-1.5"><ReceiptText className="h-3.5 w-3.5 text-primary" />Service Quotation &amp; Chargeable Billing ({soDetail.charges?.length || 0})</div>
                  <form onSubmit={generateBill} className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                    <div>
                      <label className="text-[11px] text-muted-foreground">Doc Type</label>
                      <Select value={billForm.doc_type} onValueChange={(v) => setBillForm((p) => ({ ...p, doc_type: v }))}>
                        <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="INVOICE">Tax Invoice</SelectItem><SelectItem value="QUOTATION">Paid Quote</SelectItem></SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-[11px] text-muted-foreground">Labour (INR)</label>
                      <Input type="number" className="h-8" value={billForm.labour_amount} onChange={(e) => setBillForm((p) => ({ ...p, labour_amount: e.target.value }))} />
                    </div>
                    <div>
                      <label className="text-[11px] text-muted-foreground">Travel (INR)</label>
                      <Input type="number" className="h-8" value={billForm.travel_amount} onChange={(e) => setBillForm((p) => ({ ...p, travel_amount: e.target.value }))} />
                    </div>
                    <div>
                      <label className="text-[11px] text-muted-foreground">GST %</label>
                      <Input type="number" className="h-8" value={billForm.gst_percent} onChange={(e) => setBillForm((p) => ({ ...p, gst_percent: e.target.value }))} />
                    </div>
                    <Button type="submit" size="sm" className="h-8" data-testid="so-bill-btn">Generate {billForm.doc_type === "INVOICE" ? "Invoice" : "Quote"}</Button>
                  </form>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Legacy Ticket Modals (preserved) */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="ticket-dialog">
          <DialogHeader><DialogTitle>New service ticket</DialogTitle></DialogHeader>
          <form onSubmit={save} className="grid grid-cols-2 gap-3">
            <Field label="Customer" required className="col-span-2">
              <Select value={String(f.customer_id || "")} onValueChange={(v) => setF({ ...f, customer_id: v })}><SelectTrigger data-testid="tkt-customer"><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label="Order (optional)" className="col-span-2">
              <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}><SelectTrigger data-testid="tkt-order"><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label="Category"><Select value={f.category} onValueChange={(v) => setF({ ...f, category: v })}><SelectTrigger data-testid="tkt-cat"><SelectValue /></SelectTrigger><SelectContent>{CATS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Priority"><Select value={f.priority} onValueChange={(v) => setF({ ...f, priority: v })}><SelectTrigger data-testid="tkt-pri"><SelectValue /></SelectTrigger><SelectContent>{PRIS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Subject" required className="col-span-2"><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} data-testid="tkt-subject" required /></Field>
            <Field label="Description" className="col-span-2"><Textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="tkt-desc" /></Field>
            <Field label="Site location" className="col-span-2"><Input value={f.site_location} onChange={(e) => setF({ ...f, site_location: e.target.value })} data-testid="tkt-site" /></Field>
            <Field label="Contact name"><Input value={f.contact_name} onChange={(e) => setF({ ...f, contact_name: e.target.value })} data-testid="tkt-contact" /></Field>
            <Field label="Contact phone"><Input value={f.contact_phone} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} data-testid="tkt-phone" /></Field>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" data-testid="tkt-save">Create</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detail} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="ticket-detail">
          {detail && (<><DialogHeader><DialogTitle>{detail.ticket_no} · {detail.subject}</DialogTitle>
            <DialogDescription>{detail.customer_name} · {detail.category} · <StatusBadge status={detail.status} /></DialogDescription></DialogHeader>
          <div className="space-y-3 text-sm">
            {detail.description && <div><div className="text-xs font-medium uppercase text-muted-foreground mb-1">Description</div>{detail.description}</div>}
            {detail.site_location && <div><div className="text-xs font-medium uppercase text-muted-foreground">Site</div>{detail.site_location}</div>}
            <div><div className="text-xs font-medium uppercase text-muted-foreground mb-1">Conversation</div>
              <div className="space-y-2 bg-muted/30 border rounded-md p-3 max-h-64 overflow-y-auto">
                {(detail.updates || []).length === 0 ? (<div className="text-xs text-muted-foreground">No messages yet.</div>) : (detail.updates || []).map((u) => {
                  const fromCustomer = u.update_type === "REPLY_FROM_CUSTOMER" || (u.update_type === "CREATE" && detail.source === "CUSTOMER_PORTAL");
                  const toCustomer = u.update_type === "REPLY_TO_CUSTOMER";
                  return (<div key={u.id} className={`rounded-md p-2 text-xs border ${fromCustomer ? "bg-sky-50 border-sky-200" : toCustomer ? "bg-emerald-50 border-emerald-200" : "bg-card"}`}>
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="font-semibold">{u.actor_name || "System"} <span className="text-[10px] text-muted-foreground ml-1">· {u.update_type}</span></span>
                      <span className="text-[10px] text-muted-foreground">{fmtDate(u.created_at)}</span>
                    </div>
                    <div className="whitespace-pre-wrap">{u.message}</div>
                    {(u.attachments || []).length > 0 && (<div className="flex flex-wrap gap-1 mt-1.5">{u.attachments.map((a) => (<a key={a.id} href={`${API}/service/attachments/${a.id}`} target="_blank" rel="noreferrer" className="text-[11px] inline-flex items-center gap-1 px-2 py-0.5 border rounded bg-card hover:bg-muted/30" data-testid={`attach-${a.id}`}><Paperclip className="h-3 w-3" />{a.name} <span className="text-muted-foreground">· {(a.size_bytes / 1024).toFixed(1)} KB</span></a>))}</div>)}
                  </div>);
                })}
              </div>
            </div>
            {can("service.edit") && !["CLOSED", "CANCELLED"].includes(detail.status) && (<div>
              <div className="text-xs font-medium uppercase text-muted-foreground mb-1">Reply to customer</div>
              <Textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Message visible to the customer in their portal…" data-testid="svc-reply-text" />
              {replyFiles.length > 0 && (<div className="flex flex-wrap gap-1 mt-1">{replyFiles.map((a) => (<span key={a.id} className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 bg-muted/40 rounded border" data-testid={`pending-attach-${a.id}`}><Paperclip className="h-3 w-3" />{a.name}<button type="button" onClick={() => setReplyFiles((p) => p.filter((x) => x.id !== a.id))}><X className="h-3 w-3 ml-1 opacity-60 hover:opacity-100" /></button></span>))}</div>)}
              <div className="flex justify-between items-center mt-1.5">
                <label className="text-xs text-muted-foreground inline-flex items-center gap-1 cursor-pointer" data-testid="svc-attach-label">
                  <Paperclip className="h-3.5 w-3.5" />Attach file
                  <input type="file" className="hidden" onChange={onFiles} data-testid="svc-attach-input" accept="image/*,application/pdf,text/*" />
                </label>
                <Button size="sm" onClick={sendReply} disabled={replyBusy || !reply.trim()} data-testid="svc-reply-send"><MessageSquareReply className="h-3.5 w-3.5 mr-1" />Send reply</Button>
              </div>
            </div>)}
          </div>
          <DialogFooter className="flex gap-2">
            {["RESOLVED", "CLOSED"].includes(detail.status) && (
              <Button variant="outline" onClick={() => downloadFile(`/service/${detail.id}/report.pdf`, {}, `Service_Report_${detail.ticket_no.replace(/\//g, "_")}.pdf`)} data-testid="svc-report-pdf"><FileDown className="h-4 w-4 mr-1.5" />Download service report</Button>
            )}
            {can("service.edit") && detail.status === "OPEN" && <Button onClick={() => setStatus(detail, "IN_PROGRESS")} data-testid="tkt-start">Start work</Button>}
            {can("service.edit") && ["IN_PROGRESS", "OPEN", "ASSIGNED"].includes(detail.status) && <Button onClick={() => setStatus(detail, "RESOLVED")} data-testid="tkt-resolve">Mark resolved</Button>}
            {can("service.edit") && detail.status === "RESOLVED" && <Button onClick={() => setStatus(detail, "CLOSED")} data-testid="tkt-close">Close</Button>}
          </DialogFooter></>)}
        </DialogContent>
      </Dialog>
    </div>
  );
}
