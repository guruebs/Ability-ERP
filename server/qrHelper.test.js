"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  sanitizeOrigin,
  resolveRequestOrigin,
  buildQrTargetUrl,
  renderQrPngBuffer,
  ensureOrderQrTokenInState,
} = require("./qrHelper");

test("sanitizeOrigin accepts http/https origins and rejects invalid schemes", () => {
  assert.equal(sanitizeOrigin("https://erp.ability.in/orders/1"), "https://erp.ability.in");
  assert.equal(sanitizeOrigin("http://localhost:3000/"), "http://localhost:3000");
  assert.equal(sanitizeOrigin("javascript:alert(1)"), null);
  assert.equal(sanitizeOrigin("not-a-url"), null);
});

test("resolveRequestOrigin prefers query origin then forwarded headers", () => {
  const fromQuery = resolveRequestOrigin({
    query: { origin: "https://panel.example.com/foo" },
    headers: { host: "localhost:3000" },
    protocol: "http",
  });
  assert.equal(fromQuery, "https://panel.example.com");

  const fromFwd = resolveRequestOrigin({
    query: {},
    headers: { "x-forwarded-proto": "https", "x-forwarded-host": "proxy.example.com" },
    protocol: "http",
  });
  assert.equal(fromFwd, "https://proxy.example.com");
});

test("buildQrTargetUrl points ORDER tokens to public customer panel-docs route", () => {
  assert.equal(
    buildQrTargetUrl({ entity_type: "ORDER", token: "abc123" }, "https://erp.example.com"),
    "https://erp.example.com/panel-docs/abc123"
  );
  assert.equal(
    buildQrTargetUrl({ entity_type: "ASSET", token: "xyz789" }, "https://erp.example.com"),
    "https://erp.example.com/qr/xyz789"
  );
});

test("renderQrPngBuffer generates a real PNG buffer", async () => {
  const buf = await renderQrPngBuffer("https://erp.example.com/panel-docs/abc123");
  assert.equal(Buffer.isBuffer(buf), true);
  assert.ok(buf.length > 500, "QR PNG buffer should be non-trivial size");
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test("ensureOrderQrTokenInState creates once and reuses idempotently", () => {
  let seq = 100;
  let saves = 0;
  const state = { qrTokens: [] };
  const order = { id: 7, order_no: "AASPL/26-27/SO/00001", project_name: "415V PCC Panel" };

  const first = ensureOrderQrTokenInState(order, state, () => ++seq, () => { saves += 1; });
  assert.ok(first);
  assert.equal(first.entity_type, "ORDER");
  assert.equal(first.entity_id, 7);
  assert.equal(first.order_no, "AASPL/26-27/SO/00001");
  assert.equal(first.is_active, true);
  assert.equal(state.qrTokens.length, 1);
  assert.equal(saves, 1);

  const second = ensureOrderQrTokenInState(order, state, () => ++seq, () => { saves += 1; });
  assert.equal(second.token, first.token);
  assert.equal(state.qrTokens.length, 1);
  assert.equal(saves, 1);
});
