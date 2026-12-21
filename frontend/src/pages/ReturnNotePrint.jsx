import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/erp/common";
import { api, errText } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";

const fmt = (n) => (n === null || n === undefined ? "" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: 3 }));

function SignBox({ title, name, testId }) {
  return (
    <div className="border border-slate-400 rounded-sm p-3 flex flex-col justify-between min-h-[120px]" data-testid={testId}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">{title}</div>
      <div className="space-y-2 text-[11px] text-slate-700">
        <div className="flex gap-2"><span className="w-12">Name</span><span className="flex-1 border-b border-slate-400 min-h-[16px]">{name || ""}</span></div>
        <div className="flex gap-2"><span className="w-12">Sign</span><span className="flex-1 border-b border-slate-400 min-h-[22px]" /></div>
        <div className="flex gap-2"><span className="w-12">Date</span><span className="flex-1 border-b border-slate-400 min-h-[16px]" /></div>
      </div>
    </div>
  );
}

/** A4 printable Material Return Note (Production -> Store) with signatures. */
export default function ReturnNotePrint() {
  const { id } = useParams();
  const [d, setD] = useState(null);
  useEffect(() => {
    api.get(`/work-orders/return-notes/${id}`).then((r) => setD(r.data))
      .catch((e) => { toast.error(errText(e)); setD(false); });
  }, [id]);
  useEffect(() => { if (d) document.title = `Return note ${d.return_no}`; }, [d]);

  if (d === null) return <Loading text="Loading return note…" />;
  if (d === false) return <div className="p-8 text-sm">Return note not found. <Link className="underline" to="/stores/work-orders">Back to Released Work Orders</Link></div>;

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white py-6 print:py-0" data-testid="return-note-print">
      <style>{"@page { size: A4 portrait; margin: 12mm; } @media print { .no-print { display: none !important; } }"}</style>
      <div className="no-print max-w-[210mm] mx-auto mb-3 flex items-center justify-between px-2">
        <Button asChild variant="outline" size="sm"><Link to={`/stores/issue/${d.order_id}/${d.line.order_item_id}`} data-testid="rn-back"><ArrowLeft className="h-4 w-4 mr-1.5" />Back to issue sheet</Link></Button>
        <div className="flex gap-2">
          {d.issue_slip_id && <Button asChild variant="outline" size="sm"><Link to={`/print/issue-slip/${d.issue_slip_id}`} data-testid="rn-open-slip"><Printer className="h-4 w-4 mr-1.5" />Original issue slip</Link></Button>}
          <Button size="sm" onClick={() => window.print()} data-testid="rn-print-btn"><Printer className="h-4 w-4 mr-1.5" />Print note</Button>
        </div>
      </div>

      <div className="max-w-[210mm] mx-auto bg-white shadow print:shadow-none p-8 print:p-0 text-slate-900 text-[12px]">
        <div className="flex items-start justify-between border-b-2 border-slate-800 pb-3">
          <div className="flex items-center gap-3">
            <img src="/ability-logo.png" alt="Ability Automation Solutions Pvt. Ltd." className="h-12 w-auto object-contain" />
            <div>
              <div className="text-base font-bold">Ability Automation Solutions Pvt. Ltd.</div>
              <div className="text-[11px] text-slate-600">Production - Material return to store</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold tracking-wide">MATERIAL RETURN NOTE</div>
            <div className="font-mono text-sm" data-testid="rn-no">{d.return_no}</div>
            <div className="text-[11px] text-slate-600">{fmtDateTime(d.returned_at)}</div>
          </div>
        </div>

        <table className="w-full mt-3 text-[11px] border border-slate-400">
          <tbody>
            <tr className="border-b border-slate-300">
              <td className="p-1.5 font-semibold w-32 bg-slate-50">Against issue slip</td>
              <td className="p-1.5 font-mono">{d.issue_slip_no || "—"}{d.issued_at ? ` · ${fmtDateTime(d.issued_at)}` : ""}</td>
              <td className="p-1.5 font-semibold w-32 bg-slate-50">Sales order</td><td className="p-1.5 font-mono">{d.order_no}</td>
            </tr>
            <tr className="border-b border-slate-300">
              <td className="p-1.5 font-semibold bg-slate-50">Customer</td><td className="p-1.5">{d.customer_name || "—"}</td>
              <td className="p-1.5 font-semibold bg-slate-50">Project</td><td className="p-1.5">{d.project_name || "—"}</td>
            </tr>
            <tr className="border-b border-slate-300">
              <td className="p-1.5 font-semibold bg-slate-50">Panel (line)</td>
              <td className="p-1.5">#{d.line.line_no} {d.line.description}{d.line.panel_type ? ` (${d.line.panel_type})` : ""} · {fmt(d.line.quantity)} {d.line.unit || ""}</td>
              <td className="p-1.5 font-semibold bg-slate-50">BOQ</td><td className="p-1.5 font-mono">{d.boq_no || "—"}</td>
            </tr>
            <tr>
              <td className="p-1.5 font-semibold bg-slate-50">Job card</td><td className="p-1.5 font-mono">{d.job_no || "—"}</td>
              <td className="p-1.5 font-semibold bg-slate-50">Reason</td><td className="p-1.5 font-semibold">{d.reason_label}</td>
            </tr>
          </tbody>
        </table>

        <table className="w-full mt-4 text-[11px] border border-slate-400 border-collapse" data-testid="rn-lines">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-400 p-1.5 w-8">#</th>
              <th className="border border-slate-400 p-1.5 text-left">Item code</th>
              <th className="border border-slate-400 p-1.5 text-left">Description</th>
              <th className="border border-slate-400 p-1.5 text-left">Make</th>
              <th className="border border-slate-400 p-1.5">Unit</th>
              <th className="border border-slate-400 p-1.5 text-right">Returned</th>
              <th className="border border-slate-400 p-1.5 text-left">Movement</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l, i) => (
              <tr key={l.id}>
                <td className="border border-slate-400 p-1.5 text-center tabular">{i + 1}</td>
                <td className="border border-slate-400 p-1.5 font-mono">{l.item_code || ""}</td>
                <td className="border border-slate-400 p-1.5">{l.description}</td>
                <td className="border border-slate-400 p-1.5">{l.make || ""}</td>
                <td className="border border-slate-400 p-1.5 text-center">{l.unit}</td>
                <td className="border border-slate-400 p-1.5 text-right tabular font-semibold">{fmt(l.qty)}</td>
                <td className="border border-slate-400 p-1.5 font-mono text-[10px]">{l.movement_no || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {d.remarks && (
          <div className="mt-3 text-[11px]"><span className="font-semibold">Remarks:</span> {d.remarks}</div>
        )}

        <div className="grid grid-cols-2 gap-4 mt-10 break-inside-avoid">
          <SignBox title="Returned by - Production" name={d.returned_by_name} testId="rn-sign-production" />
          <SignBox title="Received by - Store keeper" name={d.issued_by_name} testId="rn-sign-store" />
        </div>
        <div className="mt-6 text-[10px] text-slate-500 flex justify-between">
          <span>System-generated from Ability ERP. Store stock was credited and the BOQ issued quantity was reduced by the same amount when this note was posted.</span>
          <span>{d.lines.length} line(s)</span>
        </div>
      </div>
    </div>
  );
}
