"use strict";

function formatSequenceNumber(seqRow, fyCode, seqNum, companyPrefix = "AASPL", now = new Date()) {
  const fy = String(fyCode || seqRow?.financial_year || "2026-27");
  const fyShort = fy.includes("-") ? `${fy.slice(2, 4)}-${fy.slice(5, 7)}` : fy;
  const fyCompact = fy.includes("-") ? `${fy.slice(2, 4)}${fy.slice(5, 7)}` : (fy.replace(/[^0-9]/g, "").slice(0, 4) || "2627");
  const yyyy = String(now.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const comp = String(companyPrefix || "AASPL").trim() || "AASPL";
  const code = String(seqRow?.code_segment || seqRow?.doc_type || "DOC").trim();
  const pad = Math.max(1, Math.min(10, Number(seqRow?.pad_width ?? seqRow?.padding ?? 4)));
  const padded = String(Math.max(1, Number(seqNum ?? seqRow?.next_seq ?? 1))).padStart(pad, "0");
  let raw = String(seqRow?.prefix ?? `${code}-${fyCompact}-`);
  raw = raw
    .replace(/\{COMP\}/gi, comp)
    .replace(/\{FY\}/gi, fy)
    .replace(/\{FY_SHORT\}/gi, fyShort)
    .replace(/\{FY_COMPACT\}/gi, fyCompact)
    .replace(/\{CODE\}/gi, code)
    .replace(/\{YYYY\}/gi, yyyy)
    .replace(/\{YY\}/gi, yy)
    .replace(/\{MM\}/gi, mm);
  if (/\{SEQ\}/i.test(raw)) {
    return raw.replace(/\{SEQ\}/gi, padded);
  }
  return `${raw}${padded}`;
}

module.exports = { formatSequenceNumber };
