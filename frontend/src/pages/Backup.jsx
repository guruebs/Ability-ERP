import React, { useCallback, useEffect, useState } from "react";
import { DatabaseBackup, Shield, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

export default function Backup() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [opts, setOpts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("DB_AND_FILES");
  const [target, setTarget] = useState("LOCAL_DISK");
  const [notes, setNotes] = useState("");
  const load = useCallback(async () => {
    const [r, o] = await Promise.all([api.get("/backup"), api.get("/backup/options")]);
    setRows(r.data); setOpts(o.data);
  }, []);
  useEffect(() => { load(); }, [load]);
  const run = async () => {
    setBusy(true);
    try { const r = await api.post("/backup", { scope, target_kind: target, notes }); toast.success(`Snapshot ${r.data.snapshot_name} created`); setNotes(""); load(); }
    catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  if (!rows || !opts) return <Loading />;
  return (
    <div data-testid="backup-page">
      <PageHeader eyebrow="Phase 8" title="Backup snapshots" subtitle="On-demand backups of database + document storage. Schedule nightly dumps via Windows Task Scheduler." />
      <div className="bg-card border rounded-lg p-4 mb-5">
        <div className="text-sm font-semibold mb-3">Create a new snapshot</div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <Field label="Scope"><Select value={scope} onValueChange={setScope}><SelectTrigger data-testid="bk-scope"><SelectValue /></SelectTrigger><SelectContent>{opts.scopes.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Target"><Select value={target} onValueChange={setTarget}><SelectTrigger data-testid="bk-target"><SelectValue /></SelectTrigger><SelectContent>{opts.targets.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="bk-notes" placeholder="Pre-release snapshot…" /></Field>
          <div className="flex items-end gap-2"><Button onClick={run} disabled={busy || !can("backup.create")} data-testid="bk-run"><DatabaseBackup className="h-4 w-4 mr-1.5" />{busy ? "Running…" : "Run snapshot"}</Button>
            <Button variant="outline" onClick={async () => { try { const r = await api.post("/backup-reminder/run-now"); toast[r.data.status === "alerted" ? "warning" : "success"](r.data.status === "alerted" ? `Overdue (${r.data.hours_since ?? "?"}h) — alerts posted` : "All current — alerts posted to Management"); } catch (e) { toast.error(errText(e)); } }} data-testid="bk-check">Check & post alerts</Button>
          </div>
        </div>
        <div className="text-xs text-muted-foreground mt-3"><Shield className="inline h-3.5 w-3.5 mr-1" />Default location: <code>{opts.default_dir}</code>. On production Windows Server use <code>E:\ABILITY_ERP_DATA\backups</code> (local) and copy to SMB share via scheduled task.</div>
      </div>
      {rows.length === 0 ? <EmptyState icon={DatabaseBackup} title="No snapshots yet" text="Run your first snapshot above to protect the ERP." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Scope</TableHead><TableHead>Target</TableHead><TableHead className="text-right">Size</TableHead><TableHead>SHA-256</TableHead><TableHead>When</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Download</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((s) => (<TableRow key={s.id} data-testid={`bk-row-${s.id}`}>
              <TableCell className="font-mono text-xs">{s.snapshot_name}</TableCell><TableCell className="text-xs">{s.scope}</TableCell>
              <TableCell className="text-xs">{s.target_kind}</TableCell><TableCell className="text-right tabular">{(s.size_bytes / 1024 / 1024).toFixed(2)} MB</TableCell>
              <TableCell className="font-mono text-[10px] truncate max-w-[180px]">{s.sha256}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{fmtDate(s.created_at)}</TableCell><TableCell><StatusBadge status={s.status} /></TableCell>
              <TableCell className="text-right"><Button size="sm" variant="outline" onClick={async () => {
                try {
                  const r = await api.get(`/backup/${s.id}/download`, { responseType: "blob" });
                  const url = window.URL.createObjectURL(r.data);
                  const a = document.createElement("a"); a.href = url; a.download = s.snapshot_name; a.click();
                  window.URL.revokeObjectURL(url);
                  toast.success("Download started");
                } catch (e) { toast.error(errText(e)); }
              }} data-testid={`bk-download-${s.id}`}><Download className="h-3.5 w-3.5 mr-1" />Download</Button></TableCell>
            </TableRow>))}</TableBody></Table>
        </div>)}
    </div>
  );
}
