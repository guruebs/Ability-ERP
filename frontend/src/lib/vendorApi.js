import axios from "axios";
import { API, saveBlob } from "@/lib/api";

// Keep vendor portal session token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryVendorToken = null;

export const setVendorToken = (t) => {
  inMemoryVendorToken = t ? String(t) : null;
};

export const getVendorToken = () => inMemoryVendorToken;

export const vendorPublicApi = axios.create({ baseURL: `${API}/vendor-public` });
export const vendorApi = axios.create({ baseURL: `${API}/vendor-portal` });

vendorApi.interceptors.request.use((cfg) => {
  if (inMemoryVendorToken) {
    cfg.headers.Authorization = `Bearer ${inMemoryVendorToken}`;
  }
  return cfg;
});

vendorApi.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401 && inMemoryVendorToken) {
      inMemoryVendorToken = null;
      window.dispatchEvent(new CustomEvent("vendor:unauthorized", { detail: err.response?.data?.detail || "Session ended" }));
    }
    return Promise.reject(err);
  }
);

export async function vendorDownloadFile(url, fallbackName = "document.pdf", isPublic = false) {
  const client = isPublic ? vendorPublicApi : vendorApi;
  const r = await client.get(url, { responseType: "blob" });
  const cd = r.headers["content-disposition"] || "";
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  saveBlob(r.data, name);
  return r;
}
