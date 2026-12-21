import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Factory, RefreshCw, Boxes, Check, AlertTriangle, ArrowRight, PackageOpen, Hourglass } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, EmptyState, Loading, KV } from "@/components/erp/common";

export default function ProductionReadiness() {
  const [data, setData] = useState(null);
  const navigate = useNavigate();
  const load = useCallback(async () => {
    setData(null);
    try { const r = await api.get("/project-reservations/readiness/board"); setData(r.data); }
    catch (e) { toast.error(errText(e)); setData({ boards: [], totals: {} }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <div>
      <PageHeader eyebrow="Production" title="Production Readiness Board" subtitle="Which projects have everything reserved and ready to build — and which are still short.">
        <Button variant="outline" onClick={load} data-testid="pr-board-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>
      {data === null ? <Loading /> : data.boards.length === 0 ? (
        <EmptyState icon={Factory} title="No projects to show yet" text="Approve a BOQ in Engineering — each project will appear here with its readiness score." />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-4">
            <div className="border rounded-lg p-3 bg-white"><div className="text-[11px] uppercase text-muted-foreground">Projects</div><div className="text-2xl font-semibold">{data.totals.projects}</div></div>
            <div className="border rounded-lg p-3 bg-emerald-50 border-emerald-200"><div className="text-[11px] uppercase text-emerald-800">Ready to start</div><div className="text-2xl font-semibold text-emerald-700">{data.totals.ready_projects}</div></div>
            <div className="border rounded-lg p-3 bg-amber-50 border-amber-200"><div className="text-[11px] uppercase text-amber-800">Partially ready</div><div className="text-2xl font-semibold text-amber-700">{data.totals.partially_ready}</div></div>
            <div className="border rounded-lg p-3 bg-rose-50 border-rose-200"><div className="text-[11px] uppercase text-rose-800">Blocked</div><div className="text-2xl font-semibold text-rose-700">{data.totals.blocked_projects}</div></div>
            <div className="border rounded-lg p-3 bg-sky-50 border-sky-200" data-testid="pr-kpi-staging"><div className="text-[11px] uppercase text-sky-800">Ready to stage ({data.thresholds?.partial_pct ?? 80}%+)</div><div className="text-2xl font-semibold text-sky-700">{data.totals.staging_ready ?? 0}</div></div>
            <div className="border rounded-lg p-3 bg-rose-50 border-rose-300" data-testid="pr-kpi-stalled"><div className="text-[11px] uppercase text-rose-800">Stalled {data.thresholds?.stall_days ?? 7}+ days</div><div className="text-2xl font-semibold text-rose-700">{data.totals.stalled_projects ?? 0}</div></div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {data.boards.map((b) => {
              const tone = b.readiness_pct >= 100 ? "emerald" : b.readiness_pct > 0 ? "amber" : "rose";
              return (
                <div key={`${b.order_id}_${b.boq_id}`} className="border rounded-lg bg-white p-4 flex flex-col gap-3" data-testid={`readiness-card-${b.boq_id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs uppercase text-muted-foreground"><Boxes className="h-3.5 w-3.5" />Project</div>
                      <div className="font-semibold truncate">{b.project_name}</div>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {b.staging_ready && (
                          <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800 gap-1" data-testid={`readiness-staging-${b.boq_id}`}>
                            <PackageOpen className="h-3 w-3" />Ready to stage
                          </Badge>
                        )}
                        {b.stalled ? (
                          <Badge variant="outline" className="border-rose-300 bg-rose-50 text-rose-800 gap-1" data-testid={`readiness-stalled-${b.boq_id}`}>
                            <Hourglass className="h-3 w-3" />Stalled {b.stalled_days} days
                          </Badge>
                        ) : b.stalled_days > 0 ? (
                          <span className="text-[11px] text-muted-foreground" data-testid={`readiness-below-${b.boq_id}`}>Below 100% for {b.stalled_days} day{b.stalled_days === 1 ? "" : "s"}</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`text-2xl font-bold tabular-nums text-${tone}-700`}>{b.readiness_pct}%</div>
                      <div className="text-[11px] uppercase text-muted-foreground">ready</div>
                    </div>
                  </div>
                  <Progress value={b.readiness_pct} data-testid={`readiness-bar-${b.boq_id}`} />
                  <div className="grid grid-cols-4 gap-3 text-xs">
                    <KV label="Lines" value={b.lines} />
                    <KV label="Ready" value={<span className="text-emerald-700 font-medium">{b.ready_lines}</span>} />
                    <KV label="Short" value={<span className={b.short_lines ? "text-amber-700 font-medium" : ""}>{b.short_lines}</span>} />
                    <KV label="Unmatched" value={b.unmatched_lines} />
                  </div>
                  <div className="grid grid-cols-4 gap-3 text-xs border-t pt-2">
                    <KV label="Required" value={b.required} />
                    <KV label="Reserved" value={<span className="text-emerald-700">{b.reserved}</span>} />
                    <KV label="Issued" value={b.issued} />
                    <KV label="Shortage" value={<span className={b.shortage > 0 ? "text-amber-700 font-medium" : "text-emerald-700"}>{b.shortage}</span>} />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" variant="outline" className="flex-1" onClick={() => navigate(`/stores/reservations?boq=${b.boq_id}`)} data-testid={`readiness-manage-${b.boq_id}`}>Manage reservations</Button>
                    <Button size="sm" className="flex-1" onClick={() => navigate(`/reports/project/${b.boq_id}`)} data-testid={`readiness-report-${b.boq_id}`}>Open report<ArrowRight className="h-3 w-3 ml-1" /></Button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
