import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Trash2, RotateCcw, Search, RefreshCw, AlertTriangle, Archive, Download, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useCanDelete } from "@/lib/canDelete";
import { fmtDateTime, timeAgo } from "@/lib/format";
import { PageHeader, EmptyState, Loading } from "@/components/erp/common";

const STATUS_TABS = [
  { key: "ACTIVE", label: "In bin" },
  { key: "RESTORED", label: "Restored" },
  { key: "PURGED", label: "Purged" },
];

export default function RecycleBin() {
  const canDelete = useCanDelete();
  const [types, setTypes] = useState([]);
  const [status, setStatus] = useState("ACTIVE");
  const [type, setType] = useState("all");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [confirm, setConfirm] = useState(null); // {mode: 'restore'|'purge', item}
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [bulkConfirm, setBulkConfirm] = useState(null); // 'restore' | 'purge'
  const [bulkResult, setBulkResult] = useState(null);
  const [policy, setPolicy] = useState(null);
  const [exportDays, setExportDays] = useState(90);

  const loadTypes = useCallback(async () => {
    try {
      const r = await api.get("/recycle/entity-types");
      setTypes(r.data);
    } catch (_) { /* silent */ }
  }, []);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const r = await api.get("/recycle/items", { params: { status, entity_type: type === "all" ? undefined : type, q: q || undefined } });
      setRows(r.data);
      // Drop ids no longer in the current view so the action bar stays accurate
      setSelected((prev) => {
        const ids = new Set((r.data || []).map((x) => x.id));
        const next = new Set();
        prev.forEach((id) => { if (ids.has(id)) next.add(id); });
        return next;
      });
    } catch (e) {
      toast.error(errText(e, "Could not load recycle bin"));
      setRows([]);
    }
  }, [status, type, q]);

  const loadPolicy = useCallback(async () => {
    try {
      const r = await api.get("/recycle/auto-purge/policy");
      setPolicy(r.data);
    } catch (_) { /* silent */ }
  }, []);

  useEffect(() => { loadTypes(); loadPolicy(); }, [loadTypes, loadPolicy]);
  useEffect(() => { load(); }, [load]);

  const toggleAll = () => setSelected((prev) => {
    const next = new Set(prev);
    const ids = (rows || []).map((r) => r.id);
    const allIn = ids.length > 0 && ids.every((id) => next.has(id));
    if (allIn) ids.forEach((id) => next.delete(id));
    else ids.forEach((id) => next.add(id));
    return next;
  });
  const toggleRow = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allOnPageSelected = (rows || []).length > 0 && (rows || []).every((r) => selected.has(r.id));

  const runBulk = async () => {
    if (!bulkConfirm) return;
    const bin_ids = [...selected];
    if (bin_ids.length === 0) return;
    setBusy(true);
    try {
      const r = await api.post(`/recycle/bulk-${bulkConfirm}`, { bin_ids });
      setBulkResult(r.data);
      const okKey = bulkConfirm === "restore" ? "restored" : "purged";
      const ok = r.data[okKey]?.length || 0;
      const bad = r.data.failed?.length || 0;
      if (ok) toast.success(`${ok} record${ok === 1 ? "" : "s"} ${bulkConfirm === "restore" ? "restored" : "permanently removed"}`);
      if (bad) toast.warning(`${bad} skipped`, { duration: 6000 });
      if (!bad) {
        setBulkConfirm(null);
        setBulkResult(null);
        setSelected(new Set());
      }
      load();
    } catch (e) {
      toast.error(errText(e, "Bulk action failed"));
    } finally {
      setBusy(false);
    }
  };

  const exportAudit = () => {
    downloadFile("/recycle/audit.csv", { days: exportDays }, `recycle_audit_${exportDays}d.csv`)
      .catch((e) => toast.error(errText(e, "Export failed")));
  };

  const grouped = useMemo(() => {
    const g = {};
    (types || []).forEach((t) => { (g[t.module] ||= []).push(t); });
    return g;
  }, [types]);

  const doAction = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.mode === "restore") {
        await api.post(`/recycle/${confirm.item.id}/restore`);
        toast.success(`${confirm.item.entity_label} restored`);
      } else {
        await api.post(`/recycle/items/${confirm.item.id}/purge`);
        toast.success(`${confirm.item.entity_label} permanently removed`);
      }
      setConfirm(null);
      load();
    } catch (e) {
      toast.error(errText(e, "Action failed"));
    } finally {
      setBusy(false);
    }
  };

  // One-click restore \u2014 no confirmation; the restored row goes straight
  // back to its live module and the bin row flips to RESTORED.
  const quickRestore = async (item) => {
    try {
      await api.post(`/recycle/${item.id}/restore`);
      toast.success(`${item.entity_label} restored`, {
        description: `Back in the ${item.entity_module} module.`,
      });
      load();
    } catch (e) {
      toast.error(errText(e, "Restore failed"));
    }
  };

  if (!canDelete) {
    return (
      <div className="max-w-lg mx-auto mt-16 text-center" data-testid="recycle-access-denied">
        <AlertTriangle className="h-10 w-10 text-amber-600 mx-auto" />
        <h2 className="text-xl font-semibold mt-3">Restricted area</h2>
        <p className="text-sm text-muted-foreground mt-1">Only System Administrator or Management can open the Recycle Bin.</p>
      </div>
    );
  }

  return (
    <div data-testid="recycle-bin-page">
      <PageHeader eyebrow="Administration" title="Recycle Bin"
        subtitle="Deleted records stay here until restored or permanently purged. Restoration reverses the delete.">
        <div className="flex items-center gap-2">
          <Input type="number" min={1} max={365} value={exportDays}
            onChange={(e) => setExportDays(e.target.value)}
            className="w-20 h-9 text-sm tabular-nums" data-testid="recycle-export-days"
            aria-label="Audit log days window" />
          <span className="text-xs text-muted-foreground">days</span>
          <Button variant="outline" onClick={exportAudit} data-testid="recycle-export">
            <Download className="h-4 w-4 mr-1.5" />Export audit CSV
          </Button>
          <Button variant="outline" onClick={() => { load(); loadPolicy(); }} data-testid="recycle-refresh">
            <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
          </Button>
        </div>
      </PageHeader>

      {policy && (
        <div className={`rounded-lg border px-4 py-2.5 mb-4 flex items-center gap-2 text-sm ${policy.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-slate-200 bg-slate-50 text-slate-700"}`}
          data-testid="recycle-policy-strip">
          <Clock className="h-4 w-4" />
          {policy.enabled ? (
            <span><b>Auto-purge is on.</b> Bin rows older than <b>{policy.days} days</b> are permanently removed by the daily housekeeping job.</span>
          ) : (
            <span>Auto-purge is disabled. Admin can enable it from System Configuration \u2192 Recycle Bin.</span>
          )}
          <span className="ml-auto text-xs text-muted-foreground">Set from System Configuration</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4" data-testid="recycle-status-tabs">
        {STATUS_TABS.map((s) => (
          <Button key={s.key} variant={status === s.key ? "default" : "outline"} size="sm"
            onClick={() => setStatus(s.key)} data-testid={`recycle-tab-${s.key.toLowerCase()}`}>
            {s.label}
          </Button>
        ))}
      </div>

      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search by label…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="recycle-search" />
        </div>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="md:w-72" data-testid="recycle-type-filter"><SelectValue placeholder="All entity types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All entity types</SelectItem>
            {Object.entries(grouped).map(([module, items]) => (
              <React.Fragment key={module}>
                <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{module}</div>
                {items.map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}
              </React.Fragment>
            ))}
          </SelectContent>
        </Select>
      </div>

      {rows === null ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={Archive} title="Nothing here"
          text={status === "ACTIVE" ? "No deleted records waiting to be restored or purged." : `No ${status.toLowerCase()} records to show.`} />
      ) : (
        <div className="border rounded-lg bg-white" data-testid="recycle-table">
          <Table>
            <TableHeader>
              <TableRow>
                {status === "ACTIVE" && (
                  <TableHead className="w-10">
                    <Checkbox checked={allOnPageSelected} onCheckedChange={toggleAll}
                      aria-label="Select all on this page" data-testid="recycle-select-all" />
                  </TableHead>
                )}
                <TableHead>Module</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Label</TableHead>
                <TableHead>Deleted by</TableHead>
                <TableHead>When</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="text-right"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} data-testid={`recycle-row-${r.id}`}
                  className={selected.has(r.id) ? "bg-red-50/40" : ""}>
                  {status === "ACTIVE" && (
                    <TableCell>
                      <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggleRow(r.id)}
                        aria-label={`Select ${r.entity_label}`} data-testid={`recycle-select-${r.id}`} />
                    </TableCell>
                  )}
                  <TableCell><Badge variant="outline" className="font-normal">{r.entity_module}</Badge></TableCell>
                  <TableCell className="text-sm">{r.entity_type_label}</TableCell>
                  <TableCell className="font-medium">{r.entity_label}</TableCell>
                  <TableCell className="text-sm">{r.deleted_by_name || "\u2014"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground" title={fmtDateTime(r.deleted_at)}>{timeAgo(r.deleted_at)}</TableCell>
                  <TableCell className="text-sm text-slate-600 max-w-[260px] truncate" title={r.delete_reason || ""}>{r.delete_reason || "\u2014"}</TableCell>
                  <TableCell className="text-right">
                    {status === "ACTIVE" ? (
                      <div className="flex items-center gap-1 justify-end">
                        <Button variant="outline" size="sm" onClick={() => quickRestore(r)}
                          data-testid={`recycle-restore-${r.id}`}>
                          <RotateCcw className="h-4 w-4 mr-1" />Restore
                        </Button>
                        <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => setConfirm({ mode: "purge", item: r })}
                          data-testid={`recycle-purge-${r.id}`}>
                          <Trash2 className="h-4 w-4 mr-1" />Purge
                        </Button>
                      </div>
                    ) : status === "RESTORED" ? (
                      <Badge variant="outline" className="text-emerald-700 border-emerald-200">Restored</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">{status}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!confirm} onOpenChange={(v) => { if (!busy && !v) setConfirm(null); }}>
        <DialogContent data-testid="recycle-confirm-dialog">
          <DialogHeader>
            <DialogTitle className={confirm?.mode === "purge" ? "text-red-700" : ""}>
              {confirm?.mode === "restore" ? "Restore this record?" : "Permanently remove?"}
            </DialogTitle>
            <DialogDescription>
              <span className="font-semibold">{confirm?.item?.entity_label}</span>
              {confirm?.mode === "restore"
                ? " will be moved back into its normal list and become usable again."
                : " will be gone for good. This cannot be undone."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy}>Cancel</Button>
            <Button variant={confirm?.mode === "purge" ? "destructive" : "default"} onClick={doAction} disabled={busy}
              data-testid="recycle-confirm-button">
              {busy ? "Working…" : (confirm?.mode === "restore" ? "Restore" : "Permanently remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {status === "ACTIVE" && selected.size > 0 && (
        <div className="sticky bottom-3 z-20 mt-3 mx-auto max-w-3xl rounded-full border border-slate-300 bg-white shadow-lg px-4 py-2 flex items-center gap-3"
          data-testid="recycle-bulk-bar">
          <Badge className="bg-slate-900 text-white hover:bg-slate-900 tabular">{selected.size} selected</Badge>
          <span className="text-sm text-slate-700 truncate">Rows span every module in view \u2014 the action runs on all selected.</span>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}
              data-testid="recycle-bulk-clear">Clear</Button>
            <Button variant="outline" size="sm" onClick={() => { setBulkConfirm("restore"); setBulkResult(null); }}
              data-testid="recycle-bulk-restore">
              <RotateCcw className="h-4 w-4 mr-1.5" />Restore {selected.size}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => { setBulkConfirm("purge"); setBulkResult(null); }}
              data-testid="recycle-bulk-purge">
              <Trash2 className="h-4 w-4 mr-1.5" />Purge {selected.size}
            </Button>
          </div>
        </div>
      )}

      <Dialog open={!!bulkConfirm} onOpenChange={(v) => { if (!busy && !v) { setBulkConfirm(null); setBulkResult(null); } }}>
        <DialogContent className="sm:max-w-xl" data-testid="recycle-bulk-dialog">
          <DialogHeader>
            <DialogTitle className={bulkConfirm === "purge" ? "text-red-700" : ""}>
              {bulkConfirm === "restore"
                ? `Restore ${selected.size} record${selected.size === 1 ? "" : "s"}?`
                : `Permanently remove ${selected.size} record${selected.size === 1 ? "" : "s"}?`}
            </DialogTitle>
            <DialogDescription>
              {bulkConfirm === "restore"
                ? "Every selected row will move back into its live module. Rows whose entity type is unknown or whose snapshot is corrupted will be skipped."
                : "Every selected row will be gone for good. This cannot be undone."}
            </DialogDescription>
          </DialogHeader>
          {bulkResult && (
            <div className="space-y-2 text-sm" data-testid="recycle-bulk-result">
              {(bulkResult.restored?.length || bulkResult.purged?.length || 0) > 0 && (
                <div className="rounded border border-emerald-200 bg-emerald-50 p-2">
                  Done: {(bulkResult.restored || bulkResult.purged).length} row(s).
                </div>
              )}
              {(bulkResult.failed?.length || 0) > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2">
                  <div className="font-semibold mb-1">Skipped: {bulkResult.failed.length}</div>
                  <ul className="ml-4 list-disc text-xs">
                    {bulkResult.failed.slice(0, 20).map((f) => <li key={f.bin_id}>#{f.bin_id} \u2014 {f.message}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setBulkConfirm(null); setBulkResult(null); }} disabled={busy}>
              {bulkResult ? "Close" : "Cancel"}
            </Button>
            {!bulkResult && (
              <Button variant={bulkConfirm === "purge" ? "destructive" : "default"} onClick={runBulk} disabled={busy}
                data-testid="recycle-bulk-confirm">
                {busy ? "Working\u2026" : (bulkConfirm === "restore" ? `Restore ${selected.size}` : `Purge ${selected.size}`)}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
