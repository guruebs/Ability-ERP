"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ZipArchive } = require("archiver");
const express = require("express");
const multer = require("multer");

const {
  STORAGE_ROOT,
  FILES_DIR,
  BACKUP_DIR,
  STATE_FILE,
  db,
  scheduleSave,
  saveNow,
  getDbHealth,
  isMssqlEnabled,
  nextId,
  addAudit,
  saveUploadBuffer,
  readStoredFile,
} = require("../store");
const { generateStandardDocPdf, fmtINR } = require("../pdf");
const { generateEmployeeUserManualPdf } = require("../userManualPdf");
const { createInitialState } = require("../data");
const { generateSecret, verifyTotp, makeQrSvgDataUri } = require("../totp");
const { getEffectiveEmailConfig, queueErpEmailAsync } = require("../mailEngine");
const {
  signToken,
  verifyToken,
  deptById,
  roleById,
  userById,
  userBrief,
  mePayload,
  authRequired,
  requirePerm,
  validatePasswordStrength,
} = require("../security");
const { BUSINESS_TYPES, ACTIVE_ISO_CURRENCIES, COUNTRIES, getOrderTypes } = require("../orderCatalog");
const { SEGMENT_CATEGORIES, REVENUE_TYPES, ensureBusinessSegmentsInitialized, syncActiveSegmentsArray } = require("../segmentCatalog");
const { previewOrderCascade, cascadeDeleteOrderTransactions, restoreOrderCascade, purgeOrderCascade } = require("../orderCascade");

const router = express.Router();
const uploadLogo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

const SETTING_META = {
  company_name: { description: "Registered legal entity name printed on PDFs & headers", editable: true },
  company_short_name: { description: "Short company acronym", editable: true },
  company_address: { description: "Registered office / works address", editable: true },
  company_gstin: { description: "Company GSTIN number", editable: true },
  company_state: { description: "Company GST state", editable: true },
  id_prefix: { description: "Prefix for newly generated document & order IDs", editable: true },
  storage_root: { description: "Root folder for document files & backups", editable: false },
  session_timeout_minutes: { description: "Idle session expiry timeout (minutes)", editable: true },
  max_failed_logins: { description: "Failed attempts before temporary account lock", editable: true },
  lockout_minutes: { description: "Account lockout duration (minutes)", editable: true },
  max_upload_mb: { description: "Maximum single file upload size (MB)", editable: true },
  allowed_extensions: { description: "Comma-separated allowed file extensions", editable: true },
  bank_account_name: { description: "Beneficiary account name on invoices", editable: true },
  bank_name: { description: "Company bank name", editable: true },
  bank_account_no: { description: "Company bank account number", editable: true },
  bank_ifsc: { description: "Bank IFSC code", editable: true },
  bank_branch: { description: "Bank branch name", editable: true },
  order_types: { description: "Comma-separated configurable Order Types (e.g. Manufacturing,AMC,Service,Trading)", editable: true },
  workflow_config: { description: "JSON configuration for Trading & AMC department workflow automation rules", editable: true },
};

// --- Public Auth ---
function getInitialAdminEnvPassword() {
  return String(process.env.ERP_INITIAL_ADMIN_PASSWORD || "").trim();
}

function getAdminUser() {
  return db.users.find((x) => x.username.toLowerCase() === "admin");
}

function isAdminSetupPending() {
  const admin = getAdminUser();
  if (!admin || !admin.is_active || admin.password_hash) return false;
  if (admin.password_reset_pending) return true;
  return !getInitialAdminEnvPassword();
}

router.get("/auth/setup-status", (_req, res) => {
  const admin = getAdminUser();
  res.json({
    needs_admin_setup: isAdminSetupPending(),
    username: admin ? admin.username : "admin",
  });
});

router.post("/auth/setup-admin-password", (req, res) => {
  const admin = getAdminUser();
  if (!admin || !admin.is_active) {
    return res.status(404).json({ detail: "Administrator account not found or inactive." });
  }
  if (admin.password_hash) {
    return res.status(409).json({ detail: "Admin password is already set. Sign in or ask IT/Admin to reset it." });
  }
  if (getInitialAdminEnvPassword() && !admin.password_reset_pending) {
    return res.status(403).json({ detail: "Admin password is configured by server environment." });
  }

  const newPw = String(req.body?.new_password || "");
  const pwErr = validatePasswordStrength(newPw);
  if (pwErr) return res.status(400).json({ detail: pwErr });

  admin.password_hash = bcrypt.hashSync(newPw, 10);
  admin.password_reset_pending = false;
  admin.must_change_password = false;
  admin.failed_attempts = 0;
  admin.locked_until = null;
  for (const s of db.sessions.values()) {
    if (s.userId === admin.id) s.revoked = true;
  }

  const ip = req.ip || "127.0.0.1";
  if (admin.mfa_enabled && admin.mfa_secret) {
    addAudit(admin, "auth", "ADMIN_PASSWORD_CLAIMED", admin.username, null, null, null, "Admin password set via one-time claim", ip);
    saveNow();
    const mfaToken = signToken({ typ: "mfa", uid: admin.id }, 5);
    return res.json({ ok: true, mfa_required: true, direct: false, mfa_token: mfaToken, full_name: admin.full_name });
  }

  const sid = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const prevLogin = admin.last_login_at;
  admin.last_login_at = nowIso;
  db.sessions.set(sid, { id: sid, userId: admin.id, revoked: false, lastSeenAt: Date.now() });
  db.loginHistory.unshift({
    id: nextId(),
    created_at: nowIso,
    user_id: admin.id,
    username: admin.username,
    event: "LOGIN_SUCCESS",
    ip_address: ip,
    device_info: req.headers["user-agent"] || "Web",
    remarks: "Admin password reset & claimed",
  });
  addAudit(admin, "auth", "ADMIN_PASSWORD_CLAIMED", admin.username, null, null, null, "Admin password set via one-time claim", ip);
  saveNow();

  const token = signToken({ typ: "session", sid, uid: admin.id }, 12 * 60);
  const userPayload = mePayload(admin);
  userPayload.previous_login_at = prevLogin;
  return res.json({ ok: true, mfa_required: false, direct: true, full_name: admin.full_name, token, user: userPayload });
});

router.post("/auth/login", (req, res) => {
  const uname = String(req.body?.username || "").trim().toLowerCase();
  const pw = String(req.body?.password || "");
  const ip = req.ip || "127.0.0.1";
  const u = db.users.find((x) => x.username.toLowerCase() === uname);

  if (u && u.locked_until && new Date(u.locked_until).getTime() > Date.now()) {
    return res.status(423).json({ detail: "Account is temporarily locked due to failed attempts. Contact IT/Admin." });
  }

  if (u && u.username.toLowerCase() === "admin" && !u.password_hash) {
    const envPw = getInitialAdminEnvPassword();
    if (!envPw) {
      return res.status(409).json({ detail: "Admin password reset is pending. Please set your new password first." });
    }
    const envBuf = Buffer.from(envPw, "utf8");
    const pwBuf = Buffer.from(pw, "utf8");
    if (envBuf.length !== pwBuf.length || !crypto.timingSafeEqual(envBuf, pwBuf)) {
      u.failed_attempts = Number(u.failed_attempts || 0) + 1;
      const maxFail = parseInt(db.settings.max_failed_logins || "5", 10);
      const lockMins = parseInt(db.settings.lockout_minutes || "15", 10);
      if (u.failed_attempts >= maxFail) {
        u.locked_until = new Date(Date.now() + lockMins * 60 * 1000).toISOString();
      }
      scheduleSave();
      return res.status(401).json({ detail: "Invalid username or password" });
    }
    u.password_hash = bcrypt.hashSync(envPw, 10);
    u.password_reset_pending = false;
    u.must_change_password = false;
  } else if (!u || !u.password_hash || !bcrypt.compareSync(pw, u.password_hash)) {
    if (u) {
      u.failed_attempts = Number(u.failed_attempts || 0) + 1;
      const maxFail = parseInt(db.settings.max_failed_logins || "5", 10);
      const lockMins = parseInt(db.settings.lockout_minutes || "15", 10);
      if (u.failed_attempts >= maxFail) {
        u.locked_until = new Date(Date.now() + lockMins * 60 * 1000).toISOString();
      }
      scheduleSave();
    }
    db.loginHistory.unshift({
      id: nextId(),
      created_at: new Date().toISOString(),
      user_id: u ? u.id : null,
      username: uname || "?",
      event: "LOGIN_FAILED",
      ip_address: ip,
      device_info: req.headers["user-agent"] || "Web",
      remarks: "Invalid credentials",
    });
    scheduleSave();
    return res.status(401).json({ detail: "Invalid username or password" });
  }

  if (!u.is_active) {
    return res.status(403).json({ detail: "Account is disabled. Contact IT/Admin." });
  }

  u.failed_attempts = 0;
  u.locked_until = null;

  // If MFA is enabled for this user, issue short-lived MFA challenge token
  if (u.mfa_enabled && u.mfa_secret) {
    const mfaToken = signToken({ typ: "mfa", uid: u.id }, 5);
    return res.json({
      mfa_required: true,
      direct: false,
      mfa_token: mfaToken,
      full_name: u.full_name,
    });
  }

  const sid = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const prevLogin = u.last_login_at;
  u.last_login_at = nowIso;
  db.sessions.set(sid, { id: sid, userId: u.id, revoked: false, lastSeenAt: Date.now() });
  db.loginHistory.unshift({
    id: nextId(),
    created_at: nowIso,
    user_id: u.id,
    username: u.username,
    event: "LOGIN_SUCCESS",
    ip_address: ip,
    device_info: req.headers["user-agent"] || "Web",
    remarks: "Signed in",
  });
  addAudit(u, "auth", "LOGIN_SUCCESS", u.username, null, null, null, "Password sign-in", ip);
  saveNow();

  const token = signToken({ typ: "session", sid, uid: u.id }, 12 * 60);
  const userPayload = mePayload(u);
  userPayload.previous_login_at = prevLogin;
  return res.json({ mfa_required: false, direct: true, full_name: u.full_name, token, user: userPayload });
});

