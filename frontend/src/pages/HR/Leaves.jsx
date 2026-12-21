import React, { useEffect, useState, useCallback } from "react";
import { Plus, Loader2, CheckCircle2, XCircle, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";
import { useAuth } from "@/lib/auth";

const STATUS_STYLE = {
  SUBMITTED: { label: "Pending", cls: "bg-amber-50 text-amber-700 border-amber-200", icon: Clock },
  APPROVED: { label: "Approved", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
  REJECTED: { label: "Rejected", cls: "bg-red-50 text-red-700 border-red-200", icon: XCircle },
  CANCELLED: { label: "Cancelled", cls: "bg-slate-100 text-slate-700 border-slate-200", icon: XCircle },
};

export function Leaves() {
  const { can, user } = useAuth();
  const isApprover = ["HR", "ITA"].includes(user?.department?.code);
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(false);
  const [balances, setBalances] = useState([]);
  const [selectedEmp, setSelectedEmp] = useState("");
  const [employees, setEmployees] = useState([]);

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/hr/leaves${filter ? `?status=${filter}` : ""}`);
      setRows(r.data);
    } catch (e) { toast.error(errText(e)); }
  }, [filter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get("/hr/employees?active=true").then((r) => setEmployees(r.data || [])).catch(() => {}); }, []);

  useEffect(() => {
    if (!selectedEmp) { setBalances([]); return; }
    api.get(`/hr/employees/${selectedEmp}/leave-balance`).then((r) => setBalances(r.data || [])).catch(() => {});
  }, [selectedEmp]);

  const decide = async (id, action) => {
    const remarks = prompt(`Remarks for ${action.toLowerCase()} (optional):`) || "";
    try {
      await api.post(`/hr/leaves/${id}/decision`, { action, remarks });
      toast.success(`Leave ${action.toLowerCase()}d`);
      load();
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <div data-testid="hr-leaves-page">
      <PageHeader eyebrow="Human Resources" title="Leave"
        subtitle="Staff apply from My Leave (or HR applies for them here). Only HR approves or rejects; balances and attendance update on approval.">
        {can("hr.create") && <Button onClick={() => setOpen(true)} data-testid="hr-leave-apply"><Plus className="h-4 w-4 mr-1.5" />Apply leave</Button>}
      </PageHeader>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
        <div className="lg:col-span-2 bg-card border rounded-lg">
          <div className="flex items-center justify-between p-3 border-b">
            <div className="font-semibold text-sm">All applications</div>
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-40 h-8"><SelectValue placeholder="All statuses" /></SelectTrigger>
              <SelectContent>
                <SelectItem value=" ">All</SelectItem>
                {["SUBMITTED","APPROVED","REJECTED","CANCELLED"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? (
            <div className="p-10 text-center text-muted-foreground text-sm">No leave applications yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/40"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="p-3">Employee</th><th className="p-3">Type</th><th className="p-3">From</th><th className="p-3">To</th><th className="p-3">Days</th><th className="p-3">Status</th><th className="p-3"> </th></tr></thead>
              <tbody>{rows.map((la) => {
                const s = STATUS_STYLE[la.status] || STATUS_STYLE.SUBMITTED;
                const Ic = s.icon;
                return (
                  <tr key={la.id} className="border-t" data-testid={`hr-leave-row-${la.id}`}>
                    <td className="p-3"><div className="font-medium">{la.employee_name}</div><div className="text-[11px] text-muted-foreground font-mono">{la.employee_code}</div></td>
                    <td className="p-3">{la.leave_type_code}</td>
                    <td className="p-3">{fmtDate(la.from_date)}</td>
                    <td className="p-3">{fmtDate(la.to_date)}</td>
                    <td className="p-3 font-medium">{la.days}</td>
                    <td className="p-3"><Badge variant="outline" className={s.cls}><Ic className="h-3 w-3 mr-1" />{s.label}</Badge></td>
                    <td className="p-3 text-right">
                      {la.status === "SUBMITTED" && can("hr.approve") && isApprover && la.employee_user_id !== user?.id && (
                        <div className="flex gap-1 justify-end">
                          <Button size="sm" variant="outline" onClick={() => decide(la.id, "APPROVE")} data-testid={`hr-leave-approve-${la.id}`}>Approve</Button>
                          <Button size="sm" variant="outline" className="text-red-700" onClick={() => decide(la.id, "REJECT")} data-testid={`hr-leave-reject-${la.id}`}>Reject</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          )}
        </div>

        <div className="bg-card border rounded-lg p-3">
          <div className="font-semibold text-sm mb-2">Leave balance</div>
          <Select value={selectedEmp ? String(selectedEmp) : ""} onValueChange={(v) => setSelectedEmp(v)}>
            <SelectTrigger className="mb-3"><SelectValue placeholder="Choose an employee" /></SelectTrigger>
            <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={String(e.id)}>{e.full_name} ({e.employee_id})</SelectItem>)}</SelectContent>
          </Select>
          {!selectedEmp ? <div className="text-xs text-muted-foreground">Pick an employee to see balances.</div> : balances.length === 0 ? (
            <div className="text-xs text-muted-foreground">No balances yet.</div>
          ) : (
            <div className="space-y-2">
              {balances.map((b) => (
                <div key={b.leave_type_id} className="border rounded p-2 text-sm">
                  <div className="flex items-center justify-between"><div className="font-medium">{b.name}</div><div className="font-mono">{b.available} / {b.opening}</div></div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">Used {b.used}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {open && <ApplyLeaveDialog employees={employees} onClose={() => { setOpen(false); load(); }} />}
    </div>
  );
}

function ApplyLeaveDialog({ employees, onClose }) {
  const [v, setV] = useState({ employee_id: "", leave_type_id: "", from_date: "", to_date: "", reason: "" });
  const [types, setTypes] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get("/hr/leave-types").then((r) => setTypes(r.data || [])); }, []);
  const save = async () => {
    if (!v.employee_id || !v.leave_type_id || !v.from_date || !v.to_date) {
      toast.error("Pick employee, leave type and date range"); return;
    }
    setBusy(true);
    try {
      await api.post("/hr/leaves", { ...v, employee_id: Number(v.employee_id), leave_type_id: Number(v.leave_type_id) });
      toast.success("Leave application submitted");
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="hr-leave-dialog">
        <DialogHeader><DialogTitle>Apply for leave</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
          <div className="sm:col-span-2"><Label className="text-xs">Employee</Label>
            <Select value={v.employee_id ? String(v.employee_id) : ""} onValueChange={(x) => setV({ ...v, employee_id: x })}>
              <SelectTrigger><SelectValue placeholder="Choose employee" /></SelectTrigger>
              <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={String(e.id)}>{e.full_name} ({e.employee_id})</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label className="text-xs">Leave type</Label>
            <Select value={v.leave_type_id ? String(v.leave_type_id) : ""} onValueChange={(x) => setV({ ...v, leave_type_id: x })}>
              <SelectTrigger><SelectValue placeholder="CL/SL/EL/PL" /></SelectTrigger>
              <SelectContent>{types.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.name} ({t.code})</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label className="text-xs">From</Label><Input type="date" value={v.from_date} onChange={(e) => setV({ ...v, from_date: e.target.value })} /></div>
          <div><Label className="text-xs">To</Label><Input type="date" value={v.to_date} onChange={(e) => setV({ ...v, to_date: e.target.value })} /></div>
          <div className="sm:col-span-2"><Label className="text-xs">Reason</Label><Textarea rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="hr-leave-save">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
