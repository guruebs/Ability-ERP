import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Building2, CheckCircle2, Copy, Download, FileCheck2, FileUp, Landmark,
  AlertTriangle, RefreshCw, ShieldCheck, ArrowRight, FileText, Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { errText } from "@/lib/api";
import { vendorPublicApi, vendorDownloadFile } from "@/lib/vendorApi";
import { Field, Loading, StatusBadge } from "@/components/erp/common";

const EMPTY_FORM = {
  company_name: "",
  business_type: "Private Limited",
  registered_address: "",
  city: "",
  state: "",
  pincode: "",
  country: "India",
  contact_person: "",
  designation: "",
  mobile: "",
  email: "",
  website: "",
  pan_number: "",
  gst_status: "REGISTERED",
  gstin: "",
  gst_type: "Regular",
  gst_address: "",
  account_holder_name: "",
  bank_name: "",
  branch_name: "",
  account_number: "",
  ifsc_code: "",
  account_type: "Current",
  nature_of_business: "",
  products_services: "",
  major_customers: "",
  years_of_experience: "",
  msme_registered: false,
  udyam_number: "",
  declaration_accepted: false,
  vendor_note: "",
};

const DOC_SLOTS = [
  { key: "PAN_CARD", label: "PAN Card", required: true },
  { key: "GST_CERTIFICATE", label: "GST Registration Certificate", note: "Required if GST Registered / Composition" },
  { key: "CANCELLED_CHEQUE", label: "Cancelled Cheque / Bank Account Proof", required: true },
  { key: "COMPANY_REG", label: "Company Registration Certificate", note: "Required for Pvt Ltd / Public / LLP / Partnership" },
  { key: "MSME_CERTIFICATE", label: "MSME / Udyam Certificate", note: "Optional" },
  { key: "COMPANY_PROFILE", label: "Company Profile", note: "Optional" },
];

