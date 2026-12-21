#!/usr/bin/env node
/*
 * Ability ERP v1.0.0 — production web server for Windows Server 2022 (Node.js 20 LTS).
 *
 *  - Serves the optimised React build (frontend/build) on FRONTEND_PORT (default 3000)
 *  - Proxies every /api/* request to the FastAPI backend (default http://127.0.0.1:8000),
 *    so employees open ONE address (http://<server-name>:3000) and the backend itself can
 *    stay bound to 127.0.0.1 — never exposed on the network directly.
 *  - Single-page-app fallback, gzip, long-cache for hashed assets, security headers.
 *  - Uses ONLY Node.js built-in modules: nothing extra to install, patch or audit.
 *
 * Health:   GET /__erp_frontend_health   -> {"status":"ok","version":"1.0.0",...}
 * Usage:    node deploy\windows\frontend_server.js --build frontend\build --port 3000 --backend http://127.0.0.1:8000
 *           (START_ABILITY_ERP.bat runs this for you.)
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { URL } = require("url");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const ROOT = path.resolve(__dirname, "..", "..");
const BUILD_DIR = path.resolve(arg("build", process.env.ERP_BUILD_DIR || path.join(ROOT, "frontend", "build")));
const PORT = parseInt(arg("port", process.env.FRONTEND_PORT || "3000"), 10);
const HOST = arg("host", process.env.FRONTEND_HOST || "0.0.0.0");
const BACKEND = new URL(arg("backend", process.env.ERP_BACKEND_URL || "http://127.0.0.1:8000"));
let VERSION = "unknown";
try { VERSION = require(path.join(ROOT, "frontend", "package.json")).version; } catch (e) { /* optional */ }

const INDEX = path.join(BUILD_DIR, "index.html");
if (!fs.existsSync(INDEX)) {
  console.error(`[erp-web] ERROR: ${INDEX} not found. Run INSTALL_ABILITY_ERP.bat (it builds the screens) first.`);
  process.exit(2);
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};
const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".map", ".svg", ".txt", ".webmanifest"]);
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function log(...a) { console.log(new Date().toISOString(), "[erp-web]", ...a); }

function sendFile(req, res, filePath, status = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const headers = { ...SECURITY_HEADERS, "Content-Type": MIME[ext] || "application/octet-stream" };
  // CRA puts content-hashed files under /static -> safe to cache for a year. index.html must
  // never be cached, so employees get the new version right after an upgrade.
  const rel = path.relative(BUILD_DIR, filePath).split(path.sep).join("/");
  headers["Cache-Control"] = rel.startsWith("static/") ? "public, max-age=31536000, immutable" : "no-cache";
  const gzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  if (gzip) { headers["Content-Encoding"] = "gzip"; headers["Vary"] = "Accept-Encoding"; }
  res.writeHead(status, headers);
  if (req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => res.destroy());
  (gzip ? stream.pipe(zlib.createGzip({ level: 6 })) : stream).pipe(res);
}

function serveStatic(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://x").pathname); }
  catch (e) { res.writeHead(400, SECURITY_HEADERS); return res.end("Bad request"); }
  const filePath = path.normalize(path.join(BUILD_DIR, pathname));
  if (filePath !== BUILD_DIR && !filePath.startsWith(BUILD_DIR + path.sep)) { res.writeHead(403, SECURITY_HEADERS); return res.end("Forbidden"); }
  fs.stat(filePath, (err, st) => {
    if (!err && st.isFile()) return sendFile(req, res, filePath);
    // A missing *file* (has an extension) is a real 404; everything else is an app route.
    if (path.extname(pathname)) { res.writeHead(404, SECURITY_HEADERS); return res.end("Not found"); }
    return sendFile(req, res, INDEX);
  });
}

function proxyApi(req, res) {
  const headers = { ...req.headers };
  const clientIp = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  headers["x-forwarded-for"] = headers["x-forwarded-for"] ? `${headers["x-forwarded-for"]}, ${clientIp}` : clientIp;
  headers["x-forwarded-proto"] = headers["x-forwarded-proto"] || "http";
  headers["x-forwarded-host"] = headers["x-forwarded-host"] || headers.host || "";
  headers.host = BACKEND.host;
  const upstream = http.request({
    protocol: BACKEND.protocol, hostname: BACKEND.hostname, port: BACKEND.port || 80,
    method: req.method, path: req.url, headers,
  }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", (e) => {
    log(`backend unreachable for ${req.method} ${req.url}: ${e.code || e.message}`);
    if (!res.headersSent) {
      res.writeHead(502, { ...SECURITY_HEADERS, "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "The ERP backend service is not responding. Please try again in a minute or contact IT." }));
    } else { res.destroy(); }
  });
  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  if (req.url === "/__erp_frontend_health") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ status: "ok", version: VERSION, backend: BACKEND.origin, pid: process.pid }));
  }
  if (req.url === "/api" || req.url.startsWith("/api/") || req.url.startsWith("/api?")) return proxyApi(req, res);
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD" }); return res.end("Method not allowed");
  }
  return serveStatic(req, res);
});
// Large uploads / long PDF exports must not be cut off by Node's default 5-minute request timeout.
server.requestTimeout = 0;
server.headersTimeout = 65000;
server.keepAliveTimeout = 61000;

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") log(`ERROR: port ${PORT} is already in use by another program.`);
  else log(`ERROR: ${e.message}`);
  process.exit(1);
});
server.listen(PORT, HOST, () => log(`Ability ERP v${VERSION} web server on http://${HOST}:${PORT}  ->  API ${BACKEND.origin}  (build: ${BUILD_DIR})`));

// Graceful stop for Windows (no POSIX signals there): STOP_ABILITY_ERP.bat creates this file.
const STOP_FILE = arg("stop-file", path.join(ROOT, "run", "frontend.stop"));
const PID_FILE = arg("pid-file", path.join(ROOT, "run", "frontend.pid"));
try { fs.mkdirSync(path.dirname(PID_FILE), { recursive: true }); fs.writeFileSync(PID_FILE, String(process.pid)); } catch (e) { /* optional */ }
try { fs.unlinkSync(STOP_FILE); } catch (e) { /* not present */ }
setInterval(() => { if (fs.existsSync(STOP_FILE)) shutdown("stop file"); }, 1000).unref();
let stopping = false;

function shutdown(sig) {
  if (stopping) return; stopping = true;
  for (const f of [PID_FILE, STOP_FILE]) { try { fs.unlinkSync(f); } catch (e) { /* gone */ } } log(`${sig} received, shutting down`); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
