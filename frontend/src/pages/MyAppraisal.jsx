import React, { useCallback, useEffect, useState } from "react";
import { Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";
import { FormDialog } from "@/pages/Appraisals";

const STATUS_BADGE = {
  DRAFT: "bg-slate-50 border-slate-200 text-slate-700",
  SELF_SUBMITTED: "bg-sky-50 border-sky-200 text-sky-800",
  MANAGER_REVIEWED: "bg-amber-50 border-amber-200 text-amber-800",
  FINALIZED: "bg-emerald-50 border-emerald-200 text-emerald-800",
};
function titleCase(s) { return (s || "").toLowerCase().split("_").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" "); }

export function MyAppraisal() {
  const [rows, setRows] = useState(null);
  const [opts, setOpts] = useState({ periods: [], recommendations: [], is_hr: false });
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    try { const r = await api.get("/appraisals/forms", { params: { scope: "mine" } }); setRows(r.data); }
    catch (e) { toast.error(errText(e)); setRows([]); }
  }, []);
  useEffect(() => { load(); api.get("/appraisals/options").then((r) => setOpts(r.data)).catch(() => {}); }, [load]);

  return (
    <div data-testid="my-appraisal-page">
      <PageHeader eyebrow="My Workplace" title="My appraisals"
        subtitle="Your performance review cycles. Add your self-assessment against each goal when a cycle opens." />
      {rows === null ? <Loading /> : rows.length === 0 ? (
        <div className="bg-card border rounded-lg p-10 text-center text-sm text-muted-foreground" data-testid="my-appr-empty">
          <Star className="h-10 w-10 text-slate-300 mx-auto mb-2" />
          No appraisal forms yet. HR will open the next cycle soon.
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {rows.map((f) => (
            <button key={f.id} className="bg-card border rounded-lg p-4 text-left hover:border-slate-400 transition"
                    onClick={() => setOpen(f)} data-testid={`my-appr-${f.id}`}>
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-xs font-mono text-muted-foreground">{f.cycle_code}</div>
                  <div className="font-semibold">{f.cycle_name}</div>
                  <div className="text-xs text-muted-foreground">{fmtDate(f.cycle_start)} → {fmtDate(f.cycle_end)}</div>
                </div>
                <Badge variant="outline" className={STATUS_BADGE[f.status]}>{titleCase(f.status)}</Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-2">
                {f.goal_count} goal(s){f.reporting_to_name ? ` • Manager: ${f.reporting_to_name}` : ""}
              </div>
              {f.status === "FINALIZED" && (
                <div className="mt-2 text-sm">Final: <b>{f.final_rating}</b> • {f.final_score}/5</div>
              )}
            </button>
          ))}
        </div>
      )}
      {open && (
        <FormDialog form={open} opts={opts} isHr={false} forceSelfMode={open.status === "DRAFT"}
                    onClose={() => setOpen(null)} onChanged={load} />
      )}
    </div>
  );
}
