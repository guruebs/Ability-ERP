import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Search, Laptop, Smartphone, Monitor, Wrench, Package, UserPlus, RotateCcw, Trash2, History, Printer, QrCode, MapPin } from "lucide-react";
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
import { useAuth } from "@/lib/auth";

const CAT_ICON = {
  LAPTOP: Laptop, DESKTOP: Monitor, MONITOR: Monitor, PHONE: Smartphone, TABLET: Smartphone,
  TOOL: Wrench, INSTRUMENT: Wrench, ACCESSORY: Package, VEHICLE: Package, OTHER: Package,
};
const STATUS_BADGE = {
  AVAILABLE: "bg-emerald-50 border-emerald-200 text-emerald-800",
  ISSUED: "bg-sky-50 border-sky-200 text-sky-800",
  IN_REPAIR: "bg-amber-50 border-amber-200 text-amber-800",
  RETIRED: "bg-slate-100 border-slate-200 text-slate-600",
  LOST: "bg-red-50 border-red-200 text-red-800",
};
const EMPTY = {
  category: "LAPTOP", name: "", make: "", model: "", serial_no: "", tag_no: "",
  specifications: "", purchase_date: "", purchase_cost: 0, warranty_end: "",
  location: "", status: "AVAILABLE", notes: "",
};

