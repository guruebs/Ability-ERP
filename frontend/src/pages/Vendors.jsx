import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, Pencil, RefreshCw, Factory, Star, UserCheck, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, Loading } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

const EMPTY = { name: "", category: "", gstin: "", pan: "", address: "", city: "", state: "", pincode: "",
  contact_person: "", contact_email: "", contact_phone: "", payment_terms: "", rating: "", is_active: true, notes: "" };
const CATS = ["Electrical", "Mechanical", "Instrumentation", "Automation", "Civil", "Logistics", "Services", "Software/IT", "Other"];

function VendorForm({ open, onOpenChange, initial, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF(initial ? { ...EMPTY, ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? (k === "is_active" ? true : "")])) } : EMPTY);
  }, [open, initial]);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const save = async (e) => {
    e.preventDefault();
    if (!f.name.trim()) { toast.error("Name is required"); return; }
    setBusy(true);
    const body = { ...f, rating: f.rating === "" ? null : Number(f.rating) };
    Object.keys(body).forEach((k) => { if (body[k] === "") body[k] = null; });
    body.name = f.name; body.is_active = !!f.is_active;
    try {
      const r = initial ? await api.put(`/vendors/${initial.id}`, body) : await api.post("/vendors", body);
      toast.success(initial ? "Vendor updated" : `Vendor ${r.data.vendor_code} created`);
      onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="vendor-form-dialog">
        <DialogHeader><DialogTitle>{initial ? `Edit ${initial.vendor_code}` : "New vendor"}</DialogTitle>
          <DialogDescription>Master record — used in RFQs and Purchase Orders.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Name" required className="md:col-span-2"><Input value={f.name} onChange={set("name")} data-testid="vendor-name" required /></Field>
          <Field label="Category">
            <Select value={f.category || undefined} onValueChange={set("category")}>
              <SelectTrigger data-testid="vendor-category"><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>{CATS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="GSTIN"><Input value={f.gstin} maxLength={15} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} data-testid="vendor-gstin" /></Field>
          <Field label="PAN"><Input value={f.pan} maxLength={10} onChange={(e) => set("pan")(e.target.value.toUpperCase())} data-testid="vendor-pan" /></Field>
          <Field label="Rating (1-5)"><Input type="number" min="1" max="5" step="0.1" value={f.rating} onChange={set("rating")} data-testid="vendor-rating" /></Field>
          <Field label="Contact person"><Input value={f.contact_person} onChange={set("contact_person")} data-testid="vendor-contact" /></Field>
          <Field label="Contact email"><Input type="email" value={f.contact_email} onChange={set("contact_email")} data-testid="vendor-email" /></Field>
          <Field label="Contact phone"><Input value={f.contact_phone} onChange={set("contact_phone")} data-testid="vendor-phone" /></Field>
          <Field label="City"><Input value={f.city} onChange={set("city")} data-testid="vendor-city" /></Field>
          <Field label="State"><Input value={f.state} onChange={set("state")} data-testid="vendor-state" /></Field>
          <Field label="Pincode"><Input value={f.pincode} onChange={set("pincode")} data-testid="vendor-pincode" /></Field>
          <Field label="Address" className="md:col-span-3"><Textarea rows={2} value={f.address} onChange={set("address")} data-testid="vendor-address" /></Field>
          <Field label="Payment terms" className="md:col-span-2"><Input value={f.payment_terms} onChange={set("payment_terms")} data-testid="vendor-payment" /></Field>
          <Field label="Active"><div className="flex items-center gap-2 py-2"><Switch checked={!!f.is_active} onCheckedChange={set("is_active")} data-testid="vendor-active" /><span className="text-sm">{f.is_active ? "Active" : "Inactive"}</span></div></Field>
          <Field label="Notes" className="md:col-span-3"><Textarea rows={2} value={f.notes} onChange={set("notes")} data-testid="vendor-notes" /></Field>
          <DialogFooter className="md:col-span-3"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="vendor-save">{busy ? "Saving…" : "Save vendor"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Vendors() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [scorecards, setScorecards] = useState({});
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const load = useCallback(async () => {
    try {
      const r = await api.get("/vendors", { params: { q: q || undefined, category: cat !== "all" ? cat : undefined } });
      setRows(r.data);
      const sr = await api.get("/vendors/scorecard");
      const byId = {};
      for (const s of (sr.data.items || [])) byId[s.vendor_id] = s;
      setScorecards(byId);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, cat]);
  useEffect(() => { load(); }, [load]);
  return (
    <div>
      <PageHeader eyebrow="Purchase" title="Vendors" subtitle="Supplier master. Used in RFQs and Purchase Orders.">
        <Button variant="outline" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/vendor-register`); toast.success("Registration link copied"); }} data-testid="vendors-copy-reg-link">
          <Copy className="h-4 w-4 mr-1.5" />Registration Link
        </Button>
        {can("vendor_onboarding.view") && (
          <Button variant="outline" asChild data-testid="vendors-onboarding-btn">
            <Link to="/purchase/vendor-onboarding"><UserCheck className="h-4 w-4 mr-1.5" />Onboarding Queue</Link>
          </Button>
        )}
        <Button variant="outline" onClick={load} data-testid="vendors-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
        {can("vendors.create") && <Button onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="vendor-new"><Plus className="h-4 w-4 mr-1.5" />New vendor</Button>}
      </PageHeader>
      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search name, code, contact, GSTIN…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="vendors-search" /></div>
        <Select value={cat} onValueChange={setCat}>
          <SelectTrigger className="md:w-56" data-testid="vendors-cat-filter"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All categories</SelectItem>{CATS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {rows === null ? <Loading /> : rows.length === 0 ? <EmptyState icon={Factory} title="No vendors yet" text="Add your first vendor to raise RFQs." /> : (
        <div className="border rounded-lg bg-white" data-testid="vendors-table">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead>
              <TableHead>Contact</TableHead><TableHead>Email / Phone</TableHead><TableHead>City</TableHead>
              <TableHead>Rating</TableHead><TableHead>Active</TableHead><TableHead></TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((v) => (
                <TableRow key={v.id} data-testid={`vendor-row-${v.id}`}>
                  <TableCell className="font-mono text-[12px]">{v.vendor_code}</TableCell>
                  <TableCell className="font-medium">{v.name}</TableCell>
                  <TableCell className="text-xs">{v.category || "—"}</TableCell>
                  <TableCell>{v.contact_person || "—"}</TableCell>
                  <TableCell className="text-xs">{v.contact_email || ""}<div className="text-[11px] text-muted-foreground">{v.contact_phone || ""}</div></TableCell>
                  <TableCell>{v.city || "—"}</TableCell>
                  <TableCell>{(() => {
                    const s = scorecards[v.id];
                    if (!s) return v.rating ? <span className="inline-flex items-center gap-1"><Star className="h-3 w-3 fill-amber-400 text-amber-500" />{v.rating}</span> : "—";
                    const badgeCls = { preferred: "bg-emerald-100 text-emerald-800 border-emerald-200", trusted: "bg-sky-100 text-sky-800 border-sky-200", watch: "bg-amber-100 text-amber-800 border-amber-200", risk: "bg-rose-100 text-rose-800 border-rose-200", new: "bg-slate-100 text-slate-600 border-slate-200" }[s.badge];
                    return (
                      <div className="flex flex-col gap-0.5" data-testid={`vendor-scorecard-${v.id}`}>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`h-3 w-3 ${i <= s.stars ? "fill-amber-400 text-amber-500" : "fill-slate-200 text-slate-300"}`} />)}
                          <span className="text-[10px] tabular-nums text-slate-500 ml-1">{s.composite_score}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className={`inline-block text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border w-fit whitespace-nowrap ${badgeCls}`} title={`${s.po_count} POs · ${s.quotes_submitted}/${s.rfq_invited} quotes · ${s.quotes_awarded} wins`}>{s.verdict}</span>
                          <span className="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                            OTD {s.otd_pct ?? 100}% · Short {s.shortage_rate_pct ?? 0}% · Rej {s.rejection_rate_pct ?? 0}%
                          </span>
                        </div>
                      </div>
                    );
                  })()}</TableCell>
                  <TableCell><span className={`text-xs px-2 py-0.5 rounded ${v.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{v.is_active ? "Active" : "Inactive"}</span></TableCell>
                  <TableCell className="whitespace-nowrap">
                    {can("vendors.edit") && <Button variant="ghost" size="sm" onClick={() => { setEditing(v); setFormOpen(true); }} data-testid={`vendor-edit-${v.id}`}><Pencil className="h-4 w-4" /></Button>}
                    <DeleteBinButton entityType="vendor" entityId={v.id} label={`${v.vendor_code} — ${v.name}`} onDeleted={load} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <VendorForm open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={load} />
    </div>
  );
}
