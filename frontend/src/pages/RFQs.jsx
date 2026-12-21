import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Search, RefreshCw, ClipboardList, Trash2, Send, Award, FileText, Check, Trophy, Download, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtINR, fmtINRShort, fmtDate } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

const STATUSES = ["DRAFT", "SENT", "QUOTED", "AWARDED", "CLOSED"];

function NewRFQDialog({ open, onOpenChange, onSaved }) {
  const [f, setF] = useState({ title: "", boq_id: "", project_name: "", due_date: "", delivery_location: "", notes: "", vendor_ids: [] });
  const [boqs, setBoqs] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api.get("/boq?status=APPROVED").then((r) => setBoqs(r.data.items)).catch(() => {});
    api.get("/vendors?active=true").then((r) => setVendors(r.data)).catch(() => {});
    setF({ title: "", boq_id: "", project_name: "", due_date: "", delivery_location: "", notes: "", vendor_ids: [] });
  }, [open]);
  const toggle = (vid) => setF((p) => ({ ...p, vendor_ids: p.vendor_ids.includes(vid) ? p.vendor_ids.filter((x) => x !== vid) : [...p.vendor_ids, vid] }));
  const pickBoq = (id) => { const b = boqs.find((x) => String(x.id) === id); setF((p) => ({ ...p, boq_id: id, title: p.title || `RFQ for ${b?.title || ""}`, project_name: p.project_name || b?.project_name || "" })); };
  const save = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) { toast.error("Title is required"); return; }
    if (f.vendor_ids.length === 0) { toast.error("Invite at least one vendor"); return; }
    setBusy(true);
    try {
      const r = await api.post("/rfqs", { title: f.title, boq_id: f.boq_id ? Number(f.boq_id) : null, project_name: f.project_name || null,
        due_date: f.due_date || null, delivery_location: f.delivery_location || null, notes: f.notes || null, vendor_ids: f.vendor_ids, items: [] });
      toast.success(`RFQ ${r.data.rfq_no} created`);
      onOpenChange(false); onSaved(r.data.id);
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="rfq-form-dialog">
        <DialogHeader><DialogTitle>New RFQ</DialogTitle><DialogDescription>Create an RFQ, optionally copy items from an approved BOQ, and invite vendors.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Title" required className="md:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="rfq-title" /></Field>
          <Field label="Source BOQ (optional)">
            <Select value={f.boq_id || undefined} onValueChange={pickBoq}>
              <SelectTrigger data-testid="rfq-boq-select"><SelectValue placeholder="Select approved BOQ to copy items" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {boqs.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.boq_no} — {b.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Project name"><Input value={f.project_name} onChange={(e) => setF({ ...f, project_name: e.target.value })} data-testid="rfq-project" /></Field>
          <Field label="Quotes due by"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} data-testid="rfq-due" /></Field>
          <Field label="Delivery location"><Input value={f.delivery_location} onChange={(e) => setF({ ...f, delivery_location: e.target.value })} data-testid="rfq-location" /></Field>
          <Field label="Notes" className="md:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="rfq-notes" /></Field>
          <div className="md:col-span-2">
            <div className="text-xs font-medium text-slate-700 mb-2">Invite vendors ({f.vendor_ids.length} selected)</div>
            <div className="max-h-56 overflow-auto border rounded p-2 flex flex-wrap gap-2">
              {vendors.map((v) => (
                <button key={v.id} type="button" onClick={() => toggle(v.id)} data-testid={`rfq-vendor-${v.id}`}
                  className={`text-xs px-3 py-1.5 rounded-full border transition ${f.vendor_ids.includes(v.id) ? "bg-primary text-white border-primary" : "bg-white border-slate-200 text-slate-700 hover:border-primary"}`}>
                  {v.name}
                </button>
              ))}
              {vendors.length === 0 && <div className="text-sm text-muted-foreground">No active vendors. Add vendors first.</div>}
            </div>
          </div>
          <DialogFooter className="md:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="rfq-save">{busy ? "Creating…" : "Create RFQ"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CaptureQuoteDialog({ rfq, open, onOpenChange, onSaved }) {
  const [f, setF] = useState({ vendor_id: "", quote_ref: "", quote_date: "", validity_days: 30, payment_terms: "30 days net", delivery_days: 21,
    freight_amount: 0, gst_percent: 18, discount_percent: 0, remarks: "", items: [] });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open && rfq) {
      setF((p) => ({ ...p, vendor_id: "", items: rfq.items.map((it) => ({ rfq_item_id: it.id, description: it.description, make: it.make, model: it.model,
        quantity: it.quantity, unit: it.unit, unit_price: 0, lead_time_days: 21, remarks: "" })) }));
    }
  }, [open, rfq]);
  const setItem = (i, k, v) => setF((p) => ({ ...p, items: p.items.map((it, j) => j === i ? { ...it, [k]: v } : it) }));
  const totals = (() => {
    const sub = f.items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unit_price || 0), 0);
    const disc = sub * Number(f.discount_percent || 0) / 100;
    const net = sub - disc + Number(f.freight_amount || 0);
    const tax = net * Number(f.gst_percent || 0) / 100;
    return { sub, disc, net, tax, gt: net + tax };
  })();
  const save = async (e) => {
    e.preventDefault();
    if (!f.vendor_id) { toast.error("Select the vendor"); return; }
    setBusy(true);
    try {
      const r = await api.post(`/rfqs/${rfq.id}/quotes`, { ...f, vendor_id: Number(f.vendor_id),
        quote_date: f.quote_date || null,
        items: f.items.map((it) => ({ ...it, quantity: Number(it.quantity), unit_price: Number(it.unit_price), lead_time_days: it.lead_time_days ? Number(it.lead_time_days) : null })) });
      toast.success(`Quote captured — ${fmtINR(r.data.grand_total)}`);
      onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  const invitedVendors = (rfq?.vendors || []).map((v) => ({ id: v.vendor_id, name: v.name }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[95vh] overflow-y-auto" data-testid="rfq-capture-dialog">
        <DialogHeader><DialogTitle>Capture vendor quote</DialogTitle><DialogDescription>Enter the vendor’s rates against each RFQ line.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Field label="Vendor" required>
              <Select value={f.vendor_id || undefined} onValueChange={(v) => setF({ ...f, vendor_id: v })}>
                <SelectTrigger data-testid="cap-vendor"><SelectValue placeholder="Pick vendor" /></SelectTrigger>
                <SelectContent>{invitedVendors.map((v) => <SelectItem key={v.id} value={String(v.id)}>{v.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Vendor quote ref"><Input value={f.quote_ref} onChange={(e) => setF({ ...f, quote_ref: e.target.value })} data-testid="cap-ref" /></Field>
            <Field label="Quote date"><Input type="date" value={f.quote_date} onChange={(e) => setF({ ...f, quote_date: e.target.value })} data-testid="cap-date" /></Field>
            <Field label="Validity (days)"><Input type="number" min="1" value={f.validity_days} onChange={(e) => setF({ ...f, validity_days: Number(e.target.value) })} data-testid="cap-validity" /></Field>
            <Field label="Payment terms" className="md:col-span-2"><Input value={f.payment_terms} onChange={(e) => setF({ ...f, payment_terms: e.target.value })} data-testid="cap-payterms" /></Field>
            <Field label="Delivery (days)"><Input type="number" value={f.delivery_days} onChange={(e) => setF({ ...f, delivery_days: Number(e.target.value) })} data-testid="cap-delivery" /></Field>
            <Field label="Discount %"><Input type="number" min="0" max="100" value={f.discount_percent} onChange={(e) => setF({ ...f, discount_percent: Number(e.target.value) })} data-testid="cap-discount" /></Field>
            <Field label="Freight"><Input type="number" min="0" value={f.freight_amount} onChange={(e) => setF({ ...f, freight_amount: Number(e.target.value) })} data-testid="cap-freight" /></Field>
            <Field label="GST %"><Input type="number" min="0" value={f.gst_percent} onChange={(e) => setF({ ...f, gst_percent: Number(e.target.value) })} data-testid="cap-gst" /></Field>
            <Field label="Remarks" className="md:col-span-2"><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} data-testid="cap-remarks" /></Field>
          </div>
          <div>
            <div className="text-sm font-semibold mb-2">Line items</div>
            {f.items.length === 0 ? <div className="text-sm text-muted-foreground py-3">No items</div> : (
              <Table>
                <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>Make/Model</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Unit price</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Lead time</TableHead></TableRow></TableHeader>
                <TableBody>
                  {f.items.map((it, i) => (
                    <TableRow key={i} data-testid={`cap-line-${i}`}>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell className="text-sm">{it.description}</TableCell>
                      <TableCell className="text-xs">{it.make || "—"}{it.model ? ` / ${it.model}` : ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{it.quantity} {it.unit}</TableCell>
                      <TableCell className="text-right"><Input type="number" min="0" value={it.unit_price} onChange={(e) => setItem(i, "unit_price", Number(e.target.value))} className="w-28 h-8 text-right" data-testid={`cap-rate-${i}`} /></TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{fmtINR(Number(it.quantity) * Number(it.unit_price))}</TableCell>
                      <TableCell className="text-right"><Input type="number" min="0" value={it.lead_time_days || ""} onChange={(e) => setItem(i, "lead_time_days", e.target.value ? Number(e.target.value) : null)} className="w-20 h-8 text-right" data-testid={`cap-lead-${i}`} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
          <div className="flex justify-end gap-6 border-t pt-3 text-sm">
            <div className="text-right"><div className="text-xs text-muted-foreground">Subtotal</div><div className="tabular-nums">{fmtINR(totals.sub)}</div></div>
            <div className="text-right"><div className="text-xs text-muted-foreground">Net</div><div className="tabular-nums">{fmtINR(totals.net)}</div></div>
            <div className="text-right"><div className="text-xs text-muted-foreground">Grand total</div><div className="tabular-nums font-bold text-emerald-700 text-lg">{fmtINR(totals.gt)}</div></div>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={busy} data-testid="cap-save">{busy ? "Saving…" : "Save quote"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RFQDetail({ id, onBack, onChanged }) {
  const { can } = useAuth();
  const [d, setD] = useState(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const load = useCallback(async () => { try { const r = await api.get(`/rfqs/${id}`); setD(r.data); } catch (e) { toast.error(errText(e)); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Loading />;
  const vendorMap = Object.fromEntries((d.vendors || []).map((v) => [v.vendor_id, v.name]));
  const quotesByVid = Object.fromEntries((d.quotes || []).map((q) => [q.vendor_id, q]));
  const compareLines = d.comparison?.lines || [];
  const totals = d.comparison?.vendor_totals || [];
  const award = async (quote_id) => { try { await api.post(`/rfqs/${id}/award`, { quote_id, remarks: "Awarded" }); toast.success("RFQ awarded"); await load(); onChanged?.(); } catch (e) { toast.error(errText(e)); } };
  const awardAndPo = async (quote_id) => { try { const r = await api.post(`/rfqs/${id}/award-and-po`, { quote_id, remarks: "Awarded and converted to PO" }); toast.success(`Awarded → PO ${r.data.po_no} created with ${r.data.items} line(s)`); await load(); onChanged?.(); } catch (e) { toast.error(errText(e)); } };
  const gen = async () => { try { const r = await api.post(`/rfqs/${id}/generate-po`); toast.success(`Purchase Order ${r.data.po_no} created as DRAFT`); await load(); onChanged?.(); } catch (e) { toast.error(errText(e)); } };
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} data-testid="rfq-back">← Back to list</Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><div className="text-xs font-semibold uppercase tracking-wide text-primary">{d.rfq_no}</div><div className="text-lg font-semibold">{d.title}</div>
          <div className="text-xs text-muted-foreground">{d.project_name || "—"} · due {fmtDate(d.due_date)}</div></div>
        <div className="flex items-center gap-2">
          <StatusBadge status={d.status} />
          {d.can?.capture_quote && <Button size="sm" variant="outline" onClick={() => setCaptureOpen(true)} data-testid="rfq-capture-btn"><Plus className="h-3 w-3 mr-1" />Capture quote</Button>}
          {d.quotes?.length > 0 && d.can?.export && <Button size="sm" variant="outline" onClick={() => downloadFile(`/rfqs/${id}/comparison-pdf`, null, `${d.rfq_no.replace(/\//g, "_")}_comparison.pdf`)} data-testid="rfq-compare-pdf"><Download className="h-3 w-3 mr-1" />Committee PDF</Button>}
          {d.status === "AWARDED" && !d.awarded_vendor && <span className="text-xs text-muted-foreground">Awarded</span>}
          {d.status === "AWARDED" && can("purchase_orders.create") && <Button size="sm" onClick={gen} data-testid="rfq-gen-po"><FileText className="h-3 w-3 mr-1" />Generate PO</Button>}
        </div>
      </div>
      {d.awarded_vendor && (
        <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-3 flex items-center gap-2 text-sm" data-testid="rfq-awarded">
          <Trophy className="h-4 w-4 text-emerald-700" />
          <span className="font-semibold text-emerald-800">{d.awarded_vendor.name}</span><span className="text-emerald-700">awarded</span>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border rounded-lg bg-slate-50/50 p-3">
        <KV label="Invited vendors" value={d.vendor_count} />
        <KV label="Items" value={d.item_count} />
        <KV label="Quotes received" value={(d.quotes || []).length} />
        <KV label="Best total" value={d.comparison?.best_total ? fmtINR(d.comparison.best_total) : "—"} testId="rfq-best-total" />
      </div>

      {compareLines.length > 0 && d.vendor_count > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Side-by-side comparison</div>
          <div className="border rounded-lg bg-white overflow-x-auto" data-testid="rfq-compare">
            <Table>
              <TableHeader><TableRow>
                <TableHead className="w-10">#</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead>
                {d.vendors.map((v) => <TableHead key={v.vendor_id} className="text-right min-w-32">{v.name}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>
                {compareLines.map((line) => (
                  <TableRow key={line.rfq_item_id} data-testid={`compare-line-${line.line_no}`}>
                    <TableCell>{line.line_no}</TableCell>
                    <TableCell className="text-sm">{line.description}</TableCell>
                    <TableCell className="text-right tabular-nums">{line.quantity} {line.unit}</TableCell>
                    {d.vendors.map((v) => {
                      const off = line.offers[v.vendor_id];
                      const isBest = off && line.best_price !== null && Number(off.unit_price) === Number(line.best_price);
                      return <TableCell key={v.vendor_id} className="text-right">
                        {off ? (
                          <div className={`tabular-nums ${isBest ? "font-bold text-emerald-700" : ""}`}>
                            {fmtINR(off.unit_price)}
                            {isBest && <Check className="h-3 w-3 inline ml-1" />}
                            <div className="text-[10px] text-muted-foreground">{off.lead_time_days ? `${off.lead_time_days}d` : ""}</div>
                          </div>
                        ) : <span className="text-muted-foreground text-xs">—</span>}
                      </TableCell>;
                    })}
                  </TableRow>
                ))}
                <TableRow className="bg-slate-50 font-semibold">
                  <TableCell colSpan={3} className="text-right">Grand total</TableCell>
                  {d.vendors.map((v) => {
                    const t = totals.find((x) => x.vendor_id === v.vendor_id);
                    const isBest = t && d.comparison.best_total !== null && Number(t.grand_total) === Number(d.comparison.best_total);
                    return <TableCell key={v.vendor_id} className="text-right">
                      {t ? (
                        <div className={`tabular-nums ${isBest ? "text-emerald-700" : ""}`}>
                          {fmtINR(t.grand_total)}
                          {d.can?.award && !t.is_awarded && (
                            <>
                              <Button size="sm" variant={isBest ? "default" : "outline"} className="ml-2 h-6 text-[11px]" onClick={() => award(t.quote_id)} data-testid={`rfq-award-${v.vendor_id}`}><Award className="h-3 w-3 mr-1" />Award</Button>
                              <Button size="sm" variant="secondary" className="ml-1 h-6 text-[11px] bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => awardAndPo(t.quote_id)} data-testid={`rfq-award-and-po-${v.vendor_id}`} title="Award this quote and immediately create a Purchase Order"><ShoppingCart className="h-3 w-3 mr-1" />Award + create PO</Button>
                            </>
                          )}
                          {t.is_awarded && <span className="ml-2 text-[11px] text-emerald-700 font-bold">AWARDED</span>}
                        </div>
                      ) : <span className="text-muted-foreground text-xs">—</span>}
                    </TableCell>;
                  })}
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <CaptureQuoteDialog rfq={d} open={captureOpen} onOpenChange={setCaptureOpen} onSaved={load} />
    </div>
  );
}

export default function RFQs() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const load = useCallback(async () => {
    setRows(null);
    try { const r = await api.get("/rfqs", { params: { q: q || undefined, status: status === "all" ? undefined : status } }); setRows(r.data.items); setPipeline(r.data.pipeline); }
    catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const openId = params.get("open"); if (openId) setSelectedId(Number(openId)); }, [params]);

  const onSubmit = async (rid) => { try { await api.post(`/rfqs/${rid}/submit`); toast.success("RFQ marked as SENT"); load(); } catch (e) { toast.error(errText(e)); } };

  return (
    <div>
      <PageHeader eyebrow="Purchase" title="RFQs & Vendor Quotes" subtitle="Raise RFQs from an approved BOQ, capture vendor quotes, compare and award.">
        <Button variant="outline" onClick={load} data-testid="rfq-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("rfqs.create") && <Button onClick={() => setFormOpen(true)} data-testid="rfq-new"><Plus className="h-4 w-4 mr-1.5" />New RFQ</Button>}
      </PageHeader>
      {selectedId ? <RFQDetail id={selectedId} onBack={() => setSelectedId(null)} onChanged={load} /> : (
        <>
          <div className="flex flex-col md:flex-row gap-3 mb-4">
            <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search RFQ no, title, project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="rfq-search" /></div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="md:w-56" data-testid="rfq-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? <EmptyState icon={ClipboardList} title="No RFQs yet" text="Create an RFQ from an approved BOQ to invite vendors." /> : (
            <div className="border rounded-lg bg-white" data-testid="rfqs-table">
              <Table>
                <TableHeader><TableRow><TableHead>RFQ no</TableHead><TableHead>Title</TableHead><TableHead>Project</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Vendors</TableHead><TableHead>Status</TableHead><TableHead>Due</TableHead><TableHead></TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)} data-testid={`rfq-row-${r.id}`}>
                      <TableCell className="font-mono text-[12px]">{r.rfq_no}</TableCell>
                      <TableCell className="font-medium">{r.title}</TableCell>
                      <TableCell className="text-xs">{r.project_name || "—"}</TableCell>
                      <TableCell className="text-right">{r.item_count}</TableCell>
                      <TableCell className="text-right">{r.vendor_count}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{fmtDate(r.due_date)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        {r.status === "DRAFT" && can("rfqs.submit") && <Button size="sm" variant="outline" onClick={() => onSubmit(r.id)} data-testid={`rfq-submit-${r.id}`}><Send className="h-3 w-3 mr-1" />Mark sent</Button>}
                        <DeleteBinButton entityType="rfq" entityId={r.id} label={r.rfq_no} onDeleted={load} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
      <NewRFQDialog open={formOpen} onOpenChange={setFormOpen} onSaved={(nid) => { load(); setSelectedId(nid); }} />
    </div>
  );
}
