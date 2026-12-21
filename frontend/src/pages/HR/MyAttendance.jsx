import React, { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader } from "@/components/erp/common";
import { NotLinked } from "@/pages/HR/MyLeave";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const STATUS = {
  PRESENT: { label: "Present", short: "P", cls: "bg-emerald-50 border-emerald-200 text-emerald-800" },
  HALF_DAY: { label: "Half day", short: "½", cls: "bg-amber-50 border-amber-200 text-amber-800" },
  LEAVE: { label: "Leave", short: "L", cls: "bg-sky-50 border-sky-200 text-sky-800" },
  ABSENT: { label: "Absent", short: "A", cls: "bg-red-50 border-red-200 text-red-800" },
  HOLIDAY: { label: "Holiday", short: "H", cls: "bg-violet-50 border-violet-200 text-violet-800" },
  WEEKEND: { label: "Weekend", short: "–", cls: "bg-slate-50 border-slate-200 text-slate-400" },
  NOT_MARKED: { label: "Not marked", short: "·", cls: "bg-white border-dashed border-slate-300 text-slate-500" },
  UPCOMING: { label: "Upcoming", short: "", cls: "bg-white border-slate-100 text-slate-300" },
};
const SUMMARY_ORDER = ["PRESENT", "HALF_DAY", "LEAVE", "ABSENT", "HOLIDAY", "NOT_MARKED"];

export function MyAttendance() {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setData(null); setError(false);
    try {
      const r = await api.get("/hr/me/attendance", { params: { year: ym.y, month: ym.m } });
      setData(r.data);
    } catch (e) { setError(true); toast.error(errText(e)); }
  }, [ym]);
  useEffect(() => { load(); }, [load]);

  const shift = (d) => setYm(({ y, m }) => {
    const n = m + d;
    return n < 1 ? { y: y - 1, m: 12 } : n > 12 ? { y: y + 1, m: 1 } : { y, m: n };
  });
  const isFuture = ym.y > now.getFullYear() || (ym.y === now.getFullYear() && ym.m > now.getMonth() + 1);

  return (
    <div data-testid="hr-my-attendance-page">
      <PageHeader eyebrow="My HR" title="My attendance"
        subtitle="Your attendance as HR has marked it. Approved leave shows up here automatically. Please speak to HR if something looks wrong." />

      <div className="flex items-center gap-2 mb-4">
        <Button variant="outline" size="icon" onClick={() => shift(-1)} aria-label="Previous month" data-testid="my-att-prev"><ChevronLeft className="h-4 w-4" /></Button>
        <div className="min-w-[160px] text-center font-semibold" data-testid="my-att-month">{MONTHS[ym.m - 1]} {ym.y}</div>
        <Button variant="outline" size="icon" onClick={() => shift(1)} disabled={isFuture} aria-label="Next month" data-testid="my-att-next"><ChevronRight className="h-4 w-4" /></Button>
      </div>

      {error ? (
        <div className="bg-card border rounded-lg p-8 text-center text-sm" data-testid="my-att-error">
          <p className="text-muted-foreground">Couldn't load your attendance.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={load}>Try again</Button>
        </div>
      ) : data === null ? (
        <Skeleton className="h-[420px] rounded-lg" />
      ) : !data.linked ? <NotLinked /> : (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-4" data-testid="my-att-summary">
            {SUMMARY_ORDER.map((k) => (
              <div key={k} className={`rounded-lg border px-3 py-2 ${STATUS[k].cls}`} data-testid={`my-att-count-${k.toLowerCase()}`}>
                <div className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{STATUS[k].label}</div>
                <div className="text-xl font-semibold tabular">{data.summary?.[k] ?? 0}</div>
              </div>
            ))}
          </div>

          <div className="bg-card border rounded-lg p-2 sm:p-3" data-testid="my-att-grid">
            <div className="grid grid-cols-7 gap-1 text-[11px] text-center text-muted-foreground font-semibold uppercase tracking-wide pb-2 border-b">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1 pt-2">
              {(() => {
                const pad = (new Date(ym.y, ym.m - 1, 1).getDay() + 6) % 7;
                const cells = [];
                for (let i = 0; i < pad; i++) cells.push(<div key={`p${i}`} />);
                for (const d of data.days) {
                  const s = STATUS[d.status] || STATUS.NOT_MARKED;
                  const n = parseInt(d.date.slice(-2), 10);
                  cells.push(
                    <div key={d.date} title={`${d.date}: ${s.label}${d.remarks ? ` - ${d.remarks}` : ""}`}
                         className={`rounded-md border p-1.5 sm:p-2 min-h-[52px] sm:min-h-[68px] flex flex-col ${s.cls} ${d.is_today ? "ring-2 ring-primary ring-offset-1" : ""}`}
                         data-testid={`my-att-cell-${d.date}`}>
                      <div className="text-xs font-semibold">{n}</div>
                      <div className="mt-auto text-[11px] font-medium leading-tight">
                        <span className="sm:hidden">{s.short}</span>
                        <span className="hidden sm:inline">{d.status === "UPCOMING" ? "" : s.label}</span>
                      </div>
                      {(d.in_time || d.out_time) && <div className="hidden sm:block text-[10px] opacity-75">{d.in_time || "--"} – {d.out_time || "--"}</div>}
                    </div>
                  );
                }
                return cells;
              })()}
            </div>
          </div>
          <p className="text-xs text-muted-foreground mt-3">Weekdays HR hasn't marked yet count as present on payroll.</p>
        </>
      )}
    </div>
  );
}

export default MyAttendance;
