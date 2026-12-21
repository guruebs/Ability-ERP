"use strict";

require("../configEnv");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  createTransientPool,
  getPool,
  validateSafeSqlIdentifier,
  splitSqlBatches,
} = require("./mssqlClient");

const MIGRATIONS_DIR = path.join(__dirname, "migrations");

const DESTRUCTIVE_DDL_PATTERNS = [
  /\bDROP\s+DATABASE\b/i,
  /\bDROP\s+TABLE\b/i,
  /\bTRUNCATE\s+TABLE\b/i,
];

function validateMigrationSafety(sqlText, filename = "") {
  for (const pat of DESTRUCTIVE_DDL_PATTERNS) {
    if (pat.test(String(sqlText || ""))) {
      throw new Error(`Unsafe destructive DDL detected in migration "${filename}": ${pat}`);
    }
  }
}

function loadMigrationFiles(dir = MIGRATIONS_DIR) {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/i.test(f))
    .sort((a, b) => a.localeCompare(b));

  return files.map((file) => {
    const absPath = path.join(dir, file);
    const sqlText = fs.readFileSync(absPath, "utf8");
    validateMigrationSafety(sqlText, file);
    const version = file.split("_")[0];
    const checksum = crypto.createHash("sha256").update(sqlText, "utf8").digest("hex");
    return {
      version,
      name: file,
      absPath,
      sqlText,
      checksum,
      batches: splitSqlBatches(sqlText),
    };
  });
}

async function ensureDatabaseExists(dbName, adminOverrides = {}) {
  const safeDb = validateSafeSqlIdentifier(dbName || process.env.MSSQL_DATABASE || "ABILITY_ERP");
  const pool = await createTransientPool({ ...adminOverrides, database: "master" });
  try {
    const check = await pool
      .request()
      .input("dbName", safeDb)
      .query("SELECT DB_ID(@dbName) AS db_id");
    const exists = check.recordset?.[0]?.db_id !== null && check.recordset?.[0]?.db_id !== undefined;
    if (!exists) {
      await pool.request().query(`CREATE DATABASE [${safeDb}] COLLATE Latin1_General_CI_AS;`);
      return { database: safeDb, created: true };
    }
    return { database: safeDb, created: false };
  } finally {
    await pool.close().catch(() => {});
  }
}

async function ensureMigrationsTable(pool) {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.schema_migrations (
        id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        version NVARCHAR(32) NOT NULL UNIQUE,
        name NVARCHAR(200) NOT NULL,
        checksum NVARCHAR(64) NOT NULL,
        applied_at DATETIME2 NOT NULL CONSTRAINT DF_schema_migrations_applied_at DEFAULT SYSUTCDATETIME()
      );
    END
  `);
}

async function getAppliedMigrations(pool) {
  const tableCheck = await pool
    .request()
    .query("SELECT OBJECT_ID(N'dbo.schema_migrations', N'U') AS obj_id");
  if (!tableCheck.recordset?.[0]?.obj_id) return [];
  const res = await pool
    .request()
    .query("SELECT version, name, checksum, applied_at FROM dbo.schema_migrations ORDER BY version ASC");
  return res.recordset || [];
}

async function runMigrations({ pool = null, dryRun = false, verifyOnly = false } = {}) {
  const migrations = loadMigrationFiles();
  const activePool = pool || (await getPool());
  if (!verifyOnly && !dryRun) {
    await ensureMigrationsTable(activePool);
  }
  const applied = await getAppliedMigrations(activePool);
  const appliedMap = new Map(applied.map((r) => [String(r.version), r]));

  const summary = {
    total: migrations.length,
    appliedNow: [],
    skipped: [],
    pending: [],
  };

  for (const mig of migrations) {
    const prev = appliedMap.get(mig.version);
    if (prev) {
      if (prev.checksum !== mig.checksum) {
        throw new Error(
          `Migration checksum mismatch for ${mig.name} (version ${mig.version}). Never edit already-applied migrations; add a new numbered migration instead.`
        );
      }
      summary.skipped.push(mig.name);
      continue;
    }
    if (verifyOnly || dryRun) {
      summary.pending.push(mig.name);
      continue;
    }
    for (const batch of mig.batches) {
      await activePool.request().query(batch);
    }
    await activePool
      .request()
      .input("version", mig.version)
      .input("name", mig.name)
      .input("checksum", mig.checksum)
      .query(
        "IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version = @version) INSERT INTO dbo.schema_migrations (version, name, checksum) VALUES (@version, @name, @checksum);"
      );
    summary.appliedNow.push(mig.name);
  }

  return summary;
}

if (require.main === module) {
  (async () => {
    const verifyOnly = process.argv.includes("--verify-only");
    const ensureDb = process.argv.includes("--ensure-db");
    try {
      if (ensureDb) {
        const dbRes = await ensureDatabaseExists(process.env.MSSQL_DATABASE || "ABILITY_ERP");
        console.log(
          dbRes.created
            ? `[MIGRATOR] Created database ${dbRes.database}`
            : `[MIGRATOR] Database ${dbRes.database} already exists (preserved)`
        );
      }
      const res = await runMigrations({ verifyOnly });
      console.log(
        `[MIGRATOR] Total: ${res.total}, Applied now: ${res.appliedNow.length}, Already applied: ${res.skipped.length}, Pending: ${res.pending.length}`
      );
      if (verifyOnly && res.pending.length > 0) {
        console.error(`[MIGRATOR] Pending migrations detected: ${res.pending.join(", ")}`);
        process.exit(2);
      }
      process.exit(0);
    } catch (err) {
      console.error("[MIGRATOR] ERROR:", err.message);
      process.exit(1);
    }
  })();
}

module.exports = {
  MIGRATIONS_DIR,
  validateMigrationSafety,
  loadMigrationFiles,
  ensureDatabaseExists,
  getAppliedMigrations,
  runMigrations,
};
