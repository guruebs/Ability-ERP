"use strict";

const fs = require("fs");
const { ZipArchive } = require("archiver");
const express = require("express");

const { db, scheduleSave, readStoredFile } = require("../store");

const router = express.Router();

function resolveActiveOrderByToken(tokenStr) {
  const tok = String(tokenStr || "").trim();
  if (!tok) return null;
  const qr = (db.qrTokens || []).find(
    (t) => t.token === tok && t.is_active !== false && String(t.entity_type || "").toUpperCase() === "ORDER"
  );
  if (!qr) return null;
  const order = (db.orders || []).find((o) => Number(o.id) === Number(qr.entity_id) && !o.deleted_at);
  if (!order) return null;
  return { qr, order };
}

function latestDocumentFile(doc) {
  const versions = (db.documentVersions || [])
    .filter((v) => v.document_id === doc.id)
    .sort((a, b) => Number(b.revision || 0) - Number(a.revision || 0));
  const latest = versions[0] || null;
  const relPath = (latest && latest.rel_path) || doc.rel_path || null;
  const filename = (latest && latest.original_filename) || doc.filename || `${doc.doc_no || doc.id}.bin`;
  const mimeType = (latest && latest.mime_type) || doc.mime_type || "application/octet-stream";
  const fileSize = Number((latest && latest.file_size) ?? doc.file_size ?? 0);
  const absPath = readStoredFile(relPath);
  return { latest, relPath, filename, mimeType, fileSize, absPath };
}

