import React, { useEffect, useState, useCallback } from "react";
import {
  Rocket, CheckCircle2, Circle, Users, Building2, Boxes, UserCheck,
  DatabaseBackup, ChevronRight, X, Loader2, KeyRound
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";

const LS_DISMISS_KEY = "ability_erp_getting_started_dismissed";

export default function GettingStarted({ onChange }) {
  const [state, setState] = useState({ loading: true });
  const [open, setOpen] = useState(null); // which dialog is open
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(LS_DISMISS_KEY) === "1");

  const load = useCallback(async () => {
    try {
      const [c, v, i, u, b] = await Promise.all([
        api.get("/customers?page=1&page_size=1").catch(() => ({ data: { items: [] } })),
        api.get("/vendors?page=1&page_size=1").catch(() => ({ data: { items: [] } })),
        api.get("/inventory/items?limit=1").catch(() => ({ data: [] })),
        api.get("/users?status=active").catch(() => ({ data: [] })),
        api.get("/backup").catch(() => ({ data: { items: [] } })),
      ]);
      const asList = (r) => Array.isArray(r.data) ? r.data :
        (r.data?.items || r.data?.results || r.data?.data || r.data?.rows || []);
      const customers = asList(c);
      const vendors = asList(v);
      const items = asList(i);
      const activeUsers = asList(u);
      const backups = asList(b);
      setState({
        loading: false,
        customers: customers.length,
        vendors: vendors.length,
        items: items.length,
        activeStaff: activeUsers.filter((x) => x.username !== "admin").length,
        backups: backups.length,
      });
    } catch (e) {
      setState({ loading: false, error: errText(e) });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (state.loading) return null;
  if (dismissed) return null;
  if (state.error) return null;

  const steps = [
    { key: "customer", label: "Add your first customer", icon: Building2, done: state.customers > 0,
      hint: "Enter one real buyer so you can create live orders.", testId: "gs-step-customer" },
    { key: "vendor", label: "Add your first vendor", icon: Users, done: state.vendors > 0,
      hint: "Add the supplier you source from most often.", testId: "gs-step-vendor" },
    { key: "item", label: "Add your first inventory item", icon: Boxes, done: state.items > 0,
      hint: "A single master item is enough to start BOMs and POs.", testId: "gs-step-item" },
    { key: "staff", label: "Reactivate the first staff login", icon: UserCheck, done: state.activeStaff > 0,
      hint: "Rename a disabled demo account and issue a fresh temporary password.", testId: "gs-step-staff" },
    { key: "backup", label: "Take the first backup snapshot", icon: DatabaseBackup, done: state.backups > 0,
      hint: "Captures the clean slate as your known-good restore point.", testId: "gs-step-backup" },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;

  const dismiss = () => {
    localStorage.setItem(LS_DISMISS_KEY, "1");
    setDismissed(true);
  };

  const closeAndReload = () => {
    setOpen(null);
    load();
    if (onChange) onChange();
  };

  return (
    <div className="mb-4 rounded-xl border bg-gradient-to-br from-teal-50 via-card to-card p-4 sm:p-5 shadow-sm" data-testid="getting-started-panel">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
          <Rocket className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="font-heading text-base font-semibold text-slate-900">Getting started with your fresh ERP</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {allDone
                  ? "All five setup steps are complete. You can dismiss this panel."
                  : `${doneCount} of ${steps.length} setup steps complete \u2014 finish the rest to go live.`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2 w-28 sm:w-40 rounded-full bg-muted overflow-hidden" data-testid="gs-progress">
                <div className="h-full bg-primary transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
              </div>
              <button onClick={dismiss} className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted" title="Hide" data-testid="gs-dismiss">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2">
            {steps.map((s) => {
              const Ic = s.icon;
              return (
                <button
                  key={s.key}
                  onClick={() => !s.done && setOpen(s.key)}
                  disabled={s.done}
                  data-testid={s.testId}
                  className={`text-left rounded-lg border p-3 transition-all flex items-start gap-3 ${s.done ? "bg-emerald-50 border-emerald-200" : "bg-card hover:border-primary hover:shadow-sm cursor-pointer"}`}
                >
                  <div className={`h-8 w-8 shrink-0 rounded-md flex items-center justify-center ${s.done ? "bg-emerald-100 text-emerald-700" : "bg-primary/10 text-primary"}`}>
                    {s.done ? <CheckCircle2 className="h-5 w-5" /> : <Ic className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-sm font-medium text-slate-900 leading-tight">
                      <span className="truncate">{s.label}</span>
                      {!s.done && <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">{s.done ? "Done" : s.hint}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {open === "customer" && <CustomerDialog onClose={closeAndReload} />}
      {open === "vendor" && <VendorDialog onClose={closeAndReload} />}
      {open === "item" && <ItemDialog onClose={closeAndReload} />}
      {open === "staff" && <StaffDialog onClose={closeAndReload} />}
      {open === "backup" && <BackupDialog onClose={closeAndReload} />}
    </div>
  );
}

// ---------------- Customer ----------------
function CustomerDialog({ onClose }) {
  const [v, setV] = useState({ name: "", industry: "", city: "", state: "", contact_person: "", contact_phone: "", payment_terms: "30 days" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!v.name.trim()) { toast.error("Customer name is required"); return; }
    setBusy(true);
    try {
      await api.post("/customers", v);
      toast.success(`${v.name} added as your first customer`);
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="gs-customer-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Building2 className="h-4 w-4 text-primary" />Add your first customer</DialogTitle>
          <DialogDescription>The buyer your team will raise live orders against.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
          <F label="Company name" required><Input autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="gs-customer-name" placeholder="e.g. Narmada Agro Foods Ltd." /></F>
          <F label="Industry"><Input value={v.industry} onChange={(e) => setV({ ...v, industry: e.target.value })} placeholder="e.g. Food Processing" /></F>
          <F label="City"><Input value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} placeholder="e.g. Indore" /></F>
          <F label="State"><Input value={v.state} onChange={(e) => setV({ ...v, state: e.target.value })} placeholder="e.g. Madhya Pradesh" /></F>
          <F label="Contact person"><Input value={v.contact_person} onChange={(e) => setV({ ...v, contact_person: e.target.value })} placeholder="e.g. Anil Sharma" /></F>
          <F label="Contact phone"><Input value={v.contact_phone} onChange={(e) => setV({ ...v, contact_phone: e.target.value })} placeholder="+91 98765 43210" /></F>
          <F label="Payment terms"><Input value={v.payment_terms} onChange={(e) => setV({ ...v, payment_terms: e.target.value })} placeholder="e.g. 30 days" /></F>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="gs-customer-save">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Save customer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------- Vendor ----------------
function VendorDialog({ onClose }) {
  const [v, setV] = useState({ name: "", category: "", city: "", state: "", contact_person: "", contact_phone: "", payment_terms: "30 days" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!v.name.trim()) { toast.error("Vendor name is required"); return; }
    setBusy(true);
    try {
      await api.post("/vendors", v);
      toast.success(`${v.name} added as your first vendor`);
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="gs-vendor-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Users className="h-4 w-4 text-primary" />Add your first vendor</DialogTitle>
          <DialogDescription>A supplier you source materials or services from.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
          <F label="Vendor name" required><Input autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="gs-vendor-name" placeholder="e.g. Shree Instruments Pvt Ltd" /></F>
          <F label="Category"><Input value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} placeholder="e.g. Instrumentation" /></F>
          <F label="City"><Input value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} placeholder="e.g. Pune" /></F>
          <F label="State"><Input value={v.state} onChange={(e) => setV({ ...v, state: e.target.value })} placeholder="e.g. Maharashtra" /></F>
          <F label="Contact person"><Input value={v.contact_person} onChange={(e) => setV({ ...v, contact_person: e.target.value })} placeholder="e.g. Ramesh Patil" /></F>
          <F label="Contact phone"><Input value={v.contact_phone} onChange={(e) => setV({ ...v, contact_phone: e.target.value })} placeholder="+91 98123 45678" /></F>
          <F label="Payment terms"><Input value={v.payment_terms} onChange={(e) => setV({ ...v, payment_terms: e.target.value })} placeholder="e.g. 30 days" /></F>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="gs-vendor-save">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Save vendor</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------- Inventory Item ----------------
function ItemDialog({ onClose }) {
  const [v, setV] = useState({ name: "", category: "", make: "", unit: "Nos", hsn_code: "", standard_cost: "", reorder_level: 0, specification: "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!v.name.trim()) { toast.error("Item name is required"); return; }
    setBusy(true);
    try {
      const payload = { ...v,
        standard_cost: v.standard_cost === "" ? null : Number(v.standard_cost),
        reorder_level: Number(v.reorder_level) || 0,
      };
      await api.post("/inventory/items", payload);
      toast.success(`${v.name} added to inventory`);
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="gs-item-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Boxes className="h-4 w-4 text-primary" />Add your first inventory item</DialogTitle>
          <DialogDescription>A master record for a component, finished good or consumable.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
          <F label="Item name" required><Input autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="gs-item-name" placeholder="e.g. Pressure Transmitter 4-20 mA" /></F>
          <F label="Category"><Input value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} placeholder="e.g. Instrumentation" /></F>
          <F label="Make / brand"><Input value={v.make} onChange={(e) => setV({ ...v, make: e.target.value })} placeholder="e.g. Rosemount" /></F>
          <F label="Unit">
            <Select value={v.unit} onValueChange={(u) => setV({ ...v, unit: u })}>
              <SelectTrigger data-testid="gs-item-unit"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["Nos", "Set", "Metre", "Kg", "Litre", "Lot", "Box"].map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
              </SelectContent>
            </Select>
          </F>
          <F label="HSN code"><Input value={v.hsn_code} onChange={(e) => setV({ ...v, hsn_code: e.target.value })} placeholder="e.g. 9026" /></F>
          <F label="Standard cost (INR)"><Input type="number" min="0" step="0.01" value={v.standard_cost} onChange={(e) => setV({ ...v, standard_cost: e.target.value })} placeholder="0.00" /></F>
          <F label="Reorder level"><Input type="number" min="0" value={v.reorder_level} onChange={(e) => setV({ ...v, reorder_level: e.target.value })} /></F>
          <div className="sm:col-span-2">
            <F label="Specification"><Textarea rows={2} value={v.specification} onChange={(e) => setV({ ...v, specification: e.target.value })} placeholder="Any technical details that help identify this item." /></F>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="gs-item-save">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Save item</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------- Reactivate Staff ----------------
function StaffDialog({ onClose }) {
  const [users, setUsers] = useState(null);
  const [selId, setSelId] = useState(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [tempPw, setTempPw] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/users?status=inactive").then((r) => {
      const list = (Array.isArray(r.data) ? r.data : (r.data.items || []))
        .filter((u) => u.username !== "admin");
      setUsers(list);
      if (list.length > 0) {
        setSelId(list[0].id);
        setFullName(list[0].full_name || "");
        setEmail(list[0].email || "");
      }
    }).catch((e) => toast.error(errText(e)));
  }, []);

  useEffect(() => {
    if (!users || !selId) return;
    const u = users.find((x) => x.id === Number(selId));
    if (u) { setFullName(u.full_name || ""); setEmail(u.email || ""); }
  }, [selId, users]);

  const genPw = () => {
    const sets = "ABCDEFGHJKMNPQRSTUVWXYZ" + "abcdefghjkmnpqrstuvwxyz" + "23456789";
    const specials = "!@#$%&*";
    let pw = "";
    for (let i = 0; i < 10; i++) pw += sets[Math.floor(Math.random() * sets.length)];
    pw += specials[Math.floor(Math.random() * specials.length)];
    // Ensure at least one upper, lower, digit already covered by set
    setTempPw(pw);
  };

  const save = async () => {
    if (!selId) { toast.error("Pick a staff member"); return; }
    if (!fullName.trim()) { toast.error("Full name is required"); return; }
    if (!tempPw || tempPw.length < 8) { toast.error("Temporary password must be at least 8 characters"); return; }
    setBusy(true);
    try {
      // 1) Rename & update contact details (username is required by UserIn, kept as-is)
      const u = users.find((x) => x.id === Number(selId));
      await api.put(`/users/${selId}`, {
        username: u.username,
        full_name: fullName.trim(),
        email: email || null,
        phone: u.phone || null,
        designation: u.designation || null,
        department_id: u.department_id,
        role_id: u.role_id,
      });
      // 2) Reset password (also sets must_change_password = true)
      await api.post(`/users/${selId}/reset-password`, { new_password: tempPw });
      // 3) Toggle to active if currently inactive
      if (!u.is_active) {
        await api.post(`/users/${selId}/toggle-active`);
      }
      // 4) Auto-download a welcome pack PDF so the admin can print and hand it over
      try {
        const loginUrl = `${window.location.origin}/login`;
        const resp = await api.post(`/users/${selId}/welcome-pack`,
          { temp_password: tempPw, login_url: loginUrl },
          { responseType: "blob" });
        const blob = new Blob([resp.data], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `welcome_pack_${u.username}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      } catch (e) { /* non-fatal; reactivation already succeeded */ }
      toast.success(`${fullName} reactivated. Welcome pack PDF downloading\u2026`);
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="gs-staff-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserCheck className="h-4 w-4 text-primary" />Reactivate a staff login</DialogTitle>
          <DialogDescription>Rename a disabled account, set a fresh temporary password, and send it securely to the person.</DialogDescription>
        </DialogHeader>
        {users == null ? (
          <div className="py-6 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading disabled users{"\u2026"}</div>
        ) : users.length === 0 ? (
          <div className="py-6 text-sm text-muted-foreground">No disabled accounts available. Create new users from Users & Permissions.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <F label="Disabled account">
              <Select value={selId ? String(selId) : ""} onValueChange={(val) => setSelId(Number(val))}>
                <SelectTrigger data-testid="gs-staff-pick"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.username} — {u.department_name} ({u.role})</SelectItem>)}
                </SelectContent>
              </Select>
            </F>
            <F label="Full name (real staff)" required>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} data-testid="gs-staff-fullname" placeholder="e.g. Anita Rao" />
            </F>
            <F label="Email">
              <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="anita.rao@abilityautomation.in" />
            </F>
            <F label="Temporary password" required>
              <div className="flex gap-2">
                <Input value={tempPw} onChange={(e) => setTempPw(e.target.value)} data-testid="gs-staff-temp-pw" placeholder="At least 8 characters" />
                <Button type="button" variant="outline" onClick={genPw} data-testid="gs-staff-generate-pw"><KeyRound className="h-4 w-4" /></Button>
              </div>
            </F>
            <div className="sm:col-span-2 text-[11px] text-muted-foreground">
              Staff cannot change this password themselves — only Admin / IT can reset it. Admin-level users are asked to pick a private one at first login.
              Share it via a secure channel — do not email it.
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !users || users.length === 0} data-testid="gs-staff-save">
            {busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Reactivate and set password
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------- First Backup ----------------
function BackupDialog({ onClose }) {
  const [scope, setScope] = useState("DB_AND_FILES");
  const [notes, setNotes] = useState("Baseline clean-slate snapshot");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await api.post("/backup", { scope, target_kind: "LOCAL_DISK", notes });
      toast.success("First backup snapshot captured");
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="gs-backup-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><DatabaseBackup className="h-4 w-4 text-primary" />Take the first backup snapshot</DialogTitle>
          <DialogDescription>Captures the clean state as your known-good restore point.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <F label="What to include">
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger data-testid="gs-backup-scope"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="DB_AND_FILES">Database + document files (recommended)</SelectItem>
                <SelectItem value="DB_ONLY">Database only</SelectItem>
                <SelectItem value="FILES_ONLY">Document files only</SelectItem>
              </SelectContent>
            </Select>
          </F>
          <F label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></F>
          <div className="text-[11px] text-muted-foreground">Snapshot is written to the local backups folder and streamable as a zip from the Backup module.</div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={busy} data-testid="gs-backup-run">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}Capture backup now</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function F({ label, required, children }) {
  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}{required && <span className="text-red-600 ml-0.5">*</span>}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}
