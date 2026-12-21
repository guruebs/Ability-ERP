import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Loader2, CheckCircle2, XCircle, Clock, CalendarOff, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

const STATUS_STYLE = {
  SUBMITTED: { label: "Waiting for HR", cls: "bg-amber-50 text-amber-700 border-amber-200", icon: Clock },
  APPROVED: { label: "Approved", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
  REJECTED: { label: "Rejected", cls: "bg-red-50 text-red-700 border-red-200", icon: XCircle },
  CANCELLED: { label: "Cancelled", cls: "bg-slate-100 text-slate-600 border-slate-200", icon: XCircle },
};

export const workingDays = (from, to) => {
  if (!from || !to) return 0;
  const a = new Date(`${from}T00:00:00`), b = new Date(`${to}T00:00:00`);
  if (b < a) return 0;
  let n = 0;
  for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) { const w = d.getDay(); if (w !== 0 && w !== 6) n++; }
  return n;
};

export function NotLinked() {
  return (
    <div className="bg-card border rounded-lg p-10 text-center" data-testid="hr-self-not-linked">
      <UserX className="h-8 w-8 mx-auto mb-2 text-muted-foreground/60" />
      <div className="font-semibold">Your login isn't linked to an employee record yet</div>
      <p className="text-sm text-muted-foreground mt-1">Ask HR to link your ERP login to your employee record. Then your leave, attendance and payslips show up here.</p>
    </div>
  );
}

