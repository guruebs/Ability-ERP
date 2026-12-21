import { useEffect, useState } from "react";
import { api } from "@/lib/api";

let cache = null;
let inflight = null;

export function useMeta() {
  const [meta, setMeta] = useState(cache);
  useEffect(() => {
    if (cache) return;
    inflight = inflight || api.get("/meta").then((r) => { cache = r.data; return r.data; }).finally(() => { inflight = null; });
    inflight.then(setMeta).catch(() => {});
  }, []);
  return meta;
}

export function canUploadCategory(user, cat) {
  if (!user?.permissions?.includes("documents.upload")) return false;
  return user.department.data_scope === "ALL" || cat.upload_departments.includes(user.department.code);
}
