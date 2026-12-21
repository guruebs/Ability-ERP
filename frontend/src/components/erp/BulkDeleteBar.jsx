import React, { useState } from "react";
import { Trash2, AlertTriangle, CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useCanDelete } from "@/lib/canDelete";

/**
 * Floating action bar shown when rows are multi-selected.
 *
 * Only visible to Admin/Management (same gate as the single-row Delete button).
 * On confirm it fires `POST /api/recycle/bulk-delete` and surfaces per-id
 * success/failure so the operator can remove the blocking ones first.
 */
export function BulkDeleteBar({
  entityType, selected, labelFor, onClear, onDeleted, entityLabel = "record",
}) {
  const canDelete = useCanDelete();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const ids = Array.isArray(selected) ? selected : [];
  if (!canDelete) return null;
  if (ids.length === 0) return null;

  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api.post(`/recycle/bulk-delete`, {
        entity_type: entityType,
        ids,
        reason: reason || null,
      });
      setResult(r.data);
      const ok = r.data.deleted?.length || 0;
      const bad = r.data.failed?.length || 0;
      if (ok) toast.success(`${ok} ${entityLabel}${ok === 1 ? "" : "s"} moved to Recycle Bin`);
      if (bad) toast.warning(`${bad} ${entityLabel}${bad === 1 ? "" : "s"} could not be removed`, { duration: 7000 });
      if (!bad) {
        setOpen(false);
        onDeleted?.();
        onClear?.();
      } else {
        onDeleted?.();
      }
    } catch (e) {
      toast.error(e?.response?.data?.detail || e.message || "Bulk delete failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="sticky bottom-3 z-20 mt-3 mx-auto max-w-3xl rounded-full border border-slate-300 bg-white shadow-lg px-4 py-2 flex items-center gap-3"
        data-testid={`bulk-${entityType}-bar`}>
        <Badge className="bg-slate-900 text-white hover:bg-slate-900 tabular">{ids.length} selected</Badge>
        <span className="text-sm text-slate-700 truncate">Move selected {entityLabel}s to the Recycle Bin?</span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onClear} data-testid={`bulk-${entityType}-clear`}>
            <X className="h-4 w-4 mr-1" />Clear
          </Button>
          <Button variant="destructive" size="sm" onClick={() => { setOpen(true); setResult(null); setReason(""); }}
            data-testid={`bulk-${entityType}-delete`}>
            <Trash2 className="h-4 w-4 mr-1.5" />Delete {ids.length}
          </Button>
        </div>
      </div>

      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent className="sm:max-w-xl" data-testid={`bulk-${entityType}-dialog`}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" /> Move {ids.length} {entityLabel}{ids.length === 1 ? "" : "s"} to Recycle Bin?
            </DialogTitle>
            <DialogDescription>
              Each row's own preview rules are respected — rows that still have linked records will be reported back and left untouched.
            </DialogDescription>
          </DialogHeader>

          {!result && (
            <div className="space-y-2">
              <div className="rounded border bg-slate-50 p-2 max-h-40 overflow-y-auto text-xs" data-testid={`bulk-${entityType}-selected-list`}>
                {ids.slice(0, 50).map((id) => (
                  <div key={id} className="truncate">{labelFor ? labelFor(id) : `${entityType} #${id}`}</div>
                ))}
                {ids.length > 50 && <div className="text-muted-foreground">…and {ids.length - 50} more</div>}
              </div>
              <label className="text-xs font-medium text-slate-700" htmlFor={`bulk-${entityType}-reason`}>Reason (optional)</label>
              <Textarea id={`bulk-${entityType}-reason`} rows={3} value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why are these being deleted? (recorded in audit log)"
                data-testid={`bulk-${entityType}-reason`} />
            </div>
          )}

          {result && (
            <div className="space-y-2" data-testid={`bulk-${entityType}-result`}>
              {(result.deleted?.length || 0) > 0 && (
                <div className="rounded border border-emerald-200 bg-emerald-50 p-2 text-sm">
                  <div className="flex items-center gap-1.5 text-emerald-900 font-semibold mb-1">
                    <CheckCircle2 className="h-4 w-4" /> Deleted · {result.deleted.length}
                  </div>
                  <ul className="list-disc ml-5 text-emerald-900 text-xs">
                    {result.deleted.slice(0, 20).map((d) => <li key={d.id}>{d.label || `#${d.id}`}</li>)}
                    {result.deleted.length > 20 && <li className="text-muted-foreground">…and {result.deleted.length - 20} more</li>}
                  </ul>
                </div>
              )}
              {(result.failed?.length || 0) > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2 text-sm">
                  <div className="flex items-center gap-1.5 text-amber-900 font-semibold mb-1">
                    <AlertTriangle className="h-4 w-4" /> Skipped · {result.failed.length}
                  </div>
                  <ul className="ml-1 space-y-1 text-xs text-amber-900">
                    {result.failed.slice(0, 20).map((f) => (
                      <li key={f.id}>
                        <span className="font-mono mr-1">#{f.id}</span>
                        {f.message}
                      </li>
                    ))}
                    {result.failed.length > 20 && <li className="text-muted-foreground">…and {result.failed.length - 20} more</li>}
                  </ul>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              {result ? "Close" : "Cancel"}
            </Button>
            {!result && (
              <Button variant="destructive" onClick={run} disabled={busy} data-testid={`bulk-${entityType}-confirm`}>
                {busy ? "Deleting…" : `Move ${ids.length} to Recycle Bin`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
