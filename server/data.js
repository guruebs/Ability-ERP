"use strict";

const bcrypt = require("bcryptjs");
const { createDefaultSegmentSeed } = require("./segmentCatalog");

const DEMO_PASSWORD_HASH = bcrypt.hashSync("Ability@2026", 8);

const MODULES = {
  dashboard: "Management Dashboard",
  customers: "Customer Management",
  crm: "CRM (Leads & Enquiries)",
  quotations: "Quotations & Costing",
  boq: "Bill of Quantities",
  drawings: "Engineering Drawings",
  vendors: "Vendors",
  vendor_onboarding: "Vendor Registration & Approval",
  vendor_invoices: "Vendor Invoices & Approvals",
  vendor_payments: "Vendor Payment Release",
  rfqs: "Purchase RFQs & Quotes",
  purchase_orders: "Purchase Orders",
  boms: "Bill of Materials",
  orders: "Order Management",
  documents: "Document Management",
  audit: "Audit History",
  users: "Users & Permissions",
  settings: "System Configuration & Storage",
  inventory: "Inventory & Stores",
  production: "Production Job Cards",
  qa_fat: "QA / FAT Reports",
  dispatch: "Dispatch & Logistics",
  challans: "Delivery Challans (Returnable / Non-returnable)",
  proforma: "Proforma Invoices",
  projects: "Projects & Site",
  mom: "Minutes of Meeting",
  timesheets: "Timesheets",
  service: "Service Desk",
  commissioning: "Commissioning",
  warranty: "Warranty",
  amc: "AMC Contracts",
  portal_admin: "Customer Portal Administration",
  accounts: "Accounts (AR / AP)",
  mis: "MIS Dashboard",
  qr: "QR Code System",
  backup: "Backup & Restore",
  hr: "HR - Employees, Leave, Attendance, Payroll",
  assets: "Asset Management (Laptops, Phones, Tools)",
  expenses: "Employee Expense Claims",
  appraisals: "Performance Appraisals",
  finance_admin: "Financial Settings (Financial Years, Numbering, Opening Balances)",
  tasks: "Internal Task Manager",
};

const ACTIONS = [
  "view", "create", "edit", "upload", "download", "submit", "approve",
  "reject", "export", "delete", "award", "send_customer", "record_decision",
  "send_email", "reimburse",
];

const ALL_PERMS = [];
for (const m of Object.keys(MODULES)) {
  for (const a of ACTIONS) ALL_PERMS.push(`${m}.${a}`);
}

const ORDER_STATUSES = [
  "DRAFT", "SUBMITTED", "RETURNED_FOR_CORRECTION", "APPROVED", "REJECTED",
  "IN_EXECUTION", "ON_HOLD", "COMPLETED", "CLOSED", "CANCELLED",
];

const businessSegmentsSeed = createDefaultSegmentSeed();
const SEGMENTS = businessSegmentsSeed.filter((s) => s.is_active !== false).map((s) => s.name);

const PANEL_TYPES = [
  "LT", "HT", "PCC", "MCC", "IMCC", "APFC", "RMU",
  "PLC", "SCADA", "RTU", "PPC", "IIOT", "SERVICE", "OTHER",
];

const UNITS = ["Nos", "Set", "Lot", "Mtr", "Kg", "Job", "LS"];

