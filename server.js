"use strict";

require("./server/configEnv");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const express = require("express");
const { ensureDirs, initDatabase, flushDatabase, getDbHealth, db, STORAGE_ROOT } = require("./server/store");
const authRouter = require("./server/routes/auth");
const coreRouter = require("./server/routes/core");
const crmRouter = require("./server/routes/crm");
const procurementRouter = require("./server/routes/procurement");
const operationsRouter = require("./server/routes/operations");
const financeHrRouter = require("./server/routes/finance_hr");
const publicQrRouter = require("./server/routes/publicQr");
const vendorPublicRouter = require("./server/routes/vendorPublic");
const vendorPortalRouter = require("./server/routes/vendorPortal");
const vendorAdminRouter = require("./server/routes/vendorAdmin");
const workflowRouter = require("./server/routes/workflow");
const manufacturingRouter = require("./server/routes/manufacturing");
const tasksRouter = require("./server/routes/tasks");
const serviceAmcRouter = require("./server/routes/serviceAmc");
const segmentsTargetsRouter = require("./server/routes/segmentsTargets");
const emailRouter = require("./server/routes/email");
const aiRouter = require("./server/routes/ai");
const { startEmailRetryWorker } = require("./server/mailEngine");

const pkg = require("./package.json");
const PORT = parseInt(process.env.APP_PORT || process.env.FRONTEND_PORT || process.env.DEFAULT_APP_PORT || "3000", 10);
const HOST = process.env.HOST || "0.0.0.0";
const BUILD_DIR = path.join(__dirname, "frontend", "build");
const APP_VERSION = pkg.version || "1.0.0";

function getBuildMeta() {
  try {
    const raw = fs.readFileSync(path.join(BUILD_DIR, "build-meta.json"), "utf8");
    return JSON.parse(raw);
  } catch {
    return { version: APP_VERSION, build_date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) };
  }
}

ensureDirs();

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", "loopback");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

