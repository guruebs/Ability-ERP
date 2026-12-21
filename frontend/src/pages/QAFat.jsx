import React, { useCallback, useEffect, useState } from "react";
import { Plus, BadgeCheck, Gauge, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader, EmptyState, Field, StatusBadge, Loading } from "@/components/erp/common";
import { fmtDate } from "@/lib/format";

function ReportDialog({ open, onOpenChange, orders, instruments, onSaved }) {
  const [f, setF] = useState({
    order_id: "",
    report_type: "QA",
    title: "",
    test_date: "",
    customer_witness: "",
    notes: "",
    instrument_ids: [],
    checkpoints: [
      { seq: 1, parameter: "Insulation resistance", expected: ">500 MΩ", result: "PASS" },
      { seq: 2, parameter: "High voltage test", expected: "Pass per IEC 61439", result: "PASS" },
    ],
  });

  useEffect(() => {
    if (open) {
      setF({
        order_id: "",
        report_type: "QA",
        title: "",
        test_date: "",
        customer_witness: "",
        notes: "",
        instrument_ids: [],
        checkpoints: [
          { seq: 1, parameter: "Insulation resistance", expected: ">500 MΩ", result: "PASS" },
          { seq: 2, parameter: "High voltage test", expected: "Pass per IEC 61439", result: "PASS" },
        ],
      });
    }
  }, [open]);

  const toggleInstrument = (id, checked) => {
    setF((p) => ({
      ...p,
      instrument_ids: checked ? [...p.instrument_ids, id] : p.instrument_ids.filter((x) => x !== id),
    }));
  };

  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...f, order_id: Number(f.order_id), test_date: f.test_date || null };
      const r = await api.post("/qa", body);
      toast.success(`${body.report_type} ${r.data.report_no} created`);
      onOpenChange(false);
      onSaved();
    } catch (e2) {
      toast.error(errText(e2));
    }
  };

  const setCp = (idx, k, v) => setF({ ...f, checkpoints: f.checkpoints.map((c, i) => (i === idx ? { ...c, [k]: v } : c)) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="qa-dialog">
        <DialogHeader><DialogTitle>New QA / FAT report</DialogTitle></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-2 gap-3">
          <Field label="Type" required><Select value={f.report_type} onValueChange={(v) => setF({ ...f, report_type: v })}><SelectTrigger data-testid="qa-type"><SelectValue /></SelectTrigger><SelectContent>{["QA", "FAT", "NCR"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Order" required>
            <Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}><SelectTrigger data-testid="qa-order"><SelectValue placeholder="Pick" /></SelectTrigger>
              <SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}</SelectContent></Select>
          </Field>
          <Field label="Title" required className="col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="qa-title" required /></Field>
          <Field label="Test date"><Input type="date" value={f.test_date} onChange={(e) => setF({ ...f, test_date: e.target.value })} data-testid="qa-date" /></Field>
          <Field label="Customer witness"><Input value={f.customer_witness} onChange={(e) => setF({ ...f, customer_witness: e.target.value })} data-testid="qa-witness" /></Field>

          <div className="col-span-2 border rounded-md p-2.5 bg-muted/20 space-y-1.5">
            <div className="text-xs font-medium">Calibrated Test Instruments Used (expired instruments blocked on QA submit/approve)</div>
            {(instruments || []).length === 0 ? (
              <div className="text-[11px] text-muted-foreground">No calibration instruments registered yet.</div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-1.5">
                {instruments.map((ins) => (
                  <label key={ins.id} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={f.instrument_ids.includes(ins.id)} onCheckedChange={(v) => toggleInstrument(ins.id, Boolean(v))} data-testid={`qa-inst-chk-${ins.id}`} />
                    <span className="truncate">{ins.instrument_code} · {ins.instrument_name}</span>
                    <StatusBadge status={ins.effective_status || ins.status} />
                  </label>
                ))}
              </div>
            )}
          </div>

          <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="qa-notes" /></Field>
          <div className="col-span-2">
            <div className="text-xs font-medium mb-1">Checkpoints</div>
            <Table><TableHeader><TableRow><TableHead>Parameter</TableHead><TableHead>Expected</TableHead><TableHead>Measured</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
              <TableBody>{f.checkpoints.map((c, i) => (
                <TableRow key={i}>
                  <TableCell><Input value={c.parameter} onChange={(e) => setCp(i, "parameter", e.target.value)} data-testid={`cp-param-${i}`} /></TableCell>
                  <TableCell><Input value={c.expected || ""} onChange={(e) => setCp(i, "expected", e.target.value)} data-testid={`cp-exp-${i}`} /></TableCell>
                  <TableCell><Input value={c.measured || ""} onChange={(e) => setCp(i, "measured", e.target.value)} data-testid={`cp-meas-${i}`} /></TableCell>
                  <TableCell><Select value={c.result} onValueChange={(v) => setCp(i, "result", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["PASS", "FAIL", "NA"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></TableCell>
                </TableRow>))}</TableBody></Table>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setF({ ...f, checkpoints: [...f.checkpoints, { seq: f.checkpoints.length + 1, parameter: "", expected: "", result: "PASS" }] })}>+ Add checkpoint</Button>
          </div>
          <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" data-testid="qa-save">Save report</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function QAFat() {
  const { can } = useAuth();
  const [rows, setRows] = useState(null);
  const [instruments, setInstruments] = useState([]);
  const [orders, setOrders] = useState([]);
  const [tab, setTab] = useState("all");
  const [open, setOpen] = useState(false);
  const [instOpen, setInstOpen] = useState(false);
  const [editingInst, setEditingInst] = useState(null);
  const today = new Date().toISOString().slice(0, 10);
  const nextYrDate = new Date(); nextYrDate.setFullYear(nextYrDate.getFullYear() + 1);
  const [instForm, setInstForm] = useState({
    instrument_name: "", make: "", model: "", serial_no: "", calibration_cert_no: "",
    calibration_date: today, calibration_due_date: nextYrDate.toISOString().slice(0, 10), calibration_agency: "",
  });

  const load = useCallback(async () => {
    const params = !["all", "instruments"].includes(tab) ? { report_type: tab } : {};
    const [r, o, ins] = await Promise.all([
      api.get("/qa", { params }),
      api.get("/orders", { params: { page_size: 100 } }),
      api.get("/qa/instruments").catch(() => ({ data: { items: [] } })),
    ]);
    setRows(r.data);
    setOrders(o.data.items || []);
    setInstruments(ins.data?.items || []);
  }, [tab]);

  useEffect(() => { load(); }, [load]);

  const submit = async (r) => { try { await api.post(`/qa/${r.id}/submit`); toast.success("Submitted"); load(); } catch (e) { toast.error(errText(e)); } };
  const approve = async (r) => { try { await api.post(`/qa/${r.id}/approve`); toast.success("Approved"); load(); } catch (e) { toast.error(errText(e)); } };

  const openNewInst = () => {
    setEditingInst(null);
    setInstForm({
      instrument_name: "", make: "", model: "", serial_no: "", calibration_cert_no: "",
      calibration_date: today, calibration_due_date: nextYrDate.toISOString().slice(0, 10), calibration_agency: "",
    });
    setInstOpen(true);
  };

  const openRecalibrate = (ins) => {
    setEditingInst(ins);
    setInstForm({
      instrument_name: ins.instrument_name || "",
      make: ins.make || "",
      model: ins.model || "",
      serial_no: ins.serial_no || "",
      calibration_cert_no: ins.calibration_cert_no || "",
      calibration_date: today,
      calibration_due_date: nextYrDate.toISOString().slice(0, 10),
      calibration_agency: ins.calibration_agency || "",
    });
    setInstOpen(true);
  };

  const saveInst = async (e) => {
    e.preventDefault();
    try {
      if (editingInst) {
        await api.put(`/qa/instruments/${editingInst.id}`, instForm);
        toast.success("Instrument recalibrated");
      } else {
        await api.post("/qa/instruments", instForm);
        toast.success("Calibration instrument registered");
      }
      setInstOpen(false);
      load();
    } catch (e2) {
      toast.error(errText(e2));
    }
  };

  if (!rows) return <Loading />;

  return (
    <div data-testid="qa-page">
      <PageHeader eyebrow="Phase 4 &amp; 5" title="QA / FAT &amp; Calibration Lab" subtitle="Capture test checkpoints, verify calibrated test instruments, and approve FAT results.">
        {can("qa_fat.create") && <Button variant="outline" onClick={openNewInst} data-testid="new-instrument-btn"><Gauge className="h-4 w-4 mr-1.5" />Register Instrument</Button>}
        {can("qa_fat.create") && <Button onClick={() => setOpen(true)} data-testid="new-qa-btn"><Plus className="h-4 w-4 mr-1.5" />New report</Button>}
      </PageHeader>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList data-testid="qa-tabs">
          <TabsTrigger value="all">All Reports</TabsTrigger>
          <TabsTrigger value="QA">QA</TabsTrigger>
          <TabsTrigger value="FAT">FAT</TabsTrigger>
          <TabsTrigger value="NCR">NCR</TabsTrigger>
          <TabsTrigger value="instruments" data-testid="qa-tab-instruments">Calibration Instruments ({instruments.length})</TabsTrigger>
        </TabsList>

        {tab !== "instruments" ? (
          <TabsContent value={tab} className="mt-3">
            {rows.length === 0 ? <EmptyState icon={BadgeCheck} title="No reports yet" text="Create a QA report once production starts." /> : (
              <div className="bg-card border rounded-lg overflow-hidden">
                <Table><TableHeader><TableRow><TableHead>Report #</TableHead><TableHead>Type</TableHead><TableHead>Order</TableHead><TableHead>Title</TableHead><TableHead>Result</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                  <TableBody>{rows.map((r) => (<TableRow key={r.id} data-testid={`qa-row-${r.id}`}>
                    <TableCell className="font-mono text-xs">{r.report_no}</TableCell><TableCell>{r.report_type}</TableCell>
                    <TableCell className="font-mono text-xs">{r.order_no}</TableCell><TableCell>{r.title}</TableCell>
                    <TableCell><StatusBadge status={r.result} /></TableCell><TableCell><StatusBadge status={r.status} /></TableCell>
                    <TableCell className="text-right space-x-1">
                      {can("qa_fat.submit") && r.status === "DRAFT" && <Button size="sm" variant="outline" onClick={() => submit(r)} data-testid={`submit-${r.id}`}>Submit</Button>}
                      {can("qa_fat.approve") && r.status === "SUBMITTED" && <Button size="sm" onClick={() => approve(r)} data-testid={`approve-${r.id}`}>Approve</Button>}
                    </TableCell>
                  </TableRow>))}</TableBody></Table>
              </div>
            )}
          </TabsContent>
        ) : (
          <TabsContent value="instruments" className="mt-3">
            {instruments.length === 0 ? <EmptyState icon={Gauge} title="No calibration instruments registered" text="Register Hi-Pot testers, Meggers, Multimeters, and Relay Kits with calibration due dates." /> : (
              <div className="bg-card border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Instrument</TableHead><TableHead>S/N &amp; Cert</TableHead><TableHead>Calibrated</TableHead><TableHead>Due Date</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {instruments.map((ins) => (
                      <TableRow key={ins.id} data-testid={`qa-inst-row-${ins.id}`}>
                        <TableCell className="font-mono text-xs">{ins.instrument_code}</TableCell>
                        <TableCell><div className="font-medium text-sm">{ins.instrument_name}</div><div className="text-xs text-muted-foreground">{[ins.make, ins.model].filter(Boolean).join(" ") || "—"}</div></TableCell>
                        <TableCell className="text-xs font-mono"><div>{ins.serial_no || "—"}</div><div className="text-muted-foreground">{ins.calibration_cert_no || "—"}</div></TableCell>
                        <TableCell className="text-xs tabular-nums">{fmtDate(ins.calibration_date)}</TableCell>
                        <TableCell className="text-xs tabular-nums">{fmtDate(ins.calibration_due_date)}</TableCell>
                        <TableCell><StatusBadge status={ins.effective_status || ins.status} /></TableCell>
                        <TableCell className="text-right">
                          {can("qa_fat.edit") && (
                            <Button size="sm" variant="outline" onClick={() => openRecalibrate(ins)} data-testid={`qa-recal-${ins.id}`}>
                              <RefreshCw className="h-3.5 w-3.5 mr-1" />Recalibrate
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>
        )}
      </Tabs>

      <ReportDialog open={open} onOpenChange={setOpen} orders={orders} instruments={instruments} onSaved={load} />

      <Dialog open={instOpen} onOpenChange={setInstOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="qa-inst-dialog">
          <DialogHeader><DialogTitle>{editingInst ? `Recalibrate ${editingInst.instrument_code}` : "Register Calibration Instrument"}</DialogTitle></DialogHeader>
          <form onSubmit={saveInst} className="grid grid-cols-2 gap-3">
            <Field label="Instrument Name" required className="col-span-2"><Input value={instForm.instrument_name} onChange={(e) => setInstForm({ ...instForm, instrument_name: e.target.value })} data-testid="inst-name" required /></Field>
            <Field label="Make"><Input value={instForm.make} onChange={(e) => setInstForm({ ...instForm, make: e.target.value })} /></Field>
            <Field label="Model"><Input value={instForm.model} onChange={(e) => setInstForm({ ...instForm, model: e.target.value })} /></Field>
            <Field label="Serial No"><Input value={instForm.serial_no} onChange={(e) => setInstForm({ ...instForm, serial_no: e.target.value })} /></Field>
            <Field label="Calibration Cert #"><Input value={instForm.calibration_cert_no} onChange={(e) => setInstForm({ ...instForm, calibration_cert_no: e.target.value })} /></Field>
            <Field label="Calibration Date" required><Input type="date" value={instForm.calibration_date} onChange={(e) => setInstForm({ ...instForm, calibration_date: e.target.value })} required /></Field>
            <Field label="Due Date" required><Input type="date" value={instForm.calibration_due_date} onChange={(e) => setInstForm({ ...instForm, calibration_due_date: e.target.value })} data-testid="inst-due-date" required /></Field>
            <Field label="Calibration Lab / Agency" className="col-span-2"><Input value={instForm.calibration_agency} onChange={(e) => setInstForm({ ...instForm, calibration_agency: e.target.value })} /></Field>
            <DialogFooter className="col-span-2"><Button type="button" variant="outline" onClick={() => setInstOpen(false)}>Cancel</Button><Button type="submit" data-testid="inst-save-btn">Save Instrument</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
