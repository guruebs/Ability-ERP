import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShieldPlus, Plus, Search, RefreshCw, Download, RotateCcw, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading } from "@/components/erp/common";

const START_BASES = ["DISPATCH", "INVOICE", "COMMISSIONING", "DELIVERY", "CUSTOM"];

export default function WarrantyCertificates() {
  const { can } = useAuth();
  const [certs, setCerts] = useState(null);
  const [policies, setPolicies] = useState([]);
  const [orders, setOrders] = useState([]);
  const [productSerials, setProductSerials] = useState([]);
  const [q, setQ] = useState("");
  const [showSuperseded, setShowSuperseded] = useState(false);

  // Generate dialog
  const [genOpen, setGenOpen] = useState(false);
  const [genForm, setGenForm] = useState({
    order_id: "",
    product_serial_id: "none",
    product_name: "",
    product_model: "",
    start_policy: "DISPATCH",
    warranty_period_months: "12",
    warranty_start_date: "",
    terms_conditions: "",
  });
  const [genBusy, setGenBusy] = useState(false);

  // Revise dialog
  const [revCert, setRevCert] = useState(null);
  const [revForm, setRevForm] = useState({ start_policy: "DISPATCH", warranty_period_months: "12", warranty_start_date: "", revision_reason: "", terms_conditions: "" });
  const [revBusy, setRevBusy] = useState(false);

  // New Policy dialog
  const [polOpen, setPolOpen] = useState(false);
  const [polForm, setPolForm] = useState({ policy_name: "", start_basis: "DISPATCH", duration_months: "12", terms_text: "", is_default: false });
  const [polBusy, setPolBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [cRes, pRes] = await Promise.all([
        api.get("/warranty-certificates", { params: { q: q || undefined, include_superseded: showSuperseded ? "true" : undefined } }),
        api.get("/warranty-policies").catch(() => ({ data: [] })),
      ]);
      setCerts(cRes.data || []);
      setPolicies(pRes.data || []);
    } catch (e) {
      toast.error(errText(e));
      setCerts([]);
    }
  }, [q, showSuperseded]);

  useEffect(() => {
    load();
  }, [load]);

  const openGenModal = async () => {
    setGenOpen(true);
    try {
      const [oRes, psRes] = await Promise.all([
        api.get("/orders", { params: { page_size: 200 } }),
        api.get("/serials/product"),
      ]);
      setOrders(oRes.data?.items || []);
      setProductSerials(psRes.data || []);
    } catch {
      // ignore
    }
    const defPol = policies.find((p) => p.is_default) || policies[0];
    setGenForm({
      order_id: "",
      product_serial_id: "none",
      product_name: "",
      product_model: "",
      start_policy: defPol?.start_basis || "DISPATCH",
      warranty_period_months: String(defPol?.duration_months || 12),
      warranty_start_date: "",
      terms_conditions: defPol?.terms_text || "",
    });
  };

  const submitGenerate = async (e) => {
    e.preventDefault();
    if (!genForm.order_id && genForm.product_serial_id === "none" && !genForm.product_name.trim()) {
      toast.error("Select a Sales Order or Product Serial");
      return;
    }
    setGenBusy(true);
    try {
      const r = await api.post("/warranty-certificates", {
        order_id: genForm.order_id ? Number(genForm.order_id) : undefined,
        product_serial_id: genForm.product_serial_id !== "none" ? Number(genForm.product_serial_id) : undefined,
        product_name: genForm.product_name.trim() || undefined,
        product_model: genForm.product_model.trim() || undefined,
        start_policy: genForm.start_policy,
        warranty_period_months: Number(genForm.warranty_period_months || 12),
        warranty_start_date: genForm.warranty_start_date || undefined,
        terms_conditions: genForm.terms_conditions || undefined,
      });
      toast.success(`Warranty Certificate ${r.data.certificate_no} issued`);
      setGenOpen(false);
      load();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setGenBusy(false);
    }
  };

  const openRevise = (c) => {
    setRevCert(c);
    setRevForm({
      start_policy: c.start_policy || "DISPATCH",
      warranty_period_months: String(c.warranty_period_months || 12),
      warranty_start_date: c.warranty_start_date || "",
      revision_reason: "",
      terms_conditions: c.terms_conditions || "",
    });
  };

  const submitRevise = async (e) => {
    e.preventDefault();
    if (!revCert) return;
    if (!revForm.revision_reason.trim()) {
      toast.error("Revision reason is mandatory");
      return;
    }
    setRevBusy(true);
    try {
      const r = await api.post(`/warranty-certificates/${revCert.id}/revise`, {
        start_policy: revForm.start_policy,
        warranty_period_months: Number(revForm.warranty_period_months || 12),
        warranty_start_date: revForm.warranty_start_date || undefined,
        revision_reason: revForm.revision_reason.trim(),
        terms_conditions: revForm.terms_conditions || undefined,
      });
      toast.success(`Revised certificate ${r.data.certificate_no} issued`);
      setRevCert(null);
      load();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setRevBusy(false);
    }
  };

  const submitPolicy = async (e) => {
    e.preventDefault();
    setPolBusy(true);
    try {
      await api.post("/warranty-policies", {
        policy_name: polForm.policy_name.trim(),
        start_basis: polForm.start_basis,
        duration_months: Number(polForm.duration_months || 12),
        terms_text: polForm.terms_text.trim(),
        is_default: polForm.is_default,
      });
      toast.success("Warranty policy saved");
      setPolOpen(false);
      load();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setPolBusy(false);
    }
  };

  if (certs === null) return <Loading />;

  return (
    <div data-testid="warranty-certificates-page">
      <PageHeader
        eyebrow="Ability ERP V2.0 · Post-Sales & Compliance"
        title="Warranty Certificates & Policies"
        subtitle="Automated & policy-driven warranty certificates with component traceability, duplicate protection, and authorized revision history."
      >
        {can("warranty.create") && (
          <Button onClick={openGenModal} data-testid="new-warranty-cert-btn">
            <Plus className="h-4 w-4 mr-1.5" />Issue Certificate
          </Button>
        )}
        <Button variant="outline" onClick={load}>
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
        </Button>
      </PageHeader>

      <Tabs defaultValue="certificates" className="space-y-4">
        <TabsList>
          <TabsTrigger value="certificates">Certificates ({certs.length})</TabsTrigger>
          <TabsTrigger value="policies">Warranty Policies ({policies.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="certificates" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search Certificate#, Serial#, SO#, Customer, Invoice#…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="warr-search" />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer whitespace-nowrap">
              <Checkbox checked={showSuperseded} onCheckedChange={(v) => setShowSuperseded(Boolean(v))} />
              Show superseded revisions
            </label>
          </div>

          {certs.length === 0 ? (
            <EmptyState icon={ShieldPlus} title="No Warranty Certificates yet" text="Certificates generate automatically on Dispatch for manufactured/trading orders, or issue one manually above." />
          ) : (
            <div className="bg-card border rounded-lg overflow-hidden" data-testid="warr-cert-table">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Certificate #</TableHead>
                    <TableHead>Sales Order / Customer</TableHead>
                    <TableHead>Product &amp; Serial</TableHead>
                    <TableHead>Policy &amp; Validity</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {certs.map((c) => (
                    <TableRow key={c.id} data-testid={`warr-row-${c.id}`}>
                      <TableCell>
                        <div className="font-mono text-xs font-semibold text-primary">{c.certificate_no}</div>
                        {c.revision_no > 0 && <div className="text-[11px] text-muted-foreground">Rev {c.revision_no}</div>}
                      </TableCell>
                      <TableCell>
                        {c.order_id ? (
                          <Link to={`/orders/${c.order_id}?tab=workflow`} className="font-mono text-xs text-primary hover:underline">{c.so_no}</Link>
                        ) : (
                          <span className="font-mono text-xs">{c.so_no || "—"}</span>
                        )}
                        <div className="text-xs text-muted-foreground">{c.customer_name || "—"}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-medium">{c.product_name}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">{c.product_serial_no || "Order-level"}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div>{c.start_policy} ({c.warranty_period_months}m)</div>
                        <div className="text-muted-foreground">{fmtDate(c.warranty_start_date)} → {fmtDate(c.warranty_expiry_date)}</div>
                      </TableCell>
                      <TableCell><StatusBadge status={c.status} /></TableCell>
                      <TableCell className="text-right space-x-1">
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => downloadFile(`/warranty-certificates/${c.id}/pdf`, {}, `Warranty_${c.certificate_no.replace(/\//g, "_")}.pdf`)} data-testid={`warr-pdf-${c.id}`}>
                          <Download className="h-3.5 w-3.5 mr-1" />PDF
                        </Button>
                        {c.is_latest !== false && can("warranty.edit") && (
                          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => openRevise(c)} data-testid={`warr-revise-${c.id}`}>
                            <RotateCcw className="h-3.5 w-3.5 mr-1" />Revise
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="policies" className="space-y-4">
          <div className="flex justify-end">
            {can("warranty.create") && (
              <Button size="sm" onClick={() => setPolOpen(true)}>
                <Settings2 className="h-3.5 w-3.5 mr-1.5" />Add Policy Template
              </Button>
            )}
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
            {policies.map((p) => (
              <div key={p.id} className="bg-card border rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-sm">{p.policy_name}</div>
                  {p.is_default && <StatusBadge status="ACTIVE" />}
                </div>
                <div className="text-xs font-mono text-muted-foreground">{p.policy_code} · Basis: {p.start_basis} · {p.duration_months} Months</div>
                <div className="text-xs text-muted-foreground">{p.terms_text}</div>
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>

      {/* Generate Certificate Dialog */}
      <Dialog open={genOpen} onOpenChange={setGenOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="warr-gen-dialog">
          <DialogHeader>
            <DialogTitle>Issue Warranty Certificate</DialogTitle>
            <DialogDescription>Duplicate certificates for the same product serial are blocked automatically unless creating an authorized revision.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitGenerate} className="space-y-3">
            <Field label="Sales Order">
              <Select
                value={genForm.order_id}
                onValueChange={(v) => {
                  const ord = orders.find((o) => String(o.id) === v);
                  setGenForm((p) => ({
                    ...p,
                    order_id: v,
                    start_policy: ord?.warranty_start_policy || p.start_policy,
                    warranty_period_months: String(ord?.warranty_period_months || p.warranty_period_months),
                    product_name: p.product_name || ord?.items?.[0]?.description || ord?.project_name || "",
                  }));
                }}
              >
                <SelectTrigger><SelectValue placeholder="Pick Sales Order" /></SelectTrigger>
                <SelectContent>
                  {orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.customer_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Product Serial (optional)">
              <Select value={genForm.product_serial_id} onValueChange={(v) => setGenForm((p) => ({ ...p, product_serial_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Pick Finished Product Serial" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Order-level (No specific serial)</SelectItem>
                  {productSerials
                    .filter((ps) => !genForm.order_id || Number(ps.order_id) === Number(genForm.order_id))
                    .map((ps) => <SelectItem key={ps.id} value={String(ps.id)}>{ps.serial_no} · {ps.product_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start Policy Basis">
                <Select value={genForm.start_policy} onValueChange={(v) => setGenForm((p) => ({ ...p, start_policy: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{START_BASES.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Warranty Months">
                <Input type="number" min="1" value={genForm.warranty_period_months} onChange={(e) => setGenForm((p) => ({ ...p, warranty_period_months: e.target.value }))} />
              </Field>
            </div>
            {genForm.start_policy === "CUSTOM" && (
              <Field label="Custom Start Date" required>
                <Input type="date" value={genForm.warranty_start_date} onChange={(e) => setGenForm((p) => ({ ...p, warranty_start_date: e.target.value }))} required />
              </Field>
            )}
            <Field label="Product Name"><Input value={genForm.product_name} onChange={(e) => setGenForm((p) => ({ ...p, product_name: e.target.value }))} /></Field>
            <Field label="Terms & Conditions"><Textarea rows={2} value={genForm.terms_conditions} onChange={(e) => setGenForm((p) => ({ ...p, terms_conditions: e.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGenOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={genBusy}>{genBusy ? "Issuing…" : "Issue Certificate"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Revise Certificate Dialog */}
      <Dialog open={Boolean(revCert)} onOpenChange={(v) => !v && setRevCert(null)}>
        <DialogContent className="sm:max-w-md" data-testid="warr-revise-dialog">
          <DialogHeader>
            <DialogTitle>Authorize Certificate Revision — {revCert?.certificate_no}</DialogTitle>
            <DialogDescription>Supersedes the current version and issues an audited -R revision.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitRevise} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start Policy">
                <Select value={revForm.start_policy} onValueChange={(v) => setRevForm((p) => ({ ...p, start_policy: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{START_BASES.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Period (Months)">
                <Input type="number" min="1" value={revForm.warranty_period_months} onChange={(e) => setRevForm((p) => ({ ...p, warranty_period_months: e.target.value }))} />
              </Field>
            </div>
            <Field label="Revision Reason" required>
              <Textarea rows={2} value={revForm.revision_reason} onChange={(e) => setRevForm((p) => ({ ...p, revision_reason: e.target.value }))} required placeholder="Mandatory audit reason for revising certificate" />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRevCert(null)}>Cancel</Button>
              <Button type="submit" disabled={revBusy}>{revBusy ? "Revising…" : "Issue Revision"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Policy Dialog */}
      <Dialog open={polOpen} onOpenChange={setPolOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Create Warranty Policy Template</DialogTitle></DialogHeader>
          <form onSubmit={submitPolicy} className="space-y-3">
            <Field label="Policy Name" required><Input value={polForm.policy_name} onChange={(e) => setPolForm((p) => ({ ...p, policy_name: e.target.value }))} required /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start Basis">
                <Select value={polForm.start_basis} onValueChange={(v) => setPolForm((p) => ({ ...p, start_basis: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{START_BASES.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Duration (Months)" required><Input type="number" min="1" value={polForm.duration_months} onChange={(e) => setPolForm((p) => ({ ...p, duration_months: e.target.value }))} required /></Field>
            </div>
            <Field label="Standard Terms"><Textarea rows={2} value={polForm.terms_text} onChange={(e) => setPolForm((p) => ({ ...p, terms_text: e.target.value }))} /></Field>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Checkbox checked={polForm.is_default} onCheckedChange={(v) => setPolForm((p) => ({ ...p, is_default: Boolean(v) }))} />
              Set as default company policy
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPolOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={polBusy}>Save Policy</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
