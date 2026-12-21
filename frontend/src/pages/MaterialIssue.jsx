import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, CheckCircle2, History, Link2, PackageCheck, Printer, RefreshCw, Search, ShieldAlert, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loading, PageHeader, StatusBadge } from "@/components/erp/common";
import { api, errText } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const fmt = (n) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: 3 }));

function LinkItemDialog({ row, onClose, onLinked, orderId, itemId }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!row) return;
    setQ(row.item_code || "");
  }, [row]);
  useEffect(() => {
    if (!row) return;
    const t = setTimeout(() => {
      api.get("/inventory/items", { params: { q: q || undefined } })
        .then((r) => setItems((r.data || []).filter((i) => i.is_active !== false).slice(0, 30)))
        .catch(() => setItems([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, row]);
  const pick = async (inv) => {
    setBusy(true);
    try {
      await api.post(`/work-orders/order/${orderId}/lines/${itemId}/issue-sheet/link-item`,
        { reservation_id: row.reservation_id, inventory_item_id: inv.id });
      toast.success(`${row.item_code || row.description} linked to ${inv.item_code}`);
      onLinked();
    } catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="mi-link-dialog">
        <DialogHeader>
          <DialogTitle>Link to an inventory item</DialogTitle>
          <DialogDescription>BOQ line <span className="font-mono">{row?.item_code}</span> - {row?.description}. Pick the store item it should be issued from.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search item code, name or make" data-testid="mi-link-search" />
        </div>
        <div className="max-h-72 overflow-auto border rounded-md divide-y">
          {items.length === 0 && <div className="p-4 text-sm text-muted-foreground">No matching inventory items. Add the item in Inventory first.</div>}
          {items.map((i) => (
            <button type="button" key={i.id} disabled={busy} onClick={() => pick(i)}
              className="w-full text-left px-3 py-2 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none flex items-center justify-between gap-3 disabled:opacity-60"
              data-testid={`mi-link-opt-${i.id}`}>
              <span><span className="font-mono text-xs">{i.item_code}</span> <span className="text-sm">{i.name}</span>{i.make && <span className="text-xs text-muted-foreground"> · {i.make}</span>}</span>
              <span className="text-xs tabular text-muted-foreground whitespace-nowrap">{fmt(i.current_stock)} {i.unit} in stock</span>
            </button>
          ))}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDialog({ slipId, onClose, onDone }) {
  const [slip, setSlip] = useState(null);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState("SPARE");
  const [remarks, setRemarks] = useState("");
  const [reasons, setReasons] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!slipId) return;
    setSlip(null); setQty({}); setRemarks(""); setReason("SPARE");
    api.get(`/work-orders/issue-slips/${slipId}`).then((r) => setSlip(r.data)).catch((e) => { toast.error(errText(e)); onClose(); });
  }, [slipId, onClose]);
  useEffect(() => {
    if (reasons.length) return;
    api.get("/work-orders/return-reasons").then((r) => setReasons(r.data.items || [])).catch(() => {});
  }, [reasons.length]);
  const entered = Object.entries(qty).filter(([, v]) => Number(v) > 0);
  const save = async () => {
    if (entered.length === 0) { toast.error("Enter a return quantity on at least one line"); return; }
    if (reason === "OTHER" && !remarks.trim()) { toast.error("Please describe the reason when 'Other' is chosen"); return; }
    setBusy(true);
    try {
      const r = (await api.post(`/work-orders/issue-slips/${slipId}/return`, {
        items: entered.map(([lid, v]) => ({ line_id: Number(lid), qty: Number(v) })),
        reason, remarks: remarks.trim() || null,
      })).data;
      toast.success(`Return note ${r.return_no} created for ${r.returned.length} item(s)`, {
        action: { label: "Print note", onClick: () => window.open(`/print/return-note/${r.return_id}`, "_blank") },
      });
      onDone(r);
    } catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={!!slipId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl" data-testid="mi-return-dialog">
        <DialogHeader>
          <DialogTitle>Return unused material to store</DialogTitle>
          <DialogDescription>Against slip <span className="font-mono">{slip?.slip_no}</span>. Stock goes back up and the BOQ issued quantity comes down by the same amount. A printable Return Note is created for sign-off.</DialogDescription>
        </DialogHeader>
        {!slip ? <Loading text="Loading slip…" /> : (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Issued</TableHead><TableHead className="text-right">Already returned</TableHead><TableHead className="text-right">Can return</TableHead><TableHead className="text-right w-32">Return qty</TableHead></TableRow></TableHeader>
              <TableBody>
                {slip.lines.map((l) => {
                  const v = qty[l.id] ?? "";
                  const over = Number(v) > l.net_qty + 1e-6;
                  return (
                    <TableRow key={l.id} data-testid={`mi-return-row-${l.id}`}>
                      <TableCell><span className="font-mono text-xs">{l.item_code}</span> <span className="text-sm">{l.description}</span></TableCell>
                      <TableCell className="text-right tabular">{fmt(l.qty)} {l.unit}</TableCell>
                      <TableCell className="text-right tabular">{fmt(l.returned_qty)}</TableCell>
                      <TableCell className="text-right tabular font-semibold">{fmt(l.net_qty)}</TableCell>
                      <TableCell className="text-right">
                        <Input type="number" min="0" step="any" value={v} disabled={l.net_qty <= 0 || busy}
                          onChange={(e) => setQty((p) => ({ ...p, [l.id]: e.target.value }))} aria-invalid={over}
                          className={cn("h-9 text-right tabular", over && "border-amber-500")} data-testid={`mi-return-qty-${l.id}`} />
                        {over && <div className="text-[11px] text-amber-700">max {fmt(l.net_qty)}</div>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="grid sm:grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Return reason</label>
                <Select value={reason} onValueChange={setReason}>
                  <SelectTrigger data-testid="mi-return-reason"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {reasons.map((r) => <SelectItem key={r.code} value={r.code} data-testid={`mi-return-reason-${r.code}`}>{r.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-muted-foreground mb-1 block">Remarks {reason === "OTHER" && <span className="text-amber-700">(required)</span>}</label>
                <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={500}
                  placeholder="e.g. Extra cable not used on Panel-2" data-testid="mi-return-remarks" />
              </div>
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !slip || entered.length === 0} data-testid="mi-return-confirm"><Undo2 className="h-4 w-4 mr-1.5" />{busy ? "Saving…" : "Return to store"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function MaterialIssue() {
  const { orderId, itemId } = useParams();
  const [d, setD] = useState(null);
  const [qty, setQty] = useState({});
  const [remarks, setRemarks] = useState("");
  const [override, setOverride] = useState("");
  const [busy, setBusy] = useState(false);
  const [linkRow, setLinkRow] = useState(null);
  const [lastSlip, setLastSlip] = useState(null);
  const [returnSlip, setReturnSlip] = useState(null);
  const closeReturn = useCallback(() => setReturnSlip(null), []);

  const load = useCallback(async () => {
    try { setD((await api.get(`/work-orders/order/${orderId}/lines/${itemId}/issue-sheet`)).data); }
    catch (e) { toast.error(errText(e)); setD(false); }
  }, [orderId, itemId]);
  useEffect(() => { load(); }, [load]);

  const entered = useMemo(() => Object.entries(qty).filter(([, v]) => Number(v) > 0), [qty]);
  const overBoq = useMemo(() => {
    if (!d) return [];
    return entered.filter(([rid, v]) => {
      const r = d.rows.find((x) => String(x.reservation_id) === rid);
      return r && Number(v) > r.pending_qty + 1e-6;
    });
  }, [d, entered]);

  if (d === null) return <Loading text="Loading issue sheet…" />;
  if (d === false) return (
    <div className="p-6"><div className="border rounded-lg p-6 text-sm text-muted-foreground">Could not load the issue sheet. The work order may not be released yet. <Button variant="outline" size="sm" className="ml-2" onClick={load}>Retry</Button></div></div>
  );

  const quickLink = async (r) => {
    setBusy(true);
    try {
      await api.post(`/work-orders/order/${orderId}/lines/${itemId}/issue-sheet/link-item`,
        { reservation_id: r.reservation_id, inventory_item_id: r.suggested_item.id });
      toast.success(`${r.item_code} linked to store item ${r.suggested_item.item_code}`);
      await load();
    } catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };

  const fillAll = () => {
    const n = {};
    d.rows.forEach((r) => { const v = Math.min(r.pending_qty, r.issuable_now); if (r.inventory_item_id && v > 0) n[r.reservation_id] = String(v); });
    setQty(n);
    if (Object.keys(n).length === 0) toast.info("Nothing can be issued from stock right now.");
  };

  const submit = async () => {
    if (entered.length === 0) { toast.error("Enter an issue quantity on at least one line"); return; }
    if (overBoq.length > 0 && !override.trim()) { toast.error("Some lines are above the BOQ pending quantity - add an approval reason"); return; }
    setBusy(true);
    try {
      const r = (await api.post(`/work-orders/order/${orderId}/lines/${itemId}/issue`, {
        items: entered.map(([rid, v]) => ({ reservation_id: Number(rid), qty: Number(v) })),
        remarks: remarks.trim() || null,
        override_reason: overBoq.length > 0 ? override.trim() : null,
      })).data;
      toast.success(`Issue slip ${r.slip_no} posted - ${r.issued.length} item(s) issued to production`);
      setLastSlip(r); setQty({}); setRemarks(""); setOverride("");
      await load();
    } catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };

  const t = d.totals || { required: 0, issued: 0, issued_pct: 0, short_rows: 0, unlinked_rows: 0 };
  const line = d.line || {};
  return (
    <div data-testid="material-issue-page">
      <PageHeader eyebrow="Stores · Material issue to production"
        title={`${line.description || "Material Issue"}${line.panel_type ? ` (${line.panel_type})` : ""}`}
        subtitle={`${d.order_no || "Order"} · Line ${line.line_no || 1} · ${line.quantity ?? 1} ${line.unit || ""}${d.boq?.boq_no ? ` · BOQ ${d.boq.boq_no}` : ""}${d.job ? ` · Job ${d.job.job_no}` : ""}`}>
        <Button asChild variant="outline"><Link to={`/orders/${d.order_id}?tab=production`} data-testid="mi-back"><ArrowLeft className="h-4 w-4 mr-1.5" />Back to order</Link></Button>
        <Button variant="outline" onClick={load} data-testid="mi-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        {[["Required", fmt(t.required)], ["Issued", fmt(t.issued)], ["Issued %", `${t.issued_pct}%`], ["Short lines", t.short_rows], ["Not linked to stock", t.unlinked_rows]].map(([k, v]) => (
          <div key={k} className="border rounded-lg px-3 py-2 bg-card" data-testid={`mi-kpi-${k.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{k}</div>
            <div className="text-lg font-semibold tabular">{v}</div>
          </div>
        ))}
      </div>
      <Progress value={t.issued_pct} className="h-1.5 mb-4" />

      {(d.shared_with_lines?.length > 0) && (
        <div className="mb-3 text-xs text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2">
          This BOQ is also linked to line(s) {d.shared_with_lines.map((n) => `#${n}`).join(", ")} of this order, so quantities below cover all of them.
        </div>
      )}
      {lastSlip && (
        <div className="mb-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2 flex items-center gap-2" data-testid="mi-last-slip">
          <CheckCircle2 className="h-4 w-4" />Issue slip <span className="font-mono font-semibold">{lastSlip.slip_no}</span> posted: {lastSlip.issued.map((x) => `${x.item_code || x.description} ${x.qty} ${x.unit}`).join(", ")}.
          <Button asChild size="sm" variant="outline" className="ml-auto h-7"><Link to={`/print/issue-slip/${lastSlip.slip_id}`} data-testid="mi-last-slip-print"><Printer className="h-3.5 w-3.5 mr-1" />Print slip</Link></Button>
        </div>
      )}

      <div className="border rounded-lg bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item code</TableHead><TableHead>Description</TableHead><TableHead>Rack / Slot</TableHead>
              <TableHead className="text-right">Required</TableHead><TableHead className="text-right">Available stock</TableHead>
              <TableHead className="text-right">Previously issued</TableHead><TableHead className="text-right">Pending</TableHead>
              <TableHead className="text-right w-36">Issue qty</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.rows.map((r) => {
              const v = qty[r.reservation_id] ?? "";
              const over = Number(v) > r.pending_qty + 1e-6;
              const tooMuch = Number(v) > r.issuable_now + 1e-6;
              const done = r.pending_qty <= 0;
              return (
                <TableRow key={r.reservation_id} className={cn(done && "bg-emerald-50/40")} data-testid={`mi-row-${r.reservation_id}`}>
                  <TableCell className="font-mono text-xs">{r.item_code || "—"}</TableCell>
                  <TableCell>
                    <div className="text-sm">{r.description}</div>
                    <div className="text-[11px] text-muted-foreground">{r.make || ""}{r.inventory_name && r.inventory_name !== r.description ? ` · store item: ${r.inventory_name}` : ""}</div>
                    {!r.inventory_item_id && r.suggested_item && (
                      <Button type="button" size="sm" variant="outline" className="mt-1 h-7 text-[11px] mr-2" disabled={!d.can_issue || busy}
                        onClick={() => quickLink(r)} data-testid={`mi-quick-link-${r.reservation_id}`}>
                        <Link2 className="h-3 w-3 mr-1" />Link to {r.suggested_item.item_code} ({fmt(r.suggested_item.current_stock)} {r.suggested_item.unit} in stock)
                      </Button>
                    )}
                    {!r.inventory_item_id && (
                      <button type="button" onClick={() => setLinkRow(r)} disabled={!d.can_issue}
                        className="mt-1 text-[11px] text-amber-700 hover:text-amber-900 inline-flex items-center gap-1 disabled:opacity-50" data-testid={`mi-link-${r.reservation_id}`}>
                        <Link2 className="h-3 w-3" />Not linked to stock - pick inventory item
                      </button>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{r.rack || r.slot ? `${r.rack || "—"} / ${r.slot || "—"}` : "—"}</TableCell>
                  <TableCell className="text-right tabular">{fmt(r.required_qty)} <span className="text-[11px] text-muted-foreground">{r.unit}</span></TableCell>
                  <TableCell className={cn("text-right tabular", r.available_stock < r.pending_qty && "text-amber-700")}>{fmt(r.available_stock)}</TableCell>
                  <TableCell className="text-right tabular">{fmt(r.issued_qty)}</TableCell>
                  <TableCell className="text-right tabular font-semibold">
                    {done ? <span className="text-emerald-700">Done</span> : fmt(r.pending_qty)}
                    {r.shortage_qty > 0 && <div className="text-[11px] text-amber-700 font-normal">short {fmt(r.shortage_qty)}</div>}
                  </TableCell>
                  <TableCell className="text-right">
                    <Input type="number" min="0" step="any" inputMode="decimal" value={v}
                      onChange={(e) => setQty((p) => ({ ...p, [r.reservation_id]: e.target.value }))}
                      disabled={!d.can_issue || !r.inventory_item_id || busy || (r.issuable_now <= 0 && !d.can_override)}
                      aria-invalid={tooMuch || (over && !d.can_override)}
                      className={cn("h-9 text-right tabular", (tooMuch || over) && "border-amber-500 focus-visible:ring-amber-500")}
                      placeholder={r.inventory_item_id ? fmt(Math.min(r.pending_qty, r.issuable_now)) : "—"}
                      data-testid={`mi-qty-${r.reservation_id}`} />
                    {tooMuch && <div className="text-[11px] text-amber-700 mt-0.5">only {fmt(r.issuable_now)} free</div>}
                    {!tooMuch && over && <div className="text-[11px] text-amber-700 mt-0.5">above BOQ</div>}
                  </TableCell>
                </TableRow>
              );
            })}
            {d.rows.length === 0 && (
              <TableRow><TableCell colSpan={8} className="text-center text-sm text-muted-foreground py-8">This BOQ has no material lines. Check that the BOQ is approved.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {d.can_issue ? (
        <div className="mt-4 grid md:grid-cols-[1fr_auto] gap-3 items-end">
          <div className="space-y-2">
            <div>
              <div className="text-xs font-semibold text-muted-foreground mb-1">Remarks (optional)</div>
              <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={500} placeholder="e.g. Handed to Production supervisor" data-testid="mi-remarks" />
            </div>
            {overBoq.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5" data-testid="mi-override-box">
                <div className="text-xs font-semibold text-amber-900 flex items-center gap-1 mb-1"><ShieldAlert className="h-3.5 w-3.5" />{overBoq.length} line(s) above the BOQ pending quantity</div>
                {d.can_override ? (
                  <Textarea rows={2} value={override} onChange={(e) => setOverride(e.target.value)} maxLength={500} placeholder="Approval reason (required)" data-testid="mi-override-reason" />
                ) : (
                  <div className="text-xs text-amber-900">Only Management or Admin can approve an issue beyond the BOQ. Reduce the quantity or ask them to post it.</div>
                )}
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={fillAll} disabled={busy} data-testid="mi-fill-all">Fill all from stock</Button>
            <Button onClick={submit} disabled={busy || entered.length === 0 || (overBoq.length > 0 && !d.can_override)} data-testid="mi-submit">
              <PackageCheck className="h-4 w-4 mr-1.5" />{busy ? "Issuing…" : `Issue to production${entered.length ? ` (${entered.length})` : ""}`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 text-sm text-muted-foreground flex items-center gap-2"><AlertTriangle className="h-4 w-4" />You can view this sheet; only Store users can issue material.</div>
      )}

      <div className="mt-8" data-testid="mi-slips">
        <div className="text-sm font-semibold flex items-center gap-2 mb-2"><Printer className="h-4 w-4" />Issue slips</div>
        {d.slips.length === 0 ? (
          <div className="text-sm text-muted-foreground border rounded-lg p-4">No issue slips yet for this panel.</div>
        ) : (
          <div className="border rounded-lg bg-card overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Slip no</TableHead><TableHead>Issued</TableHead><TableHead>By</TableHead><TableHead className="text-right">Lines</TableHead><TableHead className="text-right">Qty issued</TableHead><TableHead className="text-right">Returned</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.slips.map((sl) => (
                  <TableRow key={sl.id} data-testid={`mi-slip-${sl.id}`}>
                    <TableCell className="font-mono text-xs">{sl.slip_no}</TableCell>
                    <TableCell className="text-xs">{fmtDateTime(sl.issued_at)}</TableCell>
                    <TableCell className="text-xs">{sl.issued_by_name || "—"}</TableCell>
                    <TableCell className="text-right tabular">{sl.line_count}</TableCell>
                    <TableCell className="text-right tabular">{fmt(sl.qty)}</TableCell>
                    <TableCell className="text-right tabular">{fmt(sl.returned_qty)}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button asChild size="sm" variant="outline" className="h-8"><Link to={`/print/issue-slip/${sl.id}`} data-testid={`mi-slip-print-${sl.id}`}><Printer className="h-3.5 w-3.5 mr-1" />Print</Link></Button>
                      {d.can_issue && sl.returned_qty < sl.qty && (
                        <Button size="sm" variant="outline" className="h-8 ml-1.5" onClick={() => setReturnSlip(sl.id)} data-testid={`mi-slip-return-${sl.id}`}><Undo2 className="h-3.5 w-3.5 mr-1" />Return</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {d.return_slips && d.return_slips.length > 0 && (
        <div className="mt-6" data-testid="mi-return-slips">
          <div className="text-sm font-semibold flex items-center gap-2 mb-2"><Undo2 className="h-4 w-4" />Return notes</div>
          <div className="border rounded-lg bg-card overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Return no</TableHead><TableHead>Against slip</TableHead><TableHead>Returned</TableHead><TableHead>By</TableHead><TableHead>Reason</TableHead><TableHead className="text-right">Lines</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.return_slips.map((rs) => (
                  <TableRow key={rs.id} data-testid={`mi-return-${rs.id}`}>
                    <TableCell className="font-mono text-xs">{rs.return_no}</TableCell>
                    <TableCell className="font-mono text-xs">{rs.issue_slip_no}</TableCell>
                    <TableCell className="text-xs">{fmtDateTime(rs.returned_at)}</TableCell>
                    <TableCell className="text-xs">{rs.returned_by_name || "—"}</TableCell>
                    <TableCell className="text-xs">{rs.reason_label}{rs.remarks ? <span className="block text-muted-foreground">{rs.remarks}</span> : null}</TableCell>
                    <TableCell className="text-right tabular">{rs.line_count}</TableCell>
                    <TableCell className="text-right tabular">{fmt(rs.qty)}</TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" variant="outline" className="h-8"><Link to={`/print/return-note/${rs.id}`} data-testid={`mi-return-print-${rs.id}`}><Printer className="h-3.5 w-3.5 mr-1" />Print note</Link></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <div className="mt-8">
        <div className="text-sm font-semibold flex items-center gap-2 mb-2"><History className="h-4 w-4" />Issue history{d.job ? ` - job ${d.job.job_no}` : ""}</div>
        {d.history.length === 0 ? (
          <div className="text-sm text-muted-foreground border rounded-lg p-4">No material issued yet for this panel.</div>
        ) : (
          <div className="border rounded-lg bg-card overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Movement</TableHead><TableHead>Type</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Slip / remarks</TableHead><TableHead>By</TableHead><TableHead>When</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.history.map((h) => (
                  <TableRow key={h.movement_no} data-testid={`mi-hist-${h.movement_no}`}>
                    <TableCell className="font-mono text-xs">{h.movement_no}</TableCell>
                    <TableCell className="text-xs">{h.type === "ISSUE_RETURN" ? <span className="text-sky-700 font-semibold">Returned</span> : "Issued"}</TableCell>
                    <TableCell className="text-sm"><span className="font-mono text-xs">{h.item_code}</span> {h.description}</TableCell>
                    <TableCell className="text-right tabular">{fmt(h.quantity)} {h.unit}</TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-md truncate" title={h.remarks}>{h.remarks}</TableCell>
                    <TableCell className="text-xs">{h.moved_by_name || "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{fmtDateTime(h.moved_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <ReturnDialog slipId={returnSlip} onClose={closeReturn} onDone={() => { setReturnSlip(null); load(); }} />
      <LinkItemDialog row={linkRow} orderId={orderId} itemId={itemId} onClose={() => setLinkRow(null)} onLinked={() => { setLinkRow(null); load(); }} />
    </div>
  );
}
