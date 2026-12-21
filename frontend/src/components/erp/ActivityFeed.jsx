import React from "react";
import { ClipboardList, FileUp, CheckCircle2, XCircle, Send, Eye, Download, RefreshCw, Users, PackageOpen, ShieldCheck, Archive, Activity } from "lucide-react";
import { fmtDateTime, eventText, parseJSON, titleCase } from "@/lib/format";

const ICON = { CREATE: ClipboardList, UPLOAD: FileUp, APPROVE: CheckCircle2, REJECT: XCircle, SUBMIT: Send, VIEW: Eye, PREVIEW: Eye,
  DOWNLOAD: Download, REVISION: RefreshCw, STATUS_CHANGE: Activity, ASSIGNMENT_CHANGE: Users, BULK_EXPORT: PackageOpen,
  INTEGRITY_CHECK: ShieldCheck, ARCHIVE_REQUEST: Archive, ARCHIVE: Archive };
const TONE = { APPROVE: "text-emerald-700 bg-emerald-50", REJECT: "text-red-700 bg-red-50", SUBMIT: "text-amber-700 bg-amber-50",
  UPLOAD: "text-sky-700 bg-sky-50", REVISION: "text-sky-700 bg-sky-50", CREATE: "text-teal-700 bg-teal-50" };

function detail(a) {
  const n = parseJSON(a.new_value);
  const p = parseJSON(a.previous_value);
  if (a.event_type === "STATUS_CHANGE" || ((a.event_type === "APPROVE" || a.event_type === "REJECT" || a.event_type === "SUBMIT") && p?.status))
    return `${titleCase(p?.status)} → ${titleCase(n?.status)}`;
  if (a.event_type === "UPLOAD" && n) return `${n.title || ""} (${n.category || ""}, R${n.revision ?? 0})`;
  if (a.event_type === "REVISION" && n) return `${p?.revision} → ${n.revision}`;
  if (a.event_type === "UPDATE" && n && typeof n === "object") return `Changed: ${Object.keys(n).map(titleCase).join(", ")}`;
  if (a.event_type === "ASSIGNMENT_CHANGE" && n) return `Departments: ${(n.departments || []).join(", ")}`;
  return null;
}

export default function ActivityFeed({ items, compact, testId = "activity-feed" }) {
  if (!items?.length) return <div className="text-sm text-muted-foreground py-6 text-center">No activity recorded yet.</div>;
  return (
    <ol className="space-y-0" data-testid={testId}>
      {items.map((a) => {
        const I = ICON[a.event_type] || Activity;
        const d = detail(a);
        return (
          <li key={a.id} className="flex gap-3 py-2.5 border-b last:border-0">
            <div className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 ${TONE[a.event_type] || "text-slate-600 bg-slate-100"}`}><I className="h-3.5 w-3.5" /></div>
            <div className="min-w-0 flex-1">
              <div className="text-sm text-slate-800">
                <b className="font-medium">{a.username || "system"}</b> <span className="text-muted-foreground">{eventText(a.event_type)}</span>{" "}
                <span className="font-mono text-[12px]">{a.record_id}</span>
              </div>
              {d && <div className="text-xs text-slate-600 truncate">{d}</div>}
              {a.remarks && !compact && <div className="text-xs text-muted-foreground italic truncate">“{a.remarks}”</div>}
              <div className="text-[11px] text-muted-foreground">{fmtDateTime(a.created_at)}{a.department ? ` · ${a.department}` : ""}{compact && a.order_no && a.module !== "orders" ? ` · ${a.order_no}` : ""}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
