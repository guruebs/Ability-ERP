import React, { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Field } from "@/components/erp/common";

export default function ChangePasswordDialog({ open, onOpenChange, forced }) {
  const { refresh, signOut } = useAuth();
  const [f, setF] = useState({ current_password: "", new_password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    if (f.new_password !== f.confirm) { setErr("New passwords do not match"); return; }
    setBusy(true);
    try {
      await api.post("/auth/change-password", { current_password: f.current_password, new_password: f.new_password });
      toast.success("Password changed");
      setF({ current_password: "", new_password: "", confirm: "" });
      onOpenChange(false);
      await refresh();
    } catch (e2) { setErr(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!forced) onOpenChange(o); }}>
      <DialogContent data-testid="force-change-password-dialog" className="sm:max-w-md" onInteractOutside={(e) => forced && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{forced ? "Set your own password" : "Change password"}</DialogTitle>
          <DialogDescription>{forced ? "Your account uses a temporary password issued by IT/Admin. Choose a new password to continue." : "Minimum 8 characters with upper & lower case, a digit and a special character."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Current password" required><Input type="password" data-testid="change-password-current-input" value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} required /></Field>
          <Field label="New password" required><Input type="password" data-testid="change-password-new-input" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} required /></Field>
          <Field label="Confirm new password" required><Input type="password" data-testid="change-password-confirm-input" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></Field>
          {err && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" data-testid="change-password-error">{err}</div>}
          <DialogFooter className="gap-2">
            {forced ? <Button type="button" variant="outline" onClick={() => signOut()}>Sign out</Button>
              : <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>}
            <Button type="submit" disabled={busy} data-testid="change-password-submit-button">{busy ? "Saving…" : "Update password"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
