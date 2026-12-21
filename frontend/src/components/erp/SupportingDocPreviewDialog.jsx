import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, FileText } from "lucide-react";
import { api, downloadFile, errMsg } from "@/lib/api";
import { Loading } from "@/components/erp/common";

const IMG_EXT = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];
const TABLE_EXT = ["xlsx", "xls", "csv"];
const TEXT_EXT = ["txt", "log", "json", "md"];

export function getSupportingPreviewKind(filename, mimeType = "") {
  const ext = String(filename || "").split(".").pop().toLowerCase();
  const mime = String(mimeType || "").toLowerCase();
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (IMG_EXT.includes(ext) || mime.startsWith("image/")) return "image";
  if (TABLE_EXT.includes(ext)) return "table";
  if (TEXT_EXT.includes(ext) || mime.startsWith("text/")) return "text";
  return null;
}

export default function SupportingDocPreviewDialog({ doc, open, onOpenChange }) {
  const [url, setUrl] = useState(null);
  const [table, setTable] = useState(null);
  const [textContent, setTextContent] = useState(null);
  const [sheet, setSheet] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const filename = doc?.original_filename || doc?.name || doc?.localFile?.name || "Document";
  const mimeType = doc?.mime_type || doc?.localFile?.type || "";
  const kind = doc ? getSupportingPreviewKind(filename, mimeType) : null;

  const fileEndpoint = doc?.fileUrl || (doc?.id ? `/order-supporting-documents/${doc.id}/file` : null);
  const previewEndpoint =
    doc?.previewUrl !== undefined
      ? doc.previewUrl
      : doc?.id && !doc?.fileUrl
      ? `/order-supporting-documents/${doc.id}/preview`
      : null;
  const downloadEndpoint = doc?.downloadUrl || fileEndpoint;

  useEffect(() => {
    if (!open || !doc) return;
    let revokeUrl = null;
    let cancelled = false;
    setErr("");
    setUrl(null);
    setTable(null);
    setTextContent(null);
    setSheet(0);

    if (!kind) return undefined;

    (async () => {
      setBusy(true);
      try {
        if (doc.localFile) {
          if (kind === "text" || (kind === "table" && filename.toLowerCase().endsWith(".csv"))) {
            const txt = await doc.localFile.text();
            if (!cancelled) setTextContent(txt);
          } else if (kind === "pdf" || kind === "image") {
            revokeUrl = URL.createObjectURL(doc.localFile);
            if (!cancelled) setUrl(revokeUrl);
          }
          return;
        }

        if ((kind === "table" || kind === "text") && previewEndpoint) {
          const r = await api.get(previewEndpoint);
          if (cancelled) return;
          if (r.data?.kind === "table") setTable(r.data);
          else if (r.data?.kind === "text") setTextContent(r.data.text || "");
          return;
        }

        if (fileEndpoint) {
          const r = await api.get(fileEndpoint, { params: { inline: true }, responseType: "blob" });
          if (cancelled) return;
          if (kind === "text") {
            const txt = await r.data.text();
            if (!cancelled) setTextContent(txt);
          } else {
            const fallbackMime = kind === "pdf" ? "application/pdf" : mimeType || r.data.type || "application/octet-stream";
            const blob = new Blob([r.data], { type: fallbackMime });
            revokeUrl = URL.createObjectURL(blob);
            setUrl(revokeUrl);
          }
        }
      } catch (e) {
        if (!cancelled) setErr(await errMsg(e, "Unable to preview document"));
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();

    return () => {
      cancelled = true;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [open, doc, kind, fileEndpoint, previewEndpoint, mimeType, filename]);

  const handleDownload = () => {
    if (doc?.localFile) {
      const objUrl = URL.createObjectURL(doc.localFile);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      return;
    }
    if (downloadEndpoint) {
      downloadFile(downloadEndpoint, {}, filename);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="supporting-doc-preview-dialog" className="max-w-5xl w-[96vw] h-[88vh] flex flex-col p-0 gap-0">
        <DialogHeader className="px-5 py-3 border-b">
          <DialogTitle className="text-base flex items-center gap-2 pr-8">
            <FileText className="h-4 w-4 text-primary shrink-0" />
            <span className="truncate">{doc?.title ? `${doc.title} — ${filename}` : filename}</span>
            {doc?.module_stage && (
              <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono font-normal shrink-0">
                {doc.module_stage}
              </span>
            )}
            {(downloadEndpoint || doc?.localFile) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-auto h-7 shrink-0"
                data-testid="supporting-preview-download-btn"
                onClick={handleDownload}
              >
                <Download className="h-3.5 w-3.5 mr-1" />Download
              </Button>
            )}
          </DialogTitle>
          <DialogDescription className="sr-only">Supporting document inline preview</DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 bg-slate-100 dark:bg-slate-900">
          {err && <div className="p-6 text-sm text-red-700">{err}</div>}
          {!err && !kind && (
            <div className="h-full flex flex-col items-center justify-center p-10 text-center gap-3">
              <div className="text-sm text-muted-foreground">
                Inline preview is not supported for this file format ({filename}).
              </div>
              {(downloadEndpoint || doc?.localFile) && (
                <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
                  <Download className="h-4 w-4 mr-1.5" />Download to View
                </Button>
              )}
            </div>
          )}
          {!err && kind && busy && !url && !table && textContent === null && <Loading text="Loading document preview…" />}
          {kind === "pdf" && url && (
            <iframe title={filename} src={url} className="w-full h-full bg-white" data-testid="supporting-preview-pdf" />
          )}
          {kind === "image" && url && (
            <div className="h-full flex items-center justify-center p-4 overflow-auto">
              <img src={url} alt={filename} className="max-h-full max-w-full object-contain shadow rounded bg-white" data-testid="supporting-preview-image" />
            </div>
          )}
          {textContent !== null && (
            <div className="h-full overflow-auto bg-white dark:bg-card p-4" data-testid="supporting-preview-text">
              <pre className="text-xs font-mono whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">{textContent || "(Empty file)"}</pre>
            </div>
          )}
          {table && (
            <div className="h-full flex flex-col">
              {(table.sheets || []).length > 1 && (
                <div className="flex gap-1 px-3 pt-2 bg-white border-b overflow-x-auto">
                  {table.sheets.map((s, i) => (
                    <button
                      type="button"
                      key={s.name}
                      onClick={() => setSheet(i)}
                      className={`px-3 py-1.5 text-xs rounded-t-md border border-b-0 ${i === sheet ? "bg-slate-100 font-semibold" : "bg-white text-muted-foreground"}`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex-1 overflow-auto scroll-thin bg-white" data-testid="supporting-preview-table">
                <table className="text-xs border-collapse min-w-full">
                  <tbody>
                    {(table.sheets?.[sheet]?.rows || []).map((r, ri) => (
                      <tr key={ri} className={ri === 0 ? "bg-slate-100 font-semibold sticky top-0" : "hover:bg-slate-50"}>
                        <td className="border px-2 py-1 text-muted-foreground bg-slate-50 tabular text-right">{ri + 1}</td>
                        {r.map((c, ci) => (
                          <td key={ci} className="border px-2 py-1 whitespace-nowrap max-w-[320px] truncate">{c}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!(table.sheets?.[sheet]?.rows || []).length && (
                  <div className="p-6 text-sm text-muted-foreground">Sheet is empty</div>
                )}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
