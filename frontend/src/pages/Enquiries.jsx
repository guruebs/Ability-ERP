import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { Plus, Search, Pencil, RefreshCw, ClipboardList, Trash2, GitMerge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtINRShort, fmtDate } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { ConvertEnquiryDialog } from "@/components/erp/ConvertEnquiryDialog";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";

const STAGES = ["DRAFT", "QUALIFIED", "QUOTED", "WON", "LOST"];
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
const DEFAULT_ORDER_TYPES = ["Manufacturing", "AMC", "Service", "Trading"];
const EMPTY = {
  customer_id: "",
  project_name: "",
  project_location: "",
  business_segment: "",
  industry: "",
  revenue_type: "",
  order_type: "",
  rfq_reference: "",
  scope: "",
  expected_value: "",
  expected_closure_date: "",
  expected_closure: "",
  priority: "NORMAL",
  stage: "DRAFT",
  next_action: "",
  next_action_date: "",
  remarks: "",
  segment_change_reason: "",
  items: [],
};

function EnquiryForm({ open, onOpenChange, initial, onSaved, orderTypes = DEFAULT_ORDER_TYPES }) {
  const [f, setF] = useState(EMPTY);
  const [customers, setCustomers] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get("/customers?status=active").then((r) => setCustomers(r.data)).catch(() => {});
    if (initial) {
      const cleaned = Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ""]));
      setF({
        ...EMPTY,
        ...cleaned,
        customer_id: String(initial.customer_id || ""),
        expected_closure_date: cleaned.expected_closure_date || cleaned.expected_closure || "",
        expected_closure: cleaned.expected_closure || cleaned.expected_closure_date || "",
        segment_change_reason: "",
        items: initial.items ? initial.items.map((it) => ({ ...it, quantity: Number(it.quantity) })) : [],
      });
    } else {
      setF({ ...EMPTY, items: [] });
    }
  }, [open, initial]);

  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e?.target ? e.target.value : e }));
  const addItem = () => setF((p) => ({ ...p, items: [...p.items, { description: "", panel_type: "", quantity: 1, unit: "Nos", remarks: "" }] }));
  const setItem = (i, k, v) => setF((p) => ({ ...p, items: p.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const rmItem = (i) => setF((p) => ({ ...p, items: p.items.filter((_, j) => j !== i) }));

  const handleCustomerChange = (cid) => {
    const c = customers.find((x) => String(x.id) === String(cid));
    setF((prev) => ({
      ...prev,
      customer_id: cid,
      industry: prev.industry || c?.industry || "",
    }));
  };

  const segmentChanged = Boolean(
    initial && initial.business_segment && f.business_segment && f.business_segment !== initial.business_segment
  );

  const save = async (e) => {
    e.preventDefault();
    if (!f.customer_id) {
      toast.error("Select a customer");
      return;
    }
    if (!f.business_segment) {
      toast.error("Business segment is required");
      return;
    }
    setBusy(true);
    const closureVal = f.expected_closure_date || f.expected_closure || null;
    const body = {
      ...f,
      customer_id: Number(f.customer_id),
      expected_value: f.expected_value === "" ? null : Number(f.expected_value),
      expected_closure_date: closureVal,
      expected_closure: closureVal,
      next_action_date: f.next_action_date || null,
    };
    Object.keys(body).forEach((k) => {
      if (body[k] === "") body[k] = null;
    });
    body.business_segment = f.business_segment;
    body.industry = f.industry ? String(f.industry).trim() : "";
    body.items = f.items.filter((it) => it.description);
    try {
      const r = initial ? await api.put(`/crm/enquiries/${initial.id}`, body) : await api.post("/crm/enquiries", body);
      toast.success(initial ? "Enquiry updated" : `Enquiry ${r.data.enquiry_no} created`);
      onOpenChange(false);
      onSaved();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="enquiry-form-dialog">
        <DialogHeader>
          <DialogTitle>{initial ? `Edit ${initial.enquiry_no}` : "New enquiry"}</DialogTitle>
          <DialogDescription>
            Capture customer RFQ details with separate Business Segment, Customer Industry, and Revenue Type.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Customer" required>
              <Select value={f.customer_id || undefined} onValueChange={handleCustomerChange}>
                <SelectTrigger data-testid="enquiry-customer-select"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Project name" required className="md:col-span-2">
              <Input data-testid="enquiry-project-input" value={f.project_name} onChange={set("project_name")} required />
            </Field>
            <Field label="Business segment" required className="md:col-span-2">
              <SegmentSelect
                value={f.business_segment}
                onValueChange={(v) => setF((prev) => ({ ...prev, business_segment: v }))}
                allowInactive={Boolean(initial)}
                testId="enquiry-segment-select"
              />
            </Field>
            <Field label="Customer industry">
              <Input
                data-testid="enquiry-industry-input"
                value={f.industry}
                onChange={set("industry")}
                placeholder="e.g. Cement Industry"
              />
            </Field>

            {segmentChanged && (
              <Field label="Reason for changing Business Segment" className="md:col-span-3" hint={`Audited change from "${initial.business_segment}"`}>
                <Input
                  data-testid="enquiry-segment-reason-input"
                  value={f.segment_change_reason}
                  onChange={set("segment_change_reason")}
                  placeholder="Optional audit note"
                />
              </Field>
            )}

            <Field label="Revenue type">
              <RevenueTypeSelect
                value={f.revenue_type}
                onValueChange={(v) => setF((prev) => ({ ...prev, revenue_type: v }))}
                testId="enquiry-revenue-type-select"
              />
            </Field>
            <Field label="Order type">
              <Select value={f.order_type || undefined} onValueChange={set("order_type")}>
                <SelectTrigger data-testid="enquiry-order-type-select"><SelectValue placeholder="Select order type" /></SelectTrigger>
                <SelectContent>{orderTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Project location">
              <Input data-testid="enquiry-location-input" value={f.project_location} onChange={set("project_location")} />
            </Field>
            <Field label="RFQ reference">
              <Input data-testid="enquiry-rfq-input" value={f.rfq_reference} onChange={set("rfq_reference")} />
            </Field>
            <Field label="Expected value (₹)">
              <Input type="number" min="0" data-testid="enquiry-expected-value-input" value={f.expected_value} onChange={set("expected_value")} />
            </Field>
            <Field label="Expected closure date">
              <Input
                type="date"
                data-testid="enquiry-closure-input"
                value={f.expected_closure_date || ""}
                onChange={(e) => setF((prev) => ({ ...prev, expected_closure_date: e.target.value, expected_closure: e.target.value }))}
              />
            </Field>
            <Field label="Priority">
              <Select value={f.priority} onValueChange={set("priority")}>
                <SelectTrigger data-testid="enquiry-priority-select"><SelectValue /></SelectTrigger>
                <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Stage">
              <Select value={f.stage} onValueChange={set("stage")}>
                <SelectTrigger data-testid="enquiry-stage-select"><SelectValue /></SelectTrigger>
                <SelectContent>{STAGES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Next action"><Input data-testid="enquiry-next-action-input" value={f.next_action} onChange={set("next_action")} /></Field>
            <Field label="Next action date"><Input type="date" data-testid="enquiry-next-date-input" value={f.next_action_date || ""} onChange={set("next_action_date")} /></Field>
            <Field label="Scope of work" className="md:col-span-3"><Textarea rows={2} data-testid="enquiry-scope-input" value={f.scope} onChange={set("scope")} /></Field>
            <Field label="Remarks" className="md:col-span-3"><Textarea rows={2} data-testid="enquiry-remarks-input" value={f.remarks} onChange={set("remarks")} /></Field>
          </div>

          <div className="border-t pt-3">
            <div className="flex items-center justify-between mb-2">
              <div className="text-sm font-semibold">Line items ({f.items.length})</div>
              <Button type="button" size="sm" variant="outline" onClick={addItem} data-testid="enquiry-add-item"><Plus className="h-3 w-3 mr-1" />Add item</Button>
            </div>
            {f.items.length === 0 ? <div className="text-sm text-muted-foreground py-3">No items added.</div> : (
              <div className="space-y-2">
                {f.items.map((it, i) => (
                  <div key={i} className="grid grid-cols-12 gap-2 items-end" data-testid={`enquiry-item-row-${i}`}>
                    <Field label={`${i + 1}. Description`} className="col-span-5"><Input value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} data-testid={`enquiry-item-desc-${i}`} /></Field>
                    <Field label="Type" className="col-span-2"><Input value={it.panel_type || ""} onChange={(e) => setItem(i, "panel_type", e.target.value)} data-testid={`enquiry-item-type-${i}`} /></Field>
                    <Field label="Qty" className="col-span-1"><Input type="number" min="0" value={it.quantity} onChange={(e) => setItem(i, "quantity", Number(e.target.value))} data-testid={`enquiry-item-qty-${i}`} /></Field>
                    <Field label="Unit" className="col-span-1"><Input value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} data-testid={`enquiry-item-unit-${i}`} /></Field>
                    <Field label="Remarks" className="col-span-2"><Input value={it.remarks || ""} onChange={(e) => setItem(i, "remarks", e.target.value)} data-testid={`enquiry-item-remarks-${i}`} /></Field>
                    <Button type="button" variant="ghost" size="icon" className="col-span-1" onClick={() => rmItem(i)} data-testid={`enquiry-item-remove-${i}`}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="enquiry-save-button">{busy ? "Saving…" : "Save enquiry"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EnquiryDetailDialog({ enq, open, onOpenChange }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (open && enq) api.get(`/crm/enquiries/${enq.id}`).then((r) => setD(r.data)).catch((e) => toast.error(errText(e)));
  }, [open, enq]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="enquiry-detail-dialog">
        <DialogHeader>
          <DialogTitle>{enq?.enquiry_no}</DialogTitle>
          <DialogDescription>{enq?.project_name}</DialogDescription>
        </DialogHeader>
        {!d ? <Loading /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KV label="Customer" value={d.customer?.name} testId="enq-detail-customer" />
              <KV label="Stage" value={<StatusBadge status={d.stage} />} />
              <KV label="Expected value" value={fmtINRShort(d.expected_value)} />
              <KV label="Expected closure" value={fmtDate(d.expected_closure_date || d.expected_closure)} />
              <KV label="Business Segment" value={d.business_segment || "Unclassified"} testId="enq-detail-segment" />
              <KV label="Customer Industry" value={d.industry || "—"} testId="enq-detail-industry" />
              <KV label="Revenue Type" value={d.revenue_type || "—"} testId="enq-detail-revenue-type" />
              <KV label="Order type" value={d.order_type || "—"} />
              <KV label="Owner" value={d.owner?.full_name} />
              <KV label="RFQ ref" value={d.rfq_reference} />
              <KV label="Location" value={d.project_location} />
              {d.lead_no && <KV label="Converted Lead" value={d.lead_no} mono />}
            </div>
            {d.scope && <div><div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Scope</div><div className="text-sm whitespace-pre-wrap">{d.scope}</div></div>}
            {d.items?.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Items</div>
                <Table><TableHeader><TableRow><TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Unit</TableHead></TableRow></TableHeader>
                  <TableBody>{d.items.map((it) => <TableRow key={it.id}><TableCell>{it.line_no}</TableCell><TableCell>{it.description}</TableCell><TableCell>{it.panel_type || "—"}</TableCell><TableCell className="text-right tabular-nums">{it.quantity}</TableCell><TableCell>{it.unit}</TableCell></TableRow>)}</TableBody>
                </Table>
              </div>
            )}
            {d.quotations?.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Linked quotations</div>
                <div className="space-y-1">
                  {d.quotations.map((q) => (
                    <Link key={q.id} to={`/quotations?open=${q.id}`} className="flex items-center justify-between py-1.5 px-2 border rounded hover:bg-accent/50">
                      <span className="font-mono text-xs">{q.quotation_no}</span>
                      <span className="text-sm tabular-nums">{fmtINRShort(q.grand_total)}</span>
                      <StatusBadge status={q.status} />
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function Enquiries() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("all");
  const [segmentFilter, setSegmentFilter] = useState("all");
  const [revenueFilter, setRevenueFilter] = useState("all");
  const [orderTypeFilter, setOrderTypeFilter] = useState("all");
  const [orderTypes, setOrderTypes] = useState(DEFAULT_ORDER_TYPES);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [converting, setConverting] = useState(null);

  useEffect(() => {
    api.get("/orders/meta").then((r) => {
      if (Array.isArray(r.data?.order_types) && r.data.order_types.length > 0) setOrderTypes(r.data.order_types);
    }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const r = await api.get("/crm/enquiries", {
        params: {
          q: q || undefined,
          stage: stage === "all" ? undefined : stage,
          order_type: orderTypeFilter === "all" ? undefined : orderTypeFilter,
          business_segment: segmentFilter === "all" ? undefined : segmentFilter,
          revenue_type: revenueFilter === "all" ? undefined : revenueFilter,
        },
      });
      setRows(r.data.items);
      setPipeline(r.data.pipeline);
    } catch (e) {
      toast.error(errText(e));
      setRows([]);
    }
  }, [q, stage, orderTypeFilter, segmentFilter, revenueFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const openId = params.get("open");
    if (openId && rows) {
      const r = rows.find((x) => String(x.id) === openId);
      if (r) setViewing(r);
    }
  }, [params, rows]);

  return (
    <div>
      <PageHeader eyebrow="CRM" title="Enquiries" subtitle="RFQs and opportunity tracking across Business Segments, Industries, and Revenue Types.">
        <Button variant="outline" onClick={load} data-testid="enquiries-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("crm.create") && <Button onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="enquiry-new-button"><Plus className="h-4 w-4 mr-1.5" />New enquiry</Button>}
      </PageHeader>

      <div className="flex flex-col md:flex-row gap-3 mb-4 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search enquiry no, project, customer, segment…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="enquiries-search-input" />
        </div>
        <div className="md:w-60">
          <SegmentSelect
            value={segmentFilter}
            onValueChange={setSegmentFilter}
            includeAll
            allowInactive
            testId="enquiries-segment-filter"
          />
        </div>
        <div className="md:w-44">
          <RevenueTypeSelect
            value={revenueFilter}
            onValueChange={setRevenueFilter}
            includeAll
            testId="enquiries-revenue-filter"
          />
        </div>
        <Select value={orderTypeFilter} onValueChange={setOrderTypeFilter}>
          <SelectTrigger className="md:w-40" data-testid="enquiries-order-type-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All order types</SelectItem>
            {orderTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={stage} onValueChange={setStage}>
          <SelectTrigger className="md:w-44" data-testid="enquiries-stage-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All stages</SelectItem>
            {STAGES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {rows === null ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={ClipboardList} title="No enquiries match these filters" text="Create a new enquiry or adjust filters." />
      ) : (
        <div className="border rounded-lg bg-card overflow-x-auto" data-testid="enquiries-table">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Enquiry no</TableHead><TableHead>Customer &amp; Industry</TableHead><TableHead>Project &amp; Segment</TableHead>
              <TableHead>Revenue / Order Type</TableHead><TableHead>RFQ</TableHead><TableHead className="text-right">Value</TableHead><TableHead>Stage</TableHead>
              <TableHead>Owner</TableHead><TableHead>Closure</TableHead><TableHead></TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id} data-testid={`enquiry-row-${e.id}`} className="cursor-pointer" onClick={() => setViewing(e)}>
                  <TableCell className="font-mono text-[12px] whitespace-nowrap">{e.enquiry_no}</TableCell>
                  <TableCell>
                    <div className="font-medium">{e.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground">{e.industry || "—"}</div>
                  </TableCell>
                  <TableCell>
                    <div>{e.project_name}</div>
                    <div className="text-[11px] text-muted-foreground">{e.business_segment || "Unclassified"}</div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-medium">{e.revenue_type || "—"}</div>
                    <div className="text-[11px] text-muted-foreground">{e.order_type || "—"}</div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{e.rfq_reference || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtINRShort(e.expected_value)}</TableCell>
                  <TableCell><StatusBadge status={e.stage} /></TableCell>
                  <TableCell className="text-xs">{e.owner?.full_name || "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{fmtDate(e.expected_closure_date || e.expected_closure)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                    {can("crm.edit") && <Button variant="ghost" size="sm" onClick={() => { setEditing(e); setFormOpen(true); }} data-testid={`enquiry-edit-${e.id}`}><Pencil className="h-4 w-4" /></Button>}
                    {can("orders.create") && e.stage !== "LOST" && (
                      <Button variant="ghost" size="sm" onClick={() => setConverting(e)} data-testid={`enquiry-convert-${e.id}`}>
                        <GitMerge className="h-4 w-4 mr-1" />Convert
                      </Button>
                    )}
                    <DeleteBinButton entityType="enquiry" entityId={e.id} label={e.enquiry_no} onDeleted={load} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <EnquiryForm open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={load} orderTypes={orderTypes} />
      {viewing && <EnquiryDetailDialog enq={viewing} open={!!viewing} onOpenChange={() => setViewing(null)} />}
      <ConvertEnquiryDialog enquiry={converting} open={!!converting} onOpenChange={(v) => !v && setConverting(null)} onConverted={load} />
    </div>
  );
}
