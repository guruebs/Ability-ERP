import React, { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bell, Info, AlertTriangle, CheckCircle2, AlertOctagon, CheckCheck, Flame } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, EmptyState, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

const ICONS = { CRITICAL: AlertOctagon, WARNING: AlertTriangle, SUCCESS: CheckCircle2, INFO: Info };
const TONES = {
  CRITICAL: "text-red-700 bg-red-50 border-red-200",
  WARNING: "text-amber-700 bg-amber-50 border-amber-200",
  SUCCESS: "text-emerald-700 bg-emerald-50 border-emerald-200",
  INFO: "text-sky-700 bg-sky-50 border-sky-200",
};

export default function Notifications() {
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [unread, setUnread] = useState(false);
  const [q, setQ] = useState("");
  const [sev, setSev] = useState(params.get("preset") === "watchlist" ? "CRITICAL" : "all");
  const [watchlist, setWatchlist] = useState(params.get("preset") === "watchlist");
  const load = useCallback(async () => {
    const r = await api.get("/notifications", { params: { unread_only: unread, limit: 200 } });
    setRows(r.data);
  }, [unread]);
  useEffect(() => { load(); }, [load]);
  const markRead = async (n) => { try { await api.post(`/notifications/${n.id}/read`); load(); } catch (e) { toast.error(errText(e)); } };
  const markAll = async () => { try { const r = await api.post("/notifications/mark-all-read"); toast.success(`Marked ${r.data.marked} as read`); load(); } catch (e) { toast.error(errText(e)); } };
  const applyWatchlist = (on) => {
    setWatchlist(on);
    if (on) { setSev("all"); setUnread(true); setParams({ preset: "watchlist" }); }
    else { setParams({}); }
  };
  if (!rows) return <Loading />;
  const filtered = rows.filter((n) => {
    if (watchlist && !["CRITICAL", "WARNING"].includes(n.severity)) return false;
    if (!watchlist && sev !== "all" && n.severity !== sev) return false;
    if (q && !((n.title + " " + (n.body || "")).toLowerCase().includes(q.toLowerCase()))) return false;
    return true;
  });
  return (
    <div data-testid="notifications-page">
      <PageHeader eyebrow="Admin" title="Notifications" subtitle="Every alert, digest and approval nudge is delivered here — email is intentionally disabled.">
        <Button variant={watchlist ? "default" : "outline"} onClick={() => applyWatchlist(!watchlist)} data-testid="watchlist-toggle" className={watchlist ? "bg-red-700 hover:bg-red-800" : ""}><Flame className="h-4 w-4 mr-1.5" />{watchlist ? "Watchlist on" : "Management watchlist"}</Button>
        <Button variant="outline" onClick={markAll} data-testid="mark-all-page"><CheckCheck className="h-4 w-4 mr-1.5" />Mark all read</Button>
      </PageHeader>
      {watchlist && (<div className="bg-red-50 border border-red-200 rounded-md px-3 py-2 text-xs text-red-900 mb-3" data-testid="watchlist-banner">Showing only <b>Critical & Warning</b> items that are still unread. Clear the toggle to see everything.</div>)}
      <div className="flex flex-wrap gap-2 mb-3">
        <Input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" data-testid="notifications-search" />
        {!watchlist && (<Select value={sev} onValueChange={setSev}><SelectTrigger className="w-[180px]" data-testid="notifications-severity"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All severities</SelectItem>{Object.keys(ICONS).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>)}
        {!watchlist && (<Button variant={unread ? "default" : "outline"} onClick={() => setUnread(!unread)} data-testid="toggle-unread-only">{unread ? "Unread only" : "All notifications"}</Button>)}
      </div>
      {filtered.length === 0 ? <EmptyState icon={Bell} title="Inbox is clear" text="When approvals, digests or alerts fire they'll show up here." /> : (
        <div className="space-y-2">{filtered.map((n) => {
          const Icon = ICONS[n.severity] || Info;
          return (<div key={n.id} className={`bg-card border rounded-lg p-3 flex gap-3 ${n.is_read ? "opacity-80" : ""}`} data-testid={`notif-row-${n.id}`}>
            <div className={`h-9 w-9 rounded-md flex items-center justify-center shrink-0 border ${TONES[n.severity] || TONES.INFO}`}><Icon className="h-4 w-4" /></div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{n.title}</div>
                  {n.body && <div className="text-sm text-muted-foreground mt-1">{n.body}</div>}
                  <div className="text-[11px] text-muted-foreground mt-1.5">{n.module} · {n.event} · {fmtDate(n.created_at)}{n.record_ref ? ` · ${n.record_ref}` : ""}</div>
                </div>
                <div className="flex gap-1 shrink-0">
                  {n.link_path && <Button size="sm" variant="outline" asChild><Link to={n.link_path} data-testid={`open-link-${n.id}`}>Open</Link></Button>}
                  {!n.is_read && <Button size="sm" variant="ghost" onClick={() => markRead(n)} data-testid={`notif-read-${n.id}`}>Mark read</Button>}
                </div>
              </div>
            </div>
          </div>);
        })}</div>)}
    </div>
  );
}
