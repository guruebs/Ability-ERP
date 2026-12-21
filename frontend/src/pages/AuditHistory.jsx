import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Download, ShieldCheck, ShieldAlert, ChevronDown, ChevronRight, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, parseJSON } from "@/lib/format";
import { PageHeader, Loading } from "@/components/erp/common";
import { cn } from "@/lib/utils";

function Pager({ data, page, setPage }) {
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  return (
    <div className="flex items-center justify-between px-4 py-2.5 border-t text-sm text-muted-foreground">
      <span data-testid="pager-total">{data.total} record(s)</span>
      <div className="flex items-center gap-2">
        <Button size="icon" variant="outline" className="h-8 w-8" disabled={page <= 1} onClick={() => setPage(page - 1)} data-testid="pager-prev"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="tabular">Page {page} / {pages}</span>
        <Button size="icon" variant="outline" className="h-8 w-8" disabled={page >= pages} onClick={() => setPage(page + 1)} data-testid="pager-next"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

function AuditLog() {
  const { can } = useAuth();
  const [facets, setFacets] = useState(null);
  const [f, setF] = useState({ q: "", module: "all", event_type: "all", username: "all", order_no: "", date_from: "", date_to: "" });
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [chain, setChain] = useState(null);
  useEffect(() => { api.get("/audit/facets").then((r) => setFacets(r.data)); }, []);
  const params = useCallback(() => Object.fromEntries(Object.entries(f).filter(([, v]) => v && v !== "all")), [f]);
  const load = useCallback(async () => { setData((await api.get("/audit", { params: { ...params(), page, page_size: 50 } })).data); }, [params, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const set = (k) => (v) => { setPage(1); setF({ ...f, [k]: v?.target ? v.target.value : v }); };
  const verify = async () => { try { setChain((await api.get("/audit/verify")).data); } catch (e) { toast.error(errText(e)); } };

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <Button variant="outline" onClick={verify} data-testid="audit-verify-chain-button"><ShieldCheck className="h-4 w-4 mr-1.5" />Verify hash chain</Button>
        {can("audit.export") && <>
          <Button variant="outline" onClick={() => downloadFile("/audit/export", { ...params(), format: "xlsx" }, "audit_log.xlsx")} data-testid="audit-export-excel-button"><Download className="h-4 w-4 mr-1.5" />Excel</Button>
          <Button variant="outline" onClick={() => downloadFile("/audit/export", { ...params(), format: "csv" }, "audit_log.csv")} data-testid="audit-history-export-csv-button"><Download className="h-4 w-4 mr-1.5" />CSV</Button>
        </>}
        {chain && (
          <div data-testid="audit-chain-result" className={cn("flex items-center gap-2 rounded-md border px-3 text-sm", chain.valid ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-800")}>
            {chain.valid ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
            {chain.valid ? `Chain intact — ${chain.checked} entries verified` : `Chain broken at audit #${chain.broken_at_audit_id}`}
          </div>
        )}
      </div>
      <div className="bg-card border rounded-lg">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2 p-3 border-b" data-testid="table-toolbar">
          <div className="relative xl:col-span-2"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="Search values, remarks, record…" value={f.q} onChange={set("q")} data-testid="audit-search-input" /></div>
          <Select value={f.module} onValueChange={set("module")}><SelectTrigger data-testid="audit-module-filter"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All modules</SelectItem>{(facets?.modules || []).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
          <Select value={f.event_type} onValueChange={set("event_type")}><SelectTrigger data-testid="audit-event-filter"><SelectValue /></SelectTrigger><SelectContent className="max-h-72"><SelectItem value="all">All events</SelectItem>{(facets?.event_types || []).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
          <Select value={f.username} onValueChange={set("username")}><SelectTrigger data-testid="audit-user-filter"><SelectValue /></SelectTrigger><SelectContent className="max-h-72"><SelectItem value="all">All users</SelectItem>{(facets?.usernames || []).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
          <Input type="date" value={f.date_from} onChange={set("date_from")} data-testid="audit-date-from" title="From" />
          <Input type="date" value={f.date_to} onChange={set("date_to")} data-testid="audit-date-to" title="To" />
          <Input placeholder="Order ID contains…" value={f.order_no} onChange={set("order_no")} data-testid="audit-order-filter" className="xl:col-span-2" />
        </div>
        {!data ? <Loading /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[1100px]" data-testid="audit-table">
              <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="w-8" /><th className="px-3 py-2">Audit ID</th><th className="px-3 py-2">Date & time (IST)</th><th className="px-3 py-2">User</th><th className="px-3 py-2">Dept</th><th className="px-3 py-2">Module</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">Order</th><th className="px-3 py-2">IP address</th></tr></thead>
              <tbody>
                {data.items.map((a) => (
                  <React.Fragment key={a.id}>
                    <tr className="border-b hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(open === a.id ? null : a.id)} data-testid={`audit-row-${a.id}`}>
                      <td className="pl-3">{open === a.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                      <td className="px-3 py-2 font-mono text-xs">#{a.id}</td><td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(a.created_at)}</td>
                      <td className="px-3 py-2">{a.username || "—"}</td><td className="px-3 py-2 text-xs">{a.department}</td><td className="px-3 py-2">{a.module}</td>
                      <td className="px-3 py-2"><span className="text-[11px] font-semibold rounded bg-slate-100 px-1.5 py-0.5">{a.event_type}</span></td>
                      <td className="px-3 py-2 font-mono text-xs max-w-[180px] truncate">{a.record_id}</td><td className="px-3 py-2 font-mono text-xs whitespace-nowrap">{a.order_no}</td><td className="px-3 py-2 font-mono text-xs">{a.ip_address}</td>
                    </tr>
                    {open === a.id && (
                      <tr className="bg-slate-50 border-b" data-testid={`audit-row-detail-${a.id}`}><td /><td colSpan={9} className="px-3 py-3">
                        <div className="grid md:grid-cols-2 gap-3">
                          <div><div className="text-[11px] font-semibold uppercase text-muted-foreground mb-1">Previous value</div><pre className="text-xs bg-white border border-red-100 rounded p-2 overflow-auto max-h-56 whitespace-pre-wrap">{a.previous_value ? JSON.stringify(parseJSON(a.previous_value), null, 2) : "—"}</pre></div>
                          <div><div className="text-[11px] font-semibold uppercase text-muted-foreground mb-1">New value</div><pre className="text-xs bg-white border border-emerald-100 rounded p-2 overflow-auto max-h-56 whitespace-pre-wrap">{a.new_value ? JSON.stringify(parseJSON(a.new_value), null, 2) : "—"}</pre></div>
                        </div>
                        <div className="text-xs text-muted-foreground mt-2 space-y-0.5 break-all">{a.remarks && <div>Remarks: {a.remarks}</div>}<div>Device: {a.device_info || "—"}</div><div>Entry hash: <span className="font-mono">{a.entry_hash}</span></div></div>
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
                {data.items.length === 0 && <tr><td colSpan={10} className="text-center py-8 text-muted-foreground">No audit records match</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager data={data} page={page} setPage={setPage} />}
      </div>
    </div>
  );
}

const LOGIN_EVENTS = ["LOGIN_SUCCESS", "LOGIN_FAILED", "PASSWORD_VERIFIED", "MFA_FAILED", "ACCOUNT_LOCKED", "LOGOUT"];
const EV_TONE = { LOGIN_SUCCESS: "bg-emerald-50 text-emerald-800", LOGIN_FAILED: "bg-red-50 text-red-700", MFA_FAILED: "bg-red-50 text-red-700", ACCOUNT_LOCKED: "bg-red-100 text-red-800", LOGOUT: "bg-slate-100 text-slate-700" };

function LoginHistory() {
  const [q, setQ] = useState("");
  const [ev, setEv] = useState("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const load = useCallback(async () => { setData((await api.get("/login-history", { params: { q: q || undefined, event: ev === "all" ? undefined : ev, page } })).data); }, [q, ev, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  return (
    <div className="bg-card border rounded-lg">
      <div className="flex flex-col sm:flex-row gap-2 p-3 border-b">
        <div className="relative flex-1 max-w-sm"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="Username or IP…" value={q} onChange={(e) => { setPage(1); setQ(e.target.value); }} data-testid="login-history-search-input" /></div>
        <Select value={ev} onValueChange={(v) => { setPage(1); setEv(v); }}><SelectTrigger className="w-52" data-testid="login-history-event-filter"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All events</SelectItem>{LOGIN_EVENTS.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent></Select>
      </div>
      {!data ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[800px]" data-testid="login-history-table">
            <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="px-3 py-2">Date & time (IST)</th><th className="px-3 py-2">Username</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">IP address</th><th className="px-3 py-2">Device</th><th className="px-3 py-2">Remarks</th></tr></thead>
            <tbody>{data.items.map((r) => (
              <tr key={r.id} className="border-b"><td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(r.created_at)}</td><td className="px-3 py-2">{r.username}</td>
                <td className="px-3 py-2"><span className={cn("text-[11px] font-semibold rounded px-1.5 py-0.5", EV_TONE[r.event] || "bg-slate-100")}>{r.event}</span></td>
                <td className="px-3 py-2 font-mono text-xs">{r.ip_address}</td><td className="px-3 py-2 text-xs text-muted-foreground max-w-[320px] truncate" title={r.device_info}>{r.device_info}</td><td className="px-3 py-2 text-xs">{r.remarks}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {data && <Pager data={data} page={page} setPage={setPage} />}
    </div>
  );
}

export default function AuditHistory() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") === "logins" ? "logins" : "audit";
  return (
    <div data-testid="audit-page">
      <PageHeader eyebrow="Governance" title={tab === "logins" ? "Login History" : "Audit History"}
        subtitle={tab === "logins" ? "Every sign-in, failed attempt, MFA failure, lockout and sign-out." : "Append-only, hash-chained record of every important action. Entries cannot be edited or deleted."} />
      <div className="flex gap-1 mb-4 border-b">
        {[["audit", "Audit log"], ["logins", "Login history"]].map(([k, l]) => (
          <button key={k} onClick={() => setSp(k === "logins" ? { tab: "logins" } : {})} data-testid={`audit-tab-${k}`}
            className={cn("px-4 py-2 text-sm -mb-px border-b-2", tab === k ? "border-primary text-primary font-semibold" : "border-transparent text-slate-600")}>{l}</button>
        ))}
      </div>
      {tab === "audit" ? <AuditLog /> : <LoginHistory />}
    </div>
  );
}
