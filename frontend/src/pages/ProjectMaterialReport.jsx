import React, { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { FileBarChart, Printer, Boxes, ChevronLeft, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { PageHeader, StatusBadge, EmptyState, Loading, KV } from "@/components/erp/common";

export default function ProjectMaterialReport() {
  const { boqId } = useParams();
  const navigate = useNavigate();
  const [boqs, setBoqs] = useState([]);
  const [selected, setSelected] = useState(boqId || "");
  const [data, setData] = useState(null);

  useEffect(() => {
    api.get("/boq", { params: { status: "APPROVED,REVISED" } }).then((r) => {
      const items = r.data.items || [];
      setBoqs(items);
      if (items.length) setSelected((prev) => prev || String(items[0].id));
    }).catch(() => setBoqs([]));
  }, []);

  const load = useCallback(async (id) => {
    if (!id) return;
    setData(null);
    try { const r = await api.get(`/project-reservations/report/${id}`); setData(r.data); }
    catch (e) { toast.error(errText(e)); setData(null); }
  }, []);

  useEffect(() => { if (selected) load(selected); }, [selected, load]);

  const downloadPDF = async () => {
    if (!selected) return;
    try {
      const r = await api.get(`/project-reservations/report/${selected}/pdf`, { responseType: "blob" });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a"); a.href = url;
      a.download = `Project_Material_Report_${data?.boq?.boq_no?.replace(/\//g, "_") || selected}.pdf`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (e) { toast.error(errText(e)); }
  };

  return (
    <div>
      <PageHeader eyebrow="Reports" title="Project Material Report" subtitle="One-page view: reserved vs issued vs short, with every linked PR and open PO.">
        <Button variant="outline" onClick={() => navigate("/production/readiness")} data-testid="report-back"><ChevronLeft className="h-4 w-4 mr-1.5" />Readiness board</Button>
        {data && <Button variant="outline" onClick={downloadPDF} data-testid="report-pdf"><Download className="h-4 w-4 mr-1.5" />Download PDF</Button>}
        {data && <Button variant="outline" onClick={() => window.print()} data-testid="report-print"><Printer className="h-4 w-4 mr-1.5" />Print</Button>}
      </PageHeader>
      <div className="mb-4 max-w-md">
        <Select value={selected} onValueChange={setSelected}>
          <SelectTrigger data-testid="report-boq-select"><SelectValue placeholder="Select an approved BOQ" /></SelectTrigger>
          <SelectContent>
            {boqs.length === 0 ? <SelectItem value="none" disabled>No approved BOQs yet</SelectItem> : boqs.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.boq_no} — {b.project_name || b.title}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {!selected ? (
        <EmptyState icon={FileBarChart} title="Pick a project" text="Reports light up once a BOQ is approved." />
      ) : data === null ? <Loading /> : (
        <div className="space-y-5 bg-white p-6 border rounded-lg print:border-0 print:shadow-none" data-testid="report-sheet">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
            <div>
              <div className="text-xs uppercase text-muted-foreground">{data.boq.boq_no} · <StatusBadge status={data.boq.status} /></div>
              <div className="text-xl font-semibold flex items-center gap-2"><Boxes className="h-5 w-5 text-primary" />{data.boq.project_name || data.boq.title}</div>
              <div className="text-xs text-muted-foreground">{data.boq.title}</div>
            </div>
            <div className="grid grid-cols-5 gap-3 text-xs">
              <KV label="Required" value={data.totals.required} />
              <KV label="Reserved" value={<span className="text-emerald-700 font-semibold">{data.totals.reserved}</span>} />
              <KV label="Issued" value={data.totals.issued} />
              <KV label="On order" value={data.totals.on_order} />
              <KV label="Shortage" value={<span className={data.totals.shortage > 0 ? "text-amber-700 font-semibold" : ""}>{data.totals.shortage}</span>} />
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Material lines</div>
            <Table>
              <TableHeader><TableRow>
                <TableHead>Part No</TableHead><TableHead>Description / Make</TableHead>
                <TableHead className="text-right">Req</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                <TableHead className="text-right">Issued</TableHead>
                <TableHead className="text-right">On order</TableHead>
                <TableHead className="text-right">Shortage</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {data.lines.map((l) => (
                  <TableRow key={l.id} data-testid={`report-line-${l.id}`} className={l.shortage_qty > 0 ? "bg-amber-50/40" : ""}>
                    <TableCell className="font-mono text-xs">{l.item_code || "—"}{!l.inventory_item_id && <span className="ml-1 text-[10px] text-amber-700">(new)</span>}</TableCell>
                    <TableCell>{l.description}{l.make && <span className="text-xs text-muted-foreground"> · {l.make}</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.required_qty}</TableCell>
                    <TableCell className="text-right tabular-nums text-emerald-700">{l.reserved_qty}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.issued_qty}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.on_order || 0}</TableCell>
                    <TableCell className={`text-right tabular-nums font-medium ${l.shortage_qty > 0 ? "text-amber-700" : "text-emerald-700"}`}>{l.shortage_qty}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            <div>
              <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Purchase Requisitions</div>
              {data.requisitions.length === 0 ? <div className="text-xs text-muted-foreground">None yet.</div> : (
                <Table>
                  <TableHeader><TableRow><TableHead>PR No</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Lines</TableHead><TableHead className="text-right">Short</TableHead><TableHead className="text-right">Ordered</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {data.requisitions.map((p) => (
                      <TableRow key={p.pr_no}>
                        <TableCell className="font-mono text-[12px]">{p.pr_no}</TableCell>
                        <TableCell><StatusBadge status={p.status} /></TableCell>
                        <TableCell className="text-right">{p.lines}</TableCell>
                        <TableCell className="text-right">{p.shortage}</TableCell>
                        <TableCell className="text-right">{p.ordered}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
            <div>
              <div className="text-xs font-semibold uppercase text-muted-foreground mb-1">Purchase Orders</div>
              {data.purchase_orders.length === 0 ? <div className="text-xs text-muted-foreground">None yet.</div> : (
                <Table>
                  <TableHeader><TableRow><TableHead>PO No</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Grand total</TableHead><TableHead className="text-right">Received</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {data.purchase_orders.map((p) => (
                      <TableRow key={p.po_no}>
                        <TableCell className="font-mono text-[12px]">{p.po_no}</TableCell>
                        <TableCell><StatusBadge status={p.status} /></TableCell>
                        <TableCell className="text-right tabular-nums">₹{(p.grand_total || 0).toLocaleString("en-IN")}</TableCell>
                        <TableCell className="text-right tabular-nums">{p.received_pct}%</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
