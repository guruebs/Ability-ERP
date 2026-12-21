import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Hash, Plus, Trash2, History, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { EmptyState, Field, StatusBadge } from "@/components/erp/common";
import { fmtDate, fmtDateTime } from "@/lib/format";

export const SERIAL_STATUSES = ["IN_STOCK", "ISSUED", "DISPATCHED", "RETURNED", "SCRAPPED", "RMA", "IN_REPAIR"];

/** Split pasted text (newlines / commas) into unique, trimmed serials. */
export function parseSerials(text) {
  const seen = new Set();
  return (text || "").split(/[\n,]+/).map((s) => s.trim()).filter((s) => s && !seen.has(s) && seen.add(s));
}

function HistoryDialog({ serial, onOpenChange }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { if (serial) { setRows(null); api.get(`/inventory/serials/${serial.id}/history`).then((r) => setRows(r.data)).catch(() => setRows([])); } }, [serial]);
  return (
    <Dialog open={!!serial} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="serial-history-dialog">
        <DialogHeader><DialogTitle className="font-mono">{serial?.serial_no}</DialogTitle><DialogDescription>Lifecycle of this unit</DialogDescription></DialogHeader>
        {!rows ? <Skeleton className="h-24" /> : rows.length === 0 ? <p className="text-sm text-muted-foreground">No events recorded.</p> : (
          <ol className="space-y-3 max-h-[50vh] overflow-y-auto">{rows.map((e) => (
            <li key={e.id} className="border-l-2 border-[hsl(188_60%_70%)] pl-3" data-testid={`serial-event-${e.id}`}>
              <div className="text-sm font-medium">{e.event_type}</div>
              <div className="text-[11px] text-muted-foreground">{fmtDateTime(e.created_at)}{e.reference_table ? ` · ${e.reference_table} #${e.reference_id}` : ""}</div>
              {e.notes && <div className="text-xs text-slate-700">{e.notes}</div>}
            </li>))}
          </ol>)}
      </DialogContent>
    </Dialog>
  );
}

