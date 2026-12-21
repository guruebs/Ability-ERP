import React, { useCallback, useEffect, useState } from "react";
import { Plus, Factory, CheckCircle2, Hash, TrendingUp, ExternalLink, Eye, Download, FileText, PencilRuler, X } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { JobProgressDialog, ProgressMeter } from "@/components/erp/JobProgressDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { JobPanelsDialog } from "@/components/erp/JobPanelsDialog";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { fmtDate, fmtBytes } from "@/lib/format";

const J_STATUSES = ["PENDING", "PLANNED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"];

function getDrawingItemUrl(item) {
  if (item.source === "document") {
    return `/documents/versions/${item.version_id || item.id}/file`;
  }
  return `/drawings/${item.id}/download`;
}

function getPreviewKind(filename = "", mimeType = "") {
  const m = String(mimeType || "").toLowerCase();
  const f = String(filename || "").toLowerCase();
  if (m.includes("pdf") || f.endsWith(".pdf")) return "pdf";
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f)) return "image";
  if (m.startsWith("text/") || /\.(txt|csv|log)$/i.test(f)) return "text";
  return "binary";
}

function JobDrawingsDialog({ job, initialPreviewItem, open, onOpenChange }) {
  const [data, setData] = useState(null);
  const [previewItem, setPreviewItem] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewText, setPreviewText] = useState(null);
  const [previewKind, setPreviewKind] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const clearPreview = useCallback(() => {
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setPreviewText(null);
    setPreviewKind(null);
    setPreviewItem(null);
  }, []);

  const openPreview = useCallback(async (item) => {
    if (!item) return;
    setPreviewItem(item);
    setPreviewBusy(true);
    setPreviewText(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    try {
      const r = await api.get(getDrawingItemUrl(item), {
        params: { inline: 1 },
        responseType: "blob",
      });
      const contentType = r.headers?.["content-type"] || item.mime_type || r.data?.type || "";
      const kind = getPreviewKind(item.filename, contentType);
      setPreviewKind(kind);
      if (kind === "text") {
        setPreviewText(await r.data.text());
      } else if (kind === "pdf" || kind === "image") {
        const blob = contentType ? new Blob([r.data], { type: contentType }) : r.data;
        setPreviewUrl(URL.createObjectURL(blob));
      }
    } catch (e) {
      toast.error(errText(e, "Could not preview drawing"));
      setPreviewKind("error");
    } finally {
      setPreviewBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !job?.id) return;
    setData(null);
    clearPreview();
    api
      .get(`/production/${job.id}/drawings`)
      .then((r) => {
        setData(r.data);
        if (initialPreviewItem) {
          openPreview(initialPreviewItem);
        }
      })
      .catch((e) => {
        toast.error(errText(e, "Failed to load drawings"));
        setData({ drawings: job.drawings || [], drawing_docs: job.drawing_docs || [] });
        if (initialPreviewItem) openPreview(initialPreviewItem);
      });
    return () => {
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [open, job, initialPreviewItem, clearPreview, openPreview]);

  const handleDownload = async (item) => {
    try {
      await downloadFile(getDrawingItemUrl(item), null, item.filename || "drawing.pdf");
    } catch (e) {
      toast.error(errText(e, "Download failed"));
    }
  };

  const allItems = [
    ...(data?.drawings || []),
    ...(data?.drawing_docs || []),
  ];

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) clearPreview(); onOpenChange(v); }}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="job-drawings-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PencilRuler className="h-5 w-5 text-primary" />
            Drawings · {job?.job_no}
          </DialogTitle>
          <DialogDescription>
            {job?.order_no ? `Sales Order ${job.order_no}` : "Production Job Card"}
            {job?.title ? ` · ${job.title}` : ""}
            {job?.customer_name ? ` · ${job.customer_name}` : ""}
          </DialogDescription>
        </DialogHeader>

        {data === null ? (
          <Loading label="Loading drawings" />
        ) : allItems.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No drawings attached to this order yet"
            text="Drawings uploaded in Engineering & Drawings for this sales order will appear here automatically for Production to view and download."
          />
        ) : (
          <div className="space-y-4">
            <div className="border rounded-lg divide-y bg-white">
              {allItems.map((item) => {
                const isActive = previewItem && previewItem.id === item.id && previewItem.source === item.source;
                const code = item.source === "document" ? item.doc_no : item.drawing_no;
                const metaLabel =
                  item.source === "document"
                    ? `${item.category_code} · ${item.version || "1.0"}`
                    : `${item.drawing_type || "GA"} · R${item.revision ?? 0}`;
                return (
                  <div
                    key={`${item.source}-${item.id}`}
                    className={`p-3 flex flex-wrap items-center justify-between gap-3 ${isActive ? "bg-sky-50/70" : ""}`}
                    data-testid={`job-drawing-item-${item.source}-${item.id}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-primary">{code}</span>
                        <StatusBadge status={item.status} />
                        {item.is_primary && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Panel Drawing
                          </span>
                        )}
                        <span className="text-[11px] text-muted-foreground">{metaLabel}</span>
                      </div>
                      <div className="text-sm font-medium mt-0.5 truncate">{item.title}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {item.filename}
                        {item.file_size ? ` · ${fmtBytes(item.file_size)}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant={isActive ? "default" : "outline"}
                        onClick={() => openPreview(item)}
                        data-testid={`job-drawing-view-${item.source}-${item.id}`}
                      >
                        <Eye className="h-3.5 w-3.5 mr-1" />View
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownload(item)}
                        data-testid={`job-drawing-download-${item.source}-${item.id}`}
                      >
                        <Download className="h-3.5 w-3.5 mr-1" />Download
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {previewItem && (
              <div className="border rounded-lg overflow-hidden bg-slate-50" data-testid="job-drawing-preview-pane">
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border-b">
                  <div className="min-w-0 text-xs">
                    <span className="font-mono font-semibold text-primary mr-2">
                      {previewItem.source === "document" ? previewItem.doc_no : previewItem.drawing_no}
                    </span>
                    <span className="font-medium">{previewItem.filename}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleDownload(previewItem)}>
                      <Download className="h-3 w-3 mr-1" />Download
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={clearPreview} title="Close preview">
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="p-3">
                  {previewBusy ? (
                    <Loading label="Loading drawing preview" />
                  ) : previewKind === "pdf" && previewUrl ? (
                    <iframe
                      title={previewItem.filename || "Drawing preview"}
                      src={previewUrl}
                      className="w-full h-[60vh] rounded border bg-white"
                    />
                  ) : previewKind === "image" && previewUrl ? (
                    <div className="bg-white rounded border p-2 flex justify-center">
                      <img
                        src={previewUrl}
                        alt={previewItem.title || previewItem.filename}
                        className="max-h-[60vh] object-contain"
                      />
                    </div>
                  ) : previewKind === "text" && previewText != null ? (
                    <pre className="text-xs bg-white border rounded p-3 max-h-[50vh] overflow-auto whitespace-pre-wrap">
                      {previewText}
                    </pre>
                  ) : (
                    <div className="text-center py-8 text-sm text-muted-foreground space-y-3">
                      <div>Inline preview is not available for <span className="font-mono text-slate-700">{previewItem.filename}</span> (e.g. CAD DWG/DXF or spreadsheet).</div>
                      <Button size="sm" onClick={() => handleDownload(previewItem)}>
                        <Download className="h-4 w-4 mr-1.5" />Download Drawing File
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex items-center justify-between sm:justify-between">
          {job?.order_id ? (
            <Button asChild size="sm" variant="outline">
              <Link to={`/orders/${job.order_id}?tab=engineering`}>
                Open Order Engineering &amp; Drawings <ExternalLink className="h-3.5 w-3.5 ml-1" />
              </Link>
            </Button>
          ) : <span />}
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function JobDialog({ open, onOpenChange, orders, onSaved }) {
  const [f, setF] = useState({ order_id: "", title: "", panel_type: "", planned_quantity: 1, priority: "NORMAL", notes: "" });
  useEffect(() => { if (open) setF({ order_id: "", title: "", panel_type: "", planned_quantity: 1, priority: "NORMAL", notes: "" }); }, [open]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...f, order_id: Number(f.order_id), planned_quantity: Number(f.planned_quantity) };
      const r = await api.post("/production", body);
      toast.success(`Job ${r.data.job_no} created`); onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" data-testid="job-dialog">
        <DialogHeader><DialogTitle>New production job card</DialogTitle></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-2 gap-3">
          <Field label="Order" required className="col-span-2">
            <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}>
              <SelectTrigger data-testid="job-order"><SelectValue placeholder="Pick an order" /></SelectTrigger>
              <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Title" required className="col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="job-title" required /></Field>
          <Field label="Panel type"><Input value={f.panel_type} onChange={(e) => setF({ ...f, panel_type: e.target.value })} data-testid="job-panel" /></Field>
          <Field label="Qty"><Input type="number" min="1" value={f.planned_quantity} onChange={(e) => setF({ ...f, planned_quantity: e.target.value })} data-testid="job-qty" /></Field>
          <Field label="Priority">
            <Select value={f.priority} onValueChange={(v) => setF({ ...f, priority: v })}>
              <SelectTrigger data-testid="job-priority"><SelectValue /></SelectTrigger>
              <SelectContent>{["LOW", "NORMAL", "HIGH", "URGENT"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="job-notes" /></Field>
          <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" data-testid="job-save">Create job</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Production() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [prdQueue, setPrdQueue] = useState([]);
  const [status, setStatus] = useState("all");
  const [open, setOpen] = useState(false);
  const [panelsJob, setPanelsJob] = useState(null);
  const [progressJob, setProgressJob] = useState(null);
  const [drawingsTarget, setDrawingsTarget] = useState(null); // { job, initialPreviewItem }
  const [sp] = useSearchParams();
  const focusJob = Number(sp.get("job")) || null;
  const load = useCallback(async () => {
    const params = status !== "all" ? { status } : {};
    const [j, o, wf] = await Promise.all([
      api.get("/production", { params }),
      api.get("/orders", { params: { page_size: 100 } }),
      api.get("/workflow/dashboard", { params: { dept: "PRD" } }).catch(() => ({ data: {} })),
    ]);
    setRows(j.data); setOrders(o.data.items || []); setPrdQueue(wf?.data?.orders || []);
  }, [status]);
  useEffect(() => { load(); }, [load]);
  const updateStatus = async (j, next) => {
    try { await api.put(`/production/${j.id}`, { status: next }); toast.success(`Status: ${next}`); load(); }
    catch (e2) { toast.error(errText(e2)); }
  };
  const quickDownloadDrawing = async (item) => {
    try {
      await downloadFile(getDrawingItemUrl(item), null, item.filename || "drawing.pdf");
    } catch (e) {
      toast.error(errText(e, "Failed to download drawing"));
    }
  };
  if (!rows) return <Loading />;
  return (
    <div data-testid="production-page">
      <PageHeader eyebrow="Phase 4" title="Production job cards" subtitle="Shop-floor work cards linked to sales orders with drawing view & download access.">
        {can("production.create") && <Button onClick={() => setOpen(true)} data-testid="new-job-btn"><Plus className="h-4 w-4 mr-1.5" />New job card</Button>}
      </PageHeader>
      {prdQueue.length > 0 && (
        <div className="mb-4 bg-card border rounded-lg p-3.5" data-testid="production-order-queue">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
              <Factory className="h-4 w-4" />
              Sales Orders Released to Production ({prdQueue.length})
            </div>
            <div className="text-[11px] text-muted-foreground">
              Manufacturing orders automatically released here after drawing approval
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {prdQueue.map((ord) => (
              <div
                key={ord.id}
                className="border rounded-md p-2.5 bg-white flex flex-col justify-between gap-2 text-xs"
                data-testid={`prd-queue-${ord.id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link to={`/orders/${ord.id}?tab=workflow`} className="font-mono font-semibold text-primary hover:underline">
                      {ord.order_no}
                    </Link>
                    <div className="truncate font-medium mt-0.5">{ord.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {ord.project_name}
                      {ord.delivery_date ? ` · Due ${fmtDate(ord.delivery_date)}` : ""}
                    </div>
                  </div>
                  <StatusBadge status={ord.workflow_stage || ord.status} />
                </div>
                <div className="flex items-center justify-end gap-2 pt-1 border-t">
                  <Link
                    to={`/orders/${ord.id}?tab=engineering`}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-700 hover:text-primary font-medium"
                    data-testid={`prd-queue-drawings-${ord.id}`}
                  >
                    <PencilRuler className="h-3 w-3" />Drawings
                  </Link>
                  <Link
                    to={`/orders/${ord.id}?tab=workflow`}
                    className="inline-flex items-center gap-0.5 text-[11px] text-primary font-medium hover:underline"
                  >
                    Open <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex gap-2 mb-3">
        <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-[200px]" data-testid="prod-status-filter"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All statuses</SelectItem>{J_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
      </div>
      {rows.length === 0 ? <EmptyState icon={Factory} title="No production jobs" text="Create a job card linked to an order to start." /> : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <Table><TableHeader><TableRow><TableHead>Job #</TableHead><TableHead>Order</TableHead><TableHead>Title</TableHead><TableHead>Panel</TableHead><TableHead>Drawing</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Status</TableHead><TableHead>Progress</TableHead><TableHead>Priority</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((j) => {
              const firstItem = j.primary_drawing || j.drawings?.[0] || j.drawing_docs?.[0] || null;
              const drawingCount = Number(j.drawing_count || (j.drawings?.length || 0) + (j.drawing_docs?.length || 0));
              return (
              <TableRow key={j.id} data-testid={`job-row-${j.id}`} className={focusJob === j.id ? "bg-primary/5 ring-1 ring-inset ring-primary/30" : undefined}>
                <TableCell className="font-mono text-xs">{j.job_no}</TableCell>
                <TableCell className="font-mono text-xs">{j.order_no}</TableCell>
                <TableCell>{j.title}</TableCell>
                <TableCell>{j.panel_type}</TableCell>
                <TableCell data-testid={`job-drawing-cell-${j.id}`}>
                  {firstItem ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setDrawingsTarget({ job: j, initialPreviewItem: firstItem })}
                        className="font-mono text-xs text-primary hover:underline"
                        title="View drawing"
                      >
                        {firstItem.source === "document" ? firstItem.doc_no : firstItem.drawing_no}
                      </button>
                      {drawingCount > 1 && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          +{drawingCount - 1}
                        </span>
                      )}
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-slate-600 hover:text-primary"
                        title="View drawing"
                        onClick={() => setDrawingsTarget({ job: j, initialPreviewItem: firstItem })}
                        data-testid={`job-quick-view-dwg-${j.id}`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-slate-600 hover:text-primary"
                        title="Download drawing"
                        onClick={() => quickDownloadDrawing(firstItem)}
                        data-testid={`job-quick-dl-dwg-${j.id}`}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">No drawing</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular">{j.completed_quantity || 0}/{j.planned_quantity}</TableCell>
                <TableCell><StatusBadge status={j.status} /></TableCell><TableCell data-testid={`job-progress-${j.id}`}><ProgressMeter pct={j.progress_pct} date={j.progress_date} /></TableCell><TableCell>{j.priority}</TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {can("production.edit") && (j.status === "PLANNED" || j.status === "PENDING") && <Button size="sm" variant="outline" onClick={() => updateStatus(j, "IN_PROGRESS")} data-testid={`start-${j.id}`}>Start</Button>}
                  {can("production.edit") && j.status === "IN_PROGRESS" && <Button size="sm" variant="outline" onClick={() => updateStatus(j, "COMPLETED")} data-testid={`finish-${j.id}`}><CheckCircle2 className="h-3.5 w-3.5 mr-1" />Complete</Button>}
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-1"
                    onClick={() => setDrawingsTarget({ job: j, initialPreviewItem: null })}
                    data-testid={`job-drawings-${j.id}`}
                  >
                    <PencilRuler className="h-3.5 w-3.5 mr-1" />
                    Drawings{drawingCount > 0 ? ` (${drawingCount})` : ""}
                  </Button>
                  {j.status !== "CANCELLED" && <Button size="sm" variant="outline" className="ml-1" onClick={() => setProgressJob(j)} data-testid={`log-progress-${j.id}`}><TrendingUp className="h-3.5 w-3.5 mr-1" />Progress</Button>}
                  <Button size="sm" variant="ghost" className="ml-1" onClick={() => setPanelsJob(j)} data-testid={`panels-${j.id}`}><Hash className="h-3.5 w-3.5 mr-1" />Panels</Button>
                  <span className="inline-block ml-1"><DeleteBinButton entityType="production_job" entityId={j.id} label={`${j.job_no} — ${j.title}`} onDeleted={load} testIdPrefix={`job-delete-${j.id}`} /></span>
                </TableCell>
              </TableRow>);
            })}</TableBody></Table>
        </div>)}
      <JobDialog open={open} onOpenChange={setOpen} orders={orders} onSaved={load} />
      <JobProgressDialog job={progressJob} open={!!progressJob} onOpenChange={(v) => !v && setProgressJob(null)} onSaved={load} />
      <JobDrawingsDialog
        job={drawingsTarget?.job}
        initialPreviewItem={drawingsTarget?.initialPreviewItem}
        open={!!drawingsTarget}
        onOpenChange={(v) => !v && setDrawingsTarget(null)}
      />
      {panelsJob && (
        <JobPanelsDialog job={panelsJob} open onOpenChange={(v) => !v && setPanelsJob(null)}
          onChanged={load} />
      )}
    </div>
  );
}
