import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import { api, errMsg, downloadFile } from "@/lib/api";
import { Loading } from "@/components/erp/common";
import { useAuth } from "@/lib/auth";

const TABLE_EXT = ["xlsx", "xls", "csv", "txt"];
const IMG_EXT = ["png", "jpg", "jpeg", "gif", "webp"];

export const previewKind = (filename) => {
  const ext = (filename || "").split(".").pop().toLowerCase();
  if (ext === "pdf") return "pdf";
  if (IMG_EXT.includes(ext)) return "image";
  if (TABLE_EXT.includes(ext)) return "table";
  return null;
};

export default function PreviewDialog({ version, open, onOpenChange }) {
  const { can } = useAuth();
  const [url, setUrl] = useState(null);
  const [table, setTable] = useState(null);
  const [sheet, setSheet] = useState(0);
  const [err, setErr] = useState("");
  const kind = version ? previewKind(version.original_filename) : null;

  useEffect(() => {
    if (!open || !version) return;
    let revoke;
    setErr(""); setUrl(null); setTable(null); setSheet(0);
    (async () => {
      try {
        if (kind === "table") {
          const r = await api.get(`/documents/versions/${version.id}/preview`);
          setTable(r.data);
        } else if (kind) {
          const r = await api.get(`/documents/versions/${version.id}/file`, { params: { inline: true }, responseType: "blob" });
          const blob = new Blob([r.data], { type: kind === "pdf" ? "application/pdf" : r.data.type });
          revoke = URL.createObjectURL(blob);
          setUrl(revoke);
        }
      } catch (e) { setErr(await errMsg(e, "Preview failed")); }
    })();
    return () => revoke && URL.revokeObjectURL(revoke);
  }, [open, version, kind]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="document-preview-dialog" className="max-w-5xl w-[96vw] h-[88vh] flex flex-col p-0 gap-0">
        <DialogHeader className="px-5 py-3 border-b">
          <DialogTitle className="text-base flex items-center gap-2 pr-8">
            <span className="truncate">{version?.original_filename}</span>
            <span className="text-xs text-muted-foreground font-normal">{version?.revision_label}</span>
            {can("documents.download") && version && (
              <Button size="sm" variant="outline" className="ml-auto h-7" data-testid="preview-download-button"
                onClick={() => downloadFile(`/documents/versions/${version.id}/file`, {}, version.original_filename)}><Download className="h-3.5 w-3.5 mr-1" />Download</Button>
            )}
          </DialogTitle>
          <DialogDescription className="sr-only">Document preview</DialogDescription>
        </DialogHeader>
        <div className="flex-1 min-h-0 bg-slate-100">
          {err && <div className="p-6 text-sm text-red-700">{err}</div>}
          {!err && !kind && <div className="p-10 text-center text-sm text-muted-foreground">Preview is not available for this file type. Use Download to open it locally.</div>}
          {!err && kind && !url && !table && <Loading text="Loading preview…" />}
          {kind === "pdf" && url && <iframe title="pdf" src={url} className="w-full h-full bg-white" data-testid="preview-pdf-frame" />}
          {kind === "image" && url && <div className="h-full flex items-center justify-center p-4"><img src={url} alt="preview" className="max-h-full max-w-full shadow" data-testid="preview-image" /></div>}
          {table && (
            <div className="h-full flex flex-col">
              {table.sheets.length > 1 && (
                <div className="flex gap-1 px-3 pt-2 bg-white border-b overflow-x-auto">
                  {table.sheets.map((s, i) => (
                    <button key={s.name} onClick={() => setSheet(i)} className={`px-3 py-1.5 text-xs rounded-t-md border border-b-0 ${i === sheet ? "bg-slate-100 font-semibold" : "bg-white text-muted-foreground"}`}>{s.name}</button>
                  ))}
                </div>
              )}
              <div className="flex-1 overflow-auto scroll-thin bg-white" data-testid="preview-table">
                <table className="text-xs border-collapse min-w-full">
                  <tbody>
                    {(table.sheets[sheet]?.rows || []).map((r, ri) => (
                      <tr key={ri} className={ri === 0 ? "bg-slate-100 font-semibold sticky top-0" : "hover:bg-slate-50"}>
                        <td className="border px-2 py-1 text-muted-foreground bg-slate-50 tabular text-right">{ri + 1}</td>
                        {r.map((c, ci) => <td key={ci} className="border px-2 py-1 whitespace-nowrap max-w-[320px] truncate">{c}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!(table.sheets[sheet]?.rows || []).length && <div className="p-6 text-sm text-muted-foreground">Sheet is empty</div>}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
