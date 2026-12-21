import React, { useCallback, useEffect, useState } from "react";
import { Plus, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

export default function MOM() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ mom_type: "INTERNAL", title: "", order_id: "", venue: "", attendees: "", discussion: "", meeting_date: "", actions: [{ seq: 1, action: "", owner_name: "", due_date: "", status: "OPEN" }] });
  const reset = () => setF({ mom_type: "INTERNAL", title: "", order_id: "", venue: "", attendees: "", discussion: "", meeting_date: "", actions: [{ seq: 1, action: "", owner_name: "", due_date: "", status: "OPEN" }] });
  const load = useCallback(async () => {
    const [r, o] = await Promise.all([api.get("/mom"), api.get("/orders", { params: { page_size: 100 } })]);
    setRows(r.data); setOrders(o.data.items || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const setAct = (i, k, v) => setF({ ...f, actions: f.actions.map((a, idx) => idx === i ? { ...a, [k]: v } : a) });
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...f, order_id: f.order_id ? Number(f.order_id) : null, meeting_date: f.meeting_date || null, actions: f.actions.map((a) => ({ ...a, due_date: a.due_date || null })) };
      await api.post("/mom", body); toast.success("MOM created"); setOpen(false); reset(); load();
    } catch (e2) { toast.error(errText(e2)); }
  };
  if (!rows) return <Loading />;
  return (
    <div data-testid="mom-page">
      <PageHeader eyebrow="Phase 5" title="Minutes of Meeting" subtitle="Capture internal + customer meetings with action items.">
        {can("mom.create") && <Button onClick={() => { reset(); setOpen(true); }} data-testid="new-mom-btn"><Plus className="h-4 w-4 mr-1.5" />New MOM</Button>}
      </PageHeader>
      {rows.length === 0 ? <EmptyState icon={MessagesSquare} title="No MOMs recorded" text="Record internal and customer meetings to track decisions." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow><TableHead>MOM #</TableHead><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Title</TableHead><TableHead>Order</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((m) => (<TableRow key={m.id} data-testid={`mom-row-${m.id}`}>
              <TableCell className="font-mono text-xs">{m.mom_no}</TableCell><TableCell>{fmtDate(m.meeting_date)}</TableCell>
              <TableCell><span className="text-xs font-semibold">{m.mom_type}</span></TableCell><TableCell>{m.title}</TableCell>
              <TableCell className="font-mono text-xs">{m.order_no || "—"}</TableCell>
              <TableCell className="text-right text-xs text-muted-foreground">{(m.actions || []).length} action(s)</TableCell>
            </TableRow>))}</TableBody></Table>
        </div>)}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="mom-dialog">
          <DialogHeader><DialogTitle>New Minutes of Meeting</DialogTitle></DialogHeader>
          <form onSubmit={save} className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={f.mom_type} onValueChange={(v) => setF({ ...f, mom_type: v })}><SelectTrigger data-testid="mom-type"><SelectValue /></SelectTrigger><SelectContent>{["INTERNAL", "CUSTOMER"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Meeting date"><Input type="date" value={f.meeting_date} onChange={(e) => setF({ ...f, meeting_date: e.target.value })} data-testid="mom-date" /></Field>
            <Field label="Title" required className="col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="mom-title" required /></Field>
            <Field label="Order (optional)" className="col-span-2">
              <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}><SelectTrigger data-testid="mom-order"><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label="Venue"><Input value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} data-testid="mom-venue" /></Field>
            <Field label="Attendees"><Input value={f.attendees} onChange={(e) => setF({ ...f, attendees: e.target.value })} data-testid="mom-attendees" /></Field>
            <Field label="Discussion" className="col-span-2"><Textarea rows={3} value={f.discussion} onChange={(e) => setF({ ...f, discussion: e.target.value })} data-testid="mom-discussion" /></Field>
            <div className="col-span-2">
              <div className="text-xs font-medium mb-1">Action items</div>
              {f.actions.map((a, i) => (
                <div key={i} className="grid grid-cols-5 gap-2 mb-2">
                  <Input className="col-span-2" placeholder="Action" value={a.action} onChange={(e) => setAct(i, "action", e.target.value)} data-testid={`mom-action-${i}`} />
                  <Input placeholder="Owner" value={a.owner_name || ""} onChange={(e) => setAct(i, "owner_name", e.target.value)} />
                  <Input type="date" value={a.due_date || ""} onChange={(e) => setAct(i, "due_date", e.target.value)} />
                  <Select value={a.status} onValueChange={(v) => setAct(i, "status", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["OPEN", "IN_PROGRESS", "CLOSED"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select>
                </div>))}
              <Button type="button" size="sm" variant="outline" onClick={() => setF({ ...f, actions: [...f.actions, { seq: f.actions.length + 1, action: "", owner_name: "", due_date: "", status: "OPEN" }] })}>+ Add action</Button>
            </div>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" data-testid="mom-save">Save MOM</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
