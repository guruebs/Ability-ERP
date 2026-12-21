"use strict";

require("./configEnv");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { createInitialState } = require("./data");
const { formatSequenceNumber } = require("./seqFormat");
const { ensureOrderQrTokenInState } = require("./qrHelper");
const { ensureEmailTemplatesInState } = require("./vendorMailer");
const { isMssqlEnabled, closePool } = require("./db/mssqlClient");
const { initSqlStore, queueSqlPersist, flushSqlPersist, getDbHealth } = require("./db/sqlSync");
const { ensureBusinessSegmentsInitialized, syncActiveSegmentsArray } = require("./segmentCatalog");

const rawStorageEnv = String(process.env.ERP_STORAGE_ROOT || process.env.STORAGE_ROOT || "").trim();
const STORAGE_ROOT = path.resolve(
  rawStorageEnv && !/^\d+$/.test(rawStorageEnv) ? rawStorageEnv : path.join(process.cwd(), "ABILITY_ERP_DATA")
);
const DB_DIR = path.join(STORAGE_ROOT, "database");
const FILES_DIR = path.join(STORAGE_ROOT, "files");
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(STORAGE_ROOT, "backups"));
const LOG_DIR = path.resolve(process.env.LOG_DIR || path.join(STORAGE_ROOT, "logs"));
const CONFIG_DIR = path.join(STORAGE_ROOT, "config");
const STATE_FILE = path.join(DB_DIR, "ability_erp_state.json");

const SUBDIRS = ["documents", "drawings", "service", "expenses", "orders", "qa", "dispatch", "commissioning", "vendor_docs", "vendor_invoices", "vendor_payments", "purchase", "amc", "grn", "tasks"];

function ensureDirs() {
  for (const dir of [STORAGE_ROOT, DB_DIR, FILES_DIR, BACKUP_DIR, LOG_DIR, CONFIG_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const sub of SUBDIRS) {
    fs.mkdirSync(path.join(FILES_DIR, sub), { recursive: true });
  }
}

function confinePath(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const cleaned = segments.map((s) => String(s || "").replace(/[\\/]+/g, "_").replace(/\.\.+/g, "_"));
  const resolvedTarget = path.resolve(resolvedBase, ...cleaned);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
    throw new Error("Invalid file path");
  }
  return resolvedTarget;
}

