import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Search,
  Package,
  Factory,
  Truck,
  ArrowRight,
  Hash,
  History,
  ShieldPlus,
  Download,
  Plus,
  Link2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { PageHeader, Loading, EmptyState, KV, Field, StatusBadge } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

export default function Trace() {
  const [searchParams] = useSearchParams();
  const [itemCode, setItemCode] = useState("");
  const [serial, setSerial] = useState(() => searchParams.get("serial") || "");
  const [soNo, setSoNo] = useState("");
  const [customer, setCustomer] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  // Quick modals for Material Serial Registration & FG Allocation
  const [regOpen, setRegOpen] = useState(false);
  const [regForm, setRegForm] = useState({
    tracking_type: "SERIAL",
    material_code: "",
    material_description: "",
    manufacturer: "",
    model_number: "",
    supplier_invoice_grn_ref: "",
    material_serial_number: "",
    batch_number: "",
    total_qty: "1",
  });
  const [regBusy, setRegBusy] = useState(false);

  const [allocOpen, setAllocOpen] = useState(false);
  const [fgSerials, setFgSerials] = useState([]);
  const [matSerials, setMatSerials] = useState([]);
  const [allocForm, setAllocForm] = useState({ product_serial_id: "", material_serial_id: "", qty_consumed: "1", remarks: "" });
  const [allocBusy, setAllocBusy] = useState(false);

  const runSearch = async (overrideSerial = null) => {
    const qVal = overrideSerial !== null ? overrideSerial : serial.trim();
    if (!qVal && !soNo.trim() && !customer.trim() && !invoiceNo.trim()) {
      toast.error("Enter a Product Serial, Material Serial/Batch, SO#, Customer, or Invoice#");
      return;
    }
    setBusy(true);
    setSelected(null);
    setResults([]);
    try {
      const r = await api.get("/trace/search", {
        params: {
          q: qVal || undefined,
          so_no: soNo.trim() || undefined,
          customer: customer.trim() || undefined,
          invoice_no: invoiceNo.trim() || undefined,
        },
      });
      const v2Hits = [
        ...(r.data?.product_serial_results || []),
        ...(r.data?.material_serial_results || []),
      ];
      if (v2Hits.length > 0) {
        setResults(v2Hits);
        setSelected(v2Hits[0]);
        setBusy(false);
        return;
      }

      // Legacy fallback: inventory item_code + serial lookup
      if (qVal) {
        let items = [];
        if (itemCode.trim()) {
          const inv = await api.get("/inventory/items", { params: { q: itemCode } });
          items = (inv.data || []).filter((x) => (x.item_code || "").toLowerCase() === itemCode.trim().toLowerCase());
        }
        if (items.length === 1) {
          const lr = await api.get("/trace/by-serial-text", { params: { item_id: items[0].id, serial_no: qVal } });
          setResults([lr.data]);
          setSelected(lr.data);
          setBusy(false);
          return;
        }
        const rs = await api.get("/inventory/serials", { params: { q: qVal, limit: 10 } });
        const hits = (rs.data || []).filter((s) => (s.serial_no || "").toLowerCase() === qVal.toLowerCase());
        if (hits.length === 1) {
          const lr = await api.get(`/trace/serial/${hits[0].id}`);
          setResults([lr.data]);
          setSelected(lr.data);
          setBusy(false);
          return;
        }
      }
      toast.error("No serial or traceability records match your query");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const initial = searchParams.get("serial");
    if (initial) runSearch(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitRegisterMaterial = async (e) => {
    e.preventDefault();
    setRegBusy(true);
    try {
      await api.post("/serials/material", regForm);
      toast.success("Material serial / batch registered");
      setRegOpen(false);
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setRegBusy(false);
    }
  };

  const openAlloc = async () => {
    setAllocOpen(true);
    try {
      const [ps, ms] = await Promise.all([api.get("/serials/product"), api.get("/serials/material")]);
      setFgSerials(ps.data || []);
      setMatSerials((ms.data || []).filter((m) => Number(m.available_qty || 0) > 0));
    } catch {
      // ignore
    }
  };

  const submitAlloc = async (e) => {
    e.preventDefault();
    setAllocBusy(true);
    try {
      await api.post("/serials/allocate", {
        product_serial_id: Number(allocForm.product_serial_id),
        material_serial_id: Number(allocForm.material_serial_id),
        qty_consumed: Number(allocForm.qty_consumed || 1),
        remarks: allocForm.remarks,
      });
      toast.success("Material serial linked to Finished Product");
      setAllocOpen(false);
      if (serial || soNo || customer || invoiceNo) runSearch();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setAllocBusy(false);
    }
  };

  return (
    <div data-testid="trace-page">
      <PageHeader
        eyebrow="Ability ERP V2.0 · Bidirectional Traceability"
        title="Serial & Material Traceability"
        subtitle="Search by Finished Product Serial, Material Serial / Batch, Sales Order #, Customer, or Invoice # to inspect complete forward and backward genealogy."
      >
        <Button variant="outline" onClick={() => setRegOpen(true)} data-testid="trace-reg-mat-btn">
          <Plus className="h-4 w-4 mr-1.5" />Register Material Serial
        </Button>
        <Button variant="outline" onClick={openAlloc} data-testid="trace-alloc-btn">
          <Link2 className="h-4 w-4 mr-1.5" />Link Material to FG Serial
        </Button>
      </PageHeader>

      <div className="bg-card border rounded-lg p-4 mb-4" data-testid="trace-lookup-card">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 items-end">
          <div className="lg:col-span-2">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Product / Material Serial or Batch</label>
            <Input value={serial} onChange={(e) => setSerial(e.target.value)} placeholder="e.g. FG-2026-0001 or PLC-SN-901" data-testid="trace-serial" onKeyDown={(e) => e.key === "Enter" && runSearch()} />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Sales Order #</label>
            <Input value={soNo} onChange={(e) => setSoNo(e.target.value)} placeholder="e.g. SO-2627-001" data-testid="trace-so-no" onKeyDown={(e) => e.key === "Enter" && runSearch()} />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Customer</label>
            <Input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Customer name" data-testid="trace-customer" onKeyDown={(e) => e.key === "Enter" && runSearch()} />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Invoice # / Item Code</label>
            <Input value={invoiceNo || itemCode} onChange={(e) => { setInvoiceNo(e.target.value); setItemCode(e.target.value); }} placeholder="INV-# or item code" data-testid="trace-item-code" onKeyDown={(e) => e.key === "Enter" && runSearch()} />
          </div>
          <Button onClick={() => runSearch()} disabled={busy} data-testid="trace-lookup-btn" className="w-full">
            <Search className="h-4 w-4 mr-1.5" />{busy ? "Searching…" : "Trace"}
          </Button>
        </div>
      </div>

      {results.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2 items-center">
          <span className="text-xs font-semibold text-muted-foreground">Matches ({results.length}):</span>
          {results.map((r, idx) => (
            <Button
              key={idx}
              size="sm"
              variant={selected === r ? "default" : "outline"}
              className="h-7 text-xs font-mono"
              onClick={() => setSelected(r)}
            >
              {r.type === "MATERIAL_SERIAL" ? "MAT" : "FG"}: {r.serial?.serial_no || `#${idx + 1}`}
            </Button>
          ))}
        </div>
      )}

      {busy && <Loading />}
      {!busy && !selected && (
        <EmptyState
          icon={Hash}
          title="Bidirectional Serial & Component Traceability"
          text="Enter a Finished Product Serial, Component Serial/Batch, SO Number, Customer, or Invoice Number to trace full forward & reverse lineage."
        />
      )}

      {!busy && selected && <TraceTree data={selected} />}

      {/* Register Material Serial Dialog */}
      <Dialog open={regOpen} onOpenChange={setRegOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Register Component Material Serial / Batch</DialogTitle></DialogHeader>
          <form onSubmit={submitRegisterMaterial} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tracking Type">
                <Select value={regForm.tracking_type} onValueChange={(v) => setRegForm((p) => ({ ...p, tracking_type: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="SERIAL">Unique Serial (1 qty)</SelectItem>
                    <SelectItem value="BATCH">Batch Tracked (Qty)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label={regForm.tracking_type === "SERIAL" ? "Material Serial #" : "Batch #"}>
                <Input
                  value={regForm.tracking_type === "SERIAL" ? regForm.material_serial_number : regForm.batch_number}
                  onChange={(e) =>
                    setRegForm((p) =>
                      p.tracking_type === "SERIAL"
                        ? { ...p, material_serial_number: e.target.value }
                        : { ...p, batch_number: e.target.value }
                    )
                  }
                  required
                />
              </Field>
              <Field label="Material Code"><Input value={regForm.material_code} onChange={(e) => setRegForm((p) => ({ ...p, material_code: e.target.value }))} /></Field>
              <Field label="Material Description" required><Input value={regForm.material_description} onChange={(e) => setRegForm((p) => ({ ...p, material_description: e.target.value }))} required /></Field>
              <Field label="Manufacturer / Brand"><Input value={regForm.manufacturer} onChange={(e) => setRegForm((p) => ({ ...p, manufacturer: e.target.value }))} /></Field>
              <Field label="Supplier Inv / GRN Ref"><Input value={regForm.supplier_invoice_grn_ref} onChange={(e) => setRegForm((p) => ({ ...p, supplier_invoice_grn_ref: e.target.value }))} /></Field>
              {regForm.tracking_type === "BATCH" && (
                <Field label="Batch Qty" required><Input type="number" min="1" value={regForm.total_qty} onChange={(e) => setRegForm((p) => ({ ...p, total_qty: e.target.value }))} required /></Field>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRegOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={regBusy}>{regBusy ? "Saving…" : "Register"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Link Material to FG Serial Dialog */}
      <Dialog open={allocOpen} onOpenChange={setAllocOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Allocate Material Serial to Finished Product</DialogTitle></DialogHeader>
          <form onSubmit={submitAlloc} className="space-y-3">
            <Field label="Finished Product Serial" required>
              <Select value={allocForm.product_serial_id} onValueChange={(v) => setAllocForm((p) => ({ ...p, product_serial_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Pick FG Product Serial" /></SelectTrigger>
                <SelectContent>{fgSerials.map((f) => <SelectItem key={f.id} value={String(f.id)}>{f.serial_no} · {f.product_name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Material Serial / Batch" required>
              <Select value={allocForm.material_serial_id} onValueChange={(v) => setAllocForm((p) => ({ ...p, material_serial_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Pick Available Component" /></SelectTrigger>
                <SelectContent>
                  {matSerials.map((m) => (
                    <SelectItem key={m.id} value={String(m.id)}>
                      {m.material_serial_number || m.batch_number} · {m.material_description} (Avail: {m.available_qty})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Qty Consumed" required><Input type="number" min="0.01" step="any" value={allocForm.qty_consumed} onChange={(e) => setAllocForm((p) => ({ ...p, qty_consumed: e.target.value }))} required /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAllocOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={allocBusy}>{allocBusy ? "Allocating…" : "Allocate"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TraceTree({ data }) {
  const s = data.serial || {};
  const up = data.upstream || {};
  const alloc = data.allocation;
  const panel = data.finished_in_panel;
  const components = data.component_serials || [];
  const finishedProducts = data.finished_products || [];
  const dispatch = data.dispatch;
  const invoice = data.invoice;
  const wc = data.warranty_certificate;
  const wo = data.work_order;
  const fgr = data.finished_goods_receipt;
  const events = data.events || [];

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="trace-tree">
      <section className="bg-card border rounded-lg p-4">
        <div className="flex items-center gap-2 mb-2">
          <Hash className="h-4 w-4 text-primary" />
          <h3 className="font-semibold">{data.type === "MATERIAL_SERIAL" ? "Component Material Serial / Batch" : "Finished Product Serial"}</h3>
          <div className="ml-auto"><StatusBadge status={s.status} /></div>
        </div>
        <KV label="Serial / Batch #" value={<span className="font-mono font-semibold">{s.serial_no || "—"}</span>} />
        <KV label="Item" value={`${s.item_code || "—"} · ${s.item_name || ""}`} />
        {s.order_no && <KV label="Sales Order" value={s.order_no} mono />}
        {s.customer_name && <KV label="Customer" value={s.customer_name} />}
      </section>

      <section className="bg-card border rounded-lg p-4" data-testid="trace-upstream">
        <div className="flex items-center gap-2 mb-2">
          <Package className="h-4 w-4 text-primary" />
          <h3 className="font-semibold">{wo ? "Manufacturing & QC" : "Purchase & Receipt"}</h3>
        </div>
        {wo ? (
          <>
            <KV label="Work Order" value={wo.work_order_no} mono />
            <KV label="Batch / FGR" value={[data.batch?.batch_no, fgr?.fgr_no].filter(Boolean).join(" · ") || "—"} mono />
            <KV label="QC Approval" value={fgr?.inspection_no || "Pending"} mono />
            <KV label="Work Order Status" value={<StatusBadge status={wo.status} />} />
          </>
        ) : up.purchase_order_id || up.grn_no || up.vendor_name ? (
          <>
            <KV label="Supplier" value={up.vendor_name || up.supplier_name || "—"} />
            <KV label="PO #" value={up.po_no || "—"} mono />
            <KV label="GRN / Invoice Ref" value={up.grn_no || up.grn_reference || "—"} mono />
            <KV label="Received on" value={fmtDate(up.received_date)} />
          </>
        ) : (
          <div className="text-xs text-muted-foreground">No upstream PO/Work Order metadata.</div>
        )}
      </section>

      <section className="bg-card border rounded-lg p-4" data-testid="trace-dispatch">
        <div className="flex items-center gap-2 mb-2">
          <Truck className="h-4 w-4 text-primary" />
          <h3 className="font-semibold">Dispatch &amp; Invoicing</h3>
        </div>
        {dispatch || invoice ? (
          <>
            <KV label="Dispatch Note" value={dispatch?.dn_no || "—"} mono />
            <KV label="Invoice #" value={invoice?.invoice_no || "—"} mono />
            <KV label="Customer" value={data.order?.customer_name || dispatch?.customer_name || s.customer_name || "—"} />
            <KV label="Dispatched on" value={fmtDate(dispatch?.dispatch_date || dispatch?.issued_date)} />
          </>
        ) : (
          <div className="text-xs text-muted-foreground">Not yet dispatched.</div>
        )}
      </section>

      <section className="bg-card border rounded-lg p-4" data-testid="trace-warranty">
        <div className="flex items-center gap-2 mb-2">
          <ShieldPlus className="h-4 w-4 text-primary" />
          <h3 className="font-semibold">Warranty Certificate</h3>
        </div>
        {wc ? (
          <div className="space-y-1.5">
            <KV label="Certificate #" value={wc.certificate_no} mono />
            <KV label="Validity" value={`${fmtDate(wc.warranty_start_date)} → ${fmtDate(wc.warranty_expiry_date)} (${wc.start_policy})`} />
            <Button size="sm" variant="outline" className="mt-1 h-7 text-xs" onClick={() => downloadFile(`/warranty-certificates/${wc.id}/pdf`, {}, `${wc.certificate_no}.pdf`)}>
              <Download className="h-3.5 w-3.5 mr-1" />Download Warranty PDF
            </Button>
          </div>
        ) : alloc ? (
          <>
            <KV label="Production Job" value={alloc.job_no || "—"} />
            <KV label="Finished Product" value={alloc.finished_serial_text || `Panel #${alloc.panel_no}`} />
            <KV label="Status" value={alloc.panel_status} />
          </>
        ) : (
          <div className="text-xs text-muted-foreground">No Warranty Certificate issued yet.</div>
        )}
      </section>

      {(panel || components.length > 0) && (
        <section className="bg-card border rounded-lg p-4 lg:col-span-2" data-testid="trace-components">
          <div className="flex items-center gap-2 mb-2">
            <ArrowRight className="h-4 w-4 text-primary" />
            <h3 className="font-semibold">Allocated Raw Materials / Sub-Components Inside This Product</h3>
            <Badge className="ml-auto">{components.length} parts</Badge>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {components.map((c) => (
              <div key={c.id} className="border rounded-md px-3 py-2 bg-muted/20" data-testid={`trace-component-${c.id}`}>
                <div className="text-[11px] font-mono text-muted-foreground">{c.item_code || "COMPONENT"}</div>
                <div className="font-medium text-sm">{c.item_name}</div>
                <div className="text-xs text-muted-foreground">{[c.manufacturer, c.model_number, c.supplier_invoice_grn_ref].filter(Boolean).join(" · ")}</div>
                <div className="flex items-center justify-between mt-1">
                  <span className="font-mono text-[12px] font-semibold text-primary">{c.serial_no}</span>
                  {c.qty_consumed && <Badge variant="outline" className="text-[10px]">Qty: {c.qty_consumed}</Badge>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {finishedProducts.length > 0 && (
        <section className="bg-card border rounded-lg p-4 lg:col-span-2" data-testid="trace-used-in-fg">
          <div className="flex items-center gap-2 mb-2">
            <Factory className="h-4 w-4 text-primary" />
            <h3 className="font-semibold">Finished Products Using This Material Serial / Batch ({finishedProducts.length})</h3>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {finishedProducts.map((fp, idx) => (
              <div key={idx} className="border rounded-md px-3 py-2 bg-muted/20 text-xs">
                <div className="font-mono font-semibold text-primary">{fp.allocation?.finished_product_serial_number}</div>
                <div className="font-medium mt-0.5">{fp.product_serial?.product_name || "Finished Equipment"}</div>
                <div className="text-muted-foreground">
                  {fp.so_no ? `SO: ${fp.so_no}` : ""} {fp.customer_name ? `· ${fp.customer_name}` : ""}
                </div>
                {fp.dispatch_reference && <div className="text-muted-foreground">DN: {fp.dispatch_reference}</div>}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="bg-card border rounded-lg p-4 lg:col-span-2" data-testid="trace-events">
        <div className="flex items-center gap-2 mb-2">
          <History className="h-4 w-4 text-primary" />
          <h3 className="font-semibold">Genealogy &amp; Audit Timeline</h3>
        </div>
        {events.length === 0 ? (
          <div className="text-xs text-muted-foreground">No events recorded.</div>
        ) : (
          <ol className="relative pl-4 space-y-2 border-l border-border">
            {events.map((e, idx) => (
              <li key={e.id || idx} className="pl-3 relative">
                <span className="absolute -left-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-primary" />
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-xs uppercase tracking-wide text-primary">{e.event || e.event_type}</span>
                  <span className="text-[11px] text-muted-foreground">{fmtDate(e.timestamp || e.created_at)}</span>
                </div>
                {e.notes && <div className="text-xs text-muted-foreground">{e.notes}</div>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
