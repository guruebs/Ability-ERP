import React, { useCallback, useEffect, useState } from "react";
import { useNavigate, Routes, Route, Navigate, Link } from "react-router-dom";
import { Plus, LogOut, ShieldPlus, Ticket, Package, FileText, Paperclip, X, ClipboardCheck, PencilRuler, Download, KeyRound, Wrench, Eye } from "lucide-react";
import axios from "axios";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { Loading, Field, EmptyState, StatusBadge } from "@/components/erp/common";
import { Checkbox } from "@/components/ui/checkbox";
import { DrawingViewerDialog, InlineDrawingViewer } from "@/components/erp/DrawingFileViewer";
import { fmtDate } from "@/lib/format";
import { BACKEND_BASE } from "@/lib/api";

const API = `${BACKEND_BASE}/api`;
const TOKEN_KEY = "aas_portal_token";
const portal = axios.create({ baseURL: API });
portal.interceptors.request.use((cfg) => { const t = localStorage.getItem(TOKEN_KEY); if (t) cfg.headers.Authorization = `Bearer ${t}`; return cfg; });

function errText(e, fb = "Something went wrong") { const d = e?.response?.data; if (typeof d?.detail === "string") return d.detail; return fb; }

function PortalLogin() {
  const nav = useNavigate();
  const [f, setF] = useState({ email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await portal.post("/portal/auth/login", f);
      localStorage.setItem(TOKEN_KEY, r.data.token);
      localStorage.setItem("aas_portal_user", JSON.stringify(r.data.user));
      toast.success(`Welcome, ${r.data.user.full_name}`); nav("/portal");
    } catch (e2) { toast.error(errText(e2)); }
    setBusy(false);
  };
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-card border rounded-lg p-8" data-testid="portal-login">
        <div className="text-center mb-6">
          <img src="/ability-logo.png" alt="Ability Automation Solutions Pvt. Ltd." className="h-14 mx-auto object-contain" data-testid="portal-brand-logo" />
          <h1 className="text-xl font-semibold mt-3">Customer Portal</h1>
          <p className="text-xs text-muted-foreground">Ability Automation Solutions Pvt. Ltd.</p>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-testid="portal-email" required /></Field>
          <Field label="Password"><Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} data-testid="portal-password" required /></Field>
          <Button className="w-full" type="submit" disabled={busy} data-testid="portal-login-btn">{busy ? "Signing in…" : "Sign in"}</Button>
          <p className="text-[11px] text-muted-foreground text-center mt-2">Need access? Email <a href="mailto:sales@ability-automation.com" className="text-primary underline">sales@ability-automation.com</a></p>
        </form>
      </div>
    </div>
  );
}

