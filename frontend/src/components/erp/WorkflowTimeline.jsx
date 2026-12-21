import React from "react";
import { Check, AlertTriangle, ArrowRight, UserCheck, ShieldCheck, CreditCard } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/erp/common";

export function WorkflowTimeline({ summary, compact = false }) {
  if (!summary) return null;
  const {
    workflow_type,
    workflow_stage,
    status,
    current_department,
    next_department,
    current_responsible_user,
    requires_advance_payment,
    timeline = [],
  } = summary;

  return (
    <div className="space-y-3" data-testid="workflow-timeline-panel">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={cn(
          "inline-flex items-center gap-1 rounded border px-2 py-0.5 font-semibold uppercase tracking-wide",
          workflow_type === "TRADING"
            ? "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800"
            : workflow_type === "AMC"
              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
              : "bg-slate-100 text-slate-700 border-slate-200"
        )} data-testid="wf-type-badge">
          {workflow_type} WORKFLOW
        </span>
        {workflow_stage && <StatusBadge status={workflow_stage} testId="wf-stage-badge" />}
        {current_department && (
          <span className="inline-flex items-center gap-1 rounded border px-2 py-0.5 bg-card text-foreground font-medium" data-testid="wf-current-dept">
            Current Dept: <b className="font-mono">{current_department}</b>
            {next_department && (
              <>
                <ArrowRight className="h-3 w-3 text-muted-foreground mx-0.5" />
                Next: <b className="font-mono">{next_department}</b>
              </>
            )}
          </span>
        )}
        {current_responsible_user && (
          <span className="inline-flex items-center gap-1 rounded border px-2 py-0.5 bg-card text-muted-foreground" data-testid="wf-owner">
            <UserCheck className="h-3 w-3 text-primary" />
            {current_responsible_user.full_name}
          </span>
        )}
        {workflow_type === "TRADING" && (
          <span className={cn(
            "inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium",
            requires_advance_payment
              ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800"
              : "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
          )} data-testid="wf-payment-gate-badge">
            <CreditCard className="h-3 w-3" />
            {requires_advance_payment ? "Advance Payment Required Before Dispatch" : "Credit Terms — Dispatch Allowed Before Payment"}
          </span>
        )}
      </div>

      {status === "RETURNED_FOR_CORRECTION" && summary.returned_reason && (
        <div className="rounded-md border border-orange-300 bg-orange-50 dark:bg-orange-950/50 dark:border-orange-800 px-3 py-2 text-xs text-orange-900 dark:text-orange-200 flex items-start gap-2" data-testid="wf-returned-banner">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Returned to Sales for Correction</div>
            <div>{summary.returned_reason}</div>
          </div>
        </div>
      )}

      {!compact && timeline.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-1 scroll-thin" data-testid="wf-horizontal-stepper">
          {timeline.map((step, idx) => {
            const st = String(step.state || "").toUpperCase();
            const isDone = st === "DONE" || st === "COMPLETED";
            const isActive = st === "ACTIVE" || st === "CURRENT";
            const isWarn = st === "WARNING" || st === "REJECTED" || st === "RETURNED";
            const stepDept = step.department || step.dept;
            return (
              <React.Fragment key={step.key}>
                <div
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors",
                    isDone && "bg-[hsl(188_78%_28%)] text-white border-transparent",
                    isActive && "bg-sky-50 text-sky-900 border-sky-400 ring-1 ring-sky-300 dark:bg-sky-950/80 dark:text-sky-200 dark:border-sky-600",
                    isWarn && "bg-orange-50 text-orange-900 border-orange-400 dark:bg-orange-950/70 dark:text-orange-200",
                    !isDone && !isActive && !isWarn && "bg-card text-muted-foreground border-border"
                  )}
                  data-testid={`wf-step-${step.key}`}
                >
                  <span className={cn(
                    "h-4 w-4 rounded-full flex items-center justify-center text-[10px] tabular",
                    isDone ? "bg-white/20 text-white" : isActive ? "bg-sky-600 text-white" : "bg-muted text-muted-foreground"
                  )}>
                    {isDone ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                  </span>
                  <span>{step.label}</span>
                  {stepDept && (
                    <span className={cn("text-[9px] font-mono opacity-80 px-1 rounded", isDone ? "bg-white/15" : "bg-muted")}>
                      {stepDept}
                    </span>
                  )}
                </div>
                {idx < timeline.length - 1 && (
                  <div className={cn("h-px w-4 shrink-0", isDone ? "bg-[hsl(188_78%_28%)]" : "bg-border")} />
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {summary.workflow_overridden && (
        <div className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
          <ShieldCheck className="h-3.5 w-3.5" /> Management override recorded on this workflow.
        </div>
      )}
    </div>
  );
}
