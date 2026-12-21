"use strict";

const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

function resolveCompanyLogoPath() {
  const candidates = [
    path.join(__dirname, "..", "public", "ability-logo.png"),
    path.join(__dirname, "..", "frontend", "public", "ability-logo.png"),
    path.join(__dirname, "..", "frontend", "build", "ability-logo.png"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch { /* ignore */ }
  }
  return null;
}

function fmtINR(n) {
  const num = Number(n || 0);
  return `INR ${num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function buildPdfBuffer(renderFn) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      renderFn(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function drawHeader(doc, settings, title, docNo, dateStr) {
  doc
    .fontSize(15)
    .font("Helvetica-Bold")
    .fillColor("#0f172a")
    .text(settings.company_name || "Ability Automation Solutions Pvt. Ltd.", 40, 40);
  doc
    .fontSize(8.5)
    .font("Helvetica")
    .fillColor("#475569")
    .text(settings.company_address || "Plot B-42, Sector 63, Noida, UP - 201301", 40, 58)
    .text(`GSTIN: ${settings.company_gstin || "09AABCA1234F1Z5"} | State: ${settings.company_state || "Uttar Pradesh"}`, 40, 70);

  doc
    .fontSize(13)
    .font("Helvetica-Bold")
    .fillColor("#0f766e")
    .text(title, 340, 40, { align: "right", width: 215 });
  doc
    .fontSize(9.5)
    .font("Helvetica-Bold")
    .fillColor("#0f172a")
    .text(docNo || "", 340, 58, { align: "right", width: 215 });
  if (dateStr) {
    doc
      .fontSize(8.5)
      .font("Helvetica")
      .fillColor("#475569")
      .text(`Date: ${String(dateStr).slice(0, 10)}`, 340, 72, { align: "right", width: 215 });
  }
  doc.moveTo(40, 92).lineTo(555, 92).strokeColor("#cbd5e1").lineWidth(1).stroke();
  doc.y = 104;
}

function drawKeyValues(doc, pairs) {
  let y = doc.y;
  for (let i = 0; i < pairs.length; i += 2) {
    const left = pairs[i];
    const right = pairs[i + 1];
    doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#475569").text(`${left[0]}:`, 40, y, { width: 95 });
    doc.font("Helvetica").fillColor("#0f172a").text(String(left[1] ?? "-"), 135, y, { width: 150 });
    if (right) {
      doc.font("Helvetica-Bold").fillColor("#475569").text(`${right[0]}:`, 300, y, { width: 95 });
      doc.font("Helvetica").fillColor("#0f172a").text(String(right[1] ?? "-"), 395, y, { width: 160 });
    }
    y += 16;
  }
  doc.y = y + 8;
}

function drawTable(doc, headers, rows, widths) {
  let y = doc.y;
  const startX = 40;
  doc.rect(startX, y, 515, 20).fill("#f1f5f9");
  let x = startX + 6;
  doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#334155");
  headers.forEach((h, idx) => {
    doc.text(h, x, y + 6, { width: widths[idx] - 8, align: idx >= headers.length - 2 ? "right" : "left" });
    x += widths[idx];
  });
  y += 22;

  doc.font("Helvetica").fontSize(8.5).fillColor("#0f172a");
  for (const row of rows) {
    if (y > 740) {
      doc.addPage();
      y = 45;
    }
    x = startX + 6;
    let maxH = 16;
    row.forEach((cell, idx) => {
      const text = String(cell ?? "");
      const h = doc.heightOfString(text, { width: widths[idx] - 8 });
      if (h + 6 > maxH) maxH = h + 6;
    });
    row.forEach((cell, idx) => {
      doc.text(String(cell ?? ""), x, y + 3, { width: widths[idx] - 8, align: idx >= headers.length - 2 ? "right" : "left" });
      x += widths[idx];
    });
    y += maxH;
    doc.moveTo(startX, y).lineTo(555, y).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
  }
  doc.y = y + 10;
}

async function generateStandardDocPdf(arg1, arg2) {
  let settings = {};
  let opts = {};
  if (arg2) {
    settings = arg1 || {};
    opts = arg2 || {};
  } else {
    const raw = arg1 || {};
    const { db } = require("./store");
    settings = db?.settings || {};
    const partyMeta = raw.partyName ? [[raw.partyLabel || "Party", raw.partyName]] : [];
    const extraMeta = Array.isArray(raw.meta) ? raw.meta.map((m) => [m.label, m.value]) : [];
    const statusMeta = raw.status ? [["Status", raw.status]] : [];
    opts = {
      title: raw.docTitle || raw.title || "DOCUMENT",
      docNo: raw.docNo || "",
      date: raw.docDate || raw.date || "",
      metaPairs: [...partyMeta, ...statusMeta, ...extraMeta],
      columns: Array.isArray(raw.items) && raw.items.length ? ["#", "Description", "Qty", "Rate", "Amount"] : [],
      rows: (raw.items || []).map((it, idx) => [
        it.line_no || idx + 1,
        it.description || "",
        `${it.quantity ?? 1} ${it.unit || "Nos"}`,
        fmtINR(it.unit_price ?? it.rate ?? 0),
        fmtINR(it.amount ?? Number(it.quantity ?? 1) * Number(it.unit_price ?? it.rate ?? 0)),
      ]),
      colWidths: [28, 255, 65, 80, 87],
      totalsPairs: (raw.totals || []).map((t) => [t.label, t.value, !!t.bold]),
      notes: raw.notes || "",
    };
  }
  const { title, docNo, date, metaPairs, columns, rows, colWidths, totalsPairs, notes } = opts;
  return buildPdfBuffer((doc) => {
    drawHeader(doc, settings, title, docNo, date);
    if (metaPairs?.length) drawKeyValues(doc, metaPairs);
    if (columns?.length && rows?.length) {
      drawTable(doc, columns, rows, colWidths);
    }
    if (totalsPairs?.length) {
      let y = doc.y + 4;
      for (const [k, v, bold] of totalsPairs) {
        doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 10 : 9).fillColor("#0f172a");
        doc.text(k, 330, y, { width: 120, align: "right" });
        doc.text(v, 455, y, { width: 100, align: "right" });
        y += 15;
      }
      doc.y = y + 8;
    }
    if (notes) {
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#475569").text("Terms & Notes:", 40, doc.y);
      doc.font("Helvetica").fillColor("#0f172a").text(String(notes), 40, doc.y + 2, { width: 515 });
    }
    doc
      .fontSize(7.5)
      .fillColor("#64748b")
      .text(`Generated by Ability ERP · ${settings.company_name || "Ability Automation Solutions Pvt. Ltd."}`, 40, 790, { align: "center", width: 515 });
  });
}

async function generatePackingListPdf(packingData, settings = {}) {
  const pl = packingData || {};
  return buildPdfBuffer((doc) => {
    const marginX = 35;
    const totalW = 525; // 595.28 - 70
    const pageBottom = 795;

    const strokeRect = (x, y, w, h, lineWidth = 0.75) => {
      doc.save().lineWidth(lineWidth).strokeColor("#0f172a").rect(x, y, w, h).stroke().restore();
    };

    let y = 36;

    // Row 1: Title Box — PACKING LIST #...
    const logoPath = resolveCompanyLogoPath();
    const titleH = logoPath ? 34 : 26;
    strokeRect(marginX, y, totalW, titleH, 1.1);
    if (logoPath) {
      try {
        doc.image(logoPath, marginX + 6, y + 4, { fit: [90, 26] });
      } catch { /* ignore bad image */ }
    }
    doc
      .font("Helvetica-Bold")
      .fontSize(13.5)
      .fillColor("#0f172a")
      .text(`PACKING LIST #${pl.packing_list_no || "1"}`, marginX, y + (logoPath ? 9 : 6), { width: totalW, align: "center" });
    y += titleH;

    // Row 2: 4-Column Party & Invoice Reference Grid
    const pWidths = [145, 140, 140, 100];
    const pad = 4;

    const renderTextBlockHeight = (lines, width) => {
      let h = pad * 2;
      for (const ln of lines) {
        if (!ln || !ln.text) continue;
        doc.font(ln.bold ? "Helvetica-Bold" : "Helvetica").fontSize(ln.size || 7.2);
        h += doc.heightOfString(ln.text, { width: width - pad * 2, lineGap: 1 }) + (ln.gap ?? 2);
      }
      return h;
    };

    const drawTextBlock = (lines, x, startY, width) => {
      let cy = startY + pad;
      for (const ln of lines) {
        if (!ln || !ln.text) continue;
        doc.font(ln.bold ? "Helvetica-Bold" : "Helvetica").fontSize(ln.size || 7.2).fillColor("#0f172a");
        doc.text(ln.text, x + pad, cy, { width: width - pad * 2, lineGap: 1 });
        cy = doc.y + (ln.gap ?? 2);
      }
    };

    const consignorLines = [
      { text: "Consignor Name & Address :", bold: true, gap: 2 },
      { text: pl.consignor?.name || `M/s ${settings.company_name || "Ability Automation Solutions Pvt. Ltd."}`, bold: true, gap: 2 },
      pl.consignor?.address ? { text: `Address : ${pl.consignor.address}`, bold: false, gap: 3 } : null,
      pl.consignor?.gstin ? { text: `GSTIN - ${pl.consignor.gstin}`, bold: true, gap: 1 } : null,
    ];

    const consigneeLines = [
      { text: "Consignee Name & Address :", bold: true, gap: 2 },
      pl.consignee?.name ? { text: pl.consignee.name, bold: true, gap: 2 } : null,
      pl.consignee?.address ? { text: `Address : ${pl.consignee.address}`, bold: false, gap: 2 } : null,
      pl.consignee?.gstin ? { text: `GSTIN - ${pl.consignee.gstin}`, bold: true, gap: 2 } : null,
      pl.consignee?.contact_person ? { text: `Contact Person : ${pl.consignee.contact_person}`, bold: true, gap: 1 } : null,
      pl.consignee?.mobile ? { text: `Mobile No. ${pl.consignee.mobile}`, bold: true, gap: 1 } : null,
    ];

    const buyerLines = [
      { text: "Buyer Name & Address :", bold: true, gap: 2 },
      pl.buyer?.name ? { text: pl.buyer.name, bold: true, gap: 2 } : null,
      pl.buyer?.address ? { text: `Address : ${pl.buyer.address}`, bold: false, gap: 2 } : null,
      pl.buyer?.gstin ? { text: `GSTIN - ${pl.buyer.gstin}`, bold: true, gap: 2 } : null,
      pl.end_customer ? { text: `End Customer: ${pl.end_customer}`, bold: false, size: 6.8, gap: 1 } : null,
      pl.project_name ? { text: `Project: ${pl.project_name}`, bold: false, size: 6.8, gap: 1 } : null,
    ];

    const refLines = [
      { text: `Invoice No. ${pl.invoice_no || "-"}`, bold: true, gap: 3 },
      { text: `Invoice Date - ${pl.invoice_date_display || "-"}`, bold: true, gap: 3 },
      pl.order_no ? { text: `SO No. ${pl.order_no}`, bold: false, size: 6.8, gap: 2 } : null,
      pl.customer_po_no ? { text: `Cust PO: ${pl.customer_po_no}`, bold: false, size: 6.8, gap: 2 } : null,
      pl.dispatch_date_display ? { text: `Dispatch: ${pl.dispatch_date_display}`, bold: false, size: 6.8, gap: 2 } : null,
      pl.dn_no && pl.dn_no !== pl.invoice_no ? { text: `DN No. ${pl.dn_no}`, bold: false, size: 6.8, gap: 1 } : null,
    ];

    const partyBlocks = [consignorLines, consigneeLines, buyerLines, refLines];
    const partyH = Math.max(96, ...partyBlocks.map((blk, idx) => renderTextBlockHeight(blk, pWidths[idx])));

    let px = marginX;
    partyBlocks.forEach((blk, idx) => {
      strokeRect(px, y, pWidths[idx], partyH, 0.75);
      drawTextBlock(blk, px, y, pWidths[idx]);
      px += pWidths[idx];
    });
    y += partyH;

    // Items Table Columns (sum = 525)
    // Cols: Equipment/Material (185), Quantity/Unit (50), Unit Wt (48), Pkg# (35), Blank/Extra (35), Total Weight (62), Packing Remarks (110)
    const cWidths = [185, 50, 48, 35, 35, 62, 110];
    const hasPkgNo = (pl.items || []).some((it) => Boolean(it.package_no));

    const drawTableHeader = (startY) => {
      const r1H = 20;
      const r2H = 14;
      const fullH = r1H + r2H;
      let cx = marginX;

      // Col 0: Equipment / Material (rowspan 2)
      strokeRect(cx, startY, cWidths[0], fullH, 0.75);
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#0f172a").text("Equipment / Material", cx + 3, startY + 13, { width: cWidths[0] - 6, align: "center" });
      cx += cWidths[0];

      // Col 1: Quantity / unit subheader
      strokeRect(cx, startY, cWidths[1], r1H, 0.75);
      doc.text("Quantity", cx + 2, startY + 6, { width: cWidths[1] - 4, align: "center" });
      strokeRect(cx, startY + r1H, cWidths[1], r2H, 0.75);
      doc.text(pl.qty_unit_header || "Nos", cx + 2, startY + r1H + 3, { width: cWidths[1] - 4, align: "center" });
      cx += cWidths[1];

      // Col 2: Unit Wt (Kg) (rowspan 2)
      strokeRect(cx, startY, cWidths[2], fullH, 0.75);
      doc.text("Unit Wt\n(Kg)", cx + 2, startY + 8, { width: cWidths[2] - 4, align: "center" });
      cx += cWidths[2];

      // Col 3: Pkg # (optional label if present, else clean cell matching format)
      strokeRect(cx, startY, cWidths[3], r1H, 0.75);
      if (hasPkgNo) doc.text("Pkg #", cx + 2, startY + 6, { width: cWidths[3] - 4, align: "center" });
      strokeRect(cx, startY + r1H, cWidths[3], r2H, 0.75);
      cx += cWidths[3];

      // Col 4: Spacer / extra column
      strokeRect(cx, startY, cWidths[4], r1H, 0.75);
      strokeRect(cx, startY + r1H, cWidths[4], r2H, 0.75);
      cx += cWidths[4];

      // Col 5: Total Weight / Kg
      strokeRect(cx, startY, cWidths[5], r1H, 0.75);
      doc.text("Total Weight", cx + 2, startY + 6, { width: cWidths[5] - 4, align: "center" });
      strokeRect(cx, startY + r1H, cWidths[5], r2H, 0.75);
      doc.text("Kg", cx + 2, startY + r1H + 3, { width: cWidths[5] - 4, align: "center" });
      cx += cWidths[5];

      // Col 6: Packing Remarks (rowspan 2)
      strokeRect(cx, startY, cWidths[6], fullH, 0.75);
      doc.text("Packing Remarks", cx + 2, startY + 13, { width: cWidths[6] - 4, align: "center" });

      return startY + fullH;
    };

    y = drawTableHeader(y);

    const items = Array.isArray(pl.items) ? pl.items : [];
    const mixedUnits = pl.qty_unit_header === "Unit";

    for (const it of items) {
      const desc = String(it.description || "");
      doc.font("Helvetica-Bold").fontSize(7.3);
      const descH = doc.heightOfString(desc || " ", { width: cWidths[0] - 8, lineGap: 1 });
      const remText = String(it.packing_remarks || "");
      doc.font("Helvetica").fontSize(7);
      const remH = remText ? doc.heightOfString(remText, { width: cWidths[6] - 8, lineGap: 1 }) : 0;
      const rowH = Math.max(24, descH + 10, remH + 10);

      if (y + rowH > pageBottom - 110) {
        doc.addPage();
        y = 36;
        y = drawTableHeader(y);
      }

      let cx = marginX;
      cWidths.forEach((w) => {
        strokeRect(cx, y, w, rowH, 0.75);
        cx += w;
      });

      cx = marginX;
      doc.font("Helvetica-Bold").fontSize(7.3).fillColor("#0f172a");
      doc.text(desc, cx + 4, y + 5, { width: cWidths[0] - 8, lineGap: 1 });
      cx += cWidths[0];

      const qtyStr = mixedUnits && it.unit ? `${it.quantity} ${it.unit}` : String(it.quantity ?? "");
      doc.font("Helvetica-Bold").fontSize(7.5).text(qtyStr, cx + 2, y + Math.max(5, (rowH - 9) / 2), { width: cWidths[1] - 4, align: "center" });
      cx += cWidths[1];

      const unitWtStr = it.unit_wt_kg != null && it.unit_wt_kg !== "" ? Number(it.unit_wt_kg).toFixed(2).replace(/\.00$/, (m) => (Number(it.unit_wt_kg) % 1 === 0 ? ".00" : m)) : "";
      doc.font("Helvetica-Bold").fontSize(7.5).text(unitWtStr, cx + 2, y + Math.max(5, (rowH - 9) / 2), { width: cWidths[2] - 4, align: "center" });
      cx += cWidths[2];

      if (it.package_no) {
        doc.font("Helvetica").fontSize(7).text(String(it.package_no), cx + 2, y + Math.max(5, (rowH - 8) / 2), { width: cWidths[3] - 4, align: "center" });
      }
      cx += cWidths[3];

      cx += cWidths[4];

      const totWtStr = it.total_wt_kg != null && it.total_wt_kg !== "" ? Number(it.total_wt_kg).toFixed(2) : "";
      doc.font("Helvetica-Bold").fontSize(7.5).text(totWtStr, cx + 2, y + Math.max(5, (rowH - 9) / 2), { width: cWidths[5] - 6, align: "right" });
      cx += cWidths[5];

      if (remText) {
        doc.font("Helvetica").fontSize(7).text(remText, cx + 4, y + 5, { width: cWidths[6] - 8, lineGap: 1 });
      }

      y += rowH;
    }

    // Pad with up to 3 blank grid rows if short list (matches reference template aesthetic)
    const blankRows = Math.max(1, 6 - items.length);
    for (let b = 0; b < blankRows; b += 1) {
      const rowH = 14;
      if (y + rowH > pageBottom - 100) break;
      let cx = marginX;
      cWidths.forEach((w) => {
        strokeRect(cx, y, w, rowH, 0.75);
        cx += w;
      });
      y += rowH;
    }

    // Totals Row: TOTAL PACKINGS | <N Unit> | Total weight (Kg.) | <Sum> | (empty)
    if (y + 92 > pageBottom) {
      doc.addPage();
      y = 36;
    }
    const totH = 20;
    let tx = marginX;
    strokeRect(tx, y, cWidths[0], totH, 0.85);
    doc.font("Helvetica-Bold").fontSize(7.8).fillColor("#0f172a").text("TOTAL PACKINGS", tx + 4, y + 6, { width: cWidths[0] - 8, align: "left" });
    tx += cWidths[0];

    strokeRect(tx, y, cWidths[1], totH, 0.85);
    doc.text(`${pl.total_packings ?? 0} ${pl.package_unit || "Nos"}`, tx + 2, y + 6, { width: cWidths[1] - 4, align: "center" });
    tx += cWidths[1];

    const midMergedW = cWidths[2] + cWidths[3] + cWidths[4];
    strokeRect(tx, y, midMergedW, totH, 0.85);
    const wtSummary = pl.gross_weight_kg && pl.gross_weight_kg !== pl.net_weight_kg
      ? `Net: ${Number(pl.net_weight_kg || 0).toFixed(2)} | Gross (Kg.)`
      : "Total weight (Kg.)";
    doc.text(wtSummary, tx + 2, y + 6, { width: midMergedW - 4, align: "center" });
    tx += midMergedW;

    strokeRect(tx, y, cWidths[5], totH, 0.85);
    doc.text(pl.gross_weight_kg ? Number(pl.gross_weight_kg).toFixed(2) : (pl.total_weight_display || "0.00"), tx + 2, y + 6, { width: cWidths[5] - 6, align: "right" });
    tx += cWidths[5];

    strokeRect(tx, y, cWidths[6], totH, 0.85);
    if (pl.product_serials?.length) {
      doc.font("Helvetica").fontSize(6.5).text(`S/N: ${pl.product_serials.slice(0, 3).join(", ")}${pl.product_serials.length > 3 ? "…" : ""}`, tx + 3, y + 6, { width: cWidths[6] - 6 });
    }
    y += totH;

    // Footer Grid: Left (Transporter / LR / Vehicle), Middle (No of Packing are XX), Right (For Company / Authorised Signatory)
    const leftW = cWidths[0] + cWidths[1]; // 235
    const midW = midMergedW; // 118
    const rightW = cWidths[5] + cWidths[6]; // 172
    const subH = 22;
    const footerH = subH * 3; // 66

    // Left 3 stacked rows
    const logisticsRows = [
      `Transporter Name - ${pl.transporter || ""}`,
      `L R No.- ${pl.lr_no || ""}`,
      `Vehicle No. - ${pl.vehicle_no || ""}`,
    ];
    logisticsRows.forEach((label, idx) => {
      const ry = y + idx * subH;
      strokeRect(marginX, ry, leftW, subH, 0.75);
      doc.font("Helvetica-Bold").fontSize(7.2).fillColor("#0f172a").text(label, marginX + 4, ry + 7, { width: leftW - 8 });
    });

    // Middle Box: No of Packing are XX
    strokeRect(marginX + leftW, y, midW, footerH, 0.85);
    doc
      .font("Helvetica-Bold")
      .fontSize(9.5)
      .fillColor("#0f172a")
      .text(`No of Packing are ${pl.total_packings_padded || "00"}`, marginX + leftW + 4, y + 20, { width: midW - 8, align: "center" });
    if (pl.prepared_by_name) {
      doc.font("Helvetica").fontSize(6.5).fillColor("#475569").text(`Prepared: ${pl.prepared_by_name}`, marginX + leftW + 4, y + footerH - 13, { width: midW - 8, align: "center" });
    }

    // Right Box: For Company & Authorised Signatory
    strokeRect(marginX + leftW + midW, y, rightW, footerH, 0.85);
    doc
      .font("Helvetica-Bold")
      .fontSize(7)
      .fillColor("#0f172a")
      .text(`For ${pl.consignor?.raw_name || settings.company_name || "Ability Automation Solutions Pvt. Ltd."}`, marginX + leftW + midW + 4, y + 5, {
        width: rightW - 8,
        align: "right",
      });
    doc
      .font("Helvetica-Bold")
      .fontSize(7.2)
      .fillColor("#0f172a")
      .text(pl.approved_by_name ? `Approved By: ${pl.approved_by_name}` : "Authorised Signatory", marginX + leftW + midW + 4, y + footerH - 13, {
        width: rightW - 8,
        align: "right",
      });
  });
}