function FatApproveDialog({ item, onOpenChange, onDone, defaultName }) {
  const [f, setF] = useState({ signed_by_name: "", signed_by_designation: "", remarks: "", accept: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (item) setF({ signed_by_name: defaultName || "", signed_by_designation: "", remarks: "", accept: false }); }, [item, defaultName]);
  const go = async () => {
    if (!f.signed_by_name.trim()) { toast.error("Enter your name"); return; }
    if (!f.accept) { toast.error("Please tick the declaration"); return; }
    setBusy(true);
    try { await portal.post(`/portal/fat-signoffs/${item.id}/approve`, f); toast.success(`FAT ${item.signoff_no} approved`); onOpenChange(false); onDone(); }
    catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="portal-fat-dialog">
        <DialogHeader><DialogTitle>Approve FAT {item?.signoff_no}</DialogTitle></DialogHeader>
        <div className="text-xs text-muted-foreground -mt-2">Order {item?.order_no} · FAT drawing {item?.drawing_no}</div>
        <div className="space-y-3">
          <Field label="Your name" required><Input value={f.signed_by_name} onChange={(e) => setF({ ...f, signed_by_name: e.target.value })} data-testid="portal-fat-name" /></Field>
          <Field label="Designation"><Input value={f.signed_by_designation} onChange={(e) => setF({ ...f, signed_by_designation: e.target.value })} data-testid="portal-fat-designation" /></Field>
          <Field label="Remarks"><Textarea rows={3} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} data-testid="portal-fat-remarks" /></Field>
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <Checkbox checked={f.accept} onCheckedChange={(v) => setF({ ...f, accept: !!v })} data-testid="portal-fat-accept" className="mt-0.5" />
            <span>We confirm the Factory Acceptance Test was witnessed / reviewed as per the FAT drawing and the equipment is accepted for dispatch, subject to the remarks above.</span>
          </label>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid="portal-fat-approve">{busy ? "Saving…" : "Approve FAT"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

async function openPortalFatSheet(id) {
  try {
    const r = await portal.get(`/portal/fat-signoffs/${id}/sheet`, { responseType: "blob" });
    const url = URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { toast.error("Could not open the FAT sheet"); }
}

async function downloadPortalDrawing(d) {
  try {
    const r = await portal.get(`/portal/drawings/${d.id}/download`, { responseType: "blob" });
    const blob = new Blob([r.data], { type: r.headers?.["content-type"] || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(d.drawing_no || "drawing").replace(/\//g, "_")}.pdf`;
    a.rel = "noopener noreferrer";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { toast.error("Could not download the drawing"); }
}

function DrawingDecisionDialog({ item, onOpenChange, onDone, defaultName }) {
  const [f, setF] = useState({ decision: "APPROVED", signed_by_name: "", signed_by_designation: "", remarks: "", accept: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (item) setF({ decision: "APPROVED", signed_by_name: defaultName || "", signed_by_designation: "", remarks: "", accept: false });
  }, [item, defaultName]);
  const isApprove = f.decision === "APPROVED";
  const isReject = f.decision === "REJECTED";
  const isComments = f.decision === "APPROVED_WITH_COMMENTS";
  const go = async () => {
    if (!f.signed_by_name.trim()) { toast.error("Enter your name"); return; }
    if (isApprove && !f.accept) { toast.error("Please tick the declaration to approve"); return; }
    if ((isReject || isComments) && !f.remarks.trim()) { toast.error("Add remarks so engineering knows what to change"); return; }
    setBusy(true);
    try {
      await portal.post(`/portal/drawings/${item.id}/decision`, f);
      toast.success(`Drawing ${item.drawing_no} — decision recorded`);
      onOpenChange(false); onDone();
    } catch (e) { toast.error(errText(e)); }
    setBusy(false);
  };
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="portal-drawing-dialog">
        <DialogHeader><DialogTitle>Review {item?.type_label}: {item?.drawing_no}</DialogTitle></DialogHeader>
        <div className="text-xs text-muted-foreground -mt-2">Order {item?.order_no || "—"} · R{item?.revision} · {item?.title}</div>
        {item && (
          <InlineDrawingViewer
            url={`/portal/drawings/${item.id}/download`}
            client={portal}
            filename={item.filename || `${item.drawing_no || "drawing"}.pdf`}
            title={item.title || item.drawing_no}
            subtitle={`${item.type_label || "Drawing"} · Order ${item.order_no || "—"}`}
            onDownload={() => downloadPortalDrawing(item)}
            heightClass="h-[340px]"
            testId="portal-drw-inline-preview"
          />
        )}
        <div className="space-y-3">
          <Field label="Your decision" required>
            <Select value={f.decision} onValueChange={(v) => setF({ ...f, decision: v })}>
              <SelectTrigger data-testid="portal-drw-decision"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="APPROVED">Approve</SelectItem>
                <SelectItem value="APPROVED_WITH_COMMENTS">Approve with comments</SelectItem>
                <SelectItem value="REJECTED">Request changes</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Your name" required><Input value={f.signed_by_name} onChange={(e) => setF({ ...f, signed_by_name: e.target.value })} data-testid="portal-drw-name" /></Field>
          <Field label="Designation"><Input value={f.signed_by_designation} onChange={(e) => setF({ ...f, signed_by_designation: e.target.value })} data-testid="portal-drw-designation" /></Field>
          <Field label={isApprove ? "Remarks (optional)" : "Remarks"} required={!isApprove}>
            <Textarea rows={3} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} data-testid="portal-drw-remarks" placeholder={isApprove ? "" : "What should engineering change?"} />
          </Field>
          {isApprove && (
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <Checkbox checked={f.accept} onCheckedChange={(v) => setF({ ...f, accept: !!v })} data-testid="portal-drw-accept" className="mt-0.5" />
              <span>We confirm this drawing is correct and release it for execution, subject to any remarks above.</span>
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={go} disabled={busy} data-testid="portal-drw-save">
            {busy ? "Saving…" : (isReject ? "Send request" : (isComments ? "Approve with comments" : "Approve drawing"))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PortalHome() {
  const nav = useNavigate();
  const user = JSON.parse(localStorage.getItem("aas_portal_user") || "null");
  const [tickets, setTickets] = useState([]);
  const [cov, setCov] = useState({ amc_contracts: [], warranties: [] });
  const [orders, setOrders] = useState([]);
  const [serviceOrders, setServiceOrders] = useState([]);
  const [closureOtps, setClosureOtps] = useState([]);
  const [fats, setFats] = useState([]);
  const [fatItem, setFatItem] = useState(null);
  const [drawings, setDrawings] = useState([]);
  const [drawingItem, setDrawingItem] = useState(null);
  const [previewDrawing, setPreviewDrawing] = useState(null);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [reply, setReply] = useState("");
  const [replyFiles, setReplyFiles] = useState([]);
  const [f, setF] = useState({ subject: "", description: "", category: "SERVICE_CALL", priority: "NORMAL", site_location: "", order_id: "" });
  const load = useCallback(async () => {
    try {
      const [t, c, o] = await Promise.all([portal.get("/portal/tickets"), portal.get("/portal/coverage"), portal.get("/portal/orders")]);
      setTickets(t.data); setCov(c.data); setOrders(o.data);
      portal.get("/portal/fat-signoffs").then((r) => setFats(r.data)).catch(() => setFats([]));
      portal.get("/portal/drawings").then((r) => setDrawings(r.data)).catch(() => setDrawings([]));
      portal.get("/portal/service-orders").then((r) => setServiceOrders(r.data?.items || [])).catch(() => setServiceOrders([]));
      portal.get("/portal/service-orders/otp").then((r) => setClosureOtps(r.data?.items || [])).catch(() => setClosureOtps([]));
    } catch (e) { if (e?.response?.status === 401) { localStorage.removeItem(TOKEN_KEY); nav("/portal/login"); } }
  }, [nav]);
  const openTicket = async (t) => {
    try { const r = await portal.get(`/portal/tickets/${t.id}`); setDetail(r.data); setReply(""); setReplyFiles([]); } catch (e) { toast.error(errText(e)); }
  };
  const uploadFile = async (file) => {
    const fd = new FormData(); fd.append("file", file);
    try {
      const r = await portal.post(`/portal/tickets/${detail.id}/attachments`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      setReplyFiles((p) => [...p, r.data]);
    } catch (e) { toast.error(errText(e)); }
  };
  const onFiles = (e) => { for (const f of (e.target.files || [])) uploadFile(f); e.target.value = ""; };
  const sendReply = async () => {
    if (!reply.trim() || !detail) return;
    try { await portal.post(`/portal/tickets/${detail.id}/reply`, { message: reply, attachment_ids: replyFiles.map((a) => a.id) }); toast.success("Reply sent to the service team"); setReply(""); setReplyFiles([]); const r = await portal.get(`/portal/tickets/${detail.id}`); setDetail(r.data); load(); }
    catch (e) { toast.error(errText(e)); }
  };
  useEffect(() => { if (!localStorage.getItem(TOKEN_KEY)) { nav("/portal/login"); return; } load(); }, [nav, load]);
  const logout = async () => { try { await portal.post("/portal/auth/logout"); } catch {} localStorage.removeItem(TOKEN_KEY); localStorage.removeItem("aas_portal_user"); nav("/portal/login"); };
  const raise = async (e) => {
    e.preventDefault();
    try { const r = await portal.post("/portal/tickets", { ...f, order_id: f.order_id ? Number(f.order_id) : null }); toast.success(`Ticket ${r.data.ticket_no} raised`); setOpen(false); setF({ subject: "", description: "", category: "SERVICE_CALL", priority: "NORMAL", site_location: "", order_id: "" }); load(); }
    catch (e2) { toast.error(errText(e2)); }
  };
  if (!user) return null;
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-[hsl(188_78%_28%)] text-white">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5"><img src="/ability-logo.png" alt="Ability" className="h-9 w-9 object-contain bg-white/10 rounded-md p-0.5" /><div><div className="font-semibold text-sm">Customer Portal</div><div className="text-[11px] text-white/70">{user.full_name}</div></div></div>
          <Button variant="ghost" size="sm" className="text-white hover:bg-white/10" onClick={logout} data-testid="portal-logout"><LogOut className="h-4 w-4 mr-1.5" />Sign out</Button>
        </div>
      </header>
      <div className="max-w-5xl mx-auto px-4 py-6 space-y-6" data-testid="portal-home">
        <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Your account</h1><Button onClick={() => setOpen(true)} data-testid="portal-new-ticket"><Plus className="h-4 w-4 mr-1.5" />Raise a ticket</Button></div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold flex items-center gap-1.5"><Ticket className="h-3.5 w-3.5" />Open tickets</div><div className="text-2xl font-semibold tabular mt-1">{tickets.filter((t) => !["CLOSED", "CANCELLED", "RESOLVED"].includes(t.status)).length}</div></div>
          <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold flex items-center gap-1.5"><ShieldPlus className="h-3.5 w-3.5" />Active AMCs</div><div className="text-2xl font-semibold tabular mt-1">{cov.amc_contracts.filter((a) => a.status === "ACTIVE").length}</div></div>
          <div className="bg-card border rounded-lg p-4"><div className="text-[11px] uppercase text-muted-foreground font-semibold flex items-center gap-1.5"><Package className="h-3.5 w-3.5" />Orders</div><div className="text-2xl font-semibold tabular mt-1">{orders.length}</div></div>
        </div>
        {closureOtps.length > 0 && (
          <section data-testid="portal-otp-section" className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-2">
            <h2 className="text-sm font-semibold text-emerald-900 flex items-center gap-1.5">
              <KeyRound className="h-4 w-4" />Service Closure Verification OTP(s)
            </h2>
            <p className="text-xs text-emerald-800">Share this 6-digit code with the field engineer only after inspecting and approving the completed service work.</p>
            <div className="grid sm:grid-cols-2 gap-2">
              {closureOtps.map((o) => (
                <div key={o.id} className="bg-white border border-emerald-200 rounded-md px-3 py-2 flex items-center justify-between" data-testid={`portal-otp-${o.so_no}`}>
                  <div>
                    <div className="font-mono text-xs font-semibold">{o.so_no}</div>
                    <div className="text-[11px] text-muted-foreground">Expires {fmtDate(o.expires_at)}</div>
                  </div>
                  <div className="font-mono text-xl font-bold tracking-widest text-emerald-800 tabular-nums" data-testid={`portal-otp-code-${o.so_no}`}>{o.otp}</div>
                </div>
              ))}
            </div>
          </section>
        )}
        {serviceOrders.length > 0 && (
          <section data-testid="portal-so-section"><h2 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><Wrench className="h-4 w-4" />Service Visits &amp; Orders</h2>
            <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>SO #</TableHead><TableHead>Service Type</TableHead><TableHead>Equipment</TableHead><TableHead>Engineer</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead></TableRow></TableHeader>
              <TableBody>{serviceOrders.map((so) => (<TableRow key={so.id} data-testid={`pso-${so.id}`}>
                <TableCell className="font-mono text-xs font-semibold">{so.so_no}</TableCell>
                <TableCell className="text-xs">{String(so.service_type || "").replace(/_/g, " ")}</TableCell>
                <TableCell className="text-xs">{so.equipment_name || "—"} {so.equipment_serial_no ? `(${so.equipment_serial_no})` : ""}</TableCell>
                <TableCell className="text-xs">{so.assigned_engineer_name || "Assigned soon"}</TableCell>
                <TableCell><StatusBadge status={so.status} /></TableCell>
                <TableCell className="text-xs text-muted-foreground tabular-nums">{fmtDate(so.planned_visit_date || so.request_date)}</TableCell>
              </TableRow>))}</TableBody></Table></div>
          </section>
        )}
        {drawings.length > 0 && (
          <section data-testid="portal-drawings-section"><h2 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><PencilRuler className="h-4 w-4" />Engineering drawings for your approval</h2>
            <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Drawing #</TableHead><TableHead>Type</TableHead><TableHead>Order</TableHead><TableHead>Status</TableHead><TableHead>Sent on</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>{drawings.map((d) => (<TableRow key={d.id} data-testid={`pdrw-${d.id}`}>
                <TableCell><div className="font-mono text-xs">{d.drawing_no}</div><div className="text-xs text-muted-foreground">{d.title}</div></TableCell>
                <TableCell className="text-xs">{d.type_label}</TableCell>
                <TableCell><div className="font-mono text-xs">{d.order_no || "—"}</div><div className="text-xs text-muted-foreground">{(d.project_name || "").trim()}</div></TableCell>
                <TableCell><StatusBadge status={d.status} /></TableCell>
                <TableCell className="text-xs text-muted-foreground">{fmtDate(d.sent_to_customer_at)}</TableCell>
                <TableCell className="text-right"><div className="flex justify-end gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => setPreviewDrawing(d)} data-testid={`pdrw-view-${d.id}`}><Eye className="h-3.5 w-3.5 mr-1" />View</Button>
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => downloadPortalDrawing(d)} data-testid={`pdrw-download-${d.id}`}><Download className="h-3.5 w-3.5 mr-1" />Download</Button>
                  {d.awaiting_decision && <Button size="sm" className="h-7 px-2" onClick={() => setDrawingItem(d)} data-testid={`pdrw-review-${d.id}`}><ClipboardCheck className="h-3.5 w-3.5 mr-1" />Review</Button>}
                </div></TableCell>
              </TableRow>))}</TableBody></Table></div>
          </section>
        )}
        {fats.length > 0 && (
          <section data-testid="portal-fat-section"><h2 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><ClipboardCheck className="h-4 w-4" />FAT sign-off</h2>
            <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Sheet #</TableHead><TableHead>Order</TableHead><TableHead>FAT drawing</TableHead><TableHead>Status</TableHead><TableHead>Signed by</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>{fats.map((s) => (<TableRow key={s.id} data-testid={`pfat-${s.id}`}>
                <TableCell className="font-mono text-xs">{s.signoff_no}</TableCell>
                <TableCell><div className="font-mono text-xs">{s.order_no}</div><div className="text-xs text-muted-foreground">{(s.project_name || "").trim()}</div></TableCell>
                <TableCell><div className="font-mono text-xs">{s.drawing_no}</div><div className="text-xs text-muted-foreground">{s.drawing_title}</div></TableCell>
                <TableCell><StatusBadge status={s.status} /></TableCell>
                <TableCell className="text-xs">{s.status === "SIGNED" ? `${s.signed_by_name} · ${fmtDate(s.signed_on)}` : "—"}</TableCell>
                <TableCell className="text-right"><div className="flex justify-end gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => openPortalFatSheet(s.id)} data-testid={`pfat-sheet-${s.id}`}><FileText className="h-3.5 w-3.5 mr-1" />View sheet</Button>
                  {s.status === "PENDING" && <Button size="sm" className="h-7 px-2" onClick={() => setFatItem(s)} data-testid={`pfat-approve-${s.id}`}><ClipboardCheck className="h-3.5 w-3.5 mr-1" />Approve</Button>}
                </div></TableCell>
              </TableRow>))}</TableBody></Table></div>
          </section>
        )}
        <section><h2 className="text-sm font-semibold mb-2">Tickets</h2>{tickets.length === 0 ? <EmptyState icon={Ticket} title="No tickets yet" text="Raise a service ticket when you need support." /> : (
          <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Ticket #</TableHead><TableHead>Subject</TableHead><TableHead>Category</TableHead><TableHead>Priority</TableHead><TableHead>Status</TableHead><TableHead>Raised</TableHead></TableRow></TableHeader>
            <TableBody>{tickets.map((t) => (<TableRow key={t.id} className="cursor-pointer" onClick={() => openTicket(t)} data-testid={`ptkt-${t.id}`}><TableCell className="font-mono text-xs">{t.ticket_no}</TableCell><TableCell>{t.subject}</TableCell><TableCell className="text-xs">{t.category}</TableCell><TableCell>{t.priority}</TableCell><TableCell><StatusBadge status={t.status} /></TableCell><TableCell className="text-xs text-muted-foreground">{fmtDate(t.raised_date)}</TableCell></TableRow>))}</TableBody></Table></div>
        )}</section>
        <section><h2 className="text-sm font-semibold mb-2">Coverage</h2>
          <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Reference</TableHead><TableHead>Title</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{cov.amc_contracts.map((a) => (<TableRow key={`a${a.id}`} data-testid={`pamc-${a.id}`}><TableCell className="text-xs font-semibold">AMC</TableCell><TableCell className="font-mono text-xs">{a.contract_no}</TableCell><TableCell>{a.title}</TableCell><TableCell>{fmtDate(a.start_date)}</TableCell><TableCell>{fmtDate(a.end_date)}</TableCell><TableCell><StatusBadge status={a.status} /></TableCell></TableRow>))}
              {cov.warranties.map((w) => (<TableRow key={`w${w.id}`} data-testid={`pwarr-${w.id}`}><TableCell className="text-xs font-semibold">WARRANTY</TableCell><TableCell className="font-mono text-xs">{w.cert_no}</TableCell><TableCell>{w.coverage}</TableCell><TableCell>{fmtDate(w.starts_on)}</TableCell><TableCell>{fmtDate(w.ends_on)}</TableCell><TableCell><StatusBadge status={w.status} /></TableCell></TableRow>))}
              {cov.amc_contracts.length === 0 && cov.warranties.length === 0 && (<TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-6">No active coverage on file.</TableCell></TableRow>)}
            </TableBody></Table></div></section>
        <section><h2 className="text-sm font-semibold mb-2">Orders</h2>
          <div className="bg-card border rounded-lg overflow-hidden"><Table><TableHeader><TableRow><TableHead>Order #</TableHead><TableHead>Project</TableHead><TableHead>Location</TableHead><TableHead>Order date</TableHead><TableHead>Delivery</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{orders.length === 0 ? (<TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-6">No orders yet.</TableCell></TableRow>) : orders.map((o) => (<TableRow key={o.id} data-testid={`porder-${o.id}`}><TableCell className="font-mono text-xs">{o.order_no}</TableCell><TableCell>{o.project_name}</TableCell><TableCell>{o.project_location}</TableCell><TableCell>{fmtDate(o.order_date)}</TableCell><TableCell>{fmtDate(o.delivery_date)}</TableCell><TableCell><StatusBadge status={o.status} /></TableCell></TableRow>))}</TableBody></Table></div></section>
      </div>
      <FatApproveDialog item={fatItem} onOpenChange={(v) => !v && setFatItem(null)} onDone={load} defaultName={user.full_name} />
      <DrawingDecisionDialog item={drawingItem} onOpenChange={(v) => !v && setDrawingItem(null)} onDone={load} defaultName={user.full_name} />
      <DrawingViewerDialog
        open={!!previewDrawing}
        onOpenChange={(v) => !v && setPreviewDrawing(null)}
        url={previewDrawing ? `/portal/drawings/${previewDrawing.id}/download` : null}
        client={portal}
        drawingNo={previewDrawing?.drawing_no}
        title={previewDrawing?.title}
        filename={previewDrawing?.filename || (previewDrawing?.drawing_no ? `${previewDrawing.drawing_no}.pdf` : "")}
        subtitle={previewDrawing ? `${previewDrawing.type_label || "Drawing"} · Order ${previewDrawing.order_no || "—"}` : ""}
        onDownload={previewDrawing ? () => downloadPortalDrawing(previewDrawing) : null}
        testId="portal-drawing-viewer-dialog"
      />
      <Dialog open={open} onOpenChange={setOpen}><DialogContent className="sm:max-w-md" data-testid="portal-ticket-dialog"><DialogHeader><DialogTitle>Raise a service ticket</DialogTitle></DialogHeader>
        <form onSubmit={raise} className="space-y-3">
          <Field label="Subject" required><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} data-testid="ps-subject" required /></Field>
          <Field label="Description"><Textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="ps-desc" /></Field>
          <Field label="Category"><Select value={f.category} onValueChange={(v) => setF({ ...f, category: v })}><SelectTrigger data-testid="ps-cat"><SelectValue /></SelectTrigger><SelectContent>{["SERVICE_CALL", "BREAKDOWN", "SPARES", "WARRANTY_CLAIM"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Priority"><Select value={f.priority} onValueChange={(v) => setF({ ...f, priority: v })}><SelectTrigger data-testid="ps-pri"><SelectValue /></SelectTrigger><SelectContent>{["LOW", "NORMAL", "HIGH", "CRITICAL"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Related order"><Select value={String(f.order_id || "")} onValueChange={(v) => setF({ ...f, order_id: v })}><SelectTrigger data-testid="ps-order"><SelectValue placeholder="Pick (optional)" /></SelectTrigger><SelectContent>{orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Site location"><Input value={f.site_location} onChange={(e) => setF({ ...f, site_location: e.target.value })} data-testid="ps-site" /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" data-testid="ps-save">Raise ticket</Button></DialogFooter>
        </form>
      </DialogContent></Dialog>
      <Dialog open={!!detail} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="portal-ticket-detail">
          {detail && (<>
            <DialogHeader><DialogTitle>{detail.ticket_no} · {detail.subject}</DialogTitle></DialogHeader>
            <div className="text-xs text-muted-foreground mb-2">{detail.category} · {detail.priority} · <StatusBadge status={detail.status} /></div>
            {detail.description && <div className="text-sm bg-slate-50 border rounded-md p-3 mb-3 whitespace-pre-wrap">{detail.description}</div>}
            <div className="text-xs font-semibold uppercase text-muted-foreground mb-1.5">Conversation</div>
            <div className="space-y-2 max-h-64 overflow-y-auto mb-3">
              {(detail.thread || []).length === 0 ? (<div className="text-xs text-muted-foreground">No messages yet.</div>) : detail.thread.map((m) => (
                <div key={m.id} className={`rounded-md p-2.5 text-sm border ${m.from_customer ? "bg-sky-50 border-sky-200 ml-8" : "bg-emerald-50 border-emerald-200 mr-8"}`} data-testid={`portal-msg-${m.id}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold">{m.from_customer ? "You" : m.actor_name || "Service team"}</span>
                    <span className="text-[10px] text-muted-foreground">{fmtDate(m.created_at)}</span>
                  </div>
                  <div className="whitespace-pre-wrap">{m.message}</div>
                  {(m.attachments || []).length > 0 && (<div className="flex flex-wrap gap-1 mt-2">{m.attachments.map((a) => (<a key={a.id} href={`${API}/portal/tickets/${detail.id}/attachments/${a.id}`} target="_blank" rel="noreferrer" className="text-[11px] inline-flex items-center gap-1 px-2 py-0.5 border rounded bg-white hover:bg-slate-50" data-testid={`portal-attach-${a.id}`} onClick={async (e) => { e.preventDefault(); try { const r = await portal.get(`/portal/tickets/${detail.id}/attachments/${a.id}`, { responseType: "blob" }); const u = window.URL.createObjectURL(r.data); const link = document.createElement("a"); link.href = u; link.download = a.name; link.click(); window.URL.revokeObjectURL(u); } catch (er) { toast.error(errText(er)); } }}><Paperclip className="h-3 w-3" />{a.name}</a>))}</div>)}
                </div>))}
            </div>
            {!["CLOSED", "CANCELLED"].includes(detail.status) && (<div>
              <Textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Type your reply to the service team…" data-testid="portal-reply-text" />
              {replyFiles.length > 0 && (<div className="flex flex-wrap gap-1 mt-1">{replyFiles.map((a) => (<span key={a.id} className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 bg-slate-100 rounded border" data-testid={`portal-pending-${a.id}`}><Paperclip className="h-3 w-3" />{a.name}<button type="button" onClick={() => setReplyFiles((p) => p.filter((x) => x.id !== a.id))}><X className="h-3 w-3 ml-1 opacity-60 hover:opacity-100" /></button></span>))}</div>)}
              <div className="flex justify-between items-center mt-1.5">
                <label className="text-xs text-muted-foreground inline-flex items-center gap-1 cursor-pointer" data-testid="portal-attach-label"><Paperclip className="h-3.5 w-3.5" />Attach photo / PDF<input type="file" className="hidden" onChange={onFiles} accept="image/*,application/pdf" data-testid="portal-attach-input" /></label>
                <Button onClick={sendReply} disabled={!reply.trim()} data-testid="portal-reply-send">Send reply</Button>
              </div>
            </div>)}
          </>)}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PortalApp() {
  return (
    <Routes>
      <Route path="login" element={<PortalLogin />} />
      <Route path="" element={<PortalHome />} />
      <Route path="*" element={<Navigate to="" replace />} />
    </Routes>
  );
}
