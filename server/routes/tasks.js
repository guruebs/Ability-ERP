"use strict";

const express = require("express");
const multer = require("multer");
const path = require("path");
const {
  db,
  nextId,
  nextSeq,
  getDefaultFyCode,
  addAudit,
  saveNow,
  scheduleSave,
  saveUploadBuffer,
  readStoredFile,
} = require("../store");
const { authRequired, requirePerm } = require("../security");

const router = express.Router();
router.use(authRequired);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const VALID_PRIORITIES = new Set(["LOW", "MEDIUM", "HIGH", "URGENT"]);

function userById(id) {
  return (db.users || []).find((u) => Number(u.id) === Number(id)) || null;
}

function deptById(id) {
  return (db.departments || []).find((d) => Number(d.id) === Number(id)) || { code: "GEN", name: "General" };
}

function isTaskManagerOrAdmin(ctx) {
  if (ctx.isAdmin()) return true;
  if (ctx.hasPerm("tasks", "approve") || ctx.hasPerm("tasks", "reject")) return true;
  const roleName = String(ctx.role?.name || "");
  return (
    String(ctx.role?.level || "").toUpperCase() === "HEAD" ||
    /head|manager|director/i.test(roleName)
  );
}

function isTaskAssignee(task, ctx) {
  if (task.assigned_to_user_id && Number(task.assigned_to_user_id) === Number(ctx.user.id)) return true;
  if (task.assigned_department && String(task.assigned_department).toUpperCase() === String(ctx.dept?.code || "").toUpperCase()) {
    return true;
  }
  return false;
}

function pushTaskNotification({ severity = "INFO", event, title, body, target_user_id = null, target_department = null }) {
  db.notifications = db.notifications || [];
  db.notifications.unshift({
    id: nextId(),
    created_at: new Date().toISOString(),
    severity,
    module: "tasks",
    event,
    title,
    body,
    link_path: "/tasks",
    target_user_id: target_user_id ? Number(target_user_id) : null,
    target_department: target_department || null,
    is_read: false,
    read_at: null,
  });
}

function recordActivity(task, stage, action, user, notes = null, metadata = null) {
  task.activity_log = Array.isArray(task.activity_log) ? task.activity_log : [];
  task.activity_log.unshift({
    id: nextId(),
    task_id: task.id,
    task_no: task.task_no,
    stage,
    action,
    actor_user_id: user?.id || null,
    actor_name: user?.full_name || user?.username || "System",
    notes: notes || null,
    metadata: metadata || {},
    created_at: new Date().toISOString(),
  });
}

function normalizeChecklist(raw, existing = []) {
  if (!Array.isArray(raw)) return Array.isArray(existing) ? existing : [];
  return raw
    .map((c, idx) => {
      if (typeof c === "string") {
        const text = c.trim();
        return text ? { id: nextId() + idx, text, done: false } : null;
      }
      const text = String(c?.text || c?.title || "").trim();
      if (!text) return null;
      return {
        id: c.id || nextId() + idx,
        text,
        done: Boolean(c.done),
      };
    })
    .filter(Boolean);
}

