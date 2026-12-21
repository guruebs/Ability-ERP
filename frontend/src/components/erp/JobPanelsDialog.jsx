import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, CheckCircle2, Hash, Factory, X, Package, PackageCheck, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { Field, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

/**
 * Job-level panel manager.
 *  - Plan N finished panels for the job (operator just picks the count; the
 *    actual finished serial is MINTED SERVER-SIDE at finish time).
 *  - Allocate component serial numbers (manually captured on GRN) to each panel.
 *  - Mark a panel as finished: the server auto-generates the unique FG serial
 *    using the FG numbering config (global default or per-item override) with
 *    a concurrency-safe counter. Clients cannot override the finished serial.
 */
export function JobPanelsDialog({ job, open, onOpenChange, onChanged }) {
  const [panels, setPanels] = useState(null);
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [selectedPanel, setSelectedPanel] = useState(null);
  const [required, setRequired] = useState(null);

  const load = useCallback(async () => {
    if (!job?.id) return;
    try {
      const [p, r] = await Promise.all([
        api.get(`/production-jobs/${job.id}/panels`),
        api.get(`/production-jobs/${job.id}/required-components`).catch(() => ({ data: null })),
      ]);
      setPanels(p.data.items || []);
      setRequired(r.data);
    } catch (e) { toast.error(errText(e)); setPanels([]); }
  }, [job?.id]);

  useEffect(() => { if (open) load(); }, [open, load]);

  const createPanels = async () => {
    setBusy(true);
    try {
      await api.post(`/production-jobs/${job.id}/panels`, { count: Math.max(1, Number(count || 1)) });
      toast.success(`${count} panel(s) added`);
      await load();
      onChanged?.();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
        <DialogContent className="sm:max-w-5xl max-h-[92vh] overflow-y-auto" data-testid="job-panels-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Factory className="h-5 w-5 text-primary" /> Panels & serial allocation · {job?.job_no}
            </DialogTitle>
            <DialogDescription>
              Each finished unit gets its own panel row. Allocate component serials, then mark the panel as finished
              — the server mints a unique finished-goods serial automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-end gap-2 mb-3">
            <Field label="Create more panels">
              <Input type="number" min="1" max="100" value={count} onChange={(e) => setCount(e.target.value)} className="w-28" data-testid="panels-count" />
            </Field>
            <Button onClick={createPanels} disabled={busy} data-testid="panels-add"><Plus className="h-4 w-4 mr-1.5" />Add panels</Button>
          </div>

          {required && required.components && required.components.length > 0 && (
            <div className="border border-[hsl(188_60%_80%)] bg-[hsl(188_90%_96%)] rounded-lg p-3 mb-3" data-testid="required-components-panel">
              <div className="flex items-center gap-2 mb-2">
                <Hash className="h-4 w-4 text-[hsl(188_78%_24%)]" />
                <div className="text-xs font-semibold uppercase tracking-wide text-[hsl(188_78%_24%)]">BOM-driven required components</div>
                {required.bom_no && <span className="text-[11px] text-muted-foreground">· from {required.bom_no}</span>}
                <span className="ml-auto text-[11px] text-muted-foreground">{required.panels_count} panel{required.panels_count === 1 ? "" : "s"}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs" data-testid="required-components-table">
                  <thead className="text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left py-1 pr-2 font-medium">Component</th>
                      <th className="text-right py-1 px-2 font-medium">Per panel</th>
                      <th className="text-right py-1 px-2 font-medium">Required</th>
                      <th className="text-right py-1 px-2 font-medium">Allocated</th>
                      <th className="text-right py-1 pl-2 font-medium">Still pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {required.components.map((c) => {
                      return (
                        <tr key={c.component_item_id} className="border-b last:border-0" data-testid={`required-row-${c.component_item_id}`}>
                          <td className="py-1.5 pr-2">
                            <div className="font-medium">{c.item_code}</div>
                            <div className="text-[10px] text-muted-foreground truncate max-w-xs">{c.item_name}</div>
                          </td>
                          <td className="text-right tabular-nums py-1.5 px-2">{c.per_panel ?? "—"}</td>
                          <td className="text-right tabular-nums py-1.5 px-2 font-medium">{c.required_total || "—"}</td>
                          <td className="text-right tabular-nums py-1.5 px-2 text-muted-foreground">{c.allocated_total}</td>
                          <td className="text-right tabular-nums py-1.5 pl-2">
                            {c.warning ? (
                              <span className="text-amber-700 text-[10px]" title={c.warning}>uneven split</span>
                            ) : c.pending_total === 0 ? (
                              <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 text-[10px]">Done</Badge>
                            ) : (
                              <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[10px]">{c.pending_total}</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!panels ? <Loading /> : panels.length === 0 ? (
            <div className="rounded border bg-slate-50 p-6 text-center text-sm text-muted-foreground">
              No panels planned yet. Add the first one above.
            </div>
          ) : (
            <div className="border rounded-lg bg-white overflow-hidden">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Finished serial</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Components allocated</TableHead>
                  <TableHead className="text-right"></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {panels.map((p) => (
                    <TableRow key={p.id} data-testid={`panel-row-${p.id}`}>
                      <TableCell>{p.panel_no}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {p.finished_serial_text || (
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <Lock className="h-3 w-3" /> auto on finish
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px]">{p.status}</Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {(p.allocations?.length) ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" className="h-7 px-2"
                          onClick={() => setSelectedPanel(p)}
                          data-testid={`panel-open-${p.id}`}><Package className="h-3 w-3 mr-1" />Allocate / finish</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {selectedPanel && (
        <PanelDetailDialog panel={selectedPanel}
          onClose={() => setSelectedPanel(null)}
          onChanged={() => { load(); onChanged?.(); }} />
      )}
    </>
  );
}

function PanelDetailDialog({ panel, onClose, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [trackedIds, setTrackedIds] = useState([]);
  const [compItemId, setCompItemId] = useState("");
  const [availableSerials, setAvailableSerials] = useState([]);
  const [pickedSerials, setPickedSerials] = useState([]);
  const [finishedItemId, setFinishedItemId] = useState(panel.finished_item_id || "");
  const [fgPreview, setFgPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/production-jobs/panels/${panel.id}`);
      setDetail(r.data);
      setFinishedItemId(r.data.finished_item_id || "");
    } catch (e) { toast.error(errText(e)); }
  }, [panel.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get(`/inventory/serials/config/tracked-items`).then((r) => setTrackedIds(r.data || []));
  }, []);

  // Preview the next auto-generated FG serial for the chosen finished item.
  useEffect(() => {
    if (!finishedItemId) { setFgPreview(null); return; }
    api.get(`/fg-numbering/item/${finishedItemId}`)
      .then((r) => setFgPreview(r.data))
      .catch(() => setFgPreview(null));
  }, [finishedItemId]);

  const fetchAvailable = async (iid) => {
    try {
      const r = await api.get(`/inventory/serials`, { params: { item_id: iid, status: "IN_STOCK", limit: 500 } });
      setAvailableSerials(r.data || []);
    } catch (e) { setAvailableSerials([]); }
  };

  useEffect(() => {
    setPickedSerials([]);
    if (compItemId) fetchAvailable(compItemId);
    else setAvailableSerials([]);
  }, [compItemId]);

  const togglePick = (sid) => setPickedSerials((cur) =>
    cur.includes(sid) ? cur.filter((x) => x !== sid) : [...cur, sid]
  );

  const allocate = async () => {
    if (!compItemId || pickedSerials.length === 0) {
      toast.error("Select component & serials"); return;
    }
    setBusy(true);
    try {
      await api.post(`/production-jobs/panels/${panel.id}/allocate`, {
        allocations: [{ component_item_id: Number(compItemId), serial_ids: pickedSerials }],
      });
      toast.success(`${pickedSerials.length} serial(s) allocated`);
      setPickedSerials([]);
      setCompItemId("");
      await load();
      onChanged?.();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  const deallocate = async (allocId) => {
    try {
      await api.post(`/production-jobs/panels/${panel.id}/deallocate`, { allocation_ids: [allocId] });
      toast.success("Serial released"); await load(); onChanged?.();
    } catch (e) { toast.error(errText(e)); }
  };

  const bindFinishedItem = async () => {
    if (!finishedItemId) { toast.error("Enter an inventory item id first"); return; }
    try {
      await api.patch(`/production-jobs/panels/${panel.id}`, { finished_item_id: Number(finishedItemId) });
      toast.success("Finished item linked");
      await load();
    } catch (e) { toast.error(errText(e)); }
  };

  const finish = async () => {
    if (!finishedItemId) { toast.error("Link the finished item first"); return; }
    setBusy(true);
    try {
      // Server generates the FG serial strictly — no client override.
      const r = await api.post(`/production-jobs/panels/${panel.id}/finish`, { auto_consume: true });
      toast.success(`Panel finished · auto serial ${r.data.finished_serial_text}`);
      onChanged?.(); onClose?.();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose?.(); }}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="panel-detail-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackageCheck className="h-5 w-5 text-primary" /> Panel {panel.panel_no} · {panel.finished_serial_text || "auto on finish"}
          </DialogTitle>
          <DialogDescription>Pick component serials from available stock. When built, finish the panel — the server mints the auto-generated finished-goods serial.</DialogDescription>
        </DialogHeader>

        {!detail ? <Loading /> : (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="border rounded p-3 bg-slate-50">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">Allocate components</div>
                <Field label="Component item id">
                  <Input value={compItemId} onChange={(e) => setCompItemId(e.target.value)} placeholder="e.g. 42" data-testid="panel-comp-id" />
                </Field>
                <div className="text-[11px] text-muted-foreground mb-1">Tracked items: {trackedIds.join(", ") || "—"}</div>
                {availableSerials.length > 0 && (
                  <div className="max-h-40 overflow-y-auto border rounded bg-white" data-testid="panel-available-serials">
                    {availableSerials.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 px-2 py-1 border-b last:border-0 text-sm cursor-pointer">
                        <input type="checkbox" checked={pickedSerials.includes(s.id)} onChange={() => togglePick(s.id)} />
                        <span className="font-mono text-xs">{s.serial_no}</span>
                      </label>
                    ))}
                  </div>
                )}
                <Button size="sm" className="mt-2 w-full" onClick={allocate} disabled={busy || !pickedSerials.length} data-testid="panel-allocate-btn">
                  Allocate {pickedSerials.length} serial(s)
                </Button>
              </div>

              <div className="border rounded p-3 bg-slate-50">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">Finish this panel</div>
                <Field label="Finished item inventory id (required)">
                  <div className="flex gap-2">
                    <Input value={finishedItemId} onChange={(e) => setFinishedItemId(e.target.value)} placeholder="Link inventory item" data-testid="panel-finished-item" disabled={detail.status === "COMPLETED"} />
                    {!detail.finished_item_id && (
                      <Button size="sm" variant="outline" onClick={bindFinishedItem} disabled={busy || !finishedItemId} data-testid="panel-bind-finished-item">Link</Button>
                    )}
                  </div>
                </Field>
                <div className="rounded border bg-white px-3 py-2 mt-2" data-testid="fg-serial-preview">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5 flex items-center gap-1">
                    <Lock className="h-3 w-3" /> Auto-generated finished serial (locked)
                  </div>
                  <div className="font-mono text-sm text-primary" data-testid="fg-serial-preview-text">
                    {detail.finished_serial_text || (fgPreview ? fgPreview.preview : "— (link finished item to preview)")}
                  </div>
                  {fgPreview && !detail.finished_serial_text && (
                    <div className="text-[10px] text-muted-foreground mt-0.5">
                      Pattern {fgPreview.pattern} · resets {String(fgPreview.reset).toLowerCase()} · {fgPreview.is_override ? "item override" : "global default"}
                    </div>
                  )}
                </div>
                <Button size="sm" className="mt-2 w-full bg-emerald-600 hover:bg-emerald-700" onClick={finish} disabled={busy || detail.status === "COMPLETED" || !detail.finished_item_id} data-testid="panel-finish-btn">
                  <CheckCircle2 className="h-4 w-4 mr-1" />Mark panel finished (auto serial)
                </Button>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Components inside this panel</div>
              {(detail.allocations || []).length === 0 ? (
                <div className="text-xs text-muted-foreground">No components allocated yet.</div>
              ) : (
                <div className="border rounded bg-white overflow-hidden">
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Serial</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right"></TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {detail.allocations.map((a) => (
                        <TableRow key={a.id} data-testid={`panel-alloc-row-${a.id}`}>
                          <TableCell>{a.component_item_code} · {a.component_item_name}</TableCell>
                          <TableCell className="font-mono text-xs">{a.serial_no}</TableCell>
                          <TableCell><Badge variant="outline">{a.serial_status}</Badge></TableCell>
                          <TableCell className="text-right">
                            {!a.is_consumed && (
                              <Button size="sm" variant="ghost" className="h-7 px-2 text-red-700 hover:bg-red-50" onClick={() => deallocate(a.id)} data-testid={`panel-dealloc-${a.id}`}>
                                <X className="h-3 w-3 mr-1" />Release
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
