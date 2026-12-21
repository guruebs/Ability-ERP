import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Plus, Trash2, Save, ArrowLeft, Info, Upload, FileText, Download, ExternalLink, Lock, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useMeta } from "@/lib/meta";
import { fmtBytes, fmtDateTime, todayISO } from "@/lib/format";
import {
  BUSINESS_TYPES,
  DEFAULT_ORDER_TYPES,
  FALLBACK_COUNTRIES,
  FALLBACK_CURRENCIES,
  calcOrderFinancials,
  calcPoFinancials,
  formatCurrencyAmount,
} from "@/lib/orderCatalog";
import { PageHeader, Field, Loading } from "@/components/erp/common";
import { SearchableSelect } from "@/components/erp/SearchableSelect";
import { SegmentSelect } from "@/components/erp/SegmentSelect";
import { RevenueTypeSelect } from "@/components/erp/RevenueTypeSelect";
import SupportingDocPreviewDialog from "@/components/erp/SupportingDocPreviewDialog";

const blankItem = () => ({ inventory_item_id: "", item_code: "", description: "", panel_type: "", quantity: 1, unit: "Nos", unit_price: 0, hsn_code: "853710", remarks: "" });

const EMPTY = {
  customer_id: "",
  end_customer: "",
  project_name: "",
  project_location: "",
  assigned_department: "",
  business_segment: "",
  industry: "",
  revenue_type: "",
  segment_change_reason: "",
  business_type: "",
  country: "",
  order_type: "",
  order_date: todayISO(),
  order_currency: "INR",
  basic_value: "",
  tax_amount: "0",
  freight_charges: "0",
  other_charges: "0",
  discount_amount: "0",
  exchange_rate: "1",
  gst_percent: 18,
  payment_terms: "",
  requires_advance_payment: false,
  delivery_date: "",
  delivery_terms: "Ex-works Noida",
  warranty_terms: "18 months from supply or 12 months from commissioning, whichever is earlier",
  warranty_start_policy: "DISPATCH",
  warranty_period_months: "12",
  warranty_custom_start_date: "",
  ld_terms: "",
  other_terms: "",
  technical_specs: "",
  priority: "NORMAL",
  sales_owner_id: "",
  project_manager_id: "",
  service_manager_id: "",
  assigned_engineer_id: "",
  amc_start_date: todayISO(),
  amc_end_date: "",
  service_frequency: "QUARTERLY",
  planned_pm_visits: "4",
  amc_sla: "24 Hours Response",
  amc_scope: "",
  amc_exclusions: "",
  remarks: "",
  department_codes: ["SAL", "ENG", "ACC"],
  customer_po_no: "",
  customer_po_date: "",
  po_currency: "INR",
  po_basic_value: "",
  po_tax_amount: "0",
  po_other_charges: "0",
  po_discount: "0",
  po_exchange_rate: "",
  po_converted_currency: "INR",
  items: [blankItem()],
};

