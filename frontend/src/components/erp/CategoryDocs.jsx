import React, { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Lock, Upload, FileText, FolderOpen, ChevronRight, Eye } from "lucide-react";
import { api } from "@/lib/api";
import { fmtDateTime, fmtBytes } from "@/lib/format";
import { StatusBadge } from "@/components/erp/common";
import UploadDialog from "@/components/erp/UploadDialog";
import DocumentSheet from "@/components/erp/DocumentSheet";
import PreviewDialog from "@/components/erp/PreviewDialog";

/** Lists an order's documents grouped by category, honouring department category access. */
export default function CategoryDocs({ order, codes, onChanged }) {
  const cats = order.categories.filter((c) => !codes || codes.includes(c.code));
  const visibleCodes = cats.filter((c) => c.visible).map((c) => c.code);
  const [docs, setDocs] = useState(null);
  const [upload, setUpload] = useState(null);
  const [openDoc, setOpenDoc] = useState(null);
  const [previewVer, setPreviewVer] = useState(null);

  const load = useCallback(async () => {
    if (!visibleCodes.length) { setDocs([]); return; }
    const r = await api.get("/documents", { params: { order_id: order.id, category: visibleCodes.join(","), page_size: 500 } });
    setDocs(r.data.items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, visibleCodes.join(",")]);
  useEffect(() => { load(); }, [load]);
  const changed = () => { load(); onChanged && onChanged(); };

  return (
    <div className="space-y-4">
      {cats.map((c) => {
        const list = (docs || []).filter((d) => d.category_code === c.code);
        return (
          <div key={c.code} className="border rounded-lg bg-card" data-testid={`category-section-${c.code}`}>
            <div className="flex items-center gap-3 px-4 py-2.5 border-b bg-slate-50 rounded-t-lg">
              {c.visible ? <FolderOpen className="h-4 w-4 text-primary" /> : <Lock className="h-4 w-4 text-slate-400" />}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-900">{c.name}</div>
                <div className="text-[11px] text-muted-foreground font-mono truncate">{order.folder_path}/{c.folder_name}</div>
              </div>
              {c.visible && <span className="text-xs text-muted-foreground tabular">{c.total} doc{c.total === 1 ? "" : "s"}</span>}
              {c.can_upload && (
                <Button size="sm" variant="outline" className="h-8" onClick={() => setUpload(c.code)} data-testid={`category-upload-button-${c.code}`}>
                  <Upload className="h-3.5 w-3.5 mr-1.5" />Upload
                </Button>
              )}
            </div>
            {!c.visible ? (
              <div className="px-4 py-4 text-sm text-muted-foreground flex items-center gap-2" data-testid={`category-locked-${c.code}`}>
                <Lock className="h-4 w-4" />Restricted — your department does not have access to this category.
              </div>
            ) : docs === null ? (
              <div className="px-4 py-4 text-sm text-muted-foreground">Loading…</div>
            ) : list.length === 0 ? (
              <div className="px-4 py-4 text-sm text-muted-foreground">No documents yet.{c.can_upload ? " Use Upload to add files." : ""}</div>
            ) : (
              <div className="divide-y">
                {list.map((d) => (
                  <div key={d.id} onClick={() => setOpenDoc(d.id)} data-testid={`document-row-${d.id}`}
                    className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-slate-50 transition-colors cursor-pointer">
                    <FileText className="h-4 w-4 text-slate-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 truncate">{d.title} <span className="ml-1 text-xs font-mono text-slate-500">{d.revision_label}</span></div>
                      <div className="text-xs text-muted-foreground truncate">{d.doc_no} · {d.current_version?.original_filename} · {fmtBytes(d.current_version?.file_size)} · {d.current_version?.uploaded_by?.full_name} · {fmtDateTime(d.updated_at)}</div>
                    </div>
                    {d.current_version && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs px-2 shrink-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewVer({ ...d.current_version, revision_label: d.revision_label });
                        }}
                        data-testid={`document-quick-view-${d.id}`}
                      >
                        <Eye className="h-3.5 w-3.5 mr-1" />View
                      </Button>
                    )}
                    <StatusBadge status={d.status} />
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <UploadDialog open={!!upload} onOpenChange={(o) => !o && setUpload(null)} orderId={order.id} categoryCode={upload} allowedCategories={upload ? [upload] : null} onDone={changed} />
      <DocumentSheet docId={openDoc} open={!!openDoc} onOpenChange={(o) => !o && setOpenDoc(null)} onChanged={changed} />
      <PreviewDialog version={previewVer} open={!!previewVer} onOpenChange={(o) => !o && setPreviewVer(null)} />
    </div>
  );
}
