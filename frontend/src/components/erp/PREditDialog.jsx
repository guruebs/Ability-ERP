import React, { useEffect, useState } from "react";
import { Plus, Trash2, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { Field } from "@/components/erp/common";

const blankLine = () => ({ item_code: "", inventory_item_id: null, description: "", make: "", unit: "Nos", required_qty: 1, shortage_qty: 1, remarks: "", _found: null });

/** Edit a DRAFT / REJECTED Purchase Requisition: add urgent items, tweak quantities. */
export function PREditDialog({ open, onOpenChange, pr, onSaved }) {
  const [f, setF] = useState({});
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !pr) return;
    setF({ title: pr.title, priority: pr.priority || "NORMAL", needed_by: pr.needed_by || "", notes: pr.notes || "", project_name: pr.project_name || "" });
    setItems((pr.items || []).map((it) => ({ ...it, _found: it.inventory_item_id ? true : null })));
  }, [open, pr]);

  const setLine = (i, k, v) => setItems((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const lookupPart = async (i) => {
    const code = (items[i]?.item_code || "").trim();
    if (!code) return;
    try {
      const r = await api.get("/inventory/lookup", { params: { part_no: code } });
      const d = r.data || {};
      if (d.found) {
        setItems((p) => p.map((x, j) => (j === i ? {
          ...x, item_code: d.part_no, inventory_item_id: d.id,
          description: d.description || x.description, make: d.make || x.make,
          unit: d.unit || x.unit || "Nos", _found: true,
        } : x)));
      } else setLine(i, "_found", false);
    } catch { /* ignore */ }
  };

  const save = async () => {
    if (!f.title?.trim()) { toast.error("Title is required"); return; }
    if (!items.length) { toast.error("Add at least one line"); return; }
    for (const it of items) {
      if (!it.description?.trim()) { toast.error("Every line needs a description"); return; }
      if (!(Number(it.required_qty) > 0)) { toast.error(`${it.description}: required qty must be greater than 0`); return; }
    }
    setBusy(true);
    try {
      const body = {
        title: f.title.trim(), priority: f.priority || "NORMAL",
        needed_by: f.needed_by || null, notes: f.notes, project_name: f.project_name,
        boq_id: pr.boq_id, order_id: pr.order_id, customer_id: pr.customer_id,
        items: items.map(({ _found, id, ...it }) => ({
          ...it,
          inventory_item_id: it.inventory_item_id ? Number(it.inventory_item_id) : null,
          required_qty: Number(it.required_qty), shortage_qty: Number(it.shortage_qty || it.required_qty),
        })),
      };
      const r = await api.put(`/purchase-requisitions/${pr.id}`, body);
      toast.success(`PR ${r.data.pr_no} updated — ${r.data.item_count} line(s)`);
      onOpenChange(false); onSaved?.(r.data);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  if (!pr) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="pr-edit-dialog">
        <DialogHeader>
          <DialogTitle>Edit {pr.pr_no}</DialogTitle>
          <DialogDescription>Add urgent items or tweak quantities before submitting for approval. Rows carry the project linkage from the original PR.</DialogDescription>
        </DialogHeader>
        <div className="grid md:grid-cols-4 gap-3">
          <Field label="Title" required className="md:col-span-2"><Input value={f.title || ""} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="pr-edit-title" /></Field>
          <Field label="Priority">
            <Select value={f.priority || "NORMAL"} onValueChange={(v) => setF({ ...f, priority: v })}>
              <SelectTrigger data-testid="pr-edit-priority"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="NORMAL">Normal</SelectItem><SelectItem value="URGENT">Urgent</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label="Needed by"><Input type="date" value={f.needed_by || ""} onChange={(e) => setF({ ...f, needed_by: e.target.value })} data-testid="pr-edit-needed" /></Field>
          <Field label="Project name" className="md:col-span-2"><Input value={f.project_name || ""} onChange={(e) => setF({ ...f, project_name: e.target.value })} /></Field>
          <Field label="Notes" className="md:col-span-4"><Textarea rows={2} value={f.notes || ""} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>

        <div className="flex items-center justify-between mt-1">
          <div className="text-xs font-semibold uppercase text-muted-foreground">Lines</div>
          <Button size="sm" variant="outline" onClick={() => setItems((p) => [...p, blankLine()])} data-testid="pr-edit-add-line"><Plus className="h-3.5 w-3.5 mr-1" />Add urgent item</Button>
        </div>
        <div className="space-y-2">
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-end border rounded-md p-2" data-testid={`pr-edit-line-${i}`}>
              <Field label="Part no" className="col-span-6 md:col-span-2">
                <div className="relative">
                  <Input value={it.item_code || ""} onChange={(e) => setLine(i, "item_code", e.target.value)}
                    onBlur={() => lookupPart(i)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lookupPart(i); } }}
                    className={it._found === false ? "border-amber-500" : it._found ? "border-emerald-500" : ""}
                    data-testid={`pr-edit-code-${i}`} />
                  {it._found && <Check className="h-3.5 w-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-emerald-600" />}
                </div>
                {it._found === false && <div className="text-[10.5px] text-amber-700 mt-0.5">New urgent item (not in Inventory)</div>}
              </Field>
              <Field label="Description" required className="col-span-6 md:col-span-4"><Input value={it.description || ""} onChange={(e) => setLine(i, "description", e.target.value)} readOnly={it._found === true} className={it._found === true ? "bg-muted/40" : ""} data-testid={`pr-edit-desc-${i}`} /></Field>
              <Field label="Make" className="col-span-4 md:col-span-2"><Input value={it.make || ""} onChange={(e) => setLine(i, "make", e.target.value)} readOnly={it._found === true} className={it._found === true ? "bg-muted/40" : ""} /></Field>
              <Field label="Unit" className="col-span-2 md:col-span-1"><Input value={it.unit || "Nos"} onChange={(e) => setLine(i, "unit", e.target.value)} /></Field>
              <Field label="Qty" required className="col-span-3 md:col-span-1"><Input type="number" min="0" value={it.required_qty} onChange={(e) => { setLine(i, "required_qty", e.target.value); setLine(i, "shortage_qty", e.target.value); }} data-testid={`pr-edit-qty-${i}`} /></Field>
              <div className="col-span-3 md:col-span-2 flex justify-end">
                <Button size="icon" variant="ghost" onClick={() => setItems((p) => p.filter((_, j) => j !== i))} aria-label="Remove line" data-testid={`pr-edit-remove-${i}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="pr-edit-save">{busy ? "Saving…" : "Save changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