function serializeTask(t, ctx = null) {
  const creator = userById(t.created_by_user_id);
  const assignee = t.assigned_to_user_id ? userById(t.assigned_to_user_id) : null;
  const reviewer = t.reviewer_user_id ? userById(t.reviewer_user_id) : null;
  const approver = t.approved_by ? userById(t.approved_by) : null;
  const ord = t.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(t.order_id)) : null;
  const wo = t.work_order_id ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(t.work_order_id)) : null;

  const today = new Date().toISOString().slice(0, 10);
  const effectiveDue = t.confirmed_deadline || t.due_date || null;
  const isOverdue = Boolean(effectiveDue && effectiveDue < today && t.status !== "COMPLETED");

  const canManage = ctx ? isTaskManagerOrAdmin(ctx) : false;
  const isAssignee = ctx ? isTaskAssignee(t, ctx) : false;
  const isCreator = ctx ? Number(t.created_by_user_id) === Number(ctx.user.id) : false;
  const isReviewer = ctx ? Number(t.reviewer_user_id) === Number(ctx.user.id) : false;

  const canAssign = Boolean(ctx && t.status !== "COMPLETED" && (isCreator || canManage));
  const canAccept = Boolean(
    ctx &&
      ["CREATED", "ASSIGNED", "RETURNED_FOR_CORRECTION"].includes(t.status) &&
      (isAssignee || ctx.isAdmin())
  );
  const canUpdateProgress = Boolean(
    ctx &&
      ["ACCEPTED", "IN_PROGRESS", "RETURNED_FOR_CORRECTION"].includes(t.status) &&
      (isAssignee || isCreator || canManage)
  );
  const canSubmitReview = Boolean(
    ctx &&
      ["ACCEPTED", "IN_PROGRESS", "RETURNED_FOR_CORRECTION"].includes(t.status) &&
      (isAssignee || isCreator || ctx.isAdmin())
  );
  const canApproveOrReturn = Boolean(
    ctx &&
      t.status === "UNDER_REVIEW" &&
      (canManage || isReviewer) &&
      (ctx.isAdmin() || Number(t.assigned_to_user_id) !== Number(ctx.user.id) || canManage)
  );

  return {
    ...t,
    created_by_name: creator?.full_name || t.created_by_name || "Unknown",
    assigned_to_name: assignee?.full_name || t.assigned_to_name || null,
    assigned_to_dept: assignee ? deptById(assignee.department_id).code : t.assigned_department || null,
    reviewer_name: reviewer?.full_name || t.reviewer_name || null,
    approved_by_name: approver?.full_name || t.approved_by_name || null,
    order_no: ord?.order_no || t.order_no || null,
    work_order_no: wo?.work_order_no || t.work_order_no || null,
    is_overdue: isOverdue,
    checklist: Array.isArray(t.checklist) ? t.checklist : [],
    evidence_files: Array.isArray(t.evidence_files) ? t.evidence_files : [],
    activity_log: Array.isArray(t.activity_log) ? t.activity_log : [],
    permissions: ctx
      ? {
          can_assign: canAssign,
          can_accept: canAccept,
          can_update_progress: canUpdateProgress,
          can_submit_review: canSubmitReview,
          can_approve: canApproveOrReturn,
          can_return: canApproveOrReturn,
          can_upload_evidence: Boolean(t.status !== "COMPLETED" && (isAssignee || isCreator || canManage)),
        }
      : undefined,
  };
}

// ---------- Lookups for Task Creation / Assignment ----------
router.get("/tasks/meta", requirePerm("tasks", "view"), (req, res) => {
  const users = (db.users || [])
    .filter((u) => u.is_active !== false)
    .map((u) => ({
      id: u.id,
      username: u.username,
      full_name: u.full_name,
      department: deptById(u.department_id).code,
      department_name: deptById(u.department_id).name,
    }));
  const departments = (db.departments || []).map((d) => ({ id: d.id, code: d.code, name: d.name }));
  res.json({
    users,
    departments,
    can_approve: isTaskManagerOrAdmin(req.ctx),
  });
});

