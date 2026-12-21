"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ZipArchive } = require("archiver");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");

const { db, saveNow, nextId, nextSeq, getDefaultFyCode, ensureOrderQrToken, addAudit, saveUploadBuffer, readStoredFile } = require("../store");
const {
  authRequired,
  requirePerm,
  seesCommercials,
  visibleOrders,
  custById,
  userBrief,
} = require("../security");
const { getEffectiveEmailConfig, queueErpEmailAsync } = require("../mailEngine");
const {
  COUNTRIES,
  COUNTRY_SET,
  getCurrencyDecimals,
  isValidCurrencyCode,
  getOrderTypes,
  parseScaled,
  scaledToNumber,
  calcOrderFinancials,
  calcPoFinancials,
  orderInrEquivalent,
  orderOriginalTotal,
  validatePoUploadFile,
} = require("../orderCatalog");

const {
  classifyWorkflowType,
  approveOrderWorkflow,
  advanceManufacturingAfterDrawingApproval,
  releaseOrderReservations,
  recordWorkflowTransition,
  notifyDepartmentOrUser,
} = require("../workflowEngine");
const { REVENUE_TYPES } = require("../segmentCatalog");
const { resolveSegment, validateRevenueType } = require("../segmentTargetEngine");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

function canAccessOrder(o, ctx) {
  if (!o || o.deleted_at) return false;
  if (ctx.dept.data_scope === "ALL" || ctx.dept.data_scope === "ALL_ORDERS") return true;
  if (
    ctx.dept.code === "ENG" &&
    String(o.workflow_type || "").toUpperCase() !== "TRADING" &&
    !String(o.order_type || "").trim().toLowerCase().includes("trading")
  ) {
    return true;
  }
  return (
    (Array.isArray(o.departments) && o.departments.includes(ctx.dept.code)) ||
    o.current_department === ctx.dept.code ||
    o.assigned_department === ctx.dept.code ||
    o.created_by === ctx.user.id ||
    o.sales_owner_id === ctx.user.id ||
    o.project_manager_id === ctx.user.id ||
    o.current_responsible_user_id === ctx.user.id ||
    o.service_manager_id === ctx.user.id ||
    o.assigned_engineer_id === ctx.user.id
  );
}

function formatMoneyWithCode(code, amount) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return "";
  const cur = String(code || "INR").trim().toUpperCase();
  const dec = getCurrencyDecimals(cur);
  const formatted = Number(amount).toLocaleString(cur === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  return `${cur} ${formatted}`;
}

function getOrderPoDocs(orderId) {
  const dedicated = (db.orderPoDocuments || []).filter((d) => Number(d.order_id) === Number(orderId) && !d.deleted_at);
  const repoIds = new Set(dedicated.map((d) => Number(d.document_id)).filter(Boolean));
  const repoPoDocs = (db.documents || [])
    .filter((d) => Number(d.order_id) === Number(orderId) && d.category_code === "PO_WO" && d.status !== "ARCHIVED" && !repoIds.has(d.id))
    .map((d) => {
      const ub = userBrief(d.created_by);
      const docId = `doc-${d.id}`;
      return {
        id: docId,
        order_id: d.order_id,
        document_id: d.id,
        original_filename: d.filename,
        mime_type: d.mime_type || "application/octet-stream",
        file_size: d.file_size || 0,
        sha256: d.sha256 || null,
        uploaded_by: d.created_by,
        uploaded_by_user: ub,
        uploaded_by_name: ub?.full_name || "User",
        uploaded_at: d.updated_at || d.created_at,
        file_url: `/orders/${orderId}/po-documents/${docId}/file`,
        source: "repository",
      };
    });
  return [
    ...dedicated.map((d) => {
      const ub = userBrief(d.uploaded_by);
      return {
        ...d,
        uploaded_by_user: ub,
        uploaded_by_name: ub?.full_name || "User",
        file_url: `/orders/${orderId}/po-documents/${d.id}/file`,
        source: "order_po",
      };
    }),
    ...repoPoDocs,
  ];
}

function orderSummary(o, ctx) {
  const com = seesCommercials(ctx);
  const cust = custById(o.customer_id) || {};
  const today = new Date().toISOString().slice(0, 10);
  const docCount = db.documents.filter((d) => d.order_id === o.id && d.status !== "ARCHIVED").length;
  const poDocsCount = getOrderPoDocs(o.id).length;
  const qr = !o.deleted_at ? ensureOrderQrToken(o) : null;
  const cur = String(o.order_currency || o.currency || "INR").trim().toUpperCase();
  const totalVal = orderOriginalTotal(o);
  const inrEq =
    o.inr_equivalent_value !== null && o.inr_equivalent_value !== undefined
      ? Number(o.inr_equivalent_value)
      : cur === "INR"
      ? totalVal
      : null;

  return {
    id: o.id,
    order_no: o.order_no,
    financial_year: o.financial_year,
    order_date: o.order_date,
    customer_id: o.customer_id,
    customer_name: cust.name || "",
    customer_code: cust.customer_code || "",
    project_code: o.project_code,
    project_name: o.project_name,
    project_location: o.project_location,
    end_customer: o.end_customer || "",
    assigned_department: o.assigned_department || null,
    workflow_type: classifyWorkflowType(o),
    workflow_stage: o.workflow_stage || null,
    current_department: o.current_department || null,
    next_department: o.next_department || null,
    current_responsible_user_id: o.current_responsible_user_id || null,
    requires_advance_payment: Boolean(o.requires_advance_payment),
    partial_invoicing_approved: Boolean(o.partial_invoicing_approved),
    drawing_approved: Boolean(o.drawing_approved),
    drawing_approved_at: o.drawing_approved_at || null,
    drawing_approved_drawing_no: o.drawing_approved_drawing_no || null,
    amc_contract_id: o.amc_contract_id || null,
    service_manager_id: o.service_manager_id || null,
    assigned_engineer_id: o.assigned_engineer_id || null,
    amc_start_date: o.amc_start_date || null,
    amc_end_date: o.amc_end_date || null,
    service_frequency: o.service_frequency || null,
    planned_pm_visits: o.planned_pm_visits ?? null,
    amc_sla: o.amc_sla || "",
    amc_scope: o.amc_scope || "",
    amc_exclusions: o.amc_exclusions || "",
    warranty_start_policy: o.warranty_start_policy || "DISPATCH",
    warranty_period_months: o.warranty_period_months ?? 12,
    warranty_custom_start_date: o.warranty_custom_start_date || null,
    business_segment_id: o.business_segment_id || null,
    business_segment: o.business_segment || null,
    industry: o.industry || cust.industry || "",
    revenue_type: o.revenue_type || null,
    enquiry_id: o.enquiry_id || null,
    quotation_id: o.quotation_id || null,
    business_type: o.business_type || null,
    country: o.country || null,
    order_type: o.order_type || null,
    order_currency: cur,
    currency: cur,
    basic_value: com ? (o.basic_value ?? null) : null,
    tax_amount: com ? (o.tax_amount ?? null) : null,
    freight_charges: com ? (o.freight_charges ?? null) : null,
    other_charges: com ? (o.other_charges ?? null) : null,
    discount_amount: com ? (o.discount_amount ?? null) : null,
    total_order_value: com ? (o.total_order_value ?? o.order_value ?? null) : null,
    exchange_rate: com ? (o.exchange_rate ?? (cur === "INR" ? 1 : null)) : null,
    inr_equivalent_value: com ? inrEq : null,
    order_value: com ? (o.total_order_value ?? o.order_value ?? null) : null,
    customer_po_no: o.customer_po_no,
    customer_po_date: o.customer_po_date,
    po_currency: com ? (o.po_currency || null) : null,
    po_basic_value: com ? (o.po_basic_value ?? null) : null,
    po_tax_amount: com ? (o.po_tax_amount ?? null) : null,
    po_other_charges: com ? (o.po_other_charges ?? null) : null,
    po_discount: com ? (o.po_discount ?? null) : null,
    po_total_value: com ? (o.po_total_value ?? null) : null,
    po_exchange_rate: com ? (o.po_exchange_rate ?? null) : null,
    po_converted_currency: com ? (o.po_converted_currency || null) : null,
    po_converted_value: com ? (o.po_converted_value ?? null) : null,
    po_document_count: poDocsCount,
    delivery_date: o.delivery_date,
    priority: o.priority,
    status: o.status,
    created_at: o.created_at,
    updated_at: o.updated_at,
    departments: o.departments || [],
    document_count: docCount,
    qr_token: qr ? qr.token : null,
    is_delayed: Boolean(o.delivery_date && o.delivery_date < today && !["COMPLETED", "CLOSED", "CANCELLED"].includes(o.status)),
  };
}

function filterOrdersList(rawOrders, query = {}) {
  const q = String(query.q || "").trim().toLowerCase();
  const status = String(query.status || "").trim();
  const fy = String(query.fy || "").trim();
  const segment = String(query.business_segment || query.segment || "").trim().toLowerCase();
  const industry = String(query.industry || "").trim().toLowerCase();
  const revenueType = String(query.revenue_type || "").trim().toLowerCase();
  const businessType = String(query.business_type || "").trim().toUpperCase();
  const country = String(query.country || "").trim().toLowerCase();
  const orderType = String(query.order_type || "").trim().toLowerCase();
  const currency = String(query.order_currency || query.currency || "").trim().toUpperCase();
  const workflowType = String(query.workflow_type || "").trim().toUpperCase();
  const currentDept = String(query.current_department || "").trim().toUpperCase();
  const workflowStage = String(query.workflow_stage || "").trim().toUpperCase();
  const customerId = query.customer_id ? Number(query.customer_id) : null;
  const dateFrom = String(query.date_from || "").trim();
  const dateTo = String(query.date_to || "").trim();
  const delayedOnly = query.delayed === "true" || query.delayed === "1";
  const today = new Date().toISOString().slice(0, 10);

  return rawOrders.filter((o) => {
    if (o.deleted_at) return false;
    const cust = custById(o.customer_id) || {};
    const ordIndustry = o.industry || cust.industry || "";
    if (q) {
      const hay = [o.order_no, o.project_name, cust.name, o.end_customer, o.customer_po_no, o.project_location, o.country, o.order_type, o.business_type, o.workflow_stage, o.business_segment, ordIndustry, o.revenue_type];
      if (!hay.some((v) => String(v || "").toLowerCase().includes(q))) return false;
    }
    if (status && o.status !== status) return false;
    if (fy && o.financial_year !== fy) return false;
    if (segment && String(o.business_segment || "").trim().toLowerCase() !== segment && String(o.business_segment_id || "") !== segment) return false;
    if (industry && String(ordIndustry).trim().toLowerCase() !== industry) return false;
    if (revenueType && String(o.revenue_type || "").trim().toLowerCase() !== revenueType) return false;
    if (businessType && String(o.business_type || "").toUpperCase() !== businessType) return false;
    if (country && String(o.country || "").toLowerCase() !== country) return false;
    if (orderType && String(o.order_type || "").toLowerCase() !== orderType) return false;
    if (currency && String(o.order_currency || o.currency || "INR").toUpperCase() !== currency) return false;
    if (workflowType && classifyWorkflowType(o) !== workflowType) return false;
    if (currentDept && String(o.current_department || "").toUpperCase() !== currentDept) return false;
    if (workflowStage && String(o.workflow_stage || "").toUpperCase() !== workflowStage) return false;
    if (customerId && Number(o.customer_id) !== customerId) return false;
    if (dateFrom && String(o.order_date || "") < dateFrom) return false;
    if (dateTo && String(o.order_date || "") > dateTo) return false;
    if (delayedOnly) {
      const isDelayed = Boolean(o.delivery_date && o.delivery_date < today && !["COMPLETED", "CLOSED", "CANCELLED"].includes(o.status));
      if (!isDelayed) return false;
    }
    return true;
  });
}

