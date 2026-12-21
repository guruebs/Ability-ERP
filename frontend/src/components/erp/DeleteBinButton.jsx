import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Trash2, AlertTriangle, ListChecks, Link2, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useCanDelete } from "@/lib/canDelete";

/**
 * Reusable soft-delete trigger: shown only to Admin/Management users.
 *
 * On open the component calls `GET /recycle/preview/{type}/{id}` so the
 * dialog always tells the operator *before* they type a reason:
 *   - what blocking records will stop the delete,
 *   - what owned/housekeeping rows will be cascade-removed,
 *   - what soft back-links will be un-wired and restored on undo.
 */
export function DeleteBinButton({
  entityType, entityId, label, onDeleted,
  size = "sm", variant = "ghost", iconOnly = true, testIdPrefix,
}) {
  const canDelete = useCanDelete();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);

  const tid = testIdPrefix || `delete-${entityType}-${entityId}`;

  const loadPreview = useCallback(async () => {
    setPreview(null); setPreviewError(null);
    try {
      const r = await api.get(`/recycle/preview/${entityType}/${entityId}`);
      setPreview(r.data);
    } catch (e) {
      setPreviewError(errText(e));
    }
  }, [entityType, entityId]);

  useEffect(() => { if (open) loadPreview(); }, [open, loadPreview]);

  if (!canDelete) return null;

  const openDialog = (e) => {
    e?.stopPropagation?.();
    setReason("");
    setOpen(true);
  };

  const doDelete = async () => {
    setBusy(true);
    try {
      const r = await api.delete(`/recycle/${entityType}/${entityId}`, { data: { reason: reason || null } });
      const binId = r?.data?.bin_id;
      // 10-second window for one-click undo. We never block on this; even if
      // the user ignores the toast the row stays in the bin page for later.
      toast.success(`${label || "Record"} moved to Recycle Bin`, {
        duration: 10000,
        action: binId ? {
          label: "Undo",
          onClick: async () => {
            try {
              await api.post(`/recycle/${binId}/restore`);
              toast.success(`${label || "Record"} restored`);
              onDeleted?.();
            } catch (err) {
              toast.error(errText(err, "Undo failed"));
            }
          },
        } : undefined,
      });
      setOpen(false);
      onDeleted?.();
    } catch (e) {
      const d = e?.response?.data?.detail;
      if (e?.response?.status === 409 && d && typeof d === "object" && Array.isArray(d.blockers)) {
        setPreview((p) => ({ ...(p || {}), can_delete: false, blockers: d.blockers }));
      } else {
        toast.error((typeof d === "string" ? d : d?.message) || e.message || "Delete failed");
      }
    } finally {
      setBusy(false);
    }
  };

  const blocked = !!preview && preview.can_delete === false;

  return (
    <>
      <Button variant={variant} size={size} onClick={openDialog} data-testid={`${tid}-button`}
        className="text-red-600 hover:text-red-700 hover:bg-red-50"
        aria-label={`Delete ${label || entityType}`}>
        <Trash2 className="h-4 w-4" />
        {!iconOnly && <span className="ml-1.5">Delete</span>}
      </Button>

      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent data-testid={`${tid}-dialog`} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" /> Move to Recycle Bin?
            </DialogTitle>
            <DialogDescription>
              <span className="font-semibold text-slate-800">{label || preview?.label || `${entityType} #${entityId}`}</span>{" "}
              will be hidden from normal views. A System Administrator or Management user can restore it from the Recycle Bin.
            </DialogDescription>
          </DialogHeader>

          {previewError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900" data-testid={`${tid}-preview-error`}>
              Could not load the delete preview: {previewError}
            </div>
          )}

          {!preview && !previewError && (
            <div className="h-20 rounded border bg-slate-50 animate-pulse" />
          )}

          {preview && blocked && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm" data-testid={`${tid}-blockers`}>
              <div className="font-semibold text-amber-900 mb-1">Cannot delete — linked to other records</div>
              <div className="text-amber-800 mb-2">Open each segment below, remove or re-assign the linked rows, then try again:</div>
              <ul className="grid gap-1 sm:grid-cols-2">
                {preview.blockers.map((b, i) => (
                  <li key={i} className="flex items-center gap-2 text-amber-900">
                    <Link2 className="h-3 w-3 shrink-0" />
                    {b.link_path ? (
                      <Link
                        to={b.link_path}
                        onClick={() => setOpen(false)}
                        className="font-medium underline decoration-amber-700/40 hover:decoration-amber-700 inline-flex items-center gap-1"
                        data-testid={`${tid}-blocker-link-${i}`}
                      >
                        {b.label}
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    ) : (
                      <span className="font-medium">{b.label}</span>
                    )}
                    <Badge variant="outline" className="ml-auto text-[10px]">{b.count}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview && !blocked && (
            <div className="space-y-3">
              {preview.notes?.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" data-testid={`${tid}-preview-notes`}>
                  <div className="font-semibold mb-1">This delete will also</div>
                  <ul className="ml-4 list-disc space-y-0.5">
                    {preview.notes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                </div>
              )}
              {(preview.cascades?.length > 0 || preview.null_backrefs?.length > 0) && (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs" data-testid={`${tid}-preview-impact`}>
                  <div className="flex items-center gap-1.5 text-slate-700 font-semibold mb-1">
                    <ListChecks className="h-3.5 w-3.5" /> What will happen
                  </div>
                  {preview.cascades?.length > 0 && (
                    <div className="mb-1">
                      <div className="text-slate-600">Cascade-removed with this record (snapshot kept in bin):</div>
                      <ul className="ml-4 list-disc text-slate-800">
                        {preview.cascades.map((c, i) => <li key={i}>{c.label} · {c.count} row{c.count === 1 ? "" : "s"}</li>)}
                      </ul>
                    </div>
                  )}
                  {preview.null_backrefs?.length > 0 && (
                    <div>
                      <div className="text-slate-600">Linked records that will get this reference cleared (restored on Undo):</div>
                      <ul className="ml-4 list-disc text-slate-800">
                        {preview.null_backrefs.map((n, i) => <li key={i}>{n.label} · {n.count} row{n.count === 1 ? "" : "s"}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              {preview.cascades?.length === 0 && preview.null_backrefs?.length === 0 && (
                <div className="text-xs text-emerald-700" data-testid={`${tid}-preview-clean`}>
                  Nothing else is linked to this record — the delete will be clean.
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700" htmlFor={`${tid}-reason`}>Reason (optional)</label>
                <Textarea id={`${tid}-reason`} rows={3} value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why is this being deleted? (recorded in audit log)"
                  data-testid={`${tid}-reason`} />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}
              data-testid={`${tid}-cancel`}>Cancel</Button>
            {preview && !blocked && (
              <Button variant="destructive" onClick={doDelete} disabled={busy}
                data-testid={`${tid}-confirm`}>
                {busy ? "Deleting…" : "Move to Recycle Bin"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
