import React, { useCallback, useEffect, useRef, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download, Eye, Send, CheckCircle2, XCircle, Upload, Archive, ShieldCheck, ShieldAlert, History, Link2, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { fmtDateTime, fmtBytes } from "@/lib/format";
import { StatusBadge, KV, Loading } from "@/components/erp/common";
import { RemarksDialog } from "@/components/erp/RemarksDialog";
import PreviewDialog from "@/components/erp/PreviewDialog";
import { InlineDrawingViewer, getDrawingPreviewKind } from "@/components/erp/DrawingFileViewer";

export function HardDeleteDialog({ doc, open, onOpenChange, onDone }) {
  const [confirm, setConfirm] = useState("");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setConfirm(""); setRemarks(""); } }, [open]);
  if (!doc) return null;
  const ok = confirm.trim() === doc.doc_no && remarks.trim().length >= 3;
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.delete(`/documents/${doc.id}`, { params: { confirm: confirm.trim(), remarks: remarks.trim() } });
      toast.success(`${r.data.doc_no} deleted · ${r.data.files_removed} file(s) wiped`
        + (r.data.files_missing ? ` · ${r.data.files_missing} already missing` : ""));
      onDone && onDone();
      onOpenChange(false);
    } catch (e) { toast.error(errText(e, "Delete failed")); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent data-testid="document-hard-delete-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-700"><Trash2 className="h-5 w-5" />Permanently delete this document</DialogTitle>
          <DialogDescription>
            This is <b>not</b> the same as archival. It wipes <b>every revision file</b>, the approval trail
            and the document record from the ERP. This cannot be undone and the Recycle Bin will not have it.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-md border bg-red-50 text-red-800 text-xs p-3 space-y-1">
          <div><b>Document:</b> {doc.title}</div>
          <div><b>No:</b> <span className="font-mono">{doc.doc_no}</span></div>
          <div><b>Order:</b> <span className="font-mono">{doc.order_no}</span> · {doc.customer_name}</div>
          <div><b>Revisions on file:</b> {doc.versions?.length || 1}</div>
        </div>
        <label className="text-xs font-semibold block">Type the document number to confirm</label>
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={doc.doc_no}
               className="font-mono" autoFocus data-testid="document-hard-delete-confirm-input" />
        <label className="text-xs font-semibold block mt-2">Reason (goes into the audit log) <span className="text-red-700">*</span></label>
        <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Uploaded by mistake, wrong customer"
                  data-testid="document-hard-delete-remarks-input" />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button variant="destructive" disabled={!ok || busy} onClick={run} data-testid="document-hard-delete-confirm-button">
            <Trash2 className="h-4 w-4 mr-1.5" />{busy ? "Deleting…" : "Permanently delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function DocumentSheet({ docId, open, onOpenChange, onChanged }) {
  const [doc, setDoc] = useState(null);
  const [action, setAction] = useState(null);
  const [preview, setPreview] = useState(null);
  const [verify, setVerify] = useState(null);
  const [revFile, setRevFile] = useState(null);
  const [revNote, setRevNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [hardDel, setHardDel] = useState(false);
  const fileRef = useRef();

  const load = useCallback(async () => {
    if (!docId) return;
    try { setDoc((await api.get(`/documents/${docId}`)).data); } catch (e) { toast.error(errText(e)); onOpenChange(false); }
  }, [docId, onOpenChange]);

  useEffect(() => { if (open) { setDoc(null); setVerify(null); setRevFile(null); setRevNote(""); load(); } }, [open, load]);

  const changed = async () => { await load(); onChanged && onChanged(); };

  const ACTIONS = {
    submit: { title: "Submit for approval", url: "submit", label: "Submit" },
    approve: { title: "Approve document", url: "approve", label: "Approve" },
    reject: { title: "Reject document", url: "reject", label: "Reject", req: true, destructive: true },
    request_archive: { title: "Request archival", url: "request-archive", label: "Request archival", req: true, destructive: true,
      desc: "Documents are never deleted. An approver must confirm; the file stays in storage and the audit trail." },
    archive_yes: { title: "Approve archival", url: "archive-decision", label: "Archive", body: { approve: true } },
    archive_no: { title: "Decline archival", url: "archive-decision", label: "Decline", body: { approve: false } },
  };
  const run = async (key, remarks) => {
    const a = ACTIONS[key];
    try {
      const res = await api.post(`/documents/${doc.id}/${a.url}`, { ...(a.body || {}), remarks });
      const wt = res.data?.workflow_transition;
      if (wt?.advanced) {
        toast.success(`Approved — SO ${wt.order?.order_no || doc.order_no || ""} moved to Store & Production`);
      } else {
        toast.success(`${a.label} — done`);
      }
      await changed();
    } catch (e) { toast.error(errText(e)); throw e; }
  };

  const revise = async () => {
    setBusy(true);
    const fd = new FormData();
    fd.append("file", revFile);
    fd.append("change_note", revNote);
    try {
      const r = await api.post(`/documents/${doc.id}/revise`, fd);
      toast.success(`Revision R${r.data.revision} uploaded`);
      setRevFile(null); setRevNote("");
      await changed();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const runVerify = async () => {
    try { setVerify((await api.get(`/documents/${doc.id}/verify`)).data); } catch (e) { toast.error(errText(e)); }
  };

  const v = doc?.current_version;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent data-testid="document-detail-sheet" className="w-full sm:max-w-[620px] overflow-y-auto scroll-thin p-0">
        {!doc ? <Loading /> : (
          <div>
            <SheetHeader className="px-6 pt-6 pb-4 border-b bg-slate-50 text-left">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-xs text-slate-600" data-testid="document-detail-docno">{doc.doc_no}</span>
                <StatusBadge status={doc.status} testId="document-detail-status" />
                <span className="text-xs font-semibold rounded bg-slate-900 text-white px-1.5 py-0.5">{doc.revision_label}</span>
              </div>
              <SheetTitle className="text-lg leading-snug">{doc.title}</SheetTitle>
              <SheetDescription className="text-xs">
                {doc.category_name} · <Link to={`/orders/${doc.order_id}`} className="text-primary hover:underline" onClick={() => onOpenChange(false)}>{doc.order_no}</Link> · {doc.customer_name}
              </SheetDescription>
            </SheetHeader>
            <div className="p-6 space-y-6">
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setPreview(v)} data-testid="document-preview-button"><Eye className="h-4 w-4 mr-1.5" />Preview</Button>
                {doc.can.download && <Button size="sm" variant="outline" data-testid="document-download-button" onClick={() => downloadFile(`/documents/versions/${v.id}/file`, {}, v.original_filename).catch(async (e) => toast.error(errText(e, "Download failed")))}><Download className="h-4 w-4 mr-1.5" />Download</Button>}
                {doc.can.submit && <Button size="sm" onClick={() => setAction("submit")} data-testid="document-submit-button"><Send className="h-4 w-4 mr-1.5" />Submit</Button>}
                {doc.can.approve && <Button size="sm" className="bg-emerald-700 hover:bg-emerald-800" onClick={() => setAction("approve")} data-testid="document-approve-button"><CheckCircle2 className="h-4 w-4 mr-1.5" />Approve</Button>}
                {doc.can.reject && <Button size="sm" variant="destructive" onClick={() => setAction("reject")} data-testid="document-reject-button"><XCircle className="h-4 w-4 mr-1.5" />Reject</Button>}
                {doc.can.decide_archive && <>
                  <Button size="sm" variant="destructive" onClick={() => setAction("archive_yes")} data-testid="document-archive-approve-button"><Archive className="h-4 w-4 mr-1.5" />Approve archival</Button>
                  <Button size="sm" variant="outline" onClick={() => setAction("archive_no")} data-testid="document-archive-decline-button">Decline archival</Button>
                </>}
                <Button size="sm" variant="outline" onClick={runVerify} data-testid="document-verify-button"><ShieldCheck className="h-4 w-4 mr-1.5" />Verify integrity</Button>
                {doc.can.request_archive && <Button size="sm" variant="ghost" className="text-red-700" onClick={() => setAction("request_archive")} data-testid="document-request-archive-button"><Archive className="h-4 w-4 mr-1.5" />Request archival</Button>}
                {doc.can.hard_delete && <Button size="sm" variant="destructive" onClick={() => setHardDel(true)} data-testid="document-hard-delete-button"><Trash2 className="h-4 w-4 mr-1.5" />Delete permanently</Button>}
              </div>
              {v && ["pdf", "image"].includes(getDrawingPreviewKind(v.original_filename, v.mime_type)) && (
                <InlineDrawingViewer
                  url={`/documents/versions/${v.id}/file`}
                  filename={v.original_filename}
                  mimeType={v.mime_type}
                  title={`${doc.doc_no} · ${v.revision_label}`}
                  subtitle={`${doc.category_name || "Document"} · ${doc.order_no || ""}`}
                  onDownload={doc.can.download ? () => downloadFile(`/documents/versions/${v.id}/file`, {}, v.original_filename).catch(async (e) => toast.error(errText(e, "Download failed"))) : null}
                  heightClass="h-[360px]"
                  testId="document-inline-preview"
                />
              )}
              {verify && (
                <div data-testid="document-verify-result" className={`rounded-lg border p-3 text-sm ${verify.valid ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-800"}`}>
                  <div className="flex items-center gap-2 font-medium">{verify.valid ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
                    {verify.valid ? `All ${verify.versions.length} revision file(s) match their SHA-256 fingerprints` : "Integrity mismatch detected — inform IT/Admin"}</div>
                  {!verify.valid && verify.versions.filter((x) => !x.match).map((x) => <div key={x.revision} className="text-xs mt-1">{x.revision}: {x.exists ? "hash differs" : "file missing"}</div>)}
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <KV label="File" value={v.original_filename} />
                <KV label="Size" value={fmtBytes(v.file_size)} />
                <KV label="Uploaded by" value={v.uploaded_by?.full_name} />
                <KV label="Uploaded at" value={fmtDateTime(v.uploaded_at)} />
                <div className="col-span-2"><KV label="SHA-256" value={v.sha256} mono testId="document-detail-sha256" /></div>
                <div className="col-span-2"><KV label="Server path (relative to storage root)" value={v.relative_path} mono /></div>
                {doc.description && <div className="col-span-2"><KV label="Description" value={doc.description} /></div>}
              </div>

              {doc.can.revise && (
                <div className="rounded-lg border p-4 space-y-3 bg-slate-50" data-testid="document-revise-panel">
                  <div className="text-sm font-semibold flex items-center gap-2"><Upload className="h-4 w-4" />Upload new revision (R{doc.revision + 1})</div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} data-testid="document-revise-choose-file">Choose file</Button>
                    <span className="text-xs text-muted-foreground truncate">{revFile ? revFile.name : "No file selected"}</span>
                    <input ref={fileRef} type="file" className="hidden" data-testid="document-revise-file-input" onChange={(e) => setRevFile(e.target.files[0] || null)} />
                  </div>
                  {revFile && (
                    <InlineDrawingViewer
                      file={revFile}
                      compact
                      heightClass="h-[240px]"
                      allowExpand={false}
                      testId="document-revise-inline-preview"
                    />
                  )}
                  <Textarea rows={2} placeholder="What changed in this revision? (required)" value={revNote} onChange={(e) => setRevNote(e.target.value)} data-testid="document-revise-note-input" className="bg-white" />
                  <Button size="sm" disabled={!revFile || !revNote.trim() || busy} onClick={revise} data-testid="document-revise-submit-button">{busy ? "Uploading…" : "Upload revision"}</Button>
                  <p className="text-[11px] text-muted-foreground">Previous revisions are preserved permanently; the new revision restarts the approval cycle.</p>
                </div>
              )}

              <div>
                <div className="text-sm font-semibold mb-2 flex items-center gap-2"><History className="h-4 w-4" />Revision history</div>
                <div className="border rounded-lg divide-y" data-testid="document-versions-list">
                  {doc.versions.map((x) => (
                    <div key={x.id} className="px-3 py-2.5 flex items-start gap-3 text-sm" data-testid={`document-version-${x.revision_label}`}>
                      <span className="font-mono text-xs font-semibold rounded bg-slate-100 px-1.5 py-0.5 mt-0.5">{x.revision_label}</span>
                      <div className="flex-1 min-w-0">
                        <div className="truncate">{x.original_filename}</div>
                        <div className="text-xs text-muted-foreground">{x.uploaded_by?.full_name} · {fmtDateTime(x.uploaded_at)} · {fmtBytes(x.file_size)}</div>
                        {x.change_note && <div className="text-xs text-slate-600 mt-0.5">“{x.change_note}”</div>}
                        <div className="font-mono text-[10px] text-slate-400 truncate mt-0.5">{x.sha256}</div>
                      </div>
                      <StatusBadge status={x.status} />
                      <div className="flex gap-1">
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setPreview(x)} aria-label="preview"><Eye className="h-3.5 w-3.5" /></Button>
                        {doc.can.download && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="download" onClick={() => downloadFile(`/documents/versions/${x.id}/file`, {}, x.original_filename)}><Download className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-sm font-semibold mb-2 flex items-center gap-2"><Link2 className="h-4 w-4" />Approval history</div>
                {doc.approvals.length === 0 ? <div className="text-sm text-muted-foreground">No approval actions yet.</div> : (
                  <ol className="relative border-l ml-2 space-y-3" data-testid="document-approvals-list">
                    {doc.approvals.map((a, i) => (
                      <li key={i} className="ml-4">
                        <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-white bg-primary" />
                        <div className="text-sm"><b>{a.action.replace(/_/g, " ")}</b> {a.revision !== null && <span className="text-xs text-muted-foreground">R{a.revision}</span>} by {a.by?.full_name}</div>
                        <div className="text-xs text-muted-foreground">{fmtDateTime(a.at)}{a.remarks ? ` · ${a.remarks}` : ""}</div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
        )}
        {action && (
          <RemarksDialog open={!!action} onOpenChange={(o) => !o && setAction(null)} title={ACTIONS[action].title}
            description={ACTIONS[action].desc} confirmLabel={ACTIONS[action].label} requireRemarks={ACTIONS[action].req}
            destructive={ACTIONS[action].destructive} onConfirm={(r) => run(action, r)} testId="document-action-dialog" />
        )}
        <PreviewDialog version={preview} open={!!preview} onOpenChange={(o) => !o && setPreview(null)} />
        <HardDeleteDialog doc={doc} open={hardDel} onOpenChange={setHardDel} onDone={() => { onOpenChange(false); onChanged && onChanged(); }} />
      </SheetContent>
    </Sheet>
  );
}
