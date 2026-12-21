import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Search, Pencil, RefreshCw, GitMerge, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtINRShort, timeAgo } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";

const STAGES = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"];
const SOURCES = ["Website", "Referral", "Exhibition", "Cold-call", "Existing Customer", "Other"];
const DEFAULT_ORDER_TYPES = ["Manufacturing", "AMC", "Service", "Trading"];
const EMPTY = {
  company_name: "",
  contact_person: "",
  designation: "",
  phone: "",
  email: "",
  city: "",
  state: "",
  industry: "",
  business_segment: "",
  lead_source: "",
  source: "",
  order_type: "",
  expected_value: "",
  expected_closure_date: "",
  expected_closure: "",
  stage: "NEW",
  notes: "",
  lost_reason: "",
  segment_change_reason: "",
};

function LeadForm({ open, onOpenChange, initial, onSaved, orderTypes = DEFAULT_ORDER_TYPES }) {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initial) {
      const cleaned = Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ""]));
      setF({
        ...EMPTY,
        ...cleaned,
        lead_source: cleaned.lead_source || cleaned.source || "",
        source: cleaned.source || cleaned.lead_source || "",
        expected_closure_date: cleaned.expected_closure_date || cleaned.expected_closure || "",
        expected_closure: cleaned.expected_closure || cleaned.expected_closure_date || "",
        segment_change_reason: "",
      });
    } else {
      setF(EMPTY);
    }
  }, [open, initial]);

  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e?.target ? e.target.value : e }));

  const segmentChanged = Boolean(
    initial && initial.business_segment && f.business_segment && f.business_segment !== initial.business_segment
  );

  const save = async (e) => {
    e.preventDefault();
    if (!f.company_name.trim()) {
      toast.error("Company name is required");
      return;
    }
    if (!f.business_segment) {
      toast.error("Business segment is required");
      return;
    }
    setBusy(true);
    const body = { ...f };
    body.expected_value = f.expected_value === "" ? null : Number(f.expected_value);
    const closureVal = f.expected_closure_date || f.expected_closure || null;
    body.expected_closure_date = closureVal;
    body.expected_closure = closureVal;
    const srcVal = f.lead_source || f.source || null;
    body.lead_source = srcVal;
    body.source = srcVal;
    Object.keys(body).forEach((k) => {
      if (body[k] === "") body[k] = null;
    });
    body.company_name = f.company_name.trim();
    body.business_segment = f.business_segment;
    body.industry = f.industry ? String(f.industry).trim() : "";
    body.stage = f.stage || "NEW";
    try {
      const r = initial ? await api.put(`/crm/leads/${initial.id}`, body) : await api.post("/crm/leads", body);
      toast.success(initial ? "Lead updated" : `Lead ${r.data.lead_no} created`);
      onOpenChange(false);
      onSaved();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="lead-form-dialog">
        <DialogHeader>
          <DialogTitle>{initial ? `Edit ${initial.lead_no}` : "New lead"}</DialogTitle>
          <DialogDescription>
            Capture a new opportunity. Classify customer industry separately from Ability&apos;s Business Segment.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Company name" required className="md:col-span-2">
            <Input data-testid="lead-company-input" value={f.company_name} onChange={set("company_name")} required />
          </Field>
          <Field label="Lead stage" required>
            <Select value={f.stage} onValueChange={set("stage")}>
              <SelectTrigger data-testid="lead-stage-select"><SelectValue /></SelectTrigger>
              <SelectContent>{STAGES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Contact person"><Input data-testid="lead-contact-input" value={f.contact_person} onChange={set("contact_person")} /></Field>
          <Field label="Designation"><Input data-testid="lead-designation-input" value={f.designation} onChange={set("designation")} /></Field>
          <Field label="Phone"><Input data-testid="lead-phone-input" value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Email"><Input type="email" data-testid="lead-email-input" value={f.email} onChange={set("email")} /></Field>
          <Field label="City"><Input data-testid="lead-city-input" value={f.city} onChange={set("city")} /></Field>
          <Field label="State"><Input data-testid="lead-state-input" value={f.state} onChange={set("state")} /></Field>

          <Field label="Business segment" required className="md:col-span-2" hint="Ability solution category (from centralized master)">
            <SegmentSelect
              value={f.business_segment}
              onValueChange={(v) => setF((prev) => ({ ...prev, business_segment: v }))}
              allowInactive={Boolean(initial)}
              testId="lead-segment-select"
            />
          </Field>
          <Field label="Customer industry" hint="e.g. Sugar, Cement, Pharma, Steel">
            <Input
              data-testid="lead-industry-input"
              value={f.industry}
              onChange={set("industry")}
              placeholder="e.g. Sugar Industry"
            />
          </Field>

          {segmentChanged && (
            <Field label="Business segment change reason" className="md:col-span-3" hint={`Changing from "${initial.business_segment}" (recorded in audit trail)`}>
              <Input
                data-testid="lead-segment-reason-input"
                value={f.segment_change_reason}
                onChange={set("segment_change_reason")}
                placeholder="Reason for updating segment (optional)"
              />
            </Field>
          )}

          <Field label="Lead source">
            <Select
              value={f.lead_source || undefined}
              onValueChange={(v) => setF((prev) => ({ ...prev, lead_source: v, source: v }))}
            >
              <SelectTrigger data-testid="lead-source-select"><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>{SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Order type">
            <Select value={f.order_type || undefined} onValueChange={set("order_type")}>
              <SelectTrigger data-testid="lead-order-type-select"><SelectValue placeholder="Select order type" /></SelectTrigger>
              <SelectContent>{orderTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Expected value (₹)">
            <Input type="number" min="0" data-testid="lead-expected-value-input" value={f.expected_value} onChange={set("expected_value")} />
          </Field>
          <Field label="Expected closure date">
            <Input
              type="date"
              data-testid="lead-expected-closure-input"
              value={f.expected_closure_date || ""}
              onChange={(e) => setF((prev) => ({ ...prev, expected_closure_date: e.target.value, expected_closure: e.target.value }))}
            />
          </Field>
          <Field label="Notes" className="md:col-span-3">
            <Textarea rows={2} data-testid="lead-notes-input" value={f.notes} onChange={set("notes")} />
          </Field>
          {f.stage === "LOST" && (
            <Field label="Lost reason" className="md:col-span-3">
              <Textarea rows={2} data-testid="lead-lost-reason-input" value={f.lost_reason} onChange={set("lost_reason")} />
            </Field>
          )}
          <DialogFooter className="md:col-span-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="lead-save-button">{busy ? "Saving…" : "Save lead"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConvertDialog({ lead, open, onOpenChange, onDone, orderTypes = DEFAULT_ORDER_TYPES }) {
  const [customers, setCustomers] = useState([]);
  const [cid, setCid] = useState("");
  const [create, setCreate] = useState(true);
  const [ctype, setCtype] = useState("Prospect");
  const [gstin, setGstin] = useState("");
  const [orderType, setOrderType] = useState(lead?.order_type || "");
  const [businessSegment, setBusinessSegment] = useState(lead?.business_segment || "");
  const [industry, setIndustry] = useState(lead?.industry || "");
  const [revenueType, setRevenueType] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setOrderType(lead?.order_type || "");
      setBusinessSegment(lead?.business_segment || "");
      setIndustry(lead?.industry || "");
      setRevenueType("");
      api.get("/customers?status=active").then((r) => setCustomers(r.data)).catch(() => {});
    }
  }, [open, lead]);

  const run = async () => {
    if (!businessSegment) {
      toast.error("Active Business Segment is required before converting to an Enquiry");
      return;
    }
    setBusy(true);
    try {
      const body = {
        ...(create
          ? { create_customer: true, customer_type: ctype, gstin: gstin || null }
          : { customer_id: Number(cid) }),
        order_type: orderType || null,
        business_segment: businessSegment,
        industry: industry || "",
        revenue_type: revenueType || undefined,
      };
      const r = await api.post(`/crm/leads/${lead.id}/convert`, body);
      toast.success(`Lead converted to enquiry ${r.data.enquiry_no || r.data.enquiry?.enquiry_no || ""}`);
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="lead-convert-dialog">
        <DialogHeader>
          <DialogTitle>Convert {lead?.lead_no}</DialogTitle>
          <DialogDescription>Convert lead to customer &amp; enquiry while preserving Business Segment and Industry.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-3">
            <Button type="button" variant={create ? "default" : "outline"} onClick={() => setCreate(true)} data-testid="convert-new-customer">Create new customer</Button>
            <Button type="button" variant={!create ? "default" : "outline"} onClick={() => setCreate(false)} data-testid="convert-existing-customer">Link to existing</Button>
          </div>
          {create ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Customer type"><Input value={ctype} onChange={(e) => setCtype(e.target.value)} data-testid="convert-ctype-input" /></Field>
              <Field label="GSTIN (optional)"><Input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} data-testid="convert-gstin-input" /></Field>
            </div>
          ) : (
            <Field label="Pick customer">
              <Select value={cid || undefined} onValueChange={setCid}>
                <SelectTrigger data-testid="convert-customer-select"><SelectValue placeholder="Select customer" /></SelectTrigger>
                <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Business segment" required>
            <SegmentSelect
              value={businessSegment}
              onValueChange={setBusinessSegment}
              testId="lead-convert-segment"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Customer industry">
              <Input value={industry} onChange={(e) => setIndustry(e.target.value)} data-testid="lead-convert-industry" />
            </Field>
            <Field label="Revenue type">
              <RevenueTypeSelect
                value={revenueType}
                onValueChange={setRevenueType}
                placeholder="Auto from order type"
                testId="lead-convert-revenue-type"
              />
            </Field>
          </div>
          <Field label="Order type">
            <Select value={orderType || undefined} onValueChange={setOrderType}>
              <SelectTrigger data-testid="lead-convert-order-type"><SelectValue placeholder="Select order type (optional)" /></SelectTrigger>
              <SelectContent>{orderTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" onClick={run} disabled={busy || (!create && !cid) || !businessSegment} data-testid="convert-run-button">
            {busy ? "Converting…" : "Convert to enquiry"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Leads() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("all");
  const [segmentFilter, setSegmentFilter] = useState("all");
  const [orderTypeFilter, setOrderTypeFilter] = useState("all");
  const [orderTypes, setOrderTypes] = useState(DEFAULT_ORDER_TYPES);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [convertLead, setConvertLead] = useState(null);

  useEffect(() => {
    api.get("/orders/meta").then((r) => {
      if (Array.isArray(r.data?.order_types) && r.data.order_types.length > 0) setOrderTypes(r.data.order_types);
    }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const r = await api.get("/crm/leads", {
        params: {
          q: q || undefined,
          stage: stage === "all" ? undefined : stage,
          order_type: orderTypeFilter === "all" ? undefined : orderTypeFilter,
          business_segment: segmentFilter === "all" ? undefined : segmentFilter,
        },
      });
      setRows(r.data.items);
      setPipeline(r.data.pipeline);
    } catch (e) {
      toast.error(errText(e));
      setRows([]);
    }
  }, [q, stage, orderTypeFilter, segmentFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const openId = params.get("open");
    if (openId && rows) {
      const r = rows.find((x) => String(x.id) === openId);
      if (r) { setEditing(r); setFormOpen(true); }
    }
  }, [params, rows]);

  return (
    <div>
      <PageHeader eyebrow="CRM" title="Leads" subtitle="Opportunity capture and qualification with centralized Business Segment classification.">
        <Button variant="outline" onClick={load} data-testid="leads-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("crm.create") && <Button onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="lead-new-button"><Plus className="h-4 w-4 mr-1.5" />New lead</Button>}
      </PageHeader>

      <div className="flex flex-col md:flex-row gap-3 mb-4 flex-wrap">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search by company, contact, segment, industry…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="leads-search-input" />
        </div>
        <div className="md:w-64">
          <SegmentSelect
            value={segmentFilter}
            onValueChange={setSegmentFilter}
            includeAll
            allowInactive
            testId="leads-segment-filter"
          />
        </div>
        <Select value={orderTypeFilter} onValueChange={setOrderTypeFilter}>
          <SelectTrigger className="md:w-44" data-testid="leads-order-type-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All order types</SelectItem>
            {orderTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={stage} onValueChange={setStage}>
          <SelectTrigger className="md:w-48" data-testid="leads-stage-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All stages</SelectItem>
            {STAGES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {rows === null ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={Users} title="No leads match these filters" text="Try a different search or create a new lead." />
      ) : (
        <div className="border rounded-lg bg-card overflow-x-auto" data-testid="leads-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lead no</TableHead>
                <TableHead>Company &amp; Industry</TableHead>
                <TableHead>Business Segment</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>City</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Order type</TableHead>
                <TableHead className="text-right">Expected value</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>Created</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((l) => (
                <TableRow key={l.id} data-testid={`lead-row-${l.id}`}>
                  <TableCell className="font-mono text-[12px] whitespace-nowrap">{l.lead_no}</TableCell>
                  <TableCell>
                    <div className="font-medium">{l.company_name}</div>
                    <div className="text-[11px] text-muted-foreground">{l.industry || "Unclassified industry"}</div>
                  </TableCell>
                  <TableCell className="text-xs font-medium text-slate-700">{l.business_segment || "Unclassified"}</TableCell>
                  <TableCell className="text-sm">{l.contact_person || "—"}<div className="text-[11px] text-muted-foreground">{l.phone || l.email || ""}</div></TableCell>
                  <TableCell className="text-xs">{l.city || "—"}</TableCell>
                  <TableCell className="text-xs">{l.lead_source || l.source || "—"}</TableCell>
                  <TableCell className="text-xs">{l.order_type || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtINRShort(l.expected_value)}</TableCell>
                  <TableCell><StatusBadge status={l.stage} /></TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{timeAgo(l.created_at)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <div className="flex items-center gap-1 justify-end">
                      {can("crm.edit") && <Button variant="ghost" size="sm" onClick={() => { setEditing(l); setFormOpen(true); }} data-testid={`lead-edit-${l.id}`}><Pencil className="h-4 w-4" /></Button>}
                      {can("crm.edit") && l.stage !== "CONVERTED" && l.stage !== "LOST" && (
                        <Button variant="ghost" size="sm" onClick={() => setConvertLead(l)} data-testid={`lead-convert-${l.id}`}><GitMerge className="h-4 w-4 mr-1" />Convert</Button>
                      )}
                      <DeleteBinButton entityType="lead" entityId={l.id} label={l.lead_no} onDeleted={load} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <LeadForm open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={load} orderTypes={orderTypes} />
      {convertLead && <ConvertDialog lead={convertLead} open={!!convertLead} onOpenChange={() => setConvertLead(null)} onDone={load} orderTypes={orderTypes} />}
    </div>
  );
}
