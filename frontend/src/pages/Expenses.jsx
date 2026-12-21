import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Receipt, Check, X, Banknote, Paperclip, Briefcase, Filter, Download } from "lucide-react";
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
import { fmtDate, fmtMoney } from "@/lib/format";
import { useAuth } from "@/lib/auth";

const STATUS_BADGE = {
  DRAFT: "bg-slate-50 border-slate-200 text-slate-700",
  SUBMITTED: "bg-sky-50 border-sky-200 text-sky-800",
  APPROVED: "bg-emerald-50 border-emerald-200 text-emerald-800",
  REJECTED: "bg-red-50 border-red-200 text-red-800",
  REIMBURSED: "bg-violet-50 border-violet-200 text-violet-800",
};

function titleCase(s) {
  return (s || "").toLowerCase().split("_").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
}

export default function Expenses() {
  const [rows, setRows] = useState(null);
  const [summary, setSummary] = useState(null);
  const [statusFilter, setStatusFilter] = useState("SUBMITTED");
  const [opts, setOpts] = useState({ categories: [], statuses: [], is_approver: false, is_finance: false });
  const [openClaim, setOpenClaim] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = {};
      if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
      const [list, sum] = await Promise.all([
        api.get("/expenses", { params }),
        api.get("/expenses/summary"),
      ]);
      setRows(list.data);
      setSummary(sum.data);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [statusFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get("/expenses/options").then((r) => setOpts(r.data)).catch(() => {}); }, []);

  return (
    <div data-testid="expenses-page">
      <PageHeader eyebrow="Accounts & Finance" title="Expense claims"
        subtitle="Review, approve and reimburse employee expense claims. Scoped to your direct reports if you're a reporting manager.">
        {opts.is_finance && (
          <Button variant="outline" onClick={() => setExportOpen(true)} data-testid="exp-export-btn">
            <Download className="h-4 w-4 mr-1.5" />Export to Tally (CSV)
          </Button>
        )}
      </PageHeader>

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
          <SumCard label="Pending approval" value={summary.by_status?.SUBMITTED || 0} amount={summary.totals?.SUBMITTED || 0} tone="sky" testid="exp-sum-pending" />
          <SumCard label="Approved" value={summary.by_status?.APPROVED || 0} amount={summary.totals?.APPROVED || 0} tone="emerald" testid="exp-sum-approved" />
          <SumCard label="Reimbursed" value={summary.by_status?.REIMBURSED || 0} amount={summary.totals?.REIMBURSED || 0} tone="violet" testid="exp-sum-reimbursed" />
          <SumCard label="Rejected" value={summary.by_status?.REJECTED || 0} amount={summary.totals?.REJECTED || 0} tone="red" testid="exp-sum-rejected" />
          <SumCard label="All-time total" value={summary.count} amount={summary.total_amount} tone="slate" testid="exp-sum-total" />
        </div>
      )}

      <div className="flex items-center gap-2 mb-3">
        <Filter className="h-4 w-4 text-muted-foreground" />
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-56" data-testid="exp-status-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            {opts.statuses.map((s) => <SelectItem key={s} value={s}>{titleCase(s)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="bg-card border rounded-lg overflow-hidden">
        {rows === null ? <Loading /> : rows.length === 0 ? (
          <div className="p-10 text-center text-muted-foreground text-sm" data-testid="expenses-empty">
            No claims match this filter.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5">Claim no.</th>
              <th className="px-4 py-2.5">Employee</th>
              <th className="px-4 py-2.5">Purpose</th>
              <th className="px-4 py-2.5">Work order</th>
              <th className="px-4 py-2.5">Submitted</th>
              <th className="px-4 py-2.5 text-right">Amount</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5"></th>
            </tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-t hover:bg-muted/30" data-testid={`exp-row-${c.id}`}>
                  <td className="px-4 py-2.5 font-mono text-xs">{c.claim_no}</td>
                  <td className="px-4 py-2.5"><div className="font-medium">{c.employee_name}</div><div className="text-xs text-muted-foreground font-mono">{c.employee_code}</div></td>
                  <td className="px-4 py-2.5"><div className="text-sm">{c.title}</div><div className="text-xs text-muted-foreground">{titleCase(c.category)} • {c.item_count} line(s)</div></td>
                  <td className="px-4 py-2.5 text-xs">{c.order_no ? <span className="font-mono">{c.order_no}</span> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">{fmtDate(c.submitted_at)}</td>
                  <td className="px-4 py-2.5 text-right font-medium">{fmtMoney(c.total_amount)}</td>
                  <td className="px-4 py-2.5"><Badge variant="outline" className={STATUS_BADGE[c.status]}>{titleCase(c.status)}</Badge></td>
                  <td className="px-4 py-2.5 text-right">
                    <Button variant="ghost" size="sm" onClick={() => setOpenClaim(c)} data-testid={`exp-open-${c.id}`}>Open</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {openClaim && (
        <ReviewDialog claim={openClaim} opts={opts}
                      onClose={() => setOpenClaim(null)}
                      onChanged={() => { setOpenClaim(null); load(); }} />
      )}
      {exportOpen && <ExportDialog opts={opts} onClose={() => setExportOpen(false)} />}
    </div>
  );
}

function ExportDialog({ opts, onClose }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [status, setStatus] = useState("REIMBURSED");
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      const resp = await api.get("/expenses/export.csv", {
        params: { year, month, status }, responseType: "blob",
      });
      const blob = new Blob([resp.data], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Expenses-${year}-${String(month).padStart(2, "0")}-${status}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      window.URL.revokeObjectURL(url);
      toast.success("CSV downloaded");
      onClose();
    } catch (e) { toast.error(errText(e)); }
    finally { setDownloading(false); }
  };

  const years = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];
  const months = ["January", "February", "March", "April", "May", "June",
                  "July", "August", "September", "October", "November", "December"];

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md" data-testid="exp-export-dialog">
        <DialogHeader>
          <DialogTitle>Export expense claims</DialogTitle>
          <DialogDescription>
            One row per expense line. Opens cleanly in Excel or imports straight into Tally.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <F label="Year">
              <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
                <SelectTrigger data-testid="export-year"><SelectValue /></SelectTrigger>
                <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
              </Select>
            </F>
            <F label="Month">
              <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
                <SelectTrigger data-testid="export-month"><SelectValue /></SelectTrigger>
                <SelectContent>{months.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </F>
          </div>
          <F label="Which claims">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger data-testid="export-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="REIMBURSED">Reimbursed only (for Tally booking)</SelectItem>
                <SelectItem value="APPROVED">Approved (awaiting payment)</SelectItem>
                <SelectItem value="APPROVED,REIMBURSED">Approved + Reimbursed</SelectItem>
                <SelectItem value="SUBMITTED,APPROVED,REIMBURSED">All active</SelectItem>
              </SelectContent>
            </Select>
          </F>
          <p className="text-xs text-muted-foreground">
            Tip: for Tally, pick <b>Reimbursed only</b> and the month in which the bank transfer cleared.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={download} disabled={downloading} data-testid="export-submit">
            <Download className="h-4 w-4 mr-1.5" />{downloading ? "Downloading..." : "Download CSV"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SumCard({ label, value, amount, tone, testid }) {
  const toneCls = tone === "emerald" ? "text-emerald-600" : tone === "sky" ? "text-sky-600"
    : tone === "violet" ? "text-violet-600" : tone === "red" ? "text-red-600" : "text-foreground";
  return (
    <div className="bg-card border rounded-lg p-4" data-testid={testid}>
      <div className="text-xs text-muted-foreground uppercase tracking-wide">{label}</div>
      <div className={`text-2xl font-semibold mt-1 ${toneCls}`}>{value}</div>
      <div className="text-xs text-muted-foreground mt-0.5">{fmtMoney(amount)}</div>
    </div>
  );
}

function ReviewDialog({ claim, opts, onClose, onChanged }) {
  const [loaded, setLoaded] = useState(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [reimburseOpen, setReimburseOpen] = useState(false);
  const [reimburseRef, setReimburseRef] = useState("");
  const [reimbursePaidOn, setReimbursePaidOn] = useState(new Date().toISOString().slice(0, 10));

  useEffect(() => { api.get(`/expenses/${claim.id}`).then((r) => setLoaded(r.data)).catch((e) => toast.error(errText(e))); }, [claim.id]);

  const approve = async () => {
    if (!window.confirm(`Approve ${loaded.claim_no} for ${fmtMoney(loaded.total_amount)}?`)) return;
    try { await api.post(`/expenses/${loaded.id}/approve`, {}); toast.success("Approved"); onChanged(); }
    catch (e) { toast.error(errText(e)); }
  };
  const reject = async () => {
    if (!rejectReason.trim()) { toast.error("Please add a reason"); return; }
    try { await api.post(`/expenses/${loaded.id}/reject`, { reason: rejectReason }); toast.success("Rejected — employee can revise"); onChanged(); }
    catch (e) { toast.error(errText(e)); }
  };
  const reimburse = async () => {
    try {
      await api.post(`/expenses/${loaded.id}/reimburse`, { reference: reimburseRef || null, paid_on: reimbursePaidOn || null });
      toast.success("Marked as reimbursed");
      onChanged();
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="exp-review-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <Receipt className="h-5 w-5" />
            {claim.claim_no}
            <Badge variant="outline" className={STATUS_BADGE[loaded?.status || claim.status]}>{titleCase(loaded?.status || claim.status)}</Badge>
          </DialogTitle>
          <DialogDescription>{claim.employee_name} • {claim.employee_code}</DialogDescription>
        </DialogHeader>

        {!loaded ? <Loading /> : (
          <div className="space-y-4">
            <div className="border rounded-lg p-3 text-sm space-y-1">
              <div><b>{loaded.title}</b> • {titleCase(loaded.category)}</div>
              {loaded.order_no && <div className="text-xs text-muted-foreground"><Briefcase className="inline h-3 w-3 mr-1" />{loaded.order_no} – {loaded.project_name}</div>}
              {loaded.from_date && <div className="text-xs text-muted-foreground">Period: {fmtDate(loaded.from_date)} → {fmtDate(loaded.to_date) || "—"}</div>}
              {loaded.notes && <div className="text-xs text-muted-foreground italic">"{loaded.notes}"</div>}
              {loaded.rejection_reason && <div className="text-xs text-red-700 border-t border-red-100 pt-1 mt-1">Previously rejected: {loaded.rejection_reason}</div>}
              {loaded.reimbursement_ref && <div className="text-xs text-violet-700 border-t border-violet-100 pt-1 mt-1">Paid ref: {loaded.reimbursement_ref}</div>}
            </div>

            <div>
              <h3 className="text-sm font-semibold mb-2">Lines</h3>
              <div className="border rounded-md divide-y">
                {(loaded.items || []).map((it) => (
                  <div key={it.id} className="p-3 flex items-start justify-between gap-3" data-testid={`exp-review-item-${it.id}`}>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{it.description}</div>
                      <div className="text-xs text-muted-foreground">{fmtDate(it.expense_date)} • {titleCase(it.category)}{it.merchant ? ` • ${it.merchant}` : ""}</div>
                      {it.has_receipt && (
                        <button className="inline-flex items-center gap-1 text-xs text-sky-700 hover:underline mt-1"
                                onClick={() => downloadReceipt(loaded.id, it)}
                                data-testid={`exp-review-receipt-${it.id}`}>
                          <Paperclip className="h-3 w-3" />{it.receipt_file_name}
                        </button>
                      )}
                    </div>
                    <div className="font-semibold whitespace-nowrap">{fmtMoney(it.amount)}</div>
                  </div>
                ))}
                <div className="p-3 flex items-center justify-between bg-muted/40">
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">Total</span>
                  <span className="font-bold">{fmtMoney(loaded.total_amount)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <div className="flex-1" />
          {loaded?.status === "SUBMITTED" && opts.is_approver && (
            <>
              <Button variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => setRejectOpen(true)} data-testid="exp-review-reject">
                <X className="h-4 w-4 mr-1" />Reject
              </Button>
              <Button onClick={approve} data-testid="exp-review-approve">
                <Check className="h-4 w-4 mr-1" />Approve
              </Button>
            </>
          )}
          {loaded?.status === "APPROVED" && opts.is_finance && (
            <Button onClick={() => setReimburseOpen(true)} data-testid="exp-review-reimburse">
              <Banknote className="h-4 w-4 mr-1" />Mark reimbursed
            </Button>
          )}
        </DialogFooter>

        {rejectOpen && (
          <Dialog open onOpenChange={() => setRejectOpen(false)}>
            <DialogContent className="max-w-md" data-testid="exp-reject-dialog">
              <DialogHeader><DialogTitle>Reject claim</DialogTitle>
                <DialogDescription>Tell the employee what to fix. They can edit and resubmit.</DialogDescription></DialogHeader>
              <Textarea rows={4} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Need itemised bill for the hotel stay" data-testid="exp-reject-reason" />
              <DialogFooter>
                <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
                <Button variant="destructive" onClick={reject} data-testid="exp-reject-submit">Reject</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        {reimburseOpen && (
          <Dialog open onOpenChange={() => setReimburseOpen(false)}>
            <DialogContent className="max-w-md" data-testid="exp-reimburse-dialog">
              <DialogHeader><DialogTitle>Record reimbursement</DialogTitle>
                <DialogDescription>Mark this claim as paid to the employee.</DialogDescription></DialogHeader>
              <div className="grid gap-3">
                <F label="Paid on"><Input type="date" value={reimbursePaidOn} onChange={(e) => setReimbursePaidOn(e.target.value)} data-testid="exp-reimburse-date" /></F>
                <F label="Reference / UTR (optional)"><Input value={reimburseRef} onChange={(e) => setReimburseRef(e.target.value)} placeholder="Bank txn ref" data-testid="exp-reimburse-ref" /></F>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setReimburseOpen(false)}>Cancel</Button>
                <Button onClick={reimburse} data-testid="exp-reimburse-submit">Confirm</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}

async function downloadReceipt(claimId, item) {
  try {
    const resp = await api.get(`/expenses/${claimId}/items/${item.id}/receipt`, { responseType: "blob" });
    const blob = new Blob([resp.data], { type: item.receipt_mime || "application/octet-stream" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = item.receipt_file_name || "receipt";
    document.body.appendChild(a); a.click(); a.remove();
    window.URL.revokeObjectURL(url);
  } catch (e) { toast.error(errText(e)); }
}

function F({ label, children }) {
  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}