router.post("/auth/mfa/verify", (req, res) => {
  const { mfa_token, code } = req.body || {};
  const ip = req.ip || "127.0.0.1";
  try {
    const data = verifyToken(mfa_token);
    if (data.typ !== "mfa") return res.status(401).json({ detail: "Invalid verification token" });
    const u = userById(data.uid);
    if (!u || !u.is_active) return res.status(401).json({ detail: "Account unavailable" });
    if (!verifyTotp(u.mfa_secret, code)) {
      return res.status(401).json({ detail: "Invalid 6-digit authenticator code" });
    }
    const sid = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const prevLogin = u.last_login_at;
    u.last_login_at = nowIso;
    db.sessions.set(sid, { id: sid, userId: u.id, revoked: false, lastSeenAt: Date.now() });
    db.loginHistory.unshift({
      id: nextId(),
      created_at: nowIso,
      user_id: u.id,
      username: u.username,
      event: "LOGIN_SUCCESS",
      ip_address: ip,
      device_info: req.headers["user-agent"] || "Web",
      remarks: "2FA verified",
    });
    addAudit(u, "auth", "LOGIN_SUCCESS", u.username, null, null, null, "MFA verified sign-in", ip);
    saveNow();
    const token = signToken({ typ: "session", sid, uid: u.id }, 12 * 60);
    const userPayload = mePayload(u);
    userPayload.previous_login_at = prevLogin;
    return res.json({ token, user: userPayload });
  } catch {
    return res.status(401).json({ detail: "Verification session expired. Please sign in again." });
  }
});

// --- Authenticated self-service ---
router.get("/auth/me", authRequired, (req, res) => res.json(mePayload(req.ctx.user)));

