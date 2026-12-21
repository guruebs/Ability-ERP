import React, { useRef, useState } from "react";
import { FileSpreadsheet, Download, Upload, Loader2, CheckCircle2, AlertTriangle, MinusCircle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errMsg, downloadFile, saveBlob } from "@/lib/api";

const STATUS = {
  READY: { label: "Ready", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
  SKIP: { label: "Skip", cls: "bg-amber-50 text-amber-700 border-amber-200", icon: MinusCircle },
  ERROR: { label: "Error", cls: "bg-red-50 text-red-700 border-red-200", icon: AlertTriangle },
};

export function StaffImportDialog({ onClose, onImported }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState(null);

  const getTemplate = async () => {
    setBusy("template");
    try { await downloadFile("/hr/import/template", null, "staff_import_template.xlsx"); }
    catch (e) { toast.error(await errMsg(e, "Could not download the template")); }
    setBusy("");
  };

  const pick = async (ev) => {
    const f = ev.target.files?.[0];
    ev.target.value = "";
    if (!f) return;
    setFile(f); setPreview(null); setDone(null); setBusy("preview");
    const fd = new FormData(); fd.append("file", f);
    try {
      const r = await api.post("/hr/import/preview", fd, { headers: { "Content-Type": "multipart/form-data" } });
      setPreview(r.data);
    } catch (e) { toast.error(await errMsg(e, "Could not read the file")); setFile(null); }
    setBusy("");
  };

  const runImport = async () => {
    if (!file) return;
    setBusy("commit");
    const fd = new FormData(); fd.append("file", file); fd.append("login_url", window.location.origin);
    try {
      const r = await api.post("/hr/import/commit", fd, { headers: { "Content-Type": "multipart/form-data" }, responseType: "blob" });
      const h = r.headers || {};
      const cd = h["content-disposition"] || "";
      const m = /filename="?([^";]+)"?/i.exec(cd);
      saveBlob(r.data, m ? m[1] : "staff_import.zip");
      const res = { created: Number(h["x-import-created"] || 0), skipped: Number(h["x-import-skipped"] || 0),
                    errors: Number(h["x-import-errors"] || 0), logins: Number(h["x-import-logins"] || 0) };
      setDone(res);
      toast.success(`Imported ${res.created} ${res.created === 1 ? "person" : "people"}`);
      onImported?.();
    } catch (e) { toast.error(await errMsg(e, "Import failed - nothing was saved")); }
    setBusy("");
  };

  const c = preview?.counts || {};
  return (
    <Dialog open onOpenChange={(o) => { if (!o && busy !== "commit") onClose(); }}>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-full max-w-4xl max-h-[90vh] overflow-y-auto [&>*]:min-w-0" data-testid="staff-import-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5 text-primary" />Import staff from Excel</DialogTitle>
          <DialogDescription>Creates employee records and, where the sheet says so, ERP logins with temporary passwords. Nothing is saved until you confirm.</DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-4 py-2" data-testid="staff-import-done">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="font-semibold text-slate-900">Import finished</div>
              <p className="text-sm text-slate-700 mt-1">
                {done.created} created ({done.logins} with a login), {done.skipped} skipped, {done.errors} not imported.
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 flex gap-3">
              <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-sm text-slate-700 space-y-1">
                <p className="font-semibold text-slate-900">The zip you just downloaded is the only copy of the temporary passwords.</p>
                <p>It holds a results sheet and a Welcome Pack PDF per new login. Hand each person their own pack, then delete the zip. Everyone must set a new password at first sign-in.</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-2 min-w-0">
            <ol className="grid gap-3 sm:grid-cols-3 text-sm">
              <li className="rounded-lg border p-3">
                <div className="font-semibold">1. Get the template</div>
                <p className="text-xs text-muted-foreground mt-1">One person per row. Dropdowns and a Help sheet are built in.</p>
                <Button variant="outline" size="sm" className="mt-2" onClick={getTemplate} disabled={!!busy} data-testid="staff-import-template-btn">
                  {busy === "template" ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Download className="h-4 w-4 mr-1.5" />}Download template
                </Button>
              </li>
              <li className="rounded-lg border p-3">
                <div className="font-semibold">2. Upload the filled file</div>
                <p className="text-xs text-muted-foreground mt-1">We check every row first. Nothing is saved yet.</p>
                <input ref={inputRef} type="file" accept=".xlsx" className="hidden" onChange={pick} data-testid="staff-import-file-input" />
                <Button variant="outline" size="sm" className="mt-2" onClick={() => inputRef.current?.click()} disabled={!!busy} data-testid="staff-import-upload-btn">
                  {busy === "preview" ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Upload className="h-4 w-4 mr-1.5" />}{file ? "Choose another file" : "Choose .xlsx file"}
                </Button>
                {file && <div className="text-[11px] text-muted-foreground mt-1 truncate" data-testid="staff-import-file-name">{file.name}</div>}
              </li>
              <li className="rounded-lg border p-3">
                <div className="font-semibold">3. Confirm and download</div>
                <p className="text-xs text-muted-foreground mt-1">You get a zip with a results sheet and a Welcome Pack per login.</p>
              </li>
            </ol>

            {preview && (
              <div className="space-y-3 min-w-0" data-testid="staff-import-preview">
                <div className="flex flex-wrap gap-2 text-sm">
                  <Badge variant="outline" className={STATUS.READY.cls} data-testid="staff-import-count-ready">{c.READY || 0} ready</Badge>
                  <Badge variant="outline" className={STATUS.SKIP.cls} data-testid="staff-import-count-skip">{c.SKIP || 0} will be skipped</Badge>
                  <Badge variant="outline" className={STATUS.ERROR.cls} data-testid="staff-import-count-error">{c.ERROR || 0} with errors</Badge>
                  <span className="text-muted-foreground text-xs self-center">{preview.logins} new login(s)</span>
                </div>
                {(c.ERROR || 0) > 0 && (
                  <p className="text-xs text-muted-foreground">Rows with errors won't be imported. Fix them in Excel and upload again, or import the ready rows now.</p>
                )}
                <div className="border rounded-lg overflow-x-auto max-h-[360px]">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 sticky top-0">
                      <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="p-2">Row</th><th className="p-2">Status</th><th className="p-2">Name</th>
                        <th className="p-2">Department / role</th><th className="p-2">Login</th><th className="p-2">Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r) => {
                        const s = STATUS[r.status] || STATUS.ERROR; const Ic = s.icon;
                        return (
                          <tr key={r.row} className="border-t align-top" data-testid={`staff-import-row-${r.row}`}>
                            <td className="p-2 font-mono text-xs">{r.row}</td>
                            <td className="p-2"><Badge variant="outline" className={s.cls}><Ic className="h-3 w-3 mr-1" />{s.label}</Badge></td>
                            <td className="p-2"><div className="font-medium">{r.full_name || "-"}</div>{r.employee_code && <div className="text-[11px] font-mono text-muted-foreground">{r.employee_code}</div>}</td>
                            <td className="p-2 text-xs">{r.department || "-"}<div className="text-muted-foreground">{r.role}</div></td>
                            <td className="p-2 text-xs font-mono">{r.create_login ? (r.username || "-") : <span className="font-sans text-muted-foreground">No login</span>}</td>
                            <td className="p-2 text-xs text-slate-700">{r.messages?.length ? r.messages.join("; ") : ""}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {done ? (
            <Button onClick={onClose} data-testid="staff-import-close-btn">Done</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose} disabled={busy === "commit"}>Cancel</Button>
              <Button onClick={runImport} disabled={!preview || !(c.READY > 0) || !!busy} data-testid="staff-import-commit-btn">
                {busy === "commit" ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null}
                Import {c.READY || 0} {c.READY === 1 ? "person" : "people"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default StaffImportDialog;
