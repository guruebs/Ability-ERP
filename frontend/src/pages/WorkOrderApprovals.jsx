import React from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, Inbox, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loading, StatusBadge } from "@/components/erp/common";
import { api, errText } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";

export default function WorkOrderApprovals() {
  const [items, setItems] = React.useState(null);

  const load = React.useCallback(async () => {
    try { setItems((await api.get("/work-orders/approvals")).data.items || []); }
    catch (e) { toast.error(errText(e)); setItems([]); }
  }, []);
  React.useEffect(() => { load(); }, [load]);

  if (items === null) return <Loading label="Loading work order approvals" />;

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto" data-testid="wo-approvals-page">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Work Order Approvals</h1>
          <div className="text-sm text-muted-foreground">Submitted line items awaiting Drawings / Engineering or Management review. Open each sales order to approve, send back or release.</div>
        </div>
        <Button variant="outline" size="sm" onClick={load} data-testid="wo-approvals-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </div>

      {items.length === 0 ? (
        <div className="border rounded-lg p-10 text-center text-muted-foreground flex flex-col items-center gap-2" data-testid="wo-approvals-empty">
          <Inbox className="h-8 w-8 opacity-60" />
          <div>No work orders are waiting for your approval.</div>
          <div className="text-xs">Drawings / Engineering submissions will appear here with BOQ, drawing and remarks.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((r) => (
            <div key={r.wo_id} className="border rounded-lg p-3 bg-card" data-testid={`wo-approval-${r.wo_id}`}>
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <Link to={`/orders/${r.order_id}`} className="font-mono text-sm font-semibold underline-offset-2 hover:underline">{r.order_no}</Link>
                <span className="text-xs text-muted-foreground">·</span>
                <span className="text-sm">{r.project_name || "—"}</span>
                <span className="ml-auto text-xs text-muted-foreground">Submitted {fmtDateTime(r.submitted_at)}{r.submitted_by_name ? ` by ${r.submitted_by_name}` : ""} · R{r.revision}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-400 tabular">#{String(r.line_no).padStart(2, "0")}</span>
                <span className="font-semibold text-sm">{r.description}</span>
                {r.panel_type && <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border rounded px-1.5 py-0.5">{r.panel_type}</span>}
                <span className="text-xs text-muted-foreground tabular">{r.quantity} {r.unit}</span>
              </div>
              <div className="grid md:grid-cols-2 gap-3 mt-2 text-xs">
                <div className="border rounded p-2">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">BOQ</div>
                  {r.boq ? <div className="flex items-center gap-2"><span className="font-mono">{r.boq.boq_no}</span><StatusBadge status={r.boq.status} /></div> : <span className="text-muted-foreground">Not linked</span>}
                </div>
                <div className="border rounded p-2">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Drawing</div>
                  {r.drawing ? <div className="flex items-center gap-2"><span className="font-mono">{r.drawing.drawing_no}</span><StatusBadge status={r.drawing.status} /></div> : <span className="text-muted-foreground">Not linked</span>}
                </div>
              </div>
              {r.engineering_remarks && (
                <div className="mt-2 text-xs bg-slate-50 border rounded p-2 whitespace-pre-wrap">
                  <span className="font-semibold">Engineering remarks:</span> {r.engineering_remarks}
                </div>
              )}
              <div className="mt-2 flex justify-end">
                <Button asChild size="sm" data-testid={`wo-approval-open-${r.wo_id}`}>
                  <Link to={`/orders/${r.order_id}?tab=engineering`}>Open to review<ArrowRight className="h-4 w-4 ml-1.5" /></Link>
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
