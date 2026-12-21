"use strict";

const crypto = require("crypto");
const QRCode = require("qrcode");

function sanitizeOrigin(candidate) {
  const raw = String(candidate || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function getDefaultServerOrigin() {
  const port = parseInt(process.env.APP_PORT || process.env.FRONTEND_PORT || process.env.DEFAULT_APP_PORT || "3000", 10) || 3000;
  const addr = String(process.env.ERP_SERVER_ADDRESS || "").trim();
  if (addr && !/^https?:\/\//i.test(addr)) {
    const candidate = sanitizeOrigin(`http://${addr}:${port}`);
    if (candidate) return candidate;
  } else if (addr) {
    const candidate = sanitizeOrigin(addr);
    if (candidate) return candidate;
  }
  return `http://localhost:${port}`;
}

function resolveRequestOrigin(req) {
  const fallback = getDefaultServerOrigin();
  if (!req) return fallback;
  const fromQuery = sanitizeOrigin(req.query && req.query.origin);
  if (fromQuery) return fromQuery;

  const fwdProto = String((req.headers && req.headers["x-forwarded-proto"]) || "")
    .split(",")[0]
    .trim();
  const fwdHost = String((req.headers && req.headers["x-forwarded-host"]) || "")
    .split(",")[0]
    .trim();
  if (fwdHost) {
    const proto = fwdProto === "https" || fwdProto === "http" ? fwdProto : req.protocol || "https";
    const fromFwd = sanitizeOrigin(`${proto}://${fwdHost}`);
    if (fromFwd) return fromFwd;
  }

  const host = typeof req.get === "function" ? req.get("host") : req.headers && req.headers.host;
  if (host) {
    const proto = req.protocol === "https" ? "https" : "http";
    const fromHost = sanitizeOrigin(`${proto}://${host}`);
    if (fromHost) return fromHost;
  }

  return fallback;
}

function buildQrTargetUrl(tokenRow, origin) {
  const cleanOrigin = sanitizeOrigin(origin) || getDefaultServerOrigin();
  if (!tokenRow || !tokenRow.token) return cleanOrigin;
  const et = String(tokenRow.entity_type || "ORDER").toUpperCase();
  if (et === "ORDER") {
    return `${cleanOrigin}/panel-docs/${encodeURIComponent(tokenRow.token)}`;
  }
  return `${cleanOrigin}/qr/${encodeURIComponent(tokenRow.token)}`;
}

async function renderQrPngBuffer(text) {
  return QRCode.toBuffer(String(text || getDefaultServerOrigin()), {
    type: "png",
    width: 360,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: "#0F172A",
      light: "#FFFFFF",
    },
  });
}

function ensureOrderQrTokenInState(order, stateDb, nextIdFn, scheduleSaveFn) {
  if (!order || order.deleted_at || !stateDb) return null;
  stateDb.qrTokens = stateDb.qrTokens || [];
  const existing = stateDb.qrTokens.find(
    (t) =>
      t.is_active !== false &&
      String(t.entity_type || "").toUpperCase() === "ORDER" &&
      Number(t.entity_id) === Number(order.id)
  );
  if (existing) {
    const expectedLabel = `${order.order_no}${order.project_name ? ` — ${order.project_name}` : ""}`;
    if (existing.order_no !== order.order_no || existing.label !== expectedLabel) {
      existing.order_no = order.order_no;
      existing.label = expectedLabel;
      if (typeof scheduleSaveFn === "function") scheduleSaveFn();
    }
    return existing;
  }

  const row = {
    id: typeof nextIdFn === "function" ? nextIdFn() : Date.now(),
    token: crypto.randomBytes(8).toString("hex"),
    entity_type: "ORDER",
    entity_id: Number(order.id),
    order_no: order.order_no,
    label: `${order.order_no}${order.project_name ? ` — ${order.project_name}` : ""}`,
    scan_count: 0,
    last_scanned_at: null,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  stateDb.qrTokens.unshift(row);
  if (typeof scheduleSaveFn === "function") scheduleSaveFn();
  return row;
}

module.exports = {
  sanitizeOrigin,
  resolveRequestOrigin,
  buildQrTargetUrl,
  renderQrPngBuffer,
  ensureOrderQrTokenInState,
};
