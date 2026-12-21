"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..");

const REQUIRED_INSTALLER_FILES = [
  "INSTALL_ABILITY_ERP.bat",
  "UPDATE_ABILITY_ERP.bat",
  "install.ps1",
  "configure_database.ps1",
  "configure_iis.ps1",
  "configure_environment.ps1",
  "start_ability_erp.ps1",
  "backup_database.ps1",
  "restore_database.ps1",
  "update_ability_erp.ps1",
  "uninstall_ability_erp.ps1",
  "README_INSTALLATION.md",
  "PRODUCTION_READINESS_AUDIT.md",
  ".env.example",
  "scripts/provision-admin.js",
  "scripts/build-production-installer.js",
];

test("All required Windows Server 2022 production installer files exist with zero hardcoded secrets", () => {
  for (const rel of REQUIRED_INSTALLER_FILES) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing required deliverable: ${rel}`);
    const body = fs.readFileSync(abs, "utf8");
    assert.ok(body.trim().length > 100, `Deliverable ${rel} appears empty or stubbed`);
    assert.doesNotMatch(body, /(?:MSSQL_PASSWORD|JWT_SECRET|ADMIN_PASSWORD)\s*=\s*['"]?(?![${])[A-Za-z0-9!@#%^&*]{12,}['"]?(?!\s*$)/m, `Hardcoded secret found in ${rel}`);
  }

  const installPs1 = fs.readFileSync(path.join(ROOT, "install.ps1"), "utf8");
  assert.match(installPs1, /erp\.abilityautomation\.com/);
  assert.match(installPs1, /Read-ConfirmedSecurePassword/);
  assert.match(installPs1, /INSTALLATION_REPORT_/);
  assert.match(installPs1, /PASS/);
  assert.match(installPs1, /WARNING/);
  assert.match(installPs1, /FAIL/);

  const dbPs1 = fs.readFileSync(path.join(ROOT, "configure_database.ps1"), "utf8");
  assert.match(dbPs1, /DB_ID\(@dbName\)/);
  assert.match(dbPs1, /pre_upgrade/);
  assert.match(dbPs1, /db_datareader/);
  assert.match(dbPs1, /db_datawriter/);
  assert.doesNotMatch(dbPs1, /DROP\s+DATABASE/i);

  const iisPs1 = fs.readFileSync(path.join(ROOT, "configure_iis.ps1"), "utf8");
  assert.match(iisPs1, /erp\.abilityautomation\.com/);
  assert.match(iisPs1, /maxAllowedContentLength="104857600"/);
  assert.match(iisPs1, /HTTP_X_FORWARDED_PROTO/);

  const updPs1 = fs.readFileSync(path.join(ROOT, "update_ability_erp.ps1"), "utf8");
  assert.match(updPs1, /pre_upgrade/);
  assert.match(updPs1, /code_rollback_/);
  assert.match(updPs1, /migrator\.js/);

  const uninstPs1 = fs.readFileSync(path.join(ROOT, "uninstall_ability_erp.ps1"), "utf8");
  assert.match(uninstPs1, /WILL NOT BE TOUCHED/i);
  assert.doesNotMatch(uninstPs1, /DROP\s+DATABASE/i);

  const envExample = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  assert.match(envExample, /^ERP_DOMAIN=erp\.abilityautomation\.com$/m);
  assert.match(envExample, /^BACKUP_DIR=D:\\ABILITY_ERP\\Backups$/m);
  assert.match(envExample, /^LOG_DIR=D:\\ABILITY_ERP\\Logs$/m);
  assert.match(envExample, /^SMTP_HOST=smtp\.office365\.com$/m);
  assert.match(envExample, /^SMTP_PORT=587$/m);
  assert.match(envExample, /^SMTP_USER=sales@ability-automation\.com$/m);
  assert.match(envExample, /^SMTP_FROM=sales@ability-automation\.com$/m);
  assert.match(envExample, /^SMTP_ENCRYPTION=STARTTLS$/m);
  assert.match(envExample, /^MS_GRAPH_SENDER_EMAIL=sales@ability-automation\.com$/m);
  assert.match(envExample, /^MS_GRAPH_CLIENT_SECRET=$/m);
  assert.match(envExample, /^SMTP_PASSWORD=$/m);

  const gitignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.match(gitignore, /^!\.env\.example$/m);
  assert.match(gitignore, /^ABILITY_ERP_PRODUCTION_INSTALLER\.zip$/m);
});

test("scripts/provision-admin.js hashes initial admin password cleanly and never overwrites existing production admin", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ability-erp-prov-"));
  try {
    const env = {
      ...process.env,
      DB_DIALECT: "json",
      ERP_STORAGE_ROOT: tmpDir,
      STORAGE_ROOT: tmpDir,
      ERP_INITIAL_ADMIN_USERNAME: "erpadmin",
      ERP_INITIAL_ADMIN_FULLNAME: "Ability Production Admin",
      ERP_INITIAL_ADMIN_EMAIL: "admin@abilityautomation.com",
      ERP_INITIAL_ADMIN_PASSWORD: "ProdAdmin#2026!",
    };

    const out1 = execFileSync(process.execPath, [path.join(ROOT, "scripts/provision-admin.js")], {
      cwd: ROOT,
      env,
      encoding: "utf8",
    });
    assert.match(out1, /(Initial administrator|Created administrator) 'erpadmin'/);

    const stateFile = path.join(tmpDir, "database", "ability_erp_state.json");
    assert.ok(fs.existsSync(stateFile));
    const state1 = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    const adm1 = state1.users.find((u) => u.username === "erpadmin");
    assert.ok(adm1, "Provisioned admin user should exist");
    assert.ok(adm1.password_hash && adm1.password_hash.startsWith("$2"), "Password must be bcrypt-hashed");
    const firstHash = adm1.password_hash;

    // Re-running with a different password must NEVER overwrite existing admin password
    const out2 = execFileSync(process.execPath, [path.join(ROOT, "scripts/provision-admin.js")], {
      cwd: ROOT,
      env: { ...env, ERP_INITIAL_ADMIN_PASSWORD: "DifferentPass#999!" },
      encoding: "utf8",
    });
    assert.match(out2, /preserved without modification/i);
    const state2 = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    const adm2 = state2.users.find((u) => u.username === "erpadmin");
    assert.equal(adm2.password_hash, firstHash, "Existing admin password hash must remain unchanged");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ABILITY_ERP_PRODUCTION_INSTALLER.zip exists, contains all deliverables, and excludes secrets & live data", () => {
  const zipPath = path.join(ROOT, "ABILITY_ERP_PRODUCTION_INSTALLER.zip");
  assert.ok(fs.existsSync(zipPath), "ABILITY_ERP_PRODUCTION_INSTALLER.zip must be generated");

  const listOut = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  const entries = new Set(listOut.split(/\r?\n/).filter(Boolean));

  for (const reqFile of [
    ...REQUIRED_INSTALLER_FILES,
    "server.js",
    "package.json",
    "frontend/build/index.html",
    "deploy/windows/service/AbilityERPService.cs",
    "server/db/migrator.js",
    "PACKAGE_MANIFEST.json",
  ]) {
    assert.ok(entries.has(reqFile), `ZIP missing required file: ${reqFile}`);
  }

  for (const entry of entries) {
    assert.ok(!entry.startsWith("node_modules/"), `ZIP must not include node_modules: ${entry}`);
    assert.ok(!entry.startsWith("ABILITY_ERP_DATA/"), `ZIP must not include live ABILITY_ERP_DATA: ${entry}`);
    assert.ok(!entry.startsWith(".git/"), `ZIP must not include .git: ${entry}`);
    assert.ok(entry !== ".env" && !entry.endsWith("/.env"), `ZIP must not include real .env secrets: ${entry}`);
  }
});
