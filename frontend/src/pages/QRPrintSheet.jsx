import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Printer } from "lucide-react";
import { api } from "@/lib/api";
import { Loading } from "@/components/erp/common";

/**
 * /qr/print?type=ORDER&ids=1,2,3 — tiles 6 branded cut-ready Panel QR stickers per A4 sheet.
 * Each sticker displays Company branding, SO No., Project, Customer, scannable QR, and customer scan instructions.
 */
export default function QRPrintSheet() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const entityType = (params.get("type") || "ORDER").toUpperCase();
  const idsParam = params.get("ids") || "";
  const [cells, setCells] = useState(null);

  useEffect(() => {
    const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean).map((s) => Number(s));
    if (ids.length === 0) {
      setCells([]);
      return undefined;
    }

    let cancelled = false;
    const createdUrls = [];
    const origin = window.location.origin;

    (async () => {
      let metaMap = {};
      try {
        const metaRes = await api.get("/qr/sticker-data", {
          params: { type: entityType, ids: ids.join(","), origin },
        });
        for (const item of metaRes.data?.items || []) {
          metaMap[item.id] = item;
        }
      } catch {
        metaMap = {};
      }

      const out = [];
      for (const id of ids) {
        try {
          const r = await api.get(`/qr/image/${entityType}/${id}.png`, {
            params: { origin },
            responseType: "blob",
          });
          const url = window.URL.createObjectURL(r.data);
          createdUrls.push(url);
          out.push({ id, url, meta: metaMap[id] || null });
        } catch {
          out.push({ id, url: null, meta: metaMap[id] || null });
        }
      }
      if (!cancelled) setCells(out);
    })();

    return () => {
      cancelled = true;
      for (const u of createdUrls) {
        window.URL.revokeObjectURL(u);
      }
    };
  }, [entityType, idsParam]);

  if (!cells) return <Loading text="Preparing panel QR print sheet…" />;

  const padded = [...cells];
  while (padded.length % 6 !== 0) {
    padded.push({ id: `empty-${padded.length}`, url: null, empty: true });
  }
  const pages = [];
  for (let i = 0; i < padded.length; i += 6) pages.push(padded.slice(i, i + 6));

  return (
    <div className="bg-slate-100 min-h-screen py-6 print:bg-white print:py-0" data-testid="qr-print-page">
      <style>{`
        @page { size: A4 portrait; margin: 10mm; }
        @media print {
          .no-print { display: none !important; }
          .page { page-break-after: always; }
        }
      `}</style>
      <div className="no-print max-w-4xl mx-auto mb-5 flex flex-wrap items-center justify-between px-4 gap-3">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => nav(-1)} data-testid="qr-print-back-btn">
            <ArrowLeft className="h-4 w-4 mr-1" />Back
          </Button>
          <div>
            <h1 className="text-lg font-semibold">Panel QR Sticker Print Sheet — {entityType}</h1>
            <p className="text-xs text-muted-foreground">
              {cells.length} sticker(s) across {pages.length} A4 page(s). Cut along dashed borders and paste inside or on panel doors.
            </p>
          </div>
        </div>
        <Button onClick={() => window.print()} data-testid="print-btn">
          <Printer className="h-4 w-4 mr-1.5" />Print Stickers
        </Button>
      </div>

      {pages.map((page, pi) => (
        <div key={pi} className="page bg-white mx-auto shadow-sm print:shadow-none" style={{ width: "188mm", padding: "3mm" }}>
          <div className="grid grid-cols-2 gap-2" style={{ gridTemplateRows: "repeat(3, 1fr)" }}>
            {page.map((cell, ci) => (
              <div
                key={ci}
                className="border border-dashed border-slate-400 rounded-md overflow-hidden flex flex-col bg-white"
                style={{ height: "87mm" }}
                data-testid={`qr-cell-${pi}-${ci}`}
              >
                {cell.empty ? null : cell.url ? (
                  <>
                    <div className="bg-slate-900 text-white px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="bg-white rounded px-1 py-0.5 shrink-0">
                          <img src="/ability-logo.png" alt="Logo" className="h-4 w-auto object-contain" />
                        </div>
                        <span className="text-[10px] font-semibold truncate">
                          {cell.meta?.company_name || "Ability Automation Solutions"}
                        </span>
                      </div>
                      <span className="text-[9px] font-mono uppercase tracking-wider text-teal-300 shrink-0">
                        PANEL DOCS
                      </span>
                    </div>

                    <div className="flex-1 px-2.5 py-2 flex items-center gap-2.5 min-h-0">
                      <div className="shrink-0 border border-slate-200 rounded p-1 bg-white">
                        <img src={cell.url} alt={`QR ${cell.meta?.order_no || cell.id}`} className="w-[34mm] h-[34mm] object-contain" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        {entityType === "ORDER" && cell.meta ? (
                          <>
                            <div>
                              <div className="text-[8px] uppercase tracking-wider text-slate-500 font-semibold">Sales Order No.</div>
                              <div className="font-mono text-[11px] font-bold text-slate-900 break-all leading-tight">
                                {cell.meta.order_no}
                              </div>
                            </div>
                            <div>
                              <div className="text-[8px] uppercase tracking-wider text-slate-500 font-semibold">Project / Panel</div>
                              <div className="text-[10px] font-semibold text-slate-800 line-clamp-2 leading-snug">
                                {cell.meta.project_name}
                              </div>
                            </div>
                            {cell.meta.customer_name && (
                              <div>
                                <div className="text-[8px] uppercase tracking-wider text-slate-500 font-semibold">Customer</div>
                                <div className="text-[9.5px] text-slate-700 truncate">{cell.meta.customer_name}</div>
                              </div>
                            )}
                          </>
                        ) : (
                          <div>
                            <div className="text-[8px] uppercase tracking-wider text-slate-500 font-semibold">{entityType}</div>
                            <div className="text-[11px] font-bold text-slate-900 break-words">
                              {cell.meta?.label || `#${cell.id}`}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="bg-slate-100 border-t border-slate-200 px-2.5 py-1.5 text-[8.5px] text-slate-700 leading-tight flex items-center justify-between gap-2">
                      <span>Scan QR with phone camera to download GA Drawings, Wiring, BOM &amp; Manuals</span>
                      {cell.meta?.project_code && (
                        <span className="font-mono text-[8px] text-slate-500 shrink-0">{cell.meta.project_code}</span>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-red-700">
                    Failed to load #{cell.id}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
