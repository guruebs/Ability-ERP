import React from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, ChevronRight, Download, ExternalLink, Eye, FileCheck2, Hammer, History, Link2, PackageOpen, PlayCircle, Plus, Rocket, RotateCcw, Send, ShieldCheck, ShoppingCart, Trash2, UploadCloud, XCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Loading, StatusBadge } from "@/components/erp/common";
import { BOQUploadDialog } from "@/components/erp/BOQUploadDialog";
import { DrawingViewerDialog } from "@/components/erp/DrawingFileViewer";
import { ProgressMeter } from "@/components/erp/JobProgressDialog";
import { ReadinessDot } from "@/components/erp/ReadinessDot";
import { api, downloadFile, errText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { fmtDateTime } from "@/lib/format";

const NONE = "__none__";

function StatusChip({ status, revision }) {
  const map = {
    RELEASED: "bg-emerald-50 text-emerald-700 border-emerald-200",
    APPROVED: "bg-sky-50 text-sky-700 border-sky-200",
    SUBMITTED: "bg-violet-50 text-violet-700 border-violet-200",
    REJECTED: "bg-rose-50 text-rose-700 border-rose-200",
    DRAFT: "bg-amber-50 text-amber-800 border-amber-200",
  };
  return (
    <span className={cn("text-[11px] font-semibold px-2 py-0.5 rounded-full border", map[status] || map.DRAFT)} data-testid={`wo-status-${status}`}>
      {status}{revision && revision > 1 ? ` · R${revision}` : ""}
    </span>
  );
}

function Metric({ label, value, tone = "slate" }) {
  const tones = { slate: "text-slate-900", emerald: "text-emerald-700", amber: "text-amber-700", sky: "text-sky-700", violet: "text-violet-700", rose: "text-rose-700" };
  return (
    <div className="rounded-md border bg-slate-50/60 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("text-sm font-semibold tabular", tones[tone])}>{value}</div>
    </div>
  );
}

export function WorkOrderReleasePanel({ orderId, onChanged }) {
  const [data, setData] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  // dialog: { line, mode: 'submit' | 'approve' | 'reject' | 'release' | 'pr', title }
  const [dlg, setDlg] = React.useState(null);
  const [remarks, setRemarks] = React.useState("");
  const [neededBy, setNeededBy] = React.useState("");
  const [showHistory, setShowHistory] = React.useState({});
  // BOQ Excel upload dialog (scoped to a specific panel line)
  const [uploadFor, setUploadFor] = React.useState(null); // { line }
  // Inline Create & Link BOQ dialog (scoped to a specific panel line)
  const [createBoqFor, setCreateBoqFor] = React.useState(null); // { line }
  const [boqForm, setBoqForm] = React.useState({ title: "", items: [] });
  const [boqBusy, setBoqBusy] = React.useState(false);
  // Inline PDF/image drawing viewer modal
  const [previewDrawing, setPreviewDrawing] = React.useState(null);

  const load = React.useCallback(async () => {
    try { setData((await api.get(`/work-orders/order/${orderId}`)).data); }
    catch (e) { toast.error(errText(e)); setData(false); }
  }, [orderId]);
  React.useEffect(() => { load(); }, [load]);

  if (data === null) return <Loading label="Loading work order status" />;
  if (data === false) return <div className="text-sm text-muted-foreground">Could not load work order status.</div>;

  const linkField = async (itemId, patch) => {
    setBusy(true);
    try { await api.put(`/work-orders/order/${orderId}/lines/${itemId}`, patch); await load(); onChanged?.(); }
    catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };

  const openCreateBoq = (line) => {
    setBoqForm({
      title: `${data.order_no} / Line ${line.line_no} - ${line.description}`,
      items: [
        {
          item_code: "",
          description: line.description || "Panel Assembly",
          make: "",
          quantity: Number(line.quantity || 1),
          unit: line.unit || "Nos",
        },
      ],
    });
    setCreateBoqFor({ line });
  };

  const saveAndLinkBoq = async (e) => {
    e.preventDefault();
    if (!createBoqFor) return;
    if (!boqForm.title.trim()) { toast.error("BOQ title is required"); return; }
    const validItems = (boqForm.items || []).filter((it) => String(it.description || "").trim());
    if (validItems.length === 0) { toast.error("Add at least one BOQ item"); return; }
    setBoqBusy(true);
    try {
      const created = (await api.post("/boq", {
        title: boqForm.title.trim(),
        project_name: data.project_name || "",
        customer_id: data.customer_id || null,
        order_id: Number(orderId),
        items: validItems.map((it) => ({
          item_code: String(it.item_code || "").trim(),
          description: String(it.description || "").trim(),
          make: String(it.make || "").trim(),
          model: String(it.item_code || "").trim(),
          quantity: Number(it.quantity || 1),
          unit: it.unit || "Nos",
        })),
      })).data;
      await api.put(`/work-orders/order/${orderId}/lines/${createBoqFor.line.order_item_id}`, { boq_id: created.id });
      toast.success(`BOQ ${created.boq_no} created and linked to line #${createBoqFor.line.line_no}`);
      setCreateBoqFor(null);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(errText(err, "Could not create BOQ"));
    } finally {
      setBoqBusy(false);
    }
  };

  const approveLinkedBoq = async (boq) => {
    if (!boq?.id) return;
    setBusy(true);
    try {
      if (boq.status === "DRAFT") {
        await api.post(`/boq/${boq.id}/submit`, { remarks: "Submitted from Order Engineering & Drawings" });
      }
      if (data.can_approve_boq) {
        await api.post(`/boq/${boq.id}/approve`, { remarks: "Approved from Order Engineering & Drawings" });
        toast.success(`BOQ ${boq.boq_no} approved`);
      } else {
        toast.success(`BOQ ${boq.boq_no} submitted for approval`);
      }
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitDirect = async (line) => {
    // Single click when everything is linked - no dialog, no extra remark prompt.
    setBusy(true);
    try {
      await api.post(`/work-orders/order/${orderId}/lines/${line.order_item_id}/submit`,
                     { remarks: line.engineering_remarks || null });
      toast.success(`Line ${line.line_no} submitted for approval`);
      await load();
      onChanged?.();
    } catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };

  const openDlg = (line, mode) => {
    setDlg({ line, mode });
    setRemarks(mode === "reject" ? "" : (mode === "release" ? "" : (mode === "submit" ? (line.engineering_remarks || "") : "")));
    setNeededBy("");
  };

  const confirm = async () => {
    if (!dlg) return;
    const { line, mode } = dlg;
    setBusy(true);
    try {
      if (mode === "submit") {
        await api.post(`/work-orders/order/${orderId}/lines/${line.order_item_id}/submit`, { remarks: remarks.trim() || null });
        toast.success("Submitted for approval");
      } else if (mode === "approve") {
        await api.post(`/work-orders/order/${orderId}/lines/${line.order_item_id}/approve`, { remarks: remarks.trim() || null });
        toast.success("Approved - Release Work Order is now available");
      } else if (mode === "reject") {
        if (!remarks.trim()) { toast.error("Please tell Engineering what to fix"); setBusy(false); return; }
        await api.post(`/work-orders/order/${orderId}/lines/${line.order_item_id}/reject`, { remarks: remarks.trim() });
        toast.success("Sent back to Engineering for revision");
      } else if (mode === "release") {
        const r = (await api.post(`/work-orders/order/${orderId}/lines/${line.order_item_id}/release`, { remarks: remarks.trim() || null })).data;
        toast.success(r.job_created ? `Released - job ${r.job_no} opened` : `Released - job ${r.job_no}`);
      } else if (mode === "pr") {
        const r = (await api.post(`/work-orders/order/${orderId}/lines/${line.order_item_id}/raise-pr`, { needed_by: neededBy || null, remarks: remarks.trim() || null })).data;
        toast.success(`PR ${r.pr_no} created (${r.item_count} shortage line(s))`);
      }
      setDlg(null); setRemarks(""); setNeededBy(""); await load(); onChanged?.();
    } catch (e) { toast.error(errText(e)); }
    finally { setBusy(false); }
  };

  const { summary, can_edit_lines, can_approve, can_release, can_create_boq, can_approve_boq, lines, boq_options, drawing_options } = data;
  const canReleaseLine = can_release ?? can_approve;

  return (
    <div data-testid="work-order-release-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="text-sm font-semibold flex items-center gap-2"><Rocket className="h-4 w-4 text-primary" />Work Order Release (per panel / line item)</div>
          <div className="text-xs text-muted-foreground">Drawings / Engineering links the BOQ, drawing and remarks and releases each panel work order to Production, Store and Purchase under the same sales order.</div>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <Metric label="Lines" value={summary.lines} />
          <Metric label="Draft" value={summary.draft || 0} tone="amber" />
          <Metric label="Submitted" value={summary.submitted || 0} tone="violet" />
          <Metric label="Rejected" value={summary.rejected || 0} tone="rose" />
          <Metric label="Approved" value={summary.approved || 0} tone="sky" />
          <Metric label="Released" value={summary.released || 0} tone="emerald" />
        </div>
      </div>

      <div className="space-y-3">
        {lines.map((l) => {
          const mat = l.material;
          const editable = l.status === "DRAFT" || l.status === "REJECTED";
          const canSubmit = editable && l.blockers.length === 0;
          return (
            <div key={l.order_item_id} className="border rounded-lg p-3" data-testid={`wo-line-${l.line_no}`}>
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <ReadinessDot readiness={l.readiness} testId={`wo-readiness-${l.line_no}`} size="md" />
                <span className="text-[11px] font-semibold text-slate-400 tabular">#{String(l.line_no).padStart(2, "0")}</span>
                <span className="font-semibold text-sm">{l.description}</span>
                {l.panel_type && <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border rounded px-1.5 py-0.5">{l.panel_type}</span>}
                <span className="text-xs text-muted-foreground tabular">{l.quantity} {l.unit}</span>
                <span className="ml-auto flex items-center gap-2">
                  <button type="button" onClick={() => setShowHistory((s) => ({ ...s, [l.order_item_id]: !s[l.order_item_id] }))}
                    className="text-[11px] text-slate-500 hover:text-slate-900 flex items-center gap-1" data-testid={`wo-history-toggle-${l.line_no}`}>
                    <History className="h-3 w-3" />{(l.reviews || []).length} event{(l.reviews || []).length === 1 ? "" : "s"}
                  </button>
                  <StatusChip status={l.status} revision={l.revision} />
                </span>
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div>
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1 mb-1"><Link2 className="h-3 w-3" />BOQ for this line</div>
                    {editable ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
                          <Select value={l.boq?.id ? String(l.boq.id) : NONE}
                            onValueChange={(v) => linkField(l.order_item_id, { boq_id: v === NONE ? null : Number(v) })}
                            disabled={!can_edit_lines || busy}>
                            <SelectTrigger className="h-9 min-w-[160px] flex-1" data-testid={`wo-boq-select-${l.line_no}`}>
                              <SelectValue placeholder={boq_options.length ? "Pick a BOQ" : "No BOQs yet — create or upload"} />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>Not linked</SelectItem>
                              {boq_options.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.boq_no} - {b.title} ({b.status})</SelectItem>)}
                            </SelectContent>
                          </Select>
                          {(can_create_boq || can_edit_lines) && (
                            <Button type="button" size="sm" variant="outline" className="h-9 shrink-0"
                              disabled={!can_edit_lines || busy}
                              onClick={() => openCreateBoq(l)}
                              data-testid={`wo-create-boq-${l.line_no}`}
                              title="Create a new BOQ and link it directly to this line">
                              <Plus className="h-4 w-4 sm:mr-1" /><span className="hidden sm:inline">New BOQ</span>
                            </Button>
                          )}
                          <Button type="button" size="sm" variant="outline" className="h-9 shrink-0"
                            disabled={!can_edit_lines || busy}
                            onClick={() => setUploadFor({ line: l })}
                            data-testid={`wo-upload-boq-${l.line_no}`}
                            title="Upload a BOM Excel for this panel and link it automatically">
                            <UploadCloud className="h-4 w-4 sm:mr-1.5" /><span className="hidden sm:inline">Upload BOM Excel</span>
                          </Button>
                        </div>
                        {!l.boq && boq_options.length === 0 && (
                          <div className="text-[11px] text-muted-foreground">
                            No BOQ exists yet. Click <b>New BOQ</b> or <b>Upload BOM Excel</b> to create and link one here.
                          </div>
                        )}
                        {l.boq && (
                          <div className="flex items-center justify-between gap-2 text-xs bg-slate-50 border rounded px-2 py-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Link to={`/boq?open=${l.boq.id}`} className="font-mono font-medium text-primary hover:underline truncate">
                                {l.boq.boq_no}
                              </Link>
                              <StatusBadge status={l.boq.status} />
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {["DRAFT", "SUBMITTED"].includes(l.boq.status) && (can_approve_boq || can_edit_lines) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-6 text-[11px] px-2 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                                  disabled={busy}
                                  onClick={() => approveLinkedBoq(l.boq)}
                                  data-testid={`wo-approve-boq-${l.line_no}`}
                                >
                                  <CheckCircle2 className="h-3 w-3 mr-1" />
                                  {can_approve_boq ? "Approve BOQ" : "Submit BOQ"}
                                </Button>
                              )}
                              <Link to={`/boq?open=${l.boq.id}`} className="inline-flex items-center gap-0.5 text-[11px] text-primary hover:underline">
                                Open <ExternalLink className="h-3 w-3" />
                              </Link>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-sm flex items-center gap-2">
                        {l.boq ? <Link to={`/boq?open=${l.boq.id}`} className="font-mono underline-offset-2 hover:underline">{l.boq.boq_no}</Link> : <span className="text-muted-foreground">Not linked</span>}
                        {l.boq && <StatusBadge status={l.boq.status} />}
                      </div>
                    )}
                    {l.boq_missing && <div className="text-[11px] text-rose-600 mt-1">Linked BOQ was deleted. Re-link.</div>}
                  </div>

                  <div>
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1 mb-1"><Link2 className="h-3 w-3" />Drawing for this line</div>
                    {editable ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Select value={l.drawing?.id ? String(l.drawing.id) : NONE}
                            onValueChange={(v) => linkField(l.order_item_id, { drawing_id: v === NONE ? null : Number(v) })}
                            disabled={!can_edit_lines || busy}>
                            <SelectTrigger className="h-9 flex-1 min-w-0" data-testid={`wo-drawing-select-${l.line_no}`}><SelectValue placeholder="Link a drawing" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>Not linked</SelectItem>
                              {drawing_options.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.drawing_no} - {d.drawing_type} ({d.status.replaceAll("_", " ")}){d.line_no ? ` · panel #${String(d.line_no).padStart(2, "0")}` : ""}</SelectItem>)}
                            </SelectContent>
                          </Select>
                          {l.drawing && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-9 shrink-0 px-2.5"
                                onClick={() => setPreviewDrawing(l.drawing)}
                                data-testid={`wo-drawing-view-${l.line_no}`}
                                title="View drawing inline"
                              >
                                <Eye className="h-4 w-4 sm:mr-1" /><span className="hidden sm:inline">View</span>
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="outline"
                                className="h-9 w-9 shrink-0"
                                onClick={() => downloadFile(`/drawings/${l.drawing.id}/download`, null, `${l.drawing.drawing_no}.pdf`).catch((e) => toast.error(errText(e)))}
                                data-testid={`wo-drawing-dl-${l.line_no}`}
                                title="Download drawing"
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-sm flex items-center gap-2 flex-wrap">
                        {l.drawing ? <Link to={`/engineering/drawings?open=${l.drawing.id}`} className="font-mono underline-offset-2 hover:underline">{l.drawing.drawing_no}</Link> : <span className="text-muted-foreground">Not linked</span>}
                        {l.drawing && <StatusBadge status={l.drawing.status} />}
                        {l.drawing && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs px-2"
                              onClick={() => setPreviewDrawing(l.drawing)}
                              data-testid={`wo-drawing-view-${l.line_no}`}
                            >
                              <Eye className="h-3.5 w-3.5 mr-1" />View
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs px-2"
                              onClick={() => downloadFile(`/drawings/${l.drawing.id}/download`, null, `${l.drawing.drawing_no}.pdf`).catch((e) => toast.error(errText(e)))}
                              data-testid={`wo-drawing-dl-${l.line_no}`}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                    {l.drawing_missing && <div className="text-[11px] text-rose-600 mt-1">Linked drawing was deleted. Re-link.</div>}
                  </div>

                  <div>
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">Engineering remarks (this submission)</div>
                    {editable ? (
                      <Textarea rows={2} maxLength={2000} value={l.engineering_remarks || ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          setData((d) => ({ ...d, lines: d.lines.map((x) => x.order_item_id === l.order_item_id ? { ...x, engineering_remarks: v } : x) }));
                        }}
                        onBlur={(e) => linkField(l.order_item_id, { engineering_remarks: e.target.value })}
                        disabled={!can_edit_lines || busy} data-testid={`wo-eng-remarks-${l.line_no}`}
                        placeholder="e.g. BOQ R1 - revised busbar size per GA." />
                    ) : (
                      <div className="text-sm whitespace-pre-wrap text-slate-700 bg-slate-50 border rounded px-2 py-1.5 min-h-[32px]">{l.engineering_remarks || <span className="text-muted-foreground italic">No remarks</span>}</div>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="rounded-md border p-2.5 bg-slate-50/60">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1 mb-1"><PackageOpen className="h-3 w-3" />Material</div>
                    {mat ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs"><span>Store readiness</span><span className="tabular font-semibold">{mat.readiness_pct}% ({mat.ready_lines}/{mat.lines} lines)</span></div>
                        <Progress value={mat.readiness_pct} className="h-1.5" />
                        <div className="flex items-center justify-between text-xs"><span>Issued to production</span><span className="tabular font-semibold">{mat.issued_pct}% ({mat.issued_qty} / {mat.required_qty})</span></div>
                        <Progress value={mat.issued_pct} className="h-1.5" />
                        {mat.short_lines > 0 && <div className="text-[11px] text-amber-700 flex items-center gap-1 mt-1"><AlertTriangle className="h-3 w-3" />{mat.short_lines} BOQ line(s) short - Purchase can raise PR / PO.</div>}
                      </div>
                    ) : <div className="text-xs text-muted-foreground">Link the BOQ to see readiness and issued stock.</div>}
                  </div>

                  {l.management_remarks && (l.status === "APPROVED" || l.status === "REJECTED" || l.status === "RELEASED") && (
                    <div className={cn("rounded-md border p-2.5 text-xs", l.status === "REJECTED" ? "bg-rose-50 border-rose-200 text-rose-800" : "bg-sky-50 border-sky-200 text-sky-800")} data-testid={`wo-mgmt-remarks-${l.line_no}`}>
                      <div className="font-semibold mb-0.5 flex items-center gap-1"><ShieldCheck className="h-3 w-3" />Management remarks{l.decided_by_name ? ` - ${l.decided_by_name}` : ""}</div>
                      <div className="whitespace-pre-wrap">{l.management_remarks}</div>
                    </div>
                  )}

                  {l.job && (
                    <div className="rounded-md border p-2.5">
                      <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1 mb-1"><Hammer className="h-3 w-3" />Job card</div>
                      <div className="flex items-center justify-between">
                        <Link to={`/production?job=${l.job.id}`} className="font-mono text-sm underline-offset-2 hover:underline">{l.job.job_no}</Link>
                        <div className="flex items-center gap-2"><StatusBadge status={l.job.status} /><span className="text-xs tabular text-muted-foreground">{l.job.completed_quantity} / {l.job.planned_quantity} done</span></div>
                      </div>
                      <div className="mt-2" data-testid={`wo-progress-${l.line_no}`}><div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Build progress</div><ProgressMeter pct={l.job.progress_pct} date={l.job.progress_date} /></div>
                    </div>
                  )}
                </div>
              </div>

              {showHistory[l.order_item_id] && l.reviews?.length > 0 && (
                <div className="mt-2 border rounded-md bg-slate-50/50">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground px-2 pt-1.5">Audit trail</div>
                  <ul className="text-xs divide-y">
                    {l.reviews.map((r, i) => (
                      <li key={i} className="px-2 py-1.5 flex items-start gap-2">
                        <span className="font-semibold uppercase text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">{r.action}</span>
                        <span className="text-[11px] tabular text-slate-500">R{r.revision}</span>
                        <span className="flex-1">{r.remarks || <span className="italic text-slate-400">no remarks</span>}</span>
                        <span className="text-[11px] text-muted-foreground">{r.action_by_name || "—"} · {fmtDateTime(r.action_at)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {editable && l.blockers.length > 0 && (
                <div className="mt-2 text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <div><span className="font-semibold">Before submitting / releasing:</span> {l.blockers.join(" | ")}</div>
                </div>
              )}

              {l.status === "SUBMITTED" && (
                <div className="mt-2 text-[12px] text-violet-800 bg-violet-50 border border-violet-200 rounded px-2 py-1.5 flex items-start gap-2">
                  <FileCheck2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <div>Submitted{l.submitted_by_name ? ` by ${l.submitted_by_name}` : ""} at revision {l.revision}. Ready for Drawings / Engineering or Management approval &amp; release.</div>
                </div>
              )}

              {l.status === "RELEASED" && (
                <div className="mt-2 text-[12px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1.5 flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <div>Released{l.released_by_name ? ` by ${l.released_by_name}` : ""}{l.release_remarks ? ` - ${l.release_remarks}` : ""}. Production may start any time.</div>
                </div>
              )}

              <div className="mt-2 flex items-center justify-end gap-2 flex-wrap">
                {(l.status === "DRAFT" || l.status === "REJECTED") && (
                  <>
                    <Button size="sm" variant="outline" disabled={!can_edit_lines || !canSubmit || busy}
                      onClick={() => submitDirect(l)} data-testid={`wo-submit-${l.line_no}`}>
                      <Send className="h-4 w-4 mr-1.5" />Submit for Approval
                    </Button>
                    {canReleaseLine && (
                      <Button size="sm" disabled={!canSubmit || busy}
                        onClick={() => openDlg(l, "release")} data-testid={`wo-release-direct-btn-${l.line_no}`}>
                        <Rocket className="h-4 w-4 mr-1.5" />Release Work Order
                      </Button>
                    )}
                  </>
                )}
                {l.status === "SUBMITTED" && (can_approve || canReleaseLine) && (
                  <>
                    {can_approve && (
                      <Button size="sm" variant="outline" onClick={() => openDlg(l, "reject")} disabled={busy} data-testid={`wo-reject-${l.line_no}`}>
                        <RotateCcw className="h-4 w-4 mr-1.5" />Send Back
                      </Button>
                    )}
                    {can_approve && (
                      <Button size="sm" variant="outline" onClick={() => openDlg(l, "approve")} disabled={busy} data-testid={`wo-approve-${l.line_no}`}>
                        <ShieldCheck className="h-4 w-4 mr-1.5" />Approve
                      </Button>
                    )}
                    {canReleaseLine && (
                      <Button size="sm" onClick={() => openDlg(l, "release")} disabled={busy} data-testid={`wo-release-btn-${l.line_no}`}>
                        <Rocket className="h-4 w-4 mr-1.5" />Release Work Order
                      </Button>
                    )}
                  </>
                )}
                {l.status === "APPROVED" && (
                  <Button size="sm" disabled={!canReleaseLine || busy} onClick={() => openDlg(l, "release")} data-testid={`wo-release-btn-${l.line_no}`}>
                    <Rocket className="h-4 w-4 mr-1.5" />Release Work Order
                  </Button>
                )}
                {l.status === "RELEASED" && (
                  <>
                    <Button asChild size="sm" variant="outline" data-testid={`wo-issue-material-${l.line_no}`}>
                      <Link to={`/stores/issue/${orderId}/${l.order_item_id}`}><PackageOpen className="h-4 w-4 mr-1.5" />Issue material</Link>
                    </Button>
                    {mat?.short_lines > 0 && (
                      <Button size="sm" variant="outline" onClick={() => openDlg(l, "pr")} disabled={busy} data-testid={`wo-raise-pr-${l.line_no}`}>
                        <ShoppingCart className="h-4 w-4 mr-1.5" />Raise PR ({mat.short_lines})
                      </Button>
                    )}
                    <Button asChild size="sm" variant="outline" data-testid={`wo-open-job-${l.line_no}`}>
                      <Link to={`/production?job=${l.job?.id || ""}`}><PlayCircle className="h-4 w-4 mr-1.5" />Open job card<ChevronRight className="h-4 w-4 ml-1" /></Link>
                    </Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {lines.length === 0 && <div className="text-sm text-muted-foreground border rounded-lg p-4 text-center">This sales order has no line items.</div>}
      </div>

      <Dialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)}>        <DialogContent data-testid="wo-dialog">
          {dlg && (<>
            <DialogHeader>
              <DialogTitle>
                {dlg.mode === "submit" && <>Submit line {dlg.line.line_no} for Management approval</>}
                {dlg.mode === "approve" && <>Approve line {dlg.line.line_no}</>}
                {dlg.mode === "reject" && <>Send line {dlg.line.line_no} back to Engineering</>}
                {dlg.mode === "release" && <>Release line {dlg.line.line_no} to Production</>}
                {dlg.mode === "pr" && <>Raise Purchase Requisition for line {dlg.line.line_no}</>}
              </DialogTitle>
              <DialogDescription>
                {dlg.mode === "submit" && <>Submits <span className="font-semibold">{dlg.line.description}</span> (revision {dlg.line.revision}) to Management with BOQ <span className="font-mono">{dlg.line.boq?.boq_no}</span> and drawing <span className="font-mono">{dlg.line.drawing?.drawing_no}</span>. The line is locked for edit until Management decides.</>}
                {dlg.mode === "approve" && <>Approves <span className="font-semibold">{dlg.line.description}</span>. The Release button then becomes available; remarks are optional.</>}
                {dlg.mode === "reject" && <>Sends <span className="font-semibold">{dlg.line.description}</span> back to Engineering. The line re-opens and the revision becomes R{(dlg.line.revision || 1) + 1}. Remarks are required.</>}
                {dlg.mode === "release" && <>Opens the production job card for <span className="font-semibold">{dlg.line.description}</span> and notifies Production, Store and Purchase under the same sales order.{dlg.line.material?.short_lines > 0 ? <> Purchase will be told <span className="font-semibold text-amber-800">{dlg.line.material.short_lines} line(s)</span> are short.</> : <> All BOQ lines are covered by stock.</>}</>}
                {dlg.mode === "pr" && <>Creates a draft Purchase Requisition from BOQ <span className="font-mono">{dlg.line.boq?.boq_no}</span>'s current shortage lines, ready for Purchase to submit for approval.</>}
              </DialogDescription>
            </DialogHeader>
            {dlg.mode === "pr" && (
              <div className="mb-2">
                <div className="text-xs font-semibold text-muted-foreground mb-1">Required by (optional)</div>
                <Input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} data-testid="wo-pr-needed-by" />
              </div>
            )}
            <div>
              <div className="text-xs font-semibold text-muted-foreground mb-1">
                {dlg.mode === "reject" ? "Remarks (required - what to fix)" : "Remarks (optional)"}
              </div>
              <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} maxLength={2000}
                placeholder={dlg.mode === "reject" ? "e.g. Revise busbar rating on sheet 3 and re-upload." : ""}
                data-testid="wo-dialog-remarks" />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDlg(null)} disabled={busy}>Cancel</Button>
              <Button onClick={confirm} disabled={busy} data-testid="wo-dialog-confirm" variant={dlg.mode === "reject" ? "destructive" : "default"}>
                {dlg.mode === "submit" && <><Send className="h-4 w-4 mr-1.5" />Submit</>}
                {dlg.mode === "approve" && <><ShieldCheck className="h-4 w-4 mr-1.5" />Approve</>}
                {dlg.mode === "reject" && <><XCircle className="h-4 w-4 mr-1.5" />Send Back</>}
                {dlg.mode === "release" && <><Rocket className="h-4 w-4 mr-1.5" />Release</>}
                {dlg.mode === "pr" && <><ShoppingCart className="h-4 w-4 mr-1.5" />Create PR</>}
              </Button>
            </DialogFooter>
          </>)}
        </DialogContent>
      </Dialog>

      <BOQUploadDialog
        open={!!uploadFor}
        onOpenChange={(o) => !o && setUploadFor(null)}
        preset={uploadFor ? {
          title: `${data.order_no} / Line ${uploadFor.line.line_no} - ${uploadFor.line.description}`,
          project_name: data.project_name,
          customer_id: data.customer_id,
          order_id: orderId,
        } : null}
        onImported={async (pr) => {
          try {
            await api.put(`/work-orders/order/${orderId}/lines/${uploadFor.line.order_item_id}`,
                          { boq_id: pr.id });
            toast.success(`BOQ ${pr.boq_no} linked to line ${uploadFor.line.line_no}.`);
          } catch (e) { toast.error(errText(e)); }
          setUploadFor(null);
          load();
        }}
      />

      <Dialog open={!!createBoqFor} onOpenChange={(o) => !o && setCreateBoqFor(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto" data-testid="wo-create-boq-dialog">
          <DialogHeader>
            <DialogTitle>Create &amp; Link BOQ</DialogTitle>
            <DialogDescription>
              Create a Bill of Quantities for {data.order_no} · Line #{createBoqFor?.line?.line_no} ({createBoqFor?.line?.description}) and link it automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveAndLinkBoq} className="space-y-3">
            <div>
              <div className="text-xs font-semibold text-muted-foreground mb-1">BOQ Title *</div>
              <Input
                value={boqForm.title}
                onChange={(e) => setBoqForm((f) => ({ ...f, title: e.target.value }))}
                required
                data-testid="wo-create-boq-title"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <div className="text-xs font-semibold text-muted-foreground">BOQ Items / Components</div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setBoqForm((f) => ({ ...f, items: [...f.items, { item_code: "", description: "", make: "", quantity: 1, unit: "Nos" }] }))}
                >
                  <Plus className="h-3 w-3 mr-1" />Add Row
                </Button>
              </div>
              <div className="space-y-2">
                {boqForm.items.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <Input
                      className="col-span-3 h-8 text-xs"
                      placeholder="Part / Code"
                      value={it.item_code}
                      onChange={(e) => setBoqForm((f) => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, item_code: e.target.value } : x) }))}
                    />
                    <Input
                      className="col-span-4 h-8 text-xs"
                      placeholder="Description *"
                      value={it.description}
                      onChange={(e) => setBoqForm((f) => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, description: e.target.value } : x) }))}
                      required
                    />
                    <Input
                      className="col-span-2 h-8 text-xs"
                      placeholder="Make"
                      value={it.make}
                      onChange={(e) => setBoqForm((f) => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, make: e.target.value } : x) }))}
                    />
                    <Input
                      className="col-span-2 h-8 text-xs"
                      type="number"
                      min="0.01"
                      step="any"
                      placeholder="Qty"
                      value={it.quantity}
                      onChange={(e) => setBoqForm((f) => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, quantity: e.target.value } : x) }))}
                      required
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="col-span-1 h-8 w-8 text-rose-600"
                      disabled={boqForm.items.length <= 1}
                      onClick={() => setBoqForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateBoqFor(null)} disabled={boqBusy}>Cancel</Button>
              <Button type="submit" disabled={boqBusy} data-testid="wo-create-boq-save">
                {boqBusy ? "Creating…" : "Create & Link BOQ"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <DrawingViewerDialog
        open={!!previewDrawing}
        onOpenChange={(o) => !o && setPreviewDrawing(null)}
        drawingId={previewDrawing?.id}
        drawingNo={previewDrawing?.drawing_no}
        title={previewDrawing?.title}
        filename={previewDrawing?.filename || (previewDrawing?.drawing_no ? `${previewDrawing.drawing_no}.pdf` : "")}
        mimeType={previewDrawing?.mime_type || ""}
        subtitle={previewDrawing ? `${previewDrawing.drawing_type || "Drawing"} · ${previewDrawing.status || ""}` : ""}
      />
    </div>
  );
}
