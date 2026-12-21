import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, Landmark, Plus, RefreshCw, ShieldAlert, Upload, XCircle } from "lucide-react";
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
import { EmptyState, Field, Loading, PageHeader, StatusBadge } from "@/components/erp/common";

const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function VendorPayments() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState("eligible");
  const [eligible, setEligible] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [proposalOpen, setProposalOpen] = useState(false);

  const [allocMap, setAllocMap] = useState({});
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [utrNo, setUtrNo] = useState("");
  const [paymentMode, setPaymentMode] = useState("NEFT/RTGS");
  const [remarks, setRemarks] = useState("");
  const [proof, setProof] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [eRes, pRes] = await Promise.all([
        api.get("/vendor-admin/payments/eligible-invoices"),
        api.get("/vendor-admin/payments"),
      ]);
      setEligible(eRes.data || []);
      setProposals(pRes.data || []);
    } catch (e) {
      toast.error(errText(e));
      setEligible([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const payableRows = (eligible || []).filter((r) => ["APPROVED", "PARTIALLY_PAID"].includes(r.payment_status) && r.outstanding_amount > 0);
  const pendingApprovalCount = proposals.filter((p) => p.status === "PENDING_APPROVAL").length;

  const toggleSelect = (row, checked) => {
    if (checked) {
      // Enforce same vendor per proposal in UI helper
      if (selectedIds.length > 0) {
        const first = (eligible || []).find((x) => x.id === selectedIds[0]);
        if (first && Number(first.vendor_id) !== Number(row.vendor_id)) {
          toast.error("Please select invoices from the same vendor for a single payment proposal");
          return;
        }
      }
      setSelectedIds((prev) => [...prev, row.id]);
    } else {
      setSelectedIds((prev) => prev.filter((id) => id !== row.id));
    }
  };

  const openProposalModal = () => {
    const chosen = payableRows.filter((r) => selectedIds.includes(r.id));
    if (!chosen.length) {
      toast.error("Select at least one approved invoice first");
      return;
    }
    const initMap = {};
    for (const r of chosen) {
      const avail = Math.max(0, Math.round((r.outstanding_amount - (r.pending_proposal_amount || 0)) * 100) / 100);
      initMap[r.id] = {
        paid_amount: String(avail),
        tds_deducted: String(r.tds_amount || 0),
        other_deductions: "0",
      };
    }
    setAllocMap(initMap);
    setUtrNo("");
    setRemarks("");
    setProof(null);
    setProposalOpen(true);
  };

  const uploadProof = async (file) => {
    if (!file) return;
    setUploading(true);
    const fd = new FormData();
    fd.append("file", file);
    try {
      const r = await api.post("/vendor-admin/payments/upload-proof", fd);
      setProof(r.data);
      toast.success(`Uploaded ${r.data.original_filename}`);
    } catch (e) { toast.error(errText(e)); }
    setUploading(false);
  };

  const submitProposal = async (e) => {
    e.preventDefault();
    setBusy(true);
    const allocations = selectedIds.map((id) => ({
      invoice_id: id,
      paid_amount: Number(allocMap[id]?.paid_amount || 0),
      tds_deducted: Number(allocMap[id]?.tds_deducted || 0),
      other_deductions: Number(allocMap[id]?.other_deductions || 0),
    }));
    try {
      const r = await api.post("/vendor-admin/payments", {
        payment_date: paymentDate,
        utr_no: utrNo,
        payment_mode: paymentMode,
        remarks,
        proof_rel_path: proof?.rel_path || null,
        proof_filename: proof?.original_filename || null,
        proof_mime_type: proof?.mime_type || null,
        allocations,
      });
      toast.success(`Payment proposal ${r.data.payment_no} created — awaiting separate final approval`);
      setProposalOpen(false);
      setSelectedIds([]);
      setTab("proposals");
      load();
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };

  const decideProposal = async (p, approve) => {
    setBusy(true);
    try {
      await api.post(`/vendor-admin/payments/${p.id}/${approve ? "approve" : "reject"}`, {
        remarks: approve ? "Final payment release approved" : "Payment proposal rejected by authoriser",
      });
      toast.success(approve ? `Payment ${p.payment_no} approved & released` : `Payment ${p.payment_no} rejected`);
      load();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Accounts & Finance · Payment Release" title="Vendor Payment Release Management" subtitle="Prepare payment proposals for approved invoices. Final release requires separate authorised approval.">
        <Button variant="outline" onClick={load} data-testid="vpay-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("vendor_payments.create") && (
          <Button onClick={openProposalModal} disabled={selectedIds.length === 0} data-testid="vpay-create-proposal">
            <Plus className="h-4 w-4 mr-1.5" />Create Payment Proposal ({selectedIds.length})
          </Button>
        )}
      </PageHeader>

      <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-sky-700 shrink-0" />
        <span>
          <strong>Payment Control Policy:</strong> Invoice approval only marks invoices eligible for payment and never auto-triggers bank transfers. Separation of duties prevents users from approving their own payment requests.
        </span>
      </div>

      <div className="flex gap-2">
        <Button variant={tab === "eligible" ? "default" : "outline"} size="sm" onClick={() => setTab("eligible")} data-testid="vpay-tab-eligible">
          Payable Invoices ({(eligible || []).length})
        </Button>
        <Button variant={tab === "proposals" ? "default" : "outline"} size="sm" onClick={() => setTab("proposals")} data-testid="vpay-tab-proposals">
          Payment Proposals & Releases {pendingApprovalCount > 0 && <span className="ml-1.5 rounded bg-amber-500 text-white px-1.5 py-0.5 text-[10px]">{pendingApprovalCount}</span>}
        </Button>
      </div>

      {/* Tab 1: Eligible / Approved Invoices */}
      {tab === "eligible" && (
        eligible === null ? <Loading /> : eligible.length === 0 ? (
          <EmptyState icon={Landmark} title="No approved vendor invoices yet" text="Once invoices complete Purchase, Project, Accounts, and Final Approval, they appear here as payable." />
        ) : (
          <div className="border rounded-lg bg-white overflow-x-auto" data-testid="vpay-eligible-table">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-9"></TableHead>
                  <TableHead>Vendor Code</TableHead><TableHead>Vendor Name</TableHead><TableHead>Invoice #</TableHead>
                  <TableHead>PO #</TableHead><TableHead className="text-right">Invoice Amt</TableHead>
                  <TableHead className="text-right">Approved Amt</TableHead><TableHead className="text-right">TDS</TableHead>
                  <TableHead className="text-right">Previous Paid</TableHead><TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Due Date</TableHead><TableHead>Payment Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {eligible.map((r) => {
                  const selectable = ["APPROVED", "PARTIALLY_PAID"].includes(r.payment_status) && r.outstanding_amount > 0;
                  return (
                    <TableRow key={r.id} data-testid={`vpay-inv-row-${r.id}`}>
                      <TableCell>
                        <Checkbox
                          disabled={!selectable}
                          checked={selectedIds.includes(r.id)}
                          onCheckedChange={(c) => toggleSelect(r, !!c)}
                          data-testid={`vpay-select-${r.id}`}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.vendor_code}</TableCell>
                      <TableCell className="text-xs font-medium">{r.vendor_name}</TableCell>
                      <TableCell className="text-xs font-medium">{r.invoice_number}<div className="font-mono text-[10px] text-slate-500">{r.erp_invoice_ref}</div></TableCell>
                      <TableCell className="font-mono text-xs">{r.po_number}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(r.invoice_amount)}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(r.approved_amount)}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(r.tds_amount)}</TableCell>
                      <TableCell className="text-right font-mono text-xs text-emerald-700">{inr(r.previous_payments)}</TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold text-amber-800">{inr(r.outstanding_amount)}</TableCell>
                      <TableCell className="text-xs">{r.due_date || "—"}</TableCell>
                      <TableCell><StatusBadge status={r.payment_status} /></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )
      )}

      {/* Tab 2: Payment Proposals */}
      {tab === "proposals" && (
        <div className="border rounded-lg bg-white overflow-x-auto" data-testid="vpay-proposals-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Proposal #</TableHead><TableHead>Vendor</TableHead><TableHead>Invoices</TableHead>
                <TableHead>Date / Mode</TableHead><TableHead>UTR / Bank Ref</TableHead>
                <TableHead className="text-right">Payable Amount</TableHead><TableHead>Prepared By</TableHead>
                <TableHead>Status</TableHead><TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {proposals.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-slate-500">No payment proposals created yet.</TableCell></TableRow>
              ) : proposals.map((p) => {
                const isOwnRequest = Number(p.requested_by) === Number(user?.id);
                return (
                  <TableRow key={p.id} data-testid={`vpay-prop-row-${p.id}`}>
                    <TableCell className="font-mono text-xs font-semibold">{p.payment_no}</TableCell>
                    <TableCell className="text-xs font-medium">{p.vendor_name}<div className="font-mono text-slate-500">{p.vendor_code}</div></TableCell>
                    <TableCell className="text-xs">{(p.allocations || []).map((a) => a.invoice_number).join(", ")}</TableCell>
                    <TableCell className="text-xs">{p.payment_date}<div className="text-slate-500">{p.payment_mode}</div></TableCell>
                    <TableCell className="font-mono text-xs">{p.utr_no}</TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold">{inr(p.total_paid_amount)}</TableCell>
                    <TableCell className="text-xs">{p.requested_by_name}</TableCell>
                    <TableCell><StatusBadge status={p.status} /></TableCell>
                    <TableCell className="whitespace-nowrap space-x-1">
                      {p.proof_rel_path && (
                        <Button variant="ghost" size="sm" onClick={() => downloadFile(`/vendor-admin/payments/${p.id}/proof/download`, undefined, p.proof_filename || "proof.pdf")}>
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {p.status === "PENDING_APPROVAL" && can("vendor_payments.approve") && (
                        <>
                          <Button
                            size="sm"
                            disabled={busy || isOwnRequest}
                            title={isOwnRequest ? "Separation of duties: cannot approve your own payment request" : "Approve & Release Payment"}
                            onClick={() => decideProposal(p, true)}
                            data-testid={`vpay-approve-${p.id}`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />{isOwnRequest ? "Maker Cannot Approve" : "Approve Release"}
                          </Button>
                          {can("vendor_payments.reject") && (
                            <Button size="sm" variant="destructive" disabled={busy} onClick={() => decideProposal(p, false)} data-testid={`vpay-reject-${p.id}`}>
                              <XCircle className="h-3.5 w-3.5 mr-1" />Reject
                            </Button>
                          )}
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create Payment Proposal Modal */}
      <Dialog open={proposalOpen} onOpenChange={setProposalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="vpay-proposal-dialog">
          <DialogHeader>
            <DialogTitle>Create Vendor Payment Proposal</DialogTitle>
            <DialogDescription>Specify payment amounts (partial or full), bank UTR reference, date, and payment advice proof.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitProposal} className="space-y-4">
            <div className="space-y-2">
              {selectedIds.map((id) => {
                const row = (eligible || []).find((x) => x.id === id);
                if (!row) return null;
                const val = allocMap[id] || { paid_amount: "0", tds_deducted: "0", other_deductions: "0" };
                return (
                  <div key={id} className="border rounded-lg p-3 bg-slate-50 grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                    <div>
                      <div className="text-xs font-semibold">{row.invoice_number}</div>
                      <div className="text-[11px] text-slate-500">Outstanding: {inr(row.outstanding_amount)}</div>
                    </div>
                    <Field label="Payment Amount (INR)" required>
                      <Input type="number" step="0.01" value={val.paid_amount} onChange={(e) => setAllocMap({ ...allocMap, [id]: { ...val, paid_amount: e.target.value } })} data-testid={`vpay-amt-${id}`} />
                    </Field>
                    <Field label="TDS Deducted">
                      <Input type="number" step="0.01" value={val.tds_deducted} onChange={(e) => setAllocMap({ ...allocMap, [id]: { ...val, tds_deducted: e.target.value } })} />
                    </Field>
                    <Field label="Other Deductions">
                      <Input type="number" step="0.01" value={val.other_deductions} onChange={(e) => setAllocMap({ ...allocMap, [id]: { ...val, other_deductions: e.target.value } })} />
                    </Field>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Payment Date" required><Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} data-testid="vpay-date" /></Field>
              <Field label="Bank Transaction / UTR Ref" required><Input value={utrNo} onChange={(e) => setUtrNo(e.target.value)} placeholder="UTR / IMPS / NEFT Ref" data-testid="vpay-utr" /></Field>
              <Field label="Payment Mode">
                <Select value={paymentMode} onValueChange={setPaymentMode}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NEFT/RTGS">NEFT / RTGS</SelectItem>
                    <SelectItem value="IMPS">IMPS</SelectItem>
                    <SelectItem value="Cheque">Cheque</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field label="Upload Payment Advice / Bank Proof (PDF, JPG, PNG)">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer rounded border bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-medium">
                  <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : proof ? "Replace Proof" : "Upload Payment Proof"}
                  <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" data-testid="vpay-upload-proof" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) uploadProof(fl); e.target.value = ""; }} />
                </label>
                {proof && <span className="text-xs text-emerald-700 font-medium">{proof.original_filename}</span>}
              </div>
            </Field>

            <Field label="Remarks"><Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="vpay-remarks" /></Field>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setProposalOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || uploading} data-testid="vpay-submit-proposal">{busy ? "Submitting…" : "Submit Proposal for Approval"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
