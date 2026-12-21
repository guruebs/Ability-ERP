import React, { useEffect, useState } from "react";
import { UploadCloud, FileSpreadsheet, Check, AlertTriangle, Package, ShoppingCart, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { Field } from "@/components/erp/common";

/** Upload BOQ Excel → preview parsed rows → import as a DRAFT BOQ.
 *  Optional ``preset`` seeds title / project / customer / order so callers
 *  like the Work Order Release panel can jump straight to Excel upload
 *  without re-typing context. */
export function BOQUploadDialog({ open, onOpenChange, onImported, preset }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [meta, setMeta] = useState({ title: "", project_name: "", customer_id: "", order_id: "" });
  const [customers, setCustomers] = useState([]);

  useEffect(() => {
    if (!open) return;
    setFile(null); setPreview(null);
    setMeta({
      title: preset?.title || "",
      project_name: preset?.project_name || "",
      customer_id: preset?.customer_id ? String(preset.customer_id) : "",
      order_id: preset?.order_id ? String(preset.order_id) : "",
    });
    api.get("/customers?status=active").then((r) => setCustomers(r.data)).catch(() => setCustomers([]));
  }, [open, preset]);

  const parse = async (f) => {
    if (!f) return;
    setParsing(true); setPreview(null);
    const fd = new FormData(); fd.append("file", f);
    try {
      const r = await api.post("/boq/parse-xlsx", fd, { headers: { "Content-Type": "multipart/form-data" } });
      setPreview(r.data);
      if (!meta.title) setMeta((m) => ({ ...m, title: f.name.replace(/\.[^.]+$/, "") }));
    } catch (e) { toast.error(errText(e)); setFile(null); }
    setParsing(false);
  };

  const doImport = async () => {
    if (!file) { toast.error("Pick a file first"); return; }
    if (!meta.title.trim()) { toast.error("Enter a BOQ title"); return; }
    if (!preview?.rows?.length) { toast.error("Nothing to import"); return; }
    setImporting(true);
    const fd = new FormData();
    fd.append("file", file); fd.append("title", meta.title.trim());
    if (meta.project_name.trim()) fd.append("project_name", meta.project_name.trim());
    if (meta.customer_id) fd.append("customer_id", meta.customer_id);
    if (meta.order_id) fd.append("order_id", meta.order_id);
    try {
      const r = await api.post("/boq/import-xlsx", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success(`BOQ ${r.data.boq_no} created — ${r.data.rows_imported} line(s) imported`);
      onOpenChange(false); onImported?.(r.data);
    } catch (e) { toast.error(errText(e)); }
    setImporting(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="boq-upload-dialog">
        <DialogHeader>
          <DialogTitle>Upload BOM Excel</DialogTitle>
          <DialogDescription>
            Pick a workbook with a <b>Summarized parts list</b> sheet and columns <b>PART NO</b>, <b>DESCRIPTION</b>, <b>MAKE</b>, <b>QTY</b>. Known part numbers auto-link to Inventory.
          </DialogDescription>
        </DialogHeader>

        {!preview && (
          <div className="flex flex-col items-center justify-center border-2 border-dashed rounded-lg p-10 text-center gap-3 bg-muted/20" data-testid="boq-upload-drop">
            <FileSpreadsheet className="h-10 w-10 text-primary" />
            <div className="text-sm text-muted-foreground">Drop a .xlsx here or click to pick</div>
            <Input type="file" accept=".xlsx,.xls" className="max-w-sm" onChange={(e) => { const f = e.target.files?.[0]; setFile(f || null); parse(f); }} data-testid="boq-upload-file" />
            {parsing && <div className="text-sm text-muted-foreground">Parsing workbook…</div>}
          </div>
        )}

        {preview && (
          <>
            <div className="grid md:grid-cols-4 gap-3 bg-muted/20 border rounded p-3 text-sm">
              <div><div className="text-[11px] uppercase text-muted-foreground">Sheet</div><div className="font-medium">{preview.sheet}</div></div>
              <div><div className="text-[11px] uppercase text-muted-foreground">Valid rows</div><div className="font-medium text-emerald-700">{preview.rows.length}</div></div>
              <div><div className="text-[11px] uppercase text-muted-foreground">Blank rows</div><div className="font-medium">{preview.blank_rows || 0}</div></div>
              <div><div className="text-[11px] uppercase text-muted-foreground">Errors</div><div className={`font-medium ${preview.errors?.length ? "text-amber-700" : ""}`}>{preview.errors?.length || 0}</div></div>
            </div>
            <div className="grid md:grid-cols-4 gap-3">
              <Field label="BOQ title" required className="md:col-span-2"><Input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} data-testid="boq-upload-title" /></Field>
              <Field label="Project name"><Input value={meta.project_name} onChange={(e) => setMeta({ ...meta, project_name: e.target.value })} data-testid="boq-upload-project" /></Field>
              <Field label="Customer">
                <select className="w-full border rounded h-9 px-2 text-sm bg-background" value={meta.customer_id || ""} onChange={(e) => setMeta({ ...meta, customer_id: e.target.value })} data-testid="boq-upload-customer">
                  <option value="">(none)</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            </div>

            <div className="text-xs font-semibold uppercase text-muted-foreground">Preview</div>
            <div className="border rounded max-h-64 overflow-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Row</TableHead><TableHead>Part No</TableHead><TableHead>Description</TableHead>
                  <TableHead>Make</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Match</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {preview.rows.map((r) => (
                    <TableRow key={r.row} data-testid={`boq-upload-row-${r.row}`}>
                      <TableCell className="text-xs">{r.row}</TableCell>
                      <TableCell className="font-mono text-xs">{r.part_no || "—"}</TableCell>
                      <TableCell>{r.description}</TableCell>
                      <TableCell>{r.make || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.quantity} {r.unit}</TableCell>
                      <TableCell>{r.inventory_match ? <span className="inline-flex items-center gap-1 text-emerald-700 text-xs"><Check className="h-3 w-3" />Inventory</span> : <span className="text-xs text-muted-foreground">New part</span>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {preview.errors?.length > 0 && (
              <div className="border rounded-md bg-amber-50 border-amber-200 p-3 text-xs">
                <div className="flex items-center gap-1 font-semibold text-amber-800 mb-1"><AlertTriangle className="h-3.5 w-3.5" />Skipped rows</div>
                <ul className="list-disc ml-5 space-y-0.5">
                  {preview.errors.map((e, i) => <li key={i}>Row {e.row} — {e.msg}</li>)}
                </ul>
              </div>
            )}
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          {preview && <Button onClick={() => { setPreview(null); setFile(null); }} variant="ghost" data-testid="boq-upload-reset">Choose a different file</Button>}
          <Button disabled={!preview?.rows?.length || importing} onClick={doImport} data-testid="boq-upload-import">
            <UploadCloud className="h-4 w-4 mr-1.5" />{importing ? "Importing…" : "Create DRAFT BOQ"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/** Material-plan drawer for an approved/submitted BOQ with one-click Generate PR. */
/** Rack / slot pill so Store can pre-stage parts. */
export function LocationPill({ rack, slot, testId }) {
  if (!rack && !slot) return <span className="text-xs text-muted-foreground" data-testid={testId}>Not set</span>;
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border bg-slate-50 text-slate-700 font-mono text-[11px] whitespace-nowrap" data-testid={testId}>
      <MapPin className="h-3 w-3 text-primary" />{rack || "—"} / {slot || "—"}
    </span>
  );
}

export function BOQMaterialPlanDialog({ open, onOpenChange, boqId, canGeneratePR, onPRGenerated }) {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !boqId) return;
    api.get(`/boq/${boqId}/material-plan`).then((r) => setPlan(r.data)).catch((e) => { toast.error(errText(e)); setPlan(null); });
  }, [open, boqId]);

  const gen = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/boq/${boqId}/generate-pr`, { remarks: "Generated from BOQ material plan" });
      toast.success(`Purchase Requisition ${r.data.pr_no} created with ${r.data.short_lines} shortage line(s)`);
      onPRGenerated?.(r.data); onOpenChange(false);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto" data-testid="boq-material-plan">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Package className="h-4 w-4" />Material plan — {plan?.boq_no}</DialogTitle>
          <DialogDescription>Compares each BOQ line against physical stock, other project reservations and open POs.</DialogDescription>
        </DialogHeader>
        {!plan ? <div className="text-sm text-muted-foreground p-4">Loading…</div> : (
          <>
            <div className="grid md:grid-cols-4 gap-3 bg-muted/20 border rounded p-3 text-sm">
              <div><div className="text-[11px] uppercase text-muted-foreground">Lines</div><div className="font-semibold">{plan.totals.lines}</div></div>
              <div><div className="text-[11px] uppercase text-muted-foreground">Short lines</div><div className={`font-semibold ${plan.totals.short_lines ? "text-amber-700" : "text-emerald-700"}`}>{plan.totals.short_lines}</div></div>
              <div><div className="text-[11px] uppercase text-muted-foreground">Unmatched</div><div className="font-semibold">{plan.totals.unmatched}</div></div>
              <div><div className="text-[11px] uppercase text-muted-foreground">Total shortage qty</div><div className="font-semibold">{plan.totals.total_shortage_qty}</div></div>
            </div>
            <div className="border rounded max-h-80 overflow-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>#</TableHead><TableHead>Part No</TableHead><TableHead>Description / Make</TableHead>
                  <TableHead>Rack / Slot</TableHead>
                  <TableHead className="text-right">Required</TableHead>
                  <TableHead className="text-right">Stock</TableHead>
                  <TableHead className="text-right">Free</TableHead>
                  <TableHead className="text-right">On order</TableHead>
                  <TableHead className="text-right">Shortage</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {plan.plan.map((p) => (
                    <TableRow key={p.boq_item_id} data-testid={`mp-row-${p.boq_item_id}`} className={p.net_shortage > 0 ? "bg-amber-50/50" : ""}>
                      <TableCell>{p.line_no}</TableCell>
                      <TableCell className="font-mono text-xs">{p.item_code || "—"}{!p.inventory_match && <span className="ml-1 text-[10px] text-amber-700">(new)</span>}</TableCell>
                      <TableCell>{p.description}{p.make && <span className="text-xs text-muted-foreground"> · {p.make}</span>}</TableCell>
                      <TableCell>{p.inventory_match ? <LocationPill rack={p.rack_number} slot={p.slot_number} testId={`mp-loc-${p.boq_item_id}`} /> : <span className="text-xs text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.required_qty}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.in_stock}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.free_stock}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.on_order}</TableCell>
                      <TableCell className={`text-right tabular-nums font-semibold ${p.net_shortage > 0 ? "text-amber-700" : "text-emerald-700"}`}>{p.net_shortage}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          {canGeneratePR && plan?.status === "APPROVED" && plan.totals.short_lines > 0 && (
            <Button onClick={gen} disabled={busy} data-testid="boq-generate-pr"><ShoppingCart className="h-4 w-4 mr-1.5" />{busy ? "Creating PR…" : "Generate Purchase Requisition"}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
