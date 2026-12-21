"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  validateSafeSqlIdentifier,
  splitSqlBatches,
  getMssqlConfig,
} = require("./db/mssqlClient");
const {
  loadMigrationFiles,
  validateMigrationSafety,
  runMigrations,
} = require("./db/migrator");
const { resolveCandidateEnvFiles } = require("./configEnv");

test("validateSafeSqlIdentifier allows valid identifiers and blocks SQL injection", () => {
  assert.equal(validateSafeSqlIdentifier("ABILITY_ERP"), "ABILITY_ERP");
  assert.equal(validateSafeSqlIdentifier("ability_erp_app"), "ability_erp_app");
  assert.throws(() => validateSafeSqlIdentifier("ABILITY_ERP; DROP DATABASE master;--"), /Unsafe SQL identifier/);
  assert.throws(() => validateSafeSqlIdentifier("1bad"), /Unsafe SQL identifier/);
});

test("splitSqlBatches splits T-SQL GO batches accurately", () => {
  const batches = splitSqlBatches("SELECT 1;\r\nGO\r\nCREATE TABLE a (id INT);\n  go  \nSELECT 2;");
  assert.equal(batches.length, 3);
  assert.equal(batches[0], "SELECT 1;");
  assert.equal(batches[1], "CREATE TABLE a (id INT);");
  assert.equal(batches[2], "SELECT 2;");
});

test("getMssqlConfig reads settings from env without hardcoded secrets", () => {
  const cfg = getMssqlConfig({
    server: "172.50.50.250",
    database: "ABILITY_ERP",
    user: "ability_erp_app",
    password: "",
    instanceName: "MSSQLSERVER",
  });
  assert.equal(cfg.server, "172.50.50.250");
  assert.equal(cfg.database, "ABILITY_ERP");
  assert.equal(cfg.port, 1433);
  assert.equal(cfg.options.instanceName, undefined);
  assert.equal(cfg.password, "");
});

test("loadMigrationFiles loads version-controlled SQL migrations safely without destructive DDL", () => {
  const migrations = loadMigrationFiles();
  assert.ok(migrations.length >= 4, "Expected at least 4 SQL Server migrations");
  assert.equal(migrations[0].version, "001");
  assert.equal(migrations[1].version, "002");
  assert.equal(migrations[2].version, "003");
  assert.equal(migrations[3].version, "004");
  for (const m of migrations) {
    assert.ok(m.batches.length >= 2, `${m.name} should contain multiple GO batches`);
    assert.match(m.checksum, /^[a-f0-9]{64}$/);
  }
  assert.throws(() => validateMigrationSafety("DROP TABLE dbo.users;", "bad.sql"), /Unsafe destructive DDL/);
  assert.throws(() => validateMigrationSafety("DROP DATABASE ABILITY_ERP;", "bad.sql"), /Unsafe destructive DDL/);
  assert.throws(() => validateMigrationSafety("TRUNCATE TABLE dbo.orders;", "bad.sql"), /Unsafe destructive DDL/);
});

