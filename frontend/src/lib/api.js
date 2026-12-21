import axios from "axios";

// Backend origin. Leave REACT_APP_BACKEND_URL empty for the Windows build: the browser then
// calls /api on the same address the employee opened (server name or IP), which the
// Ability ERP web server proxies to the backend. Never hard-code localhost here.
export const BACKEND_BASE = (process.env.REACT_APP_BACKEND_URL || "").replace(/\/+$/, "");
export const API = `${BACKEND_BASE}/api`;
export const APP_VERSION = process.env.REACT_APP_VERSION || "1.0.0";
export const APP_BUILD_DATE = process.env.REACT_APP_BUILD_DATE || "2026-12-06";
const TOKEN_KEY = "aas_erp_token";

export const api = axios.create({ baseURL: API });
export let lastApiAt = Date.now();

api.interceptors.request.use((cfg) => {
  const t = localStorage.getItem(TOKEN_KEY);
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});
api.interceptors.response.use(
  (r) => {
    lastApiAt = Date.now();
    return r;
  },
  async (err) => {
    if (err.response?.status === 401 && localStorage.getItem(TOKEN_KEY)) {
      let msg = "Session ended. Please sign in again.";
      try {
        const d = err.response.data instanceof Blob ? JSON.parse(await err.response.data.text()) : err.response.data;
        msg = d?.detail || msg;
      } catch (e) { /* ignore */ }
      window.dispatchEvent(new CustomEvent("erp:unauthorized", { detail: msg }));
    }
    return Promise.reject(err);
  }
);

export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));
export const getToken = () => localStorage.getItem(TOKEN_KEY);

export async function errMsg(e, fallback = "Something went wrong") {
  const d = e?.response?.data;
  if (d instanceof Blob) {
    try { return JSON.parse(await d.text()).detail || fallback; } catch { return fallback; }
  }
  if (typeof d?.detail === "string") return d.detail;
  if (Array.isArray(d?.detail)) return d.detail.map((x) => `${x.loc?.slice(-1)[0]}: ${x.msg}`).join(", ");
  return e?.message || fallback;
}

export function errText(e, fallback = "Something went wrong") {
  const d = e?.response?.data;
  if (typeof d?.detail === "string") return d.detail;
  if (Array.isArray(d?.detail)) return d.detail.map((x) => `${x.loc?.slice(-1)[0]}: ${x.msg}`).join(", ");
  return fallback;
}

export async function downloadFile(url, params, fallbackName = "download") {
  if (typeof params === "string") {
    fallbackName = params;
    params = undefined;
  }
  const queryParams = params && typeof params === "object" ? params : undefined;
  const r = await api.get(url, { params: queryParams, responseType: "blob" });
  const cd = r.headers["content-disposition"] || "";
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  saveBlob(r.data, name);
  return r;
}

export async function postDownload(url, body, name) {
  const r = await api.post(url, body, { responseType: "blob" });
  saveBlob(r.data, name);
}

export function saveBlob(blob, name) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}
