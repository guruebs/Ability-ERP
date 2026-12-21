import React, { useEffect, useState, useCallback } from "react";
import { Loader2, Calendar, Lock, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { useAuth } from "@/lib/auth";

const STATUS_COLOR = {
  PRESENT: "bg-emerald-100 text-emerald-700",
  ABSENT: "bg-red-100 text-red-700",
  HALF_DAY: "bg-amber-100 text-amber-700",
  LEAVE: "bg-sky-100 text-sky-700",
  HOLIDAY: "bg-violet-100 text-violet-700",
  WEEKEND: "bg-slate-100 text-slate-500",
};

export function Attendance() {
  const { user } = useAuth();
  const isHrAdmin = ["ITA", "MGT", "HR"].includes(user?.department?.code);
  const now = new Date();
  const [employees, setEmployees] = useState([]);
  const [emp, setEmp] = useState("");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [days, setDays] = useState([]);
  const [loading, setLoading] = useState(false);
  const [locks, setLocks] = useState([]);
  const [locksOpen, setLocksOpen] = useState(false);

  const loadLocks = useCallback(() => {
    api.get("/hr/attendance/locks").then((r) => setLocks(r.data || [])).catch(() => {});
  }, []);
  useEffect(() => { loadLocks(); }, [loadLocks]);

  const currentLock = locks.find((l) => l.year === year && l.month === month && l.is_locked);

  useEffect(() => {
    api.get("/hr/employees?active=true").then((r) => {
      const list = r.data || [];
      setEmployees(list);
      if (list.length) setEmp((prev) => prev || String(list[0].id));
    });
  }, []);

  const load = useCallback(async () => {
    if (!emp) return;
    setLoading(true);
    try {
      const r = await api.get(`/hr/attendance?employee_id=${emp}&year=${year}&month=${month}`);
      setDays(r.data.days || []);
    } catch (e) { toast.error(errText(e)); }
    setLoading(false);
  }, [emp, year, month]);
  useEffect(() => { load(); }, [load]);

  const setStatus = async (d, status) => {
    try {
      await api.post("/hr/attendance", { employee_id: Number(emp), on_date: d.date, status });
      load();
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <div data-testid="hr-attendance-page">
      <PageHeader eyebrow="Human Resources" title="Attendance Register"
        subtitle="Mark each day as present, absent, half-day, leave, holiday or weekend. Unmarked weekdays count as present on payroll.">
        {isHrAdmin && (
          <Button variant="outline" onClick={() => setLocksOpen(true)} data-testid="att-locks-btn">
            <Lock className="h-4 w-4 mr-1.5" />Month locks
          </Button>
        )}
      </PageHeader>
      {currentLock && (
        <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 mb-3 text-sm flex items-center gap-2" data-testid="att-locked-banner">
          <Lock className="h-4 w-4 text-amber-700" />
          <span>{["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][month - 1]} {year} is <b>locked</b>. Attendance cannot be edited. {currentLock.auto_locked ? "Auto-locked on the 3rd." : "Locked manually."}{currentLock.locked_by ? ` By ${currentLock.locked_by}.` : ""}</span>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3 mb-3">
        <div><Label className="text-xs">Employee</Label>
          <Select value={emp} onValueChange={setEmp}>
            <SelectTrigger className="w-64" data-testid="hr-att-employee"><SelectValue placeholder="Choose" /></SelectTrigger>
            <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={String(e.id)}>{e.full_name} ({e.employee_id})</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div><Label className="text-xs">Month</Label>
          <Select value={String(month)} onValueChange={(x) => setMonth(Number(x))}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>{["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div><Label className="text-xs">Year</Label>
          <Input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-28" />
        </div>
      </div>
      {loading ? <Loading /> : !emp ? (
        <div className="bg-card border rounded-lg p-10 text-center text-sm text-muted-foreground">Add at least one employee to mark attendance.</div>
      ) : (
        <div className="bg-card border rounded-lg p-3" data-testid="hr-att-grid">
          <div className="grid grid-cols-7 gap-1 text-[11px] text-center text-muted-foreground font-semibold uppercase tracking-wide pb-2 border-b">
            {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d) => <div key={d}>{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1 pt-2">
            {(() => {
              if (!days.length) return null;
              const firstDay = new Date(year, month - 1, 1).getDay(); // 0=Sun
              const pad = (firstDay + 6) % 7; // shift so Monday=0
              const cells = [];
              for (let i = 0; i < pad; i++) cells.push(<div key={`p${i}`} />);
              for (const d of days) {
                const style = STATUS_COLOR[d.status] || "";
                const dayNum = parseInt(d.date.slice(-2), 10);
                cells.push(
                  <div key={d.date} className={`rounded-md border p-2 min-h-[64px] flex flex-col ${style}`} data-testid={`att-cell-${d.date}`}>
                    <div className="text-xs font-semibold">{dayNum} · {d.weekday}</div>
                    <Select value={d.status} onValueChange={(x) => setStatus(d, x)} disabled={!!currentLock}>
                      <SelectTrigger className="mt-auto h-7 text-[11px] bg-white/80"><SelectValue /></SelectTrigger>
                      <SelectContent>{["PRESENT","ABSENT","HALF_DAY","LEAVE","HOLIDAY","WEEKEND"].map((s) => <SelectItem key={s} value={s}>{s.replace("_", " ")}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                );
              }
              return cells;
            })()}
          </div>
        </div>
      )}
      {locksOpen && (
        <LocksDialog locks={locks} canManage={isHrAdmin} onClose={() => setLocksOpen(false)} onChanged={loadLocks} />
      )}
    </div>
  );
}

function LocksDialog({ locks, canManage, onClose, onChanged }) {
  const [lockForm, setLockForm] = useState({ year: new Date().getFullYear(), month: 1 });
  const [unlocking, setUnlocking] = useState(null);
  const [reason, setReason] = useState("");
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  const lock = async () => {
    try {
      await api.post("/hr/attendance/lock-month", lockForm);
      toast.success("Month locked");
      onChanged();
    } catch (e) { toast.error(errText(e)); }
  };
  const confirmUnlock = async () => {
    if (!reason.trim()) { toast.error("Please add a reason"); return; }
    try {
      await api.post("/hr/attendance/unlock-month", { ...unlocking, reason });
      toast.success("Month unlocked");
      setUnlocking(null); setReason("");
      onChanged();
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto" data-testid="att-locks-dialog">
        <DialogHeader>
          <DialogTitle>Attendance month locks</DialogTitle>
          <DialogDescription>Locked months are frozen for payroll. The system auto-locks the previous month on the 3rd.</DialogDescription>
        </DialogHeader>

        {canManage && (
          <div className="border rounded-md p-3 mb-3">
            <div className="text-xs text-muted-foreground mb-2">Lock a month manually</div>
            <div className="flex items-end gap-2">
              <div><Label className="text-xs">Year</Label><Input type="number" value={lockForm.year} onChange={(e) => setLockForm({ ...lockForm, year: Number(e.target.value) })} className="w-24" data-testid="lock-year" /></div>
              <div><Label className="text-xs">Month</Label>
                <Select value={String(lockForm.month)} onValueChange={(v) => setLockForm({ ...lockForm, month: Number(v) })}>
                  <SelectTrigger className="w-32" data-testid="lock-month"><SelectValue /></SelectTrigger>
                  <SelectContent>{months.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <Button onClick={lock} data-testid="lock-submit"><Lock className="h-4 w-4 mr-1" />Lock</Button>
            </div>
          </div>
        )}

        {locks.length === 0 ? (
          <div className="text-sm text-muted-foreground text-center py-6">No locks recorded yet.</div>
        ) : (
          <div className="border rounded-md divide-y" data-testid="locks-list">
            {locks.map((l) => (
              <div key={l.id} className="p-3 flex items-center justify-between gap-2" data-testid={`lock-row-${l.id}`}>
                <div>
                  <div className="font-medium">{months[l.month - 1]} {l.year}</div>
                  <div className="text-xs text-muted-foreground">
                    {l.is_locked ? (
                      <>Locked {l.auto_locked ? "automatically" : "manually"}{l.locked_by ? ` by ${l.locked_by}` : ""}</>
                    ) : (
                      <>Unlocked{l.unlocked_by ? ` by ${l.unlocked_by}` : ""}{l.unlock_reason ? ` — "${l.unlock_reason}"` : ""}</>
                    )}
                  </div>
                </div>
                {l.is_locked ? (
                  <Badge variant="outline" className="bg-amber-50 border-amber-200 text-amber-800"><Lock className="h-3 w-3 mr-1" />Locked</Badge>
                ) : (
                  <Badge variant="outline" className="bg-slate-50 border-slate-200 text-slate-700">Unlocked</Badge>
                )}
                {canManage && l.is_locked && (
                  <Button variant="outline" size="sm" onClick={() => setUnlocking({ year: l.year, month: l.month })} data-testid={`lock-unlock-${l.id}`}>
                    <Unlock className="h-3.5 w-3.5 mr-1" />Unlock
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {unlocking && (
          <Dialog open onOpenChange={() => setUnlocking(null)}>
            <DialogContent className="max-w-md" data-testid="unlock-dialog">
              <DialogHeader>
                <DialogTitle>Unlock {months[unlocking.month - 1]} {unlocking.year}</DialogTitle>
                <DialogDescription>Please note why this month needs editing again. Payroll may need to be rerun.</DialogDescription>
              </DialogHeader>
              <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Missing leave on 15th, discovered after payroll" data-testid="unlock-reason" />
              <DialogFooter>
                <Button variant="outline" onClick={() => setUnlocking(null)}>Cancel</Button>
                <Button variant="destructive" onClick={confirmUnlock} data-testid="unlock-submit">Unlock</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}