// Health check (public)
app.get("/api/health", async (_req, res) => {
  const dbHealth = await getDbHealth();
  const buildMeta = getBuildMeta();
  const status = dbHealth.connected ? 200 : 503;
  res.status(status).json({
    ok: Boolean(dbHealth.connected),
    app: db.settings.company_name || "Ability ERP",
    version: buildMeta.version || APP_VERSION,
    release_date: buildMeta.build_date,
    storage_root: STORAGE_ROOT,
    database: dbHealth,
    frontend_ready: fs.existsSync(path.join(BUILD_DIR, "index.html")),
    uptime_seconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Public QR resolution endpoint (returns non-sensitive metadata for active tokens)
app.get("/api/qr/resolve/:token", (req, res) => {
  const token = String(req.params.token || "").trim();
  const qr = db.qrTokens.find((t) => t.token === token && t.is_active);
  if (!qr) return res.status(404).json({ detail: "QR code not found or revoked" });
  let summary = null;
  if (qr.entity_type === "ORDER") {
    const o = db.orders.find((x) => x.id === qr.entity_id && !x.deleted_at);
    if (o) summary = { order_no: o.order_no, project_name: o.project_name, status: o.status, delivery_date: o.delivery_date };
  } else if (qr.entity_type === "ASSET") {
    const a = db.assets.find((x) => x.id === qr.entity_id && !x.deleted_at);
    if (a) summary = { asset_tag: a.asset_tag, name: a.name, status: a.status };
  } else if (qr.entity_type === "SERIAL") {
    const s = db.serials.find((x) => x.id === qr.entity_id);
    if (s) summary = { serial_no: s.serial_no, status: s.status };
  }
  res.json({ ...qr, summary });
});

// Public customer panel-docs QR routes (no auth required)
app.use("/api/public", publicQrRouter);

// Vendor Module routes (public registration, vendor portal auth, internal ERP workflow)
app.use("/api/vendor-public", vendorPublicRouter);
app.use("/api/vendor-portal", vendorPortalRouter);
app.use("/api/vendor-admin", vendorAdminRouter);

// Mount modular domain routers
app.use("/api", authRouter);
app.use("/api", coreRouter);
app.use("/api", crmRouter);
app.use("/api", serviceAmcRouter);
app.use("/api", procurementRouter);
app.use("/api", operationsRouter);
app.use("/api", financeHrRouter);
app.use("/api", workflowRouter);
app.use("/api", manufacturingRouter);
app.use("/api", tasksRouter);
app.use("/api", segmentsTargetsRouter);
app.use("/api", emailRouter);
app.use("/api", aiRouter);

// Clear API 404 JSON response instead of silent empty array or 501 stub
app.use("/api", (req, res) => {
  return res.status(404).json({ detail: `API route not found: ${req.method} ${req.originalUrl}` });
});

// Global Express error handler (avoid leaking stack traces)
app.use((err, _req, res, _next) => {
  if (err && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ detail: "Uploaded file exceeds size limit" });
  }
  console.error("Unhandled server error:", err && err.message ? err.message : err);
  res.status(err?.status || 500).json({ detail: err?.message || "Internal server error" });
});

const INDEX_HTML = path.join(BUILD_DIR, "index.html");
let buildProcess = null;
let lastBuildAttemptAt = 0;

function ensureFrontendBuilt() {
  if (fs.existsSync(INDEX_HTML)) return;
  if (buildProcess) return;
  const now = Date.now();
  if (now - lastBuildAttemptAt < 15000) return;
  lastBuildAttemptAt = now;
  const scriptPath = path.join(__dirname, "scripts", "build.js");
  if (!fs.existsSync(scriptPath)) return;
  console.log("frontend/build/index.html missing â€” building frontend automatically...");
  buildProcess = spawn(process.execPath, [scriptPath], {
    cwd: __dirname,
    env: process.env,
    stdio: "inherit",
  });
  buildProcess.on("exit", (code) => {
    console.log(`Background frontend build exited with code ${code}`);
    buildProcess = null;
  });
  buildProcess.on("error", (err) => {
    console.error("Failed to spawn frontend build:", err.message);
    buildProcess = null;
  });
}

const LOADING_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Ability ERP Starting</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;color:#0f172a;"><h2>Ability ERP is preparing the workspaceâ€¦</h2><p>Building the web interface now. This page will refresh automatically in a moment.</p></body></html>';

// Direct download for the Employee User Manual PDF (generic ERP SOP guide, no sensitive data)
app.get(["/download/user-manual", "/ABILITY_ERP_Employee_User_Manual.pdf"], async (req, res, next) => {
  try {
    const manualPath = path.join(__dirname, "ABILITY_ERP_Employee_User_Manual.pdf");
    const disposition = req.query.inline === "1" ? "inline" : "attachment";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${disposition}; filename="ABILITY_ERP_Employee_User_Manual.pdf"`);
    res.setHeader("Cache-Control", "no-cache");
    if (fs.existsSync(manualPath)) {
      return res.sendFile(manualPath);
    }
    const { generateEmployeeUserManualPdf } = require("./server/userManualPdf");
    const buf = await generateEmployeeUserManualPdf();
    return res.send(buf);
  } catch (err) {
    return next(err);
  }
});

// Direct download for the Windows Server 2022 installer ZIP (preview/staging only â€” disabled when ERP_ENVIRONMENT=production)
app.get(["/download/installer-zip", "/ABILITY_ERP_PRODUCTION_INSTALLER.zip"], (_req, res) => {
  if (String(process.env.ERP_ENVIRONMENT || "").toLowerCase() === "production") {
    return res.status(404).json({ detail: "Not found" });
  }
  const zipPath = path.join(__dirname, "ABILITY_ERP_PRODUCTION_INSTALLER.zip");
  if (!fs.existsSync(zipPath)) {
    return res.status(404).json({ detail: "Installer package not found" });
  }
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="ABILITY_ERP_PRODUCTION_INSTALLER.zip"');
  res.setHeader("Cache-Control", "no-store");
  return res.sendFile(zipPath);
});

// Serve built React frontend + SPA fallback (checked dynamically per request)
app.use(express.static(BUILD_DIR, { maxAge: "1d", index: false }));
app.get("*", (_req, res) => {
  if (!fs.existsSync(INDEX_HTML)) {
    ensureFrontendBuilt();
    return res.status(200).type("html").send(LOADING_HTML);
  }
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  return res.sendFile(INDEX_HTML, (err) => {
    if (err && !res.headersSent) {
      ensureFrontendBuilt();
      res.status(200).type("html").send(LOADING_HTML);
    }
  });
});

let httpServer = null;

async function startServer() {
  try {
    const dbInfo = await initDatabase();
    console.log(
      `Database initialized: dialect=${dbInfo.dialect}, database=${dbInfo.database_name}${
        dbInfo.server_version ? `, engine="${dbInfo.server_version}"` : ""
      }`
    );
    httpServer = app.listen(PORT, HOST, () => {
      console.log(`Ability ERP server running at http://${HOST}:${PORT} (storage: ${STORAGE_ROOT})`);
      startEmailRetryWorker();
      ensureFrontendBuilt();
    });
    httpServer.requestTimeout = 0;
    httpServer.headersTimeout = 65000;
    httpServer.keepAliveTimeout = 61000;
  } catch (err) {
    console.error("FATAL: Unable to initialize Ability ERP database:", err.message);
    process.exit(1);
  }
}

let shuttingDown = false;
async function gracefulShutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Shutting down Ability ERP (${sig || "signal"})...`);
  try {
    await flushDatabase();
  } catch (e) {
    console.error("Failed flushing ERP state on shutdown:", e.message);
  }
  if (httpServer) {
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  } else {
    process.exit(0);
  }
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

startServer();


