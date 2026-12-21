import React, { useCallback, useEffect, useState } from "react";
import { QrCode, Trash2, Printer, Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, downloadFile, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Link } from "react-router-dom";
import { PageHeader, EmptyState, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

const TYPES = ["ORDER", "DISPATCH", "SERVICE", "AMC", "INVENTORY", "BIN"];

export default function QRAdmin() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState("all");
  const [sel, setSel] = useState(new Set());
  const load = useCallback(async () => {
    const params = filter !== "all" ? { entity_type: filter } : {};
    const r = await api.get("/qr", { params });
    setRows(r.data);
    setSel(new Set());
  }, [filter]);
  useEffect(() => { load(); }, [load]);

  const revoke = async (t) => {
    try {
      await api.post(`/qr/${t.token}/revoke`);
      toast.success("QR token revoked");
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const downloadPng = async (t) => {
    try {
      const baseName = String(t.order_no || `${t.entity_type}_${t.entity_id}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
      await downloadFile(
        `/qr/image/${t.entity_type}/${t.entity_id}.png`,
        { origin: window.location.origin, download: "1" },
        `QR_${baseName}.png`
      );
      toast.success("QR image downloaded");
    } catch (e) {
      toast.error(errText(e, "Failed to download PNG"));
    }
  };

  const toggle = (t) => { const s = new Set(sel); if (s.has(t.id)) s.delete(t.id); else s.add(t.id); setSel(s); };
  const toggleAll = () => { if (sel.size === rows.length) setSel(new Set()); else setSel(new Set(rows.map((r) => r.id))); };
  if (!rows) return <Loading />;

  const selectedRows = rows.filter((r) => sel.has(r.id));
  const byType = {};
  for (const r of selectedRows) { (byType[r.entity_type] ||= []).push(r.entity_id); }
  const printTypes = Object.keys(byType);
  const printHref = printTypes.length === 1 ? `/qr/print?type=${printTypes[0]}&ids=${byType[printTypes[0]].join(",")}` : null;

  return (
    <div data-testid="qr-admin-page">
      <PageHeader
        eyebrow="Panel Documentation QR"
        title="QR Code tokens"
        subtitle="Every Sales Order automatically receives a scannable QR code so customers can download all uploaded SO documents."
      />
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Select value={filter} onValueChange={setFilter}><SelectTrigger className="w-[220px]" data-testid="qr-filter"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All entity types</SelectItem>{TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select>
        {sel.size > 0 && (
          <>
            <span className="text-xs text-muted-foreground">{sel.size} selected</span>
            {printHref ? (
              <Button size="sm" asChild data-testid="qr-print-btn"><Link to={printHref} target="_blank" rel="noreferrer"><Printer className="h-3.5 w-3.5 mr-1" />Print {sel.size} sticker(s)</Link></Button>
            ) : (
              <Button size="sm" disabled title="Select tokens of a single entity type to print" data-testid="qr-print-btn-disabled"><Printer className="h-3.5 w-3.5 mr-1" />Print (pick one type)</Button>
            )}
          </>
        )}
      </div>
      {rows.length === 0 ? <EmptyState icon={QrCode} title="No QR tokens yet" text="QR tokens are automatically created for every Sales Order." /> : (
        <div className="bg-card border rounded-lg overflow-hidden">
          <Table><TableHeader><TableRow>
            <TableHead className="w-10"><Checkbox checked={sel.size > 0 && sel.size === rows.length} onCheckedChange={toggleAll} data-testid="qr-select-all" /></TableHead>
            <TableHead>Token</TableHead><TableHead>Type</TableHead><TableHead>Entity</TableHead><TableHead>Label</TableHead><TableHead className="text-right">Scans</TableHead><TableHead>Last scan</TableHead><TableHead>Customer Link / PNG</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((t) => (<TableRow key={t.id} data-testid={`qr-row-${t.id}`}>
              <TableCell><Checkbox checked={sel.has(t.id)} onCheckedChange={() => toggle(t)} data-testid={`qr-select-${t.id}`} /></TableCell>
              <TableCell className="font-mono text-xs">{t.token}</TableCell><TableCell className="text-xs font-semibold">{t.entity_type}</TableCell>
              <TableCell className="font-mono text-xs">{t.order_no || `#${t.entity_id}`}</TableCell><TableCell>{t.label}</TableCell>
              <TableCell className="text-right tabular">{t.scan_count || 0}</TableCell><TableCell className="text-xs text-muted-foreground">{t.last_scanned_at ? fmtDate(t.last_scanned_at) : "—"}</TableCell>
              <TableCell className="whitespace-nowrap">
                <div className="inline-flex items-center gap-2">
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => downloadPng(t)} data-testid={`qr-png-${t.id}`}>
                    <Download className="h-3 w-3 mr-1" />PNG
                  </Button>
                  {t.entity_type === "ORDER" && (
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" asChild data-testid={`qr-customer-link-${t.id}`}>
                      <Link to={`/panel-docs/${t.token}`} target="_blank" rel="noreferrer">
                        <ExternalLink className="h-3 w-3 mr-1" />Customer Docs
                      </Link>
                    </Button>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-right">{can("qr.delete") && <Button size="sm" variant="outline" onClick={() => revoke(t)} title="Revoke QR" data-testid={`revoke-${t.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>}</TableCell>
            </TableRow>))}</TableBody></Table>
        </div>)}
    </div>
  );
}
