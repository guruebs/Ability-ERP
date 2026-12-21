import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Building2, CheckCircle2, Download, FilePlus2, FileText, KeyRound, Landmark,
  LayoutDashboard, LogOut, Pencil, Plus, RefreshCw, ShieldAlert, Upload, AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { errText } from "@/lib/api";
import { vendorApi, setVendorToken, getVendorToken, vendorDownloadFile } from "@/lib/vendorApi";
import { Field, KV, Loading, StatusBadge } from "@/components/erp/common";

const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const EMPTY_INVOICE = {
  invoice_number: "",
  invoice_date: new Date().toISOString().slice(0, 10),
  invoice_type: "PO_BASED",
  po_number: "",
  po_date: "",
  project_name: "",
  project_location: "",
  basic_amount: "",
  cgst_amount: "0",
  sgst_amount: "0",
  igst_amount: "0",
  other_charges: "0",
  tds_amount: "0",
  remarks: "",
  resubmit_note: "",
};

function ChangePasswordCard({ vendorUser, onUpdated, onLogout }) {
  const [cur, setCur] = useState("");
  const [nxt, setNxt] = useState("");
  const [cfm, setCfm] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (nxt !== cfm) { toast.error("New password and confirmation do not match"); return; }
    setBusy(true);
    try {
      const r = await vendorApi.post("/auth/change-password", { current_password: cur, new_password: nxt });
      toast.success("Password updated");
      onUpdated(r.data.vendor_user);
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <Card className="max-w-md w-full">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-teal-700" />Update Temporary Password</CardTitle>
          <CardDescription>Welcome {vendorUser.company_name}. Set a permanent password (min 8 chars, upper, lower, digit, symbol).</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-3">
            <Field label="Current / Temporary Password" required><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} data-testid="vp-cur-pw" /></Field>
            <Field label="New Password" required><Input type="password" value={nxt} onChange={(e) => setNxt(e.target.value)} data-testid="vp-new-pw" /></Field>
            <Field label="Confirm New Password" required><Input type="password" value={cfm} onChange={(e) => setCfm(e.target.value)} data-testid="vp-cfm-pw" /></Field>
            <div className="flex justify-between pt-2">
              <Button type="button" variant="outline" onClick={onLogout}>Sign out</Button>
              <Button type="submit" disabled={busy} data-testid="vp-save-pw">{busy ? "Saving…" : "Update Password"}</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function InvoiceFormDialog({ open, onOpenChange, vendorUser, pos, editing, onSaved }) {
  const [f, setF] = useState(EMPTY_INVOICE);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [supportDocs, setSupportDocs] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      if (editing) {
        setF({
          ...EMPTY_INVOICE,
          ...editing,
          basic_amount: String(editing.basic_amount ?? ""),
          cgst_amount: String(editing.cgst_amount ?? "0"),
          sgst_amount: String(editing.sgst_amount ?? "0"),
          igst_amount: String(editing.igst_amount ?? "0"),
          other_charges: String(editing.other_charges ?? "0"),
          tds_amount: String(editing.tds_amount ?? "0"),
          resubmit_note: "",
        });
        const existingPdf = (editing.documents || []).find((d) => d.doc_role === "INVOICE_PDF") || null;
        setPdfDoc(existingPdf ? { ...existingPdf, existing: true } : null);
        setSupportDocs((editing.documents || []).filter((d) => d.doc_role !== "INVOICE_PDF").map((d) => ({ ...d, existing: true })));
      } else {
        setF(EMPTY_INVOICE);
        setPdfDoc(null);
        setSupportDocs([]);
      }
    }
  }, [open, editing]);

  const set = (k) => (v) => {
    const val = v?.target ? v.target.value : v;
    setF((prev) => ({ ...prev, [k]: val }));
  };

  const selectPo = (poNo) => {
    const po = pos.find((p) => p.po_no === poNo);
    setF((prev) => ({
      ...prev,
      po_number: poNo,
      po_date: po?.po_date || prev.po_date,
      project_name: po?.project_name || prev.project_name,
      project_location: po?.project_location || prev.project_location,
    }));
  };

  const computedTotal = useMemo(() => {
    const n = (x) => Number(x || 0) || 0;
    return Math.round((n(f.basic_amount) + n(f.cgst_amount) + n(f.sgst_amount) + n(f.igst_amount) + n(f.other_charges) - n(f.tds_amount)) * 100) / 100;
  }, [f.basic_amount, f.cgst_amount, f.sgst_amount, f.igst_amount, f.other_charges, f.tds_amount]);

  const uploadDoc = async (role, file) => {
    if (!file) return;
    setUploading(true);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("doc_role", role);
    try {
      const r = await vendorApi.post("/invoices/upload", fd);
      if (role === "INVOICE_PDF") setPdfDoc(r.data);
      else setSupportDocs((prev) => [...prev, r.data]);
      toast.success(`Uploaded ${r.data.original_filename}`);
    } catch (e) { toast.error(errText(e)); }
    setUploading(false);
  };

  const submit = async (mode) => {
    setBusy(true);
    const tokens = [];
    if (pdfDoc && pdfDoc.upload_token) tokens.push({ doc_id: pdfDoc.doc_id, upload_token: pdfDoc.upload_token, doc_role: "INVOICE_PDF" });
    for (const s of supportDocs) {
      if (s.upload_token) tokens.push({ doc_id: s.doc_id, upload_token: s.upload_token, doc_role: "SUPPORTING_DOC" });
    }
    const payload = {
      ...f,
      mode,
      total_amount: computedTotal,
      document_tokens: tokens,
    };
    try {
      const r = editing ? await vendorApi.put(`/invoices/${editing.id}`, payload) : await vendorApi.post("/invoices", payload);
      toast.success(mode === "DRAFT" ? "Draft saved" : `Invoice ${r.data.invoice.erp_invoice_ref} submitted`);
      onOpenChange(false);
      onSaved();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="vp-invoice-dialog">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit Invoice · ${editing.erp_invoice_ref}` : "Submit New Vendor Invoice"}</DialogTitle>
          <DialogDescription>Invoice will be verified by Purchase, Project (where applicable), and Accounts departments.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Vendor Code"><Input readOnly value={vendorUser.vendor_code} className="bg-slate-50 font-mono" /></Field>
          <Field label="Vendor Company Name" className="md:col-span-2"><Input readOnly value={vendorUser.company_name} className="bg-slate-50" /></Field>

          <Field label="Invoice Number" required><Input value={f.invoice_number} onChange={set("invoice_number")} data-testid="vp-inv-no" placeholder="e.g. INV/26-27/104" /></Field>
          <Field label="Invoice Date" required><Input type="date" value={f.invoice_date} onChange={set("invoice_date")} data-testid="vp-inv-date" /></Field>
          <Field label="Invoice Type" required>
            <Select value={f.invoice_type} onValueChange={set("invoice_type")}>
              <SelectTrigger data-testid="vp-inv-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="PO_BASED">PO Based</SelectItem>
                <SelectItem value="ADVANCE">Advance against PO</SelectItem>
                <SelectItem value="NON_PO">Non-PO / Service</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field label="Purchase Order Number" required={f.invoice_type !== "NON_PO"}>
            {pos.length > 0 ? (
              <Select value={f.po_number || undefined} onValueChange={selectPo}>
                <SelectTrigger data-testid="vp-po-select"><SelectValue placeholder="Select approved PO" /></SelectTrigger>
                <SelectContent>
                  {pos.map((p) => (
                    <SelectItem key={p.id} value={p.po_no}>{p.po_no} ({inr(p.grand_total)})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input value={f.po_number} onChange={set("po_number")} data-testid="vp-po-input" placeholder="PO-2627-0001" />
            )}
          </Field>
          <Field label="PO Date"><Input type="date" value={f.po_date} onChange={set("po_date")} data-testid="vp-po-date" /></Field>
          <Field label="Project Name"><Input value={f.project_name} onChange={set("project_name")} data-testid="vp-project-name" /></Field>
          <Field label="Project Location" className="md:col-span-3"><Input value={f.project_location} onChange={set("project_location")} data-testid="vp-project-loc" /></Field>

          <Field label="Invoice Basic Amount" required><Input type="number" step="0.01" value={f.basic_amount} onChange={set("basic_amount")} data-testid="vp-basic" /></Field>
          <Field label="CGST"><Input type="number" step="0.01" value={f.cgst_amount} onChange={set("cgst_amount")} data-testid="vp-cgst" /></Field>
          <Field label="SGST"><Input type="number" step="0.01" value={f.sgst_amount} onChange={set("sgst_amount")} data-testid="vp-sgst" /></Field>
          <Field label="IGST"><Input type="number" step="0.01" value={f.igst_amount} onChange={set("igst_amount")} data-testid="vp-igst" /></Field>
          <Field label="Other Charges"><Input type="number" step="0.01" value={f.other_charges} onChange={set("other_charges")} data-testid="vp-other" /></Field>
          <Field label="TDS (if applicable)"><Input type="number" step="0.01" value={f.tds_amount} onChange={set("tds_amount")} data-testid="vp-tds" /></Field>

          <div className="md:col-span-3 rounded-lg bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-slate-300 font-semibold">Net Claimed Total Invoice Amount</span>
            <span className="text-lg font-mono font-bold" data-testid="vp-computed-total">{inr(computedTotal)}</span>
          </div>

          <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="border rounded-lg p-3 bg-slate-50">
              <div className="text-xs font-semibold text-slate-800 mb-1">Upload Invoice PDF <span className="text-red-600">*</span></div>
              <div className="text-xs text-slate-600 truncate mb-2">{pdfDoc ? pdfDoc.original_filename : "No PDF attached"}</div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer rounded border bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100">
                <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : pdfDoc ? "Replace Invoice PDF" : "Select Invoice PDF"}
                <input type="file" accept=".pdf" className="hidden" data-testid="vp-upload-inv-pdf" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) uploadDoc("INVOICE_PDF", fl); e.target.value = ""; }} />
              </label>
            </div>
            <div className="border rounded-lg p-3 bg-slate-50">
              <div className="text-xs font-semibold text-slate-800 mb-1">Supporting Documents (LR, E-Way Bill, Delivery Proof)</div>
              <div className="text-xs text-slate-600 mb-2">
                {supportDocs.length === 0 ? "Optional multiple files" : supportDocs.map((d) => d.original_filename).join(", ")}
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer rounded border bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100">
                <Plus className="h-3.5 w-3.5" /> Add Supporting File
                <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" data-testid="vp-upload-support" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) uploadDoc("SUPPORTING_DOC", fl); e.target.value = ""; }} />
              </label>
            </div>
          </div>

          <Field label="Remarks" className="md:col-span-3">
            <Textarea rows={2} value={f.remarks} onChange={set("remarks")} data-testid="vp-inv-remarks" />
          </Field>
          {editing?.status === "CLARIFICATION_REQUIRED" && (
            <Field label="Clarification Response Note" className="md:col-span-3">
              <Textarea rows={2} value={f.resubmit_note} onChange={set("resubmit_note")} data-testid="vp-inv-resubmit-note" />
            </Field>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" variant="outline" disabled={busy || uploading} onClick={() => submit("DRAFT")} data-testid="vp-inv-draft">Save Draft</Button>
          <Button type="button" disabled={busy || uploading} onClick={() => submit("SUBMIT")} data-testid="vp-inv-submit">
            {busy ? "Submitting…" : editing?.status === "CLARIFICATION_REQUIRED" ? "Resubmit Invoice" : "Submit Invoice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function VendorPortal() {
  const navigate = useNavigate();
  const [vendorUser, setVendorUser] = useState(null);
  const [tab, setTab] = useState("dashboard");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);

  const [dash, setDash] = useState(null);
  const [profile, setProfile] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [pos, setPos] = useState([]);
  const [loading, setLoading] = useState(false);

  const [invModalOpen, setInvModalOpen] = useState(false);
  const [editingInv, setEditingInv] = useState(null);
  const [viewInv, setViewInv] = useState(null);

  const [changeOpen, setChangeOpen] = useState(false);
  const [changeType, setChangeType] = useState("BANK");
  const [changeReason, setChangeReason] = useState("");
  const [changeFields, setChangeFields] = useState({});
  const [changeDocIds, setChangeDocIds] = useState([]);
  const [changeBusy, setChangeBusy] = useState(false);

  const handleLogout = useCallback(async () => {
    try { await vendorApi.post("/auth/logout"); } catch { /* ignore */ }
    setVendorToken(null);
    setVendorUser(null);
    navigate("/vendor-portal/login", { replace: true });
  }, [navigate]);

  useEffect(() => {
    const onUnauth = () => {
      setVendorUser(null);
      toast.error("Vendor portal session ended. Please sign in again.");
    };
    window.addEventListener("vendor:unauthorized", onUnauth);
    return () => window.removeEventListener("vendor:unauthorized", onUnauth);
  }, []);

  const loadAll = useCallback(async () => {
    if (!getVendorToken()) return;
    setLoading(true);
    try {
      const [dRes, pRes, iRes, poRes] = await Promise.all([
        vendorApi.get("/dashboard"),
        vendorApi.get("/profile"),
        vendorApi.get("/invoices"),
        vendorApi.get("/purchase-orders"),
      ]);
      setDash(dRes.data);
      setProfile(pRes.data);
      setInvoices(iRes.data || []);
      setPos(poRes.data || []);
    } catch (e) {
      toast.error(errText(e));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (vendorUser && !vendorUser.must_change_password) {
      loadAll();
    }
  }, [vendorUser, loadAll]);

  const submitLogin = async (e) => {
    e.preventDefault();
    setLoginBusy(true);
    try {
      const r = await vendorApi.post("/auth/login", { username: loginEmail, password: loginPw });
      setVendorToken(r.data.access_token);
      setVendorUser(r.data.vendor_user);
      toast.success(`Signed in as ${r.data.vendor_user.vendor_code}`);
    } catch (e2) {
      toast.error(errText(e2, "Sign in failed"));
    }
    setLoginBusy(false);
  };

  const uploadChangeDoc = async (file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("doc_type", changeType === "BANK" ? "CANCELLED_CHEQUE" : "CHANGE_SUPPORT");
    try {
      const r = await vendorApi.post("/documents/upload", fd);
      setChangeDocIds((prev) => [...prev, r.data.id]);
      toast.success(`Uploaded ${r.data.original_filename}`);
    } catch (e) { toast.error(errText(e)); }
  };

  const submitChangeRequest = async (e) => {
    e.preventDefault();
    setChangeBusy(true);
    try {
      await vendorApi.post("/profile/change-request", {
        change_type: changeType,
        reason: changeReason,
        changes: changeFields,
        doc_ids: changeDocIds,
      });
      toast.success("Change request submitted for Admin / Purchase Manager approval");
      setChangeOpen(false);
      setChangeReason("");
      setChangeFields({});
      setChangeDocIds([]);
      loadAll();
    } catch (e2) { toast.error(errText(e2)); }
    setChangeBusy(false);
  };

  if (!vendorUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <Card className="max-w-md w-full shadow-sm" data-testid="vendor-login-card">
          <CardHeader className="border-b bg-slate-900 text-white rounded-t-lg">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-teal-400">Ability ERP</div>
            <CardTitle className="text-xl mt-0.5">Vendor Login Portal</CardTitle>
            <CardDescription className="text-slate-300">Submit invoices, view PO references, and track payments.</CardDescription>
          </CardHeader>
          <CardContent className="pt-6 space-y-4">
            <form onSubmit={submitLogin} className="space-y-3">
              <Field label="Registered Email or Username" required>
                <Input value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} data-testid="vp-login-email" placeholder="accounts@vendor.com" />
              </Field>
              <Field label="Password" required>
                <Input type="password" value={loginPw} onChange={(e) => setLoginPw(e.target.value)} data-testid="vp-login-pw" />
              </Field>
              <Button type="submit" className="w-full" disabled={loginBusy} data-testid="vp-login-submit">
                {loginBusy ? "Signing in…" : "Sign in to Vendor Portal"}
              </Button>
            </form>
            <div className="border-t pt-3 flex items-center justify-between text-xs text-slate-600">
              <span>New supplier?</span>
              <Link to="/vendor-register" className="text-teal-700 font-semibold hover:underline">Register as Vendor →</Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (vendorUser.must_change_password) {
    return <ChangePasswordCard vendorUser={vendorUser} onUpdated={setVendorUser} onLogout={handleLogout} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-slate-900 text-white border-b border-slate-800">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-md bg-teal-700 flex items-center justify-center font-bold text-sm">AE</div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold">{vendorUser.company_name}</span>
                <span className="font-mono text-xs bg-teal-900 text-teal-200 px-2 py-0.5 rounded" data-testid="vp-header-code">{vendorUser.vendor_code}</span>
              </div>
              <div className="text-xs text-slate-400">Ability ERP · Vendor Self-Service Portal</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant={tab === "dashboard" ? "secondary" : "ghost"} className={tab !== "dashboard" ? "text-slate-300 hover:text-white" : ""} onClick={() => setTab("dashboard")} data-testid="vp-tab-dashboard">
              <LayoutDashboard className="h-4 w-4 mr-1.5" />Dashboard
            </Button>
            <Button size="sm" variant={tab === "profile" ? "secondary" : "ghost"} className={tab !== "profile" ? "text-slate-300 hover:text-white" : ""} onClick={() => setTab("profile")} data-testid="vp-tab-profile">
              <Building2 className="h-4 w-4 mr-1.5" />My Company Profile
            </Button>
            <Button size="sm" variant={tab === "invoices" ? "secondary" : "ghost"} className={tab !== "invoices" ? "text-slate-300 hover:text-white" : ""} onClick={() => setTab("invoices")} data-testid="vp-tab-invoices">
              <FileText className="h-4 w-4 mr-1.5" />My Invoices
            </Button>
            <Button size="sm" variant="ghost" className="text-slate-300 hover:text-white" onClick={loadAll}><RefreshCw className="h-4 w-4" /></Button>
            <Button size="sm" variant="outline" className="bg-transparent border-slate-600 text-slate-200 hover:bg-slate-800 hover:text-white" onClick={handleLogout} data-testid="vp-logout">
              <LogOut className="h-4 w-4 mr-1" />Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {loading && !dash ? <Loading /> : null}

        {/* DASHBOARD TAB */}
        {tab === "dashboard" && dash && (
          <div className="space-y-6" data-testid="vp-dashboard-view">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white border rounded-lg p-4">
              <div className="flex flex-wrap items-center gap-6">
                <KV label="Vendor Code" value={dash.vendor_code} mono />
                <KV label="Company Name" value={dash.company_name} />
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Registration Status</div>
                  <div className="mt-0.5"><StatusBadge status={dash.registration_status} /></div>
                </div>
                <KV label="Category" value={dash.vendor_category} />
              </div>
              <Button onClick={() => { setEditingInv(null); setInvModalOpen(true); }} data-testid="vp-quick-submit-inv">
                <FilePlus2 className="h-4 w-4 mr-1.5" />Submit New Invoice
              </Button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                ["Total Invoices Submitted", dash.kpis.total_invoices, "text-slate-900"],
                ["Pending Invoices", dash.kpis.pending_invoices, "text-amber-700"],
                ["Approved Invoices", dash.kpis.approved_invoices, "text-teal-700"],
                ["Paid Invoices", dash.kpis.paid_invoices, "text-emerald-700"],
                ["Rejected Invoices", dash.kpis.rejected_invoices, "text-red-700"],
              ].map(([label, val, cls]) => (
                <Card key={label}>
                  <CardContent className="pt-4">
                    <div className="text-xs text-slate-500">{label}</div>
                    <div className={`text-2xl font-bold mt-1 ${cls}`}>{val}</div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Card><CardContent className="pt-4"><div className="text-xs text-slate-500">Total Claimed Value</div><div className="text-lg font-mono font-bold mt-1">{inr(dash.kpis.total_claimed_amount)}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-slate-500">Total Paid</div><div className="text-lg font-mono font-bold text-emerald-700 mt-1">{inr(dash.kpis.total_paid_amount)}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-slate-500">Approved Outstanding</div><div className="text-lg font-mono font-bold text-amber-700 mt-1">{inr(dash.kpis.outstanding_amount)}</div></CardContent></Card>
            </div>
          </div>
        )}

        {/* MY COMPANY PROFILE TAB */}
        {tab === "profile" && profile && (
          <div className="space-y-5" data-testid="vp-profile-view">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">Approved Company, Tax & Bank Information</h2>
                <p className="text-xs text-slate-500">Bank detail changes strictly require fresh Admin / Purchase Manager approval before taking effect.</p>
              </div>
              <Button onClick={() => setChangeOpen(true)} data-testid="vp-request-change-btn">
                <Pencil className="h-4 w-4 mr-1.5" />Request Profile / Bank Change
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Company Details</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-2 gap-3">
                  <KV label="Vendor Code" value={profile.vendor.vendor_code} mono />
                  <KV label="Business Type" value={profile.vendor.business_type} />
                  <KV label="Contact Person" value={profile.vendor.contact_person} />
                  <KV label="Phone" value={profile.vendor.contact_phone} />
                  <KV label="Email" value={profile.vendor.contact_email} className="col-span-2" />
                  <KV label="Registered Address" value={`${profile.vendor.address}, ${profile.vendor.city}, ${profile.vendor.state} - ${profile.vendor.pincode}`} />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Tax & Bank Information</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-2 gap-3">
                  <KV label="PAN" value={profile.vendor.pan} mono />
                  <KV label="GSTIN" value={profile.vendor.gstin || "Unregistered"} mono />
                  <KV label="Bank Name" value={profile.bank?.bank_name} />
                  <KV label="Account Holder" value={profile.bank?.account_holder_name} />
                  <KV label="Account Number" value={profile.bank?.account_number_masked} mono />
                  <KV label="IFSC Code" value={profile.bank?.ifsc_code} mono />
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Uploaded Documents</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {(profile.documents || []).map((d) => (
                  <div key={d.id} className="flex items-center justify-between border rounded px-3 py-2 bg-white text-sm">
                    <div>
                      <span className="font-semibold text-xs uppercase bg-slate-100 px-2 py-0.5 rounded mr-2">{d.doc_type.replace(/_/g, " ")}</span>
                      <span>{d.original_filename}</span>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => vendorDownloadFile(`/documents/${d.id}/download`, d.original_filename)}>
                      <Download className="h-3.5 w-3.5 mr-1" />Download
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>

            {(profile.change_requests || []).length > 0 && (
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Profile / Bank Change Requests</CardTitle></CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader><TableRow><TableHead>Req #</TableHead><TableHead>Type</TableHead><TableHead>Reason</TableHead><TableHead>Status</TableHead><TableHead>Remarks</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {profile.change_requests.map((cr) => (
                        <TableRow key={cr.id}>
                          <TableCell className="font-mono text-xs">{cr.request_no}</TableCell>
                          <TableCell>{cr.change_type}</TableCell>
                          <TableCell className="text-xs">{cr.reason}</TableCell>
                          <TableCell><StatusBadge status={cr.status} /></TableCell>
                          <TableCell className="text-xs text-slate-600">{cr.admin_remarks || "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* MY INVOICES TAB */}
        {tab === "invoices" && (
          <div className="space-y-4" data-testid="vp-invoices-view">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">My Invoices</h2>
                <p className="text-xs text-slate-500">Submit invoices, download ERP acknowledgements, and track approval & payment references.</p>
              </div>
              <Button onClick={() => { setEditingInv(null); setInvModalOpen(true); }} data-testid="vp-new-invoice-btn">
                <Plus className="h-4 w-4 mr-1.5" />Submit New Invoice
              </Button>
            </div>

            <div className="border rounded-lg bg-white overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ERP Ref</TableHead><TableHead>Invoice #</TableHead><TableHead>Date</TableHead>
                    <TableHead>PO #</TableHead><TableHead>Project</TableHead>
                    <TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead>
                    <TableHead>Status</TableHead><TableHead>Payment Ref / UTR</TableHead><TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.length === 0 ? (
                    <TableRow><TableCell colSpan={10} className="text-center py-8 text-slate-500">No invoices submitted yet.</TableCell></TableRow>
                  ) : invoices.map((inv) => (
                    <TableRow key={inv.id} data-testid={`vp-inv-row-${inv.id}`}>
                      <TableCell className="font-mono text-xs font-semibold">{inv.erp_invoice_ref}</TableCell>
                      <TableCell className="font-medium">{inv.invoice_number}</TableCell>
                      <TableCell className="text-xs">{inv.invoice_date}</TableCell>
                      <TableCell className="font-mono text-xs">{inv.po_number || "—"}</TableCell>
                      <TableCell className="text-xs">{inv.project_name || "—"}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(inv.total_amount)}</TableCell>
                      <TableCell className="text-right font-mono text-xs text-emerald-700">{inr(inv.paid_amount)}</TableCell>
                      <TableCell><StatusBadge status={inv.status} /></TableCell>
                      <TableCell className="text-xs font-mono">{inv.last_utr_no || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap space-x-1">
                        <Button variant="ghost" size="sm" onClick={() => setViewInv(inv)} data-testid={`vp-view-inv-${inv.id}`}>Details</Button>
                        {inv.can_edit && (
                          <Button variant="outline" size="sm" onClick={() => { setEditingInv(inv); setInvModalOpen(true); }}>Edit</Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => vendorDownloadFile(`/invoices/${inv.id}/acknowledgement/pdf`, `${inv.erp_invoice_ref}_Ack.pdf`)}
                          data-testid={`vp-ack-pdf-${inv.id}`}
                        >
                          <Download className="h-3.5 w-3.5 mr-1" />Ack PDF
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </main>

      <InvoiceFormDialog
        open={invModalOpen}
        onOpenChange={setInvModalOpen}
        vendorUser={vendorUser}
        pos={pos}
        editing={editingInv}
        onSaved={loadAll}
      />

      {/* Invoice Detail Dialog */}
      <Dialog open={!!viewInv} onOpenChange={(o) => !o && setViewInv(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="vp-inv-detail-dialog">
          {viewInv && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <span>{viewInv.erp_invoice_ref}</span>
                  <StatusBadge status={viewInv.status} />
                </DialogTitle>
                <DialogDescription>Invoice #{viewInv.invoice_number} · Date: {viewInv.invoice_date}</DialogDescription>
              </DialogHeader>
              {viewInv.status === "CLARIFICATION_REQUIRED" && (
                <div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="font-semibold flex items-center gap-1"><AlertTriangle className="h-4 w-4" />Clarification Requested</div>
                  <p className="mt-1">{viewInv.clarification_remarks}</p>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                <KV label="PO Number" value={viewInv.po_number || "N/A"} mono />
                <KV label="Project" value={viewInv.project_name} />
                <KV label="Basic" value={inr(viewInv.basic_amount)} mono />
                <KV label="Taxes (CGST/SGST/IGST)" value={inr((viewInv.cgst_amount || 0) + (viewInv.sgst_amount || 0) + (viewInv.igst_amount || 0))} mono />
                <KV label="TDS" value={inr(viewInv.tds_amount)} mono />
                <KV label="Approved / Net Total" value={inr(viewInv.approved_amount)} mono />
                <KV label="Paid" value={inr(viewInv.paid_amount)} mono />
                <KV label="Outstanding" value={inr(viewInv.outstanding_amount)} mono />
              </div>
              <div className="space-y-1.5 pt-2">
                <div className="text-xs font-semibold uppercase text-slate-500">Attachments</div>
                {(viewInv.documents || []).map((d) => (
                  <div key={d.id} className="flex items-center justify-between border rounded px-3 py-1.5 text-xs">
                    <span><strong className="mr-2">{d.doc_role}</strong>{d.original_filename}</span>
                    <Button variant="ghost" size="sm" onClick={() => vendorDownloadFile(`/invoices/${viewInv.id}/documents/${d.id}/download`, d.original_filename)}>
                      <Download className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
              {(viewInv.payments || []).length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <div className="text-xs font-semibold uppercase text-slate-500">Payment References</div>
                  {viewInv.payments.map((p) => (
                    <div key={p.id} className="border rounded bg-emerald-50/50 px-3 py-2 text-xs flex flex-wrap justify-between gap-2">
                      <span><strong>{p.payment_no}</strong> · Date: {p.payment_date} · UTR: <span className="font-mono">{p.utr_no}</span></span>
                      <span className="font-mono font-semibold text-emerald-800">{inr(p.paid_amount)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="space-y-1.5 pt-2">
                <div className="text-xs font-semibold uppercase text-slate-500">Approval Timeline</div>
                {(viewInv.history || []).map((h) => (
                  <div key={h.id} className="border rounded bg-slate-50 px-3 py-1.5 text-xs flex flex-wrap justify-between gap-2">
                    <div><strong>{h.action.replace(/_/g, " ")}</strong> — {h.remarks || ""}</div>
                    <div className="text-slate-500">{h.actor_name} ({h.actor_role}) · {String(h.created_at || "").slice(0, 16).replace("T", " ")}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Change Request Dialog */}
      <Dialog open={changeOpen} onOpenChange={setChangeOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="vp-change-dialog">
          <DialogHeader>
            <DialogTitle>Request Profile / Bank Update</DialogTitle>
            <DialogDescription>Bank detail updates require fresh Admin / Purchase Manager approval and a new cancelled cheque proof.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitChangeRequest} className="space-y-3">
            <Field label="Change Type">
              <Select value={changeType} onValueChange={(v) => { setChangeType(v); setChangeFields({}); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="BANK">Bank Account Details (Requires Admin Approval)</SelectItem>
                  <SelectItem value="GST">GST Registration Details</SelectItem>
                  <SelectItem value="COMPANY">Company Address / Contact Info</SelectItem>
                  <SelectItem value="DOCUMENTS">Updated Compliance Documents</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {changeType === "BANK" && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Account Holder Name" required><Input value={changeFields.account_holder_name || ""} onChange={(e) => setChangeFields({ ...changeFields, account_holder_name: e.target.value })} /></Field>
                <Field label="Bank Name" required><Input value={changeFields.bank_name || ""} onChange={(e) => setChangeFields({ ...changeFields, bank_name: e.target.value })} /></Field>
                <Field label="Branch Name"><Input value={changeFields.branch_name || ""} onChange={(e) => setChangeFields({ ...changeFields, branch_name: e.target.value })} /></Field>
                <Field label="Account Type"><Input value={changeFields.account_type || "Current"} onChange={(e) => setChangeFields({ ...changeFields, account_type: e.target.value })} /></Field>
                <Field label="New Account Number" required><Input value={changeFields.account_number || ""} onChange={(e) => setChangeFields({ ...changeFields, account_number: e.target.value })} className="font-mono" /></Field>
                <Field label="IFSC Code" required><Input maxLength={11} value={changeFields.ifsc_code || ""} onChange={(e) => setChangeFields({ ...changeFields, ifsc_code: e.target.value.toUpperCase() })} className="font-mono uppercase" /></Field>
              </div>
            )}
            {changeType === "GST" && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="GSTIN"><Input maxLength={15} value={changeFields.gstin || ""} onChange={(e) => setChangeFields({ ...changeFields, gstin: e.target.value.toUpperCase() })} className="font-mono uppercase" /></Field>
                <Field label="GST Status"><Input value={changeFields.gst_status || "REGISTERED"} onChange={(e) => setChangeFields({ ...changeFields, gst_status: e.target.value.toUpperCase() })} /></Field>
                <Field label="Registered GST Address" className="col-span-2"><Input value={changeFields.gst_address || ""} onChange={(e) => setChangeFields({ ...changeFields, gst_address: e.target.value })} /></Field>
              </div>
            )}
            {changeType === "COMPANY" && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Contact Person"><Input value={changeFields.contact_person || ""} onChange={(e) => setChangeFields({ ...changeFields, contact_person: e.target.value })} /></Field>
                <Field label="Phone"><Input value={changeFields.contact_phone || ""} onChange={(e) => setChangeFields({ ...changeFields, contact_phone: e.target.value })} /></Field>
                <Field label="Address" className="col-span-2"><Input value={changeFields.address || ""} onChange={(e) => setChangeFields({ ...changeFields, address: e.target.value })} /></Field>
              </div>
            )}
            <Field label="Upload Supporting Proof (Cancelled Cheque / Certificate)">
              <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) uploadChangeDoc(fl); e.target.value = ""; }} className="text-xs" />
              {changeDocIds.length > 0 && <div className="text-xs text-emerald-700 mt-1">{changeDocIds.length} document(s) attached</div>}
            </Field>
            <Field label="Reason for Change" required><Textarea rows={2} value={changeReason} onChange={(e) => setChangeReason(e.target.value)} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setChangeOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={changeBusy}>{changeBusy ? "Submitting…" : "Submit Request"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
