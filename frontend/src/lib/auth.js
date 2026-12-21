import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, setToken, getToken, lastApiAt } from "@/lib/api";
import { toast } from "sonner";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expiredMsg, setExpiredMsg] = useState(null);
  const lastInput = useRef(Date.now());

  const loadMe = useCallback(async () => {
    if (!getToken()) { setLoading(false); return; }
    try {
      const r = await api.get("/auth/me");
      setUser(r.data);
    } catch { setToken(null); setUser(null); }
    setLoading(false);
  }, []);

  useEffect(() => { loadMe(); }, [loadMe]);

  const signIn = (token, u) => { setToken(token); setUser(u); setExpiredMsg(null); };

  const signOut = useCallback(async (reason) => {
    try { if (getToken() && !reason) await api.post("/auth/logout"); } catch { /* ignore */ }
    setToken(null);
    setUser(null);
    if (reason) setExpiredMsg(reason);
  }, []);

  useEffect(() => {
    const h = (e) => { if (getToken()) { setToken(null); setUser(null); setExpiredMsg(e.detail); } };
    window.addEventListener("erp:unauthorized", h);
    return () => window.removeEventListener("erp:unauthorized", h);
  }, []);

  // keep-alive while the user is actively working; idle sessions expire on the server
  useEffect(() => {
    if (!user) return;
    const mark = () => { lastInput.current = Date.now(); };
    ["mousedown", "keydown", "touchstart", "scroll"].forEach((ev) => window.addEventListener(ev, mark, { passive: true }));
    const t = setInterval(() => {
      const activeRecently = Date.now() - lastInput.current < 60000;
      if (activeRecently && Date.now() - lastApiAt > 120000) api.get("/auth/me").catch(() => {});
    }, 30000);
    return () => {
      clearInterval(t);
      ["mousedown", "keydown", "touchstart", "scroll"].forEach((ev) => window.removeEventListener(ev, mark));
    };
  }, [user]);

  const can = useCallback((perm) => !!user?.permissions?.includes(perm), [user]);
  const refresh = loadMe;

  return (
    <AuthCtx.Provider value={{ user, loading, signIn, signOut, can, refresh, expiredMsg, setExpiredMsg, toast }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
