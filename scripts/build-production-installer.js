"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ZipArchive } = require("archiver");

const ROOT_DIR = path.resolve(__dirname, "..");
const OUTPUT_ZIP = path.join(ROOT_DIR, "ABILITY_ERP_PRODUCTION_INSTALLER.zip");

const REQUIRED_DELIVERABLES = [
  "INSTALL_ABILITY_ERP.ps1",
  "INSTALL_ABILITY_ERP.bat",
  "PRE_INSTALL_CHECK.ps1",
  "VERIFY_ABILITY_ERP.ps1",
  "VERIFY_ABILITY_ERP.bat",
  "ROLLBACK_ABILITY_ERP.ps1",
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
  "scripts/build.js",
  "frontend/scripts/run-craco.js",
  "frontend/package.json",
  "frontend/package-lock.json",
  "README_INSTALLATION.md",
  "PRODUCTION_READINESS_AUDIT.md",
  "ABILITY_ERP_Employee_User_Manual.pdf",
  ".env.example",
  "server.js",
  "package.json",
  "package-lock.json",
  "frontend/build/index.html",
];

const EXCLUDED_DIRS = new Set([
  "node_modules",
  ".git",
  ".aistudio",
  ".emergent",
  ".playwright-cli",
  "ABILITY_ERP_DATA",
  "run",
  "test_reports",
  "dist",
  "coverage",
  "build_next",
  "build_old",
]);

function shouldExcludeRelPath(relUnix) {
  // Reject any path component containing Windows-illegal characters (e.g. ':' or '\') so Expand-Archive never fails
  if (/[:\\*?"<>|]/.test(relUnix)) return true;

  const parts = relUnix.split("/");
  for (const part of parts) {
    if (EXCLUDED_DIRS.has(part)) return true;
  }
  const base = parts[parts.length - 1];
  if (base === "ABILITY_ERP_PRODUCTION_INSTALLER.zip") return true;
  if (base === ".DS_Store" || base === "Thumbs.db") return true;
  if (/^\.env($|\.)/i.test(base) && base !== ".env.example") return true;
  if (/\.(log|bak|db|sqlite|tmp)$/i.test(base)) return true;
  if (relUnix.startsWith("frontend/node_modules/")) return true;
  return false;
}

function collectFiles(dir, prefix = "", out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (shouldExcludeRelPath(rel)) continue;
    if (ent.isDirectory()) {
      collectFiles(abs, rel, out);
    } else if (ent.isFile()) {
      out.push({ abs, rel });
    }
  }
  return out;
}

async function buildInstallerZip() {
  for (const reqRel of REQUIRED_DELIVERABLES) {
    const abs = path.join(ROOT_DIR, reqRel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Required deliverable missing before packaging: ${reqRel}`);
    }
  }

  const files = collectFiles(ROOT_DIR);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
  const buildInfo = {
    package_name: "ABILITY_ERP_PRODUCTION_INSTALLER.zip",
    application: "ABILITY ERP",
    version: pkg.version || "1.0.0",
    target_os: "Windows Server 2022 Standard",
    target_node: "Node.js v20+ (compatible with v20 LTS, v22 LTS, v26.13.1)",
    target_db: "Microsoft SQL Server 2022 Express (MSSQLSERVER / 127.0.0.1:1433 / ABILITY_ERP)",
    target_domain: "erp.abilityautomation.com",
    official_email: "sales@ability-automation.com",
    default_app_dir: "E:\\ABILITY_ERP",
    default_data_dir: "E:\\ABILITY_ERP_DATA",
    default_backup_dir: "E:\\ABILITY_ERP_DATA\\backups",
    default_log_dir: "E:\\ABILITY_ERP_DATA\\logs",
    windows_build_fix: "frontend/scripts/run-craco.js + hardened scripts/build.js (zero Unix NODE_ENV syntax)",
    sql_express_backup_fix: "Auto-detects SQL Server Express and omits unsupported WITH COMPRESSION",
    built_at_utc: new Date().toISOString(),
    includes_prebuilt_frontend: true,
    includes_secrets: false,
    includes_production_data: false,
    file_count: files.length + 1,
  };

  const tmpZip = `${OUTPUT_ZIP}.tmp`;
  if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);

  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(tmpZip);
    const archive = new ZipArchive({ zlib: { level: 6 } });

    output.on("close", resolve);
    output.on("error", reject);
    archive.on("error", reject);

    archive.pipe(output);

    for (const f of files) {
      archive.file(f.abs, { name: f.rel });
    }
    archive.append(JSON.stringify(buildInfo, null, 2) + "\n", { name: "PACKAGE_MANIFEST.json" });
    archive.finalize();
  });

  fs.renameSync(tmpZip, OUTPUT_ZIP);
  const stat = fs.statSync(OUTPUT_ZIP);
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(OUTPUT_ZIP)).digest("hex");

  console.log(
    JSON.stringify(
      {
        ok: true,
        output: OUTPUT_ZIP,
        size_bytes: stat.size,
        size_mb: Number((stat.size / (1024 * 1024)).toFixed(2)),
        file_count: files.length + 1,
        sha256,
      },
      null,
      2
    )
  );
}

buildInstallerZip().catch((err) => {
  console.error("[BUILD-INSTALLER] ERROR:", err.message || err);
  process.exit(1);
});
