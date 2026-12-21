"use strict";

require("../server/configEnv");
const bcrypt = require("bcryptjs");
const { ensureDirs, initDatabase, flushDatabase, db, nextId, addAudit } = require("../server/store");
const { validatePasswordStrength } = require("../server/security");
const { closePool } = require("../server/db/mssqlClient");

async function main() {
  const rawUsername = String(process.env.ERP_INITIAL_ADMIN_USERNAME || "admin").trim().toLowerCase();
  const fullName = String(process.env.ERP_INITIAL_ADMIN_FULLNAME || "System Administrator").trim();
  const email = String(process.env.ERP_INITIAL_ADMIN_EMAIL || "admin@abilityautomation.com").trim().toLowerCase();
  const password = String(process.env.ERP_INITIAL_ADMIN_PASSWORD || "");

  if (!/^[a-z0-9._-]{3,40}$/i.test(rawUsername)) {
    console.error("[PROVISION-ADMIN] Invalid admin username. Use 3-40 alphanumeric/dot/underscore/hyphen characters.");
    process.exit(1);
  }
  if (!password) {
    console.log("[PROVISION-ADMIN] No initial admin password supplied — leaving existing account state untouched.");
    process.exit(0);
  }
  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    console.error("[PROVISION-ADMIN] Password policy error:", pwErr);
    process.exit(1);
  }

  ensureDirs();
  const info = await initDatabase();

  const existingByName = (db.users || []).find(
    (u) => String(u.username || "").trim().toLowerCase() === rawUsername
  );
  const defaultAdmin = (db.users || []).find(
    (u) => String(u.username || "").trim().toLowerCase() === "admin"
  );

  // Never overwrite an already-configured production administrator password.
  // A fresh-install seed triggered with ERP_INITIAL_ADMIN_PASSWORD has must_change_password=true.
  const isAlreadyConfiguredProdAdmin = Boolean(
    existingByName && existingByName.password_hash && !existingByName.must_change_password
  );
  if (isAlreadyConfiguredProdAdmin) {
    console.log(
      `[PROVISION-ADMIN] Existing administrator '${existingByName.username}' already has a password configured (${info.dialect}:${info.database_name}) — preserved without modification.`
    );
    await closePool();
    process.exit(0);
  }
  if (!existingByName && defaultAdmin && defaultAdmin.password_hash) {
    // Check if an additional admin should be created safely without touching existing default admin
    const itDept = (db.departments || []).find((d) => String(d.code || "").toUpperCase() === "ITA") || db.departments?.[0];
    const adminRole =
      (db.roles || []).find((r) => /admin/i.test(String(r.name || ""))) ||
      (db.roles || []).find((r) => r.department_id === itDept?.id) ||
      db.roles?.[0];
    const newAdmin = {
      id: nextId(),
      employee_code: `ADM-${String(nextId()).padStart(3, "0")}`,
      username: rawUsername,
      full_name: fullName || rawUsername,
      email: email || null,
      department_id: itDept ? itDept.id : 1,
      role_id: adminRole ? adminRole.id : 1,
      password_hash: bcrypt.hashSync(password, 10),
      mfa_enabled: false,
      mfa_secret: null,
      must_change_password: false,
      password_reset_pending: false,
      failed_attempts: 0,
      locked_until: null,
      is_active: true,
      created_at: new Date().toISOString(),
      last_login_at: null,
    };
    db.users.push(newAdmin);
    addAudit(newAdmin, "auth", "ADMIN_PROVISIONED", newAdmin.username, null, null, null, "Initial installer administrator provisioned", "127.0.0.1");
    await flushDatabase();
    console.log(`[PROVISION-ADMIN] Created administrator '${newAdmin.username}' (${info.dialect}:${info.database_name}).`);
    await closePool();
    process.exit(0);
  }

  // Fresh install: configure primary admin account cleanly
  const target = existingByName || defaultAdmin;
  if (!target) {
    console.error("[PROVISION-ADMIN] Base administrator record not found in initialized store.");
    await closePool();
    process.exit(1);
  }

  target.username = rawUsername;
  target.full_name = fullName || target.full_name || "System Administrator";
  target.email = email || target.email;
  target.password_hash = bcrypt.hashSync(password, 10);
  target.password_reset_pending = false;
  target.must_change_password = false;
  target.failed_attempts = 0;
  target.locked_until = null;
  target.is_active = true;

  addAudit(target, "auth", "ADMIN_PROVISIONED", target.username, null, null, null, "Initial production administrator configured by installer", "127.0.0.1");
  await flushDatabase();
  console.log(`[PROVISION-ADMIN] Initial administrator '${target.username}' configured (${info.dialect}:${info.database_name}).`);
  await closePool();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[PROVISION-ADMIN] ERROR:", err.message || err);
  await closePool().catch(() => {});
  process.exit(1);
});
