"use strict";

const crypto = require("crypto");
const { db, scheduleSave } = require("./store");

const IS_PROD = String(process.env.ERP_ENVIRONMENT || "development").toLowerCase() === "production";
const JWT_SECRET = (() => {
  const configured = String(process.env.JWT_SECRET || "").trim();
  if (configured && configured !== "ability-erp-local-secret-change-me" && configured.length >= 16) {
    return configured;
  }
  if (IS_PROD) {
    console.warn("WARNING: JWT_SECRET is missing or too short in production; generating ephemeral signing key.");
  }
  return crypto.randomBytes(32).toString("hex");
})();

function b64u(buf) {
  return Buffer.from(buf).toString("base64url");
}

function signToken(payload, expiresMinutes = 720) {
  const header = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const exp = Math.floor(Date.now() / 1000) + expiresMinutes * 60;
  const body = b64u(JSON.stringify({ ...payload, exp }));
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("Invalid token");
  const [header, body, sig] = parts;
  const expected = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    throw new Error("Invalid signature");
  }
  const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (data.exp && data.exp < Math.floor(Date.now() / 1000)) throw new Error("Token expired");
  return data;
}

function deptById(id) {
  return db.departments.find((d) => d.id === Number(id)) || db.departments[0];
}

function roleById(id) {
  return db.roles.find((r) => r.id === Number(id)) || db.roles[0];
}

function userById(id) {
  return db.users.find((u) => u.id === Number(id));
}

function custById(id) {
  return db.customers.find((c) => c.id === Number(id));
}

function userBrief(id) {
  const u = userById(id);
  if (!u) return null;
  const d = deptById(u.department_id);
  return { id: u.id, username: u.username, full_name: u.full_name, department: d ? d.code : null };
}

function mePayload(u) {
  const dept = deptById(u.department_id);
  const role = roleById(u.role_id);
  return {
    id: u.id,
    username: u.username,
    full_name: u.full_name,
    employee_code: u.employee_code,
    designation: u.designation,
    email: u.email,
    department: {
      id: dept.id,
      code: dept.code,
      name: dept.name,
      data_scope: dept.data_scope,
      commercial_access: dept.commercial_access,
    },
    role: { id: role.id, name: role.name, level: role.level },
    permissions: [...(role.permissions || [])].sort(),
    must_change_password: !!u.must_change_password,
    can_change_password: true,
    mfa_enabled: !!u.mfa_enabled,
    last_login_at: u.last_login_at,
    session_timeout_minutes: parseInt(db.settings.session_timeout_minutes || "30", 10),
    company_name: db.settings.company_name,
  };
}

function seesCommercials(ctx) {
  return !!ctx?.dept?.commercial_access;
}

function visibleOrders(ctx) {
  if (ctx.dept.data_scope === "ALL" || ctx.dept.data_scope === "ALL_ORDERS") return db.orders;
  return db.orders.filter(
    (o) =>
      (Array.isArray(o.departments) && o.departments.includes(ctx.dept.code)) ||
      o.current_department === ctx.dept.code ||
      o.assigned_department === ctx.dept.code ||
      o.created_by === ctx.user.id ||
      o.sales_owner_id === ctx.user.id ||
      o.project_manager_id === ctx.user.id ||
      o.current_responsible_user_id === ctx.user.id ||
      o.service_manager_id === ctx.user.id ||
      o.assigned_engineer_id === ctx.user.id
  );
}

function isAdminUser(ctx) {
  return ["System Administrator", "Managing Director"].includes(ctx.role.name) || ctx.dept.code === "ITA" || ctx.dept.code === "MGT";
}

function authRequired(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!token) return res.status(401).json({ detail: "Not authenticated" });

  try {
    const data = verifyToken(token);
    if (data.typ !== "session") return res.status(401).json({ detail: "Invalid session token" });
    const sess = db.sessions.get(data.sid);
    if (!sess || sess.revoked) return res.status(401).json({ detail: "Session ended. Please sign in again." });
    const timeoutMins = parseInt(db.settings.session_timeout_minutes || "30", 10);
    if (sess.lastSeenAt && Date.now() - sess.lastSeenAt > timeoutMins * 60 * 1000) {
      sess.revoked = true;
      scheduleSave();
      return res.status(401).json({ detail: "Session expired due to inactivity. Please sign in again." });
    }
    const u = userById(data.uid);
    if (!u || !u.is_active) return res.status(401).json({ detail: "Account disabled or missing" });
    if (u.locked_until && new Date(u.locked_until).getTime() > Date.now()) {
      return res.status(423).json({ detail: "Account is temporarily locked. Contact IT/Admin." });
    }

    // Enforce forced password rotation everywhere except auth self-service & health
    const allowedWhenTempPw = ["/auth/me", "/auth/logout", "/auth/change-password", "/health"];
    if (u.must_change_password && !allowedWhenTempPw.includes(req.path)) {
      return res.status(403).json({ detail: "Please change your temporary password before continuing." });
    }

    sess.lastSeenAt = Date.now();
    const role = roleById(u.role_id);
    const dept = deptById(u.department_id);
    req.ctx = {
      user: u,
      dept,
      role,
      sessionId: data.sid,
      ip: req.ip || req.socket?.remoteAddress || "127.0.0.1",
      can: (mod, act) => isAdminUser({ role, dept }) || (role.permissions || []).includes(`${mod}.${act}`),
      isAdmin: () => isAdminUser({ role, dept }),
    };
    return next();
  } catch {
    return res.status(401).json({ detail: "Session expired. Please sign in again." });
  }
}

function requirePerm(mod, act) {
  return (req, res, next) => {
    if (!req.ctx) return res.status(401).json({ detail: "Not authenticated" });
    if (!req.ctx.can(mod, act)) {
      return res.status(403).json({ detail: `Permission denied: requires ${mod}.${act}` });
    }
    return next();
  };
}

function validatePasswordStrength(pw) {
  const s = String(pw || "");
  if (s.length < 8) return "Password must be at least 8 characters";
  if (!/[A-Z]/.test(s) || !/[a-z]/.test(s)) return "Password must include upper and lower case letters";
  if (!/\d/.test(s)) return "Password must include at least one digit";
  if (!/[^A-Za-z0-9]/.test(s)) return "Password must include at least one special character";
  return null;
}

module.exports = {
  signToken,
  verifyToken,
  deptById,
  roleById,
  userById,
  custById,
  userBrief,
  mePayload,
  seesCommercials,
  visibleOrders,
  authRequired,
  requirePerm,
  validatePasswordStrength,
};
