import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Boxes, Package, MoveRight, AlertTriangle, Hash, Lock, ClipboardList, ExternalLink } from "lucide-react";
import { useCanDelete } from "@/lib/canDelete";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { SerialNumbersPanel, SerialRegister, parseSerials } from "@/components/erp/SerialNumbersPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, Loading, StatusBadge } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { fmtDate } from "@/lib/format";

const MOVES = ["GRN", "ISSUE", "TRANSFER", "ADJUSTMENT", "RETURN"];

const EMPTY_ITEM_FORM = { name: "", category: "", make: "", model: "", unit: "Nos", hsn_code: "", reorder_level: 0, standard_cost: "", rack_number: "", slot_number: "", is_active: true, notes: "" };

function ItemDialog({ open, onOpenChange, initial, onSaved, defaultTab = "details" }) {
  const [tab, setTab] = useState("details");
  useEffect(() => { if (open) setTab(initial ? defaultTab : "details"); }, [open, initial, defaultTab]);
  const [f, setF] = useState(EMPTY_ITEM_FORM);
  useEffect(() => {
    if (open) setF(initial ? { ...EMPTY_ITEM_FORM, ...initial } : EMPTY_ITEM_FORM);
  }, [open, initial]);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...f, reorder_level: Number(f.reorder_level || 0), standard_cost: f.standard_cost === "" ? null : Number(f.standard_cost) };
      if (initial) await api.put(`/inventory/items/${initial.id}`, body);
      else await api.post("/inventory/items", body);
      toast.success(initial ? "Item updated" : "Item created");
      onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="item-form-dialog">
        <DialogHeader><DialogTitle>{initial ? `${initial.item_code} · ${initial.name}` : "New inventory item"}</DialogTitle></DialogHeader>
        <Tabs value={tab} onValueChange={setTab}>
        {initial && (
          <TabsList data-testid="item-dialog-tabs">
            <TabsTrigger value="details" data-testid="item-tab-details">Details</TabsTrigger>
            <TabsTrigger value="serials" data-testid="item-tab-serials"><Hash className="h-3.5 w-3.5 mr-1" />Serial Numbers</TabsTrigger>
          </TabsList>
        )}
        <TabsContent value="details" className="mt-3">
        <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Part Number" className="md:col-span-1">
            <Input value={initial ? initial.item_code : "(auto-generated on save)"} disabled data-testid="item-part-no" />
          </Field>
          <Field label="Description (Name)" required className="md:col-span-2"><Input value={f.name} onChange={set("name")} data-testid="item-name" required /></Field>
          <Field label="Make"><Input value={f.make} onChange={set("make")} data-testid="item-make" /></Field>
          <Field label="Unit"><Input value={f.unit} onChange={set("unit")} data-testid="item-unit" /></Field>
          <Field label="HSN code"><Input value={f.hsn_code} onChange={set("hsn_code")} data-testid="item-hsn" /></Field>
          <Field label="Cost (₹)"><Input type="number" min="0" value={f.standard_cost} onChange={set("standard_cost")} data-testid="item-cost" /></Field>
          <Field label="Rack number"><Input value={f.rack_number || ""} onChange={set("rack_number")} placeholder="e.g. R-01" data-testid="item-rack" /></Field>
          <Field label="Slot number"><Input value={f.slot_number || ""} onChange={set("slot_number")} placeholder="e.g. A-3" data-testid="item-slot" /></Field>
          <Field label="Category"><Input value={f.category} onChange={set("category")} data-testid="item-category" /></Field>
          <Field label="Model"><Input value={f.model} onChange={set("model")} data-testid="item-model" /></Field>
          <Field label="Reorder level"><Input type="number" min="0" step="0.001" value={f.reorder_level} onChange={set("reorder_level")} data-testid="item-reorder" /></Field>
          <Field label="Specification" className="md:col-span-3"><Input value={f.specification || ""} onChange={set("specification")} data-testid="item-spec" /></Field>
          <Field label="Notes" className="md:col-span-3"><Textarea rows={2} value={f.notes} onChange={set("notes")} data-testid="item-notes" /></Field>
          <div className="md:col-span-3 flex items-center gap-2"><Switch checked={!!f.is_active} onCheckedChange={(v) => setF({ ...f, is_active: v })} data-testid="item-active" /><span className="text-sm">Active</span></div>
          <DialogFooter className="md:col-span-3"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" data-testid="item-save">Save</Button></DialogFooter>
        </form>
        </TabsContent>
        {initial && <TabsContent value="serials" className="mt-3"><SerialNumbersPanel item={initial} onChanged={onSaved} /></TabsContent>}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function BinDialog({ open, onOpenChange, onSaved }) {
  const [f, setF] = useState({ name: "", warehouse: "Main Store", location_hint: "" });
  useEffect(() => { if (open) setF({ name: "", warehouse: "Main Store", location_hint: "" }); }, [open]);
  const save = async (e) => {
    e.preventDefault();
    try { await api.post("/inventory/bins", f); toast.success("Bin created"); onOpenChange(false); onSaved(); }
    catch (e2) { toast.error(errText(e2)); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="bin-form-dialog">
        <DialogHeader><DialogTitle>New store bin</DialogTitle></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="bin-name" required /></Field>
          <Field label="Warehouse"><Input value={f.warehouse} onChange={(e) => setF({ ...f, warehouse: e.target.value })} data-testid="bin-warehouse" /></Field>
          <Field label="Location hint"><Input value={f.location_hint} onChange={(e) => setF({ ...f, location_hint: e.target.value })} data-testid="bin-location" /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" data-testid="bin-save">Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const INBOUND = ["GRN", "RETURN", "ADJUSTMENT"];

function MovementDialog({ open, onOpenChange, items, bins, onSaved, tracked }) {
  const [f, setF] = useState({ item_id: "", bin_id: "", movement_type: "GRN", quantity: 1, unit_cost: "", reference: "", remarks: "" });
  const [serialText, setSerialText] = useState("");
  const [existing, setExisting] = useState([]);
  const [picked, setPicked] = useState([]);
  useEffect(() => { if (open) { setF({ item_id: "", bin_id: "", movement_type: "GRN", quantity: 1, unit_cost: "", reference: "", remarks: "" }); setSerialText(""); setPicked([]); } }, [open]);
  useEffect(() => {
    if (!f.item_id) { setExisting([]); return; }
    api.get("/inventory/serials", { params: { item_id: Number(f.item_id), limit: 1000 } }).then((r) => setExisting(r.data)).catch(() => setExisting([]));
    setPicked([]);
  }, [f.item_id]);
  const isTracked = (tracked || []).includes(Number(f.item_id));
  const inbound = INBOUND.includes(f.movement_type);
  const outbound = f.movement_type === "ISSUE";
  const serials = parseSerials(serialText);
  const qty = Number(f.quantity || 0);
  const inStock = existing.filter((s) => s.status === "IN_STOCK");
  const known = Object.fromEntries(existing.map((s) => [s.serial_no, s]));
  const dupes = f.movement_type === "GRN" ? serials.filter((s) => known[s]) : [];
  const count = inbound ? serials.length : outbound ? picked.length : 0;
  const needExact = isTracked && (inbound || outbound) && Number.isInteger(qty);
  const serialProblem = dupes.length ? `Already registered for this item: ${dupes.join(", ")}`
    : needExact && count !== qty ? `This item is serial-tracked: enter exactly ${qty} serial number(s) (currently ${count}).`
    : !isTracked && count > qty ? `More serials (${count}) than quantity (${qty}).` : null;
  const save = async (e) => {
    e.preventDefault();
    if (serialProblem) { toast.error(serialProblem); return; }
    try {
      const r = await api.post("/inventory/movements", { ...f, item_id: Number(f.item_id), bin_id: f.bin_id ? Number(f.bin_id) : null, quantity: qty, unit_cost: f.unit_cost === "" ? null : Number(f.unit_cost) });
      const ref = f.reference || r.data.movement_no;
      const today = new Date().toISOString().slice(0, 10);
      let note = "";
      try {
        if (inbound && serials.length) {
          const fresh = serials.filter((s) => !known[s]);
          const back = serials.filter((s) => known[s]);
          if (fresh.length) await api.post("/inventory/serials/bulk", { entries: fresh.map((s) => ({ item_id: Number(f.item_id), serial_no: s, status: "IN_STOCK", grn_reference: ref, received_date: today, notes: `${f.movement_type} ${r.data.movement_no}` })) });
          for (const s of back) await api.patch(`/inventory/serials/${known[s].id}`, { status: "IN_STOCK", notes: `${f.movement_type} ${r.data.movement_no}` });
          note = ` · ${serials.length} serial(s) recorded`;
        } else if (outbound && picked.length) {
          for (const id of picked) await api.patch(`/inventory/serials/${id}`, { status: "ISSUED", issued_date: today, notes: `Issued on ${r.data.movement_no}${f.reference ? ` (${f.reference})` : ""}` });
          note = ` · ${picked.length} serial(s) issued`;
        }
      } catch (e3) { toast.error(`Movement posted, but serials failed: ${errText(e3)}`); }
      toast.success(`Movement ${r.data.movement_no} posted${note}`); onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" data-testid="movement-form-dialog">
        <DialogHeader><DialogTitle>Stock movement</DialogTitle></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-2 gap-3">
          <Field label="Type" required>
            <Select value={f.movement_type} onValueChange={(v) => setF({ ...f, movement_type: v })}>
              <SelectTrigger data-testid="mv-type"><SelectValue /></SelectTrigger>
              <SelectContent>{MOVES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Item" required>
            <Select value={String(f.item_id || "")} onValueChange={(v) => setF({ ...f, item_id: v })}>
              <SelectTrigger data-testid="mv-item"><SelectValue placeholder="Pick item" /></SelectTrigger>
              <SelectContent>{(items || []).map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.item_code} · {i.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Bin (optional)">
            <Select value={String(f.bin_id || "")} onValueChange={(v) => setF({ ...f, bin_id: v })}>
              <SelectTrigger data-testid="mv-bin"><SelectValue placeholder="Pick bin" /></SelectTrigger>
              <SelectContent>{(bins || []).map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.bin_code} · {b.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Quantity" required><Input type="number" min="0" step="0.001" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} data-testid="mv-qty" required /></Field>
          <Field label="Unit cost (₹)"><Input type="number" min="0" value={f.unit_cost} onChange={(e) => setF({ ...f, unit_cost: e.target.value })} data-testid="mv-cost" /></Field>
          <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} data-testid="mv-ref" /></Field>
          <Field label="Remarks" className="col-span-2"><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} data-testid="mv-remarks" /></Field>
          {f.item_id && inbound && (
            <Field label={isTracked ? `Serial numbers (required: ${qty})` : "Serial numbers (optional)"} className="col-span-2"
              hint={serials.length ? `${serials.length} serial(s) entered` : "One per line or comma-separated. Leave blank to post without serials."}>
              <Textarea rows={3} value={serialText} onChange={(e) => setSerialText(e.target.value)} className="font-mono text-sm" placeholder={"SN-1001\nSN-1002"} data-testid="mv-serials" />
            </Field>
          )}
          {f.item_id && outbound && (
            <Field label={isTracked ? `Pick serials to issue (required: ${qty})` : "Pick serials to issue (optional)"} className="col-span-2">
              {inStock.length === 0 ? <div className="text-xs text-muted-foreground border rounded-md px-3 py-2" data-testid="mv-no-serials">No serials in stock for this item.</div> : (
                <div className="border rounded-md max-h-36 overflow-y-auto divide-y" data-testid="mv-serial-picker">
                  {inStock.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-sm font-mono cursor-pointer hover:bg-slate-50">
                      <Checkbox checked={picked.includes(s.id)} onCheckedChange={(v) => setPicked(v ? [...picked, s.id] : picked.filter((x) => x !== s.id))} data-testid={`mv-pick-${s.id}`} />{s.serial_no}
                    </label>))}
                </div>)}
            </Field>
          )}
          {f.item_id && isTracked && <div className="col-span-2"><Badge variant="outline" className="border-[hsl(188_60%_80%)] bg-[hsl(188_70%_97%)] text-[hsl(188_78%_24%)]" data-testid="mv-tracked-badge"><Hash className="h-3 w-3 mr-1" />Serial-tracked item</Badge></div>}
          {serialProblem && <div className="col-span-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="mv-serial-error">{serialProblem}</div>}
          <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={!!serialProblem} data-testid="mv-save">Post movement</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Inventory() {
  const { can } = useAuth();
  const canSeeLocks = useCanDelete();
  const [items, setItems] = useState(null);
  const [bins, setBins] = useState([]);
  const [moves, setMoves] = useState([]);
  const [summary, setSummary] = useState(null);
  const [q, setQ] = useState("");
  const [itemOpen, setItemOpen] = useState(false);
  const [binOpen, setBinOpen] = useState(false);
  const [mvOpen, setMvOpen] = useState(false);
  const [edit, setEdit] = useState(null);
  const [editTab, setEditTab] = useState("details");
  const [tracked, setTracked] = useState([]);
  const [blockedMap, setBlockedMap] = useState({});
  const [strQueue, setStrQueue] = useState([]);
  const load = useCallback(async () => {
    const [ri, rb, rm, rs, rt, rw] = await Promise.all([
      api.get("/inventory/items", { params: q ? { q } : {} }),
      api.get("/inventory/bins"),
      api.get("/inventory/movements", { params: { limit: 50 } }),
      api.get("/inventory/summary"),
      api.get("/inventory/serials/config/tracked-items").catch(() => ({ data: [] })),
      api.get("/workflow/dashboard", { params: { dept: "STR" } }).catch(() => ({ data: {} })),
    ]);
    setItems(ri.data); setBins(rb.data); setMoves(rm.data); setSummary(rs.data); setTracked(rt.data);
    setStrQueue(rw?.data?.orders || []);
    // One lightweight call to know which items still have blockers (stock
    // movements, serial numbers, challan lines). Used to paint a lock badge
    // on the Items table so admins know which rows will need cleanup before
    // they can be sent to the Recycle Bin.
    if (ri.data?.length && canSeeLocks) {
      try {
        const br = await api.post("/recycle/blockers", { entity_type: "inventory_item", ids: ri.data.map((i) => i.id) });
        const map = {};
        (br.data?.results || []).forEach((r) => { if (r.blocked) map[r.id] = r.blockers || []; });
        setBlockedMap(map);
      } catch { /* non-fatal */ }
    } else {
      setBlockedMap({});
    }
  }, [q, canSeeLocks]);
  useEffect(() => { load(); }, [load]);
  if (!items) return <Loading />;
  return (
    <div data-testid="inventory-page">
      <PageHeader eyebrow="Phase 4" title="Inventory & Stores" subtitle="Items, bins and stock movements across the store.">
        {can("inventory.create") && <Button variant="outline" onClick={() => setBinOpen(true)} data-testid="new-bin-btn"><Package className="h-4 w-4 mr-1.5" />New bin</Button>}
        {can("inventory.create") && <Button variant="outline" onClick={() => { setEdit(null); setItemOpen(true); }} data-testid="new-item-btn"><Plus className="h-4 w-4 mr-1.5" />New item</Button>}
        {can("inventory.create") && <Button onClick={() => setMvOpen(true)} data-testid="new-move-btn"><MoveRight className="h-4 w-4 mr-1.5" />Post movement</Button>}
      </PageHeader>
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          {[["Total items", summary.total_items, Boxes, "text-sky-700 bg-sky-50"],
            ["Low stock", summary.low_stock, AlertTriangle, "text-red-700 bg-red-50"],
            ["Bins", summary.bins, Package, "text-violet-700 bg-violet-50"],
            ["Movements", summary.movements, MoveRight, "text-emerald-700 bg-emerald-50"]].map(([l, v, I, cls]) => (
            <div key={l} className="bg-card border rounded-lg p-4"><div className="flex items-center justify-between"><span className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">{l}</span><span className={`h-8 w-8 rounded-md flex items-center justify-center ${cls}`}><I className="h-4 w-4" /></span></div><div className="mt-2 text-2xl font-semibold tabular">{v}</div></div>
          ))}
        </div>
      )}
      {strQueue.length > 0 && (
        <div className="mb-4 bg-card border rounded-lg p-3.5" data-testid="store-order-queue">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
              <ClipboardList className="h-4 w-4" />
              Sales Orders in Store Queue ({strQueue.length})
            </div>
            <div className="text-[11px] text-muted-foreground">
              Open an order to check stock, reserve or raise PR, receive GRN, and issue material to Dispatch / Production
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {strQueue.map((ord) => (
              <Link
                key={ord.id}
                to={`/orders/${ord.id}?tab=workflow`}
                className="border rounded-md p-2.5 hover:bg-slate-50 flex items-center justify-between gap-2 text-xs transition-colors"
                data-testid={`str-queue-${ord.id}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono font-semibold text-primary">{ord.order_no}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium">
                      {ord.workflow_type || ord.order_type || "ORDER"}
                    </span>
                  </div>
                  <div className="truncate font-medium mt-0.5">{ord.customer_name}</div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    {ord.project_name}
                    {ord.delivery_date ? ` · Due ${fmtDate(ord.delivery_date)}` : ""}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <StatusBadge status={ord.workflow_stage || ord.status} />
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-primary font-medium">
                    Open <ExternalLink className="h-3 w-3" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
      <Tabs defaultValue="items">
        <TabsList data-testid="inv-tabs"><TabsTrigger value="items">Items</TabsTrigger><TabsTrigger value="bins">Bins</TabsTrigger><TabsTrigger value="moves">Movements</TabsTrigger><TabsTrigger value="serials" data-testid="inv-tab-serials"><Hash className="h-3.5 w-3.5 mr-1" />Serial numbers</TabsTrigger></TabsList>
        <TabsContent value="items">
          <div className="flex gap-2 mb-3"><Input placeholder="Search items…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" data-testid="inv-search" /></div>
          {items.length === 0 ? <EmptyState icon={Boxes} title="No items yet" text="Create your first inventory item." /> : (
            <div className="bg-card border rounded-lg overflow-hidden">
              <Table><TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Make</TableHead><TableHead>HSN</TableHead><TableHead>Location</TableHead><TableHead className="text-right">Cost (₹)</TableHead><TableHead className="text-right">Stock</TableHead><TableHead>Unit</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
                <TableBody>{items.map((i) => (
                  <TableRow key={i.id} className="cursor-pointer" onClick={() => { setEdit(i); setEditTab("details"); setItemOpen(true); }} data-testid={`inv-item-row-${i.id}`}>
                    <TableCell className="font-mono text-xs">{i.item_code}</TableCell><TableCell>{i.name}{tracked.includes(i.id) && <Badge variant="outline" className="ml-2 text-[10px] border-[hsl(188_60%_80%)] text-[hsl(188_78%_24%)]" data-testid={`inv-tracked-${i.id}`}>Serial-tracked</Badge>}{blockedMap[i.id] && (
                      <TooltipProvider delayDuration={100}><Tooltip>
                        <TooltipTrigger asChild>
                          <span onClick={(e) => e.stopPropagation()}
                                className="ml-2 inline-flex items-center justify-center rounded-md border border-amber-200 bg-amber-50 text-amber-700 h-5 w-5 align-middle cursor-help"
                                data-testid={`inv-locked-${i.id}`}
                                aria-label="Linked to other records — cleanup needed before delete">
                            <Lock className="h-3 w-3" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs">
                          <div className="font-semibold mb-1">Cannot delete yet</div>
                          <div className="text-xs">Linked to:</div>
                          <ul className="text-xs list-disc pl-4 mt-1">
                            {blockedMap[i.id].map((b, idx) => <li key={idx}>{b.label} ({b.count})</li>)}
                          </ul>
                        </TooltipContent>
                      </Tooltip></TooltipProvider>
                    )}</TableCell><TableCell>{i.make}</TableCell><TableCell className="font-mono text-xs">{i.hsn_code || "—"}</TableCell><TableCell className="text-xs">{(i.rack_number || i.slot_number) ? <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border text-slate-700 font-mono">{i.rack_number || "—"}/{i.slot_number || "—"}</span> : <span className="text-muted-foreground">—</span>}</TableCell><TableCell className="text-right tabular text-muted-foreground">{i.standard_cost != null ? Number(i.standard_cost).toLocaleString("en-IN") : "—"}</TableCell>
                    <TableCell className="text-right tabular">
                      <span className="inline-flex items-center gap-1.5">
                        {Number(i.current_stock) < Number(i.reorder_level) && (
                          <Badge variant="destructive" className="text-[9px] px-1.5 py-0" data-testid={`inv-low-${i.id}`}>Low</Badge>
                        )}
                        {i.current_stock}
                      </span>
                    </TableCell><TableCell>{i.unit}</TableCell>
                    <TableCell><Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setEdit(i); setEditTab("serials"); setItemOpen(true); }} data-testid={`inv-item-serials-${i.id}`}><Hash className="h-3.5 w-3.5 mr-1" />Serials</Button><span onClick={(e) => e.stopPropagation()} className="inline-block"><DeleteBinButton entityType="inventory_item" entityId={i.id} label={`${i.item_code} — ${i.name}`} onDeleted={load} /></span></TableCell>
                  </TableRow>))}</TableBody></Table>
            </div>)}
        </TabsContent>
        <TabsContent value="bins">
          {bins.length === 0 ? <EmptyState icon={Package} title="No bins" text="Create warehouse bins to track physical locations." /> : (
            <div className="bg-card border rounded-lg overflow-hidden">
              <Table><TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Warehouse</TableHead><TableHead>Hint</TableHead></TableRow></TableHeader>
                <TableBody>{bins.map((b) => (<TableRow key={b.id} data-testid={`bin-row-${b.id}`}><TableCell className="font-mono text-xs">{b.bin_code}</TableCell><TableCell>{b.name}</TableCell><TableCell>{b.warehouse}</TableCell><TableCell>{b.location_hint}</TableCell></TableRow>))}</TableBody></Table>
            </div>)}
        </TabsContent>
        <TabsContent value="serials"><SerialRegister items={items} /></TabsContent>
        <TabsContent value="moves">
          {moves.length === 0 ? <EmptyState icon={MoveRight} title="No movements" text="Receive stock (GRN) or issue to production to see entries here." /> : (
            <div className="bg-card border rounded-lg overflow-hidden">
              <Table><TableHeader><TableRow><TableHead>Movement</TableHead><TableHead>Type</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Reference</TableHead><TableHead>When</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
                <TableBody>{moves.map((m) => (<TableRow key={m.id} data-testid={`mv-row-${m.id}`}><TableCell className="font-mono text-xs">{m.movement_no}</TableCell><TableCell><span className="text-xs font-semibold">{m.movement_type}</span></TableCell><TableCell>{m.item?.name}</TableCell><TableCell className="text-right tabular">{m.quantity} {m.item?.unit}</TableCell><TableCell>{m.reference}</TableCell><TableCell className="text-xs text-muted-foreground">{fmtDate(m.moved_at)}</TableCell><TableCell className="text-right"><DeleteBinButton entityType="stock_movement" entityId={m.id} label={`${m.movement_no} — ${m.movement_type} × ${m.quantity}`} testIdPrefix={`mv-del-${m.id}`} onDeleted={load} /></TableCell></TableRow>))}</TableBody></Table>
            </div>)}
        </TabsContent>
      </Tabs>
      <ItemDialog open={itemOpen} onOpenChange={setItemOpen} initial={edit} onSaved={load} defaultTab={editTab} />
      <BinDialog open={binOpen} onOpenChange={setBinOpen} onSaved={load} />
      <MovementDialog open={mvOpen} onOpenChange={setMvOpen} items={items} bins={bins} onSaved={load} tracked={tracked} />
    </div>
  );
}
