import React, { useCallback, useEffect, useState } from "react";
import { ShoppingCart, RefreshCw, Search, Send, Check, X, Download, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { PRToPODialog } from "@/components/erp/PRToPODialog";
import { PREditDialog } from "@/components/erp/PREditDialog";
import { Pencil } from "lucide-react";
import { useNavigate } from "react-router-dom";

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CLOSED"];

function ActionDlg({ open, onOpenChange, title, confirmLabel, onConfirm, requireRemarks, testPrefix }) {
  const [r, setR] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setR(""); }, [open]);
  const go = async () => {
    if (requireRemarks && !r.trim()) { toast.error("Reason required"); return; }
    setBusy(true); try { await onConfirm(r); onOpenChange(false); } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid={`${testPrefix}-dialog`}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <Field label="Remarks"><Textarea rows={3} value={r} onChange={(e) => setR(e.target.value)} data-testid={`${testPrefix}-remarks`} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid={`${testPrefix}-confirm`}>{busy ? "Working…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PRDetail({ id, onBack, onChanged }) {
  const [d, setD] = useState(null);
  const [action, setAction] = useState(null);
  const [poOpen, setPoOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const navigate = useNavigate();
  const load = useCallback(async () => { try { const r = await api.get(`/purchase-requisitions/${id}`); setD(r.data); } catch (e) { toast.error(errText(e)); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Loading />;
  const run = async (fn) => { try { await fn(); await load(); onChanged?.(); } catch (e) { throw e; } };
  const can = d.can || {};
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} data-testid="pr-back">← Back to list</Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-primary">{d.pr_no}</div>
          <div className="text-lg font-semibold">{d.title}</div>
          <div className="text-xs text-muted-foreground">{d.project_name || "—"} · {fmtDate(d.pr_date)} · Priority: {d.priority}</div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge status={d.status} />
          {can.edit && <Button size="sm" variant="outline" onClick={() => setEditOpen(true)} data-testid="pr-edit-btn"><Pencil className="h-3 w-3 mr-1" />Edit / add urgent items</Button>}
          {d.status === "APPROVED" && <Button size="sm" onClick={() => setPoOpen(true)} data-testid="pr-to-po-btn"><ShoppingCart className="h-3 w-3 mr-1" />Create PO</Button>}
          {can.pdf && <Button size="sm" variant="outline" onClick={() => downloadFile(`/purchase-requisitions/${d.id}/pdf`, null, `${d.pr_no.replace(/\//g, "_")}.pdf`)} data-testid="pr-pdf"><Download className="h-3 w-3 mr-1" />Download PDF</Button>}
          {can.submit && <Button size="sm" onClick={() => setAction("submit")} data-testid="pr-submit"><Send className="h-3 w-3 mr-1" />Submit for approval</Button>}
          {can.approve && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction("approve")} data-testid="pr-approve"><Check className="h-3 w-3 mr-1" />Approve</Button>}
          {can.reject && <Button size="sm" variant="destructive" onClick={() => setAction("reject")} data-testid="pr-reject"><X className="h-3 w-3 mr-1" />Reject</Button>}
          {can.close && <Button size="sm" variant="outline" onClick={() => setAction("close")} data-testid="pr-close"><Lock className="h-3 w-3 mr-1" />Close</Button>}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border rounded-lg bg-slate-50/50 p-3">
        <KV label="Lines" value={d.item_count} />
        <KV label="Total shortage qty" value={d.total_shortage} />
        <KV label="Linked Order" value={d.order_id ? <button type="button" onClick={() => navigate(`/orders/${d.order_id}?tab=workflow`)} className="text-primary font-mono text-xs hover:underline">{d.order_no || `#${d.order_id}`} → Workflow</button> : (d.boq_id ? `BOQ #${d.boq_id}` : "—")} />
        <KV label="Project" value={d.project_name || "—"} />
      </div>
      <div>
        <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Shortage lines</div>
        <Table>
          <TableHeader><TableRow>
            <TableHead>#</TableHead><TableHead>Part No</TableHead><TableHead>Description / Make</TableHead>
            <TableHead>Unit</TableHead><TableHead className="text-right">Required</TableHead>
            <TableHead className="text-right">Shortage</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {d.items.map((it) => (
              <TableRow key={it.id}>
                <TableCell>{it.line_no}</TableCell>
                <TableCell className="font-mono text-xs">{it.item_code || "—"}</TableCell>
                <TableCell>{it.description}{it.make && <span className="text-xs text-muted-foreground"> · {it.make}</span>}</TableCell>
                <TableCell>{it.unit}</TableCell>
                <TableCell className="text-right tabular-nums">{it.required_qty}</TableCell>
                <TableCell className="text-right tabular-nums font-semibold text-amber-700">{it.shortage_qty}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {d.history?.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">History</div>
          <div className="space-y-1">
            {d.history.map((a, i) => (
              <div key={i} className="flex items-center justify-between py-2 px-3 border rounded text-sm bg-white">
                <div><span className="font-semibold">{a.action}</span> by {a.by?.full_name || "—"}</div>
                <div className="text-xs text-muted-foreground">{a.remarks || ""}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      <ActionDlg open={action === "submit"} onOpenChange={() => setAction(null)} title="Submit PR for approval" confirmLabel="Submit" testPrefix="pr-submit"
        onConfirm={(r) => run(() => api.post(`/purchase-requisitions/${d.id}/submit`, { remarks: r }).then(() => toast.success("Submitted")))} />
      <ActionDlg open={action === "approve"} onOpenChange={() => setAction(null)} title="Approve PR" confirmLabel="Approve" testPrefix="pr-approve"
        onConfirm={(r) => run(() => api.post(`/purchase-requisitions/${d.id}/approve`, { remarks: r }).then(() => toast.success("Approved")))} />
      <ActionDlg open={action === "reject"} onOpenChange={() => setAction(null)} title="Reject PR" confirmLabel="Reject" requireRemarks testPrefix="pr-reject"
        onConfirm={(r) => run(() => api.post(`/purchase-requisitions/${d.id}/reject`, { remarks: r }).then(() => toast.success("Rejected")))} />
      <ActionDlg open={action === "close"} onOpenChange={() => setAction(null)} title="Close PR" confirmLabel="Close" testPrefix="pr-close"
        onConfirm={(r) => run(() => api.post(`/purchase-requisitions/${d.id}/close`, { remarks: r }).then(() => toast.success("Closed")))} />
      <PRToPODialog open={poOpen} onOpenChange={setPoOpen} pr={d} onCreated={(po) => { onChanged?.(); navigate(`/purchase/orders?open=${po.id}`); }} />
      <PREditDialog open={editOpen} onOpenChange={setEditOpen} pr={d} onSaved={() => { load(); onChanged?.(); }} />
    </div>
  );
}

export default function PurchaseRequisitions() {
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [selectedId, setSelectedId] = useState(null);
  const navigate = useNavigate();
  const load = useCallback(async () => {
    setRows(null);
    try { const r = await api.get("/purchase-requisitions", { params: { q: q || undefined, status: status === "all" ? undefined : status } }); setRows(r.data.items); setPipeline(r.data.pipeline); }
    catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status]);
  useEffect(() => { load(); }, [load]);
  return (
    <div>
      <PageHeader eyebrow="Purchase" title="Purchase Requisitions" subtitle="Shortage packs from Trading Orders & BOQs. Purchase submits, Admin approves, PO carries it to the vendor.">
        <Button variant="outline" onClick={load} data-testid="pr-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>
      {selectedId ? <PRDetail id={selectedId} onBack={() => setSelectedId(null)} onChanged={load} /> : (
        <>
          <div className="flex flex-col md:flex-row gap-3 mb-4">
            <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search PR no, project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="pr-search" /></div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="md:w-56" data-testid="pr-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? (
            <EmptyState icon={ShoppingCart} title="No Purchase Requisitions yet" text="Raise a shortage PR from a Trading Order or approved BOQ." />
          ) : (
            <div className="border rounded-lg bg-white" data-testid="pr-table">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>PR No</TableHead><TableHead>Title</TableHead><TableHead>Order</TableHead><TableHead>Project</TableHead>
                  <TableHead className="text-right">Lines</TableHead><TableHead className="text-right">Shortage</TableHead>
                  <TableHead>Status</TableHead><TableHead>Date</TableHead><TableHead></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)} data-testid={`pr-row-${r.id}`}>
                      <TableCell className="font-mono text-[12px]">{r.pr_no}</TableCell>
                      <TableCell className="font-medium">{r.title}</TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {r.order_id ? (
                          <button type="button" onClick={() => navigate(`/orders/${r.order_id}?tab=workflow`)} className="font-mono text-xs text-primary hover:underline">
                            {r.order_no || `#${r.order_id}`}
                          </button>
                        ) : "—"}
                      </TableCell>
                      <TableCell>{r.project_name || "—"}</TableCell>
                      <TableCell className="text-right">{r.item_count}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.total_shortage}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{fmtDate(r.pr_date)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <DeleteBinButton entityType="purchase_requisition" entityId={r.id} label={r.pr_no} onDeleted={load} />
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
