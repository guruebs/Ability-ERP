import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Plus, Undo2, PackageX, FileText, Printer, Send, CheckCircle2, XCircle, Ban, Pencil, Trash2,
  AlertTriangle, Clock, Hash, Building2, RotateCcw, Lock, Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading, KV } from "@/components/erp/common";
import { fmtDate, fmtDateTime, fmtINR, titleCase, todayISO } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

const PURPOSES = {
  RETURNABLE: ["JOB_WORK", "REPAIR", "CALIBRATION", "DEMO", "TESTING", "BRANCH_TRANSFER", "OTHER"],
  NON_RETURNABLE: ["SAMPLE", "REPLACEMENT", "FREE_SUPPLY", "BRANCH_TRANSFER", "SCRAP_DISPOSAL", "OTHER"],
};
const PARTY_LABEL = { VENDOR: "Vendor", CUSTOMER: "Customer", SITE: "Own site / branch" };
const DEFAULT_PARTY = { JOB_WORK: "VENDOR", REPAIR: "VENDOR", CALIBRATION: "VENDOR", DEMO: "CUSTOMER", TESTING: "VENDOR",
  SAMPLE: "CUSTOMER", REPLACEMENT: "CUSTOMER", FREE_SUPPLY: "CUSTOMER", BRANCH_TRANSFER: "SITE", SCRAP_DISPOSAL: "VENDOR", OTHER: "VENDOR" };
const GST_RATES = ["0", "5", "12", "18", "28"];
const NONSTOCK = "__nonstock__";

async function openPdf(id, format) {
  try {
    const r = await api.get(`/challans/${id}/pdf`, { params: { format }, responseType: "blob" });
    const url = URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) { toast.error("Could not open the print copy"); }
}

function TypeBadge({ type }) {
  return type === "RETURNABLE"
    ? <Badge variant="outline" className="border-orange-300 bg-orange-50 text-orange-800 text-[10px]" data-testid="type-badge-returnable"><Undo2 className="h-3 w-3 mr-1" />Returnable</Badge>
    : <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800 text-[10px]" data-testid="type-badge-non-returnable"><PackageX className="h-3 w-3 mr-1" />Non-returnable</Badge>;
}

const emptyLine = () => ({ item_id: "", description: "", hsn_code: "", unit: "Nos", quantity: 1, rate: "", gst_rate: "18", remarks: "", serial_ids: [] });

