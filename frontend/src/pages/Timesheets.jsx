import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Timer, ChevronLeft, ChevronRight, CheckCheck, XCircle, CalendarDays, BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

const ACTIVITIES = ["PRODUCTION", "DESIGN", "SITE", "SERVICE", "OTHER"];

function isoMonday(d) {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // 0=Mon..6=Sun
  x.setDate(x.getDate() - day);
  return x.toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(iso);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
function fmtRange(a, b) {
  const fa = new Date(a).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  const fb = new Date(b).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return `${fa} \u2013 ${fb}`;
}

export default function Timesheets() {
  const { can } = useAuth();
  const isApprover = can("timesheets.approve");
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [open, setOpen] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ work_date: today, order_id: "", activity: "PRODUCTION", hours: 8, description: "" });

  // Weekly approval state (approvers only)
  const [weekStart, setWeekStart] = useState(isoMonday(today));
  const [week, setWeek] = useState(null);
  const [sel, setSel] = useState(() => new Set()); // selected user_ids
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [r, o] = await Promise.all([api.get("/timesheets"), api.get("/orders", { params: { page_size: 100 } })]);
    setRows(r.data); setOrders(o.data.items || []);
  }, []);
  const loadWeek = useCallback(async () => {
    if (!isApprover) return;
    try {
      const { data } = await api.get("/timesheets/week", { params: { week_start: weekStart, status: "SUBMITTED" } });
      setWeek(data);
      setSel(new Set());
    } catch (e) { toast.error(errText(e)); }
  }, [weekStart, isApprover]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadWeek(); }, [loadWeek]);

  const save = async (e) => {
    e.preventDefault();
    try {
      await api.post("/timesheets", { ...f, order_id: f.order_id ? Number(f.order_id) : null, hours: Number(f.hours) });
      toast.success("Entry added");
      setOpen(false);
      setF({ work_date: today, order_id: "", activity: "PRODUCTION", hours: 8, description: "" });
      load(); loadWeek();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const submit = async (t) => { try { await api.post(`/timesheets/${t.id}/submit`); load(); loadWeek(); } catch (e) { toast.error(errText(e)); } };
  const approveOne = async (t) => { try { await api.post(`/timesheets/${t.id}/approve`); toast.success("Approved"); load(); loadWeek(); } catch (e) { toast.error(errText(e)); } };

  // --- Bulk approval helpers ---
  const groups = useMemo(() => week?.groups || [], [week]);
  const totalPending = useMemo(() => groups.reduce((s, g) => s + (g.pending_count || 0), 0), [groups]);
  const idsForSelection = useMemo(() => {
    const ids = [];
    for (const g of groups) if (sel.has(g.user_id)) for (const e of g.entries) if (e.status === "SUBMITTED") ids.push(e.id);
    return ids;
  }, [groups, sel]);

  const toggleAll = (checked) => {
    if (checked) setSel(new Set(groups.filter((g) => g.pending_count > 0).map((g) => g.user_id)));
    else setSel(new Set());
  };
  const toggleOne = (uid, checked) => {
    setSel((prev) => { const n = new Set(prev); if (checked) n.add(uid); else n.delete(uid); return n; });
  };

  const doBulkApprove = async () => {
    if (!idsForSelection.length) { toast.info("Pick at least one employee with pending entries"); return; }
    setBusy(true);
    try {
      const { data } = await api.post("/timesheets/bulk-approve", { ids: idsForSelection });
      toast.success(`Approved ${data.approved} entries - ${data.staff_notified} staff notified`);
      load(); loadWeek();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const sendNudges = async () => {
    setBusy(true);
    try {
      const { data } = await api.post("/timesheets/nudge/run-now");
      const sent = (data.nudged_drafts || 0) + (data.nudged_empty || 0);
      toast.success(sent ? `Reminders sent to ${sent} staff` : `No new reminders - ${data.already_nudged} already reminded this week`);
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const doBulkReject = async () => {
    if (!idsForSelection.length) { toast.info("Pick at least one employee with pending entries"); return; }
    setBusy(true);
    try {
      const { data } = await api.post("/timesheets/bulk-reject", { ids: idsForSelection, remarks: rejectReason });
      toast.success(`Rejected ${data.rejected} entries - ${data.staff_notified} staff notified`);
      setRejectOpen(false); setRejectReason("");
      load(); loadWeek();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  if (!rows) return <Loading />;
  return (
    <div data-testid="timesheets-page">
      <PageHeader eyebrow="Phase 5" title="Timesheets" subtitle="Log and approve hours per day against orders.">
        <Button onClick={() => setOpen(true)} data-testid="new-ts-btn"><Plus className="h-4 w-4 mr-1.5" />Add entry</Button>
      </PageHeader>

      {isApprover && (
        <section className="bg-card border rounded-lg mb-6 overflow-hidden" data-testid="weekly-approvals-panel">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b bg-slate-50/50">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarDays className="h-4 w-4 text-primary shrink-0" />
              <h2 className="font-heading font-semibold text-[15px] truncate">Weekly approvals</h2>
              <span className="text-xs text-muted-foreground hidden sm:inline">one-tap approve every submitted entry for selected staff</span>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setWeekStart((w) => addDays(w, -7))} data-testid="week-prev" aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></Button>
              <div className="text-sm font-medium px-2 tabular" data-testid="week-range">{week ? fmtRange(week.week_start, week.week_end) : "\u2026"}</div>
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setWeekStart((w) => addDays(w, 7))} data-testid="week-next" aria-label="Next week"><ChevronRight className="h-4 w-4" /></Button>
              <Button variant="ghost" size="sm" onClick={() => setWeekStart(isoMonday(today))} data-testid="week-this">This week</Button>
              <Button variant="outline" size="sm" onClick={sendNudges} disabled={busy} data-testid="send-nudges-btn" title="Auto-runs every Friday 6pm IST"><BellRing className="h-4 w-4 mr-1.5" />Remind staff</Button>
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground" data-testid="week-empty">
              No submitted entries in this week. Everything is either already approved or not yet submitted.
            </div>
          ) : (
            <>
              <div className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 bg-background">
                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer select-none">
                  <Checkbox
                    checked={sel.size > 0 && sel.size === groups.filter((g) => g.pending_count > 0).length}
                    onCheckedChange={toggleAll}
                    data-testid="select-all-staff"
                  />
                  Select all staff with pending entries
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground tabular" data-testid="selection-summary">
                    {sel.size} staff / {idsForSelection.length} entries selected {"\u00b7"} {totalPending} pending this week
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setRejectOpen(true)} disabled={busy || idsForSelection.length === 0} data-testid="bulk-reject-btn">
                    <XCircle className="h-4 w-4 mr-1.5" />Reject selected
                  </Button>
                  <Button size="sm" onClick={doBulkApprove} disabled={busy || idsForSelection.length === 0} data-testid="bulk-approve-btn">
                    <CheckCheck className="h-4 w-4 mr-1.5" />Approve selected
                  </Button>
                </div>
              </div>
              <div className="divide-y">
                {groups.map((g) => (
                  <div key={g.user_id} className="p-4" data-testid={`week-group-${g.user_id}`}>
                    <label className="flex items-start gap-3 cursor-pointer select-none">
                      <Checkbox
                        checked={sel.has(g.user_id)}
                        disabled={g.pending_count === 0}
                        onCheckedChange={(v) => toggleOne(g.user_id, !!v)}
                        data-testid={`pick-staff-${g.user_id}`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                          <span className="font-medium text-sm truncate" data-testid={`staff-name-${g.user_id}`}>{g.user?.full_name || `User #${g.user_id}`}</span>
                          <span className="text-xs text-muted-foreground">{g.user?.username}</span>
                          <span className="text-xs tabular ml-auto">
                            <b>{g.pending_count}</b> pending / <b>{g.hours_total}</b>h total
                          </span>
                        </div>
                        <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-xs">
                          {g.entries.map((e) => (
                            <li key={e.id} className="flex items-center gap-2 min-w-0">
                              <StatusBadge status={e.status} />
                              <span className="tabular whitespace-nowrap">{fmtDate(e.work_date)}</span>
                              <span className="text-muted-foreground truncate">{e.activity} {"\u00b7"} {e.hours}h</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </label>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {rows.length === 0 ? <EmptyState icon={Timer} title="No entries" text="Add your daily hours against production, design or site activities." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Date</TableHead><TableHead>User</TableHead><TableHead>Activity</TableHead>
              <TableHead>Order</TableHead><TableHead className="text-right">Hours</TableHead>
              <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id} data-testid={`ts-row-${t.id}`}>
                  <TableCell>{fmtDate(t.work_date)}</TableCell>
                  <TableCell>{t.user?.full_name || "\u2014"}</TableCell>
                  <TableCell><span className="text-xs font-semibold">{t.activity}</span></TableCell>
                  <TableCell className="font-mono text-xs">{t.order_id ? `#${t.order_id}` : "\u2014"}</TableCell>
                  <TableCell className="text-right tabular">{t.hours}</TableCell>
                  <TableCell><StatusBadge status={t.status} /></TableCell>
                  <TableCell className="text-right space-x-1">
                    {t.status === "DRAFT" && <Button size="sm" variant="outline" onClick={() => submit(t)} data-testid={`submit-ts-${t.id}`}>Submit</Button>}
                    {isApprover && t.status === "SUBMITTED" && <Button size="sm" onClick={() => approveOne(t)} data-testid={`approve-ts-${t.id}`}>Approve</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md" data-testid="ts-dialog">
          <DialogHeader><DialogTitle>New timesheet entry</DialogTitle></DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <Field label="Date" required><Input type="date" value={f.work_date} onChange={(e) => setF({ ...f, work_date: e.target.value })} data-testid="ts-date" required /></Field>
            <Field label="Activity">
              <Select value={f.activity} onValueChange={(v) => setF({ ...f, activity: v })}>
                <SelectTrigger data-testid="ts-activity"><SelectValue /></SelectTrigger>
                <SelectContent>{ACTIVITIES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Order (optional)">
              <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}>
                <SelectTrigger data-testid="ts-order"><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Hours" required><Input type="number" step="0.25" min="0.25" max="24" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} data-testid="ts-hours" required /></Field>
            <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="ts-desc" /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" data-testid="ts-save">Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="sm:max-w-md" data-testid="reject-dialog">
          <DialogHeader>
            <DialogTitle>Reject selected entries</DialogTitle>
            <DialogDescription>Staff get an in-app notification with your reason so they can revise and resubmit.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-700">Reason</label>
            <Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} placeholder="e.g. missing order link, hours look off\u2026" data-testid="reject-reason" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={doBulkReject} disabled={busy} data-testid="reject-confirm">Send rejection</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