function createInitialState() {
  const departments = [
    { id: 1, code: "MGT", name: "Management", data_scope: "ALL", commercial_access: true, is_active: true, description: "Management department" },
    { id: 2, code: "SAL", name: "Sales", data_scope: "ALL_ORDERS", commercial_access: true, is_active: true, description: "Sales department" },
    { id: 3, code: "ENG", name: "Design and Engineering", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Design and Engineering department" },
    { id: 4, code: "PUR", name: "Purchase", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Purchase department" },
    { id: 5, code: "STR", name: "Stores", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Stores department" },
    { id: 6, code: "PRD", name: "Production", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Production department" },
    { id: 7, code: "QAC", name: "QA/QC", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "QA/QC department" },
    { id: 8, code: "DSP", name: "Dispatch", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Dispatch department" },
    { id: 9, code: "PRJ", name: "Projects", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Projects department" },
    { id: 10, code: "SRV", name: "Service", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "Service department" },
    { id: 11, code: "HR", name: "HR", data_scope: "ASSIGNED", commercial_access: false, is_active: true, description: "HR department" },
    { id: 12, code: "ACC", name: "Accounts", data_scope: "ALL_ORDERS", commercial_access: true, is_active: true, description: "Accounts department" },
    { id: 13, code: "ITA", name: "IT/Admin", data_scope: "ALL", commercial_access: true, is_active: true, description: "IT/Admin department" },
  ];

  const roles = [];
  let roleId = 1;
  for (const d of departments) {
    let names = [`${d.name} Head`, `${d.name} Executive`];
    if (d.code === "ITA") names = ["System Administrator", "IT/Admin Executive"];
    if (d.code === "MGT") names = ["Managing Director", "Management Executive"];
    if (d.code === "SAL") names = ["Sales Head", "Sales Executive"];
    const ADMIN_MODULES = new Set(["users", "settings", "backup", "audit", "finance_admin", "portal_admin"]);
    names.forEach((rn, i) => {
      const isTopAdmin = rn === "System Administrator" || rn === "Managing Director";
      roles.push({
        id: roleId++,
        name: rn,
        department_id: d.id,
        department: d.code,
        department_name: d.name,
        level: i === 0 ? "HEAD" : "EXECUTIVE",
        description: `${i === 0 ? "Head" : "Executive"} role for ${d.name}`,
        is_active: true,
        permissions: isTopAdmin
          ? [...ALL_PERMS]
          : ALL_PERMS.filter((p) => {
              const [mod, act] = p.split(".");
              if (ADMIN_MODULES.has(mod)) {
                if (mod === "finance_admin" && d.code === "ACC") return ["view", "create", "edit"].includes(act) || (i === 0 && act === "approve");
                if (mod === "audit" && i === 0) return act === "view";
                return false;
              }
              if (d.code === "ENG" && mod === "drawings" && ["send_customer", "record_decision", "approve", "reject"].includes(act)) return true;
              if (d.code === "ENG" && mod === "boq" && ["approve", "reject"].includes(act)) return true;
              return ["view", "create", "edit", "submit", "export", "upload", "download"].includes(act) || (i === 0 && (act === "approve" || act === "reject"));
            }),
      });
    });
  }

  const findDept = (code) => departments.find((d) => d.code === code);
  const findRole = (name) => roles.find((r) => r.name === name);

  const initialPw = String(process.env.ERP_INITIAL_ADMIN_PASSWORD || "").trim();
  const adminPwHash = initialPw ? bcrypt.hashSync(initialPw, 10) : DEMO_PASSWORD_HASH;
  const adminMustChange = Boolean(initialPw);

  const seedUsers = [
    ["admin", "Administrator", "ITA", "System Administrator", "System Administrator", true],
  ];

  const users = seedUsers.map(([username, full_name, dc, rn, designation, is_active], idx) => {
    const dept = findDept(dc);
    const role = findRole(rn);
    return {
      id: idx + 1,
      employee_code: `EMP-${String(idx + 1).padStart(4, "0")}`,
      username,
      full_name,
      email: `${username}@abilityautomation.in`,
      phone: `+91 98100${String(10000 + idx * 137).slice(-5)}`,
      designation,
      department_id: dept.id,
      role_id: role.id,
      password_hash: adminPwHash,
      mfa_enabled: false,
      must_change_password: adminMustChange,
      is_active,
      failed_attempts: 0,
      locked_until: null,
      last_login_at: new Date(Date.now() - idx * 3600000).toISOString(),
      created_at: "2026-04-01T09:00:00Z",
    };
  });

  const categories = [
    ["PO_WO", "Customer PO and Work Order", "SAL,ENG,PUR,PRJ,ACC", "SAL"],
    ["CUST_BOQ", "Customer BOQ", "SAL,ENG,PUR,PRD,PRJ", "SAL,ENG"],
    ["QUOTE_COST", "Quotations and Costing", "SAL,ACC", "SAL"],
    ["ENG_DRAW", "Engineering Drawings", "SAL,ENG,PUR,STR,PRD,QAC,PRJ,SRV", "ENG"],
    ["TECH_SPEC", "Technical Specifications", "SAL,ENG,PUR,PRD,QAC,PRJ,SRV", "SAL,ENG"],
    ["CUST_MOM", "Customer MOM", "SAL,ENG,PRJ,SRV", "SAL,ENG,PRJ"],
    ["INT_MOM", "Internal MOM", "SAL,ENG,PUR,PRD,QAC,PRJ", "SAL,ENG,PUR,PRD,QAC,PRJ"],
    ["DRAW_APPR", "Drawing Approvals", "SAL,ENG,PRD,QAC,PRJ", "ENG,SAL"],
    ["PUR_DOC", "Purchase Documents", "PUR,STR,ACC", "PUR"],
    ["PRD_DOC", "Production Documents", "PRD,QAC,STR,ENG", "PRD"],
    ["QA_FAT", "Quality and FAT Reports", "QAC,PRD,SAL,PRJ,SRV", "QAC"],
    ["DSP_DOC", "Dispatch Documents", "DSP,STR,ACC,SAL,PRJ", "DSP"],
    ["SITE_PHOTO", "Site Photographs", "PRJ,SRV,SAL,ENG", "PRJ,SRV"],
    ["INST_RPT", "Installation Reports", "PRJ,SRV,SAL", "PRJ"],
    ["TIMESHEET", "Employee Timesheets", "PRJ,HR,ACC", "PRJ,SRV"],
    ["SRV_MOM", "Service MOM", "SRV,SAL,PRJ", "SRV"],
    ["COMM_RPT", "Commissioning Reports", "PRJ,SRV,SAL,QAC", "PRJ,SRV"],
    ["WARR_CERT", "Warranty Certificates", "SRV,SAL,ACC", "SRV,SAL"],
    ["AMC_DOC", "AMC Documents", "SRV,SAL,ACC", "SRV,SAL"],
  ].map(([code, name, view, upload], idx) => ({
    code,
    sort_order: idx + 1,
    name,
    folder_name: `${String(idx + 1).padStart(2, "0")}_${name.replace(/ /g, "_")}`,
    view_departments: view.split(","),
    upload_departments: upload.split(","),
    is_mandatory: idx < 3,
  }));

  const customers = [];

  const orders = [];

  const financialYears = [
    { id: 1, code: "2024-25", label: "FY 2024-25", start_date: "2024-04-01", end_date: "2025-03-31", status: "CLOSED", is_default: false, is_current: false, notes: "Closed & audited", closed_at: "2025-05-15T12:00:00Z", close_reason: "Annual audit complete" },
    { id: 2, code: "2025-26", label: "FY 2025-26", start_date: "2025-04-01", end_date: "2026-03-31", status: "OPEN", is_default: false, is_current: false, notes: "Prior financial year" },
    { id: 3, code: "2026-27", label: "FY 2026-27", start_date: "2026-04-01", end_date: "2027-03-31", status: "OPEN", is_default: true, is_current: true, notes: "Current active financial year" },
  ];

  const documents = [];

  const leads = [];

  const enquiries = [];

  const quotations = [];

  const boqs = [];

  const drawings = [];

  const vendors = [];

  const inventoryItems = [];

  const inventoryBins = [];

  const serials = [];

  const purchaseOrders = [];

  const purchaseRequisitions = [];

  const boms = [];

  const productionJobs = [];

  const qaReports = [];

  const dispatchNotes = [];

  const challans = [];

  const proformas = [];

  const invoices = [];

  const receipts = [];

  const vendorBills = [];

  const serviceTickets = [];

  const warranties = [];

  const amcs = [];

  const employees = [];

  const expenses = [];

  const assets = [];

  const notifications = [];

  const auditLogs = [];

  const loginHistory = [];

  const settings = {
    company_name: "Ability Automation Solutions Pvt. Ltd.",
    company_short_name: "AASPL",
    company_address: "Plot B-42, Sector 63, Noida, Uttar Pradesh - 201301",
    company_gstin: "09AABCA1234F1Z5",
    company_state: "Uttar Pradesh",
    id_prefix: "AASPL",
    session_timeout_minutes: "30",
    max_failed_logins: "5",
    lockout_minutes: "15",
    max_upload_mb: "100",
    allowed_extensions: "pdf,xlsx,xls,csv,doc,docx,dwg,dxf,png,jpg,jpeg,zip",
    vendor_max_upload_mb: "10",
    vendor_allowed_extensions: "pdf,jpg,jpeg,png",
    vendor_po_mandatory: "true",
    vendor_approval_limits: {
      "Accounts Head": 500000,
      "Accounts Manager": 500000,
      "Purchase Head": 250000,
      "Purchase Manager": 250000,
      default_head_limit: 500000,
    },
    bank_account_name: "Ability Automation Solutions Pvt. Ltd.",
    bank_name: "HDFC Bank",
    bank_account_no: "50200012345678",
    bank_ifsc: "HDFC0000123",
    bank_branch: "Sector 63, Noida",
    order_types: "Manufacturing,AMC,Service,Trading",
    workflow_config: {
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
    },
  };

  const backups = [];

  return {
    MODULES,
    ACTIONS,
    ORDER_STATUSES,
    SEGMENTS,
    PANEL_TYPES,
    UNITS,
    departments,
    roles,
    users,
    categories,
    customers,
    orders,
    financialYears,
    userFyPref: new Map(),
    documents,
    leads,
    enquiries,
    quotations,
    boqs,
    drawings,
    vendors,
    vendorContacts: [],
    vendorAddresses: [],
    vendorTaxDetails: [],
    vendorBankDetails: [],
    vendorDocuments: [],
    vendorApplications: [],
    vendorApprovalHistory: [],
    vendorUsers: [],
    vendorChangeRequests: [],
    vendorInvoices: [],
    vendorInvoiceDocuments: [],
    invoiceApprovalHistory: [],
    vendorPayments: [],
    paymentApprovalHistory: [],
    orderPoDocuments: [],
    orderSupportingDocuments: [],
    orderStockReservations: [],
    orderWorkflowHistory: [],
    manufacturingWorkOrders: [],
    materialIssues: [],
    productionBatches: [],
    qualityInspections: [],
    finishedGoodsReceipts: [],
    productSerials: [],
    materialSerials: [],
    serialAllocations: [],
    poSoAllocations: [],
    packingLists: [],
    warrantyPolicies: [
      { id: 1, policy_code: "WP_DISPATCH_12", policy_name: "12 Months from Dispatch Date", start_basis: "DISPATCH", duration_months: 12, terms_text: "Standard 12 months manufacturer warranty from date of dispatch against manufacturing and workmanship defects.", is_default: true, is_active: true, created_at: "2026-04-01T09:00:00Z" },
      { id: 2, policy_code: "WP_INVOICE_12", policy_name: "12 Months from Invoice Date", start_basis: "INVOICE", duration_months: 12, terms_text: "12 months warranty from Customer Tax Invoice date against manufacturing defects.", is_default: false, is_active: true, created_at: "2026-04-01T09:00:00Z" },
      { id: 3, policy_code: "WP_COMM_12", policy_name: "12 Months from Commissioning", start_basis: "COMMISSIONING", duration_months: 12, terms_text: "12 months warranty from site commissioning date or 18 months from dispatch, whichever is earlier.", is_default: false, is_active: true, created_at: "2026-04-01T09:00:00Z" },
      { id: 4, policy_code: "WP_DISPATCH_24", policy_name: "24 Months from Dispatch Date", start_basis: "DISPATCH", duration_months: 24, terms_text: "Extended 24 months manufacturer warranty from date of dispatch against manufacturing defects.", is_default: false, is_active: true, created_at: "2026-04-01T09:00:00Z" },
    ],
    warrantyCertificates: [],
    emailTemplates: [],
    emailOutbox: [],
    inventoryItems,
    inventoryBins,
    serials,
    purchaseOrders,
    purchaseRequisitions,
    boms,
    productionJobs,
    qaReports,
    dispatchNotes,
    challans,
    proformas,
    invoices,
    receipts,
    vendorBills,
    serviceTickets,
    warranties,
    amcs,
    amcEquipment: [],
    amcAlertLogs: [],
    amcDocuments: [],
    amcServiceVisits: [],
    amcBillingSchedules: [],
    serviceOrders: [],
    serviceOrderReassignments: [],
    serviceOrderVisits: [],
    serviceOrderSpares: [],
    plcScadaBackups: [],
    serviceClosureOtps: [],
    serviceOrderCharges: [],
    qaInstruments: [],
    slaEscalationLogs: [],
    employees,
    leaves: [],
    attendance: [],
    payrolls: [],
    expenses,
    assets,
    appraisals: [],
    appraisalCycles: [],
    timesheets: [],
    moms: [],
    projectTasks: [],
    projectReservations: [],
    qrTokens: [],
    portalUsers: [],
    notifications,
    auditLogs,
    loginHistory,
    settings,
    backups,
    recycleBin: [],
    businessSegments: createDefaultSegmentSeed(),
    salesTargets: [],
    salesTargetRevisions: [],
    targets: [],
    workOrderLines: [],
    internalTasks: [],
    sessions: new Map(),
    vendorSessions: new Map(),
    nextId: 100,
  };
}

module.exports = { createInitialState };
