import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Package } from "lucide-react";
import { api } from "@/lib/api";

/**
 * Compact low-stock alert panel for the dashboard.
 *
 * Shows every active inventory item whose current stock has fallen below its
 * reorder level so the purchase team can plan replenishment. The panel hides
 * itself quietly when nothing is low on stock.
 */
export function LowStockPanel() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get("/inventory/summary").then((r) => { if (alive) setData(r.data); }).catch(() => {
      if (alive) setData({ low_stock: 0, low_stock_preview: [] });
    });
    return () => { alive = false; };
  }, []);
  if (!data) return null;
  const count = Number(data.low_stock || 0);
  if (count === 0) return null;
  const preview = data.low_stock_preview || [];
  return (
    <section className="mt-4" data-testid="dashboard-lowstock-panel">
      <div className="border border-red-200 bg-red-50/60 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-red-200 bg-red-100/50">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-700" />
            <span className="text-sm font-semibold text-red-900">
              Low stock alert <span className="text-red-700">· {count} item{count === 1 ? "" : "s"} below reorder level</span>
            </span>
          </div>
          <Link to="/inventory" className="text-xs text-red-800 font-medium inline-flex items-center gap-1 hover:underline"
            data-testid="dashboard-lowstock-open">
            Open inventory <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        {preview.length > 0 && (
          <ul className="divide-y divide-red-100" data-testid="dashboard-lowstock-list">
            {preview.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <Package className="h-3.5 w-3.5 text-red-700" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">{p.name}</div>
                  <div className="text-[11px] font-mono text-red-800/80 truncate">{p.item_code}</div>
                </div>
                <div className="text-xs text-red-900 tabular-nums whitespace-nowrap">
                  <span className="font-semibold">{p.current_stock}</span>
                  <span className="text-red-700/70"> / {p.reorder_level} {p.unit}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
