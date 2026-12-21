import React, { useCallback, useEffect, useState } from "react";
import { Plus, HardHat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

const CATS = ["INSTALLATION", "COMMISSIONING", "SITE_VISIT", "SNAG", "HANDOVER"];
const STATUSES = ["PLANNED", "IN_PROGRESS", "DONE", "DELAYED"];

export default function Projects() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ order_id: "", title: "", category: "INSTALLATION", plan_date: "", priority: "NORMAL", notes: "" });
  const load = useCallback(async () => {
    const [r, o] = await Promise.all([api.get("/projects/tasks"), api.get("/orders", { params: { page_size: 100 } })]);
    setRows(r.data); setOrders(o.data.items || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault();
    try { await api.post("/projects/tasks", { ...f, order_id: Number(f.order_id), plan_date: f.plan_date || null }); toast.success("Task created"); setOpen(false); setF({ order_id: "", title: "", category: "INSTALLATION", plan_date: "", priority: "NORMAL", notes: "" }); load(); }
    catch (e2) { toast.error(errText(e2)); }
  };
  const setStatus = async (t, status) => { try { await api.put(`/projects/tasks/${t.id}`, { status, actual_date: status === "DONE" ? new Date().toISOString().slice(0, 10) : t.actual_date }); load(); } catch (e) { toast.error(errText(e)); } };
  if (!rows) return <Loading />;
  return (
    <div data-testid="projects-page">
      <PageHeader eyebrow="Phase 5" title="Projects & Site tasks" subtitle="Track installation, commissioning and snag tasks per order.">
        {can("projects.create") && <Button onClick={() => setOpen(true)} data-testid="new-task-btn"><Plus className="h-4 w-4 mr-1.5" />New site task</Button>}
      </PageHeader>
      {rows.length === 0 ? <EmptyState icon={HardHat} title="No site tasks" text="Create site tasks to track installation and commissioning." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Title</TableHead><TableHead>Category</TableHead><TableHead>Plan</TableHead><TableHead>Actual</TableHead><TableHead>Priority</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((t) => (<TableRow key={t.id} data-testid={`task-row-${t.id}`}>
              <TableCell className="font-mono text-xs">#{t.order_id}</TableCell><TableCell>{t.title}</TableCell>
              <TableCell><span className="text-xs font-semibold">{t.category}</span></TableCell>
              <TableCell>{fmtDate(t.plan_date)}</TableCell><TableCell>{fmtDate(t.actual_date)}</TableCell>
              <TableCell>{t.priority}</TableCell><TableCell><StatusBadge status={t.status} /></TableCell>
              <TableCell className="text-right space-x-1">
                {can("projects.edit") && t.status === "PLANNED" && <Button size="sm" variant="outline" onClick={() => setStatus(t, "IN_PROGRESS")} data-testid={`start-task-${t.id}`}>Start</Button>}
                {can("projects.edit") && t.status === "IN_PROGRESS" && <Button size="sm" onClick={() => setStatus(t, "DONE")} data-testid={`done-task-${t.id}`}>Done</Button>}
              </TableCell>
            </TableRow>))}</TableBody></Table>
        </div>)}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl" data-testid="task-dialog">
          <DialogHeader><DialogTitle>New site task</DialogTitle></DialogHeader>
          <form onSubmit={save} className="grid grid-cols-2 gap-3">
            <Field label="Order" required className="col-span-2">
              <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}><SelectTrigger data-testid="task-order"><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label="Title" required className="col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="task-title" required /></Field>
            <Field label="Category"><Select value={f.category} onValueChange={(v) => setF({ ...f, category: v })}><SelectTrigger data-testid="task-cat"><SelectValue /></SelectTrigger><SelectContent>{CATS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Plan date"><Input type="date" value={f.plan_date} onChange={(e) => setF({ ...f, plan_date: e.target.value })} data-testid="task-plan" /></Field>
            <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="task-notes" /></Field>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" data-testid="task-save">Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
