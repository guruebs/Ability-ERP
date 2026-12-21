import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Target, Plus, Save, Trash2, History, ExternalLink, Lock, BarChart3, Layers,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useMeta } from "@/lib/meta";
import { useFY } from "@/lib/fy";
import { fmtINR, fmtINRShort, fmtDateTime } from "@/lib/format";
import { PageHeader, Loading, EmptyState, StatusBadge } from "@/components/erp/common";
import { SegmentSelect } from "@/components/erp/SegmentSelect";

const FY_MONTHS = [
  { key: "m4", label: "Apr" },
  { key: "m5", label: "May" },
  { key: "m6", label: "Jun" },
  { key: "m7", label: "Jul" },
  { key: "m8", label: "Aug" },
  { key: "m9", label: "Sep" },
  { key: "m10", label: "Oct" },
  { key: "m11", label: "Nov" },
  { key: "m12", label: "Dec" },
  { key: "m1", label: "Jan" },
  { key: "m2", label: "Feb" },
  { key: "m3", label: "Mar" },
];

const DEFAULT_FYS = ["2024-25", "2025-26", "2026-27", "2027-28"];

function calcRollups(row) {
  const num = (k) => {
    const v = Number(row[k] || 0);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  };
  const q1 = num("m4") + num("m5") + num("m6");
  const q2 = num("m7") + num("m8") + num("m9");
  const q3 = num("m10") + num("m11") + num("m12");
  const q4 = num("m1") + num("m2") + num("m3");
  const annual = q1 + q2 + q3 + q4;
  return { q1, q2, q3, q4, annual };
}

function emptyDraftRow(sp, seg) {
  return {
    localKey: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    id: null,
    isNew: true,
    dirty: true,
    salesperson_id: Number(sp.id),
    salesperson_name: sp.full_name,
    business_segment_id: Number(seg.id),
    business_segment_name: seg.name,
    business_segment_category: seg.category || "",
    m4: 0, m5: 0, m6: 0, m7: 0, m8: 0, m9: 0,
    m10: 0, m11: 0, m12: 0, m1: 0, m2: 0, m3: 0,
    notes: "",
  };
}