/* ------------------------------------------------------------------ form */
function ChallanForm({ open, onOpenChange, ctype, editing, onSaved }) {
  const [f, setF] = useState(null);
  const [parties, setParties] = useState([]);
  const [items, setItems] = useState([]);
  const [serialPicker, setSerialPicker] = useState(null); // line index
  const [serialOpts, setSerialOpts] = useState([]);
  const [newSite, setNewSite] = useState(null);
  const [busy, setBusy] = useState(false);
  const type = editing?.challan_type || ctype;

  useEffect(() => {
    if (!open) return;
    api.get("/challans/lookup/items").then((r) => setItems(r.data)).catch(() => setItems([]));
    if (editing) {
      setF({
        purpose: editing.purpose, party_type: editing.party_type,
        party_id: String(editing.vendor_id || editing.customer_id || editing.site_id || ""),
        party_address: editing.party_address || "", party_gstin: editing.party_gstin || "", party_state: editing.party_state || "",
        contact_person: editing.contact_person || "", contact_phone: editing.contact_phone || "",
        challan_date: editing.challan_date || todayISO(), expected_return_date: editing.expected_return_date || "",
        alert_on_overdue: editing.alert_on_overdue ?? true, transporter: editing.transporter || "", vehicle_no: editing.vehicle_no || "",
        eway_bill_no: editing.eway_bill_no || "", place_of_supply: editing.place_of_supply || "", remarks: editing.remarks || "",
        items: (editing.items || []).map((l) => ({ item_id: l.item_id ? String(l.item_id) : NONSTOCK, description: l.description, hsn_code: l.hsn_code || "",
          unit: l.unit, quantity: l.quantity, rate: l.rate ?? "", gst_rate: l.gst_rate != null ? String(Number(l.gst_rate)) : "", remarks: l.remarks || "",
          serial_ids: (l.serials || []).map((s) => s.serial_id), serial_labels: Object.fromEntries((l.serials || []).map((s) => [s.serial_id, s.serial_no])) })),
      });
    } else {
      const purpose = PURPOSES[ctype][0];
      setF({ purpose, party_type: DEFAULT_PARTY[purpose], party_id: "", party_address: "", party_gstin: "", party_state: "",
        contact_person: "", contact_phone: "", challan_date: todayISO(), expected_return_date: "", alert_on_overdue: true,
        transporter: "", vehicle_no: "", eway_bill_no: "", place_of_supply: "", remarks: "", items: [emptyLine()] });
    }
  }, [open, editing, ctype]);

  const loadParties = useCallback((pt) => {
    api.get("/challans/lookup/parties", { params: { party_type: pt } }).then((r) => setParties(r.data)).catch(() => setParties([]));
  }, []);
  useEffect(() => { if (open && f?.party_type) loadParties(f.party_type); }, [open, f?.party_type, loadParties]);

  if (!f) return null;
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const itemById = (id) => items.find((i) => String(i.id) === String(id));
  const setLine = (i, patch) => setF((x) => ({ ...x, items: x.items.map((l, idx) => (idx === i ? { ...l, ...patch } : l)) }));

  const pickParty = (id) => {
    const p = parties.find((x) => String(x.id) === id);
    setF((x) => ({ ...x, party_id: id, party_address: p?.address || "", party_gstin: p?.gstin || "", party_state: p?.state || "",
      place_of_supply: p?.state || x.place_of_supply }));
  };
  const pickItem = (i, id) => {
    if (id === NONSTOCK) { setLine(i, { item_id: NONSTOCK, serial_ids: [], serial_labels: {} }); return; }
    const it = itemById(id);
    setLine(i, { item_id: id, description: it?.name || "", hsn_code: it?.hsn_code || "", unit: it?.unit || "Nos",
      rate: it?.standard_cost ?? "", serial_ids: [], serial_labels: {} });
  };
  const openSerials = async (i) => {
    try {
      const r = await api.get("/challans/lookup/serials", { params: { item_id: f.items[i].item_id } });
      const own = Object.entries(f.items[i].serial_labels || {}).map(([id, sn]) => ({ id: Number(id), serial_no: sn }));
      const merged = [...own, ...r.data.filter((s) => !own.some((o) => o.id === s.id))];
      setSerialOpts(merged); setSerialPicker(i);
    } catch (e) { toast.error(errText(e)); }
  };
  const toggleSerial = (s) => {
    const l = f.items[serialPicker];
    const has = l.serial_ids.includes(s.id);
    setLine(serialPicker, {
      serial_ids: has ? l.serial_ids.filter((x) => x !== s.id) : [...l.serial_ids, s.id],
      serial_labels: { ...(l.serial_labels || {}), [s.id]: s.serial_no },
      quantity: has ? Math.max(l.serial_ids.length - 1, 1) : l.serial_ids.length + 1,
    });
  };
  const saveSite = async () => {
    if (!newSite?.name?.trim()) { toast.error("Enter the site name"); return; }
    try {
      const r = await api.post("/challans/sites", newSite);
      toast.success(`Site "${r.data.name}" added`);
      setNewSite(null);
      const pr = await api.get("/challans/lookup/parties", { params: { party_type: "SITE" } });
      setParties(pr.data);
      const p = pr.data.find((x) => x.id === r.data.id);
      setF((x) => ({ ...x, party_id: String(r.data.id), party_address: p?.address || "", party_gstin: p?.gstin || "", party_state: p?.state || "" }));
    } catch (e) { toast.error(errText(e)); }
  };

  const save = async (submit) => {
    if (!f.party_id) { toast.error(`Select the ${PARTY_LABEL[f.party_type].toLowerCase()}`); return; }
    const key = { VENDOR: "vendor_id", CUSTOMER: "customer_id", SITE: "site_id" }[f.party_type];
    const body = {
      challan_type: type, purpose: f.purpose, party_type: f.party_type, [key]: Number(f.party_id),
      party_address: f.party_address || null, party_gstin: f.party_gstin || null, party_state: f.party_state || null,
      contact_person: f.contact_person || null, contact_phone: f.contact_phone || null, challan_date: f.challan_date || null,
      expected_return_date: type === "RETURNABLE" ? (f.expected_return_date || null) : null,
      alert_on_overdue: !!f.alert_on_overdue, transporter: f.transporter || null, vehicle_no: f.vehicle_no || null,
      eway_bill_no: f.eway_bill_no || null, place_of_supply: f.place_of_supply || null, remarks: f.remarks || null, submit,
      items: f.items.map((l) => ({
        item_id: l.item_id && l.item_id !== NONSTOCK ? Number(l.item_id) : null, description: l.description || null,
        hsn_code: l.hsn_code || null, unit: l.unit || "Nos", quantity: Number(l.quantity), rate: l.rate === "" ? null : Number(l.rate),
        gst_rate: l.gst_rate === "" ? null : Number(l.gst_rate), remarks: l.remarks || null, serial_ids: l.serial_ids || [],
      })),
    };
    setBusy(true);
    try {
      if (editing) {
        await api.put(`/challans/${editing.id}`, body);
        toast.success(submit ? `${editing.challan_no} sent for approval` : `${editing.challan_no} saved`);
      } else {
        const r = await api.post("/challans", body);
        toast.success(submit ? `${r.data.challan_no} sent for approval` : `${r.data.challan_no} saved as draft`);
      }
      onOpenChange(false); onSaved?.();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  const pickerLine = serialPicker != null ? f.items[serialPicker] : null;
  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
        <DialogContent className="sm:max-w-5xl max-h-[92vh] overflow-y-auto" data-testid="challan-form-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {editing ? `Edit ${editing.challan_no}` : type === "RETURNABLE" ? "New returnable challan" : "New non-returnable challan"}
              <TypeBadge type={type} />
            </DialogTitle>
            <DialogDescription>
              {type === "RETURNABLE"
                ? "Goods go out and are expected back. Stock is issued when a manager approves and comes back when you record the return."
                : "Goods go out for good. Stock is deducted when a manager approves."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Purpose" required>
              <Select value={f.purpose} onValueChange={(v) => setF((x) => ({ ...x, purpose: v, party_type: editing ? x.party_type : DEFAULT_PARTY[v], party_id: editing ? x.party_id : "" }))}>
                <SelectTrigger data-testid="challan-purpose"><SelectValue /></SelectTrigger>
                <SelectContent>{PURPOSES[type].map((p) => <SelectItem key={p} value={p}>{titleCase(p)}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Send to" required>
              <Select value={f.party_type} onValueChange={(v) => setF((x) => ({ ...x, party_type: v, party_id: "", party_address: "", party_gstin: "", party_state: "" }))}>
                <SelectTrigger data-testid="challan-party-type"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(PARTY_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label={PARTY_LABEL[f.party_type]} required>
              <div className="flex gap-2">
                <Select value={f.party_id} onValueChange={pickParty}>
                  <SelectTrigger data-testid="challan-party"><SelectValue placeholder={parties.length ? "Select" : "None found"} /></SelectTrigger>
                  <SelectContent>{parties.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}{p.code ? ` · ${p.code}` : ""}</SelectItem>)}</SelectContent>
                </Select>
                {f.party_type === "SITE" && (
                  <Button type="button" size="icon" variant="outline" title="Add a site" onClick={() => setNewSite({ name: "", address: "", city: "", state: "", gstin: "" })} data-testid="challan-add-site"><Plus className="h-4 w-4" /></Button>
                )}
              </div>
            </Field>
            {newSite && (
              <div className="md:col-span-3 rounded-md border bg-slate-50 p-3 grid grid-cols-1 md:grid-cols-5 gap-2" data-testid="challan-new-site-form">
                <Input placeholder="Site / branch name" value={newSite.name} onChange={(e) => setNewSite({ ...newSite, name: e.target.value })} data-testid="new-site-name" />
                <Input placeholder="Address" value={newSite.address} onChange={(e) => setNewSite({ ...newSite, address: e.target.value })} data-testid="new-site-address" />
                <Input placeholder="City" value={newSite.city} onChange={(e) => setNewSite({ ...newSite, city: e.target.value })} />
                <Input placeholder="State" value={newSite.state} onChange={(e) => setNewSite({ ...newSite, state: e.target.value })} data-testid="new-site-state" />
                <div className="flex gap-2">
                  <Input placeholder="GSTIN" value={newSite.gstin} onChange={(e) => setNewSite({ ...newSite, gstin: e.target.value })} />
                  <Button type="button" size="sm" onClick={saveSite} data-testid="new-site-save">Add</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setNewSite(null)}>Cancel</Button>
                </div>
              </div>
            )}
            <Field label="Delivery address" className="md:col-span-2"><Textarea rows={2} value={f.party_address} onChange={(e) => set("party_address", e.target.value)} data-testid="challan-address" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="GSTIN"><Input value={f.party_gstin} onChange={(e) => set("party_gstin", e.target.value.toUpperCase())} data-testid="challan-gstin" /></Field>
              <Field label="State"><Input value={f.party_state} onChange={(e) => set("party_state", e.target.value)} data-testid="challan-state" /></Field>
            </div>
            <Field label="Contact person"><Input value={f.contact_person} onChange={(e) => set("contact_person", e.target.value)} data-testid="challan-contact" /></Field>
            <Field label="Contact phone"><Input value={f.contact_phone} onChange={(e) => set("contact_phone", e.target.value)} data-testid="challan-phone" /></Field>
            <Field label="Challan date" required><Input type="date" value={f.challan_date} onChange={(e) => set("challan_date", e.target.value)} data-testid="challan-date" /></Field>
            {type === "RETURNABLE" && (
              <>
                <Field label="Expected return date" required><Input type="date" min={f.challan_date} value={f.expected_return_date} onChange={(e) => set("expected_return_date", e.target.value)} data-testid="challan-return-date" /></Field>
                <div className="md:col-span-2 flex items-center gap-3 rounded-md border px-3 py-2 self-end" data-testid="challan-alert-toggle-wrap">
                  <Switch checked={!!f.alert_on_overdue} onCheckedChange={(v) => set("alert_on_overdue", v)} data-testid="challan-alert-toggle" />
                  <div>
                    <div className="text-sm font-medium">Alert me when overdue</div>
                    <div className="text-[11px] text-muted-foreground">Stores and the creator get a bell alert on the first overdue day, then weekly until the goods are back.</div>
                  </div>
                </div>
              </>
            )}
            <Field label="Transporter"><Input value={f.transporter} onChange={(e) => set("transporter", e.target.value)} data-testid="challan-transporter" /></Field>
            <Field label="Vehicle no"><Input value={f.vehicle_no} onChange={(e) => set("vehicle_no", e.target.value.toUpperCase())} data-testid="challan-vehicle" /></Field>
            <Field label="E-way bill no"><Input value={f.eway_bill_no} onChange={(e) => set("eway_bill_no", e.target.value)} data-testid="challan-eway" /></Field>
          </div>

          <div className="mt-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Items</div>
            <div className="border rounded-md overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="min-w-[220px]">Item</TableHead><TableHead className="min-w-[180px]">Description</TableHead>
                  <TableHead className="w-24">HSN</TableHead><TableHead className="w-24">Qty</TableHead><TableHead className="w-28">Rate</TableHead>
                  <TableHead className="w-24">GST %</TableHead><TableHead className="w-10" />
                </TableRow></TableHeader>
                <TableBody>
                  {f.items.map((l, i) => {
                    const it = itemById(l.item_id);
                    const tracked = !!it?.serial_tracked;
                    const short = it && Number(l.quantity) > Number(it.current_stock || 0);
                    return (
                      <TableRow key={i} data-testid={`challan-line-${i}`}>
                        <TableCell className="align-top">
                          <Select value={l.item_id ? String(l.item_id) : ""} onValueChange={(v) => pickItem(i, v)}>
                            <SelectTrigger data-testid={`challan-line-item-${i}`}><SelectValue placeholder="Pick item" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONSTOCK}>Non-stock item (type description)</SelectItem>
                              {items.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.item_code} · {x.name} ({x.current_stock ?? 0} {x.unit})</SelectItem>)}
                            </SelectContent>
                          </Select>
                          {it && <div className={cn("text-[11px] mt-1", short ? "text-red-700" : "text-muted-foreground")} data-testid={`challan-line-stock-${i}`}>In stock: {it.current_stock ?? 0} {it.unit}{short ? " · not enough" : ""}</div>}
                          {tracked && (
                            <div className="mt-1.5">
                              <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => openSerials(i)} data-testid={`challan-line-serials-${i}`}>
                                <Hash className="h-3 w-3 mr-1" />{l.serial_ids.length ? `${l.serial_ids.length} serial(s)` : "Pick serials"}
                              </Button>
                              {l.serial_ids.length > 0 && <div className="text-[10px] font-mono text-muted-foreground mt-1 break-all">{l.serial_ids.map((s) => l.serial_labels?.[s] || s).join(", ")}</div>}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="align-top"><Input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} data-testid={`challan-line-desc-${i}`} /></TableCell>
                        <TableCell className="align-top"><Input value={l.hsn_code} onChange={(e) => setLine(i, { hsn_code: e.target.value })} data-testid={`challan-line-hsn-${i}`} /></TableCell>
                        <TableCell className="align-top">
                          <Input type="number" min="0" step="any" value={l.quantity} disabled={tracked} onChange={(e) => setLine(i, { quantity: e.target.value })} data-testid={`challan-line-qty-${i}`} />
                          <div className="text-[10px] text-muted-foreground mt-0.5">{l.unit}{tracked ? " · set by serials" : ""}</div>
                        </TableCell>
                        <TableCell className="align-top"><Input type="number" min="0" step="0.01" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} data-testid={`challan-line-rate-${i}`} /></TableCell>
                        <TableCell className="align-top">
                          <Select value={l.gst_rate} onValueChange={(v) => setLine(i, { gst_rate: v })}>
                            <SelectTrigger data-testid={`challan-line-gst-${i}`}><SelectValue placeholder="-" /></SelectTrigger>
                            <SelectContent>{GST_RATES.map((g) => <SelectItem key={g} value={g}>{g}%</SelectItem>)}</SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="align-top">
                          {f.items.length > 1 && <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-red-700 hover:bg-red-50" onClick={() => setF((x) => ({ ...x, items: x.items.filter((_, k) => k !== i) }))} data-testid={`challan-line-remove-${i}`}><Trash2 className="h-4 w-4" /></Button>}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setF((x) => ({ ...x, items: [...x.items, emptyLine()] }))} data-testid="challan-add-line"><Plus className="h-4 w-4 mr-1" />Add item</Button>
          </div>
          <Field label="Remarks"><Textarea rows={2} value={f.remarks} onChange={(e) => set("remarks", e.target.value)} data-testid="challan-remarks" /></Field>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button variant="outline" onClick={() => save(false)} disabled={busy} data-testid="challan-save-draft">Save draft</Button>
            <Button onClick={() => save(true)} disabled={busy} data-testid="challan-save-submit"><Send className="h-4 w-4 mr-1.5" />Save & send for approval</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={serialPicker != null} onOpenChange={(v) => !v && setSerialPicker(null)}>
        <DialogContent className="sm:max-w-md" data-testid="challan-serial-picker">
          <DialogHeader>
            <DialogTitle>Pick serial numbers</DialogTitle>
            <DialogDescription>Only serials currently in stock are listed. Quantity follows the number you tick.</DialogDescription>
          </DialogHeader>
          {serialOpts.length === 0 ? <div className="text-sm text-muted-foreground py-4">No serials of this item are in stock.</div> : (
            <div className="max-h-72 overflow-y-auto border rounded-md divide-y">
              {serialOpts.map((s) => (
                <label key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50" data-testid={`serial-opt-${s.id}`}>
                  <Checkbox checked={!!pickerLine?.serial_ids.includes(s.id)} onCheckedChange={() => toggleSerial(s)} />
                  <span className="font-mono text-xs">{s.serial_no}</span>
                </label>
              ))}
            </div>
          )}
          <DialogFooter><Button onClick={() => setSerialPicker(null)} data-testid="serial-picker-done">Done ({pickerLine?.serial_ids.length || 0})</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ------------------------------------------------------------------ return */
function ReturnDialog({ challan, onOpenChange, onDone }) {
  const open = !!challan;
  const [rows, setRows] = useState({});
  const [meta, setMeta] = useState({ return_date: todayISO(), party_reference: "", remarks: "" });
  const [busy, setBusy] = useState(false);
  const lines = useMemo(() => (challan?.items || []).filter((l) => l.outstanding_qty > 0), [challan]);
  useEffect(() => {
    if (!challan) return;
    setRows(Object.fromEntries(lines.map((l) => [l.id, { quantity: l.serial_tracked ? 0 : l.outstanding_qty, condition: "OK", serial_ids: [], remarks: "" }])));
    setMeta({ return_date: todayISO(), party_reference: "", remarks: "" });
  }, [challan, lines]);
  const setRow = (id, patch) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
  const save = async () => {
    const payload = lines.map((l) => ({ challan_item_id: l.id, ...rows[l.id], quantity: Number(rows[l.id]?.quantity || 0) })).filter((x) => x.quantity > 0);
    if (!payload.length) { toast.error("Enter the quantity received back"); return; }
    setBusy(true);
    try {
      const r = await api.post(`/challans/${challan.id}/returns`, { ...meta, lines: payload });
      toast.success(`${r.data.return_no} recorded · challan ${titleCase(r.data.status).toLowerCase()}`);
      onOpenChange(false); onDone?.();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="challan-return-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><RotateCcw className="h-5 w-5 text-primary" />Record goods received back · {challan?.challan_no}</DialogTitle>
          <DialogDescription>Part-returns are fine. Returned quantity goes back into stock; serials go back to in-stock.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Return date" required><Input type="date" value={meta.return_date} onChange={(e) => setMeta({ ...meta, return_date: e.target.value })} data-testid="return-date" /></Field>
          <Field label="Party's DC / reference"><Input value={meta.party_reference} onChange={(e) => setMeta({ ...meta, party_reference: e.target.value })} data-testid="return-party-ref" /></Field>
          <Field label="Remarks"><Input value={meta.remarks} onChange={(e) => setMeta({ ...meta, remarks: e.target.value })} data-testid="return-remarks" /></Field>
        </div>
        <div className="space-y-2">
          {lines.map((l) => {
            const r = rows[l.id] || {};
            const outSerials = (l.serials || []).filter((s) => s.state === "OUT");
            return (
              <div key={l.id} className="border rounded-md p-3" data-testid={`return-line-${l.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium">{l.line_no}. {l.description}</div>
                    <div className="text-[11px] text-muted-foreground">{l.item_code || "Non-stock"} · sent {l.quantity} · returned {l.returned_qty} · <span className="text-orange-700 font-medium">pending {l.outstanding_qty} {l.unit}</span></div>
                  </div>
                  <div className="flex gap-2 items-end">
                    <Field label="Qty back"><Input type="number" min="0" max={l.outstanding_qty} step="any" className="w-24" disabled={l.serial_tracked} value={r.quantity ?? 0} onChange={(e) => setRow(l.id, { quantity: e.target.value })} data-testid={`return-qty-${l.id}`} /></Field>
                    <Field label="Condition">
                      <Select value={r.condition || "OK"} onValueChange={(v) => setRow(l.id, { condition: v })}>
                        <SelectTrigger className="w-32" data-testid={`return-condition-${l.id}`}><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="OK">OK</SelectItem><SelectItem value="REPAIRED">Repaired</SelectItem><SelectItem value="DAMAGED">Damaged</SelectItem></SelectContent>
                      </Select>
                    </Field>
                  </div>
                </div>
                {l.serial_tracked && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {outSerials.map((s) => {
                      const on = (r.serial_ids || []).includes(s.serial_id);
                      return (
                        <label key={s.serial_id} className={cn("flex items-center gap-1.5 border rounded px-2 py-1 text-xs font-mono cursor-pointer", on && "border-primary bg-primary/5")} data-testid={`return-serial-${s.serial_id}`}>
                          <Checkbox checked={on} onCheckedChange={() => {
                            const ids = on ? r.serial_ids.filter((x) => x !== s.serial_id) : [...(r.serial_ids || []), s.serial_id];
                            setRow(l.id, { serial_ids: ids, quantity: ids.length });
                          }} />{s.serial_no}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="return-save"><RotateCcw className="h-4 w-4 mr-1.5" />Record return</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ remarks prompt */
function ReasonDialog({ state, onOpenChange }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(""); }, [state]);
  if (!state) return null;
  const go = async () => {
    if (state.required && text.trim().length < (state.min || 1)) { toast.error(state.minMsg || "Please give a reason"); return; }
    setBusy(true);
    try { await state.onConfirm(text.trim()); onOpenChange(false); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md" data-testid="challan-reason-dialog">
        <DialogHeader><DialogTitle>{state.title}</DialogTitle>{state.text && <DialogDescription>{state.text}</DialogDescription>}</DialogHeader>
        <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={state.placeholder || "Remarks"} data-testid="challan-reason-input" />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Back</Button>
          <Button variant={state.danger ? "destructive" : "default"} onClick={go} disabled={busy} data-testid="challan-reason-confirm">{state.confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ detail */
function ChallanDetail({ id, onClose, onChanged, onEdit, onDeleted }) {
  const { can } = useAuth();
  const [c, setC] = useState(null);
  const [ret, setRet] = useState(null);
  const [reason, setReason] = useState(null);
  const load = useCallback(async () => {
    try { const r = await api.get(`/challans/${id}`); setC(r.data); } catch (e) { toast.error(errText(e)); onClose(); }
  }, [id, onClose]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn, msg) => { try { await fn(); toast.success(msg); await load(); onChanged?.(); } catch (e) { toast.error(errText(e)); } };
  const refresh = () => { load(); onChanged?.(); };
  const returnable = c?.challan_type === "RETURNABLE";
  const open = c && ["ISSUED", "PARTIALLY_RETURNED"].includes(c.status);
  const printable = c && ["ISSUED", "PARTIALLY_RETURNED", "CLOSED"].includes(c.status);

  return (
    <>
      <Dialog open onOpenChange={(v) => !v && onClose()}>
        <DialogContent className="sm:max-w-5xl max-h-[92vh] overflow-y-auto" data-testid="challan-detail-dialog">
          {!c ? <Loading /> : (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" /><span className="font-mono" data-testid="challan-detail-no">{c.challan_no}</span>
                  <TypeBadge type={c.challan_type} /><StatusBadge status={c.status} testId="challan-detail-status" />
                  {c.is_overdue && <Badge className="bg-red-50 text-red-700 border border-red-200 hover:bg-red-50" data-testid="challan-detail-overdue"><AlertTriangle className="h-3 w-3 mr-1" />{c.overdue_days} day(s) overdue</Badge>}
                </DialogTitle>
                <DialogDescription>{titleCase(c.purpose)} · {PARTY_LABEL[c.party_type]} · created by {c.created_by_name || "-"} on {fmtDateTime(c.created_at)}</DialogDescription>
              </DialogHeader>

              {c.status === "REJECTED" && c.decision_remarks && (
                <div className="flex gap-2 rounded-md border border-red-200 bg-red-50 text-red-800 p-3 text-sm" data-testid="challan-rejected-note"><XCircle className="h-4 w-4 mt-0.5 shrink-0" />Rejected by {c.rejected_by_name}: {c.decision_remarks}</div>
              )}
              {c.self_approval_blocked && (
                <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 text-amber-800 p-3 text-sm" data-testid="challan-self-approval-note"><Lock className="h-4 w-4 mt-0.5 shrink-0" />You raised this challan, so another manager has to approve it.</div>
              )}

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 rounded-md border bg-slate-50/60 p-4">
                <KV label="Sent to" value={c.party_name} testId="challan-detail-party" />
                <KV label="GSTIN" value={c.party_gstin || "Unregistered"} mono />
                <KV label="Challan date" value={fmtDate(c.challan_date)} />
                <KV label={returnable ? "Expected back" : "Return"} value={returnable ? fmtDate(c.expected_return_date) : "Not returnable"} testId="challan-detail-return-date" />
                <KV label="Address" value={c.party_address} />
                <KV label="Vehicle / transporter" value={[c.vehicle_no, c.transporter].filter(Boolean).join(" · ") || "-"} />
                <KV label="Value" value={fmtINR(c.total_value)} />
                {returnable ? <KV label="Overdue alerts" value={c.alert_on_overdue ? "On" : "Off"} testId="challan-detail-alerts" /> : <KV label="E-way bill" value={c.eway_bill_no || "-"} />}
                {c.approved_by_name && <KV label="Approved by" value={`${c.approved_by_name} · ${fmtDateTime(c.approved_at)}`} />}
                {c.close_reason && <KV label="Closed" value={c.close_reason} />}
              </div>

              <div className="border rounded-md overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>#</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Sent</TableHead>
                    {returnable && <><TableHead className="text-right">Returned</TableHead><TableHead className="text-right">Written off</TableHead><TableHead className="text-right">At party</TableHead></>}
                    <TableHead className="text-right">Value</TableHead><TableHead>Serials</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {(c.items || []).map((l) => (
                      <TableRow key={l.id} data-testid={`challan-detail-line-${l.id}`}>
                        <TableCell>{l.line_no}</TableCell>
                        <TableCell><div className="text-sm">{l.description}</div><div className="text-[11px] text-muted-foreground">{l.item_code || "Non-stock"}{l.hsn_code ? ` · HSN ${l.hsn_code}` : ""}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{l.quantity} {l.unit}</TableCell>
                        {returnable && <>
                          <TableCell className="text-right tabular-nums">{l.returned_qty}</TableCell>
                          <TableCell className="text-right tabular-nums">{l.written_off_qty}</TableCell>
                          <TableCell className={cn("text-right tabular-nums font-medium", l.outstanding_qty > 0 && "text-orange-700")} data-testid={`challan-line-outstanding-${l.id}`}>{l.outstanding_qty}</TableCell>
                        </>}
                        <TableCell className="text-right tabular-nums">{l.rate != null ? fmtINR(l.rate * l.quantity) : "-"}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">{(l.serials || []).map((s) => (
                            <span key={s.serial_id} className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono" title={s.serial_status}>{s.serial_no}<StatusBadge status={s.state} className="px-1 py-0 text-[9px]" /></span>
                          ))}{!(l.serials || []).length && <span className="text-xs text-muted-foreground">-</span>}</div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {(c.returns || []).length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Returns received</div>
                  <div className="space-y-1.5">{(c.returns || []).map((r) => (
                    <div key={r.id} className="rounded-md border px-3 py-2 text-sm" data-testid={`challan-return-${r.id}`}>
                      <span className="font-mono text-xs">{r.return_no}</span> · {fmtDate(r.return_date)} · {r.received_by_name}{r.party_reference ? ` · ref ${r.party_reference}` : ""}
                      <div className="text-xs text-muted-foreground">{(r.lines || []).map((x) => `${x.description}: ${x.quantity} (${(x.condition || "ok").toLowerCase()})`).join("; ")}</div>
                    </div>
                  ))}</div>
                </div>
              )}

              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex flex-wrap gap-2">
                  <DeleteBinButton entityType="delivery_challan" entityId={c.id} label={c.challan_no} iconOnly={false} variant="outline"
                    size="default" testIdPrefix="challan-delete" onDeleted={() => onDeleted?.()} />
                  {printable && <>
                    <Button variant="outline" onClick={() => openPdf(c.id, "gst")} data-testid="challan-print-gst"><Printer className="h-4 w-4 mr-1.5" />GST challan</Button>
                    <Button variant="outline" onClick={() => openPdf(c.id, "gatepass")} data-testid="challan-print-gatepass"><Printer className="h-4 w-4 mr-1.5" />Gate pass</Button>
                  </>}
                  {!printable && !["CANCELLED"].includes(c.status) && <span className="text-xs text-muted-foreground self-center" data-testid="challan-print-locked"><Lock className="h-3 w-3 inline mr-1" />Printing unlocks after approval</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {["DRAFT", "REJECTED"].includes(c.status) && can("challans.edit") && <Button variant="outline" onClick={() => onEdit(c)} data-testid="challan-edit"><Pencil className="h-4 w-4 mr-1.5" />Edit</Button>}
                  {["DRAFT", "REJECTED", "SUBMITTED"].includes(c.status) && can("challans.edit") && (
                    <Button variant="outline" className="text-red-700" onClick={() => setReason({ title: `Cancel ${c.challan_no}?`, text: "No stock has moved. The number stays on record as cancelled.", confirm: "Cancel challan", danger: true, onConfirm: (t) => api.post(`/challans/${c.id}/cancel`, { remarks: t || null }).then(() => { toast.success("Challan cancelled"); refresh(); }) })} data-testid="challan-cancel"><Ban className="h-4 w-4 mr-1.5" />Cancel</Button>
                  )}
                  {["DRAFT", "REJECTED"].includes(c.status) && can("challans.submit") && <Button onClick={() => act(() => api.post(`/challans/${c.id}/submit`), "Sent for approval")} data-testid="challan-submit"><Send className="h-4 w-4 mr-1.5" />Send for approval</Button>}
                  {c.status === "SUBMITTED" && can("challans.approve") && <>
                    <Button variant="outline" className="text-red-700" disabled={!c.can_approve} onClick={() => setReason({ title: `Reject ${c.challan_no}`, text: "The creator will see your reason and can fix and resubmit.", confirm: "Reject", danger: true, required: true, onConfirm: (t) => api.post(`/challans/${c.id}/reject`, { remarks: t }).then(() => { toast.success("Challan rejected"); refresh(); }) })} data-testid="challan-reject"><XCircle className="h-4 w-4 mr-1.5" />Reject</Button>
                    <Button className="bg-emerald-700 hover:bg-emerald-800" disabled={!c.can_approve} onClick={() => act(() => api.post(`/challans/${c.id}/approve`, {}), "Approved · stock issued out")} data-testid="challan-approve"><CheckCircle2 className="h-4 w-4 mr-1.5" />Approve & issue stock</Button>
                  </>}
                  {returnable && open && can("challans.edit") && <Button onClick={() => setRet(c)} data-testid="challan-record-return"><RotateCcw className="h-4 w-4 mr-1.5" />Record return</Button>}
                  {returnable && open && can("challans.approve") && (
                    <Button variant="outline" onClick={() => setReason({ title: `Short-close ${c.challan_no}`, text: "Everything still at the party is written off (stock was already issued). Use this when goods were consumed in job work, lost or scrapped.", confirm: "Write off & close", danger: true, required: true, min: 5, minMsg: "Give a clear reason (at least 5 characters)", placeholder: "Reason", onConfirm: (t) => api.post(`/challans/${c.id}/close`, { reason: t }).then(() => { toast.success("Challan short-closed"); refresh(); }) })} data-testid="challan-short-close"><PackageX className="h-4 w-4 mr-1.5" />Short-close</Button>
                  )}
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <ReturnDialog challan={ret} onOpenChange={(v) => !v && setRet(null)} onDone={refresh} />
      <ReasonDialog state={reason} onOpenChange={(v) => !v && setReason(null)} />
    </>
  );
}

/* ------------------------------------------------------------------ page */
function Kpi({ label, value, icon: Icon, tone, onClick, testId, active }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId}
      className={cn("text-left rounded-lg border bg-card p-4 transition-shadow duration-150 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", active && "ring-2 ring-primary")}>
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
        <Icon className={cn("h-4 w-4", tone)} />
      </div>
      <div className={cn("text-2xl font-semibold mt-1 tabular-nums", tone)}>{value ?? "—"}</div>
    </button>
  );
}

export default function Challans() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [pending, setPending] = useState(null);
  const [sum, setSum] = useState(null);
  const [tab, setTab] = useState("all");
  const [filters, setFilters] = useState({ challan_type: "ALL", status: "ALL", q: "", overdue: false });
  const [form, setForm] = useState(null); // {ctype} or {editing}
  const [detailId, setDetailId] = useState(null);

  const load = useCallback(async () => {
    try {
      const p = { q: filters.q || undefined, overdue: filters.overdue || undefined,
        challan_type: filters.challan_type !== "ALL" ? filters.challan_type : undefined,
        status: filters.status !== "ALL" ? filters.status : undefined };
      const [r, s, pr] = await Promise.all([api.get("/challans", { params: p }), api.get("/challans/summary"), api.get("/challans/pending-returns")]);
      setRows(r.data); setSum(s.data); setPending(pr.data);
    } catch (e) { toast.error(errText(e)); setRows([]); setPending([]); }
  }, [filters]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => { const o = params.get("open"); if (o) setDetailId(Number(o)); }, [params]);
  const closeDetail = useCallback(() => { setDetailId(null); if (params.get("open")) { params.delete("open"); setParams(params, { replace: true }); } }, [params, setParams]);
  const quick = (patch) => { setTab("all"); setFilters((f) => ({ ...f, challan_type: "ALL", status: "ALL", overdue: false, ...patch })); };

  return (
    <div data-testid="challans-page">
      <PageHeader eyebrow="Stores & Execution" title="Delivery Challans" subtitle="Send goods out on returnable or non-returnable challans, with manager approval, stock tracking and return follow-up.">
        {can("challans.create") && <>
          <Button variant="outline" onClick={() => setForm({ ctype: "NON_RETURNABLE" })} data-testid="new-nrdc-btn"><PackageX className="h-4 w-4 mr-1.5" />Non-returnable</Button>
          <Button onClick={() => setForm({ ctype: "RETURNABLE" })} data-testid="new-rdc-btn"><Plus className="h-4 w-4 mr-1.5" />Returnable challan</Button>
        </>}
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5" data-testid="challan-kpis">
        <Kpi label="Awaiting approval" value={sum?.awaiting_approval} icon={Clock} tone="text-amber-700" onClick={() => quick({ status: "SUBMITTED" })} active={filters.status === "SUBMITTED"} testId="kpi-awaiting" />
        <Kpi label="Returnable at party" value={sum?.open_returnable} icon={Undo2} tone="text-orange-700" onClick={() => quick({ challan_type: "RETURNABLE", status: "ISSUED,PARTIALLY_RETURNED" })} active={filters.status === "ISSUED,PARTIALLY_RETURNED"} testId="kpi-open-returnable" />
        <Kpi label="Overdue returns" value={sum?.overdue} icon={AlertTriangle} tone="text-red-700" onClick={() => quick({ overdue: true })} active={filters.overdue} testId="kpi-overdue" />
        <Kpi label="Drafts & rejected" value={sum?.drafts} icon={Pencil} tone="text-slate-700" onClick={() => quick({ status: "DRAFT,REJECTED" })} active={filters.status === "DRAFT,REJECTED"} testId="kpi-drafts" />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="all" data-testid="tab-all">All challans</TabsTrigger>
          <TabsTrigger value="pending" data-testid="tab-pending">Pending returns{pending?.length ? ` (${pending.length})` : ""}</TabsTrigger>
        </TabsList>

        <TabsContent value="all" className="mt-3">
          <div className="flex flex-wrap gap-2 mb-3">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input className="pl-8 w-64" placeholder="Challan no, party, vehicle" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} data-testid="challan-search" />
            </div>
            <Select value={filters.challan_type} onValueChange={(v) => setFilters({ ...filters, challan_type: v })}>
              <SelectTrigger className="w-44" data-testid="filter-type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ALL">All types</SelectItem><SelectItem value="RETURNABLE">Returnable</SelectItem><SelectItem value="NON_RETURNABLE">Non-returnable</SelectItem></SelectContent>
            </Select>
            <Select value={filters.status} onValueChange={(v) => setFilters({ ...filters, status: v })}>
              <SelectTrigger className="w-52" data-testid="filter-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {["DRAFT", "SUBMITTED", "REJECTED", "ISSUED", "PARTIALLY_RETURNED", "CLOSED", "CANCELLED", "ISSUED,PARTIALLY_RETURNED", "DRAFT,REJECTED"].map((s) => <SelectItem key={s} value={s}>{s.includes(",") ? titleCase(s.replace(",", " / ")) : titleCase(s)}</SelectItem>)}
              </SelectContent>
            </Select>
            {(filters.overdue || filters.status !== "ALL" || filters.challan_type !== "ALL" || filters.q) && <Button variant="ghost" onClick={() => quick({ q: "" })} data-testid="filter-clear">Clear filters</Button>}
          </div>
          {!rows ? <Loading /> : rows.length === 0 ? (
            <EmptyState icon={FileText} title="No challans here" text="Raise a returnable challan for job work, repair or demos, or a non-returnable one for samples and replacements." testId="challans-empty" />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Challan #</TableHead><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Purpose</TableHead>
                  <TableHead>Sent to</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Return by</TableHead><TableHead>Status</TableHead><TableHead />
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setDetailId(r.id)} data-testid={`challan-row-${r.id}`}>
                      <TableCell className="font-mono text-xs">{r.challan_no}</TableCell>
                      <TableCell>{fmtDate(r.challan_date)}</TableCell>
                      <TableCell><TypeBadge type={r.challan_type} /></TableCell>
                      <TableCell className="text-sm">{titleCase(r.purpose)}</TableCell>
                      <TableCell><div className="text-sm">{r.party_name}</div><div className="text-[11px] text-muted-foreground flex items-center gap-1"><Building2 className="h-3 w-3" />{PARTY_LABEL[r.party_type]}</div></TableCell>
                      <TableCell className="text-right tabular-nums text-sm">{r.total_qty}{r.challan_type === "RETURNABLE" && r.outstanding_qty > 0 && ["ISSUED", "PARTIALLY_RETURNED"].includes(r.status) && <div className="text-[11px] text-orange-700">{r.outstanding_qty} at party</div>}</TableCell>
                      <TableCell className="text-sm">
                        {r.challan_type === "RETURNABLE" ? fmtDate(r.expected_return_date) : <span className="text-muted-foreground">—</span>}
                        {r.is_overdue && <div className="text-[11px] text-red-700 font-medium" data-testid={`challan-overdue-${r.id}`}>{r.overdue_days}d overdue</div>}
                      </TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-right"><Button size="sm" variant="ghost" data-testid={`challan-open-${r.id}`}>Open</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="pending" className="mt-3">
          {!pending ? <Loading /> : pending.length === 0 ? (
            <EmptyState icon={Undo2} title="Nothing pending return" text="Every returnable challan is fully back or closed." testId="pending-empty" />
          ) : (
            <div className="bg-card border rounded-lg overflow-x-auto">
              <Table data-testid="pending-returns-table">
                <TableHeader><TableRow>
                  <TableHead>Challan</TableHead><TableHead>Party</TableHead><TableHead>Item</TableHead>
                  <TableHead className="text-right">Sent</TableHead><TableHead className="text-right">Back</TableHead><TableHead className="text-right">At party</TableHead>
                  <TableHead>Serials out</TableHead><TableHead>Due</TableHead><TableHead />
                </TableRow></TableHeader>
                <TableBody>
                  {pending.map((p) => (
                    <TableRow key={p.challan_item_id} className={cn(p.is_overdue && "bg-red-50/50")} data-testid={`pending-row-${p.challan_item_id}`}>
                      <TableCell className="font-mono text-xs">{p.challan_no}<div className="font-sans text-[11px] text-muted-foreground">{titleCase(p.purpose)}</div></TableCell>
                      <TableCell className="text-sm">{p.party_name}</TableCell>
                      <TableCell className="text-sm">{p.description}<div className="text-[11px] text-muted-foreground">{p.item_code || "Non-stock"}</div></TableCell>
                      <TableCell className="text-right tabular-nums">{p.sent_qty}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.returned_qty}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium text-orange-700">{p.outstanding_qty} {p.unit}</TableCell>
                      <TableCell className="text-[11px] font-mono max-w-[200px] break-all">{(p.serials_out || []).join(", ") || "-"}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {fmtDate(p.expected_return_date)}
                        <div className={cn("text-[11px]", p.is_overdue ? "text-red-700 font-medium" : "text-muted-foreground")}>{p.is_overdue ? `${p.overdue_days}d overdue` : `${p.days_left}d left`}</div>
                      </TableCell>
                      <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setDetailId(p.challan_id)} data-testid={`pending-open-${p.challan_item_id}`}>Open</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {form && <ChallanForm open onOpenChange={(v) => !v && setForm(null)} ctype={form.ctype} editing={form.editing} onSaved={load} />}
      {detailId && <ChallanDetail id={detailId} onClose={closeDetail} onChanged={load} onEdit={(c) => { closeDetail(); setForm({ editing: c }); }} onDeleted={() => { closeDetail(); load(); }} />}
    </div>
  );
}
