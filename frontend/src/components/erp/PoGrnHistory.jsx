import React, { useCallback, useEffect, useState } from "react";
import { FileText, Printer, Undo2, History, PackageCheck, Hash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { EmptyState, Field, Loading } from "@/components/erp/common";
import { openGrnPdf } from "@/lib/grn";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

/**
 * Receipt History panel for a Purchase Order.
 *
 * Lists every GoodsReceiptNote (GRN) posted against the PO with quantities,
 * reference, and status. Users with permission can print the one-page slip
 * or reverse a receipt (stock is deducted and the PO's pending quantity
 * reopens). Reversed GRNs show the reason so the audit trail is obvious.
 */
export function PoGrnHistory({ poId, poStatus, onChanged, canReverse }) {
  const [rows, setRows] = useState(null);
  const [reverseId, setReverseId] = useState(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [completeGrnId, setCompleteGrnId] = useState(null);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const r = await api.get(`/purchase-orders/${poId}/grns`);
      setRows(r.data.items || []);
    } catch (e) {
      toast.error(errText(e));
      setRows([]);
    }
  }, [poId]);

  useEffect(() => { load(); }, [load]);

  const confirmReverse = async () => {
    if (!reason.trim()) {
      toast.error("Please share a reason for the reversal");
      return;
    }
    setBusy(true);
    try {
      const r = await api.post(`/purchase-orders/grns/${reverseId}/reverse`, { reason });
      toast.success(`${r.data.grn_no} reversed — PO is now ${r.data.po_status.replace("_", " ")}`);
      setReverseId(null);
      setReason("");
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="po-grn-history">
      <div className="flex items-center gap-2 mb-2">
        <History className="h-4 w-4 text-primary" />
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Receipt history
        </div>
        {rows && rows.length > 0 && (
          <span className="text-[11px] text-muted-foreground">
            · {rows.filter((g) => !g.is_reversed).length} active / {rows.length} total
          </span>
        )}
      </div>
      {rows === null ? (
        <div className="h-16 rounded border bg-slate-50 animate-pulse" />
      ) : rows.length === 0 ? (
        <div className="border rounded-lg bg-slate-50/60 py-6 text-center text-sm text-muted-foreground">
          No receipts posted yet against this PO.
        </div>
      ) : (
        <div className="border rounded-lg bg-white" data-testid="po-grn-history-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>GRN</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead>Received by</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((g) => (
                <TableRow key={g.id} data-testid={`po-grn-row-${g.id}`}
                  className={g.is_reversed ? "opacity-70" : ""}>
                  <TableCell className="font-mono text-[12px]">{g.grn_no}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{fmtDate(g.receipt_date)}</TableCell>
                  <TableCell className="text-xs">{g.reference || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{g.line_count}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{g.total_quantity}</TableCell>
                  <TableCell className="text-xs">
                    {g.received_by_user?.full_name || g.received_by_user?.username || "—"}
                  </TableCell>
                  <TableCell>
                    {g.is_reversed ? (
                      <Badge variant="destructive" data-testid={`po-grn-badge-${g.id}`}>Reversed</Badge>
                    ) : g.serials_status === "PENDING" ? (
                      <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100" data-testid={`po-grn-badge-${g.id}`}>
                        <Hash className="h-3 w-3 mr-1" />Serials {g.serials_pending_count} pending
                      </Badge>
                    ) : g.serials_status === "COMPLETE" ? (
                      <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100" data-testid={`po-grn-badge-${g.id}`}>
                        Serials complete
                      </Badge>
                    ) : (
                      <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100" data-testid={`po-grn-badge-${g.id}`}>
                        Posted
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {g.serials_status === "PENDING" && !g.is_reversed && (
                        <Button size="sm" variant="outline" className="h-7 px-2 border-amber-300 text-amber-900 hover:bg-amber-50"
                          onClick={() => setCompleteGrnId(g.id)}
                          data-testid={`po-grn-complete-${g.id}`}>
                          <Hash className="h-3 w-3 mr-1" />Complete serials
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="h-7 px-2"
                        onClick={() => openGrnPdf(g.id)}
                        data-testid={`po-grn-print-${g.id}`}>
                        <Printer className="h-3 w-3 mr-1" />Print
                      </Button>
                      {canReverse && !g.is_reversed && (
                        <Button size="sm" variant="ghost"
                          className="h-7 px-2 text-red-700 hover:text-red-800 hover:bg-red-50"
                          onClick={() => { setReverseId(g.id); setReason(""); }}
                          data-testid={`po-grn-reverse-${g.id}`}>
                          <Undo2 className="h-3 w-3 mr-1" />Reverse
                        </Button>
                      )}
                      <DeleteBinButton entityType="grn" entityId={g.id}
                        label={g.grn_no}
                        iconOnly={true} variant="ghost" size="sm"
                        testIdPrefix={`po-grn-delete-${g.id}`}
                        onDeleted={() => { load(); onChanged?.(); }} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={reverseId !== null} onOpenChange={(v) => { if (!v) { setReverseId(null); setReason(""); } }}>
        <DialogContent data-testid="po-grn-reverse-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Undo2 className="h-5 w-5 text-red-700" /> Reverse this receipt?
            </DialogTitle>
            <DialogDescription>
              Reversing a GRN deducts the stock back from inventory and reopens the pending quantity on the PO.
              This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <Field label="Reason (required)">
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. wrong items delivered, damaged goods, duplicate entry…"
              data-testid="po-grn-reverse-reason" />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReverseId(null)} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={confirmReverse} disabled={busy || !reason.trim()}
              data-testid="po-grn-reverse-confirm">
              {busy ? "Reversing…" : "Reverse GRN"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {completeGrnId !== null && (
        <CompleteSerialsDialog
          grnId={completeGrnId}
          onClose={() => setCompleteGrnId(null)}
          onDone={() => { setCompleteGrnId(null); load(); onChanged?.(); }}
        />
      )}
    </div>
  );
}

function CompleteSerialsDialog({ grnId, onClose, onDone }) {
  const [detail, setDetail] = useState(null);
  const [inputs, setInputs] = useState({});  // {grn_item_id: text}
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/purchase-orders/grns/${grnId}`).then((r) => setDetail(r.data))
      .catch((e) => toast.error(errText(e)));
  }, [grnId]);

  const parse = (s) => (s || "").split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

  const submit = async () => {
    const lines = [];
    for (const li of detail.items) {
      const pending = Number(li.serials_pending || 0);
      if (pending <= 0) continue;
      const serials = parse(inputs[li.id]);
      if (serials.length === 0) continue;
      if (serials.length > pending) {
        toast.error(`Line ${li.line_no}: only ${pending} serials pending`);
        return;
      }
      if (new Set(serials).size !== serials.length) {
        toast.error(`Line ${li.line_no}: duplicate serial numbers`);
        return;
      }
      lines.push({ grn_item_id: li.id, serials });
    }
    if (!lines.length) {
      toast.error("Enter at least one serial number");
      return;
    }
    setBusy(true);
    try {
      const r = await api.post(`/purchase-orders/grns/${grnId}/serials`, { lines });
      toast.success(`${r.data.captured} serial(s) captured — GRN is now ${r.data.serials_status.toLowerCase()}`);
      onDone?.();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose?.(); }}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="po-grn-complete-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Hash className="h-5 w-5 text-[hsl(188_78%_24%)]" /> Complete serial numbers {detail?.grn_no ? `· ${detail.grn_no}` : ""}
          </DialogTitle>
          <DialogDescription>
            Enter the serial numbers physically received. Stock for each unit is released only as its serial is captured.
          </DialogDescription>
        </DialogHeader>
        {!detail ? <Loading /> : (
          <div className="space-y-3">
            {(detail.items || []).filter((li) => (li.serials_pending || 0) > 0).length === 0 ? (
              <div className="rounded border bg-emerald-50 border-emerald-200 p-3 text-sm text-emerald-900">
                All serial numbers have already been captured for this GRN.
              </div>
            ) : (detail.items || []).map((li) => {
              const pending = Number(li.serials_pending || 0);
              if (pending <= 0) return null;
              const serials = parse(inputs[li.id]);
              return (
                <div key={li.id} className="border rounded-lg bg-white p-3" data-testid={`po-grn-complete-line-${li.id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-sm">{li.description}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{li.item_code}</div>
                    </div>
                    <Badge className={serials.length === pending ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}>
                      {serials.length}/{pending}
                    </Badge>
                  </div>
                  <Textarea rows={Math.min(5, Math.max(2, pending))} value={inputs[li.id] || ""}
                    onChange={(e) => setInputs({ ...inputs, [li.id]: e.target.value })}
                    placeholder={"SN-001\nSN-002\n…"}
                    className="font-mono text-sm mt-2"
                    data-testid={`po-grn-complete-input-${li.id}`} />
                </div>
              );
            })}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}
            data-testid="po-grn-complete-confirm">
            {busy ? "Saving…" : "Save serials"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
