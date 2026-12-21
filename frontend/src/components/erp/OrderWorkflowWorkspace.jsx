import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Boxes,
  ShoppingCart,
  PackageCheck,
  Landmark,
  Truck,
  Wrench,
  Calendar,
  Receipt,
  CheckCircle2,
  AlertTriangle,
  Upload,
  FileText,
  Download,
  Trash2,
  ExternalLink,
  Plus,
  Lock,
  ArrowRight,
  Clock,
  ShieldCheck,
  Factory,
  Hash,
  Award,
  Eye,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useMeta } from "@/lib/meta";
import { fmtDate, fmtDateTime, fmtBytes, fmtINR } from "@/lib/format";
import { formatCurrencyAmount } from "@/lib/orderCatalog";
import { StatusBadge, Field, KV } from "@/components/erp/common";
import SupportingDocPreviewDialog from "@/components/erp/SupportingDocPreviewDialog";
import { cn } from "@/lib/utils";

const VISIT_TYPES = ["PREVENTIVE", "BREAKDOWN", "INSPECTION"];

export function OrderWorkflowWorkspace({ order, summary, onRefresh }) {
  const { user, can } = useAuth();
  const meta = useMeta();
  const dept = String(user?.department?.code || "").toUpperCase();
  const isAdmin =
    dept === "ITA" ||
    dept === "MGT" ||
    ["System Administrator", "Managing Director"].includes(user?.role?.name) ||
    user?.role?.level === "ADMIN";

  const canStore = isAdmin || dept === "STR" || can("inventory.edit") || can("orders.edit");
  const canPurchase = isAdmin || dept === "PUR" || can("purchase_orders.edit");
  const canAccounts = isAdmin || dept === "ACC" || can("accounts.edit") || can("accounts.create");
  const canDispatch = isAdmin || dept === "DSP" || can("dispatch.create") || can("dispatch.edit");
  const canService = isAdmin || dept === "SRV" || can("amc.edit") || can("service.edit");
  const canProduction = isAdmin || dept === "PRD" || can("production.create") || can("production.edit");
  const canEngineering = isAdmin || dept === "ENG" || can("drawings.approve") || can("drawings.record_decision") || can("orders.approve");

  const wfType = summary?.workflow_type || "STANDARD";
  const cfg = summary?.workflow_config || {};
  const purchaseStages = cfg.purchase_stages || [
    "INDENT_RECEIVED",
    "RFQ_SENT",
    "VENDOR_QUOTES_RECEIVED",
    "VENDOR_FINALIZED",
    "PO_CREATED",
    "PO_APPROVED",
    "PO_RELEASED",
    "IN_TRANSIT",
    "PURCHASE_COMPLETED",
  ];
  const invoiceStages = cfg.invoice_stages || [
    "PENDING",
    "UNDER_VERIFICATION",
    "VERIFIED",
    "APPROVED",
    "GENERATED",
    "DISPATCH_RELEASED",
    "PARTIALLY_PAID",
    "FULLY_PAID",
    "CANCELLED",
  ];

  // Store & Engineering state
  const [partialInvOk, setPartialInvOk] = useState(Boolean(order?.partial_invoicing_approved));
  const [storeBusy, setStoreBusy] = useState(false);
  const [engBusy, setEngBusy] = useState(false);

  // GRN modal state
  const [grnPo, setGrnPo] = useState(null);
  const [grnLines, setGrnLines] = useState([]);
  const [grnMeta, setGrnMeta] = useState({ receipt_date: new Date().toISOString().slice(0, 10), challan_no: "", supplier_invoice_no: "", remarks: "" });
  const [grnFiles, setGrnFiles] = useState([]);
  const [grnBusy, setGrnBusy] = useState(false);

  // Accounts state
  const [advReq, setAdvReq] = useState(Boolean(summary?.requires_advance_payment));
  const [accPartialOk, setAccPartialOk] = useState(Boolean(order?.partial_invoicing_approved));
  const [accRemarks, setAccRemarks] = useState("");
  const [accBusy, setAccBusy] = useState(false);
  const [invOpen, setInvOpen] = useState(false);
  const [invForm, setInvForm] = useState({ subtotal: "", tax_amount: "", notes: "", workflow_status: "GENERATED" });

  // Dispatch Packing & Execution state
  const [packBusy, setPackBusy] = useState(false);
  const [packForm, setPackForm] = useState({ total_packages: "", net_weight_kg: "", gross_weight_kg: "", remarks: "" });
  const [dispOpen, setDispOpen] = useState(false);
  const [dispLines, setDispLines] = useState([]);
  const [dispMeta, setDispMeta] = useState({
    transporter: "",
    vehicle_no: "",
    lr_no: "",
    eway_bill_no: "",
    challan_no: "",
    total_packages: "",
    net_weight_kg: "",
    gross_weight_kg: "",
    serial_nos: "",
    remarks: "",
    override_gate: false,
    credit_override: false,
    credit_override_reason: "",
  });
  const [dispCreditGate, setDispCreditGate] = useState(null);
  const [dispFiles, setDispFiles] = useState([]);
  const [dispBusy, setDispBusy] = useState(false);
  const canCreditOverride = ["ACC", "MGT", "ITA"].includes(dept) || isAdmin;

  // Quick Manufacturing Work Order modal state
  const [woOpen, setWoOpen] = useState(false);
  const [woBoms, setWoBoms] = useState([]);
  const [woForm, setWoForm] = useState({ bom_id: "none", product_name: "", product_model: "", planned_qty: "1", target_date: "", remarks: "" });
  const [woBusy, setWoBusy] = useState(false);

  // AMC state
  const [amcUsers, setAmcUsers] = useState({ service_manager_id: "", assigned_engineer_id: "" });
  const [visitOpen, setVisitOpen] = useState(false);
  const [visitForm, setVisitForm] = useState({
    visit_type: "PREVENTIVE",
    scheduled_date: new Date().toISOString().slice(0, 10),
    completed_date: new Date().toISOString().slice(0, 10),
    engineer_id: "",
    technician_notes: "",
    customer_signoff: "",
    status: "COMPLETED",
  });
  const [visitFiles, setVisitFiles] = useState([]);
  const [billOpen, setBillOpen] = useState(false);
  const [billForm, setBillForm] = useState({ milestone_label: "", due_date: new Date().toISOString().slice(0, 10), amount: "", remarks: "" });
  const [amcBusy, setAmcBusy] = useState(false);

  // Supporting Docs state
  const [supStage, setSupStage] = useState("ORDER");
  const [supTitle, setSupTitle] = useState("");
  const [supRemarks, setSupRemarks] = useState("");
  const [supUploading, setSupUploading] = useState(false);
  const [previewSupDoc, setPreviewSupDoc] = useState(null);

  useEffect(() => {
    setAdvReq(Boolean(summary?.requires_advance_payment));
    setPartialInvOk(Boolean(order?.partial_invoicing_approved));
    setAccPartialOk(Boolean(order?.partial_invoicing_approved));
    if (summary?.packing_details) {
      setPackForm({
        total_packages: summary.packing_details.total_packages != null ? String(summary.packing_details.total_packages) : "",
        net_weight_kg: summary.packing_details.net_weight_kg != null ? String(summary.packing_details.net_weight_kg) : "",
        gross_weight_kg: summary.packing_details.gross_weight_kg != null ? String(summary.packing_details.gross_weight_kg) : "",
        remarks: summary.packing_details.remarks || "",
      });
    }
    if (summary?.amc_contract) {
      setAmcUsers({
        service_manager_id: summary.amc_contract.service_manager_id ? String(summary.amc_contract.service_manager_id) : "",
        assigned_engineer_id: summary.amc_contract.assigned_engineer_id ? String(summary.amc_contract.assigned_engineer_id) : "",
      });
    }
  }, [order, summary]);

  const stock = summary?.stock_status;
  const stockLines = stock?.items || stock?.lines || [];
  const totalReservedForOrder = stock?.total_reserved_for_order ?? stock?.total_reserved ?? 0;
  const prs = summary?.purchase_requisitions || [];
  const pos = summary?.purchase_orders || [];
  const grns = summary?.grns || [];
  const invoices = summary?.invoices || [];
  const dispatches = summary?.dispatch_notes || [];
  const amc = summary?.amc_contract || null;
  const visits = summary?.amc_visits || [];
  const billingSchedules = summary?.amc_billing_schedules || [];
  const supDocs = summary?.supporting_documents || [];
  const wfHistory = summary?.workflow_history || [];
  const workOrders = summary?.manufacturing_work_orders || [];
  const materialIssues = summary?.material_issues || [];
  const productionBatches = summary?.production_batches || [];
  const qualityInspections = summary?.quality_inspections || [];
  const fgReceipts = summary?.finished_goods_receipts || [];
  const productSerials = summary?.product_serials || [];
  const poSoAllocations = summary?.po_so_allocations || [];
  const packingLists = summary?.packing_lists || [];
  const warrantyCerts = summary?.warranty_certificates || [];
  const orderCurr = order?.order_currency || order?.currency || "INR";

  // Engineering Drawing Gate Action
  const runApproveDrawings = async () => {
    setEngBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/approve-drawings`, {
        remarks: "Engineering drawings approved and released to Stores & Production",
      });
      toast.success(`Drawing approved — ${order.order_no} moved to Stores & Production dashboards`);
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setEngBusy(false); }
  };

  // Store Actions
  const runReserve = async () => {
    setStoreBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/reserve-stock`, { remarks: "Reserved stock from Store panel" });
      toast.success("Available stock reserved for this Trading order");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setStoreBusy(false); }
  };

  const runRelease = async () => {
    setStoreBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/release-reservations`, { remarks: "Released reservation from Store panel" });
      toast.success("Stock reservations released");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setStoreBusy(false); }
  };

  const runGeneratePr = async () => {
    setStoreBusy(true);
    try {
      const r = await api.post(`/workflow/orders/${order.id}/generate-pr`, { remarks: "Shortage PR generated by Store" });
      toast.success(`Shortage Purchase Requisition ${r.data?.pr?.pr_no || ""} created and routed to Purchase`);
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setStoreBusy(false); }
  };

  const runStoreReady = async () => {
    setStoreBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/issue-to-dispatch`, {
        partial_invoicing_approved: partialInvOk,
        remarks: partialInvOk ? "Store issued available material (partial) to Dispatch" : "Store issued full received/reserved material to Dispatch for packing",
      });
      toast.success("Material issued to Dispatch team for packing");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setStoreBusy(false); }
  };

  const runConfirmPackingReady = async (e) => {
    e?.preventDefault?.();
    setPackBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/confirm-packing`, {
        total_packages: packForm.total_packages !== "" ? Number(packForm.total_packages) : undefined,
        net_weight_kg: packForm.net_weight_kg !== "" ? Number(packForm.net_weight_kg) : undefined,
        gross_weight_kg: packForm.gross_weight_kg !== "" ? Number(packForm.gross_weight_kg) : undefined,
        remarks: packForm.remarks || "Material packed and confirmed ready for dispatch",
      });
      toast.success("Packing confirmed — order moved to Accounts for invoicing");
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setPackBusy(false); }
  };

  // Purchase / GRN Actions
  const updatePoStage = async (poId, nextStage) => {
    try {
      await api.put(`/workflow/purchase-orders/${poId}/stage`, { workflow_stage: nextStage });
      toast.success(`PO stage updated to ${nextStage.replace(/_/g, " ")}`);
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); }
  };

  const openGrnModal = (po) => {
    const items = (po.items || []).map((it, idx) => {
      const ordered = Number(it.qty ?? it.quantity ?? 0);
      const alreadyRec = Number(it.received_quantity || 0);
      const pending = Math.max(0, ordered - alreadyRec);
      return {
        po_item_index: idx,
        inventory_item_id: it.inventory_item_id || it.item_id || null,
        item_code: it.item_code || "",
        description: it.description,
        ordered_qty: ordered,
        received_qty: pending,
        accepted_qty: pending,
        rejected_qty: 0,
        unit: it.unit || "Nos",
      };
    });
    setGrnLines(items);
    setGrnMeta({ receipt_date: new Date().toISOString().slice(0, 10), challan_no: "", supplier_invoice_no: "", remarks: "" });
    setGrnFiles([]);
    setGrnPo(po);
  };

  const submitGrn = async (e) => {
    e.preventDefault();
    if (!grnPo) return;
    setGrnBusy(true);
    try {
      const fd = new FormData();
      fd.append("receipt_date", grnMeta.receipt_date);
      fd.append("challan_no", grnMeta.challan_no);
      fd.append("supplier_invoice_no", grnMeta.supplier_invoice_no);
      fd.append("remarks", grnMeta.remarks);
      fd.append("items", JSON.stringify(grnLines.filter((l) => Number(l.received_qty) > 0)));
      for (const f of grnFiles) fd.append("files", f);
      const r = await api.post(`/workflow/purchase-orders/${grnPo.id}/grn`, fd);
      toast.success(`GRN ${r.data?.grn?.grn_no || ""} posted and inventory updated`);
      setGrnPo(null);
      await onRefresh?.();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setGrnBusy(false);
    }
  };

  // Accounts Actions
  const saveCommercialVerify = async () => {
    setAccBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/verify-commercials`, {
        requires_advance_payment: advReq,
        partial_invoicing_approved: accPartialOk,
        remarks: accRemarks || "Commercial terms verified by Accounts",
      });
      toast.success("Commercial verification updated");
      setAccRemarks("");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setAccBusy(false); }
  };

  const openNewInvoice = () => {
    const basic = Number(order.basic_value ?? order.total_order_value ?? order.order_value ?? 0);
    const tax = Number(order.tax_amount ?? 0);
    setInvForm({
      subtotal: String(basic),
      tax_amount: String(tax),
      notes: `Invoice against ${order.order_no}`,
      workflow_status: "GENERATED",
    });
    setInvOpen(true);
  };

  const createWorkflowInvoice = async (e) => {
    e.preventDefault();
    setAccBusy(true);
    try {
      const subtotal = Number(invForm.subtotal || 0);
      const tax_amount = Number(invForm.tax_amount || 0);
      const r = await api.post(`/workflow/orders/${order.id}/invoices`, {
        subtotal,
        tax_amount,
        grand_total: subtotal + tax_amount,
        notes: invForm.notes,
        workflow_status: invForm.workflow_status,
      });
      toast.success(`Invoice ${r.data?.invoice?.invoice_no || ""} created`);
      setInvOpen(false);
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setAccBusy(false); }
  };

  const changeInvoiceStage = async (invId, nextStage) => {
    try {
      await api.put(`/workflow/invoices/${invId}/stage`, { workflow_status: nextStage });
      toast.success(`Invoice stage updated to ${nextStage.replace(/_/g, " ")}`);
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); }
  };

  // Dispatch Actions
  const openDispatchDialog = () => {
    const rows = (stockLines.length > 0 ? stockLines : (order.items || []).map((it) => ({
      order_item_id: it.id,
      inventory_item_id: it.inventory_item_id || null,
      item_code: it.item_code || "",
      description: it.description,
      unit: it.unit || "Nos",
      required_qty: Number(it.qty ?? it.quantity ?? 0),
      dispatched_qty: 0,
      remaining_to_dispatch: Number(it.qty ?? it.quantity ?? 0),
    }))).map((it) => ({
      order_item_id: it.order_item_id,
      inventory_item_id: it.inventory_item_id,
      item_code: it.item_code,
      description: it.description || it.material_description,
      unit: it.unit,
      remaining: Number(it.remaining_to_dispatch ?? it.remaining_needed ?? it.required_qty ?? 0),
      qty: Number(it.remaining_to_dispatch ?? it.remaining_needed ?? it.required_qty ?? 0),
    }));
    setDispLines(rows);
    const availSer = (summary?.product_serials || [])
      .filter((s) => ["IN_FG_STOCK", "RESERVED"].includes(s.status))
      .map((s) => s.serial_no)
      .join(", ");
    const pd = summary?.packing_details || {};
    setDispMeta({
      transporter: "",
      vehicle_no: "",
      lr_no: "",
      eway_bill_no: "",
      challan_no: "",
      total_packages: pd.total_packages != null ? String(pd.total_packages) : String(Math.max(1, rows.length)),
      net_weight_kg: pd.net_weight_kg != null ? String(pd.net_weight_kg) : "",
      gross_weight_kg: pd.gross_weight_kg != null ? String(pd.gross_weight_kg) : "",
      serial_nos: availSer,
      remarks: "",
      override_gate: false,
      credit_override: false,
      credit_override_reason: "",
    });
    setDispCreditGate(null);
    if (order?.customer_id) {
      api.get(`/controls/customers/${order.customer_id}/credit-status`).then((r) => setDispCreditGate(r.data)).catch(() => setDispCreditGate(null));
    }
    setDispFiles([]);
    setDispOpen(true);
  };

  const submitDispatch = async (e) => {
    e.preventDefault();
    const lines = dispLines.filter((l) => Number(l.qty) > 0);
    if (!lines.length) { toast.error("Enter at least one quantity > 0 to dispatch"); return; }
    setDispBusy(true);
    try {
      const fd = new FormData();
      fd.append("transporter", dispMeta.transporter);
      fd.append("vehicle_no", dispMeta.vehicle_no);
      fd.append("lr_no", dispMeta.lr_no);
      fd.append("eway_bill_no", dispMeta.eway_bill_no);
      fd.append("challan_no", dispMeta.challan_no);
      if (dispMeta.total_packages) fd.append("total_packages", dispMeta.total_packages);
      if (dispMeta.net_weight_kg) fd.append("net_weight_kg", dispMeta.net_weight_kg);
      if (dispMeta.gross_weight_kg) fd.append("gross_weight_kg", dispMeta.gross_weight_kg);
      if (dispMeta.serial_nos && dispMeta.serial_nos.trim()) fd.append("serial_nos", dispMeta.serial_nos.trim());
      fd.append("remarks", dispMeta.remarks);
      if (dispMeta.override_gate) fd.append("override_gate", "true");
      if (dispMeta.credit_override) {
        fd.append("credit_override", "true");
        fd.append("credit_override_reason", dispMeta.credit_override_reason || "");
      }
      fd.append("items", JSON.stringify(lines.map((l) => ({
        order_item_id: l.order_item_id,
        inventory_item_id: l.inventory_item_id,
        item_code: l.item_code,
        description: l.description,
        unit: l.unit,
        qty: Number(l.qty),
      }))));
      for (const f of dispFiles) fd.append("files", f);
      const r = await api.post(`/workflow/orders/${order.id}/dispatch`, fd);
      toast.success(`Dispatch ${r.data?.dispatch_note?.dn_no || ""} completed`);
      setDispOpen(false);
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setDispBusy(false); }
  };

  // Manufacturing quick WO actions
  const openQuickWoModal = async () => {
    try {
      const r = await api.get("/boms");
      setWoBoms(Array.isArray(r.data) ? r.data : r.data?.items || []);
    } catch {
      setWoBoms([]);
    }
    const firstItem = (order.items || [])[0];
    setWoForm({
      bom_id: "none",
      product_name: firstItem?.description || order.project_name || "",
      product_model: firstItem?.item_code || "",
      planned_qty: String(firstItem?.qty || 1),
      target_date: order.delivery_date || "",
      remarks: "",
    });
    setWoOpen(true);
  };

  const submitQuickWo = async (e) => {
    e.preventDefault();
    setWoBusy(true);
    try {
      const r = await api.post("/manufacturing/work-orders", {
        order_id: order.id,
        bom_id: woForm.bom_id && woForm.bom_id !== "none" ? Number(woForm.bom_id) : null,
        product_name: woForm.product_name.trim() || undefined,
        product_model: woForm.product_model.trim() || undefined,
        planned_qty: Number(woForm.planned_qty || 1),
        target_date: woForm.target_date || undefined,
        remarks: woForm.remarks,
      });
      toast.success(`Manufacturing Work Order ${r.data?.work_order?.work_order_no || ""} created`);
      setWoOpen(false);
      await onRefresh?.();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setWoBusy(false);
    }
  };

  // AMC Actions
  const ensureAmc = async () => {
    setAmcBusy(true);
    try {
      await api.post(`/workflow/orders/${order.id}/amc-contract`, {});
      toast.success("AMC contract activated / synced");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setAmcBusy(false); }
  };

  const saveAmcResources = async () => {
    if (!amc) return;
    setAmcBusy(true);
    try {
      await api.put(`/workflow/amc/${amc.id}/assign`, {
        service_manager_id: amcUsers.service_manager_id ? Number(amcUsers.service_manager_id) : null,
        assigned_engineer_id: amcUsers.assigned_engineer_id ? Number(amcUsers.assigned_engineer_id) : null,
      });
      toast.success("Service manager & engineer assigned");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setAmcBusy(false); }
  };

  const generateSchedule = async () => {
    if (!amc) return;
    setAmcBusy(true);
    try {
      await api.post(`/workflow/amc/${amc.id}/generate-schedule`, {});
      toast.success("PM visit & periodic billing schedules generated");
      await onRefresh?.();
    } catch (e) { toast.error(errText(e)); } finally { setAmcBusy(false); }
  };

  const submitVisit = async (e) => {
    e.preventDefault();
    if (!amc) return;
    setAmcBusy(true);
    try {
      const fd = new FormData();
      Object.entries(visitForm).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") fd.append(k, String(v)); });
      for (const f of visitFiles) fd.append("files", f);
      await api.post(`/workflow/amc/${amc.id}/visits`, fd);
      toast.success("Service visit recorded");
      setVisitOpen(false);
      setVisitFiles([]);
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setAmcBusy(false); }
  };

  const submitBillingMilestone = async (e) => {
    e.preventDefault();
    if (!amc) return;
    setAmcBusy(true);
    try {
      await api.post(`/workflow/amc/${amc.id}/billing-schedules`, {
        milestone_label: billForm.milestone_label || "Periodic AMC Billing",
        due_date: billForm.due_date,
        amount: Number(billForm.amount || 0),
        remarks: billForm.remarks,
      });
      toast.success("Billing milestone added");
      setBillOpen(false);
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setAmcBusy(false); }
  };

  const triggerAmcInvoice = async (milestoneId) => {
    setAmcBusy(true);
    try {
      const r = await api.post(`/workflow/amc/billing-schedules/${milestoneId}/trigger-invoice`, {});
      toast.success(`Invoice ${r.data?.invoice?.invoice_no || ""} handed to Accounts`);
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setAmcBusy(false); }
  };

  const closeAmc = async () => {
    if (!amc) return;
    setAmcBusy(true);
    try {
      await api.post(`/workflow/amc/${amc.id}/close`, { remarks: "AMC contract closed on completion" });
      toast.success("AMC contract closed & Order marked Completed");
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setAmcBusy(false); }
  };

  // Supporting docs upload
  const handleSupUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setSupUploading(true);
    try {
      const fd = new FormData();
      fd.append("module_stage", supStage);
      fd.append("title", supTitle || files[0].name);
      fd.append("remarks", supRemarks);
      for (const f of files) fd.append("files", f);
      await api.post(`/orders/${order.id}/supporting-documents`, fd);
      toast.success(`${files.length} supporting file(s) uploaded`);
      setSupTitle("");
      setSupRemarks("");
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); } finally { setSupUploading(false); }
  };

  const deleteSupDoc = async (docId) => {
    try {
      await api.delete(`/order-supporting-documents/${docId}`);
      toast.success("Attachment deleted");
      await onRefresh?.();
    } catch (err) { toast.error(errText(err)); }
  };

  const serviceStaff = (meta?.users || []).filter((u) => ["SRV", "MGT", "ENG"].includes(u.department));
  const hasApprovedInvoice = invoices.some((i) => !["PENDING", "CANCELLED"].includes(i.workflow_status || i.status));
  const hasPaidInvoice = invoices.some((i) => i.status === "PAID" || i.workflow_status === "FULLY_PAID");
  const dispatchBlockedByAdvance = summary?.requires_advance_payment && !hasPaidInvoice;
  const remainingDispatchTotal = stockLines.reduce((s, it) => s + Number(it.remaining_to_dispatch ?? it.remaining_needed ?? 0), 0);

  return (
    <div className="space-y-6" data-testid="order-workflow-workspace">
      {order.status === "DRAFT" || order.status === "SUBMITTED" || order.status === "RETURNED_FOR_CORRECTION" ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <Clock className="h-4 w-4 shrink-0" />
          <span>
            Order status is <b>{order.status.replace(/_/g, " ")}</b>. Department execution unlocks automatically upon order approval ({wfType === "TRADING" ? "routes to Store -> Issue to Dispatch -> Packing Confirmation -> Accounts Invoice -> Dispatch" : wfType === "MANUFACTURING" ? "routes to Engineering for drawing approval, then automatically moves to Stores & Production" : wfType === "AMC" ? "routes to Service & creates AMC contract" : "standard execution"}).
          </span>
        </div>
      ) : null}

      {/* ================= TRADING WORKFLOW ================= */}
      {wfType === "TRADING" && (
        <div className="space-y-6">
          {/* STEP 1: STORE */}
          <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-trading-store-section">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Boxes className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <span>Step 1 — Store Department: Stock Check, GRN Receipt &amp; Issue to Dispatch</span>
                    {summary?.material_issued_to_dispatch && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" />Issued to Dispatch
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">Reserve stock or receive against PO/GRN, then issue material to Dispatch team for packing</div>
                </div>
              </div>
              {canStore && !["DRAFT", "SUBMITTED", "REJECTED", "CANCELLED", "COMPLETED"].includes(order.status) && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" disabled={storeBusy} onClick={runReserve} data-testid="wf-reserve-stock-btn">
                    Reserve Available Stock
                  </Button>
                  {totalReservedForOrder > 0 && (
                    <Button size="sm" variant="ghost" disabled={storeBusy} onClick={runRelease} data-testid="wf-release-stock-btn">
                      Release Reservations
                    </Button>
                  )}
                  {(stock?.total_shortage || 0) > 0 && (
                    <Button size="sm" variant="secondary" disabled={storeBusy} onClick={runGeneratePr} data-testid="wf-generate-pr-btn">
                      <ShoppingCart className="h-3.5 w-3.5 mr-1.5" />Raise Shortage PR
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={storeBusy || ((stock?.total_shortage || 0) > 0 && !partialInvOk)}
                    onClick={runStoreReady}
                    data-testid="wf-store-ready-btn"
                  >
                    <ArrowRight className="h-3.5 w-3.5 mr-1.5" />
                    {summary?.material_issued_to_dispatch ? "Re-issue to Dispatch" : "Issue Material to Dispatch"}
                  </Button>
                </div>
              )}
            </div>
            <div className="p-4 space-y-3">
              {canStore && (stock?.total_shortage || 0) > 0 && (
                <label className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded px-3 py-2 cursor-pointer w-fit">
                  <Checkbox checked={partialInvOk} onCheckedChange={(v) => setPartialInvOk(Boolean(v))} data-testid="wf-partial-inv-checkbox" />
                  Approve partial issue / invoicing while shortage material is still in procurement
                </label>
              )}
              <div className="overflow-x-auto border rounded-md">
                <table className="w-full text-xs min-w-[820px]" data-testid="wf-store-stock-table">
                  <thead>
                    <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                      <th className="px-3 py-2">Item Code</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2 text-right">Required</th>
                      <th className="px-3 py-2 text-right">Physical</th>
                      <th className="px-3 py-2 text-right">Total Reserved</th>
                      <th className="px-3 py-2 text-right">Available Balance</th>
                      <th className="px-3 py-2 text-right">Reserved / GRN</th>
                      <th className="px-3 py-2 text-right">Shortage</th>
                      <th className="px-3 py-2 text-right">Dispatched</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stockLines.map((it, idx) => {
                      const resOrder = it.reserved_for_order ?? it.reserved_for_this_order ?? 0;
                      const totRes = it.total_reserved_stock ?? it.reserved_stock ?? 0;
                      return (
                        <tr key={it.order_item_id || idx} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono">{it.item_code || "UNLINKED"}</td>
                          <td className="px-3 py-2 font-medium">{it.description || it.material_description}</td>
                          <td className="px-3 py-2 text-right tabular">{it.required_qty} {it.unit}</td>
                          <td className="px-3 py-2 text-right tabular">{it.physical_stock}</td>
                          <td className="px-3 py-2 text-right tabular">{totRes}</td>
                          <td className={cn("px-3 py-2 text-right tabular font-semibold", it.available_balance > 0 ? "text-emerald-700" : "text-muted-foreground")}>
                            {it.available_balance}
                          </td>
                          <td className="px-3 py-2 text-right tabular font-semibold text-sky-700">
                            {resOrder}
                            {!it.inventory_item_id && Number(it.grn_received_qty || 0) > 0 && (
                              <span className="ml-1 text-[10px] font-normal text-emerald-700">(GRN: {it.grn_received_qty})</span>
                            )}
                          </td>
                          <td className={cn("px-3 py-2 text-right tabular font-semibold", it.shortage_qty > 0 ? "text-amber-700" : "text-emerald-700")}>
                            {it.shortage_qty}
                          </td>
                          <td className="px-3 py-2 text-right tabular">{it.dispatched_qty}</td>
                        </tr>
                      );
                    })}
                    {stockLines.length === 0 && (
                      <tr><td colSpan={9} className="px-3 py-4 text-center text-muted-foreground">No order line items found.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* STEP 2 & 3: PURCHASE & MATERIAL RECEIPT (GRN) */}
          <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-trading-purchase-grn-section">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Step 2 &amp; 3 — Purchase Requisitions, POs &amp; Material Receipt (GRN)</div>
                  <div className="text-xs text-muted-foreground">Multiple POs and partial GRNs supported · Accepted GRN qty automatically increments Inventory &amp; allocates to order</div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild><Link to="/purchase/requisitions">All PRs ({prs.length})</Link></Button>
                <Button size="sm" variant="outline" asChild><Link to="/purchase/orders">All POs ({pos.length})</Link></Button>
              </div>
            </div>
            <div className="p-4 space-y-4">
              {prs.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Linked Purchase Requisitions</div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {prs.map((pr) => (
                      <div key={pr.id} className="border rounded-md p-2.5 text-xs flex items-center justify-between bg-slate-50/50">
                        <div>
                          <div className="font-mono font-semibold">{pr.pr_no}</div>
                          <div className="text-muted-foreground">{(pr.items || []).length} shortage line(s) · {fmtDate(pr.pr_date)}</div>
                        </div>
                        <StatusBadge status={pr.workflow_stage || pr.status} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Linked Purchase Orders ({pos.length})</div>
                {pos.length === 0 ? (
                  <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">
                    No Purchase Orders linked to this order yet. Convert a shortage PR or create a PO linked to {order.order_no}.
                  </div>
                ) : (
                  <div className="overflow-x-auto border rounded-md">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                          <th className="px-3 py-2">PO No</th>
                          <th className="px-3 py-2">Vendor</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Purchase Stage</th>
                          <th className="px-3 py-2">PO Status</th>
                          <th className="px-3 py-2 text-right">GRN Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pos.map((po) => (
                          <tr key={po.id} className="border-b last:border-0" data-testid={`wf-po-row-${po.id}`}>
                            <td className="px-3 py-2 font-mono font-semibold">{po.po_no}</td>
                            <td className="px-3 py-2">{po.vendor_name || `Vendor #${po.vendor_id}`}</td>
                            <td className="px-3 py-2">{fmtDate(po.po_date)}</td>
                            <td className="px-3 py-2">
                              {canPurchase ? (
                                <Select value={po.workflow_stage || "PO_CREATED"} onValueChange={(v) => updatePoStage(po.id, v)}>
                                  <SelectTrigger className="h-7 text-xs w-52" data-testid={`wf-po-stage-${po.id}`}><SelectValue /></SelectTrigger>
                                  <SelectContent>{purchaseStages.map((st) => <SelectItem key={st} value={st}>{st.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                                </Select>
                              ) : (
                                <StatusBadge status={po.workflow_stage || po.status} />
                              )}
                            </td>
                            <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                            <td className="px-3 py-2 text-right">
                              {canStore && po.status !== "RECEIVED" && (
                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openGrnModal(po)} data-testid={`wf-open-grn-${po.id}`}>
                                  <PackageCheck className="h-3.5 w-3.5 mr-1" />Post GRN
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {grns.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Goods Receipt Notes ({grns.length})</div>
                  <div className="overflow-x-auto border rounded-md">
                    <table className="w-full text-xs" data-testid="wf-grn-table">
                      <thead>
                        <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                          <th className="px-3 py-2">GRN No</th>
                          <th className="px-3 py-2">PO No</th>
                          <th className="px-3 py-2">Receipt Date</th>
                          <th className="px-3 py-2">Challan / Supplier Inv</th>
                          <th className="px-3 py-2">Inspection</th>
                          <th className="px-3 py-2 text-right">Accepted Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {grns.map((g) => {
                          const lines = g.items || g.lines || [];
                          const acc = lines.reduce((s, l) => s + Number(l.accepted_qty ?? l.quantity ?? 0), 0);
                          return (
                            <tr key={g.id} className="border-b last:border-0">
                              <td className="px-3 py-2 font-mono font-semibold">{g.grn_no}</td>
                              <td className="px-3 py-2 font-mono">{g.po_no}</td>
                              <td className="px-3 py-2">{fmtDate(g.receipt_date || g.received_date)}</td>
                              <td className="px-3 py-2">{[g.challan_no, g.supplier_invoice_no].filter(Boolean).join(" / ") || "—"}</td>
                              <td className="px-3 py-2"><StatusBadge status={g.inspection_status || "ACCEPTED"} /></td>
                              <td className="px-3 py-2 text-right tabular font-semibold">{acc}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* STEP 3b: DISPATCH PACKING & READY FOR DISPATCH CONFIRMATION */}
          <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-trading-packing-section">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PackageCheck className={cn("h-4 w-4", summary?.packing_confirmed ? "text-emerald-600" : "text-primary")} />
                <div>
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <span>Step 3b — Dispatch Team: Material Packing &amp; Ready for Dispatch</span>
                    {summary?.packing_confirmed && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" />Packed &amp; Ready Confirmed
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Store issues material to Dispatch → Dispatch packs material and confirms Ready for Dispatch → Accounts proceeds with invoicing
                  </div>
                </div>
              </div>
            </div>
            <div className="p-4 space-y-3">
              {!summary?.material_issued_to_dispatch ? (
                <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
                  <Clock className="h-4 w-4 shrink-0" />
                  <span>Waiting for Store to complete stock/GRN check and click <b>Issue Material to Dispatch</b> in Step 1.</span>
                </div>
              ) : summary?.packing_confirmed ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                    <span>
                      Material packed &amp; confirmed ready for dispatch
                      {summary.packing_confirmed_at ? ` on ${fmtDateTime(summary.packing_confirmed_at)}` : ""}.
                      {summary.packing_details?.total_packages ? ` · Packages: ${summary.packing_details.total_packages}` : ""}
                      {summary.packing_details?.gross_weight_kg ? ` · Gross Wt: ${summary.packing_details.gross_weight_kg} kg` : ""}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900 flex items-center gap-2">
                  <PackageCheck className="h-4 w-4 shrink-0" />
                  <span>Material has been issued by Store. Pack the items and confirm <b>Ready for Dispatch</b> to unlock Accounts invoicing.</span>
                </div>
              )}

              {canDispatch && !["DRAFT", "SUBMITTED", "REJECTED", "CANCELLED", "COMPLETED"].includes(order.status) && summary?.material_issued_to_dispatch && (
                <form onSubmit={runConfirmPackingReady} className="grid sm:grid-cols-5 gap-3 items-end border rounded-md p-3 bg-slate-50/50">
                  <Field label="Total Packages">
                    <Input
                      type="number"
                      min="1"
                      placeholder="e.g. 1"
                      value={packForm.total_packages}
                      onChange={(e) => setPackForm((p) => ({ ...p, total_packages: e.target.value }))}
                      className="h-8 text-xs"
                      data-testid="wf-pack-packages-input"
                    />
                  </Field>
                  <Field label="Net Weight (kg)">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Optional"
                      value={packForm.net_weight_kg}
                      onChange={(e) => setPackForm((p) => ({ ...p, net_weight_kg: e.target.value }))}
                      className="h-8 text-xs"
                      data-testid="wf-pack-netwt-input"
                    />
                  </Field>
                  <Field label="Gross Weight (kg)">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Optional"
                      value={packForm.gross_weight_kg}
                      onChange={(e) => setPackForm((p) => ({ ...p, gross_weight_kg: e.target.value }))}
                      className="h-8 text-xs"
                      data-testid="wf-pack-grosswt-input"
                    />
                  </Field>
                  <Field label="Packing Remarks">
                    <Input
                      placeholder="Box / pallet / seal details…"
                      value={packForm.remarks}
                      onChange={(e) => setPackForm((p) => ({ ...p, remarks: e.target.value }))}
                      className="h-8 text-xs"
                      data-testid="wf-pack-remarks-input"
                    />
                  </Field>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={packBusy || !summary?.material_issued_to_dispatch}
                    data-testid="wf-confirm-packing-btn"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                    {summary?.packing_confirmed ? "Update Packing Ready" : "Confirm Packed & Ready for Dispatch"}
                  </Button>
                </form>
              )}
            </div>
          </div>

          {/* STEP 4 & 5: ACCOUNTS & INVOICING */}
          <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-trading-accounts-section">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Step 4 — Accounts Verification, Credit/Advance Rule &amp; Invoicing</div>
                  <div className="text-xs text-muted-foreground">Accounts proceeds for invoice after Dispatch confirms material ready · Advance-required orders block Dispatch until paid</div>
                </div>
              </div>
              {canAccounts && (
                <Button
                  size="sm"
                  disabled={!summary?.packing_confirmed}
                  onClick={openNewInvoice}
                  data-testid="wf-create-invoice-btn"
                  title={!summary?.packing_confirmed ? "Dispatch must confirm Packed & Ready for Dispatch first" : "Create Invoice"}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />Create Invoice
                </Button>
              )}
            </div>
            <div className="p-4 space-y-4">
              {!summary?.packing_confirmed && (
                <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2" data-testid="wf-accounts-packing-lock">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>Accounts Invoicing Locked: Dispatch team must confirm material is packed &amp; ready for dispatch in Step 3b before invoicing.</span>
                </div>
              )}
              {canAccounts && (
                <div className="border rounded-md p-3 bg-slate-50/50 grid md:grid-cols-3 gap-3 items-end">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={advReq} onCheckedChange={(v) => setAdvReq(Boolean(v))} data-testid="wf-advance-req-checkbox" />
                    <span>Require 100% Advance Payment Before Dispatch (unchecked = Credit Order)</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={accPartialOk} onCheckedChange={(v) => setAccPartialOk(Boolean(v))} data-testid="wf-acc-partial-checkbox" />
                    <span>Allow Partial Invoicing / Dispatch</span>
                  </label>
                  <div className="flex gap-2">
                    <Input placeholder="Commercial verification remarks…" value={accRemarks} onChange={(e) => setAccRemarks(e.target.value)} className="h-8 text-xs" />
                    <Button size="sm" variant="outline" disabled={accBusy} onClick={saveCommercialVerify} data-testid="wf-verify-commercials-btn">
                      Verify
                    </Button>
                  </div>
                </div>
              )}

              {invoices.length === 0 ? (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">
                  No invoices created for this order yet.
                </div>
              ) : (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs" data-testid="wf-invoices-table">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">Invoice No</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2 text-right">Grand Total</th>
                        <th className="px-3 py-2 text-right">Paid</th>
                        <th className="px-3 py-2">Payment Status</th>
                        <th className="px-3 py-2">Invoice Workflow Stage</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr key={inv.id} className="border-b last:border-0" data-testid={`wf-invoice-row-${inv.id}`}>
                          <td className="px-3 py-2 font-mono font-semibold">{inv.invoice_no}</td>
                          <td className="px-3 py-2">{fmtDate(inv.invoice_date)}</td>
                          <td className="px-3 py-2 text-right tabular font-semibold">{formatCurrencyAmount(inv.currency || orderCurr, inv.grand_total)}</td>
                          <td className="px-3 py-2 text-right tabular">{formatCurrencyAmount(inv.currency || orderCurr, inv.received_amount ?? inv.paid_amount ?? 0)}</td>
                          <td className="px-3 py-2"><StatusBadge status={inv.status} /></td>
                          <td className="px-3 py-2">
                            {canAccounts ? (
                              <Select value={inv.workflow_status || "PENDING"} onValueChange={(v) => changeInvoiceStage(inv.id, v)}>
                                <SelectTrigger className="h-7 text-xs w-48" data-testid={`wf-inv-stage-${inv.id}`}><SelectValue /></SelectTrigger>
                                <SelectContent>{invoiceStages.map((st) => <SelectItem key={st} value={st}>{st.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                              </Select>
                            ) : (
                              <StatusBadge status={inv.workflow_status || inv.status} />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* STEP 6 & 7: DISPATCH & COMPLETION */}
          <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-trading-dispatch-section">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Step 5 &amp; 6 — Dispatch Execution &amp; Order Completion</div>
                  <div className="text-xs text-muted-foreground">Deducts reserved/physical stock atomically, blocks negative stock, and completes order at 100% dispatch</div>
                </div>
              </div>
              {canDispatch && remainingDispatchTotal > 0 && (
                <Button size="sm" onClick={openDispatchDialog} data-testid="wf-execute-dispatch-btn">
                  <Truck className="h-3.5 w-3.5 mr-1.5" />Execute Dispatch
                </Button>
              )}
            </div>
            <div className="p-4 space-y-3">
              {dispatchBlockedByAdvance && (
                <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>Advance payment required before dispatch: record full payment in Accounts (or use Management override inside Dispatch modal).</span>
                </div>
              )}
              {cfg.trading_require_invoice_before_dispatch !== false && !hasApprovedInvoice && (
                <div className="rounded-md border border-sky-200 bg-sky-50 dark:bg-sky-950/40 px-3 py-2 text-xs text-sky-900 dark:text-sky-200 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>An approved/generated invoice is required before dispatch (unless Management override is used).</span>
                </div>
              )}
              {dispatches.length === 0 ? (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">No dispatches recorded yet.</div>
              ) : (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs" data-testid="wf-dispatch-table">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">DN No</th>
                        <th className="px-3 py-2">Packing List</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Transporter / LR</th>
                        <th className="px-3 py-2">E-Way Bill</th>
                        <th className="px-3 py-2 text-right">Qty Dispatched</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Auto-Docs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dispatches.map((dn) => {
                        const qtySum = (dn.items || []).reduce((s, it) => s + Number(it.qty ?? it.quantity ?? 0), 0);
                        const pl = packingLists.find((p) => Number(p.dispatch_note_id) === Number(dn.id) || (dn.packing_list_id && Number(p.id) === Number(dn.packing_list_id)));
                        const wc = warrantyCerts.find((w) => Number(w.dispatch_note_id) === Number(dn.id) || (dn.warranty_cert_id && Number(w.id) === Number(dn.warranty_cert_id)));
                        return (
                          <tr key={dn.id} className="border-b last:border-0">
                            <td className="px-3 py-2 font-mono font-semibold">{dn.dn_no}</td>
                            <td className="px-3 py-2 font-mono">{dn.packing_list_no || pl?.packing_list_no || "—"}</td>
                            <td className="px-3 py-2">{fmtDate(dn.dispatch_date || dn.dn_date)}</td>
                            <td className="px-3 py-2">{[dn.transporter, dn.lr_no].filter(Boolean).join(" · ") || "—"}</td>
                            <td className="px-3 py-2 font-mono">{dn.eway_bill_no || "—"}</td>
                            <td className="px-3 py-2 text-right tabular font-semibold">{qtySum}</td>
                            <td className="px-3 py-2"><StatusBadge status={dn.status} /></td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex gap-1">
                                {(pl?.id || dn.packing_list_id) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => downloadFile(`/packing-lists/${pl?.id || dn.packing_list_id}/pdf`, {}, `${dn.packing_list_no || pl?.packing_list_no || dn.dn_no}_PL.pdf`)}
                                  >
                                    <Download className="h-3 w-3 mr-1" />PL
                                  </Button>
                                )}
                                {(wc?.id || dn.warranty_cert_id) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => downloadFile(`/warranty-certificates/${wc?.id || dn.warranty_cert_id}/pdf`, {}, `${wc?.certificate_no || "Warranty"}.pdf`)}
                                  >
                                    <Award className="h-3 w-3 mr-1" />Warranty
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= MANUFACTURING V2.0 WORKFLOW ================= */}
      {wfType === "MANUFACTURING" && (
        <div className="space-y-6" data-testid="wf-manufacturing-section">
          {/* STAGE 0: ENGINEERING DRAWING APPROVAL */}
          <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-mfg-drawing-stage">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className={cn("h-4 w-4", summary?.drawing_approved ? "text-emerald-600" : "text-amber-600")} />
                <div>
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <span>Stage 0 — Client Drawing Approval &amp; Release to Production / Stores</span>
                    <StatusBadge status={summary?.drawing_approved ? "APPROVED" : summary?.workflow_stage === "ENG_DRAWING_APPROVAL" ? "IN_PROGRESS" : order.status} />
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {summary?.drawing_approved
                      ? `Client Approved${summary?.drawing_approved_drawing_no ? ` (${summary.drawing_approved_drawing_no})` : ""}${summary?.drawing_approved_at ? ` on ${fmtDateTime(summary.drawing_approved_at)}` : ""} · Moved to Production & Stores`
                      : "Confirmed PO routes to Engineering first. Once the drawing is approved by the client, this SO automatically moves to Production and Stores."}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" asChild>
                  <Link to={`/engineering/drawings?order=${order.id}`}>
                    <ExternalLink className="h-3.5 w-3.5 mr-1.5" />Open Drawings
                  </Link>
                </Button>
                {canEngineering &&
                  !summary?.drawing_approved &&
                  !["DRAFT", "SUBMITTED", "REJECTED", "RETURNED_FOR_CORRECTION", "CANCELLED", "CLOSED", "COMPLETED"].includes(order.status) && (
                    <Button size="sm" disabled={engBusy} onClick={runApproveDrawings} data-testid="wf-approve-drawings-btn">
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />Confirm Client Drawing Approval &amp; Move to Production
                    </Button>
                  )}
              </div>
            </div>
          </div>

          {/* STAGE 1: WORK ORDERS & RAW MATERIAL CHECK */}
          <div className="border rounded-lg bg-card overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Factory className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Stage 1 — Manufacturing Work Orders &amp; Store Raw Material Availability</div>
                  <div className="text-xs text-muted-foreground">BOM-linked work orders, available RM check, shortage PR generation &amp; shop floor RM issue</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" asChild>
                  <Link to="/manufacturing">
                    <ExternalLink className="h-3.5 w-3.5 mr-1.5" />Open Mfg Workbench
                  </Link>
                </Button>
                {(canProduction || canStore) && !["DRAFT", "SUBMITTED", "REJECTED", "CANCELLED", "COMPLETED"].includes(order.status) && (
                  <Button size="sm" onClick={openQuickWoModal} data-testid="wf-create-wo-btn">
                    <Plus className="h-3.5 w-3.5 mr-1.5" />Create Work Order
                  </Button>
                )}
              </div>
            </div>
            <div className="p-4 space-y-3">
              {workOrders.length === 0 ? (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-4 text-center">
                  No Manufacturing Work Orders created yet for {order.order_no}. Create a Work Order to run BOM raw material check and production.
                </div>
              ) : (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs" data-testid="wf-mfg-wo-table">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">WO No</th>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2">BOM</th>
                        <th className="px-3 py-2 text-right">Planned</th>
                        <th className="px-3 py-2 text-right">Produced</th>
                        <th className="px-3 py-2 text-right">QA Approved</th>
                        <th className="px-3 py-2 text-right">FG Transferred</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workOrders.map((wo) => (
                        <tr key={wo.id} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono font-semibold text-primary">
                            <Link to="/manufacturing" className="hover:underline">{wo.work_order_no}</Link>
                          </td>
                          <td className="px-3 py-2 font-medium">{wo.product_name}{wo.product_model ? ` (${wo.product_model})` : ""}</td>
                          <td className="px-3 py-2 font-mono">{wo.bom_no || "—"}</td>
                          <td className="px-3 py-2 text-right tabular">{wo.planned_qty}</td>
                          <td className="px-3 py-2 text-right tabular">{wo.produced_qty || 0}</td>
                          <td className="px-3 py-2 text-right tabular text-emerald-700 font-semibold">{wo.qa_approved_qty || 0}</td>
                          <td className="px-3 py-2 text-right tabular text-sky-700 font-semibold">{wo.fg_transferred_qty || 0}</td>
                          <td className="px-3 py-2"><StatusBadge status={wo.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* STAGE 2: PROCUREMENT, PO-SO LINKAGE & MATERIAL RECEIPT */}
          <div className="border rounded-lg bg-card overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Stage 2 — Shortage PRs, PO-SO Allocations &amp; Material Receipt (GRN)</div>
                  <div className="text-xs text-muted-foreground">Supports multiple POs per SO, split PO allocations across SOs, partial GRNs &amp; zero duplicate stock posting</div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild><Link to="/po-tracking">PO-SO Tracking ({poSoAllocations.length})</Link></Button>
                <Button size="sm" variant="outline" asChild><Link to="/purchase/orders">POs ({pos.length})</Link></Button>
              </div>
            </div>
            <div className="p-4 space-y-4">
              {prs.length > 0 && (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {prs.map((pr) => (
                    <div key={pr.id} className="border rounded-md p-2.5 text-xs flex items-center justify-between bg-slate-50/50">
                      <div>
                        <div className="font-mono font-semibold">{pr.pr_no}</div>
                        <div className="text-muted-foreground">{(pr.items || []).length} shortage line(s) · {fmtDate(pr.pr_date)}</div>
                      </div>
                      <StatusBadge status={pr.workflow_stage || pr.status} />
                    </div>
                  ))}
                </div>
              )}
              {pos.length > 0 && (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">PO No</th>
                        <th className="px-3 py-2">Vendor</th>
                        <th className="px-3 py-2">Purchase Stage</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">GRN Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pos.map((po) => (
                        <tr key={po.id} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono font-semibold">{po.po_no}</td>
                          <td className="px-3 py-2">{po.vendor_name || `Vendor #${po.vendor_id}`}</td>
                          <td className="px-3 py-2"><StatusBadge status={po.workflow_stage || po.status} /></td>
                          <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                          <td className="px-3 py-2 text-right">
                            {canStore && po.status !== "RECEIVED" && (
                              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openGrnModal(po)}>
                                <PackageCheck className="h-3.5 w-3.5 mr-1" />Post GRN
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {grns.length > 0 && (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">GRN No</th>
                        <th className="px-3 py-2">PO No</th>
                        <th className="px-3 py-2">Receipt Date</th>
                        <th className="px-3 py-2">Challan</th>
                        <th className="px-3 py-2 text-right">Accepted Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grns.map((g) => (
                        <tr key={g.id} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono font-semibold">{g.grn_no}</td>
                          <td className="px-3 py-2 font-mono">{g.po_no}</td>
                          <td className="px-3 py-2">{fmtDate(g.receipt_date || g.received_date)}</td>
                          <td className="px-3 py-2">{g.challan_no || "—"}</td>
                          <td className="px-3 py-2 text-right tabular font-semibold">
                            {(g.items || g.lines || []).reduce((s, l) => s + Number(l.accepted_qty ?? l.quantity ?? 0), 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {prs.length === 0 && pos.length === 0 && grns.length === 0 && (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">
                  No shortage PRs or Purchase Orders required yet (raw material stocked or pending BOM check).
                </div>
              )}
            </div>
          </div>

          {/* STAGE 3: PRODUCTION EXECUTION, QA GATE & FINISHED GOODS SERIALS */}
          <div className="border rounded-lg bg-card overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Stage 3 — Production Batches, Quality Inspection Gate &amp; FG Inventory</div>
                  <div className="text-xs text-muted-foreground">Unapproved production cannot enter Finished Goods Inventory · Serial traceability enforced</div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild><Link to="/trace"><Hash className="h-3.5 w-3.5 mr-1" />Serial Trace ({productSerials.length})</Link></Button>
                <Button size="sm" variant="outline" asChild><Link to="/manufacturing">Record Batches / QA</Link></Button>
              </div>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="border rounded-md p-2.5 bg-slate-50/50">
                  <div className="text-[11px] text-muted-foreground">RM Issues / Returns / Scrap</div>
                  <div className="text-sm font-semibold tabular mt-0.5">
                    {materialIssues.filter((m) => m.issue_type === "ISSUE").length} / {materialIssues.filter((m) => m.issue_type === "RETURN").length} / {materialIssues.filter((m) => ["SCRAP", "REJECTED"].includes(m.issue_type)).length}
                  </div>
                </div>
                <div className="border rounded-md p-2.5 bg-slate-50/50">
                  <div className="text-[11px] text-muted-foreground">Production Batches</div>
                  <div className="text-sm font-semibold tabular mt-0.5">{productionBatches.length}</div>
                </div>
                <div className="border rounded-md p-2.5 bg-slate-50/50">
                  <div className="text-[11px] text-muted-foreground">QA Inspections</div>
                  <div className="text-sm font-semibold tabular mt-0.5">
                    {qualityInspections.filter((q) => q.result === "APPROVED").length} Approved / {qualityInspections.filter((q) => q.result === "REJECTED").length} Rej
                  </div>
                </div>
                <div className="border rounded-md p-2.5 bg-slate-50/50">
                  <div className="text-[11px] text-muted-foreground">FG Receipts</div>
                  <div className="text-sm font-semibold tabular mt-0.5 text-emerald-700">{fgReceipts.length}</div>
                </div>
                <div className="border rounded-md p-2.5 bg-slate-50/50">
                  <div className="text-[11px] text-muted-foreground">FG Product Serials</div>
                  <div className="text-sm font-semibold tabular mt-0.5">{productSerials.length}</div>
                </div>
              </div>

              {productionBatches.length > 0 && (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">Batch No</th>
                        <th className="px-3 py-2">Produced Qty</th>
                        <th className="px-3 py-2">QA Status</th>
                        <th className="px-3 py-2">Approved Qty</th>
                        <th className="px-3 py-2">FG Transfer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {productionBatches.map((b) => (
                        <tr key={b.id} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono font-semibold">{b.batch_no}</td>
                          <td className="px-3 py-2 tabular">{b.produced_qty}</td>
                          <td className="px-3 py-2"><StatusBadge status={b.qa_status} /></td>
                          <td className="px-3 py-2 tabular">{b.qa_approved_qty || 0}</td>
                          <td className="px-3 py-2"><StatusBadge status={b.fg_transferred ? "IN_FG_STOCK" : "PENDING"} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {productSerials.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {productSerials.slice(0, 20).map((ps) => (
                    <span key={ps.id} className="inline-flex items-center gap-1.5 border rounded px-2 py-1 text-[11px] font-mono bg-slate-50">
                      <b>{ps.serial_no}</b>
                      <StatusBadge status={ps.status} />
                    </span>
                  ))}
                  {productSerials.length > 20 && <span className="text-xs text-muted-foreground">+{productSerials.length - 20} more serial(s)</span>}
                </div>
              )}
            </div>
          </div>

          {/* STAGE 4: ACCOUNTS & INVOICING */}
          <div className="border rounded-lg bg-card overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Stage 4 — Accounts Commercial Verification &amp; Invoicing</div>
                  <div className="text-xs text-muted-foreground">Invoice approval &amp; QA-verified FG inventory both required before Dispatch clearance</div>
                </div>
              </div>
              {canAccounts && (
                <Button size="sm" onClick={openNewInvoice}>
                  <Plus className="h-3.5 w-3.5 mr-1" />Create Invoice
                </Button>
              )}
            </div>
            <div className="p-4 space-y-4">
              {canAccounts && (
                <div className="border rounded-md p-3 bg-slate-50/50 grid md:grid-cols-3 gap-3 items-end">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={advReq} onCheckedChange={(v) => setAdvReq(Boolean(v))} />
                    <span>Require 100% Advance Payment Before Dispatch</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={accPartialOk} onCheckedChange={(v) => setAccPartialOk(Boolean(v))} />
                    <span>Allow Partial Invoicing / Dispatch</span>
                  </label>
                  <div className="flex gap-2">
                    <Input placeholder="Commercial remarks…" value={accRemarks} onChange={(e) => setAccRemarks(e.target.value)} className="h-8 text-xs" />
                    <Button size="sm" variant="outline" disabled={accBusy} onClick={saveCommercialVerify}>Verify</Button>
                  </div>
                </div>
              )}
              {invoices.length === 0 ? (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">No invoices created yet.</div>
              ) : (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">Invoice No</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2 text-right">Grand Total</th>
                        <th className="px-3 py-2">Payment</th>
                        <th className="px-3 py-2">Stage</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr key={inv.id} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono font-semibold">{inv.invoice_no}</td>
                          <td className="px-3 py-2">{fmtDate(inv.invoice_date)}</td>
                          <td className="px-3 py-2 text-right tabular font-semibold">{formatCurrencyAmount(inv.currency || orderCurr, inv.grand_total)}</td>
                          <td className="px-3 py-2"><StatusBadge status={inv.status} /></td>
                          <td className="px-3 py-2">
                            {canAccounts ? (
                              <Select value={inv.workflow_status || "PENDING"} onValueChange={(v) => changeInvoiceStage(inv.id, v)}>
                                <SelectTrigger className="h-7 text-xs w-48"><SelectValue /></SelectTrigger>
                                <SelectContent>{invoiceStages.map((st) => <SelectItem key={st} value={st}>{st.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                              </Select>
                            ) : (
                              <StatusBadge status={inv.workflow_status || inv.status} />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* STAGE 5: VALIDATED DISPATCH & AUTOMATED DOCUMENTS */}
          <div className="border rounded-lg bg-card overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">Stage 5 — Validated Dispatch &amp; Auto-Generated Packing List / Warranty</div>
                  <div className="text-xs text-muted-foreground">Warranty Policy: <b>{summary?.warranty_start_policy || "DISPATCH"}</b> ({summary?.warranty_period_months || 12} mo) · Packing List &amp; Warranty Certificate auto-generated upon dispatch</div>
                </div>
              </div>
              {canDispatch && remainingDispatchTotal > 0 && (
                <Button size="sm" onClick={openDispatchDialog} data-testid="wf-mfg-dispatch-btn">
                  <Truck className="h-3.5 w-3.5 mr-1.5" />Execute Dispatch
                </Button>
              )}
            </div>
            <div className="p-4 space-y-3">
              {summary?.dispatch_gate && !summary.dispatch_gate.allowed && (
                <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>{summary.dispatch_gate.reason}</span>
                </div>
              )}
              {dispatches.length === 0 ? (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">No dispatches recorded yet.</div>
              ) : (
                <div className="overflow-x-auto border rounded-md">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                        <th className="px-3 py-2">DN No</th>
                        <th className="px-3 py-2">Packing List</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Serials</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Documents</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dispatches.map((dn) => {
                        const qtySum = (dn.items || []).reduce((s, it) => s + Number(it.qty ?? it.quantity ?? 0), 0);
                        const pl = packingLists.find((p) => Number(p.dispatch_note_id) === Number(dn.id) || (dn.packing_list_id && Number(p.id) === Number(dn.packing_list_id)));
                        const wc = warrantyCerts.find((w) => Number(w.dispatch_note_id) === Number(dn.id) || (dn.warranty_cert_id && Number(w.id) === Number(dn.warranty_cert_id)));
                        return (
                          <tr key={dn.id} className="border-b last:border-0">
                            <td className="px-3 py-2 font-mono font-semibold">{dn.dn_no}</td>
                            <td className="px-3 py-2 font-mono">{dn.packing_list_no || pl?.packing_list_no || "—"}</td>
                            <td className="px-3 py-2">{fmtDate(dn.dispatch_date || dn.dn_date)}</td>
                            <td className="px-3 py-2 font-mono text-[11px]">{Array.isArray(dn.serial_nos) ? dn.serial_nos.join(", ") : dn.serial_nos || "—"}</td>
                            <td className="px-3 py-2 text-right tabular font-semibold">{qtySum}</td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex gap-1">
                                {(pl?.id || dn.packing_list_id) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => downloadFile(`/packing-lists/${pl?.id || dn.packing_list_id}/pdf`, {}, `${dn.packing_list_no || pl?.packing_list_no || dn.dn_no}_PL.pdf`)}
                                  >
                                    <Download className="h-3 w-3 mr-1" />Packing List
                                  </Button>
                                )}
                                {(wc?.id || dn.warranty_cert_id) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => downloadFile(`/warranty-certificates/${wc?.id || dn.warranty_cert_id}/pdf`, {}, `${wc?.certificate_no || "Warranty"}.pdf`)}
                                  >
                                    <Award className="h-3 w-3 mr-1" />Warranty PDF
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= AMC WORKFLOW ================= */}
      {wfType === "AMC" && (
        <div className="space-y-6" data-testid="wf-amc-section">
          <div className="border rounded-lg bg-card overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-sm">AMC Contract &amp; Service Schedule</div>
                  <div className="text-xs text-muted-foreground">PM schedules, engineer assignment, field visit reports &amp; independent Accounts billing milestones</div>
                </div>
              </div>
              {canService && (
                <div className="flex flex-wrap gap-2">
                  {!amc ? (
                    <Button size="sm" disabled={amcBusy} onClick={ensureAmc} data-testid="wf-activate-amc-btn">
                      Activate AMC Contract
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" disabled={amcBusy} onClick={generateSchedule} data-testid="wf-generate-schedule-btn">
                        <Calendar className="h-3.5 w-3.5 mr-1.5" />Generate PM &amp; Billing Schedule
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setVisitOpen(true)} data-testid="wf-log-visit-btn">
                        <Plus className="h-3.5 w-3.5 mr-1.5" />Log Service Visit
                      </Button>
                      {amc.status !== "CLOSED" && (
                        <Button size="sm" variant="secondary" disabled={amcBusy} onClick={closeAmc} data-testid="wf-close-amc-btn">
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />Close AMC Contract
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="p-4 space-y-4">
              {!amc ? (
                <div className="text-xs text-muted-foreground border border-dashed rounded p-4 text-center">
                  AMC Contract will auto-activate when the Sales Order is approved (or click "Activate AMC Contract" if approved).
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border rounded-md p-3 bg-slate-50/50">
                    <KV label="Contract No" value={amc.contract_no} mono testId="wf-amc-contract-no" />
                    <KV label="Contract Period" value={`${fmtDate(amc.start_date)} → ${fmtDate(amc.end_date)}`} />
                    <KV label="Service Frequency" value={amc.service_frequency || "QUARTERLY"} />
                    <KV label="AMC Status" value={<StatusBadge status={amc.status} />} />
                    <KV label="SLA" value={amc.sla || order.amc_sla || "—"} />
                    <KV label="Planned PM Visits" value={`${visits.filter((v) => v.status === "COMPLETED").length} / ${amc.visits_per_year || amc.planned_pm_visits || 4} completed`} />
                    <div className="col-span-2"><KV label="Scope / Exclusions" value={[amc.scope, amc.exclusions].filter(Boolean).join(" · ") || "—"} /></div>
                  </div>

                  {canService && (
                    <div className="grid sm:grid-cols-3 gap-3 items-end border rounded-md p-3">
                      <Field label="Service Manager">
                        <Select value={amcUsers.service_manager_id || "none"} onValueChange={(v) => setAmcUsers((p) => ({ ...p, service_manager_id: v === "none" ? "" : v }))}>
                          <SelectTrigger data-testid="wf-amc-manager-select"><SelectValue placeholder="Assign manager" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {serviceStaff.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Assigned Engineer">
                        <Select value={amcUsers.assigned_engineer_id || "none"} onValueChange={(v) => setAmcUsers((p) => ({ ...p, assigned_engineer_id: v === "none" ? "" : v }))}>
                          <SelectTrigger data-testid="wf-amc-engineer-select"><SelectValue placeholder="Assign engineer" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {serviceStaff.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Button size="sm" variant="outline" disabled={amcBusy} onClick={saveAmcResources} data-testid="wf-amc-assign-btn">
                        Save Service Team
                      </Button>
                    </div>
                  )}

                  {/* Service Visits */}
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">PM &amp; Breakdown Visits ({visits.length})</div>
                    {visits.length === 0 ? (
                      <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">No visits scheduled or logged yet.</div>
                    ) : (
                      <div className="overflow-x-auto border rounded-md">
                        <table className="w-full text-xs" data-testid="wf-amc-visits-table">
                          <thead>
                            <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                              <th className="px-3 py-2">Visit No</th>
                              <th className="px-3 py-2">Type</th>
                              <th className="px-3 py-2">Scheduled</th>
                              <th className="px-3 py-2">Completed</th>
                              <th className="px-3 py-2">Notes / Signoff</th>
                              <th className="px-3 py-2">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visits.map((v) => (
                              <tr key={v.id} className="border-b last:border-0">
                                <td className="px-3 py-2 font-mono font-semibold">{v.visit_no}</td>
                                <td className="px-3 py-2">{v.visit_type}</td>
                                <td className="px-3 py-2">{fmtDate(v.scheduled_date)}</td>
                                <td className="px-3 py-2">{v.completed_date ? fmtDate(v.completed_date) : "—"}</td>
                                <td className="px-3 py-2">{[v.technician_notes, v.customer_signoff].filter(Boolean).join(" · ") || "—"}</td>
                                <td className="px-3 py-2"><StatusBadge status={v.status} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Periodic Billing Milestones */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Periodic AMC Billing Schedules ({billingSchedules.length}) — independent of PM visit completion
                      </div>
                      {(canService || canAccounts) && (
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setBillOpen(true)} data-testid="wf-add-billing-btn">
                          <Plus className="h-3 w-3 mr-1" />Add Milestone
                        </Button>
                      )}
                    </div>
                    {billingSchedules.length === 0 ? (
                      <div className="text-xs text-muted-foreground border border-dashed rounded p-3 text-center">No billing milestones configured yet.</div>
                    ) : (
                      <div className="overflow-x-auto border rounded-md">
                        <table className="w-full text-xs" data-testid="wf-amc-billing-table">
                          <thead>
                            <tr className="bg-slate-50 text-left text-muted-foreground border-b">
                              <th className="px-3 py-2">Milestone</th>
                              <th className="px-3 py-2">Due Date</th>
                              <th className="px-3 py-2 text-right">Amount</th>
                              <th className="px-3 py-2">Status</th>
                              <th className="px-3 py-2 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {billingSchedules.map((m) => (
                              <tr key={m.id} className="border-b last:border-0" data-testid={`wf-amc-milestone-${m.id}`}>
                                <td className="px-3 py-2 font-medium">{m.milestone_label}</td>
                                <td className="px-3 py-2">{fmtDate(m.due_date)}</td>
                                <td className="px-3 py-2 text-right tabular font-semibold">{formatCurrencyAmount(m.currency || orderCurr, m.amount)}</td>
                                <td className="px-3 py-2"><StatusBadge status={m.status} /></td>
                                <td className="px-3 py-2 text-right">
                                  {m.invoice_id ? (
                                    <span className="text-emerald-700 font-mono">Invoiced (#{m.invoice_id})</span>
                                  ) : (canService || canAccounts) ? (
                                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={amcBusy} onClick={() => triggerAmcInvoice(m.id)} data-testid={`wf-trigger-amc-inv-${m.id}`}>
                                      <Receipt className="h-3 w-3 mr-1" />Trigger Accounts Invoice
                                    </Button>
                                  ) : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= SUPPORTING DOCUMENTS & WORKFLOW HISTORY ================= */}
      <div className="grid xl:grid-cols-2 gap-6">
        {/* Supporting Documents */}
        <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-supporting-docs-panel">
          <div className="px-4 py-3 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-sm">Order &amp; Department Supporting Documents</div>
              <div className="text-xs text-muted-foreground">Attach POs, Challans, Supplier Invoices, E-Way Bills, Service Reports &amp; MOMs</div>
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-md border bg-white px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-slate-50">
              <Upload className="h-3.5 w-3.5" />
              {supUploading ? "Uploading…" : "Upload Files"}
              <input type="file" multiple disabled={supUploading} onChange={handleSupUpload} className="hidden" data-testid="wf-sup-doc-input" />
            </label>
          </div>
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Select value={supStage} onValueChange={setSupStage}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["ORDER", "STORE", "PURCHASE", "GRN", "ACCOUNTS", "DISPATCH", "AMC"].map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input placeholder="Title (optional)" value={supTitle} onChange={(e) => setSupTitle(e.target.value)} className="h-8 text-xs" />
              <Input placeholder="Remarks (optional)" value={supRemarks} onChange={(e) => setSupRemarks(e.target.value)} className="h-8 text-xs" />
            </div>
            {supDocs.length === 0 ? (
              <div className="text-xs text-muted-foreground border border-dashed rounded p-4 text-center">No supporting documents attached yet.</div>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {supDocs.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 border rounded px-3 py-2 text-xs bg-slate-50/50" data-testid={`wf-sup-doc-${d.id}`}>
                    <button
                      type="button"
                      onClick={() => setPreviewSupDoc(d)}
                      className="min-w-0 flex-1 flex items-center gap-2 text-left hover:text-primary transition-colors"
                      title="Click to view inline"
                    >
                      <FileText className="h-4 w-4 text-primary shrink-0" />
                      <div className="truncate">
                        <span className="font-medium hover:underline">{d.original_filename}</span>
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono">{d.module_stage}</span>
                        <span className="text-muted-foreground ml-1.5">{fmtBytes(d.file_size)} · {fmtDateTime(d.uploaded_at)}</span>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setPreviewSupDoc(d)}
                        data-testid={`wf-sup-doc-view-${d.id}`}
                        title="View without downloading"
                      >
                        <Eye className="h-3.5 w-3.5 mr-1" />View
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => downloadFile(`/order-supporting-documents/${d.id}/file`, {}, d.original_filename)}
                        title="Download file"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                      {(isAdmin || d.uploaded_by === user?.id) && (
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-slate-400 hover:text-red-600" onClick={() => deleteSupDoc(d.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Workflow Audit Trail */}
        <div className="border rounded-lg bg-card overflow-hidden" data-testid="wf-history-panel">
          <div className="px-4 py-3 bg-slate-50 border-b flex items-center justify-between">
            <div>
              <div className="font-semibold text-sm">Workflow Transitions &amp; Department Handoff Log</div>
              <div className="text-xs text-muted-foreground">Immutable record of approvals, returns, department handoffs, and overrides</div>
            </div>
            <ShieldCheck className="h-4 w-4 text-primary" />
          </div>
          <div className="p-4 max-h-80 overflow-y-auto space-y-2">
            {wfHistory.length === 0 ? (
              <div className="text-xs text-muted-foreground text-center py-4">No workflow transitions recorded yet.</div>
            ) : (
              [...wfHistory].reverse().map((h) => (
                <div key={h.id} className="border rounded-md p-2.5 text-xs bg-slate-50/40 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-primary">{h.action.replace(/_/g, " ")}</span>
                    <span className="text-muted-foreground">{fmtDateTime(h.acted_at)}</span>
                  </div>
                  <div className="text-slate-700">
                    {h.from_stage || "—"} → <b>{h.to_stage || "—"}</b>
                    {(h.from_department || h.to_department) && (
                      <span className="ml-2 font-mono text-[11px] text-muted-foreground">({h.from_department || "—"} → {h.to_department || "—"})</span>
                    )}
                  </div>
                  {h.remarks && <div className="italic text-muted-foreground">“{h.remarks}”</div>}
                  <div className="text-[11px] text-muted-foreground">By: {h.actor_name || "System"}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* GRN MODAL */}
      <Dialog open={Boolean(grnPo)} onOpenChange={(v) => !v && setGrnPo(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="wf-grn-dialog">
          <DialogHeader>
            <DialogTitle>Record Material Receipt (GRN) — {grnPo?.po_no}</DialogTitle>
            <DialogDescription>Supports partial or full receipt. Inventory increases by Accepted quantity and auto-allocates to {order.order_no}.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitGrn} className="space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              <Field label="Receipt Date" required><Input type="date" value={grnMeta.receipt_date} onChange={(e) => setGrnMeta((p) => ({ ...p, receipt_date: e.target.value }))} required /></Field>
              <Field label="Vendor Challan No"><Input value={grnMeta.challan_no} onChange={(e) => setGrnMeta((p) => ({ ...p, challan_no: e.target.value }))} /></Field>
              <Field label="Supplier Invoice No"><Input value={grnMeta.supplier_invoice_no} onChange={(e) => setGrnMeta((p) => ({ ...p, supplier_invoice_no: e.target.value }))} /></Field>
            </div>
            <div className="overflow-x-auto border rounded-md">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-left text-muted-foreground">
                    <th className="px-2 py-2">Material</th>
                    <th className="px-2 py-2 text-right">Ordered</th>
                    <th className="px-2 py-2 text-right w-24">Received</th>
                    <th className="px-2 py-2 text-right w-24">Accepted</th>
                    <th className="px-2 py-2 text-right w-24">Rejected</th>
                  </tr>
                </thead>
                <tbody>
                  {grnLines.map((ln, idx) => (
                    <tr key={idx} className="border-b last:border-0">
                      <td className="px-2 py-2 font-medium">{ln.description}</td>
                      <td className="px-2 py-2 text-right tabular">{ln.ordered_qty} {ln.unit}</td>
                      <td className="px-2 py-2">
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={ln.received_qty}
                          onChange={(e) => {
                            const rec = Number(e.target.value || 0);
                            setGrnLines((prev) => prev.map((x, j) => (j === idx ? { ...x, received_qty: rec, accepted_qty: Math.max(0, rec - Number(x.rejected_qty || 0)) } : x)));
                          }}
                          className="h-7 text-right"
                          data-testid={`wf-grn-rec-${idx}`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={ln.accepted_qty}
                          onChange={(e) => setGrnLines((prev) => prev.map((x, j) => (j === idx ? { ...x, accepted_qty: Number(e.target.value || 0) } : x)))}
                          className="h-7 text-right"
                          data-testid={`wf-grn-acc-${idx}`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={ln.rejected_qty}
                          onChange={(e) => {
                            const rej = Number(e.target.value || 0);
                            setGrnLines((prev) => prev.map((x, j) => (j === idx ? { ...x, rejected_qty: rej, accepted_qty: Math.max(0, Number(x.received_qty || 0) - rej) } : x)));
                          }}
                          className="h-7 text-right"
                          data-testid={`wf-grn-rej-${idx}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Field label="Challan / Supplier Invoice Scan (optional)">
              <Input type="file" multiple onChange={(e) => setGrnFiles(Array.from(e.target.files || []))} />
            </Field>
            <Field label="Remarks"><Textarea rows={2} value={grnMeta.remarks} onChange={(e) => setGrnMeta((p) => ({ ...p, remarks: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGrnPo(null)}>Cancel</Button>
              <Button type="submit" disabled={grnBusy} data-testid="wf-grn-submit-btn">{grnBusy ? "Posting GRN…" : "Post GRN & Update Stock"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* CREATE INVOICE MODAL */}
      <Dialog open={invOpen} onOpenChange={setInvOpen}>
        <DialogContent className="sm:max-w-md" data-testid="wf-inv-dialog">
          <DialogHeader><DialogTitle>Create Workflow Invoice — {order.order_no}</DialogTitle></DialogHeader>
          <form onSubmit={createWorkflowInvoice} className="space-y-3">
            <Field label={`Subtotal (${orderCurr})`} required><Input type="number" step="any" value={invForm.subtotal} onChange={(e) => setInvForm((p) => ({ ...p, subtotal: e.target.value }))} required /></Field>
            <Field label={`Tax / GST (${orderCurr})`}><Input type="number" step="any" value={invForm.tax_amount} onChange={(e) => setInvForm((p) => ({ ...p, tax_amount: e.target.value }))} /></Field>
            <Field label="Initial Invoice Stage">
              <Select value={invForm.workflow_status} onValueChange={(v) => setInvForm((p) => ({ ...p, workflow_status: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{invoiceStages.filter((s) => s !== "CANCELLED").map((st) => <SelectItem key={st} value={st}>{st.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Notes"><Textarea rows={2} value={invForm.notes} onChange={(e) => setInvForm((p) => ({ ...p, notes: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setInvOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={accBusy} data-testid="wf-inv-submit-btn">Generate Invoice</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DISPATCH MODAL */}
      <Dialog open={dispOpen} onOpenChange={setDispOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="wf-dispatch-dialog">
          <DialogHeader>
            <DialogTitle>Execute Dispatch — {order.order_no}</DialogTitle>
            <DialogDescription>Supports partial or full dispatch. Deducts Inventory atomically and auto-completes order at 100% dispatch.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitDispatch} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Transporter"><Input value={dispMeta.transporter} onChange={(e) => setDispMeta((p) => ({ ...p, transporter: e.target.value }))} /></Field>
              <Field label="Vehicle No"><Input value={dispMeta.vehicle_no} onChange={(e) => setDispMeta((p) => ({ ...p, vehicle_no: e.target.value }))} /></Field>
              <Field label="LR Number"><Input value={dispMeta.lr_no} onChange={(e) => setDispMeta((p) => ({ ...p, lr_no: e.target.value }))} /></Field>
              <Field label="E-Way Bill No"><Input value={dispMeta.eway_bill_no} onChange={(e) => setDispMeta((p) => ({ ...p, eway_bill_no: e.target.value }))} /></Field>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <Field label="Total Packages"><Input type="number" min="1" value={dispMeta.total_packages} onChange={(e) => setDispMeta((p) => ({ ...p, total_packages: e.target.value }))} /></Field>
              <Field label="Net Weight (kg)"><Input type="number" step="any" min="0" value={dispMeta.net_weight_kg} onChange={(e) => setDispMeta((p) => ({ ...p, net_weight_kg: e.target.value }))} /></Field>
              <Field label="Gross Weight (kg)"><Input type="number" step="any" min="0" value={dispMeta.gross_weight_kg} onChange={(e) => setDispMeta((p) => ({ ...p, gross_weight_kg: e.target.value }))} /></Field>
            </div>
            <Field label="Product Serial Numbers (comma-separated, pre-filled from FG stock)">
              <Input
                value={dispMeta.serial_nos}
                onChange={(e) => setDispMeta((p) => ({ ...p, serial_nos: e.target.value }))}
                placeholder="e.g. AA-FG-2627-0001, AA-FG-2627-0002"
                className="font-mono text-xs"
              />
            </Field>
            <div className="overflow-x-auto border rounded-md">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-left text-muted-foreground">
                    <th className="px-2 py-2">Item</th>
                    <th className="px-2 py-2 text-right">Remaining</th>
                    <th className="px-2 py-2 text-right w-28">Dispatch Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {dispLines.map((ln, idx) => (
                    <tr key={idx} className="border-b last:border-0">
                      <td className="px-2 py-2 font-medium">{ln.description}</td>
                      <td className="px-2 py-2 text-right tabular">{ln.remaining} {ln.unit}</td>
                      <td className="px-2 py-2">
                        <Input
                          type="number"
                          min="0"
                          max={ln.remaining}
                          step="any"
                          value={ln.qty}
                          onChange={(e) => setDispLines((prev) => prev.map((x, j) => (j === idx ? { ...x, qty: Number(e.target.value || 0) } : x)))}
                          className="h-7 text-right"
                          data-testid={`wf-disp-qty-${idx}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Field label="Challan / E-Way Bill Document (optional)">
              <Input type="file" multiple onChange={(e) => setDispFiles(Array.from(e.target.files || []))} />
            </Field>
            {dispCreditGate?.blocked && (
              <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-900 space-y-1.5" data-testid="wf-disp-credit-block">
                <div className="font-semibold">Customer Credit Control Hold — Dispatch Blocked</div>
                <div>{(dispCreditGate.reasons || []).join(" | ")}</div>
                {canCreditOverride && (
                  <div className="pt-1 space-y-1.5">
                    <label className="flex items-center gap-2 cursor-pointer font-medium">
                      <Checkbox checked={Boolean(dispMeta.credit_override)} onCheckedChange={(v) => setDispMeta((p) => ({ ...p, credit_override: Boolean(v) }))} />
                      <span>Accounts / Management Credit Release Override</span>
                    </label>
                    {dispMeta.credit_override && (
                      <Input placeholder="Mandatory credit release reason (min 5 chars)" value={dispMeta.credit_override_reason} onChange={(e) => setDispMeta((p) => ({ ...p, credit_override_reason: e.target.value }))} required />
                    )}
                  </div>
                )}
              </div>
            )}
            {isAdmin && (
              <label className="flex items-center gap-2 text-xs text-amber-800 cursor-pointer">
                <Checkbox checked={dispMeta.override_gate} onCheckedChange={(v) => setDispMeta((p) => ({ ...p, override_gate: Boolean(v) }))} />
                Management Override (allow dispatch even if invoice / advance payment gate is unmet)
              </label>
            )}
            <Field label="Remarks"><Textarea rows={2} value={dispMeta.remarks} onChange={(e) => setDispMeta((p) => ({ ...p, remarks: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDispOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={dispBusy} data-testid="wf-disp-submit-btn">{dispBusy ? "Dispatching…" : "Confirm Dispatch"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* QUICK CREATE MANUFACTURING WORK ORDER MODAL */}
      <Dialog open={woOpen} onOpenChange={setWoOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="wf-quick-wo-dialog">
          <DialogHeader>
            <DialogTitle>Create Manufacturing Work Order — {order.order_no}</DialogTitle>
            <DialogDescription>Links BOM requirements &amp; planned quantity to this Sales Order.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitQuickWo} className="space-y-3">
            <Field label="BOM (Optional)">
              <Select value={woForm.bom_id} onValueChange={(v) => setWoForm((p) => ({ ...p, bom_id: v }))}>
                <SelectTrigger><SelectValue placeholder="No BOM" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No BOM / Custom Items</SelectItem>
                  {woBoms.map((b) => (
                    <SelectItem key={b.id} value={String(b.id)}>{b.bom_no} — {b.product_name || b.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Product Name" required>
                <Input value={woForm.product_name} onChange={(e) => setWoForm((p) => ({ ...p, product_name: e.target.value }))} required />
              </Field>
              <Field label="Product Model">
                <Input value={woForm.product_model} onChange={(e) => setWoForm((p) => ({ ...p, product_model: e.target.value }))} />
              </Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Planned Qty" required>
                <Input type="number" min="1" step="any" value={woForm.planned_qty} onChange={(e) => setWoForm((p) => ({ ...p, planned_qty: e.target.value }))} required />
              </Field>
              <Field label="Target Completion Date">
                <Input type="date" value={woForm.target_date} onChange={(e) => setWoForm((p) => ({ ...p, target_date: e.target.value }))} />
              </Field>
            </div>
            <Field label="Remarks"><Textarea rows={2} value={woForm.remarks} onChange={(e) => setWoForm((p) => ({ ...p, remarks: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setWoOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={woBusy}>{woBusy ? "Creating…" : "Create Work Order"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* LOG AMC SERVICE VISIT MODAL */}
      <Dialog open={visitOpen} onOpenChange={setVisitOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="wf-visit-dialog">
          <DialogHeader><DialogTitle>Log AMC Service / PM Visit</DialogTitle></DialogHeader>
          <form onSubmit={submitVisit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Visit Type">
                <Select value={visitForm.visit_type} onValueChange={(v) => setVisitForm((p) => ({ ...p, visit_type: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{VISIT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Status">
                <Select value={visitForm.status} onValueChange={(v) => setVisitForm((p) => ({ ...p, status: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["SCHEDULED", "IN_PROGRESS", "COMPLETED"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Scheduled Date"><Input type="date" value={visitForm.scheduled_date} onChange={(e) => setVisitForm((p) => ({ ...p, scheduled_date: e.target.value }))} /></Field>
              <Field label="Completed Date"><Input type="date" value={visitForm.completed_date} onChange={(e) => setVisitForm((p) => ({ ...p, completed_date: e.target.value }))} /></Field>
            </div>
            <Field label="Engineer">
              <Select value={visitForm.engineer_id || "none"} onValueChange={(v) => setVisitForm((p) => ({ ...p, engineer_id: v === "none" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder="Pick engineer" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Default assigned engineer</SelectItem>
                  {serviceStaff.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Customer Signoff / MOM"><Input value={visitForm.customer_signoff} onChange={(e) => setVisitForm((p) => ({ ...p, customer_signoff: e.target.value }))} /></Field>
            <Field label="Technician Notes"><Textarea rows={2} value={visitForm.technician_notes} onChange={(e) => setVisitForm((p) => ({ ...p, technician_notes: e.target.value }))} /></Field>
            <Field label="Service Report / MOM Attachment"><Input type="file" multiple onChange={(e) => setVisitFiles(Array.from(e.target.files || []))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setVisitOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={amcBusy} data-testid="wf-visit-submit-btn">Save Visit</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ADD AMC BILLING MILESTONE MODAL */}
      <Dialog open={billOpen} onOpenChange={setBillOpen}>
        <DialogContent className="sm:max-w-md" data-testid="wf-billing-dialog">
          <DialogHeader><DialogTitle>Add AMC Billing Milestone</DialogTitle></DialogHeader>
          <form onSubmit={submitBillingMilestone} className="space-y-3">
            <Field label="Milestone Label" required><Input value={billForm.milestone_label} onChange={(e) => setBillForm((p) => ({ ...p, milestone_label: e.target.value }))} placeholder="e.g. Q2 Preventive Maintenance Billing" required /></Field>
            <Field label="Due Date" required><Input type="date" value={billForm.due_date} onChange={(e) => setBillForm((p) => ({ ...p, due_date: e.target.value }))} required /></Field>
            <Field label={`Amount (${orderCurr})`} required><Input type="number" step="any" value={billForm.amount} onChange={(e) => setBillForm((p) => ({ ...p, amount: e.target.value }))} required /></Field>
            <Field label="Remarks"><Textarea rows={2} value={billForm.remarks} onChange={(e) => setBillForm((p) => ({ ...p, remarks: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setBillOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={amcBusy} data-testid="wf-billing-submit-btn">Save Milestone</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <SupportingDocPreviewDialog
        doc={previewSupDoc}
        open={Boolean(previewSupDoc)}
        onOpenChange={(open) => !open && setPreviewSupDoc(null)}
      />
    </div>
  );
}