function computeOrdersAnalytics(orders, com, configuredOrderTypes = []) {
  let localCount = 0;
  let localInrScaled = 0n;
  let exportCount = 0;
  let exportInrScaled = 0n;
  let unclassCount = 0;
  let unclassInrScaled = 0n;
  let consolidatedScaled = 0n;

  const orderTypeMap = new Map();
  for (const t of configuredOrderTypes) {
    orderTypeMap.set(t, { order_type: t, count: 0, inr_scaled: 0n });
  }
  const exportCountryMap = new Map();
  const currencyMap = new Map();
  const customerMap = new Map();
  const monthlyMap = new Map();
  const yearlyMap = new Map();
  const segmentMap = new Map();
  const industryMap = new Map();
  const revenueTypeMap = new Map();

  for (const o of orders) {
    if (o.deleted_at) continue;
    const inrVal = orderInrEquivalent(o);
    const inrScaled = parseScaled(inrVal);
    consolidatedScaled += inrScaled;

    const bt = String(o.business_type || "").toUpperCase();
    if (bt === "LOCAL") {
      localCount += 1;
      localInrScaled += inrScaled;
    } else if (bt === "EXPORT") {
      exportCount += 1;
      exportInrScaled += inrScaled;
      const ctry = o.country || "Unspecified";
      if (!exportCountryMap.has(ctry)) exportCountryMap.set(ctry, { country: ctry, count: 0, inr_scaled: 0n });
      const ce = exportCountryMap.get(ctry);
      ce.count += 1;
      ce.inr_scaled += inrScaled;
    } else {
      unclassCount += 1;
      unclassInrScaled += inrScaled;
    }

    const ot = o.order_type || "Unclassified";
    if (!orderTypeMap.has(ot)) orderTypeMap.set(ot, { order_type: ot, count: 0, inr_scaled: 0n });
    const ote = orderTypeMap.get(ot);
    ote.count += 1;
    ote.inr_scaled += inrScaled;

    const cur = String(o.order_currency || o.currency || "INR").trim().toUpperCase();
    const origScaled = parseScaled(orderOriginalTotal(o));
    if (!currencyMap.has(cur)) currencyMap.set(cur, { currency: cur, count: 0, orig_scaled: 0n, inr_scaled: 0n });
    const cure = currencyMap.get(cur);
    cure.count += 1;
    cure.orig_scaled += origScaled;
    cure.inr_scaled += inrScaled;

    const cust = custById(o.customer_id) || { id: o.customer_id, name: "Customer", customer_code: "" };
    const custKey = Number(o.customer_id || 0);
    if (!customerMap.has(custKey)) {
      customerMap.set(custKey, {
        customer_id: custKey,
        customer_name: cust.name || "Customer",
        customer_code: cust.customer_code || "",
        count: 0,
        local_count: 0,
        export_count: 0,
        inr_scaled: 0n,
      });
    }
    const cm = customerMap.get(custKey);
    cm.count += 1;
    if (bt === "LOCAL") cm.local_count += 1;
    if (bt === "EXPORT") cm.export_count += 1;
    cm.inr_scaled += inrScaled;

    const monthKey = String(o.order_date || o.created_at || "").slice(0, 7) || "Unknown";
    if (!monthlyMap.has(monthKey)) {
      monthlyMap.set(monthKey, { month: monthKey, count: 0, local_scaled: 0n, export_scaled: 0n, inr_scaled: 0n });
    }
    const mm = monthlyMap.get(monthKey);
    mm.count += 1;
    if (bt === "LOCAL") mm.local_scaled += inrScaled;
    if (bt === "EXPORT") mm.export_scaled += inrScaled;
    mm.inr_scaled += inrScaled;

    const fyKey = o.financial_year || (String(o.order_date || "").slice(0, 4) || "Unknown");
    if (!yearlyMap.has(fyKey)) {
      yearlyMap.set(fyKey, { financial_year: fyKey, count: 0, local_scaled: 0n, export_scaled: 0n, inr_scaled: 0n });
    }
    const ym = yearlyMap.get(fyKey);
    ym.count += 1;
    if (bt === "LOCAL") ym.local_scaled += inrScaled;
    if (bt === "EXPORT") ym.export_scaled += inrScaled;
    ym.inr_scaled += inrScaled;

    const segKey = o.business_segment || "Unclassified";
    if (!segmentMap.has(segKey)) segmentMap.set(segKey, { business_segment: segKey, count: 0, inr_scaled: 0n });
    const sgm = segmentMap.get(segKey);
    sgm.count += 1;
    sgm.inr_scaled += inrScaled;

    const indKey = o.industry || cust.industry || "Unclassified";
    if (!industryMap.has(indKey)) industryMap.set(indKey, { industry: indKey, count: 0, inr_scaled: 0n });
    const inm = industryMap.get(indKey);
    inm.count += 1;
    inm.inr_scaled += inrScaled;

    const revKey = o.revenue_type || "Unclassified";
    if (!revenueTypeMap.has(revKey)) revenueTypeMap.set(revKey, { revenue_type: revKey, count: 0, inr_scaled: 0n });
    const rvm = revenueTypeMap.get(revKey);
    rvm.count += 1;
    rvm.inr_scaled += inrScaled;
  }

  return {
    commercials: com,
    total_orders: localCount + exportCount + unclassCount,
    consolidated_inr_value: com ? scaledToNumber(consolidatedScaled, 2) : null,
    local_summary: {
      count: localCount,
      inr_equivalent_value: com ? scaledToNumber(localInrScaled, 2) : null,
    },
    export_summary: {
      count: exportCount,
      inr_equivalent_value: com ? scaledToNumber(exportInrScaled, 2) : null,
    },
    unclassified_summary: {
      count: unclassCount,
      inr_equivalent_value: com ? scaledToNumber(unclassInrScaled, 2) : null,
    },
    by_order_type: Array.from(orderTypeMap.values()).map((x) => ({
      order_type: x.order_type,
      count: x.count,
      inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
    })),
    export_by_country: Array.from(exportCountryMap.values())
      .map((x) => ({
        country: x.country,
        count: x.count,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      }))
      .sort((a, b) => (b.inr_equivalent_value || b.count) - (a.inr_equivalent_value || a.count)),
    by_currency: Array.from(currencyMap.values())
      .map((x) => ({
        currency: x.currency,
        count: x.count,
        total_original_value: com ? scaledToNumber(x.orig_scaled, getCurrencyDecimals(x.currency)) : null,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      }))
      .sort((a, b) => (b.inr_equivalent_value || b.count) - (a.inr_equivalent_value || a.count)),
    by_customer: Array.from(customerMap.values())
      .map((x) => ({
        customer_id: x.customer_id,
        customer_name: x.customer_name,
        customer_code: x.customer_code,
        count: x.count,
        local_count: x.local_count,
        export_count: x.export_count,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      }))
      .sort((a, b) => (b.inr_equivalent_value || b.count) - (a.inr_equivalent_value || a.count)),
    monthly: Array.from(monthlyMap.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((x) => ({
        month: x.month,
        count: x.count,
        local_inr_value: com ? scaledToNumber(x.local_scaled, 2) : null,
        export_inr_value: com ? scaledToNumber(x.export_scaled, 2) : null,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      })),
    yearly: Array.from(yearlyMap.values())
      .sort((a, b) => a.financial_year.localeCompare(b.financial_year))
      .map((x) => ({
        financial_year: x.financial_year,
        count: x.count,
        local_inr_value: com ? scaledToNumber(x.local_scaled, 2) : null,
        export_inr_value: com ? scaledToNumber(x.export_scaled, 2) : null,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      })),
    by_segment: Array.from(segmentMap.values())
      .map((x) => ({
        business_segment: x.business_segment,
        count: x.count,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      }))
      .sort((a, b) => (b.inr_equivalent_value || b.count) - (a.inr_equivalent_value || a.count)),
    by_industry: Array.from(industryMap.values())
      .map((x) => ({
        industry: x.industry,
        count: x.count,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      }))
      .sort((a, b) => (b.inr_equivalent_value || b.count) - (a.inr_equivalent_value || a.count)),
    by_revenue_type: Array.from(revenueTypeMap.values())
      .map((x) => ({
        revenue_type: x.revenue_type,
        count: x.count,
        inr_equivalent_value: com ? scaledToNumber(x.inr_scaled, 2) : null,
      }))
      .sort((a, b) => (b.inr_equivalent_value || b.count) - (a.inr_equivalent_value || a.count)),
  };
}

function docPayload(d, ctx) {
  const o = db.orders.find((x) => x.id === d.order_id) || {};
  const c = custById(o.customer_id) || {};
  const cat = db.categories.find((x) => x.code === d.category_code) || {};
  const versions = (db.documentVersions || [])
    .filter((v) => v.document_id === d.id)
    .sort((a, b) => b.revision - a.revision)
    .map((v) => ({
      ...v,
      revision_label: `R${v.revision}`,
      uploaded_by: userBrief(v.uploaded_by),
    }));
  const current = versions[0] || {
    id: d.id,
    document_id: d.id,
    revision: d.current_revision || 0,
    revision_label: `R${d.current_revision || 0}`,
    original_filename: d.filename,
    file_size: d.file_size || 0,
    mime_type: d.mime_type || "application/octet-stream",
    sha256: d.sha256 || crypto.createHash("sha256").update(d.doc_no).digest("hex"),
    status: d.status,
    uploaded_by: userBrief(d.created_by),
    uploaded_at: d.updated_at,
  };
  return {
    ...d,
    order_no: o.order_no || "",
    project_name: o.project_name || "",
    customer_name: c.name || "",
    category_name: cat.name || d.category_code,
    revision: d.current_revision || 0,
    revision_label: `R${d.current_revision || 0}`,
    created_by: userBrief(d.created_by),
    current_version: current,
    versions,
    can: {
      download: ctx.can("documents", "download"),
      revise: ctx.can("documents", "upload"),
      submit: ctx.can("documents", "submit") && d.status === "DRAFT",
      approve: ctx.can("documents", "approve") && d.status === "SUBMITTED",
      reject: ctx.can("documents", "reject") && d.status === "SUBMITTED",
      request_archive: ctx.can("documents", "edit") && !["ARCHIVED", "ARCHIVE_REQUESTED"].includes(d.status),
      decide_archive: ctx.can("documents", "approve") && d.status === "ARCHIVE_REQUESTED",
      hard_delete: ctx.isAdmin() || ctx.can("documents", "delete"),
    },
  };
}

// --- Dashboard ---
router.get("/dashboard", authRequired, (req, res) => {
  const ctx = req.ctx;
  const com = seesCommercials(ctx);
  const orders = visibleOrders(ctx).filter((o) => !o.deleted_at);
  const fy = String(req.query.fy || db.userFyPref.get(ctx.user.id) || "2026-27");
  const fyObj = db.financialYears.find((y) => y.code === fy) || db.financialYears[2];
  const today = new Date().toISOString().slice(0, 10);
  const active = orders.filter((o) => !["CLOSED", "CANCELLED", "COMPLETED"].includes(o.status));
  const delayed = active.filter((o) => o.delivery_date && o.delivery_date < today && o.status !== "DRAFT");
  const byStatus = {};
  const bySegment = {};
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const seg = o.business_segment || "Unclassified";
    if (!bySegment[seg]) bySegment[seg] = { segment: seg, count: 0, value_scaled: 0n };
    bySegment[seg].count += 1;
    bySegment[seg].value_scaled += parseScaled(orderInrEquivalent(o));
  }
  const fyStart = fyObj?.start_date || "2026-04-01";
  const monthLabels = [];
  const startDt = new Date(`${fyStart}T00:00:00Z`);
  for (let i = 0; i < 12; i += 1) {
    const dt = new Date(Date.UTC(startDt.getUTCFullYear(), startDt.getUTCMonth() + i, 1));
    const key = dt.toISOString().slice(0, 7);
    const label = dt.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
    monthLabels.push({ key, label, count: 0, value_scaled: 0n, value: 0 });
  }
  for (const o of orders) {
    const mk = String(o.order_date || "").slice(0, 7);
    const slot = monthLabels.find((m) => m.key === mk);
    if (slot) {
      slot.count += 1;
      slot.value_scaled += parseScaled(orderInrEquivalent(o));
    }
  }
  monthLabels.forEach((m) => {
    m.value = com ? scaledToNumber(m.value_scaled, 2) : null;
    delete m.value_scaled;
  });
  const segmentRows = Object.values(bySegment).map((s) => ({
    segment: s.segment,
    count: s.count,
    value: com ? scaledToNumber(s.value_scaled, 2) : null,
  }));
  const fyOrders = orders.filter((o) => o.financial_year === fy);
  const fyOpen = fyOrders.filter((o) => !["CLOSED", "CANCELLED", "COMPLETED"].includes(o.status));
  const fyOrderInr = scaledToNumber(fyOrders.reduce((s, o) => s + parseScaled(orderInrEquivalent(o)), 0n), 2);
  const openOrderInr = scaledToNumber(active.reduce((s, o) => s + parseScaled(orderInrEquivalent(o)), 0n), 2);
  const orderAnalytics = computeOrdersAnalytics(fyOrders.length ? fyOrders : orders, com, getOrderTypes(db));
  const upcoming = active
    .filter((o) => o.delivery_date && o.delivery_date >= today)
    .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))
    .slice(0, 6);
  const docs = db.documents.filter((d) => d.status !== "ARCHIVED");
  res.json({
    financial_year: fy,
    fy_start: fyObj?.start_date || "2026-04-01",
    fy_end: fyObj?.end_date || "2027-03-31",
    commercials: com,
    kpis: {
      total_orders: orders.length,
      active_orders: active.length,
      fy_orders: fyOrders.length,
      fy_order_value: com ? fyOrderInr : null,
      fy_open_orders: fyOpen.length,
      open_order_value: com ? openOrderInr : null,
      pending_order_approvals: byStatus.SUBMITTED || 0,
      delayed_orders: delayed.length,
      documents: docs.length,
      pending_document_approvals: docs.filter((d) => d.status === "SUBMITTED").length,
      archive_requests: docs.filter((d) => d.status === "ARCHIVE_REQUESTED").length,
      customers: db.customers.filter((c) => c.is_active).length,
      enquiries: db.enquiries.length,
      pending_quotations: db.quotations.filter((q) => ["DRAFT", "SUBMITTED", "SENT"].includes(q.status)).length,
      purchase_orders: db.purchaseOrders.length,
      material_shortages: db.inventoryItems.filter((i) => i.current_stock < i.reorder_level).length,
      open_tickets: db.serviceTickets.filter((t) => ["OPEN", "ASSIGNED", "IN_PROGRESS"].includes(t.status)).length,
    },
    order_analytics: orderAnalytics,
    by_status: Object.entries(byStatus).map(([status, count]) => ({ status, count })),
    by_segment: segmentRows.sort((a, b) => (b.value || b.count) - (a.value || a.count)),
    monthly: monthLabels,
    document_status: ["APPROVED", "SUBMITTED", "DRAFT", "REJECTED"]
      .map((s) => ({ status: s, count: docs.filter((d) => d.status === s).length }))
      .filter((x) => x.count > 0),
    recent_orders: [...orders].sort((a, b) => b.id - a.id).slice(0, 6).map((o) => orderSummary(o, ctx)),
    delayed: delayed.slice(0, 6).map((o) => orderSummary(o, ctx)),
    upcoming_deliveries: upcoming.map((o) => orderSummary(o, ctx)),
    recent_activity: db.auditLogs.slice(0, 12),
  });
});

