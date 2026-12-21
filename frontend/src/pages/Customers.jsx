import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, Download, Pencil, Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtINRShort, fmtINR, fmtDate } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, KV, Loading } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";

const EMPTY = { name: "", customer_type: "", industry: "", gstin: "", pan: "", address: "", city: "", state: "", pincode: "", country: "India",
  contact_person: "", contact_email: "", contact_phone: "", payment_terms: "", credit_limit: "", credit_hold: false, credit_hold_reason: "", max_overdue_days: 90, is_active: true };
const TYPES = ["IPP / Developer", "Utility", "Government", "Industrial", "EPC Contractor", "OEM", "Consultant", "Other"];

function CustomerForm({ open, onOpenChange, initial, onSaved }) {
  const { user } = useAuth();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF(initial ? { ...EMPTY, ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ""])) } : EMPTY); }, [open, initial]);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const canCreditCtrl = ["ACC", "MGT", "ITA"].includes(user?.department?.code) || user?.department?.commercial_access || user?.role?.level === "ADMIN";
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = { ...f, credit_limit: f.credit_limit === "" ? null : Number(f.credit_limit) };
    Object.keys(body).forEach((k) => { if (body[k] === "") body[k] = null; });
    body.name = f.name; body.country = f.country || "India";
    try {
      const r = initial ? await api.put(`/customers/${initial.id}`, body) : await api.post("/customers", body);
      const cid = initial ? initial.id : r.data.id;
      if (canCreditCtrl && cid) {
        await api.put(`/customers/${cid}/credit-hold`, {
          credit_hold: Boolean(f.credit_hold),
          credit_hold_reason: f.credit_hold_reason || "",
          credit_limit: f.credit_limit === "" ? null : Number(f.credit_limit),
          max_overdue_days: Number(f.max_overdue_days || 90),
        }).catch(() => {});
      }
      toast.success(initial ? "Customer updated" : `Customer ${r.data.customer_code} created`);
      onOpenChange(false); onSaved();
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="customer-form-dialog">
        <DialogHeader><DialogTitle>{initial ? `Edit ${initial.customer_code}` : "New customer"}</DialogTitle><DialogDescription>Customer master record. GSTIN is validated for format and uniqueness.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Customer name" required className="md:col-span-2"><Input data-testid="customer-name-input" value={f.name} onChange={set("name")} required /></Field>
          <Field label="Customer type">
            <Select value={f.customer_type || undefined} onValueChange={set("customer_type")}>
              <SelectTrigger data-testid="customer-type-select"><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>{TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Industry"><Input data-testid="customer-industry-input" value={f.industry} onChange={set("industry")} /></Field>
          <Field label="GSTIN" hint="15 characters, e.g. 09AABCA1234F1Z5"><Input data-testid="customer-gstin-input" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>
          <Field label="PAN"><Input data-testid="customer-pan-input" value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.toUpperCase() })} maxLength={10} /></Field>
          <Field label="Address" className="md:col-span-3"><Textarea rows={2} data-testid="customer-address-input" value={f.address} onChange={set("address")} /></Field>
          <Field label="City"><Input data-testid="customer-city-input" value={f.city} onChange={set("city")} /></Field>
          <Field label="State"><Input data-testid="customer-state-input" value={f.state} onChange={set("state")} /></Field>
          <Field label="PIN code"><Input data-testid="customer-pincode-input" value={f.pincode} onChange={set("pincode")} maxLength={6} /></Field>
          <Field label="Contact person"><Input data-testid="customer-contact-person-input" value={f.contact_person} onChange={set("contact_person")} /></Field>
          <Field label="Contact email"><Input type="email" data-testid="customer-contact-email-input" value={f.contact_email} onChange={set("contact_email")} /></Field>
          <Field label="Contact phone"><Input data-testid="customer-contact-phone-input" value={f.contact_phone} onChange={set("contact_phone")} /></Field>
          <Field label="Payment terms" className="md:col-span-2"><Input data-testid="customer-payment-terms-input" value={f.payment_terms} onChange={set("payment_terms")} /></Field>
          {user.department.commercial_access && <Field label="Credit limit (₹)"><Input type="number" min="0" data-testid="customer-credit-limit-input" value={f.credit_limit} onChange={set("credit_limit")} /></Field>}
          {canCreditCtrl && (
            <div className="md:col-span-3 border rounded-md p-3 bg-muted/20 grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
              <div className="flex items-center gap-2">
                <Switch checked={Boolean(f.credit_hold)} onCheckedChange={(v) => setF({ ...f, credit_hold: v })} data-testid="customer-credit-hold-switch" />
                <span className="text-xs font-medium">Credit Hold (Block Dispatch)</span>
              </div>
              <Field label="Max Overdue Days"><Input type="number" min="1" value={f.max_overdue_days ?? 90} onChange={set("max_overdue_days")} data-testid="customer-max-overdue-input" /></Field>
              <Field label="Credit Hold Reason"><Input value={f.credit_hold_reason || ""} onChange={set("credit_hold_reason")} placeholder="Reason if on hold" data-testid="customer-credit-reason-input" /></Field>
            </div>
          )}
          <div className="md:col-span-3 flex items-center gap-2"><Switch checked={f.is_active} onCheckedChange={(v) => setF({ ...f, is_active: v })} data-testid="customer-active-switch" /><span className="text-sm">Active customer</span></div>
          <DialogFooter className="md:col-span-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="customer-save-button">{busy ? "Saving…" : "Save customer"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Customers() {
  const { can, user } = useAuth();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [form, setForm] = useState({ open: false, initial: null });
  const [detail, setDetail] = useState(null);
  const com = user.department.commercial_access;

  const [creditStatus, setCreditStatus] = useState(null);
  const load = useCallback(async () => {
    const r = await api.get("/customers", { params: { q: q || undefined, status: status === "all" ? undefined : status } });
    setRows(r.data);
  }, [q, status]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const openDetail = async (c) => {
    setDetail({ loading: true });
    setCreditStatus(null);
    const [cr, cs] = await Promise.all([
      api.get(`/customers/${c.id}`),
      api.get(`/controls/customers/${c.id}/credit-status`).catch(() => ({ data: null })),
    ]);
    setDetail(cr.data);
    setCreditStatus(cs.data || null);
  };

  return (
    <div data-testid="customers-page">
      <PageHeader eyebrow="Sales" title="Customers" subtitle="Customer master with GST details, contacts and linked orders.">
        {can("customers.export") && <Button variant="outline" onClick={() => downloadFile("/customers/export", {}, "customers.xlsx")} data-testid="customers-export-button"><Download className="h-4 w-4 mr-1.5" />Excel</Button>}
        {can("customers.create") && <Button onClick={() => setForm({ open: true, initial: null })} data-testid="customers-new-button"><Plus className="h-4 w-4 mr-1.5" />New customer</Button>}
      </PageHeader>
      <div className="bg-card border rounded-lg">
        <div className="flex flex-col sm:flex-row gap-2 p-3 border-b" data-testid="table-toolbar">
          <div className="relative flex-1 max-w-md"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search name, code, GSTIN, city, contact…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="customers-search-input" /></div>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-40" data-testid="customers-status-filter"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
          </Select>
        </div>
        {!rows ? <Loading /> : rows.length === 0 ? <div className="p-6"><EmptyState icon={Building2} title="No customers found" text="Adjust the search or add a new customer." /></div> : (
          <div className="overflow-x-auto">
            <Table data-testid="customers-table">
              <TableHeader><TableRow className="bg-slate-50">
                <TableHead>Code</TableHead><TableHead>Customer</TableHead><TableHead>Type</TableHead><TableHead>Location</TableHead><TableHead>GSTIN</TableHead><TableHead>Contact</TableHead>
                <TableHead className="text-right">Orders</TableHead>{com && <TableHead className="text-right">Order value</TableHead>}<TableHead /></TableRow></TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id} className="cursor-pointer" onClick={() => openDetail(c)} data-testid={`customer-row-${c.id}`}>
                    <TableCell className="font-mono text-xs whitespace-nowrap">{c.customer_code}</TableCell>
                    <TableCell><div className="font-medium flex items-center gap-1.5">{c.name}{c.credit_hold && <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 whitespace-nowrap">Credit Hold</span>}</div>{!c.is_active && <span className="text-[11px] text-red-700">Inactive</span>}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{c.customer_type}</TableCell>
                    <TableCell className="text-sm whitespace-nowrap">{[c.city, c.state].filter(Boolean).join(", ")}</TableCell>
                    <TableCell className="font-mono text-xs">{c.gstin}</TableCell>
                    <TableCell className="text-sm"><div>{c.contact_person}</div><div className="text-xs text-muted-foreground">{c.contact_phone}</div></TableCell>
                    <TableCell className="text-right tabular">{c.order_count}</TableCell>
                    {com && <TableCell className="text-right tabular">{fmtINRShort(c.order_value)}</TableCell>}
                    <TableCell onClick={(e) => e.stopPropagation()} className="whitespace-nowrap">
                      {can("customers.edit") && <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setForm({ open: true, initial: c })} data-testid={`customer-edit-button-${c.id}`}><Pencil className="h-4 w-4" /></Button>}
                      <DeleteBinButton entityType="customer" entityId={c.id} label={`${c.customer_code} — ${c.name}`} onDeleted={load} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      <CustomerForm open={form.open} initial={form.initial} onOpenChange={(o) => setForm({ ...form, open: o })} onSaved={load} />
      <Sheet open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto" data-testid="customer-detail-sheet">
          {!detail || detail.loading ? <Loading /> : (<>
            <SheetHeader className="text-left"><div className="font-mono text-xs text-muted-foreground">{detail.customer_code}</div><SheetTitle>{detail.name}</SheetTitle><SheetDescription>{detail.customer_type} · {detail.industry}</SheetDescription></SheetHeader>
            <div className="grid grid-cols-2 gap-4 mt-5">
              <KV label="GSTIN" value={detail.gstin} mono /><KV label="PAN" value={detail.pan} mono />
              <div className="col-span-2"><KV label="Address" value={[detail.address, detail.city, detail.state, detail.pincode].filter(Boolean).join(", ")} /></div>
              <KV label="Contact" value={detail.contact_person} /><KV label="Phone" value={detail.contact_phone} />
              <KV label="Email" value={detail.contact_email} />{com && <KV label="Credit limit" value={fmtINR(detail.credit_limit)} />}
              <div className="col-span-2"><KV label="Payment terms" value={detail.payment_terms} /></div>
            </div>
            {creditStatus && (
              <div className={`mt-4 rounded-md border p-3 text-xs ${creditStatus.blocked ? "bg-red-50 border-red-200 text-red-900" : "bg-emerald-50 border-emerald-200 text-emerald-900"}`} data-testid="customer-credit-status-box">
                <div className="font-semibold">Credit Control Status: {creditStatus.blocked ? "DISPATCH BLOCKED" : "CLEAR"}</div>
                <div className="mt-1 tabular-nums">AR Balance: {fmtINR(creditStatus.ar_balance || 0)} · Max Overdue: {creditStatus.max_overdue_days_actual || 0}d / {creditStatus.max_overdue_days_limit || 90}d limit</div>
                {creditStatus.reasons?.length > 0 && <div className="mt-1 font-medium">{creditStatus.reasons.join(" | ")}</div>}
              </div>
            )}
            <div className="mt-6 font-semibold text-sm mb-2">Orders ({detail.orders.length})</div>
            <div className="border rounded-lg divide-y">
              {detail.orders.length === 0 && <div className="p-4 text-sm text-muted-foreground">No orders visible to you.</div>}
              {detail.orders.map((o) => (
                <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50" data-testid={`customer-order-link-${o.id}`}>
                  <div className="flex-1 min-w-0"><div className="font-mono text-xs">{o.order_no}</div><div className="text-sm truncate">{o.project_name}</div><div className="text-xs text-muted-foreground">{fmtDate(o.order_date)}</div></div>
                  {com && <span className="text-sm tabular">{fmtINRShort(o.order_value)}</span>}<StatusBadge status={o.status} />
                </Link>
              ))}
            </div>
          </>)}
        </SheetContent>
      </Sheet>
    </div>
  );
}
