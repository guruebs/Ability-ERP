"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { STORAGE_ROOT, DB_DIR, ensureDirs } = require("./store");

let cachedKey = null;

function getMasterKey() {
  if (cachedKey) return cachedKey;
  const envKey = String(process.env.VENDOR_DATA_KEY || "").trim();
  if (envKey) {
    cachedKey = crypto.createHash("sha256").update(envKey).digest();
    return cachedKey;
  }
  ensureDirs();
  const keyFile = path.join(DB_DIR, ".vendor_data.key");
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, "utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedKey = Buffer.from(hex, "hex");
        return cachedKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString("hex"), { mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch {
    // Fallback in-memory key if filesystem write fails
    cachedKey = crypto.randomBytes(32);
    return cachedKey;
  }
}

function encryptSensitive(plainText) {
  const s = String(plainText || "").trim();
  if (!s) return "";
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(s, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${enc.toString("base64url")}`;
}

function decryptSensitive(cipherText) {
  const s = String(cipherText || "").trim();
  if (!s) return "";
  if (!s.startsWith("enc:v1:")) return s;
  const parts = s.split(":");
  if (parts.length !== 5) return "";
  try {
    const iv = Buffer.from(parts[2], "base64url");
    const tag = Buffer.from(parts[3], "base64url");
    const enc = Buffer.from(parts[4], "base64url");
    const key = getMasterKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
    return dec.toString("utf8");
  } catch {
    return "";
  }
}

function maskAccountNumber(accNo) {
  const s = String(accNo || "").trim();
  if (!s) return "";
  if (s.length <= 4) return "*".repeat(s.length);
  return `${"X".repeat(Math.max(4, s.length - 4))}${s.slice(-4)}`;
}

const ALLOWED_VENDOR_EXTS = new Set(["pdf", "jpg", "jpeg", "png"]);
const ALLOWED_VENDOR_MIMES = new Set(["application/pdf", "image/jpeg", "image/jpg", "image/png"]);

function hasValidMagicBytes(ext, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  if (ext === "pdf") {
    return buffer.slice(0, 5).toString("ascii") === "%PDF-";
  }
  if (ext === "png") {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (ext === "jpg" || ext === "jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return false;
}

function validateUploadedDocument(file, settings = {}) {
  if (!file || !file.buffer) return "File is required";
  const maxMb = Math.max(1, Number(settings.vendor_max_upload_mb || settings.max_upload_mb || 10));
  if (file.buffer.length > maxMb * 1024 * 1024) {
    return `File exceeds maximum allowed size of ${maxMb} MB`;
  }
  const origName = String(file.originalname || "");
  const ext = path.extname(origName).replace(/^\./, "").toLowerCase();
  const configuredExts = String(settings.vendor_allowed_extensions || "pdf,jpg,jpeg,png")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const allowedSet = configuredExts.length ? new Set(configuredExts.filter((e) => ALLOWED_VENDOR_EXTS.has(e))) : ALLOWED_VENDOR_EXTS;

  if (!ext || !allowedSet.has(ext)) {
    return `Unsupported file type ".${ext || "?"}". Allowed: PDF, JPG, PNG`;
  }
  const mime = String(file.mimetype || "").toLowerCase();
  if (mime && !ALLOWED_VENDOR_MIMES.has(mime)) {
    return `Unsupported file MIME type (${mime}). Allowed: PDF, JPG, PNG`;
  }
  if (!hasValidMagicBytes(ext, file.buffer)) {
    return "Uploaded file content does not match its declared PDF/JPG/PNG format";
  }
  return null;
}

module.exports = {
  STORAGE_ROOT,
  encryptSensitive,
  decryptSensitive,
  maskAccountNumber,
  hasValidMagicBytes,
  validateUploadedDocument,
};
