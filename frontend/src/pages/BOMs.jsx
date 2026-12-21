import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, Save, Trash2, FileSpreadsheet, Lock, Download, Boxes, ShoppingCart, RefreshCcw, Pencil, TrendingUp } from "lucide-react";
import { api, errText } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/lib/auth";
import { fmtINRShort, fmtDateTime } from "@/lib/format";
import { PageHeader, Loading, StatusBadge, EmptyState, Field } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

function NewBomDialog({ open, onOpenChange, onCreated }) {
  const [quotations, setQuotations] = useState([]);
  const [quotationId, setQuotationId] = useState("");
  const [title, setTitle] = useState("");
  const [overhead, setOverhead] = useState("0");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) api.get("/quotations").then((r) => setQuotations(r.data.items || [])).catch(() => {});
  }, [open]);
  const create = async () => {
    setBusy(true);
    try {
      let r;
      if (quotationId) {
        r = await api.post("/boms/import-from-quotation", { quotation_id: parseInt(quotationId), title, overhead_percent: parseFloat(overhead || "0") });
      } else {
        if (!title.trim()) { toast.error("Enter a BOM title"); setBusy(false); return; }
        r = await api.post("/boms", { title, items: [] });
      }
      toast.success(`BOM ${r.data.bom_no} created`);
      onCreated?.(r.data.id);
      onOpenChange(false);
    } catch (e) { toast.error(errText(e, "Unable to create BOM")); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="bom-new-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New Bill of Materials</DialogTitle>
          <DialogDescription>Start blank or import line items from an existing quotation.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="BOM title" required>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. BOM for Fleet Monitoring Phase 2" data-testid="bom-title-input" />
          </Field>
          <Field label="Import from quotation (optional)">
            <Select value={quotationId} onValueChange={setQuotationId}>
              <SelectTrigger data-testid="bom-quotation-select"><SelectValue placeholder="Start blank" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">(Start blank)</SelectItem>
                {quotations.map((q) => <SelectItem key={q.id} value={String(q.id)}>{q.quotation_no} — {q.project_name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          {quotationId && (
            <Field label="Overhead % to add to each line (optional)">
              <Input type="number" min="0" step="1" value={overhead} onChange={(e) => setOverhead(e.target.value)} data-testid="bom-overhead-input" />
            </Field>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={create} disabled={busy} data-testid="bom-create-button"><Plus className="h-4 w-4 mr-1.5" />{busy ? "Creating…" : "Create BOM"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateRfqDialog({ open, onOpenChange, bom, onCreated }) {
  const [vendors, setVendors] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [selectedVendors, setSelectedVendors] = useState([]);
  const [selectedItems, setSelectedItems] = useState([]);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open && bom) {
      api.get("/vendors").then((r) => setVendors(Array.isArray(r.data) ? r.data : (r.data.items || []))).catch(() => {});
      api.get(`/boms/${bom.id}/suggest-vendors`).then((r) => {
        const sugs = r.data.suggestions || [];
        setSuggestions(sugs);
        setSelectedVendors(sugs.map((s) => s.vendor_id));
      }).catch(() => { setSuggestions([]); setSelectedVendors([]); });
      setSelectedItems((bom.items || []).map((it) => it.id));
      setTitle(`RFQ for ${bom.bom_no}`);
    }
  }, [open, bom]);
  const toggleItem = (id) => setSelectedItems((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const toggleVendor = (id) => setSelectedVendors((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const submit = async () => {
    if (!selectedItems.length) { toast.error("Pick at least one BOM item"); return; }
    setBusy(true);
    try {
      const r = await api.post(`/boms/${bom.id}/create-rfq`, {
        title, due_date: dueDate || undefined, vendor_ids: selectedVendors, item_ids: selectedItems,
      });
      toast.success(`RFQ ${r.data.rfq_no} created from ${r.data.items} BOM item(s)`);
      onCreated?.(r.data.rfq_id);
      onOpenChange(false);
    } catch (e) { toast.error(errText(e, "Unable to create RFQ")); }
    setBusy(false);
  };
  if (!bom) return null;
  const suggestedIds = new Set(suggestions.map((s) => s.vendor_id));
  const suggById = Object.fromEntries(suggestions.map((s) => [s.vendor_id, s]));
  const nonSuggested = vendors.filter((v) => !suggestedIds.has(v.id));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="bom-rfq-dialog" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create RFQ from {bom.bom_no}</DialogTitle>
          <DialogDescription>Pick which BOM items to send to which vendors. Suggested vendors below are auto-selected based on past Purchase Orders.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="RFQ title" required><Input value={title} onChange={(e) => setTitle(e.target.value)} data-testid="bom-rfq-title-input" /></Field>
            <Field label="Due date"><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} data-testid="bom-rfq-duedate-input" /></Field>
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wide">Select items ({selectedItems.length}/{bom.items.length})</div>
            <div className="border rounded-md max-h-[200px] overflow-auto divide-y">
              {bom.items.map((it) => (
                <label key={it.id} className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 cursor-pointer text-sm" data-testid={`bom-item-pick-${it.id}`}>
                  <Checkbox checked={selectedItems.includes(it.id)} onCheckedChange={() => toggleItem(it.id)} />
                  <div className="flex-1 min-w-0">
                    <div className="truncate">{it.description}</div>
                    <div className="text-[11px] text-muted-foreground">{it.part_no || "—"} • {it.make || "—"} {it.model || ""} • {it.quantity} {it.unit}</div>
                  </div>
                  <div className="text-xs tabular-nums font-medium">{fmtINRShort(it.amount)}</div>
                </label>
              ))}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wide flex items-center gap-2">
              Select vendors ({selectedVendors.length})
              {suggestions.length > 0 && <Badge variant="secondary" className="bg-amber-100 text-amber-800 text-[10px]" data-testid="bom-rfq-suggestion-count">{suggestions.length} suggested</Badge>}
            </div>
            <div className="border rounded-md max-h-[220px] overflow-auto divide-y">
              {suggestions.length > 0 && (
                <>
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-800 bg-amber-50 border-b border-amber-200">Suggested from past wins</div>
                  {suggestions.map((s) => (
                      <label key={s.vendor_id} className="flex items-center gap-3 px-3 py-2 hover:bg-amber-50/50 cursor-pointer text-sm bg-amber-50/30" data-testid={`bom-vendor-suggested-${s.vendor_id}`}>
                        <Checkbox checked={selectedVendors.includes(s.vendor_id)} onCheckedChange={() => toggleVendor(s.vendor_id)} />
                        <div className="flex-1 min-w-0">
                          <div className="truncate font-medium flex items-center gap-2">{s.name || s.vendor_name}<Badge variant="default" className="bg-amber-500 hover:bg-amber-500 text-[9px] px-1.5">★ Score {s.score}</Badge></div>
                          <div className="text-[11px] text-muted-foreground">{s.vendor_code || "—"} • {s.city || "—"} • Matched on {(s.reasons || []).join(", ") || "Approved vendor"}</div>
                        </div>
                      </label>
                    ))}
                </>
              )}
              {nonSuggested.length > 0 && (
                <>
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 bg-slate-50 border-b">Other vendors</div>
                  {nonSuggested.map((v) => (
                    <label key={v.id} className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 cursor-pointer text-sm" data-testid={`bom-vendor-pick-${v.id}`}>
                      <Checkbox checked={selectedVendors.includes(v.id)} onCheckedChange={() => toggleVendor(v.id)} />
                      <div className="flex-1 min-w-0"><div className="truncate font-medium">{v.name}</div><div className="text-[11px] text-muted-foreground">{v.vendor_code} • {v.city || "—"}</div></div>
                    </label>
                  ))}
                </>
              )}
              {vendors.length === 0 && <div className="px-3 py-2 text-xs text-muted-foreground">No vendors available</div>}
            </div>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !selectedItems.length} data-testid="bom-create-rfq-button"><ShoppingCart className="h-4 w-4 mr-1.5" />{busy ? "Creating RFQ…" : "Create RFQ"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MarginReportPanel({ bomId }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open && !data) api.get(`/boms/${bomId}/margin-report`).then((r) => setData(r.data)).catch((e) => toast.error(errText(e)));
  }, [open, bomId, data]);
  if (!open) return (
    <Button variant="outline" onClick={() => setOpen(true)} data-testid="bom-margin-report-toggle"><TrendingUp className="h-4 w-4 mr-1.5" />Margin report</Button>
  );
  if (!data) return <div className="bg-card border rounded-lg p-5 mt-4"><Loading /></div>;
  const { snapshot, live, drift, lines, quotation } = data;
  const marginCls = (v) => v >= 20 ? "text-emerald-700" : v >= 5 ? "text-amber-700" : "text-rose-700";
  return (
    <div className="bg-card border rounded-lg mt-4" data-testid="bom-margin-report">
      <div className="flex items-center justify-between px-4 py-2.5 border-b bg-slate-50">
        <div className="font-semibold text-sm flex items-center gap-2"><TrendingUp className="h-4 w-4 text-primary" />Margin report {quotation ? <span className="text-xs text-muted-foreground font-normal">vs {quotation.quotation_no}</span> : <Badge variant="secondary">No quotation linked</Badge>}</div>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Hide</Button>
      </div>
      <div className="p-4 grid grid-cols-1 md:grid-cols-4 gap-4 text-sm border-b">
        <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">Sell price</div><div className="text-lg font-semibold tabular-nums">{fmtINRShort(live.total_sell)}</div></div>
        <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">BOM cost</div><div className="text-lg font-semibold tabular-nums">{fmtINRShort(live.total_cost)}</div></div>
        <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">Margin</div><div className={`text-lg font-semibold tabular-nums ${marginCls(live.margin_pct)}`} data-testid="bom-margin-live">{fmtINRShort(live.margin)} <span className="text-xs">({live.margin_pct}%)</span></div></div>
        <div><div className="text-[10px] uppercase text-muted-foreground tracking-wide">Orphan BOM cost</div><div className="text-lg font-semibold tabular-nums">{fmtINRShort(live.orphan_cost)}</div></div>
      </div>
      {snapshot.margin !== null && (
        <div className="px-4 py-3 border-b bg-sky-50/50 text-xs flex flex-wrap items-center gap-4" data-testid="bom-margin-snapshot">
          <Badge variant="default" className="bg-sky-700 hover:bg-sky-700"><Lock className="h-3 w-3 mr-1" />Snapshot at freeze</Badge>
          <span>Cost <b className="tabular-nums">{fmtINRShort(snapshot.cost_total)}</b></span>
          <span>Quotation <b className="tabular-nums">{fmtINRShort(snapshot.quotation_total)}</b> (R{snapshot.quotation_revision})</span>
          <span>Margin <b className={`tabular-nums ${marginCls(snapshot.margin_pct)}`}>{fmtINRShort(snapshot.margin)} ({snapshot.margin_pct}%)</b></span>
          {(drift.cost_vs_snapshot !== 0 || drift.margin_vs_snapshot !== 0) && (
            <span className="ml-auto text-rose-700 font-semibold" data-testid="bom-margin-drift">⚠ Drift: cost {drift.cost_vs_snapshot > 0 ? "+" : ""}{fmtINRShort(drift.cost_vs_snapshot)} · margin {drift.margin_vs_snapshot > 0 ? "+" : ""}{fmtINRShort(drift.margin_vs_snapshot)}</span>
          )}
          {drift.cost_vs_snapshot === 0 && drift.margin_vs_snapshot === 0 && <span className="ml-auto text-emerald-700 font-semibold">Snapshot in sync with current state</span>}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-muted-foreground bg-slate-50 border-b">
              <th className="text-left px-3 py-2 w-16">Qtn line</th>
              <th className="text-left px-3 py-2">Description</th>
              <th className="text-right px-3 py-2">Qty</th>
              <th className="text-right px-3 py-2">Sell</th>
              <th className="text-right px-3 py-2">BOM cost</th>
              <th className="text-right px-3 py-2">Margin</th>
              <th className="text-right px-3 py-2">Margin %</th>
              <th className="text-right px-3 py-2">Mapped</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && <tr><td colSpan={8} className="text-center py-6 text-muted-foreground">No quotation lines to compare against.</td></tr>}
            {lines.map((l) => (
              <tr key={l.quotation_line} className="border-b last:border-b-0 hover:bg-slate-50/40" data-testid={`bom-margin-line-${l.quotation_line}`}>
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">#{l.quotation_line}</td>
                <td className="px-3 py-2 text-sm">{l.description}</td>
                <td className="px-3 py-2 text-right text-xs tabular-nums">{l.quantity} {l.unit}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtINRShort(l.sell_amount)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtINRShort(l.bom_cost)}</td>
                <td className={`px-3 py-2 text-right tabular-nums font-medium ${marginCls(l.margin_pct)}`}>{fmtINRShort(l.margin)}</td>
                <td className={`px-3 py-2 text-right tabular-nums font-medium ${marginCls(l.margin_pct)}`}>{l.margin_pct}%</td>
                <td className="px-3 py-2 text-right text-xs text-muted-foreground">{l.mapped_bom_items ? `${l.mapped_bom_items} item(s)` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BomEditor({ bom, onChange, editable }) {
  const addRow = () => onChange({ ...bom, items: [...bom.items, { id: null, part_no: "", description: "New item", make: "", model: "", quantity: 1, unit: "Nos", unit_cost: 0, remarks: "" }] });
  const removeRow = (idx) => onChange({ ...bom, items: bom.items.filter((_, i) => i !== idx) });
  const updateCell = (idx, k, v) => onChange({ ...bom, items: bom.items.map((it, i) => i === idx ? { ...it, [k]: v } : it) });
  const total = bom.items.reduce((s, it) => s + (parseFloat(it.quantity || 0) * parseFloat(it.unit_cost || 0)), 0);
  return (
    <div className="bg-card border rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b bg-slate-50">
        <div className="text-sm font-semibold">Items ({bom.items.length})</div>
        <div className="flex items-center gap-4">
          <div className="text-xs text-muted-foreground">Total</div>
          <div className="text-base font-bold tabular-nums text-primary" data-testid="bom-total-cost">{fmtINRShort(total)}</div>
          {editable && <Button size="sm" variant="outline" onClick={addRow} data-testid="bom-add-row-button"><Plus className="h-4 w-4 mr-1" />Add row</Button>}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b bg-slate-50">
              <th className="text-left px-2 py-2 w-10">#</th>
              <th className="text-left px-2 py-2 w-32">Part no</th>
              <th className="text-left px-2 py-2">Description</th>
              <th className="text-left px-2 py-2 w-28">Make</th>
              <th className="text-left px-2 py-2 w-28">Model</th>
              <th className="text-right px-2 py-2 w-24">Qty</th>
              <th className="text-left px-2 py-2 w-20">Unit</th>
              <th className="text-right px-2 py-2 w-32">Unit cost</th>
              <th className="text-right px-2 py-2 w-32">Amount</th>
              {editable && <th className="w-10"></th>}
            </tr>
          </thead>
          <tbody>
            {bom.items.length === 0 && (
              <tr><td colSpan={editable ? 10 : 9} className="text-center py-8 text-muted-foreground">No items yet. Click "Add row" to start.</td></tr>
            )}
            {bom.items.map((it, i) => {
              const amt = parseFloat(it.quantity || 0) * parseFloat(it.unit_cost || 0);
              return (
                <tr key={i} className="border-b last:border-b-0 hover:bg-slate-50/50" data-testid={`bom-row-${i}`}>
                  <td className="px-2 py-1.5 text-muted-foreground">{i + 1}</td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} value={it.part_no || ""} onChange={(e) => updateCell(i, "part_no", e.target.value)} className="h-8 text-xs font-mono" /></td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} value={it.description} onChange={(e) => updateCell(i, "description", e.target.value)} className="h-8 text-xs" /></td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} value={it.make || ""} onChange={(e) => updateCell(i, "make", e.target.value)} className="h-8 text-xs" /></td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} value={it.model || ""} onChange={(e) => updateCell(i, "model", e.target.value)} className="h-8 text-xs" /></td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} type="number" value={it.quantity} onChange={(e) => updateCell(i, "quantity", e.target.value)} className="h-8 text-xs text-right font-mono" /></td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} value={it.unit} onChange={(e) => updateCell(i, "unit", e.target.value)} className="h-8 text-xs" /></td>
                  <td className="px-2 py-1.5"><Input disabled={!editable} type="number" value={it.unit_cost} onChange={(e) => updateCell(i, "unit_cost", e.target.value)} className="h-8 text-xs text-right font-mono" /></td>
                  <td className="px-2 py-1.5 text-right tabular-nums font-medium">{fmtINRShort(amt)}</td>
                  {editable && <td className="px-2 py-1.5 text-right"><button type="button" onClick={() => removeRow(i)} className="text-rose-600 hover:text-rose-800" data-testid={`bom-remove-row-${i}`}><Trash2 className="h-3.5 w-3.5" /></button></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function BOMs() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState(null);
  const [current, setCurrent] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [rfqOpen, setRfqOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const openId = params.get("id");

  const loadList = useCallback(async () => {
    try { const r = await api.get("/boms"); setList(r.data.items || []); }
    catch (e) { toast.error(errText(e)); setList([]); }
  }, []);
  const loadDetail = useCallback(async (id) => {
    try { const r = await api.get(`/boms/${id}`); setCurrent(r.data); setDirty(false); }
    catch (e) { toast.error(errText(e)); setCurrent(null); }
  }, []);
  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { if (openId) loadDetail(openId); else setCurrent(null); }, [openId, loadDetail]);

  const save = async () => {
    if (!current) return;
    setSaving(true);
    try {
      const r = await api.put(`/boms/${current.id}`, { title: current.title, quotation_id: current.quotation_id, boq_id: current.boq_id, order_id: current.order_id, customer_id: current.customer_id, project_name: current.project_name, notes: current.notes, items: current.items });
      setCurrent(r.data); setDirty(false); loadList();
      toast.success("BOM saved");
    } catch (e) { toast.error(errText(e)); }
    setSaving(false);
  };
  const freeze = async () => {
    try { await api.post(`/boms/${current.id}/freeze`); toast.success("BOM frozen"); loadDetail(current.id); loadList(); }
    catch (e) { toast.error(errText(e)); }
  };

  if (openId && current) {
    const canEdit = current.can?.edit && can("boms.edit");
    return (
      <div data-testid="bom-detail-page">
        <PageHeader eyebrow={current.bom_no} title={current.title} subtitle={`Status ${current.status} • Total ${fmtINRShort(current.total_cost)}${current.quotation ? ` • Linked to ${current.quotation.quotation_no}` : ""}`}>
          <Button variant="outline" onClick={() => setParams({})} data-testid="bom-back-button">Back to list</Button>
          {canEdit && <Button onClick={save} disabled={!dirty || saving} data-testid="bom-save-button"><Save className="h-4 w-4 mr-1.5" />{saving ? "Saving…" : (dirty ? "Save changes" : "Saved")}</Button>}
          {canEdit && current.items.length > 0 && <Button variant="secondary" onClick={freeze} data-testid="bom-freeze-button"><Lock className="h-4 w-4 mr-1.5" />Freeze & snapshot margin</Button>}
          {current.can?.create_rfq && <Button variant="default" onClick={() => setRfqOpen(true)} data-testid="bom-create-rfq-open"><ShoppingCart className="h-4 w-4 mr-1.5" />Create RFQ</Button>}
        </PageHeader>
        <BomEditor bom={current} onChange={(b) => { setCurrent(b); setDirty(true); }} editable={canEdit} />
        {current.quotation && <div className="mt-4"><MarginReportPanel bomId={current.id} /></div>}
        {current.notes && <div className="mt-4 text-xs text-muted-foreground bg-slate-50 border rounded p-3">{current.notes}</div>}
        <CreateRfqDialog open={rfqOpen} onOpenChange={setRfqOpen} bom={current} onCreated={() => { loadList(); loadDetail(current.id); }} />
      </div>
    );
  }

  return (
    <div data-testid="boms-page">
      <PageHeader eyebrow="Phase 3 — Procurement" title="Bill of Materials" subtitle="Engineering parts list that ties quotation line items to purchase RFQs.">
        <Button variant="outline" onClick={loadList} data-testid="boms-refresh-button"><RefreshCcw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("boms.create") && <Button onClick={() => setNewOpen(true)} data-testid="bom-new-button"><Plus className="h-4 w-4 mr-1.5" />New BOM</Button>}
      </PageHeader>
      {list === null ? <Loading /> : list.length === 0 ? (
        <EmptyState icon={Boxes} title="No BOMs yet" text="Create a Bill of Materials by importing a quotation or starting blank." />
      ) : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <table className="w-full text-sm" data-testid="boms-table">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b bg-slate-50">
                <th className="text-left px-4 py-2">BOM</th>
                <th className="text-left px-4 py-2">Title</th>
                <th className="text-left px-4 py-2">Quotation</th>
                <th className="text-right px-4 py-2">Total</th>
                <th className="text-left px-4 py-2">Status</th>
                <th className="text-left px-4 py-2">Updated</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id} className="border-b last:border-b-0 hover:bg-slate-50 cursor-pointer" onClick={() => setParams({ id: String(b.id) })} data-testid={`boms-row-${b.id}`}>
                  <td className="px-4 py-2 font-mono text-xs">{b.bom_no}</td>
                  <td className="px-4 py-2 font-medium">{b.title}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{b.quotation?.quotation_no || "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums font-medium">{fmtINRShort(b.total_cost)}</td>
                  <td className="px-4 py-2"><StatusBadge status={b.status} /></td>
                  <td className="px-4 py-2 text-[11px] text-muted-foreground">{fmtDateTime(b.updated_at)}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <DeleteBinButton entityType="bom" entityId={b.id} label={b.bom_no} onDeleted={loadList} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NewBomDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(id) => { loadList(); setParams({ id: String(id) }); }} />
    </div>
  );
}
