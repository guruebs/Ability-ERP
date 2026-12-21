"use strict";

/**
 * Cross-platform production frontend builder for ABILITY ERP.
 * Works cleanly on Windows Server 2022 (PowerShell / cmd.exe / Node.js v20-v26+) and Linux/macOS:
 *   - Zero Unix shell env-var prefixes (sets NODE_ENV / BABEL_ENV inside Node process env).
 *   - Invokes CRACO directly via process.execPath (no cmd.exe quoting/escaping failures).
 *   - Uses safe staged output (frontend/build_next) and Windows-resilient swap with retry
 *     so antivirus/Defender transient locks never leave frontend/build half-written.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const isWin = process.platform === "win32";
const npmCmd = isWin ? "npm.cmd" : "npm";
const runCracoJs = path.join(frontendDir, "scripts", "run-craco.js");
const cracoPkgJson = path.join(frontendDir, "node_modules", "@craco", "craco", "package.json");
const reactScriptsPkgJson = path.join(frontendDir, "node_modules", "react-scripts", "package.json");
const buildDir = path.join(frontendDir, "build");
const nextDir = path.join(frontendDir, "build_next");
const oldDir = path.join(frontendDir, "build_old");

function sleepMs(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // short synchronous pause for Windows file-lock retry
  }
}

function rmSafeSync(targetPath, retries = 5) {
  if (!fs.existsSync(targetPath)) return;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      fs.rmSync(targetPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      sleepMs(300 * attempt);
    }
  }
}

function renameWithRetrySync(srcPath, dstPath, retries = 6) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      fs.renameSync(srcPath, dstPath);
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      sleepMs(400 * attempt);
    }
  }
}

function runCommand(cmd, args, opts = {}) {
  const needsShell = isWin && /\.(cmd|bat)$/i.test(cmd);
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || rootDir,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: opts.inherit ? "inherit" : "pipe",
    encoding: "utf8",
    maxBuffer: 30 * 1024 * 1024,
    shell: needsShell,
  });

  if (res.error) {
    console.error(`[build] Failed executing "${cmd}": ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    if (!opts.inherit) {
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
    }
    process.exit(typeof res.status === "number" ? res.status : 1);
  }
  return res;
}

function ensureFrontendDependencies() {
  const forceInstall = process.argv.includes("--install-deps");
  const depsPresent = fs.existsSync(cracoPkgJson) && fs.existsSync(reactScriptsPkgJson);
  if (depsPresent && !forceInstall) {
    return;
  }

  console.log("[build] Installing frontend build dependencies in frontend/ ...");
  const hasLock = fs.existsSync(path.join(frontendDir, "package-lock.json"));
  const baseEnv = {
    NODE_ENV: "development",
    NPM_CONFIG_PRODUCTION: "false",
    npm_config_production: "false",
  };

  if (hasLock && !process.argv.includes("--no-ci")) {
    const ciRes = spawnSync(
      npmCmd,
      ["ci", "--include=dev", "--legacy-peer-deps", "--no-audit", "--no-fund"],
      {
        cwd: frontendDir,
        env: { ...process.env, ...baseEnv },
        stdio: "inherit",
        shell: isWin,
      }
    );
    if (!ciRes.error && ciRes.status === 0 && fs.existsSync(cracoPkgJson)) {
      return;
    }
    console.warn("[build] npm ci in frontend/ did not complete cleanly; falling back to npm install --include=dev --legacy-peer-deps...");
  }

  runCommand(
    npmCmd,
    ["install", "--include=dev", "--legacy-peer-deps", "--no-audit", "--no-fund", "--loglevel=error"],
    { cwd: frontendDir, env: baseEnv, inherit: true }
  );

  if (!fs.existsSync(cracoPkgJson) || !fs.existsSync(reactScriptsPkgJson)) {
    console.error("[build] Frontend dependencies installed, but @craco/craco or react-scripts is still missing.");
    process.exit(1);
  }
}

ensureFrontendDependencies();

if (!fs.existsSync(runCracoJs)) {
  console.error(`[build] Missing cross-platform CRACO runner: ${runCracoJs}`);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const appVersion = process.env.REACT_APP_VERSION || pkg.version || "1.0.0";
const buildDateIso =
  process.env.REACT_APP_BUILD_DATE ||
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

rmSafeSync(nextDir);
console.log(`[build] Building Ability ERP frontend (v${appVersion} · ${buildDateIso}) on ${process.platform} (${process.version})...`);

runCommand(process.execPath, [runCracoJs, "build"], {
  cwd: frontendDir,
  inherit: true,
  env: {
    NODE_ENV: "production",
    BABEL_ENV: "production",
    CI: "false",
    GENERATE_SOURCEMAP: process.env.GENERATE_SOURCEMAP || "false",
    ERP_SAME_ORIGIN_API: "true",
    BUILD_PATH: "build_next",
    REACT_APP_VERSION: appVersion,
    REACT_APP_BUILD_DATE: buildDateIso,
    NODE_OPTIONS: process.env.NODE_OPTIONS || "--max-old-space-size=4096",
  },
});

const stagedIndex = path.join(nextDir, "index.html");
if (!fs.existsSync(stagedIndex)) {
  console.error("[build] ERROR: Frontend build did not produce frontend/build_next/index.html");
  process.exit(1);
}

fs.writeFileSync(
  path.join(nextDir, "build-meta.json"),
  JSON.stringify(
    {
      version: appVersion,
      build_date: buildDateIso,
      built_at_utc: new Date().toISOString(),
      node_version: process.version,
      platform: process.platform,
    },
    null,
    2
  )
);

// Swap staged build_next -> build cleanly (with Windows lock-tolerant fallback)
rmSafeSync(oldDir);
let swapped = false;
try {
  if (fs.existsSync(buildDir)) {
    renameWithRetrySync(buildDir, oldDir);
  }
  renameWithRetrySync(nextDir, buildDir);
  swapped = true;
} catch (swapErr) {
  console.warn(`[build] Atomic folder swap hit OS lock (${swapErr.message}); applying safe directory copy fallback...`);
  if (!fs.existsSync(buildDir) && fs.existsSync(oldDir)) {
    try {
      renameWithRetrySync(oldDir, buildDir);
    } catch {
      // will overwrite via cpSync below
    }
  }
  fs.mkdirSync(buildDir, { recursive: true });
  fs.cpSync(nextDir, buildDir, { recursive: true, force: true });
  swapped = true;
} finally {
  if (swapped) {
    try {
      rmSafeSync(oldDir);
    } catch {
      // non-fatal cleanup warning on locked old dir
    }
    try {
      rmSafeSync(nextDir);
    } catch {
      // non-fatal cleanup warning
    }
  }
}

if (!fs.existsSync(path.join(buildDir, "index.html"))) {
  console.error("[build] ERROR: frontend/build/index.html missing after swap.");
  process.exit(1);
}

console.log(`[build] Frontend production build completed successfully -> ${buildDir}`);
