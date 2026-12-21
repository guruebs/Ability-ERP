import React, { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UploadCloud, X, FileText, Eye } from "lucide-react";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { fmtBytes } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useMeta, canUploadCategory } from "@/lib/meta";
import { Field } from "@/components/erp/common";
import { InlineDrawingViewer } from "@/components/erp/DrawingFileViewer";

/** Multi-file drag & drop upload into an order's category folder. */
export default function UploadDialog({ open, onOpenChange, orderId, categoryCode, allowedCategories, onDone }) {
  const { user } = useAuth();
  const meta = useMeta();
  const [files, setFiles] = useState([]);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [order, setOrder] = useState(orderId ? String(orderId) : "");
  const [cat, setCat] = useState(categoryCode || "");
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [orders, setOrders] = useState([]);
  const ref = useRef();

  useEffect(() => {
    if (!open) return;
    setFiles([]); setPreviewIdx(0); setTitle(""); setDesc("");
    setOrder(orderId ? String(orderId) : ""); setCat(categoryCode || "");
    if (!orderId) api.get("/orders", { params: { page_size: 500 } }).then((r) => setOrders(r.data.items.filter((o) => !["CLOSED", "CANCELLED"].includes(o.status)))).catch(() => {});
  }, [open, orderId, categoryCode]);

  const cats = (meta?.categories || []).filter((c) => canUploadCategory(user, c) && (!allowedCategories || allowedCategories.includes(c.code)));
  const add = (list) => {
    const incoming = Array.from(list || []);
    if (!incoming.length) return;
    setFiles((prev) => {
      const next = [...prev, ...incoming];
      if (prev.length === 0) setPreviewIdx(0);
      return next;
    });
  };

  const activePreviewFile = files[previewIdx] || files[0] || null;

  const submit = async () => {
    if (!order || !cat || !files.length) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("order_id", order);
    fd.append("category_code", cat);
    if (title.trim() && files.length === 1) fd.append("title", title.trim());
    if (desc.trim()) fd.append("description", desc.trim());
    files.forEach((f) => fd.append("files", f));
    try {
      const r = await api.post("/documents/upload", fd);
      toast.success(`${r.data.documents.length} document(s) uploaded`, { description: r.data.documents.map((d) => d.doc_no).join(", ") });
      onOpenChange(false);
      onDone && onDone();
    } catch (e) { toast.error(errText(e, "Upload failed")); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent data-testid="document-upload-dialog" className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Upload documents</DialogTitle>
          <DialogDescription>Files are stored in the order's folder on the ERP server with a SHA-256 fingerprint. Each file becomes a document at revision R0.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!orderId && (
            <Field label="Order" required>
              <Select value={order} onValueChange={setOrder}>
                <SelectTrigger data-testid="upload-order-select"><SelectValue placeholder="Select order" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} — {o.project_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Category" required>
            <Select value={cat} onValueChange={setCat}>
              <SelectTrigger data-testid="upload-category-select"><SelectValue placeholder={cats.length ? "Select category" : "No category open for your department"} /></SelectTrigger>
              <SelectContent className="max-h-72">
                {cats.map((c) => <SelectItem key={c.code} value={c.code}>{String(c.sort_order).padStart(2, "0")} · {c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <div
            data-testid="upload-dropzone"
            onClick={() => ref.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
            className={`cursor-pointer rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${drag ? "border-primary bg-accent" : "border-slate-300 bg-slate-50 hover:bg-white"}`}>
            <UploadCloud className="h-7 w-7 mx-auto text-primary" />
            <div className="text-sm font-medium mt-2">Drag & drop files here, or click to browse</div>
            <div className="text-xs text-muted-foreground mt-1">PDF, Excel, CSV, Word, DWG/DXF, images, ZIP — multiple files allowed</div>
            <input ref={ref} type="file" multiple className="hidden" data-testid="upload-file-input" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          </div>
          {files.length > 0 && (
            <div className="max-h-36 overflow-y-auto scroll-thin border rounded-md divide-y" data-testid="upload-file-list">
              {files.map((f, i) => (
                <div key={i} className={`flex items-center gap-2 px-3 py-1.5 text-sm ${activePreviewFile === f ? "bg-sky-50/70" : ""}`}>
                  <FileText className="h-4 w-4 text-slate-500 shrink-0" /><span className="truncate flex-1">{f.name}</span>
                  <span className="text-xs text-muted-foreground tabular">{fmtBytes(f.size)}</span>
                  <button type="button" onClick={() => setPreviewIdx(i)} className="text-slate-500 hover:text-primary" title="Preview file"><Eye className="h-4 w-4" /></button>
                  <button type="button" onClick={() => {
                    const next = files.filter((_, j) => j !== i);
                    setFiles(next);
                    setPreviewIdx((p) => Math.max(0, Math.min(p, next.length - 1)));
                  }} className="text-slate-400 hover:text-red-600" aria-label="remove"><X className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          )}
          {activePreviewFile && (
            <InlineDrawingViewer
              file={activePreviewFile}
              heightClass="h-[320px]"
              compact
              allowExpand={false}
              testId="doc-upload-inline-preview"
            />
          )}
          {files.length === 1 && <Field label="Title (optional)"><Input data-testid="upload-title-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the file name" /></Field>}
          <Field label="Description (optional)"><Textarea data-testid="upload-description-input" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !order || !cat || !files.length} data-testid="upload-submit-button">{busy ? "Uploading…" : `Upload ${files.length || ""} file${files.length === 1 ? "" : "s"}`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
