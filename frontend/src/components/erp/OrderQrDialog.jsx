import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Download, ExternalLink, Printer, QrCode, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { api, downloadFile, errText } from "@/lib/api";

export function OrderQrDialog({ open, onOpenChange, orderId, orderNo }) {
  const [info, setInfo] = useState(null);
  const [qrUrl, setQrUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !orderId) return undefined;
    let cancelled = false;
    let createdUrl = "";
    setInfo(null);
    setQrUrl("");
    const origin = window.location.origin;

    (async () => {
      try {
        const [metaRes, imgRes] = await Promise.all([
          api.get(`/qr/order/${orderId}`, { params: { origin } }),
          api.get(`/qr/image/ORDER/${orderId}.png`, { params: { origin }, responseType: "blob" }),
        ]);
        if (cancelled) return;
        createdUrl = URL.createObjectURL(imgRes.data);
        setInfo(metaRes.data);
        setQrUrl(createdUrl);
      } catch (e) {
        if (!cancelled) toast.error(errText(e, "Failed to load panel QR code"));
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, orderId]);

  const customerUrl = info?.token ? `${window.location.origin}/panel-docs/${info.token}` : "";

  const copyLink = async () => {
    if (!customerUrl) return;
    try {
      await navigator.clipboard.writeText(customerUrl);
      toast.success("Customer document link copied");
    } catch {
      toast.error("Copy failed — open the link directly");
    }
  };

  const downloadPng = async () => {
    if (!orderId) return;
    setBusy(true);
    try {
      const safeName = String(info?.order_no || orderNo || `SO_${orderId}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
      await downloadFile(
        `/qr/image/ORDER/${orderId}.png`,
        { origin: window.location.origin, download: "1" },
        `QR_${safeName}.png`
      );
      toast.success("QR image downloaded");
    } catch (e) {
      toast.error(errText(e, "Failed to download QR PNG"));
    } finally {
      setBusy(false);
    }
  };

  const regenerateQr = async () => {
    if (!orderId) return;
    setBusy(true);
    try {
      const origin = window.location.origin;
      await api.post(`/qr/order/${orderId}/regenerate`, null, { params: { origin } });
      const [metaRes, imgRes] = await Promise.all([
        api.get(`/qr/order/${orderId}`, { params: { origin } }),
        api.get(`/qr/image/ORDER/${orderId}.png`, { params: { origin, t: Date.now() }, responseType: "blob" }),
      ]);
      if (qrUrl) URL.revokeObjectURL(qrUrl);
      setQrUrl(URL.createObjectURL(imgRes.data));
      setInfo(metaRes.data);
      toast.success("Generated fresh QR code for panel sticker");
    } catch (e) {
      toast.error(errText(e, "Could not regenerate QR code"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="order-qr-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-[hsl(188_78%_28%)]" />
            Panel QR Sticker — {info?.order_no || orderNo}
          </DialogTitle>
          <DialogDescription>
            Paste this QR sticker inside or on the electrical panel door. Customers scan it with any phone camera to download all uploaded SO documents without logging in.
          </DialogDescription>
        </DialogHeader>

        {!info ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Preparing panel QR sticker…</div>
        ) : (
          <div className="space-y-4">
            {/* Adhesive Sticker Preview */}
            <div className="border-2 border-dashed border-slate-300 rounded-xl bg-white overflow-hidden shadow-sm" data-testid="order-qr-sticker-preview">
              <div className="bg-[hsl(215_32%_14%)] text-white px-4 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="bg-white rounded px-1 py-0.5 shrink-0">
                    <img src="/ability-logo.png" alt="Company Logo" className="h-5 w-auto object-contain" />
                  </div>
                  <span className="text-xs font-semibold truncate">{info.company_name}</span>
                </div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-teal-300 shrink-0">PANEL DOCS</span>
              </div>

              <div className="p-4 flex items-center gap-4">
                <div className="shrink-0 border rounded-lg p-1.5 bg-white">
                  {qrUrl ? (
                    <img src={qrUrl} alt={`QR ${info.order_no}`} className="h-32 w-32 object-contain" data-testid="order-qr-image" />
                  ) : (
                    <div className="h-32 w-32 bg-slate-100 animate-pulse rounded" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Sales Order No.</div>
                    <div className="font-mono text-sm font-bold text-slate-900 break-all">{info.order_no}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Project / Panel</div>
                    <div className="text-xs font-semibold text-slate-800 line-clamp-2">{info.project_name}</div>
                  </div>
                  {info.customer_name && (
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Customer</div>
                      <div className="text-xs text-slate-700 truncate">{info.customer_name}</div>
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 border-t px-4 py-2 text-[11px] text-slate-600 flex items-center justify-between gap-2">
                <span>Scan QR to download GA drawings, BOM, test &amp; O&amp;M docs</span>
                <span className="font-semibold text-[hsl(188_78%_28%)] tabular shrink-0">
                  {info.document_count} file{info.document_count === 1 ? "" : "s"}
                </span>
              </div>
            </div>

            {/* Customer Link Bar */}
            <div className="flex items-center gap-2 rounded-lg border bg-slate-50 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Customer Scan URL</div>
                <div className="text-xs font-mono text-slate-700 truncate" data-testid="order-qr-url">{customerUrl}</div>
              </div>
              <Button size="sm" variant="outline" onClick={copyLink} data-testid="order-qr-copy-link">
                <Copy className="h-3.5 w-3.5 mr-1" />Copy
              </Button>
              <Button size="sm" variant="outline" asChild data-testid="order-qr-open-customer-page">
                <Link to={`/panel-docs/${info.token}`} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-3.5 w-3.5 mr-1" />Open
                </Link>
              </Button>
            </div>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={regenerateQr}
            disabled={busy || !info}
            className="text-slate-600"
            data-testid="order-qr-regenerate-btn"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />Regenerate QR
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={downloadPng} disabled={busy || !info} data-testid="order-qr-download-png">
              <Download className="h-3.5 w-3.5 mr-1.5" />Download PNG
            </Button>
            {orderId && (
              <Button size="sm" asChild className="bg-[hsl(188_78%_28%)] hover:bg-[hsl(188_78%_23%)]" data-testid="order-qr-print-sticker">
                <Link to={`/qr/print?type=ORDER&ids=${orderId}`} target="_blank" rel="noreferrer">
                  <Printer className="h-3.5 w-3.5 mr-1.5" />Print Panel Sticker
                </Link>
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
