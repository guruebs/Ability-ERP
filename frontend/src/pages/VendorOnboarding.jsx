import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2, Copy, Download, Eye, Mail, MessageSquareShare, RefreshCw, Search,
  ShieldCheck, UserCheck, UserX, PauseCircle, PlayCircle, AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { EmptyState, Field, KV, Loading, PageHeader, StatusBadge } from "@/components/erp/common";

const CATEGORIES = ["Electrical", "Mechanical", "Instrumentation", "Automation", "Civil", "Logistics", "Services", "Software/IT", "Other"];
const STATUSES = ["ALL", "DRAFT", "SUBMITTED", "UNDER_REVIEW", "CLARIFICATION_REQUIRED", "RESUBMITTED", "APPROVED", "REJECTED", "SUSPENDED"];

export default function VendorOnboarding() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState("applications");
  const [apps, setApps] = useState(null);
  const [changeReqs, setChangeReqs] = useState([]);
  const [status, setStatus] = useState("ALL");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState(null);
  const [verifyFlags, setVerifyFlags] = useState({ pan_verified: false, gst_verified: false, bank_verified: false, docs_verified: false });
  const [category, setCategory] = useState("Electrical");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [portalCreds, setPortalCreds] = useState(null);

  const isApprover = can("vendor_onboarding.approve") && (
    user?.department?.code === "ITA" ||
    user?.department?.code === "MGT" ||
    user?.department?.code === "PUR" ||
    ["System Administrator", "Managing Director"].includes(user?.role?.name)
  );

  const load = useCallback(async () => {
    try {
      const [aRes, cRes] = await Promise.all([
        api.get("/vendor-admin/applications", { params: { status: status !== "ALL" ? status : undefined, q: q || undefined } }),
        api.get("/vendor-admin/change-requests"),
      ]);
      setApps(aRes.data || []);
      setChangeReqs(cRes.data || []);
    } catch (e) {
      toast.error(errText(e));
      setApps([]);
    }
  }, [status, q]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (app) => {
    try {
      const r = await api.get(`/vendor-admin/applications/${app.id}`);
      const d = r.data;
      setSelected(d);
      setVerifyFlags({
        pan_verified: !!d.verification?.pan_verified,
        gst_verified: !!d.verification?.gst_verified,
        bank_verified: !!d.verification?.bank_verified,
        docs_verified: !!d.verification?.docs_verified,
      });
      setCategory(d.vendor_category || "Electrical");
      setRemarks(d.internal_remarks || "");
      setPortalCreds(null);
    } catch (e) { toast.error(errText(e)); }
  };

  const registrationUrl = `${window.location.origin}/vendor-register`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`Please complete your Vendor Registration with Ability ERP here: ${registrationUrl}`)}`;
  const mailtoUrl = `mailto:?subject=${encodeURIComponent("Vendor Registration Invitation – Ability ERP")}&body=${encodeURIComponent(`Dear Partner,\n\nPlease complete your Vendor Registration and upload KYC/Bank/Tax documents using the link below:\n${registrationUrl}\n\nRegards,\nPurchase Team`)}`;

  const copyLink = () => {
    navigator.clipboard?.writeText(registrationUrl);
    toast.success("Vendor registration link copied");
  };

  const runAction = async (endpoint, body, successMsg) => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await api.post(`/vendor-admin/applications/${selected.id}/${endpoint}`, body);
      toast.success(successMsg);
      if (r.data?.portal_invitation) {
        setPortalCreds(r.data.portal_invitation);
        setSelected(r.data.application);
      } else {
        setSelected(r.data);
      }
      load();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const suspendOrReactivate = async (app, suspend) => {
    if (!app.vendor_id) return;
    setBusy(true);
    try {
      await api.post(`/vendor-admin/vendors/${app.vendor_id}/${suspend ? "suspend" : "reactivate"}`, {
        remarks: remarks || (suspend ? "Suspended by Admin/Purchase" : "Reactivated by Admin/Purchase"),
      });
      toast.success(suspend ? "Vendor suspended" : "Vendor reactivated");
      openDetail(app);
      load();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const decideChangeReq = async (cr, decision) => {
    setBusy(true);
    try {
      await api.post(`/vendor-admin/change-requests/${cr.id}/decide`, { decision, remarks: `${decision} by ${user?.full_name}` });
      toast.success(`Change request ${decision.toLowerCase()}d`);
      load();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const pendingChangeCount = changeReqs.filter((c) => c.status === "PENDING_APPROVAL").length;

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Purchase · Vendor Onboarding" title="Vendor Registration & Approval" subtitle="Share registration links, verify PAN/GST/bank proofs, approve suppliers, and process bank update requests.">
        <Button variant="outline" onClick={load} data-testid="vo-refresh"><RefreshCw className="h-4 w-4 mr-1.5" />Refresh</Button>
      </PageHeader>

      {/* Shareable Public Registration Link Card */}
      <Card className="border-teal-200 bg-teal-50/40" data-testid="vo-share-card">
        <CardContent className="pt-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 flex-1 min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-teal-800">Public Vendor Registration Portal Link (No ERP Login Required)</div>
            <div className="flex items-center gap-2">
              <Input readOnly value={registrationUrl} className="bg-white font-mono text-xs" data-testid="vo-share-url" />
              <Button type="button" variant="outline" size="sm" onClick={copyLink} data-testid="vo-copy-link">
                <Copy className="h-4 w-4 mr-1" />Copy Link
              </Button>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="outline" size="sm" asChild>
              <a href={mailtoUrl}><Mail className="h-4 w-4 mr-1.5" />Share via Email</a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"><MessageSquareShare className="h-4 w-4 mr-1.5" />Share via WhatsApp</a>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button variant={tab === "applications" ? "default" : "outline"} size="sm" onClick={() => setTab("applications")} data-testid="vo-tab-apps">
            Vendor Applications ({apps?.length ?? 0})
          </Button>
          <Button variant={tab === "changes" ? "default" : "outline"} size="sm" onClick={() => setTab("changes")} data-testid="vo-tab-changes">
            Profile / Bank Change Requests {pendingChangeCount > 0 && <span className="ml-1.5 rounded bg-amber-500 text-white px-1.5 py-0.5 text-[10px]">{pendingChangeCount}</span>}
          </Button>
        </div>

        {tab === "applications" && (
          <div className="flex flex-wrap gap-2">
            <div className="relative w-64">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search company, PAN, GSTIN, App #…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="vo-search" />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-52" data-testid="vo-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* Applications Table */}
      {tab === "applications" && (
        apps === null ? <Loading /> : apps.length === 0 ? (
          <EmptyState icon={UserCheck} title="No vendor applications found" text="Share the registration link above with prospective suppliers to receive onboarding applications." />
        ) : (
          <div className="border rounded-lg bg-white overflow-x-auto" data-testid="vo-apps-table">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>App #</TableHead><TableHead>Company Name</TableHead><TableHead>Contact</TableHead>
                  <TableHead>PAN / GSTIN</TableHead><TableHead>Category</TableHead><TableHead>Vendor Code</TableHead>
                  <TableHead>Status</TableHead><TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {apps.map((a) => (
                  <TableRow key={a.id} data-testid={`vo-app-row-${a.id}`}>
                    <TableCell className="font-mono text-xs font-semibold">{a.application_no}</TableCell>
                    <TableCell className="font-medium">{a.company_name}<div className="text-[11px] text-slate-500">{a.city}, {a.state}</div></TableCell>
                    <TableCell className="text-xs">{a.contact_person}<div className="text-[11px] text-slate-500">{a.email}</div></TableCell>
                    <TableCell className="font-mono text-[11px]">{a.pan_number || "—"}<div className="text-slate-500">{a.gstin || "Unregistered"}</div></TableCell>
                    <TableCell className="text-xs">{a.vendor_category || "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{a.vendor_code || "—"}</TableCell>
                    <TableCell><StatusBadge status={a.status} /></TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Button variant="outline" size="sm" onClick={() => openDetail(a)} data-testid={`vo-review-${a.id}`}>
                        <Eye className="h-3.5 w-3.5 mr-1" />Review
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )
      )}

      {/* Change Requests Table */}
      {tab === "changes" && (
        <div className="border rounded-lg bg-white overflow-x-auto" data-testid="vo-changes-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Request #</TableHead><TableHead>Vendor</TableHead><TableHead>Type</TableHead>
                <TableHead>Requested Changes</TableHead><TableHead>Reason</TableHead><TableHead>Proof Docs</TableHead>
                <TableHead>Status</TableHead><TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {changeReqs.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-8 text-slate-500">No change requests submitted.</TableCell></TableRow>
              ) : changeReqs.map((cr) => (
                <TableRow key={cr.id}>
                  <TableCell className="font-mono text-xs">{cr.request_no}</TableCell>
                  <TableCell className="text-xs font-medium">{cr.vendor_name}<div className="font-mono text-slate-500">{cr.vendor_code}</div></TableCell>
                  <TableCell><span className="text-xs font-semibold">{cr.change_type}</span></TableCell>
                  <TableCell className="text-xs max-w-xs truncate">{JSON.stringify(cr.requested_changes)}</TableCell>
                  <TableCell className="text-xs">{cr.reason}</TableCell>
                  <TableCell className="text-xs">
                    {(cr.documents || []).map((d) => (
                      <Button key={d.id} variant="ghost" size="sm" onClick={() => downloadFile(`/vendor-admin/vendor-documents/${d.id}/download`, undefined, d.original_filename)}>
                        <Download className="h-3.5 w-3.5 mr-1" />{d.original_filename}
                      </Button>
                    ))}
                  </TableCell>
                  <TableCell><StatusBadge status={cr.status} /></TableCell>
                  <TableCell className="whitespace-nowrap space-x-1">
                    {cr.status === "PENDING_APPROVAL" && isApprover && (
                      <>
                        <Button size="sm" disabled={busy} onClick={() => decideChangeReq(cr, "APPROVE")} data-testid={`vo-cr-approve-${cr.id}`}>Approve</Button>
                        <Button size="sm" variant="destructive" disabled={busy} onClick={() => decideChangeReq(cr, "REJECT")}>Reject</Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Application Detail & Approval Modal */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="vo-detail-dialog">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span>{selected.company_name}</span>
                  <span className="font-mono text-xs bg-slate-100 px-2 py-0.5 rounded">{selected.application_no}</span>
                  <StatusBadge status={selected.status} />
                  {selected.vendor_code && <span className="font-mono text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">{selected.vendor_code}</span>}
                </DialogTitle>
                <DialogDescription>Submitted {selected.submitted_at ? String(selected.submitted_at).replace("T", " ").slice(0, 16) : "Draft"} · {selected.business_type}</DialogDescription>
              </DialogHeader>

              {portalCreds && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 space-y-1 text-sm text-emerald-950" data-testid="vo-portal-creds-box">
                  <div className="font-semibold flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-700" />Vendor Approved & Portal Invitation Generated</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
                    <div>Vendor Code: <strong className="font-mono">{portalCreds.vendor_code}</strong></div>
                    <div>Portal Email: <strong className="font-mono">{portalCreds.username}</strong></div>
                    <div>Temporary Password: <strong className="font-mono">{portalCreds.temp_password}</strong></div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm border rounded-lg p-3 bg-slate-50/60">
                <KV label="Contact Person" value={`${selected.contact_person} (${selected.designation})`} />
                <KV label="Mobile / Email" value={`${selected.mobile} · ${selected.email}`} />
                <KV label="Address" value={`${selected.registered_address}, ${selected.city}, ${selected.state} - ${selected.pincode}`} />
                <KV label="PAN Number" value={selected.pan_number} mono />
                <KV label="GST Status / GSTIN" value={`${selected.gst_status} · ${selected.gstin || "N/A"}`} mono />
                <KV label="MSME / Udyam" value={selected.msme_registered ? `Yes (${selected.udyam_number})` : "No"} />
                <KV label="Account Holder / Bank" value={`${selected.account_holder_name} · ${selected.bank_name} (${selected.branch_name})`} />
                <KV label="Bank Account Number" value={selected.account_number_plain || selected.account_number_masked} mono />
                <KV label="IFSC / Account Type" value={`${selected.ifsc_code || "—"} · ${selected.account_type}`} mono />
              </div>

              {/* Submitted Documents */}
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Submitted KYC & Bank Documents</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(selected.documents || []).map((d) => (
                    <div key={d.id} className="flex items-center justify-between border rounded px-3 py-2 bg-white text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800">{d.doc_type.replace(/_/g, " ")}</div>
                        <div className="text-slate-500 truncate">{d.original_filename}</div>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => downloadFile(`/vendor-admin/applications/${selected.id}/documents/${d.id}/download`, undefined, d.original_filename)} data-testid={`vo-doc-dl-${d.id}`}>
                        <Download className="h-3.5 w-3.5 mr-1" />Download
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Verification Checklist & Category Assignment */}
              {!["APPROVED", "REJECTED", "SUSPENDED"].includes(selected.status) && (
                <div className="border rounded-lg p-3 space-y-3 bg-white">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-teal-700" /> Verification & Internal Remarks
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    {[
                      ["pan_verified", "PAN Verified"],
                      ["gst_verified", "GSTIN Verified"],
                      ["bank_verified", "Bank / Cheque Verified"],
                      ["docs_verified", "All Docs Verified"],
                    ].map(([k, lbl]) => (
                      <label key={k} className="flex items-center gap-2 cursor-pointer">
                        <Checkbox checked={!!verifyFlags[k]} onCheckedChange={(c) => setVerifyFlags((p) => ({ ...p, [k]: !!c }))} data-testid={`vo-flag-${k}`} />
                        <span>{lbl}</span>
                      </label>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <Field label="Assign Vendor Category">
                      <Select value={category} onValueChange={setCategory}>
                        <SelectTrigger data-testid="vo-category-select"><SelectValue /></SelectTrigger>
                        <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                      </Select>
                    </Field>
                    <Field label="Remarks (Internal or Clarification / Rejection reason)" className="md:col-span-2">
                      <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="vo-remarks" placeholder="Enter verification notes, clarification request, or approval remarks…" />
                    </Field>
                  </div>
                </div>
              )}

              {/* Approval Audit History */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Approval & Verification History</div>
                {(selected.history || []).map((h) => (
                  <div key={h.id} className="flex flex-wrap justify-between gap-2 text-xs border rounded px-3 py-1.5 bg-slate-50">
                    <div>
                      <strong>{h.action}</strong>
                      {h.visibility === "INTERNAL" && <span className="ml-1.5 text-[10px] bg-slate-200 px-1.5 py-0.5 rounded">INTERNAL</span>}
                      {h.remarks && <span className="text-slate-600"> — {h.remarks}</span>}
                    </div>
                    <div className="text-slate-500">{h.actor_name} · {String(h.created_at || "").replace("T", " ").slice(0, 16)}</div>
                  </div>
                ))}
              </div>

              <DialogFooter className="flex flex-wrap gap-2 justify-between pt-2">
                <div className="flex flex-wrap gap-2">
                  {["SUBMITTED", "RESUBMITTED"].includes(selected.status) && (
                    <Button variant="outline" disabled={busy} onClick={() => runAction("start-review", { remarks }, "Marked Under Review")} data-testid="vo-start-review">
                      Start Review
                    </Button>
                  )}
                  {["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"].includes(selected.status) && (
                    <>
                      <Button variant="outline" disabled={busy} onClick={() => runAction("verify", { ...verifyFlags, vendor_category: category, internal_remarks: remarks }, "Verification saved")} data-testid="vo-save-verify">
                        Save Verification
                      </Button>
                      <Button variant="outline" className="border-amber-300 text-amber-800 hover:bg-amber-50" disabled={busy} onClick={() => runAction("clarify", { remarks }, "Clarification requested")} data-testid="vo-clarify">
                        <AlertTriangle className="h-4 w-4 mr-1" />Request Clarification
                      </Button>
                    </>
                  )}
                  {selected.status === "APPROVED" && isApprover && (
                    <Button variant="outline" className="border-orange-300 text-orange-800" disabled={busy} onClick={() => suspendOrReactivate(selected, true)} data-testid="vo-suspend">
                      <PauseCircle className="h-4 w-4 mr-1" />Suspend Vendor
                    </Button>
                  )}
                  {selected.status === "SUSPENDED" && isApprover && (
                    <Button variant="outline" className="border-emerald-300 text-emerald-800" disabled={busy} onClick={() => suspendOrReactivate(selected, false)} data-testid="vo-reactivate">
                      <PlayCircle className="h-4 w-4 mr-1" />Reactivate Vendor
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"].includes(selected.status) && isApprover && (
                    <>
                      <Button variant="destructive" disabled={busy} onClick={() => runAction("reject", { remarks }, "Application rejected")} data-testid="vo-reject">
                        <UserX className="h-4 w-4 mr-1" />Reject
                      </Button>
                      <Button disabled={busy} onClick={() => runAction("approve", { vendor_category: category, remarks }, "Vendor approved & portal activated")} data-testid="vo-approve">
                        <CheckCircle2 className="h-4 w-4 mr-1" />Approve & Generate Code
                      </Button>
                    </>
                  )}
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
