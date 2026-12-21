import React, { useCallback, useEffect, useState } from "react";
import {
  CalendarRange, Plus, MoreHorizontal, Lock, Unlock, Star, PlayCircle, History, Pencil, Trash2, CheckCircle2,
  AlertTriangle, Hash, Scale, Calculator, ShieldCheck, BarChart3,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFY } from "@/lib/fy";
import { PageHeader, EmptyState, Field, StatusBadge } from "@/components/erp/common";
import { fmtDate, fmtDateTime, fmtINR } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND_LABEL = {
  CUSTOMER_OUTSTANDING: "Customer outstanding", VENDOR_OUTSTANDING: "Vendor outstanding",
  INVENTORY_VALUATION: "Inventory valuation", FIXED_ASSET: "Fixed assets", OTHER: "Other balances",
};

function addYear(iso) {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  d.setFullYear(d.getFullYear() + 1);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function TableSkeleton({ rows = 4 }) {
  return <div className="space-y-2" data-testid="fs-skeleton">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
}

// ------------------------------------------------------------------ FY dialogs
function FYDialog({ open, onOpenChange, initial, onSaved }) {
  const [f, setF] = useState({ start_date: "", end_date: "", label: "", notes: "", activate: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setF(initial ? { start_date: initial.start_date, end_date: initial.end_date, label: initial.label, notes: initial.notes || "", activate: false }
      : { start_date: "", end_date: "", label: "", notes: "", activate: false });
  }, [open, initial]);
  const editingDates = !initial || initial.status === "DRAFT";
  const nonStandard = f.start_date && (f.start_date.slice(5) !== "04-01" || f.end_date.slice(5) !== "03-31");
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (initial) {
        const body = { label: f.label, notes: f.notes };
        if (editingDates) Object.assign(body, { start_date: f.start_date, end_date: f.end_date });
        await api.patch(`/finance/financial-years/${initial.id}`, body);
        toast.success("Financial year updated");
      } else {
        await api.post("/finance/financial-years", { ...f, label: f.label || null });
        toast.success("Financial year created");
      }
      onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="fy-form-dialog">
        <DialogHeader>
          <DialogTitle>{initial ? `Edit ${initial.label}` : "Create financial year"}</DialogTitle>
          <DialogDescription>Indian financial year runs 1 April to 31 March. Future years can be created in advance.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid grid-cols-2 gap-3">
          <Field label="Start date" required>
            <Input type="date" value={f.start_date} disabled={!editingDates} required data-testid="fy-start-date"
              onChange={(e) => setF({ ...f, start_date: e.target.value, end_date: f.end_date && initial ? f.end_date : addYear(e.target.value) })} />
          </Field>
          <Field label="End date" required>
            <Input type="date" value={f.end_date} disabled={!editingDates} required data-testid="fy-end-date" onChange={(e) => setF({ ...f, end_date: e.target.value })} />
          </Field>
          <Field label="Label" className="col-span-2" hint="Leave blank to use the standard label, e.g. FY 2028-29">
            <Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} data-testid="fy-label" placeholder="FY 2028-29" />
          </Field>
          <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="fy-notes" /></Field>
          {nonStandard && (
            <div className="col-span-2 flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="fy-nonstandard-warning">
              <AlertTriangle className="h-4 w-4 shrink-0" />Dates differ from the standard 1 April - 31 March. Transactions are still classified by the Indian FY of their date.
            </div>
          )}
          {!initial && (
            <label className="col-span-2 flex items-center gap-2 text-sm"><Switch checked={f.activate} onCheckedChange={(v) => setF({ ...f, activate: v })} data-testid="fy-activate-switch" />Activate immediately</label>
          )}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="fy-save-btn">{initial ? "Save changes" : "Create year"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CloseWizard({ fy, onOpenChange, onDone }) {
  const [chk, setChk] = useState(null);
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!fy) return;
    setChk(null); setReason(""); setAck(false);
    api.get(`/finance/financial-years/${fy.id}/close-checklist`).then((r) => setChk(r.data)).catch((e) => toast.error(errText(e)));
  }, [fy]);
  const submit = async () => {
    setBusy(true);
    try {
      await api.post(`/finance/financial-years/${fy.id}/close`, { reason, acknowledge_pending: ack });
      toast.success(`${fy.label} closed`);
      onOpenChange(false); onDone();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const pending = chk && !chk.ready;
  return (
    <Dialog open={!!fy} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" data-testid="fy-close-dialog">
        <DialogHeader>
          <DialogTitle>Close {fy?.label}</DialogTitle>
          <DialogDescription>Review the pre-close checklist. Closing makes this year read-only for ordinary users; no data is deleted or reset.</DialogDescription>
        </DialogHeader>
        {!chk ? <TableSkeleton rows={6} /> : (
          <div className="border rounded-lg divide-y" data-testid="fy-close-checklist">
            {chk.items.map((i) => (
              <div key={i.key} className="flex items-center gap-3 px-3 py-2.5" data-testid={`checklist-${i.key}`}>
                {i.count ? <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900">{i.label}</div>
                  <div className="text-[11px] text-muted-foreground">{i.hint}</div>
                </div>
                <div className="text-right">
                  <div className={cn("text-sm font-semibold tabular", i.count ? "text-amber-700" : "text-emerald-700")}>{i.count}</div>
                  {i.amount != null && i.count > 0 && <div className="text-[11px] text-muted-foreground tabular">{fmtINR(i.amount)}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
        <Field label="Reason for closing" required hint="Recorded in the audit trail (min 5 characters)">
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="fy-close-reason" placeholder="e.g. Statutory audit completed, books finalised" />
        </Field>
        {pending && (
          <label className="flex items-start gap-2 text-sm rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            <Checkbox checked={ack} onCheckedChange={(v) => setAck(!!v)} data-testid="fy-close-ack" className="mt-0.5" />
            I have reviewed the {chk.pending_total} pending item(s); open items stay accessible and will be carried forward where applicable.
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !chk || reason.trim().length < 5 || (pending && !ack)} data-testid="fy-close-confirm">
            <Lock className="h-4 w-4 mr-1.5" />Close financial year
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReopenDialog({ fy, onOpenChange, onDone }) {
  const [reason, setReason] = useState("");
  useEffect(() => { setReason(""); }, [fy]);
  const submit = async () => {
    try {
      await api.post(`/finance/financial-years/${fy.id}/reopen`, { reason });
      toast.success(`${fy.label} reopened`);
      onOpenChange(false); onDone();
    } catch (e) { toast.error(errText(e)); }
  };
  return (
    <Dialog open={!!fy} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="fy-reopen-dialog">
        <DialogHeader>
          <DialogTitle>Reopen {fy?.label}</DialogTitle>
          <DialogDescription>Reopening needs finance-admin authorisation and a reason. The action is permanently audited.</DialogDescription>
        </DialogHeader>
        <Field label="Reason for reopening" required>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="fy-reopen-reason" placeholder="e.g. Auditor requested correction of vendor bill VBILL/000123" />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={reason.trim().length < 5} data-testid="fy-reopen-confirm"><Unlock className="h-4 w-4 mr-1.5" />Reopen</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ fy, onOpenChange }) {
  const [d, setD] = useState(null);
  useEffect(() => { if (fy) { setD(null); api.get(`/finance/financial-years/${fy.id}`).then((r) => setD(r.data)); } }, [fy]);
  return (
    <Dialog open={!!fy} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="fy-history-dialog">
        <DialogHeader><DialogTitle>{fy?.label} - history</DialogTitle></DialogHeader>
        {!d ? <TableSkeleton rows={3} /> : d.events.length === 0 ? <EmptyState icon={History} title="No admin actions yet" text="Creation, activation, closing and reopening will appear here." /> : (
          <ol className="space-y-3 max-h-[50vh] overflow-y-auto">
            {d.events.map((e) => (
              <li key={e.id} className="border-l-2 border-[hsl(188_60%_70%)] pl-3" data-testid={`fy-event-${e.id}`}>
                <div className="text-sm font-medium">{e.event_type.replace(/_/g, " ")}</div>
                <div className="text-[11px] text-muted-foreground">{fmtDateTime(e.created_at)} · @{e.username}</div>
                {e.reason && <div className="text-xs text-slate-700 mt-0.5">"{e.reason}"</div>}
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ Years tab
function YearsTab() {
  const { can } = useAuth();
  const { reload: reloadFY, fy: selectedCode, setFy } = useFY();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState({ open: false, initial: null });
  const [closing, setClosing] = useState(null);
  const [reopening, setReopening] = useState(null);
  const [hist, setHist] = useState(null);
  const load = useCallback(async () => {
    try { setErr(null); const r = await api.get("/finance/financial-years"); setRows(r.data); }
    catch (e) { setErr(errText(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const after = () => { load(); reloadFY(); };
  const act = async (fy, path, msg) => {
    try { await api.post(`/finance/financial-years/${fy.id}/${path}`); toast.success(msg); after(); }
    catch (e) { toast.error(errText(e)); }
  };
  const del = async (fy) => {
    try { await api.delete(`/finance/financial-years/${fy.id}`); toast.success(`${fy.label} deleted`); after(); }
    catch (e) { toast.error(errText(e)); }
  };
  const current = rows?.find((r) => r.is_default);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-card border rounded-lg p-4" data-testid="fs-current-fy-card">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Company current FY</div>
          <div className="mt-1 text-xl font-semibold">{current?.label || "-"}</div>
          <div className="text-xs text-muted-foreground">{current ? `${fmtDate(current.start_date)} - ${fmtDate(current.end_date)}` : "Set a default year"}</div>
        </div>
        <div className="bg-card border rounded-lg p-4" data-testid="fs-selected-fy-card">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Your reporting FY</div>
          <div className="mt-1 text-xl font-semibold">{rows?.find((r) => r.code === selectedCode)?.label || selectedCode || "-"}</div>
          <div className="text-xs text-muted-foreground">Switch here or from the header. Reports only; data is never changed.</div>
        </div>
        <div className="bg-card border rounded-lg p-4">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Transaction classification</div>
          <div className="mt-1 text-sm text-slate-800">Automatic from the transaction date</div>
          <div className="text-xs text-muted-foreground">31 Mar 2026 → FY 2025-26 · 1 Apr 2026 → FY 2026-27</div>
        </div>
      </div>
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Financial years</h2>
        {can("finance_admin.create") && <Button onClick={() => setForm({ open: true, initial: null })} data-testid="fy-create-btn"><Plus className="h-4 w-4 mr-1.5" />Create financial year</Button>}
      </div>
      {err ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-center justify-between" data-testid="fs-years-error">{err}<Button size="sm" variant="outline" onClick={load}>Retry</Button></div>
      ) : !rows ? <TableSkeleton /> : rows.length === 0 ? <EmptyState icon={CalendarRange} title="No financial years" text="Create the current financial year to get started." /> : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <Table data-testid="fy-table">
            <TableHeader><TableRow><TableHead>Financial year</TableHead><TableHead>Start</TableHead><TableHead>End</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Sales orders</TableHead><TableHead className="text-right">Invoices</TableHead><TableHead className="text-right">POs</TableHead><TableHead className="w-12" /></TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} data-testid={`fy-row-${r.code}`}>
                  <TableCell>
                    <div className="flex items-center gap-2 font-medium">{r.label}
                      {r.is_default && <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px]" data-testid={`fy-default-badge-${r.code}`}><Star className="h-3 w-3 mr-0.5" />Default</Badge>}
                      {r.code === selectedCode && <Badge variant="outline" className="text-[10px]">Viewing</Badge>}
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono">{r.code}{r.close_reason && r.status === "CLOSED" ? ` · ${r.close_reason}` : ""}</div>
                  </TableCell>
                  <TableCell className="tabular">{fmtDate(r.start_date)}</TableCell>
                  <TableCell className="tabular">{fmtDate(r.end_date)}</TableCell>
                  <TableCell><StatusBadge status={r.status} testId={`fy-status-${r.code}`} /></TableCell>
                  <TableCell className="text-right tabular">{r.transactions?.sales_orders ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{r.transactions?.invoices ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{r.transactions?.purchase_orders ?? 0}</TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" data-testid={`fy-actions-${r.code}`} aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem onClick={() => setFy(r.code)} data-testid={`fy-view-${r.code}`}><BarChart3 className="h-4 w-4 mr-2" />View reports for this year</DropdownMenuItem>
                        {can("finance_admin.edit") && <DropdownMenuItem onClick={() => setForm({ open: true, initial: r })} data-testid={`fy-edit-${r.code}`}><Pencil className="h-4 w-4 mr-2" />Edit</DropdownMenuItem>}
                        {can("finance_admin.edit") && r.status === "DRAFT" && <DropdownMenuItem onClick={() => act(r, "activate", `${r.label} activated`)} data-testid={`fy-activate-${r.code}`}><PlayCircle className="h-4 w-4 mr-2" />Activate</DropdownMenuItem>}
                        {can("finance_admin.edit") && r.status === "ACTIVE" && !r.is_default && <DropdownMenuItem onClick={() => act(r, "set-default", `${r.label} is now the company default`)} data-testid={`fy-default-${r.code}`}><Star className="h-4 w-4 mr-2" />Set as current FY</DropdownMenuItem>}
                        {can("finance_admin.approve") && r.status === "ACTIVE" && <DropdownMenuItem onClick={() => setClosing(r)} data-testid={`fy-close-${r.code}`}><Lock className="h-4 w-4 mr-2" />Close year…</DropdownMenuItem>}
                        {can("finance_admin.approve") && r.status === "CLOSED" && <DropdownMenuItem onClick={() => setReopening(r)} data-testid={`fy-reopen-${r.code}`}><Unlock className="h-4 w-4 mr-2" />Reopen…</DropdownMenuItem>}
                        <DropdownMenuItem onClick={() => setHist(r)} data-testid={`fy-history-${r.code}`}><History className="h-4 w-4 mr-2" />History</DropdownMenuItem>
                        {can("finance_admin.delete") && r.status === "DRAFT" && <><DropdownMenuSeparator /><DropdownMenuItem className="text-red-700" onClick={() => del(r)} data-testid={`fy-delete-${r.code}`}><Trash2 className="h-4 w-4 mr-2" />Delete draft</DropdownMenuItem></>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <FYDialog open={form.open} initial={form.initial} onOpenChange={(o) => setForm({ ...form, open: o })} onSaved={after} />
      <CloseWizard fy={closing} onOpenChange={(o) => !o && setClosing(null)} onDone={after} />
      <ReopenDialog fy={reopening} onOpenChange={(o) => !o && setReopening(null)} onDone={after} />
      <HistoryDialog fy={hist} onOpenChange={(o) => !o && setHist(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ Numbering tab
const SEQ_TOKENS = ["{COMP}", "{FY}", "{FY_SHORT}", "{FY_COMPACT}", "{CODE}", "{YYYY}", "{MM}", "{SEQ}"];

function previewSequenceNumber(f, row, fyCode) {
  const fy = String(fyCode || row?.financial_year || "2026-27");
  const fyShort = fy.includes("-") ? `${fy.slice(2, 4)}-${fy.slice(5, 7)}` : fy;
  const fyCompact = fy.includes("-") ? `${fy.slice(2, 4)}${fy.slice(5, 7)}` : (fy.replace(/[^0-9]/g, "").slice(0, 4) || "2627");
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const comp = String(row?.company_prefix || "AASPL").trim() || "AASPL";
  const code = String(f.code_segment || row?.code_segment || row?.doc_type || "DOC").trim();
  const pad = Math.max(1, Math.min(10, Number(f.pad_width || row?.pad_width || 4)));
  const padded = String(Math.max(1, Number(f.next_seq || row?.next_seq || 1))).padStart(pad, "0");
  let raw = String(f.prefix ?? row?.prefix ?? `${code}-${fyCompact}-`);
  raw = raw
    .replace(/\{COMP\}/gi, comp)
    .replace(/\{FY\}/gi, fy)
    .replace(/\{FY_SHORT\}/gi, fyShort)
    .replace(/\{FY_COMPACT\}/gi, fyCompact)
    .replace(/\{CODE\}/gi, code)
    .replace(/\{YYYY\}/gi, yyyy)
    .replace(/\{YY\}/gi, yy)
    .replace(/\{MM\}/gi, mm);
  if (/\{SEQ\}/i.test(raw)) return raw.replace(/\{SEQ\}/gi, padded);
  return `${raw}${padded}`;
}

function SeqDialog({ row, fy, onOpenChange, onSaved }) {
  const [f, setF] = useState({ prefix: "", code_segment: "", scope: "FY", pad_width: 4, next_seq: 1, reason: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (row) {
      setF({
        prefix: row.prefix || "",
        code_segment: row.code_segment || "",
        scope: row.scope || "FY",
        pad_width: row.pad_width ?? 4,
        next_seq: row.next_seq ?? 1,
        reason: "",
      });
    }
  }, [row]);
  const livePreview = row ? previewSequenceNumber(f, row, fy) : "";
  const appendToken = (tok) => setF((prev) => ({ ...prev, prefix: `${prev.prefix || ""}${tok}` }));
  const save = async () => {
    if (!row) return;
    setBusy(true);
    try {
      await api.patch(`/finance/document-sequences/${row.id}`, {
        prefix: f.prefix,
        code_segment: f.code_segment,
        scope: f.scope,
        pad_width: Math.max(1, Math.min(10, Number(f.pad_width || 4))),
        next_seq: Math.max(1, Math.floor(Number(f.next_seq || 1))),
        reason: f.reason || "",
        fy,
      });
      toast.success("Document number format updated for future documents");
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!row} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="seq-edit-dialog">
        <DialogHeader>
          <DialogTitle>Numbering — {row?.label}</DialogTitle>
          <DialogDescription>Customize format tokens, padding digits, and starting counter for future documents. Existing documents stay unchanged.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="rounded-md border bg-slate-50 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Live preview (FY {fy})</span>
            <span className="font-mono text-sm font-semibold text-slate-900" data-testid="seq-live-preview">{livePreview}</span>
          </div>
          <Field label="Prefix / Format pattern" required>
            <Input
              value={f.prefix}
              onChange={(e) => setF({ ...f, prefix: e.target.value })}
              placeholder="e.g. {COMP}/{FY_SHORT}/{CODE}/ or QTN-{YYYY}-"
              className="font-mono text-sm"
              data-testid="seq-prefix"
            />
            <div className="flex flex-wrap gap-1 mt-1.5">
              {SEQ_TOKENS.map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() => appendToken(tok)}
                  className="px-1.5 py-0.5 text-[11px] font-mono rounded border bg-white hover:bg-slate-100 text-slate-700"
                >
                  +{tok}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-muted-foreground mt-1">If {"{SEQ}"} is omitted, the padded counter is appended at the end automatically.</div>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Code segment">
              <Input value={f.code_segment} onChange={(e) => setF({ ...f, code_segment: e.target.value.toUpperCase() })} data-testid="seq-code" />
            </Field>
            <Field label="Digits (1–10)">
              <Input type="number" min="1" max="10" value={f.pad_width} onChange={(e) => setF({ ...f, pad_width: e.target.value })} data-testid="seq-pad" />
            </Field>
            <Field label="Next counter">
              <Input type="number" min="1" value={f.next_seq} onChange={(e) => setF({ ...f, next_seq: e.target.value })} data-testid="seq-next" />
            </Field>
          </div>
          <Field label="Counter scope">
            <Select value={f.scope} onValueChange={(v) => setF({ ...f, scope: v })}>
              <SelectTrigger data-testid="seq-scope"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="FY">Per financial year (resets 1 April)</SelectItem>
                <SelectItem value="GLOBAL">Continuous (never resets)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Note / Reason (optional)">
            <Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Optional audit note" data-testid="seq-reason" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={busy || !String(f.prefix || "").trim()} data-testid="seq-save">
            {busy ? "Saving..." : "Save format"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NumberingTab() {
  const { can } = useAuth();
  const { fy } = useFY();
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = useCallback(() => { api.get("/finance/document-sequences", { params: { fy } }).then((r) => setRows(r.data)).catch((e) => toast.error(errText(e))); }, [fy]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-[hsl(188_70%_97%)] border-[hsl(188_60%_85%)] px-4 py-3 text-sm text-slate-700 flex items-start gap-2">
        <ShieldCheck className="h-4 w-4 mt-0.5 text-[hsl(188_78%_28%)] shrink-0" />
        <div>
          All document number formats and counters are editable. Use tokens like{" "}
          <span className="font-mono">{"{COMP}"}</span>, <span className="font-mono">{"{FY_SHORT}"}</span>,{" "}
          <span className="font-mono">{"{FY_COMPACT}"}</span>, <span className="font-mono">{"{CODE}"}</span>,{" "}
          <span className="font-mono">{"{YYYY}"}</span>, <span className="font-mono">{"{MM}"}</span>, and{" "}
          <span className="font-mono">{"{SEQ}"}</span>. Previews below are for FY {fy}.
        </div>
      </div>
      {!rows ? <TableSkeleton rows={8} /> : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <Table data-testid="seq-table">
            <TableHeader>
              <TableRow>
                <TableHead>Document type</TableHead>
                <TableHead>Format / Prefix</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Next number</TableHead>
                <TableHead className="text-right">Next #</TableHead>
                <TableHead className="text-right">Issued</TableHead>
                <TableHead className="w-16" />
              </TableRow>
            </TableHeader>
            <TableBody>{rows.map((r) => (
              <TableRow key={r.id} data-testid={`seq-row-${r.doc_type}`}>
                <TableCell>
                  <div className="font-medium">{r.label}</div>
                  <div className="text-[11px] text-muted-foreground">{r.notes || `Counter: ${r.sequence_name}`}</div>
                </TableCell>
                <TableCell className="font-mono text-xs text-slate-700">{r.prefix}</TableCell>
                <TableCell className="text-xs">{r.scope === "FY" ? "Per FY" : "Continuous"}</TableCell>
                <TableCell className="font-mono text-xs font-medium text-slate-900" data-testid={`seq-preview-${r.doc_type}`}>{r.next_number_preview}</TableCell>
                <TableCell className="text-right tabular font-mono text-xs">{r.next_seq}</TableCell>
                <TableCell className="text-right tabular">{r.current_counter}</TableCell>
                <TableCell>
                  {can("finance_admin.edit") && (
                    <Button size="sm" variant="ghost" aria-label={`Edit ${r.label}`} onClick={() => setEdit(r)} data-testid={`seq-edit-${r.doc_type}`}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>))}
            </TableBody>
          </Table>
        </div>
      )}
      <SeqDialog row={edit} fy={fy} onOpenChange={(o) => !o && setEdit(null)} onSaved={load} />
    </div>
  );
}

// ------------------------------------------------------------------ Opening balances tab
function OBDialog({ open, onOpenChange, fyCode, initial, onSaved }) {
  const [f, setF] = useState({ kind: "OTHER", party_name: "", amount: "", quantity: "", source_note: "" });
  useEffect(() => { if (open) setF(initial ? { ...initial, amount: initial.amount, quantity: initial.quantity ?? "" } : { kind: "OTHER", party_name: "", amount: "", quantity: "", source_note: "" }); }, [open, initial]);
  const save = async () => {
    try {
      const body = { party_name: f.party_name, amount: Number(f.amount || 0), quantity: f.quantity === "" ? null : Number(f.quantity), source_note: f.source_note };
      if (initial) await api.patch(`/finance/opening-balances/${initial.id}`, body);
      else await api.post("/finance/opening-balances", { ...body, kind: f.kind, fy_code: fyCode });
      toast.success("Opening balance saved"); onOpenChange(false); onSaved();
    } catch (e) { toast.error(errText(e)); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="ob-form-dialog">
        <DialogHeader><DialogTitle>{initial ? "Edit opening balance" : `Manual opening balance - FY ${fyCode}`}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {!initial && <Field label="Kind" className="col-span-2"><Select value={f.kind} onValueChange={(v) => setF({ ...f, kind: v })}><SelectTrigger data-testid="ob-kind"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(KIND_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></Field>}
          <Field label="Party / description" className="col-span-2"><Input value={f.party_name || ""} onChange={(e) => setF({ ...f, party_name: e.target.value })} data-testid="ob-party" /></Field>
          <Field label="Amount (₹)" required><Input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="ob-amount" /></Field>
          <Field label="Quantity"><Input type="number" step="0.001" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} data-testid="ob-qty" /></Field>
          <Field label="Source / basis" className="col-span-2"><Textarea rows={2} value={f.source_note || ""} onChange={(e) => setF({ ...f, source_note: e.target.value })} data-testid="ob-note" /></Field>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={save} disabled={f.amount === ""} data-testid="ob-save">Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OpeningTab() {
  const { can } = useAuth();
  const { fy: selected, years } = useFY();
  const [fyCode, setFyCode] = useState(selected);
  const [d, setD] = useState(null);
  const [kind, setKind] = useState("ALL");
  const [preview, setPreview] = useState(null);
  const [form, setForm] = useState({ open: false, initial: null });
  useEffect(() => { if (selected && !fyCode) setFyCode(selected); }, [selected, fyCode]);
  const load = useCallback(() => {
    if (!fyCode) return;
    setD(null);
    api.get("/finance/opening-balances", { params: { fy: fyCode } }).then((r) => setD(r.data)).catch((e) => { toast.error(errText(e)); setD({ items: [], summary: [], error: true }); });
  }, [fyCode]);
  useEffect(() => { load(); }, [load]);
  const openPreview = async () => {
    try { const r = await api.get("/finance/opening-balances/carry-forward/preview", { params: { fy: fyCode } }); setPreview(r.data); }
    catch (e) { toast.error(errText(e)); }
  };
  const runCarry = async () => {
    try { const r = await api.post("/finance/opening-balances/carry-forward", { fy_code: fyCode }); toast.success(`${r.data.created} draft opening balance(s) generated from FY ${r.data.source_fy}`); setPreview(null); load(); }
    catch (e) { toast.error(errText(e)); }
  };
  const approve = async (ids) => {
    try { const r = await api.post("/finance/opening-balances/approve", ids ? { ids } : { fy_code: fyCode }); toast.success(`${r.data.approved} opening balance(s) approved`); load(); }
    catch (e) { toast.error(errText(e)); }
  };
  const del = async (o) => { try { await api.delete(`/finance/opening-balances/${o.id}`); toast.success("Deleted"); load(); } catch (e) { toast.error(errText(e)); } };
  const items = (d?.items || []).filter((i) => kind === "ALL" || i.kind === kind);
  const drafts = (d?.items || []).filter((i) => i.status === "DRAFT").length;
  const closed = d?.fy?.status === "CLOSED";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Opening balances for">
          <Select value={fyCode || ""} onValueChange={setFyCode}>
            <SelectTrigger className="w-44" data-testid="ob-fy-select"><SelectValue placeholder="Pick FY" /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y.code} value={y.code}>{y.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label="Kind">
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-48" data-testid="ob-kind-filter"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="ALL">All kinds</SelectItem>{Object.entries(KIND_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <div className="ml-auto flex flex-wrap gap-2">
          {can("finance_admin.create") && <Button variant="outline" onClick={openPreview} disabled={!d?.previous_fy || closed} data-testid="ob-carry-btn"><Calculator className="h-4 w-4 mr-1.5" />Compute from {d?.previous_fy?.label || "previous FY"}</Button>}
          {can("finance_admin.create") && <Button variant="outline" onClick={() => setForm({ open: true, initial: null })} disabled={closed} data-testid="ob-add-btn"><Plus className="h-4 w-4 mr-1.5" />Manual entry</Button>}
          {can("finance_admin.approve") && <Button onClick={() => approve(null)} disabled={!drafts} data-testid="ob-approve-all-btn"><CheckCircle2 className="h-4 w-4 mr-1.5" />Approve {drafts} draft(s)</Button>}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {Object.entries(KIND_LABEL).map(([k, l]) => {
          const s = d?.summary?.find((x) => x.kind === k);
          return (
            <div key={k} className="bg-card border rounded-lg p-3" data-testid={`ob-summary-${k}`}>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">{l}</div>
              <div className="mt-1 text-lg font-semibold tabular">{fmtINR(s?.amount || 0)}</div>
              <div className="text-[11px] text-muted-foreground">{s ? `${s.count} rows · ${s.approved} approved` : "No entries"}</div>
            </div>
          );
        })}
      </div>
      {!d ? <TableSkeleton /> : items.length === 0 ? (
        <EmptyState icon={Scale} title="No opening balances" testId="ob-empty"
          text={d.previous_fy ? `Use "Compute from ${d.previous_fy.label}" to draft balances from last year's closing figures, then review and approve.` : "This is the earliest financial year - add manual opening balances if needed."} />
      ) : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <Table data-testid="ob-table">
            <TableHeader><TableRow><TableHead>Kind</TableHead><TableHead>Party / item</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Traceability</TableHead><TableHead>Status</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
            <TableBody>{items.map((o) => (
              <TableRow key={o.id} data-testid={`ob-row-${o.id}`}>
                <TableCell className="text-xs">{KIND_LABEL[o.kind]}</TableCell>
                <TableCell>{o.party_name || "-"}</TableCell>
                <TableCell className="text-right tabular">{o.quantity ?? "-"}</TableCell>
                <TableCell className={cn("text-right tabular font-medium", o.amount < 0 && "text-red-700")}>{fmtINR(o.amount)}</TableCell>
                <TableCell className="text-[11px] text-muted-foreground max-w-xs">{o.source === "CARRY_FORWARD" ? <span className="text-[hsl(188_78%_28%)] font-medium">From FY {o.source_fy_code}: </span> : <span className="font-medium">Manual: </span>}{o.source_note}</TableCell>
                <TableCell><StatusBadge status={o.status} testId={`ob-status-${o.id}`} /></TableCell>
                <TableCell>
                  {o.status === "DRAFT" && (
                    <div className="flex gap-1 justify-end">
                      {can("finance_admin.approve") && <Button size="icon" variant="ghost" onClick={() => approve([o.id])} data-testid={`ob-approve-${o.id}`} aria-label="Approve"><CheckCircle2 className="h-4 w-4 text-emerald-700" /></Button>}
                      {can("finance_admin.edit") && <Button size="icon" variant="ghost" onClick={() => setForm({ open: true, initial: o })} data-testid={`ob-edit-${o.id}`} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>}
                      {can("finance_admin.delete") && <Button size="icon" variant="ghost" onClick={() => del(o)} data-testid={`ob-delete-${o.id}`} aria-label="Delete"><Trash2 className="h-4 w-4 text-red-700" /></Button>}
                    </div>
                  )}
                </TableCell>
              </TableRow>))}
            </TableBody>
          </Table>
        </div>
      )}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-2xl" data-testid="ob-carry-dialog">
          <DialogHeader><DialogTitle>Carry forward {preview?.source_fy?.label} → {preview?.target_fy?.label}</DialogTitle>
            <DialogDescription>Only closing balances are carried forward - no transactions are copied. Rows are created as DRAFT for review; re-running replaces earlier unapproved drafts only.</DialogDescription></DialogHeader>
          {preview && (preview.items.length === 0 ? <EmptyState icon={Scale} title="Nothing to carry forward" text={`No outstanding balances, stock or assets at the close of ${preview.source_fy.label}.`} /> : (
            <div className="max-h-[45vh] overflow-y-auto border rounded-lg">
              <Table><TableHeader><TableRow><TableHead>Kind</TableHead><TableHead>Party / item</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>{preview.items.map((i, n) => <TableRow key={n}><TableCell className="text-xs">{KIND_LABEL[i.kind]}</TableCell><TableCell className="text-sm">{i.party_name}<div className="text-[11px] text-muted-foreground">{i.source_note}</div></TableCell><TableCell className="text-right tabular">{fmtINR(i.amount)}</TableCell></TableRow>)}</TableBody></Table>
            </div>))}
          <DialogFooter><Button variant="outline" onClick={() => setPreview(null)}>Cancel</Button><Button onClick={runCarry} disabled={!preview?.items?.length} data-testid="ob-carry-confirm">Generate {preview?.items?.length || 0} draft(s)</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <OBDialog open={form.open} initial={form.initial} fyCode={fyCode} onOpenChange={(o) => setForm({ ...form, open: o })} onSaved={load} />
    </div>
  );
}

export default function FinancialSettings() {
  return (
    <div data-testid="financial-settings-page">
      <PageHeader eyebrow="Administration · Financial Settings" title="Financial Year Management"
        subtitle="Create, activate, close and reopen financial years; configure document numbering and opening balances.">
        <Button variant="outline" asChild data-testid="fs-reports-link"><Link to="/finance/reports"><BarChart3 className="h-4 w-4 mr-1.5" />Financial reports</Link></Button>
      </PageHeader>
      <Tabs defaultValue="years">
        <TabsList data-testid="fs-tabs" className="flex-wrap h-auto">
          <TabsTrigger value="years" data-testid="fs-tab-years"><CalendarRange className="h-4 w-4 mr-1.5" />Financial years</TabsTrigger>
          <TabsTrigger value="numbering" data-testid="fs-tab-numbering"><Hash className="h-4 w-4 mr-1.5" />Document numbering</TabsTrigger>
          <TabsTrigger value="opening" data-testid="fs-tab-opening"><Scale className="h-4 w-4 mr-1.5" />Opening balances</TabsTrigger>
        </TabsList>
        <TabsContent value="years" className="mt-4"><YearsTab /></TabsContent>
        <TabsContent value="numbering" className="mt-4"><NumberingTab /></TabsContent>
        <TabsContent value="opening" className="mt-4"><OpeningTab /></TabsContent>
      </Tabs>
    </div>
  );
}
