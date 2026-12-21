"use strict";

require("../server/configEnv");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const rawStorageEnv = String(process.env.ERP_STORAGE_ROOT || process.env.STORAGE_ROOT || "").trim();
const STORAGE_ROOT = path.resolve(
  rawStorageEnv && !/^\d+$/.test(rawStorageEnv) ? rawStorageEnv : path.join(process.cwd(), "ABILITY_ERP_DATA")
);
const STATE_FILE = path.join(STORAGE_ROOT, "database", "ability_erp_state.json");

function resetAdminInStateFile() {
  if (!fs.existsSync(STATE_FILE)) {
    console.error("ERP state file not found:", STATE_FILE);
    process.exit(1);
  }
  const raw = fs.readFileSync(STATE_FILE, "utf8");
  const state = JSON.parse(raw);
  const users = Array.isArray(state.users) ? state.users : [];
  const admin = users.find((u) => String(u.username || "").toLowerCase() === "admin");
  if (!admin) {
    console.error("Admin user not found in state file.");
    process.exit(1);
  }

  admin.failed_attempts = 0;
  admin.locked_until = null;
  admin.is_active = true;
  admin.password_hash = null;
  admin.password_reset_pending = true;
  admin.must_change_password = false;

  if (Array.isArray(state.sessions)) {
    state.sessions = state.sessions.map(([sid, sess]) =>
      sess && sess.userId === admin.id ? [sid, { ...sess, revoked: true }] : [sid, sess]
    );
  }

  state.auditLogs = Array.isArray(state.auditLogs) ? state.auditLogs : [];
  const prevHash = state.auditLogs[0]?.entry_hash || "GENESIS";
  const createdAt = new Date().toISOString();
  const nextId = Number(state.nextId || 1) + 1;
  state.nextId = nextId;
  const entryHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ prevHash, createdAt, username: "system", module: "auth", eventType: "ADMIN_ACCESS_RESET", recordId: admin.username }))
    .digest("hex")
    .slice(0, 24);

  state.auditLogs.unshift({
    id: nextId,
    created_at: createdAt,
    username: "system",
    department: "ITA",
    module: "auth",
    event_type: "ADMIN_ACCESS_RESET",
    record_id: admin.username,
    order_no: null,
    previous_value: null,
    new_value: JSON.stringify({ unlocked: true, password_reset_pending: true }),
    ip_address: "127.0.0.1",
    device_info: "CLI",
    remarks: "Admin lockout cleared and password reset prepared for one-time claim",
    prev_hash: prevHash,
    entry_hash: entryHash,
  });

  const tmpFile = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state), "utf8");
  fs.renameSync(tmpFile, STATE_FILE);
  console.log(`Admin account unlocked and reset for one-time password setup (${STATE_FILE}).`);
}

resetAdminInStateFile();
