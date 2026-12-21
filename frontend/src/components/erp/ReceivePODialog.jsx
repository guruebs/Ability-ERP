import React, { useEffect, useMemo, useState } from "react";
import { PackageCheck, Hash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { Field, Loading } from "@/components/erp/common";
import { openGrnPdf } from "@/lib/grn";

/**
 * Purchase Order → Goods Receipt (GRN).
 *
 * Shows every line item of the PO with its ordered / received / remaining
 * quantities. User picks the lines + quantities to receive now; posting the
 * receipt creates StockMovement (GRN) rows and bumps the matching inventory
 * item stock. Partial GRNs are allowed; the PO flips to PARTIALLY_RECEIVED
 * until everything is received.
 */
export function ReceivePODialog({ po, open, onOpenChange, onReceived }) {
  const [detail, setDetail] = useState(null);
  const [selected, setSelected] = useState({});
  const [busy, setBusy] = useState(false);
  const [refNo, setRefNo] = useState("");
  const [rcptDate, setRcptDate] = useState("");
  const [remarks, setRemarks] = useState("");
  // Set of inventory item ids that are serial-tracked. Loaded alongside the PO
  // detail so we can prompt the receiver to enter one serial per unit.
  const [trackedIds, setTrackedIds] = useState(() => new Set());

  useEffect(() => {
    if (!open || !po?.id) return;
    setDetail(null);
    setSelected({});
    setRefNo(""); setRcptDate(new Date().toISOString().slice(0, 10)); setRemarks("");
    Promise.all([
      api.get(`/purchase-orders/${po.id}`),
      api.get(`/inventory/serials/config/tracked-items`).catch(() => ({ data: [] })),
    ]).then(([r, t]) => {
      setDetail(r.data);
      setTrackedIds(new Set((t.data || []).map(Number)));
      const next = {};
      (r.data.items || []).forEach((it) => {
        const rem = Number(it.remaining_quantity ?? (Number(it.quantity) - Number(it.received_quantity || 0)));
        next[it.id] = { checked: rem > 0, quantity: rem, serials: "" };
      });
      setSelected(next);
    }).catch((e) => toast.error(errText(e)));
  }, [open, po?.id]);

  const items = detail?.items || [];
  const selItems = items.filter((it) => selected[it.id]?.checked && Number(selected[it.id]?.quantity) > 0);
  const toggle = (id, patch) => setSelected((s) => ({ ...s, [id]: { ...s[id], ...patch } }));

  // Helper: is this PO line's inventory item serial-tracked?
  const isTrackedLine = (it) => {
    if (it.item_id && trackedIds.has(Number(it.item_id))) return true;
    // Fallback via code → id we don't have here; rely on item_id.
    return false;
  };
  const parseSerialsText = (s) => (s || "")
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

  const submit = async () => {
    if (!selItems.length) {
      toast.error("Select at least one line to receive");
      return;
    }
    for (const it of selItems) {
      const q = Number(selected[it.id].quantity);
      const rem = Number(it.remaining_quantity);
      if (q > rem + 1e-6) {
        toast.error(`Line ${it.line_no}: only ${rem} ${it.unit} pending`);
        return;
      }
      if (isTrackedLine(it)) {
        const serials = parseSerialsText(selected[it.id].serials);
        if (serials.length !== 0 && serials.length !== Math.round(q)) {
          toast.error(`Line ${it.line_no}: enter exactly ${Math.round(q)} serials, or leave empty to capture later`);
          return;
        }
        if (new Set(serials).size !== serials.length) {
          toast.error(`Line ${it.line_no}: duplicate serial numbers`);
          return;
        }
      }
    }
    setBusy(true);
    try {
      const body = {
        items: selItems.map((it) => {
          const base = { po_item_id: it.id, quantity: Number(selected[it.id].quantity) };
          if (isTrackedLine(it)) {
            const serials = parseSerialsText(selected[it.id].serials);
            if (serials.length) base.serials = serials;
          }
          return base;
        }),
        receipt_date: rcptDate || null,
        reference: refNo || null,
        remarks: remarks || null,
      };
      const r = await api.post(`/purchase-orders/${po.id}/receive`, body);
      const grnNo = r.data.grn_no || "GRN";
      const movCount = r.data.movements?.length || 0;
      const msg = r.data.fully_received
        ? `${grnNo} posted — PO fully received (${movCount} line${movCount === 1 ? "" : "s"})`
        : `${grnNo} posted — partial receipt (${movCount} line${movCount === 1 ? "" : "s"})`;
      toast.success(msg, {
        action: r.data.grn_id ? {
          label: "Print slip",
          onClick: () => openGrnPdf(r.data.grn_id),
        } : undefined,
      });
      const lows = r.data.low_stock_items || [];
      if (lows.length) {
        const topNames = lows.slice(0, 3).map((x) => x.item_code || x.name).join(", ");
        const extra = lows.length > 3 ? ` and ${lows.length - 3} more` : "";
        toast.warning(`Low stock: ${topNames}${extra} below reorder level`, {
          description: "Purchasing should plan a replenishment.",
          duration: 7000,
        });
      }
      onOpenChange(false);
      onReceived?.(r.data);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="receive-po-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackageCheck className="h-5 w-5 text-primary" /> Receive against {po?.po_no}
          </DialogTitle>
          <DialogDescription>
            Record a Goods Receipt (GRN). Each selected line bumps the matching item's stock. Partial receipts are allowed — the PO stays open until everything is received.
          </DialogDescription>
        </DialogHeader>
        {!detail ? <Loading /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Field label="Receipt date"><Input type="date" value={rcptDate} onChange={(e) => setRcptDate(e.target.value)} data-testid="recv-po-date" /></Field>
              <Field label="Reference (DC / Invoice no.)"><Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="e.g. DC/2025/0012" data-testid="recv-po-ref" /></Field>
              <Field label="Remarks"><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional note" data-testid="recv-po-remarks" /></Field>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase text-muted-foreground mb-2">Line items</div>
              <div className="border rounded-lg bg-white overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10"></TableHead>
                      <TableHead>#</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Ordered</TableHead>
                      <TableHead className="text-right">Received</TableHead>
                      <TableHead className="text-right">Pending</TableHead>
                      <TableHead className="text-right">Qty to receive</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((it) => {
                      const s = selected[it.id] || {};
                      const rem = Number(it.remaining_quantity ?? (Number(it.quantity) - Number(it.received_quantity || 0)));
                      const disabled = rem <= 0;
                      const tracked = isTrackedLine(it);
                      const qty = Math.round(Number(s.quantity || 0));
                      const serialsList = parseSerialsText(s.serials);
                      return (
                        <React.Fragment key={it.id}>
                          <TableRow data-testid={`recv-po-line-${it.id}`} className={disabled ? "opacity-50" : ""}>
                            <TableCell>
                              <Checkbox checked={!!s.checked} onCheckedChange={(v) => toggle(it.id, { checked: !!v })} disabled={disabled} data-testid={`recv-po-check-${it.id}`} />
                            </TableCell>
                            <TableCell>{it.line_no}</TableCell>
                            <TableCell className="max-w-[300px]">
                              <div className="font-medium text-sm truncate" title={it.description}>{it.description}</div>
                              <div className="text-[11px] text-muted-foreground font-mono flex items-center gap-1.5">
                                <span>{it.item_code || "— no code —"}</span>
                                {tracked && <Badge variant="outline" className="h-4 text-[9px] border-[hsl(188_60%_80%)] text-[hsl(188_78%_24%)]" data-testid={`recv-po-tracked-${it.id}`}><Hash className="h-2.5 w-2.5 mr-0.5" />Serial-tracked</Badge>}
                              </div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-sm">{Number(it.quantity)} {it.unit}</TableCell>
                            <TableCell className="text-right tabular-nums text-sm text-muted-foreground">{Number(it.received_quantity || 0)}</TableCell>
                            <TableCell className="text-right tabular-nums text-sm font-semibold">{rem}</TableCell>
                            <TableCell className="text-right">
                              <Input type="number" min="0" step={tracked ? "1" : "0.001"} max={rem} value={s.quantity ?? ""} onChange={(e) => toggle(it.id, { quantity: e.target.value })}
                                disabled={disabled || !s.checked} className="h-8 w-24 text-right tabular-nums" data-testid={`recv-po-qty-${it.id}`} />
                            </TableCell>
                          </TableRow>
                          {tracked && s.checked && !disabled && (
                            <TableRow className="bg-slate-50/60">
                              <TableCell></TableCell>
                              <TableCell colSpan={6} className="pt-0 pb-3">
                                <div className="rounded border bg-white p-3">
                                  <div className="flex items-start justify-between gap-2 mb-1">
                                    <div>
                                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[hsl(188_78%_24%)]">Serial numbers</div>
                                      <div className="text-[11px] text-muted-foreground">Enter {qty} serial{qty === 1 ? "" : "s"} (one per line, or comma separated). Leave empty to save as draft and enter later.</div>
                                    </div>
                                    <Badge className={serialsList.length === qty ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"} data-testid={`recv-po-serial-count-${it.id}`}>
                                      {serialsList.length}/{qty}
                                    </Badge>
                                  </div>
                                  <Textarea rows={Math.min(5, Math.max(2, qty))} value={s.serials || ""}
                                    onChange={(e) => toggle(it.id, { serials: e.target.value })}
                                    placeholder={"SN-001\nSN-002\n…"}
                                    className="font-mono text-sm"
                                    data-testid={`recv-po-serials-${it.id}`} />
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-end mt-2 text-xs text-muted-foreground">
                Items without a code will be auto-added to Inventory on receipt.
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !selItems.length} data-testid="recv-po-submit">
            {busy ? "Posting receipt…" : `Post receipt (${selItems.length} line${selItems.length === 1 ? "" : "s"})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
