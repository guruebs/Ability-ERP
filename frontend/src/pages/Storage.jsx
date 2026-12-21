import React, { useCallback, useEffect, useState } from "react";
import { HardDrive, FolderTree, AlertTriangle, CheckCircle2, MoveRight, RefreshCw, Cloud, CloudUpload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtBytes } from "@/lib/format";
import { PageHeader, KV, Loading, Field } from "@/components/erp/common";

export default function Storage() {
  const { can } = useAuth();
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [mode, setMode] = useState("copy");
  const [busy, setBusy] = useState(false);
  const [cloud, setCloud] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const loadCloud = useCallback(async () => { try { setCloud((await api.get("/storage/cloud")).data); } catch { setCloud(false); } }, []);
  const load = useCallback(async () => {
    try {
      const r = await api.get("/storage");
      setD(r.data);
      loadCloud();
    } catch (e) {
      toast.error(errText(e, "Failed to load storage status"));
    }
  }, [loadCloud]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!cloud?.sync?.running) return undefined;
    const t = setTimeout(loadCloud, 3000);
    return () => clearTimeout(t);
  }, [cloud, loadCloud]);
  const syncNow = async () => {
    setSyncing(true);
    try { const r = await api.post("/storage/cloud/sync"); setCloud(r.data); toast.success(r.data.started ? "Cloud sync started — new and changed files are being copied" : "A sync is already running"); setTimeout(loadCloud, 2500); }
    catch (e) { toast.error(errText(e)); }
    setSyncing(false);
  };
  if (!d) return <Loading />;
  const used = d.disk ? Math.round((d.disk.used / d.disk.total) * 100) : 0;
  const change = async () => {
    setBusy(true);
    try { const r = await api.post("/storage/change", { new_root: path, mode }); toast.success(`Storage moved to ${r.data.root}`, { description: `${r.data.verified_files} file references verified` }); setOpen(false); load(); }
    catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <div data-testid="storage-page">
      <PageHeader eyebrow="Administration" title="Storage Management" subtitle="Original files live on the ERP server's disk; the database keeps metadata and relative paths, so the root can move without breaking references.">
        <Button variant="outline" onClick={load} data-testid="storage-refresh-button"><RefreshCw className="h-4 w-4 mr-1.5" />Re-check</Button>
        {can("settings.edit") && <Button onClick={() => { setPath(""); setOpen(true); }} data-testid="storage-change-button"><MoveRight className="h-4 w-4 mr-1.5" />Change location</Button>}
      </PageHeader>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-card border rounded-lg p-5">
          <div className="flex items-center gap-2 font-semibold mb-4"><HardDrive className="h-4 w-4 text-primary" />Primary storage</div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2"><KV label="Current root folder" value={d.root} mono testId="storage-root" /></div>
            <KV label="Status" value={d.exists && d.writable ? <span className="text-emerald-700 font-medium flex items-center gap-1"><CheckCircle2 className="h-4 w-4" />Online & writable</span> : <span className="text-red-700 font-medium">Unavailable</span>} />
            <KV label="Recommended on Windows Server" value={d.recommended_production_root} mono />
            <KV label="Documents / revisions" value={`${d.document_count} / ${d.version_count}`} />
            <KV label="Stored by ERP" value={fmtBytes(d.stored_bytes)} />
          </div>
          {d.disk && <div className="mt-5"><div className="flex justify-between text-xs text-muted-foreground mb-1"><span>Disk usage</span><span className="tabular">{fmtBytes(d.disk.used)} of {fmtBytes(d.disk.total)} · {fmtBytes(d.disk.free)} free</span></div><Progress value={used} className="h-2" /></div>}
        </div>
        <div className={`border rounded-lg p-5 ${d.missing_files ? "bg-red-50 border-red-200" : "bg-emerald-50 border-emerald-200"}`} data-testid="storage-integrity">
          <div className="flex items-center gap-2 font-semibold mb-2">{d.missing_files ? <AlertTriangle className="h-4 w-4 text-red-700" /> : <CheckCircle2 className="h-4 w-4 text-emerald-700" />}Reference check</div>
          <div className="text-sm">{d.missing_files ? `${d.missing_files} document file(s) referenced in the database are missing from disk.` : `All ${d.version_count} document files referenced in the database are present on disk.`}</div>
          {(d.missing_samples || []).map((m) => <div key={m} className="font-mono text-[11px] mt-1 break-all">{m}</div>)}
          <div className="text-xs text-muted-foreground mt-3">Employees access files only through the ERP; keep the folder's NTFS permissions limited to the ERP service account.</div>
        </div>
      </div>
      {cloud && (
        <div className="bg-card border rounded-lg p-5 mt-4" data-testid="cloud-storage-card">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Cloud className="h-4 w-4 text-primary" />
            <span className="font-semibold">Cloud copy (Emergent Object Storage)</span>
            {cloud.enabled
              ? <span className="text-xs font-medium text-emerald-700 flex items-center gap-1" data-testid="cloud-storage-status"><CheckCircle2 className="h-3.5 w-3.5" />Active</span>
              : <span className="text-xs font-medium text-amber-700" data-testid="cloud-storage-status">Not configured</span>}
            <div className="flex-1" />
            {can("settings.edit") && cloud.enabled && (
              <Button size="sm" variant="outline" onClick={syncNow} disabled={syncing || cloud.sync?.running} data-testid="cloud-sync-button">
                <CloudUpload className="h-4 w-4 mr-1.5" />{cloud.sync?.running ? "Syncing…" : "Sync now"}
              </Button>
            )}
          </div>
          <div className="grid sm:grid-cols-4 gap-4">
            <KV label="Files in cloud" value={`${cloud.mirrored_files} of ${cloud.local_files}`} testId="cloud-mirrored-files" />
            <KV label="Cloud size" value={fmtBytes(cloud.mirrored_bytes)} />
            <KV label="Last sync" value={cloud.sync?.last_run ? new Date(cloud.sync.last_run).toLocaleString() : "—"} />
            <KV label="Last sync result" value={cloud.sync?.last_run ? `${cloud.sync.uploaded} uploaded · ${cloud.sync.failed} failed` : "—"} />
          </div>
          {cloud.sync?.error && <div className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2" data-testid="cloud-sync-error">{cloud.sync.error}</div>}
          <div className="text-xs text-muted-foreground mt-3">Every drawing, FAT scan, PDF, document and backup is copied to the cloud as soon as it is saved, so files survive a redeploy. Missing files are pulled back automatically when opened or at server start.</div>
        </div>
      )}
      <div className="bg-card border rounded-lg mt-4">
        <div className="px-5 py-3 border-b flex items-center gap-2 font-semibold text-sm"><FolderTree className="h-4 w-4 text-primary" />Folder structure</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="storage-folders-table">
            <thead><tr className="bg-slate-50 text-left text-xs text-muted-foreground border-b"><th className="px-5 py-2">Folder</th><th className="px-5 py-2">Status</th><th className="px-5 py-2 text-right">Files</th><th className="px-5 py-2 text-right">Size</th></tr></thead>
            <tbody>{(d.folders || []).map((f) => (
              <tr key={f.folder} className="border-b last:border-0"><td className="px-5 py-2 font-mono text-xs">{f.folder}\</td><td className="px-5 py-2 text-xs">{f.exists ? <span className="text-emerald-700">Present</span> : <span className="text-red-700">Missing</span>}</td><td className="px-5 py-2 text-right tabular">{f.files}</td><td className="px-5 py-2 text-right tabular">{fmtBytes(f.size_bytes)}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div className="px-5 py-3 border-t text-xs text-muted-foreground">Order folders are created automatically under 01_ORDERS when an order is booked ({d.order_folders ?? 0} so far), each with 19 document category sub-folders.</div>
      </div>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="sm:max-w-lg" data-testid="storage-change-dialog">
          <DialogHeader><DialogTitle>Change storage location</DialogTitle><DialogDescription>The ERP switches only after verifying every document file exists at the new location. The change is audited.</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <Field label="New root folder (absolute path)" required><Input className="font-mono text-sm" placeholder="E:\ABILITY_ERP_DATA" value={path} onChange={(e) => setPath(e.target.value)} data-testid="storage-new-root-input" /></Field>
            <RadioGroup value={mode} onValueChange={setMode} className="space-y-2">
              <label className="flex gap-3 border rounded-md p-3 cursor-pointer"><RadioGroupItem value="copy" data-testid="storage-mode-copy" className="mt-0.5" /><div><div className="text-sm font-medium">Copy files, then switch</div><div className="text-xs text-muted-foreground">ERP copies the full folder tree to the new location. Original copy is left untouched.</div></div></label>
              <label className="flex gap-3 border rounded-md p-3 cursor-pointer"><RadioGroupItem value="reference" data-testid="storage-mode-reference" className="mt-0.5" /><div><div className="text-sm font-medium">Files already moved by IT</div><div className="text-xs text-muted-foreground">Only re-point the ERP. Fails safely if any file is missing.</div></div></label>
            </RadioGroup>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button><Button onClick={change} disabled={busy || !path.trim()} data-testid="storage-change-confirm">{busy ? "Verifying…" : "Verify & switch"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