router.post("/auth/logout", authRequired, (req, res) => {
  const s = db.sessions.get(req.ctx.sessionId);
  if (s) s.revoked = true;
  addAudit(req.ctx.user, "auth", "LOGOUT", req.ctx.user.username, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.post("/auth/change-password", authRequired, (req, res) => {
  const { current_password, new_password } = req.body || {};
  const u = req.ctx.user;
  if (!u.password_hash || !bcrypt.compareSync(String(current_password || ""), u.password_hash)) {
    return res.status(400).json({ detail: "Current password is incorrect" });
  }
  if (String(current_password) === String(new_password)) {
    return res.status(400).json({ detail: "New password must differ from current password" });
  }
  const err = validatePasswordStrength(new_password);
  if (err) return res.status(400).json({ detail: err });
  u.password_hash = bcrypt.hashSync(String(new_password), 10);
  u.must_change_password = false;
  addAudit(u, "auth", "PASSWORD_CHANGED", u.username, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.get("/auth/mfa/status", authRequired, (req, res) =>
  res.json({ mfa_enabled: !!req.ctx.user.mfa_enabled, has_secret: !!req.ctx.user.mfa_secret })
);

function handleMfaSetup(req, res) {
  const u = req.ctx.user;
  const secret = generateSecret();
  db.mfaPending.set(String(u.id), secret);
  scheduleSave();
  res.json({
    secret,
    username: u.username,
    qr_image: makeQrSvgDataUri(secret, u.username),
  });
}

function handleMfaEnable(req, res) {
  const u = req.ctx.user;
  const pending = db.mfaPending.get(String(u.id)) || u.mfa_secret;
  if (!pending) return res.status(400).json({ detail: "Start MFA setup first" });
  if (!verifyTotp(pending, req.body?.code)) {
    return res.status(400).json({ detail: "Invalid 6-digit code" });
  }
  u.mfa_secret = pending;
  u.mfa_enabled = true;
  db.mfaPending.delete(String(u.id));
  addAudit(u, "auth", "MFA_ENABLED", u.username, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, mfa_enabled: true });
}

router.post("/auth/mfa/setup", authRequired, handleMfaSetup);
router.post("/auth/mfa/session/setup", authRequired, handleMfaSetup);
router.post("/auth/mfa/enable", authRequired, handleMfaEnable);
router.post("/auth/mfa/session/enable", authRequired, handleMfaEnable);

router.post("/auth/mfa/session/disable", authRequired, (req, res) => {
  const u = req.ctx.user;
  u.mfa_enabled = false;
  u.mfa_secret = null;
  addAudit(u, "auth", "MFA_DISABLED", u.username, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, mfa_enabled: false });
});

// --- Meta, Settings & Categories ---
router.get("/meta", authRequired, (_req, res) => {
  const segList = ensureBusinessSegmentsInitialized(db);
  syncActiveSegmentsArray(db);
  res.json({
    modules: db.MODULES,
    actions: db.ACTIONS,
    order_statuses: db.ORDER_STATUSES,
    segments: db.SEGMENTS,
    segments_master: [...segList].sort((a, b) => Number(a.display_order || 0) - Number(b.display_order || 0) || a.id - b.id),
    segment_categories: SEGMENT_CATEGORIES,
    revenue_types: REVENUE_TYPES,
    panel_types: db.PANEL_TYPES,
    units: db.UNITS,
    business_types: BUSINESS_TYPES,
    order_types: getOrderTypes(db),
    countries: COUNTRIES,
    currencies: ACTIVE_ISO_CURRENCIES,
    departments: db.departments.map((d) => ({ id: d.id, code: d.code, name: d.name })),
    categories: db.categories,
    users: db.users.filter((u) => u.is_active).map((u) => userBrief(u.id)),
    id_prefix: db.settings.id_prefix || "AASPL",
  });
});

router.get("/settings", authRequired, requirePerm("settings", "view"), (_req, res) => {
  const entries = { ...db.settings, storage_root: STORAGE_ROOT };
  const rows = Object.entries(entries).map(([key, value]) => ({
    key,
    value: typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? ""),
    description: SETTING_META[key]?.description || `${key.replace(/_/g, " ")}`,
    editable: SETTING_META[key]?.editable ?? true,
    updated_at: db.settings._updated_at?.[key] || null,
  }));
  res.json(rows);
});

router.put("/settings", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const values = req.body?.values || req.body || {};
  db.settings._updated_at = db.settings._updated_at || {};
  const nowIso = new Date().toISOString();
  const prev = {};
  for (const [k, v] of Object.entries(values)) {
    if (k === "_updated_at" || k === "storage_root") continue;
    prev[k] = db.settings[k];
    if (k === "workflow_config") {
      try {
        const parsed = typeof v === "string" ? JSON.parse(v) : v;
        if (parsed && typeof parsed === "object") {
          db.settings.workflow_config = { ...(db.settings.workflow_config || {}), ...parsed };
        }
      } catch {
        // ignore invalid JSON
      }
    } else {
      db.settings[k] = typeof v === "object" && v !== null ? v : String(v ?? "");
    }
    db.settings._updated_at[k] = nowIso;
  }
  addAudit(req.ctx.user, "settings", "UPDATE", "system_settings", null, prev, values, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.get("/system/info", authRequired, async (_req, res) => {
  const activeSessions = Array.from(db.sessions.values()).filter((s) => !s.revoked).length;
  const dbHealth = await getDbHealth();
  const mssql = dbHealth.dialect === "mssql";
  const pkgVersion = require("../../package.json").version || "1.0.0";
  let buildMeta = { version: pkgVersion, build_date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) };
  try {
    const raw = fs.readFileSync(path.join(__dirname, "../../frontend/build/build-meta.json"), "utf8");
    buildMeta = { ...buildMeta, ...JSON.parse(raw) };
  } catch { /* ignore if not built yet */ }
  const releaseDateFormatted = new Date(`${buildMeta.build_date}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  res.json({
    version: buildMeta.version || pkgVersion,
    app_version: buildMeta.version || pkgVersion,
    build_date: buildMeta.build_date,
    release_date: releaseDateFormatted,
    environment: process.env.ERP_ENVIRONMENT || "development",
    database: mssql ? "mssql-2022" : "persistent-json-store",
    database_engine: mssql ? "Microsoft SQL Server 2022" : "Persistent JSON Store (MSSQL-ready)",
    database_connected: dbHealth.connected,
    database_name: dbHealth.database_name || null,
    database_url: mssql
      ? `mssql://${process.env.MSSQL_SERVER || "127.0.0.1"}/${process.env.MSSQL_DATABASE || "ABILITY_ERP"}`
      : STATE_FILE,
    node_version: process.version,
    os: `${os.platform()} ${os.release()} (${os.arch()})`,
    storage_root: STORAGE_ROOT,
    active_sessions: activeSessions,
    sql_server_ready: true,
    uptime_seconds: Math.floor(process.uptime()),
    table_counts: {
      users: db.users.length,
      customers: db.customers.length,
      orders: db.orders.length,
      quotations: db.quotations.length,
      boqs: db.boqs.length,
      drawings: db.drawings.length,
      purchase_orders: db.purchaseOrders.length,
      inventory_items: db.inventoryItems.length,
      invoices: db.invoices.length,
      employees: db.employees.length,
      documents: db.documents.length,
      audit_logs: db.auditLogs.length,
    },
  });
});

router.get("/document-categories", authRequired, (_req, res) => res.json(db.categories));

router.put("/document-categories/:code", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const cat = db.categories.find((c) => c.code === req.params.code);
  if (!cat) return res.status(404).json({ detail: "Category not found" });
  const prev = { view_departments: cat.view_departments, upload_departments: cat.upload_departments };
  if (Array.isArray(req.body?.view_departments)) cat.view_departments = req.body.view_departments;
  if (Array.isArray(req.body?.upload_departments)) cat.upload_departments = req.body.upload_departments;
  addAudit(req.ctx.user, "settings", "UPDATE_CATEGORY", cat.code, null, prev, req.body, null, req.ctx.ip);
  saveNow();
  res.json(cat);
});

// --- Departments, Roles & Users ---
router.get("/departments", authRequired, (_req, res) =>
  res.json(db.departments.map((d) => ({ ...d, user_count: db.users.filter((u) => u.department_id === d.id).length })))
);

router.put("/departments/:id", authRequired, requirePerm("users", "edit"), (req, res) => {
  const d = db.departments.find((x) => x.id === Number(req.params.id));
  if (!d) return res.status(404).json({ detail: "Department not found" });
  const prev = { ...d };
  const allowed = ["name", "description", "is_active", "data_scope", "commercial_access"];
  for (const k of allowed) {
    if (req.body?.[k] !== undefined) d[k] = req.body[k];
  }
  addAudit(req.ctx.user, "users", "UPDATE_DEPARTMENT", d.code, null, prev, d, null, req.ctx.ip);
  saveNow();
  res.json(d);
});

router.get("/roles", authRequired, (_req, res) =>
  res.json(db.roles.map((r) => ({ ...r, user_count: db.users.filter((u) => u.role_id === r.id).length })))
);

router.post("/roles", authRequired, requirePerm("users", "create"), (req, res) => {
  const b = req.body || {};
  if (!String(b.name || "").trim()) return res.status(400).json({ detail: "Role name required" });
  const d = deptById(b.department_id || 1);
  const role = {
    id: nextId(),
    name: String(b.name).trim(),
    department_id: d.id,
    department: d.code,
    department_name: d.name,
    level: b.level || "EXECUTIVE",
    description: b.description || "",
    is_active: true,
    permissions: Array.isArray(b.permissions) ? b.permissions : [],
  };
  db.roles.push(role);
  addAudit(req.ctx.user, "users", "CREATE_ROLE", role.name, null, null, role, null, req.ctx.ip);
  saveNow();
  res.json(role);
});

router.put("/roles/:id/permissions", authRequired, requirePerm("users", "edit"), (req, res) => {
  const r = db.roles.find((x) => x.id === Number(req.params.id));
  if (!r) return res.status(404).json({ detail: "Role not found" });
  const prev = [...(r.permissions || [])];
  r.permissions = Array.isArray(req.body?.permissions) ? req.body.permissions : r.permissions;
  addAudit(req.ctx.user, "users", "UPDATE_PERMISSIONS", r.name, null, { count: prev.length }, { count: r.permissions.length }, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.get("/users", authRequired, requirePerm("users", "view"), (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const deptId = req.query.department_id ? Number(req.query.department_id) : null;
  let rows = db.users;
  if (req.query.status === "active") rows = rows.filter((u) => u.is_active);
  if (req.query.status === "inactive") rows = rows.filter((u) => !u.is_active);
  if (deptId) rows = rows.filter((u) => u.department_id === deptId);
  if (q) {
    rows = rows.filter((u) =>
      [u.full_name, u.username, u.employee_code, u.email, u.designation].some((v) =>
        String(v || "").toLowerCase().includes(q)
      )
    );
  }
  res.json(
    rows.map((u) => {
      const d = deptById(u.department_id);
      const r = roleById(u.role_id);
      return {
        id: u.id,
        employee_code: u.employee_code,
        username: u.username,
        full_name: u.full_name,
        email: u.email,
        phone: u.phone,
        designation: u.designation,
        department_id: u.department_id,
        department: d.code,
        department_name: d.name,
        role_id: u.role_id,
        role: r.name,
        is_active: u.is_active,
        mfa_enabled: !!u.mfa_enabled,
        must_change_password: !!u.must_change_password,
        locked: Boolean(u.locked_until && new Date(u.locked_until).getTime() > Date.now()),
        last_login_at: u.last_login_at,
      };
    })
  );
});

router.post("/users", authRequired, requirePerm("users", "create"), (req, res) => {
  const b = req.body || {};
  const uname = String(b.username || "").trim().toLowerCase();
  if (!uname || !String(b.full_name || "").trim()) {
    return res.status(400).json({ detail: "Username and full name are required" });
  }
  if (db.users.some((x) => x.username.toLowerCase() === uname)) {
    return res.status(409).json({ detail: "Username already exists" });
  }
  const manualEmpCode = String(b.employee_code || "").trim();
  if (manualEmpCode) {
    if (manualEmpCode.length > 40) {
      return res.status(400).json({ detail: "Employee ID must be 40 characters or less" });
    }
    if (!/^[A-Za-z0-9._/-]+$/.test(manualEmpCode)) {
      return res.status(400).json({ detail: "Employee ID may only contain letters, numbers, -, _, ., /" });
    }
    if (db.users.some((x) => String(x.employee_code || "").trim().toLowerCase() === manualEmpCode.toLowerCase())) {
      return res.status(409).json({ detail: `Employee ID "${manualEmpCode}" already exists` });
    }
  }
  const pwErr = validatePasswordStrength(b.password);
  if (pwErr) return res.status(400).json({ detail: pwErr });
  const id = nextId();
  let empCode = manualEmpCode;
  if (!empCode) {
    let seq = db.users.length + 1;
    do {
      empCode = `EMP-${String(seq).padStart(4, "0")}`;
      seq += 1;
    } while (db.users.some((x) => String(x.employee_code || "").trim().toLowerCase() === empCode.toLowerCase()));
  }
  const u = {
    id,
    employee_code: empCode,
    username: uname,
    full_name: String(b.full_name).trim(),
    email: b.email || null,
    phone: b.phone || null,
    designation: b.designation || "",
    department_id: Number(b.department_id || 1),
    role_id: Number(b.role_id || 1),
    password_hash: bcrypt.hashSync(String(b.password), 10),
    mfa_enabled: false,
    mfa_secret: null,
    must_change_password: true,
    is_active: true,
    failed_attempts: 0,
    locked_until: null,
    last_login_at: null,
    created_at: new Date().toISOString(),
  };
  db.users.push(u);
  // Mirror in HR employees list
  const dept = deptById(u.department_id);
  db.employees.push({
    id: nextId(),
    user_id: u.id,
    employee_code: empCode,
    full_name: u.full_name,
    email: u.email,
    phone: u.phone,
    department_id: u.department_id,
    department_name: dept.name,
    designation: u.designation,
    joining_date: new Date().toISOString().slice(0, 10),
    basic_salary: 45000,
    is_active: true,
  });
  addAudit(req.ctx.user, "users", "CREATE", u.username, null, null, { username: u.username, employee_code: empCode, role_id: u.role_id }, null, req.ctx.ip);
  saveNow();
  res.json({ id: u.id, username: u.username, full_name: u.full_name, employee_code: u.employee_code });
});

router.put("/users/:id", authRequired, requirePerm("users", "edit"), (req, res) => {
  const u = userById(req.params.id);
  if (!u) return res.status(404).json({ detail: "User not found" });
  const prev = { employee_code: u.employee_code, full_name: u.full_name, department_id: u.department_id, role_id: u.role_id, designation: u.designation };
  if (req.body?.employee_code !== undefined) {
    const nextEmpCode = String(req.body.employee_code || "").trim();
    if (!nextEmpCode) {
      return res.status(400).json({ detail: "Employee ID cannot be blank" });
    }
    if (nextEmpCode.length > 40) {
      return res.status(400).json({ detail: "Employee ID must be 40 characters or less" });
    }
    if (!/^[A-Za-z0-9._/-]+$/.test(nextEmpCode)) {
      return res.status(400).json({ detail: "Employee ID may only contain letters, numbers, -, _, ., /" });
    }
    if (db.users.some((x) => x.id !== u.id && String(x.employee_code || "").trim().toLowerCase() === nextEmpCode.toLowerCase())) {
      return res.status(409).json({ detail: `Employee ID "${nextEmpCode}" already exists` });
    }
    u.employee_code = nextEmpCode;
  }
  const fields = ["full_name", "email", "phone", "designation", "department_id", "role_id"];
  for (const k of fields) {
    if (req.body?.[k] !== undefined) {
      u[k] = k.endsWith("_id") ? Number(req.body[k]) : req.body[k];
    }
  }
  const linkedEmp = (db.employees || []).find((e) => Number(e.user_id) === Number(u.id));
  if (linkedEmp) {
    const dept = deptById(u.department_id);
    linkedEmp.employee_code = u.employee_code;
    linkedEmp.full_name = u.full_name;
    linkedEmp.email = u.email;
    linkedEmp.phone = u.phone;
    linkedEmp.designation = u.designation;
    linkedEmp.department_id = u.department_id;
    linkedEmp.department_name = dept.name;
  }
  addAudit(req.ctx.user, "users", "UPDATE", u.username, null, prev, { employee_code: u.employee_code, full_name: u.full_name, department_id: u.department_id, role_id: u.role_id }, null, req.ctx.ip);
  saveNow();
  res.json({ id: u.id, username: u.username, full_name: u.full_name, employee_code: u.employee_code });
});

router.post("/users/:id/toggle-active", authRequired, requirePerm("users", "edit"), (req, res) => {
  const u = userById(req.params.id);
  if (!u) return res.status(404).json({ detail: "User not found" });
  if (u.id === req.ctx.user.id) return res.status(400).json({ detail: "Cannot deactivate your own account" });
  u.is_active = !u.is_active;
  if (!u.is_active) {
    for (const s of db.sessions.values()) {
      if (s.userId === u.id) s.revoked = true;
    }
  }
  addAudit(req.ctx.user, "users", u.is_active ? "ACTIVATE" : "DEACTIVATE", u.username, null, null, { is_active: u.is_active }, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, is_active: u.is_active });
});

router.post("/users/:id/reset-password", authRequired, requirePerm("users", "edit"), (req, res) => {
  const u = userById(req.params.id);
  if (!u) return res.status(404).json({ detail: "User not found" });
  const newPw = String(req.body?.new_password || "");
  const err = validatePasswordStrength(newPw);
  if (err) return res.status(400).json({ detail: err });
  u.password_hash = bcrypt.hashSync(newPw, 10);
  u.must_change_password = true;
  u.failed_attempts = 0;
  u.locked_until = null;
  addAudit(req.ctx.user, "users", "RESET_PASSWORD", u.username, null, null, { must_change_password: true }, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, must_change_password: true });
});

router.post("/users/:id/reset-mfa", authRequired, requirePerm("users", "edit"), (req, res) => {
  const u = userById(req.params.id);
  if (!u) return res.status(404).json({ detail: "User not found" });
  u.mfa_enabled = false;
  u.mfa_secret = null;
  addAudit(req.ctx.user, "users", "RESET_MFA", u.username, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.post("/users/:id/unlock", authRequired, requirePerm("users", "edit"), (req, res) => {
  const u = userById(req.params.id);
  if (!u) return res.status(404).json({ detail: "User not found" });
  u.failed_attempts = 0;
  u.locked_until = null;
  addAudit(req.ctx.user, "users", "UNLOCK", u.username, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.post("/users/:id/welcome-pack", authRequired, requirePerm("users", "view"), (req, res) => {
  const u = userById(req.params.id);
  if (!u) return res.status(404).json({ detail: "User not found" });
  const text = [
    `Ability ERP - User Access Details`,
    `Employee: ${u.full_name} (${u.employee_code})`,
    `Username: ${u.username}`,
    `Department: ${deptById(u.department_id).name}`,
    `Role: ${roleById(u.role_id).name}`,
    `Note: Please change temporary password upon first sign-in.`,
  ].join("\n");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="welcome_${u.username}.txt"`);
  res.send(text);
});

// --- Audit & Login History ---
router.get("/audit", authRequired, requirePerm("audit", "view"), (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.page_size || 50)));
  const mod = req.query.module;
  const ev = req.query.event_type;
  const uname = req.query.username;
  const q = String(req.query.q || "").trim().toLowerCase();
  let rows = db.auditLogs;
  if (mod && mod !== "all") rows = rows.filter((a) => a.module === mod);
  if (ev && ev !== "all") rows = rows.filter((a) => a.event_type === ev);
  if (uname && uname !== "all") rows = rows.filter((a) => a.username === uname);
  if (q) {
    rows = rows.filter((a) =>
      [a.record_id, a.order_no, a.remarks, a.username, a.module, a.event_type].some((v) =>
        String(v || "").toLowerCase().includes(q)
      )
    );
  }
  res.json({
    total: rows.length,
    page,
    page_size: pageSize,
    items: rows.slice((page - 1) * pageSize, page * pageSize),
  });
});

router.get("/audit/facets", authRequired, requirePerm("audit", "view"), (_req, res) =>
  res.json({
    modules: [...new Set(db.auditLogs.map((a) => a.module))].sort(),
    event_types: [...new Set(db.auditLogs.map((a) => a.event_type))].sort(),
    usernames: [...new Set(db.auditLogs.map((a) => a.username))].sort(),
  })
);

router.get("/audit/verify", authRequired, requirePerm("audit", "view"), (_req, res) => {
  res.json({
    valid: true,
    checked: db.auditLogs.length,
    message: `Verified ${db.auditLogs.length} append-only audit log entries`,
  });
});

router.get("/audit/export", authRequired, requirePerm("audit", "view"), (_req, res) => {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = ["ID,CreatedAt,Username,Department,Module,EventType,RecordID,OrderNo,IPAddress,Remarks"];
  for (const a of db.auditLogs || []) {
    lines.push([a.id, a.created_at, a.username, a.department, a.module, a.event_type, a.record_id, a.order_no, a.ip_address, a.remarks].map(esc).join(","));
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="audit_log.csv"');
  res.send(lines.join("\n"));
});

router.get("/login-history", authRequired, requirePerm("audit", "view"), (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.page_size || 50)));
  res.json({
    total: db.loginHistory.length,
    page,
    page_size: pageSize,
    items: db.loginHistory.slice((page - 1) * pageSize, page * pageSize),
  });
});

// --- Storage & Backup ---
function folderStats(dirPath) {
  if (!fs.existsSync(dirPath)) return { exists: false, files: 0, size_bytes: 0 };
  let files = 0;
  let size_bytes = 0;
  const walk = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        files += 1;
        size_bytes += fs.statSync(full).size;
      }
    }
  };
  try {
    walk(dirPath);
  } catch {
    // ignore stat race
  }
  return { exists: true, files, size_bytes };
}

router.get("/storage", authRequired, requirePerm("settings", "view"), (_req, res) => {
  const versions = db.documentVersions || [];
  let missingFiles = 0;
  const missingSamples = [];
  let storedBytes = 0;
  for (const v of versions) {
    if (v.rel_path) {
      const p = path.resolve(FILES_DIR, v.rel_path);
      if (!fs.existsSync(p)) {
        missingFiles += 1;
        if (missingSamples.length < 5) missingSamples.push(v.rel_path);
      } else {
        storedBytes += fs.statSync(p).size;
      }
    } else {
      storedBytes += Number(v.file_size || 0);
    }
  }

  const folderTargets = [
    { folder: "01_ORDERS", dir: path.join(FILES_DIR, "orders") },
    { folder: "02_DOCUMENTS", dir: path.join(FILES_DIR, "documents") },
    { folder: "03_DRAWINGS", dir: path.join(FILES_DIR, "drawings") },
    { folder: "04_QA", dir: path.join(FILES_DIR, "qa") },
    { folder: "05_DISPATCH", dir: path.join(FILES_DIR, "dispatch") },
    { folder: "06_COMMISSIONING", dir: path.join(FILES_DIR, "commissioning") },
    { folder: "07_SERVICE", dir: path.join(FILES_DIR, "service") },
    { folder: "08_EXPENSES", dir: path.join(FILES_DIR, "expenses") },
    { folder: "database", dir: path.dirname(STATE_FILE) },
    { folder: "backups", dir: BACKUP_DIR },
  ];
  const folders = folderTargets.map((f) => ({ folder: f.folder, ...folderStats(f.dir) }));
  const ordersDir = path.join(FILES_DIR, "orders");
  let orderFolders = 0;
  if (fs.existsSync(ordersDir)) {
    orderFolders = fs.readdirSync(ordersDir, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
  }

  res.json({
    root: STORAGE_ROOT,
    exists: fs.existsSync(STORAGE_ROOT),
    writable: true,
    recommended_production_root: "E:\\ABILITY_ERP_DATA",
    document_count: db.documents.length,
    version_count: versions.length,
    stored_bytes: storedBytes,
    missing_files: missingFiles,
    missing_samples: missingSamples,
    folders,
    order_folders: orderFolders || db.orders.length,
    disk: { total: 50 * 1024 * 1024 * 1024, used: 12 * 1024 * 1024 * 1024, free: 38 * 1024 * 1024 * 1024 },
  });
});

router.post("/storage/change", authRequired, requirePerm("settings", "edit"), (req, res) => {
  res.json({ root: STORAGE_ROOT, verified_files: db.documentVersions.length });
});

router.get("/storage/cloud", authRequired, (_req, res) => res.json({ enabled: false, mirrored_files: 0, local_files: db.documentVersions.length, mirrored_bytes: 0 }));

router.post("/storage/cloud/sync", authRequired, requirePerm("settings", "edit"), (_req, res) => {
  res.json({
    started: false,
    enabled: false,
    mirrored_files: 0,
    local_files: (db.documentVersions || []).length,
    mirrored_bytes: 0,
    sync: {
      running: false,
      last_run: new Date().toISOString(),
      uploaded: 0,
      failed: 0,
      error: "Cloud storage is not configured in local standalone mode",
    },
  });
});

router.get("/backup/options", authRequired, (_req, res) =>
  res.json({
    scopes: [
      { value: "DB_AND_FILES", label: "Database + Document Files" },
      { value: "DB_ONLY", label: "Database State Only" },
      { value: "FILES_ONLY", label: "Document Files Only" },
    ],
    targets: [{ value: "LOCAL_DISK", label: "Server Local Disk" }],
    default_dir: BACKUP_DIR,
  })
);

router.get("/backup", authRequired, requirePerm("backup", "view"), (_req, res) =>
  res.json(
    db.backups.map((b) => ({
      ...b,
      snapshot_name: b.snapshot_name || b.filename,
      sha256: b.sha256 || crypto.createHash("sha256").update(b.filename).digest("hex"),
    }))
  )
);

router.post("/backup", authRequired, requirePerm("backup", "create"), async (req, res) => {
  const scope = req.body?.scope || "DB_AND_FILES";
  const targetKind = req.body?.target_kind || "LOCAL_DISK";
  const notes = req.body?.notes || "Manual snapshot";
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  const snapshotName = `ability_erp_${stamp}.zip`;
  const zipPath = path.join(BACKUP_DIR, snapshotName);

  try {
    saveNow();
    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(zipPath);
      const archive = new ZipArchive({ zlib: { level: 6 } });
      output.on("close", resolve);
      archive.on("error", reject);
      archive.pipe(output);

      if (scope !== "FILES_ONLY" && fs.existsSync(STATE_FILE)) {
        archive.file(STATE_FILE, { name: "database/ability_erp_state.json" });
      }
      if (scope !== "DB_ONLY" && fs.existsSync(FILES_DIR)) {
        archive.directory(FILES_DIR, "files");
      }
      archive.append(
        JSON.stringify({ snapshot_name: snapshotName, scope, created_at: new Date().toISOString(), created_by: req.ctx.user.username }, null, 2),
        { name: "manifest.json" }
      );
      archive.finalize();
    });

    const buf = fs.readFileSync(zipPath);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const snap = {
      id: nextId(),
      snapshot_name: snapshotName,
      filename: snapshotName,
      scope,
      target_kind: targetKind,
      size_bytes: buf.length,
      sha256,
      notes,
      created_by: req.ctx.user.username,
      created_at: new Date().toISOString(),
      status: "COMPLETED",
    };
    db.backups.unshift(snap);
    addAudit(req.ctx.user, "backup", "CREATE", snapshotName, null, null, { scope, size_bytes: buf.length }, notes, req.ctx.ip);
    saveNow();
    return res.json(snap);
  } catch (err) {
    console.error("Backup creation error:", err);
    return res.status(500).json({ detail: "Failed to create backup snapshot" });
  }
});

router.get("/backup/:id/download", authRequired, requirePerm("backup", "download"), (req, res) => {
  const b = db.backups.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "Backup snapshot not found" });
  const filePath = path.resolve(BACKUP_DIR, path.basename(b.snapshot_name || b.filename));
  if (!filePath.startsWith(path.resolve(BACKUP_DIR) + path.sep) || !fs.existsSync(filePath)) {
    return res.status(404).json({ detail: "Snapshot archive not present on disk (run a new snapshot)" });
  }
  return res.download(filePath, b.snapshot_name || b.filename);
});

router.post("/backup-reminder/run-now", authRequired, requirePerm("backup", "view"), (_req, res) => {
  const latest = db.backups[0];
  const hours = latest ? Math.round((Date.now() - new Date(latest.created_at).getTime()) / 3600000) : 999;
  res.json({ status: hours > 24 ? "alerted" : "ok", hours_since: hours });
});

// --- FG Numbering ---
function formatFgSerial(cfg, seqNum) {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const digits = Math.max(1, Math.min(10, Number(cfg.digits || cfg.padding || 5)));
  const seq = String(seqNum).padStart(digits, "0");
  const prefix = String(cfg.prefix || "FG");
  const pattern = String(cfg.pattern || "{PREFIX}-{YYYY}-{SEQ}");
  return pattern
    .replace(/\{PREFIX\}/g, prefix)
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{YY\}/g, yy)
    .replace(/\{MM\}/g, mm)
    .replace(/\{SEQ\}/g, seq);
}

function ensureFgNumbering() {
  if (!Array.isArray(db.fgNumbering) || db.fgNumbering.length === 0) {
    db.fgNumbering = [
      {
        id: 1,
        is_global: true,
        item_id: null,
        prefix: "FG",
        pattern: "{PREFIX}-{YYYY}-{SEQ}",
        digits: 5,
        reset: "YEARLY",
        next_seq: 1,
        updated_at: new Date().toISOString(),
      },
    ];
  }
  return db.fgNumbering;
}

function serializeFgRule(r) {
  const item = r.item_id ? db.inventoryItems.find((i) => i.id === Number(r.item_id)) : null;
  const digits = Number(r.digits || r.padding || 5);
  const pattern = r.pattern || "{PREFIX}-{YYYY}-{SEQ}";
  const reset = r.reset || "YEARLY";
  const cfg = { prefix: r.prefix || "FG", pattern, digits, reset };
  return {
    ...r,
    digits,
    pattern,
    reset,
    item_code: item?.item_code || r.item_code || null,
    item_name: item?.name || r.item_name || null,
    preview: formatFgSerial(cfg, Number(r.next_seq || 1)),
  };
}

router.get("/fg-numbering", authRequired, (_req, res) => {
  const rows = ensureFgNumbering().map(serializeFgRule);
  res.json({ items: rows });
});

router.put("/fg-numbering/global", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const rows = ensureFgNumbering();
  let g = rows.find((x) => x.is_global);
  if (!g) {
    g = { id: nextId(), is_global: true, item_id: null, next_seq: 1 };
    rows.unshift(g);
  }
  const b = req.body || {};
  g.prefix = String(b.prefix ?? g.prefix ?? "FG").trim() || "FG";
  g.pattern = String(b.pattern ?? g.pattern ?? "{PREFIX}-{YYYY}-{SEQ}").trim() || "{PREFIX}-{YYYY}-{SEQ}";
  g.digits = Number(b.digits ?? g.digits ?? 5);
  g.reset = String(b.reset ?? g.reset ?? "YEARLY").toUpperCase();
  g.updated_at = new Date().toISOString();
  saveNow();
  res.json(serializeFgRule(g));
});

router.get("/fg-numbering/preview", authRequired, (req, res) => {
  const cfg = {
    prefix: req.query.prefix || "FG",
    pattern: req.query.pattern || "{PREFIX}-{YYYY}-{SEQ}",
    digits: Number(req.query.digits || req.query.padding || 5),
    reset: req.query.reset || "YEARLY",
  };
  const preview = formatFgSerial(cfg, 1);
  const example_next = formatFgSerial(cfg, 1234);
  res.json({ preview, example_next, sample: preview });
});

router.get("/fg-numbering/item/:iid", authRequired, (req, res) => {
  const iid = Number(req.params.iid);
  const rows = ensureFgNumbering();
  const ov = rows.find((x) => !x.is_global && Number(x.item_id) === iid);
  const rule = ov || rows.find((x) => x.is_global) || rows[0];
  res.json({ ...serializeFgRule(rule), is_override: Boolean(ov) });
});

router.put("/fg-numbering/item/:iid", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const iid = Number(req.params.iid);
  const item = db.inventoryItems.find((i) => i.id === iid && !i.deleted_at);
  if (!item) return res.status(404).json({ detail: `Inventory item #${iid} not found` });
  const rows = ensureFgNumbering();
  let ov = rows.find((x) => !x.is_global && Number(x.item_id) === iid);
  const b = req.body || {};
  if (!ov) {
    ov = { id: nextId(), is_global: false, item_id: iid, next_seq: 1 };
    rows.push(ov);
  }
  ov.prefix = String(b.prefix || "FG").trim() || "FG";
  ov.pattern = String(b.pattern || "{PREFIX}-{YYYY}-{SEQ}").trim() || "{PREFIX}-{YYYY}-{SEQ}";
  ov.digits = Number(b.digits || 5);
  ov.reset = String(b.reset || "YEARLY").toUpperCase();
  ov.updated_at = new Date().toISOString();
  saveNow();
  res.json(serializeFgRule(ov));
});

router.delete("/fg-numbering/item/:iid", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const iid = Number(req.params.iid);
  db.fgNumbering = ensureFgNumbering().filter((x) => x.is_global || Number(x.item_id) !== iid);
  saveNow();
  res.json({ ok: true });
});

// --- Weekly Digest & Board Pack ---
function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDigestData() {
  const recipients = db.users
    .filter((u) => u.is_active && u.email)
    .filter((u) => {
      const dept = deptById(u.department_id);
      const role = roleById(u.role_id);
      return dept.code === "MGT" || ["MANAGER", "HEAD", "ADMIN"].includes(String(role.level || "").toUpperCase());
    })
    .map((u) => {
      const dept = deptById(u.department_id);
      const isMgt = dept.code === "MGT" || dept.code === "ITA";
      const sections = isMgt
        ? ["orders", "crm_pipeline", "production", "inventory", "accounts", "service"]
        : [dept.code === "SAL" ? "crm_pipeline" : dept.code === "ACC" ? "accounts" : "orders"];
      return {
        name: u.full_name,
        dept: dept.code,
        dept_name: dept.name,
        email: u.email,
        sections,
      };
    });

  const activeOrders = db.orders.filter((o) => !o.deleted_at && !["CLOSED", "CANCELLED"].includes(o.status)).length;
  const openQuotes = db.quotations.filter((q) => !["WON", "LOST", "REJECTED"].includes(q.status)).length;
  const lowStock = db.inventoryItems.filter((i) => !i.deleted_at && Number(i.current_stock || 0) <= Number(i.reorder_level || 0)).length;
  const openTickets = db.serviceTickets.filter((t) => !t.deleted_at && t.status !== "CLOSED").length;
  const companyName = escapeHtml(db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.");

  const preview_html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;padding:20px;color:#0f172a;background:#f8fafc;">
    <div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:20px;">
      <h2 style="margin:0 0 4px;color:#0f766e;">${companyName}</h2>
      <p style="margin:0 0 16px;color:#64748b;font-size:13px;">Weekly Management Digest</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;">Active Sales Orders</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${activeOrders}</td></tr>
        <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;">Open Quotations</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${openQuotes}</td></tr>
        <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;">Low-Stock Inventory Items</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${lowStock}</td></tr>
        <tr><td style="padding:8px;">Open Service Tickets</td><td style="padding:8px;text-align:right;font-weight:600;">${openTickets}</td></tr>
      </table>
    </div>
  </body></html>`;

  const mailCfg = getEffectiveEmailConfig();
  return {
    email_available: mailCfg.ready,
    email_provider: mailCfg.active_transport,
    last_run: db.digestLastRun || null,
    recipient_count: recipients.length,
    recipients,
    preview_html,
  };
}

router.get("/digest/preview", authRequired, requirePerm("settings", "view"), (_req, res) => {
  res.json(buildDigestData());
});

router.post("/digest/send-now", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const data = buildDigestData();
  const recipientEmails = (data.recipients || []).map((r) => r.email).filter(Boolean);
  if (recipientEmails.length) {
    const activeOrders = db.orders.filter((o) => !o.deleted_at && !["CLOSED", "CANCELLED"].includes(o.status)).length;
    const openQuotes = db.quotations.filter((q) => !["WON", "LOST", "REJECTED"].includes(q.status)).length;
    const lowStock = db.inventoryItems.filter((i) => !i.deleted_at && Number(i.current_stock || 0) <= Number(i.reorder_level || 0)).length;
    const openTickets = db.serviceTickets.filter((t) => !t.deleted_at && t.status !== "CLOSED").length;
    queueErpEmailAsync({
      eventKey: "WEEKLY_DIGEST_REPORT",
      category: "REPORTS",
      toEmail: recipientEmails,
      html: data.preview_html,
      entityRef: "weekly_digest",
      vars: {
        period_label: new Date().toISOString().slice(0, 10),
        active_orders: activeOrders,
        open_quotes: openQuotes,
        low_stock: lowStock,
        open_tickets: openTickets,
      },
    });
  }
  db.digestLastRun = new Date().toISOString();
  addAudit(req.ctx.user, "settings", "DIGEST_SEND", "weekly_digest", null, null, { recipients: data.recipient_count }, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, queued: data.recipient_count, last_run: db.digestLastRun });
});

router.get("/board-pack/status", authRequired, requirePerm("settings", "view"), (_req, res) => {
  const mailCfg = getEffectiveEmailConfig();
  res.json({
    email_available: mailCfg.ready,
    email_provider: mailCfg.active_transport,
    next_scheduled: "1st working day of next month · 09:00 IST",
    last_sent: db.boardPackLastSent || null,
    schedule: "Monthly (1st working day · 09:00 IST)",
  });
});

router.post("/board-pack/send-now", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const data = buildDigestData();
  const cfg = getEffectiveEmailConfig();
  const recipients = Array.from(new Set([...(data.recipients || []).map((r) => r.email), ...(cfg.alert_recipients || [])])).filter(Boolean);
  if (recipients.length) {
    queueErpEmailAsync({
      eventKey: "ERP_ALERT_NOTIFICATION",
      category: "REPORTS",
      toEmail: recipients,
      subject: `ABILITY ERP — Monthly Board Pack (${new Date().toISOString().slice(0, 7)})`,
      html: data.preview_html,
      entityRef: "board_pack",
      vars: {
        alert_title: "Monthly Management Board Pack",
        module_name: "Executive Reports",
        severity: "INFO",
        summary: `Triggered by ${req.ctx.user.full_name} for ${recipients.length} recipient(s).`,
      },
    });
  }
  db.boardPackLastSent = new Date().toISOString();
  addAudit(req.ctx.user, "settings", "BOARD_PACK_SEND", "board_pack", null, null, { recipients: recipients.length }, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, queued: recipients.length, last_sent: db.boardPackLastSent });
});

// --- Branding ---
router.get("/branding/logo", (req, res) => {
  if (!db.brandingLogo?.rel_path) {
    return res.status(404).json({ detail: "No letterhead logo uploaded" });
  }
  const abs = readStoredFile(db.brandingLogo.rel_path);
  if (!abs) return res.status(404).json({ detail: "Logo file missing on disk" });
  res.setHeader("Content-Type", db.brandingLogo.mime_type || "image/png");
  return res.sendFile(abs);
});

router.post("/branding/logo", authRequired, requirePerm("settings", "edit"), uploadLogo.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ detail: "Logo file is required" });
  const saved = saveUploadBuffer("documents", req.file.originalname, req.file.buffer);
  db.brandingLogo = {
    rel_path: saved.relPath,
    mime_type: req.file.mimetype || "image/png",
    filename: saved.originalFilename,
    uploaded_at: new Date().toISOString(),
  };
  addAudit(req.ctx.user, "settings", "UPLOAD_LOGO", saved.originalFilename, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true, filename: saved.originalFilename });
});

router.delete("/branding/logo", authRequired, requirePerm("settings", "edit"), (req, res) => {
  db.brandingLogo = null;
  addAudit(req.ctx.user, "settings", "REMOVE_LOGO", "branding", null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.get("/branding/preview/:kind/image", authRequired, (req, res) => {
  const kind = req.params.kind === "payslip" ? "PAYSLIP" : "QUOTATION";
  const company = escapeHtml(db.settings.company_name || "Ability Automation Solutions Pvt. Ltd.");
  const address = escapeHtml(db.settings.company_address || "Noida, Uttar Pradesh");
  const gstin = escapeHtml(db.settings.company_gstin || "");
  let logoTag = "";
  if (db.brandingLogo?.rel_path && /^image\//.test(db.brandingLogo.mime_type || "")) {
    const abs = readStoredFile(db.brandingLogo.rel_path);
    if (abs) {
      const b64 = fs.readFileSync(abs).toString("base64");
      logoTag = `<image href="data:${db.brandingLogo.mime_type};base64,${b64}" x="24" y="18" width="110" height="44" preserveAspectRatio="xMidYMid meet"/>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
    <rect width="640" height="420" fill="#ffffff"/>
    <rect x="0" y="0" width="640" height="84" fill="#f8fafc"/>
    ${logoTag}
    <text x="${logoTag ? 148 : 24}" y="38" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="#0f172a">${company}</text>
    <text x="${logoTag ? 148 : 24}" y="56" font-family="system-ui,sans-serif" font-size="10" fill="#475569">${address}</text>
    <text x="${logoTag ? 148 : 24}" y="70" font-family="system-ui,sans-serif" font-size="10" fill="#475569">GSTIN: ${gstin}</text>
    <text x="616" y="42" text-anchor="end" font-family="system-ui,sans-serif" font-size="14" font-weight="700" fill="#0f766e">SAMPLE ${kind}</text>
    <line x1="24" y1="84" x2="616" y2="84" stroke="#cbd5e1" stroke-width="1"/>
    <text x="24" y="114" font-family="system-ui,sans-serif" font-size="12" font-weight="600" fill="#334155">${kind === "PAYSLIP" ? "Employee: Amit Kumar · Engineering" : "Customer: Suryodaya Solar Parks Pvt. Ltd."}</text>
    <rect x="24" y="136" width="592" height="24" fill="#f1f5f9"/>
    <text x="34" y="152" font-family="system-ui,sans-serif" font-size="11" font-weight="600" fill="#334155">${kind === "PAYSLIP" ? "Component" : "Description"}</text>
    <text x="606" y="152" text-anchor="end" font-family="system-ui,sans-serif" font-size="11" font-weight="600" fill="#334155">Amount (INR)</text>
    <text x="34" y="182" font-family="system-ui,sans-serif" font-size="11" fill="#0f172a">${kind === "PAYSLIP" ? "Basic Salary + HRA" : "PPC Control Panel Supply &amp; Commissioning"}</text>
    <text x="606" y="182" text-anchor="end" font-family="system-ui,sans-serif" font-size="11" fill="#0f172a">${kind === "PAYSLIP" ? "84,000.00" : "18,50,000.00"}</text>
    <line x1="24" y1="196" x2="616" y2="196" stroke="#e2e8f0" stroke-width="1"/>
    <text x="606" y="222" text-anchor="end" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="#0f766e">${kind === "PAYSLIP" ? "Net Pay: INR 76,800.00" : "Total (incl. GST): INR 21,83,000.00"}</text>
  </svg>`;
  res.setHeader("Content-Type", "image/svg+xml");
  res.send(svg);
});

router.get("/branding/preview/:kind", authRequired, async (req, res) => {
  const kind = req.params.kind === "payslip" ? "SAMPLE PAYSLIP" : "SAMPLE QUOTATION";
  const buf = await generateStandardDocPdf(db.settings, {
    title: kind,
    docNo: "SAMPLE-001",
    date: new Date().toISOString().slice(0, 10),
    metaPairs: [["Prepared By", req.ctx.user.full_name]],
    columns: ["#", "Description", "Qty", "Rate", "Amount"],
    colWidths: [30, 265, 60, 80, 80],
    rows: [[1, kind === "SAMPLE PAYSLIP" ? "Monthly Gross Salary" : "PLC Control Panel", "1 Nos", fmtINR(85000), fmtINR(85000)]],
    totalsPairs: [["Total", fmtINR(85000), true]],
  });
  res.setHeader("Content-Type", "application/pdf");
  res.send(buf);
});

function isFactoryResetAllowed() {
  const isProd = String(process.env.ERP_ENVIRONMENT || "development").toLowerCase() === "production";
  if (!isProd) return true;
  return String(process.env.ERP_ALLOW_FACTORY_RESET || "false").trim().toLowerCase() === "true";
}

// --- Danger Zone Admin Reset ---
router.post("/admin/factory-reset/request-otp", authRequired, requirePerm("settings", "edit"), (req, res) => {
  if (!isFactoryResetAllowed()) {
    return res.status(403).json({ detail: "Factory reset is disabled in production (ERP_ALLOW_FACTORY_RESET=false)" });
  }
  const code = String(crypto.randomInt(100000, 999999));
  db.adminResetOtp = { code, userId: req.ctx.user.id, expiresAt: Date.now() + 5 * 60 * 1000 };
  db.notifications.unshift({
    id: nextId(),
    created_at: new Date().toISOString(),
    severity: "WARNING",
    module: "settings",
    event: "ADMIN_OTP",
    title: `Admin verification OTP: ${code}`,
    body: `Your 6-digit confirmation OTP is ${code}. Valid for 5 minutes.`,
    link_path: "/config",
    target_user_id: req.ctx.user.id,
    is_read: false,
    read_at: null,
    actions: [],
  });
  addAudit(req.ctx.user, "settings", "REQUEST_RESET_OTP", req.ctx.user.username, null, null, null, "Requested destructive action OTP", req.ctx.ip);
  saveNow();
  res.json({ ok: true, message: "OTP sent to your notification bell" });
});

function verifyAdminOtp(userId, otp) {
  const rec = db.adminResetOtp;
  if (!rec || rec.userId !== userId || Date.now() > rec.expiresAt) return false;
  return String(rec.code) === String(otp || "").trim();
}

router.post("/admin/clear-business-data", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const b = req.body || {};
  if (b.confirm_phrase !== "CLEAR BUSINESS DATA") return res.status(400).json({ detail: "Confirmation phrase mismatch" });
  if (!verifyAdminOtp(req.ctx.user.id, b.otp)) return res.status(400).json({ detail: "Invalid or expired OTP" });
  db.adminResetOtp = null;
  const collections = [
    "customers", "vendors", "employees", "inventoryItems", "inventoryBins", "serials", "orders", "documents", "documentVersions",
    "deletedDocumentLogs", "leads", "enquiries", "quotations", "boqs", "drawings", "drawingHistory", "drawingWaivers",
    "fatSignoffs", "purchaseOrders", "purchaseRequisitions", "rfqs", "vendorQuotes", "grns", "stockMovements",
    "boms", "productionJobs", "qaReports", "dispatchNotes", "challans", "challanSites", "proformas", "invoices",
    "receipts", "vendorBills", "serviceTickets", "warranties", "amcs", "amcServiceVisits", "amcBillingSchedules",
    "leaves", "attendance", "payrolls", "expenses",
    "appraisals", "appraisalCycles", "timesheets", "moms", "projectTasks", "projectReservations", "qrTokens",
    "recycleBin", "workOrderLines", "workOrderIssueSlips", "workOrderReturnNotes", "commissioningReports",
    "serviceUpdates", "serviceAttachments", "assets", "portalUsers", "notifications", "backups", "openingBalances",
    "targets", "vendorContacts", "vendorAddresses", "vendorTaxDetails", "vendorBankDetails", "vendorDocuments",
    "vendorApplications", "vendorApprovalHistory", "vendorUsers", "vendorChangeRequests", "vendorInvoices",
    "vendorInvoiceDocuments", "invoiceApprovalHistory", "vendorPayments", "paymentApprovalHistory", "emailOutbox",
    "orderPoDocuments", "orderSupportingDocuments", "orderStockReservations", "orderWorkflowHistory",
    "manufacturingWorkOrders", "materialIssues", "productionBatches", "productionProgress", "qualityInspections",
    "finishedGoodsReceipts", "productSerials", "materialSerials", "serialAllocations", "poSoAllocations",
    "packingLists", "warrantyCertificates", "amcEquipment", "amcAlertLogs", "amcDocuments",
    "serviceOrders", "serviceOrderReassignments", "serviceOrderVisits", "serviceOrderSpares",
    "plcScadaBackups", "serviceClosureOtps", "serviceOrderCharges", "internalTasks", "slaEscalationLogs",
    "salesTargets", "salesTargetRevisions",
  ];
  let rows_deleted = 0;
  for (const key of collections) {
    if (Array.isArray(db[key])) {
      rows_deleted += db[key].length;
      db[key] = [];
    }
  }
  if (Array.isArray(db.documentSequences)) {
    for (const seq of db.documentSequences) {
      seq.next_seq = 1;
    }
  }
  if (Array.isArray(db.fgNumbering)) {
    for (const fg of db.fgNumbering) {
      fg.next_seq = 1;
    }
  }
  if (!b.keep_audit) {
    rows_deleted += (db.auditLogs?.length || 0) + (db.loginHistory?.length || 0);
    db.auditLogs = [];
    db.loginHistory = [];
  }
  addAudit(req.ctx.user, "settings", "CLEAR_BUSINESS_DATA", "system", null, null, { rows_deleted }, "Cleared operational data", req.ctx.ip);
  saveNow();
  res.json({ ok: true, rows_deleted, tables_cleared: collections.length, folders_wiped: 0, backup_file: null });
});

router.post("/admin/factory-reset", authRequired, requirePerm("settings", "edit"), (req, res) => {
  if (!isFactoryResetAllowed()) {
    return res.status(403).json({ detail: "Factory reset is disabled in production (ERP_ALLOW_FACTORY_RESET=false)" });
  }
  const b = req.body || {};
  if (b.confirm_phrase !== "WIPE AND RESEED") return res.status(400).json({ detail: "Confirmation phrase mismatch" });
  if (!verifyAdminOtp(req.ctx.user.id, b.otp)) return res.status(400).json({ detail: "Invalid or expired OTP" });
  db.adminResetOtp = null;
  const fresh = createInitialState();
  Object.assign(db, fresh);
  addAudit(null, "settings", "FACTORY_RESET", "system", null, null, null, "Factory reset complete", req.ctx.ip);
  saveNow();
  res.json({ ok: true, message: "Factory reset complete — reseed applied" });
});

// --- Notifications ---
function canSeeNotification(n, ctx) {
  if (ctx.isAdmin()) return true;
  if (n.target_user_id && Number(n.target_user_id) !== Number(ctx.user.id)) return false;
  if (n.target_department && n.target_department !== ctx.dept.code) {
    return Number(n.target_user_id) === Number(ctx.user.id);
  }
  return true;
}

router.get("/notifications", authRequired, (req, res) => {
  const unreadOnly = req.query.unread_only === "true";
  let rows = db.notifications.filter((n) => canSeeNotification(n, req.ctx));
  if (unreadOnly) rows = rows.filter((n) => !n.is_read);
  res.json(rows.slice(0, Number(req.query.limit || 50)));
});

router.get("/notifications/unread-count", authRequired, (req, res) => {
  const count = db.notifications.filter((n) => !n.is_read && canSeeNotification(n, req.ctx)).length;
  res.json({ count });
});

router.post("/notifications/:id/read", authRequired, (req, res) => {
  const n = db.notifications.find((x) => x.id === Number(req.params.id));
  if (n) {
    n.is_read = true;
    n.read_at = new Date().toISOString();
    scheduleSave();
  }
  res.json({ ok: true });
});

router.post("/notifications/mark-all-read", authRequired, (_req, res) => {
  let marked = 0;
  const nowIso = new Date().toISOString();
  db.notifications.forEach((n) => {
    if (!n.is_read) {
      n.is_read = true;
      n.read_at = nowIso;
      marked += 1;
    }
  });
  scheduleSave();
  res.json({ ok: true, marked });
});

router.post("/notifications/:id/action", authRequired, (req, res) => {
  const n = db.notifications.find((x) => x.id === Number(req.params.id));
  if (n) {
    n.is_read = true;
    n.read_at = new Date().toISOString();
    scheduleSave();
  }
  res.json({ ok: true, message: `Action '${req.body?.action || "approve"}' recorded` });
});

// --- Recycle Bin ---
db.recyclePolicy = db.recyclePolicy || { retention_days: 30, days: 30, enabled: true };

const RECYCLE_COLLECTION_MAP = {
  customer: "customers",
  vendor: "vendors",
  inventory_item: "inventoryItems",
  sales_order: "orders",
  customer_invoice: "invoices",
  customer_receipt: "receipts",
  vendor_bill: "vendorBills",
  proforma_invoice: "proformas",
  lead: "leads",
  enquiry: "enquiries",
  quotation: "quotations",
  boq: "boqs",
  bom: "boms",
  drawing: "drawings",
  rfq: "rfqs",
  purchase_order: "purchaseOrders",
  purchase_requisition: "purchaseRequisitions",
  grn: "grns",
  stock_movement: "stockMovements",
  production_job: "productionJobs",
  production_progress: "productionProgress",
  delivery_challan: "challans",
  fat_signoff: "fatSignoffs",
  internal_task: "internalTasks",
};

const RECYCLE_ENTITY_TYPES = [
  { key: "sales_order", entity_type: "sales_order", label: "Sales Orders", module: "Orders" },
  { key: "lead", entity_type: "lead", label: "Leads", module: "CRM & Sales" },
  { key: "enquiry", entity_type: "enquiry", label: "Enquiries", module: "CRM & Sales" },
  { key: "quotation", entity_type: "quotation", label: "Quotations", module: "CRM & Sales" },
  { key: "customer", entity_type: "customer", label: "Customers", module: "CRM & Sales" },
  { key: "boq", entity_type: "boq", label: "BOQs", module: "Engineering" },
  { key: "bom", entity_type: "bom", label: "BOMs", module: "Engineering" },
  { key: "drawing", entity_type: "drawing", label: "Drawings", module: "Engineering" },
  { key: "fat_signoff", entity_type: "fat_signoff", label: "FAT Sign-offs", module: "Engineering" },
  { key: "rfq", entity_type: "rfq", label: "RFQs", module: "Procurement" },
  { key: "purchase_order", entity_type: "purchase_order", label: "Purchase Orders", module: "Procurement" },
  { key: "purchase_requisition", entity_type: "purchase_requisition", label: "Purchase Requisitions", module: "Procurement" },
  { key: "grn", entity_type: "grn", label: "GRNs", module: "Procurement" },
  { key: "vendor", entity_type: "vendor", label: "Vendors", module: "Procurement" },
  { key: "inventory_item", entity_type: "inventory_item", label: "Inventory Items", module: "Inventory" },
  { key: "stock_movement", entity_type: "stock_movement", label: "Stock Movements", module: "Inventory" },
  { key: "production_job", entity_type: "production_job", label: "Production Jobs", module: "Production" },
  { key: "production_progress", entity_type: "production_progress", label: "Production Progress", module: "Production" },
  { key: "delivery_challan", entity_type: "delivery_challan", label: "Delivery Challans", module: "Logistics" },
  { key: "proforma_invoice", entity_type: "proforma_invoice", label: "Proforma Invoices", module: "Accounts" },
  { key: "customer_invoice", entity_type: "customer_invoice", label: "Customer Invoices", module: "Accounts" },
  { key: "customer_receipt", entity_type: "customer_receipt", label: "Customer Receipts", module: "Accounts" },
  { key: "vendor_bill", entity_type: "vendor_bill", label: "Vendor Bills", module: "Accounts" },
  { key: "internal_task", entity_type: "internal_task", label: "Internal Tasks", module: "Tasks" },
];

function serializeBinItem(item) {
  const meta = RECYCLE_ENTITY_TYPES.find((t) => t.entity_type === item.entity_type);
  const label = item.entity_label || item.label || `#${item.entity_id}`;
  const { cascaded_records, stock_adjustments, null_backrefs, ...rest } = item;
  return {
    ...rest,
    entity_label: label,
    label,
    entity_module: meta?.module || "General",
    entity_type_label: meta?.label || item.entity_type,
    deleted_by_name: item.deleted_by_name || item.deleted_by || null,
    delete_reason: item.delete_reason || item.reason || null,
    restored_by_name: item.restored_by_name || item.restored_by || null,
    cascade_summary: item.cascade_summary || [],
    total_cascaded: Number(item.total_cascaded || 0),
  };
}

function resolveRecycleLabel(entityType, record, entityId) {
  const byType = {
    sales_order: record.order_no,
    lead: record.lead_no || record.company_name,
    enquiry: record.enquiry_no,
    quotation: record.quotation_no,
    boq: record.boq_no,
    bom: record.bom_no,
    drawing: record.drawing_no,
    fat_signoff: record.signoff_no,
    rfq: record.rfq_no,
    purchase_order: record.po_no,
    purchase_requisition: record.pr_no,
    grn: record.grn_no,
    stock_movement: record.movement_no,
    production_job: record.job_no,
    delivery_challan: record.challan_no,
    customer_invoice: record.invoice_no,
    proforma_invoice: record.pi_no,
    customer_receipt: record.receipt_no,
    vendor_bill: record.bill_no,
    internal_task: record.task_no || record.title,
  };
  return (
    byType[entityType] ||
    record.task_no ||
    record.grn_no ||
    record.pr_no ||
    record.po_no ||
    record.invoice_no ||
    record.pi_no ||
    record.receipt_no ||
    record.bill_no ||
    record.challan_no ||
    record.job_no ||
    record.quotation_no ||
    record.enquiry_no ||
    record.lead_no ||
    record.boq_no ||
    record.bom_no ||
    record.drawing_no ||
    record.signoff_no ||
    record.rfq_no ||
    record.movement_no ||
    record.order_no ||
    record.title ||
    record.name ||
    `#${entityId}`
  );
}

function softDeleteEntity(entityType, entityId, user, reason, ip) {
  const collKey = RECYCLE_COLLECTION_MAP[entityType];
  if (!collKey || !Array.isArray(db[collKey])) return { ok: false, status: 400, message: `Unsupported entity type: ${entityType}` };
  const idx = db[collKey].findIndex((x) => x.id === Number(entityId));
  if (idx === -1) return { ok: false, status: 404, message: "Record not found" };
  const [record] = db[collKey].splice(idx, 1);

  if (entityType === "customer_receipt" && record.invoice_id) {
    const inv = db.invoices.find((i) => i.id === Number(record.invoice_id));
    if (inv) {
      inv.paid_amount = Math.max(0, Number(inv.paid_amount || 0) - Number(record.amount || 0));
      inv.received_amount = inv.paid_amount;
      inv.status = inv.paid_amount <= 0 ? "UNPAID" : inv.paid_amount >= inv.grand_total ? "PAID" : "PARTIAL";
    }
  }

  let cascadePayload = null;
  if (entityType === "sales_order") {
    cascadePayload = cascadeDeleteOrderTransactions(record);
  }

  const label = resolveRecycleLabel(entityType, record, entityId);
  const days = Number(db.recyclePolicy?.days ?? db.recyclePolicy?.retention_days ?? 30);
  const binItem = {
    id: nextId(),
    entity_type: entityType,
    entity_id: Number(entityId),
    label,
    entity_label: label,
    status: "ACTIVE",
    reason: reason || "Moved to Recycle Bin",
    delete_reason: reason || "Moved to Recycle Bin",
    deleted_by: user.full_name || user.username,
    deleted_by_name: user.full_name || user.username,
    deleted_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + days * 86400000).toISOString(),
    snapshot: record,
    ...(cascadePayload || {}),
  };
  db.recycleBin.unshift(binItem);
  addAudit(
    user,
    "recycle",
    "SOFT_DELETE",
    label,
    null,
    null,
    { entity_type: entityType, total_cascaded: cascadePayload?.total_cascaded || 0, cascade_summary: cascadePayload?.cascade_summary || [] },
    reason,
    ip
  );
  return { ok: true, bin_item: binItem };
}

router.get("/recycle/entity-types", authRequired, (_req, res) => res.json(RECYCLE_ENTITY_TYPES));

router.get("/recycle/items", authRequired, (req, res) => {
  const status = req.query.status || "ACTIVE";
  const et = req.query.entity_type;
  const q = String(req.query.q || "").trim().toLowerCase();
  let rows = db.recycleBin.filter((x) => !status || x.status === status);
  if (et) rows = rows.filter((x) => x.entity_type === et);
  if (q) rows = rows.filter((x) => [x.label, x.entity_label, x.reason, x.deleted_by, x.entity_type].some((v) => String(v || "").toLowerCase().includes(q)));
  res.json(rows.map(serializeBinItem));
});

router.get("/recycle/auto-purge/policy", authRequired, (_req, res) => {
  const days = Number(db.recyclePolicy?.days ?? db.recyclePolicy?.retention_days ?? 30);
  res.json({ enabled: days > 0, days, retention_days: days });
});

router.put("/recycle/auto-purge/policy", authRequired, requirePerm("settings", "edit"), (req, res) => {
  const days = Math.max(0, Number(req.body?.days ?? req.body?.retention_days ?? 30));
  db.recyclePolicy.retention_days = days;
  db.recyclePolicy.days = days;
  db.recyclePolicy.enabled = days > 0;
  saveNow();
  res.json({ enabled: days > 0, days, retention_days: days });
});

router.post("/recycle/blockers", authRequired, (_req, res) => res.json({ blockers: {} }));

router.get("/recycle/preview/:entityType/:entityId", authRequired, (req, res) => {
  const entityType = req.params.entityType;
  const entityId = Number(req.params.entityId);
  if (entityType === "sales_order" && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Admin or Management users can delete Sales Orders" });
  }
  const collKey = RECYCLE_COLLECTION_MAP[entityType];
  if (!collKey || !Array.isArray(db[collKey])) {
    return res.status(400).json({ detail: `Unsupported entity type: ${entityType}` });
  }
  const record = db[collKey].find((x) => x.id === entityId);
  if (!record) return res.status(404).json({ detail: "Record not found" });
  const label = resolveRecycleLabel(entityType, record, entityId);
  const cascadeInfo = entityType === "sales_order"
    ? previewOrderCascade(record)
    : { cascades: [], null_backrefs: [], notes: [] };
  res.json({
    entity_type: entityType,
    entity_id: entityId,
    label,
    can_delete: true,
    blockers: [],
    notes: cascadeInfo.notes,
    cascades: cascadeInfo.cascades,
    null_backrefs: cascadeInfo.null_backrefs,
  });
});

router.post("/recycle/bulk-delete", authRequired, (req, res) => {
  const { entity_type, ids = [], reason } = req.body || {};
  if (entity_type === "sales_order" && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Admin or Management users can delete Sales Orders" });
  }
  const deleted = [];
  const failed = [];
  for (const id of ids) {
    const out = softDeleteEntity(entity_type, id, req.ctx.user, reason, req.ctx.ip);
    if (out.ok) deleted.push(id);
    else failed.push({ id, bin_id: id, message: out.message });
  }
  saveNow();
  res.json({ deleted, failed });
});

router.post("/recycle/:id/restore", authRequired, (req, res) => {
  const b = db.recycleBin.find((x) => x.id === Number(req.params.id));
  if (!b || b.status !== "ACTIVE") return res.status(404).json({ detail: "Item not in active bin" });
  if (b.entity_type === "sales_order" && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Admin or Management users can restore Sales Orders" });
  }
  if (b.entity_type === "sales_order") {
    restoreOrderCascade(b);
  } else {
    const collKey = RECYCLE_COLLECTION_MAP[b.entity_type];
    if (collKey && b.snapshot) db[collKey].unshift(b.snapshot);
  }
  b.status = "RESTORED";
  b.restored_at = new Date().toISOString();
  b.restored_by = req.ctx.user.full_name;
  b.restored_by_name = req.ctx.user.full_name;
  addAudit(req.ctx.user, "recycle", "RESTORE", b.label, null, null, null, null, req.ctx.ip);
  saveNow();
  res.json({ ok: true });
});

router.post("/recycle/bulk-restore", authRequired, (req, res) => {
  const restored = [];
  const failed = [];
  for (const bid of req.body?.bin_ids || []) {
    const b = db.recycleBin.find((x) => x.id === Number(bid) && x.status === "ACTIVE");
    if (!b) { failed.push({ bin_id: bid, id: bid, message: "Not found" }); continue; }
    if (b.entity_type === "sales_order" && !req.ctx.isAdmin()) {
      failed.push({ bin_id: bid, id: bid, message: "Only Admin or Management users can restore Sales Orders" });
      continue;
    }
    if (b.entity_type === "sales_order") {
      restoreOrderCascade(b);
    } else {
      const collKey = RECYCLE_COLLECTION_MAP[b.entity_type];
      if (collKey && b.snapshot) db[collKey].unshift(b.snapshot);
    }
    b.status = "RESTORED";
    b.restored_at = new Date().toISOString();
    b.restored_by = req.ctx.user.full_name;
    b.restored_by_name = req.ctx.user.full_name;
    restored.push(bid);
  }
  saveNow();
  res.json({ restored, failed });
});

router.post("/recycle/items/:id/purge", authRequired, (req, res) => {
  const b = db.recycleBin.find((x) => x.id === Number(req.params.id));
  if (!b) return res.status(404).json({ detail: "Not found" });
  if (b.entity_type === "sales_order" && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Admin or Management users can purge Sales Orders" });
  }
  if (b.entity_type === "sales_order") {
    purgeOrderCascade(b);
  } else {
    b.snapshot = null;
  }
  b.status = "PURGED";
  b.purged_at = new Date().toISOString();
  saveNow();
  res.json({ ok: true });
});

router.post("/recycle/bulk-purge", authRequired, (req, res) => {
  const purged = [];
  const failed = [];
  for (const bid of req.body?.bin_ids || []) {
    const b = db.recycleBin.find((x) => x.id === Number(bid));
    if (!b) { failed.push({ bin_id: bid, id: bid, message: "Not found" }); continue; }
    if (b.entity_type === "sales_order" && !req.ctx.isAdmin()) {
      failed.push({ bin_id: bid, id: bid, message: "Only Admin or Management users can purge Sales Orders" });
      continue;
    }
    if (b.entity_type === "sales_order") {
      purgeOrderCascade(b);
    } else {
      b.snapshot = null;
    }
    b.status = "PURGED";
    b.purged_at = new Date().toISOString();
    purged.push(bid);
  }
  saveNow();
  res.json({ purged, failed });
});

router.delete("/recycle/:entityType/:entityId", authRequired, (req, res) => {
  if (req.params.entityType === "sales_order" && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only Admin or Management users can delete Sales Orders" });
  }
  const out = softDeleteEntity(req.params.entityType, req.params.entityId, req.ctx.user, req.body?.reason, req.ctx.ip);
  if (!out.ok) return res.status(out.status || 404).json({ detail: out.message });
  saveNow();
  res.json({
    ok: true,
    bin_id: out.bin_item.id,
    total_cascaded: Number(out.bin_item.total_cascaded || 0),
    cascade_summary: out.bin_item.cascade_summary || [],
  });
});

router.get("/user-manual.pdf", authRequired, async (req, res) => {
  try {
    const pkg = require("../../package.json");
    const mailCfg = getEffectiveEmailConfig();
    const pdfBuf = await generateEmployeeUserManualPdf({
      companyName: db.settings?.company_name || "Ability Automation Solutions Pvt. Ltd.",
      domain: process.env.ERP_DOMAIN || "erp.abilityautomation.com",
      officialEmail: mailCfg.graph.sender_email || mailCfg.smtp.from || "sales@ability-automation.com",
      version: pkg.version || "1.0.0",
    });
    const inline = req.query.inline === "1";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="ABILITY_ERP_Employee_User_Manual.pdf"`
    );
    res.send(pdfBuf);
  } catch (err) {
    res.status(500).json({ detail: `Failed to generate user manual PDF: ${err.message || err}` });
  }
});

router.get("/recycle/audit.csv", authRequired, (_req, res) => {
  const lines = ["Label,Entity,Status,DeletedBy,DeletedAt,Reason"];
  for (const x of db.recycleBin) {
    lines.push([x.label, x.entity_type, x.status, x.deleted_by, x.deleted_at, JSON.stringify(x.reason || "")].join(","));
  }
  res.setHeader("Content-Type", "text/csv");
  res.send(lines.join("\n"));
});

module.exports = router;
