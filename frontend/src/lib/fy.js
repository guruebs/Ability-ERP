import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";

// Reporting financial-year context. Purely a VIEW filter: the selected FY is
// stored as a per-user preference and passed as ?fy= to report endpoints.
// Transactions are always classified by their own date on the server.
const FYCtx = createContext({ fy: null, years: [], selected: null, setFy: () => {}, reload: () => {} });

export function FYProvider({ children }) {
  const [state, setState] = useState({ fy: null, years: [], defaultCode: null, todayCode: null });
  const reload = useCallback(async () => {
    try {
      const r = await api.get("/finance/options");
      const data = r.data || {};
      const years = Array.isArray(data.years)
        ? data.years
        : Array.isArray(data.financial_years)
          ? data.financial_years
          : [];
      const fy = data.selected_code ?? data.active_fy ?? years[0]?.code ?? null;
      setState({
        fy,
        years,
        defaultCode: data.default_code ?? years.find((y) => y.is_default)?.code ?? fy,
        todayCode: data.today_code ?? years.find((y) => y.is_current)?.code ?? fy,
      });
    } catch {
      setState((s) => ({ ...s, years: Array.isArray(s.years) ? s.years : [] }));
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const setFy = useCallback(async (code) => {
    setState((s) => ({ ...s, fy: code }));
    try { await api.put("/me/financial-year", { fy_code: code }); } catch { /* preference only */ }
  }, []);
  const selected = (Array.isArray(state.years) ? state.years : []).find((y) => y.code === state.fy) || null;
  return React.createElement(FYCtx.Provider, { value: { ...state, selected, setFy, reload } }, children);
}

export const useFY = () => useContext(FYCtx);