function safeDownloadFilename(name, fallback = "document") {
  const cleaned = String(name || fallback).replace(/[\r\n"]/g, "_").trim();
  return cleaned || fallback;
}

function safeZipSegment(name, fallback = "file") {
  return String(name || fallback).replace(/[\\/:*?"<>|\r\n]+/g, "_").trim() || fallback;
}

function collectOrderFiles(order, token) {
  const orderDocs = (db.documents || []).filter((d) => Number(d.order_id) === Number(order.id) && d.status !== "ARCHIVED");
  const documents = orderDocs.map((d) => {
    const cat = (db.categories || []).find((c) => c.code === d.category_code);
    const file = latestDocumentFile(d);
    return {
      id: d.id,
      kind: "DOCUMENT",
      doc_no: d.doc_no,
      title: d.title || file.filename,
      description: d.description || "",
      category_code: d.category_code || "GENERAL",
      category_name: cat ? cat.name : d.category_code || "Document",
      filename: file.filename,
      mime_type: file.mimeType,
      file_size: file.fileSize,
      revision: Number(d.current_revision || 0),
      revision_label: `R${d.current_revision || 0}`,
      status: d.status,
      updated_at: d.updated_at || d.created_at,
      has_file: Boolean(file.absPath),
      download_url: `/api/public/panel-docs/${encodeURIComponent(token)}/documents/${d.id}/download`,
    };
  });

  const orderDrawings = (db.drawings || []).filter(
    (d) => Number(d.order_id) === Number(order.id) && !d.deleted_at && Boolean(d.rel_path)
  );
  const drawings = orderDrawings.map((d) => {
    const absPath = readStoredFile(d.rel_path);
    return {
      id: d.id,
      kind: "DRAWING",
      doc_no: d.drawing_no,
      title: d.title || d.filename || d.drawing_no,
      description: d.description || "",
      category_code: d.drawing_type || "DRAWING",
      category_name: `${d.drawing_type || "Engineering"} Drawing`,
      filename: d.filename || `${safeZipSegment(d.drawing_no)}.pdf`,
      mime_type: d.mime_type || "application/pdf",
      file_size: Number(d.file_size || 0),
      revision: Number(d.revision || 0),
      revision_label: `R${d.revision || 0}`,
      status: d.status,
      updated_at: d.updated_at,
      has_file: Boolean(absPath),
      download_url: `/api/public/panel-docs/${encodeURIComponent(token)}/drawings/${d.id}/download`,
    };
  });

  return { documents, drawings };
}

// Public customer landing data for a Sales Order panel QR code (no auth required)
router.get("/panel-docs/:token", (req, res) => {
  const resolved = resolveActiveOrderByToken(req.params.token);
  if (!resolved) {
    return res.status(404).json({ detail: "Panel QR code not found or has been revoked." });
  }
  const { qr, order } = resolved;

  if (req.query.track !== "0") {
    qr.scan_count = Number(qr.scan_count || 0) + 1;
    qr.last_scanned_at = new Date().toISOString();
    scheduleSave();
  }

  const cust = (db.customers || []).find((c) => Number(c.id) === Number(order.customer_id)) || null;
  const { documents, drawings } = collectOrderFiles(order, qr.token);
  const downloadableCount = documents.filter((d) => d.has_file).length + drawings.filter((d) => d.has_file).length;

  res.json({
    company: {
      name: db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.",
      short_name: db.settings.company_short || "AASPL",
      city: db.settings.city || "",
      state: db.settings.state || "",
      phone: db.settings.phone || "",
      email: db.settings.email || "",
    },
    token: {
      token: qr.token,
      scan_count: qr.scan_count || 0,
      last_scanned_at: qr.last_scanned_at || null,
      created_at: qr.created_at,
    },
    order: {
      id: order.id,
      order_no: order.order_no,
      order_date: order.order_date,
      project_code: order.project_code,
      project_name: order.project_name,
      project_location: order.project_location || "",
      customer_name: cust ? cust.name : "",
      customer_po_no: order.customer_po_no || "",
      status: order.status,
      panel_items: (order.items || []).map((it) => ({
        line_no: it.line_no,
        description: it.description,
        panel_type: it.panel_type,
        quantity: it.quantity,
        unit: it.unit,
      })),
    },
    documents,
    drawings,
    total_files: documents.length + drawings.length,
    downloadable_files: downloadableCount,
  });
});

// Public download for an individual uploaded SO document
router.get("/panel-docs/:token/documents/:docId/download", (req, res) => {
  const resolved = resolveActiveOrderByToken(req.params.token);
  if (!resolved) {
    return res.status(404).json({ detail: "Panel QR code not found or has been revoked." });
  }
  const { order } = resolved;
  const doc = (db.documents || []).find(
    (d) => Number(d.id) === Number(req.params.docId) && Number(d.order_id) === Number(order.id) && d.status !== "ARCHIVED"
  );
  if (!doc) {
    return res.status(404).json({ detail: "Document not found for this Sales Order." });
  }
  const file = latestDocumentFile(doc);
  if (!file.absPath) {
    return res.status(404).json({ detail: "Uploaded file binary not found on server." });
  }
  const disp = req.query.inline === "1" ? "inline" : "attachment";
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Disposition", `${disp}; filename="${safeDownloadFilename(file.filename, doc.doc_no)}"`);
  return fs.createReadStream(file.absPath).pipe(res);
});

// Public download for an individual uploaded SO drawing
router.get("/panel-docs/:token/drawings/:drawingId/download", (req, res) => {
  const resolved = resolveActiveOrderByToken(req.params.token);
  if (!resolved) {
    return res.status(404).json({ detail: "Panel QR code not found or has been revoked." });
  }
  const { order } = resolved;
  const dwg = (db.drawings || []).find(
    (d) => Number(d.id) === Number(req.params.drawingId) && Number(d.order_id) === Number(order.id) && !d.deleted_at
  );
  if (!dwg) {
    return res.status(404).json({ detail: "Drawing not found for this Sales Order." });
  }
  const absPath = readStoredFile(dwg.rel_path);
  if (!absPath) {
    return res.status(404).json({ detail: "Uploaded drawing file not found on server." });
  }
  const disp = req.query.inline === "1" ? "inline" : "attachment";
  res.setHeader("Content-Type", dwg.mime_type || "application/pdf");
  res.setHeader("Content-Disposition", `${disp}; filename="${safeDownloadFilename(dwg.filename, `${dwg.drawing_no}.pdf`)}"`);
  return fs.createReadStream(absPath).pipe(res);
});

// Public ZIP download containing all uploaded documents and drawings for the Sales Order
router.get("/panel-docs/:token/download-all.zip", (req, res) => {
  const resolved = resolveActiveOrderByToken(req.params.token);
  if (!resolved) {
    return res.status(404).json({ detail: "Panel QR code not found or has been revoked." });
  }
  const { order } = resolved;
  const { documents, drawings } = collectOrderFiles(order, resolved.qr.token);
  const allEntries = [];
  const usedNames = new Set();

  const uniqueName = (preferred) => {
    let candidate = preferred;
    let n = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const dotIdx = preferred.lastIndexOf(".");
      if (dotIdx > 0) {
        candidate = `${preferred.slice(0, dotIdx)}_${n}${preferred.slice(dotIdx)}`;
      } else {
        candidate = `${preferred}_${n}`;
      }
      n += 1;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  };

  for (const d of documents) {
    const rawDoc = (db.documents || []).find((x) => x.id === d.id);
    if (!rawDoc) continue;
    const file = latestDocumentFile(rawDoc);
    if (!file.absPath) continue;
    const folder = safeZipSegment(d.category_name || d.category_code, "Documents");
    const entryName = uniqueName(`Documents/${folder}/${safeZipSegment(d.doc_no)}_${safeZipSegment(file.filename)}`);
    allEntries.push({ absPath: file.absPath, name: entryName });
  }

  for (const dwg of drawings) {
    const rawDwg = (db.drawings || []).find((x) => x.id === dwg.id);
    if (!rawDwg) continue;
    const absPath = readStoredFile(rawDwg.rel_path);
    if (!absPath) continue;
    const entryName = uniqueName(`Drawings/${safeZipSegment(dwg.doc_no)}_${safeZipSegment(dwg.filename)}`);
    allEntries.push({ absPath, name: entryName });
  }

  if (allEntries.length === 0) {
    return res.status(404).json({ detail: "No uploaded documents are available to download for this Sales Order yet." });
  }

  const zipBase = safeZipSegment(order.order_no, `SO_${order.id}`);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${zipBase}_Panel_Documents.zip"`);
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on("error", (err) => {
    console.error("Panel docs ZIP stream error:", err.message);
    if (!res.headersSent) res.status(500).json({ detail: "Failed to build ZIP archive" });
  });
  archive.pipe(res);
  for (const item of allEntries) {
    archive.file(item.absPath, { name: item.name });
  }
  archive.finalize();
});

module.exports = router;