// ---------- List & Summary ----------
router.get("/tasks", requirePerm("tasks", "view"), (req, res) => {
  const scope = String(req.query.scope || "all").toLowerCase();
  const status = String(req.query.status || "").trim().toUpperCase();
  const priority = String(req.query.priority || "").trim().toUpperCase();
  const department = String(req.query.department || "").trim().toUpperCase();
  const orderId = req.query.order_id ? Number(req.query.order_id) : null;
  const q = String(req.query.q || "").trim().toLowerCase();

  const all = (db.internalTasks || []).filter((t) => !t.deleted_at).map((t) => serializeTask(t, req.ctx));

  const summary = {
    total: all.length,
    created: all.filter((t) => t.status === "CREATED").length,
    assigned: all.filter((t) => t.status === "ASSIGNED").length,
    accepted: all.filter((t) => t.status === "ACCEPTED").length,
    in_progress: all.filter((t) => t.status === "IN_PROGRESS").length,
    under_review: all.filter((t) => t.status === "UNDER_REVIEW").length,
    returned: all.filter((t) => t.status === "RETURNED_FOR_CORRECTION").length,
    completed: all.filter((t) => t.status === "COMPLETED").length,
    overdue: all.filter((t) => t.is_overdue).length,
    my_pending: all.filter((t) => isTaskAssignee(t, req.ctx) && t.status !== "COMPLETED").length,
    review_queue: all.filter((t) => t.status === "UNDER_REVIEW" && t.permissions?.can_approve).length,
  };

  let rows = all;
  if (scope === "mine") {
    rows = rows.filter((t) => isTaskAssignee(t, req.ctx));
  } else if (scope === "created") {
    rows = rows.filter((t) => Number(t.created_by_user_id) === Number(req.ctx.user.id));
  } else if (scope === "review_queue") {
    rows = rows.filter((t) => t.status === "UNDER_REVIEW" && (t.permissions?.can_approve || isTaskManagerOrAdmin(req.ctx)));
  } else if (scope === "department") {
    rows = rows.filter(
      (t) =>
        String(t.assigned_department || "").toUpperCase() === String(req.ctx.dept?.code || "").toUpperCase() ||
        String(t.assigned_to_dept || "").toUpperCase() === String(req.ctx.dept?.code || "").toUpperCase()
    );
  }
  if (status) rows = rows.filter((t) => t.status === status);
  if (priority) rows = rows.filter((t) => t.priority === priority);
  if (department) rows = rows.filter((t) => String(t.assigned_department || t.assigned_to_dept || "").toUpperCase() === department);
  if (orderId) rows = rows.filter((t) => Number(t.order_id) === orderId);
  if (q) {
    rows = rows.filter((t) =>
      [t.task_no, t.title, t.description, t.category, t.assigned_to_name, t.assigned_department, t.created_by_name, t.order_no, t.work_order_no]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }

  res.json({ items: rows, summary });
});

// ---------- Get Detail ----------
router.get("/tasks/:id", requirePerm("tasks", "view"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  res.json(serializeTask(t, req.ctx));
});

// ---------- Stage 1 & 2: Task Creation (+ optional initial Assignment) ----------
router.post("/tasks", requirePerm("tasks", "create"), (req, res) => {
  const b = req.body || {};
  const title = String(b.title || "").trim();
  if (!title) return res.status(400).json({ detail: "Task title is required" });

  const priority = VALID_PRIORITIES.has(String(b.priority || "MEDIUM").toUpperCase())
    ? String(b.priority || "MEDIUM").toUpperCase()
    : "MEDIUM";

  const assignedUserId = b.assigned_to_user_id ? Number(b.assigned_to_user_id) : null;
  const assignee = assignedUserId ? userById(assignedUserId) : null;
  if (assignedUserId && !assignee) {
    return res.status(400).json({ detail: "Selected assignee user does not exist" });
  }
  const assignedDept = b.assigned_department
    ? String(b.assigned_department).trim().toUpperCase()
    : assignee
      ? deptById(assignee.department_id).code
      : null;

  const assignmentType = assignedUserId ? "EMPLOYEE" : assignedDept ? "DEPARTMENT" : "UNASSIGNED";
  const initialStatus = assignmentType === "UNASSIGNED" ? "CREATED" : "ASSIGNED";

  const reviewerId = b.reviewer_user_id ? Number(b.reviewer_user_id) : req.ctx.user.id;
  const reviewer = userById(reviewerId);
  const ord = b.order_id ? (db.orders || []).find((o) => Number(o.id) === Number(b.order_id)) : null;
  const wo = b.work_order_id ? (db.manufacturingWorkOrders || []).find((w) => Number(w.id) === Number(b.work_order_id)) : null;

  const fy = b.financial_year || getDefaultFyCode();
  const now = new Date().toISOString();
  const task = {
    id: nextId(),
    task_no: nextSeq("TASK", fy),
    title,
    description: String(b.description || "").trim(),
    category: String(b.category || "Operations").trim(),
    priority,
    status: initialStatus,
    assignment_type: assignmentType,
    created_by_user_id: req.ctx.user.id,
    created_by_name: req.ctx.user.full_name,
    reviewer_user_id: reviewer ? reviewer.id : req.ctx.user.id,
    reviewer_name: reviewer ? reviewer.full_name : req.ctx.user.full_name,
    assigned_to_user_id: assignee ? assignee.id : null,
    assigned_to_name: assignee ? assignee.full_name : null,
    assigned_department: assignedDept,
    order_id: ord ? ord.id : null,
    order_no: ord ? ord.order_no : null,
    work_order_id: wo ? wo.id : null,
    work_order_no: wo ? wo.work_order_no : null,
    due_date: b.due_date || null,
    confirmed_deadline: null,
    accepted_at: null,
    accepted_by: null,
    progress_pct: 0,
    progress_note: "",
    checklist: normalizeChecklist(b.checklist, []),
    evidence_files: [],
    evidence_summary: "",
    completion_summary: "",
    completion_date: null,
    completed_at: null,
    submitted_for_review_at: null,
    submitted_for_review_by: null,
    approved_by: null,
    approved_by_name: null,
    approved_at: null,
    return_reason: null,
    returned_at: null,
    returned_by: null,
    financial_year: fy,
    activity_log: [],
    created_at: now,
    updated_at: now,
  };

  recordActivity(task, "CREATED", "TASK_CREATED", req.ctx.user, `Task created${b.due_date ? ` (Due: ${b.due_date})` : ""}`);
  if (initialStatus === "ASSIGNED") {
    const targetDesc = assignee ? `${assignee.full_name} (${assignedDept})` : `Department ${assignedDept}`;
    recordActivity(task, "ASSIGNED", "TASK_ASSIGNED", req.ctx.user, `Assigned to ${targetDesc}`, {
      assigned_to_user_id: task.assigned_to_user_id,
      assigned_department: task.assigned_department,
    });
    pushTaskNotification({
      event: "TASK_ASSIGNED",
      title: `New Task Assigned: ${task.task_no}`,
      body: `${req.ctx.user.full_name} assigned "${task.title}" to ${targetDesc}. Please accept and confirm deadline.`,
      target_user_id: task.assigned_to_user_id,
      target_department: task.assigned_to_user_id ? null : task.assigned_department,
    });
  }

  db.internalTasks = db.internalTasks || [];
  db.internalTasks.unshift(task);
  addAudit(req.ctx.user, "tasks", "CREATE", task.task_no, null, null, { title: task.title, status: task.status }, null, req.ctx.ip);
  saveNow();
  res.status(201).json(serializeTask(task, req.ctx));
});

// ---------- Stage 2: Assignment / Reassignment ----------
router.post("/tasks/:id/assign", requirePerm("tasks", "edit"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (t.status === "COMPLETED") return res.status(400).json({ detail: "Completed tasks cannot be reassigned" });

  const canManage = isTaskManagerOrAdmin(req.ctx);
  const isCreator = Number(t.created_by_user_id) === Number(req.ctx.user.id);
  if (!canManage && !isCreator) {
    return res.status(403).json({ detail: "Only the task creator, Manager, or Administrator can assign this task" });
  }

  const b = req.body || {};
  const assignedUserId = b.assigned_to_user_id ? Number(b.assigned_to_user_id) : null;
  const assignee = assignedUserId ? userById(assignedUserId) : null;
  if (assignedUserId && !assignee) {
    return res.status(400).json({ detail: "Selected employee does not exist" });
  }
  const assignedDept = b.assigned_department
    ? String(b.assigned_department).trim().toUpperCase()
    : assignee
      ? deptById(assignee.department_id).code
      : null;

  if (!assignee && !assignedDept) {
    return res.status(400).json({ detail: "Select either an employee or a department to assign" });
  }

  t.assignment_type = assignee ? "EMPLOYEE" : "DEPARTMENT";
  t.assigned_to_user_id = assignee ? assignee.id : null;
  t.assigned_to_name = assignee ? assignee.full_name : null;
  t.assigned_department = assignedDept;
  if (b.due_date) t.due_date = b.due_date;
  if (b.reviewer_user_id) {
    const rev = userById(b.reviewer_user_id);
    if (rev) {
      t.reviewer_user_id = rev.id;
      t.reviewer_name = rev.full_name;
    }
  }
  t.status = "ASSIGNED";
  t.accepted_at = null;
  t.accepted_by = null;
  t.updated_at = new Date().toISOString();

  const targetDesc = assignee ? `${assignee.full_name} (${assignedDept})` : `Department ${assignedDept}`;
  recordActivity(t, "ASSIGNED", "TASK_ASSIGNED", req.ctx.user, b.notes || `Assigned to ${targetDesc}`, {
    assigned_to_user_id: t.assigned_to_user_id,
    assigned_department: t.assigned_department,
  });
  pushTaskNotification({
    event: "TASK_ASSIGNED",
    title: `Task Assigned: ${t.task_no}`,
    body: `${req.ctx.user.full_name} assigned "${t.title}" to ${targetDesc}.`,
    target_user_id: t.assigned_to_user_id,
    target_department: t.assigned_to_user_id ? null : t.assigned_department,
  });

  addAudit(req.ctx.user, "tasks", "ASSIGN", t.task_no, null, null, { assigned_to: targetDesc }, b.notes || null, req.ctx.ip);
  saveNow();
  res.json(serializeTask(t, req.ctx));
});

// ---------- Stage 3: Acceptance & Confirmed Deadline ----------
router.post("/tasks/:id/accept", requirePerm("tasks", "view"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (!["CREATED", "ASSIGNED", "RETURNED_FOR_CORRECTION"].includes(t.status)) {
    return res.status(400).json({ detail: `Task in status '${t.status}' cannot be accepted` });
  }
  if (!isTaskAssignee(t, req.ctx) && !req.ctx.isAdmin()) {
    return res.status(403).json({ detail: "Only the assigned employee or department member can accept this task" });
  }

  const b = req.body || {};
  const confirmedDeadline = String(b.confirmed_deadline || t.confirmed_deadline || t.due_date || "").trim();
  if (!confirmedDeadline) {
    return res.status(400).json({ detail: "Please confirm a target completion deadline (YYYY-MM-DD)" });
  }

  // If department-assigned without specific employee yet, claim task for accepting employee
  if (!t.assigned_to_user_id) {
    t.assigned_to_user_id = req.ctx.user.id;
    t.assigned_to_name = req.ctx.user.full_name;
  }

  const now = new Date().toISOString();
  t.status = "ACCEPTED";
  t.confirmed_deadline = confirmedDeadline;
  t.accepted_at = now;
  t.accepted_by = req.ctx.user.id;
  t.updated_at = now;

  recordActivity(
    t,
    "ACCEPTED",
    "TASK_ACCEPTED",
    req.ctx.user,
    b.notes ? `${b.notes} (Confirmed deadline: ${confirmedDeadline})` : `Accepted with confirmed deadline ${confirmedDeadline}`,
    { confirmed_deadline: confirmedDeadline }
  );
  pushTaskNotification({
    event: "TASK_ACCEPTED",
    title: `Task Accepted: ${t.task_no}`,
    body: `${req.ctx.user.full_name} accepted "${t.title}" with confirmed deadline ${confirmedDeadline}.`,
    target_user_id: t.created_by_user_id,
  });

  addAudit(req.ctx.user, "tasks", "ACCEPT", t.task_no, null, null, { confirmed_deadline: confirmedDeadline }, b.notes || null, req.ctx.ip);
  saveNow();
  res.json(serializeTask(t, req.ctx));
});

// ---------- Stage 4: In Progress ----------
router.post("/tasks/:id/progress", requirePerm("tasks", "view"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (t.status === "COMPLETED") return res.status(400).json({ detail: "Completed tasks cannot be modified" });
  if (t.status === "ASSIGNED" || t.status === "CREATED") {
    return res.status(400).json({ detail: "Please accept the task and confirm the deadline before updating work progress" });
  }
  if (t.status === "UNDER_REVIEW") {
    return res.status(400).json({ detail: "Task is currently under manager review" });
  }
  if (!isTaskAssignee(t, req.ctx) && !isTaskManagerOrAdmin(req.ctx) && Number(t.created_by_user_id) !== Number(req.ctx.user.id)) {
    return res.status(403).json({ detail: "Not authorized to update progress on this task" });
  }

  const b = req.body || {};
  const pct = b.progress_pct !== undefined ? Math.max(0, Math.min(100, Number(b.progress_pct))) : Number(t.progress_pct || 0);
  if (Number.isNaN(pct)) return res.status(400).json({ detail: "Invalid progress percentage" });

  t.status = "IN_PROGRESS";
  t.progress_pct = pct;
  if (b.progress_note !== undefined) t.progress_note = String(b.progress_note || "");
  if (Array.isArray(b.checklist)) t.checklist = normalizeChecklist(b.checklist, t.checklist);
  t.updated_at = new Date().toISOString();

  recordActivity(
    t,
    "IN_PROGRESS",
    "PROGRESS_UPDATED",
    req.ctx.user,
    `${pct}%${b.progress_note ? ` — ${b.progress_note}` : ""}`,
    { progress_pct: pct }
  );

  addAudit(req.ctx.user, "tasks", "PROGRESS", t.task_no, null, null, { progress_pct: pct }, b.progress_note || null, req.ctx.ip);
  saveNow();
  res.json(serializeTask(t, req.ctx));
});

// ---------- Evidence Attachments ----------
router.post("/tasks/:id/evidence", requirePerm("tasks", "upload"), upload.array("files", 10), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (t.status === "COMPLETED") return res.status(400).json({ detail: "Completed tasks cannot be modified" });
  if (!isTaskAssignee(t, req.ctx) && !isTaskManagerOrAdmin(req.ctx) && Number(t.created_by_user_id) !== Number(req.ctx.user.id)) {
    return res.status(403).json({ detail: "Not authorized to upload evidence for this task" });
  }

  const uploaded = Array.isArray(req.files) ? req.files : [];
  if (uploaded.length === 0) return res.status(400).json({ detail: "No evidence files uploaded" });

  t.evidence_files = Array.isArray(t.evidence_files) ? t.evidence_files : [];
  const added = [];
  for (const f of uploaded) {
    const saved = saveUploadBuffer("tasks", f.originalname, f.buffer);
    const entry = {
      id: nextId(),
      filename: saved.originalFilename,
      mime_type: f.mimetype || "application/octet-stream",
      file_size: saved.fileSize,
      rel_path: saved.relPath,
      sha256: saved.sha256,
      note: String(req.body?.note || "").trim(),
      uploaded_by: req.ctx.user.id,
      uploaded_by_name: req.ctx.user.full_name,
      uploaded_at: new Date().toISOString(),
    };
    t.evidence_files.push(entry);
    added.push(entry);
  }
  t.updated_at = new Date().toISOString();
  recordActivity(t, t.status, "EVIDENCE_UPLOADED", req.ctx.user, `Uploaded ${added.length} evidence file(s): ${added.map((a) => a.filename).join(", ")}`);
  addAudit(req.ctx.user, "tasks", "UPLOAD_EVIDENCE", t.task_no, null, null, { count: added.length }, null, req.ctx.ip);
  saveNow();
  res.status(201).json({ task: serializeTask(t, req.ctx), added });
});