async function generateVendorInvoiceAckPdf(inv, vendor, po, settings = {}) {
  const companyName = settings.company_name || "Ability Automation Solutions Pvt. Ltd.";
  return buildPdfBuffer((doc) => {
    drawHeader(
      doc,
      settings,
      "VENDOR INVOICE ACKNOWLEDGEMENT",
      inv.erp_invoice_ref,
      inv.submitted_at || inv.created_at
    );
    drawKeyValues(doc, [
      ["ERP Reference", inv.erp_invoice_ref],
      ["Current Status", String(inv.status || "").replace(/_/g, " ")],
      ["Vendor Code", vendor?.vendor_code || inv.vendor_code || "-"],
      ["Vendor Name", vendor?.name || inv.vendor_name || "-"],
      ["Invoice Number", inv.invoice_number],
      ["Invoice Date", inv.invoice_date],
      ["PO Number", inv.po_number || po?.po_no || "N/A"],
      ["PO Date", inv.po_date || (po?.created_at ? String(po.created_at).slice(0, 10) : "-")],
      ["Project Name", inv.project_name || "-"],
      ["Project Location", inv.project_location || "-"],
      ["Invoice Type", String(inv.invoice_type || "").replace(/_/g, " ")],
      ["Submitted At", inv.submitted_at ? String(inv.submitted_at).replace("T", " ").slice(0, 19) + " UTC" : "-"],
    ]);

    drawTable(
      doc,
      ["Component", "Details", "Amount (INR)"],
      [
        ["Basic Amount", "Taxable invoice value", fmtINR(inv.basic_amount)],
        ["CGST", "Central GST", fmtINR(inv.cgst_amount)],
        ["SGST", "State GST", fmtINR(inv.sgst_amount)],
        ["IGST", "Integrated GST", fmtINR(inv.igst_amount)],
        ["Other Charges", "Freight / Packing / Misc.", fmtINR(inv.other_charges)],
        ["Less: TDS", "Tax Deducted at Source", `- ${fmtINR(inv.tds_amount)}`],
        ["Total Invoice Amount", "Net Claimed Amount", fmtINR(inv.total_amount)],
      ],
      [155, 220, 140]
    );

    if (inv.remarks) {
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#475569").text("Vendor Remarks:", 40, doc.y);
      doc.font("Helvetica").fillColor("#0f172a").text(String(inv.remarks), 40, doc.y + 2, { width: 515 });
      doc.y += 10;
    }

    doc
      .fontSize(8.5)
      .font("Helvetica")
      .fillColor("#334155")
      .text(
        "This is a system-generated acknowledgement confirming receipt of the above vendor invoice in Ability ERP. Payment release remains subject to departmental verification and final authorised approval.",
        40,
        doc.y + 6,
        { width: 515 }
      );

    doc
      .fontSize(7.5)
      .fillColor("#64748b")
      .text(`Generated by Ability ERP · ${companyName}`, 40, 790, { align: "center", width: 515 });
  });
}

