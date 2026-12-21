import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Eye, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, downloadFile, errText } from "@/lib/api";
import { Field, Loading } from "@/components/erp/common";

function formatDateDmy(val) {
  const s = String(val || "").trim();
  if (!s) return "-";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

function emptyLine(nextNo) {
  return {
    line_no: nextNo,
    description: "",
    quantity: 1,
    unit: "Mtr.",
    unit_wt_kg: "",
    total_wt_kg: "",
    package_no: "",
    packing_remarks: "",
  };
}

export function PackingListDialog({ open, onOpenChange, dnId, invoiceId, canEdit = true, onSaved }) {
  const [tab, setTab] = useState("preview");
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  const apiBase = dnId ? `/dispatch/${dnId}/packing-list` : invoiceId ? `/accounts/invoices/${invoiceId}/packing-list` : null;

  const hydrateForm = useCallback((pl) => {
    setData(pl);
    setForm({
      packing_list_no: pl.packing_list_no || "1",
      invoice_no: pl.invoice_no || "",
      invoice_date: pl.invoice_date || "",
      package_unit: pl.package_unit || "Roll",
      total_packages: pl.total_packings ?? (pl.items || []).length,
      transporter: pl.transporter || "",
      lr_no: pl.lr_no || "",
      vehicle_no: pl.vehicle_no || "",
      consignee_name: pl.consignee?.name || "",
      consignee_address: pl.consignee?.address || "",
      consignee_gstin: pl.consignee?.gstin || "",
      consignee_contact: pl.consignee?.contact_person || "",
      consignee_phone: pl.consignee?.mobile || "",
      buyer_name: pl.buyer?.raw_name || "",
      buyer_address: pl.buyer?.address || "",
      buyer_gstin: pl.buyer?.gstin || "",
      items: (pl.items || []).map((it, idx) => ({
        id: it.id || idx + 1,
        line_no: it.line_no || idx + 1,
        description: it.description || "",
        quantity: it.quantity ?? 1,
        unit: it.unit || "Nos",
        unit_wt_kg: it.unit_wt_kg ?? "",
        total_wt_kg: it.total_wt_kg ?? "",
        package_no: it.package_no || "",
        packing_remarks: it.packing_remarks || "",
      })),
    });
  }, []);

  useEffect(() => {
    if (!open || !apiBase) return undefined;
    let cancelled = false;
    setData(null);
    setForm(null);
    setTab("preview");
    api
      .get(apiBase)
      .then((res) => {
        if (!cancelled) hydrateForm(res.data);
      })
      .catch((e) => {
        if (!cancelled) {
          toast.error(errText(e, "Failed to load packing list"));
          onOpenChange(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, apiBase, hydrateForm, onOpenChange]);

  const livePreview = useMemo(() => {
    if (!data || !form) return null;
    const items = form.items || [];
    const units = Array.from(new Set(items.map((it) => String(it.unit || "").trim()).filter(Boolean)));
    const qtyHeader = units.length === 1 ? units[0] : units.length > 1 ? "Unit" : "Nos";
    const totalWeight = items.reduce((sum, it) => sum + Number(it.total_wt_kg || 0), 0);
    const totalPackings = Math.max(0, Number(form.total_packages ?? items.length ?? 0));
    const buyerRaw = String(form.buyer_name || "").trim();
    const buyerDisplay = buyerRaw ? (buyerRaw.startsWith("M/s") ? buyerRaw : `M/s ${buyerRaw}`) : "";

    return {
      ...data,
      packing_list_no: form.packing_list_no || "1",
      invoice_no: form.invoice_no || "-",
      invoice_date_display: formatDateDmy(form.invoice_date),
      package_unit: form.package_unit || "Nos",
      total_packings: totalPackings,
      total_packings_padded: String(totalPackings).padStart(2, "0"),
      total_weight_display: totalWeight.toFixed(2),
      qty_unit_header: qtyHeader,
      transporter: form.transporter || "",
      lr_no: form.lr_no || "",
      vehicle_no: form.vehicle_no || "",
      consignee: {
        name: form.consignee_name,
        address: form.consignee_address,
        gstin: form.consignee_gstin,
        contact_person: form.consignee_contact,
        mobile: form.consignee_phone,
      },
      buyer: {
        name: buyerDisplay,
        address: form.buyer_address,
        gstin: form.buyer_gstin,
      },
      items,
    };
  }, [data, form]);

  const setItem = (idx, key, val) => {
    setForm((prev) => {
      const nextItems = prev.items.map((it, i) => {
        if (i !== idx) return it;
        const updated = { ...it, [key]: val };
        if (key === "unit_wt_kg" || key === "quantity" || key === "unit") {
          const u = String(updated.unit || "").trim().toLowerCase();
          const uw = Number(updated.unit_wt_kg);
          const q = Number(updated.quantity || 1);
          if (updated.unit_wt_kg !== "" && Number.isFinite(uw)) {
            if (["mtr", "mtr.", "m", "lot", "ls", "set"].includes(u)) {
              updated.total_wt_kg = uw.toFixed(2);
            } else {
              updated.total_wt_kg = (q * uw).toFixed(2);
            }
          }
        }
        return updated;
      });
      return { ...prev, items: nextItems };
    });
  };

  const savePackingList = async (silent = false) => {
    if (!apiBase || !form) return null;
    setBusy(true);
    try {
      const res = await api.put(apiBase, form);
      hydrateForm(res.data);
      if (!silent) toast.success("Packing list saved");
      if (onSaved) onSaved();
      return res.data;
    } catch (e) {
      toast.error(errText(e, "Could not save packing list"));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = async () => {
    if (!apiBase) return;
    if (canEdit && form) {
      const saved = await savePackingList(true);
      if (!saved) return;
    }
    setBusy(true);
    try {
      const fnameBase = String(form?.invoice_no || data?.dn_no || "Packing_List").replace(/[^a-zA-Z0-9._-]+/g, "_");
      await downloadFile(`${apiBase}/pdf`, {}, `Packing_List_${fnameBase}.pdf`);
      toast.success("Packing List PDF downloaded");
    } catch (e) {
      toast.error(errText(e, "Failed to generate Packing List PDF"));
    } finally {
      setBusy(false);
    }
  };

  const hasPkgNo = Boolean(livePreview?.items?.some((it) => Boolean(String(it.package_no || "").trim())));
  const blankPadCount = livePreview ? Math.max(1, 6 - (livePreview.items?.length || 0)) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[94vh] overflow-y-auto" data-testid="packing-list-dialog">
        <DialogHeader>
          <DialogTitle>Packing List #{form?.packing_list_no || "1"}</DialogTitle>
          <DialogDescription>
            Standard dispatch packing list format with Consignor, Consignee, Buyer, weights, total packings, and logistics details.
          </DialogDescription>
        </DialogHeader>

        {!livePreview || !form ? (
          <Loading text="Loading packing list…" />
        ) : (
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="preview" data-testid="pl-tab-preview">
                  <Eye className="h-3.5 w-3.5 mr-1.5" />Format Preview
                </TabsTrigger>
                {canEdit && (
                  <TabsTrigger value="edit" data-testid="pl-tab-edit">
                    <Pencil className="h-3.5 w-3.5 mr-1.5" />Edit Packing Details
                  </TabsTrigger>
                )}
              </TabsList>
              <div className="flex items-center gap-2">
                {canEdit && tab === "edit" && (
                  <Button type="button" size="sm" variant="outline" onClick={() => savePackingList(false)} disabled={busy} data-testid="pl-save-btn">
                    <Save className="h-3.5 w-3.5 mr-1.5" />Save
                  </Button>
                )}
                <Button type="button" size="sm" onClick={downloadPdf} disabled={busy} data-testid="pl-download-pdf-btn">
                  <Download className="h-3.5 w-3.5 mr-1.5" />Download PDF
                </Button>
              </div>
            </div>

            <TabsContent value="preview" className="mt-0">
              <div className="bg-white text-slate-950 border border-slate-900 text-[11px] leading-snug overflow-x-auto" data-testid="packing-list-sheet">
                <div className="min-w-[740px]">
                  {/* Title Row */}
                  <div className="border-b border-slate-900 py-1.5 px-3 text-center font-bold text-base tracking-wide">
                    PACKING LIST #{livePreview.packing_list_no}
                  </div>

                  {/* 4-Column Party & Invoice Reference Grid */}
                  <div className="grid grid-cols-[1.35fr_1.3fr_1.3fr_0.95fr] border-b border-slate-900">
                    <div className="p-2 border-r border-slate-900 space-y-1">
                      <div className="font-bold">Consignor Name &amp; Address :</div>
                      <div className="font-bold">{livePreview.consignor?.name}</div>
                      {livePreview.consignor?.address && <div>Address : {livePreview.consignor.address}</div>}
                      {livePreview.consignor?.gstin && <div className="font-bold">GSTIN - {livePreview.consignor.gstin}</div>}
                    </div>

                    <div className="p-2 border-r border-slate-900 space-y-1">
                      <div className="font-bold">Consignee Name &amp; Address :</div>
                      {livePreview.consignee?.name && <div className="font-bold">{livePreview.consignee.name}</div>}
                      {livePreview.consignee?.address && <div>Address : {livePreview.consignee.address}</div>}
                      {livePreview.consignee?.gstin && <div className="font-bold">GSTIN - {livePreview.consignee.gstin}</div>}
                      {livePreview.consignee?.contact_person && (
                        <div className="font-bold">Contact Person : {livePreview.consignee.contact_person}</div>
                      )}
                      {livePreview.consignee?.mobile && <div className="font-bold">Mobile No. {livePreview.consignee.mobile}</div>}
                    </div>

                    <div className="p-2 border-r border-slate-900 space-y-1">
                      <div className="font-bold">Buyer Name &amp; Address :</div>
                      {livePreview.buyer?.name && <div className="font-bold">{livePreview.buyer.name}</div>}
                      {livePreview.buyer?.address && <div>Address : {livePreview.buyer.address}</div>}
                      {livePreview.buyer?.gstin && <div className="font-bold">GSTIN - {livePreview.buyer.gstin}</div>}
                    </div>

                    <div className="p-2 space-y-1">
                      <div className="font-bold">Invoice No. {livePreview.invoice_no}</div>
                      <div className="font-bold">Invoice Date - {livePreview.invoice_date_display}</div>
                      {livePreview.order_no && <div className="text-[10px] text-slate-700">SO No. {livePreview.order_no}</div>}
                      {livePreview.customer_po_no && <div className="text-[10px] text-slate-700">Customer PO: {livePreview.customer_po_no}</div>}
                      {livePreview.project_name && <div className="text-[10px] text-slate-700">Project: {livePreview.project_name}</div>}
                      {livePreview.end_customer && <div className="text-[10px] text-slate-700">End Customer: {livePreview.end_customer}</div>}
                      {livePreview.dn_no && livePreview.dn_no !== livePreview.invoice_no && (
                        <div className="text-[10px] text-slate-700">DN No. {livePreview.dn_no}</div>
                      )}
                      {Array.isArray(livePreview.product_serials) && livePreview.product_serials.length > 0 && (
                        <div className="text-[10px] font-mono text-slate-800">Serials: {livePreview.product_serials.join(", ")}</div>
                      )}
                    </div>
                  </div>

                  {/* Items Grid */}
                  <table className="w-full border-collapse text-[11px]">
                    <thead>
                      <tr>
                        <th rowSpan={2} className="border-b border-r border-slate-900 px-2 py-1.5 text-center font-bold w-[35%]">
                          Equipment / Material
                        </th>
                        <th className="border-b border-r border-slate-900 px-2 py-1 text-center font-bold w-[9%]">Quantity</th>
                        <th rowSpan={2} className="border-b border-r border-slate-900 px-2 py-1.5 text-center font-bold w-[9%]">
                          Unit Wt<br />(Kg)
                        </th>
                        <th className="border-b border-r border-slate-900 px-1 py-1 text-center font-bold w-[6%]">
                          {hasPkgNo ? "Pkg #" : ""}
                        </th>
                        <th className="border-b border-r border-slate-900 px-1 py-1 w-[6%]" />
                        <th className="border-b border-r border-slate-900 px-2 py-1 text-center font-bold w-[12%]">Total Weight</th>
                        <th rowSpan={2} className="border-b border-slate-900 px-2 py-1.5 text-center font-bold w-[23%]">
                          Packing Remarks
                        </th>
                      </tr>
                      <tr>
                        <th className="border-b border-r border-slate-900 px-2 py-0.5 text-center font-bold">
                          {livePreview.qty_unit_header}
                        </th>
                        <th className="border-b border-r border-slate-900 px-1 py-0.5" />
                        <th className="border-b border-r border-slate-900 px-1 py-0.5" />
                        <th className="border-b border-r border-slate-900 px-2 py-0.5 text-center font-bold">Kg</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(livePreview.items || []).map((it, idx) => (
                        <tr key={idx}>
                          <td className="border-b border-r border-slate-900 px-2 py-1.5 font-bold align-top">{it.description}</td>
                          <td className="border-b border-r border-slate-900 px-2 py-1.5 font-bold text-center tabular">
                            {livePreview.qty_unit_header === "Unit" && it.unit ? `${it.quantity} ${it.unit}` : it.quantity}
                          </td>
                          <td className="border-b border-r border-slate-900 px-2 py-1.5 font-bold text-center tabular">
                            {it.unit_wt_kg !== "" && it.unit_wt_kg != null ? Number(it.unit_wt_kg).toFixed(2) : ""}
                          </td>
                          <td className="border-b border-r border-slate-900 px-1 py-1.5 text-center text-[10px]">
                            {it.package_no || ""}
                          </td>
                          <td className="border-b border-r border-slate-900 px-1 py-1.5" />
                          <td className="border-b border-r border-slate-900 px-2 py-1.5 font-bold text-right tabular">
                            {it.total_wt_kg !== "" && it.total_wt_kg != null ? Number(it.total_wt_kg).toFixed(2) : ""}
                          </td>
                          <td className="border-b border-slate-900 px-2 py-1.5 align-top">{it.packing_remarks || ""}</td>
                        </tr>
                      ))}
                      {Array.from({ length: blankPadCount }).map((_, bIdx) => (
                        <tr key={`blank-${bIdx}`} className="h-5">
                          <td className="border-b border-r border-slate-900" />
                          <td className="border-b border-r border-slate-900" />
                          <td className="border-b border-r border-slate-900" />
                          <td className="border-b border-r border-slate-900" />
                          <td className="border-b border-r border-slate-900" />
                          <td className="border-b border-r border-slate-900" />
                          <td className="border-b border-slate-900" />
                        </tr>
                      ))}

                      {/* Totals Row */}
                      <tr className="font-bold">
                        <td className="border-b border-r border-slate-900 px-2 py-1.5">TOTAL PACKINGS</td>
                        <td className="border-b border-r border-slate-900 px-2 py-1.5 text-center tabular">
                          {livePreview.total_packings} {livePreview.package_unit}
                        </td>
                        <td colSpan={3} className="border-b border-r border-slate-900 px-2 py-1.5 text-center">
                          Total weight (Kg.)
                        </td>
                        <td className="border-b border-r border-slate-900 px-2 py-1.5 text-right tabular">
                          {livePreview.total_weight_display}
                        </td>
                        <td className="border-b border-slate-900 px-2 py-1.5" />
                      </tr>
                    </tbody>
                  </table>

                  {/* Bottom Logistics + Count + Authorised Signatory Grid */}
                  <div className="grid grid-cols-[44fr_21fr_35fr]">
                    <div className="border-r border-slate-900">
                      <div className="border-b border-slate-900 px-2 py-1.5 font-bold">
                        Transporter Name - {livePreview.transporter}
                      </div>
                      <div className="border-b border-slate-900 px-2 py-1.5 font-bold">L R No.- {livePreview.lr_no}</div>
                      <div className="px-2 py-1.5 font-bold">Vehicle No. - {livePreview.vehicle_no}</div>
                    </div>
                    <div className="border-r border-slate-900 flex items-center justify-center p-2 text-center font-bold text-sm">
                      No of Packing are {livePreview.total_packings_padded}
                    </div>
                    <div className="p-2 flex flex-col justify-between text-right font-bold min-h-[82px]">
                      <div className="text-[10.5px]">For {livePreview.consignor?.raw_name}</div>
                      <div className="text-[11px] pt-6">Authorised Signatory</div>
                    </div>
                  </div>
                </div>
              </div>
            </TabsContent>

            {canEdit && (
              <TabsContent value="edit" className="mt-0 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Field label="Packing List #">
                    <Input
                      value={form.packing_list_no}
                      onChange={(e) => setForm({ ...form, packing_list_no: e.target.value })}
                      data-testid="pl-edit-no"
                    />
                  </Field>
                  <Field label="Invoice No.">
                    <Input
                      value={form.invoice_no}
                      onChange={(e) => setForm({ ...form, invoice_no: e.target.value })}
                      data-testid="pl-edit-inv-no"
                    />
                  </Field>
                  <Field label="Invoice Date">
                    <Input
                      type="date"
                      value={form.invoice_date}
                      onChange={(e) => setForm({ ...form, invoice_date: e.target.value })}
                      data-testid="pl-edit-inv-date"
                    />
                  </Field>
                  <Field label="Total Packings & Unit">
                    <div className="flex gap-1.5">
                      <Input
                        type="number"
                        min="0"
                        value={form.total_packages}
                        onChange={(e) => setForm({ ...form, total_packages: e.target.value })}
                        className="w-20"
                        data-testid="pl-edit-total-pkg"
                      />
                      <Input
                        value={form.package_unit}
                        placeholder="Roll / Nos / Box"
                        onChange={(e) => setForm({ ...form, package_unit: e.target.value })}
                        data-testid="pl-edit-pkg-unit"
                      />
                    </div>
                  </Field>
                </div>

                <div className="grid md:grid-cols-2 gap-4">
                  <div className="border rounded-lg p-3 space-y-2.5 bg-slate-50/50">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Consignee Details</div>
                    <Field label="Consignee Name">
                      <Input
                        value={form.consignee_name}
                        onChange={(e) => setForm({ ...form, consignee_name: e.target.value })}
                        data-testid="pl-edit-consignee-name"
                      />
                    </Field>
                    <Field label="Consignee Address">
                      <Textarea
                        rows={3}
                        value={form.consignee_address}
                        onChange={(e) => setForm({ ...form, consignee_address: e.target.value })}
                      />
                    </Field>
                    <div className="grid grid-cols-1 sm:grid-cols-[1.35fr_1fr_1.15fr] gap-2">
                      <Field label="GSTIN">
                        <Input value={form.consignee_gstin} onChange={(e) => setForm({ ...form, consignee_gstin: e.target.value })} />
                      </Field>
                      <Field label="Contact Person">
                        <Input value={form.consignee_contact} onChange={(e) => setForm({ ...form, consignee_contact: e.target.value })} />
                      </Field>
                      <Field label="Mobile No.">
                        <Input value={form.consignee_phone} onChange={(e) => setForm({ ...form, consignee_phone: e.target.value })} />
                      </Field>
                    </div>
                  </div>

                  <div className="border rounded-lg p-3 space-y-2.5 bg-slate-50/50">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Buyer &amp; Logistics</div>
                    <Field label="Buyer Name">
                      <Input
                        value={form.buyer_name}
                        onChange={(e) => setForm({ ...form, buyer_name: e.target.value })}
                        data-testid="pl-edit-buyer-name"
                      />
                    </Field>
                    <Field label="Buyer Address">
                      <Textarea
                        rows={3}
                        value={form.buyer_address}
                        onChange={(e) => setForm({ ...form, buyer_address: e.target.value })}
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Buyer GSTIN">
                        <Input value={form.buyer_gstin} onChange={(e) => setForm({ ...form, buyer_gstin: e.target.value })} />
                      </Field>
                      <Field label="Transporter Name">
                        <Input
                          value={form.transporter}
                          onChange={(e) => setForm({ ...form, transporter: e.target.value })}
                          data-testid="pl-edit-transporter"
                        />
                      </Field>
                      <Field label="LR No.">
                        <Input value={form.lr_no} onChange={(e) => setForm({ ...form, lr_no: e.target.value })} />
                      </Field>
                      <Field label="Vehicle No.">
                        <Input value={form.vehicle_no} onChange={(e) => setForm({ ...form, vehicle_no: e.target.value })} />
                      </Field>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Items &amp; Weights (Total: {livePreview.total_weight_display} Kg)
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setForm({ ...form, items: [...form.items, emptyLine(form.items.length + 1)] })}
                      data-testid="pl-add-line"
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />Add Line
                    </Button>
                  </div>
                  <div className="border rounded-md overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-slate-50">
                          <TableHead className="min-w-[240px]">Equipment / Material</TableHead>
                          <TableHead className="w-20">Qty</TableHead>
                          <TableHead className="w-20">Unit</TableHead>
                          <TableHead className="w-24">Unit Wt (Kg)</TableHead>
                          <TableHead className="w-20">Pkg #</TableHead>
                          <TableHead className="w-24">Total Wt (Kg)</TableHead>
                          <TableHead className="w-40">Packing Remarks</TableHead>
                          <TableHead className="w-10" />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {form.items.map((it, idx) => (
                          <TableRow key={idx}>
                            <TableCell>
                              <Input
                                value={it.description}
                                onChange={(e) => setItem(idx, "description", e.target.value)}
                                className="min-w-[220px]"
                                data-testid={`pl-item-desc-${idx}`}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="any"
                                value={it.quantity}
                                onChange={(e) => setItem(idx, "quantity", e.target.value)}
                                data-testid={`pl-item-qty-${idx}`}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                value={it.unit}
                                onChange={(e) => setItem(idx, "unit", e.target.value)}
                                data-testid={`pl-item-unit-${idx}`}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="0.01"
                                value={it.unit_wt_kg}
                                onChange={(e) => setItem(idx, "unit_wt_kg", e.target.value)}
                                data-testid={`pl-item-uwt-${idx}`}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                value={it.package_no}
                                onChange={(e) => setItem(idx, "package_no", e.target.value)}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="0.01"
                                value={it.total_wt_kg}
                                onChange={(e) => setItem(idx, "total_wt_kg", e.target.value)}
                                data-testid={`pl-item-twt-${idx}`}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                value={it.packing_remarks}
                                onChange={(e) => setItem(idx, "packing_remarks", e.target.value)}
                                data-testid={`pl-item-rem-${idx}`}
                              />
                            </TableCell>
                            <TableCell>
                              {form.items.length > 1 && (
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 text-red-600"
                                  onClick={() =>
                                    setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </TabsContent>
            )}
          </Tabs>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
