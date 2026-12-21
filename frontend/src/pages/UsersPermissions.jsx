import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Search, MoreHorizontal, ShieldCheck, Lock, Save, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import { PageHeader, Field, Loading } from "@/components/erp/common";
import { cn } from "@/lib/utils";

const SCOPES = { ALL: "All orders, all document categories", ALL_ORDERS: "All orders, category-restricted", ASSIGNED: "Assigned orders only, category-restricted" };

function UserDialog({ open, onOpenChange, initial, depts, roles, onSaved }) {
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF(initial ? { ...initial, employee_code: initial.employee_code || "", department_id: String(initial.department_id), role_id: String(initial.role_id) } : { employee_code: "", username: "", full_name: "", email: "", phone: "", designation: "", department_id: "", role_id: "", password: "" }); }, [open, initial]);
  const deptRoles = roles.filter((r) => String(r.department_id) === f.department_id && r.is_active);
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    const trimmedEmp = String(f.employee_code || "").trim();
    const body = { ...f, employee_code: initial ? trimmedEmp : (trimmedEmp || undefined), department_id: Number(f.department_id), role_id: Number(f.role_id) };
    try {
      if (initial) await api.put(`/users/${initial.id}`, body); else await api.post("/users", body);
      toast.success(initial ? "User updated" : "User created — share the username and password with them. Only Admin / IT can change staff passwords.");
      onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" data-testid="user-form-dialog">
        <DialogHeader><DialogTitle>{initial ? `Edit ${initial.full_name}` : "New user"}</DialogTitle><DialogDescription>Department and role decide what the employee can see and do.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Full name" required><Input data-testid="user-fullname-input" value={f.full_name || ""} onChange={set("full_name")} required /></Field>
          <Field label="Employee ID" required={!!initial} hint={initial ? "Unique staff code" : "Optional — leave blank to auto-generate"}>
            <Input data-testid="user-employee-code-input" value={f.employee_code || ""} onChange={set("employee_code")} placeholder={initial ? "EMP-0001" : "e.g. EMP-0101 (auto if blank)"} required={!!initial} />
          </Field>
          <Field label="Username" required><Input data-testid="user-username-input" value={f.username || ""} onChange={set("username")} disabled={!!initial} required /></Field>
          <Field label="Email"><Input type="email" data-testid="user-email-input" value={f.email || ""} onChange={set("email")} /></Field>
          <Field label="Phone"><Input data-testid="user-phone-input" value={f.phone || ""} onChange={set("phone")} /></Field>
          <Field label="Designation"><Input data-testid="user-designation-input" value={f.designation || ""} onChange={set("designation")} /></Field>
          <Field label="Department" required>
            <Select value={f.department_id || undefined} onValueChange={(v) => setF({ ...f, department_id: v, role_id: "" })}>
              <SelectTrigger data-testid="user-department-select"><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>{depts.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Role" required>
            <Select value={f.role_id || undefined} onValueChange={set("role_id")} disabled={!f.department_id}>
              <SelectTrigger data-testid="user-role-select"><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>{deptRoles.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {!initial && <Field label="Password" required className="sm:col-span-2" hint="8+ chars, upper & lower case, digit and special character. Staff cannot change it themselves — only Admin / IT can reset it."><Input type="text" data-testid="user-password-input" value={f.password || ""} onChange={set("password")} required /></Field>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={busy} data-testid="user-save-button">{busy ? "Saving…" : "Save user"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UsersTab({ depts, roles }) {
  const { can, user: me } = useAuth();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("all");
  const [dlg, setDlg] = useState({ open: false, initial: null });
  const [confirm, setConfirm] = useState(null);
  const [pw, setPw] = useState({ user: null, value: "" });
  const load = useCallback(async () => setRows((await api.get("/users", { params: { q: q || undefined, department_id: dept === "all" ? undefined : dept } })).data), [q, dept]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const doAction = async (u, path, msg) => { try { await api.post(`/users/${u.id}/${path}`); toast.success(msg); load(); } catch (e) { toast.error(errText(e)); } };
  const resetPw = async () => { try { const r = await api.post(`/users/${pw.user.id}/reset-password`, { new_password: pw.value }); toast.success(r.data?.must_change_password ? "Temporary password set — user must change it at next login" : "Password set — share it with the user (staff cannot change their own password)"); setPw({ user: null, value: "" }); load(); } catch (e) { toast.error(errText(e)); } };

  return (
    <div className="bg-card border rounded-lg">
      <div className="flex flex-col sm:flex-row gap-2 p-3 border-b">
        <div className="relative flex-1 max-w-sm"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="Name, username, employee code…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="users-search-input" /></div>
        <Select value={dept} onValueChange={setDept}><SelectTrigger className="w-56" data-testid="users-department-filter"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All departments</SelectItem>{depts.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>)}</SelectContent></Select>
        {can("users.create") && <Button className="sm:ml-auto" onClick={() => setDlg({ open: true, initial: null })} data-testid="users-new-button"><Plus className="h-4 w-4 mr-1.5" />New user</Button>}
      </div>
      {!rows ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[980px]" data-testid="users-table">
            <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="px-3 py-2">Employee ID</th><th className="px-3 py-2">Employee</th><th className="px-3 py-2">Username</th><th className="px-3 py-2">Department / role</th><th className="px-3 py-2">Security</th><th className="px-3 py-2">Last login</th><th className="px-3 py-2">Status</th><th className="w-10" /></tr></thead>
            <tbody>{rows.map((u) => (
              <tr key={u.id} className="border-b hover:bg-slate-50" data-testid={`user-row-${u.username}`}>
                <td className="px-3 py-2 font-mono text-xs whitespace-nowrap" data-testid={`user-empid-${u.username}`}>{u.employee_code || "—"}</td>
                <td className="px-3 py-2"><div className="font-medium">{u.full_name}</div>{u.designation && <div className="text-xs text-muted-foreground">{u.designation}</div>}</td>
                <td className="px-3 py-2 font-mono text-xs">{u.username}</td>
                <td className="px-3 py-2"><div>{u.department_name}</div><div className="text-xs text-muted-foreground">{u.role}</div></td>
                <td className="px-3 py-2"><div className="flex flex-wrap gap-1">
                  <span className={cn("text-[11px] font-semibold rounded px-1.5 py-0.5", u.mfa_enabled ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")}>{u.mfa_enabled ? "MFA ON" : "MFA PENDING"}</span>
                  {u.locked && <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 bg-red-50 text-red-700">LOCKED</span>}
                  {u.must_change_password && <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 bg-slate-100">TEMP PASSWORD</span>}
                </div></td>
                <td className="px-3 py-2 text-xs whitespace-nowrap">{fmtDateTime(u.last_login_at)}</td>
                <td className="px-3 py-2"><span className={cn("text-[11px] font-semibold", u.is_active ? "text-emerald-700" : "text-red-700")}>{u.is_active ? "ACTIVE" : "INACTIVE"}</span></td>
                <td className="px-2">{can("users.edit") && (
                  <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8" data-testid={`user-actions-${u.username}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setDlg({ open: true, initial: u })} data-testid="user-action-edit">Edit details</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setPw({ user: u, value: "" })} data-testid="user-action-reset-password">Reset password</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setConfirm({ u, path: "reset-mfa", title: "Reset authenticator?", text: `${u.full_name} will have to scan a new QR code at next login.`, msg: "Authenticator reset" })} data-testid="user-action-reset-mfa">Reset authenticator</DropdownMenuItem>
                      {u.locked && <DropdownMenuItem onClick={() => doAction(u, "unlock", "Account unlocked")} data-testid="user-action-unlock">Unlock account</DropdownMenuItem>}
                      <DropdownMenuSeparator />
                      {u.id !== me.id && <DropdownMenuItem className={u.is_active ? "text-red-700" : ""} onClick={() => setConfirm({ u, path: "toggle-active", title: u.is_active ? "Deactivate user?" : "Activate user?", text: u.is_active ? "All their sessions end immediately. History is retained." : "The user can sign in again.", msg: u.is_active ? "User deactivated" : "User activated" })} data-testid="user-action-toggle-active">{u.is_active ? "Deactivate" : "Activate"}</DropdownMenuItem>}
                    </DropdownMenuContent></DropdownMenu>)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <UserDialog open={dlg.open} initial={dlg.initial} onOpenChange={(o) => setDlg({ ...dlg, open: o })} depts={depts} roles={roles} onSaved={load} />
      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent data-testid="user-confirm-dialog"><AlertDialogHeader><AlertDialogTitle>{confirm?.title}</AlertDialogTitle><AlertDialogDescription>{confirm?.text}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction data-testid="user-confirm-button" onClick={() => doAction(confirm.u, confirm.path, confirm.msg)}>Confirm</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
      <Dialog open={!!pw.user} onOpenChange={(o) => !o && setPw({ user: null, value: "" })}>
        <DialogContent className="sm:max-w-md" data-testid="reset-password-dialog"><DialogHeader><DialogTitle>Reset password</DialogTitle><DialogDescription>Set a new password for {pw.user?.full_name}. Active sessions are ended. Staff cannot change it themselves; admin-level users must pick a private one at next login.</DialogDescription></DialogHeader>
          <Input data-testid="reset-password-input" value={pw.value} onChange={(e) => setPw({ ...pw, value: e.target.value })} placeholder="Temporary password" />
          <DialogFooter><Button variant="outline" onClick={() => setPw({ user: null, value: "" })}>Cancel</Button><Button onClick={resetPw} disabled={!pw.value} data-testid="reset-password-submit">Set password</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}

function RolesTab({ depts, roles, meta, reload }) {
  const { can } = useAuth();
  const [sel, setSel] = useState(null);
  const [perms, setPerms] = useState([]);
  const [busy, setBusy] = useState(false);
  const [newRole, setNewRole] = useState(null);
  const role = roles.find((r) => r.id === sel) || roles[0];
  useEffect(() => { if (role) setPerms(role.permissions); }, [role]);
  const dirty = role && JSON.stringify([...perms].sort()) !== JSON.stringify([...role.permissions].sort());
  const toggle = (p) => setPerms(perms.includes(p) ? perms.filter((x) => x !== p) : [...perms, p]);
  const editable = can("users.edit");
  const save = async () => {
    setBusy(true);
    try { const r = await api.put(`/roles/${role.id}/permissions`, { permissions: perms }); toast.success(`Permissions saved (${r.data.added.length} granted, ${r.data.removed.length} revoked)`); await reload(); } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  const createRole = async () => {
    try { const r = await api.post("/roles", { ...newRole, department_id: Number(newRole.department_id), permissions: [] }); toast.success("Role created"); setNewRole(null); await reload(); setSel(r.data.id); } catch (e) { toast.error(errText(e)); }
  };
  const grouped = useMemo(() => depts.map((d) => ({ d, roles: roles.filter((r) => r.department_id === d.id) })), [depts, roles]);
  if (!role) return <Loading />;
  return (
    <div className="grid lg:grid-cols-[280px_1fr] gap-4">
      <div className="bg-card border rounded-lg max-h-[70vh] overflow-y-auto scroll-thin" data-testid="roles-list">
        <div className="flex items-center justify-between px-3 py-2.5 border-b sticky top-0 bg-card"><span className="text-sm font-semibold">Roles</span>{can("users.create") && <Button size="sm" variant="outline" className="h-7" onClick={() => setNewRole({ name: "", department_id: "", level: "EXECUTIVE", description: "" })} data-testid="roles-new-button"><Plus className="h-3.5 w-3.5 mr-1" />New</Button>}</div>
        {grouped.map(({ d, roles: rs }) => (
          <div key={d.id} className="py-1"><div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{d.name}</div>
            {rs.map((r) => (
              <button key={r.id} onClick={() => setSel(r.id)} data-testid={`role-item-${r.id}`} className={cn("w-full text-left px-3 py-1.5 text-sm flex items-center justify-between", r.id === role.id ? "bg-accent text-accent-foreground font-medium" : "hover:bg-slate-50")}>
                <span className="truncate">{r.name}</span><span className="text-[11px] text-muted-foreground tabular">{r.user_count}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="bg-card border rounded-lg">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b">
          <div className="min-w-0"><div className="font-semibold" data-testid="role-matrix-title">{role.name}</div><div className="text-xs text-muted-foreground">{role.department_name} · {role.level} · {role.user_count} user(s) · {perms.length} permissions</div></div>
          {editable && <div className="ml-auto flex gap-2">{dirty && <Button variant="outline" size="sm" onClick={() => setPerms(role.permissions)}>Discard</Button>}<Button size="sm" disabled={!dirty || busy} onClick={save} data-testid="role-permissions-save-button"><Save className="h-4 w-4 mr-1.5" />{busy ? "Saving…" : "Save permissions"}</Button></div>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[860px]" data-testid="permission-matrix">
            <thead><tr className="bg-slate-50 border-b"><th className="text-left px-4 py-2 text-xs text-muted-foreground">Module</th>{meta.actions.map((a) => <th key={a} className="px-2 py-2 text-[11px] font-semibold uppercase text-muted-foreground">{a}</th>)}</tr></thead>
            <tbody>{Object.entries(meta.modules).map(([m, label]) => (
              <tr key={m} className="border-b last:border-0 hover:bg-slate-50">
                <td className="px-4 py-2.5"><div className="font-medium">{label}</div><div className="text-[11px] font-mono text-muted-foreground">{m}</div></td>
                {meta.actions.map((a) => { const p = `${m}.${a}`; return <td key={a} className="text-center px-2"><Checkbox checked={perms.includes(p)} disabled={!editable} onCheckedChange={() => toggle(p)} data-testid={`perm-${m}-${a}`} aria-label={p} /></td>; })}
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="px-4 py-3 text-xs text-muted-foreground border-t flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" />Every permission change is recorded in the audit trail with granted and revoked rights.</div>
      </div>
      <Dialog open={!!newRole} onOpenChange={(o) => !o && setNewRole(null)}>
        <DialogContent className="sm:max-w-md" data-testid="role-form-dialog"><DialogHeader><DialogTitle>New role</DialogTitle><DialogDescription>Create the role, then tick its permissions in the matrix.</DialogDescription></DialogHeader>
          {newRole && <div className="space-y-3">
            <Field label="Role name" required><Input data-testid="role-name-input" value={newRole.name} onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} /></Field>
            <Field label="Department" required><Select value={newRole.department_id || undefined} onValueChange={(v) => setNewRole({ ...newRole, department_id: v })}><SelectTrigger data-testid="role-department-select"><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{depts.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Level"><Select value={newRole.level} onValueChange={(v) => setNewRole({ ...newRole, level: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="HEAD">Head</SelectItem><SelectItem value="EXECUTIVE">Executive</SelectItem></SelectContent></Select></Field>
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setNewRole(null)}>Cancel</Button><Button onClick={createRole} disabled={!newRole?.name || !newRole?.department_id} data-testid="role-create-button">Create role</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}

function DepartmentsTab({ depts, reload }) {
  const { can } = useAuth();
  const [edit, setEdit] = useState({});
  const save = async (d) => {
    const e = edit[d.id];
    try { await api.put(`/departments/${d.id}`, { name: d.name, description: d.description, is_active: d.is_active, data_scope: e.data_scope, commercial_access: e.commercial_access }); toast.success(`${d.name} updated`); setEdit({ ...edit, [d.id]: undefined }); reload(); } catch (er) { toast.error(errText(er)); }
  };
  return (
    <div className="bg-card border rounded-lg overflow-x-auto">
      <table className="w-full text-sm min-w-[860px]" data-testid="departments-table">
        <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="px-4 py-2">Department</th><th className="px-4 py-2">Users</th><th className="px-4 py-2">Data scope</th><th className="px-4 py-2">Commercial access</th><th className="w-28" /></tr></thead>
        <tbody>{depts.map((d) => { const e = edit[d.id] || { data_scope: d.data_scope, commercial_access: d.commercial_access }; const dirty = !!edit[d.id]; return (
          <tr key={d.id} className="border-b" data-testid={`department-row-${d.code}`}>
            <td className="px-4 py-2.5"><div className="font-medium">{d.name}</div><div className="text-xs font-mono text-muted-foreground">{d.code}</div></td>
            <td className="px-4 tabular">{d.user_count}</td>
            <td className="px-4"><Select value={e.data_scope} disabled={!can("users.edit")} onValueChange={(v) => setEdit({ ...edit, [d.id]: { ...e, data_scope: v } })}><SelectTrigger className="w-72" data-testid={`department-scope-${d.code}`}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SCOPES).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></td>
            <td className="px-4"><div className="flex items-center gap-2"><Switch checked={e.commercial_access} disabled={!can("users.edit")} onCheckedChange={(v) => setEdit({ ...edit, [d.id]: { ...e, commercial_access: v } })} data-testid={`department-commercial-${d.code}`} /><span className="text-xs text-muted-foreground">{e.commercial_access ? "Sees order values & terms" : <span className="flex items-center gap-1"><Lock className="h-3 w-3" />Hidden</span>}</span></div></td>
            <td className="px-4">{dirty && <Button size="sm" onClick={() => save(d)} data-testid={`department-save-${d.code}`}>Save</Button>}</td>
          </tr>); })}</tbody>
      </table>
    </div>
  );
}

export default function UsersPermissions() {
  const [tab, setTab] = useState("users");
  const [depts, setDepts] = useState(null);
  const [roles, setRoles] = useState(null);
  const [meta, setMeta] = useState(null);
  const reload = useCallback(async () => {
    const [d, r, m] = await Promise.all([api.get("/departments"), api.get("/roles"), api.get("/meta")]);
    setDepts(d.data); setRoles(r.data); setMeta(m.data);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return (
    <div data-testid="users-permissions-page">
      <PageHeader eyebrow="Administration" title="Users & Permissions" subtitle="Department-wise access: data scope by department, actions by role, document categories by department." />
      <div className="flex gap-1 mb-4 border-b">
        {[["users", "Users"], ["roles", "Roles & permission matrix"], ["departments", "Departments"]].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} data-testid={`users-tab-${k}`} className={cn("px-4 py-2 text-sm -mb-px border-b-2", tab === k ? "border-primary text-primary font-semibold" : "border-transparent text-slate-600")}>{l}</button>
        ))}
      </div>
      {!depts || !roles || !meta ? <Loading /> : tab === "users" ? <UsersTab depts={depts} roles={roles} /> : tab === "roles" ? <RolesTab depts={depts} roles={roles} meta={meta} reload={reload} /> : <DepartmentsTab depts={depts} reload={reload} />}
      {!depts && <UserCog className="hidden" />}
    </div>
  );
}
