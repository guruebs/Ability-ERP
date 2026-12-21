"use strict";

/**
 * Cross-platform CRACO runner for Windows Server 2022 (PowerShell / cmd.exe) and Linux/macOS.
 * Eliminates Unix-only inline environment syntax (`NODE_ENV=production ... craco build`)
 * that fails on Windows with "'NODE_ENV' is not recognized as an internal or external command".
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const frontendDir = path.resolve(__dirname, "..");
const mode = String(process.argv[2] || "build").trim().toLowerCase();
const extraArgs = process.argv.slice(3);

const allowedModes = new Set(["build", "start", "test"]);
if (!allowedModes.has(mode)) {
  console.error(`[run-craco] Unsupported command "${mode}". Expected one of: build, start, test.`);
  process.exit(1);
}

const cracoCliCandidates = [
  path.join(frontendDir, "node_modules", "@craco", "craco", "dist", "bin", "craco.js"),
  path.join(frontendDir, "node_modules", "@craco", "craco", "bin", "craco.js"),
];

let cracoCli = cracoCliCandidates.find((p) => fs.existsSync(p));
if (!cracoCli) {
  try {
    const cracoPkgPath = require.resolve("@craco/craco/package.json", { paths: [frontendDir] });
    const cracoPkg = JSON.parse(fs.readFileSync(cracoPkgPath, "utf8"));
    const binRel = typeof cracoPkg.bin === "string" ? cracoPkg.bin : cracoPkg.bin?.craco;
    if (binRel) {
      const candidate = path.resolve(path.dirname(cracoPkgPath), binRel);
      if (fs.existsSync(candidate)) cracoCli = candidate;
    }
  } catch {
    // handled below
  }
}

if (!cracoCli) {
  console.error(
    `[run-craco] @craco/craco is not installed in ${frontendDir}\\node_modules.\n` +
      `Run: npm install --include=dev --legacy-peer-deps in ${frontendDir}`
  );
  process.exit(1);
}

const env = { ...process.env };

if (mode === "build") {
  env.NODE_ENV = "production";
  env.BABEL_ENV = "production";
  // Prevent CRA/CRACO from failing production builds on non-fatal ESLint warnings
  if (env.CI === undefined || String(env.CI).toLowerCase() === "true") {
    env.CI = "false";
  }
  if (env.GENERATE_SOURCEMAP === undefined) {
    env.GENERATE_SOURCEMAP = "false";
  }
  if (env.ERP_SAME_ORIGIN_API === undefined) {
    env.ERP_SAME_ORIGIN_API = "true";
  }
} else if (mode === "start") {
  env.NODE_ENV = env.NODE_ENV || "development";
  env.BABEL_ENV = env.BABEL_ENV || "development";
  env.PORT = env.PORT || "3000";
  env.HOST = env.HOST || "0.0.0.0";
} else if (mode === "test") {
  env.NODE_ENV = "test";
  env.BABEL_ENV = "test";
}

const res = spawnSync(process.execPath, [cracoCli, mode, ...extraArgs], {
  cwd: frontendDir,
  env,
  stdio: "inherit",
});

if (res.error) {
  console.error(`[run-craco] Failed launching CRACO: ${res.error.message}`);
  process.exit(1);
}

process.exit(typeof res.status === "number" ? res.status : 1);
