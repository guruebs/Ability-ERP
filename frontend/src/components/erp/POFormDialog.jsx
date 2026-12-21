import React, { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Check, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { fmtINR } from "@/lib/format";
import { Field } from "@/components/erp/common";

const blankLine = () => ({ item_code: "", description: "", make: "", quantity: 1, unit: "Nos", unit_price: 0, _found: null, _looking: false });

/** Create or edit a Purchase Order (DRAFT only). `po` = existing PO for edit. */
export function POFormDialog({ open, onOpenChange, po, onSaved }) {
  const [vendors, setVendors] = useState([]);
  const [orders, setOrders] = useState([]);
  const [items, setItems] = useState([]);
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get("/vendors").then((r) => setVendors(Array.isArray(r.data) ? r.data : r.data.items || [])).catch(() => setVendors([]));
    api.get("/orders").then((r) => setOrders(Array.isArray(r.data) ? r.data : r.data.items || [])).catch(() => setOrders([]));
    if (po) {
      setF({ vendor_id: String(po.vendor_id || ""), title: po.title || "", order_id: po.order_id ? String(po.order_id) : "none",
        delivery_date: po.delivery_date || "", delivery_location: po.delivery_location || "", payment_terms: po.payment_terms || "",
        gst_percent: po.gst_percent ?? 18, freight_amount: po.freight_amount ?? 0, terms_notes: po.terms_notes || "" });
      setItems((po.items || []).map((it) => ({ item_code: it.item_code || "", description: it.description || "", make: it.make || "",
        quantity: it.quantity, unit: it.unit || "Nos", unit_price: it.unit_price || 0, _found: null, _looking: false })));
    } else {
      setF({ vendor_id: "", title: "", order_id: "none", delivery_date: "", delivery_location: "", payment_terms: "30 days from delivery",
        gst_percent: 18, freight_amount: 0, terms_notes: "" });
      setItems([blankLine()]);
    }
  }, [open, po]);

  const totals = useMemo(() => {
    const sub = items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unit_price || 0), 0);
    const fr = Number(f.freight_amount || 0);
    const tax = (sub + fr) * Number(f.gst_percent || 0) / 100;
    return { sub, tax, gt: sub + fr + tax };
  }, [items, f.freight_amount, f.gst_percent]);

  const setLine = (i, k, v) => setItems((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const lookupPart = async (i) => {
    const code = (items[i]?.item_code || "").trim();
    if (!code) return;
    setItems((p) => p.map((x, j) => (j === i ? { ...x, _looking: true } : x)));
    try {
      const r = await api.get("/inventory/lookup", { params: { part_no: code } });
      const d = r.data || {};
      if (d.found) {
        setItems((p) => p.map((x, j) => (j === i ? {
          ...x, item_code: d.part_no, description: d.description || x.description,
          make: d.make || x.make, unit: d.unit || x.unit || "Nos",
          unit_price: x.unit_price && Number(x.unit_price) > 0 ? x.unit_price : (d.standard_cost ?? x.unit_price),
          _found: true, _looking: false,
        } : x)));
      } else {
        setItems((p) => p.map((x, j) => (j === i ? { ...x, _found: false, _looking: false } : x)));
      }
    } catch { setItems((p) => p.map((x, j) => (j === i ? { ...x, _looking: false } : x))); }
  };

  const save = async () => {
    if (!f.vendor_id) { toast.error("Select a vendor"); return; }
    if (!f.title.trim()) { toast.error("Enter a PO title"); return; }
    if (!items.length || items.some((it) => !it.item_code.trim() || !it.description.trim() || Number(it.quantity) <= 0)) {
      toast.error("Every line needs a part number, description and a quantity above 0"); return;
    }
    setBusy(true);
    const body = { ...f, vendor_id: Number(f.vendor_id), order_id: f.order_id && f.order_id !== "none" ? Number(f.order_id) : null,
      delivery_date: f.delivery_date || null, gst_percent: Number(f.gst_percent || 0), freight_amount: Number(f.freight_amount || 0),
      items: items.map(({ _found, _looking, ...it }) => ({ ...it, quantity: Number(it.quantity), unit_price: Number(it.unit_price || 0) })) };
    try {
      const r = po ? await api.put(`/purchase-orders/${po.id}`, body) : await api.post("/purchase-orders", body);
      toast.success(po ? `PO ${r.data.po_no} updated` : `PO ${r.data.po_no} created as draft — submit it for approval`);
      onOpenChange(false); onSaved?.(r.data);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="po-form-dialog">
        <DialogHeader>
          <DialogTitle>{po ? `Edit ${po.po_no}` : "New Purchase Order"}</DialogTitle>
          <DialogDescription>Saved as a draft. Submit it for approval; the PDF can be downloaded once Management / Admin approves it.</DialogDescription>
        </DialogHeader>
        <div className="grid md:grid-cols-3 gap-3">
          <Field label="Vendor" required>
            <Select value={f.vendor_id || ""} onValueChange={(v) => setF({ ...f, vendor_id: v })}>
              <SelectTrigger data-testid="po-form-vendor"><SelectValue placeholder={vendors.length ? "Select vendor" : "No vendors — add one in Vendors"} /></SelectTrigger>
              <SelectContent>{vendors.map((v) => <SelectItem key={v.id} value={String(v.id)}>{v.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="PO title" required className="md:col-span-2"><Input value={f.title || ""} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="po-form-title" placeholder="e.g. Switchgear for Panel PCC-01" /></Field>
          <Field label="Project / Sales order">
            <Select value={f.order_id || "none"} onValueChange={(v) => setF({ ...f, order_id: v })}>
              <SelectTrigger data-testid="po-form-order"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">General purchase (no project)</SelectItem>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Delivery by"><Input type="date" value={f.delivery_date || ""} onChange={(e) => setF({ ...f, delivery_date: e.target.value })} data-testid="po-form-delivery-date" /></Field>
          <Field label="Payment terms"><Input value={f.payment_terms || ""} onChange={(e) => setF({ ...f, payment_terms: e.target.value })} data-testid="po-form-payment" /></Field>
          <Field label="Delivery location" className="md:col-span-3"><Input value={f.delivery_location || ""} onChange={(e) => setF({ ...f, delivery_location: e.target.value })} data-testid="po-form-location" /></Field>
        </div>

        <div className="mt-2">
          <div className="flex items-center justify-between mb-1">
            <div className="text-xs font-semibold uppercase text-muted-foreground">Line items</div>
            <Button size="sm" variant="outline" onClick={() => setItems((p) => [...p, blankLine()])} data-testid="po-form-add-line"><Plus className="h-3.5 w-3.5 mr-1" />Add line</Button>
          </div>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 items-end border rounded-md p-2" data-testid={`po-form-line-${i}`}>
                <Field label="Part no" required className="col-span-6 md:col-span-2">
                  <div className="relative">
                    <Input value={it.item_code} onChange={(e) => setLine(i, "item_code", e.target.value)}
                      onBlur={() => lookupPart(i)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lookupPart(i); } }}
                      placeholder="e.g. MCB-10A-C"
                      className={it._found === false ? "border-amber-500" : it._found ? "border-emerald-500" : ""}
                      data-testid={`po-line-code-${i}`} />
                    {it._looking && <Search className="h-3.5 w-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground animate-pulse" />}
                    {!it._looking && it._found && <Check className="h-3.5 w-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-emerald-600" />}
                  </div>
                  {it._found === false && <div className="text-[10.5px] text-amber-700 mt-0.5">Not in Inventory — fill description & make manually.</div>}
                  {it._found === true && <div className="text-[10.5px] text-emerald-700 mt-0.5">Auto-filled from Inventory.</div>}
                </Field>
                <Field label="Description" required className="col-span-6 md:col-span-4"><Input value={it.description} onChange={(e) => setLine(i, "description", e.target.value)} readOnly={it._found === true} className={it._found === true ? "bg-muted/40" : ""} data-testid={`po-line-desc-${i}`} /></Field>
                <Field label="Make" className="col-span-4 md:col-span-2"><Input value={it.make} onChange={(e) => setLine(i, "make", e.target.value)} readOnly={it._found === true} className={it._found === true ? "bg-muted/40" : ""} data-testid={`po-line-make-${i}`} /></Field>
                <Field label="Qty" required className="col-span-3 md:col-span-1"><Input type="number" min="0" value={it.quantity} onChange={(e) => setLine(i, "quantity", e.target.value)} data-testid={`po-line-qty-${i}`} /></Field>
                <Field label="Rate (₹)" className="col-span-3 md:col-span-2"><Input type="number" min="0" value={it.unit_price} onChange={(e) => setLine(i, "unit_price", e.target.value)} data-testid={`po-line-rate-${i}`} /></Field>
                <div className="col-span-2 md:col-span-1 flex justify-end">
                  <Button size="icon" variant="ghost" disabled={items.length === 1} onClick={() => setItems((p) => p.filter((_, j) => j !== i))} aria-label="Remove line" data-testid={`po-line-remove-${i}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-3 mt-2">
          <Field label="GST %"><Input type="number" value={f.gst_percent ?? 18} onChange={(e) => setF({ ...f, gst_percent: e.target.value })} data-testid="po-form-gst" /></Field>
          <Field label="Freight (₹)"><Input type="number" value={f.freight_amount ?? 0} onChange={(e) => setF({ ...f, freight_amount: e.target.value })} data-testid="po-form-freight" /></Field>
          <div className="text-sm border rounded-md bg-muted/30 p-2 self-end" data-testid="po-form-totals">
            <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{fmtINR(totals.sub)}</span></div>
            <div className="flex justify-between"><span>GST</span><span className="tabular-nums">{fmtINR(totals.tax)}</span></div>
            <div className="flex justify-between font-semibold"><span>Grand total</span><span className="tabular-nums">{fmtINR(totals.gt)}</span></div>
          </div>
          <Field label="Terms & conditions" className="md:col-span-3"><Textarea rows={2} value={f.terms_notes || ""} onChange={(e) => setF({ ...f, terms_notes: e.target.value })} data-testid="po-form-terms" /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="po-form-save">{busy ? "Saving…" : po ? "Save changes" : "Create draft PO"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
