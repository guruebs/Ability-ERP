"use strict";

const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

const COLORS = {
  primary: "#0f766e",     // Brand teal
  primaryDark: "#115e59",
  primarySoft: "#f0fdfa",
  primaryBorder: "#99f6e4",
  navy: "#0f172a",
  slate: "#334155",
  muted: "#64748b",
  border: "#cbd5e1",
  lightBg: "#f8fafc",
  amberBg: "#fffbeb",
  amberBorder: "#fcd34d",
  amberText: "#92400e",
  blueBg: "#eff6ff",
  blueBorder: "#93c5fd",
  blueText: "#1e40af",
};

function resolveLogoPath() {
  const candidates = [
    path.join(__dirname, "..", "frontend", "public", "ability-logo.png"),
    path.join(__dirname, "..", "frontend", "build", "ability-logo.png"),
    path.join(__dirname, "..", "public", "ability-logo.png"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch { /* ignore */ }
  }
  return null;
}

function generateEmployeeUserManualPdf(options = {}) {
  const companyName = options.companyName || "Ability Automation Solutions Pvt. Ltd.";
  const domain = options.domain || process.env.ERP_DOMAIN || "erp.abilityautomation.com";
  const officialEmail = options.officialEmail || process.env.MS_GRAPH_SENDER_EMAIL || "sales@ability-automation.com";
  const version = options.version || "1.0.0";
  const generatedDate = new Date().toISOString().slice(0, 10);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 62, bottom: 54, left: 46, right: 46 },
      bufferPages: true,
      info: {
        Title: "ABILITY ERP — Complete Employee User Manual & Standard Operating Procedures",
        Author: companyName,
        Subject: "End-to-End ERP Process Guide for Employees",
        Keywords: "ABILITY ERP, User Manual, SOP, Manufacturing, Engineering, Drawings, Purchase, Production, Accounts, Service, HR",
      },
    });

    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const PAGE_W = doc.page.width;
    const CONTENT_W = PAGE_W - 92;
    const LEFT = 46;
    const BOTTOM_LIMIT = doc.page.height - 64;

    function ensureSpace(needed = 80) {
      if (doc.y + needed > BOTTOM_LIMIT) {
        doc.addPage();
        doc.y = 66;
      }
    }

    function drawSectionHeader(num, title, subtitle) {
      ensureSpace(78);
      if (doc.y > 76) doc.y += 8;
      const y = doc.y;
      doc.roundedRect(LEFT, y, 28, 22, 4).fill(COLORS.primary);
      doc.font("Helvetica-Bold").fontSize(11).fillColor("#ffffff").text(String(num), LEFT, y + 5, { width: 28, align: "center" });
      doc.font("Helvetica-Bold").fontSize(14).fillColor(COLORS.navy).text(title, LEFT + 36, y + 3, { width: CONTENT_W - 36 });
      if (subtitle) {
        doc.font("Helvetica").fontSize(9).fillColor(COLORS.muted).text(subtitle, LEFT + 36, y + 20, { width: CONTENT_W - 36 });
      }
      const lineY = subtitle ? y + 35 : y + 27;
      doc.moveTo(LEFT, lineY).lineTo(LEFT + CONTENT_W, lineY).strokeColor(COLORS.primary).lineWidth(1.2).stroke();
      doc.y = lineY + 10;
    }

    function drawSubHeading(text, minSpace = 95) {
      ensureSpace(minSpace);
      doc.y += 4;
      doc.font("Helvetica-Bold").fontSize(10.5).fillColor(COLORS.primaryDark).text(text, LEFT, doc.y, { width: CONTENT_W });
      doc.y += 4;
    }

    function drawParagraph(text) {
      ensureSpace(28);
      doc.font("Helvetica").fontSize(9.2).fillColor(COLORS.slate).text(text, LEFT, doc.y, { width: CONTENT_W, lineGap: 2.5 });
      doc.y += 6;
    }

    function drawStepList(steps) {
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const title = typeof step === "string" ? null : step.title;
        const desc = typeof step === "string" ? step : step.desc;
        doc.font("Helvetica").fontSize(9);
        const textH = doc.heightOfString(title ? `${title}: ${desc}` : desc, { width: CONTENT_W - 26, lineGap: 2 });
        ensureSpace(textH + 10);
        const y = doc.y;
        doc.circle(LEFT + 8, y + 6, 7).fill(COLORS.primarySoft).strokeColor(COLORS.primary).lineWidth(0.8).stroke();
        doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORS.primaryDark).text(String(i + 1), LEFT + 1, y + 2.5, { width: 14, align: "center" });
        if (title) {
          doc.font("Helvetica-Bold").fontSize(9.1).fillColor(COLORS.navy).text(`${title}: `, LEFT + 22, y + 1, { continued: true, width: CONTENT_W - 22, lineGap: 2 });
          doc.font("Helvetica").fillColor(COLORS.slate).text(desc, { width: CONTENT_W - 22, lineGap: 2 });
        } else {
          doc.font("Helvetica").fontSize(9.1).fillColor(COLORS.slate).text(desc, LEFT + 22, y + 1, { width: CONTENT_W - 22, lineGap: 2 });
        }
        doc.y = Math.max(doc.y, y + textH + 5) + 3;
      }
      doc.y += 4;
    }

    function drawCallout(label, text, tone = "teal") {
      const palette =
        tone === "amber"
          ? { bg: COLORS.amberBg, border: COLORS.amberBorder, labelColor: COLORS.amberText, textColor: "#78350f" }
          : tone === "blue"
          ? { bg: COLORS.blueBg, border: COLORS.blueBorder, labelColor: COLORS.blueText, textColor: "#1e3a8a" }
          : { bg: COLORS.primarySoft, border: COLORS.primaryBorder, labelColor: COLORS.primaryDark, textColor: COLORS.slate };

      doc.font("Helvetica").fontSize(8.8);
      const bodyH = doc.heightOfString(text, { width: CONTENT_W - 24, lineGap: 2 });
      const boxH = bodyH + 26;
      ensureSpace(boxH + 8);
      const y = doc.y;
      doc.roundedRect(LEFT, y, CONTENT_W, boxH, 5).fill(palette.bg).strokeColor(palette.border).lineWidth(0.9).stroke();
      doc.rect(LEFT, y, 4, boxH).fill(palette.labelColor);
      doc.font("Helvetica-Bold").fontSize(8.8).fillColor(palette.labelColor).text(label, LEFT + 12, y + 7, { width: CONTENT_W - 22 });
      doc.font("Helvetica").fontSize(8.8).fillColor(palette.textColor).text(text, LEFT + 12, y + 19, { width: CONTENT_W - 22, lineGap: 2 });
      doc.y = y + boxH + 8;
    }

    function drawFlowStrip(title, stages) {
      const boxGap = 8;
      const perRow = Math.min(4, stages.length);
      const boxW = (CONTENT_W - boxGap * (perRow - 1)) / perRow;
      const boxH = 44;
      const rows = Math.ceil(stages.length / perRow);
      const totalH = 22 + rows * (boxH + 14);
      ensureSpace(totalH + 8);

      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(COLORS.navy).text(title, LEFT, doc.y, { width: CONTENT_W });
      doc.y += 16;

      for (let r = 0; r < rows; r++) {
        const y = doc.y;
        const slice = stages.slice(r * perRow, r * perRow + perRow);
        for (let c = 0; c < slice.length; c++) {
          const idx = r * perRow + c;
          const st = slice[c];
          const x = LEFT + c * (boxW + boxGap);
          doc.roundedRect(x, y, boxW, boxH, 4).fill(COLORS.lightBg).strokeColor(COLORS.primary).lineWidth(0.8).stroke();
          doc.rect(x, y, boxW, 14).fill(COLORS.primary);
          doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff").text(`STEP ${idx + 1} · ${st.dept}`, x + 5, y + 3.5, { width: boxW - 10, ellipsis: true });
          doc.font("Helvetica-Bold").fontSize(8.2).fillColor(COLORS.navy).text(st.label, x + 5, y + 18, { width: boxW - 10, lineGap: 1 });
          if (c < slice.length - 1) {
            const ax = x + boxW + 1;
            const ay = y + boxH / 2;
            doc.moveTo(ax, ay).lineTo(ax + boxGap - 2, ay).strokeColor(COLORS.primaryDark).lineWidth(1.2).stroke();
          }
        }
        doc.y = y + boxH + 10;
      }
      doc.y += 4;
    }

    function drawTable(headers, rows, colWidths) {
      ensureSpace(48);
      const headerH = 22;
      let y = doc.y;

      const drawHeaderRow = (hy) => {
        doc.rect(LEFT, hy, CONTENT_W, headerH).fill(COLORS.navy);
        let x = LEFT + 6;
        doc.font("Helvetica-Bold").fontSize(8.2).fillColor("#ffffff");
        headers.forEach((h, i) => {
          doc.text(h, x, hy + 6, { width: colWidths[i] - 10 });
          x += colWidths[i];
        });
        return hy + headerH;
      };

      y = drawHeaderRow(y);

      rows.forEach((row, rIdx) => {
        doc.font("Helvetica").fontSize(8.2);
        let maxH = 18;
        row.forEach((cell, i) => {
          const h = doc.heightOfString(String(cell || ""), { width: colWidths[i] - 10, lineGap: 1.5 });
          if (h + 8 > maxH) maxH = h + 8;
        });
        if (y + maxH > BOTTOM_LIMIT) {
          doc.addPage();
          y = drawHeaderRow(66);
        }
        if (rIdx % 2 === 1) {
          doc.rect(LEFT, y, CONTENT_W, maxH).fill(COLORS.lightBg);
        }
        let x = LEFT + 6;
        row.forEach((cell, i) => {
          doc.font(i === 0 ? "Helvetica-Bold" : "Helvetica").fontSize(8.2).fillColor(i === 0 ? COLORS.navy : COLORS.slate);
          doc.text(String(cell || ""), x, y + 4, { width: colWidths[i] - 10, lineGap: 1.5 });
          x += colWidths[i];
        });
        doc.moveTo(LEFT, y + maxH).lineTo(LEFT + CONTENT_W, y + maxH).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
        y += maxH;
      });
      doc.y = y + 10;
    }

    // =========================================================================
    // PAGE 1: BRANDED COVER PAGE
    // =========================================================================
    doc.rect(0, 0, PAGE_W, 290).fill(COLORS.navy);
    doc.rect(0, 290, PAGE_W, 8).fill(COLORS.primary);

    const logoPath = resolveLogoPath();
    if (logoPath) {
      try {
        doc.roundedRect(LEFT, 44, 175, 52, 6).fill("#ffffff");
        doc.image(logoPath, LEFT + 10, 50, { fit: [155, 40], align: "center", valign: "center" });
      } catch { /* fallback to text */ }
    }

    doc.font("Helvetica-Bold").fontSize(10).fillColor("#5eead4").text("STANDARD OPERATING PROCEDURES & EMPLOYEE HANDBOOK", LEFT, 122, { width: CONTENT_W });
    doc.font("Helvetica-Bold").fontSize(28).fillColor("#ffffff").text("ABILITY ERP", LEFT, 142, { width: CONTENT_W });
    doc.font("Helvetica").fontSize(16).fillColor("#e2e8f0").text("Complete End-to-End ERP Process & User Manual", LEFT, 178, { width: CONTENT_W });
    doc.font("Helvetica").fontSize(10).fillColor("#94a3b8").text(
      "Role-based operational guide covering CRM, Quotations, Sales Orders, Engineering & Drawings, Work Order Release, Purchase, Stores, Production, QA/FAT, Dispatch, Accounts & Tally, Service/AMC, and HR.",
      LEFT,
      212,
      { width: CONTENT_W, lineGap: 3 }
    );

    // Cover metadata card
    const cardY = 335;
    doc.roundedRect(LEFT, cardY, CONTENT_W, 132, 6).fill(COLORS.lightBg).strokeColor(COLORS.border).lineWidth(1).stroke();
    const metaPairs = [
      ["Organization", companyName],
      ["Production Portal URL", `https://${domain}`],
      ["Official Company Email", officialEmail],
      ["Document Edition", `Employee User Manual · ERP v${version}`],
      ["Published / Updated", generatedDate],
      ["Target Audience", "All Employees — Sales, Engineering, Purchase, Stores, Production, QA, Dispatch, Accounts, Service & HR"],
    ];
    let my = cardY + 14;
    for (const [k, v] of metaPairs) {
      doc.font("Helvetica-Bold").fontSize(8.8).fillColor(COLORS.muted).text(`${k}:`, LEFT + 16, my, { width: 135 });
      doc.font("Helvetica").fontSize(9).fillColor(COLORS.navy).text(v, LEFT + 155, my, { width: CONTENT_W - 170 });
      my += 18;
    }

    // Quick Lifecycle Highlights on Cover
    const hlY = 496;
    doc.font("Helvetica-Bold").fontSize(11).fillColor(COLORS.navy).text("How ABILITY ERP Connects Every Department", LEFT, hlY);
    doc.y = hlY + 20;
    drawFlowStrip("Master Manufacturing Order Lifecycle (At a Glance)", [
      { dept: "SALES", label: "Lead -> Enquiry -> Quote -> Sales Order" },
      { dept: "MGMT", label: "SO Approval -> Auto-Route to Drawings" },
      { dept: "ENG / DWG", label: "Drawing + BOQ -> Client Approval -> WO Release" },
      { dept: "PURCHASE", label: "BOM -> RFQ -> PO -> Vendor Email" },
      { dept: "STORES", label: "GRN Receive -> Reserve -> Issue to Job" },
      { dept: "PROD / QA", label: "Job Card + Drawings -> Build -> QA / FAT" },
      { dept: "DISPATCH", label: "Packing List -> Challan -> Site Delivery" },
      { dept: "ACC / SRV", label: "Invoice & Tally -> Warranty -> AMC / Service" },
    ]);

    doc.font("Helvetica").fontSize(8.2).fillColor(COLORS.muted).text(
      "Confidential — Internal employee manual for Ability Automation Solutions Pvt. Ltd. All ERP actions are audited in IST.",
      LEFT,
      doc.page.height - 64,
      { width: CONTENT_W, align: "center", lineBreak: false }
    );

    // =========================================================================
    // PAGE 2: TABLE OF CONTENTS & QUICK START
    // =========================================================================
    doc.addPage();
    doc.y = 66;

    drawSectionHeader("0", "Table of Contents & Employee Quick Start", "Sign in, navigate efficiently, and understand your daily workspace");

    drawTable(
      ["Sec.", "Module / Process Area", "Primary Department(s)"],
      [
        ["01", "Getting Started: Login, MFA, Password Policy, FY Switcher & Search", "All Employees"],
        ["02", "End-to-End Order Workflows (Manufacturing, Trading & AMC)", "All Operations Teams"],
        ["03", "CRM Pipeline: Leads, Enquiries & Business Segments", "Sales & Pre-Sales (SAL)"],
        ["04", "Quotations, Costing, Revisions & Monthly Sales Targets", "Sales & Management (SAL, MGT)"],
        ["05", "Sales Orders, Multi-Currency POs & Order Approval", "Sales & Management (SAL, MGT)"],
        ["06", "Engineering, Drawings, Inline Viewer, BOQ & Work Order Release", "Engineering & Drawings (ENG)"],
        ["07", "Purchase, RFQs, Purchase Orders & Vendor Portal", "Purchase & Vendors (PUR)"],
        ["08", "Inventory, Stores, GRN, Reservations & Material Issue", "Stores & Inventory (STR)"],
        ["09", "Production Job Cards, Drawing Access & QA / FAT", "Production & QA (PRD, QAC)"],
        ["10", "Dispatch, Packing Lists, Challans, Projects, MOM & Timesheets", "Dispatch & Projects (DSP, PRJ)"],
        ["11", "Accounts (AR/AP), Proforma, Invoices, Expenses & Tally Export", "Accounts & Finance (ACC)"],
        ["12", "Service Desk, Field Orders, AMC, Warranty & Commissioning", "Service & Commissioning (SRV)"],
        ["13", "Human Resources, My HR Self-Service & Internal Task Manager", "HR & All Employees (HRD)"],
        ["14", "Administration, Microsoft 365 Email, Recycle Bin & FAQ", "IT Admin & Management (ITA, MGT)"],
      ],
      [36, 304, 163]
    );

    drawSectionHeader("01", "Getting Started in ABILITY ERP", "First-time login, security, and essential workspace controls");

    drawStepList([
      { title: "Open the ERP Portal", desc: `Launch Chrome or Edge and visit https://${domain}. Enter your assigned username and password.` },
      { title: "First-Time Password Change", desc: "If an Administrator created your login with a temporary password, the ERP prompts you to set a strong personal password (minimum 8 characters with uppercase, lowercase, number, and symbol) before accessing modules." },
      { title: "Enable Two-Step Login (MFA)", desc: "Click your name in the top-right corner -> Two-step login to scan the QR code with Microsoft Authenticator or Google Authenticator for stronger account security." },
      { title: "Financial Year (FY) Selector", desc: "Use the FY dropdown in the top header (e.g., FY 2026-27) to filter orders, quotations, and reports by financial year. Document numbers automatically follow the active FY sequence." },
      { title: "Global Search (Ctrl + K)", desc: "Press Ctrl + K anywhere in the ERP (or click the top search bar) to instantly jump to any Sales Order, PO, Customer, or Document." },
      { title: "Notifications & Session Timer", desc: "Click the Bell icon to see department handoffs (e.g., approved Manufacturing SO routed to Drawings, or approved Drawing routed to Production & Store). The header timer shows remaining idle session minutes." },
      { title: "Download This User Manual Anytime", desc: "Click the User Manual button in the top bar (or User Menu -> Employee User Manual) to download the latest PDF copy." },
    ]);

    // =========================================================================
    // SECTION 02: END-TO-END ORDER WORKFLOWS
    // =========================================================================
    drawSectionHeader("02", "End-to-End Business Process Workflows", "How ABILITY ERP automatically routes Manufacturing, Trading, and AMC orders");

    drawParagraph(
      "ABILITY ERP classifies every Sales Order by Order Type and enforces clean department handoffs automatically. Nothing gets lost between teams because approvals trigger instant status transitions, in-app notifications, and Microsoft 365 email alerts."
    );

    drawFlowStrip("Workflow A: Manufacturing / Panel / Project Orders", [
      { dept: "SALES", label: "Create & Submit Manufacturing SO" },
      { dept: "MGMT", label: "Approve SO -> Auto-Shows in Drawings" },
      { dept: "DRAWINGS", label: "Upload Drawing, Link BOQ & Submit" },
      { dept: "CLIENT", label: "Client Drawing Approval -> Moves to Prod & Store" },
      { dept: "DRAWINGS", label: "Work Order Release (per panel / line item)" },
      { dept: "PUR / STR", label: "PO Procurement, GRN & Material Issue" },
      { dept: "PROD / QA", label: "Job Cards (view drawings) -> QA / FAT Pass" },
      { dept: "DSP / ACC", label: "Dispatch & Challan -> Tax Invoice -> Tally" },
    ]);

    drawFlowStrip("Workflow B: Trading / Direct Supply Orders", [
      { dept: "SALES", label: "Create & Approve Trading SO" },
      { dept: "STORES", label: "Check Stock & Reserve / Raise PR" },
      { dept: "PURCHASE", label: "Issue PO & Receive GRN (Serials)" },
      { dept: "DSP / ACC", label: "Packing List -> Dispatch -> Invoice" },
    ]);

    drawFlowStrip("Workflow C: AMC / Service / Commissioning Orders", [
      { dept: "SALES", label: "Create & Approve AMC / Service SO" },
      { dept: "SERVICE", label: "Schedule PM Visits / Assign Engineer" },
      { dept: "FIELD", label: "Site Work, Spares, Backup & OTP Close" },
      { dept: "ACCOUNTS", label: "Milestone / Service Billing & Receipt" },
    ]);

    drawCallout(
      "CRITICAL RULE — COMMERCIAL PRIVACY & RBAC",
      "Engineering, Drawings, Stores, Production, and QA users can view all technical specs, BOQs, and drawings without seeing sensitive order pricing or margins unless explicitly granted Commercial Access by Management.",
      "blue"
    );

    // =========================================================================
    // SECTION 03: CRM PIPELINE (LEADS & ENQUIRIES)
    // =========================================================================
    drawSectionHeader("03", "CRM Pipeline: Leads & Enquiries", "Sidebar: CRM & Pre-sales -> CRM Pipeline / Leads / Enquiries");

    drawStepList([
      { title: "Log a New Lead", desc: "Go to Leads -> + New Lead. Enter Company Name, Contact Person, Phone/Email, City/State, Industry, Business Segment (mandatory standardized list), Order Type (Manufacturing / Trading / AMC / Service), and Expected Value." },
      { title: "Track Lead Stages", desc: "Move leads across NEW -> CONTACTED -> QUALIFIED -> CONVERTED (or LOST). Automated email notifications alert the assigned owner and sales inbox." },
      { title: "Create or Convert to Enquiry", desc: "Open a qualified lead and click Convert to Enquiry (or go to Enquiries -> + New Enquiry). Add requested line items, quantities, project name, and site location." },
      { title: "Convert Enquiry to Quotation or Order", desc: "From the Enquiry detail page, click Create Quotation to start technical-commercial pricing, or Convert to Order when a direct repeat PO is received." },
    ]);

    // =========================================================================
    // SECTION 04: QUOTATIONS & SALES TARGETS
    // =========================================================================
    drawSectionHeader("04", "Quotations & Sales Targets", "Sidebar: CRM & Pre-sales -> Quotations / Sales Targets");

    drawStepList([
      { title: "Prepare a Quotation", desc: "Go to Quotations -> + New Quotation (or generate from an Enquiry). Link the Customer, Business Segment, Revenue Type, and add line items + costing lines. Taxes and Grand Total calculate automatically." },
      { title: "Submit for Internal Approval", desc: "Click Submit. Approval authority adjusts automatically based on discount rules (Sales Head for standard discounts, Managing Director for discounts exceeding threshold)." },
      { title: "Email Quotation Directly to Customer", desc: "Once Approved, click Send Email to Customer. The ERP dispatches the quotation email via Microsoft 365 (sales@ability-automation.com), updates status to SENT, and logs delivery in the Audit & Email Delivery Log." },
      { title: "Handle Customer Revisions (R0, R1, R2...)", desc: "If a customer requests scope or price changes, click Revise. The ERP preserves the previous revision as REVISED and opens a new revision (e.g., .../R1) with full audit history." },
      { title: "Record Outcome & Convert to Sales Order", desc: "Mark the quotation WON or LOST. For WON quotations, click Convert to Sales Order to carry over customer, segment, items, and commercial details without re-typing." },
      { title: "Monitor Sales Targets", desc: "Open Sales Targets to track monthly/FY fixed revenue targets vs. actual booked orders by Business Segment and Sales Owner." },
    ]);

    // =========================================================================
    // SECTION 05: SALES ORDERS & APPROVALS
    // =========================================================================
    drawSectionHeader("05", "Sales Orders & Management Approval", "Sidebar: Sales & Orders -> Customers / Orders / Proforma Invoices");

    drawStepList([
      { title: "Create a Sales Order", desc: "Go to Orders -> + New Order (or convert from a Quotation). Select Customer, Order Type (Manufacturing, Trading, AMC, Engineering, etc.), Business Type (Domestic/Export), Currency & Exchange Rate, Customer PO Number/Date, Delivery Date, and Payment/Warranty Terms." },
      { title: "Add Line Items / Panels", desc: "Add each panel, product, or service item with quantity and unit specifications. Each line item automatically creates a trackable Engineering/Work Order line." },
      { title: "Upload Customer PO & Supporting Docs", desc: "Open the Order -> Documents tab to upload the Customer PO PDF, technical specifications, and customer BOQ." },
      { title: "Submit & Approve the Sales Order", desc: "Sales clicks Submit for Approval. Management / Approver reviews and clicks Approve. For Manufacturing orders, approval IMMEDIATELY routes the order to the Engineering & Drawings queue and sends automated notifications." },
      { title: "Generate Scannable Panel QR Sticker", desc: "Open any Order -> QR Sticker to print a scannable QR label. Customers or field engineers can scan the sticker to access approved panel documentation." },
    ]);

    // =========================================================================
    // SECTION 06: ENGINEERING, DRAWINGS, BOQ & WORK ORDER RELEASE
    // =========================================================================
    drawSectionHeader("06", "Engineering, Drawings, BOQ & Work Order Release", "Sidebar: Engineering -> Engineering & Drawings / Work Order Release / BOQ");

    drawCallout(
      "AUTO-ROUTING AFTER MANUFACTURING SO APPROVAL",
      "As soon as a Manufacturing Sales Order is approved by Sales/Management, it automatically appears in the Drawings Team queue under Engineering & Drawings — no manual handoff email needed.",
      "teal"
    );

    drawStepList([
      { title: "Open Pending Orders in Drawings Queue", desc: "Go to Engineering & Drawings. Approved Manufacturing Sales Orders appear automatically with their Order No, Customer, Project, and panel line items." },
      { title: "Upload Drawings & Preview Inline", desc: "Upload GA, Wiring Diagram, Schematic, or Panel Layout files (PDF, PNG, JPG, WebP). Click View/Preview on ANY uploaded drawing to open the built-in Inline PDF & Image Viewer (with zoom, fit-to-width, and download controls — no external app required)." },
      { title: "Link BOQ / Upload BOM Excel per Line Item", desc: "Inside the Order -> Engineering tab (or Work Order Release tab), link an existing BOQ from the dropdown OR click Upload BOM Excel to import the panel bill of materials directly for that line item." },
      { title: "Internal & Client Drawing Approval", desc: "Submit the drawing for internal check, then record Client Approval once the customer approves the GA/wiring drawing." },
      { title: "Automatic Move to Production & Store", desc: "The moment Client Drawing Approval is recorded, the order automatically removes from the pending Drawings queue and moves directly into Production and Store departments with status updates and notifications." },
      { title: "Work Order Release (Per Panel / Line Item)", desc: "In Engineering & Drawings -> Work Order Release (or inside the Order's Engineering tab), the Drawings department verifies that each panel/line item has both a linked BOQ and an approved Drawing, adds Engineering Remarks, and releases the Work Order per panel/line item to Production, Store, and Purchase." },
    ]);

    // =========================================================================
    // SECTION 07: PURCHASE, RFQs, POs & VENDOR PORTAL
    // =========================================================================
    drawSectionHeader("07", "Purchase, RFQs, Purchase Orders & Vendor Portal", "Sidebar: Purchase -> Vendors / Vendor Onboarding / RFQs / BOMs / Purchase Orders");

    drawStepList([
      { title: "Vendor Onboarding & Portal", desc: "Register new suppliers via Vendor Onboarding (validates PAN, GSTIN, IFSC, encrypted bank details, and KYC PDFs). Approved vendors receive automated Microsoft 365 credentials to log in, submit invoices, and track payment status." },
      { title: "Convert BOM to RFQ", desc: "Open Bill of Materials (BOM) -> select a frozen project BOM -> click Create RFQ to request competitive vendor quotations." },
      { title: "Compare Quotes & Award PO", desc: "Enter vendor quotes under RFQs & Quotes, compare prices/lead times, and click Award & Generate PO (or raise a Purchase Requisition -> Convert to PO)." },
      { title: "Approve & Email Purchase Order to Vendor", desc: "Submit the PO for approval. On approval or send, ABILITY ERP automatically emails the Purchase Order to the vendor via Microsoft 365 and records the PO-to-SO linkage in the PO-SO Linkage Report." },
    ]);

    // =========================================================================
    // SECTION 08: INVENTORY, STORES & MATERIAL ISSUE
    // =========================================================================
    drawSectionHeader("08", "Inventory, Stores, GRN & Material Issue", "Sidebar: Inventory & Production -> Inventory & Stores / Released Work Orders / Reservations");

    drawStepList([
      { title: "Receive Materials (GRN Against PO)", desc: "Open the approved Purchase Order -> Receive Goods (GRN). Enter received quantities, challan/invoice details, and scan/enter Serial Numbers for serialized components (PLCs, VFDs, HMIs, breakers)." },
      { title: "Project Stock Reservations & Shortage Alerts", desc: "Open Project Reservations to allocate incoming or warehouse stock to specific Sales Orders. Low-stock items automatically appear in Shortage Alerts so Purchase can replenish before production stalls." },
      { title: "Issue Material Against Released Work Orders", desc: "Go to Released Work Orders -> open the panel Issue Sheet -> verify stock readiness -> click Issue Material to generate a tracked Issue Slip. Unused components can be returned cleanly via Material Return." },
      { title: "Full Serial Traceability", desc: "Use Serial Trace anytime to trace any finished panel serial number back to its Sales Order, component serials, GRN, PO, and vendor." },
    ]);

    // =========================================================================
    // SECTION 09: PRODUCTION JOB CARDS & QA / FAT
    // =========================================================================
    drawSectionHeader("09", "Production Job Cards & QA / FAT", "Sidebar: Inventory & Production -> Production Jobs / Manufacturing Work Orders / QA / FAT");

    drawStepList([
      { title: "Open Production Job Cards", desc: "Go to Production Jobs (or Manufacturing Work Orders). Released work orders from Drawings appear automatically with material readiness indicators." },
      { title: "View & Download Approved Engineering Drawings", desc: "Inside every Production Job Card, click the Drawings section to view approved GA/wiring drawings directly in the Inline PDF/Image Viewer OR download them for the shop floor — guaranteeing Production always builds from the latest approved revision." },
      { title: "Track Panel Assembly & Progress", desc: "Allocate panels, update stage progress percentages (Fabrication -> Wiring -> Testing -> Ready), and log production remarks." },
      { title: "Submit for QA / FAT Inspection", desc: "Once assembly completes, submit the job to QA / FAT. The Quality team runs FAT checklists, uploads test reports, and clicks Approve to clear the panel for Dispatch." },
    ]);

    // =========================================================================
    // SECTION 10: DISPATCH, CHALLANS, PROJECTS, MOM & TIMESHEETS
    // =========================================================================
    drawSectionHeader("10", "Dispatch, Packing Lists, Challans & Project Execution", "Sidebar: Execution -> Dispatch / Delivery Challans / Projects & Site / MOM / Timesheets");

    drawStepList([
      { title: "Create Dispatch & Packing List", desc: "Go to Dispatch -> + New Dispatch against a QA-approved order. Fill transporter, LR/Docket number, vehicle number, and Packing List (boxes/rolls, net & gross weights) and download the Packing List PDF." },
      { title: "Generate Delivery Challans", desc: "Use Delivery Challans for returnable/non-returnable site dispatches, track approvals, and record site material returns." },
      { title: "Projects, MOM & Timesheets", desc: "Track site installation tasks in Projects & Site, record customer/internal Minutes of Meeting (MOM), and submit weekly employee Timesheets for manager approval." },
    ]);

    // =========================================================================
    // SECTION 11: ACCOUNTS, INVOICING & TALLY INTEGRATION
    // =========================================================================
    drawSectionHeader("11", "Accounts (AR/AP), Proforma, Invoices & Tally", "Sidebar: Accounts & MIS -> Accounts (AR/AP) / Vendor Invoices / Financial Reports");

    drawStepList([
      { title: "Proforma & Tax Invoices", desc: "Generate Proforma Invoices for advance collection and convert them (or Dispatch Notes) directly into GST Tax Invoices with one click. Download branded PDF invoices immediately." },
      { title: "Customer Receipts & AR/AP Aging", desc: "Record incoming customer payments under Receipts and monitor overdue receivables/payables in AR Aging and AP Aging reports." },
      { title: "Vendor Invoice Verification & Payments", desc: "Review vendor-submitted bills in Vendor Invoices (automatic duplicate-bill, PO-match, and math validation), approve within role authority limits, and process disbursements in Vendor Payments." },
      { title: "Expense Claims & Tally Export", desc: "Employees submit travel/site bills in My Expenses for approval. Accounts exports accounting vouchers directly in Tally XML format and generates Financial & MIS Reports." },
    ]);

    // =========================================================================
    // SECTION 12: SERVICE DESK, AMC, WARRANTY & COMMISSIONING
    // =========================================================================
    drawSectionHeader("12", "Service Desk, AMC, Warranty & Commissioning", "Sidebar: Service & AMC -> Service Desk / Engineer Portal / AMC / Warranty");

    drawStepList([
      { title: "Log & Assign Service Tickets", desc: "Go to Service Desk & Orders -> + New Ticket. Link Customer and Order, set priority, and assign a Service Engineer. Automated Microsoft 365 alerts notify the engineer and customer." },
      { title: "Customer Replies & Field Service Closure", desc: "Post updates via Reply to Customer (automatically emailed). Field engineers use Engineer Portal to log site actions, request/return spares, upload PLC/HMI backup files, and close visits with Customer OTP verification." },
      { title: "AMC Contracts, Warranty & Commissioning", desc: "Manage Annual Maintenance Contracts (planned PM visits + billing schedules), issue Warranty Certificates linked to panel serial numbers, and file Commissioning Reports (automatically emailed on creation)." },
    ]);

    // =========================================================================
    // SECTION 13: HUMAN RESOURCES, MY HR & TASK MANAGER
    // =========================================================================
    drawSectionHeader("13", "Human Resources, My HR & Internal Task Manager", "Sidebar: Human Resources / My HR / Overview -> Task Manager");

    drawStepList([
      { title: "Employee Self-Service (My HR)", desc: "Every employee can apply for leave in My Leave, check My Attendance, download monthly salary slips in My Payslips, view assigned company laptops/tools in My Assets, submit My Expenses, and complete My Appraisal." },
      { title: "HR Department Operations", desc: "HR manages the Employee Directory (including bulk Excel staff import), approves leaves, tracks daily attendance, runs monthly Payroll, manages company Assets, and oversees Appraisals." },
      { title: "Internal Task Manager", desc: "Use Task Manager to assign cross-department action items with priorities, due dates, and completion tracking." },
    ]);

    // =========================================================================
    // SECTION 14: ADMIN, MICROSOFT 365 EMAIL & QUICK REFERENCE
    // =========================================================================
    drawSectionHeader("14", "Administration, Microsoft 365 Email & Quick Reference", "Sidebar: Administration -> Users & Permissions / System Configuration / Backup / Recycle Bin");

    drawStepList([
      { title: "Users, Roles & Document Category Access", desc: "IT Admin creates user logins under Users & Permissions, assigns department & role permissions, and controls which departments can view/upload each Document Category." },
      { title: "Microsoft 365 Email & Delivery Logs", desc: "Under System Configuration -> Microsoft 365 & Email, Administrators configure Microsoft Graph OAuth 2.0 (preferred) or Office 365 SMTP STARTTLS for sales@ability-automation.com, toggle automated notification channels, send live test emails, inspect delivery logs, and retry any failed email." },
      { title: "Recycle Bin & Safe Recovery", desc: "Accidental deletions move records to Recycle Bin (Admin only) where they can be restored with full relational integrity." },
      { title: "Audit History & Login History", desc: "Management and IT Admin can review every create, edit, approval, email, and login event in Governance -> Audit History and Login History." },
    ]);

    drawSubHeading("Department & Responsibility Quick Matrix");
    drawTable(
      ["Dept Code", "Department", "Core ERP Responsibilities"],
      [
        ["SAL", "Sales & Marketing", "Leads, Enquiries, Quotations, Sales Targets, Sales Orders, Proforma"],
        ["ENG", "Engineering & Drawings", "Drawings Upload/Viewer, BOQ/BOM Linking, Client Approval, Work Order Release"],
        ["PUR", "Purchase", "Vendor Onboarding, BOM -> RFQ, Vendor Quotes, Purchase Orders, PO-SO Linkage"],
        ["STR", "Stores & Inventory", "GRN Receiving, Serial Numbers, Bins, Project Reservations, Material Issue Slips"],
        ["PRD", "Production", "Production Job Cards, Drawing Access/Download, Panel Assembly & Progress"],
        ["QAC", "Quality / QA-FAT", "FAT Checklists, Test Reports, Quality Sign-Off prior to Dispatch"],
        ["DSP", "Dispatch & Logistics", "Packing Lists, Dispatch Notes, Delivery Challans, Site Returns"],
        ["ACC", "Accounts & Finance", "Tax Invoices, Receipts, AR/AP Aging, Vendor Payments, Expenses, Tally Export"],
        ["SRV", "Service & Commissioning", "Service Tickets, Field Service & OTP Closure, AMC Visits, Warranty, Commissioning"],
        ["HRD", "Human Resources", "Employees, Attendance, Leaves, Payroll, Assets, Appraisals"],
        ["MGT / ITA", "Management & IT Admin", "Approvals, MIS Dashboards, Users/RBAC, Microsoft 365 Email, Backups, Audit"],
      ],
      [62, 130, 311]
    );

    drawSubHeading("Common Document Status Legend");
    drawTable(
      ["Status", "Meaning & Next Expected Action"],
      [
        ["DRAFT", "Created and editable by initiator. Click Submit when ready for review."],
        ["SUBMITTED", "Waiting for manager / department head / MD approval."],
        ["APPROVED", "Approved internally. Automatically triggers next department workflow (e.g., SO -> Drawings)."],
        ["CLIENT APPROVED", "Customer approved drawing; auto-moves from Drawings to Production & Store."],
        ["RELEASED", "Work Order released per panel/line item to Production, Store, and Purchase."],
        ["SENT", "Issued or emailed to Customer / Vendor (logged in Email Delivery Logs)."],
        ["IN PROGRESS / PARTIAL", "Actively being executed, manufactured, received, or partially dispatched."],
        ["CLOSED / COMPLETED", "All deliverables, inspections, or billing steps completed."],
        ["REJECTED / CANCELLED", "Returned with remarks (re-edit & resubmit) or cancelled (stock reservations released)."],
      ],
      [118, 385]
    );

    drawCallout(
      "NEED HELP OR ACCESS?",
      `Contact your Department Head or IT Administrator (${officialEmail}) if you need additional module permissions, password reset, MFA reset, or assistance with Microsoft 365 email notifications.`,
      "amber"
    );

    // =========================================================================
    // RUNNING HEADERS & FOOTERS ON ALL CONTENT PAGES (PAGE 2+)
    // =========================================================================
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    for (let i = 1; i < totalPages; i++) {
      doc.switchToPage(i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;

      // Header bar
      doc.save();
      doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORS.primaryDark).text("ABILITY ERP — EMPLOYEE USER MANUAL", LEFT, 24, { width: 280, lineBreak: false });
      doc.font("Helvetica").fontSize(8).fillColor(COLORS.muted).text(companyName, LEFT + 240, 24, { width: CONTENT_W - 240, align: "right", lineBreak: false });
      doc.moveTo(LEFT, 38).lineTo(LEFT + CONTENT_W, 38).strokeColor("#e2e8f0").lineWidth(0.8).stroke();

      // Footer bar
      const footerY = doc.page.height - 34;
      doc.moveTo(LEFT, footerY - 6).lineTo(LEFT + CONTENT_W, footerY - 6).strokeColor("#e2e8f0").lineWidth(0.8).stroke();
      doc.font("Helvetica").fontSize(7.8).fillColor(COLORS.muted).text(`https://${domain}  ·  ${officialEmail}  ·  Updated ${generatedDate}`, LEFT, footerY, { width: 340, lineBreak: false });
      doc.font("Helvetica-Bold").fontSize(7.8).fillColor(COLORS.slate).text(`Page ${i + 1} of ${totalPages}`, LEFT + 340, footerY, { width: CONTENT_W - 340, align: "right", lineBreak: false });
      doc.restore();
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}

module.exports = {
  generateEmployeeUserManualPdf,
};
