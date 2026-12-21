import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Factory,
  Plus,
  Search,
  RefreshCw,
  Boxes,
  ShoppingCart,
  ArrowRight,
  Undo2,
  AlertTriangle,
  ShieldCheck,
  PackageCheck,
  Hash,
  Download,
  CheckCircle2,
  X,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { cn } from "@/lib/utils";

function CreateWorkOrderDialog({ open, onOpenChange, onCreated, defaultOrderId = null }) {
  const [orders, setOrders] = useState([]);
  const [boms, setBoms] = useState([]);
  const [form, setForm] = useState({
    order_id: defaultOrderId ? String(defaultOrderId) : "",
    bom_id: "none",
    product_name: "",
    product_model: "",
    planned_qty: "1",
    target_date: "",
    remarks: "",
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get("/orders", { params: { page_size: 200 } }).then((r) => setOrders(r.data?.items || [])).catch(() => {});
    api.get("/boms").then((r) => setBoms(Array.isArray(r.data) ? r.data : r.data?.items || [])).catch(() => {});
    setForm({
      order_id: defaultOrderId ? String(defaultOrderId) : "",
      bom_id: "none",
      product_name: "",
      product_model: "",
      planned_qty: "1",
      target_date: "",
      remarks: "",
    });
  }, [open, defaultOrderId]);

  useEffect(() => {
    if (!open || !defaultOrderId || orders.length === 0) return;
    const ord = orders.find((o) => String(o.id) === String(defaultOrderId));
    if (!ord) return;
    const firstItem = ord?.items?.[0];
    setForm((p) => ({
      ...p,
      order_id: String(defaultOrderId),
      product_name: p.product_name || firstItem?.description || ord?.project_name || "",
      planned_qty: p.product_name ? p.planned_qty : String(firstItem?.quantity || firstItem?.qty || p.planned_qty || 1),
      target_date: p.target_date || ord?.delivery_date || "",
    }));
  }, [open, defaultOrderId, orders]);

  const selectedOrder = orders.find((o) => String(o.id) === String(form.order_id));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.order_id) {
      toast.error("Select a Sales Order");
      return;
    }
    setBusy(true);
    try {
      const r = await api.post("/manufacturing/work-orders", {
        order_id: Number(form.order_id),
        bom_id: form.bom_id && form.bom_id !== "none" ? Number(form.bom_id) : null,
        product_name: form.product_name.trim() || undefined,
        product_model: form.product_model.trim() || undefined,
        planned_qty: Number(form.planned_qty || 1),
        target_date: form.target_date || undefined,
        remarks: form.remarks,
      });
      toast.success(`Manufacturing Work Order ${r.data?.work_order?.work_order_no || ""} created`);
      onOpenChange(false);
      onCreated?.(r.data?.work_order);
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="create-mfg-wo-dialog">
        <DialogHeader>
          <DialogTitle>New Manufacturing Work Order</DialogTitle>
          <DialogDescription>Link to a Sales Order &amp; optional BOM to check raw materials, execute batches, run QA, and transfer approved units to FG Inventory.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Sales Order" required>
            <Select
              value={form.order_id}
              onValueChange={(v) => {
                const ord = orders.find((o) => String(o.id) === v);
                const firstItem = ord?.items?.[0];
                setForm((p) => ({
                  ...p,
                  order_id: v,
                  product_name: p.product_name || firstItem?.description || ord?.project_name || "",
                  planned_qty: String(firstItem?.quantity || firstItem?.qty || p.planned_qty || 1),
                  target_date: p.target_date || ord?.delivery_date || "",
                }));
              }}
            >
              <SelectTrigger data-testid="mfg-wo-order-select">
                <SelectValue placeholder="Select Sales Order" />
              </SelectTrigger>
              <SelectContent>
                {orders.map((o) => (
                  <SelectItem key={o.id} value={String(o.id)}>
                    {o.order_no} · {o.customer_name} ({o.order_type || "STANDARD"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Bill of Materials (BOM)">
            <Select value={form.bom_id} onValueChange={(v) => setForm((p) => ({ ...p, bom_id: v }))}>
              <SelectTrigger data-testid="mfg-wo-bom-select">
                <SelectValue placeholder="Select BOM (optional)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No BOM / Auto-detect from Order</SelectItem>
                {boms
                  .filter((b) => !selectedOrder || !b.order_id || Number(b.order_id) === Number(selectedOrder.id))
                  .map((b) => (
                    <SelectItem key={b.id} value={String(b.id)}>
                      {b.bom_no} · {b.title || b.panel_type || `${(b.items || []).length} items`}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Product Name" required>
              <Input
                value={form.product_name}
                onChange={(e) => setForm((p) => ({ ...p, product_name: e.target.value }))}
                placeholder="e.g. PCC Switchgear Panel"
                required
                data-testid="mfg-wo-product-input"
              />
            </Field>
            <Field label="Model / Panel Type">
              <Input
                value={form.product_model}
                onChange={(e) => setForm((p) => ({ ...p, product_model: e.target.value }))}
                placeholder="e.g. AA-PCC-4000"
              />
            </Field>
            <Field label="Planned Qty" required>
              <Input
                type="number"
                min="1"
                step="any"
                value={form.planned_qty}
                onChange={(e) => setForm((p) => ({ ...p, planned_qty: e.target.value }))}
                required
                data-testid="mfg-wo-qty-input"
              />
            </Field>
            <Field label="Target Completion Date">
              <Input
                type="date"
                value={form.target_date}
                onChange={(e) => setForm((p) => ({ ...p, target_date: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Remarks">
            <Textarea rows={2} value={form.remarks} onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="mfg-wo-submit-btn">
              {busy ? "Creating…" : "Create Work Order"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function ManufacturingWorkOrders() {
  const { user, can } = useAuth();
  const [rows, setRows] = useState(null);
  const [summary, setSummary] = useState({});
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createOrderId, setCreateOrderId] = useState(null);
  const [prdQueue, setPrdQueue] = useState([]);

  // Action Modals
  const [rmDialog, setRmDialog] = useState(null); // "ISSUE" | "RETURN" | "SCRAP"
  const [rmLines, setRmLines] = useState([]);
  const [rmReason, setRmReason] = useState("");
  const [rmRemarks, setRmRemarks] = useState("");
  const [rmBusy, setRmBusy] = useState(false);

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchForm, setBatchForm] = useState({ completed_qty: "", operator_name: "", remarks: "" });
  const [batchBusy, setBatchBusy] = useState(false);

  const [qcOpen, setQcOpen] = useState(false);
  const [qcForm, setQcForm] = useState({ batch_id: "", inspected_qty: "", passed_qty: "", rejected_qty: "0", rework_qty: "0", remarks: "" });
  const [qcBusy, setQcBusy] = useState(false);

  const [fgrOpen, setFgrOpen] = useState(false);
  const [fgrForm, setFgrForm] = useState({ batch_id: "", accepted_qty: "", auto_generate_serials: true, serial_numbers_text: "", remarks: "" });
  const [fgrBusy, setFgrBusy] = useState(false);

  const [mintOpen, setMintOpen] = useState(false);
  const [mintForm, setMintForm] = useState({ count: "1", prefix: "", serial_numbers_text: "", remarks: "" });
  const [mintBusy, setMintBusy] = useState(false);

  const [allocOpen, setAllocOpen] = useState(false);
  const [materialSerials, setMaterialSerials] = useState([]);
  const [allocForm, setAllocForm] = useState({ product_serial_id: "", material_serial_id: "", qty_consumed: "1", remarks: "" });
  const [allocBusy, setAllocBusy] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const [r, wf] = await Promise.all([
        api.get("/manufacturing/work-orders", {
          params: {
            q: q || undefined,
            status: statusFilter !== "ALL" ? statusFilter : undefined,
          },
        }),
        api.get("/workflow/dashboard", { params: { dept: "PRD" } }).catch(() => ({ data: {} })),
      ]);
      setRows(r.data?.items || []);
      setSummary(r.data?.summary || {});
      setPrdQueue(wf?.data?.orders || []);
    } catch (e) {
      toast.error(errText(e));
      setRows([]);
    }
  }, [q, statusFilter]);

  const loadDetail = useCallback(async (id) => {
    if (!id) {
      setDetail(null);
      return;
    }
    setDetailBusy(true);
    try {
      const r = await api.get(`/manufacturing/work-orders/${id}`);
      setDetail(r.data);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setDetailBusy(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const refreshBoth = async () => {
    await loadList();
    if (selectedId) await loadDetail(selectedId);
  };

  const wo = detail?.work_order;
  const rmLinesCheck = detail?.raw_material_check?.lines || [];

  const openRmModal = (mode) => {
    if (!wo) return;
    const base = rmLinesCheck.map((l) => ({
      inventory_item_id: l.inventory_item_id,
      item_code: l.item_code || "",
      description: l.description,
      unit: l.unit || "Nos",
      available: l.available_stock,
      issued: l.issued_qty,
      returnable: Math.max(0, Number(l.issued_qty || 0) - Number(l.returned_qty || 0) - Number(l.scrapped_qty || 0)),
      qty: mode === "ISSUE" ? Math.min(l.remaining_to_issue, l.available_stock) : 0,
      disposition: "SCRAP",
      defect_reason: "",
    }));
    setRmLines(base.length ? base : [{ inventory_item_id: null, item_code: "", description: "", unit: "Nos", qty: 1, disposition: "SCRAP", defect_reason: "" }]);
    setRmReason(mode === "RETURN" ? "UNUSED_RETURN" : mode === "SCRAP" ? "DAMAGED_IN_PRODUCTION" : "PRODUCTION_ISSUE");
    setRmRemarks("");
    setRmDialog(mode);
  };

  const submitRmModal = async (e) => {
    e.preventDefault();
    if (!wo) return;
    const activeLines = rmLines.filter((l) => Number(l.qty) > 0);
    if (!activeLines.length) {
      toast.error("Enter at least one quantity > 0");
      return;
    }
    setRmBusy(true);
    try {
      const ep =
        rmDialog === "ISSUE"
          ? "material-issue"
          : rmDialog === "RETURN"
            ? "material-return"
            : "material-scrap";
      await api.post(`/manufacturing/work-orders/${wo.id}/${ep}`, {
        reason: rmReason,
        remarks: rmRemarks,
        items: activeLines.map((l) => ({
          inventory_item_id: l.inventory_item_id,
          item_code: l.item_code || undefined,
          description: l.description,
          unit: l.unit,
          qty: Number(l.qty),
          disposition: l.disposition,
          defect_reason: l.defect_reason || rmReason,
        })),
      });
      toast.success(
        rmDialog === "ISSUE"
          ? "Raw materials issued to production"
          : rmDialog === "RETURN"
            ? "Unused raw materials returned to store"
            : "Scrapped/rejected material recorded"
      );
      setRmDialog(null);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setRmBusy(false);
    }
  };

  const generateShortagePr = async () => {
    if (!wo) return;
    try {
      const r = await api.post(`/manufacturing/work-orders/${wo.id}/shortage-pr`, {});
      toast.success(`Shortage PR ${r.data?.pr?.pr_no || ""} created & linked to ${wo.work_order_no}`);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    }
  };

  const submitBatch = async (e) => {
    e.preventDefault();
    if (!wo) return;
    setBatchBusy(true);
    try {
      const r = await api.post(`/manufacturing/work-orders/${wo.id}/batches`, {
        completed_qty: Number(batchForm.completed_qty || 0),
        operator_name: batchForm.operator_name || user?.full_name || "",
        remarks: batchForm.remarks,
      });
      toast.success(`Batch ${r.data?.batch?.batch_no || ""} recorded & routed to Quality Inspection`);
      setBatchOpen(false);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBatchBusy(false);
    }
  };

  const openQcModal = (batch = null) => {
    const qty = batch ? batch.completed_qty : Math.max(1, Number(wo?.produced_qty || 1));
    setQcForm({
      batch_id: batch ? String(batch.id) : "",
      inspected_qty: String(qty),
      passed_qty: String(qty),
      rejected_qty: "0",
      rework_qty: "0",
      remarks: "",
    });
    setQcOpen(true);
  };

  const submitQc = async (e) => {
    e.preventDefault();
    if (!wo) return;
    setQcBusy(true);
    try {
      const r = await api.post(`/manufacturing/work-orders/${wo.id}/quality-inspections`, {
        batch_id: qcForm.batch_id ? Number(qcForm.batch_id) : null,
        inspected_qty: Number(qcForm.inspected_qty || 0),
        passed_qty: Number(qcForm.passed_qty || 0),
        rejected_qty: Number(qcForm.rejected_qty || 0),
        rework_qty: Number(qcForm.rework_qty || 0),
        approve: Number(qcForm.passed_qty || 0) > 0,
        remarks: qcForm.remarks,
      });
      toast.success(`QC Inspection ${r.data?.quality_inspection?.inspection_no || ""} recorded (${r.data?.quality_inspection?.status})`);
      setQcOpen(false);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setQcBusy(false);
    }
  };

  const openFgrModal = (batch = null) => {
    const elig = batch
      ? Math.max(0, Number(batch.accepted_qty || 0) - Number(batch.fg_transferred_qty || 0))
      : Math.max(0, Number(wo?.qa_approved_qty || 0) - Number(wo?.fg_transferred_qty || 0));
    setFgrForm({
      batch_id: batch ? String(batch.id) : "",
      accepted_qty: String(elig),
      auto_generate_serials: true,
      serial_numbers_text: "",
      remarks: "",
    });
    setFgrOpen(true);
  };

  const submitFgr = async (e) => {
    e.preventDefault();
    if (!wo) return;
    setFgrBusy(true);
    try {
      const serials = fgrForm.serial_numbers_text
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const r = await api.post(`/manufacturing/work-orders/${wo.id}/fg-receipt`, {
        batch_id: fgrForm.batch_id ? Number(fgrForm.batch_id) : null,
        accepted_qty: Number(fgrForm.accepted_qty || 0),
        auto_generate_serials: fgrForm.auto_generate_serials && serials.length === 0,
        serial_numbers: serials.length ? serials : undefined,
        remarks: fgrForm.remarks,
      });
      toast.success(`FG Receipt ${r.data?.fgr?.fgr_no || ""} posted to Finished Goods Inventory & routed to Accounts`);
      setFgrOpen(false);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setFgrBusy(false);
    }
  };

  const submitMint = async (e) => {
    e.preventDefault();
    if (!wo) return;
    setMintBusy(true);
    try {
      const serials = mintForm.serial_numbers_text
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const r = await api.post("/serials/product", {
        work_order_id: wo.id,
        order_id: wo.order_id,
        count: serials.length ? undefined : Number(mintForm.count || 1),
        prefix: mintForm.prefix.trim() || undefined,
        serial_numbers: serials.length ? serials : undefined,
        remarks: mintForm.remarks,
      });
      toast.success(`Generated ${r.data?.serials?.length || 0} finished product serial(s)`);
      setMintOpen(false);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setMintBusy(false);
    }
  };

  const openAllocModal = async (fgSerialId = "") => {
    try {
      const r = await api.get("/serials/material");
      setMaterialSerials(r.data || []);
    } catch {
      setMaterialSerials([]);
    }
    setAllocForm({
      product_serial_id: fgSerialId ? String(fgSerialId) : String(detail?.product_serials?.[0]?.id || ""),
      material_serial_id: "",
      qty_consumed: "1",
      remarks: "",
    });
    setAllocOpen(true);
  };

  const submitAlloc = async (e) => {
    e.preventDefault();
    if (!allocForm.product_serial_id || !allocForm.material_serial_id) {
      toast.error("Select both Finished Product Serial and Material Serial / Batch");
      return;
    }
    setAllocBusy(true);
    try {
      await api.post("/serials/allocate", {
        product_serial_id: Number(allocForm.product_serial_id),
        material_serial_id: Number(allocForm.material_serial_id),
        qty_consumed: Number(allocForm.qty_consumed || 1),
        remarks: allocForm.remarks,
      });
      toast.success("Material component allocated to Finished Product Serial");
      setAllocOpen(false);
      await refreshBoth();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setAllocBusy(false);
    }
  };

  if (rows === null) return <Loading />;

  return (
    <div data-testid="manufacturing-work-orders-page">
      <PageHeader
        eyebrow="Ability ERP V2.0 · Production & Inventory"
        title="Manufacturing Work Orders"
        subtitle="Sequential stage control: Raw Material Check -> Shortage PR -> Issue/Return/Scrap -> Batch Execution -> Quality Inspection -> QA-Gated FG Inventory -> Accounts."
      >
        {can("production.create") && (
          <Button onClick={() => { setCreateOrderId(null); setCreateOpen(true); }} data-testid="new-mfg-wo-btn">
            <Plus className="h-4 w-4 mr-1.5" />New Work Order
          </Button>
        )}
        <Button variant="outline" onClick={refreshBoth}>
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
        </Button>
      </PageHeader>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Total WOs</div><div className="text-xl font-bold mt-0.5 tabular">{summary.total || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Planned</div><div className="text-xl font-bold mt-0.5 tabular text-slate-600">{summary.planned || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">In Progress / QA</div><div className="text-xl font-bold mt-0.5 tabular text-amber-600">{summary.in_progress || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">FG Completed</div><div className="text-xl font-bold mt-0.5 tabular text-emerald-600">{summary.completed || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Planned Units</div><div className="text-xl font-bold mt-0.5 tabular">{summary.total_planned_qty || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">FG Transferred</div><div className="text-xl font-bold mt-0.5 tabular text-primary">{summary.total_fg_transferred_qty || 0}</div></div>
      </div>

      {prdQueue.length > 0 && (
        <div className="mb-4 bg-card border rounded-lg p-3.5" data-testid="mfg-released-orders-queue">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
              <Factory className="h-4 w-4" />
              Sales Orders Released to Production ({prdQueue.length})
            </div>
            <div className="text-[11px] text-muted-foreground">
              Manufacturing orders automatically released here &amp; to Stores after drawing approval
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {prdQueue.map((ord) => (
              <div
                key={ord.id}
                className="border rounded-md p-2.5 bg-white flex flex-col justify-between gap-2 text-xs"
                data-testid={`mfg-prd-queue-${ord.id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link to={`/orders/${ord.id}?tab=workflow`} className="font-mono font-semibold text-primary hover:underline">
                      {ord.order_no}
                    </Link>
                    <div className="truncate font-medium mt-0.5">{ord.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {ord.project_name}
                      {ord.delivery_date ? ` · Due ${fmtDate(ord.delivery_date)}` : ""}
                    </div>
                  </div>
                  <StatusBadge status={ord.workflow_stage || ord.status} />
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-1 border-t">
                  {can("production.create") && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] px-2"
                      onClick={() => { setCreateOrderId(ord.id); setCreateOpen(true); }}
                      data-testid={`mfg-prd-create-wo-${ord.id}`}
                    >
                      <Plus className="h-3 w-3 mr-1" />Create Work Order
                    </Button>
                  )}
                  <Link
                    to={`/orders/${ord.id}?tab=workflow`}
                    className="inline-flex items-center gap-1 rounded-md border px-2 h-7 text-[11px] font-medium text-primary hover:bg-slate-50"
                  >
                    Open SO <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search WO#, SO#, Customer, Product, BOM…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="mfg-wo-search" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:w-52" data-testid="mfg-wo-status-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Statuses</SelectItem>
            <SelectItem value="PLANNED">PLANNED</SelectItem>
            <SelectItem value="IN_PROGRESS">IN PROGRESS</SelectItem>
            <SelectItem value="PRODUCED_AWAITING_QA">AWAITING QA</SelectItem>
            <SelectItem value="PARTIAL_FG_READY">PARTIAL FG READY</SelectItem>
            <SelectItem value="FG_COMPLETED">FG COMPLETED</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={Factory}
          title="No Manufacturing Work Orders yet"
          text="Create a Work Order from a Sales Order or from an order's Workflow Control Centre."
        />
      ) : (
        <div className="bg-card border rounded-lg overflow-hidden mb-6" data-testid="mfg-wo-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>WO #</TableHead>
                <TableHead>Sales Order / Customer</TableHead>
                <TableHead>Product / BOM</TableHead>
                <TableHead className="text-right">Planned</TableHead>
                <TableHead className="text-right">Produced</TableHead>
                <TableHead className="text-right">QA Passed</TableHead>
                <TableHead className="text-right">FG Stock</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Workbench</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((w) => (
                <TableRow
                  key={w.id}
                  className={cn("cursor-pointer", selectedId === w.id && "bg-primary/5")}
                  onClick={() => setSelectedId(w.id)}
                  data-testid={`mfg-wo-row-${w.id}`}
                >
                  <TableCell className="font-mono text-xs font-semibold text-primary">{w.work_order_no}</TableCell>
                  <TableCell>
                    <Link to={`/orders/${w.order_id}?tab=workflow`} onClick={(e) => e.stopPropagation()} className="font-mono text-xs text-primary hover:underline">
                      {w.order_no}
                    </Link>
                    <div className="text-xs text-muted-foreground truncate max-w-[200px]">{w.customer_name || "—"}</div>
                  </TableCell>
                  <TableCell>
                    <div className="font-medium text-sm">{w.product_name}</div>
                    <div className="text-[11px] text-muted-foreground font-mono">{w.bom_no || w.product_model || "No BOM"}</div>
                  </TableCell>
                  <TableCell className="text-right tabular">{w.planned_qty} {w.unit}</TableCell>
                  <TableCell className="text-right tabular">{w.produced_qty || 0}</TableCell>
                  <TableCell className="text-right tabular font-medium text-emerald-700">{w.qa_approved_qty || 0}</TableCell>
                  <TableCell className="text-right tabular font-semibold">{w.fg_transferred_qty || 0}</TableCell>
                  <TableCell><StatusBadge status={w.status} /></TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant={selectedId === w.id ? "default" : "outline"} onClick={(e) => { e.stopPropagation(); setSelectedId(w.id); }}>
                      Open Workbench
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Selected Work Order Workbench */}
      {selectedId && (
        <div className="bg-card border rounded-lg overflow-hidden" data-testid="mfg-wo-workbench">
          {detailBusy || !detail ? (
            <Loading text="Loading Work Order workbench…" />
          ) : (
            <>
              <div className="px-5 py-3.5 border-b bg-muted/40 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-primary">{wo.work_order_no}</span>
                    <StatusBadge status={wo.status} />
                    <span className="text-xs font-mono text-muted-foreground">{wo.workflow_stage}</span>
                  </div>
                  <div className="text-sm font-semibold mt-0.5">{wo.product_name} {wo.product_model ? `(${wo.product_model})` : ""}</div>
                  <div className="text-xs text-muted-foreground">
                    SO: <Link to={`/orders/${wo.order_id}?tab=workflow`} className="text-primary hover:underline font-mono">{wo.order_no}</Link>
                    {wo.customer_name ? ` · ${wo.customer_name}` : ""}
                    {wo.bom_no ? ` · BOM: ${wo.bom_no}` : ""}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => openRmModal("ISSUE")} data-testid="wo-issue-rm-btn">
                    <ArrowRight className="h-3.5 w-3.5 mr-1" />Issue RM
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openRmModal("RETURN")} data-testid="wo-return-rm-btn">
                    <Undo2 className="h-3.5 w-3.5 mr-1" />Return Unused
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openRmModal("SCRAP")} data-testid="wo-scrap-rm-btn">
                    <AlertTriangle className="h-3.5 w-3.5 mr-1 text-amber-600" />Log Scrap
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const rem = Math.max(0, Number(wo.planned_qty || 0) - Number(wo.produced_qty || 0));
                      setBatchForm({ completed_qty: String(rem || 1), operator_name: user?.full_name || "", remarks: "" });
                      setBatchOpen(true);
                    }}
                    disabled={Number(wo.produced_qty || 0) >= Number(wo.planned_qty || 0)}
                    data-testid="wo-record-batch-btn"
                  >
                    <Factory className="h-3.5 w-3.5 mr-1" />Record Batch
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openQcModal(detail.batches?.[0] || null)} data-testid="wo-record-qc-btn">
                    <ShieldCheck className="h-3.5 w-3.5 mr-1" />QA Inspection
                  </Button>
                  <Button size="sm" onClick={() => openFgrModal(detail.batches?.find((b) => b.qa_status === "APPROVED" && Number(b.fg_transferred_qty || 0) < Number(b.accepted_qty || 0)) || null)} data-testid="wo-fg-receipt-btn">
                    <PackageCheck className="h-3.5 w-3.5 mr-1" />Transfer to FG
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => setSelectedId(null)} aria-label="Close workbench">
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <div className="p-5">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-5 border rounded-md p-3 bg-muted/20">
                  <KV label="Planned Qty" value={`${wo.planned_qty} ${wo.unit}`} />
                  <KV label="Produced Qty" value={`${wo.produced_qty || 0} ${wo.unit}`} />
                  <KV label="QA Approved" value={`${wo.qa_approved_qty || 0} ${wo.unit}`} />
                  <KV label="FG Inventory" value={`${wo.fg_transferred_qty || 0} ${wo.unit}`} />
                  <KV label="Scrapped RM" value={`${wo.scrapped_qty || 0}`} />
                </div>

                <Tabs defaultValue="rm">
                  <TabsList className="flex-wrap">
                    <TabsTrigger value="rm">Raw Materials ({rmLinesCheck.length})</TabsTrigger>
                    <TabsTrigger value="batches">Batches &amp; QA ({detail.batches?.length || 0})</TabsTrigger>
                    <TabsTrigger value="fg">FG Receipts &amp; Serials ({detail.product_serials?.length || 0})</TabsTrigger>
                    <TabsTrigger value="procurement">Linked PR / PO ({(detail.shortage_prs?.length || 0) + (detail.po_allocations?.length || 0)})</TabsTrigger>
                  </TabsList>

                  <TabsContent value="rm" className="mt-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs text-muted-foreground">
                        Net Shortage: <b className={detail.raw_material_check?.has_shortage ? "text-amber-700" : "text-emerald-700"}>{detail.raw_material_check?.total_shortage || 0}</b>
                      </div>
                      {detail.raw_material_check?.has_shortage && (
                        <Button size="sm" variant="secondary" onClick={generateShortagePr} data-testid="wo-shortage-pr-btn">
                          <ShoppingCart className="h-3.5 w-3.5 mr-1" />Generate Shortage PR
                        </Button>
                      )}
                    </div>
                    <div className="overflow-x-auto border rounded-md">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted/40 border-b text-left text-muted-foreground">
                            <th className="px-3 py-2">Code</th>
                            <th className="px-3 py-2">Material Description</th>
                            <th className="px-3 py-2 text-right">Required</th>
                            <th className="px-3 py-2 text-right">Available</th>
                            <th className="px-3 py-2 text-right">Issued</th>
                            <th className="px-3 py-2 text-right">Returned</th>
                            <th className="px-3 py-2 text-right">Scrapped</th>
                            <th className="px-3 py-2 text-right">Shortage</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rmLinesCheck.map((l, idx) => (
                            <tr key={idx} className="border-b last:border-0">
                              <td className="px-3 py-2 font-mono">{l.item_code || "—"}</td>
                              <td className="px-3 py-2 font-medium">{l.description}</td>
                              <td className="px-3 py-2 text-right tabular">{l.required_qty} {l.unit}</td>
                              <td className="px-3 py-2 text-right tabular">{l.available_stock}</td>
                              <td className="px-3 py-2 text-right tabular text-sky-700">{l.issued_qty}</td>
                              <td className="px-3 py-2 text-right tabular">{l.returned_qty}</td>
                              <td className="px-3 py-2 text-right tabular text-amber-700">{l.scrapped_qty}</td>
                              <td className={cn("px-3 py-2 text-right tabular font-semibold", l.shortage_qty > 0 ? "text-amber-700" : "text-emerald-700")}>{l.shortage_qty}</td>
                            </tr>
                          ))}
                          {rmLinesCheck.length === 0 && (
                            <tr><td colSpan={8} className="px-3 py-4 text-center text-muted-foreground">No BOM lines linked. Use Issue RM above to log direct material consumption.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {detail.material_issues?.length > 0 && (
                      <div className="text-xs space-y-1.5 pt-2">
                        <div className="font-semibold uppercase text-muted-foreground">Material Issue / Return / Scrap History</div>
                        {detail.material_issues.map((m) => (
                          <div key={m.id} className="border rounded px-3 py-2 flex items-center justify-between bg-muted/20">
                            <div>
                              <span className="font-mono font-semibold">{m.issue_no}</span>
                              <Badge variant="outline" className="ml-2 text-[10px]">{m.issue_type}</Badge>
                              <span className="ml-2 text-muted-foreground">{(m.items || []).map((i) => `${i.description} (${i.qty})`).join(", ")}</span>
                            </div>
                            <span className="text-muted-foreground">{fmtDateTime(m.created_at)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent value="batches" className="mt-3 space-y-4">
                    <div className="overflow-x-auto border rounded-md">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted/40 border-b text-left text-muted-foreground">
                            <th className="px-3 py-2">Batch #</th>
                            <th className="px-3 py-2 text-right">Completed</th>
                            <th className="px-3 py-2 text-right">QA Passed</th>
                            <th className="px-3 py-2 text-right">Rejected / Scrap</th>
                            <th className="px-3 py-2 text-right">FG Transferred</th>
                            <th className="px-3 py-2">QA Status</th>
                            <th className="px-3 py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(detail.batches || []).map((b) => (
                            <tr key={b.id} className="border-b last:border-0">
                              <td className="px-3 py-2 font-mono font-semibold">{b.batch_no}</td>
                              <td className="px-3 py-2 text-right tabular">{b.completed_qty}</td>
                              <td className="px-3 py-2 text-right tabular text-emerald-700 font-semibold">{b.accepted_qty || 0}</td>
                              <td className="px-3 py-2 text-right tabular">{(b.rejected_qty || 0) + (b.scrapped_qty || 0)}</td>
                              <td className="px-3 py-2 text-right tabular">{b.fg_transferred_qty || 0}</td>
                              <td className="px-3 py-2"><StatusBadge status={b.qa_status} /></td>
                              <td className="px-3 py-2 text-right space-x-1">
                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openQcModal(b)}>Inspect</Button>
                                {b.qa_status === "APPROVED" && Number(b.fg_transferred_qty || 0) < Number(b.accepted_qty || 0) && (
                                  <Button size="sm" className="h-7 text-xs" onClick={() => openFgrModal(b)}>To FG</Button>
                                )}
                              </td>
                            </tr>
                          ))}
                          {(!detail.batches || detail.batches.length === 0) && (
                            <tr><td colSpan={7} className="px-3 py-4 text-center text-muted-foreground">No production batches recorded yet.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {detail.quality_inspections?.length > 0 && (
                      <div className="text-xs space-y-1.5">
                        <div className="font-semibold uppercase text-muted-foreground">Quality Inspection Records</div>
                        {detail.quality_inspections.map((qc) => (
                          <div key={qc.id} className="border rounded px-3 py-2 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold">{qc.inspection_no}</span>
                              <StatusBadge status={qc.status} />
                              <span>Batch: {qc.batch_no || "WO"} · Passed: <b>{qc.passed_qty}</b> · Rejected: {qc.rejected_qty} · Rework: {qc.rework_qty}</span>
                            </div>
                            <span className="text-muted-foreground">{qc.inspector_name} · {fmtDate(qc.inspected_at)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent value="fg" className="mt-3 space-y-4">
                    <div className="flex flex-wrap gap-2 justify-end">
                      <Button size="sm" variant="outline" onClick={() => setMintOpen(true)} data-testid="wo-mint-serial-btn">
                        <Hash className="h-3.5 w-3.5 mr-1" />Mint Product Serials
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openAllocModal()} data-testid="wo-alloc-material-btn">
                        <Boxes className="h-3.5 w-3.5 mr-1" />Link Component Serials
                      </Button>
                    </div>
                    <div className="overflow-x-auto border rounded-md">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted/40 border-b text-left text-muted-foreground">
                            <th className="px-3 py-2">FG Serial #</th>
                            <th className="px-3 py-2">Batch / FGR</th>
                            <th className="px-3 py-2">Status</th>
                            <th className="px-3 py-2">Dispatch / Warranty</th>
                            <th className="px-3 py-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(detail.product_serials || []).map((ps) => (
                            <tr key={ps.id} className="border-b last:border-0">
                              <td className="px-3 py-2 font-mono font-semibold text-primary">{ps.serial_no}</td>
                              <td className="px-3 py-2 font-mono">{[ps.batch_no, ps.fgr_no].filter(Boolean).join(" · ") || "—"}</td>
                              <td className="px-3 py-2"><StatusBadge status={ps.status} /></td>
                              <td className="px-3 py-2 text-xs">{[ps.dn_no, ps.invoice_no].filter(Boolean).join(" · ") || "In Store"}</td>
                              <td className="px-3 py-2 text-right space-x-1">
                                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => openAllocModal(ps.id)}>Allocate Part</Button>
                                <Button size="sm" variant="ghost" className="h-7 text-xs" asChild>
                                  <Link to={`/trace?serial=${encodeURIComponent(ps.serial_no)}`}>Trace</Link>
                                </Button>
                              </td>
                            </tr>
                          ))}
                          {(!detail.product_serials || detail.product_serials.length === 0) && (
                            <tr><td colSpan={5} className="px-3 py-4 text-center text-muted-foreground">No finished product serials yet. Serials auto-mint on FG transfer or via Mint Product Serials.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {detail.warranty_certificates?.length > 0 && (
                      <div className="space-y-1.5 text-xs">
                        <div className="font-semibold uppercase text-muted-foreground">Warranty Certificates</div>
                        {detail.warranty_certificates.map((wc) => (
                          <div key={wc.id} className="border rounded px-3 py-2 flex items-center justify-between">
                            <div>
                              <span className="font-mono font-semibold text-primary">{wc.certificate_no}</span>
                              <span className="ml-2">{wc.product_serial_no || wc.product_name}</span>
                              <span className="ml-2 text-muted-foreground">({wc.warranty_start_date} → {wc.warranty_expiry_date})</span>
                            </div>
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => downloadFile(`/warranty-certificates/${wc.id}/pdf`, {}, `${wc.certificate_no}.pdf`)}>
                              <Download className="h-3.5 w-3.5 mr-1" />PDF
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent value="procurement" className="mt-3 space-y-3 text-xs">
                    {detail.shortage_prs?.length > 0 && (
                      <div>
                        <div className="font-semibold uppercase text-muted-foreground mb-1">Purchase Requisitions</div>
                        {detail.shortage_prs.map((pr) => (
                          <div key={pr.id} className="border rounded px-3 py-2 flex items-center justify-between mb-1">
                            <div><span className="font-mono font-semibold">{pr.pr_no}</span> · {pr.title}</div>
                            <StatusBadge status={pr.status} />
                          </div>
                        ))}
                      </div>
                    )}
                    {detail.po_allocations?.length > 0 ? (
                      <div className="overflow-x-auto border rounded-md">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-muted/40 border-b text-left text-muted-foreground">
                              <th className="px-3 py-2">PO #</th>
                              <th className="px-3 py-2">Vendor</th>
                              <th className="px-3 py-2">Material</th>
                              <th className="px-3 py-2 text-right">Allocated</th>
                              <th className="px-3 py-2 text-right">Received</th>
                              <th className="px-3 py-2 text-right">Pending</th>
                              <th className="px-3 py-2">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.po_allocations.map((a) => (
                              <tr key={a.id} className="border-b last:border-0">
                                <td className="px-3 py-2 font-mono font-semibold">{a.po_no}</td>
                                <td className="px-3 py-2">{a.vendor_name}</td>
                                <td className="px-3 py-2">{a.material_description}</td>
                                <td className="px-3 py-2 text-right tabular">{a.allocated_qty}</td>
                                <td className="px-3 py-2 text-right tabular text-emerald-700">{a.received_qty}</td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">{a.pending_qty}</td>
                                <td className="px-3 py-2"><StatusBadge status={a.status} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="text-muted-foreground border border-dashed rounded p-4 text-center">No PO allocations linked yet.</div>
                    )}
                  </TabsContent>
                </Tabs>
              </div>
            </>
          )}
        </div>
      )}

      <CreateWorkOrderDialog
        open={createOpen}
        onOpenChange={(v) => { setCreateOpen(v); if (!v) setCreateOrderId(null); }}
        defaultOrderId={createOrderId}
        onCreated={(newWo) => { loadList(); if (newWo?.id) setSelectedId(newWo.id); }}
      />

      {/* RM Issue / Return / Scrap Dialog */}
      <Dialog open={Boolean(rmDialog)} onOpenChange={(v) => !v && setRmDialog(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="wo-rm-modal">
          <DialogHeader>
            <DialogTitle>
              {rmDialog === "ISSUE" ? "Issue Raw Materials to Production" : rmDialog === "RETURN" ? "Return Unused Raw Materials to Store" : "Record Scrapped / Rejected Material"}
            </DialogTitle>
            <DialogDescription>{wo?.work_order_no} · {wo?.product_name}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitRmModal} className="space-y-3">
            <div className="overflow-x-auto border rounded-md">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/40 border-b text-left text-muted-foreground">
                    <th className="px-2 py-2">Material</th>
                    <th className="px-2 py-2 text-right">{rmDialog === "ISSUE" ? "Available" : "Returnable"}</th>
                    <th className="px-2 py-2 w-28 text-right">Qty</th>
                    {rmDialog === "SCRAP" && <th className="px-2 py-2">Defect / Reason</th>}
                  </tr>
                </thead>
                <tbody>
                  {rmLines.map((l, idx) => (
                    <tr key={idx} className="border-b last:border-0">
                      <td className="px-2 py-2">
                        {l.description ? (
                          <div><div className="font-medium">{l.description}</div><div className="font-mono text-[11px] text-muted-foreground">{l.item_code}</div></div>
                        ) : (
                          <Input placeholder="Description" value={l.description} onChange={(e) => setRmLines((p) => p.map((x, j) => (j === idx ? { ...x, description: e.target.value } : x)))} />
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular">{rmDialog === "ISSUE" ? (l.available ?? "—") : (l.returnable ?? "—")}</td>
                      <td className="px-2 py-2">
                        <Input type="number" min="0" step="any" value={l.qty} onChange={(e) => setRmLines((p) => p.map((x, j) => (j === idx ? { ...x, qty: e.target.value } : x)))} className="h-7 text-right" />
                      </td>
                      {rmDialog === "SCRAP" && (
                        <td className="px-2 py-2">
                          <Input placeholder="Defect reason" value={l.defect_reason} onChange={(e) => setRmLines((p) => p.map((x, j) => (j === idx ? { ...x, defect_reason: e.target.value } : x)))} className="h-7" />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Field label="Remarks"><Textarea rows={2} value={rmRemarks} onChange={(e) => setRmRemarks(e.target.value)} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRmDialog(null)}>Cancel</Button>
              <Button type="submit" disabled={rmBusy}>{rmBusy ? "Posting…" : "Post Transaction"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Production Batch Modal */}
      <Dialog open={batchOpen} onOpenChange={setBatchOpen}>
        <DialogContent className="sm:max-w-md" data-testid="wo-batch-modal">
          <DialogHeader><DialogTitle>Record Production Batch — {wo?.work_order_no}</DialogTitle></DialogHeader>
          <form onSubmit={submitBatch} className="space-y-3">
            <Field label="Completed Batch Quantity" required>
              <Input type="number" min="0.01" step="any" value={batchForm.completed_qty} onChange={(e) => setBatchForm((p) => ({ ...p, completed_qty: e.target.value }))} required />
            </Field>
            <Field label="Operator / Supervisor">
              <Input value={batchForm.operator_name} onChange={(e) => setBatchForm((p) => ({ ...p, operator_name: e.target.value }))} />
            </Field>
            <Field label="Remarks">
              <Textarea rows={2} value={batchForm.remarks} onChange={(e) => setBatchForm((p) => ({ ...p, remarks: e.target.value }))} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setBatchOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={batchBusy}>{batchBusy ? "Saving…" : "Record Batch"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* QA Inspection Modal */}
      <Dialog open={qcOpen} onOpenChange={setQcOpen}>
        <DialogContent className="sm:max-w-md" data-testid="wo-qc-modal">
          <DialogHeader>
            <DialogTitle>Quality Inspection — {wo?.work_order_no}</DialogTitle>
            <DialogDescription>Only QA-approved quantities can transfer into Finished Goods Inventory.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitQc} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Inspected Qty" required><Input type="number" min="1" step="any" value={qcForm.inspected_qty} onChange={(e) => setQcForm((p) => ({ ...p, inspected_qty: e.target.value }))} required /></Field>
              <Field label="Passed Qty" required><Input type="number" min="0" step="any" value={qcForm.passed_qty} onChange={(e) => setQcForm((p) => ({ ...p, passed_qty: e.target.value }))} required /></Field>
              <Field label="Rejected Qty"><Input type="number" min="0" step="any" value={qcForm.rejected_qty} onChange={(e) => setQcForm((p) => ({ ...p, rejected_qty: e.target.value }))} /></Field>
              <Field label="Rework Qty"><Input type="number" min="0" step="any" value={qcForm.rework_qty} onChange={(e) => setQcForm((p) => ({ ...p, rework_qty: e.target.value }))} /></Field>
            </div>
            <Field label="Inspection Notes"><Textarea rows={2} value={qcForm.remarks} onChange={(e) => setQcForm((p) => ({ ...p, remarks: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setQcOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={qcBusy}>{qcBusy ? "Saving…" : "Submit QA Decision"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* QA-Gated FG Transfer Modal */}
      <Dialog open={fgrOpen} onOpenChange={setFgrOpen}>
        <DialogContent className="sm:max-w-md" data-testid="wo-fgr-modal">
          <DialogHeader>
            <DialogTitle>Transfer Approved Goods to FG Inventory</DialogTitle>
            <DialogDescription>QA-approved units enter Finished Goods Inventory and notify Accounts.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitFgr} className="space-y-3">
            <Field label="Transfer Quantity" required>
              <Input type="number" min="0.01" step="any" value={fgrForm.accepted_qty} onChange={(e) => setFgrForm((p) => ({ ...p, accepted_qty: e.target.value }))} required />
            </Field>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Checkbox checked={fgrForm.auto_generate_serials} onCheckedChange={(v) => setFgrForm((p) => ({ ...p, auto_generate_serials: Boolean(v) }))} />
              Auto-generate unique Finished Product Serial Numbers
            </label>
            <Field label="Or Enter Specific Serial Numbers (comma or newline separated)">
              <Textarea rows={2} value={fgrForm.serial_numbers_text} onChange={(e) => setFgrForm((p) => ({ ...p, serial_numbers_text: e.target.value }))} placeholder="SN-001, SN-002" />
            </Field>
            <Field label="Remarks"><Textarea rows={2} value={fgrForm.remarks} onChange={(e) => setFgrForm((p) => ({ ...p, remarks: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFgrOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={fgrBusy}><CheckCircle2 className="h-3.5 w-3.5 mr-1" />{fgrBusy ? "Transferring…" : "Transfer to FG Inventory"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Mint Serials Modal */}
      <Dialog open={mintOpen} onOpenChange={setMintOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Mint Finished Product Serials</DialogTitle></DialogHeader>
          <form onSubmit={submitMint} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Count"><Input type="number" min="1" value={mintForm.count} onChange={(e) => setMintForm((p) => ({ ...p, count: e.target.value }))} /></Field>
              <Field label="Prefix (optional)"><Input value={mintForm.prefix} onChange={(e) => setMintForm((p) => ({ ...p, prefix: e.target.value }))} placeholder="e.g. AA-PCC" /></Field>
            </div>
            <Field label="Custom Serials (optional, overrides count)">
              <Textarea rows={2} value={mintForm.serial_numbers_text} onChange={(e) => setMintForm((p) => ({ ...p, serial_numbers_text: e.target.value }))} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMintOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={mintBusy}>Generate Serials</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Allocate Material Serial to FG Serial Modal */}
      <Dialog open={allocOpen} onOpenChange={setAllocOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Link Component Serial / Batch to FG Product</DialogTitle></DialogHeader>
          <form onSubmit={submitAlloc} className="space-y-3">
            <Field label="Finished Product Serial" required>
              <Select value={allocForm.product_serial_id} onValueChange={(v) => setAllocForm((p) => ({ ...p, product_serial_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Pick FG Serial" /></SelectTrigger>
                <SelectContent>
                  {(detail?.product_serials || []).map((ps) => (
                    <SelectItem key={ps.id} value={String(ps.id)}>{ps.serial_no} · {ps.product_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Material Serial / Batch" required>
              <Select value={allocForm.material_serial_id} onValueChange={(v) => setAllocForm((p) => ({ ...p, material_serial_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Pick Material Serial/Batch" /></SelectTrigger>
                <SelectContent>
                  {materialSerials.filter((m) => Number(m.available_qty || 0) > 0).map((m) => (
                    <SelectItem key={m.id} value={String(m.id)}>
                      {m.material_serial_number || m.batch_number} · {m.material_description} (Avail: {m.available_qty})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Qty Consumed" required>
              <Input type="number" min="0.01" step="any" value={allocForm.qty_consumed} onChange={(e) => setAllocForm((p) => ({ ...p, qty_consumed: e.target.value }))} required />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAllocOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={allocBusy}>Link Component</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
