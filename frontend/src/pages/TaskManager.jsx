import React, { useCallback, useEffect, useState } from "react";
import {
  ClipboardList,
  Plus,
  Search,
  RefreshCw,
  CheckCircle2,
  Send,
  RotateCcw,
  Upload,
  Download,
  Clock,
  UserCheck,
  AlertTriangle,
  Check,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { api, errText, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtDateTime, fmtBytes, todayISO } from "@/lib/format";
import { PageHeader, StatusBadge, EmptyState, Field, Loading, KV } from "@/components/erp/common";
import { DeleteBinButton } from "@/components/erp/DeleteBinButton";
import { cn } from "@/lib/utils";

const STAGES = [
  { key: "CREATED", label: "1. Created" },
  { key: "ASSIGNED", label: "2. Assigned" },
  { key: "ACCEPTED", label: "3. Accepted" },
  { key: "IN_PROGRESS", label: "4. In Progress" },
  { key: "UNDER_REVIEW", label: "5. Review" },
  { key: "APPROVAL", label: "6. Approval" },
  { key: "COMPLETED", label: "7. Completed" },
];

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const CATEGORIES = ["Operations", "Sales", "Store & Inventory", "Procurement", "Manufacturing", "Quality", "Accounts", "Service & AMC", "HR & Admin", "IT & Compliance"];

function stageIndex(status) {
  switch (status) {
    case "CREATED": return 0;
    case "ASSIGNED": return 1;
    case "ACCEPTED": return 2;
    case "IN_PROGRESS":
    case "RETURNED_FOR_CORRECTION":
      return 3;
    case "UNDER_REVIEW": return 4;
    case "COMPLETED": return 6;
    default: return 0;
  }
}

export default function TaskManager() {
  const { user, can } = useAuth();
  const [scope, setScope] = useState("mine");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [summary, setSummary] = useState({});
  const [meta, setMeta] = useState({ users: [], departments: [], can_approve: false });
  const [orders, setOrders] = useState([]);

  // Create Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    title: "",
    description: "",
    category: "Operations",
    priority: "MEDIUM",
    assign_mode: "EMPLOYEE",
    assigned_to_user_id: "",
    assigned_department: "",
    reviewer_user_id: "",
    order_id: "none",
    due_date: "",
    checklist_text: "",
  });
  const [createBusy, setCreateBusy] = useState(false);

  // Selected Task Detail Dialog
  const [activeTask, setActiveTask] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Lifecycle Inputs
  const [assignForm, setAssignForm] = useState({ assigned_to_user_id: "", assigned_department: "", due_date: "", notes: "" });
  const [acceptDeadline, setAcceptDeadline] = useState("");
  const [acceptNotes, setAcceptNotes] = useState("");
  const [progressPct, setProgressPct] = useState("0");
  const [progressNote, setProgressNote] = useState("");
  const [checklist, setChecklist] = useState([]);
  const [reviewSummary, setReviewSummary] = useState("");
  const [evidenceUploading, setEvidenceUploading] = useState(false);
  const [approvalDate, setApprovalDate] = useState(todayISO());
  const [approvalRemarks, setApprovalRemarks] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [showAssignPanel, setShowAssignPanel] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [mRes, oRes] = await Promise.all([
        api.get("/tasks/meta"),
        api.get("/orders", { params: { page_size: 100 } }).catch(() => ({ data: { items: [] } })),
      ]);
      setMeta(mRes.data || { users: [], departments: [], can_approve: false });
      setOrders(oRes.data?.items || []);
    } catch {
      // ignore
    }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const r = await api.get("/tasks", {
        params: {
          scope,
          status: statusFilter !== "ALL" ? statusFilter : undefined,
          priority: priorityFilter !== "ALL" ? priorityFilter : undefined,
          q: q || undefined,
        },
      });
      setRows(r.data?.items || []);
      setSummary(r.data?.summary || {});
    } catch (e) {
      toast.error(errText(e));
      setRows([]);
    }
  }, [scope, statusFilter, priorityFilter, q]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const hydrateTaskDetail = (t) => {
    setActiveTask(t);
    setAssignForm({
      assigned_to_user_id: t.assigned_to_user_id ? String(t.assigned_to_user_id) : "",
      assigned_department: t.assigned_department || "",
      due_date: t.due_date || "",
      notes: "",
    });
    setAcceptDeadline(t.confirmed_deadline || t.due_date || todayISO());
    setAcceptNotes("");
    setProgressPct(String(t.progress_pct || 0));
    setProgressNote(t.progress_note || "");
    setChecklist(Array.isArray(t.checklist) ? t.checklist : []);
    setReviewSummary(t.completion_summary || "");
    setApprovalDate(todayISO());
    setApprovalRemarks("");
    setReturnReason("");
    setShowAssignPanel(false);
  };

  const openTask = async (taskId) => {
    try {
      const r = await api.get(`/tasks/${taskId}`);
      hydrateTaskDetail(r.data);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const createTask = async (e) => {
    e.preventDefault();
    if (!createForm.title.trim()) {
      toast.error("Task title is required");
      return;
    }
    setCreateBusy(true);
    try {
      const checklistItems = createForm.checklist_text
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const r = await api.post("/tasks", {
        title: createForm.title.trim(),
        description: createForm.description.trim(),
        category: createForm.category,
        priority: createForm.priority,
        assigned_to_user_id:
          createForm.assign_mode === "EMPLOYEE" && createForm.assigned_to_user_id
            ? Number(createForm.assigned_to_user_id)
            : null,
        assigned_department:
          createForm.assign_mode === "DEPARTMENT" && createForm.assigned_department
            ? createForm.assigned_department
            : undefined,
        reviewer_user_id: createForm.reviewer_user_id ? Number(createForm.reviewer_user_id) : undefined,
        order_id: createForm.order_id && createForm.order_id !== "none" ? Number(createForm.order_id) : undefined,
        due_date: createForm.due_date || undefined,
        checklist: checklistItems,
      });
      toast.success(`Task ${r.data.task_no} created`);
      setCreateOpen(false);
      setCreateForm({
        title: "",
        description: "",
        category: "Operations",
        priority: "MEDIUM",
        assign_mode: "EMPLOYEE",
        assigned_to_user_id: "",
        assigned_department: "",
        reviewer_user_id: "",
        order_id: "none",
        due_date: "",
        checklist_text: "",
      });
      loadTasks();
      hydrateTaskDetail(r.data);
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setCreateBusy(false);
    }
  };

  const runAction = async (endpoint, body, msg) => {
    if (!activeTask) return;
    setActionBusy(true);
    try {
      const r = await api.post(`/tasks/${activeTask.id}/${endpoint}`, body);
      toast.success(msg);
      hydrateTaskDetail(r.data);
      loadTasks();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleEvidenceUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || !activeTask) return;
    setEvidenceUploading(true);
    try {
      const fd = new FormData();
      for (const f of files) fd.append("files", f);
      const r = await api.post(`/tasks/${activeTask.id}/evidence`, fd);
      toast.success(`${files.length} evidence file(s) uploaded`);
      hydrateTaskDetail(r.data.task);
      loadTasks();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setEvidenceUploading(false);
    }
  };

  if (rows === null) return <Loading />;

  const curStageIdx = activeTask ? stageIndex(activeTask.status) : 0;

  return (
    <div data-testid="task-manager-page">
      <PageHeader
        eyebrow="Internal Operations & Accountability"
        title="Internal Task Manager"
        subtitle="7-stage task lifecycle: Creation -> Assignment -> Acceptance -> In Progress -> Review -> Approval -> Completed."
      >
        {can("tasks.create") && (
          <Button onClick={() => setCreateOpen(true)} data-testid="new-task-btn">
            <Plus className="h-4 w-4 mr-1.5" />New Task
          </Button>
        )}
        <Button variant="outline" onClick={loadTasks}>
          <RefreshCw className="h-4 w-4 mr-1.5" />Refresh
        </Button>
      </PageHeader>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mb-4">
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">My Pending</div><div className="text-xl font-bold mt-0.5 tabular text-primary">{summary.my_pending || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Assigned</div><div className="text-xl font-bold mt-0.5 tabular">{summary.assigned || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">In Progress</div><div className="text-xl font-bold mt-0.5 tabular text-sky-700">{(summary.accepted || 0) + (summary.in_progress || 0)}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Review Queue</div><div className="text-xl font-bold mt-0.5 tabular text-amber-700">{summary.under_review || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Returned</div><div className="text-xl font-bold mt-0.5 tabular text-orange-700">{summary.returned || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Overdue</div><div className="text-xl font-bold mt-0.5 tabular text-red-600">{summary.overdue || 0}</div></div>
        <div className="bg-card border rounded-lg p-3"><div className="text-[11px] uppercase text-muted-foreground">Completed</div><div className="text-xl font-bold mt-0.5 tabular text-emerald-700">{summary.completed || 0}</div></div>
      </div>

      {/* Scope Tabs + Search Filters */}
      <Tabs value={scope} onValueChange={setScope} className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <TabsList className="flex-wrap">
            <TabsTrigger value="mine" data-testid="tasks-tab-mine">My Tasks ({summary.my_pending || 0})</TabsTrigger>
            <TabsTrigger value="review_queue" data-testid="tasks-tab-review">Review &amp; Approve ({summary.review_queue || 0})</TabsTrigger>
            <TabsTrigger value="department" data-testid="tasks-tab-dept">Department</TabsTrigger>
            <TabsTrigger value="created" data-testid="tasks-tab-created">Created by Me</TabsTrigger>
            <TabsTrigger value="all" data-testid="tasks-tab-all">All Tasks ({summary.total || 0})</TabsTrigger>
          </TabsList>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9 h-9" placeholder="Search task#, title, assignee…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="tasks-search" />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-44 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="CREATED">CREATED</SelectItem>
                <SelectItem value="ASSIGNED">ASSIGNED</SelectItem>
                <SelectItem value="ACCEPTED">ACCEPTED</SelectItem>
                <SelectItem value="IN_PROGRESS">IN PROGRESS</SelectItem>
                <SelectItem value="UNDER_REVIEW">UNDER REVIEW</SelectItem>
                <SelectItem value="RETURNED_FOR_CORRECTION">RETURNED</SelectItem>
                <SelectItem value="COMPLETED">COMPLETED</SelectItem>
              </SelectContent>
            </Select>
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-36 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Priorities</SelectItem>
                {PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>

        <TabsContent value={scope} className="mt-0">
          {rows.length === 0 ? (
            <EmptyState icon={ClipboardList} title="No tasks in this view" text="Create a task or switch tabs to see other tasks." />
          ) : (
            <div className="bg-card border rounded-lg overflow-hidden" data-testid="tasks-table">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Task #</TableHead>
                    <TableHead>Title &amp; Category</TableHead>
                    <TableHead>Assigned To</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Deadline</TableHead>
                    <TableHead className="w-32">Progress</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((t) => (
                    <TableRow key={t.id} className="cursor-pointer" onClick={() => openTask(t.id)} data-testid={`task-row-${t.id}`}>
                      <TableCell className="font-mono text-xs font-semibold text-primary whitespace-nowrap">{t.task_no}</TableCell>
                      <TableCell>
                        <div className="font-medium text-sm">{t.title}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {t.category} · Created by {t.created_by_name}
                          {t.order_no ? ` · SO: ${t.order_no}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {t.assigned_to_name ? (
                          <div>
                            <div className="font-medium">{t.assigned_to_name}</div>
                            {t.assigned_department && <div className="text-[11px] text-muted-foreground">{t.assigned_department}</div>}
                          </div>
                        ) : t.assigned_department ? (
                          <Badge variant="outline">Dept: {t.assigned_department}</Badge>
                        ) : (
                          <span className="text-muted-foreground">Unassigned</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("text-[10px]", t.priority === "URGENT" ? "border-red-300 text-red-700" : t.priority === "HIGH" ? "border-amber-300 text-amber-700" : "")}>
                          {t.priority}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <div className={cn(t.is_overdue && "text-red-600 font-semibold")}>
                          {t.confirmed_deadline ? fmtDate(t.confirmed_deadline) : t.due_date ? fmtDate(t.due_date) : "—"}
                        </div>
                        {t.confirmed_deadline && <div className="text-[10px] text-emerald-700">Confirmed</div>}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                            <div className="h-full bg-primary transition-all" style={{ width: `${t.progress_pct || 0}%` }} />
                          </div>
                          <span className="text-[11px] tabular w-8 text-right">{t.progress_pct || 0}%</span>
                        </div>
                      </TableCell>
                      <TableCell><StatusBadge status={t.status} /></TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openTask(t.id)} data-testid={`task-open-${t.id}`}>Open</Button>
                          <DeleteBinButton entityType="internal_task" entityId={t.id} label={t.task_no} onDeleted={loadTasks} />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Create Task Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-xl max-h-[92vh] overflow-y-auto" data-testid="create-task-dialog">
          <DialogHeader>
            <DialogTitle>Create Internal Task</DialogTitle>
            <DialogDescription>Assign directly to an employee or a whole department, optionally linked to a Sales Order.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createTask} className="space-y-3">
            <Field label="Task Title" required>
              <Input value={createForm.title} onChange={(e) => setCreateForm((p) => ({ ...p, title: e.target.value }))} placeholder="e.g. Complete vendor calibration audit" required data-testid="task-title-input" />
            </Field>
            <Field label="Description & Instructions">
              <Textarea rows={3} value={createForm.description} onChange={(e) => setCreateForm((p) => ({ ...p, description: e.target.value }))} data-testid="task-desc-input" />
            </Field>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Field label="Category">
                <Select value={createForm.category} onValueChange={(v) => setCreateForm((p) => ({ ...p, category: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Priority">
                <Select value={createForm.priority} onValueChange={(v) => setCreateForm((p) => ({ ...p, priority: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Target Due Date">
                <Input type="date" value={createForm.due_date} onChange={(e) => setCreateForm((p) => ({ ...p, due_date: e.target.value }))} data-testid="task-due-input" />
              </Field>
            </div>

            <div className="border rounded-md p-3 bg-muted/20 space-y-3">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-semibold uppercase text-muted-foreground">Assign To:</span>
                {["EMPLOYEE", "DEPARTMENT", "UNASSIGNED"].map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant={createForm.assign_mode === m ? "default" : "outline"}
                    className="h-7 text-xs"
                    onClick={() => setCreateForm((p) => ({ ...p, assign_mode: m }))}
                  >
                    {m === "EMPLOYEE" ? "Employee" : m === "DEPARTMENT" ? "Department" : "Assign Later"}
                  </Button>
                ))}
              </div>
              {createForm.assign_mode === "EMPLOYEE" && (
                <Field label="Select Employee">
                  <Select value={createForm.assigned_to_user_id} onValueChange={(v) => setCreateForm((p) => ({ ...p, assigned_to_user_id: v }))}>
                    <SelectTrigger data-testid="task-assign-user-select"><SelectValue placeholder="Choose employee" /></SelectTrigger>
                    <SelectContent>
                      {meta.users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              {createForm.assign_mode === "DEPARTMENT" && (
                <Field label="Select Department">
                  <Select value={createForm.assigned_department} onValueChange={(v) => setCreateForm((p) => ({ ...p, assigned_department: v }))}>
                    <SelectTrigger data-testid="task-assign-dept-select"><SelectValue placeholder="Choose department" /></SelectTrigger>
                    <SelectContent>
                      {meta.departments.map((d) => <SelectItem key={d.code} value={d.code}>{d.name} ({d.code})</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Reviewer / Approving Manager">
                <Select value={createForm.reviewer_user_id} onValueChange={(v) => setCreateForm((p) => ({ ...p, reviewer_user_id: v }))}>
                  <SelectTrigger><SelectValue placeholder={`Defaults to ${user?.full_name || "Creator"}`} /></SelectTrigger>
                  <SelectContent>
                    {meta.users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Linked Sales Order (Optional)">
                <Select value={createForm.order_id} onValueChange={(v) => setCreateForm((p) => ({ ...p, order_id: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No linked order</SelectItem>
                    {orders.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.order_no} · {o.project_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="Checklist Items (one per line, optional)">
              <Textarea rows={2} value={createForm.checklist_text} onChange={(e) => setCreateForm((p) => ({ ...p, checklist_text: e.target.value }))} placeholder="Inspect calibration certificates&#10;Upload signed sign-off sheet" />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createBusy} data-testid="task-create-submit-btn">{createBusy ? "Creating…" : "Create Task"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Task Lifecycle Workbench Dialog */}
      <Dialog open={Boolean(activeTask)} onOpenChange={(v) => !v && setActiveTask(null)}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="task-detail-dialog">
          {activeTask && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-primary">{activeTask.task_no}</span>
                  <StatusBadge status={activeTask.status} />
                  <Badge variant="outline">{activeTask.priority}</Badge>
                </div>
                <DialogTitle className="text-lg">{activeTask.title}</DialogTitle>
                <DialogDescription>
                  Created by {activeTask.created_by_name} · Reviewer: {activeTask.reviewer_name}
                  {activeTask.order_no ? ` · SO: ${activeTask.order_no}` : ""}
                </DialogDescription>
              </DialogHeader>

              {/* 7-Stage Stepper */}
              <div className="grid grid-cols-7 gap-1 border rounded-lg p-2.5 bg-muted/20 text-[11px]" data-testid="task-7stage-stepper">
                {STAGES.map((st, idx) => {
                  const isDone = activeTask.status === "COMPLETED" || idx < curStageIdx;
                  const isCurrent = activeTask.status !== "COMPLETED" && idx === curStageIdx;
                  return (
                    <div
                      key={st.key}
                      className={cn(
                        "rounded px-2 py-1.5 text-center font-medium border",
                        isDone
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200"
                          : isCurrent
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-muted-foreground"
                      )}
                    >
                      {st.label}
                    </div>
                  );
                })}
              </div>

              {activeTask.status === "RETURNED_FOR_CORRECTION" && activeTask.return_reason && (
                <div className="rounded-md border border-orange-300 bg-orange-50 px-3 py-2 text-xs text-orange-900 flex items-center gap-2" data-testid="task-returned-banner">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span><b>Returned for Correction:</b> {activeTask.return_reason}</span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border rounded-md p-3 bg-muted/20">
                <KV label="Assigned To" value={activeTask.assigned_to_name || (activeTask.assigned_department ? `Dept: ${activeTask.assigned_department}` : "Unassigned")} />
                <KV label="Target / Confirmed Due" value={`${activeTask.due_date ? fmtDate(activeTask.due_date) : "—"} / ${activeTask.confirmed_deadline ? fmtDate(activeTask.confirmed_deadline) : "Pending"}`} />
                <KV label="Work Progress" value={`${activeTask.progress_pct || 0}%`} />
                <KV label="Completion Date" value={activeTask.completion_date ? fmtDate(activeTask.completion_date) : "—"} />
              </div>

              {activeTask.description && (
                <div className="text-sm border rounded-md p-3 bg-card whitespace-pre-wrap">{activeTask.description}</div>
              )}

              {/* Assignment / Reassignment Toggle */}
              {activeTask.permissions?.can_assign && activeTask.status !== "COMPLETED" && (
                <div className="border rounded-md p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase text-muted-foreground">Stage 2 — Assignment &amp; Ownership</span>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowAssignPanel((v) => !v)}>
                      {showAssignPanel ? "Hide" : "Assign / Reassign"}
                    </Button>
                  </div>
                  {showAssignPanel && (
                    <div className="grid sm:grid-cols-3 gap-2 pt-2 items-end">
                      <Field label="Employee">
                        <Select value={assignForm.assigned_to_user_id || "none"} onValueChange={(v) => setAssignForm((p) => ({ ...p, assigned_to_user_id: v === "none" ? "" : v }))}>
                          <SelectTrigger><SelectValue placeholder="Pick employee" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Department-level only</SelectItem>
                            {meta.users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.full_name} ({u.department})</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Department">
                        <Select value={assignForm.assigned_department || "none"} onValueChange={(v) => setAssignForm((p) => ({ ...p, assigned_department: v === "none" ? "" : v }))}>
                          <SelectTrigger><SelectValue placeholder="Pick dept" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Auto from employee</SelectItem>
                            {meta.departments.map((d) => <SelectItem key={d.code} value={d.code}>{d.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Button
                        size="sm"
                        disabled={actionBusy}
                        onClick={() =>
                          runAction(
                            "assign",
                            {
                              assigned_to_user_id: assignForm.assigned_to_user_id ? Number(assignForm.assigned_to_user_id) : null,
                              assigned_department: assignForm.assigned_department || null,
                            },
                            "Task assigned"
                          )
                        }
                      >
                        Save Assignment
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Stage 3: Acceptance & Confirmed Deadline */}
              {activeTask.permissions?.can_accept && (
                <div className="border rounded-md p-3 bg-sky-50/40 dark:bg-sky-950/20 space-y-2" data-testid="task-accept-panel">
                  <div className="text-xs font-semibold uppercase text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                    <UserCheck className="h-4 w-4" />Stage 3 — Accept Task &amp; Confirm Deadline
                  </div>
                  <div className="grid sm:grid-cols-3 gap-2 items-end">
                    <Field label="Confirmed Completion Deadline" required>
                      <Input type="date" value={acceptDeadline} onChange={(e) => setAcceptDeadline(e.target.value)} data-testid="task-confirm-deadline-input" />
                    </Field>
                    <Field label="Acceptance Notes">
                      <Input value={acceptNotes} onChange={(e) => setAcceptNotes(e.target.value)} placeholder="Optional remarks" />
                    </Field>
                    <Button disabled={actionBusy} onClick={() => runAction("accept", { confirmed_deadline: acceptDeadline, notes: acceptNotes }, "Task accepted & deadline confirmed")} data-testid="task-accept-btn">
                      <Check className="h-4 w-4 mr-1.5" />Accept &amp; Confirm Deadline
                    </Button>
                  </div>
                </div>
              )}

              {/* Stage 4 & 5: Work Progress, Checklist, Evidence & Submit Review */}
              {activeTask.permissions?.can_update_progress && (
                <div className="border rounded-md p-3 space-y-3" data-testid="task-progress-panel">
                  <div className="text-xs font-semibold uppercase text-muted-foreground">Stage 4 &amp; 5 — Work Progress, Checklist &amp; Submit for Review</div>
                  {checklist.length > 0 && (
                    <div className="space-y-1.5">
                      {checklist.map((c, idx) => (
                        <label key={c.id || idx} className="flex items-center gap-2 text-xs cursor-pointer">
                          <Checkbox
                            checked={Boolean(c.done)}
                            onCheckedChange={(v) => setChecklist((p) => p.map((x, j) => (j === idx ? { ...x, done: Boolean(v) } : x)))}
                          />
                          <span className={c.done ? "line-through text-muted-foreground" : ""}>{c.text}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="grid sm:grid-cols-3 gap-2 items-end">
                    <Field label="Progress % (0-100)">
                      <Input type="number" min="0" max="100" value={progressPct} onChange={(e) => setProgressPct(e.target.value)} data-testid="task-progress-pct-input" />
                    </Field>
                    <Field label="Progress Update Note">
                      <Input value={progressNote} onChange={(e) => setProgressNote(e.target.value)} placeholder="What was completed so far?" data-testid="task-progress-note-input" />
                    </Field>
                    <Button
                      variant="outline"
                      disabled={actionBusy}
                      onClick={() =>
                        runAction(
                          "progress",
                          { progress_pct: Number(progressPct || 0), progress_note: progressNote, checklist },
                          "Work progress updated"
                        )
                      }
                      data-testid="task-save-progress-btn"
                    >
                      <Clock className="h-3.5 w-3.5 mr-1.5" />Update Progress
                    </Button>
                  </div>

                  {activeTask.permissions?.can_submit_review && (
                    <div className="pt-2 border-t flex flex-col sm:flex-row gap-2 items-end">
                      <Field label="Completion Summary (required to submit for review)" className="flex-1 w-full">
                        <Input value={reviewSummary} onChange={(e) => setReviewSummary(e.target.value)} placeholder="Summarize completed deliverables & attach evidence below" data-testid="task-review-summary-input" />
                      </Field>
                      <Button
                        disabled={actionBusy}
                        onClick={() => runAction("submit-review", { completion_summary: reviewSummary }, "Task submitted for manager review")}
                        data-testid="task-submit-review-btn"
                      >
                        <Send className="h-3.5 w-3.5 mr-1.5" />Submit for Review
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Evidence Upload & Downloads */}
              <div className="border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase text-muted-foreground">Completion Evidence ({activeTask.evidence_files?.length || 0})</div>
                  {activeTask.permissions?.can_upload_evidence && (
                    <label className="inline-flex items-center gap-1.5 rounded-md border bg-card px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-muted/40">
                      <Upload className="h-3.5 w-3.5" />
                      {evidenceUploading ? "Uploading…" : "Upload Evidence"}
                      <input type="file" multiple disabled={evidenceUploading} onChange={handleEvidenceUpload} className="hidden" data-testid="task-evidence-upload" />
                    </label>
                  )}
                </div>
                {activeTask.evidence_files?.length > 0 ? (
                  <div className="space-y-1">
                    {activeTask.evidence_files.map((f) => (
                      <div key={f.id} className="flex items-center justify-between text-xs border rounded px-2.5 py-1.5 bg-muted/20">
                        <div>
                          <span className="font-medium">{f.filename}</span>
                          <span className="text-muted-foreground ml-2">{fmtBytes(f.file_size)} · {f.uploaded_by_name}</span>
                        </div>
                        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => downloadFile(`/tasks/${activeTask.id}/evidence/${f.id}/download`, {}, f.filename)}>
                          <Download className="h-3.5 w-3.5 mr-1" />Download
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">No evidence files uploaded yet.</div>
                )}
              </div>

              {/* Stage 6 & 7: Manager Review -> Approve or Return for Correction */}
              {activeTask.permissions?.can_approve && (
                <div className="border rounded-md p-3 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3" data-testid="task-approval-panel">
                  <div className="text-xs font-semibold uppercase text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />Stage 6 &amp; 7 — Manager Review Decision
                  </div>
                  <div className="grid sm:grid-cols-3 gap-2 items-end">
                    <Field label="Completion Date">
                      <Input type="date" value={approvalDate} onChange={(e) => setApprovalDate(e.target.value)} />
                    </Field>
                    <Field label="Approval Remarks">
                      <Input value={approvalRemarks} onChange={(e) => setApprovalRemarks(e.target.value)} placeholder="Verified & accepted" />
                    </Field>
                    <Button
                      className="bg-emerald-600 hover:bg-emerald-700"
                      disabled={actionBusy}
                      onClick={() => runAction("approve", { completion_date: approvalDate, remarks: approvalRemarks }, "Task approved and completed")}
                      data-testid="task-approve-btn"
                    >
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />Approve &amp; Complete
                    </Button>
                  </div>
                  <div className="pt-2 border-t flex flex-col sm:flex-row gap-2 items-end">
                    <Field label="Return for Correction Reason (required if returning)" className="flex-1 w-full">
                      <Input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="Explain what needs rework" data-testid="task-return-reason-input" />
                    </Field>
                    <Button
                      variant="destructive"
                      disabled={actionBusy}
                      onClick={() => runAction("return-for-correction", { reason: returnReason }, "Task returned for correction")}
                      data-testid="task-return-btn"
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1.5" />Return for Correction
                    </Button>
                  </div>
                </div>
              )}

              {/* Activity Timeline */}
              <div>
                <div className="text-xs font-semibold uppercase text-muted-foreground mb-1.5">Activity Audit Log</div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {(activeTask.activity_log || []).map((a) => (
                    <div key={a.id} className="border rounded px-3 py-1.5 text-xs flex items-start justify-between gap-2 bg-muted/15">
                      <div>
                        <span className="font-semibold text-primary">{a.action.replace(/_/g, " ")}</span>
                        <span className="ml-2 text-muted-foreground">({a.stage})</span>
                        {a.notes && <div className="mt-0.5">{a.notes}</div>}
                        <div className="text-[11px] text-muted-foreground">By: {a.actor_name}</div>
                      </div>
                      <span className="text-[11px] text-muted-foreground whitespace-nowrap">{fmtDateTime(a.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
