const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export const SUPPORTED_CURRENCIES = ["INR", "USD"];
export const CURRENCY_SYMBOL = { INR: "\u20B9", USD: "$" };

export const fmtINR = (v) => (v === null || v === undefined ? "\u2014" : inr.format(Number(v)));

export function fmtMoney(v, currency = "INR") {
  if (v === null || v === undefined) return "\u2014";
  const n = Number(v);
  if (currency === "USD") return usd.format(n);
  return inr.format(n);
}

export function fmtINRShort(v) {
  if (v === null || v === undefined) return "\u2014";
  const n = Number(v);
  if (Math.abs(n) >= 1e7) return `\u20B9${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `\u20B9${(n / 1e5).toFixed(2)} L`;
  return inr.format(n);
}

export function fmtMoneyShort(v, currency = "INR") {
  if (v === null || v === undefined) return "\u2014";
  const n = Number(v);
  if (currency === "USD") {
    if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
    return usd.format(n);
  }
  return fmtINRShort(n);
}

export function fmtDate(v) {
  if (!v) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }
  return new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

export function fmtDateTime(v) {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata",
  });
}

export function timeAgo(v) {
  if (!v) return "";
  const s = Math.floor((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(v);
}

export function fmtBytes(b) {
  if (b === null || b === undefined) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let n = Number(b);
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export const titleCase = (s) => (s || "").replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const EVENT_TEXT = {
  CREATE: "created", UPDATE: "updated", VIEW: "viewed", UPLOAD: "uploaded", REVISION: "uploaded a new revision of",
  SUBMIT: "submitted", APPROVE: "approved", REJECT: "rejected", STATUS_CHANGE: "changed status of", DOWNLOAD: "downloaded",
  PREVIEW: "previewed", ARCHIVE_REQUEST: "requested archival of", ARCHIVE: "archived", ARCHIVE_REJECTED: "declined archival of",
  ASSIGNMENT_CHANGE: "changed departments of", BULK_EXPORT: "exported documents of", INTEGRITY_CHECK: "verified integrity of",
  EXPORT: "exported",
};
export const eventText = (e) => EVENT_TEXT[e] || titleCase(e).toLowerCase();

export function parseJSON(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return s; }
}
