import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { GitMerge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { fmtINR } from "@/lib/format";
import { Field, Loading } from "@/components/erp/common";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";

const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];

export function ConvertEnquiryDialog({ enquiry, open, onOpenChange, onConverted }) {
  const nav = useNavigate();
  const [detail, setDetail] = useState(null);
  const [selected, setSelected] = useState({});
  const [busy, setBusy] = useState(false);
  const [po, setPo] = useState("");
  const [poDate, setPoDate] = useState("");
  const [delivery, setDelivery] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [businessType, setBusinessType] = useState("LOCAL");
  const [orderType, setOrderType] = useState("Manufacturing");
  const [orderTypes, setOrderTypes] = useState(["Manufacturing", "AMC", "Service", "Trading"]);
  const [businessSegment, setBusinessSegment] = useState("");
  const [industry, setIndustry] = useState("");
  const [revenueType, setRevenueType] = useState("");
  const [remarks, setRemarks] = useState("");

  useEffect(() => {
    if (!open || !enquiry?.id) return;
    setDetail(null);
    setSelected({});
    setPo(""); setPoDate(""); setDelivery(""); setPriority("NORMAL"); setBusinessType("LOCAL"); setRemarks("");
    setBusinessSegment(enquiry.business_segment || "");
    setIndustry(enquiry.industry || "");
    setRevenueType(enquiry.revenue_type || "");
    api.get("/orders/meta").then((r) => {
      if (Array.isArray(r.data?.order_types) && r.data.order_types.length > 0) {
        setOrderTypes(r.data.order_types);
        setOrderType((prev) => enquiry?.order_type || prev || r.data.order_types[0]);
      }
    }).catch(() => {});
    api.get(`/crm/enquiries/${enquiry.id}`).then((r) => {
      setDetail(r.data);
      if (r.data?.order_type) setOrderType(r.data.order_type);
      setBusinessSegment(r.data?.business_segment || "");
      setIndustry(r.data?.industry || r.data?.customer?.industry || "");
      setRevenueType(r.data?.revenue_type || "");
      const next = {};
      (r.data.items || []).forEach((it) => {
        const rem = Number(it.remaining_quantity ?? it.quantity ?? 0);
        next[it.id] = { checked: rem > 0, quantity: rem, unit_price: 0 };
      });
      setSelected(next);
    }).catch((e) => toast.error(errText(e)));
  }, [open, enquiry]);

  const items = detail?.items || [];
  const selItems = items.filter((it) => selected[it.id]?.checked && Number(selected[it.id]?.quantity) > 0);
  const total = selItems.reduce((a, it) => a + (Number(selected[it.id]?.quantity) || 0) * (Number(selected[it.id]?.unit_price) || 0), 0);

  const toggle = (id, patch) => setSelected((s) => ({ ...s, [id]: { ...s[id], ...patch } }));

  const submit = async () => {
    if (!businessSegment) {
      toast.error("Active Business Segment is required before converting to a Sales Order");
      return;
    }
    if (!selItems.length) {
      toast.error("Select at least one line to convert");
      return;
    }
    for (const it of selItems) {
      const q = Number(selected[it.id].quantity);
      const rem = Number(it.remaining_quantity);
      if (q > rem + 1e-6) {
        toast.error(`Line ${it.line_no}: only ${rem} ${it.unit} remaining`);
        return;
      }
    }
    setBusy(true);
    try {
      const body = {
        items: selItems.map((it) => ({
          enquiry_item_id: it.id,
          quantity: Number(selected[it.id].quantity),
          unit_price: Number(selected[it.id].unit_price) || 0,
        })),
        customer_po_no: po || null,
        customer_po_date: poDate || null,
        delivery_date: delivery || null,
        priority,
        business_type: businessType,
        country: businessType === "LOCAL" ? "India" : undefined,
        order_type: orderType,
        business_segment: businessSegment,
        industry: industry || "",
        revenue_type: revenueType || undefined,
        remarks: remarks || null,
      };
      const r = await api.post(`/crm/enquiries/${enquiry.id}/convert-to-order`, body);
      toast.success(`Order ${r.data.order_no} created from ${enquiry.enquiry_no}`);
      onOpenChange(false);
      onConverted?.(r.data);
      if (r.data.order_id) nav(`/orders/${r.data.order_id}`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="convert-enquiry-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="h-5 w-5 text-primary" /> Convert {enquiry?.enquiry_no} to Sales Order
          </DialogTitle>
          <DialogDescription>
            Confirm Business Segment, Industry, Revenue Type, and line item quantities to ship.
          </DialogDescription>
        </DialogHeader>
        {!detail ? <Loading /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Field label="Business segment" required>
                <SegmentSelect value={businessSegment} onValueChange={setBusinessSegment} testId="conv-enq-segment" />
              </Field>
              <Field label="Customer industry">
                <Input value={industry} onChange={(e) => setIndustry(e.target.value)} data-testid="conv-enq-industry" />
              </Field>
              <Field label="Revenue type">
                <RevenueTypeSelect value={revenueType} onValueChange={setRevenueType} testId="conv-enq-revenue-type" />
              </Field>
              <Field label="Business type">
                <Select value={businessType} onValueChange={setBusinessType}>
                  <SelectTrigger data-testid="conv-enq-business-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LOCAL">Local (Indian Business)</SelectItem>
                    <SelectItem value="EXPORT">Export</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Order type">
                <Select value={orderType} onValueChange={setOrderType}>
                  <SelectTrigger data-testid="conv-enq-order-type"><SelectValue /></SelectTrigger>
                  <SelectContent>{orderTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Priority">
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger data-testid="conv-enq-priority"><SelectValue /></SelectTrigger>
                  <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Customer PO no."><Input value={po} onChange={(e) => setPo(e.target.value)} data-testid="conv-enq-po-no" /></Field>
              <Field label="Customer PO date"><Input type="date" value={poDate} onChange={(e) => setPoDate(e.target.value)} data-testid="conv-enq-po-date" /></Field>
              <Field label="Delivery date"><Input type="date" value={delivery} onChange={(e) => setDelivery(e.target.value)} data-testid="conv-enq-delivery" /></Field>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase text-muted-foreground mb-2">Line items</div>
              <div className="border rounded-lg bg-card overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10"></TableHead>
                      <TableHead>#</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Ordered</TableHead>
                      <TableHead className="text-right">Already</TableHead>
                      <TableHead className="text-right">Remaining</TableHead>
                      <TableHead className="text-right">Qty to convert</TableHead>
                      <TableHead className="text-right">Unit price (₹)</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((it) => {
                      const s = selected[it.id] || {};
                      const rem = Number(it.remaining_quantity);
                      const amt = (Number(s.quantity) || 0) * (Number(s.unit_price) || 0);
                      const disabled = rem <= 0;
                      return (
                        <TableRow key={it.id} data-testid={`conv-enq-line-${it.id}`} className={disabled ? "opacity-50" : ""}>
                          <TableCell>
                            <Checkbox checked={!!s.checked} onCheckedChange={(v) => toggle(it.id, { checked: !!v })} disabled={disabled} data-testid={`conv-enq-check-${it.id}`} />
                          </TableCell>
                          <TableCell>{it.line_no}</TableCell>
                          <TableCell className="max-w-[260px]">
                            <div className="font-medium text-sm truncate" title={it.description}>{it.description}</div>
                            {it.panel_type && <div className="text-[11px] text-muted-foreground">{it.panel_type}</div>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{Number(it.quantity)} {it.unit}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm text-muted-foreground">{Number(it.converted_quantity)}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm font-semibold">{rem}</TableCell>
                          <TableCell className="text-right">
                            <Input type="number" min="0" step="0.001" max={rem} value={s.quantity ?? ""} onChange={(e) => toggle(it.id, { quantity: e.target.value })}
                              disabled={disabled || !s.checked} className="h-8 w-24 text-right tabular-nums" data-testid={`conv-enq-qty-${it.id}`} />
                          </TableCell>
                          <TableCell className="text-right">
                            <Input type="number" min="0" step="0.01" value={s.unit_price ?? ""} onChange={(e) => toggle(it.id, { unit_price: e.target.value })}
                              disabled={disabled || !s.checked} className="h-8 w-28 text-right tabular-nums" data-testid={`conv-enq-price-${it.id}`} />
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{fmtINR(amt)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-end mt-2 text-sm">
                <span className="text-muted-foreground mr-2">Order value:</span>
                <span className="font-semibold tabular-nums" data-testid="conv-enq-total">{fmtINR(total)}</span>
              </div>
            </div>

            <Field label="Remarks">
              <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Any note for the sales order (optional)" data-testid="conv-enq-remarks" />
            </Field>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !selItems.length || !businessSegment} data-testid="conv-enq-submit">
            {busy ? "Creating order…" : `Create order (${selItems.length} line${selItems.length === 1 ? "" : "s"})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
