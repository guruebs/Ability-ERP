import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Search, Pencil, Layers, CheckCircle2, Ban, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { Field, Loading, EmptyState } from "@/components/erp/common";
import { FALLBACK_SEGMENT_CATEGORIES, invalidateSegmentCatalogCache } from "@/components/erp/SegmentSelect";

export default function BusinessSegmentsManager() {
  const [data, setData] = useState(null);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("all");
  const [q, setQ] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusReason, setStatusReason] = useState("");
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    code: "",
    name: "",
    category: FALLBACK_SEGMENT_CATEGORIES[0],
    description: "",
    display_order: "",
    is_active: true,
  });

  const load = useCallback(async () => {
    try {
      const r = await api.get("/segments");
      setData(r.data);
    } catch (e) {
      toast.error(errText(e, "Failed to load Business Segments"));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(
    () => (data?.categories?.length ? data.categories : FALLBACK_SEGMENT_CATEGORIES),
    [data?.categories]
  );

  const canManage = Boolean(data?.can_manage);

  const filteredItems = useMemo(() => {
    let rows = data?.items || [];
    if (categoryFilter !== "ALL") rows = rows.filter((s) => s.category === categoryFilter);
    if (statusFilter === "active") rows = rows.filter((s) => s.is_active !== false);
    if (statusFilter === "inactive") rows = rows.filter((s) => s.is_active === false);
    if (q.trim()) {
      const t = q.trim().toLowerCase();
      rows = rows.filter((s) =>
        [s.name, s.code, s.category, s.description].some((v) => String(v || "").toLowerCase().includes(t))
      );
    }
    return rows;
  }, [data?.items, categoryFilter, statusFilter, q]);

  const openNew = () => {
    setEditing(null);
    setForm({
      code: "",
      name: "",
      category: categoryFilter !== "ALL" ? categoryFilter : categories[0] || FALLBACK_SEGMENT_CATEGORIES[0],
      description: "",
      display_order: String((data?.items?.length || 0) + 1),
      is_active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (seg) => {
    setEditing(seg);
    setForm({
      code: seg.code || "",
      name: seg.name || "",
      category: seg.category || categories[0],
      description: seg.description || "",
      display_order: seg.display_order != null ? String(seg.display_order) : "",
      is_active: seg.is_active !== false,
    });
    setModalOpen(true);
  };

  const saveSegment = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error("Segment name is required");
      return;
    }
    if (!form.category) {
      toast.error("Category is required");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        category: form.category,
        description: form.description.trim(),
        display_order: form.display_order ? Number(form.display_order) : undefined,
        ...(form.code.trim() ? { code: form.code.trim() } : {}),
        is_active: Boolean(form.is_active),
      };
      if (editing) {
        await api.put(`/segments/${editing.id}`, payload);
        toast.success(`Updated segment "${payload.name}"`);
      } else {
        await api.post("/segments", payload);
        toast.success(`Added segment "${payload.name}"`);
      }
      invalidateSegmentCatalogCache();
      setModalOpen(false);
      await load();
    } catch (e2) {
      toast.error(errText(e2));
    } finally {
      setBusy(false);
    }
  };

  const confirmStatusToggle = async () => {
    if (!statusTarget) return;
    setBusy(true);
    const nextActive = statusTarget.is_active === false;
    try {
      await api.patch(`/segments/${statusTarget.id}/status`, {
        is_active: nextActive,
        reason: statusReason.trim() || (nextActive ? "Activated from System Configuration" : "Deactivated from System Configuration"),
      });
      toast.success(`Segment "${statusTarget.name}" ${nextActive ? "activated" : "deactivated"}`);
      invalidateSegmentCatalogCache();
      setStatusTarget(null);
      setStatusReason("");
      await load();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Loading text="Loading Business Segment Master…" />;

  return (
    <div className="space-y-4" data-testid="business-segments-manager">
      <div className="bg-card border rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-semibold text-base">
              <Layers className="h-4 w-4 text-primary" />
              Centralized Business Segment Master
            </div>
            <p className="text-xs text-muted-foreground mt-1 max-w-3xl">
              Single authoritative source of business segments used across Leads, Enquiries, Quotations, Sales Orders, Service, AMC, and Sales Targets.
              Historical segments cannot be deleted—deactivate segments instead to preserve reporting continuity.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="text-right mr-2">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Active / Total</div>
              <div className="text-sm font-semibold tabular-nums" data-testid="segments-counts">
                {data.active_count} / {data.total}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={load} data-testid="segments-refresh-btn">
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />Refresh
            </Button>
            {canManage && (
              <Button size="sm" onClick={openNew} data-testid="segments-add-btn">
                <Plus className="h-3.5 w-3.5 mr-1.5" />Add Segment
              </Button>
            )}
          </div>
        </div>

        {!canManage && (
          <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            View-only access. Only authorized Management or IT/Admin users can create, edit, or change segment activation status.
          </div>
        )}

        <div className="mt-4 flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search segment name, code, category…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              data-testid="segments-search-input"
            />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="md:w-72" data-testid="segments-category-filter">
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All categories ({categories.length})</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="md:w-44" data-testid="segments-status-filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active only</SelectItem>
              <SelectItem value="inactive">Inactive only</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <EmptyState icon={Layers} title="No business segments match" text="Adjust your search or category filter." />
      ) : (
        <div className="bg-card border rounded-lg overflow-x-auto" data-testid="segments-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">#</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Business Segment Name</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Status</TableHead>
                {canManage && <TableHead className="text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredItems.map((seg) => {
                const isActive = seg.is_active !== false;
                return (
                  <TableRow key={seg.id} data-testid={`segment-row-${seg.id}`} className={!isActive ? "opacity-65 bg-slate-50/40" : ""}>
                    <TableCell className="tabular-nums text-xs text-muted-foreground">{seg.display_order || seg.id}</TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">{seg.code}</TableCell>
                    <TableCell className="font-medium text-sm">{seg.name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{seg.category}</TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-[260px] truncate">{seg.description || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {isActive ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />ACTIVE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          <Ban className="h-3 w-3" />INACTIVE
                        </span>
                      )}
                    </TableCell>
                    {canManage && (
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => openEdit(seg)}
                            data-testid={`segment-edit-${seg.id}`}
                          >
                            <Pencil className="h-3 w-3 mr-1" />Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className={isActive ? "h-7 text-xs text-amber-700 border-amber-300 hover:bg-amber-50" : "h-7 text-xs text-emerald-700 border-emerald-300 hover:bg-emerald-50"}
                            onClick={() => {
                              setStatusTarget(seg);
                              setStatusReason("");
                            }}
                            data-testid={`segment-toggle-${seg.id}`}
                          >
                            {isActive ? "Deactivate" : "Activate"}
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create / Edit Segment Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="segment-form-dialog">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit Segment — ${editing.name}` : "Add Business Segment"}</DialogTitle>
            <DialogDescription>
              Maintain standardized Ability business segments without code modifications. Duplicates are prevented automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveSegment} className="space-y-3">
            <Field label="Category" required>
              <Select value={form.category} onValueChange={(v) => setForm((p) => ({ ...p, category: v }))}>
                <SelectTrigger data-testid="segment-form-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Segment Name" required>
              <Input
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Microgrid Controller Systems"
                data-testid="segment-form-name"
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Segment Code" hint="Auto-generated if left blank">
                <Input
                  value={form.code}
                  onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder="AUTO_CODE"
                  className="font-mono text-xs"
                  data-testid="segment-form-code"
                />
              </Field>
              <Field label="Display Order">
                <Input
                  type="number"
                  min="1"
                  value={form.display_order}
                  onChange={(e) => setForm((p) => ({ ...p, display_order: e.target.value }))}
                  data-testid="segment-form-order"
                />
              </Field>
            </div>
            <Field label="Description">
              <Textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="Optional scope note for sales & management"
                data-testid="segment-form-desc"
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy} data-testid="segment-form-save">
                {busy ? "Saving…" : editing ? "Save Changes" : "Create Segment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Activate / Deactivate Dialog */}
      <Dialog open={Boolean(statusTarget)} onOpenChange={(v) => !v && setStatusTarget(null)}>
        <DialogContent className="sm:max-w-md" data-testid="segment-status-dialog">
          <DialogHeader>
            <DialogTitle>
              {statusTarget?.is_active === false ? "Activate Business Segment" : "Deactivate Business Segment"}
            </DialogTitle>
            <DialogDescription>
              {statusTarget?.is_active === false
                ? `Re-enable "${statusTarget?.name}" for selection on new Leads, Enquiries, Quotations, Orders, and Targets.`
                : `Deactivating "${statusTarget?.name}" hides it from new selections while preserving all historical Leads, Orders, Invoices, and Reports.`}
            </DialogDescription>
          </DialogHeader>
          <Field label="Audit Reason (optional)">
            <Input
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder="e.g. Consolidated into Solar Automation"
              data-testid="segment-status-reason"
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setStatusTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={confirmStatusToggle}
              disabled={busy}
              variant={statusTarget?.is_active === false ? "default" : "destructive"}
              data-testid="segment-status-confirm"
            >
              {busy ? "Updating…" : statusTarget?.is_active === false ? "Confirm Activate" : "Confirm Deactivate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
