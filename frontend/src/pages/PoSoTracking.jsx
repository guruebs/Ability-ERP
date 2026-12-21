import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search, RefreshCw, Link2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { fmtDate, fmtINR } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading } from "@/components/erp/common";

export default function PoSoTracking() {
  const [report, setReport] = useState(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Multi-SO split allocation dialog
  const [allocOpen, setAllocOpen] = useState(false);
  const [pos, setPos] = useState([]);
  const [orders, setOrders] = useState([]);
  const [wos, setWos] = useState([]);
  const [selectedPoId, setSelectedPoId] = useState("");
  const [allocRows, setAllocRows] = useState([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/po-tracking", {
        params: {
          q: q || undefined,
          status: statusFilter !== "ALL" ? statusFilter : undefined,
        },
      });
      setReport(r.data);
    } catch (e) {
      toast.error(errText(e));
      setReport({ items: [], summary: {} });
    }
  }, [q, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openAllocDialog = async () => {
    setAllocOpen(true);
    try {
      const [poRes, ordRes, woRes] = await Promise.all([
        api.get("/purchase-orders", { params: { page_size: 200 } }),
        api.get("/orders", { params: { page_size: 200 } }),
        api.get("/manufacturing/work-orders"),
      ]);
      setPos(poRes.data?.items || []);
      setOrders(ordRes.data?.items || []);
      setWos(woRes.data?.items || []);
    } catch {
      toast.error("Failed to load PO/SO lists");
    }
    setSelectedPoId("");
    setAllocRows([{ order_id: "", work_order_id: "none", item_code: "", material_description: "", allocated_qty: 1, unit_rate: 0 }]);
  };

  const handleSelectPo = (poId) => {
    setSelectedPoId(poId);
    const po = pos.find((p) => String(p.id) === String(poId));
    if (po && Array.isArray(po.items) && po.items.length > 0) {
      setAllocRows(
        po.items.map((it) => ({
          order_id: po.order_id ? String(po.order_id) : "",
          work_order_id: po.work_order_id ? String(po.work_order_id) : "none",
          inventory_item_id: it.inventory_item_id || null,
          item_code: it.item_code || "",
          material_description: it.description || "",
          required_qty: Number(it.quantity || it.qty || 1),
          allocated_qty: Number(it.quantity || it.qty || 1),
          unit: it.unit || "Nos",
          unit_rate: Number(it.unit_price || 0),
        }))
      );
    }
  };

  const saveAllocations = async (e) => {
    e.preventDefault();
    if (!selectedPoId) {
      toast.error("Select a Purchase Order");
      return;
    }
    const valid = allocRows.filter((r) => r.order_id && Number(r.allocated_qty) > 0);
    if (!valid.length) {
      toast.error("Add at least one Sales Order allocation row");
      return;
    }
    setSaving(true);
    try {
      await api.post(`/purchase-orders/${selectedPoId}/so-allocations`, {
        allocations: valid.map((r) => ({
          order_id: Number(r.order_id),
          work_order_id: r.work_order_id && r.work_order_id !== "none" ? Number(r.work_order_id) : null,
          inventory_item_id: r.inventory_item_id || null,
          item_code: r.item_code || null,
          material_description: r.material_description || "Material",
          required_qty: Number(r.required_qty || r.allocated_qty),
          allocated_qty: Number(r.allocated_qty),
          unit: r.unit || "Nos",
          unit_rate: Number(r.unit_rate || 0),
        })),
      });
      toast.success("PO-to-SO item allocations updated");
      setAllocOpen(false);
      load();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setSaving(false);
    }
  };

  if (!report) return <Loading />;

  const items = report.items || [];
  const summary = report.summary || {};

  return (
    <div data-testid="po-so-tracking-page">
      <PageHeader
        eyebrow="Ability ERP V2.0 · Procurement Traceability"
        title="PO-to-SO Linkage & Allocation Report"
        subtitle="Track multiple POs per Sales Order, split single POs across multiple SOs/Work Orders, and monitor received vs pending quantities across vendors."
      >
        <Button onClick={openAllocDialog} data-testid="po-alloc-open-btn">
          <Link2 className="h-4 w-4 mr-1.5" />Assign / Split PO to SOs
        </Button>
        <Button variant="outline" onClick={load}>
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 mb-4">
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">POs</div><div className="text-xl font-bold mt-0.5 tabular">{summary.distinct_pos || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Sales Orders</div><div className="text-xl font-bold mt-0.5 tabular">{summary.distinct_sos || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Vendors</div><div className="text-xl font-bold mt-0.5 tabular">{summary.distinct_vendors || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Allocated Qty</div><div className="text-xl font-bold mt-0.5 tabular">{summary.total_allocated_qty || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Received / Pending</div><div className="text-xl font-bold mt-0.5 tabular"><span className="text-emerald-700">{summary.total_received_qty || 0}</span> / <span className="text-amber-700">{summary.total_pending_qty || 0}</span></div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Total Value</div><div className="text-xl font-bold mt-0.5 tabular">{fmtINR(summary.total_value || 0)}</div></div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search SO#, WO#, PO#, PR#, Vendor, Material…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="po-tracking-search" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Statuses</SelectItem>
            <SelectItem value="OPEN">OPEN</SelectItem>
            <SelectItem value="PARTIALLY_RECEIVED">PARTIALLY RECEIVED</SelectItem>
            <SelectItem value="RECEIVED">RECEIVED</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {items.length === 0 ? (
        <EmptyState icon={Link2} title="No PO-to-SO allocations found" text="Create a PO linked to a Sales Order or assign multi-SO split allocations using the button above." />
      ) : (
        <div className="bg-card border rounded-lg overflow-hidden" data-testid="po-tracking-table">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SO # / WO #</TableHead>
                  <TableHead>PR # / PO #</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Item / Material</TableHead>
                  <TableHead className="text-right">Req / Avail / Short</TableHead>
                  <TableHead className="text-right">Alloc</TableHead>
                  <TableHead className="text-right">Rec / Pend</TableHead>
                  <TableHead className="text-right">Rate / Value</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link to={`/orders/${r.order_id}?tab=workflow`} className="font-mono text-xs font-semibold text-primary hover:underline">
                        {r.so_no}
                      </Link>
                      {r.work_order_no && <div className="font-mono text-[11px] text-muted-foreground">{r.work_order_no}</div>}
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-xs font-semibold">{r.po_no}</div>
                      {r.pr_no && <div className="font-mono text-[11px] text-muted-foreground">PR: {r.pr_no}</div>}
                    </TableCell>
                    <TableCell className="text-xs">{r.vendor_name || "—"}</TableCell>
                    <TableCell>
                      <div className="text-xs font-medium">{r.material_description}</div>
                      {r.item_code && <div className="font-mono text-[11px] text-muted-foreground">{r.item_code}</div>}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      {r.required_qty} / {r.available_stock} / <span className="text-amber-700 font-semibold">{r.shortage_qty}</span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular font-semibold">{r.allocated_qty} {r.unit}</TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <span className="text-emerald-700 font-semibold">{r.received_qty}</span> / <span className="text-amber-700">{r.pending_qty}</span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <div>{fmtINR(r.unit_rate)}</div>
                      <div className="font-semibold">{fmtINR(r.total_value)}</div>
                    </TableCell>
                    <TableCell className="text-xs">{r.expected_delivery_date ? fmtDate(r.expected_delivery_date) : "—"}</TableCell>
                    <TableCell><StatusBadge status={r.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <Dialog open={allocOpen} onOpenChange={setAllocOpen}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="po-alloc-dialog">
          <DialogHeader>
            <DialogTitle>Allocate Purchase Order Across Sales Orders / Work Orders</DialogTitle>
            <DialogDescription>Link one PO to one or multiple Sales Orders and Manufacturing Work Orders at item level.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveAllocations} className="space-y-4">
            <Field label="Purchase Order" required>
              <Select value={selectedPoId} onValueChange={handleSelectPo}>
                <SelectTrigger><SelectValue placeholder="Pick a Purchase Order" /></SelectTrigger>
                <SelectContent>
                  {pos.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>{p.po_no} · {p.vendor_name} · {p.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-muted-foreground">SO Allocations</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setAllocRows((p) => [...p, { order_id: "", work_order_id: "none", item_code: "", material_description: "", allocated_qty: 1, unit_rate: 0 }])}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />Add Split Row
                </Button>
              </div>
              {allocRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-end border rounded p-2">
                  <Field label="Sales Order" required className="col-span-3">
                    <Select value={row.order_id} onValueChange={(v) => setAllocRows((p) => p.map((x, j) => (j === idx ? { ...x, order_id: v } : x)))}>
                      <SelectTrigger><SelectValue placeholder="Pick SO" /></SelectTrigger>
                      <SelectContent>
                        {orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.customer_name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Work Order (opt.)" className="col-span-2">
                    <Select value={row.work_order_id || "none"} onValueChange={(v) => setAllocRows((p) => p.map((x, j) => (j === idx ? { ...x, work_order_id: v } : x)))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {wos.filter((w) => !row.order_id || Number(w.order_id) === Number(row.order_id)).map((w) => (
                          <SelectItem key={w.id} value={String(w.id)}>{w.work_order_no}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Item Code" className="col-span-2">
                    <Input value={row.item_code || ""} onChange={(e) => setAllocRows((p) => p.map((x, j) => (j === idx ? { ...x, item_code: e.target.value } : x)))} />
                  </Field>
                  <Field label="Description" className="col-span-2">
                    <Input value={row.material_description || ""} onChange={(e) => setAllocRows((p) => p.map((x, j) => (j === idx ? { ...x, material_description: e.target.value } : x)))} />
                  </Field>
                  <Field label="Alloc Qty" className="col-span-1">
                    <Input type="number" min="0.01" step="any" value={row.allocated_qty} onChange={(e) => setAllocRows((p) => p.map((x, j) => (j === idx ? { ...x, allocated_qty: e.target.value } : x)))} />
                  </Field>
                  <Field label="Rate (₹)" className="col-span-1">
                    <Input type="number" min="0" step="any" value={row.unit_rate} onChange={(e) => setAllocRows((p) => p.map((x, j) => (j === idx ? { ...x, unit_rate: e.target.value } : x)))} />
                  </Field>
                  <div className="col-span-1 flex justify-end">
                    <Button type="button" size="icon" variant="ghost" disabled={allocRows.length === 1} onClick={() => setAllocRows((p) => p.filter((_, j) => j !== idx))}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAllocOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save Allocations"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
