import React, { useCallback, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ClipboardCheck, Calendar, Upload, Plus, Trash2, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";

const STATUSES = ["PLANNED", "IN_PROGRESS", "DONE", "DELAYED"];
const STATUS_CLS = {
  PLANNED: "bg-slate-100 text-slate-700 border-slate-200",
  IN_PROGRESS: "bg-sky-100 text-sky-800 border-sky-200",
  DONE: "bg-emerald-100 text-emerald-800 border-emerald-200",
  DELAYED: "bg-rose-100 text-rose-800 border-rose-200",
};
const DEPT_CODES = ["SAL", "ENG", "PUR", "PRD", "QC", "PRJ", "SRV", "ACC"];

export default function OrderSetupWizard({ open, onOpenChange, order, onDone }) {
  const [step, setStep] = useState(1);
  const [milestones, setMilestones] = useState([]);
  const [defaults, setDefaults] = useState([]);
  const [categories, setCategories] = useState([]);
  const [poCategoryCode, setPoCategoryCode] = useState("CUSTOMER_PO");
  const [poFile, setPoFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const orderId = order?.id || order?.order_id;
  const orderNo = order?.order_no || "Order";

  const loadMilestones = useCallback(async () => {
    if (!orderId) return;
    try {
      const r = await api.get(`/orders/${orderId}/milestones`);
      setMilestones(r.data.items || []);
      setDefaults(r.data.suggested_defaults || []);
    } catch (e) { toast.error(errText(e)); }
  }, [orderId]);

  useEffect(() => {
    if (open) {
      setStep(1); setPoFile(null);
      loadMilestones();
      api.get("/document-categories").then((r) => {
        setCategories(r.data || []);
        const hit = (r.data || []).find((c) => /customer.?po|contract/i.test(c.name || c.code));
        if (hit) setPoCategoryCode(hit.code);
      }).catch(() => {});
    }
  }, [open, loadMilestones]);

  const seedDefaults = () => {
    const today = new Date();
    const seeded = defaults.map((d, i) => ({
      id: null, label: d.label, owner_dept_code: d.owner_dept_code, status: "PLANNED",
      target_date: new Date(today.getFullYear(), today.getMonth(), today.getDate() + (i + 1) * 15).toISOString().slice(0, 10),
      actual_date: null, notes: "",
    }));
    setMilestones(seeded);
  };

  const addRow = () => setMilestones([...milestones, { id: null, label: "", status: "PLANNED", target_date: "", owner_dept_code: "", actual_date: null, notes: "" }]);
  const updateRow = (i, k, v) => setMilestones(milestones.map((m, idx) => idx === i ? { ...m, [k]: v } : m));
  const removeRow = (i) => setMilestones(milestones.filter((_, idx) => idx !== i));

  const saveMilestones = async () => {
    setBusy(true);
    try {
      await api.put(`/orders/${orderId}/milestones`, { items: milestones.filter((m) => (m.label || "").trim()) });
      toast.success("Milestones saved");
      setStep(2);
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const uploadPo = async () => {
    if (!poFile) { setStep(3); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("order_id", orderId);
      fd.append("category_code", poCategoryCode);
      fd.append("title", `Signed customer PO — ${orderNo}`);
      fd.append("files", poFile);
      await api.post("/documents/upload", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Customer PO uploaded");
      setStep(3);
    } catch (e) { toast.error(errText(e, "Upload failed")); }
    setBusy(false);
  };

  const finish = () => { onDone?.(); onOpenChange(false); };

  if (!order) return null;
  const doneCount = milestones.filter((m) => m.status === "DONE").length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="order-setup-wizard" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ClipboardCheck className="h-5 w-5 text-primary" />Order setup — {orderNo}</DialogTitle>
          <DialogDescription>Walk through milestones, signed PO upload, and finalisation in one flow.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 mb-2">
          {[[1, "Milestones", Calendar], [2, "Signed PO", Upload], [3, "Finish", CheckCircle2]].map(([n, label, Icon]) => (
            <div key={n} className={`flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs ${step === n ? "bg-primary text-white border-primary" : step > n ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-white text-slate-500 border-slate-200"}`} data-testid={`wizard-step-${n}`}>
              <Icon className="h-3.5 w-3.5" />Step {n}: {label}
            </div>
          ))}
        </div>
        {step === 1 && (
          <div className="space-y-3" data-testid="wizard-milestones-step">
            <div className="flex items-center justify-between">
              <div className="text-xs text-muted-foreground">Set the delivery timeline for this order. Each department will see their own milestones.</div>
              {!milestones.length && <Button size="sm" variant="outline" onClick={seedDefaults} data-testid="wizard-seed-defaults">Use suggested defaults</Button>}
            </div>
            <div className="border rounded-md max-h-[360px] overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wide text-muted-foreground bg-slate-50 border-b">
                    <th className="text-left px-2 py-1.5">Milestone</th>
                    <th className="text-left px-2 py-1.5 w-20">Dept</th>
                    <th className="text-left px-2 py-1.5 w-36">Target date</th>
                    <th className="text-left px-2 py-1.5 w-28">Status</th>
                    <th className="w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {milestones.length === 0 && <tr><td colSpan={5} className="text-center py-6 text-muted-foreground text-xs">No milestones. Click "Use suggested defaults" or "Add row".</td></tr>}
                  {milestones.map((m, i) => (
                    <tr key={i} className="border-b last:border-b-0" data-testid={`wizard-milestone-row-${i}`}>
                      <td className="px-2 py-1"><Input value={m.label} onChange={(e) => updateRow(i, "label", e.target.value)} className="h-8 text-xs" placeholder="e.g. FAT" /></td>
                      <td className="px-2 py-1">
                        <Select value={m.owner_dept_code || ""} onValueChange={(v) => updateRow(i, "owner_dept_code", v)}>
                          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                          <SelectContent>{DEPT_CODES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className="px-2 py-1"><Input type="date" value={m.target_date || ""} onChange={(e) => updateRow(i, "target_date", e.target.value)} className="h-8 text-xs" /></td>
                      <td className="px-2 py-1">
                        <Select value={m.status} onValueChange={(v) => updateRow(i, "status", v)}>
                          <SelectTrigger className={`h-8 text-xs ${STATUS_CLS[m.status] || ""}`}><SelectValue /></SelectTrigger>
                          <SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className="px-2 py-1 text-right"><button type="button" onClick={() => removeRow(i)} className="text-rose-600 hover:text-rose-800"><Trash2 className="h-3.5 w-3.5" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button size="sm" variant="outline" onClick={addRow} data-testid="wizard-add-milestone"><Plus className="h-4 w-4 mr-1" />Add row</Button>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              <Button onClick={saveMilestones} disabled={busy} data-testid="wizard-save-milestones">{busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}Save and continue</Button>
            </DialogFooter>
          </div>
        )}
        {step === 2 && (
          <div className="space-y-3" data-testid="wizard-po-step">
            <div className="text-sm text-muted-foreground">Upload the signed customer Purchase Order PDF. You can also skip and attach it later from the Documents repository.</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] text-muted-foreground uppercase tracking-wide mb-1">Document category</div>
                <Select value={poCategoryCode} onValueChange={setPoCategoryCode}>
                  <SelectTrigger data-testid="wizard-po-category"><SelectValue /></SelectTrigger>
                  <SelectContent>{categories.map((c) => <SelectItem key={c.code} value={c.code}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground uppercase tracking-wide mb-1">Signed PO file</div>
                <Input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setPoFile(e.target.files?.[0] || null)} data-testid="wizard-po-file" />
              </div>
            </div>
            {poFile && <div className="text-xs bg-slate-50 border rounded px-3 py-2">Selected: <b>{poFile.name}</b> ({Math.round(poFile.size / 1024)} KB)</div>}
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
              <Button variant="ghost" onClick={() => setStep(3)} data-testid="wizard-skip-po">Skip for now</Button>
              <Button onClick={uploadPo} disabled={busy || !poFile} data-testid="wizard-upload-po">{busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Upload className="h-4 w-4 mr-1" />}Upload</Button>
            </DialogFooter>
          </div>
        )}
        {step === 3 && (
          <div className="space-y-3" data-testid="wizard-finish-step">
            <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <div className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" />Order {orderNo} is set up and ready to run.</div>
              <ul className="list-disc list-inside text-xs mt-2 space-y-0.5 text-emerald-900/80">
                <li>{milestones.length} milestone(s) saved — {doneCount} already complete.</li>
                <li>Linked BOQ and BOM auto-created at conversion.</li>
                <li>Project folder created at the configured storage root.</li>
              </ul>
            </div>
            <DialogFooter>
              <Button onClick={finish} data-testid="wizard-finish-button">Done</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
