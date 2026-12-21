import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShoppingCart, RefreshCw, Search, Send, Check, X, Truck, Lock, PackageCheck, Plus, Pencil, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtINR, fmtDate } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { ReceivePODialog } from "@/components/erp/ReceivePODialog";
import { PoGrnHistory } from "@/components/erp/PoGrnHistory";
import { useCanReverseGrn } from "@/lib/canReverseGrn";
import { POFormDialog } from "@/components/erp/POFormDialog";
import { downloadFile } from "@/lib/api";

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "CANCELLED"];
const DEFAULT_PO_STAGES = [
  "INDENT_RECEIVED",
  "RFQ_IN_PROGRESS",
  "QUOTATION_RECEIVED",
  "UNDER_APPROVAL",
  "PURCHASE_ORDER_RELEASED",
  "MATERIAL_UNDER_PROCUREMENT",
  "PARTIALLY_RECEIVED",
  "FULLY_RECEIVED",
  "PURCHASE_COMPLETED",
];

function ActionDlg({ open, onOpenChange, title, label, confirmLabel, onConfirm, requireRemarks, testPrefix }) {
  const [r, setR] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setR(""); }, [open]);
  const go = async () => { if (requireRemarks && !r.trim()) { toast.error("Reason required"); return; } setBusy(true); try { await onConfirm(r); onOpenChange(false); } catch (e) { toast.error(errText(e)); } setBusy(false); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid={`${testPrefix}-dialog`}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <Field label={label}><Textarea rows={3} value={r} onChange={(e) => setR(e.target.value)} data-testid={`${testPrefix}-remarks`} /></Field>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={go} disabled={busy} data-testid={`${testPrefix}-confirm`}>{busy ? "Working…" : confirmLabel}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PODetail({ id, poStages, onBack, onChanged }) {
  const [d, setD] = useState(null);
  const [action, setAction] = useState(null);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [stageBusy, setStageBusy] = useState(false);
  const canReverse = useCanReverseGrn();
  const load = useCallback(async () => { try { const r = await api.get(`/purchase-orders/${id}`); setD(r.data); } catch (e) { toast.error(errText(e)); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Loading />;
  const run = async (fn) => { try { await fn(); await load(); onChanged?.(); } catch (e) { throw e; } };
  const changeStage = async (nextStage) => {
    setStageBusy(true);
    try {
      await api.put(`/workflow/purchase-orders/${d.id}/stage`, { workflow_stage: nextStage });
      toast.success(`PO stage updated to ${nextStage.replace(/_/g, " ")}`);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setStageBusy(false);
    }
  };
  const can = d.can || {};
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} data-testid="po-back">← Back to list</Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-primary">{d.po_no}</span>
            {d.order_id && (
              <Link to={`/orders/${d.order_id}?tab=workflow`} className="text-xs font-mono text-primary hover:underline">
                Order: {d.order_no || `#${d.order_id}`} → Workflow
              </Link>
            )}
          </div>
          <div className="text-lg font-semibold">{d.title}</div>
          <div className="text-xs text-muted-foreground">{d.vendor_name} · {fmtDate(d.po_date)}</div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge status={d.status} />
          <Select value={d.workflow_stage || "PURCHASE_ORDER_RELEASED"} onValueChange={changeStage} disabled={stageBusy}>
            <SelectTrigger className="w-56 h-8 text-xs" data-testid="po-workflow-stage-select">
              <SelectValue placeholder="Procurement stage" />
            </SelectTrigger>
            <SelectContent>
              {poStages.map((st) => (
                <SelectItem key={st} value={st}>{st.replace(/_/g, " ")}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {can.edit && <Button size="sm" variant="outline" onClick={() => setEditOpen(true)} data-testid="po-edit-btn"><Pencil className="h-3 w-3 mr-1" />Edit</Button>}
          {can.pdf && <Button size="sm" variant="outline" onClick={() => downloadFile(`/purchase-orders/${d.id}/pdf`, null, `${d.po_no.replace(/\//g, "_")}.pdf`)} data-testid="po-pdf-btn"><Download className="h-3 w-3 mr-1" />Download PDF</Button>}
          {can.submit && <Button size="sm" onClick={() => setAction("submit")} data-testid="po-submit-btn"><Send className="h-3 w-3 mr-1" />Submit for approval</Button>}
          {can.approve && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction("approve")} data-testid="po-approve-btn"><Check className="h-3 w-3 mr-1" />Approve</Button>}
          {can.reject && <Button size="sm" variant="destructive" onClick={() => setAction("reject")} data-testid="po-reject-btn"><X className="h-3 w-3 mr-1" />Reject</Button>}
          {can.send && <Button size="sm" variant="outline" onClick={() => setAction("send")} data-testid="po-send-btn"><Truck className="h-3 w-3 mr-1" />Mark sent to vendor</Button>}
          {can.receive && <Button size="sm" className="bg-[hsl(188_78%_28%)] hover:bg-[hsl(188_78%_22%)]" onClick={() => setReceiveOpen(true)} data-testid="po-receive-btn"><PackageCheck className="h-3 w-3 mr-1" />Receive (GRN)</Button>}
          {can.close && <Button size="sm" variant="outline" onClick={() => setAction("close")} data-testid="po-close-btn"><Lock className="h-3 w-3 mr-1" />Close</Button>}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 border rounded-lg bg-slate-50/50 p-3">
        <KV label="Vendor" value={d.vendor?.name} testId="po-detail-vendor" />
        <KV label="Subtotal" value={fmtINR(d.subtotal)} />
        <KV label="Freight" value={fmtINR(d.freight_amount)} />
        <KV label={`GST ${d.gst_percent}%`} value={fmtINR(d.tax_amount)} />
        <KV label="Grand total" value={<span className="text-emerald-700 font-semibold">{fmtINR(d.grand_total)}</span>} testId="po-detail-grand" />
      </div>
      <div>
        <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Items</div>
        <Table>
          <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>Make/Model</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
          <TableBody>
            {d.items.map((it) => {
              const recv = Number(it.received_quantity || 0);
              const rem = Number(it.remaining_quantity ?? (Number(it.quantity) - recv));
              return (
                <TableRow key={it.id}><TableCell>{it.line_no}</TableCell><TableCell>{it.description}</TableCell>
                  <TableCell className="text-xs">{[it.make, it.model].filter(Boolean).join(" / ") || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{it.quantity} {it.unit}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className={recv > 0 ? "text-emerald-700 font-medium" : "text-muted-foreground"}>{recv}</span>
                    {rem > 0 && recv > 0 && <span className="text-[10px] text-amber-700 ml-1">({rem} left)</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmtINR(it.unit_price)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{fmtINR(it.amount)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <ActionDlg open={action === "submit"} onOpenChange={() => setAction(null)} title="Submit for approval" label="Remarks" confirmLabel="Submit" testPrefix="po-submit" onConfirm={(r) => run(() => api.post(`/purchase-orders/${d.id}/submit`, { remarks: r }).then(() => toast.success("Submitted")))} />
      <ActionDlg open={action === "approve"} onOpenChange={() => setAction(null)} title="Approve PO" label="Remarks" confirmLabel="Approve" testPrefix="po-approve" onConfirm={(r) => run(() => api.post(`/purchase-orders/${d.id}/approve`, { remarks: r }).then(() => toast.success("Approved")))} />
      <ActionDlg open={action === "reject"} onOpenChange={() => setAction(null)} title="Reject PO" label="Reason" confirmLabel="Reject" testPrefix="po-reject" requireRemarks onConfirm={(r) => run(() => api.post(`/purchase-orders/${d.id}/reject`, { remarks: r }).then(() => toast.success("Rejected")))} />
      <ActionDlg open={action === "send"} onOpenChange={() => setAction(null)} title="Mark PO as sent to vendor" label="Remarks" confirmLabel="Mark sent" testPrefix="po-send" onConfirm={(r) => run(() => api.post(`/purchase-orders/${d.id}/send`, { remarks: r }).then(() => toast.success("Marked sent")))} />
      <ActionDlg open={action === "close"} onOpenChange={() => setAction(null)} title="Close PO" label="Remarks" confirmLabel="Close" testPrefix="po-close" onConfirm={(r) => run(() => api.post(`/purchase-orders/${d.id}/close`, { remarks: r }).then(() => toast.success("Closed")))} />
      <ReceivePODialog po={d} open={receiveOpen} onOpenChange={setReceiveOpen} onReceived={() => { load(); onChanged?.(); }} />
      <POFormDialog open={editOpen} onOpenChange={setEditOpen} po={d} onSaved={() => { load(); onChanged?.(); }} />

      <div className="mt-4">
        <PoGrnHistory poId={d.id} poStatus={d.status}
          canReverse={canReverse}
          onChanged={() => { load(); onChanged?.(); }} />
      </div>
    </div>
  );
}

export default function PurchaseOrders() {
  const { hasPerm } = useAuth();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [totalSpend, setTotalSpend] = useState(0);
  const [poStages, setPoStages] = useState(DEFAULT_PO_STAGES);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [selectedId, setSelectedId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const canCreate = hasPerm?.("procurement.manage") ?? true;
  const load = useCallback(async () => {
    setRows(null);
    try {
      const [r, cfgRes] = await Promise.all([
        api.get("/purchase-orders", { params: { q: q || undefined, status: status === "all" ? undefined : status } }),
        api.get("/workflow/config").catch(() => ({ data: null })),
      ]);
      setRows(r.data.items);
      setPipeline(r.data.pipeline);
      setTotalSpend(r.data.total_spend || 0);
      if (Array.isArray(cfgRes?.data?.purchase_stages) && cfgRes.data.purchase_stages.length > 0) {
        setPoStages(cfgRes.data.purchase_stages);
      }
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status]);
  useEffect(() => { load(); }, [load]);
  return (
    <div>
      <PageHeader eyebrow="Purchase" title="Purchase Orders" subtitle="PO workflow: draft → submit → admin approval → send → GRN → close. Linked Trading Orders update automatically.">
        {canCreate && <Button onClick={() => setCreateOpen(true)} data-testid="po-new-btn"><Plus className="h-4 w-4 mr-1.5" />New Purchase Order</Button>}
        <Button variant="outline" asChild><Link to="/po-tracking">PO-SO Linkage Report</Link></Button>
        <Button variant="outline" onClick={load} data-testid="po-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>
      <POFormDialog open={createOpen} onOpenChange={setCreateOpen} onSaved={(po) => { load(); if (po?.id) setSelectedId(po.id); }} />
      {selectedId ? <PODetail id={selectedId} poStages={poStages} onBack={() => setSelectedId(null)} onChanged={load} /> : (
        <>
          <div className="flex flex-col md:flex-row gap-3 mb-4">
            <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search PO no, title…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="po-search" /></div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="md:w-56" data-testid="po-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}</SelectContent>
            </Select>
            <div className="text-xs bg-slate-50 border rounded px-3 py-2 self-center" data-testid="po-total-spend">Committed spend: <b>{fmtINR(totalSpend)}</b></div>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? <EmptyState icon={ShoppingCart} title="No purchase orders yet" text='Click "New Purchase Order" to create one, or award an RFQ.'>{canCreate && <Button onClick={() => setCreateOpen(true)} data-testid="po-empty-new"><Plus className="h-4 w-4 mr-1.5" />New Purchase Order</Button>}</EmptyState> : (
            <div className="border rounded-lg bg-white" data-testid="po-table">
              <Table>
                <TableHeader><TableRow><TableHead>PO no</TableHead><TableHead>Title</TableHead><TableHead>Order</TableHead><TableHead>Vendor</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Grand total</TableHead><TableHead>Stage / Status</TableHead><TableHead>Date</TableHead><TableHead></TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)} data-testid={`po-row-${r.id}`}>
                      <TableCell className="font-mono text-[12px]">{r.po_no}</TableCell>
                      <TableCell className="font-medium">{r.title}</TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {r.order_id ? (
                          <Link to={`/orders/${r.order_id}?tab=workflow`} className="font-mono text-xs text-primary hover:underline">
                            {r.order_no || `#${r.order_id}`}
                          </Link>
                        ) : "—"}
                      </TableCell>
                      <TableCell>{r.vendor_name}</TableCell>
                      <TableCell className="text-right">{r.item_count}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtINR(r.grand_total)}</TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1 items-start">
                          <StatusBadge status={r.status} />
                          {r.workflow_stage && <span className="text-[10px] font-mono text-muted-foreground">{r.workflow_stage.replace(/_/g, " ")}</span>}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{fmtDate(r.po_date)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          {["APPROVED", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"].includes(r.status) && (
                            <Button size="icon" variant="ghost" title="Download PDF" onClick={() => downloadFile(`/purchase-orders/${r.id}/pdf`, null, `${r.po_no.replace(/\//g, "_")}.pdf`)} data-testid={`po-row-pdf-${r.id}`}><Download className="h-4 w-4" /></Button>
                          )}
                          <DeleteBinButton entityType="purchase_order" entityId={r.id} label={r.po_no} onDeleted={load} />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