test("runMigrations is repeatable, idempotent, and protects applied checksums", async () => {
  const appliedRows = [];
  let executedBatches = 0;

  const mockPool = {
    request() {
      const inputs = {};
      return {
        input(k, v) {
          inputs[k] = v;
          return this;
        },
        async query(sqlText) {
          if (/SELECT OBJECT_ID\(N'dbo\.schema_migrations'/i.test(sqlText)) {
            return { recordset: [{ obj_id: 1 }] };
          }
          if (/SELECT version, name, checksum/i.test(sqlText)) {
            return { recordset: appliedRows.map((r) => ({ ...r })) };
          }
          if (/INSERT INTO dbo\.schema_migrations/i.test(sqlText)) {
            if (!appliedRows.some((r) => r.version === inputs.version)) {
              appliedRows.push({
                version: inputs.version,
                name: inputs.name,
                checksum: inputs.checksum,
                applied_at: new Date().toISOString(),
              });
            }
            return { recordset: [] };
          }
          if (/IF OBJECT_ID\(N'dbo\.schema_migrations', N'U'\) IS NULL/i.test(sqlText) && /CREATE TABLE dbo\.schema_migrations/i.test(sqlText) && !/erp_state_snapshots/i.test(sqlText)) {
            return { recordset: [] };
          }
          executedBatches += 1;
          return { recordset: [] };
        },
      };
    },
  };

  const firstRun = await runMigrations({ pool: mockPool });
  assert.ok(firstRun.appliedNow.length >= 2);
  assert.equal(firstRun.skipped.length, 0);
  assert.ok(executedBatches > 0);

  const batchesBeforeSecondRun = executedBatches;
  const secondRun = await runMigrations({ pool: mockPool });
  assert.equal(secondRun.appliedNow.length, 0);
  assert.equal(secondRun.skipped.length, firstRun.total);
  assert.equal(executedBatches, batchesBeforeSecondRun);

  // Tamper checksum to verify safety guard rejects modified migration history
  appliedRows[0].checksum = "0".repeat(64);
  await assert.rejects(() => runMigrations({ pool: mockPool }), /checksum mismatch/i);
});

test("configEnv prefers external data config/.env separate from app code", () => {
  const prev = process.env.ERP_STORAGE_ROOT;
  process.env.ERP_STORAGE_ROOT = path.resolve("ABILITY_ERP_DATA");
  try {
    const candidates = resolveCandidateEnvFiles();
    assert.ok(candidates.some((p) => p.endsWith(path.join("ABILITY_ERP_DATA", "config", ".env"))));
  } finally {
    if (prev === undefined) delete process.env.ERP_STORAGE_ROOT;
    else process.env.ERP_STORAGE_ROOT = prev;
  }
});

test("Windows deployment scripts enforce security, paths, least-privilege, and non-destructive guarantees", () => {
  const root = path.resolve(__dirname, "..");
  const ps1 = fs.readFileSync(path.join(root, "deploy/windows/launcher/AbilityERP.ps1"), "utf8");
  const sqlInit = fs.readFileSync(path.join(root, "deploy/windows/sql/01_create_database_and_login.sql"), "utf8");
  const uninstallBat = fs.readFileSync(path.join(root, "UNINSTALL_ABILITY_ERP.bat"), "utf8");
  const backupPs1 = fs.readFileSync(path.join(root, "deploy/windows/scripts/Backup-AbilityERP.ps1"), "utf8");
  const svcCs = fs.readFileSync(path.join(root, "deploy/windows/service/AbilityERPService.cs"), "utf8");

  assert.match(ps1, /E:\\ABILITY_ERP/);
  assert.match(ps1, /E:\\ABILITY_ERP_DATA/);
  assert.match(ps1, /172\.50\.50\.250/);
  assert.match(ps1, /3\\\.12\\\./);
  assert.match(ps1, /LocalPort \$cfg\.Port/);
  assert.doesNotMatch(ps1, /LocalPort 1433\s+-Action Allow/i);
  assert.match(ps1, /function ConvertTo-Win32Arg/);
  assert.match(ps1, /function Invoke-Sc/);
  assert.match(ps1, /NT SERVICE\\\$ServiceName/);
  assert.match(ps1, /sidtype/);
  assert.match(ps1, /failureflag/);
  assert.doesNotMatch(ps1, /& sc\.exe .*Out-Null/);

  assert.match(sqlInit, /db_datareader/);
  assert.match(sqlInit, /db_datawriter/);
  assert.match(sqlInit, /DROP MEMBER \[ability_erp_app\]/);
  assert.doesNotMatch(sqlInit, /ALTER ROLE \[db_owner\] ADD MEMBER/i);

  assert.match(uninstallBat, /will NOT be touched/i);
  assert.match(backupPs1, /RESTORE VERIFYONLY/);
  assert.match(svcCs, /ServiceBase\.Run/);
  assert.match(svcCs, /CloseWriters/);
  assert.match(svcCs, /req\.Proxy = null/);
  assert.match(svcCs, /AutoLog = false/);

  const prodTpl = fs.readFileSync(path.join(root, "deploy/windows/env_templates/backend.env.production.template"), "utf8");
  for (const key of [
    "ERP_ENVIRONMENT=",
    "ERP_ALLOW_FACTORY_RESET=",
    "ERP_SERVER_ADDRESS=",
    "HOST=",
    "APP_PORT=",
    "ERP_ALLOWED_NETWORK=",
    "ERP_STORAGE_ROOT=",
    "STORAGE_ROOT=",
    "BACKUP_DIR=",
    "LOG_DIR=",
    "BACKUP_KEEP=",
    "DB_DIALECT=",
    "MSSQL_SERVER=",
    "MSSQL_PORT=",
    "MSSQL_INSTANCE=",
    "MSSQL_DATABASE=",
    "MSSQL_USER=",
    "MSSQL_PASSWORD=",
    "MSSQL_ENCRYPT=",
    "MSSQL_TRUST_SERVER_CERT=",
    "JWT_SECRET=",
    "VENDOR_DATA_KEY=",
    "WEBHOOK_CRON_SECRET=",
    "ERP_INITIAL_ADMIN_PASSWORD=",
  ]) {
    assert.ok(prodTpl.includes(key), `Production template missing ${key}`);
  }
  assert.doesNotMatch(prodTpl, /GEMINI|AI_STUDIO|GOOGLE_/i);
});

test("qrHelper uses ERP_SERVER_ADDRESS fallback origin when request host is absent", () => {
  const { resolveRequestOrigin } = require("./qrHelper");
  const prevAddr = process.env.ERP_SERVER_ADDRESS;
  const prevPort = process.env.APP_PORT;
  try {
    process.env.ERP_SERVER_ADDRESS = "172.50.50.250";
    process.env.APP_PORT = "3000";
    assert.equal(resolveRequestOrigin(null), "http://172.50.50.250:3000");
  } finally {
    if (prevAddr === undefined) delete process.env.ERP_SERVER_ADDRESS;
    else process.env.ERP_SERVER_ADDRESS = prevAddr;
    if (prevPort === undefined) delete process.env.APP_PORT;
    else process.env.APP_PORT = prevPort;
  }
});

test("isMssqlEnabled requires DB_DIALECT=mssql and ignores numeric instanceName", () => {
  const { isMssqlEnabled } = require("./db/mssqlClient");
  const prevDialect = process.env.DB_DIALECT;
  const prevServer = process.env.MSSQL_SERVER;
  const prevDb = process.env.MSSQL_DATABASE;
  try {
    delete process.env.DB_DIALECT;
    process.env.MSSQL_SERVER = "localhost";
    process.env.MSSQL_DATABASE = "ABILITY_ERP";
    assert.equal(isMssqlEnabled(), false);

    process.env.DB_DIALECT = "mssql";
    assert.equal(isMssqlEnabled(), true);

    const numericInstCfg = getMssqlConfig({ instanceName: "3673", port: "1433" });
    assert.equal(numericInstCfg.options.instanceName, undefined);
    assert.equal(numericInstCfg.port, 1433);
  } finally {
    if (prevDialect === undefined) delete process.env.DB_DIALECT;
    else process.env.DB_DIALECT = prevDialect;
    if (prevServer === undefined) delete process.env.MSSQL_SERVER;
    else process.env.MSSQL_SERVER = prevServer;
    if (prevDb === undefined) delete process.env.MSSQL_DATABASE;
    else process.env.MSSQL_DATABASE = prevDb;
  }
});

test("initSqlStore falls back cleanly to JSON store in non-production preview when MSSQL is unreachable", async () => {
  const { initSqlStore, getDbHealth } = require("./db/sqlSync");
  const { createInitialState } = require("./data");
  const prevEnv = process.env.ERP_ENVIRONMENT;
  const prevDialect = process.env.DB_DIALECT;
  const prevServer = process.env.MSSQL_SERVER;
  const prevPort = process.env.MSSQL_PORT;
  const prevUser = process.env.MSSQL_USER;
  const prevPw = process.env.MSSQL_PASSWORD;
  const prevTimeout = process.env.MSSQL_CONN_TIMEOUT_MS;
  try {
    process.env.ERP_ENVIRONMENT = "development";
    process.env.DB_DIALECT = "mssql";
    process.env.MSSQL_SERVER = "127.0.0.1";
    process.env.MSSQL_PORT = "1443";
    process.env.MSSQL_USER = "ability_erp_app";
    process.env.MSSQL_PASSWORD = "DummyTestPassword1!";
    process.env.MSSQL_CONN_TIMEOUT_MS = "400";

    const fakeDb = createInitialState();
    const res = await initSqlStore(fakeDb, {
      hydrateState: (p, d) => ({ ...d, ...p }),
      createInitialState,
      ensureExtendedCollections: (s) => s,
      jsonStateFilePath: null,
    });
    assert.equal(res.dialect, "json");
    assert.equal(res.connected, true);
    assert.equal(res.fallback_from_mssql, true);
    const health = await getDbHealth();
    assert.equal(health.dialect, "json");
    assert.equal(health.connected, true);
  } finally {
    if (prevEnv === undefined) delete process.env.ERP_ENVIRONMENT;
    else process.env.ERP_ENVIRONMENT = prevEnv;
    if (prevDialect === undefined) delete process.env.DB_DIALECT;
    else process.env.DB_DIALECT = prevDialect;
    if (prevServer === undefined) delete process.env.MSSQL_SERVER;
    else process.env.MSSQL_SERVER = prevServer;
    if (prevPort === undefined) delete process.env.MSSQL_PORT;
    else process.env.MSSQL_PORT = prevPort;
    if (prevUser === undefined) delete process.env.MSSQL_USER;
    else process.env.MSSQL_USER = prevUser;
    if (prevPw === undefined) delete process.env.MSSQL_PASSWORD;
    else process.env.MSSQL_PASSWORD = prevPw;
    if (prevTimeout === undefined) delete process.env.MSSQL_CONN_TIMEOUT_MS;
    else process.env.MSSQL_CONN_TIMEOUT_MS = prevTimeout;
  }
});

test("initSqlStore immediately uses local JSON store in Cloud preview when MSSQL_SERVER is loopback", async () => {
  const { initSqlStore } = require("./db/sqlSync");
  const { createInitialState } = require("./data");
  const prevEnv = process.env.ERP_ENVIRONMENT;
  const prevDialect = process.env.DB_DIALECT;
  const prevServer = process.env.MSSQL_SERVER;
  const prevKService = process.env.K_SERVICE;
  try {
    process.env.ERP_ENVIRONMENT = "development";
    process.env.DB_DIALECT = "mssql";
    process.env.MSSQL_SERVER = "localhost";
    process.env.K_SERVICE = "ais-dev-preview";

    const fakeDb = createInitialState();
    const res = await initSqlStore(fakeDb, {
      hydrateState: (p, d) => ({ ...d, ...p }),
      createInitialState,
      ensureExtendedCollections: (s) => s,
      jsonStateFilePath: null,
    });
    assert.equal(res.dialect, "json");
    assert.equal(res.connected, true);
    assert.equal(res.fallback_from_mssql, true);
  } finally {
    if (prevEnv === undefined) delete process.env.ERP_ENVIRONMENT;
    else process.env.ERP_ENVIRONMENT = prevEnv;
    if (prevDialect === undefined) delete process.env.DB_DIALECT;
    else process.env.DB_DIALECT = prevDialect;
    if (prevServer === undefined) delete process.env.MSSQL_SERVER;
    else process.env.MSSQL_SERVER = prevServer;
    if (prevKService === undefined) delete process.env.K_SERVICE;
    else process.env.K_SERVICE = prevKService;
  }
});
