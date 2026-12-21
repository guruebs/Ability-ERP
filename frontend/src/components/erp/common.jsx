import React from "react";
import { cn } from "@/lib/utils";
import { CheckCircle2, Clock, XCircle, PauseCircle, FileEdit, PlayCircle, Archive, Lock, Ban, Flag } from "lucide-react";

const MAP = {
  DRAFT: ["bg-slate-100 text-slate-700 border-slate-200", FileEdit],
  SUBMITTED: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  APPROVED: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  REJECTED: ["bg-red-50 text-red-700 border-red-200", XCircle],
  IN_EXECUTION: ["bg-sky-50 text-sky-800 border-sky-200", PlayCircle],
  ON_HOLD: ["bg-orange-50 text-orange-800 border-orange-200", PauseCircle],
  COMPLETED: ["bg-teal-50 text-teal-800 border-teal-200", Flag],
  CLOSED: ["bg-slate-200 text-slate-800 border-slate-300", Lock],
  CANCELLED: ["bg-zinc-100 text-zinc-600 border-zinc-300", Ban],
  PARTIALLY_RECEIVED: ["bg-amber-50 text-amber-800 border-amber-200", PlayCircle],
  RECEIVED: ["bg-emerald-50 text-emerald-800 border-emerald-200", Flag],
  ARCHIVE_REQUESTED: ["bg-violet-50 text-violet-800 border-violet-200", Archive],
  ARCHIVED: ["bg-zinc-100 text-zinc-600 border-zinc-300", Archive],
  NEW: ["bg-sky-50 text-sky-800 border-sky-200", FileEdit],
  CONTACTED: ["bg-indigo-50 text-indigo-800 border-indigo-200", Clock],
  QUALIFIED: ["bg-violet-50 text-violet-800 border-violet-200", CheckCircle2],
  CONVERTED: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  LOST: ["bg-red-50 text-red-700 border-red-200", XCircle],
  QUOTED: ["bg-teal-50 text-teal-800 border-teal-200", PlayCircle],
  SENT: ["bg-cyan-50 text-cyan-800 border-cyan-200", PlayCircle],
  WON: ["bg-emerald-50 text-emerald-800 border-emerald-200", Flag],
  REVISED: ["bg-slate-100 text-slate-600 border-slate-200", Archive],
  ACTIVE: ["bg-emerald-50 text-emerald-800 border-emerald-200", PlayCircle],
  IN_STOCK: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  ISSUED: ["bg-sky-50 text-sky-800 border-sky-200", PlayCircle],
  DISPATCHED: ["bg-cyan-50 text-cyan-800 border-cyan-200", Flag],
  RETURNED: ["bg-violet-50 text-violet-800 border-violet-200", Archive],
  SCRAPPED: ["bg-zinc-100 text-zinc-600 border-zinc-300", Ban],
  RMA: ["bg-orange-50 text-orange-800 border-orange-200", PauseCircle],
  IN_REPAIR: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  PENDING: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  PARTIALLY_RETURNED: ["bg-amber-50 text-amber-800 border-amber-200", PlayCircle],
  AT_PARTY: ["bg-orange-50 text-orange-800 border-orange-200", Clock],
  SENT_OUT: ["bg-cyan-50 text-cyan-800 border-cyan-200", Flag],
  WRITTEN_OFF: ["bg-zinc-100 text-zinc-600 border-zinc-300", Ban],
  OUT: ["bg-orange-50 text-orange-800 border-orange-200", Clock],
  UNDER_REVIEW: ["bg-sky-50 text-sky-800 border-sky-200", Clock],
  CLARIFICATION_REQUIRED: ["bg-orange-50 text-orange-800 border-orange-200", PauseCircle],
  RESUBMITTED: ["bg-indigo-50 text-indigo-800 border-indigo-200", PlayCircle],
  SUSPENDED: ["bg-zinc-200 text-zinc-800 border-zinc-300", Ban],
  UNDER_PURCHASE_REVIEW: ["bg-sky-50 text-sky-800 border-sky-200", Clock],
  UNDER_PROJECT_REVIEW: ["bg-indigo-50 text-indigo-800 border-indigo-200", Clock],
  UNDER_ACCOUNTS_REVIEW: ["bg-violet-50 text-violet-800 border-violet-200", Clock],
  PAYMENT_PENDING: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  PARTIALLY_PAID: ["bg-cyan-50 text-cyan-800 border-cyan-200", PlayCircle],
  PAID: ["bg-emerald-100 text-emerald-900 border-emerald-300", CheckCircle2],
  PENDING_APPROVAL: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  RELEASED: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  RETURNED_FOR_CORRECTION: ["bg-orange-50 text-orange-800 border-orange-300", PauseCircle],
  STORE_STOCK_CHECK: ["bg-sky-50 text-sky-800 border-sky-200", Clock],
  STORE_STOCK_RESERVED: ["bg-sky-50 text-sky-800 border-sky-200", CheckCircle2],
  PURCHASE_REQUIRED: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  PURCHASE_SHORTAGE_PROCUREMENT: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  STORE_MATERIAL_RECEIPT: ["bg-indigo-50 text-indigo-800 border-indigo-200", PlayCircle],
  DISPATCH_PACKING: ["bg-cyan-50 text-cyan-800 border-cyan-200", Clock],
  ACCOUNTS_INVOICING: ["bg-violet-50 text-violet-800 border-violet-200", Clock],
  READY_FOR_DISPATCH: ["bg-cyan-50 text-cyan-800 border-cyan-200", PlayCircle],
  DISPATCH_EXECUTION: ["bg-cyan-50 text-cyan-800 border-cyan-200", PlayCircle],
  PARTIALLY_DISPATCHED: ["bg-sky-50 text-sky-800 border-sky-200", PlayCircle],
  ORDER_COMPLETED: ["bg-teal-50 text-teal-800 border-teal-200", Flag],
  SERVICE_ASSIGNED: ["bg-indigo-50 text-indigo-800 border-indigo-200", Clock],
  AMC_ACTIVE: ["bg-emerald-50 text-emerald-800 border-emerald-200", PlayCircle],
  SCHEDULE_GENERATED: ["bg-cyan-50 text-cyan-800 border-cyan-200", CheckCircle2],
  AMC_COMPLETED: ["bg-teal-50 text-teal-800 border-teal-200", Flag],
  GENERATED: ["bg-sky-50 text-sky-800 border-sky-200", CheckCircle2],
  DISPATCH_RELEASED: ["bg-cyan-50 text-cyan-800 border-cyan-200", PlayCircle],
  FULLY_PAID: ["bg-emerald-100 text-emerald-900 border-emerald-300", CheckCircle2],
  VERIFIED: ["bg-indigo-50 text-indigo-800 border-indigo-200", CheckCircle2],
  DUE: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  INVOICED: ["bg-sky-50 text-sky-800 border-sky-200", CheckCircle2],
  PLANNED: ["bg-slate-100 text-slate-700 border-slate-200", Clock],
  IN_PROGRESS: ["bg-sky-50 text-sky-800 border-sky-200", PlayCircle],
  PRODUCED_AWAITING_QA: ["bg-amber-50 text-amber-800 border-amber-200", Clock],
  PARTIAL_FG_READY: ["bg-cyan-50 text-cyan-800 border-cyan-200", PlayCircle],
  FG_COMPLETED: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  QA_APPROVED: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  QA_REJECTED: ["bg-red-50 text-red-700 border-red-200", XCircle],
  IN_FG_STOCK: ["bg-emerald-50 text-emerald-800 border-emerald-200", CheckCircle2],
  PRODUCED: ["bg-indigo-50 text-indigo-800 border-indigo-200", PlayCircle],
  ALLOCATED: ["bg-sky-50 text-sky-800 border-sky-200", CheckCircle2],
  PARTIALLY_ALLOCATED: ["bg-amber-50 text-amber-800 border-amber-200", PlayCircle],
  OPEN: ["bg-sky-50 text-sky-800 border-sky-200", PlayCircle],
  SUPERSEDED: ["bg-zinc-100 text-zinc-600 border-zinc-300", Archive],
  CREATED: ["bg-slate-100 text-slate-700 border-slate-200", FileEdit],
  ASSIGNED: ["bg-indigo-50 text-indigo-800 border-indigo-200", Clock],
  ACCEPTED: ["bg-cyan-50 text-cyan-800 border-cyan-200", CheckCircle2],
};