async function generateWarrantyCertificatePdf(cert, settings = {}) {
  const companyName = settings.company_name || "Ability Automation Solutions Pvt. Ltd.";
  const logoPath = resolveCompanyLogoPath();
  return buildPdfBuffer((doc) => {
    doc.rect(28, 28, 539, 786).lineWidth(1.5).strokeColor("#0f766e").stroke();
    doc.rect(34, 34, 527, 774).lineWidth(0.5).strokeColor("#cbd5e1").stroke();

    if (logoPath) {
      try {
        doc.image(logoPath, 46, 42, { fit: [105, 34] });
      } catch { /* ignore */ }
    }
    doc
      .font("Helvetica-Bold")
      .fontSize(15)
      .fillColor("#0f172a")
      .text(companyName, logoPath ? 160 : 46, 44, { width: 280 });
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor("#475569")
      .text(settings.company_address || "", logoPath ? 160 : 46, 62, { width: 280 });

    doc
      .font("Helvetica-Bold")
      .fontSize(13)
      .fillColor("#0f766e")
      .text("WARRANTY CERTIFICATE", 360, 44, { align: "right", width: 185 });
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor("#0f172a")
      .text(`${cert.certificate_no}${cert.revision_no > 0 ? ` (Rev ${cert.revision_no})` : ""}`, 360, 62, { align: "right", width: 185 });

    doc.moveTo(46, 88).lineTo(549, 88).strokeColor("#0f766e").lineWidth(1).stroke();
    doc.y = 100;

    drawKeyValues(doc, [
      ["Customer Name", cert.customer_name || "-"],
      ["Customer PO No", cert.customer_po_no || "-"],
      ["Sales Order No", cert.so_no || "-"],
      ["Project Name", cert.project_name || "-"],
      ["Product Name", cert.product_name || "-"],
      ["Product Model", cert.product_model || "-"],
      ["Product Serial No", cert.product_serial_no || "-"],
      ["Work Order No", cert.work_order_no || "-"],
      ["Invoice No", cert.invoice_no || "-"],
      ["Invoice Date", cert.invoice_date || "-"],
      ["Dispatch Ref / Date", `${cert.dn_no || "-"} (${cert.dispatch_date || "-"})`],
      ["Start Policy", cert.start_policy || "DISPATCH"],
      ["Warranty Start Date", cert.warranty_start_date || "-"],
      ["Warranty Period", `${cert.warranty_period_months || 12} Months`],
      ["Warranty Expiry Date", cert.warranty_expiry_date || "-"],
      ["Certificate Status", cert.status || "ACTIVE"],
    ]);

    if (Array.isArray(cert.components) && cert.components.length > 0) {
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#0f766e").text("As-Built Component & Material Traceability:", 46, doc.y);
      doc.y += 6;
      drawTable(
        doc,
        ["Component / Material", "Make / Model", "Serial / Batch No", "Supplier Ref"],
        cert.components.map((c) => [
          c.material_description || c.material_code || "-",
          `${c.manufacturer || ""} ${c.component_model || ""}`.trim() || "-",
          c.material_serial_number || "-",
          c.supplier_ref || "-",
        ]),
        [190, 115, 115, 95]
      );
    }

    doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#334155").text("Warranty Terms & Conditions:", 46, doc.y);
    doc.font("Helvetica").fontSize(8.5).fillColor("#0f172a").text(cert.terms_conditions || "", 46, doc.y + 4, { width: 500 });

    doc.y = Math.max(doc.y + 28, 700);
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#0f172a").text(`For ${companyName}`, 350, doc.y, { align: "right", width: 195 });
    doc.font("Helvetica").fontSize(8).fillColor("#475569").text(cert.authorized_signatory || "Authorized Signatory", 350, doc.y + 26, { align: "right", width: 195 });
    doc
      .fontSize(7.5)
      .fillColor("#64748b")
      .text(`Generated by Ability ERP · Certificate ${cert.certificate_no} · ${String(cert.generated_at || "").slice(0, 10)}`, 46, 785, { align: "center", width: 503 });
  });
}

module.exports = { fmtINR, generateStandardDocPdf, generatePackingListPdf, generateVendorInvoiceAckPdf, generateWarrantyCertificatePdf };