export default function SalesTargets() {
  const { user, can } = useAuth();
  const meta = useMeta();
  const { fy: activeFy, years } = useFY();

  const fyOptions = useMemo(() => {
    const list = (years || []).map((y) => y.code).filter(Boolean);
    return list.length ? list : DEFAULT_FYS;
  }, [years]);

  const [fy, setFy] = useState("");
  useEffect(() => {
    if (!fy) setFy(activeFy || fyOptions[fyOptions.length - 2] || "2026-27");
  }, [activeFy, fyOptions, fy]);

  const [filterSp, setFilterSp] = useState("all");
  const [filterSeg, setFilterSeg] = useState("all");
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]);
  const [revisions, setRevisions] = useState([]);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  // Add allocation controls (strictly manual, zero auto-distribute)
  const [newSpId, setNewSpId] = useState("");
  const [newSegObj, setNewSegObj] = useState(null);
  const [newSegId, setNewSegId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);

  const load = useCallback(async () => {
    if (!fy) return;
    try {
      const params = { financial_year: fy };
      if (filterSp !== "all") params.salesperson_id = filterSp;
      if (filterSeg !== "all") params.business_segment_id = filterSeg;
      const [tRes, rRes] = await Promise.all([
        api.get("/sales-targets", { params }),
        api.get("/sales-targets/revisions", { params }),
      ]);
      setData(tRes.data);
      setRows(
        (tRes.data?.items || []).map((item) => ({
          ...item,
          localKey: `row-${item.id}`,
          isNew: false,
          dirty: false,
        }))
      );
      setRevisions(rRes.data?.items || []);
    } catch (e) {
      toast.error(errText(e, "Failed to load sales targets"));
    }
  }, [fy, filterSp, filterSeg]);

  useEffect(() => {
    load();
  }, [load]);

  const canManage = Boolean(data?.can_manage);

  const salespersonOptions = useMemo(() => {
    const list = (meta?.users || []).filter((u) => ["SAL", "MGT", "ITA"].includes(u.department) || true);
    return [...list].sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || "")));
  }, [meta?.users]);

  const updateMonthCell = (localKey, mKey, val) => {
    if (!canManage) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.localKey !== localKey) return r;
        return { ...r, [mKey]: val === "" ? "" : Number(val), dirty: true };
      })
    );
  };

  const addManualRow = () => {
    if (!newSpId) {
      toast.error("Select a Salesperson");
      return;
    }
    if (!newSegId || !newSegObj) {
      toast.error("Select an active Business Segment");
      return;
    }
    const exists = rows.some(
      (r) => Number(r.salesperson_id) === Number(newSpId) && Number(r.business_segment_id) === Number(newSegId)
    );
    if (exists) {
      toast.error("An entry for this Salesperson and Business Segment already exists in the table");
      return;
    }
    const sp = (meta?.users || []).find((u) => String(u.id) === String(newSpId));
    if (!sp) {
      toast.error("Selected salesperson not found");
      return;
    }
    setRows((prev) => [emptyDraftRow(sp, newSegObj), ...prev]);
    setNewSegId("");
    setNewSegObj(null);
    toast.success(`Added manual target row for ${sp.full_name} · ${newSegObj.name}. Enter monthly figures and save.`);
  };

  const dirtyRows = useMemo(() => rows.filter((r) => r.dirty || r.isNew), [rows]);

  const saveAllDirty = async () => {
    if (!canManage || dirtyRows.length === 0) return;
    setSaving(true);
    try {
      const entries = dirtyRows.map((r) => {
        const entry = {
          salesperson_id: Number(r.salesperson_id),
          business_segment_id: Number(r.business_segment_id),
          notes: r.notes || "",
          reason: reason.trim() || (r.isNew ? "Initial manual target entry" : "Manual monthly target revision"),
        };
        for (const m of FY_MONTHS) {
          const val = Number(r[m.key] === "" ? 0 : r[m.key] || 0);
          if (!Number.isFinite(val) || val < 0) {
            throw new Error(`Invalid target amount for ${m.label} (${r.salesperson_name})`);
          }
          entry[m.key] = val;
        }
        return entry;
      });
      await api.put("/sales-targets", {
        financial_year: fy,
        reason: reason.trim() || undefined,
        entries,
      });
      toast.success(`Saved ${entries.length} manual target row(s) and updated FY ${fy} totals`);
      setReason("");
      await load();
    } catch (e) {
      toast.error(errText(e, e.message || "Failed to save sales targets"));
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteRow = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.isNew) {
      setRows((prev) => prev.filter((r) => r.localKey !== deleteTarget.localKey));
      setDeleteTarget(null);
      return;
    }
    try {
      await api.delete(`/sales-targets/${deleteTarget.id}`, {
        data: { reason: reason.trim() || "Removed from Sales Targets workspace" },
      });
      toast.success("Target row removed and audited");
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(errText(e, "Failed to delete target row"));
    }
  };

  const summary = useMemo(() => {
    const sums = { m4: 0, m5: 0, m6: 0, m7: 0, m8: 0, m9: 0, m10: 0, m11: 0, m12: 0, m1: 0, m2: 0, m3: 0, q1: 0, q2: 0, q3: 0, q4: 0, annual: 0 };
    for (const r of rows) {
      for (const m of FY_MONTHS) sums[m.key] += Number(r[m.key] || 0);
      const rl = calcRollups(r);
      sums.q1 += rl.q1;
      sums.q2 += rl.q2;
      sums.q3 += rl.q3;
      sums.q4 += rl.q4;
      sums.annual += rl.annual;
    }
    return sums;
  }, [rows]);

  if (!data || !fy) return <Loading text="Loading Sales Targets…" />;

  return (
    <div className="space-y-4" data-testid="sales-targets-page">
      <PageHeader
        eyebrow="CRM &amp; Sales Targets"
        title="Sales Target Management"
        subtitle="Manually set Financial Year, Salesperson, and Business Segment monthly targets. Quarterly and Annual totals roll up automatically from monthly entries."
      >
        <Button variant="outline" asChild data-testid="st-view-dashboard-link">
          <Link to="/crm?tab=targets">
            <BarChart3 className="h-4 w-4 mr-1.5" />Attainment Dashboard
          </Link>
        </Button>
        {can("settings.view") && (
          <>
            <Button variant="outline" asChild data-testid="st-segments-link">
              <Link to="/admin/settings?tab=segments">
                <Layers className="h-4 w-4 mr-1.5" />Business Segments
              </Link>
            </Button>
            <Button variant="outline" asChild data-testid="st-legacy-targets-link">
              <Link to="/admin/settings?tab=targets">
                <ExternalLink className="h-4 w-4 mr-1.5" />System Monthly Targets
              </Link>
            </Button>
          </>
        )}
      </PageHeader>

      {!canManage && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 flex items-center gap-2" data-testid="st-readonly-banner">
          <Lock className="h-4 w-4 text-slate-500 shrink-0" />
          <span>
            Viewing targets assigned to <b>{user?.full_name}</b>. Only Management or Sales Head can create, revise, or delete targets.
          </span>
        </div>
      )}

      {/* Filter & FY Bar */}
      <div className="bg-card border rounded-lg p-3 flex flex-wrap gap-3 items-center justify-between">
        <div className="flex flex-wrap gap-2 items-center">
          <Select value={fy} onValueChange={setFy}>
            <SelectTrigger className="w-36" data-testid="st-fy-select"><SelectValue /></SelectTrigger>
            <SelectContent>
              {fyOptions.map((c) => <SelectItem key={c} value={c}>FY {c}</SelectItem>)}
            </SelectContent>
          </Select>

          {canManage && (
            <Select value={filterSp} onValueChange={setFilterSp}>
              <SelectTrigger className="w-52" data-testid="st-sp-filter"><SelectValue placeholder="All salespersons" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All salespersons</SelectItem>
                {salespersonOptions.map((u) => (
                  <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="w-60">
            <SegmentSelect
              valueType="id"
              includeAll
              allowInactive
              value={filterSeg}
              onValueChange={setFilterSeg}
              testId="st-segment-filter"
            />
          </div>
        </div>

        {canManage && dirtyRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-64 h-9 text-xs"
              placeholder="Revision reason (optional audit note)…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="st-revision-reason"
            />
            <Button onClick={saveAllDirty} disabled={saving} data-testid="st-save-btn">
              <Save className="h-4 w-4 mr-1.5" />
              {saving ? "Saving…" : `Save ${dirtyRows.length} Change${dirtyRows.length > 1 ? "s" : ""}`}
            </Button>
          </div>
        )}
      </div>

      {/* KPI Strip: Annual + Q1..Q4 */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="st-summary-strip">
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Annual Target (FY {fy})</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-primary" data-testid="st-annual-total">{fmtINRShort(summary.annual)}</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">{fmtINR(summary.annual)}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Q1 (Apr–Jun)</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(summary.q1)}</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">{fmtINR(summary.q1)}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Q2 (Jul–Sep)</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(summary.q2)}</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">{fmtINR(summary.q2)}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Q3 (Oct–Dec)</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(summary.q3)}</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">{fmtINR(summary.q3)}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Q4 (Jan–Mar)</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{fmtINRShort(summary.q4)}</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">{fmtINR(summary.q4)}</div>
        </div>
      </div>

      {/* Manual Row Adder (Management / Sales Head only) */}
      {canManage && (
        <div className="bg-card border rounded-lg p-3 flex flex-wrap gap-2.5 items-center" data-testid="st-add-row-bar">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 mr-1 flex items-center gap-1.5">
            <Target className="h-3.5 w-3.5 text-primary" />Add Manual Target Row:
          </div>
          <Select value={newSpId} onValueChange={setNewSpId}>
            <SelectTrigger className="w-56 h-9" data-testid="st-add-sp-select"><SelectValue placeholder="Select salesperson…" /></SelectTrigger>
            <SelectContent className="max-h-72">
              {salespersonOptions.map((u) => (
                <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="w-64">
            <SegmentSelect
              valueType="id"
              activeOnly
              value={newSegId}
              onValueChange={setNewSegId}
              onSelectSegment={setNewSegObj}
              placeholder="Select Business Segment…"
              testId="st-add-segment-select"
            />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={addManualRow} data-testid="st-add-row-btn">
            <Plus className="h-4 w-4 mr-1" />Add Row
          </Button>
          <span className="text-xs text-muted-foreground ml-auto">
            All monthly figures are entered manually in INR.
          </span>
        </div>
      )}

      {/* Matrix Table */}
      <div className="bg-card border rounded-lg overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={Target}
              title="No manual targets entered for this selection"
              text={canManage ? "Add a Salesperson and Business Segment row above to enter monthly targets manually." : "No targets have been assigned to you for this financial year."}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table data-testid="st-matrix-table">
              <TableHeader>
                <TableRow className="bg-slate-50">
                  <TableHead className="min-w-[160px] sticky left-0 bg-slate-50 z-10">Salesperson</TableHead>
                  <TableHead className="min-w-[190px]">Business Segment</TableHead>
                  {FY_MONTHS.map((m) => (
                    <TableHead key={m.key} className="text-right min-w-[96px]">{m.label}</TableHead>
                  ))}
                  <TableHead className="text-right whitespace-nowrap bg-slate-100/70">Q1</TableHead>
                  <TableHead className="text-right whitespace-nowrap bg-slate-100/70">Q2</TableHead>
                  <TableHead className="text-right whitespace-nowrap bg-slate-100/70">Q3</TableHead>
                  <TableHead className="text-right whitespace-nowrap bg-slate-100/70">Q4</TableHead>
                  <TableHead className="text-right whitespace-nowrap font-semibold bg-teal-50/70 text-teal-900">Annual Total</TableHead>
                  {canManage && <TableHead className="w-10" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const rl = calcRollups(r);
                  return (
                    <TableRow key={r.localKey} className={r.dirty ? "bg-amber-50/30" : ""} data-testid={`st-row-${r.id || r.localKey}`}>
                      <TableCell className="sticky left-0 bg-card z-10 font-medium text-xs whitespace-nowrap">
                        <div>{r.salesperson_name}</div>
                        <div className="text-[10px] text-muted-foreground">{r.salesperson_department || ""}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-medium">{r.business_segment_name}</div>
                        <div className="text-[10px] text-muted-foreground">{r.business_segment_category}</div>
                      </TableCell>
                      {FY_MONTHS.map((m) => (
                        <TableCell key={m.key} className="p-1.5 text-right">
                          {canManage ? (
                            <Input
                              type="number"
                              min="0"
                              step="any"
                              className="h-8 w-24 text-right tabular-nums text-xs px-2 ml-auto"
                              value={r[m.key] ?? 0}
                              onChange={(e) => updateMonthCell(r.localKey, m.key, e.target.value)}
                              data-testid={`st-cell-${r.id || "new"}-${m.key}`}
                            />
                          ) : (
                            <span className="tabular-nums text-xs">{fmtINR(r[m.key] || 0)}</span>
                          )}
                        </TableCell>
                      ))}
                      <TableCell className="text-right tabular-nums text-xs bg-slate-50/60 whitespace-nowrap">{fmtINRShort(rl.q1)}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs bg-slate-50/60 whitespace-nowrap">{fmtINRShort(rl.q2)}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs bg-slate-50/60 whitespace-nowrap">{fmtINRShort(rl.q3)}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs bg-slate-50/60 whitespace-nowrap">{fmtINRShort(rl.q4)}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-semibold bg-teal-50/40 text-teal-900 whitespace-nowrap" data-testid={`st-row-annual-${r.id || r.localKey}`}>
                        {fmtINR(rl.annual)}
                      </TableCell>
                      {canManage && (
                        <TableCell>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-slate-400 hover:text-red-600"
                            onClick={() => setDeleteTarget(r)}
                            title="Delete target row"
                            data-testid={`st-delete-${r.id || r.localKey}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
                {/* Column Totals */}
                <TableRow className="bg-slate-100/80 font-semibold border-t-2">
                  <TableCell className="sticky left-0 bg-slate-100 z-10 text-xs uppercase tracking-wide" colSpan={2}>
                    Total ({rows.length} row{rows.length === 1 ? "" : "s"})
                  </TableCell>
                  {FY_MONTHS.map((m) => (
                    <TableCell key={m.key} className="text-right tabular-nums text-xs whitespace-nowrap">
                      {fmtINRShort(summary[m.key])}
                    </TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">{fmtINRShort(summary.q1)}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">{fmtINRShort(summary.q2)}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">{fmtINRShort(summary.q3)}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">{fmtINRShort(summary.q4)}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs text-teal-900 whitespace-nowrap">{fmtINR(summary.annual)}</TableCell>
                  {canManage && <TableCell />}
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Immutable Revision Audit History */}
      <div className="bg-card border rounded-lg overflow-hidden" data-testid="st-revisions-panel">
        <div className="px-4 py-3 border-b bg-slate-50 flex items-center justify-between">
          <div className="font-semibold text-sm flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />Target Revision Audit History (FY {fy})
          </div>
          <span className="text-xs text-muted-foreground">{revisions.length} event(s)</span>
        </div>
        {revisions.length === 0 ? (
          <div className="p-4 text-xs text-muted-foreground">No target entries or revisions recorded for FY {fy} yet.</div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time (IST)</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Salesperson</TableHead>
                  <TableHead>Business Segment</TableHead>
                  <TableHead className="text-right">Previous Annual</TableHead>
                  <TableHead className="text-right">New Annual</TableHead>
                  <TableHead>Changed By</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {revisions.map((rev) => (
                  <TableRow key={rev.id} data-testid={`st-rev-${rev.id}`}>
                    <TableCell className="text-xs whitespace-nowrap">{fmtDateTime(rev.created_at)}</TableCell>
                    <TableCell><StatusBadge status={rev.action} /></TableCell>
                    <TableCell className="text-xs font-medium">{rev.salesperson_name}</TableCell>
                    <TableCell className="text-xs">{rev.business_segment_name}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{fmtINR(rev.previous_annual_target)}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs font-semibold">{fmtINR(rev.new_annual_target)}</TableCell>
                    <TableCell className="text-xs">{rev.changed_by_name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{rev.reason || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent data-testid="st-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete sales target entry?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes {deleteTarget?.salesperson_name} — {deleteTarget?.business_segment_name} for FY {fy} and logs a DELETE entry in the revision audit trail.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteRow} className="bg-red-600 hover:bg-red-700" data-testid="st-confirm-delete">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