export function StatusBadge({ status, className, testId }) {
  const [cls, Icon] = MAP[status] || ["bg-slate-100 text-slate-700 border-slate-200", FileEdit];
  return (
    <span data-testid={testId || `status-badge-${(status || "").toLowerCase()}`}
      className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap", cls, className)}>
      <Icon className="h-3 w-3" aria-hidden />
      {(status || "").replace(/_/g, " ")}
    </span>
  );
}

const PRI = { LOW: "text-slate-500", NORMAL: "text-slate-600", HIGH: "text-orange-700", URGENT: "text-red-700" };
export function PriorityTag({ priority }) {
  return <span className={cn("text-[11px] font-semibold uppercase tracking-wide", PRI[priority])}>{priority}</span>;
}

export function PageHeader({ title, subtitle, children, eyebrow }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between mb-5">
      <div className="min-w-0">
        {eyebrow && <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary mb-1">{eyebrow}</div>}
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-slate-900" data-testid="page-title">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, children, testId }) {
  return (
    <div data-testid={testId || "empty-state"} className="flex flex-col items-center justify-center text-center py-12 px-4 border border-dashed rounded-lg bg-slate-50/60">
      {Icon && <div className="h-11 w-11 rounded-full bg-white border flex items-center justify-center mb-3"><Icon className="h-5 w-5 text-slate-500" /></div>}
      <div className="font-medium text-slate-800">{title}</div>
      {text && <div className="text-sm text-muted-foreground mt-1 max-w-md">{text}</div>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function Field({ label, children, hint, required, className }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="text-xs font-medium text-slate-700">{label}{required && <span className="text-red-600 ml-0.5">*</span>}</label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function KV({ label, value, mono, testId }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div data-testid={testId} className={cn("text-sm text-slate-900 mt-0.5 break-words", mono && "font-mono text-[13px]")}>{value ?? "—"}</div>
    </div>
  );
}

export function Loading({ text = "Loading…" }) {
  return (
    <div className="flex items-center justify-center py-16 text-sm text-muted-foreground" data-testid="loading-state">
      <span className="h-4 w-4 mr-2 rounded-full border-2 border-primary border-t-transparent animate-spin" />{text}
    </div>
  );
}
