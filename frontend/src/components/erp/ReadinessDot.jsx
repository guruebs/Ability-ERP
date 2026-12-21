import React from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Check, X, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

const LEVEL_STYLES = {
  green: { dot: "bg-emerald-500 ring-emerald-500/30", chip: "bg-emerald-50 text-emerald-800 border-emerald-200", title: "Go" },
  amber: { dot: "bg-amber-500 ring-amber-500/30",     chip: "bg-amber-50 text-amber-800 border-amber-200",       title: "Hold" },
  red:   { dot: "bg-red-500 ring-red-500/30",         chip: "bg-red-50 text-red-800 border-red-200",             title: "Blocked" },
  gray:  { dot: "bg-slate-300 ring-slate-300/30",     chip: "bg-slate-50 text-slate-700 border-slate-200",       title: "—" },
};

function Row({ ok, pending, label, value }) {
  const Icon = pending ? Minus : ok ? Check : X;
  const color = pending ? "text-slate-400" : ok ? "text-emerald-700" : "text-red-700";
  return (
    <div className="flex items-start gap-2 text-xs">
      <Icon className={cn("h-3.5 w-3.5 mt-0.5 shrink-0", color)} />
      <div className="flex-1">
        <div className={cn("font-medium leading-tight", color)}>{label}</div>
        {value && <div className="text-[10px] text-slate-500 leading-tight">{value}</div>}
      </div>
    </div>
  );
}

/** Single go/wait traffic light for a sales-order line. Pass `line.readiness`
 *  (returned by /api/work-orders/order/:oid/lines and /api/work-orders/released)
 *  or `{ level: 'gray' }` to show a placeholder when the backend hasn't scored
 *  this line. Hover reveals the five indicators behind the dot. */
export function ReadinessDot({ readiness, label, size = "sm", className, testId, showLabel = false }) {
  const r = readiness || { level: "gray", label: "No readiness data", boq_ok: null, drawing_ok: null, released: null, stock_ok: null };
  const style = LEVEL_STYLES[r.level] || LEVEL_STYLES.gray;
  const d = size === "lg" ? "h-3 w-3" : size === "md" ? "h-2.5 w-2.5" : "h-2 w-2";
  const pct = r.progress_pct != null ? `${Math.round(r.progress_pct)}%` : null;
  const reasons = (r.reasons || []).filter(Boolean);
  return (
    <TooltipProvider delayDuration={120}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={cn("inline-flex items-center gap-1.5", className)} data-testid={testId || "readiness-dot"} data-level={r.level}>
            <span className={cn("rounded-full ring-2", d, style.dot)} aria-label={`Readiness: ${r.label || style.title}`} />
            {showLabel && (
              <span className={cn("text-[11px] font-medium", style.chip.replace("bg-", "text-").split(" ")[1])}>
                {label || r.label || style.title}
              </span>
            )}
            {showLabel && pct && (
              <span className="text-[10px] text-slate-500 tabular">{pct}</span>
            )}
          </span>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-[260px] p-3 space-y-2">
          <div className="flex items-center gap-2">
            <span className={cn("rounded-full h-2 w-2", style.dot)} />
            <span className="text-xs font-semibold">{r.label || style.title}</span>
            {pct && <span className="ml-auto text-[10px] font-semibold rounded bg-slate-100 px-1.5 py-0.5">{pct}</span>}
          </div>
          <div className="space-y-1.5 border-t pt-2">
            <Row ok={r.boq_ok} pending={r.boq_ok == null} label="BOQ approved" />
            <Row ok={r.drawing_ok} pending={r.drawing_ok == null} label="Drawing approved" />
            <Row ok={r.released} pending={r.released == null} label="Released to Production" />
            <Row ok={r.stock_ok} pending={r.stock_ok == null} label="Stock ready"
                 value={r.short_lines ? `${r.short_lines} line(s) short` : (r.readiness_pct != null ? `${Math.round(r.readiness_pct)}% ready` : null)} />
            <Row ok={r.progress_pct != null && r.progress_pct > 0} pending={r.progress_pct == null}
                 label="Production progress"
                 value={r.progress_pct != null ? `${Math.round(r.progress_pct)}% complete` : "Not started"} />
          </div>
          {reasons.length > 0 && (
            <div className="border-t pt-2">
              <div className="text-[10px] font-semibold text-slate-500 mb-1 uppercase tracking-wide">Next action</div>
              <ul className="text-[11px] text-slate-700 list-disc pl-4 space-y-0.5">
                {reasons.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            </div>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export default ReadinessDot;
