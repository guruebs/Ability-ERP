import React, { useEffect, useState } from "react";
import { FileSpreadsheet, FileText, BarChart3, TrendingUp, TrendingDown, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from "@/components/ui/table";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useFY } from "@/lib/fy";
import { PageHeader, EmptyState, Field } from "@/components/erp/common";
import { fmtINR, fmtINRShort, fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

function cell(v, t) {
  if (v === null || v === undefined || v === "") return "—";
  if (t === "money") return fmtINR(v);
  if (t === "date") return fmtDate(v);
  if (t === "number") return typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 6 }) : v;
  return String(v);
}

function Kpi({ label, value, prev, testId }) {
  const delta = prev ? ((value - prev) / Math.abs(prev)) * 100 : null;
  return (
    <div className="bg-card border rounded-lg p-4" data-testid={testId}>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular">{fmtINRShort(value)}</div>
      <div className="text-[11px] text-muted-foreground flex items-center gap-1">
        {delta === null ? "No prior-year data" : (<>
          {delta >= 0 ? <TrendingUp className="h-3 w-3 text-emerald-600" /> : <TrendingDown className="h-3 w-3 text-red-600" />}
          <span className={delta >= 0 ? "text-emerald-700" : "text-red-700"}>{delta.toFixed(1)}%</span> vs {fmtINRShort(prev)} last FY</>)}
      </div>
    </div>
  );
}

export default function FinancialReports() {
  const { fy, selected } = useFY();
  const [catalogue, setCatalogue] = useState([]);
  const [kind, setKind] = useState("sales_orders");
  const [range, setRange] = useState({ from: "", to: "" });
  const [ov, setOv] = useState(null);
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState("");
  useEffect(() => { api.get("/finance/reports").then((r) => setCatalogue(r.data)).catch(() => {}); }, []);
  useEffect(() => { setRange({ from: "", to: "" }); }, [fy]);
  useEffect(() => {
    if (!fy) return;
    setOv(null);
    api.get("/finance/reports/overview", { params: { fy } }).then((r) => setOv(r.data)).catch(() => {});
  }, [fy]);
  const params = { fy, ...(range.from ? { date_from: range.from } : {}), ...(range.to ? { date_to: range.to } : {}) };
  const load = () => {
    if (!fy) return;
    setRep(null); setErr(null);
    api.get(`/finance/reports/${kind}`, { params }).then((r) => setRep(r.data)).catch((e) => setErr(errText(e)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [fy, kind, range.from, range.to]);
  const exportAs = async (format) => {
    setBusy(format);
    try { await downloadFile(`/finance/reports/${kind}`, { ...params, format }, `${kind}_${fy}.${format}`); toast.success(`${format.toUpperCase()} downloaded`); }
    catch (e) { toast.error("Export failed"); } finally { setBusy(""); }
  };
  return (
    <div data-testid="financial-reports-page">
      <PageHeader eyebrow={`Accounts & MIS · ${selected?.label || `FY ${fy || ""}`}`} title="Financial Reports"
        subtitle="Every report follows the financial year chosen in the header. Narrow to a date range for date-wise views.">
        <Button variant="outline" onClick={() => exportAs("xlsx")} disabled={!rep || !!busy} data-testid="report-export-xlsx"><FileSpreadsheet className="h-4 w-4 mr-1.5" />{busy === "xlsx" ? "Exporting…" : "Excel"}</Button>
        <Button variant="outline" onClick={() => exportAs("pdf")} disabled={!rep || !!busy} data-testid="report-export-pdf"><FileText className="h-4 w-4 mr-1.5" />{busy === "pdf" ? "Exporting…" : "PDF"}</Button>
      </PageHeader>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-5" data-testid="fy-overview-kpis">
        {!ov ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-[92px]" />) : (<>
          <Kpi label="Orders booked" value={ov.totals.orders_booked} prev={ov.previous_totals.orders_booked} testId="ov-orders" />
          <Kpi label="Revenue (invoiced)" value={ov.totals.revenue} prev={ov.previous_totals.revenue} testId="ov-revenue" />
          <Kpi label="Purchases" value={ov.totals.purchases} prev={ov.previous_totals.purchases} testId="ov-purchases" />
          <Kpi label="Expenses" value={ov.totals.expenses} prev={ov.previous_totals.expenses} testId="ov-expenses" />
          <Kpi label="Receipts" value={ov.totals.receipts} prev={ov.previous_totals.receipts} testId="ov-receipts" />
        </>)}
      </div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <Field label="Report">
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-72" data-testid="report-kind-select"><SelectValue /></SelectTrigger>
            <SelectContent>{catalogue.map((c) => <SelectItem key={c.kind} value={c.kind} data-testid={`report-kind-${c.kind}`}>{c.title}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label="From (optional)"><Input type="date" value={range.from} min={selected?.start_date} max={selected?.end_date} onChange={(e) => setRange({ ...range, from: e.target.value })} className="w-40" data-testid="report-date-from" /></Field>
        <Field label="To (optional)"><Input type="date" value={range.to} min={selected?.start_date} max={selected?.end_date} onChange={(e) => setRange({ ...range, to: e.target.value })} className="w-40" data-testid="report-date-to" /></Field>
        {(range.from || range.to) && <Button variant="ghost" onClick={() => setRange({ from: "", to: "" })} data-testid="report-date-reset"><RotateCcw className="h-4 w-4 mr-1.5" />Full year</Button>}
      </div>
      {err ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-center justify-between" data-testid="report-error">{err}<Button size="sm" variant="outline" onClick={load}>Retry</Button></div>
      ) : !rep ? <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div> : (
        <div className="space-y-2">
          <div className="text-xs text-muted-foreground" data-testid="report-period">{rep.title} · {rep.fy_label} · {fmtDate(rep.date_from)} to {fmtDate(rep.date_to)} · {rep.rows.length} row(s)</div>
          {rep.rows.length === 0 ? <EmptyState icon={BarChart3} title="No data for this period" text="Try another financial year from the header, or widen the date range." testId="report-empty" /> : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table data-testid="report-table">
                <TableHeader><TableRow>{rep.columns.map((c) => <TableHead key={c.key} className={cn(["money", "number"].includes(c.type) && "text-right", "whitespace-nowrap")}>{c.label}</TableHead>)}</TableRow></TableHeader>
                <TableBody>{rep.rows.map((r, i) => (
                  <TableRow key={i} data-testid={`report-row-${i}`}>{rep.columns.map((c) => <TableCell key={c.key} className={cn(["money", "number"].includes(c.type) && "text-right tabular", c.key.endsWith("_no") && "font-mono text-xs", "whitespace-nowrap")}>{cell(r[c.key], c.type)}</TableCell>)}</TableRow>
                ))}</TableBody>
                {Object.keys(rep.totals || {}).length > 0 && (
                  <TableFooter><TableRow data-testid="report-totals">{rep.columns.map((c, i) => <TableCell key={c.key} className={cn("font-semibold", ["money", "number"].includes(c.type) && "text-right tabular")}>{i === 0 ? "Total" : c.key in rep.totals ? cell(rep.totals[c.key], c.type) : ""}</TableCell>)}</TableRow></TableFooter>
                )}
              </Table>
            </div>
          )}
          {rep.notes && <p className="text-[11px] text-muted-foreground" data-testid="report-notes">{rep.notes}</p>}
        </div>
      )}
    </div>
  );
}
