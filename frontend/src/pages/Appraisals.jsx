import React, { useCallback, useEffect, useState } from "react";
import { Plus, Target, Star, Users, Check, Edit3, Trash2, SendHorizontal, FileCheck2, Lock, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";
import { useAuth } from "@/lib/auth";

const STATUS_BADGE = {
  DRAFT: "bg-slate-50 border-slate-200 text-slate-700",
  SELF_SUBMITTED: "bg-sky-50 border-sky-200 text-sky-800",
  MANAGER_REVIEWED: "bg-amber-50 border-amber-200 text-amber-800",
  FINALIZED: "bg-emerald-50 border-emerald-200 text-emerald-800",
};

function titleCase(s) {
  return (s || "").toLowerCase().split("_").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
}

async function downloadAppraisalReport(formId, empCode, cycleCode) {
  try {
    const resp = await api.get(`/appraisals/forms/${formId}/report.pdf`, { responseType: "blob" });
    const blob = new Blob([resp.data], { type: "application/pdf" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Appraisal-${empCode || formId}-${cycleCode || ""}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
    window.URL.revokeObjectURL(url);
    toast.success("Report downloaded");
  } catch (e) { toast.error(errText(e)); }
}

export default function Appraisals() {
  const [tab, setTab] = useState("team");
  const [cycles, setCycles] = useState(null);
  const [forms, setForms] = useState(null);
  const [opts, setOpts] = useState({ periods: [], recommendations: [], is_hr: false });
  const [newCycle, setNewCycle] = useState(false);
  const [openForm, setOpenForm] = useState(null);

  const loadCycles = useCallback(async () => {
    try { const r = await api.get("/appraisals/cycles"); setCycles(r.data); }
    catch (e) { toast.error(errText(e)); setCycles([]); }
  }, []);
  const loadForms = useCallback(async () => {
    try {
      const scope = tab === "mine" ? "mine" : tab === "team" ? "team" : "all";
      const r = await api.get("/appraisals/forms", { params: { scope } });
      setForms(r.data);
    } catch (e) { toast.error(errText(e)); setForms([]); }
  }, [tab]);

  useEffect(() => { api.get("/appraisals/options").then((r) => setOpts(r.data)).catch(() => {}); loadCycles(); }, [loadCycles]);
  useEffect(() => { loadForms(); }, [loadForms]);

  return (
    <div data-testid="appraisals-page">
      <PageHeader eyebrow="Human Resources" title="Performance appraisals"
        subtitle="Run appraisal cycles, let employees self-review, managers rate, and HR finalise outcomes.">
        {opts.is_hr && (
          <Button onClick={() => setNewCycle(true)} data-testid="appr-new-cycle">
            <Plus className="h-4 w-4 mr-1.5" />New cycle
          </Button>
        )}
      </PageHeader>

      {/* Cycles overview */}
      {opts.is_hr && (
        <div className="mb-6">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">Cycles</h2>
          {cycles === null ? <Loading /> : cycles.length === 0 ? (
            <div className="bg-card border rounded-lg p-6 text-center text-sm text-muted-foreground">No cycles yet.</div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {cycles.map((c) => (
                <CycleCard key={c.id} cycle={c} onGenerate={async () => {
                  try {
                    const r = await api.post(`/appraisals/cycles/${c.id}/generate-forms`);
                    toast.success(`Created ${r.data.created} new form(s)`);
                    loadCycles(); loadForms();
                  } catch (e) { toast.error(errText(e)); }
                }} onClose={async () => {
                  if (!window.confirm(`Close cycle '${c.name}'? All forms must be finalised first.`)) return;
                  try { await api.post(`/appraisals/cycles/${c.id}/close`); toast.success("Cycle closed"); loadCycles(); }
                  catch (e) { toast.error(errText(e)); }
                }} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Forms tabs */}
      <Tabs value={tab} onValueChange={setTab} data-testid="appr-forms-tabs">
        <TabsList>
          <TabsTrigger value="team"><Users className="h-3.5 w-3.5 mr-1" />My team</TabsTrigger>
          <TabsTrigger value="mine"><Star className="h-3.5 w-3.5 mr-1" />My appraisal</TabsTrigger>
          {opts.is_hr && <TabsTrigger value="all"><FileCheck2 className="h-3.5 w-3.5 mr-1" />All (HR)</TabsTrigger>}
        </TabsList>

        <TabsContent value={tab} className="mt-3">
          {forms === null ? <Loading /> : forms.length === 0 ? (
            <div className="bg-card border rounded-lg p-10 text-center text-sm text-muted-foreground">
              No appraisal forms in this view yet.
            </div>
          ) : (
            <div className="bg-card border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Cycle</th>
                  <th className="px-4 py-2.5">Manager</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Rating</th>
                  <th className="px-4 py-2.5"></th>
                </tr></thead>
                <tbody>
                  {forms.map((f) => (
                    <tr key={f.id} className="border-t hover:bg-muted/30" data-testid={`appr-row-${f.id}`}>
                      <td className="px-4 py-2.5"><div className="font-medium">{f.employee_name}</div><div className="text-xs text-muted-foreground">{f.designation}</div></td>
                      <td className="px-4 py-2.5 text-xs"><div className="font-mono">{f.cycle_code}</div><div className="text-muted-foreground">{f.cycle_name}</div></td>
                      <td className="px-4 py-2.5 text-xs">{f.reporting_to_name || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-4 py-2.5"><Badge variant="outline" className={STATUS_BADGE[f.status]}>{titleCase(f.status)}</Badge></td>
                      <td className="px-4 py-2.5 text-right text-xs">{f.final_rating || (f.manager_overall_rating ? `${f.manager_overall_rating}/5` : <span className="text-muted-foreground">—</span>)}</td>
                      <td className="px-4 py-2.5 text-right"><Button variant="ghost" size="sm" onClick={() => setOpenForm(f)} data-testid={`appr-open-${f.id}`}>Open</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {newCycle && <NewCycleDialog opts={opts} onClose={() => setNewCycle(false)} onSaved={() => { setNewCycle(false); loadCycles(); }} />}
      {openForm && (
        <FormDialog form={openForm} opts={opts} isHr={opts.is_hr}
                    onClose={() => setOpenForm(null)}
                    onChanged={() => { loadForms(); }} />
      )}
    </div>
  );
}

function CycleCard({ cycle, onGenerate, onClose }) {
  const bs = cycle.by_status || {};
  return (
    <div className="bg-card border rounded-lg p-4" data-testid={`appr-cycle-${cycle.id}`}>
      <div className="flex items-start justify-between">
        <div>
          <div className="text-xs font-mono text-muted-foreground">{cycle.code}</div>
          <div className="font-semibold">{cycle.name}</div>
          <div className="text-xs text-muted-foreground">{titleCase(cycle.period)} • {fmtDate(cycle.start_date)} → {fmtDate(cycle.end_date)}</div>
        </div>
        <Badge variant="outline" className={cycle.status === "OPEN" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-slate-50 border-slate-200 text-slate-600"}>{cycle.status}</Badge>
      </div>
      <div className="text-xs mt-2 space-y-1">
        <div>Total forms: <b>{cycle.total_forms}</b></div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(bs).map(([k, v]) => (
            <Badge key={k} variant="outline" className={STATUS_BADGE[k] || ""}>{titleCase(k)}: {v}</Badge>
          ))}
        </div>
      </div>
      <div className="flex gap-2 mt-3">
        {cycle.status === "OPEN" && <Button size="sm" variant="outline" onClick={onGenerate} data-testid={`appr-generate-${cycle.id}`}><SendHorizontal className="h-3.5 w-3.5 mr-1" />Generate forms</Button>}
        {cycle.status === "OPEN" && <Button size="sm" variant="outline" onClick={onClose} data-testid={`appr-close-${cycle.id}`}><Lock className="h-3.5 w-3.5 mr-1" />Close</Button>}
      </div>
    </div>
  );
}

function NewCycleDialog({ opts, onClose, onSaved }) {
  const [form, setForm] = useState({
    code: "", name: "", period: "ANNUAL",
    start_date: "", end_date: "", self_review_due: "", manager_review_due: "",
    description: "",
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    if (!form.code || !form.name || !form.start_date || !form.end_date) { toast.error("Code, name, start and end are required"); return; }
    setSaving(true);
    try {
      const body = { ...form };
      ["self_review_due", "manager_review_due"].forEach((k) => { if (!body[k]) body[k] = null; });
      await api.post("/appraisals/cycles", body);
      toast.success("Cycle created");
      onSaved();
    } catch (e) { toast.error(errText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-xl" data-testid="appr-cycle-dialog">
        <DialogHeader>
          <DialogTitle>New appraisal cycle</DialogTitle>
          <DialogDescription>Set the period and dates. After saving, click "Generate forms" to create one form per active employee.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <F label="Code"><Input value={form.code} onChange={(e) => set("code", e.target.value.toUpperCase())} placeholder="e.g. FY26-ANNUAL" data-testid="cycle-code" /></F>
          <F label="Period">
            <Select value={form.period} onValueChange={(v) => set("period", v)}>
              <SelectTrigger data-testid="cycle-period"><SelectValue /></SelectTrigger>
              <SelectContent>{opts.periods.map((p) => <SelectItem key={p} value={p}>{titleCase(p)}</SelectItem>)}</SelectContent>
            </Select>
          </F>
          <F label="Name" span><Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Annual appraisal FY26" data-testid="cycle-name" /></F>
          <F label="Start date"><Input type="date" value={form.start_date} onChange={(e) => set("start_date", e.target.value)} data-testid="cycle-start" /></F>
          <F label="End date"><Input type="date" value={form.end_date} onChange={(e) => set("end_date", e.target.value)} data-testid="cycle-end" /></F>
          <F label="Self-review due"><Input type="date" value={form.self_review_due} onChange={(e) => set("self_review_due", e.target.value)} data-testid="cycle-self-due" /></F>
          <F label="Manager review due"><Input type="date" value={form.manager_review_due} onChange={(e) => set("manager_review_due", e.target.value)} data-testid="cycle-mgr-due" /></F>
          <F label="Description" span><Textarea rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} data-testid="cycle-desc" /></F>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving} data-testid="cycle-save">{saving ? "Saving..." : "Create cycle"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FormDialog({ form: initial, opts, isHr, onClose, onChanged, forceSelfMode = false }) {
  const [f, setF] = useState(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try { const r = await api.get(`/appraisals/forms/${initial.id}`); setF(r.data); }
    catch (e) { toast.error(errText(e)); }
  }, [initial.id]);
  useEffect(() => { load(); }, [load]);

  if (!f) return <Dialog open onOpenChange={onClose}><DialogContent><Loading /></DialogContent></Dialog>;

  const isSelfEditable = f.status === "DRAFT";
  const isMgrEditable = f.status === "SELF_SUBMITTED";
  const isFinalizable = isHr && f.status === "MANAGER_REVIEWED";

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="appr-form-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            {f.employee_name}
            <Badge variant="outline" className={STATUS_BADGE[f.status]}>{titleCase(f.status)}</Badge>
          </DialogTitle>
          <DialogDescription>
            {f.cycle_name} ({f.cycle_code}) • {fmtDate(f.cycle_start)} → {fmtDate(f.cycle_end)}
            {f.reporting_to_name && <> • reports to <b>{f.reporting_to_name}</b></>}
          </DialogDescription>
        </DialogHeader>

        {/* Goals */}
        <section className="mb-5">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Target className="h-4 w-4" />Goals / KRAs</h3>
            {(isSelfEditable || isMgrEditable || (isHr && f.status === "DRAFT")) && (
              <AddGoalButton form={f} onDone={load} />
            )}
          </div>
          {(!f.goals || f.goals.length === 0) ? (
            <div className="border rounded-md p-4 text-sm text-muted-foreground text-center">
              No goals yet. The reporting manager / HR should add 3–5 KRAs before the self-review.
            </div>
          ) : (
            <div className="space-y-2">
              {f.goals.map((g) => (
                <GoalRow key={g.id} form={f} goal={g} isHr={isHr} isSelfMode={isSelfEditable || forceSelfMode}
                         isMgrMode={isMgrEditable || isHr}
                         onDone={load} />
              ))}
              <div className="text-xs text-muted-foreground text-right">
                Total weight: <b>{f.goals.reduce((a, x) => a + (x.weight || 0), 0)}%</b>
              </div>
            </div>
          )}
        </section>

        {/* Self review free-text */}
        <section className="mb-5">
          <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Star className="h-4 w-4" />Self review</h3>
          <SelfTextSection form={f} editable={isSelfEditable || forceSelfMode} onSaved={load} />
        </section>

        {/* Manager review */}
        {(f.status !== "DRAFT" || isMgrEditable) && (
          <section className="mb-5">
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Users className="h-4 w-4" />Manager review</h3>
            <ManagerTextSection form={f} editable={isMgrEditable || (isHr && f.status === "SELF_SUBMITTED")} opts={opts} onSaved={load} />
          </section>
        )}

        {/* HR finalise */}
        {(isHr && f.status === "MANAGER_REVIEWED") && (
          <section className="mb-5 border-t pt-4">
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><FileCheck2 className="h-4 w-4" />Finalise</h3>
            <HrFinalizeSection form={f} onDone={() => { onChanged(); load(); }} />
          </section>
        )}

        {f.status === "FINALIZED" && (
          <section className="mb-5 border-t pt-4 bg-emerald-50 border-emerald-200 border rounded-md p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold mb-1 text-emerald-800">Finalised</h3>
                <div className="text-sm">Rating: <b>{f.final_rating}</b> • Score: <b>{f.final_score}/5</b></div>
                {f.hr_comments && <div className="text-xs italic mt-1">"{f.hr_comments}"</div>}
              </div>
              <Button variant="outline" size="sm" onClick={() => downloadAppraisalReport(f.id, f.employee_code, f.cycle_code)}
                      data-testid="appr-download-report">
                <Download className="h-4 w-4 mr-1.5" />Download report
              </Button>
            </div>
          </section>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <div className="flex-1" />
          {isSelfEditable && !isHr && (
            <Button onClick={async () => {
              try { await api.post(`/appraisals/forms/${f.id}/submit-self`); toast.success("Submitted to your manager"); onChanged(); load(); }
              catch (e) { toast.error(errText(e)); }
            }} data-testid="appr-submit-self"><SendHorizontal className="h-4 w-4 mr-1" />Submit self-review</Button>
          )}
          {isMgrEditable && (
            <Button onClick={async () => {
              try { await api.post(`/appraisals/forms/${f.id}/submit-manager`); toast.success("Submitted to HR"); onChanged(); load(); }
              catch (e) { toast.error(errText(e)); }
            }} data-testid="appr-submit-mgr"><SendHorizontal className="h-4 w-4 mr-1" />Submit manager review</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AddGoalButton({ form, onDone }) {
  const [open, setOpen] = useState(false);
  const [g, setG] = useState({ title: "", description: "", weight: 20 });
  const save = async () => {
    try {
      await api.post(`/appraisals/forms/${form.id}/goals`, { ...g, weight: Number(g.weight || 0) });
      toast.success("Goal added");
      setOpen(false); setG({ title: "", description: "", weight: 20 });
      onDone();
    } catch (e) { toast.error(errText(e)); }
  };
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid={`appr-add-goal-${form.id}`}><Plus className="h-3.5 w-3.5 mr-1" />Add goal</Button>
      {open && (
        <Dialog open onOpenChange={() => setOpen(false)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Add a goal</DialogTitle><DialogDescription>Keep each goal specific and measurable.</DialogDescription></DialogHeader>
            <div className="grid gap-3">
              <F label="Title"><Input value={g.title} onChange={(e) => setG({ ...g, title: e.target.value })} data-testid="goal-title" /></F>
              <F label="Description (optional)"><Textarea rows={2} value={g.description} onChange={(e) => setG({ ...g, description: e.target.value })} data-testid="goal-desc" /></F>
              <F label="Weight (% of total)"><Input type="number" min="0" max="100" step="5" value={g.weight} onChange={(e) => setG({ ...g, weight: e.target.value })} data-testid="goal-weight" /></F>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button onClick={save} data-testid="goal-save">Add</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function GoalRow({ form, goal, isHr, isSelfMode, isMgrMode, onDone }) {
  const [selfScore, setSelfScore] = useState(goal.self_score ?? "");
  const [selfComment, setSelfComment] = useState(goal.self_comment || "");
  const [mgrScore, setMgrScore] = useState(goal.manager_score ?? "");
  const [mgrComment, setMgrComment] = useState(goal.manager_comment || "");

  const saveSelf = async () => {
    try {
      await api.put(`/appraisals/forms/${form.id}/goals/${goal.id}/self-score`,
        { self_score: Number(selfScore), self_comment: selfComment });
      toast.success("Self score saved");
      onDone();
    } catch (e) { toast.error(errText(e)); }
  };
  const saveMgr = async () => {
    try {
      await api.put(`/appraisals/forms/${form.id}/goals/${goal.id}/manager-score`,
        { manager_score: Number(mgrScore), manager_comment: mgrComment });
      toast.success("Manager score saved");
      onDone();
    } catch (e) { toast.error(errText(e)); }
  };
  const remove = async () => {
    if (!window.confirm("Delete this goal?")) return;
    try { await api.delete(`/appraisals/forms/${form.id}/goals/${goal.id}`); toast.success("Goal removed"); onDone(); }
    catch (e) { toast.error(errText(e)); }
  };

  return (
    <div className="border rounded-md p-3 text-sm" data-testid={`goal-row-${goal.id}`}>
      <div className="flex items-start justify-between">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{goal.title} <span className="text-xs font-normal text-muted-foreground">({goal.weight}%)</span></div>
          {goal.description && <div className="text-xs text-muted-foreground">{goal.description}</div>}
        </div>
        {(form.status === "DRAFT" || form.status === "SELF_SUBMITTED") && (isHr || isMgrMode) && (
          <Button variant="ghost" size="sm" className="text-red-600" onClick={remove} data-testid={`goal-delete-${goal.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>
        )}
      </div>

      <div className="grid sm:grid-cols-2 gap-3 mt-3">
        <div>
          <Label className="text-xs text-muted-foreground">Self score (1-5)</Label>
          {isSelfMode ? (
            <div className="flex gap-2 mt-1">
              <Input type="number" min="1" max="5" step="0.5" value={selfScore} onChange={(e) => setSelfScore(e.target.value)} className="w-24" data-testid={`goal-self-${goal.id}`} />
              <Input value={selfComment} onChange={(e) => setSelfComment(e.target.value)} placeholder="Short note" />
              <Button size="sm" variant="outline" onClick={saveSelf}>Save</Button>
            </div>
          ) : (
            <div className="text-sm mt-1">{goal.self_score != null ? <b>{goal.self_score}/5</b> : <span className="text-muted-foreground">—</span>}{goal.self_comment && <span className="text-xs text-muted-foreground block italic">"{goal.self_comment}"</span>}</div>
          )}
        </div>
        <div>
          <Label className="text-xs text-muted-foreground">Manager score (1-5)</Label>
          {isMgrMode && form.status === "SELF_SUBMITTED" ? (
            <div className="flex gap-2 mt-1">
              <Input type="number" min="1" max="5" step="0.5" value={mgrScore} onChange={(e) => setMgrScore(e.target.value)} className="w-24" data-testid={`goal-mgr-${goal.id}`} />
              <Input value={mgrComment} onChange={(e) => setMgrComment(e.target.value)} placeholder="Short note" />
              <Button size="sm" variant="outline" onClick={saveMgr}>Save</Button>
            </div>
          ) : (
            <div className="text-sm mt-1">{goal.manager_score != null ? <b>{goal.manager_score}/5</b> : <span className="text-muted-foreground">—</span>}{goal.manager_comment && <span className="text-xs text-muted-foreground block italic">"{goal.manager_comment}"</span>}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function SelfTextSection({ form, editable, onSaved }) {
  const [v, setV] = useState({
    highlights: form.self_highlights || "", challenges: form.self_challenges || "",
    development: form.self_development || "",
  });
  const save = async () => {
    try { await api.put(`/appraisals/forms/${form.id}/self`, v); toast.success("Saved"); onSaved(); }
    catch (e) { toast.error(errText(e)); }
  };
  if (!editable) {
    return (
      <div className="grid gap-2 text-sm">
        <ReadBlock label="Highlights" value={form.self_highlights} />
        <ReadBlock label="Challenges" value={form.self_challenges} />
        <ReadBlock label="Development goals" value={form.self_development} />
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <F label="Key achievements / highlights"><Textarea rows={3} value={v.highlights} onChange={(e) => setV({ ...v, highlights: e.target.value })} data-testid="self-highlights" /></F>
      <F label="Challenges you faced"><Textarea rows={3} value={v.challenges} onChange={(e) => setV({ ...v, challenges: e.target.value })} data-testid="self-challenges" /></F>
      <F label="What you want to learn / grow into"><Textarea rows={3} value={v.development} onChange={(e) => setV({ ...v, development: e.target.value })} data-testid="self-development" /></F>
      <div className="flex justify-end"><Button size="sm" variant="outline" onClick={save} data-testid="self-save">Save</Button></div>
    </div>
  );
}

function ManagerTextSection({ form, editable, opts, onSaved }) {
  const [v, setV] = useState({
    strengths: form.manager_strengths || "", improvements: form.manager_improvements || "",
    recommendation: form.manager_recommendation || "", overall_rating: form.manager_overall_rating ?? "",
  });
  const save = async () => {
    try {
      const body = { ...v, overall_rating: v.overall_rating === "" ? null : Number(v.overall_rating),
                     recommendation: v.recommendation || null };
      await api.put(`/appraisals/forms/${form.id}/manager`, body);
      toast.success("Saved"); onSaved();
    } catch (e) { toast.error(errText(e)); }
  };
  if (!editable) {
    return (
      <div className="grid gap-2 text-sm">
        <ReadBlock label="Strengths" value={form.manager_strengths} />
        <ReadBlock label="Areas to improve" value={form.manager_improvements} />
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div><span className="text-xs text-muted-foreground">Recommendation</span><div className="font-medium">{form.manager_recommendation ? titleCase(form.manager_recommendation) : "—"}</div></div>
          <div><span className="text-xs text-muted-foreground">Overall rating</span><div className="font-medium">{form.manager_overall_rating != null ? `${form.manager_overall_rating}/5` : "—"}</div></div>
        </div>
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <F label="Strengths"><Textarea rows={3} value={v.strengths} onChange={(e) => setV({ ...v, strengths: e.target.value })} data-testid="mgr-strengths" /></F>
      <F label="Areas to improve"><Textarea rows={3} value={v.improvements} onChange={(e) => setV({ ...v, improvements: e.target.value })} data-testid="mgr-improvements" /></F>
      <div className="grid grid-cols-2 gap-3">
        <F label="Recommendation">
          <Select value={v.recommendation || "NONE"} onValueChange={(x) => setV({ ...v, recommendation: x === "NONE" ? "" : x })}>
            <SelectTrigger data-testid="mgr-recommendation"><SelectValue placeholder="Pick" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="NONE">—</SelectItem>
              {opts.recommendations.map((r) => <SelectItem key={r} value={r}>{titleCase(r)}</SelectItem>)}
            </SelectContent>
          </Select>
        </F>
        <F label="Overall rating (1-5)"><Input type="number" min="1" max="5" step="0.5" value={v.overall_rating} onChange={(e) => setV({ ...v, overall_rating: e.target.value })} data-testid="mgr-overall" /></F>
      </div>
      <div className="flex justify-end"><Button size="sm" variant="outline" onClick={save} data-testid="mgr-save">Save</Button></div>
    </div>
  );
}

function HrFinalizeSection({ form, onDone }) {
  const [hrComments, setHrComments] = useState(form.hr_comments || "");
  const [override, setOverride] = useState("");
  const finalise = async () => {
    if (!window.confirm("Finalise this appraisal? The form will be locked.")) return;
    try {
      await api.post(`/appraisals/forms/${form.id}/finalize`,
        { hr_comments: hrComments || null, override_rating: override || null });
      toast.success("Finalised");
      onDone();
    } catch (e) { toast.error(errText(e)); }
  };
  return (
    <div className="grid gap-2">
      <F label="HR comments (optional)"><Textarea rows={2} value={hrComments} onChange={(e) => setHrComments(e.target.value)} data-testid="hr-comments" /></F>
      <F label="Override final rating (optional)"><Input value={override} onChange={(e) => setOverride(e.target.value)} placeholder="Leave blank to use weighted score" data-testid="hr-override" /></F>
      <div className="flex justify-end"><Button onClick={finalise} data-testid="hr-finalize"><FileCheck2 className="h-4 w-4 mr-1" />Finalise & lock</Button></div>
    </div>
  );
}

function ReadBlock({ label, value }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground uppercase tracking-wide">{label}</div>
      <div className="text-sm whitespace-pre-wrap">{value || <span className="text-muted-foreground">—</span>}</div>
    </div>
  );
}

function F({ label, children, span }) {
  return (
    <div className={span ? "sm:col-span-2" : ""}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}
