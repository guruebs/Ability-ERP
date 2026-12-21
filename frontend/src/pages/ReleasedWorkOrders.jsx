import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, Hammer, PackageOpen, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { EmptyState, Loading, PageHeader, StatusBadge } from "@/components/erp/common";
import { api, errText } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { ProgressMeter } from "@/components/erp/JobProgressDialog";
import { ReadinessDot } from "@/components/erp/ReadinessDot";

export default function ReleasedWorkOrders() {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState("");
  const load = useCallback(async () => {
    try { setItems((await api.get("/work-orders/released")).data.items || []); }
    catch (e) { toast.error(errText(e)); setItems([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = (items || []).filter((r) => {
    if (!q.trim()) return true;
    const s = q.toLowerCase();
    return [r.order_no, r.project_name, r.description, r.boq?.boq_no, r.job?.job_no].some((x) => (x || "").toLowerCase().includes(s));
  });

  return (
    <div data-testid="released-wo-page">
      <PageHeader eyebrow="Stores" title="Released Work Orders" subtitle="Panels released by Drawings / Engineering. Open one to issue material against its BOQ lines.">
        <Button variant="outline" onClick={load} data-testid="rwo-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>
      <Input className="mb-4 max-w-md" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search order, project, panel, BOQ or job" data-testid="rwo-search" />
      {items === null ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={PackageOpen} title="No released work orders" text="When Drawings / Engineering releases a panel work order for production it appears here for material issue." />
      ) : (
        <div className="space-y-3">
          {rows.map((r) => {
            const m = r.material || {};
            return (
              <div key={r.order_item_id} className="border rounded-lg p-3 bg-card" data-testid={`rwo-${r.order_item_id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/orders/${r.order_id}?tab=production`} className="font-mono text-sm font-semibold hover:underline underline-offset-2">{r.order_no}</Link>
                  <span className="text-sm text-muted-foreground">{r.project_name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">Released {fmtDateTime(r.released_at)}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <ReadinessDot readiness={r.readiness} testId={`rwo-readiness-${r.order_item_id}`} size="md" />
                  <span className="text-[11px] font-semibold text-slate-400 tabular">#{String(r.line_no).padStart(2, "0")}</span>
                  <span className="font-semibold text-sm">{r.description}</span>
                  {r.panel_type && <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border rounded px-1.5 py-0.5">{r.panel_type}</span>}
                  <span className="text-xs text-muted-foreground tabular">{r.quantity} {r.unit}</span>
                  {r.boq && <span className="text-xs font-mono text-muted-foreground">BOQ {r.boq.boq_no}</span>}
                  {r.job && <span className="text-xs inline-flex items-center gap-1"><Hammer className="h-3 w-3" /><span className="font-mono">{r.job.job_no}</span><StatusBadge status={r.job.status} /></span>}
                </div>
                <div className="mt-2 grid md:grid-cols-[1fr_auto] gap-3 items-center">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs"><span>Issued to production</span><span className="tabular font-semibold">{m.issued_pct ?? 0}% ({m.issued_qty ?? 0} / {m.required_qty ?? 0})</span></div>
                    <Progress value={m.issued_pct || 0} className="h-1.5" />
                    {m.short_lines > 0 && <div className="text-[11px] text-amber-700">{m.short_lines} BOQ line(s) short of stock</div>}
                    <div className="pt-1"><div className="text-xs mb-0.5">Build progress</div><ProgressMeter pct={r.job?.progress_pct} date={r.job?.progress_date} /></div>
                  </div>
                  <Button asChild size="sm" data-testid={`rwo-issue-${r.order_item_id}`}>
                    <Link to={`/stores/issue/${r.order_id}/${r.order_item_id}`}><PackageOpen className="h-4 w-4 mr-1.5" />Issue material<ArrowRight className="h-4 w-4 ml-1.5" /></Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
