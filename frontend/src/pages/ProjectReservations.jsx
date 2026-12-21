import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Package, RefreshCw, Search, Filter, Boxes, AlertTriangle, ArrowRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { LocationPill } from "@/components/erp/BOQUploadDialog";

function ReserveDialog({ open, onOpenChange, row, onDone }) {
  const [qty, setQty] = useState("");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && row) { setQty(Math.min(row.pending_qty, row.free_stock_for_this_project) || ""); setRemarks(""); } }, [open, row]);
  const go = async (verb) => {
    const n = Number(qty);
    if (!(n > 0)) { toast.error("Enter a positive quantity"); return; }
    setBusy(true);
    try {
      await api.post(`/project-reservations/${row.id}/${verb}`, { qty: n, remarks });
      const label = verb === "reserve" ? "Reserved" : verb === "release" ? "Released" : "Issued";
      toast.success(`${label} ${n} ${row.unit}`);
      onOpenChange(false); onDone?.();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  if (!row) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="reserve-dialog">
        <DialogHeader>
          <DialogTitle>{row.description}</DialogTitle>
          <DialogDescription>Project {row.project_name || "General"} · {row.item_code || "no code"} · {row.make || "—"}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 border rounded-lg bg-muted/30 p-3 text-sm">
          <KV label="Required" value={`${row.required_qty} ${row.unit}`} />
          <KV label="Already reserved" value={`${row.reserved_qty} ${row.unit}`} />
          <KV label="Already issued" value={`${row.issued_qty} ${row.unit}`} />
          <KV label="In store" value={`${row.in_stock} ${row.unit}`} />
          <KV label="Free for this project" value={`${row.free_stock_for_this_project} ${row.unit}`} />
          <KV label="Shortage" value={`${row.shortage_qty} ${row.unit}`} />
          <KV label="Store location (Rack / Slot)" value={<LocationPill rack={row.rack_number} slot={row.slot_number} testId="reserve-dialog-location" />} />
        </div>
        <Field label="Quantity" required><Input type="number" min="0" value={qty} onChange={(e) => setQty(e.target.value)} data-testid="reserve-qty" /></Field>
        <Field label="Remarks / production job"><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="reserve-remarks" placeholder="e.g. Production job #42" /></Field>
        <DialogFooter className="flex-wrap">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="outline" onClick={() => go("release")} disabled={busy || !row.reserved_qty} data-testid="reserve-release-btn">Release</Button>
          <Button variant="outline" onClick={() => go("issue")} disabled={busy || !row.reserved_qty || !row.inventory_item_id} className="text-emerald-700 border-emerald-300 hover:bg-emerald-50" data-testid="reserve-issue-btn">Issue to production</Button>
          <Button onClick={() => go("reserve")} disabled={busy || !row.inventory_item_id} data-testid="reserve-reserve-btn">Reserve</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ProjectReservations() {
  const [sp, setSp] = useSearchParams();
  const boqFilterId = sp.get("boq") ? Number(sp.get("boq")) : null;
  const [data, setData] = useState(null);
  const [q, setQ] = useState("");
  const [shortageOnly, setShortageOnly] = useState(false);
  const [dialog, setDialog] = useState(null);

  const load = useCallback(async () => {
    setData(null);
    try {
      const r = await api.get("/project-reservations", { params: { q: q || undefined, with_shortage_only: shortageOnly || undefined } });
      setData(r.data);
    } catch (e) { toast.error(errText(e)); setData({ projects: [], totals: { rows: 0, short_rows: 0 } }); }
  }, [q, shortageOnly]);
  useEffect(() => { load(); }, [load]);

  const projects = React.useMemo(() => {
    if (!data) return [];
    if (!boqFilterId) return data.projects;
    return data.projects.filter((g) => g.boq_id === boqFilterId);
  }, [data, boqFilterId]);
  const boqMeta = projects[0];

  return (
    <div>
      <PageHeader eyebrow="Stores" title="Project Reservations" subtitle="Reserve, release and track material allocated to each project. Rows are created automatically when a BOQ is approved.">
        <Button variant="outline" onClick={load} data-testid="res-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>
      {boqFilterId && (
        <div className="mb-4 rounded-lg border bg-primary/5 border-primary/30 px-3 py-2 flex items-center justify-between gap-3" data-testid="res-boq-filter">
          <div className="text-sm">
            <span className="font-semibold">Issuing material against {boqMeta ? <span className="font-mono">{boqMeta.boq_no || `BOQ #${boqFilterId}`}</span> : `BOQ #${boqFilterId}`}</span>
            {boqMeta?.project_name && <span className="text-muted-foreground"> · {boqMeta.project_name}</span>}
          </div>
          <Button size="sm" variant="ghost" onClick={() => { const n = new URLSearchParams(sp); n.delete("boq"); setSp(n); }} data-testid="res-boq-filter-clear">
            <X className="h-4 w-4 mr-1" />Show all projects
          </Button>
        </div>
      )}
      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search part, description, project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="res-search" /></div>
        <label className="flex items-center gap-2 text-sm px-3 border rounded" data-testid="res-shortage-only">
          <Checkbox checked={shortageOnly} onCheckedChange={(v) => setShortageOnly(!!v)} /><Filter className="h-3 w-3" />Show only lines with shortage
        </label>
      </div>
      {data === null ? <Loading /> : projects.length === 0 ? (
        <EmptyState icon={Package} title={boqFilterId ? "No reservations for this BOQ" : "No reservations yet"} text={boqFilterId ? "This BOQ has no project reservations. If it was just approved, give it a moment and refresh." : "Approve a BOQ in Engineering and the material lines will appear here for Store confirmation."} />
      ) : (
        <div className="space-y-6">
          {projects.map((g) => (
            <div key={`${g.order_id}_${g.boq_id}`} className="border rounded-lg bg-white" data-testid={`res-project-${g.boq_id || g.order_id || "gen"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b bg-muted/30">
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Project</div>
                  <div className="font-semibold flex items-center gap-2"><Boxes className="h-4 w-4 text-primary" />{g.project_name}</div>
                </div>
                <div className="grid grid-cols-4 gap-3 text-xs">
                  <KV label="Required" value={g.required} />
                  <KV label="Reserved" value={<span className="text-emerald-700 font-semibold">{g.reserved}</span>} />
                  <KV label="Issued" value={g.issued} />
                  <KV label="Shortage" value={<span className={g.shortage > 0 ? "text-amber-700 font-semibold" : ""}>{g.shortage}</span>} />
                </div>
              </div>
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Part No</TableHead><TableHead>Description / Make</TableHead>
                  <TableHead>Rack / Slot</TableHead>
                  <TableHead className="text-right">Required</TableHead>
                  <TableHead className="text-right">Reserved</TableHead>
                  <TableHead className="text-right">Issued</TableHead>
                  <TableHead className="text-right">Free in store</TableHead>
                  <TableHead className="text-right">Shortage</TableHead>
                  <TableHead></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {g.rows.map((r) => (
                    <TableRow key={r.id} data-testid={`res-row-${r.id}`} className={r.shortage_qty > 0 ? "bg-amber-50/40" : ""}>
                      <TableCell className="font-mono text-xs">{r.item_code || "—"}{!r.inventory_item_id && <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] text-amber-700"><AlertTriangle className="h-2.5 w-2.5" />no inventory link</span>}</TableCell>
                      <TableCell>{r.description}{r.make && <span className="text-xs text-muted-foreground"> · {r.make}</span>}</TableCell>
                      <TableCell>{r.inventory_item_id ? <LocationPill rack={r.rack_number} slot={r.slot_number} testId={`res-loc-${r.id}`} /> : <span className="text-xs text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.required_qty} {r.unit}</TableCell>
                      <TableCell className="text-right tabular-nums"><span className={r.reserved_qty > 0 ? "text-emerald-700 font-medium" : "text-muted-foreground"}>{r.reserved_qty}</span></TableCell>
                      <TableCell className="text-right tabular-nums">{r.issued_qty}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.free_stock_for_this_project}</TableCell>
                      <TableCell className={`text-right tabular-nums font-medium ${r.shortage_qty > 0 ? "text-amber-700" : "text-emerald-700"}`}>{r.shortage_qty}</TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setDialog(r)} disabled={!r.inventory_item_id && r.reserved_qty === 0} data-testid={`res-manage-${r.id}`}>Manage<ArrowRight className="h-3 w-3 ml-1" /></Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ))}
        </div>
      )}
      <ReserveDialog open={!!dialog} onOpenChange={(v) => !v && setDialog(null)} row={dialog} onDone={load} />
    </div>
  );
}
