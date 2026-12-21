import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Eye, FileText, RefreshCw, Search, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { EmptyState, Field, KV, Loading, PageHeader, StatusBadge } from "@/components/erp/common";
import SupportingDocPreviewDialog from "@/components/erp/SupportingDocPreviewDialog";

const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const INV_STATUSES = [
  "ALL", "SUBMITTED", "UNDER_PURCHASE_REVIEW", "UNDER_PROJECT_REVIEW", "UNDER_ACCOUNTS_REVIEW",
  "CLARIFICATION_REQUIRED", "APPROVED", "PAYMENT_PENDING", "PARTIALLY_PAID", "PAID", "REJECTED",
];

export default function VendorInvoices() {
  const { can, user } = useAuth();
  const [rows, setRows] = useState(null);
  const [status, setStatus] = useState("ALL");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState(null);
  const [remarks, setRemarks] = useState("");
  const [needProject, setNeedProject] = useState(true);
  const [approvedAmt, setApprovedAmt] = useState("");
  const [tdsAmt, setTdsAmt] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewDoc, setPreviewDoc] = useState(null);

  const dept = String(user?.department?.code || "").toUpperCase();
  const isAdmin = dept === "ITA" || dept === "MGT" || ["System Administrator", "Managing Director"].includes(user?.role?.name);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/vendor-admin/invoices", {
        params: {
          status: status !== "ALL" ? status : undefined,
          department: deptFilter !== "ALL" ? deptFilter : undefined,
          q: q || undefined,
        },
      });
      setRows(r.data || []);
    } catch (e) {
      toast.error(errText(e));
      setRows([]);
    }
  }, [status, deptFilter, q]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (inv) => {
    try {
      const r = await api.get(`/vendor-admin/invoices/${inv.id}`);
      const d = r.data;
      setSelected(d);
      setRemarks("");
      setNeedProject(Boolean(d.project_verification_required));
      setApprovedAmt(String(d.approved_amount ?? d.total_amount ?? ""));
      setTdsAmt(String(d.tds_amount ?? "0"));
      setDueDate(d.due_date || "");
    } catch (e) { toast.error(errText(e)); }
  };

  const runStageAction = async (endpoint, body, msg) => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await api.post(`/vendor-admin/invoices/${selected.id}/${endpoint}`, body);
      setSelected(r.data);
      toast.success(msg);
      load();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const canPurchaseVerify = selected && ["SUBMITTED", "UNDER_PURCHASE_REVIEW"].includes(selected.status) && (isAdmin || dept === "PUR");
  const canProjectVerify = selected && selected.status === "UNDER_PROJECT_REVIEW" && (isAdmin || dept === "PRJ");
  const canAccountsVerify = selected && selected.status === "UNDER_ACCOUNTS_REVIEW" && !selected.accounts_verified && (isAdmin || dept === "ACC");
  const canFinalApprove = selected && selected.status === "UNDER_ACCOUNTS_REVIEW" && selected.accounts_verified && can("vendor_invoices.approve");
  const canClarify = selected && ["SUBMITTED", "UNDER_PURCHASE_REVIEW", "UNDER_PROJECT_REVIEW", "UNDER_ACCOUNTS_REVIEW"].includes(selected.status);
  const canReject = selected && !["PAID", "REJECTED"].includes(selected.status) && can("vendor_invoices.reject");

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Accounts & Purchase · Verification" title="Vendor Invoices & Approval Workflow" subtitle="Verify vendor bills against Purchase Orders, project milestones, and tax deductions before payment eligibility.">
        <Button variant="outline" onClick={load} data-testid="vi-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>

      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search ERP Ref, Invoice #, PO #, Vendor, Project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="vi-search" />
        </div>
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger className="md:w-48" data-testid="vi-dept-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Departments</SelectItem>
            <SelectItem value="PUR">Purchase Queue</SelectItem>
            <SelectItem value="PRJ">Project Queue</SelectItem>
            <SelectItem value="ACC">Accounts Queue</SelectItem>
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="md:w-56" data-testid="vi-status-filter"><SelectValue /></SelectTrigger>
          <SelectContent>{INV_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      {rows === null ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={FileText} title="No vendor invoices found" text="Invoices submitted by approved vendors through the Vendor Login Portal appear here." />
      ) : (
        <div className="border rounded-lg bg-white overflow-x-auto" data-testid="vi-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ERP Ref</TableHead><TableHead>Vendor</TableHead><TableHead>Invoice #</TableHead>
                <TableHead>Date</TableHead><TableHead>PO #</TableHead><TableHead>Project</TableHead>
                <TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead>
                <TableHead>Status</TableHead><TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((inv) => (
                <TableRow key={inv.id} data-testid={`vi-row-${inv.id}`}>
                  <TableCell className="font-mono text-xs font-semibold">{inv.erp_invoice_ref}</TableCell>
                  <TableCell className="text-xs font-medium">{inv.vendor_name}<div className="font-mono text-slate-500">{inv.vendor_code}</div></TableCell>
                  <TableCell className="text-xs font-medium">{inv.invoice_number}</TableCell>
                  <TableCell className="text-xs">{inv.invoice_date}</TableCell>
                  <TableCell className="font-mono text-xs">{inv.po_number || "N/A"}</TableCell>
                  <TableCell className="text-xs">{inv.project_name || "—"}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{inr(inv.total_amount)}</TableCell>
                  <TableCell className="text-right font-mono text-xs text-emerald-700">{inr(inv.paid_amount)}</TableCell>
                  <TableCell><StatusBadge status={inv.status} /></TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Button variant="outline" size="sm" onClick={() => openDetail(inv)} data-testid={`vi-open-${inv.id}`}>
                      <Eye className="h-3.5 w-3.5 mr-1" />Review
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="vi-detail-dialog">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{selected.erp_invoice_ref}</span>
                  <StatusBadge status={selected.status} />
                  {selected.accounts_verified && selected.status === "UNDER_ACCOUNTS_REVIEW" && (
                    <span className="text-xs bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded font-semibold">Accounts Verified · Final Approval Pending</span>
                  )}
                </DialogTitle>
                <DialogDescription>{selected.vendor_name} ({selected.vendor_code}) · Invoice #{selected.invoice_number} dated {selected.invoice_date}</DialogDescription>
              </DialogHeader>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border rounded-lg p-3 bg-slate-50">
                <KV label="PO Number" value={selected.po_number || "N/A"} mono />
                <KV label="PO Status / Value" value={selected.po_details ? `${selected.po_details.status} · ${inr(selected.po_details.grand_total)}` : "—"} mono />
                <KV label="Project" value={`${selected.project_name || "—"} ${selected.project_location ? `(${selected.project_location})` : ""}`} />
                <KV label="Invoice Type" value={selected.invoice_type} />
                <KV label="Basic Amount" value={inr(selected.basic_amount)} mono />
                <KV label="GST (CGST+SGST+IGST)" value={inr((selected.cgst_amount || 0) + (selected.sgst_amount || 0) + (selected.igst_amount || 0))} mono />
                <KV label="TDS / Other" value={`-${inr(selected.tds_amount)} / +${inr(selected.other_charges)}`} mono />
                <KV label="Total Claimed / Approved" value={`${inr(selected.total_amount)} / ${inr(selected.approved_amount)}`} mono />
              </div>

              {/* Attachments */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Invoice PDF & Supporting Documents</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(selected.documents || []).map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 border rounded px-3 py-2 text-xs bg-white">
                      <span className="truncate mr-2"><strong>{d.doc_role}</strong> · {d.original_filename}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setPreviewDoc({
                              ...d,
                              fileUrl: `/vendor-admin/invoices/${selected.id}/documents/${d.id}/download`,
                              previewUrl: null,
                              downloadUrl: `/vendor-admin/invoices/${selected.id}/documents/${d.id}/download`,
                            })
                          }
                          data-testid={`vi-doc-view-${d.id}`}
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" />View
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => downloadFile(`/vendor-admin/invoices/${selected.id}/documents/${d.id}/download`, undefined, d.original_filename)}>
                          <Download className="h-3.5 w-3.5 mr-1" />Download
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Departmental Verification Controls */}
              {(canPurchaseVerify || canProjectVerify || canAccountsVerify || canFinalApprove || canClarify || canReject) && (
                <div className="border rounded-lg p-3 space-y-3 bg-white">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Verification & Approval Decision</div>
                  {canPurchaseVerify && (
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox checked={needProject} onCheckedChange={(c) => setNeedProject(!!c)} data-testid="vi-need-project" />
                      <span>Route to Project / Department Verification after Purchase check</span>
                    </label>
                  )}
                  {(canAccountsVerify || canFinalApprove) && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <Field label="Approved Amount (INR)"><Input type="number" step="0.01" value={approvedAmt} onChange={(e) => setApprovedAmt(e.target.value)} data-testid="vi-approved-amt" /></Field>
                      <Field label="TDS Amount (INR)"><Input type="number" step="0.01" value={tdsAmt} onChange={(e) => setTdsAmt(e.target.value)} data-testid="vi-tds-amt" /></Field>
                      <Field label="Payment Due Date"><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} data-testid="vi-due-date" /></Field>
                    </div>
                  )}
                  <Field label="Department Remarks / Reason">
                    <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="vi-remarks" placeholder="Enter PO verification notes, site check remarks, tax notes, or rejection/clarification reason…" />
                  </Field>
                </div>
              )}

              {/* User-wise Approval History */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Departmental Approval History</div>
                {(selected.history || []).map((h) => (
                  <div key={h.id} className="flex flex-wrap justify-between gap-2 text-xs border rounded px-3 py-1.5 bg-slate-50">
                    <div><strong>{h.stage}</strong> · {h.action} {h.remarks ? `— ${h.remarks}` : ""}</div>
                    <div className="text-slate-500">{h.actor_name} ({h.actor_role}) · {String(h.created_at || "").replace("T", " ").slice(0, 16)}</div>
                  </div>
                ))}
              </div>

              <DialogFooter className="flex flex-wrap justify-between gap-2 pt-2">
                <div className="flex gap-2">
                  {canClarify && (
                    <Button variant="outline" className="border-amber-300 text-amber-800" disabled={busy} onClick={() => runStageAction("clarify", { remarks }, "Returned to vendor for clarification")} data-testid="vi-clarify">
                      <AlertTriangle className="h-4 w-4 mr-1" />Return for Correction
                    </Button>
                  )}
                  {canReject && (
                    <Button variant="destructive" disabled={busy} onClick={() => runStageAction("reject", { remarks }, "Invoice rejected")} data-testid="vi-reject">
                      <XCircle className="h-4 w-4 mr-1" />Reject Invoice
                    </Button>
                  )}
                </div>

                <div className="flex gap-2">
                  {canPurchaseVerify && (
                    <Button disabled={busy} onClick={() => runStageAction("purchase-verify", { require_project_verification: needProject, remarks }, "Purchase verification recorded")} data-testid="vi-purchase-verify">
                      <CheckCircle2 className="h-4 w-4 mr-1" />Verify Purchase & Forward
                    </Button>
                  )}
                  {canProjectVerify && (
                    <Button disabled={busy} onClick={() => runStageAction("project-verify", { remarks }, "Project verification recorded")} data-testid="vi-project-verify">
                      <CheckCircle2 className="h-4 w-4 mr-1" />Verify Project & Forward
                    </Button>
                  )}
                  {canAccountsVerify && (
                    <Button disabled={busy} onClick={() => runStageAction("accounts-verify", { approved_amount: approvedAmt, tds_amount: tdsAmt, due_date: dueDate, remarks }, "Accounts tax/TDS verification completed")} data-testid="vi-accounts-verify">
                      <CheckCircle2 className="h-4 w-4 mr-1" />Verify Accounts & Tax
                    </Button>
                  )}
                  {canFinalApprove && (
                    <Button disabled={busy} onClick={() => runStageAction("final-approve", { approved_amount: approvedAmt, due_date: dueDate, remarks }, "Final approval granted — invoice eligible for payment")} data-testid="vi-final-approve">
                      <CheckCircle2 className="h-4 w-4 mr-1" />Final Authorised Approval
                    </Button>
                  )}
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <SupportingDocPreviewDialog
        doc={previewDoc}
        open={Boolean(previewDoc)}
        onOpenChange={(open) => !open && setPreviewDoc(null)}
      />
    </div>
  );
}
