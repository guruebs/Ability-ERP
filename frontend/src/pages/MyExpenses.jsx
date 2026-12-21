import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Upload, Send, Edit3, Paperclip, Receipt, CheckCircle2, XCircle, Clock, Wallet, Briefcase } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtDate, fmtMoney } from "@/lib/format";

const STATUS_BADGE = {
  DRAFT: "bg-slate-50 border-slate-200 text-slate-700",
  SUBMITTED: "bg-sky-50 border-sky-200 text-sky-800",
  APPROVED: "bg-emerald-50 border-emerald-200 text-emerald-800",
  REJECTED: "bg-red-50 border-red-200 text-red-800",
  REIMBURSED: "bg-violet-50 border-violet-200 text-violet-800",
};

function titleCase(s) {
  return (s || "").toLowerCase().split("_").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
}

export function MyExpenses() {
  const [rows, setRows] = useState(null);
  const [opts, setOpts] = useState({ categories: [], statuses: [] });
  const [open, setOpen] = useState(null); // null | 'new' | claim object

  const load = useCallback(async () => {
    try {
      const r = await api.get("/expenses/me");
      setRows(r.data);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get("/expenses/options").then((r) => setOpts(r.data)).catch(() => {}); }, []);

  return (
    <div data-testid="my-expenses-page">
      <PageHeader eyebrow="My Workplace" title="My expense claims"
        subtitle="Submit reimbursement claims for travel, site visits, meals and supplies. Attach the receipts and your reporting manager will approve.">
        <Button onClick={() => setOpen("new")} data-testid="my-expenses-new">
          <Plus className="h-4 w-4 mr-1.5" />New claim
        </Button>
      </PageHeader>

      {rows === null ? <Loading /> : rows.length === 0 ? (
        <div className="bg-card border rounded-lg p-10 text-center text-sm text-muted-foreground" data-testid="my-expenses-empty">
          <Wallet className="h-10 w-10 text-slate-300 mx-auto mb-2" />
          No claims yet. Click <b>New claim</b> to start a reimbursement.
        </div>
      ) : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5">Claim no.</th>
              <th className="px-4 py-2.5">Purpose</th>
              <th className="px-4 py-2.5">Work order</th>
              <th className="px-4 py-2.5">Period</th>
              <th className="px-4 py-2.5 text-right">Amount</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5"></th>
            </tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-t hover:bg-muted/30" data-testid={`my-expense-row-${c.id}`}>
                  <td className="px-4 py-2.5 font-mono text-xs">{c.claim_no}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{c.title}</div>
                    <div className="text-xs text-muted-foreground">{titleCase(c.category)} • {c.item_count} line(s)</div>
                  </td>
                  <td className="px-4 py-2.5 text-xs">{c.order_no ? <div><div className="font-mono">{c.order_no}</div><div className="text-muted-foreground truncate max-w-[180px]">{c.project_name}</div></div> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-4 py-2.5 text-xs">{c.from_date ? `${fmtDate(c.from_date)} → ${fmtDate(c.to_date) || "—"}` : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-4 py-2.5 text-right font-medium">{fmtMoney(c.total_amount)}</td>
                  <td className="px-4 py-2.5"><Badge variant="outline" className={STATUS_BADGE[c.status]}>{titleCase(c.status)}</Badge></td>
                  <td className="px-4 py-2.5 text-right">
                    <Button variant="ghost" size="sm" onClick={() => setOpen(c)} data-testid={`my-expense-open-${c.id}`}>Open</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <ClaimDialog claim={open === "new" ? null : open} opts={opts}
                     onClose={() => setOpen(null)} onChanged={load} />
      )}
    </div>
  );
}

function ClaimDialog({ claim, opts, onClose, onChanged }) {
  const isNew = !claim;
  const [loaded, setLoaded] = useState(claim?.items ? claim : null);
  const [saving, setSaving] = useState(false);
  const [orders, setOrders] = useState([]);
  const [addItem, setAddItem] = useState(false);
  const [editHeader, setEditHeader] = useState(isNew);
  const [form, setForm] = useState(() => ({
    title: claim?.title || "", category: claim?.category || "TRAVEL",
    order_id: claim?.order_id ? String(claim.order_id) : "NONE",
    from_date: claim?.from_date || "", to_date: claim?.to_date || "",
    notes: claim?.notes || "",
  }));

  useEffect(() => {
    if (claim && !loaded) {
      api.get(`/expenses/${claim.id}`).then((r) => setLoaded(r.data)).catch((e) => toast.error(errText(e)));
    }
  }, [claim, loaded]);
  useEffect(() => { api.get("/expenses/orders").then((r) => setOrders(r.data || [])).catch(() => {}); }, []);

  const save = async () => {
    if (!form.title?.trim()) { toast.error("Please add a title / purpose"); return; }
    setSaving(true);
    try {
      const body = { ...form };
      body.order_id = form.order_id && form.order_id !== "NONE" ? Number(form.order_id) : null;
      ["from_date", "to_date"].forEach((k) => { if (!body[k]) body[k] = null; });
      if (isNew) {
        const r = await api.post("/expenses/me", body);
        setLoaded(r.data);
        setEditHeader(false);
        toast.success("Draft created – now add expense lines");
      } else {
        const r = await api.put(`/expenses/${loaded.id}`, body);
        setLoaded({ ...loaded, ...r.data });
        setEditHeader(false);
        toast.success("Saved");
      }
      onChanged();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };

  const submit = async () => {
    if (!loaded?.items?.length) { toast.error("Add at least one expense line first"); return; }
    if (!window.confirm("Submit this claim for approval? You won't be able to edit until approved or rejected.")) return;
    try {
      const r = await api.post(`/expenses/${loaded.id}/submit`);
      setLoaded(r.data);
      onChanged();
      toast.success("Submitted to your manager");
    } catch (e) { toast.error(errText(e)); }
  };

  const removeClaim = async () => {
    if (!window.confirm(`Delete claim ${loaded.claim_no}?`)) return;
    try {
      await api.delete(`/expenses/${loaded.id}`);
      toast.success("Deleted");
      onChanged();
      onClose();
    } catch (e) { toast.error(errText(e)); }
  };

  const editable = isNew || loaded?.status === "DRAFT" || loaded?.status === "REJECTED";

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="my-expense-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <Receipt className="h-5 w-5" />
            {isNew ? "New expense claim" : loaded?.claim_no + " — " + loaded?.title}
            {!isNew && loaded && <Badge variant="outline" className={STATUS_BADGE[loaded.status]}>{titleCase(loaded.status)}</Badge>}
          </DialogTitle>
          <DialogDescription>
            {isNew ? "Start a reimbursement. Add lines with receipts after saving." : "Lines, receipts and workflow for this claim."}
          </DialogDescription>
        </DialogHeader>

        {loaded?.status === "REJECTED" && loaded.rejection_reason && (
          <div className="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800 mb-3" data-testid="claim-rejection-reason">
            <b>Manager asked for changes:</b> {loaded.rejection_reason}
          </div>
        )}

        {/* Header */}
        <div className="border rounded-lg p-3 mb-4">
          {editHeader ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <F label="Title / purpose" span><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Bhadla site visit – Oct" data-testid="claim-title" /></F>
              <F label="Category">
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                  <SelectTrigger data-testid="claim-category"><SelectValue /></SelectTrigger>
                  <SelectContent>{opts.categories.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent>
                </Select>
              </F>
              <F label="Work order (optional)">
                <Select value={form.order_id || "NONE"} onValueChange={(v) => setForm({ ...form, order_id: v })}>
                  <SelectTrigger data-testid="claim-order"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="NONE">— No work order —</SelectItem>
                    {orders.map((o) => (
                      <SelectItem key={o.id} value={String(o.id)}>
                        <span className="font-mono text-xs">{o.order_no}</span> — {o.project_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </F>
              <F label="From date"><Input type="date" value={form.from_date || ""} onChange={(e) => setForm({ ...form, from_date: e.target.value })} data-testid="claim-from" /></F>
              <F label="To date"><Input type="date" value={form.to_date || ""} onChange={(e) => setForm({ ...form, to_date: e.target.value })} data-testid="claim-to" /></F>
              <F label="Notes (optional)" span><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} data-testid="claim-notes" /></F>
              <div className="sm:col-span-2 flex justify-end gap-2">
                {!isNew && <Button variant="outline" size="sm" onClick={() => setEditHeader(false)}>Cancel</Button>}
                <Button size="sm" onClick={save} disabled={saving} data-testid="claim-save-header">{saving ? "Saving..." : isNew ? "Create draft" : "Save"}</Button>
              </div>
            </div>
          ) : loaded && (
            <div className="flex items-start justify-between gap-3">
              <div className="text-sm space-y-0.5">
                <div><b>{loaded.title}</b> • {titleCase(loaded.category)}</div>
                {loaded.order_no && <div className="text-xs text-muted-foreground"><Briefcase className="inline h-3 w-3 mr-1" />{loaded.order_no} – {loaded.project_name}</div>}
                {loaded.from_date && <div className="text-xs text-muted-foreground">{fmtDate(loaded.from_date)} → {fmtDate(loaded.to_date) || "—"}</div>}
                {loaded.notes && <div className="text-xs text-muted-foreground italic">"{loaded.notes}"</div>}
              </div>
              {editable && <Button variant="outline" size="sm" onClick={() => setEditHeader(true)} data-testid="claim-edit-header"><Edit3 className="h-3.5 w-3.5 mr-1" />Edit</Button>}
            </div>
          )}
        </div>

        {/* Items */}
        {loaded && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold">Expense lines</h3>
              {editable && <Button size="sm" variant="outline" onClick={() => setAddItem(true)} data-testid="claim-add-item"><Plus className="h-3.5 w-3.5 mr-1" />Add line</Button>}
            </div>
            {(!loaded.items || loaded.items.length === 0) ? (
              <div className="text-sm text-muted-foreground border rounded-md p-6 text-center">No lines yet. Click <b>Add line</b>.</div>
            ) : (
              <div className="border rounded-md divide-y">
                {loaded.items.map((it) => (
                  <div key={it.id} className="p-3 flex items-start justify-between gap-3" data-testid={`claim-item-${it.id}`}>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{it.description}</div>
                      <div className="text-xs text-muted-foreground">{fmtDate(it.expense_date)} • {titleCase(it.category)}{it.merchant ? ` • ${it.merchant}` : ""}</div>
                      {it.has_receipt && (
                        <a href="#" className="inline-flex items-center gap-1 text-xs text-sky-700 hover:underline mt-1"
                           onClick={(e) => { e.preventDefault(); downloadReceipt(loaded.id, it); }}
                           data-testid={`claim-item-receipt-${it.id}`}>
                          <Paperclip className="h-3 w-3" />{it.receipt_file_name}
                        </a>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="font-semibold">{fmtMoney(it.amount)}</div>
                      {editable && (
                        <Button variant="ghost" size="sm" className="text-red-600" onClick={async () => {
                          if (!window.confirm("Delete this line?")) return;
                          try { await api.delete(`/expenses/${loaded.id}/items/${it.id}`); const r = await api.get(`/expenses/${loaded.id}`); setLoaded(r.data); onChanged(); }
                          catch (e) { toast.error(errText(e)); }
                        }} data-testid={`claim-item-delete-${it.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                      )}
                    </div>
                  </div>
                ))}
                <div className="p-3 flex items-center justify-between bg-muted/40">
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">Total</span>
                  <span className="font-bold">{fmtMoney(loaded.total_amount)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          {loaded && editable && <Button variant="destructive" onClick={removeClaim} data-testid="claim-delete"><Trash2 className="h-4 w-4 mr-1.5" />Delete</Button>}
          <div className="flex-1" />
          <Button variant="outline" onClick={onClose}>Close</Button>
          {loaded && editable && (
            <Button onClick={submit} data-testid="claim-submit"><Send className="h-4 w-4 mr-1.5" />Submit for approval</Button>
          )}
        </DialogFooter>

        {addItem && loaded && (
          <AddItemDialog claimId={loaded.id} opts={opts} onClose={() => setAddItem(false)}
                         onAdded={async () => { setAddItem(false); const r = await api.get(`/expenses/${loaded.id}`); setLoaded(r.data); onChanged(); }} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddItemDialog({ claimId, opts, onClose, onAdded }) {
  const [form, setForm] = useState({
    expense_date: new Date().toISOString().slice(0, 10), category: "TRAVEL",
    description: "", amount: "", merchant: "", receipt: null,
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    if (!form.description?.trim()) { toast.error("Describe the expense"); return; }
    if (!form.amount || Number(form.amount) <= 0) { toast.error("Amount must be positive"); return; }
    const fd = new FormData();
    fd.append("expense_date", form.expense_date);
    fd.append("category", form.category);
    fd.append("description", form.description);
    fd.append("amount", String(form.amount));
    if (form.merchant) fd.append("merchant", form.merchant);
    if (form.receipt) fd.append("receipt", form.receipt);
    setSaving(true);
    try {
      await api.post(`/expenses/${claimId}/items`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Line added");
      onAdded();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md" data-testid="claim-add-item-dialog">
        <DialogHeader>
          <DialogTitle>Add expense line</DialogTitle>
          <DialogDescription>Attach the receipt (PDF or image) so the approver can verify.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <F label="Date"><Input type="date" value={form.expense_date} onChange={(e) => set("expense_date", e.target.value)} data-testid="item-date" /></F>
            <F label="Category">
              <Select value={form.category} onValueChange={(v) => set("category", v)}>
                <SelectTrigger data-testid="item-category"><SelectValue /></SelectTrigger>
                <SelectContent>{opts.categories.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent>
              </Select>
            </F>
          </div>
          <F label="Description"><Input value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="e.g. Taxi from Noida to site" data-testid="item-description" /></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="Amount (₹)"><Input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => set("amount", e.target.value)} data-testid="item-amount" /></F>
            <F label="Merchant / vendor"><Input value={form.merchant} onChange={(e) => set("merchant", e.target.value)} placeholder="Optional" data-testid="item-merchant" /></F>
          </div>
          <F label="Receipt (optional, up to 5 MB)">
            <label className="flex items-center gap-2 cursor-pointer border rounded-md px-3 py-2 text-sm hover:bg-muted/40">
              <Upload className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1 truncate">{form.receipt?.name || "Pick a file…"}</span>
              <input type="file" className="hidden" accept=".pdf,image/*"
                     onChange={(e) => set("receipt", e.target.files?.[0] || null)} data-testid="item-receipt" />
            </label>
          </F>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving} data-testid="item-save">{saving ? "Saving..." : "Add line"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

async function downloadReceipt(claimId, item) {
  try {
    const resp = await api.get(`/expenses/${claimId}/items/${item.id}/receipt`, { responseType: "blob" });
    const blob = new Blob([resp.data], { type: item.receipt_mime || "application/octet-stream" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = item.receipt_file_name || "receipt";
    document.body.appendChild(a); a.click(); a.remove();
    window.URL.revokeObjectURL(url);
  } catch (e) { toast.error(errText(e)); }
}

function F({ label, children, span }) {
  return (
    <div className={span ? "sm:col-span-2" : ""}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}
