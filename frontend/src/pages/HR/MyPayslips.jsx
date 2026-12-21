import React, { useEffect, useState } from "react";
import { Download, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtMoney } from "@/lib/format";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function MyPayslips() {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api.get("/hr/me/payslips")
      .then((r) => setRows(r.data || []))
      .catch((e) => { toast.error(errText(e)); setRows([]); });
  }, []);

  return (
    <div data-testid="hr-my-payslips-page">
      <PageHeader
        eyebrow="Human Resources"
        title="My payslips"
        subtitle="Every finalized salary slip for your own account. HR adds a new one each payroll cycle and you get an in-app notification the moment it is ready."
      />

      <div className="bg-card border rounded-lg">
        {rows === null ? (
          <Loading />
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground" data-testid="hr-my-payslips-empty">
            <Wallet className="h-8 w-8 mx-auto mb-2 text-muted-foreground/60" />
            No finalized payslips yet. Once HR runs and finalizes payroll for a month, your slip will appear here.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="p-3">Month</th>
                <th className="p-3">Paid days</th>
                <th className="p-3 text-right">Gross</th>
                <th className="p-3 text-right">Deductions</th>
                <th className="p-3 text-right">Net pay</th>
                <th className="p-3">Status</th>
                <th className="p-3"> </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="border-t" data-testid={`hr-my-slip-${s.id}`}>
                  <td className="p-3 font-medium">{MONTHS[(s.month || 1) - 1]} {s.year}</td>
                  <td className="p-3">{s.present_days}/{s.working_days}</td>
                  <td className="p-3 text-right font-mono">{fmtMoney(s.gross)}</td>
                  <td className="p-3 text-right font-mono">{fmtMoney(s.deductions_total)}</td>
                  <td className="p-3 text-right font-mono font-semibold">{fmtMoney(s.net_pay)}</td>
                  <td className="p-3">
                    <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                      {s.status}
                    </Badge>
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-primary hover:underline text-xs"
                      onClick={() => downloadFile(`/hr/me/payslips/${s.id}/pdf`, null, `salary_slip_${s.year}_${s.month}.pdf`).catch((e) => toast.error(errText(e, "Could not download payslip")))}
                      data-testid={`hr-my-slip-download-${s.id}`}
                    >
                      <Download className="h-3.5 w-3.5" />Download PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default MyPayslips;
