import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, CircleDashed, Clock3, MinusCircle, Upload, FileText, PenLine, FileUp, Download, ClipboardCheck, RotateCcw, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { Field, Loading, StatusBadge } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { InlineDrawingViewer, DrawingViewerDialog } from "@/components/erp/DrawingFileViewer";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export const PACK_STATE = {
  APPROVED: { label: "Approved", icon: CheckCircle2, cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  IN_REVIEW: { label: "Uploaded - in review", icon: Clock3, cls: "bg-sky-50 text-sky-800 border-sky-200" },
  MISSING: { label: "Missing", icon: CircleDashed, cls: "bg-amber-50 text-amber-800 border-amber-200" },
  NOT_NEEDED: { label: "Not needed", icon: MinusCircle, cls: "bg-slate-100 text-slate-600 border-slate-200" },
};

export function PackChip({ state, compact = false, testId }) {
  const s = PACK_STATE[state] || PACK_STATE.MISSING;
  const Icon = s.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap", s.cls)} data-testid={testId}>
      <Icon className="h-3 w-3" />{!compact && s.label}
    </span>
  );
}

export const FAT_BADGE = {
  SIGNED: { label: "FAT signed off", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  PENDING: { label: "FAT sign-off pending", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  NONE: { label: "No FAT sign-off", cls: "bg-slate-100 text-slate-600 border-slate-200" },
};

export async function openFatSheet(sid) {
  try {
    const r = await api.get(`/drawing-pack/fat/${sid}/sheet`, { responseType: "blob" });
    const url = URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { toast.error("Could not open the FAT sign-off sheet"); }
}

function WaiveDialog({ open, onOpenChange, item, onSave }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setReason(""); }, [open]);
  const go = async () => {
    if (!reason.trim()) { toast.error("Give a reason"); return; }
    setBusy(true);
    try { await onSave(reason.trim()); onOpenChange(false); } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="pack-waive-dialog">
        <DialogHeader><DialogTitle>Mark {item?.label} as not needed</DialogTitle>
          <DialogDescription>This order will not need this drawing. The reason is saved in the audit log.</DialogDescription></DialogHeader>
        <Field label="Reason" required><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer supplies their own BOM" data-testid="pack-waive-reason" /></Field>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid="pack-waive-save">{busy ? "Saving…" : "Mark not needed"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SignDialog({ open, onOpenChange, signoff, mode, onDone }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ signed_by_name: "", signed_by_designation: "", signed_on: today, remarks: "" });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ signed_by_name: "", signed_by_designation: "", signed_on: today, remarks: "" }); setFile(null); } }, [open]); // eslint-disable-line
  const go = async () => {
    if (!f.signed_by_name.trim()) { toast.error("Enter who signed"); return; }
    if (mode === "scan" && !file) { toast.error("Attach the signed sheet"); return; }
    setBusy(true);
    try {
      if (mode === "scan") {
        const fd = new FormData();
        Object.entries(f).forEach(([k, v]) => v && fd.append(k, v));
        fd.append("file", file);
        await api.post(`/drawing-pack/fat/${signoff.id}/sign-scan`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      } else {
        await api.post(`/drawing-pack/fat/${signoff.id}/sign-staff`, { ...f, signed_on: f.signed_on || null });
      }
      toast.success(`${signoff.signoff_no} signed off`);
      onOpenChange(false); onDone();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="fat-sign-dialog">
        <DialogHeader>
          <DialogTitle>{mode === "scan" ? "Upload signed FAT sheet" : "Record FAT sign-off"}</DialogTitle>
          <DialogDescription>{signoff?.signoff_no} · {signoff?.drawing_no}. {mode === "scan" ? "Attach the sheet the customer signed." : "Record who signed off on behalf of the customer."}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Signed by (customer)" required className="col-span-2"><Input value={f.signed_by_name} onChange={(e) => setF({ ...f, signed_by_name: e.target.value })} data-testid="fat-sign-name" /></Field>
          <Field label="Designation"><Input value={f.signed_by_designation} onChange={(e) => setF({ ...f, signed_by_designation: e.target.value })} data-testid="fat-sign-designation" /></Field>
          <Field label="Signed on"><Input type="date" value={f.signed_on} onChange={(e) => setF({ ...f, signed_on: e.target.value })} data-testid="fat-sign-date" /></Field>
          <Field label="Remarks" className="col-span-2"><Textarea rows={2} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} data-testid="fat-sign-remarks" /></Field>
          {mode === "scan" && <Field label="Signed sheet (PDF or image, max 15 MB)" required className="col-span-2"><Input type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} data-testid="fat-sign-file" /></Field>}
          {mode === "scan" && file && (
            <div className="col-span-2">
              <InlineDrawingViewer file={file} heightClass="h-[300px]" compact allowExpand={false} testId="fat-scan-upload-preview" />
            </div>
          )}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid="fat-sign-save">{busy ? "Saving…" : "Confirm sign-off"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Drawing Pack checklist for one order: GA/IGA, SLD, BOM, FAT, Control Desk
 * plus the FAT customer sign-off sheets for that order.
 */
export function DrawingPackPanel({ orderId, onUpload, compact = false }) {
  const { can: canPerm } = useAuth();
  const [d, setD] = useState(null);
  const [waive, setWaive] = useState(null);
  const [sign, setSign] = useState(null);
  const [viewer, setViewer] = useState(null);
  const load = useCallback(async () => {
    try { setD((await api.get(`/drawing-pack/orders/${orderId}`)).data); } catch (e) { toast.error(errText(e)); setD(false); }
  }, [orderId]);
  useEffect(() => { load(); }, [load]);
  if (d === null) return <Loading />;
  if (d === false) return <div className="text-sm text-muted-foreground">Drawing Pack is not available.</div>;
  const can = d.can || {};
  const canDelete = canPerm("drawings.delete") || canPerm("admin.delete");
  const unwaive = async (code) => {
    try { await api.delete(`/drawing-pack/orders/${orderId}/waive/${code}`); toast.success("Marked as required again"); load(); } catch (e) { toast.error(errText(e)); }
  };
  const prepare = async (did) => {
    try { const r = await api.post(`/drawing-pack/fat/from-drawing/${did}`); toast.success(`Sign-off sheet ${r.data.signoff_no} ready`); await load(); openFatSheet(r.data.id); } catch (e) { toast.error(errText(e)); }
  };
  const sheetFor = (did) => (d.fat?.signoffs || []).find((s) => s.drawing_id === did);
  const fb = FAT_BADGE[d.fat?.state || "NONE"];
  return (
    <div className="space-y-4" data-testid="drawing-pack-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 min-w-[220px]">
          <span className="text-sm font-semibold">Drawing Pack</span>
          <Progress value={(d.done / d.total) * 100} className="h-2 w-28" />
          <span className="text-xs tabular" data-testid="pack-progress">{d.done}/{d.total}</span>
        </div>
        {d.complete && <span className="text-xs font-semibold text-emerald-700" data-testid="pack-complete">Pack complete</span>}
        <span className={cn("ml-auto inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium", fb.cls)} data-testid="pack-fat-state"><ClipboardCheck className="h-3.5 w-3.5" />{fb.label}</span>
      </div>

      <div className="border rounded-lg divide-y bg-white">
        {d.items.map((it) => (
          <div key={it.drawing_type} className="px-3 py-2.5 flex flex-col md:flex-row md:items-center gap-2" data-testid={`pack-row-${it.drawing_type}`}>
            <div className="md:w-56 font-medium text-sm">{it.label}</div>
            <div className="md:w-48"><PackChip state={it.state} testId={`pack-state-${it.drawing_type}`} /></div>
            <div className="flex-1 min-w-0 text-xs text-muted-foreground">
              {it.state === "NOT_NEEDED" ? <span>Reason: {it.waiver?.reason} · {it.waiver?.by?.full_name || ""}</span> :
                it.drawings.length === 0 ? <span>No drawing linked to this order yet</span> :
                  <div className="flex flex-wrap gap-1.5">{it.drawings.map((x) => (
                    <span key={x.id} className="inline-flex items-center gap-1 border rounded px-1.5 py-0.5 hover:bg-slate-50 text-slate-700" data-testid={`pack-dwg-${x.id}`}>
                      <Link to={`/engineering/drawings?open=${x.id}`} className="inline-flex items-center gap-1">
                        <span className="font-mono text-[11px]">{x.drawing_no}</span>
                      </Link>
                      <StatusBadge status={x.status} />
                      <button
                        type="button"
                        onClick={() => setViewer({ drawingId: x.id, drawingNo: x.drawing_no, title: x.title, filename: x.filename || `${x.drawing_no}.pdf`, mimeType: x.mime_type || "" })}
                        className="p-0.5 rounded hover:bg-slate-200 text-slate-600 hover:text-primary"
                        title="View drawing inline"
                        data-testid={`pack-dwg-view-${x.id}`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      {x.fat_signed && <span className="text-[10px] text-emerald-700 font-semibold">FAT SIGNED</span>}
                      {canDelete && !compact && (
                        <DeleteBinButton entityType="drawing" entityId={x.id} label={x.drawing_no}
                          size="icon" variant="ghost" iconOnly
                          testIdPrefix={`pack-dwg-del-${x.id}`} onDeleted={load} />
                      )}
                    </span>))}</div>}
            </div>
            {!compact && (
              <div className="flex items-center gap-1.5 md:justify-end">
                {onUpload && it.state !== "NOT_NEEDED" && <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => onUpload(it.drawing_type, d)} data-testid={`pack-upload-${it.drawing_type}`}><Upload className="h-3.5 w-3.5 mr-1" />Upload</Button>}
                {can.waive && it.state === "MISSING" && <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setWaive(it)} data-testid={`pack-waive-${it.drawing_type}`}><MinusCircle className="h-3.5 w-3.5 mr-1" />Not needed</Button>}
                {can.waive && it.state === "NOT_NEEDED" && <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => unwaive(it.drawing_type)} data-testid={`pack-unwaive-${it.drawing_type}`}><RotateCcw className="h-3.5 w-3.5 mr-1" />Required again</Button>}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="border rounded-lg bg-white" data-testid="fat-signoff-section">
        <div className="px-3 py-2 border-b flex items-center justify-between">
          <div className="text-sm font-semibold">FAT customer sign-off</div>
          <div className="text-[11px] text-muted-foreground">Dispatch shows a warning until FAT is signed off (it is not blocked)</div>
        </div>
        <div className="divide-y">
          {d.fat_ready_drawings.filter((x) => !sheetFor(x.id)).map((x) => (
            <div key={`r${x.id}`} className="px-3 py-2.5 flex flex-wrap items-center gap-2 text-sm" data-testid={`fat-ready-${x.id}`}>
              <FileText className="h-4 w-4 text-muted-foreground" /><span className="font-mono text-xs">{x.drawing_no}</span><span className="text-muted-foreground truncate">{x.title}</span><StatusBadge status={x.status} />
              {can.prepare_fat && <Button size="sm" className="ml-auto h-7" onClick={() => prepare(x.id)} data-testid={`fat-prepare-${x.id}`}><ClipboardCheck className="h-3.5 w-3.5 mr-1" />Make sign-off sheet</Button>}
            </div>
          ))}
          {(d.fat?.signoffs || []).map((s) => (
            <div key={s.id} className="px-3 py-2.5 flex flex-wrap items-center gap-2 text-sm" data-testid={`fat-signoff-${s.id}`}>
              <span className="font-mono text-xs font-semibold">{s.signoff_no}</span>
              <span className="text-xs text-muted-foreground">for {s.drawing_no}</span>
              <StatusBadge status={s.status} />
              {s.status === "SIGNED" && <span className="text-xs text-slate-700">{s.signed_by_name}{s.signed_by_designation ? `, ${s.signed_by_designation}` : ""} · {fmtDate(s.signed_on)} · {({ STAFF: "recorded by staff", SCAN: "signed copy uploaded", PORTAL: "approved in customer portal" })[s.method]}</span>}
              <div className="ml-auto flex items-center gap-1.5">
                <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => openFatSheet(s.id)} data-testid={`fat-sheet-${s.id}`}><FileText className="h-3.5 w-3.5 mr-1" />{s.status === "SIGNED" ? "Signed sheet" : "Print sheet"}</Button>
                {s.has_scan && (
                  <>
                    <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => setViewer({ url: `/drawing-pack/fat/${s.id}/scan`, drawingNo: s.signoff_no, title: `Signed FAT scan · ${s.drawing_no}`, filename: s.scan_filename || `${s.signoff_no}_scan.pdf` })} data-testid={`fat-scan-view-${s.id}`}><Eye className="h-3.5 w-3.5 mr-1" />View Scan</Button>
                    <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => downloadFile(`/drawing-pack/fat/${s.id}/scan`, null, s.scan_filename || "signed-fat.pdf")} data-testid={`fat-scan-${s.id}`}><Download className="h-3.5 w-3.5 mr-1" />Scan</Button>
                  </>
                )}
                {s.status === "PENDING" && can.sign_fat && <>
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => setSign({ s, mode: "scan" })} data-testid={`fat-upload-scan-${s.id}`}><FileUp className="h-3.5 w-3.5 mr-1" />Upload signed copy</Button>
                  <Button size="sm" className="h-7 px-2" onClick={() => setSign({ s, mode: "staff" })} data-testid={`fat-record-${s.id}`}><PenLine className="h-3.5 w-3.5 mr-1" />Record sign-off</Button>
                </>}
                {canDelete && s.status === "PENDING" && (
                  <DeleteBinButton entityType="fat_signoff" entityId={s.id} label={s.signoff_no}
                    size="icon" variant="ghost" iconOnly
                    testIdPrefix={`fat-del-${s.id}`} onDeleted={load} />
                )}
              </div>
            </div>
          ))}
          {d.fat_ready_drawings.length === 0 && (d.fat?.signoffs || []).length === 0 && (
            <div className="px-3 py-4 text-sm text-muted-foreground" data-testid="fat-empty">No internally approved FAT drawing for this order yet. Upload a FAT drawing, get it approved, then make the sign-off sheet here.</div>
          )}
          {(d.fat?.signoffs || []).some((s) => s.status === "PENDING") && (
            <div className="px-3 py-2 text-[11px] text-muted-foreground bg-slate-50">Pending sheets also appear in the customer portal, where the customer can approve them directly.</div>
          )}
        </div>
      </div>

      <WaiveDialog open={!!waive} onOpenChange={(v) => !v && setWaive(null)} item={waive}
        onSave={async (reason) => { await api.post(`/drawing-pack/orders/${orderId}/waive`, { drawing_type: waive.drawing_type, reason }); toast.success(`${waive.label} marked not needed`); load(); }} />
      <SignDialog open={!!sign} onOpenChange={(v) => !v && setSign(null)} signoff={sign?.s} mode={sign?.mode} onDone={load} />
      <DrawingViewerDialog
        open={!!viewer}
        onOpenChange={(v) => !v && setViewer(null)}
        drawingId={viewer?.drawingId}
        url={viewer?.url}
        drawingNo={viewer?.drawingNo}
        title={viewer?.title}
        filename={viewer?.filename}
        mimeType={viewer?.mimeType}
      />
    </div>
  );
}
