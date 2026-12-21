import React, { useState } from "react";
import { KeyRound, ShieldAlert, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errText } from "@/lib/api";

const rules = [
  { test: (p) => p.length >= 8, text: "At least 8 characters" },
  { test: (p) => /[A-Z]/.test(p) && /[a-z]/.test(p), text: "Upper & lower case letters" },
  { test: (p) => /\d/.test(p), text: "A digit" },
  { test: (p) => /[^A-Za-z0-9]/.test(p), text: "A special character" },
];

export default function ForcePasswordChange() {
  const { user, refresh, signOut } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const allPass = rules.every((r) => r.test(next));
  const matches = next.length > 0 && next === confirm;
  const differs = next !== current;

  const submit = async (e) => {
    e.preventDefault();
    if (!allPass) { toast.error("Password does not meet the policy"); return; }
    if (!matches) { toast.error("New password and confirmation do not match"); return; }
    if (!differs) { toast.error("New password must differ from the current one"); return; }
    setBusy(true);
    try {
      await api.post("/auth/change-password", { current_password: current, new_password: next });
      toast.success("Password updated. Welcome in.");
      await refresh();
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-50 via-background to-background p-5" data-testid="force-password-screen">
      <div className="w-full max-w-md bg-card border rounded-xl shadow-sm p-7">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-lg bg-amber-100 text-amber-900 flex items-center justify-center">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">Set a new admin password</h1>
            <p className="text-xs text-muted-foreground">Signed in as <span className="font-medium">{user?.username}</span></p>
          </div>
        </div>
        <p className="text-sm text-muted-foreground mt-4">
          The default password shipped with this install must be rotated before you can access the ERP.
          Choose a strong password you have not used anywhere else.
        </p>

        <form onSubmit={submit} className="space-y-4 mt-5" data-testid="force-password-form">
          <div>
            <Label htmlFor="cp-cur">Current password</Label>
            <Input id="cp-cur" type="password" autoComplete="current-password" value={current}
                   onChange={(e) => setCurrent(e.target.value)} required
                   data-testid="force-current-password" autoFocus />
          </div>
          <div>
            <Label htmlFor="cp-new">New password</Label>
            <Input id="cp-new" type="password" autoComplete="new-password" value={next}
                   onChange={(e) => setNext(e.target.value)} required
                   data-testid="force-new-password" />
          </div>
          <div>
            <Label htmlFor="cp-conf">Confirm new password</Label>
            <Input id="cp-conf" type="password" autoComplete="new-password" value={confirm}
                   onChange={(e) => setConfirm(e.target.value)} required
                   data-testid="force-confirm-password" />
          </div>

          <ul className="text-xs space-y-1 bg-muted/40 border rounded-md p-3">
            {rules.map((r, i) => {
              const ok = r.test(next);
              return (
                <li key={i} className={ok ? "text-emerald-700" : "text-muted-foreground"} data-testid={`rule-${i}`}>
                  <span className="inline-block w-4">{ok ? "\u2713" : "\u2022"}</span>{r.text}
                </li>
              );
            })}
            <li className={matches ? "text-emerald-700" : "text-muted-foreground"} data-testid="rule-match">
              <span className="inline-block w-4">{matches ? "\u2713" : "\u2022"}</span>Confirmation matches
            </li>
            <li className={differs && next.length > 0 ? "text-emerald-700" : "text-muted-foreground"} data-testid="rule-differ">
              <span className="inline-block w-4">{differs && next.length > 0 ? "\u2713" : "\u2022"}</span>Different from current password
            </li>
          </ul>

          <Button type="submit" className="w-full h-10" disabled={busy || !allPass || !matches || !differs}
                  data-testid="force-password-submit">
            <KeyRound className="h-4 w-4 mr-2" />{busy ? "Saving\u2026" : "Save and continue"}
          </Button>
        </form>

        <div className="mt-4 text-center">
          <button type="button" onClick={() => signOut()} className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1" data-testid="force-password-signout">
            <LogOut className="h-3 w-3" />Sign out instead
          </button>
        </div>
      </div>
    </div>
  );
}
