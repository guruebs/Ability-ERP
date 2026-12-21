import React, { useEffect, useState, useCallback } from "react";
import { Users, Plus, Search, Save, X, UserRound, FileText, Calendar, Banknote, IdCard, Loader2, Download, Upload, CheckCircle2, XCircle, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, errText, BACKEND_BASE } from "@/lib/api";
import { PageHeader, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { StaffImportDialog } from "@/components/erp/StaffImportDialog";

function F({ label, children, span }) {
  return (
    <div className={span ? "sm:col-span-2" : ""}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

const EMPTY_EMP = {
  employee_code: "", full_name: "", date_of_birth: "", gender: "", marital_status: "", blood_group: "",
  personal_email: "", personal_phone: "",
  pan: "", aadhar: "", passport_no: "",
  address_line1: "", address_line2: "", city: "", state: "", pincode: "", country: "India",
  permanent_address: "",
  bank_name: "", bank_account_no: "", bank_ifsc: "", bank_branch: "",
  date_of_joining: "", designation: "", department_id: "", employment_type: "PERMANENT",
  reporting_to_id: "",
  ctc_annual: 0, basic_monthly: 0, hra_monthly: 0, special_allowance_monthly: 0, pf_applicable: true,
  emergency_contact_name: "", emergency_contact_phone: "", emergency_contact_relation: "",
  is_active: true, notes: "",
};

export function Employees() {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null); // 'new' | id
  const [importOpen, setImportOpen] = useState(false);
  const { can } = useAuth();
  const load = useCallback(async () => {
    try {
      const r = await api.get(`/hr/employees${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      setRows(r.data);
    } catch (e) { toast.error(errText(e)); }
  }, [q]);
  useEffect(() => { load(); }, [load]);

  return (
    <div data-testid="hr-employees-page">
      <PageHeader eyebrow="Human Resources" title="Employees"
        subtitle="Master data for every person on the payroll including KYC, bank details and compensation.">
        <div className="flex flex-wrap gap-2">
          {can("hr.create") && <Button variant="outline" onClick={() => setImportOpen(true)} data-testid="hr-emp-import"><Upload className="h-4 w-4 mr-1.5" />Import from Excel</Button>}
          <Button onClick={() => setOpen("new")} data-testid="hr-emp-new"><Plus className="h-4 w-4 mr-1.5" />New employee</Button>
        </div>
      </PageHeader>
      {importOpen && <StaffImportDialog onClose={() => setImportOpen(false)} onImported={load} />}

      <div className="flex items-center gap-2 mb-3">
        <div className="relative w-72">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code, email, PAN" className="pl-9" data-testid="hr-emp-search" />
        </div>
      </div>

      <div className="bg-card border rounded-lg overflow-hidden">
        {rows === null ? <Loading /> : rows.length === 0 ? (
          <div className="p-10 text-center text-muted-foreground text-sm" data-testid="hr-emp-empty">
            No employees yet. Click <b>New employee</b> to add one, or <b>Import from Excel</b> to add everyone at once.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="p-3">Employee ID</th><th className="p-3">Name</th><th className="p-3">Designation</th>
              <th className="p-3">Department</th><th className="p-3">Joined</th><th className="p-3">Status</th>
            </tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} onClick={() => setOpen(e.id)} className="border-t hover:bg-muted/30 cursor-pointer" data-testid={`hr-emp-row-${e.id}`}>
                  <td className="p-3 font-mono text-xs">{e.employee_code || e.employee_id || "\u2014"}</td>
                  <td className="p-3 font-medium">{e.full_name}</td>
                  <td className="p-3">{e.designation || "\u2014"}</td>
                  <td className="p-3">{e.department_name || "\u2014"}</td>
                  <td className="p-3">{fmtDate(e.date_of_joining)}</td>
                  <td className="p-3">{e.is_active
                    ? <Badge variant="outline" className="text-emerald-700 border-emerald-200 bg-emerald-50">Active</Badge>
                    : <Badge variant="outline" className="text-slate-600 border-slate-200">Inactive</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {open === "new" && <EmployeeDialog onClose={() => { setOpen(null); load(); }} />}
      {typeof open === "number" && <EmployeeDialog id={open} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function EmployeeDialog({ id, onClose }) {
  const [v, setV] = useState(EMPTY_EMP);
  const [depts, setDepts] = useState([]);
  const [managers, setManagers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState([]);
  const [docCat, setDocCat] = useState("ID_PROOF");

  useEffect(() => {
    api.get("/departments").then((r) => setDepts(r.data || [])).catch(() => {});
    api.get("/hr/employees?active=true").then((r) => setManagers(r.data || [])).catch(() => {});
    if (id) {
      api.get(`/hr/employees/${id}`).then((r) => {
        const data = r.data || {};
        setV({ ...EMPTY_EMP, ...data,
          employee_code: data.employee_code || data.employee_id || "",
          date_of_birth: data.date_of_birth || "",
          date_of_joining: data.date_of_joining || "",
        });
      }).catch((e) => toast.error(errText(e)));
      api.get(`/hr/employees/${id}/documents`).then((r) => setDocs(r.data || [])).catch(() => {});
    }
  }, [id]);

  const save = async () => {
    if (!v.full_name.trim()) { toast.error("Full name is required"); return; }
    setBusy(true);
    try {
      const payload = { ...v,
        department_id: v.department_id ? Number(v.department_id) : null,
        reporting_to_id: v.reporting_to_id ? Number(v.reporting_to_id) : null,
        ctc_annual: Number(v.ctc_annual || 0),
        basic_monthly: Number(v.basic_monthly || 0),
        hra_monthly: Number(v.hra_monthly || 0),
        special_allowance_monthly: Number(v.special_allowance_monthly || 0),
      };
      if (id) await api.put(`/hr/employees/${id}`, payload);
      else await api.post("/hr/employees", payload);
      toast.success(id ? "Employee updated" : "Employee added");
      onClose();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };

  const uploadDoc = async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("category", docCat);
    try {
      await api.post(`/hr/employees/${id}/documents`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      const r = await api.get(`/hr/employees/${id}/documents`);
      setDocs(r.data || []);
      toast.success("Document uploaded");
    } catch (e) { toast.error(errText(e)); }
    ev.target.value = "";
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="hr-emp-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserRound className="h-4 w-4 text-primary" />
            {id ? `Employee \u2014 ${v.full_name}` : "New employee"}</DialogTitle>
          <DialogDescription>{id ? "Edit any detail and save to update." : "Fill in the mandatory full name. Other fields can be updated later."}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="personal" className="mt-1">
          <TabsList className="flex flex-wrap h-auto">
            <TabsTrigger value="personal"><UserRound className="h-3.5 w-3.5 mr-1.5" />Personal</TabsTrigger>
            <TabsTrigger value="address"><FileText className="h-3.5 w-3.5 mr-1.5" />Address</TabsTrigger>
            <TabsTrigger value="kyc"><IdCard className="h-3.5 w-3.5 mr-1.5" />KYC & Bank</TabsTrigger>
            <TabsTrigger value="work"><Calendar className="h-3.5 w-3.5 mr-1.5" />Work & Pay</TabsTrigger>
            {id && <TabsTrigger value="docs"><Upload className="h-3.5 w-3.5 mr-1.5" />Documents</TabsTrigger>}
          </TabsList>

          <TabsContent value="personal" className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
            <F label="Full name *"><Input autoFocus value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} data-testid="hr-emp-fullname" /></F>
            <F label="Employee ID"><Input value={v.employee_code || ""} onChange={(e) => setV({ ...v, employee_code: e.target.value })} placeholder="e.g. EMP-0101 (auto if blank)" data-testid="hr-emp-code" /></F>
            <F label="Date of birth"><Input type="date" value={v.date_of_birth || ""} onChange={(e) => setV({ ...v, date_of_birth: e.target.value })} /></F>
            <F label="Gender">
              <Select value={v.gender || ""} onValueChange={(x) => setV({ ...v, gender: x })}>
                <SelectTrigger><SelectValue placeholder={"\u2014"} /></SelectTrigger>
                <SelectContent>{["Male","Female","Other"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
              </Select>
            </F>
            <F label="Marital status">
              <Select value={v.marital_status || ""} onValueChange={(x) => setV({ ...v, marital_status: x })}>
                <SelectTrigger><SelectValue placeholder={"\u2014"} /></SelectTrigger>
                <SelectContent>{["Single","Married","Divorced","Widowed"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
              </Select>
            </F>
            <F label="Blood group"><Input value={v.blood_group || ""} onChange={(e) => setV({ ...v, blood_group: e.target.value })} placeholder="e.g. O+" /></F>
            <F label="Personal email"><Input value={v.personal_email || ""} onChange={(e) => setV({ ...v, personal_email: e.target.value })} /></F>
            <F label="Personal phone"><Input value={v.personal_phone || ""} onChange={(e) => setV({ ...v, personal_phone: e.target.value })} /></F>
            <F label="Emergency contact name"><Input value={v.emergency_contact_name || ""} onChange={(e) => setV({ ...v, emergency_contact_name: e.target.value })} /></F>
            <F label="Emergency contact phone"><Input value={v.emergency_contact_phone || ""} onChange={(e) => setV({ ...v, emergency_contact_phone: e.target.value })} /></F>
            <F label="Relation"><Input value={v.emergency_contact_relation || ""} onChange={(e) => setV({ ...v, emergency_contact_relation: e.target.value })} placeholder="e.g. Spouse" /></F>
          </TabsContent>

          <TabsContent value="address" className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
            <F label="Address line 1" span><Input value={v.address_line1 || ""} onChange={(e) => setV({ ...v, address_line1: e.target.value })} /></F>
            <F label="Address line 2" span><Input value={v.address_line2 || ""} onChange={(e) => setV({ ...v, address_line2: e.target.value })} /></F>
            <F label="City"><Input value={v.city || ""} onChange={(e) => setV({ ...v, city: e.target.value })} /></F>
            <F label="State"><Input value={v.state || ""} onChange={(e) => setV({ ...v, state: e.target.value })} /></F>
            <F label="PIN code"><Input value={v.pincode || ""} onChange={(e) => setV({ ...v, pincode: e.target.value })} /></F>
            <F label="Country"><Input value={v.country || "India"} onChange={(e) => setV({ ...v, country: e.target.value })} /></F>
            <F label="Permanent address (if different)" span><Textarea rows={3} value={v.permanent_address || ""} onChange={(e) => setV({ ...v, permanent_address: e.target.value })} /></F>
          </TabsContent>

          <TabsContent value="kyc" className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
            <F label="PAN"><Input value={v.pan || ""} onChange={(e) => setV({ ...v, pan: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" maxLength={10} data-testid="hr-emp-pan" /></F>
            <F label="Aadhar"><Input value={v.aadhar || ""} onChange={(e) => setV({ ...v, aadhar: e.target.value.replace(/\D/g, "").slice(0, 12) })} placeholder="12 digits" data-testid="hr-emp-aadhar" /></F>
            <F label="Passport no"><Input value={v.passport_no || ""} onChange={(e) => setV({ ...v, passport_no: e.target.value })} /></F>
            <div className="sm:col-span-2 border-t pt-3 mt-1"><div className="text-sm font-semibold mb-2 flex items-center gap-1"><Banknote className="h-4 w-4 text-primary" />Bank account</div></div>
            <F label="Bank name"><Input value={v.bank_name || ""} onChange={(e) => setV({ ...v, bank_name: e.target.value })} data-testid="hr-emp-bank" /></F>
            <F label="Account number"><Input value={v.bank_account_no || ""} onChange={(e) => setV({ ...v, bank_account_no: e.target.value })} /></F>
            <F label="IFSC"><Input value={v.bank_ifsc || ""} onChange={(e) => setV({ ...v, bank_ifsc: e.target.value.toUpperCase() })} placeholder="HDFC0000123" /></F>
            <F label="Branch"><Input value={v.bank_branch || ""} onChange={(e) => setV({ ...v, bank_branch: e.target.value })} /></F>
          </TabsContent>

          <TabsContent value="work" className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
            <F label="Date of joining"><Input type="date" value={v.date_of_joining || ""} onChange={(e) => setV({ ...v, date_of_joining: e.target.value })} /></F>
            <F label="Designation"><Input value={v.designation || ""} onChange={(e) => setV({ ...v, designation: e.target.value })} data-testid="hr-emp-designation" /></F>
            <F label="Department">
              <Select value={v.department_id ? String(v.department_id) : ""} onValueChange={(x) => setV({ ...v, department_id: x })}>
                <SelectTrigger><SelectValue placeholder={"\u2014"} /></SelectTrigger>
                <SelectContent>{depts.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
            </F>
            <F label="Employment type">
              <Select value={v.employment_type || "PERMANENT"} onValueChange={(x) => setV({ ...v, employment_type: x })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["PERMANENT","CONTRACT","INTERN","CONSULTANT"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
              </Select>
            </F>
            <F label="Reporting manager" span>
              <Select value={v.reporting_to_id ? String(v.reporting_to_id) : "none"}
                      onValueChange={(x) => setV({ ...v, reporting_to_id: x === "none" ? "" : x })}>
                <SelectTrigger data-testid="hr-emp-reporting-to"><SelectValue placeholder="No reporting manager" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{"\u2014 No reporting manager"}</SelectItem>
                  {managers.filter((m) => !id || m.id !== id).map((m) => (
                    <SelectItem key={m.id} value={String(m.id)}>{`${m.full_name} \u2014 ${m.employee_code || m.employee_id || ""}${m.designation ? ` (${m.designation})` : ""}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </F>
            <F label="Annual CTC (INR)"><Input type="number" min="0" step="any" value={v.ctc_annual} onChange={(e) => setV({ ...v, ctc_annual: e.target.value })} /></F>
            <F label="Basic (monthly)"><Input type="number" min="0" step="any" value={v.basic_monthly} onChange={(e) => setV({ ...v, basic_monthly: e.target.value })} /></F>
            <F label="HRA (monthly)"><Input type="number" min="0" step="any" value={v.hra_monthly} onChange={(e) => setV({ ...v, hra_monthly: e.target.value })} /></F>
            <F label="Special allowance (monthly)"><Input type="number" min="0" step="any" value={v.special_allowance_monthly} onChange={(e) => setV({ ...v, special_allowance_monthly: e.target.value })} /></F>
            <F label="PF applicable">
              <Select value={v.pf_applicable ? "yes" : "no"} onValueChange={(x) => setV({ ...v, pf_applicable: x === "yes" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="yes">Yes</SelectItem><SelectItem value="no">No</SelectItem></SelectContent>
              </Select>
            </F>
            <F label="Active">
              <Select value={v.is_active ? "yes" : "no"} onValueChange={(x) => setV({ ...v, is_active: x === "yes" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="yes">Active</SelectItem><SelectItem value="no">Inactive</SelectItem></SelectContent>
              </Select>
            </F>
            <F label="Notes" span><Textarea rows={3} value={v.notes || ""} onChange={(e) => setV({ ...v, notes: e.target.value })} /></F>
          </TabsContent>

          {id && (
            <TabsContent value="docs" className="pt-3 space-y-3">
              <div className="flex items-end gap-2 flex-wrap">
                <F label="Document category">
                  <Select value={docCat} onValueChange={setDocCat}>
                    <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                    <SelectContent>{["ID_PROOF","ADDRESS","OFFER_LETTER","CONTRACT","BANK","PHOTO","OTHER"].map((x) => <SelectItem key={x} value={x}>{x.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                  </Select>
                </F>
                <label className="inline-flex items-center gap-2 px-3 h-10 rounded-md border bg-primary text-primary-foreground cursor-pointer hover:opacity-90"><Upload className="h-4 w-4" />Upload file<input type="file" onChange={uploadDoc} className="hidden" data-testid="hr-emp-doc-upload" /></label>
              </div>
              <div className="border rounded-lg overflow-hidden">
                {docs.length === 0 ? (
                  <div className="p-6 text-center text-sm text-muted-foreground">No documents yet.</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50"><tr className="text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="p-3">Category</th><th className="p-3">File</th><th className="p-3">Size</th><th className="p-3">Uploaded</th><th className="p-3"> </th></tr></thead>
                    <tbody>{docs.map((d) => (
                      <tr key={d.id} className="border-t"><td className="p-3">{d.category}</td><td className="p-3">{d.file_name}</td><td className="p-3">{Math.round((d.size_bytes || 0) / 1024)} KB</td><td className="p-3">{fmtDate(d.uploaded_at)}</td><td className="p-3 text-right"><a className="inline-flex items-center gap-1 text-primary hover:underline" href={`${BACKEND_BASE}/api/hr/documents/${d.id}/download`} target="_blank" rel="noreferrer"><Download className="h-3.5 w-3.5" />Download</a></td></tr>
                    ))}</tbody>
                  </table>
                )}
              </div>
            </TabsContent>
          )}
        </Tabs>
        <DialogFooter className="mt-4">
          <Button variant="ghost" onClick={onClose} disabled={busy}><X className="h-4 w-4 mr-1" />Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="hr-emp-save">{busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
