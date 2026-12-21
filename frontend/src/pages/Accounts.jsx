import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Landmark, FileDown, Pencil, Trash2, ClipboardCheck, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { fmtDate, fmtINR } from "@/lib/format";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { PackingListDialog } from "@/components/erp/PackingListDialog";

const RECEIPT_MODES = ["NEFT", "RTGS", "IMPS", "UPI", "CHEQUE", "DD", "CASH", "CARD", "OTHER"];
const DEFAULT_INVOICE_STAGES = [
  "PENDING",
  "UNDER_PREPARATION",
  "SUBMITTED_FOR_APPROVAL",
  "APPROVED",
  "GENERATED",
  "SENT_TO_CUSTOMER",
  "PARTIALLY_PAID",
  "FULLY_PAID",
  "CANCELLED",
];

export default function Accounts() {
  const { can } = useAuth();
  const [invoices, setInvoices] = useState(null);
  const [receipts, setReceipts] = useState([]);
  const [bills, setBills] = useState([]);
  const [ar, setAr] = useState(null);
  const [ap, setAp] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [amcMilestones, setAmcMilestones] = useState([]);
  const [invoiceStages, setInvoiceStages] = useState(DEFAULT_INVOICE_STAGES);
  const [invOpen, setInvOpen] = useState(false);
  const [rcpOpen, setRcpOpen] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const [editRcp, setEditRcp] = useState(null);
  const [selectedRcpIds, setSelectedRcpIds] = useState([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [plInvoiceId, setPlInvoiceId] = useState(null);
  const [iF, setIF] = useState({ customer_id: "", order_id: "", invoice_type: "TAX", gst_percent: 18, narration: "", items: [{ line_no: 1, description: "", quantity: 1, unit: "Nos", unit_price: 0 }] });
  const [rF, setRF] = useState({ customer_id: "", invoice_id: "", mode: "NEFT", reference: "", amount: 0 });
  const [bF, setBF] = useState({ vendor_id: "", vendor_ref_no: "", subtotal: 0, gst_percent: 18, notes: "" });
  const load = useCallback(async () => {
    const [i, r, b, a1, a2, c, o, v, wfAcc, wfCfg] = await Promise.all([
      api.get("/accounts/invoices"), api.get("/accounts/receipts"), api.get("/accounts/vendor-bills"),
      api.get("/accounts/ar-aging"), api.get("/accounts/ap-aging"),
      api.get("/customers"), api.get("/orders", { params: { page_size: 100 } }), api.get("/vendors"),
      api.get("/workflow/dashboard", { params: { dept: "ACC" } }).catch(() => ({ data: {} })),
      api.get("/workflow/config").catch(() => ({ data: null })),
    ]);
    setInvoices(i.data); setReceipts(r.data); setBills(b.data); setAr(a1.data); setAp(a2.data);
    setCustomers(c.data); setOrders(o.data.items || []); setVendors(v.data);
    setAmcMilestones(wfAcc?.data?.pending_milestones || []);
    if (Array.isArray(wfCfg?.data?.invoice_stages) && wfCfg.data.invoice_stages.length > 0) {
      setInvoiceStages(wfCfg.data.invoice_stages);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const changeInvoiceStage = async (inv, workflow_status) => {
    try {
      await api.put(`/workflow/invoices/${inv.id}/stage`, { workflow_status });
      toast.success(`Invoice ${inv.invoice_no} stage updated to ${workflow_status.replace(/_/g, " ")}`);
      load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const triggerMilestoneInvoice = async (m) => {
    try {
      const r = await api.post(`/workflow/amc/billing-schedules/${m.id}/trigger-invoice`, {});
      toast.success(`Invoice ${r.data?.invoice?.invoice_no || ""} generated for ${m.milestone_label}`);
      load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const saveInv = async (e) => {
    e.preventDefault();
    try {
      const body = { ...iF, customer_id: Number(iF.customer_id), order_id: iF.order_id ? Number(iF.order_id) : null, gst_percent: Number(iF.gst_percent), items: iF.items.map((it) => ({ ...it, quantity: Number(it.quantity), unit_price: Number(it.unit_price) })) };
      await api.post("/accounts/invoices", body); toast.success("Invoice created"); setInvOpen(false); setIF({ customer_id: "", order_id: "", invoice_type: "TAX", gst_percent: 18, narration: "", items: [{ line_no: 1, description: "", quantity: 1, unit: "Nos", unit_price: 0 }] }); load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const saveRcp = async (e) => {
    e.preventDefault();
    try { await api.post("/accounts/receipts", { ...rF, customer_id: Number(rF.customer_id), invoice_id: rF.invoice_id ? Number(rF.invoice_id) : null, amount: Number(rF.amount) }); toast.success("Receipt recorded"); setRcpOpen(false); setRF({ customer_id: "", invoice_id: "", mode: "NEFT", reference: "", amount: 0 }); load(); } catch (e2) { toast.error(errText(e2)); }
  };
  const saveEditRcp = async (e) => {
    e.preventDefault();
    if (!editRcp) return;
    try {
      const body = { mode: editRcp.mode, reference: editRcp.reference, notes: editRcp.notes, receipt_date: editRcp.receipt_date };
      await api.patch(`/accounts/receipts/${editRcp.id}`, body);
      toast.success(`Receipt ${editRcp.receipt_no} updated`);
      setEditRcp(null);
      load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const runBulkDelete = async () => {
    if (!selectedRcpIds.length) return;
    if (!bulkReason.trim()) { toast.error("Please add a reason — it goes into the audit log."); return; }
    setBulkBusy(true);
    try {
      const r = await api.post("/recycle/bulk-delete", { entity_type: "customer_receipt", ids: selectedRcpIds, reason: bulkReason.trim() });
      const { deleted = [], failed = [] } = r.data || {};
      if (deleted.length && !failed.length) toast.success(`Moved ${deleted.length} receipt(s) to the bin`);
      else if (deleted.length && failed.length) toast.warning(`${deleted.length} deleted · ${failed.length} skipped (${failed[0].message || "blocked"})`);
      else toast.error(failed[0]?.message || "No receipts could be deleted");
      setSelectedRcpIds([]);
      setBulkDeleteOpen(false);
      load();
    } catch (e2) { toast.error(errText(e2)); }
    setBulkBusy(false);
  };
  const saveBill = async (e) => {
    e.preventDefault();
    try { await api.post("/accounts/vendor-bills", { ...bF, vendor_id: Number(bF.vendor_id), subtotal: Number(bF.subtotal), gst_percent: Number(bF.gst_percent) }); toast.success("Vendor bill posted"); setBillOpen(false); setBF({ vendor_id: "", vendor_ref_no: "", subtotal: 0, gst_percent: 18, notes: "" }); load(); } catch (e2) { toast.error(errText(e2)); }
  };
  const openPdf = async (url, filename) => {
    try {
      const res = await api.get(url, { responseType: "blob" });
      const blob = new Blob([res.data], { type: "application/pdf" });
      const href = URL.createObjectURL(blob);
      window.open(href, "_blank", "noopener,noreferrer");
      // Keep the blob URL alive long enough for the new tab to load it
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) { toast.error(errText(e)); }
  };
  if (!invoices || !ar || !ap) return <Loading />;
  const ordersById = Object.fromEntries((orders || []).map((o) => [o.id, o]));
  const setItem = (idx, k, v) => setIF({ ...iF, items: iF.items.map((x, i) => i === idx ? { ...x, [k]: v } : x) });
  return (
    <div data-testid="accounts-page">
      <PageHeader eyebrow="Phase 7" title="Accounts — AR & AP" subtitle="Customer invoices, receipts, AMC periodic billing and vendor bill tracking.">
        {can("accounts.create") && <Button variant="outline" onClick={() => setBillOpen(true)} data-testid="new-bill-btn">+ Vendor bill</Button>}
        {can("accounts.create") && <Button variant="outline" onClick={() => setRcpOpen(true)} data-testid="new-receipt-btn">+ Receipt</Button>}
        {can("accounts.create") && <Button onClick={() => setInvOpen(true)} data-testid="new-invoice-btn"><Plus className="h-4 w-4 mr-1.5" />New invoice</Button>}
      </PageHeader>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold">AR outstanding</div><div className="text-2xl font-semibold tabular text-emerald-700 mt-1">{fmtINR(Object.values(ar.buckets).reduce((s, v) => s + v, 0))}</div></div>
        <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold">AR 90+ days</div><div className="text-2xl font-semibold tabular text-red-700 mt-1">{fmtINR(ar.buckets['90_plus'] || 0)}</div></div>
        <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold">AP outstanding</div><div className="text-2xl font-semibold tabular text-amber-700 mt-1">{fmtINR(Object.values(ap.buckets).reduce((s, v) => s + v, 0))}</div></div>
        <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold">AMC billing due</div><div className="text-2xl font-semibold tabular text-indigo-700 mt-1">{amcMilestones.length}</div></div>
      </div>
      <Tabs defaultValue="invoices"><TabsList><TabsTrigger value="invoices">Invoices ({invoices.length})</TabsTrigger><TabsTrigger value="amc-billing">AMC Billing ({amcMilestones.length})</TabsTrigger><TabsTrigger value="receipts">Receipts</TabsTrigger><TabsTrigger value="bills">Vendor bills</TabsTrigger><TabsTrigger value="ar-aging">AR aging</TabsTrigger><TabsTrigger value="ap-aging">AP aging</TabsTrigger></TabsList>
      <TabsContent value="invoices" className="mt-3">
        {invoices.length === 0 ? <EmptyState icon={Landmark} title="No invoices" text="Issue tax or proforma invoices for your orders." /> : (
          <div className="bg-card border rounded-lg overflow-hidden">
            <Table><TableHeader><TableRow><TableHead>Invoice #</TableHead><TableHead>Date</TableHead><TableHead>Customer / Order</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Payment / Workflow Stage</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>{invoices.map((i) => {
                const ord = i.order_id ? ordersById[i.order_id] : null;
                return (
                <TableRow key={i.id} data-testid={`inv-row-${i.id}`}>
                  <TableCell className="font-mono text-xs">{i.invoice_no}</TableCell><TableCell>{fmtDate(i.invoice_date)}</TableCell>
                  <TableCell>
                    <div>{i.customer_name}</div>
                    {i.order_id && (
                      <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                        <Link to={`/orders/${i.order_id}?tab=workflow`} className="font-mono text-primary hover:underline">{i.order_no || `#${i.order_id}`}</Link>
                        {ord && <span className={`px-1.5 rounded text-[10px] font-medium ${ord.requires_advance_payment ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{ord.requires_advance_payment ? "Advance" : "Credit"}</span>}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{i.invoice_type}</TableCell>
                  <TableCell className="text-right tabular">{fmtINR(i.grand_total)}</TableCell><TableCell className="text-right tabular">{fmtINR(i.received_amount)}</TableCell>
                  <TableCell className="text-right tabular font-semibold">{fmtINR(i.balance)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <StatusBadge status={i.status} />
                      {can("accounts.edit") ? (
                        <Select value={i.workflow_status || "PENDING"} onValueChange={(v) => changeInvoiceStage(i, v)}>
                          <SelectTrigger className="h-7 w-44 text-[11px]" data-testid={`inv-stage-${i.id}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {invoiceStages.map((s) => (
                              <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-[10px] font-mono text-muted-foreground">{(i.workflow_status || "PENDING").replace(/_/g, " ")}</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => setPlInvoiceId(i.id)} data-testid={`inv-packing-list-${i.id}`}>
                        <ClipboardCheck className="h-3.5 w-3.5 mr-1" />Packing List
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => openPdf(`/accounts/invoices/${i.id}/pdf`)} data-testid={`inv-pdf-${i.id}`}><FileDown className="h-3.5 w-3.5 mr-1" />PDF</Button>
                      <DeleteBinButton entityType="customer_invoice" entityId={i.id} label={i.invoice_no}
                        testIdPrefix={`inv-delete-${i.id}`} onDeleted={load} />
                    </div>
                  </TableCell>
                </TableRow>);
              })}</TableBody></Table>
          </div>)}
      </TabsContent>
      <TabsContent value="amc-billing" className="mt-3">
        {amcMilestones.length === 0 ? (
          <EmptyState icon={ReceiptText} title="No AMC billing milestones due" text="Periodic AMC billing milestones appear here when generated from active AMC orders." />
        ) : (
          <div className="bg-card border rounded-lg overflow-hidden">
            <Table>
              <TableHeader><TableRow><TableHead>Milestone</TableHead><TableHead>Order</TableHead><TableHead>Due Date</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {amcMilestones.map((m) => (
                  <TableRow key={m.id} data-testid={`amc-billing-row-${m.id}`}>
                    <TableCell className="font-medium">{m.milestone_label}</TableCell>
                    <TableCell>{m.order_id ? <Link to={`/orders/${m.order_id}?tab=workflow`} className="font-mono text-xs text-primary hover:underline">Order #{m.order_id}</Link> : "—"}</TableCell>
                    <TableCell>{fmtDate(m.due_date)}</TableCell>
                    <TableCell className="text-right tabular">{m.currency || "INR"} {Number(m.amount || 0).toLocaleString("en-IN")}</TableCell>
                    <TableCell><StatusBadge status={m.status} /></TableCell>
                    <TableCell className="text-right">
                      {!m.invoice_id && can("accounts.create") ? (
                        <Button size="sm" onClick={() => triggerMilestoneInvoice(m)} data-testid={`trigger-amc-inv-${m.id}`}>Trigger Invoice</Button>
                      ) : m.invoice_no ? (
                        <span className="font-mono text-xs text-emerald-700">{m.invoice_no}</span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TabsContent>
      <TabsContent value="receipts" className="mt-3">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <div className="text-xs text-muted-foreground">
            {selectedRcpIds.length > 0
              ? `${selectedRcpIds.length} selected · total ${fmtINR(receipts.filter((r) => selectedRcpIds.includes(r.id)).reduce((s, r) => s + Number(r.amount || 0), 0))}`
              : `${receipts.length} receipt(s)`}
          </div>
          <div className="flex-1" />
          {selectedRcpIds.length > 0 && can("accounts.delete") && (
            <>
              <Button variant="ghost" size="sm" onClick={() => setSelectedRcpIds([])} data-testid="rcp-bulk-clear">Clear selection</Button>
              <Button variant="destructive" size="sm" onClick={() => { setBulkReason(""); setBulkDeleteOpen(true); }} data-testid="rcp-bulk-delete-btn">
                <Trash2 className="h-4 w-4 mr-1.5" />Delete selected ({selectedRcpIds.length})
              </Button>
            </>
          )}
        </div>
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow>
            <TableHead className="w-8">
              <Checkbox
                checked={receipts.length > 0 && selectedRcpIds.length === receipts.length}
                onCheckedChange={(v) => setSelectedRcpIds(v ? receipts.map((r) => r.id) : [])}
                data-testid="rcp-select-all"
                aria-label="Select all receipts"
              />
            </TableHead>
            <TableHead>Receipt #</TableHead><TableHead>Date</TableHead><TableHead>Customer</TableHead><TableHead>Mode</TableHead><TableHead>Reference</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{receipts.length === 0 ? (
              <TableRow><TableCell colSpan={8} className="text-center text-sm text-muted-foreground py-6">No receipts yet.</TableCell></TableRow>
            ) : receipts.map((r) => (<TableRow key={r.id} data-testid={`rcp-row-${r.id}`} data-state={selectedRcpIds.includes(r.id) ? "selected" : undefined}>
              <TableCell>
                <Checkbox
                  checked={selectedRcpIds.includes(r.id)}
                  onCheckedChange={(v) => setSelectedRcpIds((p) => v ? [...p, r.id] : p.filter((x) => x !== r.id))}
                  data-testid={`rcp-select-${r.id}`}
                  aria-label={`Select receipt ${r.receipt_no}`}
                />
              </TableCell>
              <TableCell className="font-mono text-xs">{r.receipt_no}</TableCell><TableCell>{fmtDate(r.receipt_date)}</TableCell>
              <TableCell>{r.customer_name || `#${r.customer_id}`}</TableCell><TableCell className="text-xs">{r.mode}</TableCell><TableCell>{r.reference}</TableCell>
              <TableCell className="text-right tabular">{fmtINR(r.amount)}</TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-1">
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => openPdf(`/accounts/receipts/${r.id}/pdf`)} data-testid={`rcp-pdf-${r.id}`}><FileDown className="h-3.5 w-3.5 mr-1" />PDF</Button>
                  {can("accounts.edit") && (
                    <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => setEditRcp({ id: r.id, receipt_no: r.receipt_no, mode: r.mode || "NEFT", reference: r.reference || "", notes: r.notes || "", receipt_date: r.receipt_date })} data-testid={`rcp-edit-${r.id}`}>
                      <Pencil className="h-3.5 w-3.5 mr-1" />Edit
                    </Button>
                  )}
                  <DeleteBinButton entityType="customer_receipt" entityId={r.id} label={r.receipt_no}
                    testIdPrefix={`rcp-delete-${r.id}`} onDeleted={load} />
                </div>
              </TableCell>
            </TableRow>))}</TableBody></Table></div>
      </TabsContent>
      <TabsContent value="bills" className="mt-3">
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow><TableHead>Bill #</TableHead><TableHead>Vendor</TableHead><TableHead>Date</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{bills.map((b) => (<TableRow key={b.id} data-testid={`bill-row-${b.id}`}>
              <TableCell className="font-mono text-xs">{b.bill_no}</TableCell><TableCell>{b.vendor_name}</TableCell><TableCell>{fmtDate(b.bill_date)}</TableCell><TableCell>{fmtDate(b.due_date)}</TableCell>
              <TableCell className="text-right tabular">{fmtINR(b.grand_total)}</TableCell><TableCell className="text-right tabular">{fmtINR(b.paid_amount)}</TableCell>
              <TableCell className="text-right tabular font-semibold">{fmtINR(b.balance)}</TableCell><TableCell><StatusBadge status={b.status} /></TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-1">
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => openPdf(`/accounts/vendor-bills/${b.id}/pdf`)} data-testid={`bill-pdf-${b.id}`}><FileDown className="h-3.5 w-3.5 mr-1" />PDF</Button>
                  <DeleteBinButton entityType="vendor_bill" entityId={b.id} label={b.bill_no}
                    testIdPrefix={`bill-delete-${b.id}`} onDeleted={load} />
                </div>
              </TableCell>
            </TableRow>))}</TableBody></Table></div>
      </TabsContent>
      <TabsContent value="ar-aging" className="mt-3">
        <div className="grid grid-cols-5 gap-2 mb-4">{[["Current", ar.buckets.current], ["0–30d", ar.buckets['0_30']], ["31–60d", ar.buckets['31_60']], ["61–90d", ar.buckets['61_90']], ["90+d", ar.buckets['90_plus']]].map(([l, v]) => (<div key={l} className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">{l}</div><div className="text-lg font-semibold tabular">{fmtINR(v || 0)}</div></div>))}</div>
        <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Customer</TableHead><TableHead>Date</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Overdue</TableHead></TableRow></TableHeader><TableBody>{ar.details.map((d, i) => (<TableRow key={i}><TableCell className="font-mono text-xs">{d.invoice_no}</TableCell><TableCell className="flex items-center gap-1.5"><span>{d.customer_name}</span>{d.credit_hold && <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 whitespace-nowrap" title={d.credit_hold_reason || "Credit Hold"}>Credit Hold</span>}</TableCell><TableCell>{fmtDate(d.invoice_date)}</TableCell><TableCell>{fmtDate(d.due_date)}</TableCell><TableCell className="text-right tabular">{fmtINR(d.balance)}</TableCell><TableCell className={`text-right tabular ${d.days_overdue > 60 ? "text-red-700 font-semibold" : ""}`}>{d.days_overdue}d</TableCell></TableRow>))}</TableBody></Table></div>
      </TabsContent>
      <TabsContent value="ap-aging" className="mt-3">
        <div className="grid grid-cols-5 gap-2 mb-4">{[["Current", ap.buckets.current], ["0–30d", ap.buckets['0_30']], ["31–60d", ap.buckets['31_60']], ["61–90d", ap.buckets['61_90']], ["90+d", ap.buckets['90_plus']]].map(([l, v]) => (<div key={l} className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">{l}</div><div className="text-lg font-semibold tabular">{fmtINR(v || 0)}</div></div>))}</div>
        <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Bill</TableHead><TableHead>Vendor</TableHead><TableHead>Date</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Overdue</TableHead></TableRow></TableHeader><TableBody>{ap.details.map((d, i) => (<TableRow key={i}><TableCell className="font-mono text-xs">{d.bill_no}</TableCell><TableCell>{d.vendor_name}</TableCell><TableCell>{fmtDate(d.bill_date)}</TableCell><TableCell>{fmtDate(d.due_date)}</TableCell><TableCell className="text-right tabular">{fmtINR(d.balance)}</TableCell><TableCell className={`text-right tabular ${d.days_overdue > 60 ? "text-red-700 font-semibold" : ""}`}>{d.days_overdue}d</TableCell></TableRow>))}</TableBody></Table></div>
      </TabsContent></Tabs>
      <Dialog open={invOpen} onOpenChange={setInvOpen}><DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="inv-dialog"><DialogHeader><DialogTitle>New invoice</DialogTitle></DialogHeader>
        <form onSubmit={saveInv} className="grid grid-cols-2 gap-3">
          <Field label="Customer" required><Select value={String(iF.customer_id || "")} onValueChange={(v) => setIF({ ...iF, customer_id: v })}><SelectTrigger data-testid="inv-customer"><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Type"><Select value={iF.invoice_type} onValueChange={(v) => setIF({ ...iF, invoice_type: v })}><SelectTrigger data-testid="inv-type"><SelectValue /></SelectTrigger><SelectContent>{["TAX", "PROFORMA", "ADVANCE", "CREDIT_NOTE"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Order (optional)"><Select value={String(iF.order_id || "")} onValueChange={(v) => setIF({ ...iF, order_id: v })}><SelectTrigger data-testid="inv-order"><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="GST %"><Input type="number" value={iF.gst_percent} onChange={(e) => setIF({ ...iF, gst_percent: e.target.value })} data-testid="inv-gst" /></Field>
          <div className="col-span-2"><div className="text-xs font-medium mb-1">Line items</div>
            {iF.items.map((it, idx) => (<div key={idx} className="grid grid-cols-5 gap-2 mb-2">
              <Input className="col-span-2" placeholder="Description" value={it.description} onChange={(e) => setItem(idx, "description", e.target.value)} data-testid={`inv-desc-${idx}`} />
              <Input type="number" placeholder="Qty" value={it.quantity} onChange={(e) => setItem(idx, "quantity", e.target.value)} />
              <Input value={it.unit} onChange={(e) => setItem(idx, "unit", e.target.value)} />
              <Input type="number" placeholder="Unit price" value={it.unit_price} onChange={(e) => setItem(idx, "unit_price", e.target.value)} data-testid={`inv-price-${idx}`} />
            </div>))}
            <Button type="button" size="sm" variant="outline" onClick={() => setIF({ ...iF, items: [...iF.items, { line_no: iF.items.length + 1, description: "", quantity: 1, unit: "Nos", unit_price: 0 }] })}>+ Add line</Button>
          </div>
          <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setInvOpen(false)}>Cancel</Button><Button type="submit" data-testid="inv-save">Issue invoice</Button></DialogFooter>
        </form>
      </DialogContent></Dialog>
      <Dialog open={rcpOpen} onOpenChange={setRcpOpen}><DialogContent className="sm:max-w-md" data-testid="rcp-dialog"><DialogHeader><DialogTitle>Record receipt</DialogTitle></DialogHeader>
        <form onSubmit={saveRcp} className="space-y-3">
          <Field label="Customer" required><Select value={String(rF.customer_id || "")} onValueChange={(v) => setRF({ ...rF, customer_id: v })}><SelectTrigger data-testid="rcp-customer"><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Invoice (optional)"><Select value={String(rF.invoice_id || "")} onValueChange={(v) => setRF({ ...rF, invoice_id: v })}><SelectTrigger data-testid="rcp-invoice"><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent>{invoices.filter((i) => !rF.customer_id || i.customer_id === Number(rF.customer_id)).map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.invoice_no}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Mode"><Select value={rF.mode} onValueChange={(v) => setRF({ ...rF, mode: v })}><SelectTrigger data-testid="rcp-mode"><SelectValue /></SelectTrigger><SelectContent>{RECEIPT_MODES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Reference"><Input value={rF.reference} onChange={(e) => setRF({ ...rF, reference: e.target.value })} data-testid="rcp-ref" /></Field>
          <Field label="Amount" required><Input type="number" value={rF.amount} onChange={(e) => setRF({ ...rF, amount: e.target.value })} data-testid="rcp-amount" required /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setRcpOpen(false)}>Cancel</Button><Button type="submit" data-testid="rcp-save">Record</Button></DialogFooter>
        </form>
      </DialogContent></Dialog>
      <Dialog open={billOpen} onOpenChange={setBillOpen}><DialogContent className="sm:max-w-md" data-testid="bill-dialog"><DialogHeader><DialogTitle>New vendor bill</DialogTitle></DialogHeader>
        <form onSubmit={saveBill} className="space-y-3">
          <Field label="Vendor" required><Select value={String(bF.vendor_id || "")} onValueChange={(v) => setBF({ ...bF, vendor_id: v })}><SelectTrigger data-testid="bill-vendor"><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent>{vendors.map((v) => <SelectItem key={v.id} value={String(v.id)}>{v.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Vendor's invoice no"><Input value={bF.vendor_ref_no} onChange={(e) => setBF({ ...bF, vendor_ref_no: e.target.value })} data-testid="bill-ref" /></Field>
          <Field label="Subtotal (₹)" required><Input type="number" value={bF.subtotal} onChange={(e) => setBF({ ...bF, subtotal: e.target.value })} data-testid="bill-subtotal" required /></Field>
          <Field label="GST %"><Input type="number" value={bF.gst_percent} onChange={(e) => setBF({ ...bF, gst_percent: e.target.value })} data-testid="bill-gst" /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setBillOpen(false)}>Cancel</Button><Button type="submit" data-testid="bill-save">Save</Button></DialogFooter>
        </form>
      </DialogContent></Dialog>
      <Dialog open={!!editRcp} onOpenChange={(v) => !v && setEditRcp(null)}>
        <DialogContent className="sm:max-w-md" data-testid="rcp-edit-dialog">
          <DialogHeader>
            <DialogTitle>Edit receipt {editRcp?.receipt_no}</DialogTitle>
            <DialogDescription>
              Fix the mode, reference, date or notes. The amount, customer and linked invoice can only be corrected by deleting and re-recording the receipt, so invoice balances stay in sync.
            </DialogDescription>
          </DialogHeader>
          {editRcp && (
            <form onSubmit={saveEditRcp} className="space-y-3">
              <Field label="Receipt date"><Input type="date" value={editRcp.receipt_date || ""} onChange={(e) => setEditRcp({ ...editRcp, receipt_date: e.target.value })} data-testid="rcp-edit-date" /></Field>
              <Field label="Mode" required>
                <Select value={editRcp.mode} onValueChange={(v) => setEditRcp({ ...editRcp, mode: v })}>
                  <SelectTrigger data-testid="rcp-edit-mode"><SelectValue /></SelectTrigger>
                  <SelectContent>{RECEIPT_MODES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Reference"><Input value={editRcp.reference} onChange={(e) => setEditRcp({ ...editRcp, reference: e.target.value })} data-testid="rcp-edit-ref" placeholder="UTR / cheque no / UPI ref" /></Field>
              <Field label="Notes"><Textarea rows={3} value={editRcp.notes} onChange={(e) => setEditRcp({ ...editRcp, notes: e.target.value })} data-testid="rcp-edit-notes" /></Field>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditRcp(null)}>Cancel</Button>
                <Button type="submit" data-testid="rcp-edit-save">Save changes</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="sm:max-w-md" data-testid="rcp-bulk-dialog">
          <DialogHeader>
            <DialogTitle>Delete {selectedRcpIds.length} receipt(s)?</DialogTitle>
            <DialogDescription>
              Each receipt is moved to the Recycle Bin. The amount comes off the linked invoice's received amount and the invoice status is recomputed. You can restore any receipt from the Bin if needed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-48 overflow-y-auto border rounded-md p-2 bg-muted/30">
            {receipts.filter((r) => selectedRcpIds.includes(r.id)).map((r) => (
              <div key={r.id} className="flex items-center justify-between text-xs" data-testid={`rcp-bulk-preview-${r.id}`}>
                <span className="font-mono">{r.receipt_no}</span>
                <span className="text-muted-foreground">{r.customer_name}</span>
                <span className="tabular font-medium">{fmtINR(r.amount)}</span>
              </div>
            ))}
          </div>
          <Field label="Audit reason" required>
            <Textarea rows={2} value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} data-testid="rcp-bulk-reason" placeholder="e.g. Duplicate entries created during NEFT reconciliation" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBulkDeleteOpen(false)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={runBulkDelete} disabled={bulkBusy || !bulkReason.trim()} data-testid="rcp-bulk-confirm">
              {bulkBusy ? "Deleting…" : `Delete ${selectedRcpIds.length} receipt(s)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PackingListDialog
        open={Boolean(plInvoiceId)}
        onOpenChange={(v) => !v && setPlInvoiceId(null)}
        invoiceId={plInvoiceId}
        canEdit={can("accounts.edit")}
        onSaved={load}
      />
    </div>
  );
}
