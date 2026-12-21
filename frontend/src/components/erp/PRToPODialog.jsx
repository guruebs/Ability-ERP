import React, { useEffect, useState } from "react";
import { ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { Field } from "@/components/erp/common";

/** Create a DRAFT PO from an approved PR — asks for vendor + delivery/payment terms. */
export function PRToPODialog({ open, onOpenChange, pr, onCreated }) {
  const [vendors, setVendors] = useState([]);
  const [vendorId, setVendorId] = useState("");
  const [form, setForm] = useState({ delivery_date: "", delivery_location: "", payment_terms: "30 days from delivery", gst_percent: 18, freight_amount: 0, terms_notes: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setVendorId("");
    api.get("/vendors").then((r) => setVendors(Array.isArray(r.data) ? r.data : r.data.items || [])).catch(() => setVendors([]));
  }, [open]);

  const go = async () => {
    if (!vendorId) { toast.error("Pick a vendor"); return; }
    setBusy(true);
    try {
      const r = await api.post("/purchase-orders/from-pr", {
        pr_id: pr.id, vendor_id: Number(vendorId),
        ...form, gst_percent: Number(form.gst_percent || 0), freight_amount: Number(form.freight_amount || 0),
        delivery_date: form.delivery_date || null,
      });
      toast.success(`PO ${r.data.po_no} created as draft`);
      onOpenChange(false); onCreated?.(r.data);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  if (!pr) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" data-testid="pr-to-po-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShoppingCart className="h-4 w-4" />Create PO from {pr.pr_no}</DialogTitle>
          <DialogDescription>Carries every shortage line into a new DRAFT PO. Rates default to Inventory standard cost; vendor is required.</DialogDescription>
        </DialogHeader>
        <div className="grid md:grid-cols-2 gap-3">
          <Field label="Vendor" required>
            <select className="w-full border rounded h-9 px-2 text-sm bg-background" value={vendorId} onChange={(e) => setVendorId(e.target.value)} data-testid="pr-to-po-vendor">
              <option value="">Select vendor</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </Field>
          <Field label="Delivery by"><Input type="date" value={form.delivery_date} onChange={(e) => setForm({ ...form, delivery_date: e.target.value })} data-testid="pr-to-po-delivery" /></Field>
          <Field label="Delivery location" className="md:col-span-2"><Input value={form.delivery_location} onChange={(e) => setForm({ ...form, delivery_location: e.target.value })} data-testid="pr-to-po-location" /></Field>
          <Field label="Payment terms"><Input value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value })} /></Field>
          <Field label="GST %"><Input type="number" value={form.gst_percent} onChange={(e) => setForm({ ...form, gst_percent: e.target.value })} /></Field>
          <Field label="Freight (₹)"><Input type="number" value={form.freight_amount} onChange={(e) => setForm({ ...form, freight_amount: e.target.value })} /></Field>
          <Field label="Terms & conditions" className="md:col-span-2"><Textarea rows={2} value={form.terms_notes} onChange={(e) => setForm({ ...form, terms_notes: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid="pr-to-po-create">{busy ? "Creating…" : "Create DRAFT PO"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
