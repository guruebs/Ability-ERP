import React, { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, Search, RefreshCw, PencilRuler, Upload, Download, Send, Check, X, GitBranch, UserCheck, Trash2, ClipboardList, Bell, ExternalLink, Rocket, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, timeAgo } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { DrawingPackPanel, PackChip, FAT_BADGE } from "@/components/erp/DrawingPackPanel";
import { WorkOrderReleasePanel } from "@/components/erp/WorkOrderReleasePanel";
import { InlineDrawingViewer, DrawingViewerDialog } from "@/components/erp/DrawingFileViewer";
import { useCanDelete } from "@/lib/canDelete";
import { cn } from "@/lib/utils";

// Stored code -> display name (mirrors backend TYPE_LABELS in routes/drawings.py)
const TYPE_LABELS = {
  GA: "GA / IGA",
  SLD: "SLD / System Configuration",
  BOM: "BOM",
  FAT: "FAT",
  CONTROL_DESK: "Control Desk",
  FOUNDATION: "Foundation",
  WIRING: "Wiring",
  TERMINATION: "Termination",
  OTHER: "Other",
};
const TYPES = Object.keys(TYPE_LABELS);
const typeLabel = (t) => TYPE_LABELS[t] || t;
const STATUSES = ["DRAFT", "SUBMITTED", "INTERNAL_APPROVED", "SENT_TO_CUSTOMER", "CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS", "CUSTOMER_REJECTED", "REVISED"];
const CLIENT_APPROVED_DRAWING_STATUSES = new Set(["CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS"]);

const EMPTY_UPLOAD = { title: "", drawing_type: "GA", order_id: "", order_item_id: "", customer_id: "", boq_id: "", project_name: "", description: "" };