function saveUploadBuffer(subdir, originalName, buffer) {
  ensureDirs();
  const safeBase = path.basename(String(originalName || "file.bin")).replace(/[^a-zA-Z0-9._-]/g, "_");
  const uniqueName = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}_${safeBase}`;
  const targetDir = confinePath(FILES_DIR, subdir);
  fs.mkdirSync(targetDir, { recursive: true });
  const absPath = confinePath(targetDir, uniqueName);
  fs.writeFileSync(absPath, buffer);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return {
    relPath: path.relative(FILES_DIR, absPath),
    absPath,
    originalFilename: originalName || safeBase,
    fileSize: buffer.length,
    sha256,
  };
}

function readStoredFile(relPath) {
  if (!relPath) return null;
  const resolvedBase = path.resolve(FILES_DIR);
  const candidate = path.resolve(resolvedBase, relPath);
  if (!candidate.startsWith(resolvedBase + path.sep)) return null;
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

function serializeState(state) {
  return JSON.stringify({
    ...state,
    userFyPref: Array.from(state.userFyPref.entries()),
    sessions: Array.from(state.sessions.entries()),
    vendorSessions: Array.from((state.vendorSessions || new Map()).entries()),
    mfaPending: Array.from((state.mfaPending || new Map()).entries()),
  });
}

function hydrateState(parsed, defaults) {
  const merged = { ...defaults, ...parsed };
  merged.userFyPref = new Map(Array.isArray(parsed.userFyPref) ? parsed.userFyPref : []);
  merged.sessions = new Map(Array.isArray(parsed.sessions) ? parsed.sessions : []);
  merged.vendorSessions = new Map(Array.isArray(parsed.vendorSessions) ? parsed.vendorSessions : []);
  merged.mfaPending = new Map(Array.isArray(parsed.mfaPending) ? parsed.mfaPending : []);
  // Always keep canonical module/action/status enums up to date
  merged.MODULES = defaults.MODULES;
  merged.ACTIONS = defaults.ACTIONS;
  merged.ORDER_STATUSES = defaults.ORDER_STATUSES;
  merged.SEGMENTS = defaults.SEGMENTS;
  merged.PANEL_TYPES = defaults.PANEL_TYPES;
  merged.UNITS = defaults.UNITS;
  ensureBusinessSegmentsInitialized(merged);
  return merged;
}

function ensureExtendedCollections(state) {
  state.documentVersions = state.documentVersions || [];
  state.deletedDocumentLogs = state.deletedDocumentLogs || [];
  state.drawingHistory = state.drawingHistory || [];
  state.rfqs = state.rfqs || [];
  state.vendorQuotes = state.vendorQuotes || [];
  state.grns = state.grns || [];
  state.stockMovements = state.stockMovements || [];
  state.workOrderLines = state.workOrderLines || [];
  state.workOrderIssueSlips = state.workOrderIssueSlips || [];
  state.workOrderReturnNotes = state.workOrderReturnNotes || [];
  state.commissioningReports = state.commissioningReports || [];
  state.serviceUpdates = state.serviceUpdates || [];
  state.serviceAttachments = state.serviceAttachments || [];
  state.openingBalances = state.openingBalances || [];
  state.drawingWaivers = state.drawingWaivers || [];
  state.fatSignoffs = state.fatSignoffs || [];
  state.qrTokens = state.qrTokens || [];
  state.vendorContacts = state.vendorContacts || [];
  state.vendorAddresses = state.vendorAddresses || [];
  state.vendorTaxDetails = state.vendorTaxDetails || [];
  state.vendorBankDetails = state.vendorBankDetails || [];
  state.vendorDocuments = state.vendorDocuments || [];
  state.vendorApplications = state.vendorApplications || [];
  state.vendorApprovalHistory = state.vendorApprovalHistory || [];
  state.vendorUsers = state.vendorUsers || [];
  state.vendorChangeRequests = state.vendorChangeRequests || [];
  state.vendorInvoices = state.vendorInvoices || [];
  state.vendorInvoiceDocuments = state.vendorInvoiceDocuments || [];
  state.invoiceApprovalHistory = state.invoiceApprovalHistory || [];
  state.vendorPayments = state.vendorPayments || [];
  state.paymentApprovalHistory = state.paymentApprovalHistory || [];
  state.orderPoDocuments = state.orderPoDocuments || [];
  state.orderSupportingDocuments = state.orderSupportingDocuments || [];
  state.orderStockReservations = state.orderStockReservations || [];
  state.orderWorkflowHistory = state.orderWorkflowHistory || [];
  state.manufacturingWorkOrders = state.manufacturingWorkOrders || [];
  state.materialIssues = state.materialIssues || [];
  state.productionBatches = state.productionBatches || [];
  state.qualityInspections = state.qualityInspections || [];
  state.finishedGoodsReceipts = state.finishedGoodsReceipts || [];
  state.productSerials = state.productSerials || [];
  state.materialSerials = state.materialSerials || [];
  state.serialAllocations = state.serialAllocations || [];
  state.poSoAllocations = state.poSoAllocations || [];
  state.packingLists = state.packingLists || [];
  if (!Array.isArray(state.warrantyPolicies) || state.warrantyPolicies.length === 0) {
    state.warrantyPolicies = [
      { id: 1, policy_code: "WP_DISPATCH_12", policy_name: "12 Months from Dispatch Date", start_basis: "DISPATCH", duration_months: 12, terms_text: "Standard 12 months manufacturer warranty from date of dispatch against manufacturing and workmanship defects.", is_default: true, is_active: true, created_at: "2026-04-01T09:00:00Z" },
      { id: 2, policy_code: "WP_INVOICE_12", policy_name: "12 Months from Invoice Date", start_basis: "INVOICE", duration_months: 12, terms_text: "12 months warranty from Customer Tax Invoice date against manufacturing defects.", is_default: false, is_active: true, created_at: "2026-04-01T09:00:00Z" },
      { id: 3, policy_code: "WP_COMM_12", policy_name: "12 Months from Commissioning", start_basis: "COMMISSIONING", duration_months: 12, terms_text: "12 months warranty from site commissioning date or 18 months from dispatch, whichever is earlier.", is_default: false, is_active: true, created_at: "2026-04-01T09:00:00Z" },
      { id: 4, policy_code: "WP_DISPATCH_24", policy_name: "24 Months from Dispatch Date", start_basis: "DISPATCH", duration_months: 24, terms_text: "Extended 24 months manufacturer warranty from date of dispatch against manufacturing defects.", is_default: false, is_active: true, created_at: "2026-04-01T09:00:00Z" },
    ];
  }
  state.warrantyCertificates = state.warrantyCertificates || [];
  state.amcEquipment = state.amcEquipment || [];
  state.amcAlertLogs = state.amcAlertLogs || [];
  state.amcDocuments = state.amcDocuments || [];
  state.amcServiceVisits = state.amcServiceVisits || [];
  state.amcBillingSchedules = state.amcBillingSchedules || [];
  state.serviceOrders = state.serviceOrders || [];
  state.serviceOrderReassignments = state.serviceOrderReassignments || [];
  state.serviceOrderVisits = state.serviceOrderVisits || [];
  state.serviceOrderSpares = state.serviceOrderSpares || [];
  state.plcScadaBackups = state.plcScadaBackups || [];
  state.serviceClosureOtps = state.serviceClosureOtps || [];
  state.serviceOrderCharges = state.serviceOrderCharges || [];
  state.qaInstruments = state.qaInstruments || [];
  state.slaEscalationLogs = state.slaEscalationLogs || [];
  state.internalTasks = state.internalTasks || [];
  state.productionProgress = state.productionProgress || [];
  ensureBusinessSegmentsInitialized(state);
  syncActiveSegmentsArray(state);
  state.vendorSessions = state.vendorSessions instanceof Map ? state.vendorSessions : new Map();
  // Ensure Design and Engineering (ENG) roles always have client drawing & work order release permissions
  const engDept = (state.departments || []).find((d) => d.code === "ENG");
  if (engDept && Array.isArray(state.roles)) {
    for (const r of state.roles) {
      if (r.department_id === engDept.id || r.department === "ENG") {
        r.permissions = Array.isArray(r.permissions) ? r.permissions : [];
        for (const perm of [
          "drawings.send_customer",
          "drawings.record_decision",
          "drawings.approve",
          "drawings.reject",
          "boq.view",
          "boq.create",
          "boq.edit",
          "boq.submit",
          "boq.approve",
          "boq.reject",
          "orders.view",
        ]) {
          if (!r.permissions.includes(perm)) r.permissions.push(perm);
        }
      }
    }
  }
  const prdDept = (state.departments || []).find((d) => d.code === "PRD");
  if (prdDept && Array.isArray(state.roles)) {
    for (const r of state.roles) {
      if (r.department_id === prdDept.id || r.department === "PRD") {
        r.permissions = Array.isArray(r.permissions) ? r.permissions : [];
        for (const perm of ["drawings.view", "drawings.download", "documents.view", "documents.download"]) {
          if (!r.permissions.includes(perm)) r.permissions.push(perm);
        }
      }
    }
  }
  ensureEmailTemplatesInState(state);
  state.settings = state.settings || {};
  if (!state.settings.order_types) state.settings.order_types = "Manufacturing,AMC,Service,Trading";
  if (!state.settings.vendor_max_upload_mb) state.settings.vendor_max_upload_mb = "10";
  if (!state.settings.vendor_allowed_extensions) state.settings.vendor_allowed_extensions = "pdf,jpg,jpeg,png";
  if (!state.settings.vendor_po_mandatory) state.settings.vendor_po_mandatory = "true";
  if (!state.settings.workflow_config || typeof state.settings.workflow_config !== "object") {
    state.settings.workflow_config = {
      trading_auto_create_pr: true,
      trading_allow_partial_dispatch: true,
      trading_allow_partial_invoicing: false,
      trading_block_dispatch_unpaid_credit: false,
      trading_require_invoice_before_dispatch: true,
      amc_auto_create_contract: true,
      amc_auto_generate_schedule: true,
      amc_allow_periodic_billing: true,
      purchase_stages: [
        "INDENT_RECEIVED",
        "RFQ_IN_PROGRESS",
        "QUOTATION_RECEIVED",
        "UNDER_APPROVAL",
        "PURCHASE_ORDER_RELEASED",
        "MATERIAL_UNDER_PROCUREMENT",
        "PARTIALLY_RECEIVED",
        "FULLY_RECEIVED",
        "PURCHASE_COMPLETED",
      ],
      invoice_stages: [
        "PENDING",
        "UNDER_PREPARATION",
        "SUBMITTED_FOR_APPROVAL",
        "APPROVED",
        "GENERATED",
        "SENT_TO_CUSTOMER",
        "PARTIALLY_PAID",
        "FULLY_PAID",
        "CANCELLED",
      ],
    };
  }
  if (!state.settings.vendor_approval_limits) {
    state.settings.vendor_approval_limits = {
      "Accounts Head": 500000,
      "Accounts Manager": 500000,
      "Purchase Head": 250000,
      "Purchase Manager": 250000,
      default_head_limit: 500000,
    };
  }
  state.mfaPending = state.mfaPending instanceof Map ? state.mfaPending : new Map();

  // Backfill role permissions & ensure standard role presets for vendor/invoice/payment workflows
  const grantRolePerms = (roleName, deptCode, permsToAdd) => {
    const r = (state.roles || []).find(
      (x) => x.name === roleName || (deptCode && x.department === deptCode && x.name === roleName)
    );
    if (!r) return;
    r.permissions = Array.isArray(r.permissions) ? r.permissions : [];
    for (const p of permsToAdd) {
      if (!r.permissions.includes(p)) r.permissions.push(p);
    }
  };
  const ensureNamedRole = (name, deptCode, level, perms) => {
    state.roles = state.roles || [];
    let r = state.roles.find((x) => x.name === name);
    if (!r) {
      const dept = (state.departments || []).find((d) => d.code === deptCode);
      const maxId = state.roles.reduce((m, x) => Math.max(m, Number(x.id || 0)), 0);
      r = {
        id: maxId + 1,
        name,
        department_id: dept ? dept.id : 1,
        department: deptCode,
        department_name: dept ? dept.name : deptCode,
        level,
        description: `${name} role`,
        is_active: true,
        permissions: [],
      };
      state.roles.push(r);
    }
    r.permissions = Array.isArray(r.permissions) ? r.permissions : [];
    for (const p of perms) {
      if (!r.permissions.includes(p)) r.permissions.push(p);
    }
  };

  grantRolePerms("Purchase Executive", "PUR", [
    "vendor_onboarding.view", "vendor_onboarding.edit", "vendor_onboarding.download", "vendor_onboarding.submit",
    "vendor_invoices.view", "vendor_invoices.download", "vendor_invoices.edit",
  ]);
  const purchaseManagerPerms = [
    "vendors.view", "vendors.create", "vendors.edit",
    "purchase_orders.view", "purchase_orders.create", "purchase_orders.edit", "purchase_orders.approve", "purchase_orders.reject",
    "vendor_onboarding.view", "vendor_onboarding.create", "vendor_onboarding.edit", "vendor_onboarding.download",
    "vendor_onboarding.approve", "vendor_onboarding.reject", "vendor_onboarding.submit",
    "vendor_invoices.view", "vendor_invoices.download", "vendor_invoices.approve", "vendor_invoices.reject",
  ];
  grantRolePerms("Purchase Head", "PUR", purchaseManagerPerms);
  ensureNamedRole("Purchase Manager", "PUR", "HEAD", purchaseManagerPerms);

  grantRolePerms("Projects Executive", "PRJ", [
    "vendor_invoices.view", "vendor_invoices.download",
  ]);
  const projectManagerPerms = [
    "projects.view", "projects.edit", "orders.view",
    "vendor_invoices.view", "vendor_invoices.download", "vendor_invoices.approve", "vendor_invoices.reject",
  ];
  grantRolePerms("Projects Head", "PRJ", projectManagerPerms);
  ensureNamedRole("Project Manager", "PRJ", "HEAD", projectManagerPerms);

  grantRolePerms("Accounts Executive", "ACC", [
    "vendor_onboarding.view", "vendor_onboarding.download",
    "vendor_invoices.view", "vendor_invoices.download", "vendor_invoices.edit",
    "vendor_payments.view", "vendor_payments.create", "vendor_payments.edit", "vendor_payments.upload", "vendor_payments.download",
  ]);
  const accountsManagerPerms = [
    "accounts.view", "accounts.edit", "accounts.approve", "mis.view",
    "vendor_onboarding.view", "vendor_onboarding.download",
    "vendor_invoices.view", "vendor_invoices.download", "vendor_invoices.approve", "vendor_invoices.reject",
    "vendor_payments.view", "vendor_payments.create", "vendor_payments.edit", "vendor_payments.approve", "vendor_payments.reject", "vendor_payments.upload", "vendor_payments.download",
  ];
  grantRolePerms("Accounts Head", "ACC", accountsManagerPerms);
  ensureNamedRole("Accounts Manager", "ACC", "HEAD", accountsManagerPerms);

  const baseTaskPerms = ["tasks.view", "tasks.create", "tasks.edit", "tasks.submit", "tasks.upload", "tasks.download"];
  const managerTaskPerms = [...baseTaskPerms, "tasks.approve", "tasks.reject", "tasks.delete"];
  for (const r of state.roles || []) {
    r.permissions = Array.isArray(r.permissions) ? r.permissions : [];
    const isManagerial =
      ["System Administrator", "Managing Director"].includes(r.name) ||
      String(r.level || "").toUpperCase() === "HEAD" ||
      /head|manager|director|lead|supervisor/i.test(String(r.name || ""));
    for (const p of isManagerial ? managerTaskPerms : baseTaskPerms) {
      if (!r.permissions.includes(p)) r.permissions.push(p);
    }
    if (["System Administrator", "Managing Director"].includes(r.name)) {
      r.permissions = state.MODULES && state.ACTIONS
        ? Object.keys(state.MODULES).flatMap((m) => state.ACTIONS.map((a) => `${m}.${a}`))
        : (r.permissions || []);
    }
  }
const DEFAULT_DOC_SEQUENCES = [
  { id: 1, doc_type: "SALES_ORDER", financial_year: "2026-27", prefix: "{COMP}/{FY_SHORT}/SO/", code_segment: "SO", next_seq: 1, padding: 5, scope: "FY" },
  { id: 2, doc_type: "QUOTATION", financial_year: "2026-27", prefix: "QTN-{FY_COMPACT}-", code_segment: "QTN", next_seq: 1, padding: 3, scope: "FY" },
  { id: 3, doc_type: "ENQUIRY", financial_year: "2026-27", prefix: "ENQ-{FY_COMPACT}-", code_segment: "ENQ", next_seq: 1, padding: 3, scope: "FY" },
  { id: 4, doc_type: "LEAD", financial_year: "2026-27", prefix: "LEAD-{FY_COMPACT}-", code_segment: "LEAD", next_seq: 1, padding: 3, scope: "FY" },
  { id: 5, doc_type: "PROJECT", financial_year: "2026-27", prefix: "PRJ-{FY_COMPACT}-", code_segment: "PRJ", next_seq: 1, padding: 3, scope: "FY" },
  { id: 6, doc_type: "BOQ", financial_year: "2026-27", prefix: "BOQ-{FY_COMPACT}-", code_segment: "BOQ", next_seq: 1, padding: 3, scope: "FY" },
  { id: 7, doc_type: "BOM", financial_year: "2026-27", prefix: "BOM-{FY_COMPACT}-", code_segment: "BOM", next_seq: 1, padding: 3, scope: "FY" },
  { id: 8, doc_type: "DRAWING", financial_year: "2026-27", prefix: "DWG-{FY_COMPACT}-", code_segment: "DWG", next_seq: 1, padding: 3, scope: "FY" },
  { id: 9, doc_type: "DOCUMENT", financial_year: "2026-27", prefix: "{COMP}/DOC/", code_segment: "DOC", next_seq: 1, padding: 4, scope: "FY" },
  { id: 10, doc_type: "RFQ", financial_year: "2026-27", prefix: "RFQ-{FY_COMPACT}-", code_segment: "RFQ", next_seq: 1, padding: 3, scope: "FY" },
  { id: 11, doc_type: "PR", financial_year: "2026-27", prefix: "PR-{FY_COMPACT}-", code_segment: "PR", next_seq: 1, padding: 4, scope: "FY" },
  { id: 12, doc_type: "PURCHASE_ORDER", financial_year: "2026-27", prefix: "PO-{FY_COMPACT}-", code_segment: "PO", next_seq: 1, padding: 4, scope: "FY" },
  { id: 13, doc_type: "GRN", financial_year: "2026-27", prefix: "GRN-{FY_COMPACT}-", code_segment: "GRN", next_seq: 1, padding: 3, scope: "FY" },
  { id: 14, doc_type: "JOB_CARD", financial_year: "2026-27", prefix: "JOB-{FY_COMPACT}-", code_segment: "JOB", next_seq: 1, padding: 3, scope: "FY" },
  { id: 15, doc_type: "MATERIAL_ISSUE", financial_year: "2026-27", prefix: "ISS-{FY_COMPACT}-", code_segment: "ISS", next_seq: 1, padding: 4, scope: "FY" },
  { id: 16, doc_type: "MATERIAL_RETURN", financial_year: "2026-27", prefix: "RET-{FY_COMPACT}-", code_segment: "RET", next_seq: 1, padding: 4, scope: "FY" },
  { id: 17, doc_type: "QA_REPORT", financial_year: "2026-27", prefix: "QA-{FY_COMPACT}-", code_segment: "QA", next_seq: 1, padding: 3, scope: "FY" },
  { id: 18, doc_type: "DISPATCH", financial_year: "2026-27", prefix: "DN-{FY_COMPACT}-", code_segment: "DN", next_seq: 1, padding: 3, scope: "FY" },
  { id: 19, doc_type: "CHALLAN", financial_year: "2026-27", prefix: "DC-{FY_COMPACT}-", code_segment: "DC", next_seq: 1, padding: 3, scope: "FY" },
  { id: 20, doc_type: "PROFORMA", financial_year: "2026-27", prefix: "PI-{FY_COMPACT}-", code_segment: "PI", next_seq: 1, padding: 3, scope: "FY" },
  { id: 21, doc_type: "INVOICE", financial_year: "2026-27", prefix: "INV-{FY_COMPACT}-", code_segment: "INV", next_seq: 1, padding: 4, scope: "FY" },
  { id: 22, doc_type: "RECEIPT", financial_year: "2026-27", prefix: "RCPT-{FY_COMPACT}-", code_segment: "RCPT", next_seq: 1, padding: 3, scope: "FY" },
  { id: 23, doc_type: "SERVICE", financial_year: "2026-27", prefix: "SRV-{FY_COMPACT}-", code_segment: "SRV", next_seq: 1, padding: 3, scope: "FY" },
  { id: 24, doc_type: "COMMISSIONING", financial_year: "2026-27", prefix: "COMM-{FY_COMPACT}-", code_segment: "COMM", next_seq: 1, padding: 3, scope: "FY" },
  { id: 25, doc_type: "WARRANTY", financial_year: "2026-27", prefix: "WARR-{FY_COMPACT}-", code_segment: "WARR", next_seq: 1, padding: 3, scope: "FY" },
  { id: 26, doc_type: "AMC", financial_year: "2026-27", prefix: "AMC-{FY_COMPACT}-", code_segment: "AMC", next_seq: 1, padding: 3, scope: "FY" },
  { id: 27, doc_type: "EXPENSE", financial_year: "2026-27", prefix: "EXP-{FY_COMPACT}-", code_segment: "EXP", next_seq: 1, padding: 3, scope: "FY" },
  { id: 28, doc_type: "CUSTOMER", financial_year: "2026-27", prefix: "CUST-", code_segment: "CUST", next_seq: 1, padding: 4, scope: "GLOBAL" },
  { id: 29, doc_type: "VENDOR", financial_year: "2026-27", prefix: "VND-", code_segment: "VND", next_seq: 1, padding: 4, scope: "GLOBAL" },
  { id: 30, doc_type: "ITEM", financial_year: "2026-27", prefix: "INV-", code_segment: "INV", next_seq: 1, padding: 4, scope: "GLOBAL" },
  { id: 31, doc_type: "VENDOR_APP", financial_year: "2026-27", prefix: "VAPP-{FY_COMPACT}-", code_segment: "VAPP", next_seq: 1, padding: 4, scope: "FY" },
  { id: 32, doc_type: "VENDOR_INV", financial_year: "2026-27", prefix: "VINV-{FY_COMPACT}-", code_segment: "VINV", next_seq: 1, padding: 4, scope: "FY" },
  { id: 33, doc_type: "VENDOR_PAY", financial_year: "2026-27", prefix: "VPAY-{FY_COMPACT}-", code_segment: "VPAY", next_seq: 1, padding: 4, scope: "FY" },
  { id: 34, doc_type: "MFG_WO", financial_year: "2026-27", prefix: "MWO-{FY_COMPACT}-", code_segment: "MWO", next_seq: 1, padding: 4, scope: "FY" },
  { id: 35, doc_type: "BATCH", financial_year: "2026-27", prefix: "BAT-{FY_COMPACT}-", code_segment: "BAT", next_seq: 1, padding: 4, scope: "FY" },
  { id: 36, doc_type: "QC_INSP", financial_year: "2026-27", prefix: "QCI-{FY_COMPACT}-", code_segment: "QCI", next_seq: 1, padding: 4, scope: "FY" },
  { id: 37, doc_type: "FG_RECEIPT", financial_year: "2026-27", prefix: "FGR-{FY_COMPACT}-", code_segment: "FGR", next_seq: 1, padding: 4, scope: "FY" },
  { id: 38, doc_type: "FG_SERIAL", financial_year: "2026-27", prefix: "FG-{FY_COMPACT}-", code_segment: "FG", next_seq: 1, padding: 5, scope: "FY" },
  { id: 39, doc_type: "PACKING_LIST", financial_year: "2026-27", prefix: "PL-{FY_COMPACT}-", code_segment: "PL", next_seq: 1, padding: 4, scope: "FY" },
  { id: 40, doc_type: "MAT_SCRAP", financial_year: "2026-27", prefix: "SCR-{FY_COMPACT}-", code_segment: "SCR", next_seq: 1, padding: 4, scope: "FY" },
  { id: 41, doc_type: "TASK", financial_year: "2026-27", prefix: "TSK-{FY_COMPACT}-", code_segment: "TSK", next_seq: 1, padding: 4, scope: "FY" },
];

  state.documentSequences = Array.isArray(state.documentSequences)
    ? state.documentSequences
    : DEFAULT_DOC_SEQUENCES.map((s) => ({ ...s }));
  for (const def of DEFAULT_DOC_SEQUENCES) {
    if (!state.documentSequences.some((s) => s.doc_type === def.doc_type)) {
      const maxId = state.documentSequences.reduce((m, s) => Math.max(m, Number(s.id || 0)), 0);
      state.documentSequences.push({ ...def, id: maxId + 1 });
    }
  }

  // Ensure initial documents have at least one version record
  if (state.documentVersions.length === 0 && Array.isArray(state.documents)) {
    for (const d of state.documents) {
      state.documentVersions.push({
        id: d.id,
        document_id: d.id,
        revision: d.current_revision || 0,
        original_filename: d.filename,
        mime_type: d.mime_type,
        file_size: d.file_size,
        sha256: d.sha256 || crypto.createHash("sha256").update(d.doc_no).digest("hex"),
        rel_path: d.rel_path || null,
        status: d.status,
        change_note: "Initial upload",
        uploaded_by: d.created_by,
        uploaded_at: d.updated_at || d.created_at,
      });
    }
  }

  // Ensure seeded orders have workOrderLines entries per line item
  if (state.workOrderLines.length === 0 && Array.isArray(state.orders)) {
    for (const o of state.orders) {
      for (const it of o.items || []) {
        const linkedBoq = (state.boqs || []).find((b) => b.order_id === o.id && (b.order_item_id === it.id || it.line_no === 1));
        const linkedDwg = (state.drawings || []).find((d) => d.order_id === o.id && d.order_item_id === it.id);
        state.workOrderLines.push({
          id: it.id,
          order_id: o.id,
          order_item_id: it.id,
          boq_id: linkedBoq ? linkedBoq.id : null,
          drawing_id: linkedDwg ? linkedDwg.id : null,
          status: o.id === 1 && it.line_no === 1 ? "RELEASED" : o.id === 1 && it.line_no === 3 ? "SUBMITTED" : "DRAFT",
          revision: 0,
          engineering_remarks: o.id === 1 && it.line_no === 1 ? "PPC panel GA and BOQ verified per IEC 61439" : "",
          management_remarks: "",
          submitted_by: o.id === 1 && it.line_no <= 3 ? 5 : null,
          submitted_at: o.id === 1 && it.line_no <= 3 ? "2026-10-05T10:00:00Z" : null,
          approved_by: o.id === 1 && it.line_no === 1 ? 2 : null,
          approved_at: o.id === 1 && it.line_no === 1 ? "2026-10-06T11:00:00Z" : null,
          released_by: o.id === 1 && it.line_no === 1 ? 2 : null,
          released_at: o.id === 1 && it.line_no === 1 ? "2026-10-07T09:00:00Z" : null,
          updated_at: o.updated_at || o.created_at,
        });
      }
    }
  }

  // Ensure every non-deleted Sales Order has an active QR token
  let backfilledMaxId = Number(state.nextId || 1);
  for (const ord of state.orders || []) {
    if (!ord.deleted_at) {
      ensureOrderQrTokenInState(ord, state, () => {
        backfilledMaxId += 1;
        state.nextId = backfilledMaxId;
        return backfilledMaxId;
      });
    }
  }
  return state;
}

let loadedFileMtimeMs = 0;

function readStateFileMtime() {
  try {
    return fs.existsSync(STATE_FILE) ? fs.statSync(STATE_FILE).mtimeMs : 0;
  } catch {
    return 0;
  }
}

function loadState() {
  ensureDirs();
  const defaults = createInitialState();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const raw = fs.readFileSync(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw);
      loadedFileMtimeMs = readStateFileMtime();
      return ensureExtendedCollections(hydrateState(parsed, defaults));
    } catch (err) {
      console.error("Failed to read persisted ERP state; using initial seed:", err.message);
    }
  }
  const initial = ensureExtendedCollections(defaults);
  persistStateSync(initial);
  return initial;
}

function persistStateSync(stateObj) {
  ensureDirs();
  const tmpFile = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, serializeState(stateObj), "utf8");
  fs.renameSync(tmpFile, STATE_FILE);
  loadedFileMtimeMs = readStateFileMtime();
}

const db = loadState();
let saveTimer = null;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      persistStateSync(db);
      queueSqlPersist(db);
    } catch (err) {
      console.error("Failed to persist ERP state:", err.message);
    }
  }, 50);
}

function saveNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  persistStateSync(db);
  queueSqlPersist(db);
}

async function initDatabase() {
  return initSqlStore(db, {
    hydrateState,
    createInitialState,
    ensureExtendedCollections,
    jsonStateFilePath: STATE_FILE,
  });
}

async function flushDatabase() {
  const diskMtime = readStateFileMtime();
  if (loadedFileMtimeMs > 0 && diskMtime > loadedFileMtimeMs + 10) {
    console.log("State file updated externally on disk; preserving disk changes on shutdown.");
  } else {
    saveNow();
  }
  await flushSqlPersist(db);
  await closePool();
}

function nextId() {
  db.nextId += 1;
  scheduleSave();
  return db.nextId;
}

function getDefaultFyCode() {
  const list = Array.isArray(db?.financialYears) ? db.financialYears : [];
  const active =
    list.find((f) => f.is_default) ||
    list.find((f) => f.is_current) ||
    list.find((f) => f.status === "ACTIVE" || f.status === "OPEN");
  return active?.code || "2026-27";
}

function renderSeqNumber(seqRow, fyCode, seqNum) {
  return formatSequenceNumber(seqRow, fyCode, seqNum, db?.settings?.id_prefix || "AASPL");
}

function nextSeq(docType, fyCode) {
  const effectiveFy = fyCode || getDefaultFyCode();
  let seqRow =
    db.documentSequences.find(
      (s) => s.doc_type === docType && (s.scope === "GLOBAL" || !s.financial_year || s.financial_year === effectiveFy)
    ) || db.documentSequences.find((s) => s.doc_type === docType);
  if (!seqRow) {
    seqRow = {
      id: nextId(),
      doc_type: docType,
      financial_year: effectiveFy,
      code_segment: docType.slice(0, 4),
      prefix: `${docType.slice(0, 3)}-{FY_COMPACT}-`,
      next_seq: 1,
      padding: 4,
      pad_width: 4,
      scope: "FY",
    };
    db.documentSequences.push(seqRow);
  }
  const num = Number(seqRow.next_seq || 1);
  seqRow.next_seq = num + 1;
  scheduleSave();
  return renderSeqNumber(seqRow, effectiveFy, num);
}

function addAudit(user, module, eventType, recordId, orderNo = null, previous = null, nextVal = null, remarks = null, ipAddress = "127.0.0.1") {
  const dept = user ? db.departments.find((d) => d.id === user.department_id) : null;
  const prevHash = db.auditLogs[0]?.entry_hash || "GENESIS";
  const createdAt = new Date().toISOString();
  const payload = JSON.stringify({
    prevHash,
    createdAt,
    username: user ? user.username : "system",
    module,
    eventType,
    recordId: String(recordId || ""),
    orderNo,
    previous,
    nextVal,
    remarks,
  });
  const entryHash = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 24);
  const entry = {
    id: nextId(),
    created_at: createdAt,
    username: user ? user.username : "system",
    department: dept ? dept.code : "SYS",
    module,
    event_type: eventType,
    record_id: String(recordId || ""),
    order_no: orderNo,
    previous_value: previous ? JSON.stringify(previous) : null,
    new_value: nextVal ? JSON.stringify(nextVal) : null,
    ip_address: ipAddress || "127.0.0.1",
    device_info: "Web",
    remarks,
    prev_hash: prevHash,
    entry_hash: entryHash,
  };
  db.auditLogs.unshift(entry);
  scheduleSave();
  return entry;
}

function resetDatabaseToSeed() {
  const fresh = ensureExtendedCollections(createInitialState());
  for (const k of Object.keys(db)) delete db[k];
  Object.assign(db, fresh);
  saveNow();
  return db;
}

function ensureOrderQrToken(order) {
  return ensureOrderQrTokenInState(order, db, nextId, scheduleSave);
}

module.exports = {
  STORAGE_ROOT,
  DB_DIR,
  FILES_DIR,
  BACKUP_DIR,
  LOG_DIR,
  CONFIG_DIR,
  STATE_FILE,
  db,
  ensureDirs,
  confinePath,
  saveUploadBuffer,
  readStoredFile,
  scheduleSave,
  saveNow,
  initDatabase,
  flushDatabase,
  getDbHealth,
  isMssqlEnabled,
  nextId,
  nextSeq,
  renderSeqNumber,
  getDefaultFyCode,
  ensureOrderQrToken,
  addAudit,
  resetDatabaseToSeed,
};