export function MyLeave() {
  const [profile, setProfile] = useState(null);
  const [bal, setBal] = useState(null);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const [cancelId, setCancelId] = useState(null);

  const load = useCallback(async () => {
    setError(false);
    try {
      const p = await api.get("/hr/me/profile");
      setProfile(p.data);
      if (!p.data.linked) return;
      const [b, l] = await Promise.all([api.get("/hr/me/leave-balance"), api.get("/hr/me/leaves")]);
      setBal(b.data); setRows(l.data);
    } catch (e) { setError(true); toast.error(errText(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const cancel = async () => {
    try {
      await api.post(`/hr/me/leaves/${cancelId}/cancel`);
      toast.success("Leave request cancelled");
      load();
    } catch (e) { toast.error(errText(e)); }
    setCancelId(null);
  };

  return (
    <div data-testid="hr-my-leave-page">
      <PageHeader eyebrow="My HR" title="My leave"
        subtitle="Apply for leave and follow each request. HR approves or rejects, and you get a notification either way.">
        {profile?.linked && <Button onClick={() => setOpen(true)} data-testid="my-leave-apply-btn"><Plus className="h-4 w-4 mr-1.5" />Apply for leave</Button>}
      </PageHeader>

      {error ? (
        <div className="bg-card border rounded-lg p-8 text-center text-sm" data-testid="my-leave-error">
          <p className="text-muted-foreground">Couldn't load your leave details.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={load}>Try again</Button>
        </div>
      ) : profile === null ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-lg" />)}</div>
      ) : !profile.linked ? <NotLinked /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5" data-testid="my-leave-balances">
            {(bal || []).map((b) => (
              <div key={b.leave_type_id} className="bg-card border rounded-lg p-4" data-testid={`my-leave-balance-${b.code}`}>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{b.name}</div>
                <div className="mt-1 text-2xl font-semibold tabular text-slate-900 font-heading">{b.available}<span className="text-sm font-normal text-muted-foreground"> / {b.opening} left</span></div>
                <div className="text-xs text-muted-foreground mt-0.5">Used {b.used}{b.pending ? ` · ${b.pending} pending` : ""}</div>
              </div>
            ))}
          </div>

          <div className="bg-card border rounded-lg overflow-hidden">
            <div className="p-3 border-b font-semibold text-sm">My requests</div>
            {rows === null ? <div className="p-4 space-y-2"><Skeleton className="h-8" /><Skeleton className="h-8" /></div> : rows.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground" data-testid="my-leave-empty">
                <CalendarOff className="h-8 w-8 mx-auto mb-2 text-muted-foreground/60" />
                No leave requests yet. Use <b>Apply for leave</b> to send your first one to HR.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="p-3">Type</th><th className="p-3">Dates</th><th className="p-3">Days</th><th className="p-3">Status</th><th className="p-3">HR remarks</th><th className="p-3"> </th>
                  </tr></thead>
                  <tbody>{rows.map((la) => {
                    const s = STATUS_STYLE[la.status] || STATUS_STYLE.SUBMITTED; const Ic = s.icon;
                    return (
                      <tr key={la.id} className="border-t align-top" data-testid={`my-leave-row-${la.id}`}>
                        <td className="p-3"><div className="font-medium">{la.leave_type_name}</div><div className="text-xs text-muted-foreground line-clamp-2">{la.reason}</div></td>
                        <td className="p-3 whitespace-nowrap">{fmtDate(la.from_date)} – {fmtDate(la.to_date)}</td>
                        <td className="p-3 font-medium">{la.days}</td>
                        <td className="p-3"><Badge variant="outline" className={s.cls} data-testid={`my-leave-status-${la.id}`}><Ic className="h-3 w-3 mr-1" />{s.label}</Badge></td>
                        <td className="p-3 text-xs text-slate-700">{la.approver_remarks || ""}</td>
                        <td className="p-3 text-right">
                          {la.status === "SUBMITTED" && (
                            <Button size="sm" variant="ghost" onClick={() => setCancelId(la.id)} data-testid={`my-leave-cancel-${la.id}`}>Cancel</Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {open && <ApplyDialog balances={bal || []} onClose={(changed) => { setOpen(false); if (changed) load(); }} />}

      <AlertDialog open={!!cancelId} onOpenChange={(o) => !o && setCancelId(null)}>
        <AlertDialogContent data-testid="my-leave-cancel-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this leave request?</AlertDialogTitle>
            <AlertDialogDescription>HR won't see it any more. You can apply again later.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={cancel} data-testid="my-leave-cancel-confirm">Cancel request</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ApplyDialog({ balances, onClose }) {
  const [v, setV] = useState({ leave_type_id: "", from_date: "", to_date: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const days = useMemo(() => workingDays(v.from_date, v.to_date), [v.from_date, v.to_date]);
  const chosen = balances.find((b) => String(b.leave_type_id) === String(v.leave_type_id));
  const over = chosen && days > chosen.available;
  const badRange = v.from_date && v.to_date && v.to_date < v.from_date;

  const save = async () => {
    if (!v.leave_type_id || !v.from_date || !v.to_date || !v.reason.trim()) { toast.error("Pick a leave type, both dates and add a reason"); return; }
    setBusy(true);
    try {
      await api.post("/hr/me/leaves", { ...v, leave_type_id: Number(v.leave_type_id) });
      toast.success("Leave request sent to HR");
      onClose(true);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent data-testid="my-leave-dialog">
        <DialogHeader>
          <DialogTitle>Apply for leave</DialogTitle>
          <DialogDescription>Weekends inside your dates don't count. HR gets a notification straight away.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
          <div className="sm:col-span-2"><Label className="text-xs">Leave type</Label>
            <Select value={v.leave_type_id ? String(v.leave_type_id) : ""} onValueChange={(x) => setV({ ...v, leave_type_id: x })}>
              <SelectTrigger data-testid="my-leave-type"><SelectValue placeholder="Choose leave type" /></SelectTrigger>
              <SelectContent>{balances.map((b) => <SelectItem key={b.leave_type_id} value={String(b.leave_type_id)}>{`${b.name} (${b.available} left)`}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label className="text-xs">From</Label><Input type="date" value={v.from_date} onChange={(e) => setV({ ...v, from_date: e.target.value, to_date: v.to_date || e.target.value })} data-testid="my-leave-from" /></div>
          <div><Label className="text-xs">To</Label><Input type="date" min={v.from_date || undefined} value={v.to_date} onChange={(e) => setV({ ...v, to_date: e.target.value })} aria-invalid={!!badRange} className={badRange ? "border-red-400" : ""} data-testid="my-leave-to" /></div>
          <div className="sm:col-span-2 text-sm" data-testid="my-leave-days">
            {badRange ? <span className="text-red-700">The end date is before the start date.</span>
              : v.from_date && v.to_date ? (
                <span className={over ? "text-red-700" : "text-slate-700"}>
                  {days} working day{days === 1 ? "" : "s"}{over ? ` - more than the ${chosen.available} you have left` : ""}
                </span>
              ) : <span className="text-muted-foreground">Pick your dates to see how many working days this uses.</span>}
          </div>
          <div className="sm:col-span-2"><Label className="text-xs">Reason for HR</Label>
            <Textarea rows={3} maxLength={1000} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="e.g. Family function in Jaipur" data-testid="my-leave-reason" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || badRange || over || days === 0} data-testid="my-leave-submit">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Send to HR</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default MyLeave;
