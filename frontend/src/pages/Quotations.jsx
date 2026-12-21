import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Search, Pencil, RefreshCw, FileSpreadsheet, Trash2, Download, Send, Check, X, GitBranch, Zap, CheckCheck, CircleDashed, Mail, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtINR, fmtINRShort, fmtDate, timeAgo } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import OrderSetupWizard from "@/components/erp/OrderSetupWizard";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "SENT", "WON", "LOST", "REVISED"];

const EMPTY = {
  enquiry_id: "", customer_id: "", project_name: "", project_location: "", business_segment: "",
  industry: "", revenue_type: "", segment_change_reason: "",
  quotation_date: "", valid_until: "",
  overhead_percent: 10, margin_percent: 15, discount_percent: 0, freight_amount: 0, gst_percent: 18,
  payment_terms: "30% advance against PI, 60% against dispatch, 10% after commissioning.",
  delivery_terms: "Ex-works Noida, 10-12 weeks from PO & technical clearance.",
  warranty_terms: "18 months from supply or 12 months from commissioning, whichever is earlier.",
  validity_terms: "30 days from quotation date.",
  scope_of_supply: "", exclusions: "Civil works, cable trays beyond our panel scope, Statutory approvals.",
  remarks: "", items: [], costing: [],
};

function num(v) { return v === "" || v === null || v === undefined ? 0 : Number(v); }

