"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { formatSequenceNumber } = require("./seqFormat");

test("formats default prefix with appended zero-padded sequence", () => {
  const out = formatSequenceNumber(
    { doc_type: "SALES_ORDER", prefix: "{COMP}/{FY_SHORT}/SO/", code_segment: "SO", padding: 5 },
    "2026-27",
    1,
    "AASPL",
    new Date("2026-05-10T00:00:00Z")
  );
  assert.equal(out, "AASPL/26-27/SO/00001");
});

test("supports inline {SEQ}, {YYYY}, {MM}, {CODE}, and {FY_COMPACT} tokens", () => {
  const out = formatSequenceNumber(
    { doc_type: "INVOICE", prefix: "MYCO-{CODE}/{YYYY}/{MM}/{SEQ}", code_segment: "INV", pad_width: 4 },
    "2026-27",
    42,
    "MYCO",
    new Date("2026-11-15T00:00:00Z")
  );
  assert.equal(out, "MYCO-INV/2026/11/0042");
});

test("supports custom company prefix and {FY} token", () => {
  const out = formatSequenceNumber(
    { doc_type: "QUOTATION", prefix: "{COMP}-{FY}-QT-", code_segment: "QTN", pad_width: 3 },
    "2026-27",
    7,
    "ACME",
    new Date("2026-04-01T00:00:00Z")
  );
  assert.equal(out, "ACME-2026-27-QT-007");
});

test("renders {FY_COMPACT} as 4-digit compact FY like 2627", () => {
  const out = formatSequenceNumber(
    { doc_type: "QUOTATION", prefix: "QTN-{FY_COMPACT}-", code_segment: "QTN", padding: 3 },
    "2026-27",
    1,
    "AASPL",
    new Date("2026-04-01T00:00:00Z")
  );
  assert.equal(out, "QTN-2627-001");
});
