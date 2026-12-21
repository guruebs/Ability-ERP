"use strict";

const sql = require("mssql");

let poolPromise = null;

function isMssqlEnabled() {
  const dialect = String(process.env.DB_DIALECT || "").trim().toLowerCase();
  return dialect === "mssql" || dialect === "sqlserver";
}

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  const s = String(val).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return fallback;
}

function getMssqlConfig(overrides = {}) {
  const rawServer = String(overrides.server ?? process.env.MSSQL_SERVER ?? "127.0.0.1").trim();
  const rawInstance = String(overrides.instanceName ?? process.env.MSSQL_INSTANCE ?? "").trim();
  const isProd = String(process.env.ERP_ENVIRONMENT || "development").toLowerCase() === "production";
  const encrypt = parseBool(overrides.encrypt ?? process.env.MSSQL_ENCRYPT, true);
  const trustServerCertificate = parseBool(
    overrides.trustServerCertificate ?? process.env.MSSQL_TRUST_SERVER_CERT,
    !isProd
  );
  const database = String(overrides.database ?? process.env.MSSQL_DATABASE ?? "ABILITY_ERP").trim();
  const user = String(overrides.user ?? process.env.MSSQL_USER ?? "").trim();
  const password = String(overrides.password ?? process.env.MSSQL_PASSWORD ?? "");
  const portEnv = overrides.port ?? process.env.MSSQL_PORT;
  const port = portEnv ? parseInt(String(portEnv), 10) : 1433;
  const defaultConnTimeout = isProd ? "15000" : "3000";

  const cfg = {
    server: rawServer,
    database,
    user,
    password,
    connectionTimeout: parseInt(process.env.MSSQL_CONN_TIMEOUT_MS || defaultConnTimeout, 10),
    requestTimeout: parseInt(process.env.MSSQL_REQ_TIMEOUT_MS || "30000", 10),
    pool: {
      max: parseInt(process.env.MSSQL_POOL_MAX || "10", 10),
      min: 0,
      idleTimeoutMillis: 30000,
    },
    options: {
      encrypt,
      trustServerCertificate,
      enableArithAbort: true,
      appName: "AbilityERP",
    },
  };

  if (rawInstance && rawInstance.toUpperCase() !== "MSSQLSERVER" && !/^\d+$/.test(rawInstance)) {
    cfg.options.instanceName = rawInstance;
  } else if (Number.isFinite(port) && port > 0) {
    cfg.port = port;
  }

  return cfg;
}

function validateSafeSqlIdentifier(name) {
  const s = String(name || "").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(s)) {
    throw new Error(`Unsafe SQL identifier: ${s}`);
  }
  return s;
}

function splitSqlBatches(sqlText) {
  const normalized = String(sqlText || "").replace(/\r\n/g, "\n");
  return normalized
    .split(/^\s*GO\s*;?\s*$/gim)
    .map((b) => b.trim())
    .filter(Boolean);
}

async function getPool() {
  if (!isMssqlEnabled()) {
    throw new Error("MSSQL is not enabled (set DB_DIALECT=mssql and MSSQL_* variables)");
  }
  if (!poolPromise) {
    const cfg = getMssqlConfig();
    if (!cfg.user || !cfg.password) {
      throw new Error("MSSQL_USER and MSSQL_PASSWORD must be configured in environment variables");
    }
    const pool = new sql.ConnectionPool(cfg);
    poolPromise = pool.connect().catch((err) => {
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

async function createTransientPool(overrides = {}) {
  const cfg = getMssqlConfig(overrides);
  const pool = new sql.ConnectionPool(cfg);
  return pool.connect();
}

async function closePool() {
  if (poolPromise) {
    const p = await poolPromise.catch(() => null);
    poolPromise = null;
    if (p) await p.close().catch(() => {});
  }
}

async function query(sqlText, params = {}, poolOverride = null) {
  const pool = poolOverride || (await getPool());
  const req = pool.request();
  for (const [k, v] of Object.entries(params || {})) {
    req.input(k, v === undefined ? null : v);
  }
  return req.query(sqlText);
}

async function testConnection(overrides = {}) {
  const pool = Object.keys(overrides).length > 0 ? await createTransientPool(overrides) : await getPool();
  try {
    const res = await pool.request().query(
      "SELECT @@VERSION AS server_version, DB_NAME() AS database_name, ORIGINAL_LOGIN() AS login_name"
    );
    const row = res.recordset?.[0] || {};
    return {
      ok: true,
      database_name: row.database_name || null,
      login_name: row.login_name || null,
      server_version: String(row.server_version || "").split("\n")[0].trim(),
    };
  } finally {
    if (Object.keys(overrides).length > 0) {
      await pool.close().catch(() => {});
    }
  }
}

module.exports = {
  sql,
  isMssqlEnabled,
  getMssqlConfig,
  validateSafeSqlIdentifier,
  splitSqlBatches,
  getPool,
  createTransientPool,
  closePool,
  query,
  testConnection,
};