function Section({ title, children, hint, badge }) {
  return (
    <div className="bg-card border rounded-lg">
      <div className="px-5 py-3 border-b flex items-center justify-between gap-2">
        <div>
          <div className="font-semibold text-sm">{title}</div>
          {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        </div>
        {badge}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function validatePoClientFile(file) {
  const ext = "." + String(file.name || "").split(".").pop().toLowerCase();
  if (![".pdf", ".xls", ".xlsx"].includes(ext)) {
    return "Only PDF, XLS, and XLSX Customer PO documents are supported.";
  }
  if (file.size > 50 * 1024 * 1024) {
    return "Customer PO document size must not exceed 50 MB.";
  }
  return null;
}

export default function OrderForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const nav = useNavigate();
  const { user, can } = useAuth();
  const meta = useMeta();
  const com = user?.department?.commercial_access;
  const [f, setF] = useState(isEdit ? null : EMPTY);
  const [customers, setCustomers] = useState([]);
  const [inventoryItems, setInventoryItems] = useState([]);
  const [orderNo, setOrderNo] = useState("");
  const [orderStatus, setOrderStatus] = useState("");
  const [returnedReason, setReturnedReason] = useState("");
  const [poDocs, setPoDocs] = useState([]);
  const [queuedPoFiles, setQueuedPoFiles] = useState([]);
  const [supDocs, setSupDocs] = useState([]);
  const [queuedSupFiles, setQueuedSupFiles] = useState([]);
  const [uploadingPo, setUploadingPo] = useState(false);
  const [poPreview, setPoPreview] = useState(null);
  const [previewSupDoc, setPreviewSupDoc] = useState(null);
  const [pendingCurrencyChange, setPendingCurrencyChange] = useState(null);
  const [origSegment, setOrigSegment] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/customers", { params: { status: "active" } }).then((r) => setCustomers(r.data));
    api.get("/inventory", { params: { page_size: 500 } }).then((r) => setInventoryItems(r.data?.items || r.data || [])).catch(() => {});
    if (id) {
      api.get(`/orders/${id}`).then((r) => {
        const o = r.data;
        setOrderNo(o.order_no);
        setOrderStatus(o.status || "");
        setReturnedReason(o.returned_reason || "");
        setPoDocs(o.po_documents || []);
        api.get(`/orders/${id}/supporting-documents`).then((sr) => setSupDocs(sr.data?.items || [])).catch(() => {});
        const hasBasic = o.basic_value !== null && o.basic_value !== undefined;
        const curr = o.order_currency || o.currency || "INR";
        const isExportOrder = String(o.business_type || "").toUpperCase() === "EXPORT";
        const useOrderFallbackForPo = !isExportOrder && (!o.po_basic_value || Number(o.po_basic_value) === 0) && Number(o.basic_value || 0) > 0;
        const fallbackPoOther = Number(o.freight_charges || 0) + Number(o.other_charges || 0);
        setF({
          ...EMPTY,
          customer_id: String(o.customer_id || ""),
          end_customer: o.end_customer || "",
          project_name: o.project_name || "",
          project_location: o.project_location || "",
          assigned_department: o.assigned_department || "",
          business_segment: o.business_segment || "",
          industry: o.industry || "",
          revenue_type: o.revenue_type || "",
          segment_change_reason: "",
          business_type: o.business_type || "",
          country: o.country || "",
          order_type: o.order_type || "",
          order_date: o.order_date || todayISO(),
          order_currency: curr,
          basic_value: hasBasic ? String(o.basic_value) : (o.order_value !== null && o.order_value !== undefined ? String(o.order_value) : ""),
          tax_amount: o.tax_amount !== null && o.tax_amount !== undefined ? String(o.tax_amount) : "0",
          freight_charges: o.freight_charges !== null && o.freight_charges !== undefined ? String(o.freight_charges) : "0",
          other_charges: o.other_charges !== null && o.other_charges !== undefined ? String(o.other_charges) : "0",
          discount_amount: o.discount_amount !== null && o.discount_amount !== undefined ? String(o.discount_amount) : "0",
          exchange_rate: curr === "INR" ? "1" : (o.exchange_rate !== null && o.exchange_rate !== undefined ? String(o.exchange_rate) : ""),
          gst_percent: o.gst_percent ?? 18,
          payment_terms: o.payment_terms || "",
          requires_advance_payment: Boolean(o.requires_advance_payment),
          delivery_date: o.delivery_date || "",
          delivery_terms: o.delivery_terms || "Ex-works Noida",
          warranty_terms: o.warranty_terms || "",
          warranty_start_policy: o.warranty_start_policy || "DISPATCH",
          warranty_period_months: o.warranty_period_months != null ? String(o.warranty_period_months) : "12",
          warranty_custom_start_date: o.warranty_custom_start_date || "",
          ld_terms: o.ld_terms || "",
          other_terms: o.other_terms || "",
          technical_specs: o.technical_specs || "",
          priority: o.priority || "NORMAL",
          sales_owner_id: o.sales_owner_id ? String(o.sales_owner_id) : "",
          project_manager_id: o.project_manager_id ? String(o.project_manager_id) : "",
          service_manager_id: o.service_manager_id ? String(o.service_manager_id) : "",
          assigned_engineer_id: o.assigned_engineer_id ? String(o.assigned_engineer_id) : "",
          amc_start_date: o.amc_start_date || o.order_date || todayISO(),
          amc_end_date: o.amc_end_date || "",
          service_frequency: o.service_frequency || "QUARTERLY",
          planned_pm_visits: o.planned_pm_visits != null ? String(o.planned_pm_visits) : "4",
          amc_sla: o.amc_sla || "24 Hours Response",
          amc_scope: o.amc_scope || "",
          amc_exclusions: o.amc_exclusions || "",
          remarks: o.remarks || "",
          department_codes: o.departments || ["SAL", "ENG", "ACC"],
          customer_po_no: o.customer_po_no || "",
          customer_po_date: o.customer_po_date || "",
          po_currency: o.po_currency || curr || "INR",
          po_basic_value: useOrderFallbackForPo
            ? String(o.basic_value)
            : (o.po_basic_value !== null && o.po_basic_value !== undefined ? String(o.po_basic_value) : ""),
          po_tax_amount: useOrderFallbackForPo
            ? String(o.tax_amount ?? 0)
            : (o.po_tax_amount !== null && o.po_tax_amount !== undefined ? String(o.po_tax_amount) : "0"),
          po_other_charges: useOrderFallbackForPo
            ? String(fallbackPoOther)
            : (o.po_other_charges !== null && o.po_other_charges !== undefined ? String(o.po_other_charges) : "0"),
          po_discount: useOrderFallbackForPo
            ? String(o.discount_amount ?? 0)
            : (o.po_discount !== null && o.po_discount !== undefined ? String(o.po_discount) : "0"),
          po_exchange_rate: o.po_exchange_rate !== null && o.po_exchange_rate !== undefined ? String(o.po_exchange_rate) : "",
          po_converted_currency: o.po_converted_currency || "INR",
          items: (o.items && o.items.length > 0)
            ? o.items.map((i) => ({
                inventory_item_id: i.inventory_item_id ? String(i.inventory_item_id) : "",
                item_code: i.item_code || "",
                description: i.description,
                panel_type: i.panel_type || "",
                quantity: i.quantity,
                unit: i.unit,
                unit_price: i.unit_price ?? 0,
                hsn_code: i.hsn_code || "",
                remarks: i.remarks || "",
              }))
            : [blankItem()],
        });
        setOrigSegment(o.business_segment || "");
      });
    }
  }, [id]);

  const itemsTotal = useMemo(() => (f?.items || []).reduce((s, i) => s + Number(i.quantity || 0) * Number(i.unit_price || 0), 0), [f?.items]);

  const orderFin = useMemo(() => {
    if (!f) return null;
    const basicInput = f.basic_value === "" ? itemsTotal : f.basic_value;
    return calcOrderFinancials({
      basic_value: basicInput,
      tax_amount: f.tax_amount || 0,
      freight_charges: f.freight_charges || 0,
      other_charges: f.other_charges || 0,
      discount_amount: f.discount_amount || 0,
      order_currency: f.order_currency || "INR",
      exchange_rate: f.order_currency === "INR" ? 1 : (f.exchange_rate || 0),
    });
  }, [f, itemsTotal]);

  const poFin = useMemo(() => {
    if (!f) return null;
    return calcPoFinancials({
      po_currency: f.po_currency || "INR",
      po_basic_value: f.po_basic_value || 0,
      po_tax_amount: f.po_tax_amount || 0,
      po_other_charges: f.po_other_charges || 0,
      po_discount: f.po_discount || 0,
      po_exchange_rate: f.po_exchange_rate || null,
    });
  }, [f]);

  const countryOptions = useMemo(() => {
    const list = meta?.countries?.length ? meta.countries : FALLBACK_COUNTRIES;
    return list.map((c) => ({ value: c, label: c, keywords: c }));
  }, [meta?.countries]);

  const currencyOptions = useMemo(() => {
    const list = meta?.currencies?.length ? meta.currencies : FALLBACK_CURRENCIES;
    return list.map((c) => ({
      value: c.code,
      label: `${c.code} — ${c.name}`,
      keywords: `${c.code} ${c.name}`,
    }));
  }, [meta?.currencies]);

  const customerOptions = useMemo(
    () => customers.map((c) => ({ value: String(c.id), label: c.name, keywords: `${c.name} ${c.customer_code || ""} ${c.city || ""}` })),
    [customers]
  );

  const inventoryOptions = useMemo(
    () => [
      { value: "", label: "— Free-text / Custom item —", keywords: "custom manual" },
      ...(inventoryItems || []).map((it) => ({
        value: String(it.id),
        label: `${it.item_code || `#${it.id}`} — ${it.name} (Stock: ${it.current_stock ?? 0})`,
        keywords: `${it.item_code || ""} ${it.name || ""} ${it.part_no || ""}`,
      })),
    ],
    [inventoryItems]
  );

  const orderTypes = meta?.order_types?.length ? meta.order_types : DEFAULT_ORDER_TYPES;

  if (!f || !meta) return <Loading />;

  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e?.target ? e.target.value : e }));
  const setItem = (i, k, v) => setF((prev) => ({ ...prev, items: prev.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const toggleDept = (code) =>
    setF((prev) => ({
      ...prev,
      department_codes: prev.department_codes.includes(code)
        ? prev.department_codes.filter((c) => c !== code)
        : [...prev.department_codes, code],
    }));

  const hasEnteredOrderFinancials = () => {
    const vals = [f.basic_value, f.tax_amount, f.freight_charges, f.other_charges, f.discount_amount];
    return vals.some((v) => v !== "" && v !== undefined && v !== null && Number(v) !== 0);
  };

  const applyCurrencyChange = (nextCurrency) => {
    setF((prev) => ({
      ...prev,
      order_currency: nextCurrency,
      exchange_rate: nextCurrency === "INR" ? "1" : (prev.order_currency === "INR" ? "" : prev.exchange_rate),
    }));
  };

  const requestCurrencyChange = (nextCurrency) => {
    if (!nextCurrency || nextCurrency === f.order_currency) return;
    if (hasEnteredOrderFinancials()) {
      setPendingCurrencyChange({ from: f.order_currency, to: nextCurrency });
      return;
    }
    applyCurrencyChange(nextCurrency);
  };

  const handleBusinessTypeChange = (nextBt) => {
    setF((prev) => {
      const next = { ...prev, business_type: nextBt };
      if (nextBt === "LOCAL") {
        next.country = "India";
        if (!isEdit && !hasEnteredOrderFinancials()) {
          next.order_currency = "INR";
          next.exchange_rate = "1";
        }
      } else if (nextBt === "EXPORT") {
        if (prev.country === "India") next.country = "";
      }
      return next;
    });
  };

  const handlePoFileSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    for (const file of files) {
      const errMsg = validatePoClientFile(file);
      if (errMsg) {
        toast.error(errMsg);
        return;
      }
    }
    if (!isEdit) {
      setQueuedPoFiles((prev) => [...prev, ...files]);
      toast.success(`${files.length} PO document(s) queued — will upload upon saving order.`);
      return;
    }
    setUploadingPo(true);
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.append("file", file);
        const r = await api.post(`/orders/${id}/po-documents`, fd);
        const added = r.data?.items || (r.data?.id ? [r.data] : []);
        setPoDocs((prev) => [...added, ...prev]);
      }
      toast.success("Customer PO document uploaded");
    } catch (err) {
      toast.error(errText(err, "PO upload failed"));
    } finally {
      setUploadingPo(false);
    }
  };

  const deletePoDoc = async (docId) => {
    try {
      await api.delete(`/orders/${id}/po-documents/${docId}`);
      setPoDocs((prev) => prev.filter((d) => d.id !== docId));
      toast.success("Customer PO document removed");
    } catch (err) {
      toast.error(errText(err, "Unable to delete PO document"));
    }
  };

  const handleOrderTypeChange = (nextType) => {
    setF((prev) => {
      let nextDepts = [...(prev.department_codes || ["SAL"])];
      if (nextType === "Trading") {
        nextDepts = Array.from(new Set([...nextDepts.filter((d) => d !== "ENG"), "SAL", "STR", "PUR", "ACC", "DSP"]));
      } else if (nextType === "AMC") {
        nextDepts = Array.from(new Set([...nextDepts, "SAL", "SRV", "ACC"]));
      }
      const inferredRevType = prev.revenue_type || (
        nextType === "AMC" ? "AMC"
          : nextType === "Service" ? "Service"
          : nextType === "Trading" ? "Product Sale"
          : nextType === "Project" || nextType === "Turnkey" ? "Project"
          : ""
      );
      return {
        ...prev,
        order_type: nextType,
        revenue_type: inferredRevType,
        assigned_department: nextType === "Trading" ? "STR" : nextType === "AMC" ? "SRV" : (prev.assigned_department || "ENG"),
        department_codes: nextDepts,
      };
    });
  };

  const handleSupFileSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    if (!isEdit) {
      setQueuedSupFiles((prev) => [...prev, ...files]);
      toast.success(`${files.length} supporting file(s) queued — will upload upon saving.`);
      return;
    }
    try {
      const fd = new FormData();
      fd.append("module_stage", "ORDER");
      for (const file of files) fd.append("files", file);
      const r = await api.post(`/orders/${id}/supporting-documents`, fd);
      setSupDocs((prev) => [...(r.data?.items || []), ...prev]);
      toast.success("Supporting documents uploaded");
    } catch (err) {
      toast.error(errText(err, "Supporting upload failed"));
    }
  };

  const deleteSupDoc = async (docId) => {
    try {
      await api.delete(`/order-supporting-documents/${docId}`);
      setSupDocs((prev) => prev.filter((d) => d.id !== docId));
      toast.success("Supporting document deleted");
    } catch (err) {
      toast.error(errText(err, "Unable to delete supporting document"));
    }
  };

  const saveOrder = async (submitAfterSave = false) => {
    if (!f.customer_id) { toast.error("Customer Name is required"); return; }
    if (!f.project_name.trim()) { toast.error("Project Name is required"); return; }

    if (!f.business_segment) {
      toast.error("Business Segment is required");
      return;
    }
    if (!isEdit) {
      if (!["LOCAL", "EXPORT"].includes(f.business_type)) {
        toast.error("Business Type is required (Local or Export)");
        return;
      }
      if (!f.order_type) {
        toast.error("Order Type is required");
        return;
      }
    }
    if (f.business_type === "EXPORT" && !f.country) {
      toast.error("Destination Country is required for Export orders");
      return;
    }

    if (com) {
      if (f.business_type === "EXPORT") {
        if (!f.order_currency) { toast.error("Order Currency is required"); return; }
        if (f.order_currency !== "INR" && !(Number(f.exchange_rate) > 0)) {
          toast.error(`Exchange Rate greater than 0 is required for ${f.order_currency}`);
          return;
        }
        if (orderFin && orderFin.total_order_value < 0) {
          toast.error("Total Order Value cannot be negative");
          return;
        }
      }
      if (poFin && poFin.po_total_value < 0) {
        toast.error("PO Total Value cannot be negative");
        return;
      }
    }

    setBusy(true);
    const isExportJob = f.business_type === "EXPORT";
    const effectiveBasic = isExportJob
      ? (f.basic_value === "" ? itemsTotal : Number(f.basic_value || 0))
      : (f.po_basic_value !== "" ? Number(f.po_basic_value || 0) : (f.basic_value !== "" ? Number(f.basic_value || 0) : itemsTotal));
    const body = {
      customer_id: Number(f.customer_id),
      end_customer: f.end_customer || "",
      project_name: f.project_name.trim(),
      project_location: f.project_location,
      assigned_department: f.assigned_department || null,
      business_segment: f.business_segment || null,
      industry: f.industry || null,
      revenue_type: f.revenue_type || null,
      segment_change_reason: isEdit && origSegment && origSegment !== f.business_segment ? (f.segment_change_reason || null) : null,
      business_type: f.business_type || null,
      country: f.business_type === "LOCAL" ? "India" : (f.country || null),
      order_type: f.order_type || null,
      order_date: f.order_date || null,
      customer_po_no: f.customer_po_no,
      customer_po_date: f.customer_po_date || null,
      delivery_date: f.delivery_date || null,
      delivery_terms: f.delivery_terms,
      warranty_terms: f.warranty_terms,
      warranty_start_policy: f.warranty_start_policy || "DISPATCH",
      warranty_period_months: Number(f.warranty_period_months || 12),
      warranty_custom_start_date: f.warranty_start_policy === "CUSTOM" ? (f.warranty_custom_start_date || null) : null,
      technical_specs: f.technical_specs,
      priority: f.priority,
      sales_owner_id: f.sales_owner_id ? Number(f.sales_owner_id) : null,
      project_manager_id: f.project_manager_id ? Number(f.project_manager_id) : null,
      service_manager_id: f.service_manager_id ? Number(f.service_manager_id) : null,
      assigned_engineer_id: f.assigned_engineer_id ? Number(f.assigned_engineer_id) : null,
      amc_start_date: f.order_type === "AMC" ? (f.amc_start_date || null) : null,
      amc_end_date: f.order_type === "AMC" ? (f.amc_end_date || null) : null,
      service_frequency: f.order_type === "AMC" ? (f.service_frequency || "QUARTERLY") : null,
      planned_pm_visits: f.order_type === "AMC" && f.planned_pm_visits !== "" ? Number(f.planned_pm_visits) : null,
      amc_sla: f.order_type === "AMC" ? (f.amc_sla || "") : "",
      amc_scope: f.order_type === "AMC" ? (f.amc_scope || "") : "",
      amc_exclusions: f.order_type === "AMC" ? (f.amc_exclusions || "") : "",
      remarks: f.remarks,
      department_codes: f.department_codes,
      items: f.items
        .filter((i) => i.description.trim())
        .map((i) => ({
          ...i,
          inventory_item_id: i.inventory_item_id ? Number(i.inventory_item_id) : null,
          item_code: i.item_code || null,
          quantity: Number(i.quantity || 1),
          qty: Number(i.quantity || 1),
          unit_price: Number(i.unit_price || 0),
          panel_type: i.panel_type || null,
        })),
    };

    if (com) {
      Object.assign(body, {
        order_currency: isExportJob ? (f.order_currency || "INR") : "INR",
        currency: isExportJob ? (f.order_currency || "INR") : "INR",
        basic_value: effectiveBasic,
        tax_amount: isExportJob ? Number(f.tax_amount || 0) : Number(f.po_tax_amount || 0),
        freight_charges: isExportJob ? Number(f.freight_charges || 0) : 0,
        other_charges: isExportJob ? Number(f.other_charges || 0) : Number(f.po_other_charges || 0),
        discount_amount: isExportJob ? Number(f.discount_amount || 0) : Number(f.po_discount || 0),
        exchange_rate: !isExportJob || f.order_currency === "INR" ? 1 : Number(f.exchange_rate || 1),
        gst_percent: Number(f.gst_percent || 0),
        payment_terms: f.payment_terms,
        requires_advance_payment: Boolean(f.requires_advance_payment),
        ld_terms: f.ld_terms,
        other_terms: f.other_terms,
        po_currency: f.po_currency || (isExportJob ? f.order_currency : "INR") || "INR",
        po_basic_value: f.po_basic_value === "" ? 0 : Number(f.po_basic_value),
        po_tax_amount: Number(f.po_tax_amount || 0),
        po_other_charges: Number(f.po_other_charges || 0),
        po_discount: Number(f.po_discount || 0),
        po_exchange_rate: f.po_exchange_rate !== "" ? Number(f.po_exchange_rate) : null,
        po_converted_currency: f.po_exchange_rate !== "" ? (f.po_converted_currency || "INR") : null,
      });
    }

    try {
      let targetOrderId = id;
      let createdOrderNo = orderNo;
      let folderPath = "";
      if (isEdit) {
        await api.put(`/orders/${id}`, body);
        toast.success("Order updated");
      } else {
        const r = await api.post("/orders", body);
        targetOrderId = r.data.id;
        createdOrderNo = r.data.order_no;
        folderPath = r.data.folder_path;
        for (const file of queuedPoFiles) {
          const fd = new FormData();
          fd.append("file", file);
          await api.post(`/orders/${targetOrderId}/po-documents`, fd);
        }
        if (queuedSupFiles.length > 0) {
          const sfd = new FormData();
          sfd.append("module_stage", "ORDER");
          for (const sf of queuedSupFiles) sfd.append("files", sf);
          await api.post(`/orders/${targetOrderId}/supporting-documents`, sfd);
        }
        toast.success(`Order ${createdOrderNo} created`, { description: `Folder created: ${folderPath}` });
      }
      if (submitAfterSave && targetOrderId) {
        await api.post(`/orders/${targetOrderId}/submit`, { remarks: "Submitted from Order Form" });
        toast.success("Submitted for Confirmation");
      }
      nav(`/orders/${targetOrderId}`);
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const save = (e) => {
    e.preventDefault();
    saveOrder(false);
  };

  const canUploadPo = can("orders.edit") || can("orders.create") || can("documents.upload");

  return (
    <form onSubmit={save} data-testid="order-form">
      <button type="button" onClick={() => nav(-1)} className="text-sm text-muted-foreground hover:text-slate-900 flex items-center gap-1 mb-2">
        <ArrowLeft className="h-4 w-4" />Back
      </button>
      <PageHeader
        eyebrow={isEdit ? orderNo : "New order · Order & Project numbers generated per Financial Settings"}
        title={isEdit ? "Edit order" : "Book a new order"}
        subtitle="Complete domestic & international export order classification, multi-currency financial details, and Customer PO tracking."
      >
        <Button type="button" variant="outline" onClick={() => nav(-1)}>Cancel</Button>
        <Button type="submit" disabled={busy} data-testid="order-save-button">
          <Save className="h-4 w-4 mr-1.5" />{busy ? "Saving…" : isEdit ? "Save changes" : "Save Draft"}
        </Button>
        {(!isEdit || ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(orderStatus)) && (
          <Button type="button" disabled={busy} variant="secondary" onClick={() => saveOrder(true)} data-testid="order-save-submit-button">
            Save &amp; Submit for Confirmation
          </Button>
        )}
      </PageHeader>

      {isEdit && orderStatus === "RETURNED_FOR_CORRECTION" && (
        <div className="mb-4 rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-xs text-orange-900" data-testid="order-form-returned-banner">
          <b>Returned for Correction:</b> {returnedReason || "Please review and resubmit for confirmation."}
        </div>
      )}

      <div className="space-y-4">
        {/* SECTION A – ORDER INFORMATION */}
        <Section title="Section A — Order Information" hint="Core order classification, customer, business type, country, and operational metadata.">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <Field label="Order Number">
              <Input value={isEdit ? orderNo : "Auto-generated on save"} readOnly disabled className="bg-slate-50 font-mono text-xs" data-testid="order-no-display" />
            </Field>
            <Field label="Order Date" required>
              <Input type="date" data-testid="order-date-input" value={f.order_date || ""} onChange={set("order_date")} required />
            </Field>
            <Field label="Customer Name" required>
              <SearchableSelect
                options={customerOptions}
                value={f.customer_id}
                onValueChange={(v) => {
                  const c = customers.find((x) => String(x.id) === v);
                  setF((prev) => ({
                    ...prev,
                    customer_id: v,
                    payment_terms: prev.payment_terms || c?.payment_terms || "",
                    industry: prev.industry || c?.industry || "",
                  }));
                }}
                placeholder="Select customer"
                searchPlaceholder="Search customer…"
                testId="order-customer-select"
              />
            </Field>
            <Field label="Project Name" required>
              <Input data-testid="order-project-name-input" value={f.project_name} onChange={set("project_name")} required />
            </Field>
            <Field label="End Customer">
              <Input data-testid="order-end-customer-input" value={f.end_customer} onChange={set("end_customer")} placeholder="End client (if different)" />
            </Field>
            <Field label="Business Type" required={!isEdit}>
              <Select value={f.business_type || undefined} onValueChange={handleBusinessTypeChange}>
                <SelectTrigger data-testid="order-business-type-select">
                  <SelectValue placeholder="Select Local or Export" />
                </SelectTrigger>
                <SelectContent>
                  {BUSINESS_TYPES.map((bt) => (
                    <SelectItem key={bt.value} value={bt.value}>{bt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {f.business_type === "LOCAL" ? (
              <Field label="Country" hint="Automatically set to India for Local orders">
                <Input value="India" readOnly disabled className="bg-slate-50 font-medium" data-testid="order-country-readonly" />
              </Field>
            ) : f.business_type === "EXPORT" ? (
              <Field label="Country (Destination)" required>
                <SearchableSelect
                  options={countryOptions}
                  value={f.country}
                  onValueChange={(v) => setF((prev) => ({ ...prev, country: v }))}
                  placeholder="Select destination country"
                  searchPlaceholder="Search country…"
                  testId="order-country-select"
                />
              </Field>
            ) : (
              <Field label="Country" hint={isEdit ? "Historical order (select Business Type to classify)" : "Select Business Type first"}>
                <Input value={f.country || "—"} readOnly disabled className="bg-slate-50 text-muted-foreground" />
              </Field>
            )}
            <Field label="Order Type" required={!isEdit}>
              <Select value={f.order_type || undefined} onValueChange={handleOrderTypeChange}>
                <SelectTrigger data-testid="order-type-select">
                  <SelectValue placeholder="Select order type" />
                </SelectTrigger>
                <SelectContent>
                  {orderTypes.map((ot) => (
                    <SelectItem key={ot} value={ot}>{ot}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Business segment" required>
              <SegmentSelect
                value={f.business_segment || ""}
                onValueChange={set("business_segment")}
                allowInactive={isEdit}
                testId="order-segment-select"
              />
            </Field>
            <Field label="Customer industry" hint="Customer's end industry (e.g. Sugar, Cement, Pharma)">
              <Input
                data-testid="order-industry-input"
                value={f.industry || ""}
                onChange={set("industry")}
                placeholder="e.g. Sugar Industry, Cement, Pharma"
              />
            </Field>
            <Field label="Revenue type" hint="Commercial nature (Project, Product Sale, AMC, Service)">
              <RevenueTypeSelect
                value={f.revenue_type || ""}
                onValueChange={set("revenue_type")}
                testId="order-revenue-type-select"
              />
            </Field>
            {isEdit && origSegment && f.business_segment && origSegment !== f.business_segment && (
              <Field label="Segment change reason" className="md:col-span-2 xl:col-span-3" hint="Recorded in audit history">
                <Input
                  data-testid="order-segment-change-reason"
                  value={f.segment_change_reason || ""}
                  onChange={set("segment_change_reason")}
                  placeholder="Reason for changing Business Segment"
                />
              </Field>
            )}
            <Field label="Site / project location">
              <Input data-testid="order-project-location-input" value={f.project_location} onChange={set("project_location")} />
            </Field>
            <Field label="Assigned Department" hint="Auto-set by Order Type (STR for Trading, SRV for AMC)">
              <Select value={f.assigned_department || undefined} onValueChange={set("assigned_department")}>
                <SelectTrigger data-testid="order-assigned-dept-select"><SelectValue placeholder="Auto by Order Type" /></SelectTrigger>
                <SelectContent>{meta.departments.map((d) => <SelectItem key={d.code} value={d.code}>{d.name} ({d.code})</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={f.priority} onValueChange={set("priority")}>
                <SelectTrigger data-testid="order-priority-select"><SelectValue /></SelectTrigger>
                <SelectContent>{["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Expected / contractual delivery date">
              <Input type="date" data-testid="order-delivery-date-input" value={f.delivery_date || ""} onChange={set("delivery_date")} />
            </Field>
            <Field label="Delivery terms">
              <Input data-testid="order-delivery-terms-input" value={f.delivery_terms} onChange={set("delivery_terms")} />
            </Field>
            <Field label="Sales owner">
              <Select value={f.sales_owner_id || undefined} onValueChange={set("sales_owner_id")}>
                <SelectTrigger data-testid="order-sales-owner-select"><SelectValue placeholder="Defaults to you" /></SelectTrigger>
                <SelectContent className="max-h-72">{meta.users.filter((u) => ["SAL", "MGT"].includes(u.department)).map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Project manager">
              <Select value={f.project_manager_id || undefined} onValueChange={set("project_manager_id")}>
                <SelectTrigger data-testid="order-pm-select"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent className="max-h-72">{meta.users.filter((u) => ["PRJ", "ENG", "MGT"].includes(u.department)).map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>

          {f.order_type === "AMC" && (
            <div className="mt-5 pt-4 border-t grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" data-testid="order-amc-fields">
              <div className="md:col-span-2 xl:col-span-3 text-xs font-semibold uppercase tracking-wide text-primary">
                AMC Contract &amp; Maintenance Schedule Details
              </div>
              <Field label="AMC Start Date"><Input type="date" value={f.amc_start_date || ""} onChange={set("amc_start_date")} data-testid="order-amc-start-input" /></Field>
              <Field label="AMC End Date"><Input type="date" value={f.amc_end_date || ""} onChange={set("amc_end_date")} data-testid="order-amc-end-input" /></Field>
              <Field label="Service Frequency">
                <Select value={f.service_frequency || "QUARTERLY"} onValueChange={set("service_frequency")}>
                  <SelectTrigger data-testid="order-amc-freq-select"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"].map((fq) => <SelectItem key={fq} value={fq}>{fq.replace(/_/g, " ")}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Planned PM Visits"><Input type="number" min="1" value={f.planned_pm_visits} onChange={set("planned_pm_visits")} data-testid="order-amc-visits-input" /></Field>
              <Field label="Service SLA"><Input value={f.amc_sla} onChange={set("amc_sla")} placeholder="e.g. 24h response / 48h resolution" /></Field>
              <Field label="Service Manager">
                <Select value={f.service_manager_id || undefined} onValueChange={set("service_manager_id")}>
                  <SelectTrigger><SelectValue placeholder="Assign Service Manager" /></SelectTrigger>
                  <SelectContent className="max-h-72">{meta.users.filter((u) => ["SRV", "MGT", "ENG"].includes(u.department)).map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="AMC Scope" className="xl:col-span-2"><Textarea rows={2} value={f.amc_scope} onChange={set("amc_scope")} /></Field>
              <Field label="AMC Exclusions"><Textarea rows={2} value={f.amc_exclusions} onChange={set("amc_exclusions")} /></Field>
            </div>
          )}
        </Section>

        {/* SECTION B – FINANCIAL INFORMATION (Only opens for Export jobs) */}
        {f.business_type === "EXPORT" && (
        <Section
          title="Section B — Financial Information"
          hint={com ? "ISO 4217 multi-currency financials with exact decimal calculation and immutable INR equivalent snapshot." : "Commercial & financial fields are restricted to authorised departments."}
        >
          {com ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                <Field label="Order Currency (ISO 4217)" required>
                  <SearchableSelect
                    options={currencyOptions}
                    value={f.order_currency}
                    onValueChange={requestCurrencyChange}
                    placeholder="Select currency"
                    searchPlaceholder="Search currency (e.g. USD, EUR, AED, INR)…"
                    testId="order-currency-select"
                  />
                </Field>
                <Field
                  label={`Basic Order Value (${f.order_currency})`}
                  hint={itemsTotal > 0 ? `Scope items total: ${formatCurrencyAmount(f.order_currency, itemsTotal)}` : undefined}
                >
                  <div className="flex gap-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      data-testid="order-basic-value-input"
                      value={f.basic_value}
                      onChange={set("basic_value")}
                      placeholder={String(itemsTotal || 0)}
                    />
                    {itemsTotal > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 text-xs"
                        onClick={() => setF((prev) => ({ ...prev, basic_value: String(itemsTotal) }))}
                      >
                        Use Items
                      </Button>
                    )}
                  </div>
                </Field>
                <Field label={`GST / Tax Amount (${f.order_currency})`}>
                  <Input type="number" min="0" step="any" data-testid="order-tax-amount-input" value={f.tax_amount} onChange={set("tax_amount")} />
                </Field>
                <Field label={`Freight Charges (${f.order_currency})`}>
                  <Input type="number" min="0" step="any" data-testid="order-freight-charges-input" value={f.freight_charges} onChange={set("freight_charges")} />
                </Field>
                <Field label={`Other Charges (${f.order_currency})`}>
                  <Input type="number" min="0" step="any" data-testid="order-other-charges-input" value={f.other_charges} onChange={set("other_charges")} />
                </Field>
                <Field label={`Discount (${f.order_currency})`}>
                  <Input type="number" min="0" step="any" data-testid="order-discount-amount-input" value={f.discount_amount} onChange={set("discount_amount")} />
                </Field>
                <Field label="Total Order Value (Auto)" hint="Basic + Tax + Freight + Other − Discount">
                  <Input
                    readOnly
                    value={orderFin ? formatCurrencyAmount(f.order_currency, orderFin.total_order_value) : "—"}
                    className="bg-slate-50 font-semibold tabular"
                    data-testid="order-total-value-display"
                  />
                </Field>
                <Field
                  label={`Exchange Rate (1 ${f.order_currency} → INR)`}
                  required={f.order_currency !== "INR"}
                  hint={f.order_currency === "INR" ? "Fixed at 1 for INR orders" : "Stored permanently with order"}
                >
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    data-testid="order-exchange-rate-input"
                    value={f.order_currency === "INR" ? "1" : f.exchange_rate}
                    onChange={set("exchange_rate")}
                    readOnly={f.order_currency === "INR"}
                    disabled={f.order_currency === "INR"}
                    className={f.order_currency === "INR" ? "bg-slate-50" : ""}
                    placeholder="e.g. 84.50"
                  />
                </Field>
                <Field label="INR Equivalent Value (Auto)" hint="Total Order Value × Exchange Rate">
                  <Input
                    readOnly
                    value={orderFin ? formatCurrencyAmount("INR", orderFin.inr_equivalent_value) : "—"}
                    className="bg-emerald-50/60 border-emerald-200 font-semibold tabular text-emerald-900"
                    data-testid="order-inr-equivalent-display"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-2 border-t">
                <Field label="GST % (Reference)"><Input type="number" min="0" max="28" step="any" data-testid="order-gst-input" value={f.gst_percent} onChange={set("gst_percent")} /></Field>
                <Field label="Payment terms"><Input data-testid="order-payment-terms-input" value={f.payment_terms} onChange={set("payment_terms")} /></Field>
                <Field label="Liquidated damages (LD)"><Input data-testid="order-ld-input" value={f.ld_terms} onChange={set("ld_terms")} /></Field>
                <Field label="Other commercial terms"><Input data-testid="order-other-terms-input" value={f.other_terms} onChange={set("other_terms")} /></Field>
                <label className="flex items-center gap-2 text-xs md:col-span-2 cursor-pointer">
                  <Checkbox checked={Boolean(f.requires_advance_payment)} onCheckedChange={(v) => setF((p) => ({ ...p, requires_advance_payment: Boolean(v) }))} data-testid="order-advance-payment-checkbox" />
                  Require full advance payment before dispatch (leave unchecked for Credit Orders)
                </label>
              </div>
            </div>
          ) : (
            <div className="text-sm text-muted-foreground flex items-center gap-2">
              <Lock className="h-4 w-4" />Financial details are visible and editable only to Management, Sales, Accounts, and Admin.
            </div>
          )}
        </Section>
        )}

        {/* SECTION C – CUSTOMER PO INFORMATION */}
        <Section
          title="Section C — Customer PO Information"
          hint={f.business_type === "EXPORT"
            ? "Retain Customer Purchase Order amounts and currency separately without overwriting ERP Order Currency."
            : "Customer Purchase Order details, INR commercial terms, and PO document attachment."}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              <Field label="Customer PO Number" hint="Required before submitting for approval">
                <Input data-testid="order-po-no-input" value={f.customer_po_no} onChange={set("customer_po_no")} />
              </Field>
              <Field label="Customer PO Date">
                <Input type="date" data-testid="order-po-date-input" value={f.customer_po_date || ""} onChange={set("customer_po_date")} />
              </Field>
              {com && (
                <>
                  <Field label="PO Currency">
                    <SearchableSelect
                      options={currencyOptions}
                      value={f.po_currency}
                      onValueChange={(v) => setF((prev) => ({ ...prev, po_currency: v }))}
                      placeholder="Select PO currency"
                      searchPlaceholder="Search PO currency…"
                      testId="order-po-currency-select"
                    />
                  </Field>
                  <Field
                    label={`PO Basic Value (${f.po_currency})`}
                    hint={f.business_type !== "EXPORT" && itemsTotal > 0 ? `Scope items total: ${formatCurrencyAmount(f.po_currency, itemsTotal)}` : undefined}
                  >
                    <div className="flex gap-1.5">
                      <Input type="number" min="0" step="any" data-testid="order-po-basic-input" value={f.po_basic_value} onChange={set("po_basic_value")} placeholder={f.business_type !== "EXPORT" && itemsTotal > 0 ? String(itemsTotal) : "0"} />
                      {f.business_type !== "EXPORT" && itemsTotal > 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="shrink-0 text-xs"
                          onClick={() => setF((prev) => ({ ...prev, po_basic_value: String(itemsTotal) }))}
                        >
                          Use Items
                        </Button>
                      )}
                    </div>
                  </Field>
                  <Field label={`PO GST / Tax Amount (${f.po_currency})`}>
                    <Input type="number" min="0" step="any" data-testid="order-po-tax-input" value={f.po_tax_amount} onChange={set("po_tax_amount")} />
                  </Field>
                  <Field label={`PO Freight / Other Charges (${f.po_currency})`}>
                    <Input type="number" min="0" step="any" data-testid="order-po-other-input" value={f.po_other_charges} onChange={set("po_other_charges")} />
                  </Field>
                  <Field label={`PO Discount (${f.po_currency})`}>
                    <Input type="number" min="0" step="any" data-testid="order-po-discount-input" value={f.po_discount} onChange={set("po_discount")} />
                  </Field>
                  <Field label="PO Total Value (Auto)" hint="Stored permanently in original PO currency">
                    <Input
                      readOnly
                      value={poFin ? formatCurrencyAmount(f.po_currency, poFin.po_total_value) : "—"}
                      className="bg-slate-50 font-semibold tabular"
                      data-testid="order-po-total-display"
                    />
                  </Field>
                </>
              )}
            </div>

            {com && f.business_type !== "EXPORT" && (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t" data-testid="order-local-commercial-terms">
                <Field label="GST % (Reference)"><Input type="number" min="0" max="28" step="any" data-testid="order-gst-input" value={f.gst_percent} onChange={set("gst_percent")} /></Field>
                <Field label="Payment terms"><Input data-testid="order-payment-terms-input" value={f.payment_terms} onChange={set("payment_terms")} /></Field>
                <Field label="Liquidated damages (LD)"><Input data-testid="order-ld-input" value={f.ld_terms} onChange={set("ld_terms")} /></Field>
                <Field label="Other commercial terms"><Input data-testid="order-other-terms-input" value={f.other_terms} onChange={set("other_terms")} /></Field>
                <label className="flex items-center gap-2 text-xs md:col-span-2 cursor-pointer">
                  <Checkbox checked={Boolean(f.requires_advance_payment)} onCheckedChange={(v) => setF((p) => ({ ...p, requires_advance_payment: Boolean(v) }))} data-testid="order-advance-payment-checkbox" />
                  Require full advance payment before dispatch (leave unchecked for Credit Orders)
                </label>
              </div>
            )}

            {com && f.po_currency && f.po_currency !== "INR" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-3 rounded-md bg-slate-50 border">
                <Field label={`Optional PO Exchange Rate (1 ${f.po_currency} → INR)`} hint="Recorded separately if conversion reference is needed">
                  <Input type="number" min="0" step="any" data-testid="order-po-exchange-rate-input" value={f.po_exchange_rate} onChange={set("po_exchange_rate")} placeholder="Optional" />
                </Field>
                <Field label="PO Converted INR Reference">
                  <Input
                    readOnly
                    value={poFin?.po_converted_value !== null && poFin?.po_converted_value !== undefined ? formatCurrencyAmount("INR", poFin.po_converted_value) : "Not converted"}
                    className="bg-white tabular"
                    data-testid="order-po-converted-display"
                  />
                </Field>
              </div>
            )}

            {/* PO Document Upload */}
            <div className="border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">Customer PO Document Upload</div>
                  <div className="text-xs text-muted-foreground">Supported formats: PDF, XLS, XLSX · Stored securely outside application source directory</div>
                </div>
                {canUploadPo && (
                  <label className="inline-flex items-center gap-1.5 rounded-md border bg-white px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingPo ? "Uploading…" : "Attach PO File (PDF/XLS/XLSX)"}
                    <input
                      type="file"
                      accept=".pdf,.xls,.xlsx,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      multiple
                      disabled={uploadingPo}
                      onChange={handlePoFileSelect}
                      className="hidden"
                      data-testid="order-po-doc-input"
                    />
                  </label>
                )}
              </div>

              {!isEdit && queuedPoFiles.length > 0 && (
                <div className="space-y-1.5 mt-2">
                  {queuedPoFiles.map((file, idx) => (
                    <div key={idx} className="flex items-center justify-between border rounded-md px-3 py-2 text-xs bg-slate-50">
                      <span className="flex items-center gap-2 font-medium"><FileText className="h-3.5 w-3.5 text-primary" />{file.name} ({fmtBytes(file.size)}) · Queued for upload</span>
                      <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-slate-400 hover:text-red-600" onClick={() => setQueuedPoFiles((prev) => prev.filter((_, j) => j !== idx))}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {isEdit && poDocs.length > 0 && (
                <div className="space-y-1.5 mt-2" data-testid="order-form-po-docs-list">
                  {poDocs.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between border rounded-md px-3 py-2 text-xs bg-white">
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        <FileText className="h-4 w-4 text-primary shrink-0" />
                        <div className="truncate">
                          <span className="font-medium text-slate-900">{doc.original_filename}</span>
                          <span className="text-muted-foreground ml-2">{fmtBytes(doc.file_size)} · {fmtDateTime(doc.uploaded_at)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {doc.original_filename?.toLowerCase().endsWith(".pdf") && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={async () => {
                              try {
                                const res = await api.get(`/orders/${id}/po-documents/${doc.id}/file`, { params: { inline: 1 }, responseType: "blob" });
                                const url = URL.createObjectURL(res.data);
                                setPoPreview({ name: doc.original_filename, url });
                              } catch (err2) { toast.error(errText(err2, "Unable to preview PDF")); }
                            }}
                          >
                            <ExternalLink className="h-3.5 w-3.5 mr-1" />View
                          </Button>
                        )}
                        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => downloadFile(`/orders/${id}/po-documents/${doc.id}/file`, {}, doc.original_filename)}>
                          <Download className="h-3.5 w-3.5 mr-1" />Download
                        </Button>
                        {canUploadPo && (
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-slate-400 hover:text-red-600" onClick={() => deletePoDoc(doc.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {/* Supporting Documents Upload */}
            <div className="border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">Additional Supporting Documents</div>
                  <div className="text-xs text-muted-foreground">Technical specs, BOQ annexures, approvals or correspondence</div>
                </div>
                {canUploadPo && (
                  <label className="inline-flex items-center gap-1.5 rounded-md border bg-white px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />Attach Supporting Files
                    <input type="file" multiple onChange={handleSupFileSelect} className="hidden" data-testid="order-sup-doc-input" />
                  </label>
                )}
              </div>
              {!isEdit && queuedSupFiles.length > 0 && (
                <div className="space-y-1.5 mt-2">
                  {queuedSupFiles.map((file, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 border rounded px-3 py-1.5 text-xs bg-slate-50">
                      <button
                        type="button"
                        onClick={() => setPreviewSupDoc({ localFile: file, original_filename: file.name, mime_type: file.type })}
                        className="min-w-0 flex-1 flex items-center gap-2 text-left hover:text-primary"
                      >
                        <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span className="truncate font-medium hover:underline">{file.name}</span>
                        <span className="text-muted-foreground shrink-0">({fmtBytes(file.size)}) · Queued</span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setPreviewSupDoc({ localFile: file, original_filename: file.name, mime_type: file.type })}
                          data-testid={`order-sup-queued-view-${idx}`}
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" />View
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="h-6 w-6" onClick={() => setQueuedSupFiles((p) => p.filter((_, j) => j !== idx))}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {isEdit && supDocs.length > 0 && (
                <div className="space-y-1.5 mt-2">
                  {supDocs.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 border rounded px-3 py-2 text-xs bg-slate-50/70" data-testid={`order-edit-sup-doc-${d.id}`}>
                      <button
                        type="button"
                        onClick={() => setPreviewSupDoc(d)}
                        className="min-w-0 flex-1 flex items-center gap-2 text-left hover:text-primary"
                      >
                        <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span className="truncate font-medium hover:underline">{d.original_filename}</span>
                        <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono shrink-0">{d.module_stage || "ORDER"}</span>
                        <span className="text-muted-foreground shrink-0">{fmtBytes(d.file_size)}</span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setPreviewSupDoc(d)}
                          data-testid={`order-edit-sup-doc-view-${d.id}`}
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" />View
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => downloadFile(`/order-supporting-documents/${d.id}/file`, {}, d.original_filename)}
                        >
                          <Download className="h-3.5 w-3.5 mr-1" />Download
                        </Button>
                        {canUploadPo && (
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-slate-400 hover:text-red-600" onClick={() => deleteSupDoc(d.id)}>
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
        </Section>

        {/* SCOPE OF SUPPLY */}
        <Section title="Scope of supply" hint={com ? `Line items for this order (${f.order_currency}). Link inventory items for automated Trading stock checks.` : "Pricing fields are restricted to commercial departments."}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[980px]" data-testid="order-items-table">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b">
                  <th className="py-2 pr-2 w-8">#</th>
                  <th className="py-2 pr-2 w-64">Inventory Link (Optional)</th>
                  <th className="py-2 pr-2">Description</th>
                  <th className="py-2 pr-2 w-28">Panel type</th>
                  <th className="py-2 pr-2 w-24">Qty</th>
                  <th className="py-2 pr-2 w-24">Unit</th>
                  {com && <th className="py-2 pr-2 w-32">Unit price ({f.order_currency})</th>}
                  {com && <th className="py-2 pr-2 w-32 text-right">Amount</th>}
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {f.items.map((it, i) => (
                  <tr key={i} className="border-b last:border-0 align-top" data-testid={`order-item-row-${i}`}>
                    <td className="py-2 pr-2 text-muted-foreground tabular pt-4">{i + 1}</td>
                    <td className="py-2 pr-2">
                      <SearchableSelect
                        options={inventoryOptions}
                        value={it.inventory_item_id || ""}
                        onValueChange={(v) => {
                          const inv = inventoryItems.find((x) => String(x.id) === v);
                          setF((prev) => ({
                            ...prev,
                            items: prev.items.map((row, j) =>
                              j !== i
                                ? row
                                : inv
                                  ? {
                                      ...row,
                                      inventory_item_id: String(inv.id),
                                      item_code: inv.item_code || "",
                                      description: row.description || inv.name || "",
                                      unit: inv.unit || row.unit,
                                      hsn_code: inv.hsn_code || row.hsn_code,
                                      unit_price: row.unit_price || inv.unit_cost || 0,
                                    }
                                  : { ...row, inventory_item_id: "", item_code: "" }
                            ),
                          }));
                        }}
                        placeholder="Link inventory…"
                        searchPlaceholder="Search item code / name…"
                        testId={`order-item-inv-${i}`}
                      />
                    </td>
                    <td className="py-2 pr-2"><Input value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} placeholder="e.g. PCC panel 4000A ACB incomer" data-testid={`order-item-description-${i}`} /></td>
                    <td className="py-2 pr-2"><Select value={it.panel_type || undefined} onValueChange={(v) => setItem(i, "panel_type", v)}><SelectTrigger data-testid={`order-item-type-${i}`}><SelectValue placeholder="Type" /></SelectTrigger><SelectContent>{meta.panel_types.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select></td>
                    <td className="py-2 pr-2"><Input type="number" min="0" step="any" value={it.quantity} onChange={(e) => setItem(i, "quantity", e.target.value)} data-testid={`order-item-qty-${i}`} /></td>
                    <td className="py-2 pr-2"><Select value={it.unit} onValueChange={(v) => setItem(i, "unit", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{meta.units.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent></Select></td>
                    {com && <td className="py-2 pr-2"><Input type="number" min="0" step="any" value={it.unit_price} onChange={(e) => setItem(i, "unit_price", e.target.value)} data-testid={`order-item-price-${i}`} /></td>}
                    {com && <td className="py-2 pr-2 text-right tabular pt-4">{formatCurrencyAmount(f.order_currency, Number(it.quantity || 0) * Number(it.unit_price || 0))}</td>}
                    <td className="py-2"><Button type="button" size="icon" variant="ghost" className="h-9 w-9 text-slate-400 hover:text-red-600" disabled={f.items.length === 1} onClick={() => setF((prev) => ({ ...prev, items: prev.items.filter((_, j) => j !== i) }))} data-testid={`order-item-remove-${i}`}><Trash2 className="h-4 w-4" /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between mt-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setF((prev) => ({ ...prev, items: [...prev.items, blankItem()] }))} data-testid="order-add-item-button">
              <Plus className="h-4 w-4 mr-1" />Add line
            </Button>
            {com && <div className="text-sm">Items total: <b className="tabular" data-testid="order-items-total">{formatCurrencyAmount(f.order_currency, itemsTotal)}</b></div>}
          </div>
        </Section>

        <Section title="Technical & warranty" hint="Defines automatic Warranty Certificate start trigger and duration generated on Dispatch.">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <Field label="Warranty Start Policy">
              <Select value={f.warranty_start_policy || "DISPATCH"} onValueChange={set("warranty_start_policy")}>
                <SelectTrigger data-testid="order-warranty-policy-select"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["DISPATCH", "INVOICE", "COMMISSIONING", "DELIVERY", "CUSTOM"].map((wp) => (
                    <SelectItem key={wp} value={wp}>{wp}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Warranty Period (Months)">
              <Input type="number" min="1" value={f.warranty_period_months ?? "12"} onChange={set("warranty_period_months")} data-testid="order-warranty-months-input" />
            </Field>
            {f.warranty_start_policy === "CUSTOM" && (
              <Field label="Custom Warranty Start Date">
                <Input type="date" value={f.warranty_custom_start_date || ""} onChange={set("warranty_custom_start_date")} data-testid="order-warranty-custom-date-input" />
              </Field>
            )}
            <Field label="Technical specifications summary" className="md:col-span-1"><Textarea rows={3} data-testid="order-tech-specs-input" value={f.technical_specs} onChange={set("technical_specs")} /></Field>
            <Field label="Warranty terms" className="xl:col-span-2"><Textarea rows={3} data-testid="order-warranty-input" value={f.warranty_terms} onChange={set("warranty_terms")} /></Field>
            <Field label="Internal remarks" className="md:col-span-2 xl:col-span-3"><Textarea rows={2} data-testid="order-remarks-input" value={f.remarks} onChange={set("remarks")} /></Field>
          </div>
        </Section>

        <Section title="Department access" hint="Departments with 'assigned orders' scope can open this order only when ticked. Sales is always included.">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2" data-testid="order-departments">
            {meta.departments.filter((d) => !["MGT", "ITA"].includes(d.code)).map((d) => (
              <label key={d.code} className="flex items-center gap-2 border rounded-md px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
                <Checkbox checked={f.department_codes.includes(d.code) || d.code === "SAL"} disabled={d.code === "SAL"} onCheckedChange={() => toggleDept(d.code)} data-testid={`order-dept-${d.code}`} />{d.name}
              </label>
            ))}
          </div>
          <div className="text-xs text-muted-foreground mt-3 flex items-center gap-1.5"><Info className="h-3.5 w-3.5" />Management and IT/Admin always have access.</div>
        </Section>
      </div>

      {/* Customer PO PDF Preview Dialog */}
      <Dialog
        open={Boolean(poPreview)}
        onOpenChange={(open) => {
          if (!open && poPreview?.url) URL.revokeObjectURL(poPreview.url);
          if (!open) setPoPreview(null);
        }}
      >
        <DialogContent className="max-w-4xl h-[80vh] flex flex-col">
          <DialogHeader><DialogTitle>{poPreview?.name || "Customer PO Preview"}</DialogTitle></DialogHeader>
          {poPreview?.url && <iframe title={poPreview.name} src={poPreview.url} className="w-full flex-1 rounded border" />}
        </DialogContent>
      </Dialog>

      {/* Currency Change Confirmation Dialog */}
      <AlertDialog open={Boolean(pendingCurrencyChange)} onOpenChange={(open) => !open && setPendingCurrencyChange(null)}>
        <AlertDialogContent data-testid="order-currency-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm Order Currency Change</AlertDialogTitle>
            <AlertDialogDescription>
              Change Order Currency from <b>{pendingCurrencyChange?.from}</b> to <b>{pendingCurrencyChange?.to}</b>?
              Entered financial amounts (Basic Order Value, Tax, Freight, Other Charges, Discount) will <b>not</b> be converted or overwritten automatically.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep {pendingCurrencyChange?.from}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="order-currency-confirm-button"
              onClick={() => {
                applyCurrencyChange(pendingCurrencyChange.to);
                setPendingCurrencyChange(null);
              }}
            >
              Switch to {pendingCurrencyChange?.to}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <SupportingDocPreviewDialog
        doc={previewSupDoc}
        open={Boolean(previewSupDoc)}
        onOpenChange={(open) => !open && setPreviewSupDoc(null)}
      />
    </form>
  );
}
