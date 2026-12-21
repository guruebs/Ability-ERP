import React, { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Plus, Search, Pencil, RefreshCw, Calculator, Trash2, Download, Send, Check, X, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, timeAgo } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { BOQUploadDialog, BOQMaterialPlanDialog } from "@/components/erp/BOQUploadDialog";
import { UploadCloud, Package } from "lucide-react";

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "REVISED"];

const EMPTY_ITEM = { item_code: "", description: "", make: "", model: "", specification: "", quantity: 1, unit: "Nos", remarks: "" };
const EMPTY = { title: "", customer_id: "", enquiry_id: "", quotation_id: "", order_id: "", project_name: "",
  boq_date: "", notes: "", items: [] };

function BOQForm({ open, onOpenChange, initial, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [customers, setCustomers] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api.get("/customers?status=active").then((r) => setCustomers(r.data)).catch(() => {});
    if (initial) {
      setF({
        ...EMPTY, ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ""])),
        customer_id: initial.customer_id ? String(initial.customer_id) : "",
        items: (initial.items || []).map((it) => ({ ...it, quantity: Number(it.quantity) })),
      });
    } else setF({ ...EMPTY, items: [{ ...EMPTY_ITEM }] });
  }, [open, initial]);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? e.target.value : e }));
  const addItem = () => setF((p) => ({ ...p, items: [...p.items, { ...EMPTY_ITEM }] }));
  const setItem = (i, k, v) => setF((p) => ({ ...p, items: p.items.map((it, j) => j === i ? { ...it, [k]: v } : it) }));
  const rmItem = (i) => setF((p) => ({ ...p, items: p.items.filter((_, j) => j !== i) }));
  const save = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) { toast.error("Title is required"); return; }
    if (f.items.length === 0) { toast.error("Add at least one item"); return; }
    setBusy(true);
    const body = {
      ...f,
      customer_id: f.customer_id ? Number(f.customer_id) : null,
      enquiry_id: f.enquiry_id ? Number(f.enquiry_id) : null,
      quotation_id: f.quotation_id ? Number(f.quotation_id) : null,
      order_id: f.order_id ? Number(f.order_id) : null,
      boq_date: f.boq_date || null,
      items: f.items.filter((it) => it.description),
    };
    Object.keys(body).forEach((k) => { if (body[k] === "") body[k] = null; });
    try {
      const r = initial ? await api.put(`/boq/${initial.id}`, body) : await api.post("/boq", body);
      toast.success(initial ? "BOQ updated" : `BOQ ${r.data.boq_no} created`);
      onOpenChange(false); onSaved(r.data.id);
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[95vh] overflow-y-auto" data-testid="boq-form-dialog">
        <DialogHeader>
          <DialogTitle>{initial ? `Edit ${initial.boq_no}` : "New BOQ"}</DialogTitle>
          <DialogDescription>Bill of Quantities. Items are specified with make, model and specifications for procurement.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Title" required className="md:col-span-2"><Input data-testid="boq-title-input" value={f.title} onChange={set("title")} required /></Field>
            <Field label="BOQ date"><Input type="date" data-testid="boq-date-input" value={f.boq_date || ""} onChange={set("boq_date")} /></Field>
            <Field label="Customer">
              <Select value={f.customer_id || undefined} onValueChange={set("customer_id")}>
                <SelectTrigger data-testid="boq-customer-select"><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {customers.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Project name" className="md:col-span-2"><Input data-testid="boq-project-input" value={f.project_name} onChange={set("project_name")} /></Field>
            <Field label="Notes" className="md:col-span-3"><Textarea rows={2} data-testid="boq-notes-input" value={f.notes} onChange={set("notes")} /></Field>
          </div>

          <div className="border-t pt-3">
            <div className="flex items-center justify-between mb-2">
              <div className="text-sm font-semibold">Items ({f.items.length})</div>
              <Button type="button" size="sm" onClick={addItem} data-testid="boq-add-item"><Plus className="h-3 w-3 mr-1" />Add item</Button>
            </div>
            {f.items.length === 0 ? <EmptyState icon={Calculator} title="No items" text="Add BOQ items to continue." /> : (
              <div className="space-y-2">
                {f.items.map((it, i) => (
                  <div key={i} className="grid grid-cols-12 gap-2 items-end border rounded p-2 bg-slate-50/40" data-testid={`boq-item-row-${i}`}>
                    <Field label="Code" className="col-span-1"><Input value={it.item_code || ""} onChange={(e) => setItem(i, "item_code", e.target.value)} data-testid={`boq-item-code-${i}`} /></Field>
                    <Field label={`${i + 1}. Description`} className="col-span-4"><Input value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} data-testid={`boq-item-desc-${i}`} /></Field>
                    <Field label="Make" className="col-span-2"><Input value={it.make || ""} onChange={(e) => setItem(i, "make", e.target.value)} data-testid={`boq-item-make-${i}`} /></Field>
                    <Field label="Model" className="col-span-2"><Input value={it.model || ""} onChange={(e) => setItem(i, "model", e.target.value)} data-testid={`boq-item-model-${i}`} /></Field>
                    <Field label="Qty" className="col-span-1"><Input type="number" min="0" value={it.quantity} onChange={(e) => setItem(i, "quantity", Number(e.target.value))} data-testid={`boq-item-qty-${i}`} /></Field>
                    <Field label="Unit" className="col-span-1"><Input value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} data-testid={`boq-item-unit-${i}`} /></Field>
                    <Button type="button" variant="ghost" size="icon" className="col-span-1" onClick={() => rmItem(i)} data-testid={`boq-item-remove-${i}`}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                    <Field label="Specification" className="col-span-11"><Input value={it.specification || ""} onChange={(e) => setItem(i, "specification", e.target.value)} data-testid={`boq-item-spec-${i}`} /></Field>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="boq-save-button">{busy ? "Saving…" : "Save BOQ"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActionDialog({ open, onOpenChange, title, description, label, onConfirm, confirmLabel = "Submit", testPrefix = "boq-action", requireRemarks = false }) {
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setRemarks(""); }, [open]);
  const go = async () => {
    if (requireRemarks && !remarks.trim()) { toast.error("Please provide a reason"); return; }
    setBusy(true);
    try { await onConfirm(remarks); onOpenChange(false); } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid={`${testPrefix}-dialog`}>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <Field label={label}><Textarea rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid={`${testPrefix}-remarks`} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid={`${testPrefix}-confirm`}>{busy ? "Working…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BOQDetail({ id, onEdit, onRefresh }) {
  const [d, setD] = useState(null);
  const [action, setAction] = useState(null);
  const [planOpen, setPlanOpen] = useState(false);
  const load = useCallback(async () => {
    try { const r = await api.get(`/boq/${id}`); setD(r.data); } catch (e) { toast.error(errText(e)); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Loading />;
  const can = d.can || {};
  const run = async (fn) => { await fn(); await load(); onRefresh?.(); };
  const pdf = () => downloadFile(`/boq/${d.id}/pdf`, null, `${d.boq_no.replace(/\//g, "_")}.pdf`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-primary">{d.boq_no}</div>
          <div className="text-lg font-semibold">{d.title}</div>
          <div className="text-xs text-muted-foreground">{d.customer_name || "—"} · {d.project_name || "—"} · {fmtDate(d.boq_date)}</div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge status={d.status} />
          {(d.status === "APPROVED" || d.status === "SUBMITTED" || d.status === "DRAFT") &&
            <Button size="sm" variant="outline" onClick={() => setPlanOpen(true)} data-testid="boq-detail-material-plan"><Package className="h-3 w-3 mr-1" />Material plan</Button>}
          {can.pdf && <Button size="sm" variant="outline" onClick={pdf} data-testid="boq-detail-pdf"><Download className="h-3 w-3 mr-1" />PDF</Button>}
          {can.edit && <Button size="sm" variant="outline" onClick={() => onEdit(d)} data-testid="boq-detail-edit"><Pencil className="h-3 w-3 mr-1" />Edit</Button>}
          {can.submit && <Button size="sm" onClick={() => setAction({ type: "submit" })} data-testid="boq-detail-submit"><Send className="h-3 w-3 mr-1" />Submit</Button>}
          {can.approve && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction({ type: "approve" })} data-testid="boq-detail-approve"><Check className="h-3 w-3 mr-1" />Approve</Button>}
          {can.reject && <Button size="sm" variant="destructive" onClick={() => setAction({ type: "reject" })} data-testid="boq-detail-reject"><X className="h-3 w-3 mr-1" />Reject</Button>}
          {can.revise && <Button size="sm" variant="outline" onClick={() => setAction({ type: "revise" })} data-testid="boq-detail-revise"><GitBranch className="h-3 w-3 mr-1" />Revise</Button>}
        </div>
      </div>
      <BOQMaterialPlanDialog open={planOpen} onOpenChange={setPlanOpen} boqId={d.id} canGeneratePR={true} onPRGenerated={() => { load(); onRefresh?.(); }} />
      <div>
        <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Items ({d.items.length})</div>
        <Table>
          <TableHeader><TableRow>
            <TableHead>#</TableHead><TableHead>Code</TableHead><TableHead>Description</TableHead>
            <TableHead>Make</TableHead><TableHead>Model</TableHead><TableHead>Specification</TableHead>
            <TableHead className="text-right">Qty</TableHead><TableHead>Unit</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {d.items.map((it) => (
              <TableRow key={it.id}>
                <TableCell>{it.line_no}</TableCell>
                <TableCell className="font-mono text-xs">{it.item_code || "—"}</TableCell>
                <TableCell>{it.description}</TableCell>
                <TableCell>{it.make || "—"}</TableCell>
                <TableCell>{it.model || "—"}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{it.specification || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{it.quantity}</TableCell>
                <TableCell>{it.unit}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {d.approvals?.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Approval timeline</div>
          <div className="space-y-1">
            {d.approvals.map((a, i) => (
              <div key={i} className="flex items-center justify-between py-2 px-3 border rounded text-sm bg-white">
                <div><span className="font-semibold">{a.action}</span> by {a.by?.full_name || "—"}</div>
                <div className="text-xs text-muted-foreground">{timeAgo(a.at)} {a.remarks ? `· ${a.remarks}` : ""}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      <ActionDialog open={action?.type === "submit"} onOpenChange={() => setAction(null)} title="Submit BOQ for approval" description="A reviewer will approve or send it back." label="Remarks" testPrefix="boq-submit"
        onConfirm={(r) => run(() => api.post(`/boq/${d.id}/submit`, { remarks: r }).then(() => toast.success("Submitted")))} />
      <ActionDialog open={action?.type === "approve"} onOpenChange={() => setAction(null)} title="Approve BOQ" description="Approve the items list for procurement." label="Approval remarks" testPrefix="boq-approve"
        confirmLabel="Approve" onConfirm={(r) => run(() => api.post(`/boq/${d.id}/approve`, { remarks: r }).then(() => toast.success("Approved")))} />
      <ActionDialog open={action?.type === "reject"} onOpenChange={() => setAction(null)} title="Reject BOQ" description="Provide the reason so it can be revised." label="Reason" testPrefix="boq-reject"
        confirmLabel="Reject" requireRemarks onConfirm={(r) => run(() => api.post(`/boq/${d.id}/reject`, { remarks: r }).then(() => toast.success("Rejected")))} />
      <ActionDialog open={action?.type === "revise"} onOpenChange={() => setAction(null)} title="Create revision" description="A new DRAFT revision will be created with the same items." label="Revision notes" testPrefix="boq-revise"
        confirmLabel="Create revision" onConfirm={(r) => run(() => api.post(`/boq/${d.id}/revise`, { remarks: r }).then((resp) => toast.success(`Revision ${resp.data.boq_no} created`)))} />
    </div>
  );
}

export default function BOQ() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pipeline, setPipeline] = useState({});
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const r = await api.get("/boq", { params: { q: q || undefined, status: status === "all" ? undefined : status } });
      setRows(r.data.items); setPipeline(r.data.pipeline);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, status]);
  useEffect(() => { load(); }, [load]);
  const { id: routeBoqId } = useParams();
  useEffect(() => {
    const openId = routeBoqId || params.get("open");
    if (openId) setSelectedId(Number(openId));
  }, [params, routeBoqId]);

  const onSaved = (newId) => { load(); if (newId) setSelectedId(newId); };

  return (
    <div>
      <PageHeader eyebrow="Phase 2 — Engineering" title="Bill of Quantities" subtitle="Specify materials, makes and quantities. Upload the BOM Excel, run the material plan, hand shortages off to Purchase.">
        <Button variant="outline" onClick={load} data-testid="boq-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("boq.create") && <Button variant="outline" onClick={() => setUploadOpen(true)} data-testid="boq-upload-button"><UploadCloud className="h-4 w-4 mr-1.5" />Upload BOM Excel</Button>}
        {can("boq.create") && <Button onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="boq-new-button"><Plus className="h-4 w-4 mr-1.5" />New BOQ</Button>}
      </PageHeader>
      <BOQUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} onImported={(r) => { load(); setSelectedId(r.id); }} />

      {selectedId ? (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setSelectedId(null)} className="mb-3" data-testid="boq-back-to-list">← Back to list</Button>
          <BOQDetail id={selectedId} onEdit={(d) => { setEditing(d); setFormOpen(true); }} onRefresh={load} />
          <BOQForm open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={onSaved} />
        </div>
      ) : (
        <>
          <div className="flex flex-col md:flex-row gap-3 mb-4">
            <div className="relative flex-1">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search BOQ no, title, project…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="boq-search-input" />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="md:w-56" data-testid="boq-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUSES.map((s) => <SelectItem key={s} value={s}>{s} {pipeline[s] ? `(${pipeline[s]})` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {rows === null ? <Loading /> : rows.length === 0 ? (
            <EmptyState icon={Calculator} title="No BOQs found" text="Create your first BOQ to specify materials." />
          ) : (
            <div className="border rounded-lg bg-white" data-testid="boq-table">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>BOQ no</TableHead><TableHead>Title</TableHead><TableHead>Customer</TableHead>
                  <TableHead>Rev</TableHead><TableHead className="text-right">Items</TableHead>
                  <TableHead>Status</TableHead><TableHead>Date</TableHead><TableHead></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)} data-testid={`boq-row-${r.id}`}>
                      <TableCell className="font-mono text-[12px]">{r.boq_no}</TableCell>
                      <TableCell className="font-medium">{r.title}</TableCell>
                      <TableCell>{r.customer_name || "—"}</TableCell>
                      <TableCell>R{r.revision}</TableCell>
                      <TableCell className="text-right">{r.item_count}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{fmtDate(r.boq_date)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <DeleteBinButton entityType="boq" entityId={r.id} label={r.boq_no} onDeleted={load} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <BOQForm open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={onSaved} />
        </>
      )}
    </div>
  );
}
