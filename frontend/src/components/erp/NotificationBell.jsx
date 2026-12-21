import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, CheckCheck, AlertTriangle, Info, CheckCircle2, AlertOctagon, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { fmtDate } from "@/lib/format";

const ICONS = { CRITICAL: AlertOctagon, WARNING: AlertTriangle, SUCCESS: CheckCircle2, INFO: Info };
const TONES = {
  CRITICAL: "text-red-700 bg-red-50",
  WARNING: "text-amber-700 bg-amber-50",
  SUCCESS: "text-emerald-700 bg-emerald-50",
  INFO: "text-sky-700 bg-sky-50",
};

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(null); // notification id currently being acted on
  const [rejectFor, setRejectFor] = useState(null); // notification object awaiting rejection reason
  const [reason, setReason] = useState("");

  const loadCount = useCallback(async () => {
    try { const r = await api.get("/notifications/unread-count"); setCount(r.data.count || 0); } catch {}
  }, []);
  const loadRows = useCallback(async () => {
    try { const r = await api.get("/notifications", { params: { limit: 20 } }); setRows(r.data); } catch {}
  }, []);
  useEffect(() => { loadCount(); const t = setInterval(loadCount, 30000); return () => clearInterval(t); }, [loadCount]);
  useEffect(() => { if (open) loadRows(); }, [open, loadRows]);

  const markRead = async (n) => {
    try { await api.post(`/notifications/${n.id}/read`); loadCount(); setRows((r) => r.map((x) => x.id === n.id ? { ...x, is_read: true } : x)); }
    catch (e) { toast.error(errText(e)); }
  };
  const markAll = async () => {
    try { const r = await api.post("/notifications/mark-all-read"); toast.success(`Marked ${r.data.marked} as read`); loadCount(); loadRows(); }
    catch (e) { toast.error(errText(e)); }
  };

  const quickApprove = async (n) => {
    setBusy(n.id);
    try {
      const r = await api.post(`/notifications/${n.id}/action`, { action: "approve" });
      toast.success(r.data?.message || "Approved");
      // Drop the notification locally so the list clears instantly
      setRows((prev) => prev.filter((x) => x.id !== n.id));
      loadCount();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(null); }
  };
  const confirmReject = async () => {
    if (!rejectFor) return;
    setBusy(rejectFor.id);
    try {
      const r = await api.post(`/notifications/${rejectFor.id}/action`, { action: "reject", remarks: reason });
      toast.success(r.data?.message || "Rejected");
      setRows((prev) => prev.filter((x) => x.id !== rejectFor.id));
      setRejectFor(null); setReason("");
      loadCount();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(null); }
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="relative" data-testid="notification-bell">
            <Bell className="h-5 w-5" />
            {count > 0 && (<span className="absolute -top-1 -right-1 h-5 min-w-5 px-1 rounded-full bg-red-600 text-white text-[10px] font-semibold flex items-center justify-center" data-testid="notification-count">{count > 99 ? "99+" : count}</span>)}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[440px] p-0" data-testid="notification-panel">
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <div><div className="text-sm font-semibold">Notifications</div><div className="text-[11px] text-muted-foreground">{count} unread</div></div>
            <div className="flex gap-1">
              {count > 0 && <Button size="sm" variant="outline" onClick={markAll} data-testid="mark-all-read"><CheckCheck className="h-3.5 w-3.5 mr-1" />Mark all read</Button>}
              <Button size="sm" variant="ghost" asChild><Link to="/notifications" onClick={() => setOpen(false)} data-testid="open-notifications">Open all</Link></Button>
            </div>
          </div>
          <ScrollArea className="max-h-[460px]">
            {rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">You're all caught up</div>
            ) : (
              <div className="divide-y">
                {rows.map((n) => {
                  const Icon = ICONS[n.severity] || Info;
                  const actionable = Array.isArray(n.actions) && n.actions.length > 0;
                  return (
                    <div key={n.id} className={`flex gap-3 px-4 py-3 ${n.is_read ? "opacity-70" : ""}`} data-testid={`notification-row-${n.id}`}>
                      <div className={`h-8 w-8 rounded-md flex items-center justify-center shrink-0 ${TONES[n.severity] || TONES.INFO}`}><Icon className="h-4 w-4" /></div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{n.title}</div>
                        {n.body && <div className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.body}</div>}
                        <div className="text-[11px] text-muted-foreground mt-1">{n.module} {"\u00b7"} {fmtDate(n.created_at)}</div>
                        {actionable && (
                          <div className="mt-2 flex gap-2" data-testid={`quick-actions-${n.id}`}>
                            <Button size="sm" className="h-7 px-3" disabled={busy === n.id} onClick={() => quickApprove(n)} data-testid={`quick-approve-${n.id}`}>
                              <Check className="h-3.5 w-3.5 mr-1" />Approve
                            </Button>
                            <Button size="sm" variant="outline" className="h-7 px-3" disabled={busy === n.id} onClick={() => { setRejectFor(n); setReason(""); }} data-testid={`quick-reject-${n.id}`}>
                              <X className="h-3.5 w-3.5 mr-1" />Reject
                            </Button>
                          </div>
                        )}
                      </div>
                      {!n.is_read && !actionable && (
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => markRead(n)} data-testid={`mark-read-${n.id}`} title="Mark read"><Check className="h-4 w-4" /></Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </PopoverContent>
      </Popover>

      <Dialog open={!!rejectFor} onOpenChange={(v) => { if (!v) { setRejectFor(null); setReason(""); } }}>
        <DialogContent className="sm:max-w-md" data-testid="bell-reject-dialog">
          <DialogHeader>
            <DialogTitle>Reject this timesheet</DialogTitle>
            <DialogDescription>Staff will see your reason in their notifications and can resubmit.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-700">Reason</label>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. missing order link, hours look off" data-testid="bell-reject-reason" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRejectFor(null); setReason(""); }} disabled={busy !== null}>Cancel</Button>
            <Button variant="destructive" onClick={confirmReject} disabled={busy !== null} data-testid="bell-reject-confirm">Send rejection</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
