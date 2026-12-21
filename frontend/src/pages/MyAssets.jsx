import React, { useEffect, useState } from "react";
import { Laptop, Smartphone, Monitor, Wrench, Package } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

const CAT_ICON = {
  LAPTOP: Laptop, DESKTOP: Monitor, MONITOR: Monitor, PHONE: Smartphone, TABLET: Smartphone,
  TOOL: Wrench, INSTRUMENT: Wrench, ACCESSORY: Package, VEHICLE: Package, OTHER: Package,
};

function titleCase(s) {
  return (s || "").toLowerCase().split("_").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
}

export function MyAssets() {
  const [current, setCurrent] = useState(null);
  const [history, setHistory] = useState(null);

  useEffect(() => {
    api.get("/assets/me/current").then((r) => setCurrent(r.data)).catch((e) => { toast.error(errText(e)); setCurrent([]); });
    api.get("/assets/me/history").then((r) => setHistory(r.data)).catch(() => setHistory([]));
  }, []);

  return (
    <div data-testid="my-assets-page">
      <PageHeader eyebrow="My Workplace" title="My assets"
        subtitle="Everything the company has issued to you. If anything is missing or wrong, please tell your HR or IT team." />

      <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">Currently with me</h2>
      {current === null ? <Loading /> : current.length === 0 ? (
        <div className="bg-card border rounded-lg p-8 text-center text-sm text-muted-foreground mb-8" data-testid="my-assets-empty">
          No assets are currently issued to you.
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-8">
          {current.map((a) => {
            const Icon = CAT_ICON[a.category] || Package;
            return (
              <div key={a.id} className="bg-card border rounded-lg p-4" data-testid={`my-asset-${a.id}`}>
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-md bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
                    <Icon className="h-5 w-5 text-sky-700" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{a.name}</div>
                    <div className="text-xs text-muted-foreground truncate">{[a.make, a.model].filter(Boolean).join(" ") || titleCase(a.category)}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <Badge variant="outline" className="font-mono">{a.asset_code}</Badge>
                      {a.serial_no && <Badge variant="outline" className="text-muted-foreground">S/N {a.serial_no}</Badge>}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">Past assignments</h2>
      {history === null ? <Loading /> : history.filter((h) => !h.is_open).length === 0 ? (
        <div className="bg-card border rounded-lg p-8 text-center text-sm text-muted-foreground" data-testid="my-assets-history-empty">
          No past asset assignments on record.
        </div>
      ) : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5">Asset</th>
              <th className="px-4 py-2.5">Issued</th>
              <th className="px-4 py-2.5">Returned</th>
              <th className="px-4 py-2.5">Condition</th>
            </tr></thead>
            <tbody>
              {history.filter((h) => !h.is_open).map((h) => (
                <tr key={h.id} className="border-t" data-testid={`my-asset-history-${h.id}`}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{h.asset_name}</div>
                    <div className="text-xs text-muted-foreground font-mono">{h.asset_code}</div>
                  </td>
                  <td className="px-4 py-2.5 text-xs">{fmtDate(h.issue_date)}</td>
                  <td className="px-4 py-2.5 text-xs">{fmtDate(h.return_date)}</td>
                  <td className="px-4 py-2.5 text-xs">{titleCase(h.condition_on_return || "—")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
