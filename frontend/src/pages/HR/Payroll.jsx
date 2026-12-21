import React, { useEffect, useState, useCallback } from "react";
import { Loader2, Download, Play, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtMoney } from "@/lib/format";
import { useAuth } from "@/lib/auth";

export function Payroll() {
  const { can } = useAuth();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/hr/payroll?year=${year}&month=${month}`);
      setRows(r.data);
    } catch (e) { toast.error(errText(e)); }
  }, [year, month]);
  useEffect(() => { load(); }, [load]);

  const runPayroll = async () => {
    if (!window.confirm(`Run payroll for ${month}/${year}? This refreshes every draft slip.`)) return;
    setBusy(true);
    try {
      const r = await api.post("/hr/payroll/run", { year, month });
      toast.success(`Payroll run: ${r.data.created} created, ${r.data.updated} updated`);
      load();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const finalize = async (id) => {
    try {
      await api.post(`/hr/payroll/${id}/finalize`);
      toast.success("Slip finalized");
      load();
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <div data-testid="hr-payroll-page">
      <PageHeader eyebrow="Human Resources" title="Payroll"
        subtitle="Generate monthly salary slips, finalize them for payment, and hand out printable PDFs.">
        {can("hr.create") && <Button onClick={runPayroll} disabled={busy} data-testid="hr-payroll-run">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <Play className="h-4 w-4 mr-1.5" />}Run payroll</Button>}
      </PageHeader>

      <div className="flex items-end gap-3 mb-3">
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

      <div className="bg-card border rounded-lg">
        {rows === null ? <Loading /> : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">
            No salary slips for this month yet. Click <b>Run payroll</b> to generate them from the active employee roster.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/40"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="p-3">Employee</th><th className="p-3">Paid days</th><th className="p-3 text-right">Gross</th><th className="p-3 text-right">Deductions</th><th className="p-3 text-right">Net pay</th><th className="p-3">Status</th><th className="p-3"> </th></tr></thead>
            <tbody>{rows.map((s) => (
              <tr key={s.id} className="border-t" data-testid={`hr-slip-row-${s.id}`}>
                <td className="p-3"><div className="font-medium">{s.employee_name}</div><div className="text-[11px] text-muted-foreground font-mono">{s.employee_code}</div></td>
                <td className="p-3">{s.present_days}/{s.working_days}</td>
                <td className="p-3 text-right font-mono">{fmtMoney(s.gross)}</td>
                <td className="p-3 text-right font-mono">{fmtMoney(s.deductions_total)}</td>
                <td className="p-3 text-right font-mono font-semibold">{fmtMoney(s.net_pay)}</td>
                <td className="p-3"><Badge variant="outline" className={s.status === "FINALIZED" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-amber-50 text-amber-700 border-amber-200"}>{s.status}</Badge></td>
                <td className="p-3 text-right">
                  <div className="flex gap-2 justify-end">
                    <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline text-xs" data-testid={`hr-payroll-pdf-${s.id}`} onClick={() => downloadFile(`/hr/payroll/${s.id}/pdf`, null, `salary_slip_${s.id}.pdf`).catch((e) => toast.error(errText(e, "Could not download payslip")))}><Download className="h-3.5 w-3.5" />PDF</button>
                    {s.status === "DRAFT" && can("hr.approve") && <Button size="sm" variant="outline" onClick={() => finalize(s.id)} data-testid={`hr-slip-finalize-${s.id}`}><CheckCircle2 className="h-3.5 w-3.5 mr-1" />Finalize</Button>}
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
