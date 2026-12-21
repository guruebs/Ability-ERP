"use strict";

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

let loadedPath = null;

function resolveCandidateEnvFiles() {
  const candidates = [];
  if (process.env.ERP_ENV_FILE) {
    candidates.push(path.resolve(process.env.ERP_ENV_FILE));
  }
  const storageEnv = String(process.env.ERP_STORAGE_ROOT || process.env.STORAGE_ROOT || "").trim();
  if (storageEnv && !/^\d+$/.test(storageEnv)) {
    candidates.push(path.join(path.resolve(storageEnv), "config", ".env"));
  }
  if (process.platform === "win32") {
    candidates.push("E:\\ABILITY_ERP_DATA\\config\\.env");
    candidates.push("D:\\ABILITY_ERP_DATA\\config\\.env");
    candidates.push("C:\\ABILITY_ERP_DATA\\config\\.env");
  }
  const appRoot = path.resolve(__dirname, "..");
  candidates.push(path.join(appRoot, "ABILITY_ERP_DATA", "config", ".env"));
  candidates.push(path.join(appRoot, ".env"));
  return [...new Set(candidates)];
}

function loadEnvConfig() {
  if (loadedPath) return loadedPath;
  for (const candidate of resolveCandidateEnvFiles()) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        dotenv.config({ path: candidate, override: false });
        loadedPath = candidate;
        return loadedPath;
      }
    } catch {
      // ignore unreadable candidate path and continue fallback search
    }
  }
  return null;
}

loadEnvConfig();

module.exports = {
  loadEnvConfig,
  resolveCandidateEnvFiles,
  getLoadedEnvPath: () => loadedPath,
};
