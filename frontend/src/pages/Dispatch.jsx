import React, { useCallback, useEffect, useState } from "react";
import { Plus, Truck, ReceiptText, AlertTriangle, CheckCircle2, ClipboardCheck, FileDown, ShieldPlus } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, downloadFile, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { PackingListDialog } from "@/components/erp/PackingListDialog";
import { fmtDate, fmtINR } from "@/lib/format";

function DnDialog({ open, onOpenChange, orders, onSaved }) {
  const { user } = useAuth();
  const canCreditOverride = ["ACC", "MGT", "ITA"].includes(user?.department?.code) || user?.role?.level === "ADMIN";
  const [f, setF] = useState({
    order_id: "",
    packing_list_no: "1",
    transporter: "",
    vehicle_no: "",
    lr_no: "",
    eway_bill_no: "",
    dispatch_address: "",
    total_packages: "",
    package_unit: "Nos",
    notes: "",
    credit_override: false,
    credit_override_reason: "",
    items: [{ line_no: 1, description: "", quantity: 1, unit: "Nos", unit_wt_kg: "", total_wt_kg: "", packing_remarks: "" }],
  });
  useEffect(() => {
    if (open) {
      setF({
        order_id: "",
        packing_list_no: "1",
        transporter: "",
        vehicle_no: "",
        lr_no: "",
        eway_bill_no: "",
        dispatch_address: "",
        total_packages: "",
        package_unit: "Nos",
        notes: "",
        credit_override: false,
        credit_override_reason: "",
        items: [{ line_no: 1, description: "", quantity: 1, unit: "Nos", unit_wt_kg: "", total_wt_kg: "", packing_remarks: "" }],
      });
    }
  }, [open]);

  const setItem = (i, k, v) =>
    setF((prev) => ({
      ...prev,
      items: prev.items.map((x, idx) => {
        if (idx !== i) return x;
        const next = { ...x, [k]: v };
        if (k === "unit_wt_kg" || k === "quantity" || k === "unit") {
          const u = String(next.unit || "").trim().toLowerCase();
          const uw = Number(next.unit_wt_kg);
          const q = Number(next.quantity || 1);
          if (next.unit_wt_kg !== "" && Number.isFinite(uw)) {
            next.total_wt_kg = ["mtr", "mtr.", "m", "lot", "ls", "set"].includes(u) ? uw.toFixed(2) : (q * uw).toFixed(2);
          }
        }
        return next;
      }),
    }));

  const [fat, setFat] = useState(null);
  const [creditGate, setCreditGate] = useState(null);
  useEffect(() => {
    if (!f.order_id) {
      setFat(null);
      setCreditGate(null);
      return;
    }
    api.get(`/drawing-pack/orders/${f.order_id}/fat-status`).then((r) => setFat(r.data)).catch(() => setFat(null));
    api.get(`/orders/${f.order_id}`).then((r) => {
      const ord = r.data;
      if (!ord) return;
      if (ord.customer_id) {
        api.get(`/controls/customers/${ord.customer_id}/credit-status`).then((cr) => setCreditGate(cr.data)).catch(() => setCreditGate(null));
      }
      const addr = [ord.customer?.address, ord.customer?.city, ord.customer?.state, ord.customer?.pincode].filter(Boolean).join(", ");
      const items = (ord.items || []).map((it, idx) => ({
        line_no: idx + 1,
        description: it.description || "",
        quantity: it.quantity ?? 1,
        unit: it.unit || "Nos",
        unit_wt_kg: "",
        total_wt_kg: "",
        package_no: "",
        packing_remarks: "",
      }));
      setF((prev) => ({
        ...prev,
        dispatch_address: prev.dispatch_address || addr,
        total_packages: prev.total_packages || String(items.length || 1),
        items: items.length ? items : prev.items,
      }));
    }).catch(() => {});
  }, [f.order_id]);

  const save = async (e) => {
    e.preventDefault();
    try {
      const body = {
        ...f,
        order_id: Number(f.order_id),
        total_packages: f.total_packages ? Number(f.total_packages) : null,
        items: f.items.map((it) => ({
          ...it,
          quantity: Number(it.quantity),
          unit_wt_kg: it.unit_wt_kg === "" ? null : Number(it.unit_wt_kg),
          total_wt_kg: it.total_wt_kg === "" ? null : Number(it.total_wt_kg),
        })),
      };
      const r = await api.post("/dispatch", body);
      toast.success(`DN ${r.data.dn_no} created${r.data.serials_linked?.length ? ` · ${r.data.serials_linked.length} serial(s) marked dispatched` : ""}`);
      onOpenChange(false);
      onSaved();
      if (r.data.fat_warning) toast.warning("Dispatched without FAT sign-off", { description: r.data.fat_warning });
    } catch (e2) {
      toast.error(errText(e2));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="dn-dialog">
        <DialogHeader><DialogTitle>New dispatch note &amp; packing list</DialogTitle></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-2 gap-3">
          <Field label="Order" required className="col-span-2">
            <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}><SelectTrigger data-testid="dn-order"><SelectValue placeholder="Pick" /></SelectTrigger>
              <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.customer_name}</SelectItem>)}</SelectContent></Select>
          </Field>
          {fat && !fat.signed && (
            <div className="col-span-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="dn-fat-warning">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <div><div className="font-semibold">FAT not signed off for this order</div>
                <div className="text-xs">{fat.message}. You can still create this dispatch note.</div></div>
            </div>
          )}
          {fat && fat.signed && (
            <div className="col-span-2 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800" data-testid="dn-fat-ok"><CheckCircle2 className="h-3.5 w-3.5" />{fat.message}</div>
          )}
          {creditGate?.blocked && (
            <div className="col-span-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900 space-y-1.5" data-testid="dn-credit-block">
              <div className="font-semibold flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />Customer Credit Control Hold — Dispatch Blocked</div>
              <div>{(creditGate.reasons || []).join(" | ")}</div>
              {canCreditOverride && (
                <div className="pt-1 space-y-1.5">
                  <label className="flex items-center gap-2 cursor-pointer font-medium">
                    <Checkbox checked={Boolean(f.credit_override)} onCheckedChange={(v) => setF((p) => ({ ...p, credit_override: Boolean(v) }))} data-testid="dn-credit-override-check" />
                    <span>Accounts / Management Credit Release Override</span>
                  </label>
                  {f.credit_override && (
                    <Input placeholder="Mandatory credit override reason (min 5 chars)" value={f.credit_override_reason} onChange={(e) => setF((p) => ({ ...p, credit_override_reason: e.target.value }))} data-testid="dn-credit-override-reason" required />
                  )}
                </div>
              )}
            </div>
          )}
          <Field label="Transporter"><Input value={f.transporter} onChange={(e) => setF({ ...f, transporter: e.target.value })} data-testid="dn-transporter" /></Field>
          <Field label="Vehicle no"><Input value={f.vehicle_no} onChange={(e) => setF({ ...f, vehicle_no: e.target.value })} data-testid="dn-vehicle" /></Field>
          <Field label="LR number"><Input value={f.lr_no} onChange={(e) => setF({ ...f, lr_no: e.target.value })} data-testid="dn-lr" /></Field>
          <Field label="E-way bill no"><Input value={f.eway_bill_no} onChange={(e) => setF({ ...f, eway_bill_no: e.target.value })} data-testid="dn-eway" /></Field>
          <Field label="Total packages"><Input type="number" min="0" value={f.total_packages} onChange={(e) => setF({ ...f, total_packages: e.target.value })} data-testid="dn-pkg" /></Field>
          <Field label="Package unit & Packing List #">
            <div className="flex gap-2">
              <Input value={f.package_unit} placeholder="Roll / Nos / Box" onChange={(e) => setF({ ...f, package_unit: e.target.value })} data-testid="dn-pkg-unit" />
              <Input value={f.packing_list_no} placeholder="#" className="w-20" onChange={(e) => setF({ ...f, packing_list_no: e.target.value })} data-testid="dn-pl-no" />
            </div>
          </Field>
          <Field label="Dispatch / Consignee address" className="col-span-2"><Textarea rows={2} value={f.dispatch_address} onChange={(e) => setF({ ...f, dispatch_address: e.target.value })} data-testid="dn-address" /></Field>
          <div className="col-span-2">
            <div className="text-xs font-medium mb-1">Items &amp; Packing Weights</div>
            <div className="border rounded-md overflow-x-auto">
              <Table><TableHeader><TableRow><TableHead>Equipment / Material</TableHead><TableHead className="w-20">Qty</TableHead><TableHead className="w-20">Unit</TableHead><TableHead className="w-24">Unit Wt (Kg)</TableHead><TableHead className="w-24">Total Wt (Kg)</TableHead><TableHead>Packing Remarks</TableHead></TableRow></TableHeader>
                <TableBody>{f.items.map((it, i) => (<TableRow key={i}>
                  <TableCell><Input value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} data-testid={`dn-desc-${i}`} /></TableCell>
                  <TableCell><Input type="number" step="any" value={it.quantity} onChange={(e) => setItem(i, "quantity", e.target.value)} data-testid={`dn-qty-${i}`} /></TableCell>
                  <TableCell><Input value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} /></TableCell>
                  <TableCell><Input type="number" step="0.01" value={it.unit_wt_kg} onChange={(e) => setItem(i, "unit_wt_kg", e.target.value)} data-testid={`dn-uwt-${i}`} /></TableCell>
                  <TableCell><Input type="number" step="0.01" value={it.total_wt_kg} onChange={(e) => setItem(i, "total_wt_kg", e.target.value)} data-testid={`dn-twt-${i}`} /></TableCell>
                  <TableCell><Input value={it.packing_remarks || ""} onChange={(e) => setItem(i, "packing_remarks", e.target.value)} data-testid={`dn-rem-${i}`} /></TableCell>
                </TableRow>))}</TableBody></Table>
            </div>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setF({ ...f, items: [...f.items, { line_no: f.items.length + 1, description: "", quantity: 1, unit: "Nos", unit_wt_kg: "", total_wt_kg: "", packing_remarks: "" }] })}>+ Add item</Button>
          </div>
          <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" data-testid="dn-save">Create</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InvoiceFromDnDialog({ dn, onOpenChange, onDone }) {
  const [pv, setPv] = useState(null);
  const [prices, setPrices] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!dn) { setPv(null); return; }
    api.get(`/accounts/invoices/from-dn/${dn.id}/preview`).then(({ data }) => {
      setPv(data);
      setPrices(Object.fromEntries(data.lines.map((l) => [l.line_no, l.unit_price])));
    }).catch((e) => { toast.error(errText(e)); onOpenChange(false); });
  }, [dn, onOpenChange]);
  const lines = (pv?.lines || []).map((l) => ({ ...l, unit_price: Number(prices[l.line_no] ?? l.unit_price) || 0 }));
  const subtotal = lines.reduce((s, l) => s + l.quantity * l.unit_price, 0);
  const tax = subtotal * (pv?.gst_percent || 0) / 100;
  const missing = lines.filter((l) => l.unit_price <= 0).length;
  const create = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`/accounts/invoices/from-dn/${dn.id}`, { prices: lines.map((l) => ({ line_no: l.line_no, unit_price: l.unit_price })) });
      toast.success(`Tax invoice ${data.invoice_no} issued - ${fmtINR(data.grand_total)}`);
      onOpenChange(false); onDone();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!dn} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="inv-from-dn-dialog">
        <DialogHeader>
          <DialogTitle>Create tax invoice from {dn?.dn_no}</DialogTitle>
          <DialogDescription>Rates are pulled from the Sales Order lines. Check them, then issue the invoice.</DialogDescription>
        </DialogHeader>
        {!pv ? <Loading /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div><div className="text-xs text-muted-foreground">Customer</div><div className="font-medium">{pv.customer_name}</div></div>
              <div><div className="text-xs text-muted-foreground">Sales Order</div><div className="font-mono text-xs">{pv.order_no}</div></div>
              <div><div className="text-xs text-muted-foreground">GST</div><div>{pv.gst_percent}%</div></div>
              <div><div className="text-xs text-muted-foreground">Due in</div><div>{pv.due_days} days</div></div>
            </div>
            {missing > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 text-amber-800 p-3 text-sm" data-testid="inv-missing-price">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                {missing} line(s) could not be matched to a Sales Order price. Enter the unit price to continue.
              </div>
            )}
            <div className="border rounded-md overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>HSN</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right w-36">Unit price</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>{lines.map((l) => (
                  <TableRow key={l.line_no} data-testid={`inv-line-${l.line_no}`}>
                    <TableCell>{l.line_no}</TableCell>
                    <TableCell className="text-sm">
                      <div>{l.description}</div>
                      <div className={`text-[11px] ${l.matched ? "text-muted-foreground" : "text-amber-700"}`} data-testid={`inv-match-${l.line_no}`}>
                        {l.matched ? `Rate from SO line "${l.so_line}" (by ${l.match_type})` : "No matching Sales Order line - enter rate"}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{l.hsn_code || "-"}</TableCell>
                    <TableCell className="text-right tabular">{l.quantity} {l.unit}</TableCell>
                    <TableCell className="text-right"><Input type="number" min="0" step="0.01" value={prices[l.line_no] ?? ""} onChange={(e) => setPrices({ ...prices, [l.line_no]: e.target.value })} className={`h-8 text-right ${l.unit_price <= 0 ? "border-amber-400" : ""}`} data-testid={`inv-price-${l.line_no}`} /></TableCell>
                    <TableCell className="text-right tabular">{fmtINR(l.quantity * l.unit_price)}</TableCell>
                  </TableRow>))}</TableBody>
              </Table>
            </div>
            <div className="ml-auto w-full sm:w-72 space-y-1 text-sm" data-testid="inv-totals">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="tabular">{fmtINR(subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">GST @ {pv.gst_percent}%</span><span className="tabular">{fmtINR(tax)}</span></div>
              <div className="flex justify-between font-semibold border-t pt-1"><span>Grand total</span><span className="tabular" data-testid="inv-grand-total">{fmtINR(subtotal + tax)}</span></div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={create} disabled={busy || !pv || missing > 0} data-testid="inv-from-dn-confirm"><ReceiptText className="h-4 w-4 mr-1.5" />Issue tax invoice</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Dispatch() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [dspQueue, setDspQueue] = useState([]);
  const [open, setOpen] = useState(false);
  const [invDn, setInvDn] = useState(null);
  const [plDnId, setPlDnId] = useState(null);
  const closeInv = useCallback((v) => { if (!v) setInvDn(null); }, []);
  const closePl = useCallback((v) => { if (!v) setPlDnId(null); }, []);
  const load = useCallback(async () => {
    const [r, o, wf] = await Promise.all([
      api.get("/dispatch"),
      api.get("/orders", { params: { page_size: 100 } }),
      api.get("/workflow/dashboard", { params: { dept: "DSP" } }).catch(() => ({ data: {} })),
    ]);
    setRows(r.data);
    setOrders(o.data.items || []);
    setDspQueue(wf?.data?.orders || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const setStatus = async (d, status) => { try { await api.put(`/dispatch/${d.id}`, { status }); toast.success(`Status: ${status}`); load(); } catch (e) { toast.error(errText(e)); } };
  if (!rows) return <Loading />;
  const ordersById = Object.fromEntries((orders || []).map((o) => [o.id, o]));
  return (
    <div data-testid="dispatch-page">
      <PageHeader eyebrow="Phase 5" title="Dispatch & Logistics" subtitle="Delivery notes, packing lists, transporter info and partial shipments per order.">
        {can("dispatch.create") && <Button onClick={() => setOpen(true)} data-testid="new-dn-btn"><Plus className="h-4 w-4 mr-1.5" />New dispatch note</Button>}
      </PageHeader>
      {dspQueue.length > 0 && (
        <div className="mb-4 bg-card border rounded-lg p-3.5" data-testid="dispatch-ready-queue">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-primary">Trading &amp; Dispatch Pipeline ({dspQueue.length})</div>
            <div className="text-[11px] text-muted-foreground">Includes orders ready for packing/dispatch and upcoming approved Trading orders in Store/Purchase/Accounts</div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {dspQueue.map((q) => {
              const full = ordersById[q.id];
              const isUpcoming = q.dispatch_queue_group === "UPCOMING";
              return (
                <Link key={q.id} to={`/orders/${q.id}?tab=workflow`} className="border rounded-md p-2.5 hover:bg-slate-50 flex items-center justify-between gap-2 text-xs" data-testid={`dsp-queue-${q.id}`}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-semibold text-primary">{q.order_no}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isUpcoming ? "bg-slate-100 text-slate-700" : "bg-teal-50 text-teal-800"}`}>
                        {isUpcoming ? `Upcoming · ${q.current_department || "STR"}` : "Dispatch Action"}
                      </span>
                    </div>
                    <div className="truncate font-medium mt-0.5">{q.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground truncate">{q.project_name}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <StatusBadge status={q.workflow_stage || q.status} />
                    {full && <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${full.requires_advance_payment ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{full.requires_advance_payment ? "Advance Gate" : "Credit OK"}</span>}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
      {rows.length === 0 ? <EmptyState icon={Truck} title="No dispatch notes" text="Create a delivery note once an order is ready to ship." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow><TableHead>DN #</TableHead><TableHead>Date</TableHead><TableHead>Order</TableHead><TableHead>Customer</TableHead><TableHead>Transporter</TableHead><TableHead>Packings / Wt / Serials</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((d) => (<TableRow key={d.id} data-testid={`dn-row-${d.id}`}>
              <TableCell className="font-mono text-xs whitespace-nowrap">
                <div>{d.dn_no}</div>
                {d.packing_list_no && <div className="text-[11px] text-muted-foreground">PL: {d.packing_list_no}</div>}
              </TableCell>
              <TableCell className="whitespace-nowrap">{fmtDate(d.dispatch_date || d.dn_date)}</TableCell>
              <TableCell className="font-mono text-xs whitespace-nowrap">{d.order_id ? <Link to={`/orders/${d.order_id}?tab=workflow`} className="text-primary hover:underline">{d.order_no || `#${d.order_id}`}</Link> : (d.order_no || "—")}</TableCell><TableCell className="max-w-[180px]">{d.customer_name || "—"}</TableCell>
              <TableCell>{d.transporter || "—"}{d.lr_no ? <div className="text-[11px] text-muted-foreground">LR: {d.lr_no}</div> : null}</TableCell>
              <TableCell className="text-xs tabular whitespace-nowrap">
                {d.total_packages || 0} {d.package_unit || "Nos"}
                {(d.net_weight_kg || d.total_weight_kg) ? (
                  <div className="text-[11px] text-muted-foreground">
                    Net: {Number(d.net_weight_kg ?? d.total_weight_kg ?? 0).toFixed(2)} Kg
                    {d.gross_weight_kg ? ` · Gross: ${Number(d.gross_weight_kg).toFixed(2)} Kg` : ""}
                  </div>
                ) : null}
                {Array.isArray(d.serial_nos) && d.serial_nos.length > 0 && (
                  <div className="text-[10.5px] font-mono text-primary truncate max-w-[180px]">
                    SN: {d.serial_nos.join(", ")}
                  </div>
                )}
              </TableCell>
              <TableCell><StatusBadge status={d.status} /></TableCell>
              <TableCell className="text-right">
                <div className="flex flex-wrap items-center justify-end gap-1">
                  <Button size="sm" variant="outline" onClick={() => setPlDnId(d.id)} data-testid={`dn-packing-list-${d.id}`}>
                    <ClipboardCheck className="h-3.5 w-3.5 mr-1" />Packing List
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title="Download Packing List PDF"
                    aria-label={`Download Packing List PDF for ${d.dn_no}`}
                    onClick={() => downloadFile(d.packing_list_id ? `/packing-lists/${d.packing_list_id}/pdf` : `/dispatch/${d.id}/packing-list/pdf`, {}, `Packing_List_${d.dn_no.replace(/\//g, "_")}.pdf`)}
                    data-testid={`dn-packing-pdf-${d.id}`}
                  >
                    <FileDown className="h-4 w-4" />
                  </Button>
                  {d.warranty_cert_id && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-emerald-700"
                      title="Download Warranty Certificate PDF"
                      onClick={() => downloadFile(`/warranty-certificates/${d.warranty_cert_id}/pdf`, {}, `Warranty_${d.dn_no.replace(/\//g, "_")}.pdf`)}
                      data-testid={`dn-warranty-pdf-${d.id}`}
                    >
                      <ShieldPlus className="h-4 w-4" />
                    </Button>
                  )}
                  {can("dispatch.edit") && ["DRAFT", "PACKED"].includes(d.status) && <Button size="sm" variant="outline" onClick={() => setStatus(d, "DISPATCHED")} data-testid={`dispatch-${d.id}`}>Dispatch</Button>}
                  {can("dispatch.edit") && d.status === "DISPATCHED" && <Button size="sm" onClick={() => setStatus(d, "DELIVERED")} data-testid={`deliver-${d.id}`}>Mark delivered</Button>}
                  {d.invoice_no ? (
                    <Button size="sm" variant="ghost" asChild data-testid={`dn-invoice-link-${d.id}`}><Link to="/accounts"><ReceiptText className="h-3.5 w-3.5 mr-1" />{d.invoice_no}</Link></Button>
                  ) : (can("accounts.create") && ["DISPATCHED", "DELIVERED"].includes(d.status) && (
                    <Button size="sm" variant={d.status === "DELIVERED" ? "default" : "outline"} onClick={() => setInvDn(d)} data-testid={`create-invoice-${d.id}`}><ReceiptText className="h-3.5 w-3.5 mr-1" />Create invoice</Button>
                  ))}
                </div>
              </TableCell>
            </TableRow>))}</TableBody></Table>
        </div>)}
      <DnDialog open={open} onOpenChange={setOpen} orders={orders} onSaved={load} />
      <InvoiceFromDnDialog dn={invDn} onOpenChange={closeInv} onDone={load} />
      <PackingListDialog
        open={Boolean(plDnId)}
        onOpenChange={closePl}
        dnId={plDnId}
        canEdit={can("dispatch.edit")}
        onSaved={load}
      />
    </div>
  );
}