export default function VendorRegistration() {
  const { token } = useParams();
  const navigate = useNavigate();
  const isTrackingMode = Boolean(token);

  const [config, setConfig] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [stagedDocs, setStagedDocs] = useState({}); // { PAN_CARD: { doc_id, upload_token, doc_type, original_filename, file_size } }
  const [existingDocs, setExistingDocs] = useState([]);
  const [uploadingSlot, setUploadingSlot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [submittedApp, setSubmittedApp] = useState(null);
  const [trackedApp, setTrackedApp] = useState(null);
  const [loadingTrack, setLoadingTrack] = useState(isTrackingMode);
  const [trackError, setTrackError] = useState("");

  const loadConfig = useCallback(async () => {
    try {
      const r = await vendorPublicApi.get("/config");
      setConfig(r.data);
    } catch {
      setConfig({
        company_name: "Ability Automation Solutions Pvt. Ltd.",
        max_upload_mb: 10,
        allowed_extensions: ["pdf", "jpg", "jpeg", "png"],
        business_types: ["Private Limited", "Public Limited", "Partnership", "Proprietorship", "LLP", "Other"],
        gst_statuses: ["REGISTERED", "UNREGISTERED", "COMPOSITION", "EXEMPT"],
        gst_types: ["Regular", "Composition", "SEZ", "Casual", "Unregistered"],
        account_types: ["Current", "Savings", "Cash Credit", "Overdraft"],
      });
    }
  }, []);

  const loadTracked = useCallback(async () => {
    if (!token) return;
    setLoadingTrack(true);
    setTrackError("");
    try {
      const r = await vendorPublicApi.get(`/track/${token}`);
      const a = r.data;
      setTrackedApp(a);
      setExistingDocs(a.documents || []);
      setForm({
        ...EMPTY_FORM,
        ...a,
        account_number: "", // kept blank unless vendor chooses to enter updated account number
        years_of_experience: a.years_of_experience ?? "",
        vendor_note: "",
      });
    } catch (e) {
      setTrackError(errText(e, "Tracking link not found or expired"));
    }
    setLoadingTrack(false);
  }, [token]);

  useEffect(() => {
    loadConfig();
    if (isTrackingMode) loadTracked();
  }, [loadConfig, loadTracked, isTrackingMode]);

  const set = (k) => (v) => {
    const val = v?.target ? v.target.value : v;
    setForm((prev) => ({ ...prev, [k]: val }));
  };

  const handleUpload = async (docType, file) => {
    if (!file) return;
    setUploadingSlot(docType);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("doc_type", docType);
    try {
      const r = await vendorPublicApi.post("/upload", fd);
      setStagedDocs((prev) => ({ ...prev, [docType]: r.data }));
      toast.success(`${docType.replace(/_/g, " ")} uploaded (${r.data.original_filename})`);
    } catch (e) {
      toast.error(errText(e, "Document upload failed"));
    }
    setUploadingSlot(null);
  };

  const submitForm = async (mode) => {
    setBusy(true);
    const docTokens = Object.values(stagedDocs).map((d) => ({
      doc_id: d.doc_id,
      upload_token: d.upload_token,
      doc_type: d.doc_type,
    }));
    const payload = {
      ...form,
      mode,
      document_tokens: docTokens,
    };
    try {
      if (isTrackingMode) {
        const r = await vendorPublicApi.put(`/track/${token}/resubmit`, payload);
        setTrackedApp(r.data.application);
        setExistingDocs(r.data.application.documents || []);
        setStagedDocs({});
        toast.success(mode === "DRAFT" ? "Draft saved" : "Application resubmitted for review");
      } else {
        const r = await vendorPublicApi.post("/register", payload);
        setSubmittedApp(r.data.application);
        toast.success(
          mode === "DRAFT"
            ? `Draft saved (${r.data.application.application_no})`
            : `Registration submitted (${r.data.application.application_no})`
        );
      }
    } catch (e) {
      toast.error(errText(e, "Could not submit registration"));
    }
    setBusy(false);
  };

  const copyTrackingUrl = (tok) => {
    const url = `${window.location.origin}/vendor-register/status/${tok}`;
    navigator.clipboard?.writeText(url);
    toast.success("Tracking URL copied to clipboard");
  };

  if (isTrackingMode && loadingTrack) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <Loading text="Loading application status…" />
      </div>
    );
  }

  if (isTrackingMode && trackError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <Card className="max-w-md w-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-700"><AlertTriangle className="h-5 w-5" />Invalid Tracking Link</CardTitle>
            <CardDescription>{trackError}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button asChild><Link to="/vendor-register">New Vendor Registration</Link></Button>
            <Button variant="outline" asChild><Link to="/vendor-portal/login">Vendor Login</Link></Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Confirmation Screen after initial Submit / Draft
  if (!isTrackingMode && submittedApp) {
    const trackUrl = `${window.location.origin}/vendor-register/status/${submittedApp.tracking_token}`;
    return (
      <div className="min-h-screen bg-slate-50 py-10 px-4">
        <div className="max-w-2xl mx-auto">
          <Card className="border-emerald-200 shadow-sm" data-testid="vendor-reg-confirmation">
            <CardHeader className="bg-emerald-50/70 border-b border-emerald-100">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <CardTitle className="text-xl text-slate-900">
                    {submittedApp.status === "DRAFT" ? "Vendor Registration Draft Saved" : "Vendor Registration Submitted"}
                  </CardTitle>
                  <CardDescription>
                    {submittedApp.status === "DRAFT"
                      ? "Use your secure tracking link below to resume and submit when ready."
                      : "Thank you. An acknowledgement email has been logged and our Purchase team will review your application."}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg border bg-white p-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Vendor Application Number</div>
                  <div className="text-lg font-mono font-bold text-slate-900 mt-0.5" data-testid="generated-app-no">{submittedApp.application_no}</div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Current Status</div>
                  <div className="mt-1"><StatusBadge status={submittedApp.status} /></div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Company Name</div>
                  <div className="text-sm font-medium text-slate-800 mt-0.5">{submittedApp.company_name}</div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Registered Email</div>
                  <div className="text-sm text-slate-700 mt-0.5">{submittedApp.email || "—"}</div>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="text-xs font-semibold text-slate-700">Secure Application Tracking Link</div>
                <div className="flex items-center gap-2">
                  <Input readOnly value={trackUrl} className="font-mono text-xs bg-white" data-testid="tracking-url-input" />
                  <Button type="button" variant="outline" size="sm" onClick={() => copyTrackingUrl(submittedApp.tracking_token)} data-testid="copy-tracking-url">
                    <Copy className="h-4 w-4 mr-1" />Copy
                  </Button>
                </div>
                <p className="text-[11px] text-slate-500">Bookmark this private link to monitor verification status or respond to clarification requests.</p>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <Button onClick={() => navigate(`/vendor-register/status/${submittedApp.tracking_token}`)} data-testid="open-tracking-page">
                  Track Application Status <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
                <Button variant="outline" asChild>
                  <Link to="/vendor-portal/login">Go to Vendor Login Portal</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const readOnly = isTrackingMode && trackedApp && !trackedApp.can_edit;
  const maxMb = config?.max_upload_mb || 10;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Banner */}
      <header className="bg-slate-900 text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-teal-400">
              {config?.company_name || "Ability Automation Solutions Pvt. Ltd."}
            </div>
            <h1 className="text-xl font-semibold tracking-tight mt-0.5">
              {isTrackingMode ? `Vendor Application Tracker · ${trackedApp?.application_no}` : "Vendor Registration Portal"}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="bg-transparent border-slate-600 text-slate-200 hover:bg-slate-800 hover:text-white" asChild>
              <Link to="/vendor-portal/login">Existing Vendor Login</Link>
            </Button>
            {isTrackingMode && (
              <Button variant="outline" size="sm" className="bg-transparent border-slate-600 text-slate-200 hover:bg-slate-800 hover:text-white" onClick={loadTracked}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />Refresh
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        {/* Status Summary Banner when in Tracking Mode */}
        {isTrackingMode && trackedApp && (
          <Card className="border-slate-200" data-testid="vendor-tracking-summary">
            <CardContent className="pt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500 uppercase tracking-wide font-medium">Application Status</div>
                  <div className="flex items-center gap-2.5 mt-1">
                    <span className="font-mono font-bold text-lg">{trackedApp.application_no}</span>
                    <StatusBadge status={trackedApp.status} />
                    {trackedApp.vendor_code && (
                      <span className="font-mono text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-semibold">
                        Vendor Code: {trackedApp.vendor_code}
                      </span>
                    )}
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={() => copyTrackingUrl(trackedApp.tracking_token)}>
                  <Copy className="h-3.5 w-3.5 mr-1.5" />Copy Tracking Link
                </Button>
              </div>

              {trackedApp.status === "CLARIFICATION_REQUIRED" && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="clarification-banner">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-700" />
                    Clarification / Additional Documents Requested
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{trackedApp.clarification_remarks}</p>
                  <p className="text-xs text-amber-800 mt-2">Update the relevant fields or upload revised documents below and click Resubmit Application.</p>
                </div>
              )}

              {trackedApp.status === "REJECTED" && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                  <div className="font-semibold">Application Not Approved</div>
                  <p className="mt-1">{trackedApp.rejection_reason}</p>
                </div>
              )}

              {trackedApp.status === "APPROVED" && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">Vendor Onboarding Approved ({trackedApp.vendor_code})</div>
                    <p className="text-xs mt-0.5">Your login invitation has been sent to {trackedApp.email}. Sign in to submit invoices and track payments.</p>
                  </div>
                  <Button size="sm" asChild><Link to="/vendor-portal/login">Open Vendor Login Portal</Link></Button>
                </div>
              )}

              {Array.isArray(trackedApp.history) && trackedApp.history.length > 0 && (
                <div className="border-t pt-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Application Timeline</div>
                  <div className="space-y-1.5">
                    {trackedApp.history.map((h) => (
                      <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 rounded px-3 py-1.5 border">
                        <div>
                          <span className="font-semibold text-slate-800">{h.action.replace(/_/g, " ")}</span>
                          {h.remarks && <span className="text-slate-600"> — {h.remarks}</span>}
                        </div>
                        <div className="text-slate-500 flex items-center gap-2">
                          <span>{h.actor_name}</span>
                          <span>·</span>
                          <span>{String(h.created_at || "").replace("T", " ").slice(0, 16)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Section A: Company Information */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><Building2 className="h-4 w-4 text-teal-700" />A. Company Information</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Company / Business Name" required className="md:col-span-2">
              <Input disabled={readOnly} value={form.company_name} onChange={set("company_name")} data-testid="vr-company-name" placeholder="Legal entity name" />
            </Field>
            <Field label="Business Type" required>
              <Select disabled={readOnly} value={form.business_type} onValueChange={set("business_type")}>
                <SelectTrigger data-testid="vr-business-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(config?.business_types || ["Private Limited", "Public Limited", "Partnership", "Proprietorship", "LLP", "Other"]).map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Registered Office Address" required className="md:col-span-3">
              <Textarea disabled={readOnly} rows={2} value={form.registered_address} onChange={set("registered_address")} data-testid="vr-address" />
            </Field>
            <Field label="City" required><Input disabled={readOnly} value={form.city} onChange={set("city")} data-testid="vr-city" /></Field>
            <Field label="State" required><Input disabled={readOnly} value={form.state} onChange={set("state")} data-testid="vr-state" /></Field>
            <Field label="PIN Code" required><Input disabled={readOnly} value={form.pincode} onChange={set("pincode")} data-testid="vr-pincode" maxLength={12} /></Field>
            <Field label="Country" required><Input disabled={readOnly} value={form.country} onChange={set("country")} data-testid="vr-country" /></Field>
            <Field label="Contact Person Name" required><Input disabled={readOnly} value={form.contact_person} onChange={set("contact_person")} data-testid="vr-contact-person" /></Field>
            <Field label="Designation" required><Input disabled={readOnly} value={form.designation} onChange={set("designation")} data-testid="vr-designation" /></Field>
            <Field label="Mobile Number" required><Input disabled={readOnly} value={form.mobile} onChange={set("mobile")} data-testid="vr-mobile" placeholder="+91 98XXXXXXXX" /></Field>
            <Field label="Email Address" required><Input disabled={readOnly} type="email" value={form.email} onChange={set("email")} data-testid="vr-email" /></Field>
            <Field label="Website (optional)"><Input disabled={readOnly} value={form.website} onChange={set("website")} data-testid="vr-website" placeholder="https://example.com" /></Field>
          </CardContent>
        </Card>

        {/* Section B: Tax Information */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-teal-700" />B. Tax Information</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="PAN Number" required>
              <Input disabled={readOnly} maxLength={10} value={form.pan_number} onChange={(e) => set("pan_number")(e.target.value.toUpperCase())} data-testid="vr-pan" placeholder="ABCDE1234F" className="font-mono uppercase" />
            </Field>
            <Field label="GST Registration Status" required>
              <Select disabled={readOnly} value={form.gst_status} onValueChange={set("gst_status")}>
                <SelectTrigger data-testid="vr-gst-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(config?.gst_statuses || ["REGISTERED", "UNREGISTERED", "COMPOSITION", "EXEMPT"]).map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="GST Registration Type">
              <Select disabled={readOnly || form.gst_status === "UNREGISTERED"} value={form.gst_type || "Regular"} onValueChange={set("gst_type")}>
                <SelectTrigger data-testid="vr-gst-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(config?.gst_types || ["Regular", "Composition", "SEZ", "Casual", "Unregistered"]).map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="GSTIN" required={["REGISTERED", "COMPOSITION"].includes(form.gst_status)}>
              <Input disabled={readOnly || form.gst_status === "UNREGISTERED"} maxLength={15} value={form.gstin} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} data-testid="vr-gstin" placeholder="27ABCDE1234F1Z5" className="font-mono uppercase" />
            </Field>
            <Field label="Registered GST Address" required={["REGISTERED", "COMPOSITION"].includes(form.gst_status)} className="md:col-span-2">
              <Input disabled={readOnly || form.gst_status === "UNREGISTERED"} value={form.gst_address} onChange={set("gst_address")} data-testid="vr-gst-address" />
            </Field>
          </CardContent>
        </Card>

        {/* Section C: Bank Account Information */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><Landmark className="h-4 w-4 text-teal-700" />C. Bank Account Information</CardTitle>
            <CardDescription>Bank details are encrypted at rest and verified before payments are released.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Account Holder Name" required><Input disabled={readOnly} value={form.account_holder_name} onChange={set("account_holder_name")} data-testid="vr-acc-holder" /></Field>
            <Field label="Bank Name" required><Input disabled={readOnly} value={form.bank_name} onChange={set("bank_name")} data-testid="vr-bank-name" /></Field>
            <Field label="Branch Name" required><Input disabled={readOnly} value={form.branch_name} onChange={set("branch_name")} data-testid="vr-branch-name" /></Field>
            <Field label={isTrackingMode && trackedApp?.account_number_masked ? `Account Number (Current: ${trackedApp.account_number_masked})` : "Account Number"} required={!isTrackingMode}>
              <Input disabled={readOnly} value={form.account_number} onChange={set("account_number")} data-testid="vr-acc-no" placeholder={isTrackingMode ? "Leave blank to keep existing" : "Numeric account number"} className="font-mono" />
            </Field>
            <Field label="IFSC Code" required>
              <Input disabled={readOnly} maxLength={11} value={form.ifsc_code} onChange={(e) => set("ifsc_code")(e.target.value.toUpperCase())} data-testid="vr-ifsc" placeholder="HDFC0000123" className="font-mono uppercase" />
            </Field>
            <Field label="Account Type" required>
              <Select disabled={readOnly} value={form.account_type} onValueChange={set("account_type")}>
                <SelectTrigger data-testid="vr-acc-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(config?.account_types || ["Current", "Savings", "Cash Credit", "Overdraft"]).map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </CardContent>
        </Card>

        {/* Section D: Business Information */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><FileText className="h-4 w-4 text-teal-700" />D. Business Information</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Nature of Business" required><Input disabled={readOnly} value={form.nature_of_business} onChange={set("nature_of_business")} data-testid="vr-nature" placeholder="e.g. Manufacturer / Trader / Service" /></Field>
            <Field label="Products / Services Offered" required className="md:col-span-2"><Input disabled={readOnly} value={form.products_services} onChange={set("products_services")} data-testid="vr-products" /></Field>
            <Field label="Major Customers" className="md:col-span-2"><Input disabled={readOnly} value={form.major_customers} onChange={set("major_customers")} data-testid="vr-major-customers" /></Field>
            <Field label="Years of Experience"><Input disabled={readOnly} type="number" min="0" value={form.years_of_experience} onChange={set("years_of_experience")} data-testid="vr-years" /></Field>
            <Field label="MSME Registration">
              <Select disabled={readOnly} value={form.msme_registered ? "Yes" : "No"} onValueChange={(v) => set("msme_registered")(v === "Yes")}>
                <SelectTrigger data-testid="vr-msme"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="No">No</SelectItem>
                  <SelectItem value="Yes">Yes</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {form.msme_registered && (
              <Field label="Udyam Registration Number" required className="md:col-span-2">
                <Input disabled={readOnly} value={form.udyam_number} onChange={(e) => set("udyam_number")(e.target.value.toUpperCase())} data-testid="vr-udyam" placeholder="UDYAM-XX-00-0000000" className="font-mono uppercase" />
              </Field>
            )}
          </CardContent>
        </Card>

        {/* Section E: Required Documents */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><FileUp className="h-4 w-4 text-teal-700" />E. Required Documents</CardTitle>
            <CardDescription>Allowed formats: PDF, JPG, PNG · Maximum {maxMb} MB per file.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {DOC_SLOTS.map((slot) => {
                const staged = stagedDocs[slot.key];
                const saved = existingDocs.find((d) => d.doc_type === slot.key);
                const isReq =
                  slot.required ||
                  (slot.key === "GST_CERTIFICATE" && ["REGISTERED", "COMPOSITION"].includes(form.gst_status)) ||
                  (slot.key === "COMPANY_REG" && ["Private Limited", "Public Limited", "LLP", "Partnership"].includes(form.business_type));

                return (
                  <div key={slot.key} className="rounded-lg border bg-white p-3 flex flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900">
                          {slot.label} {isReq && <span className="text-red-600">*</span>}
                        </span>
                        {(staged || saved) && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            <FileCheck2 className="h-3 w-3" /> {staged ? "Uploaded" : "On File"}
                          </span>
                        )}
                      </div>
                      {slot.note && <div className="text-[11px] text-slate-500 mt-0.5">{slot.note}</div>}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="text-xs text-slate-600 truncate max-w-[210px]">
                        {staged ? staged.original_filename : saved ? saved.original_filename : "No file selected"}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {saved && isTrackingMode && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => vendorDownloadFile(`/track/${token}/documents/${saved.id}/download`, saved.original_filename, true)}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {!readOnly && (
                          <label className="inline-flex items-center gap-1.5 cursor-pointer rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                            <FileUp className="h-3.5 w-3.5" />
                            {uploadingSlot === slot.key ? "Uploading…" : staged || saved ? "Replace" : "Upload"}
                            <input
                              type="file"
                              accept=".pdf,.jpg,.jpeg,.png"
                              className="hidden"
                              data-testid={`vr-upload-${slot.key}`}
                              disabled={uploadingSlot === slot.key}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) handleUpload(slot.key, f);
                                e.target.value = "";
                              }}
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {isTrackingMode && !readOnly && trackedApp?.status === "CLARIFICATION_REQUIRED" && (
              <Field label="Clarification Response Note" className="pt-2">
                <Textarea rows={2} value={form.vendor_note} onChange={set("vendor_note")} placeholder="Describe corrections or updated documents…" data-testid="vr-resubmit-note" />
              </Field>
            )}

            {!readOnly && (
              <div className="pt-3 border-t space-y-4">
                <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <Checkbox
                    checked={!!form.declaration_accepted}
                    onCheckedChange={(c) => set("declaration_accepted")(!!c)}
                    data-testid="vr-declaration"
                    className="mt-0.5"
                  />
                  <span>
                    I/We hereby declare that all information, bank details, tax registrations, and documents submitted above are genuine, accurate, and complete. We understand that furnishing false information may lead to rejection or suspension.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => submitForm("DRAFT")} data-testid="vr-save-draft">
                    <Clock className="h-4 w-4 mr-1.5" />Save Draft
                  </Button>
                  <Button type="button" disabled={busy} onClick={() => submitForm("SUBMIT")} data-testid="vr-submit">
                    {busy ? "Submitting…" : isTrackingMode && trackedApp?.status === "CLARIFICATION_REQUIRED" ? "Resubmit Registration" : "Submit Registration"}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
