import React, { useEffect, useState } from "react";
import { Cake, Award, X, CalendarDays, Send, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const dayLabel = (iso, daysAway) => {
  const d = new Date(`${iso}T00:00:00`);
  const txt = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  return `${txt} · ${daysAway === 1 ? "tomorrow" : `in ${daysAway} days`}`;
};

const defaultWish = (it, company) => {
  const first = (it.name || "").split(" ")[0];
  return it.kind === "BIRTHDAY"
    ? `Happy Birthday, ${first}! Wishing you a wonderful year ahead, full of good health and happiness. Have a great day!`
    : `Congratulations on completing ${it.years} ${it.years === 1 ? "year" : "years"} with ${company || "us"}, ${first}! Thank you for your hard work and commitment. Here's to many more.`;
};

function WishAction({ it, onWish }) {
  if (it.wished) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-700 whitespace-nowrap" data-testid={`wish-sent-${it.kind.toLowerCase()}-${it.employee_id}`}>
        <Check className="h-3.5 w-3.5" />Wished{it.wished_by ? ` by ${it.wished_by}` : ""}
      </span>
    );
  }
  if (!it.has_login) return <span className="text-xs text-muted-foreground whitespace-nowrap" data-testid={`wish-no-login-${it.employee_id}`}>No ERP login</span>;
  return (
    <Button size="sm" variant="outline" className="h-7 px-2 text-xs bg-white/80" onClick={() => onWish(it)}
            data-testid={`wish-btn-${it.kind.toLowerCase()}-${it.employee_id}`}>
      <Send className="h-3 w-3 mr-1" />Send wish
    </Button>
  );
}

function Line({ it, prefix, onWish }) {
  return (
    <li className="text-sm text-slate-700 flex flex-wrap items-start gap-1.5"
        data-testid={`${prefix}-${it.kind.toLowerCase()}-${it.employee_id}`}>
      {it.kind === "BIRTHDAY"
        ? <Cake className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
        : <Award className="h-3.5 w-3.5 text-sky-700 shrink-0 mt-0.5" />}
      <span>
        <span className="font-medium">{it.name}</span>
        {it.designation ? <span className="text-muted-foreground"> · {it.designation}</span> : null}
        {" — "}
        {it.kind === "BIRTHDAY" ? "Birthday" : `${ordinal(it.years)} work anniversary`}
      </span>
      {onWish && <span className="ml-auto"><WishAction it={it} onWish={onWish} /></span>}
    </li>
  );
}

export function CelebrationsBanner() {
  const [today, setToday] = useState(null);
  const [upcoming, setUpcoming] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [wishing, setWishing] = useState(null);
  const { user } = useAuth();

  const loadToday = () => api.get("/hr/celebrations/today").then((r) => setToday(r.data)).catch(() => {});

  useEffect(() => {
    api.get("/hr/celebrations/today").then((r) => {
      setToday(r.data);
      if (r.data?.date && sessionStorage.getItem(`celebrations-dismissed-${r.data.date}`)) setHidden(true);
    }).catch(() => setToday(null));
    api.get("/hr/celebrations/upcoming", { params: { days: 7 } })
      .then((r) => setUpcoming(r.data)).catch(() => setUpcoming(null));
  }, []);

  const todayItems = today?.visible ? today.items || [] : [];
  const upItems = upcoming?.visible ? upcoming.items || [] : [];
  if (hidden || (!todayItems.length && !upItems.length)) return null;

  const dismiss = () => {
    if (today?.date) sessionStorage.setItem(`celebrations-dismissed-${today.date}`, "1");
    setHidden(true);
  };

  // group upcoming by date
  const groups = [];
  upItems.forEach((it) => {
    const g = groups.find((x) => x.date === it.date);
    if (g) g.items.push(it); else groups.push({ date: it.date, days_away: it.days_away, items: [it] });
  });

  return (
    <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 flex items-start gap-3" data-testid="celebrations-banner" role="status">
      <span className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center bg-amber-100 text-amber-700">
        <Cake className="h-4 w-4" />
      </span>
      <div className="flex-1 min-w-0 grid gap-3 md:grid-cols-2">
        <div data-testid="celebrations-today">
          <div className="text-sm font-semibold text-slate-900">Celebrations today</div>
          {todayItems.length ? (
            <ul className="mt-1 space-y-1">
              {todayItems.map((it) => <Line key={`${it.kind}-${it.employee_id}`} it={it} prefix="celebration" onWish={setWishing} />)}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground" data-testid="celebrations-today-empty">Nothing today.</p>
          )}
        </div>
        <div data-testid="celebrations-upcoming">
          <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5 text-slate-500" />Coming up in the next 7 days
          </div>
          {groups.length ? (
            <div className="mt-1 space-y-2">
              {groups.map((g) => (
                <div key={g.date} data-testid={`celebrations-upcoming-day-${g.date}`}>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{dayLabel(g.date, g.days_away)}</div>
                  <ul className="space-y-1">
                    {g.items.map((it) => <Line key={`${it.kind}-${it.employee_id}`} it={it} prefix="upcoming" />)}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground" data-testid="celebrations-upcoming-empty">Nothing in the next 7 days.</p>
          )}
        </div>
      </div>
      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={dismiss}
              aria-label="Dismiss celebrations" data-testid="celebrations-banner-dismiss">
        <X className="h-4 w-4" />
      </Button>
      {wishing && <WishDialog it={wishing} company={user?.company_name} onClose={(sent) => { setWishing(null); if (sent) loadToday(); }} />}
    </div>
  );
}

function WishDialog({ it, company, onClose }) {
  const [msg, setMsg] = useState(() => defaultWish(it, company));
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api.post("/hr/celebrations/wish", { employee_id: it.employee_id, kind: it.kind, message: msg });
      toast.success(`Wish sent to ${it.name}`);
      onClose(true);
    } catch (e) {
      toast.error(errText(e));
      if (e?.response?.status === 409) onClose(true);
    }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent data-testid="wish-dialog">
        <DialogHeader>
          <DialogTitle>{it.kind === "BIRTHDAY" ? `Birthday wish for ${it.name}` : `Anniversary wish for ${it.name}`}</DialogTitle>
          <DialogDescription>It lands on {it.name.split(" ")[0]}'s notification bell, signed with your name. Edit it if you like.</DialogDescription>
        </DialogHeader>
        <div className="py-2">
          <Label className="text-xs">Message</Label>
          <Textarea rows={4} maxLength={500} value={msg} onChange={(e) => setMsg(e.target.value)} className="mt-1" data-testid="wish-message" />
          <div className="text-[11px] text-muted-foreground mt-1 text-right">{msg.length}/500</div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose(false)} disabled={busy}>Cancel</Button>
          <Button onClick={send} disabled={busy || !msg.trim()} data-testid="wish-send-btn">
            {busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}Send wish
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default CelebrationsBanner;