function UploadDialog({ open, onOpenChange, onSaved, preset }) {
  const [f, setF] = useState(EMPTY_UPLOAD);
  const [file, setFile] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [boqs, setBoqs] = useState([]);
  const [orders, setOrders] = useState([]);
  const [lineItems, setLineItems] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api.get("/customers?status=active").then((r) => setCustomers(r.data)).catch(() => {});
    api.get("/boq").then((r) => setBoqs(r.data.items)).catch(() => {});
    api.get("/orders", { params: { page_size: 200 } }).then((r) => setOrders(r.data.items || [])).catch(() => {});
    setF({ ...EMPTY_UPLOAD, ...(preset || {}) });
    setFile(null);
  }, [open, preset]);
  useEffect(() => {
    if (!open || !f.order_id || f.customer_id || orders.length === 0) return;
    const o = orders.find((x) => String(x.id) === String(f.order_id));
    if (o) setF((p) => ({ ...p, customer_id: o.customer_id ? String(o.customer_id) : "", project_name: p.project_name || (o.project_name || "").trim() }));
  }, [open, orders, f.order_id, f.customer_id]);
  // Load line items when order changes
  useEffect(() => {
    if (!open || !f.order_id) { setLineItems([]); return; }
    api.get(`/drawings/order-line-items/${f.order_id}`).then((r) => setLineItems(r.data.items || [])).catch(() => setLineItems([]));
  }, [open, f.order_id]);
  const pickOrder = (v) => {
    if (v === "none") { setF({ ...f, order_id: "", order_item_id: "" }); return; }
    const o = orders.find((x) => String(x.id) === v);
    setF({ ...f, order_id: v, order_item_id: "", customer_id: o?.customer_id ? String(o.customer_id) : f.customer_id, project_name: f.project_name || (o?.project_name || "").trim() });
  };
  const pickLine = (v) => {
    if (v === "none") { setF((p) => ({ ...p, order_item_id: "" })); return; }
    const it = lineItems.find((x) => String(x.id) === v);
    // Auto-fill title from line item; user can still edit it afterwards.
    const suggested = it ? `${it.description}${it.panel_type ? ` (${it.panel_type})` : ""}` : "";
    setF((p) => ({ ...p, order_item_id: v, title: suggested || p.title }));
  };
  const save = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) { toast.error("Title is required"); return; }
    if (!file) { toast.error("Attach a drawing file"); return; }
    setBusy(true);
    const fd = new FormData();
    fd.append("title", f.title); fd.append("drawing_type", f.drawing_type);
    if (f.customer_id && f.customer_id !== "none") fd.append("customer_id", f.customer_id);
    if (f.order_id) fd.append("order_id", f.order_id);
    if (f.order_item_id && f.order_item_id !== "none") fd.append("order_item_id", f.order_item_id);
    if (f.boq_id && f.boq_id !== "none") fd.append("boq_id", f.boq_id);
    if (f.project_name) fd.append("project_name", f.project_name);
    if (f.description) fd.append("description", f.description);
    fd.append("file", file);
    try {
      const r = await api.post("/drawings", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success(`Drawing ${r.data.drawing_no} uploaded`);
      onOpenChange(false); onSaved(r.data.id);
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="drawing-upload-dialog">
        <DialogHeader><DialogTitle>Upload new drawing</DialogTitle><DialogDescription>Upload GA/IGA, SLD/System configuration, BOM, FAT, Control Desk or wiring drawings. Pick the sales order first, then the panel this drawing belongs to.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Drawing type">
            <Select value={f.drawing_type} onValueChange={(v) => setF({ ...f, drawing_type: v })}>
              <SelectTrigger data-testid="dwg-type"><SelectValue /></SelectTrigger>
              <SelectContent>{TYPES.map((t) => <SelectItem key={t} value={t} data-testid={`dwg-type-option-${t}`}>{TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Order (for the Drawing Pack)">
            <Select value={f.order_id ? String(f.order_id) : undefined} onValueChange={pickOrder}>
              <SelectTrigger data-testid="dwg-order"><SelectValue placeholder="Link to an order" /></SelectTrigger>
              <SelectContent><SelectItem value="none">None</SelectItem>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} — {(o.project_name || "").trim() || o.customer_name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {f.order_id && (
            <Field label="Panel (line item)" required={lineItems.length > 0} className="md:col-span-2">
              <Select value={f.order_item_id ? String(f.order_item_id) : undefined} onValueChange={pickLine} disabled={lineItems.length === 0}>
                <SelectTrigger data-testid="dwg-line-item"><SelectValue placeholder={lineItems.length === 0 ? "No line items on this order" : "Pick the panel this drawing is for"} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not tied to a specific panel</SelectItem>
                  {lineItems.map((it) => (
                    <SelectItem key={it.id} value={String(it.id)} data-testid={`dwg-line-item-opt-${it.line_no}`}>
                      #{String(it.line_no).padStart(2, "0")} — {it.description}{it.panel_type ? ` (${it.panel_type})` : ""}{it.quantity ? ` · ${it.quantity} ${it.unit || ""}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Title" required className="md:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="dwg-title" placeholder={f.order_id ? "Auto-filled from the panel you pick above (editable)" : ""} /></Field>
          <Field label="Customer">
            <Select value={f.customer_id ? String(f.customer_id) : undefined} onValueChange={(v) => setF({ ...f, customer_id: v })}>
              <SelectTrigger data-testid="dwg-customer"><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent><SelectItem value="none">None</SelectItem>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="BOQ (optional)">
            <Select value={f.boq_id || undefined} onValueChange={(v) => setF({ ...f, boq_id: v })}>
              <SelectTrigger data-testid="dwg-boq"><SelectValue placeholder="Link to a BOQ" /></SelectTrigger>
              <SelectContent><SelectItem value="none">None</SelectItem>{boqs.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.boq_no} — {b.title}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Project name" className="md:col-span-2"><Input value={f.project_name} onChange={(e) => setF({ ...f, project_name: e.target.value })} data-testid="dwg-project" /></Field>
          <Field label="Description" className="md:col-span-2"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="dwg-desc" /></Field>
          <Field label="File (PDF/DWG/image, max 25 MB)" required className="md:col-span-2">
            <Input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} data-testid="dwg-file" accept=".pdf,.dwg,.dxf,.png,.jpg,.jpeg,.webp,.gif,.xls,.xlsx" />
          </Field>
          {file && (
            <div className="md:col-span-2">
              <InlineDrawingViewer
                file={file}
                title={f.title || file.name}
                heightClass="h-[340px]"
                compact
                allowExpand={false}
                testId="dwg-upload-inline-preview"
              />
            </div>
          )}
          <DialogFooter className="md:col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="dwg-save"><Upload className="h-4 w-4 mr-1" />{busy ? "Uploading…" : "Upload drawing"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReviseDialog({ drawing, open, onOpenChange, onSaved }) {
  const [file, setFile] = useState(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setFile(null); setRemarks(""); } }, [open]);
  const save = async (e) => {
    e.preventDefault();
    if (!file) { toast.error("Attach the revised drawing"); return; }
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    if (remarks) fd.append("remarks", remarks);
    try {
      const r = await api.post(`/drawings/${drawing.id}/revise`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success(`Revision ${r.data.drawing_no} created`);
      onOpenChange(false); onSaved(r.data.id);
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="dwg-revise-dialog">
        <DialogHeader><DialogTitle>Revise {drawing?.drawing_no}</DialogTitle><DialogDescription>Upload the revised file; a new DRAFT revision will be created.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <Field label="Revised file" required><Input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} data-testid="dwg-revise-file" accept=".pdf,.dwg,.dxf,.png,.jpg,.jpeg,.webp,.gif,.xls,.xlsx" /></Field>
          {file && (
            <InlineDrawingViewer
              file={file}
              title={drawing?.title || file.name}
              heightClass="h-[320px]"
              compact
              allowExpand={false}
              testId="dwg-revise-inline-preview"
            />
          )}
          <Field label="Revision notes"><Textarea rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="dwg-revise-notes" /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="dwg-revise-save">{busy ? "Uploading…" : "Create revision"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActionDlg({ open, onOpenChange, title, label, confirmLabel, onConfirm, requireRemarks, testPrefix, extra }) {
  const [r, setR] = useState(""); const [extraVal, setExtraVal] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setR(""); setExtraVal(extra?.default || ""); } }, [open, extra]);
  const go = async () => { if (requireRemarks && !r.trim()) { toast.error("Reason required"); return; } setBusy(true);
    try { await onConfirm(r, extraVal); onOpenChange(false); } catch (e) { toast.error(errText(e)); } setBusy(false); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid={`${testPrefix}-dialog`}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {extra && <Field label={extra.label}>
          <Select value={extraVal} onValueChange={setExtraVal}><SelectTrigger data-testid={`${testPrefix}-extra`}><SelectValue /></SelectTrigger>
            <SelectContent>{extra.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>
        </Field>}
        <Field label={label}><Textarea rows={3} value={r} onChange={(e) => setR(e.target.value)} data-testid={`${testPrefix}-remarks`} /></Field>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={go} disabled={busy} data-testid={`${testPrefix}-confirm`}>{busy ? "Working…" : confirmLabel}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteWholeDrawing({ d, onDone }) {
  const [open, setOpen] = useState(false);
  const [revs, setRevs] = useState([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const show = async () => {
    try {
      const r = await api.get("/drawings", { params: { q: d.base_no } });
      setRevs((r.data.items || []).filter((x) => x.base_no === d.base_no).sort((a, b) => b.revision - a.revision));
      setReason(""); setOpen(true);
    } catch (e) { toast.error(errText(e)); }
  };
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post("/recycle/bulk-delete", { entity_type: "drawing", ids: revs.map((x) => x.id), reason: reason || null });
      if (r.data.failed?.length) toast.error(`${r.data.deleted.length} deleted, ${r.data.failed.length} blocked: ${r.data.failed[0].message}`);
      else toast.success(`${d.base_no} moved to the Recycle Bin (${r.data.deleted.length} revision${r.data.deleted.length > 1 ? "s" : ""})`);
      setOpen(false); onDone();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <>
      <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700 hover:bg-red-50" onClick={show} data-testid="dwg-delete-all-btn"><Trash2 className="h-3.5 w-3.5 mr-1" />Delete whole drawing</Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent className="sm:max-w-lg" data-testid="dwg-delete-all-dialog">
          <DialogHeader><DialogTitle className="text-red-700">Delete {d.base_no}?</DialogTitle>
            <DialogDescription>All {revs.length} revision(s) go to the Recycle Bin, newest first. An admin can restore them from there.</DialogDescription></DialogHeader>
          <div className="border rounded-md divide-y text-sm">{revs.map((x) => <div key={x.id} className="px-3 py-1.5 flex items-center justify-between"><span className="font-mono text-xs">{x.drawing_no}</span><StatusBadge status={x.status} /></div>)}</div>
          <p className="text-xs text-muted-foreground">Revisions with a FAT sign-off sheet cannot be deleted and will be reported back.</p>
          <Field label="Reason (optional)"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="dwg-delete-all-reason" /></Field>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={go} disabled={busy || revs.length === 0} data-testid="dwg-delete-all-confirm">{busy ? "Deleting…" : "Move all to Recycle Bin"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function DrawingDetail({ id, onBack, onChanged }) {
  const canDelete = useCanDelete();
  const [d, setD] = useState(null);
  const [action, setAction] = useState(null);
  const [reviseOpen, setReviseOpen] = useState(false);
  const load = useCallback(async () => { try { const r = await api.get(`/drawings/${id}`); setD(r.data); } catch (e) { toast.error(errText(e)); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Loading />;
  const run = async (fn) => { try { await fn(); await load(); onChanged?.(); } catch (e) { throw e; } };
  const can = d.can || {};
  const dl = () => downloadFile(`/drawings/${d.id}/download`, null, d.original_filename || `${d.drawing_no.replace(/\//g, "_")}.file`);
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} data-testid="dwg-back">← Back to list</Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><div className="text-xs font-semibold uppercase tracking-wide text-primary">{d.drawing_no}</div>
          <div className="text-lg font-semibold">{d.title}</div>
          <div className="text-xs text-muted-foreground">{typeLabel(d.drawing_type)} · {d.customer_name || "—"} · R{d.revision}{d.order_no ? ` · Order ${d.order_no}` : ""}</div></div>
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge status={d.status} />
          {d.order_id && (
            <Button size="sm" variant="outline" asChild data-testid="dwg-open-engineering-tab">
              <Link to={`/orders/${d.order_id}?tab=engineering`}><ExternalLink className="h-3 w-3 mr-1" />Engineering &amp; Drawings</Link>
            </Button>
          )}
          {can.download && <Button size="sm" variant="outline" onClick={dl} data-testid="dwg-download"><Download className="h-3 w-3 mr-1" />Download</Button>}
          {can.submit && <Button size="sm" onClick={() => setAction("submit")} data-testid="dwg-submit-btn"><Send className="h-3 w-3 mr-1" />Submit</Button>}
          {can.approve && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction("approve")} data-testid="dwg-approve-btn"><Check className="h-3 w-3 mr-1" />Internal approve</Button>}
          {can.reject && <Button size="sm" variant="destructive" onClick={() => setAction("reject")} data-testid="dwg-reject-btn"><X className="h-3 w-3 mr-1" />Reject</Button>}
          {can.send_customer && <Button size="sm" onClick={() => setAction("send")} data-testid="dwg-send-btn"><Send className="h-3 w-3 mr-1" />Send to customer</Button>}
          {can.record_decision && <Button size="sm" onClick={() => setAction("decision")} data-testid="dwg-decision-btn"><UserCheck className="h-3 w-3 mr-1" />Record customer decision</Button>}
          {can.revise && <Button size="sm" variant="outline" onClick={() => setReviseOpen(true)} data-testid="dwg-revise-btn"><GitBranch className="h-3 w-3 mr-1" />Revise</Button>}
          {canDelete && <DeleteBinButton entityType="drawing" entityId={d.id} label={d.drawing_no} iconOnly={false} testIdPrefix="dwg-delete-rev" onDeleted={() => { onChanged?.(); onBack(); }} />}
          {canDelete && d.revision > 0 && <DeleteWholeDrawing d={d} onDone={() => { onChanged?.(); onBack(); }} />}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border rounded-lg bg-slate-50/50 p-3">
        <KV label="Original file" value={d.original_filename || "—"} />
        <KV label="Size" value={d.file_size ? `${(d.file_size / 1024).toFixed(1)} KB` : "—"} />
        <KV label="SHA-256" value={d.sha256_hash ? d.sha256_hash.slice(0, 16) + "…" : "—"} testId="dwg-sha" />
        <KV label="Customer decision" value={d.customer_decision || "Pending"} />
      </div>
      {["SENT_TO_CUSTOMER", "CUSTOMER_APPROVED", "APPROVED_WITH_COMMENTS", "INTERNAL_APPROVED"].includes(d.status) && (d.mime_type || "").toLowerCase().includes("pdf") && (
        <div className="text-xs bg-sky-50 border border-sky-200 rounded px-3 py-2" data-testid="dwg-watermark-note">
          🔒 Downloads of this drawing are automatically stamped — current stamp: <b>{{
            SENT_TO_CUSTOMER: "CUSTOMER REVIEW",
            INTERNAL_APPROVED: "CUSTOMER COPY",
            CUSTOMER_APPROVED: "APPROVED COPY",
            APPROVED_WITH_COMMENTS: "APPROVED COPY"
          }[d.status]}</b> with the customer name. Add <code>?watermark=false</code> to the API call for an unstamped internal copy.
        </div>
      )}
      <InlineDrawingViewer
        drawingId={d.id}
        drawingNo={d.drawing_no}
        title={d.title}
        filename={d.original_filename || d.filename || `${d.drawing_no}.pdf`}
        mimeType={d.mime_type || ""}
        heightClass="h-[520px]"
        onDownload={dl}
        testId="dwg-detail-inline-viewer"
      />
      {d.description && <div><div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Description</div><div className="text-sm whitespace-pre-wrap">{d.description}</div></div>}
      {d.customer_remarks && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
          <div className="text-xs font-semibold uppercase text-amber-800 mb-1">Customer remarks</div>
          <div className="text-sm">{d.customer_remarks}</div>
        </div>
      )}
      {d.history?.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Timeline</div>
          <div className="space-y-1">{d.history.map((h, i) => (
            <div key={i} className="flex items-center justify-between py-2 px-3 border rounded text-sm bg-white">
              <div><span className="font-semibold">{h.action}</span> by {h.by?.full_name || "—"}</div>
              <div className="text-xs text-muted-foreground">{timeAgo(h.at)} {h.remarks ? `· ${h.remarks}` : ""}</div>
            </div>
          ))}</div>
        </div>
      )}
      <ActionDlg open={action === "submit"} onOpenChange={() => setAction(null)} title="Submit for internal review" label="Remarks" confirmLabel="Submit" testPrefix="dwg-submit"
        onConfirm={(r) => run(() => api.post(`/drawings/${d.id}/submit`, { remarks: r }).then(() => toast.success("Submitted")))} />
      <ActionDlg open={action === "approve"} onOpenChange={() => setAction(null)} title="Internal approve" label="Remarks" confirmLabel="Approve" testPrefix="dwg-approve"
        onConfirm={(r) => run(() => api.post(`/drawings/${d.id}/approve`, { remarks: r }).then(() => toast.success("Internally approved — now send to client for approval")))} />
      <ActionDlg open={action === "reject"} onOpenChange={() => setAction(null)} title="Reject drawing" label="Reason" confirmLabel="Reject" testPrefix="dwg-reject" requireRemarks
        onConfirm={(r) => run(() => api.post(`/drawings/${d.id}/reject`, { remarks: r }).then(() => toast.success("Rejected")))} />
      <ActionDlg open={action === "send"} onOpenChange={() => setAction(null)} title="Send to customer for approval" label="Notes" confirmLabel="Send" testPrefix="dwg-send"
        onConfirm={(r) => run(() => api.post(`/drawings/${d.id}/send-customer`, { remarks: r }).then(() => toast.success("Sent to client — awaiting client approval")))} />
      <ActionDlg open={action === "decision"} onOpenChange={() => setAction(null)} title="Record client decision" label="Client remarks" confirmLabel="Record" testPrefix="dwg-decision"
        extra={{ label: "Decision", default: "APPROVED", options: [{ value: "APPROVED", label: "Approved" }, { value: "APPROVED_WITH_COMMENTS", label: "Approved with comments" }, { value: "REJECTED", label: "Rejected" }] }}
        onConfirm={async (r, extraVal) => {
          const res = await api.post(`/drawings/${d.id}/record-decision`, { decision: extraVal, remarks: r });
          const wt = res.data?.workflow_transition;
          if (wt?.advanced) {
            toast.success(`Client approved — SO ${wt.order?.order_no || d.order_no || ""} moved from Drawings to Production & Store`);
          } else if (["APPROVED", "APPROVED_WITH_COMMENTS"].includes(extraVal)) {
            toast.success("Client approved — removed from pending Drawings");
          } else {
            toast.success("Client decision recorded");
          }
          if (["APPROVED", "APPROVED_WITH_COMMENTS"].includes(extraVal) || wt?.advanced) {
            onChanged?.();
            setAction(null);
            onBack();
          } else {
            await load();
            onChanged?.();
          }
        }} />
      <ReviseDialog drawing={d} open={reviseOpen} onOpenChange={setReviseOpen} onSaved={(nid) => { onChanged?.(); onBack(); setTimeout(() => window.location.assign(`/engineering/drawings?open=${nid}`), 100); }} />
    </div>
  );
}

function PackOverview({ onUpload }) {
  const [data, setData] = useState(null);
  const [q, setQ] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [openOrder, setOpenOrder] = useState(null);
  const [remindBusy, setRemindBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData((await api.get("/drawing-pack/orders", { params: { q: q || undefined, only_incomplete: onlyOpen || undefined } })).data); }
    catch (e) { toast.error(errText(e)); setData({ types: [], orders: [] }); }
  }, [q, onlyOpen]);
  const sendReminder = async () => {
    setRemindBusy(true);
    try {
      const r = await api.post("/drawing-pack/send-reminder-now");
      const { orders_pending, recipients, sent, mails_sent, email_configured, mail_errors = [] } = r.data || {};
      if (!orders_pending) toast.success("All active orders already have a complete drawing pack");
      else if (!recipients) toast.warning("No engineering head is available to receive the reminder");
      else {
        const mailPart = email_configured
          ? (mails_sent ? ` · emailed PDF to ${mails_sent} head(s)` : " · email on but no address on file")
          : "";
        toast.success(`Reminder sent to ${sent} recipient(s) · ${orders_pending} pending order(s)${mailPart}`);
        if (mail_errors.length) toast.warning(`Email issues: ${mail_errors.slice(0,2).join("; ")}`);
      }
    } catch (e) { toast.error(errText(e)); }
    setRemindBusy(false);
  };
  useEffect(() => { load(); }, [load]);
  if (!data) return <Loading />;
  return (
    <div className="space-y-3" data-testid="pack-overview">
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search order no or project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="pack-search" /></div>
        <Button variant={onlyOpen ? "default" : "outline"} onClick={() => setOnlyOpen(!onlyOpen)} data-testid="pack-only-open">{onlyOpen ? "Showing incomplete only" : "Show incomplete only"}</Button>
        <Button variant="outline" onClick={sendReminder} disabled={remindBusy} data-testid="pack-remind-now" title="Send a bell to engineering heads + management listing the pending drawings">
          <Bell className="h-4 w-4 mr-1.5" />{remindBusy ? "Sending…" : "Send reminder now"}
        </Button>
        <Button variant="outline" onClick={() => downloadFile("/drawing-pack/snapshot.pdf", null, `drawing-pack-snapshot-${new Date().toISOString().slice(0,10)}.pdf`).catch((e) => toast.error(errText(e, "Failed to download snapshot PDF")))} data-testid="pack-snapshot-pdf" title="Download the same PDF that is attached to the Monday email">
          <Download className="h-4 w-4 mr-1.5" />Snapshot PDF
        </Button>
      </div>
      {data.orders.length === 0 ? <EmptyState icon={ClipboardList} title="No orders to show" text="Orders appear here so you can track their GA/IGA, SLD, BOM, FAT and Control Desk drawings." /> : (
        <div className="border rounded-lg bg-white overflow-x-auto" data-testid="pack-table">
          <Table>
            <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Project / customer</TableHead>
              {data.types.map((t) => <TableHead key={t.code} className="text-center">{t.label}</TableHead>)}
              <TableHead>FAT sign-off</TableHead><TableHead className="text-right">Done</TableHead></TableRow></TableHeader>
            <TableBody>{data.orders.map((o) => {
              const fb = FAT_BADGE[o.fat_signoff];
              return (
                <TableRow key={o.order_id} className="cursor-pointer" onClick={() => setOpenOrder(o)} data-testid={`pack-order-${o.order_id}`}>
                  <TableCell className="font-mono text-[12px]">{o.order_no}</TableCell>
                  <TableCell><div className="text-sm">{(o.project_name || "").trim() || "—"}</div><div className="text-xs text-muted-foreground">{o.customer_name}</div></TableCell>
                  {o.items.map((it) => <TableCell key={it.drawing_type} className="text-center" title={PACK_STATE_TITLE(it)}><PackChip state={it.state} compact testId={`pack-cell-${o.order_id}-${it.drawing_type}`} /></TableCell>)}
                  <TableCell><span className={cn("inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap", fb.cls)}>{fb.label}</span></TableCell>
                  <TableCell className={cn("text-right tabular font-semibold", o.complete ? "text-emerald-700" : "")}>{o.done}/{o.total}</TableCell>
                </TableRow>);
            })}</TableBody>
          </Table>
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
        {["APPROVED", "IN_REVIEW", "MISSING", "NOT_NEEDED"].map((k) => <span key={k} className="inline-flex items-center gap-1"><PackChip state={k} /></span>)}
      </div>
      <Dialog open={!!openOrder} onOpenChange={(v) => { if (!v) { setOpenOrder(null); load(); } }}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="pack-order-dialog">
          <DialogHeader><DialogTitle>{openOrder?.order_no} · Drawing Pack</DialogTitle>
            <DialogDescription>{(openOrder?.project_name || "").trim()} {openOrder?.customer_name ? `· ${openOrder.customer_name}` : ""}</DialogDescription></DialogHeader>
          {openOrder && <DrawingPackPanel orderId={openOrder.order_id} onUpload={(type, pack) => { setOpenOrder(null); onUpload(type, pack); }} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const PACK_STATE_TITLE = (it) => it.state === "NOT_NEEDED" ? `Not needed: ${it.waiver?.reason || ""}` : it.drawings.map((x) => `${x.drawing_no} (${x.status})`).join(", ") || "No drawing yet";

function WorkOrderReleaseTab({ initialOrderId }) {
  const [orders, setOrders] = useState(null);
  const [q, setQ] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState(initialOrderId ? Number(initialOrderId) : null);

  const loadOrders = useCallback(async () => {
    try {
      const r = await api.get("/work-orders/orders", { params: { q: q || undefined } });
      const list = r.data?.items || [];
      setOrders(list);
      setSelectedOrderId((prev) => {
        if (prev && list.some((o) => o.order_id === prev)) return prev;
        if (initialOrderId && list.some((o) => o.order_id === Number(initialOrderId))) return Number(initialOrderId);
        const pending = list.find((o) => (o.summary?.released || 0) < (o.summary?.lines || 0));
        return pending?.order_id || list[0]?.order_id || null;
      });
    } catch (e) {
      toast.error(errText(e));
      setOrders([]);
    }
  }, [q, initialOrderId]);

  useEffect(() => { loadOrders(); }, [loadOrders]);
  useEffect(() => {
    if (initialOrderId) setSelectedOrderId(Number(initialOrderId));
  }, [initialOrderId]);

  const activeOrder = (orders || []).find((o) => o.order_id === selectedOrderId) || null;

  return (
    <div className="space-y-4" data-testid="drawings-work-order-release-tab">
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search sales order, project, or customer for Work Order Release…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            data-testid="dwg-wo-search"
          />
        </div>
        <Button variant="outline" onClick={loadOrders} data-testid="dwg-wo-refresh">
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh Orders
        </Button>
      </div>

      {orders === null ? (
        <Loading label="Loading orders for Work Order Release" />
      ) : orders.length === 0 ? (
        <EmptyState
          icon={Rocket}
          title="No manufacturing orders ready for Work Order Release"
          text="Approved manufacturing sales orders will appear here so Drawings can link BOQs, link drawings, and release work orders per panel / line item."
        />
      ) : (
        <div className="grid lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4 space-y-2" data-testid="dwg-wo-order-list">
            {orders.map((ord) => {
              const selected = ord.order_id === selectedOrderId;
              const sum = ord.summary || {};
              return (
                <button
                  key={ord.order_id}
                  type="button"
                  onClick={() => setSelectedOrderId(ord.order_id)}
                  data-testid={`dwg-wo-order-${ord.order_id}`}
                  className={cn(
                    "w-full text-left border rounded-lg p-3 transition-colors bg-white hover:bg-slate-50",
                    selected && "border-primary ring-1 ring-primary bg-sky-50/40"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-primary">{ord.order_no}</span>
                    <StatusBadge status={ord.workflow_stage || ord.status} />
                  </div>
                  <div className="text-sm font-medium mt-1 truncate">{ord.customer_name || "—"}</div>
                  <div className="text-xs text-muted-foreground truncate">{ord.project_name || "—"}</div>
                  <div className="mt-2 flex items-center gap-1.5 flex-wrap text-[11px]">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium tabular">
                      {sum.lines || 0} line{sum.lines === 1 ? "" : "s"}
                    </span>
                    {(sum.draft || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 tabular">
                        {sum.draft} draft
                      </span>
                    )}
                    {(sum.submitted || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 tabular">
                        {sum.submitted} submitted
                      </span>
                    )}
                    {(sum.approved || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 tabular">
                        {sum.approved} approved
                      </span>
                    )}
                    {(sum.released || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 tabular">
                        {sum.released} released
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-8 bg-white border rounded-lg p-4">
            {activeOrder ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-semibold">{activeOrder.order_no}</span>
                      <StatusBadge status={activeOrder.workflow_stage || activeOrder.status} />
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {activeOrder.customer_name} {activeOrder.project_name ? `· ${activeOrder.project_name}` : ""}
                    </div>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/orders/${activeOrder.order_id}?tab=engineering`}>
                      Open Full Order <ExternalLink className="h-3.5 w-3.5 ml-1" />
                    </Link>
                  </Button>
                </div>
                <WorkOrderReleasePanel key={activeOrder.order_id} orderId={activeOrder.order_id} onChanged={loadOrders} />
              </div>
            ) : (
              <div className="text-sm text-muted-foreground text-center py-8">Select an order on the left to release panel work orders.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Drawings() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("pending");
  const [dtype, setDtype] = useState("all");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [view, setView] = useState(() => {
    const t = params.get("tab");
    if (t === "pack" || t === "work-orders") return t;
    return "list";
  });
  const [woOrderId, setWoOrderId] = useState(() => params.get("order") || null);
  const [preset, setPreset] = useState(null);
  const [engQueue, setEngQueue] = useState([]);
  const [approveOrderTarget, setApproveOrderTarget] = useState(null);
  const [quickPreview, setQuickPreview] = useState(null);
  const startUpload = (type, pack) => { setPreset({ drawing_type: type, order_id: String(pack.order_id), project_name: (pack.project_name || "").trim() }); setUploadOpen(true); };
  const openWorkOrderRelease = (orderId) => {
    setSelectedId(null);
    setWoOrderId(orderId ? String(orderId) : null);
    setView("work-orders");
    const next = new URLSearchParams(params);
    next.set("tab", "work-orders");
    if (orderId) next.set("order", String(orderId));
    else next.delete("order");
    setParams(next, { replace: true });
  };
  const handleViewChange = (nextView) => {
    setView(nextView);
    const next = new URLSearchParams(params);
    if (nextView === "list") {
      next.delete("tab");
    } else {
      next.set("tab", nextView);
    }
    setParams(next, { replace: true });
  };
  const load = useCallback(async () => {
    setRows(null);
    try {
      const apiStatus = ["all", "pending", "approved"].includes(status) ? undefined : status;
      const [r, wf] = await Promise.all([
        api.get("/drawings", { params: { q: q || undefined, status: apiStatus, dtype: dtype === "all" ? undefined : dtype } }),
        api.get("/workflow/dashboard", { params: { dept: "ENG" } }).catch(() => ({ data: {} })),
      ]);
      const rawItems = r.data.items || [];
      const filteredItems =
        status === "pending"
          ? rawItems.filter((item) => !CLIENT_APPROVED_DRAWING_STATUSES.has(item.status))
          : status === "approved"
            ? rawItems.filter((item) => CLIENT_APPROVED_DRAWING_STATUSES.has(item.status))
            : rawItems;
      setRows(filteredItems); setPipeline(r.data.pipeline || {});
      setEngQueue(wf?.data?.orders || []);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status, dtype]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const o = params.get("open"); if (o) setSelectedId(Number(o)); }, [params]);
  useEffect(() => {
    const t = params.get("upload"); const ord = params.get("order");
    if (t && ord) { setPreset({ drawing_type: t, order_id: ord }); setUploadOpen(true); }
    const tabParam = params.get("tab");
    if (tabParam === "pack" || tabParam === "work-orders") {
      setView(tabParam);
      if (ord) setWoOrderId(ord);
    } else if (!tabParam && view !== "list") {
      setView("list");
    }
  }, [params]);
  return (
    <div>
      <PageHeader eyebrow="Engineering" title="Engineering & Drawings" subtitle="GA/IGA, SLD/System configuration, BOM, FAT drawings, client approvals, and per-panel Work Order Release.">
        <Button variant="outline" onClick={load} data-testid="dwg-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("drawings.create") && <Button onClick={() => { setPreset(null); setUploadOpen(true); }} data-testid="dwg-new"><Plus className="h-4 w-4 mr-1.5" />New drawing</Button>}
      </PageHeader>
      {!selectedId && engQueue.length > 0 && (
        <div className="mb-4 bg-card border rounded-lg p-3.5" data-testid="drawings-order-queue">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
              <PencilRuler className="h-4 w-4" />
              Manufacturing Sales Orders Awaiting Client Drawing Approval ({engQueue.length})
            </div>
            <div className="text-[11px] text-muted-foreground">
              Upload, internally approve, send to client, and record Client Approval to automatically move each order to Production &amp; Store
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {engQueue.map((ord) => (
              <div
                key={ord.id}
                className="border rounded-md p-2.5 bg-white flex flex-col justify-between gap-2 text-xs"
                data-testid={`eng-queue-${ord.id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Link to={`/orders/${ord.id}?tab=engineering`} className="font-mono font-semibold text-primary hover:underline">
                        {ord.order_no}
                      </Link>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium">
                        {ord.order_type || ord.workflow_type || "Manufacturing"}
                      </span>
                    </div>
                    <div className="truncate font-medium mt-0.5">{ord.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {ord.project_name}
                      {ord.delivery_date ? ` · Due ${fmtDate(ord.delivery_date)}` : ""}
                    </div>
                  </div>
                  <StatusBadge status={ord.workflow_stage || ord.status} />
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-1 border-t flex-wrap">
                  {(can("drawings.record_decision") || can("drawings.approve") || can("orders.approve")) && (
                    <Button
                      size="sm"
                      className="h-7 text-[11px] px-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => setApproveOrderTarget(ord)}
                      data-testid={`eng-queue-approve-${ord.id}`}
                    >
                      <Check className="h-3 w-3 mr-1" />Client Approved
                    </Button>
                  )}
                  {can("drawings.create") && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] px-2"
                      onClick={() => {
                        setPreset({
                          drawing_type: "GA",
                          order_id: String(ord.id),
                          customer_id: ord.customer_id ? String(ord.customer_id) : "",
                          project_name: (ord.project_name || "").trim(),
                        });
                        setUploadOpen(true);
                      }}
                      data-testid={`eng-queue-upload-${ord.id}`}
                    >
                      <Upload className="h-3 w-3 mr-1" />Upload Drawing
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px] px-2 text-primary border-primary/30 hover:bg-sky-50"
                    onClick={() => openWorkOrderRelease(ord.id)}
                    data-testid={`eng-queue-wo-release-${ord.id}`}
                  >
                    <Rocket className="h-3 w-3 mr-1" />Work Order Release
                  </Button>
                  <Link
                    to={`/orders/${ord.id}?tab=engineering`}
                    className="inline-flex items-center gap-1 rounded-md border px-2 h-7 text-[11px] font-medium text-primary hover:bg-slate-50"
                    data-testid={`eng-queue-open-${ord.id}`}
                  >
                    Engineering &amp; Drawings <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {selectedId ? <DrawingDetail id={selectedId} onBack={() => setSelectedId(null)} onChanged={load} /> : (
        <Tabs value={view} onValueChange={handleViewChange}>
          <TabsList className="mb-4">
            <TabsTrigger value="list" data-testid="dwg-tab-list">Drawings Queue</TabsTrigger>
            <TabsTrigger value="work-orders" data-testid="dwg-tab-work-orders"><Rocket className="h-3.5 w-3.5 mr-1.5" />Work Order Release</TabsTrigger>
            <TabsTrigger value="pack" data-testid="dwg-tab-pack"><ClipboardList className="h-3.5 w-3.5 mr-1.5" />Drawing Pack</TabsTrigger>
          </TabsList>
          <TabsContent value="work-orders"><WorkOrderReleaseTab initialOrderId={woOrderId} /></TabsContent>
          <TabsContent value="pack"><PackOverview onUpload={startUpload} /></TabsContent>
          <TabsContent value="list">
          <div className="flex flex-col md:flex-row gap-3 mb-4">
            <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search drawing no, title, project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="dwg-search" /></div>
            <Select value={dtype} onValueChange={setDtype}>
              <SelectTrigger className="md:w-40" data-testid="dwg-type-filter"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All types</SelectItem>{TYPES.map((t) => <SelectItem key={t} value={t} data-testid={`dwg-filter-type-option-${t}`}>{TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="md:w-56" data-testid="dwg-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pending client approval</SelectItem>
                <SelectItem value="approved">Client approved / Released</SelectItem>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUSES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? <EmptyState icon={PencilRuler} title={status === "pending" ? "No drawings pending client approval" : "No drawings yet"} text={status === "pending" ? "Client-approved drawings move automatically to Production and Store. Switch filter to Client approved / Released to view history." : "Upload your first GA/IGA or SLD drawing."} /> : (
            <div className="border rounded-lg bg-white overflow-x-auto" data-testid="dwg-table">
              <Table>
                <TableHeader><TableRow><TableHead>Drawing no</TableHead><TableHead>Title</TableHead><TableHead>Type</TableHead><TableHead>Customer</TableHead><TableHead>Order</TableHead><TableHead>Panel</TableHead><TableHead>Rev</TableHead><TableHead>Status</TableHead><TableHead>Updated</TableHead><TableHead className="text-right">File</TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)} data-testid={`dwg-row-${r.id}`}>
                      <TableCell className="font-mono text-[12px]">{r.drawing_no}</TableCell>
                      <TableCell className="font-medium">{r.title}</TableCell>
                      <TableCell data-testid={`dwg-row-type-${r.id}`}>{typeLabel(r.drawing_type)}</TableCell>
                      <TableCell>{r.customer_name || "—"}</TableCell>
                      <TableCell className="font-mono text-[11px]" onClick={(e) => { if (r.order_id) e.stopPropagation(); }}>
                        {r.order_id && r.order_no ? (
                          <Link to={`/orders/${r.order_id}?tab=engineering`} className="text-primary hover:underline">
                            {r.order_no}
                          </Link>
                        ) : (r.order_no || "—")}
                      </TableCell>
                      <TableCell className="text-xs" data-testid={`dwg-row-panel-${r.id}`}>{r.order_item ? <span className="whitespace-nowrap"><span className="text-slate-400 tabular">#{String(r.order_item.line_no).padStart(2, "0")}</span> {r.order_item.description}</span> : <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell>R{r.revision}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{timeAgo(r.updated_at)}</TableCell>
                      <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-slate-600 hover:text-primary"
                          title="View drawing inline"
                          onClick={() => setQuickPreview(r)}
                          data-testid={`dwg-row-view-${r.id}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-slate-600 hover:text-primary"
                          title="Download drawing"
                          onClick={() => downloadFile(`/drawings/${r.id}/download`, null, r.filename || `${r.drawing_no.replace(/\//g, "_")}.pdf`).catch((e) => toast.error(errText(e)))}
                          data-testid={`dwg-row-dl-${r.id}`}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          </TabsContent>
        </Tabs>
      )}
      <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} preset={preset} onSaved={(nid) => { load(); setSelectedId(nid); }} />
      <DrawingViewerDialog
        open={!!quickPreview}
        onOpenChange={(v) => !v && setQuickPreview(null)}
        drawingId={quickPreview?.id}
        drawingNo={quickPreview?.drawing_no}
        title={quickPreview?.title}
        filename={quickPreview?.filename || (quickPreview?.drawing_no ? `${quickPreview.drawing_no}.pdf` : "")}
        mimeType={quickPreview?.mime_type || ""}
        subtitle={quickPreview ? `${typeLabel(quickPreview.drawing_type)} · R${quickPreview.revision ?? 0}${quickPreview.order_no ? ` · Order ${quickPreview.order_no}` : ""}` : ""}
      />
      <ActionDlg
        open={Boolean(approveOrderTarget)}
        onOpenChange={(v) => { if (!v) setApproveOrderTarget(null); }}
        title={`Confirm Client Drawing Approval · ${approveOrderTarget?.order_no || ""}`}
        label="Client approval remarks (optional)"
        confirmLabel="Confirm Client Approval & Move to Production"
        testPrefix="eng-queue-approve-dlg"
        onConfirm={async (r) => {
          if (!approveOrderTarget) return;
          await api.post(`/workflow/orders/${approveOrderTarget.id}/approve-drawings`, {
            remarks: r || "Client approved drawings — moved to Production & Store",
          });
          toast.success(`SO ${approveOrderTarget.order_no} client drawing approved — moved from Drawings to Production & Store`);
          setApproveOrderTarget(null);
          await load();
        }}
      />
    </div>
  );
}