function QuotationBuilder({ open, onOpenChange, initial, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [customers, setCustomers] = useState([]);
  const [enquiries, setEnquiries] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get("/customers?status=active").then((r) => setCustomers(r.data)).catch(() => {});
    api.get("/crm/enquiries").then((r) => setEnquiries(r.data.items || [])).catch(() => {});
    if (initial) {
      setF({
        ...EMPTY,
        ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ""])),
        customer_id: String(initial.customer_id || ""),
        enquiry_id: initial.enquiry_id ? String(initial.enquiry_id) : "",
        segment_change_reason: "",
        items: (initial.items || []).map((it) => ({ ...it })),
        costing: (initial.costing || []).map((c) => ({ ...c })),
      });
    } else setF({ ...EMPTY, items: [], costing: [] });
  }, [open, initial]);

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? e.target.value : e }));

  const handleEnquiryChange = (enqVal) => {
    if (!enqVal || enqVal === "none") {
      setF((p) => ({ ...p, enquiry_id: "" }));
      return;
    }
    const enq = enquiries.find((x) => String(x.id) === String(enqVal));
    if (!enq) {
      setF((p) => ({ ...p, enquiry_id: enqVal }));
      return;
    }
    setF((p) => ({
      ...p,
      enquiry_id: enqVal,
      customer_id: p.customer_id || String(enq.customer_id || ""),
      business_segment: enq.business_segment || p.business_segment,
      industry: enq.industry || p.industry,
      revenue_type: enq.revenue_type || p.revenue_type,
      project_name: p.project_name || enq.project_name || "",
      project_location: p.project_location || enq.project_location || "",
      scope_of_supply: p.scope_of_supply || enq.scope || "",
    }));
  };

  const handleCustomerChange = (cid) => {
    const c = customers.find((x) => String(x.id) === String(cid));
    setF((p) => ({ ...p, customer_id: cid, industry: p.industry || c?.industry || "" }));
  };

  const linkedEnquiry = enquiries.find((x) => String(x.id) === String(f.enquiry_id));
  const baselineSeg = initial?.business_segment || linkedEnquiry?.business_segment || "";
  const segmentChanged = Boolean(baselineSeg && f.business_segment && f.business_segment !== baselineSeg);
  const addItem = () => setF((p) => ({ ...p, items: [...p.items, { description: "", panel_type: "", quantity: 1, unit: "Nos", unit_cost: 0, unit_price: 0, hsn_code: "853710", remarks: "" }] }));
  const setItem = (i, k, v) => setF((p) => ({ ...p, items: p.items.map((it, j) => j === i ? { ...it, [k]: v } : it) }));
  const rmItem = (i) => setF((p) => ({ ...p, items: p.items.filter((_, j) => j !== i) }));
  const addCost = () => setF((p) => ({ ...p, costing: [...p.costing, { category: "MATERIAL", description: "", make: "", quantity: 1, unit: "Nos", unit_cost: 0, item_line_no: null, remarks: "" }] }));
  const setCost = (i, k, v) => setF((p) => ({ ...p, costing: p.costing.map((c, j) => j === i ? { ...c, [k]: v } : c) }));
  const rmCost = (i) => setF((p) => ({ ...p, costing: p.costing.filter((_, j) => j !== i) }));

  // Compute totals in UI (mirrors backend)
  const totals = useMemo(() => {
    const baseCost = f.costing.reduce((s, c) => s + num(c.quantity) * num(c.unit_cost), 0);
    const listPrice = f.items.reduce((s, it) => s + num(it.quantity) * num(it.unit_price), 0);
    const discountAmt = listPrice * num(f.discount_percent) / 100;
    const net = listPrice - discountAmt + num(f.freight_amount);
    const tax = net * num(f.gst_percent) / 100;
    return {
      baseCost,
      listPrice,
      discountAmt,
      net,
      tax,
      grand: net + tax,
      approver: num(f.discount_percent) > 10 ? "MD" : "HEAD",
    };
  }, [f.items, f.costing, f.discount_percent, f.freight_amount, f.gst_percent]);

  const autoPriceFromCost = (i) => setF((p) => {
    const it = p.items[i];
    const costWithOh = num(it.unit_cost) * (1 + num(p.overhead_percent) / 100);
    const price = Math.round(costWithOh * (1 + num(p.margin_percent) / 100) * 100) / 100;
    return { ...p, items: p.items.map((x, j) => j === i ? { ...x, unit_price: price } : x) };
  });
  const rollupCosting = () => setF((p) => {
    // For each item line_no, sum its costing lines cost → set unit_cost = sum/qty
    const newItems = p.items.map((it, idx) => {
      const ln = idx + 1;
      const matched = p.costing.filter((c) => c.item_line_no === ln || (c.item_line_no === null && p.items.length === 1));
      const total = matched.reduce((s, c) => s + num(c.quantity) * num(c.unit_cost), 0);
      const unitCost = num(it.quantity) > 0 ? total / num(it.quantity) : 0;
      const costWithOh = unitCost * (1 + num(p.overhead_percent) / 100);
      const price = Math.round(costWithOh * (1 + num(p.margin_percent) / 100) * 100) / 100;
      return { ...it, unit_cost: Math.round(unitCost * 100) / 100, unit_price: price };
    });
    return { ...p, items: newItems };
  });

  const save = async (e) => {
    e.preventDefault();
    if (!f.customer_id) { toast.error("Select a customer"); return; }
    if (!f.business_segment) { toast.error("Business segment is required"); return; }
    if (!f.project_name.trim()) { toast.error("Project name is required"); return; }
    if (f.items.length === 0) { toast.error("Add at least one line item"); return; }
    setBusy(true);
    const body = {
      ...f,
      customer_id: Number(f.customer_id),
      enquiry_id: f.enquiry_id && f.enquiry_id !== "none" ? Number(f.enquiry_id) : null,
      quotation_date: f.quotation_date || null,
      valid_until: f.valid_until || null,
      overhead_percent: num(f.overhead_percent),
      margin_percent: num(f.margin_percent),
      discount_percent: num(f.discount_percent),
      freight_amount: num(f.freight_amount),
      gst_percent: num(f.gst_percent),
      items: f.items.map((it) => ({ ...it, quantity: num(it.quantity), unit_cost: num(it.unit_cost), unit_price: num(it.unit_price) })),
      costing: f.costing.map((c) => ({ ...c, quantity: num(c.quantity), unit_cost: num(c.unit_cost) })),
    };
    Object.keys(body).forEach((k) => { if (body[k] === "") body[k] = null; });
    try {
      const r = initial ? await api.put(`/quotations/${initial.id}`, body) : await api.post("/quotations", body);
      toast.success(initial ? "Quotation updated" : `Quotation ${r.data.quotation_no} created`);
      onOpenChange(false); onSaved(r.data.id);
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl max-h-[95vh] overflow-y-auto" data-testid="quotation-form-dialog">
        <DialogHeader>
          <DialogTitle>{initial ? `Edit ${initial.quotation_no}` : "New quotation"}</DialogTitle>
          <DialogDescription>Build quotation with items, costing and commercial terms. Discount above 10% needs MD approval.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <Tabs defaultValue="header">
            <TabsList data-testid="qtn-builder-tabs">
              <TabsTrigger value="header" data-testid="qtn-tab-header">Header</TabsTrigger>
              <TabsTrigger value="items" data-testid="qtn-tab-items">Line items ({f.items.length})</TabsTrigger>
              <TabsTrigger value="costing" data-testid="qtn-tab-costing">Costing ({f.costing.length})</TabsTrigger>
              <TabsTrigger value="terms" data-testid="qtn-tab-terms">Terms</TabsTrigger>
              <TabsTrigger value="summary" data-testid="qtn-tab-summary">Summary</TabsTrigger>
            </TabsList>

            <TabsContent value="header" className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Field label="Customer" required>
                  <Select value={f.customer_id || undefined} onValueChange={handleCustomerChange}>
                    <SelectTrigger data-testid="qtn-customer-select"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label="Linked enquiry" hint="Inherits Segment, Industry & Revenue Type">
                  <Select value={f.enquiry_id || undefined} onValueChange={handleEnquiryChange}>
                    <SelectTrigger data-testid="qtn-enquiry-select"><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {enquiries.filter((e) => !f.customer_id || e.customer_id === Number(f.customer_id)).map((e) => (
                        <SelectItem key={e.id} value={String(e.id)}>{e.enquiry_no} — {e.project_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Business segment" required>
                  <SegmentSelect
                    value={f.business_segment}
                    onValueChange={(v) => setF((p) => ({ ...p, business_segment: v }))}
                    allowInactive={Boolean(initial)}
                    testId="qtn-segment-select"
                  />
                </Field>
                <Field label="Customer industry">
                  <Input data-testid="qtn-industry-input" value={f.industry} onChange={set("industry")} placeholder="e.g. Steel Industry" />
                </Field>
                <Field label="Revenue type">
                  <RevenueTypeSelect
                    value={f.revenue_type}
                    onValueChange={(v) => setF((p) => ({ ...p, revenue_type: v }))}
                    testId="qtn-revenue-type-select"
                  />
                </Field>
                <Field label="Project location"><Input data-testid="qtn-location-input" value={f.project_location} onChange={set("project_location")} /></Field>
                {segmentChanged && (
                  <Field label="Business segment change reason" className="md:col-span-3" hint={`Audited change from "${baselineSeg}"`}>
                    <Input data-testid="qtn-segment-reason-input" value={f.segment_change_reason} onChange={set("segment_change_reason")} placeholder="Reason for overriding inherited segment (optional)" />
                  </Field>
                )}
                <Field label="Project name" required className="md:col-span-2"><Input data-testid="qtn-project-input" value={f.project_name} onChange={set("project_name")} required /></Field>
                <Field label="Currency"><Input value="INR" disabled /></Field>
                <Field label="Quotation date"><Input type="date" data-testid="qtn-date-input" value={f.quotation_date || ""} onChange={set("quotation_date")} /></Field>
                <Field label="Valid until"><Input type="date" data-testid="qtn-valid-input" value={f.valid_until || ""} onChange={set("valid_until")} /></Field>
                <Field label="Overhead %"><Input type="number" min="0" step="0.5" data-testid="qtn-overhead-input" value={f.overhead_percent} onChange={set("overhead_percent")} /></Field>
                <Field label="Margin %"><Input type="number" min="0" step="0.5" data-testid="qtn-margin-input" value={f.margin_percent} onChange={set("margin_percent")} /></Field>
                <Field label="Discount %" hint={num(f.discount_percent) > 10 ? "Requires MD approval" : "Approvable by Sales Head"}>
                  <Input type="number" min="0" max="100" step="0.5" data-testid="qtn-discount-input" value={f.discount_percent} onChange={set("discount_percent")} />
                </Field>
                <Field label="Freight (₹)"><Input type="number" min="0" data-testid="qtn-freight-input" value={f.freight_amount} onChange={set("freight_amount")} /></Field>
                <Field label="GST %"><Input type="number" min="0" step="0.5" data-testid="qtn-gst-input" value={f.gst_percent} onChange={set("gst_percent")} /></Field>
              </div>
              <Field label="Scope of supply"><Textarea rows={3} data-testid="qtn-scope-input" value={f.scope_of_supply} onChange={set("scope_of_supply")} /></Field>
            </TabsContent>

            <TabsContent value="items" className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-sm text-muted-foreground">Final sell rates (after margin, before discount).</div>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={rollupCosting} data-testid="qtn-rollup-button"><Zap className="h-3 w-3 mr-1" />Auto-price from costing</Button>
                  <Button type="button" size="sm" onClick={addItem} data-testid="qtn-add-item"><Plus className="h-3 w-3 mr-1" />Add item</Button>
                </div>
              </div>
              {f.items.length === 0 ? <EmptyState icon={FileSpreadsheet} title="No items yet" text="Add line items to price the quotation." /> : (
                <div className="space-y-2">
                  {f.items.map((it, i) => (
                    <div key={i} className="grid grid-cols-12 gap-2 items-end border rounded p-2 bg-slate-50/50" data-testid={`qtn-item-row-${i}`}>
                      <Field label={`${i + 1}. Description`} className="col-span-4"><Input value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} data-testid={`qtn-item-desc-${i}`} /></Field>
                      <Field label="Type" className="col-span-1"><Input value={it.panel_type || ""} onChange={(e) => setItem(i, "panel_type", e.target.value)} data-testid={`qtn-item-type-${i}`} /></Field>
                      <Field label="Qty" className="col-span-1"><Input type="number" min="0" value={it.quantity} onChange={(e) => setItem(i, "quantity", Number(e.target.value))} data-testid={`qtn-item-qty-${i}`} /></Field>
                      <Field label="Unit" className="col-span-1"><Input value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} data-testid={`qtn-item-unit-${i}`} /></Field>
                      <Field label="Unit cost" className="col-span-1"><Input type="number" min="0" value={it.unit_cost} onChange={(e) => setItem(i, "unit_cost", Number(e.target.value))} data-testid={`qtn-item-cost-${i}`} /></Field>
                      <Field label="Unit price" className="col-span-2">
                        <div className="flex gap-1">
                          <Input type="number" min="0" value={it.unit_price} onChange={(e) => setItem(i, "unit_price", Number(e.target.value))} data-testid={`qtn-item-price-${i}`} />
                          <Button type="button" variant="ghost" size="icon" onClick={() => autoPriceFromCost(i)} title="Auto-set from cost + overhead + margin" data-testid={`qtn-item-auto-${i}`}><Zap className="h-4 w-4" /></Button>
                        </div>
                      </Field>
                      <Field label="Amount" className="col-span-1"><div className="text-sm font-semibold tabular-nums py-2">{fmtINRShort(num(it.quantity) * num(it.unit_price))}</div></Field>
                      <Button type="button" variant="ghost" size="icon" className="col-span-1" onClick={() => rmItem(i)} data-testid={`qtn-item-remove-${i}`}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="costing" className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-sm text-muted-foreground">Internal cost build-up. Link each costing line to an item for roll-up.</div>
                <Button type="button" size="sm" onClick={addCost} data-testid="qtn-add-cost"><Plus className="h-3 w-3 mr-1" />Add cost line</Button>
              </div>
              {f.costing.length === 0 ? <EmptyState icon={CircleDashed} title="No costing lines yet" text="Add components and labour to build up the cost." /> : (
                <div className="space-y-2">
                  {f.costing.map((c, i) => (
                    <div key={i} className="grid grid-cols-12 gap-2 items-end border rounded p-2" data-testid={`qtn-cost-row-${i}`}>
                      <Field label="Category" className="col-span-2">
                        <Select value={c.category} onValueChange={(v) => setCost(i, "category", v)}>
                          <SelectTrigger data-testid={`qtn-cost-cat-${i}`}><SelectValue /></SelectTrigger>
                          <SelectContent>{["MATERIAL", "LABOUR", "SUBCON", "FREIGHT", "OTHER"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                        </Select>
                      </Field>
                      <Field label="Description" className="col-span-3"><Input value={c.description} onChange={(e) => setCost(i, "description", e.target.value)} data-testid={`qtn-cost-desc-${i}`} /></Field>
                      <Field label="Make" className="col-span-2"><Input value={c.make || ""} onChange={(e) => setCost(i, "make", e.target.value)} data-testid={`qtn-cost-make-${i}`} /></Field>
                      <Field label="Link item" className="col-span-1">
                        <Select value={c.item_line_no ? String(c.item_line_no) : "none"} onValueChange={(v) => setCost(i, "item_line_no", v === "none" ? null : Number(v))}>
                          <SelectTrigger data-testid={`qtn-cost-link-${i}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">—</SelectItem>
                            {f.items.map((_, k) => <SelectItem key={k} value={String(k + 1)}>#{k + 1}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Qty" className="col-span-1"><Input type="number" min="0" value={c.quantity} onChange={(e) => setCost(i, "quantity", Number(e.target.value))} data-testid={`qtn-cost-qty-${i}`} /></Field>
                      <Field label="Cost" className="col-span-1"><Input type="number" min="0" value={c.unit_cost} onChange={(e) => setCost(i, "unit_cost", Number(e.target.value))} data-testid={`qtn-cost-rate-${i}`} /></Field>
                      <Field label="Amount" className="col-span-1"><div className="text-sm font-semibold tabular-nums py-2">{fmtINRShort(num(c.quantity) * num(c.unit_cost))}</div></Field>
                      <Button type="button" variant="ghost" size="icon" className="col-span-1" onClick={() => rmCost(i)} data-testid={`qtn-cost-remove-${i}`}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="terms" className="space-y-3">
              <Field label="Payment terms"><Textarea rows={2} data-testid="qtn-payment-input" value={f.payment_terms} onChange={set("payment_terms")} /></Field>
              <Field label="Delivery terms"><Textarea rows={2} data-testid="qtn-delivery-input" value={f.delivery_terms} onChange={set("delivery_terms")} /></Field>
              <Field label="Warranty"><Textarea rows={2} data-testid="qtn-warranty-input" value={f.warranty_terms} onChange={set("warranty_terms")} /></Field>
              <Field label="Validity"><Textarea rows={2} data-testid="qtn-validity-input" value={f.validity_terms} onChange={set("validity_terms")} /></Field>
              <Field label="Exclusions"><Textarea rows={2} data-testid="qtn-exclusions-input" value={f.exclusions} onChange={set("exclusions")} /></Field>
              <Field label="Internal remarks"><Textarea rows={2} data-testid="qtn-remarks-input" value={f.remarks} onChange={set("remarks")} /></Field>
            </TabsContent>

            <TabsContent value="summary" className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KV label="Base cost (roll-up)" value={fmtINR(totals.baseCost)} testId="qtn-summary-cost" />
                <KV label="List price" value={fmtINR(totals.listPrice)} testId="qtn-summary-list" />
                <KV label={`Discount (${num(f.discount_percent)}%)`} value={`- ${fmtINR(totals.discountAmt)}`} testId="qtn-summary-discount" />
                <KV label="Freight" value={fmtINR(num(f.freight_amount))} />
                <KV label="Net price" value={fmtINR(totals.net)} testId="qtn-summary-net" />
                <KV label={`GST (${num(f.gst_percent)}%)`} value={fmtINR(totals.tax)} />
                <KV label="Grand total" value={<span className="text-emerald-700 font-bold text-lg">{fmtINR(totals.grand)}</span>} testId="qtn-summary-grand" />
                <KV label="Needs approval from" value={<StatusBadge status={totals.approver === "MD" ? "SUBMITTED" : "APPROVED"} className="" />} testId="qtn-summary-approver" />
              </div>
              <div className="text-xs text-muted-foreground">
                Margin derived from cost = <b>{num(f.margin_percent)}%</b> after <b>{num(f.overhead_percent)}%</b> overhead. Discount above 10% requires Managing Director approval.
              </div>
            </TabsContent>
          </Tabs>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="qtn-save-button">{busy ? "Saving…" : "Save quotation"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActionDialog({ open, onOpenChange, title, description, label, onConfirm, confirmLabel = "Submit", testPrefix = "qtn-action", requireRemarks = false }) {
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setRemarks(""); }, [open]);
  const go = async () => {
    if (requireRemarks && !remarks.trim()) { toast.error("Please provide a reason"); return; }
    setBusy(true);
    try { await onConfirm(remarks); onOpenChange(false); } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid={`${testPrefix}-dialog`}>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <Field label={label}><Textarea rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid={`${testPrefix}-remarks`} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid={`${testPrefix}-confirm`}>{busy ? "Working…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConvertOrderDialog({ q, open, onOpenChange, onDone }) {
  const [poNo, setPoNo] = useState("");
  const [poDate, setPoDate] = useState("");
  const [delivery, setDelivery] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [businessSegment, setBusinessSegment] = useState(q?.business_segment || "");
  const [industry, setIndustry] = useState(q?.industry || "");
  const [revenueType, setRevenueType] = useState(q?.revenue_type || "");
  const [depts, setDepts] = useState(["ENG", "PUR"]);
  const [deptList, setDeptList] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      api.get("/meta").then((r) => setDeptList(r.data.departments || [])).catch(() => {});
      setPoNo(""); setPoDate(""); setDelivery("");
      setBusinessSegment(q?.business_segment || "");
      setIndustry(q?.industry || "");
      setRevenueType(q?.revenue_type || "");
    }
  }, [open, q]);
  const toggle = (code) => setDepts((p) => p.includes(code) ? p.filter((x) => x !== code) : [...p, code]);
  const go = async () => {
    if (!poNo.trim() || !poDate) { toast.error("Customer PO number & date are required"); return; }
    if (!businessSegment) { toast.error("Business segment is required"); return; }
    setBusy(true);
    try {
      const r = await api.post(`/quotations/${q.id}/convert-to-order`, {
        customer_po_no: poNo.trim(),
        customer_po_date: poDate,
        delivery_date: delivery || null,
        priority,
        business_segment: businessSegment,
        industry: industry || "",
        revenue_type: revenueType || undefined,
        department_codes: depts.filter((d) => d !== "SAL"),
      });
      toast.success(`Order ${r.data.order_no} created with BOQ ${r.data.boq_no} and BOM ${r.data.bom_no}`);
      onOpenChange(false); onDone(r.data);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" data-testid="qtn-convert-dialog">
        <DialogHeader><DialogTitle>Convert {q?.quotation_no} to Sales Order</DialogTitle>
          <DialogDescription>Carry forward Customer PO, Business Segment, Industry, and Revenue Type to the new Sales Order.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Customer PO no" required><Input value={poNo} onChange={(e) => setPoNo(e.target.value)} data-testid="convert-po-no" /></Field>
          <Field label="Customer PO date" required><Input type="date" value={poDate} onChange={(e) => setPoDate(e.target.value)} data-testid="convert-po-date" /></Field>
          <Field label="Business segment" required>
            <SegmentSelect value={businessSegment} onValueChange={setBusinessSegment} testId="convert-qtn-segment" />
          </Field>
          <Field label="Revenue type">
            <RevenueTypeSelect value={revenueType} onValueChange={setRevenueType} testId="convert-qtn-revenue-type" />
          </Field>
          <Field label="Customer industry">
            <Input value={industry} onChange={(e) => setIndustry(e.target.value)} data-testid="convert-qtn-industry" />
          </Field>
          <Field label="Delivery date"><Input type="date" value={delivery} onChange={(e) => setDelivery(e.target.value)} data-testid="convert-delivery" /></Field>
          <Field label="Priority">
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger data-testid="convert-priority"><SelectValue /></SelectTrigger>
              <SelectContent>{["LOW", "NORMAL", "HIGH", "URGENT"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <div className="md:col-span-2">
            <div className="text-xs font-medium text-slate-700 mb-1">Assign departments</div>
            <div className="flex flex-wrap gap-2">
              {deptList.filter((d) => !["ITA", "MGT", "HR"].includes(d.code)).map((d) => (
                <button key={d.code} type="button" onClick={() => toggle(d.code)} data-testid={`convert-dept-${d.code}`}
                  className={`text-xs px-2.5 py-1 rounded border ${depts.includes(d.code) ? "bg-primary text-white border-primary" : "bg-white border-slate-200 text-slate-600"}`}>
                  {d.code}
                </button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid="convert-confirm">{busy ? "Creating…" : "Create order"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuotationDetail({ id, onEdit, onRefresh }) {
  const [d, setD] = useState(null);
  const [action, setAction] = useState(null); // {type, ...}
  const [convertOpen, setConvertOpen] = useState(false);
  const [wizardOrder, setWizardOrder] = useState(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailAvailable, setEmailAvailable] = useState(null);
  const { user, can: hasPerm } = useAuth();
  const load = useCallback(async () => {
    try { const r = await api.get(`/quotations/${id}`); setD(r.data); } catch (e) { toast.error(errText(e)); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get("/quotations/email-status").then((r) => setEmailAvailable(r.data.available)).catch(() => setEmailAvailable(false));
  }, []);
  if (!d) return <Loading />;
  const can = d.can || {};
  const run = async (fn) => { await fn(); await load(); onRefresh?.(); };
  const pdf = () => downloadFile(`/quotations/${d.id}/pdf`, null, `${d.quotation_no.replace(/\//g, "_")}.pdf`);
  const canEmail = ["APPROVED", "SENT", "WON"].includes(d.status);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-primary">{d.quotation_no}</div>
          <div className="text-lg font-semibold">{d.project_name}</div>
          <div className="text-xs text-muted-foreground">
            {d.customer_name} · {d.business_segment || "Unclassified"}{d.industry ? ` · ${d.industry}` : ""}{d.revenue_type ? ` · ${d.revenue_type}` : ""} · {fmtDate(d.quotation_date)}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={d.status} />
          {["APPROVED", "SENT", "WON"].includes(d.status) && hasPerm("proforma.create") && <Button size="sm" variant="outline" onClick={() => { window.location.href = `/proforma?source=quotation&id=${d.id}`; }} data-testid="qtn-generate-pi"><Receipt className="h-3 w-3 mr-1" />Generate PI</Button>}
          {can.pdf && <Button size="sm" variant="outline" onClick={pdf} data-testid="qtn-detail-pdf"><Download className="h-3 w-3 mr-1" />PDF</Button>}
          {canEmail && <Button size="sm" variant="outline" onClick={() => setEmailOpen(true)} data-testid="qtn-detail-email" disabled={emailAvailable === false} title={emailAvailable === false ? "Email not configured — ask admin to activate" : "Email the quotation to the customer"}><Mail className="h-3 w-3 mr-1" />Email customer</Button>}
          {can.edit && <Button size="sm" variant="outline" onClick={() => onEdit(d)} data-testid="qtn-detail-edit"><Pencil className="h-3 w-3 mr-1" />Edit</Button>}
          {can.submit && <Button size="sm" onClick={() => setAction({ type: "submit" })} data-testid="qtn-detail-submit"><Send className="h-3 w-3 mr-1" />Submit</Button>}
          {can.approve && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction({ type: "approve" })} data-testid="qtn-detail-approve"><Check className="h-3 w-3 mr-1" />Approve</Button>}
          {can.reject && <Button size="sm" variant="destructive" onClick={() => setAction({ type: "reject" })} data-testid="qtn-detail-reject"><X className="h-3 w-3 mr-1" />Reject</Button>}
          {can.mark_sent && <Button size="sm" variant="outline" onClick={() => setAction({ type: "sent" })} data-testid="qtn-detail-sent">Mark sent</Button>}
          {can.mark_won && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction({ type: "won" })} data-testid="qtn-detail-won"><CheckCheck className="h-3 w-3 mr-1" />Mark WON</Button>}
          {can.mark_lost && <Button size="sm" variant="outline" onClick={() => setAction({ type: "lost" })} data-testid="qtn-detail-lost">Mark LOST</Button>}
          {can.revise && <Button size="sm" variant="outline" onClick={() => setAction({ type: "revise" })} data-testid="qtn-detail-revise"><GitBranch className="h-3 w-3 mr-1" />Revise</Button>}
          {can.convert_order && <Button size="sm" onClick={() => setConvertOpen(true)} data-testid="qtn-detail-convert">Convert to order</Button>}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 border rounded-lg bg-slate-50/50 p-3">
        <KV label="Grand total" value={<span className="text-emerald-700 font-semibold">{fmtINR(d.grand_total)}</span>} testId="qtn-detail-grand" />
        <KV label="List price" value={fmtINR(d.list_price)} />
        <KV label="Discount" value={`${d.discount_percent}% (${fmtINR(d.discount_amount)})`} />
        <KV label="Net" value={fmtINR(d.net_price)} />
        <KV label={`GST ${d.gst_percent}%`} value={fmtINR(d.tax_amount)} />
        <KV label="Approval needed" value={d.required_approval} />
      </div>
      <div>
        <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Items</div>
        <Table>
          <TableHeader><TableRow>
            <TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>Type</TableHead>
            <TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {d.items.map((it) => (
              <TableRow key={it.id}><TableCell>{it.line_no}</TableCell><TableCell>{it.description}</TableCell>
                <TableCell>{it.panel_type || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{it.quantity} {it.unit}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtINR(it.unit_price)}</TableCell>
                <TableCell className="text-right tabular-nums font-medium">{fmtINR(it.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {d.approvals?.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Approval timeline</div>
          <div className="space-y-1">
            {d.approvals.map((a, i) => (
              <div key={i} className="flex items-center justify-between py-2 px-3 border rounded text-sm bg-white">
                <div><span className="font-semibold">{a.action}</span> by {a.by?.full_name || "—"}</div>
                <div className="text-xs text-muted-foreground">{timeAgo(a.at)} {a.remarks ? `· ${a.remarks}` : ""}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ActionDialog open={action?.type === "submit"} onOpenChange={() => setAction(null)}
        title="Submit for approval" description={`Discount ${d.discount_percent}% — ${d.required_approval === "MD" ? "MD approval" : "Sales Head approval"} will be required.`}
        label="Remarks (optional)" testPrefix="qtn-submit"
        onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/submit`, { remarks: r }).then(() => toast.success("Submitted")))} />
      <ActionDialog open={action?.type === "approve"} onOpenChange={() => setAction(null)}
        title="Approve quotation" description="Confirm pricing and terms are acceptable." label="Approval remarks" testPrefix="qtn-approve"
        confirmLabel="Approve" onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/approve`, { remarks: r }).then(() => toast.success("Approved")))} />
      <ActionDialog open={action?.type === "reject"} onOpenChange={() => setAction(null)}
        title="Reject quotation" description="Provide a reason so the sales team can revise." label="Reason" testPrefix="qtn-reject"
        confirmLabel="Reject" requireRemarks onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/reject`, { remarks: r }).then(() => toast.success("Rejected")))} />
      <ActionDialog open={action?.type === "sent"} onOpenChange={() => setAction(null)}
        title="Mark as sent to customer" description="Records that the quotation was dispatched to the customer." label="Dispatch notes" testPrefix="qtn-sent"
        confirmLabel="Mark sent" onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/mark-sent`, { remarks: r }).then(() => toast.success("Marked sent")))} />
      <ActionDialog open={action?.type === "won"} onOpenChange={() => setAction(null)}
        title="Mark WON" description="Customer confirmed the order." label="Remarks" testPrefix="qtn-won"
        confirmLabel="Mark WON" onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/outcome`, { outcome: "WON", remarks: r }).then(() => toast.success("Marked WON")))} />
      <ActionDialog open={action?.type === "lost"} onOpenChange={() => setAction(null)}
        title="Mark LOST" description="Record why the opportunity was lost." label="Reason" testPrefix="qtn-lost"
        confirmLabel="Mark LOST" requireRemarks onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/outcome`, { outcome: "LOST", remarks: r }).then(() => toast.success("Marked LOST")))} />
      <ActionDialog open={action?.type === "revise"} onOpenChange={() => setAction(null)}
        title="Create revision" description="A new DRAFT revision will be created with the same lines. Previous revision becomes REVISED." label="Revision notes" testPrefix="qtn-revise"
        confirmLabel="Create revision" onConfirm={(r) => run(() => api.post(`/quotations/${d.id}/revise`, { remarks: r }).then((resp) => toast.success(`Revision ${resp.data.quotation_no} created`)))} />
      <ConvertOrderDialog q={d} open={convertOpen} onOpenChange={setConvertOpen} onDone={(data) => { load(); if (data?.order_id) setWizardOrder({ id: data.order_id, order_no: data.order_no }); }} />
      <OrderSetupWizard open={!!wizardOrder} onOpenChange={(v) => { if (!v) setWizardOrder(null); }} order={wizardOrder} onDone={() => load()} />
      <EmailQuotationDialog q={d} open={emailOpen} onOpenChange={setEmailOpen} onSent={() => { toast.success("Email sent to customer"); load(); }} />
    </div>
  );
}

function EmailQuotationDialog({ q, open, onOpenChange, onSent }) {
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setTo(q?.customer?.contact_email || ""); setNote(""); } }, [open, q]);
  const send = async () => {
    if (!to.trim() || !to.includes("@")) { toast.error("Enter a valid recipient email"); return; }
    setBusy(true);
    try {
      const r = await api.post(`/quotations/${q.id}/send-email`, { to_email: to.trim(), cc_remarks: note || null });
      toast.success(`Email dispatched (${r.data.email_id?.slice(0, 8) || "ok"})`);
      onOpenChange(false); onSent();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="qtn-email-dialog">
        <DialogHeader><DialogTitle>Email quotation to customer</DialogTitle>
          <DialogDescription>{q?.quotation_no} — a branded summary will be emailed to the recipient. The action is audited.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Field label="Recipient email" required>
            <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} data-testid="qtn-email-to" placeholder="customer@example.com" />
          </Field>
          <Field label="Short note (optional)">
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="qtn-email-note" placeholder="Thanks for the opportunity, please review." />
          </Field>
          <div className="text-xs text-muted-foreground">Sent via Emergent Managed Email. Only https links will be included in the email body.</div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={send} disabled={busy} data-testid="qtn-email-send"><Mail className="h-4 w-4 mr-1" />{busy ? "Sending…" : "Send email"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Quotations() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [totalPipe, setTotalPipe] = useState(0);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [segmentFilter, setSegmentFilter] = useState("all");
  const [revenueFilter, setRevenueFilter] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const r = await api.get("/quotations", {
        params: {
          q: q || undefined,
          status: status === "all" ? undefined : status,
          business_segment: segmentFilter === "all" ? undefined : segmentFilter,
          revenue_type: revenueFilter === "all" ? undefined : revenueFilter,
        },
      });
      setRows(r.data.items); setPipeline(r.data.pipeline); setTotalPipe(r.data.total_pipeline || 0);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status, segmentFilter, revenueFilter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const openId = params.get("open");
    if (openId) setSelectedId(Number(openId));
  }, [params]);

  const onSavedCreate = (newId) => { load(); if (newId) setSelectedId(newId); };
  const onEditFromDetail = async (d) => { setEditing(d); setFormOpen(true); };

  return (
    <div>
      <PageHeader eyebrow="Phase 2 — Commercials" title="Quotations" subtitle="Costed quotations with Business Segment, Industry, and Revenue Type continuity.">
        <Button variant="outline" onClick={load} data-testid="qtn-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("quotations.create") && <Button onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="qtn-new-button"><Plus className="h-4 w-4 mr-1.5" />New quotation</Button>}
      </PageHeader>

      {selectedId ? (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setSelectedId(null)} className="mb-3" data-testid="qtn-back-to-list">← Back to list</Button>
          <QuotationDetail id={selectedId} onEdit={onEditFromDetail} onRefresh={load} />
          <QuotationBuilder open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={onSavedCreate} />
        </div>
      ) : (
        <>
          <div className="flex flex-col md:flex-row gap-3 mb-4 flex-wrap">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search by quotation no, project, customer, segment…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="qtn-search-input" />
            </div>
            <div className="md:w-56">
              <SegmentSelect value={segmentFilter} onValueChange={setSegmentFilter} includeAll allowInactive testId="qtn-segment-filter" />
            </div>
            <div className="md:w-44">
              <RevenueTypeSelect value={revenueFilter} onValueChange={setRevenueFilter} includeAll testId="qtn-revenue-filter" />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="md:w-44" data-testid="qtn-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUSES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="text-xs bg-slate-50 border rounded px-3 py-2 self-center" data-testid="qtn-pipeline-value">
              Open pipeline: <b>{fmtINRShort(totalPipe)}</b>
            </div>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? (
            <EmptyState icon={FileSpreadsheet} title="No quotations found" text="Create your first quotation to start the commercial cycle." />
          ) : (
            <div className="border rounded-lg bg-white overflow-x-auto" data-testid="qtn-table">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Quotation no</TableHead><TableHead>Customer &amp; Industry</TableHead><TableHead>Project &amp; Segment</TableHead>
                  <TableHead>Revenue Type</TableHead><TableHead>Rev</TableHead><TableHead>Disc</TableHead>
                  <TableHead className="text-right">Grand total</TableHead><TableHead>Status</TableHead>
                  <TableHead>Valid until</TableHead><TableHead></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)} data-testid={`qtn-row-${r.id}`}>
                      <TableCell className="font-mono text-[12px] whitespace-nowrap">{r.quotation_no}</TableCell>
                      <TableCell>
                        <div>{r.customer_name}</div>
                        <div className="text-[11px] text-muted-foreground">{r.industry || "—"}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{r.project_name}</div>
                        <div className="text-[11px] text-muted-foreground">{r.business_segment || "Unclassified"}</div>
                      </TableCell>
                      <TableCell className="text-xs">{r.revenue_type || "—"}</TableCell>
                      <TableCell>R{r.revision}</TableCell>
                      <TableCell className="text-xs">{r.discount_percent}% <span className="text-muted-foreground">({r.required_approval})</span></TableCell>
                      <TableCell className="text-right tabular-nums">{fmtINR(r.grand_total)}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{fmtDate(r.valid_until)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <DeleteBinButton entityType="quotation" entityId={r.id} label={r.quotation_no} onDeleted={load} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <QuotationBuilder open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={onSavedCreate} />
        </>
      )}
    </div>
  );
}
