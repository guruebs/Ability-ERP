import React, { useEffect, useState } from "react";
import { Download, Eye, FileText, Maximize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loading } from "@/components/erp/common";
import { api, downloadFile, errText, saveBlob } from "@/lib/api";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export function getDrawingPreviewKind(filename = "", mimeType = "") {
  const m = String(mimeType || "").toLowerCase();
  const f = String(filename || "").toLowerCase();
  if (m.includes("pdf") || f.endsWith(".pdf")) return "pdf";
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f)) return "image";
  if (m.startsWith("text/") || /\.(txt|csv|log)$/i.test(f)) return "text";
  return "binary";
}

/**
 * Inline PDF / Image viewer for both:
 *  - Local File objects (live preview inside Upload / Revise dialogs before uploading)
 *  - Uploaded drawings / scans / documents fetched via authenticated axios client
 */
export function InlineDrawingViewer({
  file = null,
  drawingId = null,
  url = null,
  client = api,
  filename = "",
  mimeType = "",
  title = "",
  drawingNo = "",
  heightClass = "h-[480px]",
  compact = false,
  showHeader = true,
  allowExpand = true,
  onDownload = null,
  className = "",
  testId = "inline-drawing-viewer",
}) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [textContent, setTextContent] = useState(null);
  const [kind, setKind] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(100);
  const [expanded, setExpanded] = useState(false);

  const resolvedFilename = file?.name || filename || (drawingNo ? `${drawingNo}.pdf` : "drawing");
  const resolvedUrl = url || (drawingId ? `/drawings/${drawingId}/file` : null);

  useEffect(() => {
    let active = true;
    let createdUrl = null;
    setError("");
    setBlobUrl(null);
    setTextContent(null);
    setZoom(100);

    if (file) {
      const k = getDrawingPreviewKind(file.name, file.type || mimeType);
      setKind(k);
      if (k === "text") {
        setBusy(true);
        file
          .text()
          .then((txt) => {
            if (active) setTextContent(txt);
          })
          .catch(() => {
            if (active) setError("Could not read text file preview");
          })
          .finally(() => {
            if (active) setBusy(false);
          });
      } else if (k === "pdf" || k === "image") {
        createdUrl = URL.createObjectURL(file);
        setBlobUrl(createdUrl);
        setBusy(false);
      } else {
        setBusy(false);
      }
      return () => {
        active = false;
        if (createdUrl) URL.revokeObjectURL(createdUrl);
      };
    }

    if (!resolvedUrl) {
      setKind(null);
      setBusy(false);
      return undefined;
    }

    setBusy(true);
    client
      .get(resolvedUrl, { params: { inline: 1 }, responseType: "blob" })
      .then(async (r) => {
        if (!active) return;
        const ct = r.headers?.["content-type"] || mimeType || r.data?.type || "";
        const k = getDrawingPreviewKind(resolvedFilename, ct);
        setKind(k);
        if (k === "text") {
          setTextContent(await r.data.text());
        } else if (k === "pdf" || k === "image") {
          const blob = ct ? new Blob([r.data], { type: ct }) : r.data;
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
        }
      })
      .catch((e) => {
        if (!active) return;
        setError(errText(e, "Could not load inline drawing preview"));
        setKind("error");
      })
      .finally(() => {
        if (active) setBusy(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file, resolvedUrl, client, resolvedFilename, mimeType]);

  const handleDownload = async () => {
    if (onDownload) {
      onDownload();
      return;
    }
    if (file) {
      saveBlob(file, file.name || "drawing");
      return;
    }
    if (!resolvedUrl) return;
    try {
      if (client === api) {
        await downloadFile(resolvedUrl, null, resolvedFilename);
      } else {
        const r = await client.get(resolvedUrl, { responseType: "blob" });
        const blob = new Blob([r.data], { type: r.headers?.["content-type"] || "application/octet-stream" });
        saveBlob(blob, resolvedFilename);
      }
    } catch (e) {
      toast.error(errText(e, "Failed to download drawing"));
    }
  };

  if (!file && !resolvedUrl) return null;

  return (
    <div className={cn("border rounded-lg overflow-hidden bg-slate-50", className)} data-testid={testId}>
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border-b">
          <div className="flex items-center gap-2 min-w-0">
            <Eye className="h-3.5 w-3.5 text-primary shrink-0" />
            <div className="min-w-0 text-xs">
              {drawingNo && <span className="font-mono font-semibold text-primary mr-1.5">{drawingNo}</span>}
              <span className="font-medium text-slate-800 truncate">{resolvedFilename}</span>
              {file && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 font-medium">Preview before upload</span>}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {kind === "image" && blobUrl && (
              <>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setZoom((z) => Math.max(50, z - 25))} title="Zoom out">
                  <ZoomOut className="h-3.5 w-3.5" />
                </Button>
                <span className="text-[11px] tabular text-muted-foreground w-9 text-center">{zoom}%</span>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setZoom((z) => Math.min(250, z + 25))} title="Zoom in">
                  <ZoomIn className="h-3.5 w-3.5" />
                </Button>
                {zoom !== 100 && (
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setZoom(100)} title="Reset zoom">
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                )}
              </>
            )}
            {allowExpand && !file && (kind === "pdf" || kind === "image") && (
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs px-2" onClick={() => setExpanded(true)} data-testid={`${testId}-expand`}>
                <Maximize2 className="h-3 w-3 mr-1" />Expand
              </Button>
            )}
            {!file && (
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs px-2" onClick={handleDownload} data-testid={`${testId}-download`}>
                <Download className="h-3 w-3 mr-1" />Download
              </Button>
            )}
          </div>
        </div>
      )}

      <div className={cn("p-2.5", compact && "p-2")}>
        {busy ? (
          <div className={cn("flex items-center justify-center bg-white rounded border", compact ? "h-48" : "h-64")}>
            <Loading label="Loading inline preview" />
          </div>
        ) : error ? (
          <div className="bg-white rounded border p-6 text-center space-y-2">
            <div className="text-sm text-rose-700">{error}</div>
            {!file && (
              <Button type="button" size="sm" variant="outline" onClick={handleDownload}>
                <Download className="h-3.5 w-3.5 mr-1.5" />Download File
              </Button>
            )}
          </div>
        ) : kind === "pdf" && blobUrl ? (
          <iframe
            title={title || resolvedFilename}
            src={blobUrl}
            className={cn("w-full rounded border bg-white", heightClass)}
            data-testid={`${testId}-pdf`}
          />
        ) : kind === "image" && blobUrl ? (
          <div className={cn("bg-white rounded border overflow-auto flex items-center justify-center p-2", heightClass)}>
            <img
              src={blobUrl}
              alt={title || resolvedFilename}
              style={zoom === 100 ? undefined : { width: `${zoom}%`, maxWidth: "none" }}
              className={cn("object-contain rounded", zoom === 100 && "max-h-full max-w-full")}
              data-testid={`${testId}-image`}
            />
          </div>
        ) : kind === "text" && textContent != null ? (
          <pre className={cn("text-xs bg-white border rounded p-3 overflow-auto whitespace-pre-wrap", compact ? "max-h-48" : "max-h-[420px]")}>
            {textContent}
          </pre>
        ) : (
          <div className="bg-white rounded border p-6 text-center space-y-2.5">
            <FileText className="h-7 w-7 mx-auto text-slate-400" />
            <div className="text-xs text-muted-foreground">
              Inline browser preview is available for PDF and image files.{" "}
              <span className="font-mono text-slate-700">{resolvedFilename}</span> can be downloaded to open locally (e.g. AutoCAD / Excel).
            </div>
            {!file && (
              <Button type="button" size="sm" variant="outline" onClick={handleDownload}>
                <Download className="h-3.5 w-3.5 mr-1.5" />Download File
              </Button>
            )}
          </div>
        )}
      </div>

      {allowExpand && expanded && (
        <DrawingViewerDialog
          open={expanded}
          onOpenChange={setExpanded}
          drawingId={drawingId}
          url={resolvedUrl}
          client={client}
          filename={resolvedFilename}
          mimeType={mimeType}
          title={title}
          drawingNo={drawingNo}
          onDownload={onDownload}
        />
      )}
    </div>
  );
}

/**
 * Full-size modal PDF / Image viewer dialog for any drawing or scan.
 */
export function DrawingViewerDialog({
  open,
  onOpenChange,
  drawingId = null,
  url = null,
  client = api,
  filename = "",
  mimeType = "",
  title = "",
  drawingNo = "",
  subtitle = "",
  onDownload = null,
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[95vw] max-h-[92vh] flex flex-col p-4 gap-3" data-testid="drawing-viewer-dialog">
        <DialogHeader className="pb-1">
          <DialogTitle className="text-base flex items-center gap-2 pr-8">
            <Eye className="h-4 w-4 text-primary shrink-0" />
            {drawingNo && <span className="font-mono text-sm text-primary">{drawingNo}</span>}
            <span className="truncate">{title || filename || "Drawing preview"}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {subtitle || filename || "Inline PDF / image drawing viewer"}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <InlineDrawingViewer
            drawingId={drawingId}
            url={url}
            client={client}
            filename={filename}
            mimeType={mimeType}
            title={title}
            drawingNo={drawingNo}
            heightClass="h-[72vh]"
            allowExpand={false}
            onDownload={onDownload}
            testId="drawing-viewer-modal-pane"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
