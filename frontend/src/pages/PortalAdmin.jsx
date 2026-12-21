import React, { useCallback, useEffect, useState } from "react";
import { Plus, Users, Copy, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

export default function PortalAdmin() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [open, setOpen] = useState(false);
  const [tempPw, setTempPw] = useState(null);
  const [f, setF] = useState({ customer_id: "", email: "", full_name: "", phone: "", designation: "", is_active: true });
  const load = useCallback(async () => {
    const [r, c] = await Promise.all([api.get("/portal/users"), api.get("/customers")]);
    setRows(r.data); setCustomers(c.data);
  }, []);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post("/portal/users", { ...f, customer_id: Number(f.customer_id) });
      setTempPw({ email: r.data.email, temp_password: r.data.temp_password });
      setF({ customer_id: "", email: "", full_name: "", phone: "", designation: "", is_active: true });
      setOpen(false); load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  const reset = async (u) => {
    try { const r = await api.put(`/portal/users/${u.id}`, { reset_password: true }); setTempPw({ email: u.email, temp_password: r.data.temp_password }); }
    catch (e) { toast.error(errText(e)); }
  };
  if (!rows) return <Loading />;
  return (
    <div data-testid="portal-admin-page">
      <PageHeader eyebrow="Phase 6" title="Customer Portal — Users" subtitle="Issue login credentials so customers can raise tickets and see their coverage.">
        {can("portal_admin.create") && <Button onClick={() => setOpen(true)} data-testid="new-portal-user-btn"><Plus className="h-4 w-4 mr-1.5" />Add portal user</Button>}
      </PageHeader>
      {rows.length === 0 ? <EmptyState icon={Users} title="No portal users" text="Issue portal logins so your customers can self-serve." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow><TableHead>Email</TableHead><TableHead>Name</TableHead><TableHead>Customer</TableHead><TableHead>Designation</TableHead><TableHead>Active</TableHead><TableHead>Last login</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((u) => (<TableRow key={u.id} data-testid={`portal-row-${u.id}`}>
              <TableCell className="font-mono text-xs">{u.email}</TableCell><TableCell>{u.full_name}</TableCell>
              <TableCell>{u.customer_name}</TableCell><TableCell>{u.designation}</TableCell>
              <TableCell>{u.is_active ? "Yes" : "No"}</TableCell><TableCell className="text-xs text-muted-foreground">{fmtDate(u.last_login_at)}</TableCell>
              <TableCell className="text-right">{can("portal_admin.edit") && <Button size="sm" variant="outline" onClick={() => reset(u)} data-testid={`reset-pw-${u.id}`}><KeyRound className="h-3.5 w-3.5 mr-1" />Reset</Button>}</TableCell>
            </TableRow>))}</TableBody></Table>
        </div>)}
      <Dialog open={open} onOpenChange={setOpen}><DialogContent className="sm:max-w-md" data-testid="portal-dialog"><DialogHeader><DialogTitle>Add portal user</DialogTitle><DialogDescription>A temporary password will be generated. Share it with the customer securely.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <Field label="Customer" required><Select value={String(f.customer_id || "")} onValueChange={(v) => setF({ ...f, customer_id: v })}><SelectTrigger data-testid="pu-customer"><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent>{customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Full name" required><Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} data-testid="pu-name" required /></Field>
          <Field label="Email" required><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-testid="pu-email" required /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} data-testid="pu-phone" /></Field>
          <Field label="Designation"><Input value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} data-testid="pu-designation" /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" data-testid="pu-save">Create</Button></DialogFooter>
        </form>
      </DialogContent></Dialog>
      <Dialog open={!!tempPw} onOpenChange={(v) => !v && setTempPw(null)}><DialogContent data-testid="temp-pw-dialog"><DialogHeader><DialogTitle>Portal credentials ready</DialogTitle><DialogDescription>Share this once. It will not be shown again.</DialogDescription></DialogHeader>
        {tempPw && (<div className="space-y-2 text-sm"><div><span className="text-xs text-muted-foreground">Email:</span> <span className="font-mono">{tempPw.email}</span></div>
          <div className="bg-amber-50 border border-amber-200 rounded-md p-3 flex items-center justify-between">
            <span className="font-mono text-sm">{tempPw.temp_password}</span>
            <Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(tempPw.temp_password); toast.success("Copied"); }} data-testid="copy-pw"><Copy className="h-3.5 w-3.5" /></Button>
          </div><div className="text-xs text-muted-foreground">Portal URL: <code className="text-xs">/portal/login</code></div></div>)}
        <DialogFooter><Button onClick={() => setTempPw(null)}>Done</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  );
}
