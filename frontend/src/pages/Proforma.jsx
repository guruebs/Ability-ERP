import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Printer, Receipt, Ban, FileText, Search, ArrowRightLeft, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { fmtDate, fmtINR, todayISO } from "@/lib/format";
import { cn } from "@/lib/utils";

async function openPdf(id) {
  try {
    const r = await api.get(`/proforma/${id}/pdf`, { responseType: "blob" });
    const url = URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { toast.error("Could not open the PI"); }
}

const plusDays = (iso, n) => { const d = new Date(iso); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

function NewPIDialog({ open, onOpenChange, initial, onSaved }) {
  const [stype, setStype] = useState(initial?.source_type || "ORDER");
  const [sources, setSources] = useState([]);
  const [sid, setSid] = useState(initial?.source_id ? String(initial.source_id) : "");
  const [pv, setPv] = useState(null);
  const [lines, setLines] = useState([]);
  const [f, setF] = useState({ amount_mode: "FULL", advance_percent: 30, gst_percent: "", pi_date: todayISO(), valid_until: plusDays(todayISO(), 15), payment_terms: "", notes: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get("/proforma/sources", { params: { source_type: stype } }).then((r) => setSources(r.data)).catch(() => setSources([]));
  }, [open, stype]);
  useEffect(() => {
    if (!open || !sid) { setPv(null); setLines([]); return; }
    api.get("/proforma/preview", { params: { source_type: stype, source_id: sid } }).then((r) => {
      setPv(r.data);
      setLines(r.data.lines.map((l) => ({ ...l })));
      setF((x) => ({ ...x, gst_percent: String(r.data.gst_percent), payment_terms: r.data.source.payment_terms || "" }));
    }).catch((e) => { toast.error(errText(e)); setPv(null); });
  }, [open, stype, sid]);

  const gst = Number(f.gst_percent || 0);
  const subtotal = lines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_price || 0), 0);
  const grand = subtotal * (1 + gst / 100);
  const payable = f.amount_mode === "FULL" ? grand : grand * Number(f.advance_percent || 0) / 100;
  const setLine = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  const save = async () => {
    if (!sid) { toast.error("Pick the order or quotation"); return; }
    setBusy(true);
    try {
      const r = await api.post("/proforma", {
        source_type: stype, source_id: Number(sid), pi_date: f.pi_date, valid_until: f.valid_until,
        amount_mode: f.amount_mode, advance_percent: f.amount_mode === "ADVANCE" ? Number(f.advance_percent) : null,
        gst_percent: Number(f.gst_percent), payment_terms: f.payment_terms || null, notes: f.notes || null,
        items: lines.map((l) => ({ description: l.description, hsn_code: l.hsn_code || null, quantity: Number(l.quantity), unit: l.unit || "Nos", unit_price: Number(l.unit_price) })),
      });
      toast.success(`${r.data.pi_no} generated · payable ${fmtINR(r.data.payable_amount)}`);
      onOpenChange(false); onSaved?.(r.data.id);
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="pi-form-dialog">
        <DialogHeader>
          <DialogTitle>Generate proforma invoice</DialogTitle>
          <DialogDescription>Lines are copied from the order or quotation. You can adjust them before generating.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Generate from" required>
            <Select value={stype} onValueChange={(v) => { setStype(v); setSid(""); }}>
              <SelectTrigger data-testid="pi-source-type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ORDER">Sales order</SelectItem><SelectItem value="QUOTATION">Quotation</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label={stype === "ORDER" ? "Sales order" : "Quotation (approved / sent / won)"} required className="md:col-span-2">
            <Select value={sid} onValueChange={setSid}>
              <SelectTrigger data-testid="pi-source"><SelectValue placeholder={sources.length ? "Select" : "None available"} /></SelectTrigger>
              <SelectContent>{sources.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.no} · {s.customer} · {s.title}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        </div>
        {pv && (
          <>
            <div className="rounded-md border bg-slate-50/60 p-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm" data-testid="pi-bill-to">
              <KV label="Bill to" value={pv.customer?.name} />
              <KV label="GSTIN" value={pv.customer?.gstin || "Unregistered"} mono />
              <KV label="State" value={pv.customer?.state || "-"} />
              <KV label="Tax" value={pv.totals.intra_state ? "CGST + SGST" : "IGST"} />
            </div>
            {pv.existing_pis.length > 0 && (
              <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900" data-testid="pi-existing-warning">
                <AlertTriangle className="h-4 w-4 shrink-0" />Already raised on this {stype === "ORDER" ? "order" : "quotation"}: {pv.existing_pis.map((e) => `${e.pi_no} (${e.mode.toLowerCase()}, ${fmtINR(e.payable)}, ${e.status.toLowerCase()})`).join("; ")}
              </div>
            )}
            <div className="border rounded-md overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Description</TableHead><TableHead className="w-28">HSN/SAC</TableHead><TableHead className="w-24">Qty</TableHead><TableHead className="w-20">Unit</TableHead><TableHead className="w-32">Rate</TableHead><TableHead className="text-right w-32">Amount</TableHead></TableRow></TableHeader>
                <TableBody>
                  {lines.map((l, i) => (
                    <TableRow key={i} data-testid={`pi-line-${i}`}>
                      <TableCell><Input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} data-testid={`pi-line-desc-${i}`} /></TableCell>
                      <TableCell><Input value={l.hsn_code || ""} onChange={(e) => setLine(i, { hsn_code: e.target.value })} /></TableCell>
                      <TableCell><Input type="number" step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} data-testid={`pi-line-qty-${i}`} /></TableCell>
                      <TableCell><Input value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></TableCell>
                      <TableCell><Input type="number" step="0.01" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} data-testid={`pi-line-rate-${i}`} /></TableCell>
                      <TableCell className="text-right tabular-nums">{fmtINR(Number(l.quantity || 0) * Number(l.unit_price || 0))}</TableCell>
                    </TableRow>
                  ))}
                  {lines.length === 0 && <TableRow><TableCell colSpan={6} className="text-sm text-muted-foreground">This {stype === "ORDER" ? "order" : "quotation"} has no lines. Add one below.</TableCell></TableRow>}
                </TableBody>
              </Table>
            </div>
            <Button size="sm" variant="outline" className="w-fit" onClick={() => setLines((ls) => [...ls, { description: "", hsn_code: "", quantity: 1, unit: "Nos", unit_price: 0 }])} data-testid="pi-add-line"><Plus className="h-4 w-4 mr-1" />Add line</Button>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <Field label="PI date"><Input type="date" value={f.pi_date} onChange={(e) => setF({ ...f, pi_date: e.target.value })} data-testid="pi-date" /></Field>
              <Field label="Valid until"><Input type="date" min={f.pi_date} value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} data-testid="pi-valid-until" /></Field>
              <Field label="GST %"><Input type="number" step="0.01" value={f.gst_percent} onChange={(e) => setF({ ...f, gst_percent: e.target.value })} data-testid="pi-gst" /></Field>
              <Field label="Customer pays">
                <Select value={f.amount_mode} onValueChange={(v) => setF({ ...f, amount_mode: v })}>
                  <SelectTrigger data-testid="pi-amount-mode"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="FULL">Full value</SelectItem><SelectItem value="ADVANCE">Advance %</SelectItem></SelectContent>
                </Select>
              </Field>
              {f.amount_mode === "ADVANCE" && <Field label="Advance %"><Input type="number" min="1" max="99" value={f.advance_percent} onChange={(e) => setF({ ...f, advance_percent: e.target.value })} data-testid="pi-advance-percent" /></Field>}
              <Field label="Payment terms" className="md:col-span-2"><Textarea rows={2} value={f.payment_terms} onChange={(e) => setF({ ...f, payment_terms: e.target.value })} data-testid="pi-terms" /></Field>
              <Field label="Notes" className={f.amount_mode === "ADVANCE" ? "" : "md:col-span-2"}><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="pi-notes" /></Field>
            </div>
            <div className="flex flex-wrap justify-end gap-6 rounded-md border bg-slate-50 px-4 py-3 text-sm" data-testid="pi-totals">
              <div>Taxable <span className="font-medium tabular-nums">{fmtINR(subtotal)}</span></div>
              <div>GST <span className="font-medium tabular-nums">{fmtINR(grand - subtotal)}</span></div>
              <div>Total <span className="font-medium tabular-nums">{fmtINR(grand)}</span></div>
              <div className="text-primary font-semibold">Payable <span className="tabular-nums" data-testid="pi-payable">{fmtINR(payable)}</span></div>
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !pv} data-testid="pi-generate"><FileText className="h-4 w-4 mr-1.5" />Generate PI</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConvertDialog({ pi, onOpenChange, onDone }) {
  const [f, setF] = useState({ invoice_date: todayISO(), record_payment: true, amount_received: "", mode: "NEFT", reference: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (pi) setF({ invoice_date: todayISO(), record_payment: true, amount_received: String(pi.payable_amount), mode: "NEFT", reference: "" }); }, [pi]);
  if (!pi) return null;
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/proforma/${pi.id}/convert`, { invoice_date: f.invoice_date, record_payment: f.record_payment,
        amount_received: f.record_payment ? Number(f.amount_received) : null, mode: f.mode, reference: f.reference || null });
      toast.success(`${r.data.invoice_type === "ADVANCE" ? "Advance" : "Tax"} invoice ${r.data.invoice_no} created${r.data.receipt_no ? ` · receipt ${r.data.receipt_no}` : ""}`);
      onOpenChange(false); onDone?.();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md" data-testid="pi-convert-dialog">
        <DialogHeader>
          <DialogTitle>Convert {pi.pi_no}</DialogTitle>
          <DialogDescription>{pi.amount_mode === "ADVANCE" ? `Creates an advance invoice for ${pi.advance_percent}% (${fmtINR(pi.payable_amount)}).` : "Creates a tax invoice for the full value. Advance invoices already raised on this order are deducted."}</DialogDescription>
        </DialogHeader>
        <Field label="Invoice date"><Input type="date" value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} data-testid="convert-date" /></Field>
        <div className="flex items-center gap-3 rounded-md border px-3 py-2">
          <Switch checked={f.record_payment} onCheckedChange={(v) => setF({ ...f, record_payment: v })} data-testid="convert-record-payment" />
          <div className="text-sm">Payment has been received</div>
        </div>
        {f.record_payment && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount received"><Input type="number" step="0.01" value={f.amount_received} onChange={(e) => setF({ ...f, amount_received: e.target.value })} data-testid="convert-amount" /></Field>
            <Field label="Mode">
              <Select value={f.mode} onValueChange={(v) => setF({ ...f, mode: v })}>
                <SelectTrigger data-testid="convert-mode"><SelectValue /></SelectTrigger>
                <SelectContent>{["NEFT", "RTGS", "UPI", "CHEQUE", "CASH"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="UTR / cheque no" className="col-span-2"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} data-testid="convert-reference" /></Field>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Back</Button>
          <Button onClick={go} disabled={busy} data-testid="convert-confirm"><ArrowRightLeft className="h-4 w-4 mr-1.5" />Convert to invoice</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PIDetail({ id, onClose, onChanged }) {
  const { can } = useAuth();
  const [p, setP] = useState(null);
  const [conv, setConv] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const load = useCallback(() => api.get(`/proforma/${id}`).then((r) => setP(r.data)).catch((e) => { toast.error(errText(e)); onClose(); }), [id, onClose]);
  useEffect(() => { load(); }, [load]);
  const cancel = async () => {
    try { await api.post(`/proforma/${id}/cancel`, { reason }); toast.success("PI cancelled"); setCancelling(false); load(); onChanged?.(); }
    catch (e) { toast.error(errText(e)); }
  };
  const bankMissing = p && !p.bank?.bank_account_no;
  return (
    <>
      <Dialog open onOpenChange={(v) => !v && onClose()}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="pi-detail-dialog">
          {!p ? <Loading /> : (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2"><Receipt className="h-5 w-5 text-primary" /><span className="font-mono" data-testid="pi-detail-no">{p.pi_no}</span><StatusBadge status={p.status} testId="pi-detail-status" />
                  <Badge variant="outline" className="text-[10px]">{p.amount_mode === "ADVANCE" ? `Advance ${p.advance_percent}%` : "Full value"}</Badge>
                  {p.is_expired && <Badge className="bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-50">Validity expired</Badge>}
                </DialogTitle>
                <DialogDescription>From {p.source_type === "ORDER" ? "sales order" : "quotation"} {p.source_no} · created by {p.created_by_name || "-"}</DialogDescription>
              </DialogHeader>
              {bankMissing && <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900" data-testid="pi-bank-missing">Bank details are not set yet. Add them in System Configuration → General so they print on the PI.</div>}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 rounded-md border bg-slate-50/60 p-4">
                <KV label="Bill to" value={p.bill_to_name} /><KV label="GSTIN" value={p.bill_to_gstin || "Unregistered"} mono />
                <KV label="PI date" value={fmtDate(p.pi_date)} /><KV label="Valid until" value={fmtDate(p.valid_until)} />
                <KV label="Total value" value={fmtINR(p.grand_total)} /><KV label="Payable" value={fmtINR(p.payable_amount)} testId="pi-detail-payable" />
                <KV label="Tax" value={p.igst > 0 ? `IGST ${fmtINR(p.igst)}` : `CGST ${fmtINR(p.cgst)} + SGST ${fmtINR(p.sgst)}`} />
                {p.converted_invoice_no ? <KV label="Converted to" value={p.converted_invoice_no} mono testId="pi-detail-invoice" /> : <KV label="Payment terms" value={p.payment_terms || "-"} />}
                {p.cancel_reason && <KV label="Cancelled" value={p.cancel_reason} />}
              </div>
              <div className="border rounded-md overflow-x-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>HSN</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                  <TableBody>{p.items.map((i) => (
                    <TableRow key={i.id}><TableCell>{i.line_no}</TableCell><TableCell>{i.description}</TableCell><TableCell>{i.hsn_code || "-"}</TableCell>
                      <TableCell className="text-right tabular-nums">{i.quantity} {i.unit}</TableCell><TableCell className="text-right tabular-nums">{fmtINR(i.unit_price)}</TableCell><TableCell className="text-right tabular-nums">{fmtINR(i.amount)}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              </div>
              {cancelling && (
                <div className="flex gap-2 items-end" data-testid="pi-cancel-form">
                  <Field label="Reason for cancelling" className="flex-1"><Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="pi-cancel-reason" /></Field>
                  <Button variant="destructive" onClick={cancel} data-testid="pi-cancel-confirm">Cancel PI</Button>
                </div>
              )}
              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex gap-2">
                  <DeleteBinButton entityType="proforma_invoice" entityId={p.id} label={p.pi_no} iconOnly={false} variant="outline" size="default" testIdPrefix="pi-delete" onDeleted={() => { onClose(); onChanged?.(); }} />
                  <Button variant="outline" onClick={() => openPdf(p.id)} data-testid="pi-print"><Printer className="h-4 w-4 mr-1.5" />Print PI</Button>
                </div>
                <div className="flex gap-2">
                  {p.status === "ISSUED" && can("proforma.edit") && !cancelling && <Button variant="outline" className="text-red-700" onClick={() => setCancelling(true)} data-testid="pi-cancel"><Ban className="h-4 w-4 mr-1.5" />Cancel</Button>}
                  {p.status === "ISSUED" && can("proforma.approve") && <Button onClick={() => setConv(p)} data-testid="pi-convert"><ArrowRightLeft className="h-4 w-4 mr-1.5" />Convert to {p.amount_mode === "ADVANCE" ? "advance" : "tax"} invoice</Button>}
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      {conv && <ConvertDialog pi={conv} onOpenChange={(v) => !v && setConv(null)} onDone={() => { load(); onChanged?.(); }} />}
    </>
  );
}

export default function Proforma() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [form, setForm] = useState(null);
  const [detail, setDetail] = useState(null);
  const load = useCallback(async () => {
    try { const r = await api.get("/proforma", { params: { q: q || undefined, status: status !== "ALL" ? status : undefined } }); setRows(r.data); }
    catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    const st = params.get("source"), sid = params.get("id");
    if (st && sid) { setForm({ source_type: st.toUpperCase(), source_id: Number(sid) }); params.delete("source"); params.delete("id"); setParams(params, { replace: true }); }
  }, [params, setParams]);
  const closeDetail = useCallback(() => setDetail(null), []);

  return (
    <div data-testid="proforma-page">
      <PageHeader eyebrow="Sales & Accounts" title="Proforma Invoices" subtitle="Request full or advance payment against a sales order or quotation, then convert to a tax invoice when the money arrives.">
        {can("proforma.create") && <Button onClick={() => setForm({})} data-testid="new-pi-btn"><Plus className="h-4 w-4 mr-1.5" />New PI</Button>}
      </PageHeader>
      <div className="flex flex-wrap gap-2 mb-3">
        <div className="relative"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input className="pl-8 w-64" placeholder="PI no, customer, order" value={q} onChange={(e) => setQ(e.target.value)} data-testid="pi-search" /></div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44" data-testid="pi-filter-status"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ALL">All statuses</SelectItem><SelectItem value="ISSUED">Issued</SelectItem><SelectItem value="CONVERTED">Converted</SelectItem><SelectItem value="CANCELLED">Cancelled</SelectItem></SelectContent>
        </Select>
      </div>
      {!rows ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={Receipt} title="No proforma invoices yet" text="Generate a PI from a sales order or an approved quotation to ask for advance or full payment." testId="pi-empty" />
      ) : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>PI #</TableHead><TableHead>Date</TableHead><TableHead>Customer</TableHead><TableHead>Against</TableHead><TableHead>Amount</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Payable</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{rows.map((r) => (
              <TableRow key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setDetail(r.id)} data-testid={`pi-row-${r.id}`}>
                <TableCell className="font-mono text-xs">{r.pi_no}</TableCell><TableCell>{fmtDate(r.pi_date)}</TableCell><TableCell>{r.bill_to_name}</TableCell>
                <TableCell className="text-xs"><span className="font-mono">{r.source_no}</span><div className="text-muted-foreground">{r.source_type === "ORDER" ? "Sales order" : "Quotation"}</div></TableCell>
                <TableCell className="text-sm">{r.amount_mode === "ADVANCE" ? `Advance ${r.advance_percent}%` : "Full"}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtINR(r.grand_total)}</TableCell>
                <TableCell className="text-right tabular-nums font-medium">{fmtINR(r.payable_amount)}</TableCell>
                <TableCell><StatusBadge status={r.status} />{r.converted_invoice_no && <div className="text-[10px] font-mono text-muted-foreground mt-0.5">{r.converted_invoice_no}</div>}{r.is_expired && <div className={cn("text-[10px] text-amber-700")}>validity expired</div>}</TableCell>
                <TableCell className="text-right"><Button size="sm" variant="ghost" data-testid={`pi-open-${r.id}`}>Open</Button></TableCell>
              </TableRow>))}</TableBody>
          </Table>
        </div>
      )}
      {form && <NewPIDialog open initial={form} onOpenChange={(v) => !v && setForm(null)} onSaved={(id) => { load(); setDetail(id); }} />}
      {detail && <PIDetail id={detail} onClose={closeDetail} onChanged={load} />}
    </div>
  );
}