router.get("/tasks/:id/evidence/:fileId/download", requirePerm("tasks", "view"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  const fileEntry = (t.evidence_files || []).find((f) => Number(f.id) === Number(req.params.fileId));
  if (!fileEntry) return res.status(404).json({ detail: "Evidence file not found" });
  const abs = readStoredFile(fileEntry.rel_path);
  if (!abs) return res.status(404).json({ detail: "Stored file missing on disk" });
  const safeName = path.basename(String(fileEntry.filename || "evidence.bin")).replace(/["\r\n]/g, "_");
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
  res.sendFile(abs);
});

// ---------- Stage 5: Submit for Manager Review ----------
router.post("/tasks/:id/submit-review", requirePerm("tasks", "view"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (!["ACCEPTED", "IN_PROGRESS", "RETURNED_FOR_CORRECTION"].includes(t.status)) {
    return res.status(400).json({ detail: `Task in status '${t.status}' cannot be submitted for review` });
  }
  if (!isTaskAssignee(t, req.ctx) && !isTaskManagerOrAdmin(req.ctx) && Number(t.created_by_user_id) !== Number(req.ctx.user.id)) {
    return res.status(403).json({ detail: "Only the assigned employee can submit work for review" });
  }

  const b = req.body || {};
  const summary = String(b.completion_summary || b.summary || "").trim();
  if (!summary) return res.status(400).json({ detail: "Completion summary is required before submitting for review" });

  if (b.reviewer_user_id) {
    const rev = userById(b.reviewer_user_id);
    if (rev) {
      t.reviewer_user_id = rev.id;
      t.reviewer_name = rev.full_name;
    }
  }

  const now = new Date().toISOString();
  t.status = "UNDER_REVIEW";
  t.progress_pct = 100;
  t.completion_summary = summary;
  t.evidence_summary = String(b.evidence_summary || b.evidence_notes || t.evidence_summary || "").trim();
  t.submitted_for_review_at = now;
  t.submitted_for_review_by = req.ctx.user.id;
  t.return_reason = null;
  t.updated_at = now;

  recordActivity(t, "UNDER_REVIEW", "SUBMITTED_FOR_REVIEW", req.ctx.user, summary, {
    reviewer_user_id: t.reviewer_user_id,
    evidence_count: (t.evidence_files || []).length,
  });
  pushTaskNotification({
    severity: "INFO",
    event: "TASK_UNDER_REVIEW",
    title: `Task Ready for Review: ${t.task_no}`,
    body: `${req.ctx.user.full_name} submitted "${t.title}" for approval.`,
    target_user_id: t.reviewer_user_id || t.created_by_user_id,
    target_department: t.reviewer_user_id ? null : "MGT",
  });

  addAudit(req.ctx.user, "tasks", "SUBMIT_REVIEW", t.task_no, null, null, { status: "UNDER_REVIEW" }, summary, req.ctx.ip);
  saveNow();
  res.json(serializeTask(t, req.ctx));
});

// ---------- Stage 6 & 7: Manager Approval -> Completed ----------
router.post("/tasks/:id/approve", requirePerm("tasks", "approve"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (t.status !== "UNDER_REVIEW") {
    return res.status(400).json({ detail: "Task must be in UNDER_REVIEW stage before approval" });
  }

  const b = req.body || {};
  const now = new Date().toISOString();
  const completionDate = String(b.completion_date || now.slice(0, 10)).slice(0, 10);

  t.status = "COMPLETED";
  t.progress_pct = 100;
  t.completion_date = completionDate;
  t.completed_at = now;
  t.approved_by = req.ctx.user.id;
  t.approved_by_name = req.ctx.user.full_name;
  t.approved_at = now;
  if (b.evidence_summary) t.evidence_summary = String(b.evidence_summary).trim();
  t.return_reason = null;
  t.updated_at = now;

  recordActivity(
    t,
    "COMPLETED",
    "APPROVED_AND_COMPLETED",
    req.ctx.user,
    b.remarks ? `${b.remarks} (Completed: ${completionDate})` : `Approved and closed on ${completionDate}`,
    { completion_date: completionDate }
  );
  pushTaskNotification({
    event: "TASK_COMPLETED",
    title: `Task Approved & Completed: ${t.task_no}`,
    body: `${req.ctx.user.full_name} approved "${t.title}" (Completed ${completionDate}).`,
    target_user_id: t.assigned_to_user_id || t.created_by_user_id,
  });

  addAudit(req.ctx.user, "tasks", "APPROVE", t.task_no, null, null, { status: "COMPLETED", completion_date: completionDate }, b.remarks || null, req.ctx.ip);
  saveNow();
  res.json(serializeTask(t, req.ctx));
});

// ---------- Stage 6 (Alternative): Return for Correction ----------
router.post("/tasks/:id/return-for-correction", requirePerm("tasks", "approve"), (req, res) => {
  const t = (db.internalTasks || []).find((x) => Number(x.id) === Number(req.params.id) && !x.deleted_at);
  if (!t) return res.status(404).json({ detail: "Task not found" });
  if (t.status !== "UNDER_REVIEW") {
    return res.status(400).json({ detail: "Only tasks under review can be returned for correction" });
  }

  const b = req.body || {};
  const reason = String(b.reason || b.remarks || "").trim();
  if (!reason) return res.status(400).json({ detail: "Correction reason is mandatory when returning a task" });

  const now = new Date().toISOString();
  t.status = "RETURNED_FOR_CORRECTION";
  t.return_reason = reason;
  t.returned_at = now;
  t.returned_by = req.ctx.user.id;
  if (b.progress_pct !== undefined) {
    t.progress_pct = Math.max(0, Math.min(95, Number(b.progress_pct)));
  } else {
    t.progress_pct = Math.min(Number(t.progress_pct || 80), 80);
  }
  t.updated_at = now;

  recordActivity(t, "RETURNED_FOR_CORRECTION", "RETURNED_FOR_CORRECTION", req.ctx.user, reason);
  pushTaskNotification({
    severity: "WARNING",
    event: "TASK_RETURNED_FOR_CORRECTION",
    title: `Correction Required: ${t.task_no}`,
    body: `${req.ctx.user.full_name} returned "${t.title}": ${reason}`,
    target_user_id: t.assigned_to_user_id,
    target_department: t.assigned_to_user_id ? null : t.assigned_department,
  });

  addAudit(req.ctx.user, "tasks", "RETURN_CORRECTION", t.task_no, null, null, { status: "RETURNED_FOR_CORRECTION" }, reason, req.ctx.ip);
  saveNow();
  res.json(serializeTask(t, req.ctx));
});

module.exports = router;
