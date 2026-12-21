import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { Upload, Search, PackageOpen, FileText, ChevronLeft, ChevronRight, FolderOpen, Trash2, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, postDownload } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useMeta, canUploadCategory } from "@/lib/meta";
import { useCanDelete } from "@/lib/canDelete";
import { fmtDateTime, fmtBytes } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Loading } from "@/components/erp/common";
import UploadDialog from "@/components/erp/UploadDialog";
import DocumentSheet, { HardDeleteDialog } from "@/components/erp/DocumentSheet";

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "ARCHIVE_REQUESTED", "ARCHIVED"];

function DeletedLogDialog({ open, onOpenChange }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!open) return;
    setData(null);
    api.get("/documents/deleted-log", { params: { limit: 200 } })
      .then((r) => setData(r.data))
      .catch((e) => { toast.error(errText(e)); onOpenChange(false); });
  }, [open, onOpenChange]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl" data-testid="documents-deleted-log-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><History className="h-5 w-5" />Permanently deleted documents</DialogTitle>
          <DialogDescription>
            Every <b>Delete permanently</b> action in the Document Repository is captured here with who, when, why and how many files were wiped.
            The audit log itself is append-only — rows on this screen cannot be edited or hidden.
          </DialogDescription>
        </DialogHeader>
        {!data ? <Loading /> : data.items.length === 0 ? (
          <EmptyState icon={History} title="No permanent deletions yet" text="Admins who wipe a document from the repository will show up here." />
        ) : (
          <div className="border rounded-lg overflow-auto max-h-[65vh]" data-testid="documents-deleted-log-table">
            <Table>
              <TableHeader className="sticky top-0 bg-slate-50 z-10"><TableRow>
                <TableHead>When</TableHead><TableHead>By</TableHead><TableHead>Document</TableHead>
                <TableHead>Order</TableHead><TableHead className="text-right">Revisions</TableHead>
                <TableHead className="text-right">Files</TableHead><TableHead>Reason</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {data.items.map((r) => (
                  <TableRow key={r.id} data-testid={`documents-deleted-log-row-${r.id}`}>
                    <TableCell className="text-xs whitespace-nowrap">{fmtDateTime(r.at)}<div className="text-muted-foreground">{r.ip}</div></TableCell>
                    <TableCell className="text-xs">{r.by_name || "—"}<div className="text-muted-foreground">{r.department}</div></TableCell>
                    <TableCell className="font-mono text-xs">{r.doc_no}</TableCell>
                    <TableCell className="font-mono text-xs">{r.order_no || "—"}</TableCell>
                    <TableCell className="text-right tabular text-xs">{r.versions_removed ?? "—"}</TableCell>
                    <TableCell className="text-right text-xs">
                      {r.files_removed ?? 0} wiped
                      {r.files_missing ? <div className="text-amber-700">{r.files_missing} already missing</div> : null}
                    </TableCell>
                    <TableCell className="text-xs max-w-[300px] whitespace-normal">{r.remarks || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function Documents() {
  const { user, can } = useAuth();
  const canDelete = useCanDelete();
  const meta = useMeta();
  const [sp, setSp] = useSearchParams();
  const [data, setData] = useState(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState([]);
  const [upload, setUpload] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [rowDelete, setRowDelete] = useState(null);
  const [showLog, setShowLog] = useState(false);
  const category = sp.get("category") || "all";
  const status = sp.get("status") || "all";
  const archived = sp.get("archived") === "1";
  const page = Number(sp.get("page") || 1);
  const openDoc = sp.get("doc");
  const setParam = (k, v) => { const n = new URLSearchParams(sp); if (!v || v === "all") n.delete(k); else n.set(k, v); if (k !== "page" && k !== "doc") n.delete("page"); setSp(n); };

  const load = useCallback(async () => {
    const r = await api.get("/documents", { params: { q: q || undefined, category: category === "all" ? undefined : category, status: status === "all" ? undefined : status,
      include_archived: archived || undefined, date_from: dateFrom || undefined, date_to: dateTo || undefined, page, page_size: 50 } });
    setData(r.data);
  }, [q, category, status, archived, dateFrom, dateTo, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const visibleCats = (meta?.categories || []).filter((c) => user.department.data_scope === "ALL" || c.view_departments.includes(user.department.code) || c.upload_departments.includes(user.department.code));
  const canUploadAny = (meta?.categories || []).some((c) => canUploadCategory(user, c));
  const allSel = data && data.items.length > 0 && data.items.every((d) => sel.includes(d.id));
  const exportZip = async () => {
    try { await postDownload("/documents/export-zip", { document_ids: sel }, "documents_export.zip"); toast.success(`${sel.length} document(s) exported`); setSel([]); }
    catch (e) { toast.error(errText(e, "Export failed")); }
  };

  return (
    <div data-testid="documents-page">
      <PageHeader eyebrow="Enterprise Document Management" title="Document Repository" subtitle="All order documents stored on the ERP server — revision-controlled, approval-tracked and SHA-256 fingerprinted.">
        {canDelete && <Button variant="outline" onClick={() => setShowLog(true)} data-testid="documents-deleted-log-button"><History className="h-4 w-4 mr-1.5" />Deleted log</Button>}
        {can("documents.export") && <Button variant="outline" disabled={!sel.length} onClick={exportZip} data-testid="documents-export-zip-button"><PackageOpen className="h-4 w-4 mr-1.5" />Export ZIP {sel.length ? `(${sel.length})` : ""}</Button>}
        {canUploadAny && <Button onClick={() => setUpload(true)} data-testid="documents-upload-button"><Upload className="h-4 w-4 mr-1.5" />Upload</Button>}
      </PageHeader>
      <div className="bg-card border rounded-lg">
        <div className="flex flex-col xl:flex-row gap-2 p-3 border-b" data-testid="table-toolbar">
          <div className="relative flex-1 xl:max-w-sm"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input className="pl-8" placeholder="Doc ID, title, file name, order, customer…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="documents-search-input" /></div>
          <div className="flex flex-wrap gap-2 items-center">
            <Select value={category} onValueChange={(v) => setParam("category", v)}>
              <SelectTrigger className="w-56" data-testid="documents-category-filter"><SelectValue placeholder="Category" /></SelectTrigger>
              <SelectContent className="max-h-72"><SelectItem value="all">All categories</SelectItem>{visibleCats.map((c) => <SelectItem key={c.code} value={c.code}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={status} onValueChange={(v) => setParam("status", v)}>
              <SelectTrigger className="w-44" data-testid="documents-status-filter"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
            </Select>
            <Input type="date" className="w-40" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} data-testid="documents-date-from" title="Updated from" />
            <Input type="date" className="w-40" value={dateTo} onChange={(e) => setDateTo(e.target.value)} data-testid="documents-date-to" title="Updated to" />
            <label className="flex items-center gap-2 text-sm px-1"><Switch checked={archived} onCheckedChange={(v) => setParam("archived", v ? "1" : null)} data-testid="documents-archived-toggle" />Include archived</label>
          </div>
        </div>
        {!data ? <Loading /> : data.items.length === 0 ? <div className="p-6"><EmptyState icon={FolderOpen} title="No documents found" text="Try other filters, or upload documents to an order." /></div> : (
          <div className="overflow-x-auto">
            <Table data-testid="documents-table">
              <TableHeader><TableRow className="bg-slate-50">
                <TableHead className="w-10"><Checkbox checked={allSel} onCheckedChange={(v) => setSel(v ? data.items.map((d) => d.id) : [])} data-testid="documents-select-all" /></TableHead>
                <TableHead>Document</TableHead><TableHead>Order</TableHead><TableHead>Category</TableHead><TableHead>Rev</TableHead><TableHead>File</TableHead><TableHead>Updated</TableHead><TableHead>Status</TableHead>
                {canDelete && <TableHead className="w-10"></TableHead>}
              </TableRow></TableHeader>
              <TableBody>
                {data.items.map((d) => (
                  <TableRow key={d.id} className="cursor-pointer" onClick={() => setParam("doc", String(d.id))} data-testid={`documents-row-${d.id}`}>
                    <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={sel.includes(d.id)} onCheckedChange={(v) => setSel(v ? [...sel, d.id] : sel.filter((x) => x !== d.id))} data-testid={`documents-select-${d.id}`} /></TableCell>
                    <TableCell className="min-w-[220px]"><div className="flex items-center gap-2"><FileText className="h-4 w-4 text-slate-500 shrink-0" /><div><div className="font-medium text-sm">{d.title}</div><div className="font-mono text-[11px] text-muted-foreground">{d.doc_no}</div></div></div></TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}><Link to={`/orders/${d.order_id}?tab=documents`} className="font-mono text-xs text-primary hover:underline whitespace-nowrap">{d.order_no}</Link><div className="text-[11px] text-muted-foreground truncate max-w-[200px]">{d.customer_name}</div></TableCell>
                    <TableCell className="text-sm">{d.category_name}</TableCell>
                    <TableCell><span className="font-mono text-xs font-semibold rounded bg-slate-100 px-1.5 py-0.5">{d.revision_label}</span></TableCell>
                    <TableCell className="text-xs"><div className="truncate max-w-[200px]">{d.current_version?.original_filename}</div><div className="text-muted-foreground">{fmtBytes(d.current_version?.file_size)}</div></TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{fmtDateTime(d.updated_at)}<div className="text-muted-foreground">{d.current_version?.uploaded_by?.full_name}</div></TableCell>
                    <TableCell><StatusBadge status={d.status} /></TableCell>
                    {canDelete && <TableCell onClick={(e) => e.stopPropagation()}>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-red-700 hover:text-red-800 hover:bg-red-50"
                              aria-label="Delete permanently"
                              onClick={() => setRowDelete(d)}
                              data-testid={`documents-row-delete-${d.id}`}><Trash2 className="h-4 w-4" /></Button>
                    </TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {data && data.total > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5 border-t text-sm text-muted-foreground">
            <span data-testid="documents-total">{data.total} document(s){sel.length ? ` · ${sel.length} selected` : ""}</span>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="outline" className="h-8 w-8" disabled={page <= 1} onClick={() => setParam("page", String(page - 1))}><ChevronLeft className="h-4 w-4" /></Button>
              <span className="tabular">Page {page} / {pages}</span>
              <Button size="icon" variant="outline" className="h-8 w-8" disabled={page >= pages} onClick={() => setParam("page", String(page + 1))}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        )}
      </div>
      <UploadDialog open={upload} onOpenChange={setUpload} onDone={load} />
      <DocumentSheet docId={openDoc ? Number(openDoc) : null} open={!!openDoc} onOpenChange={(o) => !o && setParam("doc", null)} onChanged={load} />
      <HardDeleteDialog doc={rowDelete} open={!!rowDelete} onOpenChange={(o) => !o && setRowDelete(null)} onDone={() => { setRowDelete(null); load(); }} />
      <DeletedLogDialog open={showLog} onOpenChange={setShowLog} />
    </div>
  );
}
