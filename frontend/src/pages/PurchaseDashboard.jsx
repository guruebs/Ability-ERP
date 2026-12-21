import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, RefreshCw, ArrowRight, Boxes, ClipboardList, ShoppingCart, Send, Hourglass, BellRing } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, StatusBadge, EmptyState, Loading, KV } from "@/components/erp/common";

export default function PurchaseDashboard() {
  const [digest, setDigest] = useState(null);
  const [pipe, setPipe] = useState({ po: {}, pr: {} });
  const [stalled, setStalled] = useState(null);
  const [warning, setWarning] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setDigest(null);
    try {
      const [d, po, pr] = await Promise.all([
        api.get("/project-reservations/digest/shortage"),
        api.get("/purchase-orders"),
        api.get("/purchase-requisitions"),
      ]);
      setDigest(d.data);
      setPipe({ po: po.data.pipeline || {}, pr: pr.data.pipeline || {} });
    } catch (e) { toast.error(errText(e)); setDigest({ projects: [], totals: {} }); }
    try { const st = await api.get("/project-reservations/readiness/stalled"); setStalled(st.data); }
    catch (e) { setStalled({ projects: [], stall_days: 7, error: errText(e) }); }
  }, []);

  const warnNow = async () => {
    setWarning(true);
    try { const r = await api.post("/project-reservations/readiness/stall-check", {}); toast.success(r.data.message); }
    catch (e) { toast.error(errText(e)); }
    finally { setWarning(false); }
  };
  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <PageHeader eyebrow="Purchase" title="Purchase Dashboard" subtitle="Live project shortages, approval pipeline and quick links. Opens straight on any project missing material.">
        <Button variant="outline" onClick={async () => { try { const r = await api.post("/shortage-alert/send-reminder-now", {}); toast.success(r.data.message || "Digest sent"); } catch (e) { toast.error(errText(e)); } }} data-testid="pd-send-digest"><Send className="h-4 w-4 mr-1.5" />Send shortage digest</Button>
        <Button variant="outline" onClick={load} data-testid="pd-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <div className="border rounded-lg p-3 bg-white"><div className="text-[11px] uppercase text-muted-foreground">Projects short of material</div><div className="text-2xl font-semibold text-amber-700">{digest?.totals?.projects_with_shortage ?? "—"}</div></div>
        <div className="border rounded-lg p-3 bg-white"><div className="text-[11px] uppercase text-muted-foreground">Open PRs</div><div className="text-2xl font-semibold">{(pipe.pr?.DRAFT || 0) + (pipe.pr?.SUBMITTED || 0) + (pipe.pr?.APPROVED || 0)}</div></div>
        <div className="border rounded-lg p-3 bg-white"><div className="text-[11px] uppercase text-muted-foreground">POs awaiting approval</div><div className="text-2xl font-semibold text-amber-700">{pipe.po?.SUBMITTED || 0}</div></div>
        <div className="border rounded-lg p-3 bg-white"><div className="text-[11px] uppercase text-muted-foreground">Partially received POs</div><div className="text-2xl font-semibold">{pipe.po?.PARTIALLY_RECEIVED || 0}</div></div>
      </div>

      <div className="border rounded-lg bg-white mb-5" data-testid="pd-stalled-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
          <div>
            <div className="text-xs uppercase text-muted-foreground">Readiness stall warning · checked daily 8am</div>
            <div className="font-semibold flex items-center gap-1"><Hourglass className="h-4 w-4 text-rose-600" />Projects stuck below 100% for {stalled?.stall_days ?? 7}+ days</div>
          </div>
          <Button size="sm" variant="outline" onClick={warnNow} disabled={warning || !stalled?.projects?.length} data-testid="pd-stall-warn-now">
            <BellRing className="h-4 w-4 mr-1.5" />{warning ? "Sending…" : "Warn Purchase now"}
          </Button>
        </div>
        {stalled === null ? <Loading /> : stalled.error ? (
          <div className="p-4 text-sm text-rose-700" data-testid="pd-stalled-error">Couldn't load stalled projects: {stalled.error} <Button size="sm" variant="link" onClick={load}>Retry</Button></div>
        ) : stalled.projects.length === 0 ? (
          <div className="p-4 text-sm text-muted-foreground" data-testid="pd-stalled-empty">No stalled projects — nothing has been stuck below 100% material readiness for a week.</div>
        ) : (
          <div className="divide-y">
            {stalled.projects.map((p) => (
              <div key={p.boq_id} className="p-3 flex flex-col md:flex-row md:items-center gap-3" data-testid={`pd-stalled-${p.boq_id}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold truncate">{p.project_name}</span>
                    <Badge variant="outline" className="border-rose-300 bg-rose-50 text-rose-800">Stalled {p.stalled_days} days</Badge>
                    <span className="text-xs text-muted-foreground">{p.boq_no}</span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 truncate">
                    Chase: {p.short_lines.slice(0, 4).map((l) => `${l.part_no || l.description} ×${l.shortage}`).join(", ")}{p.short_lines.length > 4 ? ` +${p.short_lines.length - 4} more` : ""}
                  </div>
                </div>
                <div className="w-full md:w-48 shrink-0">
                  <div className="flex justify-between text-xs mb-1"><span>{p.ready_lines}/{p.lines} lines</span><span className="font-semibold">{p.pct}%</span></div>
                  <Progress value={p.pct} />
                </div>
                <Button size="sm" variant="outline" onClick={() => navigate(`/reports/project/${p.boq_id}`)} data-testid={`pd-stalled-open-${p.boq_id}`}>Open report<ArrowRight className="h-3 w-3 ml-1" /></Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border rounded-lg bg-white" data-testid="pd-shortage-card">
        <div className="flex items-center justify-between gap-2 border-b p-3">
          <div>
            <div className="text-xs uppercase text-muted-foreground">Weekly shortage digest</div>
            <div className="font-semibold flex items-center gap-1"><AlertTriangle className="h-4 w-4 text-amber-600" />Projects still missing material</div>
          </div>
          <div className="text-xs text-muted-foreground">
            {digest ? `${digest.totals.short_rows} short lines across ${digest.totals.projects_with_shortage} project(s)` : ""}
          </div>
        </div>
        {digest === null ? <Loading /> : digest.projects.length === 0 ? (
          <EmptyState icon={Boxes} title="Nothing short right now" text="Every approved BOQ has enough reserved stock or an open PO against it." />
        ) : (
          <div className="divide-y">
            {digest.projects.map((p) => (
              <div key={`${p.order_id}_${p.boq_id}`} className="p-3" data-testid={`pd-short-${p.boq_id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div>
                    <div className="font-semibold">{p.project_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.short_rows.length} short line(s) · Shortage total {p.shortage}
                      {p.open_prs.length > 0 && (
                        <> · PRs: {p.open_prs.map((pr) => <span key={pr.pr_no} className="ml-1"><StatusBadge status={pr.status} /> <span className="font-mono text-[11px]">{pr.pr_no}</span></span>)}</>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => navigate(`/reports/project/${p.boq_id}`)} data-testid={`pd-report-${p.boq_id}`}>Open project report<ArrowRight className="h-3 w-3 ml-1" /></Button>
                    <Button size="sm" variant="outline" onClick={() => navigate(`/boq`)} data-testid={`pd-boq-${p.boq_id}`}>Generate / view PR</Button>
                  </div>
                </div>
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Part No</TableHead><TableHead>Description / Make</TableHead>
                    <TableHead className="text-right">Required</TableHead>
                    <TableHead className="text-right">Shortage</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {p.short_rows.slice(0, 5).map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs">{r.item_code || "—"}{!r.inventory_match && <span className="ml-1 text-[10px] text-amber-700">(new)</span>}</TableCell>
                        <TableCell>{r.description}{r.make && <span className="text-xs text-muted-foreground"> · {r.make}</span>}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.required_qty} {r.unit}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold text-amber-700">{r.shortage_qty} {r.unit}</TableCell>
                      </TableRow>
                    ))}
                    {p.short_rows.length > 5 && (
                      <TableRow><TableCell colSpan={4} className="text-xs text-muted-foreground">+{p.short_rows.length - 5} more line(s)…</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5">
        <Button variant="outline" className="h-14" onClick={() => navigate("/purchase/requisitions")} data-testid="pd-go-prs"><ClipboardList className="h-4 w-4 mr-2" />Purchase Requisitions</Button>
        <Button variant="outline" className="h-14" onClick={() => navigate("/purchase/orders")} data-testid="pd-go-pos"><ShoppingCart className="h-4 w-4 mr-2" />Purchase Orders</Button>
        <Button variant="outline" className="h-14" onClick={() => navigate("/stores/reservations")} data-testid="pd-go-res"><Boxes className="h-4 w-4 mr-2" />Project Reservations</Button>
        <Button variant="outline" className="h-14" onClick={() => navigate("/production/readiness")} data-testid="pd-go-read">Readiness Board</Button>
      </div>
    </div>
  );
}