function F({ label, children, span }) {
  return (
    <div className={span ? "sm:col-span-2" : ""}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

export default function Assets() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [catFilter, setCatFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [options, setOptions] = useState({ categories: [], statuses: [], conditions: [] });
  const [summary, setSummary] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | {...asset}
  const [assigning, setAssigning] = useState(null);  // asset object
  const [returning, setReturning] = useState(null);  // asset object
  const [historyAsset, setHistoryAsset] = useState(null);
  const [movingAsset, setMovingAsset] = useState(null);
  const [employees, setEmployees] = useState([]);

  const load = useCallback(async () => {
    try {
      const params = {};
      if (q) params.q = q;
      if (catFilter !== "ALL") params.category = catFilter;
      if (statusFilter !== "ALL") params.status = statusFilter;
      const [list, sum] = await Promise.all([
        api.get("/assets", { params }),
        api.get("/assets/summary"),
      ]);
      setRows(list.data);
      setSummary(sum.data);
    } catch (e) { toast.error(errText(e)); setRows([]); }
  }, [q, catFilter, statusFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get("/assets/options").then((r) => setOptions(r.data)).catch(() => {});
    api.get("/hr/employees").then((r) => setEmployees(r.data || [])).catch(() => {});
  }, []);

  // Deep-link from QR scan: ?id=<asset_id>&action=<assign|return|view>
  useEffect(() => {
    const id = params.get("id");
    const action = params.get("action") || "auto";
    if (!id) return;
    api.get(`/assets/${id}`).then((r) => {
      const a = r.data;
      // Clear URL to avoid re-opening on navigation
      const next = new URLSearchParams(params);
      next.delete("id"); next.delete("action");
      setParams(next, { replace: true });
      if (action === "assign" || (action === "auto" && a.status === "AVAILABLE" && can("assets.edit"))) {
        setAssigning(a);
      } else if (action === "return" || (action === "auto" && a.status === "ISSUED" && can("assets.edit"))) {
        setReturning(a);
      } else {
        setEditing(a);
      }
      toast.success(`Opened ${a.asset_code}`);
    }).catch((e) => toast.error(errText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div data-testid="assets-page">
      <PageHeader eyebrow="Operations" title="Asset management"
        subtitle="Company-owned devices, instruments and tools. Issue them to employees and track returns and repairs.">
        <div className="flex flex-wrap gap-2">
          {can("assets.view") && (
            <Button variant="outline" onClick={() => downloadStickerSheet({ q, catFilter, statusFilter })}
                    data-testid="assets-print-stickers">
              <QrCode className="h-4 w-4 mr-1.5" />Print QR stickers
            </Button>
          )}
          {can("assets.create") && (
            <Button onClick={() => setEditing("new")} data-testid="assets-new">
              <Plus className="h-4 w-4 mr-1.5" />New asset
            </Button>
          )}
        </div>
      </PageHeader>

      {/* Summary cards */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
          <SummaryCard label="Total" value={summary.total} testid="assets-sum-total" />
          <SummaryCard label="Available" value={summary.by_status?.AVAILABLE || 0} testid="assets-sum-available" tone="emerald" />
          <SummaryCard label="Issued" value={summary.by_status?.ISSUED || 0} testid="assets-sum-issued" tone="sky" />
          <SummaryCard label="In repair" value={summary.by_status?.IN_REPAIR || 0} testid="assets-sum-repair" tone="amber" />
          <SummaryCard label="Retired/Lost" value={(summary.by_status?.RETIRED || 0) + (summary.by_status?.LOST || 0)} testid="assets-sum-retired" />
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative w-full sm:w-72">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code, serial, tag"
                 className="pl-9" data-testid="assets-search" />
        </div>
        <Select value={catFilter} onValueChange={setCatFilter}>
          <SelectTrigger className="w-40" data-testid="assets-filter-category"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All categories</SelectItem>
            {options.categories.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40" data-testid="assets-filter-status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            {options.statuses.map((s) => <SelectItem key={s} value={s}>{titleCase(s)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <div className="bg-card border rounded-lg overflow-hidden">
        {rows === null ? <Loading /> : rows.length === 0 ? (
          <div className="p-10 text-center text-muted-foreground text-sm" data-testid="assets-empty">
            No assets match your filters. {can("assets.create") && <>Click <b>New asset</b> to register one.</>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5">Asset</th>
                <th className="px-4 py-2.5">Serial / Tag</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Assigned to</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr></thead>
              <tbody>
                {rows.map((a) => {
                  const Icon = CAT_ICON[a.category] || Package;
                  return (
                    <tr key={a.id} className="border-t hover:bg-muted/30" data-testid={`assets-row-${a.id}`}>
                      <td className="px-4 py-2.5 font-mono text-xs">{a.asset_code}</td>
                      <td className="px-4 py-2.5"><span className="inline-flex items-center gap-1.5 text-xs"><Icon className="h-3.5 w-3.5 text-muted-foreground" />{titleCase(a.category)}</span></td>
                      <td className="px-4 py-2.5">
                        <button className="text-left hover:underline" onClick={() => setEditing(a)} data-testid={`assets-open-${a.id}`}>
                          <div className="font-medium">{a.name}</div>
                          <div className="text-xs text-muted-foreground">{[a.make, a.model].filter(Boolean).join(" ") || "—"}</div>
                        </button>
                      </td>
                      <td className="px-4 py-2.5 text-xs">{a.serial_no || "—"}{a.tag_no && <div className="text-muted-foreground">#{a.tag_no}</div>}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant="outline" className={STATUS_BADGE[a.status]}>{titleCase(a.status)}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-xs">{a.current_assignee_name || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <Button variant="ghost" size="sm" onClick={() => setHistoryAsset(a)} title="History" data-testid={`assets-history-${a.id}`}>
                          <History className="h-4 w-4" />
                        </Button>
                        {can("assets.edit") && (
                          <Button variant="ghost" size="sm" onClick={() => setMovingAsset(a)} title="Move location" data-testid={`assets-move-${a.id}`}>
                            <MapPin className="h-4 w-4" />
                          </Button>
                        )}
                        {can("assets.edit") && a.status === "AVAILABLE" && (
                          <Button variant="outline" size="sm" className="ml-1" onClick={() => setAssigning(a)} data-testid={`assets-assign-${a.id}`}>
                            <UserPlus className="h-3.5 w-3.5 mr-1" />Assign
                          </Button>
                        )}
                        {can("assets.edit") && a.status === "ISSUED" && (
                          <Button variant="outline" size="sm" className="ml-1" onClick={() => setReturning(a)} data-testid={`assets-return-${a.id}`}>
                            <RotateCcw className="h-3.5 w-3.5 mr-1" />Return
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <AssetDialog asset={editing === "new" ? null : editing} options={options}
                     onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {assigning && (
        <AssignDialog asset={assigning} employees={employees} options={options}
                      onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); load(); }} />
      )}
      {returning && (
        <ReturnDialog asset={returning} options={options}
                      onClose={() => setReturning(null)} onDone={() => { setReturning(null); load(); }} />
      )}
      {historyAsset && (
        <HistoryDialog asset={historyAsset} onClose={() => setHistoryAsset(null)} />
      )}
      {movingAsset && (
        <MoveDialog asset={movingAsset}
                     onClose={() => setMovingAsset(null)}
                     onDone={() => { setMovingAsset(null); load(); }} />
      )}
    </div>
  );
}

function titleCase(s) {
  return (s || "").toLowerCase().split("_").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
}

async function downloadHandoverSlip(assignmentId, assetCode) {
  try {
    const resp = await api.get(`/assets/assignments/${assignmentId}/handover-slip`, { responseType: "blob" });
    const blob = new Blob([resp.data], { type: "application/pdf" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Handover-${assetCode}-${String(assignmentId).padStart(5, "0")}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
    window.URL.revokeObjectURL(url);
    toast.success("Handover slip downloaded");
  } catch (e) {
    toast.error(errText(e));
  }
}

async function downloadStickerSheet({ q, catFilter, statusFilter }) {
  try {
    const params = {};
    if (catFilter && catFilter !== "ALL") params.category = catFilter;
    if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
    const resp = await api.get("/assets/stickers.pdf", { params, responseType: "blob" });
    const blob = new Blob([resp.data], { type: "application/pdf" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Asset-Stickers-${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
    window.URL.revokeObjectURL(url);
    toast.success("Sticker sheet downloaded");
  } catch (e) {
    toast.error(errText(e));
  }
}

function SummaryCard({ label, value, testid, tone }) {
  const toneCls = tone === "emerald" ? "text-emerald-600"
    : tone === "sky" ? "text-sky-600"
    : tone === "amber" ? "text-amber-600"
    : "text-foreground";
  return (
    <div className="bg-card border rounded-lg p-4" data-testid={testid}>
      <div className="text-xs text-muted-foreground uppercase tracking-wide">{label}</div>
      <div className={`text-2xl font-semibold mt-1 ${toneCls}`}>{value}</div>
    </div>
  );
}

function AssetDialog({ asset, options, onClose, onSaved }) {
  const isNew = !asset;
  const [form, setForm] = useState(asset ? { ...asset, purchase_date: asset.purchase_date || "", warranty_end: asset.warranty_end || "" } : { ...EMPTY });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    if (!form.name?.trim()) { toast.error("Please give the asset a name"); return; }
    setSaving(true);
    try {
      const body = { ...form };
      ["purchase_date", "warranty_end"].forEach((k) => { if (!body[k]) body[k] = null; });
      if (body.purchase_cost === "") body.purchase_cost = 0;
      body.purchase_cost = Number(body.purchase_cost || 0);
      if (isNew) {
        await api.post("/assets", body);
        toast.success("Asset added");
      } else {
        await api.put(`/assets/${asset.id}`, body);
        toast.success("Asset updated");
      }
      onSaved();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    if (!window.confirm(`Delete ${asset.asset_code}? This also removes its history.`)) return;
    try {
      await api.delete(`/assets/${asset.id}`);
      toast.success("Asset deleted");
      onSaved();
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="asset-dialog">
        <DialogHeader>
          <DialogTitle>{isNew ? "New asset" : `${asset.asset_code} — ${asset.name}`}</DialogTitle>
          <DialogDescription>{isNew ? "Register a new company-owned asset." : "Update asset details."}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <F label="Category">
            <Select value={form.category} onValueChange={(v) => set("category", v)}>
              <SelectTrigger data-testid="asset-form-category"><SelectValue /></SelectTrigger>
              <SelectContent>{options.categories.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <F label="Status">
            <Select value={form.status} onValueChange={(v) => set("status", v)}>
              <SelectTrigger data-testid="asset-form-status"><SelectValue /></SelectTrigger>
              <SelectContent>{options.statuses.filter((s) => s !== "ISSUED" || form.status === "ISSUED").map((s) => <SelectItem key={s} value={s}>{titleCase(s)}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <F label="Name" span><Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Dell Latitude 5420" data-testid="asset-form-name" /></F>
          <F label="Make"><Input value={form.make || ""} onChange={(e) => set("make", e.target.value)} placeholder="Dell" data-testid="asset-form-make" /></F>
          <F label="Model"><Input value={form.model || ""} onChange={(e) => set("model", e.target.value)} placeholder="Latitude 5420" data-testid="asset-form-model" /></F>
          <F label="Serial number"><Input value={form.serial_no || ""} onChange={(e) => set("serial_no", e.target.value)} placeholder="e.g. ABC123XYZ" data-testid="asset-form-serial" /></F>
          <F label="Internal tag / barcode"><Input value={form.tag_no || ""} onChange={(e) => set("tag_no", e.target.value)} data-testid="asset-form-tag" /></F>
          <F label="Purchase date"><Input type="date" value={form.purchase_date || ""} onChange={(e) => set("purchase_date", e.target.value)} data-testid="asset-form-purchase-date" /></F>
          <F label="Purchase cost (₹)"><Input type="number" min="0" step="1" value={form.purchase_cost || 0} onChange={(e) => set("purchase_cost", e.target.value)} data-testid="asset-form-cost" /></F>
          <F label="Warranty end"><Input type="date" value={form.warranty_end || ""} onChange={(e) => set("warranty_end", e.target.value)} data-testid="asset-form-warranty" /></F>
          <F label="Location"><Input value={form.location || ""} onChange={(e) => set("location", e.target.value)} placeholder="HQ / Store / Site" data-testid="asset-form-location" /></F>
          <F label="Specifications" span><Textarea rows={2} value={form.specifications || ""} onChange={(e) => set("specifications", e.target.value)} placeholder="CPU, RAM, storage, etc." data-testid="asset-form-specs" /></F>
          <F label="Notes" span><Textarea rows={2} value={form.notes || ""} onChange={(e) => set("notes", e.target.value)} data-testid="asset-form-notes" /></F>
        </div>
        <DialogFooter className="gap-2">
          {!isNew && asset.status !== "ISSUED" && (
            <Button variant="destructive" onClick={remove} data-testid="asset-form-delete">
              <Trash2 className="h-4 w-4 mr-1.5" />Delete
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="outline" onClick={onClose} data-testid="asset-form-cancel">Cancel</Button>
          <Button onClick={save} disabled={saving} data-testid="asset-form-save">{saving ? "Saving..." : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AssignDialog({ asset, employees, options, onClose, onDone }) {
  const [form, setForm] = useState({
    employee_id: "", issue_date: new Date().toISOString().slice(0, 10),
    expected_return_date: "", condition_on_issue: "GOOD", purpose: "", notes: "",
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const activeEmps = useMemo(() => (employees || []).filter((e) => e.is_active !== false), [employees]);

  const submit = async () => {
    if (!form.employee_id) { toast.error("Pick an employee"); return; }
    setSaving(true);
    try {
      const body = { ...form, employee_id: Number(form.employee_id) };
      if (!body.expected_return_date) body.expected_return_date = null;
      const r = await api.post(`/assets/${asset.id}/assign`, body);
      toast.success(`${asset.asset_code} issued`);
      // Auto-download handover slip for the employee to sign
      if (r.data?.id) {
        await downloadHandoverSlip(r.data.id, asset.asset_code);
      }
      onDone();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg" data-testid="asset-assign-dialog">
        <DialogHeader>
          <DialogTitle>Issue {asset.asset_code}</DialogTitle>
          <DialogDescription>{asset.name} — pick the employee this asset is going to.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <F label="Issue to employee">
            <Select value={String(form.employee_id)} onValueChange={(v) => set("employee_id", v)}>
              <SelectTrigger data-testid="assign-employee"><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent className="max-h-80">
                {activeEmps.map((e) => (
                  <SelectItem key={e.id} value={String(e.id)}>
                    {e.full_name} {e.employee_id ? <span className="text-muted-foreground">({e.employee_id})</span> : null}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </F>
          <div className="grid grid-cols-2 gap-3">
            <F label="Issue date"><Input type="date" value={form.issue_date} onChange={(e) => set("issue_date", e.target.value)} data-testid="assign-issue-date" /></F>
            <F label="Expected return"><Input type="date" value={form.expected_return_date} onChange={(e) => set("expected_return_date", e.target.value)} data-testid="assign-expected-return" /></F>
          </div>
          <F label="Condition at issue">
            <Select value={form.condition_on_issue} onValueChange={(v) => set("condition_on_issue", v)}>
              <SelectTrigger data-testid="assign-condition"><SelectValue /></SelectTrigger>
              <SelectContent>{options.conditions.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <F label="Purpose"><Input value={form.purpose} onChange={(e) => set("purpose", e.target.value)} placeholder="e.g. Site visit, work from home" data-testid="assign-purpose" /></F>
          <F label="Notes (optional)"><Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} data-testid="assign-notes" /></F>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving} data-testid="assign-submit">{saving ? "Issuing..." : "Issue asset"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDialog({ asset, options, onClose, onDone }) {
  const [form, setForm] = useState({
    return_date: new Date().toISOString().slice(0, 10),
    condition_on_return: "GOOD", notes: "",
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setSaving(true);
    try {
      await api.post(`/assets/${asset.id}/return`, form);
      toast.success(`${asset.asset_code} returned`);
      onDone();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg" data-testid="asset-return-dialog">
        <DialogHeader>
          <DialogTitle>Return {asset.asset_code}</DialogTitle>
          <DialogDescription>Currently with <b>{asset.current_assignee_name}</b>.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <F label="Return date"><Input type="date" value={form.return_date} onChange={(e) => set("return_date", e.target.value)} data-testid="return-date" /></F>
          <F label="Condition on return">
            <Select value={form.condition_on_return} onValueChange={(v) => set("condition_on_return", v)}>
              <SelectTrigger data-testid="return-condition"><SelectValue /></SelectTrigger>
              <SelectContent>{options.conditions.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <p className="text-xs text-muted-foreground">If condition is <b>Fair</b> or <b>Poor</b>, the asset will go into <b>In Repair</b>.</p>
          <F label="Notes (optional)"><Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} data-testid="return-notes" /></F>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving} data-testid="return-submit">{saving ? "Saving..." : "Record return"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ asset, onClose }) {
  const [rows, setRows] = useState(null);
  const [movements, setMovements] = useState(null);
  useEffect(() => {
    api.get(`/assets/${asset.id}/history`).then((r) => setRows(r.data)).catch((e) => { toast.error(errText(e)); setRows([]); });
    api.get(`/assets/${asset.id}/movements`).then((r) => setMovements(r.data)).catch(() => setMovements([]));
  }, [asset.id]);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" data-testid="asset-history-dialog">
        <DialogHeader>
          <DialogTitle>{asset.asset_code} — history</DialogTitle>
          <DialogDescription>{asset.name}{asset.serial_no ? ` • ${asset.serial_no}` : ""}</DialogDescription>
        </DialogHeader>

        <h4 className="text-sm font-semibold mt-1">Issue / return</h4>
        {rows === null ? <Loading /> : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-3">No issue history yet.</p>
        ) : (
          <div className="space-y-3 mb-4">
            {rows.map((h) => (
              <div key={h.id} className="border rounded-lg p-3 text-sm" data-testid={`asset-history-row-${h.id}`}>
                <div className="flex items-center justify-between">
                  <div className="font-medium">{h.employee_name}</div>
                  <div className="flex items-center gap-2">
                    {h.is_open ? (
                      <Badge variant="outline" className="bg-sky-50 border-sky-200 text-sky-800">Currently issued</Badge>
                    ) : (
                      <Badge variant="outline" className="bg-slate-50 border-slate-200 text-slate-700">Returned</Badge>
                    )}
                    <Button variant="outline" size="sm" onClick={() => downloadHandoverSlip(h.id, asset.asset_code)}
                            data-testid={`asset-history-print-${h.id}`}>
                      <Printer className="h-3.5 w-3.5 mr-1" />Print slip
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground mt-2">
                  <div>Issued: <b className="text-foreground">{fmtDate(h.issue_date)}</b></div>
                  {h.return_date && <div>Returned: <b className="text-foreground">{fmtDate(h.return_date)}</b></div>}
                  {h.expected_return_date && !h.return_date && <div>Expected: <b className="text-foreground">{fmtDate(h.expected_return_date)}</b></div>}
                  <div>Condition at issue: <b className="text-foreground">{titleCase(h.condition_on_issue)}</b></div>
                  {h.condition_on_return && <div>Condition on return: <b className="text-foreground">{titleCase(h.condition_on_return)}</b></div>}
                </div>
                {h.purpose && <div className="mt-1.5 text-xs">Purpose: {h.purpose}</div>}
                {h.issue_notes && <div className="mt-1 text-xs italic">Notes: {h.issue_notes}</div>}
                {h.return_notes && <div className="mt-1 text-xs italic">Return notes: {h.return_notes}</div>}
              </div>
            ))}
          </div>
        )}

        <h4 className="text-sm font-semibold mt-4">Movement log</h4>
        {movements === null ? <Loading /> : movements.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-3">No location changes recorded yet.</p>
        ) : (
          <div className="border rounded-md divide-y mt-1" data-testid="asset-movements-list">
            {movements.map((m) => (
              <div key={m.id} className="p-2.5 text-sm flex items-start gap-2" data-testid={`asset-movement-${m.id}`}>
                <MapPin className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div><span className="text-muted-foreground">{m.from_location || "—"}</span> → <b>{m.to_location}</b></div>
                  <div className="text-xs text-muted-foreground">{fmtDate(m.moved_at)} • {m.moved_by_name || "—"}{m.employee_name ? ` • with ${m.employee_name}` : ""}</div>
                  {m.remarks && <div className="text-xs italic">"{m.remarks}"</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveDialog({ asset, onClose, onDone }) {
  const [to_location, setToLocation] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!to_location.trim()) { toast.error("Please enter the new location"); return; }
    setSaving(true);
    try {
      await api.post(`/assets/${asset.id}/move`, { to_location: to_location.trim(), remarks: remarks || null });
      toast.success(`${asset.asset_code} moved to ${to_location.trim()}`);
      onDone();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md" data-testid="asset-move-dialog">
        <DialogHeader>
          <DialogTitle>Move {asset.asset_code}</DialogTitle>
          <DialogDescription>
            Current location: <b>{asset.location || "— (not set)"}</b>
            {asset.current_assignee_name && <> • With <b>{asset.current_assignee_name}</b></>}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <F label="New location"><Input value={to_location} onChange={(e) => setToLocation(e.target.value)} placeholder="e.g. Bhadla site / HQ – 3rd floor / Noida store" data-testid="move-location" /></F>
          <F label="Remarks (optional)"><Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Taken for commissioning" data-testid="move-remarks" /></F>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving} data-testid="move-submit">{saving ? "Saving..." : "Record move"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