// --- Customers ---
router.get("/customers", authRequired, requirePerm("customers", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = req.query.status;
  let rows = db.customers;
  if (status === "active") rows = rows.filter((c) => c.is_active);
  if (status === "inactive") rows = rows.filter((c) => !c.is_active);
  if (q) {
    rows = rows.filter((c) =>
      [c.name, c.customer_code, c.gstin, c.city, c.contact_person].some((v) => String(v || "").toLowerCase().includes(q))
    );
  }
  const com = seesCommercials(req.ctx);
  res.json(
    rows.map((c) => {
      const custOrders = db.orders.filter((o) => !o.deleted_at && o.customer_id === c.id);
      const totalInr = scaledToNumber(custOrders.reduce((s, o) => s + parseScaled(orderInrEquivalent(o)), 0n), 2);
      return {
        ...c,
        credit_limit: com ? c.credit_limit : null,
        order_count: custOrders.length,
        order_value: com ? totalInr : null,
      };
    })
  );
});

router.post("/customers", authRequired, requirePerm("customers", "create"), (req, res) => {
  const b = req.body || {};
  if (!String(b.name || "").trim()) return res.status(400).json({ detail: "Customer name is required" });
  const id = nextId();
  const c = {
    id,
    customer_code: b.customer_code || nextSeq("CUSTOMER", getDefaultFyCode()),
    country: "India",
    is_active: true,
    ...b,
    name: String(b.name).trim(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  db.customers.push(c);
  addAudit(req.ctx.user, "customers", "CREATE", c.customer_code, null, null, { name: c.name }, null, req.ctx.ip);
  saveNow();
  res.json(c);
});

router.get("/customers/:id", authRequired, requirePerm("customers", "view"), (req, res) => {
  const c = custById(req.params.id);
  if (!c) return res.status(404).json({ detail: "Customer not found" });
  res.json(c);
});

router.put("/customers/:id", authRequired, requirePerm("customers", "edit"), (req, res) => {
  const c = custById(req.params.id);
  if (!c) return res.status(404).json({ detail: "Customer not found" });
  const prev = { name: c.name, gstin: c.gstin };
  Object.assign(c, req.body || {}, { updated_at: new Date().toISOString() });
  addAudit(req.ctx.user, "customers", "UPDATE", c.customer_code, null, prev, { name: c.name }, null, req.ctx.ip);
  saveNow();
  res.json(c);
});

// --- Orders ---
router.get("/orders", authRequired, requirePerm("orders", "view"), (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(500, Math.max(1, Number(req.query.page_size || 25)));
  const visible = visibleOrders(req.ctx).filter((o) => !o.deleted_at);
  const filtered = filterOrdersList(visible, req.query);
  const rows = filtered.map((o) => orderSummary(o, req.ctx));
  const total = rows.length;
  const items = rows.slice((page - 1) * pageSize, page * pageSize);
  const usedCountries = Array.from(new Set(visible.map((o) => o.country).filter(Boolean))).sort();
  const usedCurrencies = Array.from(new Set(visible.map((o) => String(o.order_currency || o.currency || "INR").toUpperCase()))).sort();
  const usedOrderTypes = Array.from(new Set([...getOrderTypes(db), ...visible.map((o) => o.order_type).filter(Boolean)]));
  const usedCustomers = Array.from(new Set(visible.map((o) => Number(o.customer_id)).filter(Boolean)))
    .map((cid) => custById(cid))
    .filter(Boolean)
    .map((c) => ({ id: c.id, name: c.name, customer_code: c.customer_code }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const usedSegments = Array.from(new Set(visible.map((o) => o.business_segment).filter(Boolean))).sort();
  const usedIndustries = Array.from(new Set(visible.map((o) => o.industry || custById(o.customer_id)?.industry).filter(Boolean))).sort();

  res.json({
    total,
    page,
    page_size: pageSize,
    financial_years: db.financialYears.map((y) => y.code),
    filter_options: {
      countries: usedCountries,
      currencies: usedCurrencies,
      order_types: usedOrderTypes,
      customers: usedCustomers,
      segments: usedSegments,
      industries: usedIndustries,
      revenue_types: REVENUE_TYPES,
    },
    items,
  });
});

router.get("/orders/analytics", authRequired, requirePerm("orders", "view"), (req, res) => {
  const com = seesCommercials(req.ctx);
  const visible = visibleOrders(req.ctx).filter((o) => !o.deleted_at);
  const filtered = filterOrdersList(visible, req.query);
  res.json(computeOrdersAnalytics(filtered, com, getOrderTypes(db)));
});

router.get("/orders/export", authRequired, requirePerm("orders", "export"), (req, res) => {
  const com = seesCommercials(req.ctx);
  const visible = visibleOrders(req.ctx).filter((o) => !o.deleted_at);
  const filtered = filterOrdersList(visible, req.query);
  const rows = filtered.map((o) => orderSummary(o, req.ctx));
  const analytics = computeOrdersAnalytics(filtered, com, getOrderTypes(db));

  const sheetRows = rows.map((r) => {
    const cur = r.order_currency || "INR";
    const poCur = r.po_currency || cur;
    const baseRow = {
      "Order Number": r.order_no,
      "Order Date": r.order_date || "",
      "Customer Name": r.customer_name || "",
      "Industry": r.industry || "",
      "Project Name": r.project_name || "",
      "Business Segment": r.business_segment || "",
      "Revenue Type": r.revenue_type || "",
      "Business Type": r.business_type === "LOCAL" ? "Local (Indian Business)" : r.business_type === "EXPORT" ? "Export" : "Unclassified",
      "Country": r.country || "",
      "Order Type": r.order_type || "",
      "Order Currency": cur,
    };
    if (com) {
      baseRow["Basic Order Value"] = r.basic_value !== null ? formatMoneyWithCode(cur, r.basic_value) : "";
      baseRow["Tax Amount"] = r.tax_amount !== null ? formatMoneyWithCode(cur, r.tax_amount) : "";
      baseRow["Freight Charges"] = r.freight_charges !== null ? formatMoneyWithCode(cur, r.freight_charges) : "";
      baseRow["Other Charges"] = r.other_charges !== null ? formatMoneyWithCode(cur, r.other_charges) : "";
      baseRow["Discount"] = r.discount_amount !== null ? formatMoneyWithCode(cur, r.discount_amount) : "";
      baseRow["Total Order Value"] = r.total_order_value !== null ? formatMoneyWithCode(cur, r.total_order_value) : "";
      baseRow["Exchange Rate"] = r.exchange_rate ?? "";
      baseRow["INR Equivalent Value"] = r.inr_equivalent_value !== null ? formatMoneyWithCode("INR", r.inr_equivalent_value) : "";
    }
    baseRow["Customer PO Number"] = r.customer_po_no || "";
    baseRow["Customer PO Date"] = r.customer_po_date || "";
    if (com) {
      baseRow["PO Currency"] = r.po_currency || "";
      baseRow["PO Total Value"] = r.po_total_value !== null ? formatMoneyWithCode(poCur, r.po_total_value) : "";
    }
    baseRow["Order Status"] = r.status || "";
    return baseRow;
  });

  const wb = XLSX.utils.book_new();
  const wsOrders = XLSX.utils.json_to_sheet(
    sheetRows.length > 0
      ? sheetRows
      : [{ "Order Number": "No matching orders" }]
  );
  XLSX.utils.book_append_sheet(wb, wsOrders, "Orders");

  const summaryRows = [
    { Category: "Consolidated Orders", Metric: "Total Orders", Count: analytics.total_orders, "Value (INR Equivalent)": com ? formatMoneyWithCode("INR", analytics.consolidated_inr_value) : "Restricted" },
    { Category: "Business Type", Metric: "Local (Indian Business)", Count: analytics.local_summary.count, "Value (INR Equivalent)": com ? formatMoneyWithCode("INR", analytics.local_summary.inr_equivalent_value) : "Restricted" },
    { Category: "Business Type", Metric: "Export", Count: analytics.export_summary.count, "Value (INR Equivalent)": com ? formatMoneyWithCode("INR", analytics.export_summary.inr_equivalent_value) : "Restricted" },
    ...analytics.by_order_type.map((t) => ({
      Category: "Order Type",
      Metric: t.order_type,
      Count: t.count,
      "Value (INR Equivalent)": com ? formatMoneyWithCode("INR", t.inr_equivalent_value) : "Restricted",
    })),
    ...analytics.export_by_country.map((c) => ({
      Category: "Export Country",
      Metric: c.country,
      Count: c.count,
      "Value (INR Equivalent)": com ? formatMoneyWithCode("INR", c.inr_equivalent_value) : "Restricted",
    })),
    ...analytics.by_currency.map((cu) => ({
      Category: "Currency",
      Metric: `${cu.currency} (Original: ${com ? formatMoneyWithCode(cu.currency, cu.total_original_value) : "Restricted"})`,
      Count: cu.count,
      "Value (INR Equivalent)": com ? formatMoneyWithCode("INR", cu.inr_equivalent_value) : "Restricted",
    })),
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Analytics Summary");

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  addAudit(req.ctx.user, "orders", "EXPORT", `EXPORT_${rows.length}`, null, null, { count: rows.length }, null, req.ctx.ip);
  saveNow();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="ability_erp_orders_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
});

function validateAndBuildOrderPayload(b = {}, existingOrder = null, isCreate = true) {
  const errors = [];
  const allowedOrderTypes = getOrderTypes(db);

  const projectName = b.project_name !== undefined ? String(b.project_name || "").trim() : existingOrder?.project_name || "";
  if (!projectName) errors.push("Project name is required");

  const customerId = b.customer_id !== undefined ? Number(b.customer_id) : existingOrder?.customer_id;
  const cust = customerId ? custById(customerId) : null;
  if (!customerId || !cust) errors.push("Valid Customer is required");

  const linkedQuote = b.quotation_id ? (db.quotations || []).find((q) => Number(q.id) === Number(b.quotation_id) && !q.deleted_at) : null;
  const linkedEnq = b.enquiry_id
    ? (db.enquiries || []).find((e) => Number(e.id) === Number(b.enquiry_id) && !e.deleted_at)
    : linkedQuote?.enquiry_id
    ? (db.enquiries || []).find((e) => Number(e.id) === Number(linkedQuote.enquiry_id) && !e.deleted_at)
    : null;

  let businessType = b.business_type !== undefined ? (b.business_type ? String(b.business_type).trim().toUpperCase() : null) : (existingOrder?.business_type || null);
  let country = b.country !== undefined ? (b.country ? String(b.country).trim() : null) : (existingOrder?.country || null);
  let orderType = b.order_type !== undefined ? (b.order_type ? String(b.order_type).trim() : null) : (existingOrder?.order_type || null);

  if (isCreate) {
    if (!["LOCAL", "EXPORT"].includes(String(businessType || ""))) {
      errors.push("Business Type is required (Local or Export)");
    }
    if (!orderType || !allowedOrderTypes.includes(orderType)) {
      errors.push(`Order Type is required (${allowedOrderTypes.join(", ")})`);
    }
  } else {
    if (businessType && !["LOCAL", "EXPORT"].includes(businessType)) {
      errors.push("Business Type must be LOCAL or EXPORT");
    }
    if (b.order_type !== undefined && orderType && !allowedOrderTypes.includes(orderType)) {
      errors.push(`Invalid Order Type. Allowed: ${allowedOrderTypes.join(", ")}`);
    }
  }

  let businessSegmentId = existingOrder?.business_segment_id || null;
  let businessSegment = existingOrder?.business_segment || null;
  const segInputProvided = b.business_segment !== undefined || b.business_segment_id !== undefined;
  if (isCreate || segInputProvided) {
    const segCandidate = segInputProvided
      ? { business_segment_id: b.business_segment_id, business_segment: b.business_segment }
      : linkedQuote?.business_segment || linkedQuote?.business_segment_id
      ? { business_segment_id: linkedQuote.business_segment_id, business_segment: linkedQuote.business_segment }
      : linkedEnq?.business_segment || linkedEnq?.business_segment_id
      ? { business_segment_id: linkedEnq.business_segment_id, business_segment: linkedEnq.business_segment }
      : { business_segment_id: b.business_segment_id, business_segment: b.business_segment };
    const keepingSame =
      !isCreate &&
      existingOrder?.business_segment &&
      ((segCandidate.business_segment_id && Number(segCandidate.business_segment_id) === Number(existingOrder.business_segment_id)) ||
        (segCandidate.business_segment && String(segCandidate.business_segment).trim().toLowerCase() === String(existingOrder.business_segment).trim().toLowerCase()));
    const segRes = resolveSegment(db, segCandidate, { allowInactive: Boolean(keepingSame) });
    if (!segRes.ok) {
      errors.push(segRes.error);
    } else {
      businessSegmentId = segRes.segment.id;
      businessSegment = segRes.segment.name;
    }
  }

  const industry =
    b.industry !== undefined
      ? String(b.industry || "").trim()
      : existingOrder?.industry || linkedQuote?.industry || linkedEnq?.industry || cust?.industry || "";

  let revenueType = existingOrder?.revenue_type || null;
  if (b.revenue_type !== undefined && String(b.revenue_type || "").trim() !== "") {
    const revRes = validateRevenueType(b.revenue_type, { required: false });
    if (!revRes.ok) errors.push(revRes.error);
    else revenueType = revRes.value;
  } else if (isCreate) {
    const fallbackRev =
      linkedQuote?.revenue_type ||
      linkedEnq?.revenue_type ||
      (orderType === "Trading" ? "Product Sale" : orderType === "AMC" ? "AMC" : orderType === "Service" ? "Service" : "Project");
    const revRes = validateRevenueType(fallbackRev, { required: false });
    revenueType = revRes.ok ? revRes.value : "Project";
  }

  if (businessType === "LOCAL") {
    country = "India";
  } else if (businessType === "EXPORT") {
    if (!country || !COUNTRY_SET.has(country.toLowerCase())) {
      errors.push("Valid Destination Country is required for Export orders");
    } else {
      country = COUNTRIES.find((c) => c.toLowerCase() === country.toLowerCase()) || country;
    }
  }

  const rawCurrency = b.order_currency ?? b.currency ?? existingOrder?.order_currency ?? existingOrder?.currency ?? "INR";
  const orderCurrency = String(rawCurrency || "INR").trim().toUpperCase();
  if (!isValidCurrencyCode(orderCurrency)) {
    errors.push(`Invalid ISO 4217 Order Currency "${orderCurrency}"`);
  }

  const items = Array.isArray(b.items)
    ? b.items.map((it, idx) => {
        const qtyVal = Number(it.qty ?? it.quantity ?? 1);
        const priceVal = Number(it.unit_price || 0);
        const inv = it.inventory_item_id
          ? db.inventoryItems.find((x) => x.id === Number(it.inventory_item_id) && !x.deleted_at)
          : it.item_code
          ? db.inventoryItems.find((x) => String(x.item_code || "").toLowerCase() === String(it.item_code).trim().toLowerCase() && !x.deleted_at)
          : null;
        return {
          id: it.id || nextId(),
          line_no: idx + 1,
          inventory_item_id: inv ? inv.id : it.inventory_item_id ? Number(it.inventory_item_id) : null,
          item_code: inv?.item_code || it.item_code || null,
          description: it.description || inv?.name || "",
          panel_type: it.panel_type || "OTHER",
          qty: qtyVal,
          quantity: qtyVal,
          unit: it.unit || inv?.unit || "Nos",
          unit_price: priceVal,
          line_total: qtyVal * priceVal,
          amount: qtyVal * priceVal,
          hsn_code: it.hsn_code || inv?.hsn_code || "853710",
          remarks: it.remarks || "",
        };
      })
    : existingOrder?.items || [];

  const computedItemsTotal = items.reduce((s, it) => s + Number(it.amount || 0), 0);

  const hasFinancialPayload =
    b.basic_value !== undefined ||
    b.tax_amount !== undefined ||
    b.freight_charges !== undefined ||
    b.other_charges !== undefined ||
    b.discount_amount !== undefined ||
    b.order_value !== undefined ||
    b.exchange_rate !== undefined ||
    b.order_currency !== undefined ||
    b.currency !== undefined;

  let basicVal = b.basic_value !== undefined ? b.basic_value : existingOrder?.basic_value;
  if (basicVal === undefined || basicVal === null || basicVal === "") {
    basicVal = b.order_value !== undefined && b.order_value !== null && b.order_value !== ""
      ? b.order_value
      : existingOrder?.total_order_value ?? existingOrder?.order_value ?? computedItemsTotal;
  }
  const taxAmt = b.tax_amount !== undefined && b.tax_amount !== "" ? b.tax_amount : (existingOrder?.tax_amount ?? 0);
  const freightAmt = b.freight_charges !== undefined && b.freight_charges !== "" ? b.freight_charges : (existingOrder?.freight_charges ?? 0);
  const otherAmt = b.other_charges !== undefined && b.other_charges !== "" ? b.other_charges : (existingOrder?.other_charges ?? 0);
  const discAmt = b.discount_amount !== undefined && b.discount_amount !== "" ? b.discount_amount : (existingOrder?.discount_amount ?? 0);

  for (const [label, v] of [
    ["Basic Order Value", basicVal],
    ["GST / Tax Amount", taxAmt],
    ["Freight Charges", freightAmt],
    ["Other Charges", otherAmt],
    ["Discount", discAmt],
  ]) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0) errors.push(`${label} must be a valid non-negative decimal`);
  }

  let exchangeRate = b.exchange_rate !== undefined ? b.exchange_rate : (existingOrder?.exchange_rate ?? (orderCurrency === "INR" ? 1 : ""));
  if (orderCurrency === "INR") {
    exchangeRate = 1;
  } else if (isCreate || hasFinancialPayload || existingOrder?.exchange_rate) {
    const exNum = Number(exchangeRate);
    if (!Number.isFinite(exNum) || exNum <= 0) {
      errors.push(`Exchange Rate greater than 0 is required for ${orderCurrency} orders`);
    }
  }

  let fin = null;
  if (errors.length === 0) {
    try {
      fin = calcOrderFinancials({
        basic_value: basicVal,
        tax_amount: taxAmt,
        freight_charges: freightAmt,
        other_charges: otherAmt,
        discount_amount: discAmt,
        order_currency: orderCurrency,
        exchange_rate: exchangeRate || 1,
      });
      if (fin.total_order_value < 0) {
        errors.push("Total Order Value cannot be negative (Discount exceeds order charges)");
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  const poCurrencyRaw = b.po_currency !== undefined ? b.po_currency : (existingOrder?.po_currency || orderCurrency);
  const poCurrency = String(poCurrencyRaw || orderCurrency || "INR").trim().toUpperCase();
  if (poCurrency && !isValidCurrencyCode(poCurrency)) {
    errors.push(`Invalid ISO 4217 PO Currency "${poCurrency}"`);
  }
  const poBasic = b.po_basic_value !== undefined && b.po_basic_value !== "" ? b.po_basic_value : (existingOrder?.po_basic_value ?? 0);
  const poTax = b.po_tax_amount !== undefined && b.po_tax_amount !== "" ? b.po_tax_amount : (existingOrder?.po_tax_amount ?? 0);
  const poOther = b.po_other_charges !== undefined && b.po_other_charges !== "" ? b.po_other_charges : (existingOrder?.po_other_charges ?? 0);
  const poDiscount = b.po_discount !== undefined && b.po_discount !== "" ? b.po_discount : (existingOrder?.po_discount ?? 0);
  const poExRate = b.po_exchange_rate !== undefined ? b.po_exchange_rate : (existingOrder?.po_exchange_rate ?? null);

  for (const [label, v] of [
    ["PO Basic Value", poBasic],
    ["PO GST / Tax Amount", poTax],
    ["PO Freight / Other Charges", poOther],
    ["PO Discount", poDiscount],
  ]) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0) errors.push(`${label} must be a valid non-negative decimal`);
  }
  if (poExRate !== null && poExRate !== undefined && poExRate !== "") {
    const n = Number(poExRate);
    if (!Number.isFinite(n) || n <= 0) errors.push("PO Exchange Rate must be greater than 0 when provided");
  }

  let poFin = null;
  if (errors.length === 0) {
    try {
      poFin = calcPoFinancials({
        po_currency: poCurrency,
        po_basic_value: poBasic,
        po_tax_amount: poTax,
        po_other_charges: poOther,
        po_discount: poDiscount,
        po_exchange_rate: poExRate,
      });
      if (poFin.po_total_value < 0) {
        errors.push("PO Total Value cannot be negative");
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  return {
    errors,
    projectName,
    customerId,
    businessType,
    country,
    orderType,
    businessSegmentId,
    businessSegment,
    industry,
    revenueType,
    linkedQuote,
    linkedEnq,
    items,
    fin,
    poFin,
    poConvertedCurrency: poFin?.po_converted_value !== null ? (String(b.po_converted_currency || existingOrder?.po_converted_currency || "INR").trim().toUpperCase()) : null,
  };
}

function requestHasFinancialFields(b = {}) {
  const keys = [
    "order_currency", "currency", "basic_value", "tax_amount", "freight_charges",
    "other_charges", "discount_amount", "total_order_value", "order_value", "exchange_rate",
    "po_currency", "po_basic_value", "po_tax_amount", "po_other_charges", "po_discount",
    "po_total_value", "po_exchange_rate", "po_converted_currency",
  ];
  return keys.some((k) => b[k] !== undefined && b[k] !== null && b[k] !== "");
}

router.post("/orders", authRequired, requirePerm("orders", "create"), (req, res) => {
  const b = req.body || {};
  const com = seesCommercials(req.ctx);
  if (!com && requestHasFinancialFields(b)) {
    return res.status(403).json({ detail: "Permission denied: commercial access is required to set financial information" });
  }
  const v = validateAndBuildOrderPayload(b, null, true);
  if (v.errors.length > 0) {
    return res.status(400).json({ detail: v.errors.join(". ") });
  }

  const fy = b.financial_year || db.userFyPref.get(req.ctx.user.id) || getDefaultFyCode();
  const id = nextId();
  const orderNo = nextSeq("SALES_ORDER", fy);
  const nowIso = new Date().toISOString();

  const defaultDepts =
    Array.isArray(b.department_codes) && b.department_codes.length
      ? Array.from(new Set(["SAL", ...b.department_codes]))
      : v.orderType === "Trading"
      ? ["SAL", "STR", "ACC", "DSP"]
      : v.orderType === "AMC"
      ? ["SAL", "SRV", "ACC"]
      : ["SAL", "ENG", "ACC"];

  const order = {
    id,
    order_no: orderNo,
    financial_year: fy,
    order_date: b.order_date || nowIso.slice(0, 10),
    customer_id: v.customerId,
    end_customer: b.end_customer || "",
    project_code: b.project_code || nextSeq("PROJECT", fy),
    project_name: v.projectName,
    project_location: b.project_location || "",
    assigned_department: b.assigned_department || (v.orderType === "Trading" ? "STR" : v.orderType === "AMC" ? "SRV" : "ENG"),
    workflow_type: classifyWorkflowType({ order_type: v.orderType }),
    workflow_stage: "ORDER_DRAFT",
    current_department: "SAL",
    next_department: v.orderType === "Trading" ? "STR" : v.orderType === "AMC" ? "SRV" : (b.assigned_department || "ENG"),
    current_responsible_user_id: b.sales_owner_id ? Number(b.sales_owner_id) : req.ctx.user.id,
    requires_advance_payment: Boolean(b.requires_advance_payment),
    partial_invoicing_approved: Boolean(b.partial_invoicing_approved),
    service_manager_id: b.service_manager_id ? Number(b.service_manager_id) : null,
    assigned_engineer_id: b.assigned_engineer_id ? Number(b.assigned_engineer_id) : null,
    amc_start_date: b.amc_start_date || null,
    amc_end_date: b.amc_end_date || null,
    service_frequency: b.service_frequency || null,
    planned_pm_visits: b.planned_pm_visits !== undefined && b.planned_pm_visits !== "" ? Number(b.planned_pm_visits) : null,
    amc_sla: b.amc_sla || "",
    amc_scope: b.amc_scope || "",
    amc_exclusions: b.amc_exclusions || "",
    business_segment_id: v.businessSegmentId,
    business_segment: v.businessSegment,
    industry: v.industry,
    revenue_type: v.revenueType,
    enquiry_id: b.enquiry_id ? Number(b.enquiry_id) : (v.linkedQuote?.enquiry_id || null),
    quotation_id: b.quotation_id ? Number(b.quotation_id) : null,
    business_type: v.businessType,
    country: v.country,
    order_type: v.orderType,
    order_currency: v.fin.order_currency,
    currency: v.fin.order_currency,
    basic_value: com ? v.fin.basic_value : 0,
    tax_amount: com ? v.fin.tax_amount : 0,
    freight_charges: com ? v.fin.freight_charges : 0,
    other_charges: com ? v.fin.other_charges : 0,
    discount_amount: com ? v.fin.discount_amount : 0,
    total_order_value: com ? v.fin.total_order_value : 0,
    exchange_rate: com ? v.fin.exchange_rate : 1,
    inr_equivalent_value: com ? v.fin.inr_equivalent_value : 0,
    order_value: com ? v.fin.total_order_value : 0,
    gst_percent: Number(b.gst_percent ?? 18),
    customer_po_no: b.customer_po_no || "",
    customer_po_date: b.customer_po_date || null,
    po_currency: com ? v.poFin.po_currency : null,
    po_basic_value: com ? v.poFin.po_basic_value : null,
    po_tax_amount: com ? v.poFin.po_tax_amount : null,
    po_other_charges: com ? v.poFin.po_other_charges : null,
    po_discount: com ? v.poFin.po_discount : null,
    po_total_value: com ? v.poFin.po_total_value : null,
    po_exchange_rate: com ? v.poFin.po_exchange_rate : null,
    po_converted_currency: com ? v.poConvertedCurrency : null,
    po_converted_value: com ? v.poFin.po_converted_value : null,
    delivery_date: b.delivery_date || null,
    priority: b.priority || "NORMAL",
    payment_terms: b.payment_terms || "",
    delivery_terms: b.delivery_terms || "",
    warranty_terms: b.warranty_terms || "",
    warranty_start_policy: String(b.warranty_start_policy || "DISPATCH").toUpperCase(),
    warranty_period_months: b.warranty_period_months !== undefined && b.warranty_period_months !== "" ? Number(b.warranty_period_months) : 12,
    warranty_custom_start_date: b.warranty_custom_start_date || null,
    ld_terms: b.ld_terms || "",
    other_terms: b.other_terms || "",
    technical_specs: b.technical_specs || "",
    remarks: b.remarks || "",
    status: "DRAFT",
    departments: defaultDepts,
    items: v.items,
    milestones: Array.isArray(b.milestones) ? b.milestones : [],
    created_by: req.ctx.user.id,
    sales_owner_id: b.sales_owner_id ? Number(b.sales_owner_id) : req.ctx.user.id,
    sales_person_id: b.sales_owner_id ? Number(b.sales_owner_id) : req.ctx.user.id,
    project_manager_id: b.project_manager_id ? Number(b.project_manager_id) : null,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.orders.unshift(order);
  recordWorkflowTransition(order, {
    action: "CREATE_ORDER_DRAFT",
    from_stage: null,
    to_stage: "ORDER_DRAFT",
    from_department: "SAL",
    to_department: "SAL",
    actorUser: req.ctx.user,
    remarks: `${order.order_type} order drafted`,
  });
  ensureOrderQrToken(order);
  for (const it of v.items) {
    db.workOrderLines.push({
      id: it.id,
      order_id: order.id,
      order_item_id: it.id,
      boq_id: null,
      drawing_id: null,
      status: "DRAFT",
      revision: 0,
      engineering_remarks: "",
      management_remarks: "",
      updated_at: order.created_at,
    });
  }
  addAudit(
    req.ctx.user,
    "orders",
    "CREATE",
    order.order_no,
    order.order_no,
    null,
    {
      project: order.project_name,
      business_type: order.business_type,
      country: order.country,
      order_type: order.order_type,
      order_currency: order.order_currency,
      total_order_value: order.total_order_value,
      exchange_rate: order.exchange_rate,
      inr_equivalent_value: order.inr_equivalent_value,
      customer_po_no: order.customer_po_no,
      po_currency: order.po_currency,
      po_total_value: order.po_total_value,
    },
    null,
    req.ctx.ip
  );
  saveNow();
  const mailCfg = getEffectiveEmailConfig();
  const cust = custById(order.customer_id);
  const owner = db.users.find((u) => u.id === Number(order.sales_owner_id));
  const notifyTo = [owner?.email, ...(mailCfg.alert_recipients || [])].filter(Boolean);
  if (notifyTo.length) {
    queueErpEmailAsync({
      eventKey: "SALES_ORDER_CREATED",
      category: "SALES_ORDER",
      toEmail: notifyTo,
      entityRef: order.order_no,
      vars: {
        order_no: order.order_no,
        customer_name: cust?.name || "Customer",
        project_name: order.project_name || "",
        order_type: order.order_type || "",
        order_value: `${order.order_currency || "INR"} ${Number(order.total_order_value || 0).toLocaleString("en-IN")}`,
        delivery_date: order.delivery_date || "TBD",
      },
    });
  }
  res.json(orderSummary(order, req.ctx));
});

router.get("/orders/:id", authRequired, requirePerm("orders", "view"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!o) return res.status(404).json({ detail: "Order not found" });
  if (!canAccessOrder(o, req.ctx)) return res.status(403).json({ detail: "Access denied for this order" });
  const com = seesCommercials(req.ctx);
  const cust = custById(o.customer_id) || { id: o.customer_id, name: "Customer", customer_code: "" };
  const orderDocs = db.documents.filter((d) => d.order_id === o.id && d.status !== "ARCHIVED");
  const poDocuments = getOrderPoDocs(o.id);
  const categories = (db.categories || []).map((c) => {
    const visible = req.ctx.isAdmin() || (c.view_departments || []).includes(req.ctx.dept.code) || (c.upload_departments || []).includes(req.ctx.dept.code);
    const total = orderDocs.filter((d) => d.category_code === c.code).length;
    return { code: c.code, name: c.name, visible, total };
  });
  const assignments = (o.departments || []).map((code) => {
    const dep = db.departments.find((d) => d.code === code);
    return { code, name: dep ? dep.name : code };
  });
  const statusHistory =
    Array.isArray(o.status_history) && o.status_history.length > 0
      ? o.status_history
      : [{ from: null, to: o.status, at: o.created_at, by: userBrief(o.created_by), remarks: "Order created" }];
  res.json({
    ...orderSummary(o, req.ctx),
    customer: cust,
    gst_percent: com ? (o.gst_percent ?? 18) : null,
    currency: o.order_currency || o.currency || "INR",
    payment_terms: com ? o.payment_terms : null,
    delivery_terms: o.delivery_terms || "",
    warranty_terms: o.warranty_terms || "",
    warranty_start_policy: o.warranty_start_policy || "DISPATCH",
    warranty_period_months: o.warranty_period_months ?? 12,
    warranty_custom_start_date: o.warranty_custom_start_date || null,
    ld_terms: com ? (o.ld_terms || "") : null,
    other_terms: com ? (o.other_terms || "") : null,
    technical_specs: o.technical_specs || "",
    remarks: o.remarks || "",
    folder_path: o.folder_path || `orders/${o.order_no}`,
    sales_owner_id: o.sales_owner_id || o.created_by || null,
    project_manager_id: o.project_manager_id || null,
    sales_owner: userBrief(o.sales_owner_id || o.created_by),
    project_manager: userBrief(o.project_manager_id),
    created_by_user: userBrief(o.created_by),
    approved_by_user: o.approved_by ? userBrief(o.approved_by) : null,
    approved_at: o.approved_at || null,
    items: (o.items || []).map((it) => ({
      ...it,
      unit_price: com ? it.unit_price : null,
      amount: com ? it.amount : null,
    })),
    documents: orderDocs.map((d) => docPayload(d, req.ctx)),
    po_documents: poDocuments,
    milestones: o.milestones || [],
    categories,
    completeness: {
      filled: categories.filter((c) => c.total > 0).length,
      total: categories.length || 1,
    },
    assignments,
    status_history: statusHistory,
    can: {
      edit: req.ctx.can("orders", "edit"),
      submit: req.ctx.can("orders", "submit") && ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(o.status),
      approve: req.ctx.can("orders", "approve") && ["SUBMITTED", "RETURNED_FOR_CORRECTION"].includes(o.status),
      reject: req.ctx.can("orders", "reject") && o.status === "SUBMITTED",
      return_for_correction: (req.ctx.can("orders", "reject") || req.ctx.can("orders", "edit") || req.ctx.isAdmin()) && !["COMPLETED", "CLOSED", "CANCELLED"].includes(o.status),
      override_workflow: req.ctx.isAdmin(),
      commercials: com,
      upload_po_doc: req.ctx.can("orders", "edit") || req.ctx.can("orders", "create") || req.ctx.can("documents", "upload"),
      download_po_doc: req.ctx.can("orders", "view") || req.ctx.can("documents", "download"),
      view_audit: req.ctx.can("audit", "view"),
      stage: req.ctx.can("orders", "edit"),
      stage_options: (db.ORDER_STATUSES || []).filter((s) => s !== o.status),
      export_zip: req.ctx.can("documents", "export"),
    },
  });
});

router.put("/orders/:id", authRequired, requirePerm("orders", "edit"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!o) return res.status(404).json({ detail: "Order not found" });
  if (!canAccessOrder(o, req.ctx)) return res.status(403).json({ detail: "Access denied for this order" });

  const b = req.body || {};
  const com = seesCommercials(req.ctx);
  if (!com && requestHasFinancialFields(b)) {
    return res.status(403).json({ detail: "Permission denied: commercial access is required to modify financial information" });
  }

  const prev = {
    project_name: o.project_name,
    business_segment_id: o.business_segment_id || null,
    business_segment: o.business_segment || null,
    industry: o.industry || "",
    revenue_type: o.revenue_type || null,
    business_type: o.business_type || null,
    country: o.country || null,
    order_type: o.order_type || null,
    order_currency: o.order_currency || o.currency || "INR",
    basic_value: o.basic_value ?? null,
    tax_amount: o.tax_amount ?? null,
    freight_charges: o.freight_charges ?? null,
    other_charges: o.other_charges ?? null,
    discount_amount: o.discount_amount ?? null,
    total_order_value: o.total_order_value ?? o.order_value ?? null,
    exchange_rate: o.exchange_rate ?? null,
    inr_equivalent_value: o.inr_equivalent_value ?? null,
    customer_po_no: o.customer_po_no || "",
    po_currency: o.po_currency || null,
    po_total_value: o.po_total_value ?? null,
  };

  const v = validateAndBuildOrderPayload(b, o, false);
  if (v.errors.length > 0) {
    return res.status(400).json({ detail: v.errors.join(". ") });
  }

  const nonFinancialFields = [
    "order_date", "project_code", "project_location", "end_customer", "assigned_department",
    "customer_po_no", "customer_po_date",
    "delivery_date", "priority", "delivery_terms", "warranty_terms", "warranty_custom_start_date", "technical_specs", "remarks",
    "amc_start_date", "amc_end_date", "service_frequency", "amc_sla", "amc_scope", "amc_exclusions",
  ];
  for (const key of nonFinancialFields) {
    if (b[key] !== undefined) o[key] = b[key];
  }
  o.business_segment_id = v.businessSegmentId;
  o.business_segment = v.businessSegment;
  o.industry = v.industry;
  o.revenue_type = v.revenueType;
  if (b.enquiry_id !== undefined) o.enquiry_id = b.enquiry_id ? Number(b.enquiry_id) : null;
  if (b.quotation_id !== undefined) o.quotation_id = b.quotation_id ? Number(b.quotation_id) : null;
  if (b.warranty_start_policy !== undefined) {
    o.warranty_start_policy = String(b.warranty_start_policy || "DISPATCH").toUpperCase();
  }
  if (b.warranty_period_months !== undefined) {
    o.warranty_period_months = b.warranty_period_months === "" || b.warranty_period_months === null ? 12 : Number(b.warranty_period_months);
  }
  if (b.planned_pm_visits !== undefined) {
    o.planned_pm_visits = b.planned_pm_visits === "" || b.planned_pm_visits === null ? null : Number(b.planned_pm_visits);
  }
  if (b.requires_advance_payment !== undefined) o.requires_advance_payment = Boolean(b.requires_advance_payment);
  if (b.partial_invoicing_approved !== undefined) o.partial_invoicing_approved = Boolean(b.partial_invoicing_approved);
  if (b.service_manager_id !== undefined) o.service_manager_id = b.service_manager_id ? Number(b.service_manager_id) : null;
  if (b.assigned_engineer_id !== undefined) o.assigned_engineer_id = b.assigned_engineer_id ? Number(b.assigned_engineer_id) : null;
  o.project_name = v.projectName;
  o.customer_id = v.customerId;
  o.business_type = v.businessType;
  o.country = v.country;
  o.order_type = v.orderType;
  o.workflow_type = classifyWorkflowType(o);
  if (b.sales_owner_id !== undefined) {
    o.sales_owner_id = b.sales_owner_id ? Number(b.sales_owner_id) : null;
    o.sales_person_id = o.sales_owner_id;
  }
  if (b.project_manager_id !== undefined) o.project_manager_id = b.project_manager_id ? Number(b.project_manager_id) : null;
  if (Array.isArray(b.department_codes)) {
    o.departments = Array.from(new Set(["SAL", ...b.department_codes]));
  }

  if (com) {
    if (b.payment_terms !== undefined) o.payment_terms = b.payment_terms;
    if (b.ld_terms !== undefined) o.ld_terms = b.ld_terms;
    if (b.other_terms !== undefined) o.other_terms = b.other_terms;
    if (b.gst_percent !== undefined) o.gst_percent = Number(b.gst_percent ?? 0);

    const hasFinEdit =
      b.basic_value !== undefined || b.tax_amount !== undefined || b.freight_charges !== undefined ||
      b.other_charges !== undefined || b.discount_amount !== undefined || b.order_value !== undefined ||
      b.exchange_rate !== undefined || b.order_currency !== undefined || b.currency !== undefined ||
      o.total_order_value !== undefined;
    if (hasFinEdit && v.fin) {
      o.order_currency = v.fin.order_currency;
      o.currency = v.fin.order_currency;
      o.basic_value = v.fin.basic_value;
      o.tax_amount = v.fin.tax_amount;
      o.freight_charges = v.fin.freight_charges;
      o.other_charges = v.fin.other_charges;
      o.discount_amount = v.fin.discount_amount;
      o.total_order_value = v.fin.total_order_value;
      o.exchange_rate = v.fin.exchange_rate;
      o.inr_equivalent_value = v.fin.inr_equivalent_value;
      o.order_value = v.fin.total_order_value;
    }

    const hasPoFinEdit =
      b.po_currency !== undefined || b.po_basic_value !== undefined || b.po_tax_amount !== undefined ||
      b.po_other_charges !== undefined || b.po_discount !== undefined || b.po_exchange_rate !== undefined;
    if (hasPoFinEdit && v.poFin) {
      o.po_currency = v.poFin.po_currency;
      o.po_basic_value = v.poFin.po_basic_value;
      o.po_tax_amount = v.poFin.po_tax_amount;
      o.po_other_charges = v.poFin.po_other_charges;
      o.po_discount = v.poFin.po_discount;
      o.po_total_value = v.poFin.po_total_value;
      o.po_exchange_rate = v.poFin.po_exchange_rate;
      o.po_converted_currency = v.poConvertedCurrency;
      o.po_converted_value = v.poFin.po_converted_value;
    }
  }

  o.updated_at = new Date().toISOString();
  if (Array.isArray(b.items)) {
    o.items = v.items;
    for (const it of o.items) {
      if (!db.workOrderLines.some((w) => w.order_item_id === it.id)) {
        db.workOrderLines.push({
          id: it.id,
          order_id: o.id,
          order_item_id: it.id,
          boq_id: null,
          drawing_id: null,
          status: "DRAFT",
          revision: 0,
          engineering_remarks: "",
          management_remarks: "",
          updated_at: o.updated_at,
        });
      }
    }
  }
  const nextSnapshot = {
    project_name: o.project_name,
    business_segment_id: o.business_segment_id || null,
    business_segment: o.business_segment || null,
    industry: o.industry || "",
    revenue_type: o.revenue_type || null,
    business_type: o.business_type || null,
    country: o.country || null,
    order_type: o.order_type || null,
    order_currency: o.order_currency || o.currency || "INR",
    basic_value: o.basic_value ?? null,
    tax_amount: o.tax_amount ?? null,
    freight_charges: o.freight_charges ?? null,
    other_charges: o.other_charges ?? null,
    discount_amount: o.discount_amount ?? null,
    total_order_value: o.total_order_value ?? o.order_value ?? null,
    exchange_rate: o.exchange_rate ?? null,
    inr_equivalent_value: o.inr_equivalent_value ?? null,
    customer_po_no: o.customer_po_no || "",
    po_currency: o.po_currency || null,
    po_total_value: o.po_total_value ?? null,
  };
  if (prev.business_segment !== nextSnapshot.business_segment) {
    addAudit(
      req.ctx.user,
      "orders",
      "CHANGE_BUSINESS_SEGMENT",
      o.order_no,
      o.order_no,
      { business_segment_id: prev.business_segment_id, business_segment: prev.business_segment },
      { business_segment_id: nextSnapshot.business_segment_id, business_segment: nextSnapshot.business_segment },
      b.segment_change_reason || b.audit_remarks || null,
      req.ctx.ip
    );
  }
  addAudit(req.ctx.user, "orders", "UPDATE", o.order_no, o.order_no, prev, nextSnapshot, b.audit_remarks || null, req.ctx.ip);
  saveNow();
  res.json(orderSummary(o, req.ctx));
});

// --- Customer PO Document Upload / Download / Delete ---
router.get("/orders/:id/po-documents", authRequired, requirePerm("orders", "view"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!o) return res.status(404).json({ detail: "Order not found" });
  if (!canAccessOrder(o, req.ctx)) return res.status(403).json({ detail: "Access denied for this order" });
  res.json({ items: getOrderPoDocs(o.id) });
});

router.post(
  "/orders/:id/po-documents",
  authRequired,
  upload.fields([{ name: "files", maxCount: 10 }, { name: "file", maxCount: 1 }]),
  (req, res) => {
    if (!req.ctx.can("orders", "edit") && !req.ctx.can("orders", "create") && !req.ctx.can("documents", "upload")) {
      return res.status(403).json({ detail: "Permission denied: authorised permission required to upload Customer PO documents" });
    }
    const o = db.orders.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
    if (!o) return res.status(404).json({ detail: "Order not found" });
    if (!canAccessOrder(o, req.ctx)) return res.status(403).json({ detail: "Access denied for this order" });

    const files = [
      ...((req.files && req.files.files) || []),
      ...((req.files && req.files.file) || []),
    ];
    if (files.length === 0) {
      return res.status(400).json({ detail: "At least one PDF, XLS, or XLSX file is required" });
    }

    const maxMb = Math.max(1, Number(db.settings?.max_upload_mb || 25));
    for (const f of files) {
      const err = validatePoUploadFile(f, maxMb);
      if (err) return res.status(400).json({ detail: err });
    }

    const nowIso = new Date().toISOString();
    const created = [];
    db.orderPoDocuments = db.orderPoDocuments || [];

    for (const f of files) {
      const saved = saveUploadBuffer("orders", f.originalname, f.buffer);
      const docId = nextId();
      const docNo = nextSeq("DOCUMENT", o.financial_year || getDefaultFyCode());
      const docRecord = {
        id: docId,
        doc_no: docNo,
        order_id: o.id,
        category_code: "PO_WO",
        title: `Customer PO - ${f.originalname}`,
        description: o.customer_po_no ? `Customer PO ${o.customer_po_no}` : "Customer Purchase Order document",
        current_revision: 0,
        status: "APPROVED",
        created_by: req.ctx.user.id,
        created_at: nowIso,
        updated_at: nowIso,
        filename: saved.originalFilename,
        mime_type: f.mimetype || "application/octet-stream",
        file_size: saved.fileSize,
        sha256: saved.sha256,
        rel_path: saved.relPath,
      };
      db.documents.unshift(docRecord);
      db.documentVersions.push({
        id: nextId(),
        document_id: docRecord.id,
        revision: 0,
        original_filename: saved.originalFilename,
        mime_type: docRecord.mime_type,
        file_size: saved.fileSize,
        sha256: saved.sha256,
        rel_path: saved.relPath,
        status: "APPROVED",
        change_note: "Customer PO upload",
        uploaded_by: req.ctx.user.id,
        uploaded_at: nowIso,
      });

      const poDoc = {
        id: nextId(),
        order_id: o.id,
        document_id: docRecord.id,
        original_filename: saved.originalFilename,
        mime_type: docRecord.mime_type,
        file_size: saved.fileSize,
        rel_path: saved.relPath,
        sha256: saved.sha256,
        uploaded_by: req.ctx.user.id,
        uploaded_at: nowIso,
      };
      db.orderPoDocuments.unshift(poDoc);
      addAudit(
        req.ctx.user,
        "orders",
        "UPLOAD_PO_DOC",
        o.order_no,
        o.order_no,
        null,
        { filename: saved.originalFilename, sha256: saved.sha256, document_no: docNo },
        null,
        req.ctx.ip
      );
      const ub = userBrief(req.ctx.user.id);
      created.push({
        ...poDoc,
        uploaded_by_user: ub,
        uploaded_by_name: ub?.full_name || "User",
        file_url: `/orders/${o.id}/po-documents/${poDoc.id}/file`,
        source: "order_po",
      });
    }
    o.updated_at = nowIso;
    saveNow();
    res.json({ items: created });
  }
);

router.get("/orders/:id/po-documents/:docId/file", authRequired, (req, res) => {
  if (!req.ctx.can("orders", "view") && !req.ctx.can("documents", "download")) {
    return res.status(403).json({ detail: "Permission denied: cannot download Customer PO documents" });
  }
  const o = db.orders.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!o) return res.status(404).json({ detail: "Order not found" });
  if (!canAccessOrder(o, req.ctx)) return res.status(403).json({ detail: "Access denied for this order" });

  const rawId = String(req.params.docId || "");
  let poDoc = null;
  if (rawId.startsWith("doc-")) {
    const did = Number(rawId.slice(4));
    const d = db.documents.find((x) => x.id === did && Number(x.order_id) === Number(o.id) && x.status !== "ARCHIVED");
    if (d) poDoc = { id: rawId, original_filename: d.filename, mime_type: d.mime_type, rel_path: d.rel_path };
  } else {
    poDoc = (db.orderPoDocuments || []).find(
      (x) => Number(x.id) === Number(rawId) && Number(x.order_id) === Number(o.id) && !x.deleted_at
    );
  }
  if (!poDoc) return res.status(404).json({ detail: "Customer PO document not found" });

  const abs = readStoredFile(poDoc.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored PO file not found on disk" });

  const ext = path.extname(String(poDoc.original_filename || "")).toLowerCase();
  const contentType =
    ext === ".pdf"
      ? "application/pdf"
      : ext === ".xls"
      ? "application/vnd.ms-excel"
      : ext === ".xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : poDoc.mime_type || "application/octet-stream";

  const safeFilename = String(poDoc.original_filename || "customer-po").replace(/["\r\n]/g, "_");
  const inline = req.query.inline === "1" || req.query.inline === "true";
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${safeFilename}"`);
  addAudit(req.ctx.user, "orders", "DOWNLOAD_PO_DOC", o.order_no, o.order_no, null, { filename: safeFilename }, null, req.ctx.ip);
  saveNow();
  return fs.createReadStream(abs).pipe(res);
});

router.delete("/orders/:id/po-documents/:docId", authRequired, (req, res) => {
  if (!req.ctx.can("orders", "edit") && !req.ctx.can("documents", "delete")) {
    return res.status(403).json({ detail: "Permission denied: cannot remove Customer PO documents" });
  }
  const o = db.orders.find((x) => x.id === Number(req.params.id) && !x.deleted_at);
  if (!o) return res.status(404).json({ detail: "Order not found" });
  if (!canAccessOrder(o, req.ctx)) return res.status(403).json({ detail: "Access denied for this order" });

  const idx = (db.orderPoDocuments || []).findIndex(
    (x) => Number(x.id) === Number(req.params.docId) && Number(x.order_id) === Number(o.id)
  );
  if (idx === -1) return res.status(404).json({ detail: "Customer PO document not found" });
  const removed = db.orderPoDocuments[idx];
  db.orderPoDocuments.splice(idx, 1);
  if (removed.document_id) {
    const doc = db.documents.find((d) => d.id === Number(removed.document_id));
    if (doc) doc.status = "ARCHIVED";
  }
  addAudit(req.ctx.user, "orders", "DELETE_PO_DOC", o.order_no, o.order_no, { filename: removed.original_filename }, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.post("/orders/:id/submit", authRequired, requirePerm("orders", "submit"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  const prevStatus = o.status;
  const fromStage = o.workflow_stage || "ORDER_DRAFT";
  const nowIso = new Date().toISOString();
  o.status = "SUBMITTED";
  o.workflow_stage = "ORDER_SUBMITTED";
  o.current_department = "SAL";
  o.updated_at = nowIso;
  o.status_history = o.status_history || [{ from: null, to: prevStatus, at: o.created_at, by: userBrief(o.created_by), remarks: "Order created" }];
  o.status_history.push({ from: prevStatus, to: o.status, at: nowIso, by: userBrief(req.ctx.user.id), remarks: req.body?.remarks || "" });
  recordWorkflowTransition(o, {
    action: "SUBMIT_ORDER",
    from_stage: fromStage,
    to_stage: "ORDER_SUBMITTED",
    from_department: "SAL",
    to_department: "SAL",
    actorUser: req.ctx.user,
    remarks: req.body?.remarks || "Submitted for Sales confirmation",
  });
  addAudit(req.ctx.user, "orders", "SUBMIT", o.order_no, o.order_no, { status: prevStatus }, { status: o.status }, req.body?.remarks, req.ctx.ip);
  saveNow();
  res.json(orderSummary(o, req.ctx));
});

router.post("/orders/:id/approve", authRequired, requirePerm("orders", "approve"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  const prevStatus = o.status;
  const nowIso = new Date().toISOString();
  o.status_history = o.status_history || [{ from: null, to: prevStatus, at: o.created_at, by: userBrief(o.created_by), remarks: "Order created" }];
  approveOrderWorkflow(o, req.ctx, req.body?.remarks || "");
  o.status_history.push({ from: prevStatus, to: o.status, at: nowIso, by: userBrief(req.ctx.user.id), remarks: req.body?.remarks || "" });
  addAudit(req.ctx.user, "orders", "APPROVE", o.order_no, o.order_no, { status: prevStatus }, { status: o.status, workflow_stage: o.workflow_stage, current_department: o.current_department }, req.body?.remarks, req.ctx.ip);
  saveNow();
  const mailCfg = getEffectiveEmailConfig();
  const cust = custById(o.customer_id);
  const owner = db.users.find((u) => u.id === Number(o.sales_owner_id || o.created_by));
  const notifyTo = [owner?.email, ...(mailCfg.alert_recipients || [])].filter(Boolean);
  if (notifyTo.length) {
    queueErpEmailAsync({
      eventKey: "SALES_ORDER_APPROVED",
      category: "SALES_ORDER",
      toEmail: notifyTo,
      entityRef: o.order_no,
      vars: {
        order_no: o.order_no,
        customer_name: cust?.name || "Customer",
        project_name: o.project_name || "",
        next_department: o.current_department || o.next_department || "Engineering",
        approver_name: req.ctx.user.full_name || "Approver",
      },
    });
  }
  res.json(orderSummary(o, req.ctx));
});

router.post("/orders/:id/reject", authRequired, requirePerm("orders", "reject"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  const prevStatus = o.status;
  const fromStage = o.workflow_stage;
  const nowIso = new Date().toISOString();
  o.status = "REJECTED";
  o.workflow_stage = "REJECTED";
  o.rejection_reason = req.body?.remarks || "Rejected";
  o.updated_at = nowIso;
  o.status_history = o.status_history || [{ from: null, to: prevStatus, at: o.created_at, by: userBrief(o.created_by), remarks: "Order created" }];
  o.status_history.push({ from: prevStatus, to: o.status, at: nowIso, by: userBrief(req.ctx.user.id), remarks: req.body?.remarks || "" });
  recordWorkflowTransition(o, {
    action: "REJECT_ORDER",
    from_stage: fromStage,
    to_stage: "REJECTED",
    from_department: o.current_department || "SAL",
    to_department: "SAL",
    actorUser: req.ctx.user,
    remarks: o.rejection_reason,
  });
  notifyDepartmentOrUser({
    title: `Order ${o.order_no} Rejected`,
    body: o.rejection_reason,
    severity: "WARNING",
    module: "orders",
    event: "ORDER_REJECTED",
    target_department: "SAL",
    target_user_id: o.sales_owner_id || o.created_by,
    order_id: o.id,
    actor: req.ctx.user,
  });
  addAudit(req.ctx.user, "orders", "REJECT", o.order_no, o.order_no, { status: prevStatus }, { status: o.status }, req.body?.remarks, req.ctx.ip);
  saveNow();
  res.json(orderSummary(o, req.ctx));
});

router.post("/orders/:id/stage", authRequired, requirePerm("orders", "edit"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  const prevStatus = o.status;
  const nowIso = new Date().toISOString();
  if (req.body?.status) o.status = req.body.status;
  if (o.status === "CANCELLED") {
    releaseOrderReservations(o, req.ctx, req.body?.remarks || "Order cancelled — stock reservations released");
    o.workflow_stage = "CANCELLED";
  }
  o.updated_at = nowIso;
  o.status_history = o.status_history || [{ from: null, to: prevStatus, at: o.created_at, by: userBrief(o.created_by), remarks: "Order created" }];
  o.status_history.push({ from: prevStatus, to: o.status, at: nowIso, by: userBrief(req.ctx.user.id), remarks: req.body?.remarks || "" });
  addAudit(req.ctx.user, "orders", "STATUS_CHANGE", o.order_no, o.order_no, { status: prevStatus }, { status: o.status }, req.body?.remarks, req.ctx.ip);
  saveNow();
  res.json(orderSummary(o, req.ctx));
});

router.put("/orders/:id/assignments", authRequired, requirePerm("orders", "edit"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  o.departments = Array.isArray(req.body?.department_codes) ? req.body.department_codes : o.departments;
  o.updated_at = new Date().toISOString();
  addAudit(req.ctx.user, "orders", "ASSIGN_DEPTS", o.order_no, o.order_no, null, { departments: o.departments }, null, req.ctx.ip);
  saveNow();
  res.json(orderSummary(o, req.ctx));
});

router.get("/orders/:id/milestones", authRequired, (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  res.json({
    items: o ? o.milestones || [] : [],
    suggested_defaults: [
      { label: "GA / SLD Drawing Submission", owner_dept_code: "ENG" },
      { label: "Customer Drawing Approval", owner_dept_code: "SAL" },
      { label: "BOQ Approval & Procurement", owner_dept_code: "PUR" },
      { label: "Panel Assembly & Wiring", owner_dept_code: "PRD" },
      { label: "FAT & Quality Clearance", owner_dept_code: "QC" },
      { label: "Dispatch & Site Handover", owner_dept_code: "PRJ" },
    ],
  });
});

router.put("/orders/:id/milestones", authRequired, requirePerm("orders", "edit"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  o.milestones = (req.body?.items || []).map((m, idx) => ({ id: m.id || idx + 1, ...m }));
  o.updated_at = new Date().toISOString();
  saveNow();
  res.json(o.milestones);
});

router.get("/orders/:id/export-zip", authRequired, requirePerm("documents", "export"), (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.status(404).json({ detail: "Order not found" });
  const docs = db.documents.filter((d) => d.order_id === o.id && d.status !== "ARCHIVED");
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${String(o.order_no || "order").replace(/\//g, "_")}_documents.zip"`);
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.pipe(res);
  if (docs.length === 0) {
    archive.append(`Order ${o.order_no} - ${o.project_name}\nNo documents uploaded yet.\n`, { name: "README.txt" });
  } else {
    for (const d of docs) {
      const abs = readStoredFile(d.rel_path);
      const fname = `${String(d.doc_no || d.id).replace(/\//g, "_")}_${d.filename || "doc"}`;
      if (abs) archive.file(abs, { name: fname });
      else archive.append(`Document ${d.doc_no} - ${d.title}`, { name: `${fname}.txt` });
    }
  }
  archive.finalize();
});

router.get("/orders/:id/audit", authRequired, (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.json([]);
  res.json(db.auditLogs.filter((a) => a.order_no === o.order_no));
});

router.get("/orders/:id/timeline", authRequired, (req, res) => {
  const o = db.orders.find((x) => x.id === Number(req.params.id));
  if (!o) return res.json([]);
  res.json(
    db.auditLogs
      .filter((a) => a.order_no === o.order_no)
      .map((a) => ({ id: a.id, at: a.created_at, event: a.event_type, module: a.module, by: a.username, remarks: a.remarks }))
  );
});

router.get("/orders/:id/related", authRequired, (req, res) => {
  const oid = Number(req.params.id);
  const ord = db.orders.find((x) => x.id === oid);
  const quotation =
    (ord?.quotation_id ? db.quotations.find((q) => q.id === ord.quotation_id) : null) ||
    db.quotations.find((q) => q.order_id === oid || (ord && q.project_name === ord.project_name)) ||
    null;
  const boqs = db.boqs
    .filter((b) => !b.deleted_at && b.order_id === oid)
    .map((b) => ({ ...b, item_count: (b.items || []).length }));
  const drawings = db.drawings.filter((d) => !d.deleted_at && d.order_id === oid);
  const boms = db.boms.filter((b) => !b.deleted_at && b.order_id === oid);
  const rfqs = db.rfqs.filter((r) => !r.deleted_at && r.order_id === oid);
  const purchaseOrders = db.purchaseOrders.filter((p) => !p.deleted_at && p.order_id === oid);
  const stockMovements = db.stockMovements.filter((m) => m.order_id === oid || (ord && String(m.reference || "").includes(ord.order_no)));
  const productionJobs = db.productionJobs.filter((j) => !j.deleted_at && j.order_id === oid);
  const qaReports = db.qaReports.filter((q) => !q.deleted_at && q.order_id === oid);
  const dispatchNotes = db.dispatchNotes.filter((d) => !d.deleted_at && d.order_id === oid);
  const projectTasks = db.projectTasks.filter((t) => t.order_id === oid);
  const moms = db.moms.filter((m) => m.order_id === oid);
  const timesheets = db.timesheets.filter((t) => t.order_id === oid);
  const serviceTickets = db.serviceTickets.filter((s) => !s.deleted_at && s.order_id === oid);
  const warranties = [...(db.warranties || []), ...(db.amcs || [])].filter((w) => w.order_id === oid);
  const invoices = db.invoices.filter((i) => !i.deleted_at && i.order_id === oid);

  res.json({
    quotation: quotation ? { id: quotation.id, quotation_no: quotation.quotation_no, status: quotation.status } : null,
    boqs,
    drawings,
    purchase_orders: purchaseOrders,
    production_jobs: productionJobs,
    invoices,
    modules: {
      boms: { count: boqs.length + boms.length, route: `/boq`, label: "Bill of Quantities" },
      drawings: { count: drawings.length, route: `/engineering/drawings?tab=pack`, label: "Drawings" },
      rfqs: { count: rfqs.length, route: `/rfqs`, label: "RFQs" },
      purchase_orders: { count: purchaseOrders.length, route: `/purchase-orders`, label: "Purchase Orders" },
      stock_movements: { count: stockMovements.length, route: `/inventory`, label: "Inventory & Movements" },
      production_jobs: { count: productionJobs.length, route: `/production`, label: "Production Jobs" },
      qa_fat: { count: qaReports.length, route: `/qa`, label: "QA & FAT" },
      dispatch: { count: dispatchNotes.length, route: `/dispatch`, label: "Dispatch" },
      projects: { count: projectTasks.length, route: `/projects`, label: "Projects & Site" },
      mom: { count: moms.length, route: `/mom`, label: "Minutes of Meeting" },
      timesheets: { count: timesheets.length, route: `/timesheets`, label: "Timesheets" },
      service: { count: serviceTickets.length, route: `/service`, label: "Service Desk" },
      warranty: { count: warranties.length, route: `/amc`, label: "Warranty & AMC" },
      accounts: { count: invoices.length, route: `/accounts`, label: "Invoices & Accounts" },
    },
  });
});

// --- Documents (real upload, versions, integrity verify, ZIP export, hard-delete) ---
router.get("/documents/deleted-log", authRequired, (req, res) => {
  res.json({ items: (db.deletedDocumentLogs || []).slice(0, Number(req.query.limit || 200)) });
});

router.get("/documents", authRequired, requirePerm("documents", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  const status = req.query.status;
  const cat = req.query.category;
  const includeArchived = req.query.include_archived === "true" || req.query.include_archived === "1";

  let docs = db.documents;
  if (!includeArchived) docs = docs.filter((d) => d.status !== "ARCHIVED");
  if (!req.ctx.isAdmin()) {
    const allowedCats = new Set(
      db.categories
        .filter((c) => c.view_departments.includes(req.ctx.dept.code) || c.upload_departments.includes(req.ctx.dept.code))
        .map((c) => c.code)
    );
    docs = docs.filter((d) => allowedCats.has(d.category_code));
  }
  if (orderId) docs = docs.filter((d) => d.order_id === orderId);
  if (status) docs = docs.filter((d) => d.status === status);
  if (cat) {
    const list = String(cat).split(",").map((s) => s.trim());
    docs = docs.filter((d) => list.includes(d.category_code));
  }
  let rows = docs.map((d) => docPayload(d, req.ctx));
  if (q) {
    rows = rows.filter((d) =>
      [d.doc_no, d.title, d.order_no, d.customer_name, d.current_version?.original_filename].some((v) =>
        String(v || "").toLowerCase().includes(q)
      )
    );
  }
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.page_size || 50)));
  res.json({ total: rows.length, page, page_size: pageSize, items: rows.slice((page - 1) * pageSize, page * pageSize) });
});

router.post("/documents/upload", authRequired, requirePerm("documents", "upload"), upload.array("files", 20), (req, res) => {
  const b = req.body || {};
  const files = Array.isArray(req.files) ? req.files : [];
  if (files.length === 0) return res.status(400).json({ detail: "At least one file is required" });
  const nowIso = new Date().toISOString();
  const created = [];
  const ord = db.orders.find((o) => o.id === Number(b.order_id));
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const saved = saveUploadBuffer("documents", f.originalname, f.buffer);
    const id = nextId();
    const docNo = nextSeq("DOCUMENT", ord?.financial_year || getDefaultFyCode());
    const title = files.length === 1 && String(b.title || "").trim() ? String(b.title).trim() : f.originalname;
    const doc = {
      id,
      doc_no: docNo,
      order_id: Number(b.order_id) || null,
      category_code: b.category_code || "PO_WO",
      title,
      description: b.description || "",
      current_revision: 0,
      status: "DRAFT",
      created_by: req.ctx.user.id,
      created_at: nowIso,
      updated_at: nowIso,
      filename: saved.originalFilename,
      mime_type: f.mimetype || "application/octet-stream",
      file_size: saved.fileSize,
      sha256: saved.sha256,
      rel_path: saved.relPath,
    };
    db.documents.unshift(doc);
    db.documentVersions.push({
      id: nextId(),
      document_id: doc.id,
      revision: 0,
      original_filename: saved.originalFilename,
      mime_type: doc.mime_type,
      file_size: saved.fileSize,
      sha256: saved.sha256,
      rel_path: saved.relPath,
      status: "DRAFT",
      change_note: b.change_note || "Initial upload",
      uploaded_by: req.ctx.user.id,
      uploaded_at: nowIso,
    });
    addAudit(req.ctx.user, "documents", "UPLOAD", doc.doc_no, ord?.order_no, null, { title: doc.title }, null, req.ctx.ip);
    created.push(docPayload(doc, req.ctx));
  }
  saveNow();
  res.json({ documents: created });
});

router.post("/documents", authRequired, requirePerm("documents", "upload"), upload.single("file"), (req, res) => {
  const b = req.body || {};
  if (!req.file) return res.status(400).json({ detail: "File upload is required" });
  if (!String(b.title || "").trim()) return res.status(400).json({ detail: "Title is required" });
  const saved = saveUploadBuffer("documents", req.file.originalname, req.file.buffer);
  const id = nextId();
  const ord = b.order_id ? db.orders.find((o) => o.id === Number(b.order_id)) : null;
  const docNo = nextSeq("DOCUMENT", ord?.financial_year || getDefaultFyCode());
  const nowIso = new Date().toISOString();
  const doc = {
    id,
    doc_no: docNo,
    order_id: Number(b.order_id) || null,
    category_code: b.category_code || "PO_WO",
    title: String(b.title).trim(),
    description: b.description || "",
    current_revision: 0,
    status: "DRAFT",
    created_by: req.ctx.user.id,
    created_at: nowIso,
    updated_at: nowIso,
    filename: saved.originalFilename,
    mime_type: req.file.mimetype || "application/octet-stream",
    file_size: saved.fileSize,
    sha256: saved.sha256,
    rel_path: saved.relPath,
  };
  db.documents.unshift(doc);
  db.documentVersions.push({
    id: nextId(),
    document_id: doc.id,
    revision: 0,
    original_filename: saved.originalFilename,
    mime_type: doc.mime_type,
    file_size: saved.fileSize,
    sha256: saved.sha256,
    rel_path: saved.relPath,
    status: "DRAFT",
    change_note: b.change_note || "Initial upload",
    uploaded_by: req.ctx.user.id,
    uploaded_at: nowIso,
  });
  addAudit(req.ctx.user, "documents", "UPLOAD", doc.doc_no, ord?.order_no, null, { title: doc.title }, null, req.ctx.ip);
  saveNow();
  res.json(docPayload(doc, req.ctx));
});

router.get("/documents/:id", authRequired, requirePerm("documents", "view"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  res.json(docPayload(d, req.ctx));
});

router.post("/documents/:id/revise", authRequired, requirePerm("documents", "upload"), upload.single("file"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  if (!req.file) return res.status(400).json({ detail: "File upload is required" });
  const saved = saveUploadBuffer("documents", req.file.originalname, req.file.buffer);
  const nextRev = Number(d.current_revision || 0) + 1;
  const nowIso = new Date().toISOString();
  d.current_revision = nextRev;
  d.filename = saved.originalFilename;
  d.mime_type = req.file.mimetype || "application/octet-stream";
  d.file_size = saved.fileSize;
  d.sha256 = saved.sha256;
  d.rel_path = saved.relPath;
  d.status = "DRAFT";
  d.updated_at = nowIso;
  db.documentVersions.push({
    id: nextId(),
    document_id: d.id,
    revision: nextRev,
    original_filename: saved.originalFilename,
    mime_type: d.mime_type,
    file_size: saved.fileSize,
    sha256: saved.sha256,
    rel_path: saved.relPath,
    status: "DRAFT",
    change_note: req.body?.change_note || `Revision R${nextRev}`,
    uploaded_by: req.ctx.user.id,
    uploaded_at: nowIso,
  });
  addAudit(req.ctx.user, "documents", "REVISE", d.doc_no, null, null, { revision: nextRev }, req.body?.change_note, req.ctx.ip);
  saveNow();
  res.json({ ok: true, revision: nextRev });
});

router.post("/documents/:id/submit", authRequired, requirePerm("documents", "submit"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  d.status = "SUBMITTED";
  d.updated_at = new Date().toISOString();
  addAudit(req.ctx.user, "documents", "SUBMIT", d.doc_no, null, null, { status: d.status }, req.body?.remarks, req.ctx.ip);
  saveNow();
  res.json(docPayload(d, req.ctx));
});

router.post("/documents/:id/approve", authRequired, requirePerm("documents", "approve"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  d.status = "APPROVED";
  d.updated_at = new Date().toISOString();
  addAudit(req.ctx.user, "documents", "APPROVE", d.doc_no, null, null, { status: d.status }, req.body?.remarks, req.ctx.ip);

  let workflowTransition = null;
  const catCode = String(d.category_code || "").toUpperCase();
  if (d.order_id && catCode === "DRAW_APPR") {
    const ord = db.orders.find((o) => Number(o.id) === Number(d.order_id) && !o.deleted_at);
    if (ord && classifyWorkflowType(ord) === "MANUFACTURING") {
      const wt = advanceManufacturingAfterDrawingApproval(ord, req.ctx, {
        approval_source: "ORDER_CLIENT_DRAWING_APPROVAL_DOC",
        remarks: req.body?.remarks || `Client drawing approval document ${d.doc_no} approved — moved to Production & Stores`,
      });
      if (wt?.ok && wt.advanced) {
        workflowTransition = {
          advanced: true,
          order: {
            id: ord.id,
            order_no: ord.order_no,
            workflow_stage: ord.workflow_stage,
            current_department: ord.current_department,
            next_department: ord.next_department,
            drawing_approved: ord.drawing_approved,
          },
        };
      }
    }
  }

  saveNow();
  res.json({ ...docPayload(d, req.ctx), workflow_transition: workflowTransition });
});

router.post("/documents/:id/reject", authRequired, requirePerm("documents", "reject"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  d.status = "REJECTED";
  d.updated_at = new Date().toISOString();
  addAudit(req.ctx.user, "documents", "REJECT", d.doc_no, null, null, { status: d.status }, req.body?.remarks, req.ctx.ip);
  saveNow();
  res.json(docPayload(d, req.ctx));
});

router.post("/documents/:id/request-archive", authRequired, requirePerm("documents", "edit"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  d.status = "ARCHIVE_REQUESTED";
  d.updated_at = new Date().toISOString();
  saveNow();
  res.json(docPayload(d, req.ctx));
});

router.post("/documents/:id/archive-decision", authRequired, requirePerm("documents", "approve"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  d.status = req.body?.approve ? "ARCHIVED" : "APPROVED";
  d.updated_at = new Date().toISOString();
  saveNow();
  res.json(docPayload(d, req.ctx));
});

router.get("/documents/:id/verify", authRequired, requirePerm("documents", "view"), (req, res) => {
  const d = db.documents.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Document not found" });
  const vers = db.documentVersions.filter((v) => v.document_id === d.id);
  const results = vers.map((v) => {
    if (!v.rel_path) return { revision: `R${v.revision}`, exists: true, match: true };
    const abs = readStoredFile(v.rel_path);
    if (!abs) return { revision: `R${v.revision}`, exists: false, match: false };
    const actual = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
    return { revision: `R${v.revision}`, exists: true, match: actual === v.sha256 };
  });
  res.json({ valid: results.every((r) => r.match), versions: results });
});

router.get("/documents/versions/:versionId/file", authRequired, requirePerm("documents", "download"), (req, res) => {
  const vid = Number(req.params.versionId);
  const v = db.documentVersions.find((x) => x.id === vid) || db.documents.find((d) => d.id === vid);
  if (!v) return res.status(404).json({ detail: "Version not found" });
  const abs = readStoredFile(v.rel_path);
  if (abs) {
    const fname = v.original_filename || v.filename || "";
    const ext = path.extname(fname).toLowerCase();
    const extMimeMap = {
      ".pdf": "application/pdf",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".gif": "image/gif",
      ".webp": "image/webp",
      ".svg": "image/svg+xml",
      ".bmp": "image/bmp",
      ".txt": "text/plain; charset=utf-8",
      ".csv": "text/csv; charset=utf-8",
    };
    const contentType = (!v.mime_type || v.mime_type === "application/octet-stream")
      ? (extMimeMap[ext] || "application/octet-stream")
      : v.mime_type;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `${req.query.inline ? "inline" : "attachment"}; filename="${fname}"`);
    return fs.createReadStream(abs).pipe(res);
  }
  const placeholder = `Ability ERP Seeded Document\nFilename: ${v.original_filename || v.filename}\nNote: Upload a new revision to replace seeded metadata placeholder.`;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${(v.original_filename || v.filename || "doc")}.txt"`);
  return res.send(placeholder);
});

router.get("/documents/versions/:versionId/preview", authRequired, requirePerm("documents", "view"), (req, res) => {
  const vid = Number(req.params.versionId);
  const v = db.documentVersions.find((x) => x.id === vid) || db.documents.find((d) => d.id === vid);
  if (!v) return res.status(404).json({ detail: "Version not found" });
  res.json({
    id: v.id,
    filename: v.original_filename || v.filename,
    mime_type: v.mime_type || "application/pdf",
    previewable: true,
    file_url: `/api/documents/versions/${v.id}/file?inline=true`,
  });
});

router.post("/documents/export-zip", authRequired, requirePerm("documents", "export"), (req, res) => {
  const ids = new Set((req.body?.document_ids || []).map(Number));
  const selected = db.documents.filter((d) => ids.has(d.id));
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="documents_export.zip"');
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.pipe(res);
  for (const d of selected) {
    const abs = readStoredFile(d.rel_path);
    if (abs) archive.file(abs, { name: `${d.doc_no.replace(/\//g, "_")}_${d.filename}` });
    else archive.append(`Document ${d.doc_no} - ${d.title}`, { name: `${d.doc_no.replace(/\//g, "_")}.txt` });
  }
  archive.finalize();
});

router.delete("/documents/:id", authRequired, requirePerm("documents", "delete"), (req, res) => {
  const idx = db.documents.findIndex((x) => x.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ detail: "Document not found" });
  const doc = db.documents[idx];
  if (String(req.query.confirm || "").trim() !== doc.doc_no) {
    return res.status(400).json({ detail: "Confirmation document number does not match" });
  }
  const vers = db.documentVersions.filter((v) => v.document_id === doc.id);
  let removed = 0;
  let missing = 0;
  for (const v of vers) {
    const abs = readStoredFile(v.rel_path);
    if (abs) {
      fs.unlinkSync(abs);
      removed += 1;
    } else if (v.rel_path) {
      missing += 1;
    }
  }
  db.documentVersions = db.documentVersions.filter((v) => v.document_id !== doc.id);
  db.documents.splice(idx, 1);
  const ord = db.orders.find((o) => o.id === doc.order_id);
  db.deletedDocumentLogs.unshift({
    id: nextId(),
    at: new Date().toISOString(),
    ip: req.ctx.ip,
    by_name: req.ctx.user.full_name,
    department: req.ctx.dept.code,
    doc_no: doc.doc_no,
    order_no: ord?.order_no || null,
    versions_removed: vers.length,
    files_removed: removed,
    files_missing: missing,
    remarks: req.query.remarks || "Permanent delete",
  });
  addAudit(req.ctx.user, "documents", "HARD_DELETE", doc.doc_no, ord?.order_no, null, null, req.query.remarks, req.ctx.ip);
  saveNow();
  res.json({ doc_no: doc.doc_no, files_removed: removed, files_missing: missing });
});

module.exports = router;
