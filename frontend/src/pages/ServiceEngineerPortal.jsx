import React, { useCallback, useEffect, useState } from "react";
import {
  Wrench, MapPin, LogIn, CheckCircle2, PackagePlus, Upload, Download, KeyRound,
  ShieldCheck, Clock, RefreshCw, AlertTriangle, FileDown, HardDriveDownload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, downloadFile, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { fmtDate, fmtINR } from "@/lib/format";

const BACKUP_TYPES = ["PLC", "SCADA", "HMI", "RTU", "PPC", "GATEWAY", "OTHER"];

export default function ServiceEngineerPortal() {
  const { user, can } = useAuth();
  const [jobs, setJobs] = useState(null);
  const [invItems, setInvItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false);

  // Field work form
  const [workForm, setWorkForm] = useState({
    location: "",
    diagnosis: "",
    work_performed: "",
    pending_work: "",
    service_remarks: "",
  });

  // Spare request form
  const [spareForm, setSpareForm] = useState({ inventory_item_id: "", qty_requested: 1, remarks: "" });

  // Backup upload form
  const [backupForm, setBackupForm] = useState({ backup_type: "PLC", system_name: "", controller_model: "", change_summary: "", file: null });

  // OTP verify modal
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [overrideMode, setOverrideMode] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const loadJobs = useCallback(async () => {
    try {
      const [jr, ir] = await Promise.all([
        api.get("/service-orders/my-jobs"),
        api.get("/inventory/items").catch(() => ({ data: [] })),
      ]);
      const items = jr.data?.items || [];
      setJobs(items);
      const inv = Array.isArray(ir.data) ? ir.data : ir.data?.items || [];
      setInvItems(inv);
      if (selected) {
        const refreshed = items.find((x) => Number(x.id) === Number(selected.id));
        if (refreshed) setSelected(refreshed);
      }
    } catch (e) {
      toast.error(errText(e));
      setJobs([]);
    }
  }, [selected?.id]);

  useEffect(() => { loadJobs(); }, [loadJobs]);

  const openJob = async (job) => {
    try {
      const [jr, br] = await Promise.all([
        api.get(`/service-orders/${job.id}`),
        api.get(`/service-orders/${job.id}/backups`).catch(() => ({ data: { items: [] } })),
      ]);
      const full = jr.data;
      setSelected(full);
      setBackups(br.data?.items || []);
      setWorkForm({
        location: full.site_address || "",
        diagnosis: full.diagnosis || "",
        work_performed: full.work_performed || "",
        pending_work: full.pending_work || "",
        service_remarks: full.service_remarks || "",
      });
      setBackupForm((p) => ({
        ...p,
        system_name: full.equipment_name || "Control Panel",
        file: null,
      }));
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const runFieldAction = async (action, extraPayload = {}) => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await api.post(`/service-orders/${selected.id}/field-action`, {
        action,
        ...workForm,
        ...extraPayload,
      });
      toast.success(`Updated (${action.replace(/_/g, " ")})`);
      setSelected(r.data);
      loadJobs();
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
  };

  const submitSpareRequest = async (e) => {
    e.preventDefault();
    if (!selected || !spareForm.inventory_item_id) return;
    setBusy(true);
    try {
      const r = await api.post(`/service-orders/${selected.id}/spares/request`, {
        items: [{
          inventory_item_id: Number(spareForm.inventory_item_id),
          qty_requested: Number(spareForm.qty_requested || 1),
          remarks: spareForm.remarks,
        }],
      });
      toast.success("Spare request submitted to Stores");
      setSelected(r.data.service_order);
      setSpareForm({ inventory_item_id: "", qty_requested: 1, remarks: "" });
      loadJobs();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  const uploadBackup = async (e) => {
    e.preventDefault();
    if (!selected || !backupForm.file) {
      toast.error("Select a PLC/SCADA backup file");
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", backupForm.file);
      fd.append("backup_type", backupForm.backup_type);
      fd.append("system_name", backupForm.system_name || selected.equipment_name || "System");
      fd.append("controller_model", backupForm.controller_model);
      fd.append("change_summary", backupForm.change_summary);
      await api.post(`/service-orders/${selected.id}/backups`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("PLC/SCADA backup version uploaded");
      setBackupForm((p) => ({ ...p, change_summary: "", file: null }));
      const br = await api.get(`/service-orders/${selected.id}/backups`);
      setBackups(br.data?.items || []);
      loadJobs();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  const requestOtpForCustomer = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await api.post(`/service-orders/${selected.id}/otp/generate`, { ttl_minutes: 30 });
      toast.success(r.data?.message || "6-digit Customer Closure OTP sent to Customer Portal");
      openJob(selected);
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
  };

  const submitOtpClose = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      const payload = overrideMode
        ? { manager_override: true, exception_reason: overrideReason }
        : { otp: otpInput };
      const r = await api.post(`/service-orders/${selected.id}/otp/verify-close`, payload);
      toast.success(`Service Order ${selected.so_no} closed (${r.data.closure_mode})`);
      setOtpModalOpen(false);
      setOtpInput("");
      setOverrideReason("");
      setOverrideMode(false);
      setSelected(r.data.service_order);
      loadJobs();
    } catch (e2) {
      toast.error(errText(e2));
    }
    setBusy(false);
  };

  if (jobs === null) return <Loading />;

  const activeCount = jobs.filter((j) => !["CLOSED", "CANCELLED"].includes(j.status)).length;
  const checkedInCount = jobs.filter((j) => ["CHECKED_IN", "IN_PROGRESS"].includes(j.status)).length;
  const isManager = ["ITA", "MGT"].includes(user?.department?.code) || user?.role?.level === "HEAD" || can("service.approve");

  return (
    <div data-testid="engineer-portal-page" className="space-y-4">
      <PageHeader
        eyebrow="Field Operations"
        title="Engineer Service Portal"
        subtitle={`Assigned site visits, stores spares, PLC/SCADA backup vault, and OTP job closure for ${user?.full_name || "Engineer"}.`}
      >
        <Button variant="outline" onClick={loadJobs} data-testid="eng-refresh-btn">
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">My Assigned Jobs</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">{jobs.length}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Active / Open</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-primary">{activeCount}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">On-Site / In Progress</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-amber-600">{checkedInCount}</div>
        </div>
        <div className="bg-card border rounded-lg p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">Closed Jobs</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-emerald-700">{jobs.filter((j) => j.status === "CLOSED").length}</div>
        </div>
      </div>

      {jobs.length === 0 ? (
        <EmptyState icon={Wrench} title="No assigned service jobs" text="Service orders assigned to you will appear here for mobile or desktop execution." />
      ) : (
        <div className="grid lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-2" data-testid="eng-job-list">
            {jobs.map((j) => {
              const activeSel = selected && Number(selected.id) === Number(j.id);
              return (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => openJob(j)}
                  data-testid={`eng-job-card-${j.id}`}
                  className={`w-full text-left bg-card border rounded-lg p-3.5 transition-colors hover:bg-muted/30 ${activeSel ? "ring-2 ring-primary border-primary" : ""}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-semibold text-primary whitespace-nowrap">{j.so_no}</div>
                      <div className="font-medium text-sm truncate mt-0.5">{j.customer_name}</div>
                    </div>
                    <StatusBadge status={j.status} />
                  </div>
                  <div className="text-xs text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="whitespace-nowrap">{String(j.service_type || "").replace(/_/g, " ")}</span>
                    <span className={`font-semibold whitespace-nowrap ${j.priority === "CRITICAL" ? "text-red-700" : j.priority === "HIGH" ? "text-orange-700" : ""}`}>{j.priority}</span>
                    {j.amc_no ? <span className="font-mono text-emerald-700 whitespace-nowrap">AMC: {j.amc_no}</span> : <span className="text-amber-700 whitespace-nowrap">Non-AMC</span>}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1 truncate">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">{j.site_address || j.plant_name || "Customer site"}</span>
                  </div>
                  <div className="mt-2 pt-2 border-t flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="truncate">{j.equipment_name || "Equipment"} {j.equipment_serial_no ? `(${j.equipment_serial_no})` : ""}</span>
                    <span className="tabular-nums whitespace-nowrap">Visit: {fmtDate(j.planned_visit_date || j.requested_visit_date)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-7">
            {!selected ? (
              <div className="bg-card border rounded-lg p-8 text-center text-sm text-muted-foreground">
                Select a service job on the left to record check-in, work logs, spares, PLC/SCADA backups, or close via Customer OTP.
              </div>
            ) : (
              <div className="bg-card border rounded-lg p-4 space-y-4" data-testid="eng-job-detail">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-primary">{selected.so_no}</span>
                      <StatusBadge status={selected.status} />
                      <span className={`text-[11px] px-2 py-0.5 rounded border whitespace-nowrap ${selected.chargeable ? "bg-amber-50 text-amber-800 border-amber-200" : "bg-emerald-50 text-emerald-800 border-emerald-200"}`}>
                        {selected.coverage_status?.replace(/_/g, " ")}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold mt-1">{selected.customer_name} — {selected.project_name || selected.plant_name || "Site Service"}</h2>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {selected.site_address || "—"} · Contact: {selected.customer_contact_person || "—"} ({selected.contact_phone || "—"})
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => downloadFile(`/service-orders/${selected.id}/report.pdf`, {}, `Service_Report_${selected.so_no}.pdf`)} data-testid="eng-pdf-btn">
                      <FileDown className="h-3.5 w-3.5 mr-1" />Report PDF
                    </Button>
                  </div>
                </div>

                {/* Coverage & SLA strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-muted/30 border rounded-md p-2.5 text-xs">
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Equipment &amp; S/N</div>
                    <div className="font-medium">{selected.equipment_name || "—"} <span className="font-mono text-muted-foreground">{selected.equipment_serial_no}</span></div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">AMC &amp; Spares</div>
                    <div className="font-medium">{selected.amc_no || "Non-AMC"} · {selected.spares_covered ? "Spares Covered" : "Spares Chargeable"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground flex items-center gap-1"><Clock className="h-3 w-3" />Resolution Target</div>
                    <div className="font-medium tabular-nums">{fmtDate(selected.sla_resolution_due_at)}</div>
                  </div>
                </div>

                {selected.complaint_description && (
                  <div className="text-xs bg-muted/20 border rounded-md p-2.5">
                    <span className="font-semibold text-muted-foreground uppercase text-[10px] block mb-0.5">Reported Issue</span>
                    {selected.complaint_description}
                  </div>
                )}

                {/* Quick Mobile Action Bar */}
                {selected.status !== "CLOSED" && selected.status !== "CANCELLED" && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => runFieldAction("ACCEPT")} data-testid="eng-accept-btn">
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />Accept Job
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => runFieldAction("CHECK_IN")} data-testid="eng-checkin-btn">
                      <LogIn className="h-3.5 w-3.5 mr-1" />Site Check-In
                    </Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => runFieldAction("WORK_UPDATE")} data-testid="eng-save-work-btn">
                      Save Diagnosis / Work Log
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => runFieldAction("SUBMIT_FOR_APPROVAL")} data-testid="eng-checkout-btn">
                      Check-Out &amp; Submit
                    </Button>
                  </div>
                )}

                {/* Diagnosis & Work Performed */}
                <div className="grid sm:grid-cols-2 gap-3 text-sm">
                  <Field label="Check-in Location">
                    <Input value={workForm.location} onChange={(e) => setWorkForm((p) => ({ ...p, location: e.target.value }))} data-testid="eng-location-input" />
                  </Field>
                  <Field label="Pending Work (if any)">
                    <Input value={workForm.pending_work} onChange={(e) => setWorkForm((p) => ({ ...p, pending_work: e.target.value }))} data-testid="eng-pending-input" />
                  </Field>
                  <Field label="Root Cause / Diagnosis" className="sm:col-span-2">
                    <Textarea rows={2} value={workForm.diagnosis} onChange={(e) => setWorkForm((p) => ({ ...p, diagnosis: e.target.value }))} data-testid="eng-diagnosis-input" />
                  </Field>
                  <Field label="Work Performed &amp; Resolution" className="sm:col-span-2">
                    <Textarea rows={2} value={workForm.work_performed} onChange={(e) => setWorkForm((p) => ({ ...p, work_performed: e.target.value }))} data-testid="eng-work-input" />
                  </Field>
                </div>

                {/* Spares Used / Requested */}
                <div className="border-t pt-3 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                    <PackagePlus className="h-3.5 w-3.5 text-primary" />Spare Parts &amp; Stores Issue ({selected.spares?.length || 0})
                  </div>
                  {(selected.spares || []).length > 0 && (
                    <div className="border rounded-md divide-y text-xs">
                      {selected.spares.map((sp) => (
                        <div key={sp.id} className="px-2.5 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono font-semibold mr-1.5">{sp.item_code}</span>
                            <span>{sp.item_name}</span>
                            <div className="text-[11px] text-muted-foreground tabular-nums">
                              Req: {sp.qty_requested} · Issued: {sp.qty_issued} · Consumed: {sp.qty_consumed} {sp.unit} ({sp.chargeable ? fmtINR(sp.unit_price) : "AMC Covered"})
                            </div>
                          </div>
                          <StatusBadge status={sp.stores_status} />
                        </div>
                      ))}
                    </div>
                  )}
                  {selected.status !== "CLOSED" && (
                    <form onSubmit={submitSpareRequest} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-6">
                        <Select value={spareForm.inventory_item_id} onValueChange={(v) => setSpareForm((p) => ({ ...p, inventory_item_id: v }))}>
                          <SelectTrigger data-testid="eng-spare-item"><SelectValue placeholder="Pick spare from inventory…" /></SelectTrigger>
                          <SelectContent>
                            {invItems.map((it) => (
                              <SelectItem key={it.id} value={String(it.id)}>
                                {it.item_code} · {it.name} (Stock: {it.current_stock ?? 0})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="sm:col-span-2">
                        <Input type="number" min="0.01" step="any" value={spareForm.qty_requested} onChange={(e) => setSpareForm((p) => ({ ...p, qty_requested: e.target.value }))} placeholder="Qty" data-testid="eng-spare-qty" />
                      </div>
                      <div className="sm:col-span-4">
                        <Button type="submit" size="sm" className="w-full" disabled={busy || !spareForm.inventory_item_id} data-testid="eng-spare-submit">
                          Request Spares
                        </Button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Versioned PLC/SCADA Backup Vault */}
                <div className="border-t pt-3 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                    <HardDriveDownload className="h-3.5 w-3.5 text-primary" />Versioned PLC / SCADA Backup Vault ({backups.length})
                  </div>
                  {backups.length > 0 && (
                    <div className="border rounded-md divide-y text-xs">
                      {backups.map((b) => (
                        <div key={b.id} className="px-2.5 py-2 flex items-center justify-between gap-2" data-testid={`eng-backup-${b.id}`}>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold whitespace-nowrap">{b.backup_type} v{b.version_no}</span>
                              {b.is_latest && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">Latest</span>}
                              <span className="truncate font-medium">{b.system_name}</span>
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              {b.original_filename} · SHA-256: {String(b.sha256 || "").slice(0, 12)}… · {b.change_summary || "No change notes"}
                            </div>
                          </div>
                          <Button size="sm" variant="outline" className="h-7 px-2 shrink-0" onClick={() => downloadFile(`/plc-backups/${b.id}/download`, {}, b.original_filename)}>
                            <Download className="h-3 w-3 mr-1" />Download
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  <form onSubmit={uploadBackup} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-muted/20 border rounded-md p-2.5">
                    <div className="sm:col-span-3">
                      <label className="text-[11px] text-muted-foreground">Type</label>
                      <Select value={backupForm.backup_type} onValueChange={(v) => setBackupForm((p) => ({ ...p, backup_type: v }))}>
                        <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                        <SelectContent>{BACKUP_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="text-[11px] text-muted-foreground">System / Panel</label>
                      <Input className="h-8" value={backupForm.system_name} onChange={(e) => setBackupForm((p) => ({ ...p, system_name: e.target.value }))} placeholder="Main PLC" />
                    </div>
                    <div className="sm:col-span-5">
                      <label className="text-[11px] text-muted-foreground">Change Summary</label>
                      <Input className="h-8" value={backupForm.change_summary} onChange={(e) => setBackupForm((p) => ({ ...p, change_summary: e.target.value }))} placeholder="Updated PID gain / tag list" />
                    </div>
                    <div className="sm:col-span-8">
                      <Input type="file" className="h-8 text-xs" onChange={(e) => setBackupForm((p) => ({ ...p, file: e.target.files?.[0] || null }))} data-testid="eng-backup-file" />
                    </div>
                    <div className="sm:col-span-4">
                      <Button type="submit" size="sm" className="w-full h-8" disabled={busy || !backupForm.file} data-testid="eng-backup-upload-btn">
                        <Upload className="h-3.5 w-3.5 mr-1" />Upload Backup
                      </Button>
                    </div>
                  </form>
                </div>

                {/* Customer Closure OTP Section */}
                {selected.status !== "CLOSED" && selected.status !== "CANCELLED" && (
                  <div className="border-t pt-3 flex flex-wrap items-center justify-between gap-2 bg-muted/30 rounded-md p-3">
                    <div className="text-xs">
                      <div className="font-semibold flex items-center gap-1.5">
                        <KeyRound className="h-3.5 w-3.5 text-primary" />Customer OTP Closure
                      </div>
                      <div className="text-muted-foreground">
                        {selected.has_active_otp
                          ? "Active 6-digit OTP is visible to the customer on their Customer Portal."
                          : "Send a 6-digit verification code to the customer's portal before closing."}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={busy} onClick={requestOtpForCustomer} data-testid="eng-issue-otp-btn">
                        Issue OTP to Customer
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => setOtpModalOpen(true)} data-testid="eng-verify-otp-open-btn">
                        <ShieldCheck className="h-3.5 w-3.5 mr-1" />Verify &amp; Close Job
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog open={otpModalOpen} onOpenChange={setOtpModalOpen}>
        <DialogContent className="sm:max-w-md" data-testid="eng-otp-dialog">
          <DialogHeader>
            <DialogTitle>Close Service Order {selected?.so_no}</DialogTitle>
            <DialogDescription>Enter the 6-digit closure OTP provided by the customer from their Customer Portal.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitOtpClose} className="space-y-3">
            {!overrideMode ? (
              <Field label="Customer 6-Digit Closure OTP" required>
                <Input
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit OTP"
                  className="font-mono text-lg tracking-widest text-center"
                  maxLength={6}
                  data-testid="eng-otp-input"
                  required
                />
              </Field>
            ) : (
              <Field label="Manager Exception Reason (min 8 chars)" required>
                <Textarea
                  rows={3}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Reason why customer could not verify OTP on site..."
                  data-testid="eng-otp-override-reason"
                  required
                />
              </Field>
            )}
            {isManager && (
              <button
                type="button"
                className="text-xs text-amber-700 hover:underline flex items-center gap-1"
                onClick={() => setOverrideMode((v) => !v)}
                data-testid="eng-otp-toggle-override"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {overrideMode ? "Use Customer OTP instead" : "Use Service Head / Admin Exception Override"}
              </button>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOtpModalOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy} data-testid="eng-otp-submit-btn">
                {busy ? "Verifying…" : overrideMode ? "Close via Exception" : "Verify & Close"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
