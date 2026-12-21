import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/erp/common";
import { api, errText } from "@/lib/api";
import { fmtDate } from "@/lib/format";

const today = () => new Date().toISOString().slice(0, 10);
const NONE = "__none__";

/** Compact progress bar used on job rows, SO lines and released work orders. */
export function ProgressMeter({ pct, date, className = "" }) {
  if (pct === null || pct === undefined) {
    return <span className={`text-xs text-muted-foreground ${className}`}>No progress logged</span>;
  }
  return (
    <div className={`min-w-[120px] ${className}`} data-testid="progress-meter">
      <div className="flex items-center justify-between text-xs mb-0.5">
        <span className="font-semibold tabular">{Math.round(pct)}%</span>
        {date && <span className="text-muted-foreground">{fmtDate(date)}</span>}
      </div>
      <Progress value={pct} className="h-1.5" />
    </div>
  );
}

/** Production logs today's percent-done (and notes) for one job card. */
export function JobProgressDialog({ job, open, onOpenChange, onSaved }) {
  const [f, setF] = useState({});
  const [hist, setHist] = useState(null);
  const [canEnter, setCanEnter] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!job) return;
    try {
      const r = await api.get("/production-dashboard/progress", { params: { job_id: job.id } });
      setHist(r.data.items || []); setCanEnter(!!r.data.can_enter);
    } catch (e) { setHist([]); setCanEnter(false); toast.error(errText(e)); }
  }, [job]);

  useEffect(() => {
    if (!open || !job) return;
    setF({ entry_date: today(), progress_pct: job.progress_pct ?? "", units_completed: "", stage_label: "", manpower: "", remarks: "", issues: "" });
    setHist(null); load();
  }, [open, job, load]);

  const save = async (e) => {
    e.preventDefault();
    const pct = f.progress_pct === "" ? null : Number(f.progress_pct);
    if (pct !== null && (Number.isNaN(pct) || pct < 0 || pct > 100)) { toast.error("Progress must be between 0 and 100%"); return; }
    setBusy(true);
    try {
      await api.post("/production-dashboard/progress", {
        job_id: job.id, entry_date: f.entry_date || null, progress_pct: pct,
        units_completed: f.units_completed === "" ? 0 : Number(f.units_completed),
        stage_label: f.stage_label || null, manpower: f.manpower === "" ? null : Number(f.manpower),
        remarks: f.remarks || null, issues: f.issues || null,
      });
      toast.success(`Progress saved for ${job.job_no}`);
      onSaved?.(); onOpenChange(false);
    } catch (e2) { toast.error(errText(e2)); }
    finally { setBusy(false); }
  };

  const stages = (job?.stages || []).map((s) => s.label);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" data-testid="job-progress-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><TrendingUp className="h-4 w-4 text-primary" />Daily progress - {job?.job_no}</DialogTitle>
          <DialogDescription>{job?.title}{job?.order_no ? ` · ${job.order_no}` : ""}. The latest % shows on the sales order line and the Released Work Orders list.</DialogDescription>
        </DialogHeader>
        {canEnter ? (
          <form onSubmit={save} className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Field label="Date" required><Input type="date" value={f.entry_date || ""} max={today()} onChange={(e) => setF({ ...f, entry_date: e.target.value })} data-testid="jp-date" /></Field>
            <Field label="Overall done %"><Input type="number" min="0" max="100" step="1" value={f.progress_pct} onChange={(e) => setF({ ...f, progress_pct: e.target.value })} data-testid="jp-pct" /></Field>
            <Field label="Units completed today"><Input type="number" min="0" step="any" value={f.units_completed} onChange={(e) => setF({ ...f, units_completed: e.target.value })} data-testid="jp-units" /></Field>
            <Field label="Manpower"><Input type="number" min="0" value={f.manpower} onChange={(e) => setF({ ...f, manpower: e.target.value })} data-testid="jp-manpower" /></Field>
            <Field label="Stage" className="col-span-2">
              <Select value={f.stage_label || NONE} onValueChange={(v) => setF({ ...f, stage_label: v === NONE ? "" : v })}>
                <SelectTrigger data-testid="jp-stage"><SelectValue placeholder="Stage worked on" /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>Not specified</SelectItem>{stages.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Work done" className="col-span-2"><Input value={f.remarks} maxLength={500} onChange={(e) => setF({ ...f, remarks: e.target.value })} placeholder="e.g. Busbar fitting done" data-testid="jp-remarks" /></Field>
            <Field label="Issues / hold-ups" className="col-span-2 md:col-span-4"><Textarea rows={2} value={f.issues} maxLength={500} onChange={(e) => setF({ ...f, issues: e.target.value })} placeholder="e.g. Waiting for MCCB from Store" data-testid="jp-issues" /></Field>
            <DialogFooter className="col-span-2 md:col-span-4">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" disabled={busy} data-testid="jp-save">{busy ? "Saving…" : "Save progress"}</Button>
            </DialogFooter>
          </form>
        ) : hist !== null && (
          <div className="text-sm text-muted-foreground border rounded-md p-3">Only Production (or Admin) can log progress. You can see the history below.</div>
        )}
        <div className="mt-2">
          <div className="text-xs font-semibold text-muted-foreground mb-1">Recent entries</div>
          <div className="max-h-56 overflow-auto border rounded-md divide-y" data-testid="jp-history">
            {hist === null && <div className="p-3 text-sm text-muted-foreground">Loading…</div>}
            {hist && hist.length === 0 && <div className="p-3 text-sm text-muted-foreground">No progress logged yet.</div>}
            {(hist || []).map((h) => (
              <div key={h.id} className="px-3 py-2 text-xs grid grid-cols-[90px_60px_1fr_auto] gap-2 items-start">
                <span className="tabular">{fmtDate(h.entry_date)}</span>
                <span className="font-semibold tabular">{h.progress_pct !== null && h.progress_pct !== undefined ? `${Math.round(h.progress_pct)}%` : "—"}</span>
                <span>{[h.stage_label, h.remarks, h.units_completed ? `${h.units_completed} unit(s)` : null].filter(Boolean).join(" · ") || "—"}{h.issues && <span className="block text-amber-700">Issue: {h.issues}</span>}</span>
                <span className="text-muted-foreground whitespace-nowrap">{h.created_by_name || ""}</span>
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