/** "Serial Numbers" tab inside an inventory item. Manual + optional. */
export function SerialNumbersPanel({ item, onChanged }) {
  const { can } = useAuth();
  const [cfg, setCfg] = useState(null);
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [add, setAdd] = useState({ text: "", grn_reference: "", received_date: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const load = useCallback(async () => {
    try {
      setErr(null);
      const [c, l] = await Promise.all([api.get(`/inventory/serials/config/${item.id}`), api.get("/inventory/serials", { params: { item_id: item.id, limit: 1000 } })]);
      setCfg(c.data); setRows(l.data);
    } catch (e) { setErr(errText(e)); }
  }, [item.id]);
  useEffect(() => { load(); }, [load]);
  const parsed = useMemo(() => parseSerials(add.text), [add.text]);
  const toggle = async (v) => {
    try { const r = await api.put(`/inventory/serials/config/${item.id}`, { serial_tracked: v }); setCfg(r.data); toast.success(v ? "Serial numbers now required on GRN / issue for this item" : "Serial numbers optional for this item"); onChanged?.(); }
    catch (e) { toast.error(errText(e)); }
  };
  const save = async () => {
    if (!parsed.length) return;
    setBusy(true);
    try {
      const base = { item_id: item.id, status: "IN_STOCK", grn_reference: add.grn_reference || null, received_date: add.received_date || null, notes: add.notes || null };
      await api.post("/inventory/serials/bulk", { entries: parsed.map((s) => ({ ...base, serial_no: s })) });
      toast.success(`${parsed.length} serial number(s) recorded`);
      setAdd({ text: "", grn_reference: "", received_date: "", notes: "" }); load();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const setRowStatus = async (r, v) => {
    try { await api.patch(`/inventory/serials/${r.id}`, { status: v, ...(["ISSUED", "DISPATCHED"].includes(v) && !r.issued_date ? { issued_date: new Date().toISOString().slice(0, 10) } : {}) }); toast.success(`${r.serial_no} → ${v.replace(/_/g, " ")}`); load(); }
    catch (e) { toast.error(errText(e)); }
  };
  const del = async () => {
    try { await api.delete(`/inventory/serials/${confirmDel.id}`); toast.success("Serial removed"); setConfirmDel(null); load(); }
    catch (e) { toast.error(errText(e)); }
  };
  const shown = (rows || []).filter((r) => (status === "ALL" || r.status === status) && (!q || (r.serial_no || "").toLowerCase().includes(q.toLowerCase())));
  if (err) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-center justify-between" data-testid="serial-error">{err}<Button size="sm" variant="outline" onClick={load}>Retry</Button></div>;
  return (
    <div className="space-y-4" data-testid="serial-panel">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-slate-50/70 px-3 py-2.5">
        <ShieldCheck className="h-4 w-4 text-[hsl(188_78%_28%)]" />
        <div className="flex-1 min-w-[200px]">
          <div className="text-sm font-medium">Serial-tracked item</div>
          <div className="text-[11px] text-muted-foreground">When on, one serial per unit is required on GRN and issue. Off = serial numbers stay fully optional.</div>
        </div>
        {cfg ? <Switch checked={cfg.serial_tracked} onCheckedChange={toggle} disabled={!can("inventory.edit")} data-testid="serial-tracked-switch" /> : <Skeleton className="h-5 w-9" />}
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {[["Total", cfg?.total], ["In stock", cfg?.in_stock], ["Issued", cfg?.counts?.ISSUED], ["Dispatched", cfg?.counts?.DISPATCHED]].map(([l, v]) => (
          <div key={l} className="border rounded-md px-3 py-2 bg-card" data-testid={`serial-count-${l.toLowerCase().replace(/\s/g, "-")}`}><div className="text-[10px] uppercase tracking-wide text-muted-foreground font-semibold">{l}</div><div className="text-lg font-semibold tabular">{v ?? 0}</div></div>
        ))}
      </div>
      {can("inventory.create") && (
        <div className="border rounded-lg p-3 space-y-3" data-testid="serial-add-form">
          <div className="text-sm font-medium flex items-center gap-1.5"><Plus className="h-4 w-4" />Record serial numbers</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Serial numbers" className="md:col-span-3" hint={parsed.length ? `${parsed.length} unique serial(s) ready` : "Type or paste one per line (or comma-separated). Nothing is auto-generated."}>
              <Textarea rows={3} value={add.text} onChange={(e) => setAdd({ ...add, text: e.target.value })} placeholder={"SN-1001\nSN-1002"} className="font-mono text-sm" data-testid="serial-add-input" />
            </Field>
            <Field label="GRN / reference (optional)"><Input value={add.grn_reference} onChange={(e) => setAdd({ ...add, grn_reference: e.target.value })} data-testid="serial-add-grn" /></Field>
            <Field label="Received date (optional)"><Input type="date" value={add.received_date} onChange={(e) => setAdd({ ...add, received_date: e.target.value })} data-testid="serial-add-date" /></Field>
            <Field label="Notes (optional)"><Input value={add.notes} onChange={(e) => setAdd({ ...add, notes: e.target.value })} data-testid="serial-add-notes" /></Field>
          </div>
          <div className="flex justify-end"><Button size="sm" onClick={save} disabled={!parsed.length || busy} data-testid="serial-add-save">{busy ? "Saving…" : `Save ${parsed.length || ""} serial(s)`}</Button></div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <div className="relative"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search serial…" className="pl-8 w-56" data-testid="serial-search" /></div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40" data-testid="serial-status-filter"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ALL">All statuses</SelectItem>{SERIAL_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {!rows ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div> : shown.length === 0 ? (
        <EmptyState icon={Hash} title={rows.length ? "No serials match" : "No serial numbers recorded"} text={rows.length ? "Clear the search or status filter." : "Serial numbers are optional. Record them above whenever you want unit-level traceability."} testId="serial-empty" />
      ) : (
        <div className="border rounded-lg overflow-x-auto max-h-[40vh] overflow-y-auto">
          <Table data-testid="serial-table">
            <TableHeader><TableRow><TableHead>Serial no.</TableHead><TableHead>Status</TableHead><TableHead>GRN ref</TableHead><TableHead>Received</TableHead><TableHead>Issued / dispatched</TableHead><TableHead className="w-24" /></TableRow></TableHeader>
            <TableBody>{shown.map((r) => (
              <TableRow key={r.id} data-testid={`serial-row-${r.id}`}>
                <TableCell className="font-mono text-xs">{r.serial_no}{r.notes && <div className="text-[11px] text-muted-foreground font-sans">{r.notes}</div>}</TableCell>
                <TableCell>
                  {can("inventory.edit") ? (
                    <Select value={r.status} onValueChange={(v) => setRowStatus(r, v)}>
                      <SelectTrigger className="h-8 w-36 border-0 bg-transparent px-1 shadow-none" data-testid={`serial-status-${r.id}`}><StatusBadge status={r.status} /></SelectTrigger>
                      <SelectContent>{SERIAL_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : <StatusBadge status={r.status} />}
                </TableCell>
                <TableCell className="text-xs">{r.grn_reference || "—"}</TableCell>
                <TableCell className="text-xs">{fmtDate(r.received_date)}</TableCell>
                <TableCell className="text-xs">{r.issued_date ? fmtDate(r.issued_date) : "—"}{r.dispatch_note_id ? ` · DN #${r.dispatch_note_id}` : ""}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button size="icon" variant="ghost" onClick={() => setHist(r)} aria-label="History" data-testid={`serial-history-${r.id}`}><History className="h-4 w-4" /></Button>
                    {can("inventory.delete") && <Button size="icon" variant="ghost" onClick={() => setConfirmDel(r)} aria-label="Delete" data-testid={`serial-delete-${r.id}`}><Trash2 className="h-4 w-4 text-red-700" /></Button>}
                  </div>
                </TableCell>
              </TableRow>))}
            </TableBody>
          </Table>
        </div>
      )}
      <HistoryDialog serial={hist} onOpenChange={(o) => !o && setHist(null)} />
      <AlertDialog open={!!confirmDel} onOpenChange={(o) => !o && setConfirmDel(null)}>
        <AlertDialogContent data-testid="serial-delete-dialog">
          <AlertDialogHeader><AlertDialogTitle>Remove serial {confirmDel?.serial_no}?</AlertDialogTitle><AlertDialogDescription>Use this only for entry mistakes. The deletion is recorded in the audit trail; stock quantity is not changed.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={del} data-testid="serial-delete-confirm">Remove</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Inventory-wide serial register (search across all items). */
export function SerialRegister({ items }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [rows, setRows] = useState(null);
  const names = useMemo(() => Object.fromEntries((items || []).map((i) => [i.id, `${i.item_code} · ${i.name}`])), [items]);
  useEffect(() => {
    const t = setTimeout(() => {
      api.get("/inventory/serials", { params: { ...(q ? { q } : {}), ...(status !== "ALL" ? { status } : {}), limit: 500 } }).then((r) => setRows(r.data)).catch(() => setRows([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, status]);
  return (
    <div className="space-y-3" data-testid="serial-register">
      <div className="flex flex-wrap gap-2">
        <div className="relative"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a serial number…" className="pl-8 w-64" data-testid="serial-register-search" /></div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40" data-testid="serial-register-status"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ALL">All statuses</SelectItem>{SERIAL_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {!rows ? <Skeleton className="h-24" /> : rows.length === 0 ? <EmptyState icon={Hash} title="No serial numbers found" text="Open any item in the Items tab and use its Serial Numbers tab to record units." testId="serial-register-empty" /> : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <Table><TableHeader><TableRow><TableHead>Serial no.</TableHead><TableHead>Item</TableHead><TableHead>Status</TableHead><TableHead>GRN ref</TableHead><TableHead>Received</TableHead><TableHead>Issued</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((r) => (
              <TableRow key={r.id} data-testid={`serial-register-row-${r.id}`}><TableCell className="font-mono text-xs">{r.serial_no}</TableCell><TableCell className="text-sm">{names[r.item_id] || `#${r.item_id}`}</TableCell><TableCell><StatusBadge status={r.status} /></TableCell><TableCell className="text-xs">{r.grn_reference || "—"}</TableCell><TableCell className="text-xs">{fmtDate(r.received_date)}</TableCell><TableCell className="text-xs">{fmtDate(r.issued_date)}</TableCell></TableRow>))}
            </TableBody></Table>
        </div>
      )}
    </div>
  );
}
