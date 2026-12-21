"use strict";

const XLSX = require("xlsx");
const { db, nextId, addAudit, saveNow } = require("./store");
const { custById, userBrief } = require("./security");
const { orderInrEquivalent } = require("./orderCatalog");
const {
  SEGMENT_CATEGORIES,
  DEFAULT_SEGMENT_CATALOG,
  LEGACY_SEGMENT_ALIASES,
  REVENUE_TYPES,
  createDefaultSegmentSeed,
  syncActiveSegmentsArray,
  ensureBusinessSegmentsInitialized,
  resolveSegmentFromState,
  normalizeRevenueType,
  validateRevenueType,
} = require("./segmentCatalog");

const MONTH_KEYS = ["m4", "m5", "m6", "m7", "m8", "m9", "m10", "m11", "m12", "m1", "m2", "m3"];
const FY_MONTH_META = [
  { key: "m4", month: 4, short: "Apr", quarter: "Q1", nextYear: false },
  { key: "m5", month: 5, short: "May", quarter: "Q1", nextYear: false },
  { key: "m6", month: 6, short: "Jun", quarter: "Q1", nextYear: false },
  { key: "m7", month: 7, short: "Jul", quarter: "Q2", nextYear: false },
  { key: "m8", month: 8, short: "Aug", quarter: "Q2", nextYear: false },
  { key: "m9", month: 9, short: "Sep", quarter: "Q2", nextYear: false },
  { key: "m10", month: 10, short: "Oct", quarter: "Q3", nextYear: false },
  { key: "m11", month: 11, short: "Nov", quarter: "Q3", nextYear: false },
  { key: "m12", month: 12, short: "Dec", quarter: "Q3", nextYear: false },
  { key: "m1", month: 1, short: "Jan", quarter: "Q4", nextYear: true },
  { key: "m2", month: 2, short: "Feb", quarter: "Q4", nextYear: true },
  { key: "m3", month: 3, short: "Mar", quarter: "Q4", nextYear: true },
];

function resolveSegment(state, input, opts = {}) {
  return resolveSegmentFromState(state, input, opts);
}

function canManageSegments(ctx) {
  if (!ctx) return false;
  return Boolean(
    ctx.isAdmin?.() ||
      ["MGT", "ITA"].includes(ctx.dept?.code) ||
      ctx.can?.("settings", "edit")
  );
}

function canManageSalesTargets(ctx) {
  if (!ctx) return false;
  return Boolean(
    ctx.isAdmin?.() ||
      ["MGT", "ITA"].includes(ctx.dept?.code) ||
      (ctx.dept?.code === "SAL" && String(ctx.role?.level || "").toUpperCase() === "HEAD")
  );
}

function canFixHistoricalClassification(ctx) {
  return canManageSegments(ctx) || Boolean(ctx?.dept?.code === "SAL" && String(ctx.role?.level || "").toUpperCase() === "HEAD");
}

function generateSegmentCode(name, category, list) {
  const catPfx =
    String(category || "SEG")
      .replace(/[^A-Za-z]/g, "")
      .slice(0, 3)
      .toUpperCase() || "SEG";
  const words = String(name || "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const tail = words
    .slice(0, 3)
    .map((w) => w[0])
    .join("")
    .toUpperCase() || "X";
  let candidate = `${catPfx}-${tail}`;
  let idx = 1;
  const existing = new Set((list || []).map((s) => String(s.code || "").toUpperCase()));
  while (existing.has(candidate.toUpperCase())) {
    idx += 1;
    candidate = `${catPfx}-${tail}${idx}`;
  }
  return candidate;
}

function createBusinessSegment(payload = {}, ctx = {}) {
  const list = ensureBusinessSegmentsInitialized(db);
  const name = String(payload.name || "").trim();
  const category = String(payload.category || "").trim();
  if (!name) return { ok: false, status: 400, detail: "Segment name is required." };
  if (!category || !SEGMENT_CATEGORIES.includes(category)) {
    return { ok: false, status: 400, detail: `Valid Category is required (${SEGMENT_CATEGORIES.join(", ")}).` };
  }
  const dupName = list.find((s) => String(s.name || "").trim().toLowerCase() === name.toLowerCase());
  if (dupName) {
    return { ok: false, status: 409, detail: `Business Segment "${name}" already exists.` };
  }
  const code = payload.code ? String(payload.code).trim().toUpperCase() : generateSegmentCode(name, category, list);
  const dupCode = list.find((s) => String(s.code || "").trim().toUpperCase() === code);
  if (dupCode) {
    return { ok: false, status: 409, detail: `Segment code "${code}" already exists.` };
  }
  const nowIso = new Date().toISOString();
  const maxOrder = list.reduce((m, s) => Math.max(m, Number(s.display_order || 0)), 0);
  const maxId = Math.max(nextId(), list.reduce((m, s) => Math.max(m, Number(s.id || 0)), 0) + 1);
  const seg = {
    id: maxId,
    code,
    name,
    category,
    description: String(payload.description || `${name} (${category})`).trim(),
    display_order: payload.display_order !== undefined ? Number(payload.display_order) : maxOrder + 1,
    is_active: payload.is_active !== false,
    created_by: ctx?.user?.id || null,
    created_at: nowIso,
    updated_by: ctx?.user?.id || null,
    updated_at: nowIso,
  };
  list.push(seg);
  syncActiveSegmentsArray(db);
  addAudit(ctx?.user, "settings", "CREATE_BUSINESS_SEGMENT", seg.code, null, null, seg, payload.notes || null, ctx?.ip);
  saveNow();
  return { ok: true, segment: seg };
}

function updateBusinessSegment(segId, payload = {}, ctx = {}) {
  const list = ensureBusinessSegmentsInitialized(db);
  const seg = list.find((s) => Number(s.id) === Number(segId));
  if (!seg) return { ok: false, status: 404, detail: "Business Segment not found." };

  const prev = { ...seg };
  const name = payload.name !== undefined ? String(payload.name || "").trim() : seg.name;
  const category = payload.category !== undefined ? String(payload.category || "").trim() : seg.category;
  const code = payload.code !== undefined ? String(payload.code || "").trim().toUpperCase() : seg.code;

  if (!name) return { ok: false, status: 400, detail: "Segment name is required." };
  if (!SEGMENT_CATEGORIES.includes(category)) {
    return { ok: false, status: 400, detail: `Valid Category is required (${SEGMENT_CATEGORIES.join(", ")}).` };
  }
  if (list.some((s) => Number(s.id) !== Number(seg.id) && String(s.name || "").trim().toLowerCase() === name.toLowerCase())) {
    return { ok: false, status: 409, detail: `Business Segment "${name}" already exists.` };
  }
  if (list.some((s) => Number(s.id) !== Number(seg.id) && String(s.code || "").trim().toUpperCase() === code)) {
    return { ok: false, status: 409, detail: `Segment code "${code}" already exists.` };
  }

  const oldName = seg.name;
  seg.name = name;
  seg.category = category;
  seg.code = code;
  if (payload.description !== undefined) seg.description = String(payload.description || "").trim();
  if (payload.display_order !== undefined) seg.display_order = Number(payload.display_order);
  if (payload.is_active !== undefined) seg.is_active = Boolean(payload.is_active);
  seg.updated_by = ctx?.user?.id || null;
  seg.updated_at = new Date().toISOString();

  // Propagate display name rename smoothly where linked by business_segment_id
  if (oldName !== seg.name) {
    for (const coll of [db.leads, db.enquiries, db.quotations, db.orders, db.invoices, db.receipts, db.amcs, db.serviceOrders, db.salesTargets]) {
      for (const rec of coll || []) {
        if (Number(rec.business_segment_id) === Number(seg.id)) {
          rec.business_segment = seg.name;
          if ("business_segment_name" in rec) rec.business_segment_name = seg.name;
        }
      }
    }
  }

  syncActiveSegmentsArray(db);
  addAudit(ctx?.user, "settings", "UPDATE_BUSINESS_SEGMENT", seg.code, null, prev, seg, payload.notes || null, ctx?.ip);
  saveNow();
  return { ok: true, segment: seg };
}

function toggleBusinessSegmentStatus(segId, isActive, ctx = {}, reason = "") {
  const list = ensureBusinessSegmentsInitialized(db);
  const seg = list.find((s) => Number(s.id) === Number(segId));
  if (!seg) return { ok: false, status: 404, detail: "Business Segment not found." };
  const prevStatus = seg.is_active !== false;
  const nextStatus = Boolean(isActive);
  seg.is_active = nextStatus;
  seg.updated_by = ctx?.user?.id || null;
  seg.updated_at = new Date().toISOString();
  syncActiveSegmentsArray(db);
  addAudit(
    ctx?.user,
    "settings",
    nextStatus ? "ACTIVATE_BUSINESS_SEGMENT" : "DEACTIVATE_BUSINESS_SEGMENT",
    seg.code,
    null,
    { is_active: prevStatus, name: seg.name },
    { is_active: nextStatus, name: seg.name },
    reason || null,
    ctx?.ip
  );
  saveNow();
  return { ok: true, segment: seg };
}

// ============================================================================
// Financial Year / Quarter / Month Date Math (IST)
// ============================================================================
function getCurrentIstDateParts() {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const iso = fmt.format(new Date()); // YYYY-MM-DD
  const [yStr, mStr] = iso.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const fyStartYear = m >= 4 ? y : y - 1;
  const fyCode = `${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;
  const quarter = m >= 4 && m <= 6 ? "Q1" : m >= 7 && m <= 9 ? "Q2" : m >= 10 && m <= 12 ? "Q3" : "Q4";
  return { iso, year: y, month: m, monthKey: `m${m}`, fyCode, quarter };
}

function getFyBounds(fyCode) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(fyCode || "2026-27"));
  const y1 = m ? Number(m[1]) : 2026;
  return {
    code: `${y1}-${String(y1 + 1).slice(-2)}`,
    startYear: y1,
    start: `${y1}-04-01`,
    end: `${y1 + 1}-03-31`,
  };
}

function getDateQuarterAndFy(isoDate) {
  if (!isoDate) return null;
  const s = String(isoDate).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-\d{2}/.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const startYear = m >= 4 ? y : y - 1;
  const fyCode = `${startYear}-${String(startYear + 1).slice(-2)}`;
  const quarter = m >= 4 && m <= 6 ? "Q1" : m >= 7 && m <= 9 ? "Q2" : m >= 10 && m <= 12 ? "Q3" : "Q4";
  return { date: s, year: y, month: m, monthKey: `m${m}`, quarter, fyCode };
}

function matchesPeriodFilter(isoDate, explicitFy, { fy, quarter, month } = {}) {
  const parsed = getDateQuarterAndFy(isoDate);
  const recFy = explicitFy || parsed?.fyCode;
  if (fy && recFy && recFy !== fy) return false;
  if (fy && !recFy) return false;
  if (quarter && quarter !== "ALL") {
    if (!parsed || parsed.quarter !== quarter) return false;
  }
  if (month && month !== "ALL") {
    if (!parsed || Number(parsed.month) !== Number(month)) return false;
  }
  return true;
}

// ============================================================================
// Manual Sales Target Management
// ============================================================================
function computeTargetRollups(monthsObj = {}) {
  const clean = {};
  for (const k of MONTH_KEYS) {
    const val = Number(monthsObj[k] || 0);
    clean[k] = Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : 0;
  }
  const q1_target = Math.round((clean.m4 + clean.m5 + clean.m6) * 100) / 100;
  const q2_target = Math.round((clean.m7 + clean.m8 + clean.m9) * 100) / 100;
  const q3_target = Math.round((clean.m10 + clean.m11 + clean.m12) * 100) / 100;
  const q4_target = Math.round((clean.m1 + clean.m2 + clean.m3) * 100) / 100;
  const annual_target = Math.round((q1_target + q2_target + q3_target + q4_target) * 100) / 100;
  return { ...clean, q1_target, q2_target, q3_target, q4_target, annual_target };
}

function serializeSalesTarget(t) {
  const sp = userBrief(t.salesperson_id);
  const seg = (db.businessSegments || []).find((s) => Number(s.id) === Number(t.business_segment_id));
  const roll = computeTargetRollups(t);
  return {
    ...t,
    ...roll,
    salesperson_name: sp?.full_name || t.salesperson_name || `User #${t.salesperson_id}`,
    salesperson_username: sp?.username || "",
    salesperson_department: sp?.department || "",
    business_segment_name: seg?.name || t.business_segment_name || `Segment #${t.business_segment_id}`,
    business_segment_category: seg?.category || "",
    business_segment_active: seg ? seg.is_active !== false : true,
  };
}

function reconcileGranularWithLegacyTargets(state, fyCode) {
  ensureBusinessSegmentsInitialized(state);
  const fy = String(fyCode || state.financialYears?.find((f) => f.is_default)?.code || "2026-27");
  const rows = (state.salesTargets || []).filter((t) => t.financial_year === fy);
  if (rows.length === 0) return;

  const startYear = getFyBounds(fy).startYear;
  state.targetOverrides = state.targetOverrides || [];
  const monthlySums = {};
  for (const meta of FY_MONTH_META) {
    const sum = rows.reduce((acc, r) => acc + Number(r[meta.key] || 0), 0);
    monthlySums[meta.month] = Math.round(sum * 100) / 100;
    state.targetOverrides = state.targetOverrides.filter((x) => !(x.financial_year === fy && Number(x.month) === meta.month));
    state.targetOverrides.push({
      financial_year: fy,
      month: meta.month,
      target_value: monthlySums[meta.month],
      notes: "Reconciled from Salesperson × Business Segment targets",
      updated_at: new Date().toISOString(),
    });
  }
  state.targets = FY_MONTH_META.map((m) => ({
    financial_year: fy,
    month: m.month,
    label: `${m.short} ${m.nextYear ? startYear + 1 : startYear}`,
    target_value: monthlySums[m.month] || 0,
    has_override: true,
  }));
}

function getSalesTargets(state, filters = {}, ctx = null) {
  ensureBusinessSegmentsInitialized(state);
  const defaultFy = state.financialYears?.find((f) => f.is_default)?.code || "2026-27";
  const fy = String(filters.financial_year || defaultFy);
  let rows = (state.salesTargets || []).filter((t) => t.financial_year === fy);

  // Salespersons see only their own assigned targets unless management
  if (ctx && !canManageSalesTargets(ctx)) {
    rows = rows.filter((t) => Number(t.salesperson_id) === Number(ctx.user.id));
  } else if (filters.salesperson_id) {
    rows = rows.filter((t) => Number(t.salesperson_id) === Number(filters.salesperson_id));
  }
  if (filters.business_segment_id) {
    rows = rows.filter((t) => Number(t.business_segment_id) === Number(filters.business_segment_id));
  }

  const items = rows.map(serializeSalesTarget);
  const totals = computeTargetRollups(
    MONTH_KEYS.reduce((acc, k) => {
      acc[k] = items.reduce((s, r) => s + Number(r[k] || 0), 0);
      return acc;
    }, {})
  );
  return {
    financial_year: fy,
    can_manage: ctx ? canManageSalesTargets(ctx) : false,
    items,
    totals,
  };
}

function upsertSalesTargets(payload = {}, ctx = {}) {
  if (!canManageSalesTargets(ctx)) {
    return { ok: false, status: 403, detail: "Permission denied: only Management or Sales Head can create or revise sales targets." };
  }
  ensureBusinessSegmentsInitialized(db);
  const defaultFy = db.financialYears?.find((f) => f.is_default)?.code || "2026-27";
  const fy = String(payload.financial_year || defaultFy).trim();
  const rawEntries = Array.isArray(payload.entries) ? payload.entries : payload.entry ? [payload.entry] : [payload];
  if (rawEntries.length === 0) {
    return { ok: false, status: 400, detail: "At least one sales target entry is required." };
  }

  const nowIso = new Date().toISOString();
  const saved = [];

  for (const e of rawEntries) {
    const spId = Number(e.salesperson_id);
    const spUser = (db.users || []).find((u) => Number(u.id) === spId && u.is_active);
    if (!spUser) {
      return { ok: false, status: 400, detail: `Valid active salesperson is required (received ${e.salesperson_id}).` };
    }
    const segRes = resolveSegment(db, { business_segment_id: e.business_segment_id, business_segment: e.business_segment }, { allowInactive: false });
    if (!segRes.ok) {
      return { ok: false, status: 400, detail: segRes.error };
    }
    const seg = segRes.segment;

    // Validate all monthly inputs are non-negative numbers (manual entry only)
    const monthsInput = {};
    for (const k of MONTH_KEYS) {
      const raw = e[k] !== undefined ? e[k] : 0;
      const num = Number(raw === "" || raw === null ? 0 : raw);
      if (!Number.isFinite(num) || num < 0) {
        return { ok: false, status: 400, detail: `Monthly target ${k.toUpperCase()} must be a non-negative number.` };
      }
      monthsInput[k] = num;
    }
    const rollups = computeTargetRollups(monthsInput);
    const reason = String(e.reason || payload.reason || "").trim();

    const existing = (db.salesTargets || []).find(
      (t) => t.financial_year === fy && Number(t.salesperson_id) === spId && Number(t.business_segment_id) === Number(seg.id)
    );

    if (existing) {
      const prevMonths = {};
      for (const k of MONTH_KEYS) prevMonths[k] = Number(existing[k] || 0);
      const prevAnnual = Number(existing.annual_target || 0);
      const changed = MONTH_KEYS.some((k) => prevMonths[k] !== rollups[k]) || (e.notes !== undefined && e.notes !== existing.notes);

      Object.assign(existing, rollups, {
        salesperson_name: spUser.full_name,
        business_segment_name: seg.name,
        notes: e.notes !== undefined ? String(e.notes || "") : (existing.notes || ""),
        updated_by: ctx.user.id,
        updated_at: nowIso,
      });

      if (changed) {
        const rev = {
          id: nextId(),
          target_id: existing.id,
          financial_year: fy,
          salesperson_id: spId,
          salesperson_name: spUser.full_name,
          business_segment_id: seg.id,
          business_segment_name: seg.name,
          action: "REVISE",
          previous_months_json: JSON.stringify(prevMonths),
          new_months_json: JSON.stringify(MONTH_KEYS.reduce((a, k) => ({ ...a, [k]: rollups[k] }), {})),
          previous_annual_target: prevAnnual,
          new_annual_target: rollups.annual_target,
          changed_by_user_id: ctx.user.id,
          changed_by_name: ctx.user.full_name || ctx.user.username,
          reason: reason || "Manual target revision",
          created_at: nowIso,
        };
        db.salesTargetRevisions.unshift(rev);
        addAudit(
          ctx.user,
          "crm",
          "REVISE_SALES_TARGET",
          `${fy}/${spUser.username}/${seg.code}`,
          null,
          { annual_target: prevAnnual, months: prevMonths },
          { annual_target: rollups.annual_target, months: MONTH_KEYS.reduce((a, k) => ({ ...a, [k]: rollups[k] }), {}) },
          reason || null,
          ctx.ip
        );
      }
      saved.push(serializeSalesTarget(existing));
    } else {
      const row = {
        id: nextId(),
        financial_year: fy,
        salesperson_id: spId,
        salesperson_name: spUser.full_name,
        business_segment_id: seg.id,
        business_segment_name: seg.name,
        ...rollups,
        notes: String(e.notes || ""),
        created_by: ctx.user.id,
        created_at: nowIso,
        updated_by: ctx.user.id,
        updated_at: nowIso,
      };
      db.salesTargets.push(row);
      const rev = {
        id: nextId(),
        target_id: row.id,
        financial_year: fy,
        salesperson_id: spId,
        salesperson_name: spUser.full_name,
        business_segment_id: seg.id,
        business_segment_name: seg.name,
        action: "CREATE",
        previous_months_json: JSON.stringify({}),
        new_months_json: JSON.stringify(MONTH_KEYS.reduce((a, k) => ({ ...a, [k]: rollups[k] }), {})),
        previous_annual_target: 0,
        new_annual_target: rollups.annual_target,
        changed_by_user_id: ctx.user.id,
        changed_by_name: ctx.user.full_name || ctx.user.username,
        reason: reason || "Initial manual target entry",
        created_at: nowIso,
      };
      db.salesTargetRevisions.unshift(rev);
      addAudit(
        ctx.user,
        "crm",
        "CREATE_SALES_TARGET",
        `${fy}/${spUser.username}/${seg.code}`,
        null,
        null,
        { annual_target: rollups.annual_target },
        reason || null,
        ctx.ip
      );
      saved.push(serializeSalesTarget(row));
    }
  }

  reconcileGranularWithLegacyTargets(db, fy);
  saveNow();
  return { ok: true, saved, data: getSalesTargets(db, { financial_year: fy }, ctx) };
}

function getSalesTargetRevisions(state, filters = {}, ctx = null) {
  let rows = [...(state.salesTargetRevisions || [])];
  if (filters.financial_year) rows = rows.filter((r) => r.financial_year === String(filters.financial_year));
  if (ctx && !canManageSalesTargets(ctx)) {
    rows = rows.filter((r) => Number(r.salesperson_id) === Number(ctx.user.id));
  } else if (filters.salesperson_id) {
    rows = rows.filter((r) => Number(r.salesperson_id) === Number(filters.salesperson_id));
  }
  if (filters.business_segment_id) {
    rows = rows.filter((r) => Number(r.business_segment_id) === Number(filters.business_segment_id));
  }
  if (filters.target_id) {
    rows = rows.filter((r) => Number(r.target_id) === Number(filters.target_id));
  }
  return rows.map((r) => ({
    ...r,
    previous_months: (() => { try { return JSON.parse(r.previous_months_json || "{}"); } catch { return {}; } })(),
    new_months: (() => { try { return JSON.parse(r.new_months_json || "{}"); } catch { return {}; } })(),
  }));
}

// ============================================================================
// Fixed CRM Target Tracker (no fake 10M default, no slice(0,2) truncation)
// ============================================================================
function computeFixedTargetTracker(state, ctx = null) {
  ensureBusinessSegmentsInitialized(state);
  const ist = getCurrentIstDateParts();
  const fy = ist.fyCode;
  const isScopedToSelf = ctx && !canManageSalesTargets(ctx) && ctx.dept?.code === "SAL";
  const selfId = ctx?.user?.id;

  let target = 0;
  let granularRows = (state.salesTargets || []).filter((t) => t.financial_year === fy);
  if (isScopedToSelf && selfId) {
    granularRows = granularRows.filter((t) => Number(t.salesperson_id) === Number(selfId));
  }
  if (granularRows.length > 0) {
    target = granularRows.reduce((s, t) => s + Number(t[ist.monthKey] || 0), 0);
  } else if (!isScopedToSelf) {
    const ov = (state.targetOverrides || []).find((x) => x.financial_year === fy && Number(x.month) === ist.month);
    const def = state.targetDefaults?.[fy];
    if (ov) target = Number(ov.target_value || 0);
    else if (def) target = Number(def.target_value || 0);
    else if (Array.isArray(state.targets) && state.targets.length > 0) {
      const match = state.targets.find((t) => t.financial_year === fy && Number(t.month) === ist.month);
      target = match ? Number(match.target_value || 0) : 0;
    }
  }

  const mtdOrders = (state.orders || []).filter((o) => {
    if (o.deleted_at || o.status === "CANCELLED") return false;
    if (isScopedToSelf && selfId && Number(o.sales_person_id || o.salesperson_id || o.sales_owner_id || o.created_by) !== Number(selfId)) return false;
    return matchesPeriodFilter(o.order_date || o.created_at, o.financial_year, {
      fy,
      quarter: "ALL",
      month: ist.month,
    });
  });

  const wonMtd = Math.round(mtdOrders.reduce((s, o) => s + orderInrEquivalent(o), 0) * 100) / 100;
  const gap = Math.max(0, Math.round((target - wonMtd) * 100) / 100);
  const attainmentPct = target > 0 ? Math.round((wonMtd / target) * 1000) / 10 : 0;

  const openQuotes = (state.quotations || [])
    .filter((q) => !q.deleted_at && !["WON", "LOST", "REJECTED", "CONVERTED", "REVISED"].includes(q.status))
    .map((q) => {
      const conf = Number(q.confidence_pct || (q.status === "SENT" ? 65 : q.status === "APPROVED" ? 60 : 40));
      const gt = Number(q.grand_total || 0);
      return {
        quotation_id: q.id,
        quotation_no: q.quotation_no,
        project_name: q.project_name,
        business_segment: q.business_segment || "Unclassified",
        status: q.status,
        grand_total: gt,
        confidence_pct: conf,
        weighted_value: Math.round((gt * conf) / 100),
        on_critical_path: gap > 0 && gt >= gap * 0.25,
      };
    })
    .sort((a, b) => b.weighted_value - a.weighted_value);

  return {
    financial_year: fy,
    month_number: ist.month,
    month_label: new Date().toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" }),
    target,
    won_mtd: wonMtd,
    attainment_pct: attainmentPct,
    gap,
    critical_path_count: openQuotes.filter((q) => q.on_critical_path).length,
    open_quotations: openQuotes,
    achieved: wonMtd,
    pct: attainmentPct,
    items: granularRows.length > 0 ? granularRows.map(serializeSalesTarget) : (state.targets || []),
  };
}

// ============================================================================
// Sales Performance Analytics & Excel Export
// ============================================================================
function targetForFilterPeriod(t, { quarter = "ALL", month = "ALL" } = {}) {
  const roll = computeTargetRollups(t);
  if (month && month !== "ALL") {
    return Number(roll[`m${Number(month)}`] || 0);
  }
  if (quarter === "Q1") return roll.q1_target;
  if (quarter === "Q2") return roll.q2_target;
  if (quarter === "Q3") return roll.q3_target;
  if (quarter === "Q4") return roll.q4_target;
  return roll.annual_target;
}

function buildSalesPerformanceAnalytics(state, filters = {}, ctx = null) {
  ensureBusinessSegmentsInitialized(state);
  const ist = getCurrentIstDateParts();
  const defaultFy = state.financialYears?.find((f) => f.is_default)?.code || ist.fyCode;
  const fy = String(filters.fy || filters.financial_year || defaultFy);
  const quarter = String(filters.quarter || "ALL").toUpperCase();
  const month = filters.month && filters.month !== "ALL" ? String(filters.month) : "ALL";
  const isScopedToSelf = ctx && !canManageSalesTargets(ctx) && ctx.dept?.code === "SAL";
  const salespersonId = isScopedToSelf ? Number(ctx.user.id) : (filters.salesperson_id ? Number(filters.salesperson_id) : null);
  const segmentFilterName = filters.business_segment ? String(filters.business_segment).trim().toLowerCase() : null;
  const segmentFilterId = filters.business_segment_id ? Number(filters.business_segment_id) : null;
  const industryFilter = filters.industry ? String(filters.industry).trim().toLowerCase() : null;
  const revenueTypeFilter = filters.revenue_type ? String(filters.revenue_type).trim().toLowerCase() : null;

  const ordersById = new Map((state.orders || []).filter((o) => !o.deleted_at).map((o) => [Number(o.id), o]));
  const invoicesById = new Map((state.invoices || []).filter((i) => !i.deleted_at).map((i) => [Number(i.id), i]));
  const quotesById = new Map((state.quotations || []).filter((q) => !q.deleted_at).map((q) => [Number(q.id), q]));
  const enqsById = new Map((state.enquiries || []).map((e) => [Number(e.id), e]));

  const enrichDim = (rec, sourceOrder = null) => {
    const cust = rec.customer_id ? custById(rec.customer_id) : null;
    const ord = sourceOrder || (rec.order_id ? ordersById.get(Number(rec.order_id)) : null);
    const qtn = rec.quotation_id ? quotesById.get(Number(rec.quotation_id)) : null;
    const enq = rec.enquiry_id ? enqsById.get(Number(rec.enquiry_id)) : null;
    const rawSeg = rec.business_segment || ord?.business_segment || qtn?.business_segment || enq?.business_segment || null;
    const rawSegId = rec.business_segment_id || ord?.business_segment_id || qtn?.business_segment_id || enq?.business_segment_id || null;
    const resolved = rawSegId || rawSeg ? resolveSegment(state, { business_segment_id: rawSegId, business_segment: rawSeg }, { allowInactive: true }) : { ok: false };
    const segment_id = resolved.ok ? resolved.segment.id : (rawSegId ? Number(rawSegId) : null);
    const segment_name = resolved.ok ? resolved.segment.name : (rawSeg || "Unclassified");
    const industry = rec.industry || ord?.industry || qtn?.industry || enq?.industry || cust?.industry || "Unclassified";
    const revenue_type = rec.revenue_type || ord?.revenue_type || qtn?.revenue_type || enq?.revenue_type || "Unclassified";
    const sp_id = Number(rec.sales_person_id || rec.salesperson_id || rec.sales_owner_id || rec.owner_id || ord?.sales_person_id || ord?.salesperson_id || ord?.sales_owner_id || rec.created_by || 0) || null;
    return { segment_id, segment_name, industry, revenue_type, sp_id };
  };

  const matchDim = (d) => {
    if (salespersonId && Number(d.sp_id) !== salespersonId) return false;
    if (segmentFilterId && Number(d.segment_id) !== segmentFilterId) return false;
    if (segmentFilterName && String(d.segment_name || "").toLowerCase() !== segmentFilterName) return false;
    if (industryFilter && String(d.industry || "").toLowerCase() !== industryFilter) return false;
    if (revenueTypeFilter && String(d.revenue_type || "").toLowerCase() !== revenueTypeFilter) return false;
    return true;
  };

  const leads = [];
  for (const l of state.leads || []) {
    if (!matchesPeriodFilter(l.created_at, l.financial_year, { fy, quarter, month })) continue;
    const d = enrichDim(l);
    if (matchDim(d)) leads.push({ rec: l, d });
  }

  const enquiries = [];
  for (const e of state.enquiries || []) {
    if (!matchesPeriodFilter(e.enquiry_date || e.created_at, e.financial_year, { fy, quarter, month })) continue;
    const d = enrichDim(e);
    if (matchDim(d)) enquiries.push({ rec: e, d });
  }

  const quotations = [];
  for (const q of state.quotations || []) {
    if (q.deleted_at || q.status === "REVISED") continue;
    if (!matchesPeriodFilter(q.quotation_date || q.created_at, q.financial_year, { fy, quarter, month })) continue;
    const d = enrichDim(q);
    if (matchDim(d)) quotations.push({ rec: q, d });
  }

  const orders = [];
  for (const o of state.orders || []) {
    if (o.deleted_at || o.status === "CANCELLED") continue;
    if (!matchesPeriodFilter(o.order_date || o.created_at, o.financial_year, { fy, quarter, month })) continue;
    const d = enrichDim(o);
    if (matchDim(d)) orders.push({ rec: o, d, val: orderInrEquivalent(o) });
  }

  const invoices = [];
  for (const i of state.invoices || []) {
    if (i.deleted_at) continue;
    if (!matchesPeriodFilter(i.invoice_date || i.created_at, i.financial_year, { fy, quarter, month })) continue;
    const d = enrichDim(i);
    if (matchDim(d)) invoices.push({ rec: i, d, val: Number(i.grand_total || 0) });
  }

  const receipts = [];
  for (const r of state.receipts || []) {
    if (r.deleted_at) continue;
    if (!matchesPeriodFilter(r.receipt_date || r.created_at, r.financial_year, { fy, quarter, month })) continue;
    const inv = r.invoice_id ? invoicesById.get(Number(r.invoice_id)) : null;
    const ord = inv?.order_id ? ordersById.get(Number(inv.order_id)) : (r.order_id ? ordersById.get(Number(r.order_id)) : null);
    const d = enrichDim({ ...inv, ...r }, ord);
    if (matchDim(d)) receipts.push({ rec: r, d, val: Number(r.amount || 0) });
  }

  // Open & Weighted Pipeline
  let openPipeline = 0;
  let weightedPipeline = 0;
  const quoteEnqIds = new Set(quotations.map(({ rec }) => rec.enquiry_id).filter(Boolean).map(Number));
  for (const { rec: l } of leads) {
    if (!["CONVERTED", "LOST"].includes(l.stage)) {
      const v = Number(l.expected_value || 0);
      openPipeline += v;
      weightedPipeline += v * 0.2;
    }
  }
  for (const { rec: e } of enquiries) {
    if (!["WON", "LOST"].includes(e.stage) && !quoteEnqIds.has(Number(e.id))) {
      const v = Number(e.expected_value || 0);
      openPipeline += v;
      weightedPipeline += v * 0.35;
    }
  }
  for (const { rec: q } of quotations) {
    if (!["WON", "LOST", "REJECTED", "CONVERTED"].includes(q.status)) {
      const v = Number(q.grand_total || 0);
      const conf = Number(q.confidence_pct || (q.status === "SENT" ? 65 : q.status === "APPROVED" ? 60 : 40));
      openPipeline += v;
      weightedPipeline += (v * conf) / 100;
    }
  }

  // Targets scoped by filters
  const targetRows = (state.salesTargets || []).filter((t) => {
    if (t.financial_year !== fy) return false;
    if (salespersonId && Number(t.salesperson_id) !== salespersonId) return false;
    if (segmentFilterId && Number(t.business_segment_id) !== segmentFilterId) return false;
    if (segmentFilterName) {
      const seg = (state.businessSegments || []).find((s) => Number(s.id) === Number(t.business_segment_id));
      if (String(seg?.name || t.business_segment_name || "").toLowerCase() !== segmentFilterName) return false;
    }
    return true;
  });

  const activeQuarter = quarter !== "ALL" ? quarter : ist.quarter;
  const activeMonth = month !== "ALL" ? Number(month) : ist.month;

  let annualTarget = targetRows.reduce((s, t) => s + computeTargetRollups(t).annual_target, 0);
  let quarterlyTarget = targetRows.reduce((s, t) => s + targetForFilterPeriod(t, { quarter: activeQuarter }), 0);
  let monthlyTarget = targetRows.reduce((s, t) => s + targetForFilterPeriod(t, { month: activeMonth }), 0);
  let selectedPeriodTarget = targetRows.reduce((s, t) => s + targetForFilterPeriod(t, { quarter, month }), 0);

  // Fallback to legacy targets only when no granular rows & no salesperson/segment/industry/revenue filter is set
  if (targetRows.length === 0 && !salespersonId && !segmentFilterId && !segmentFilterName && !industryFilter && !revenueTypeFilter) {
    const ovMap = new Map((state.targetOverrides || []).filter((x) => x.financial_year === fy).map((x) => [Number(x.month), Number(x.target_value || 0)]));
    const defVal = Number(state.targetDefaults?.[fy]?.target_value || 0);
    const valForM = (m) => (ovMap.has(m) ? ovMap.get(m) : defVal);
    annualTarget = FY_MONTH_META.reduce((s, m) => s + valForM(m.month), 0);
    quarterlyTarget = FY_MONTH_META.filter((m) => m.quarter === activeQuarter).reduce((s, m) => s + valForM(m.month), 0);
    monthlyTarget = valForM(activeMonth);
    selectedPeriodTarget =
      month !== "ALL"
        ? valForM(Number(month))
        : quarter !== "ALL"
        ? FY_MONTH_META.filter((m) => m.quarter === quarter).reduce((s, m) => s + valForM(m.month), 0)
        : annualTarget;
  }

  const totalOrderValue = Math.round(orders.reduce((s, x) => s + x.val, 0) * 100) / 100;
  const totalInvoicedValue = Math.round(invoices.reduce((s, x) => s + x.val, 0) * 100) / 100;
  const totalCollection = Math.round(receipts.reduce((s, x) => s + x.val, 0) * 100) / 100;
  const achievementPct = selectedPeriodTarget > 0 ? Math.round((totalOrderValue / selectedPeriodTarget) * 1000) / 10 : 0;
  const targetBalance = Math.max(0, Math.round((selectedPeriodTarget - totalOrderValue) * 100) / 100);

  // Segment-wise matrix
  const segMap = new Map();
  const ensureSegBucket = (segId, segName) => {
    const key = segName || "Unclassified";
    if (!segMap.has(key)) {
      const segObj = (state.businessSegments || []).find((s) => Number(s.id) === Number(segId) || String(s.name || "").toLowerCase() === key.toLowerCase());
      segMap.set(key, {
        business_segment_id: segObj?.id || segId || null,
        business_segment: segObj?.name || key,
        category: segObj?.category || "Other",
        leads: 0,
        enquiries: 0,
        quotations: 0,
        orders: 0,
        order_value: 0,
        invoiced_value: 0,
        collection: 0,
        open_pipeline: 0,
        weighted_pipeline: 0,
        annual_target: 0,
        quarterly_target: 0,
        monthly_target: 0,
        period_target: 0,
        achievement_pct: 0,
        target_balance: 0,
      });
    }
    return segMap.get(key);
  };

  for (const { rec, d } of leads) {
    const b = ensureSegBucket(d.segment_id, d.segment_name);
    b.leads += 1;
    if (!["CONVERTED", "LOST"].includes(rec.stage)) {
      const v = Number(rec.expected_value || 0);
      b.open_pipeline += v;
      b.weighted_pipeline += v * 0.2;
    }
  }
  for (const { rec, d } of enquiries) {
    const b = ensureSegBucket(d.segment_id, d.segment_name);
    b.enquiries += 1;
    if (!["WON", "LOST"].includes(rec.stage) && !quoteEnqIds.has(Number(rec.id))) {
      const v = Number(rec.expected_value || 0);
      b.open_pipeline += v;
      b.weighted_pipeline += v * 0.35;
    }
  }
  for (const { rec, d } of quotations) {
    const b = ensureSegBucket(d.segment_id, d.segment_name);
    b.quotations += 1;
    if (!["WON", "LOST", "REJECTED", "CONVERTED"].includes(rec.status)) {
      const v = Number(rec.grand_total || 0);
      const conf = Number(rec.confidence_pct || (rec.status === "SENT" ? 65 : rec.status === "APPROVED" ? 60 : 40));
      b.open_pipeline += v;
      b.weighted_pipeline += (v * conf) / 100;
    }
  }
  for (const { d, val } of orders) {
    const b = ensureSegBucket(d.segment_id, d.segment_name);
    b.orders += 1;
    b.order_value += val;
  }
  for (const { d, val } of invoices) {
    const b = ensureSegBucket(d.segment_id, d.segment_name);
    b.invoiced_value += val;
  }
  for (const { d, val } of receipts) {
    const b = ensureSegBucket(d.segment_id, d.segment_name);
    b.collection += val;
  }
  for (const t of targetRows) {
    const segObj = (state.businessSegments || []).find((s) => Number(s.id) === Number(t.business_segment_id));
    const b = ensureSegBucket(t.business_segment_id, segObj?.name || t.business_segment_name);
    const roll = computeTargetRollups(t);
    b.annual_target += roll.annual_target;
    b.quarterly_target += targetForFilterPeriod(t, { quarter: activeQuarter });
    b.monthly_target += targetForFilterPeriod(t, { month: activeMonth });
    b.period_target += targetForFilterPeriod(t, { quarter, month });
  }

  const segment_performance = Array.from(segMap.values())
    .map((b) => ({
      ...b,
      order_value: Math.round(b.order_value * 100) / 100,
      invoiced_value: Math.round(b.invoiced_value * 100) / 100,
      collection: Math.round(b.collection * 100) / 100,
      open_pipeline: Math.round(b.open_pipeline * 100) / 100,
      weighted_pipeline: Math.round(b.weighted_pipeline * 100) / 100,
      achievement_pct: b.period_target > 0 ? Math.round((b.order_value / b.period_target) * 1000) / 10 : 0,
      target_balance: Math.max(0, Math.round((b.period_target - b.order_value) * 100) / 100),
    }))
    .sort((a, b) => (b.order_value + b.period_target + b.open_pipeline) - (a.order_value + a.period_target + a.open_pipeline));

  // Salesperson scorecard
  const spMap = new Map();
  const ensureSpBucket = (uid) => {
    const key = Number(uid || 0);
    if (!spMap.has(key)) {
      const u = key ? userBrief(key) : null;
      spMap.set(key, {
        salesperson_id: key || null,
        salesperson_name: u?.full_name || "Unassigned",
        department: u?.department || "-",
        leads: 0,
        enquiries: 0,
        quotations: 0,
        orders: 0,
        order_value: 0,
        invoiced_value: 0,
        collection: 0,
        annual_target: 0,
        quarterly_target: 0,
        monthly_target: 0,
        period_target: 0,
        achievement_pct: 0,
        target_balance: 0,
      });
    }
    return spMap.get(key);
  };
  for (const { d } of leads) ensureSpBucket(d.sp_id).leads += 1;
  for (const { d } of enquiries) ensureSpBucket(d.sp_id).enquiries += 1;
  for (const { d } of quotations) ensureSpBucket(d.sp_id).quotations += 1;
  for (const { d, val } of orders) {
    const s = ensureSpBucket(d.sp_id);
    s.orders += 1;
    s.order_value += val;
  }
  for (const { d, val } of invoices) ensureSpBucket(d.sp_id).invoiced_value += val;
  for (const { d, val } of receipts) ensureSpBucket(d.sp_id).collection += val;
  for (const t of targetRows) {
    const s = ensureSpBucket(t.salesperson_id);
    const roll = computeTargetRollups(t);
    s.annual_target += roll.annual_target;
    s.quarterly_target += targetForFilterPeriod(t, { quarter: activeQuarter });
    s.monthly_target += targetForFilterPeriod(t, { month: activeMonth });
    s.period_target += targetForFilterPeriod(t, { quarter, month });
  }
  const salesperson_scorecard = Array.from(spMap.values())
    .map((s) => ({
      ...s,
      order_value: Math.round(s.order_value * 100) / 100,
      invoiced_value: Math.round(s.invoiced_value * 100) / 100,
      collection: Math.round(s.collection * 100) / 100,
      achievement_pct: s.period_target > 0 ? Math.round((s.order_value / s.period_target) * 1000) / 10 : 0,
      target_balance: Math.max(0, Math.round((s.period_target - s.order_value) * 100) / 100),
    }))
    .sort((a, b) => (b.order_value + b.period_target) - (a.order_value + a.period_target));

  // Industry & Revenue Type breakdowns
  const aggregateDim = (keyName) => {
    const m = new Map();
    const touch = (label) => {
      const k = label || "Unclassified";
      if (!m.has(k)) m.set(k, { [keyName]: k, leads: 0, enquiries: 0, orders: 0, order_value: 0, invoiced_value: 0, collection: 0 });
      return m.get(k);
    };
    for (const { d } of leads) touch(d[keyName]).leads += 1;
    for (const { d } of enquiries) touch(d[keyName]).enquiries += 1;
    for (const { d, val } of orders) {
      const b = touch(d[keyName]);
      b.orders += 1;
      b.order_value += val;
    }
    for (const { d, val } of invoices) touch(d[keyName]).invoiced_value += val;
    for (const { d, val } of receipts) touch(d[keyName]).collection += val;
    return Array.from(m.values())
      .map((x) => ({
        ...x,
        order_value: Math.round(x.order_value * 100) / 100,
        invoiced_value: Math.round(x.invoiced_value * 100) / 100,
        collection: Math.round(x.collection * 100) / 100,
      }))
      .sort((a, b) => b.order_value - a.order_value || b.orders - a.orders);
  };

  const industryList = Array.from(
    new Set([
      ...(state.customers || []).map((c) => c.industry).filter(Boolean),
      ...(state.leads || []).map((l) => l.industry).filter(Boolean),
      ...(state.enquiries || []).map((e) => e.industry).filter(Boolean),
      ...(state.orders || []).map((o) => o.industry).filter(Boolean),
    ])
  ).sort();

  return {
    filters: {
      fy,
      quarter,
      month,
      salesperson_id: salespersonId,
      business_segment: filters.business_segment || null,
      business_segment_id: segmentFilterId,
      industry: filters.industry || null,
      revenue_type: filters.revenue_type || null,
    },
    sales_performance: {
      total_leads: leads.length,
      total_enquiries: enquiries.length,
      total_quotations: quotations.length,
      total_orders: orders.length,
      total_order_value: totalOrderValue,
      total_invoiced_value: totalInvoicedValue,
      total_collection: totalCollection,
      open_pipeline: Math.round(openPipeline * 100) / 100,
      weighted_pipeline: Math.round(weightedPipeline * 100) / 100,
    },
    target_performance: {
      financial_year: fy,
      active_quarter: activeQuarter,
      active_month: activeMonth,
      annual_target: Math.round(annualTarget * 100) / 100,
      quarterly_target: Math.round(quarterlyTarget * 100) / 100,
      monthly_target: Math.round(monthlyTarget * 100) / 100,
      period_target: Math.round(selectedPeriodTarget * 100) / 100,
      actual_achievement: totalOrderValue,
      achievement_pct: achievementPct,
      target_balance: targetBalance,
    },
    segment_performance,
    salesperson_scorecard,
    industry_breakdown: aggregateDim("industry"),
    revenue_type_breakdown: aggregateDim("revenue_type"),
    available_industries: industryList,
    revenue_types: REVENUE_TYPES,
  };
}

function exportSalesPerformanceXlsx(analytics) {
  const wb = XLSX.utils.book_new();
  const sp = analytics.sales_performance;
  const tp = analytics.target_performance;

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      { Section: "Sales Performance", Metric: "Total Leads", Value: sp.total_leads },
      { Section: "Sales Performance", Metric: "Total Enquiries", Value: sp.total_enquiries },
      { Section: "Sales Performance", Metric: "Total Quotations", Value: sp.total_quotations },
      { Section: "Sales Performance", Metric: "Total Orders", Value: sp.total_orders },
      { Section: "Sales Performance", Metric: "Total Order Value (INR)", Value: sp.total_order_value },
      { Section: "Sales Performance", Metric: "Total Invoiced Value (INR)", Value: sp.total_invoiced_value },
      { Section: "Sales Performance", Metric: "Total Collection (INR)", Value: sp.total_collection },
      { Section: "Sales Performance", Metric: "Open Pipeline (INR)", Value: sp.open_pipeline },
      { Section: "Sales Performance", Metric: "Weighted Pipeline (INR)", Value: sp.weighted_pipeline },
      { Section: "Target Performance", Metric: "Annual Target (INR)", Value: tp.annual_target },
      { Section: "Target Performance", Metric: `Quarterly Target (${tp.active_quarter})`, Value: tp.quarterly_target },
      { Section: "Target Performance", Metric: "Monthly Target (INR)", Value: tp.monthly_target },
      { Section: "Target Performance", Metric: "Actual Achievement (INR)", Value: tp.actual_achievement },
      { Section: "Target Performance", Metric: "Achievement %", Value: tp.achievement_pct },
      { Section: "Target Performance", Metric: "Target Balance (INR)", Value: tp.target_balance },
    ]),
    "Executive Summary"
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      analytics.segment_performance.length
        ? analytics.segment_performance.map((r) => ({
            "Business Segment": r.business_segment,
            Category: r.category,
            Leads: r.leads,
            Enquiries: r.enquiries,
            Quotations: r.quotations,
            Orders: r.orders,
            "Order Value (INR)": r.order_value,
            "Invoiced Value (INR)": r.invoiced_value,
            "Collection (INR)": r.collection,
            "Open Pipeline (INR)": r.open_pipeline,
            "Weighted Pipeline (INR)": r.weighted_pipeline,
            "Period Target (INR)": r.period_target,
            "Achievement %": r.achievement_pct,
            "Target Balance (INR)": r.target_balance,
          }))
        : [{ "Business Segment": "No segment data for filters" }]
    ),
    "By Business Segment"
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      analytics.salesperson_scorecard.length
        ? analytics.salesperson_scorecard.map((r) => ({
            Salesperson: r.salesperson_name,
            Department: r.department,
            Leads: r.leads,
            Enquiries: r.enquiries,
            Quotations: r.quotations,
            Orders: r.orders,
            "Order Value (INR)": r.order_value,
            "Invoiced Value (INR)": r.invoiced_value,
            "Collection (INR)": r.collection,
            "Period Target (INR)": r.period_target,
            "Achievement %": r.achievement_pct,
            "Target Balance (INR)": r.target_balance,
          }))
        : [{ Salesperson: "No salesperson data for filters" }]
    ),
    "By Salesperson"
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      analytics.revenue_type_breakdown.length
        ? analytics.revenue_type_breakdown.map((r) => ({
            "Revenue Type": r.revenue_type,
            Leads: r.leads,
            Enquiries: r.enquiries,
            Orders: r.orders,
            "Order Value (INR)": r.order_value,
            "Invoiced Value (INR)": r.invoiced_value,
            "Collection (INR)": r.collection,
          }))
        : [{ "Revenue Type": "No revenue type data" }]
    ),
    "By Revenue Type"
  );

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

// ============================================================================
// Historical Unclassified Data Inspection & Controlled Correction
// ============================================================================
function listUnclassifiedHistoricalRecords(state) {
  ensureBusinessSegmentsInitialized(state);
  const out = [];
  const pushIfMissing = (entityType, docNoKey, labelKey, rows) => {
    for (const r of rows || []) {
      if (r.deleted_at) continue;
      const hasSeg = Boolean(r.business_segment_id || (r.business_segment && String(r.business_segment).trim()));
      const hasRev = Boolean(r.revenue_type && String(r.revenue_type).trim());
      if (!hasSeg || (entityType !== "lead" && !hasRev)) {
        const cust = r.customer_id ? custById(r.customer_id) : null;
        out.push({
          entity_type: entityType,
          id: r.id,
          doc_no: r[docNoKey] || `#${r.id}`,
          label: r[labelKey] || cust?.name || r[docNoKey] || `#${r.id}`,
          customer_name: cust?.name || r.company_name || r.customer_name || "",
          business_segment: r.business_segment || null,
          business_segment_id: r.business_segment_id || null,
          industry: r.industry || cust?.industry || null,
          revenue_type: r.revenue_type || null,
          created_at: r.created_at || r.order_date || r.invoice_date || null,
        });
      }
    }
  };
  pushIfMissing("lead", "lead_no", "company_name", state.leads);
  pushIfMissing("enquiry", "enquiry_no", "project_name", state.enquiries);
  pushIfMissing("quotation", "quotation_no", "project_name", state.quotations);
  pushIfMissing("order", "order_no", "project_name", state.orders);
  pushIfMissing("invoice", "invoice_no", "notes", state.invoices);
  pushIfMissing("amc", "amc_no", "amc_title", state.amcs);
  pushIfMissing("service_order", "so_no", "project_name", state.serviceOrders);
  return { total: out.length, items: out };
}

function fixHistoricalRecordClassification(payload = {}, ctx = {}) {
  if (!canFixHistoricalClassification(ctx)) {
    return { ok: false, status: 403, detail: "Permission denied: authorized management user required to correct historical classifications." };
  }
  const updates = Array.isArray(payload.updates) ? payload.updates : [payload];
  const collMap = {
    lead: db.leads,
    enquiry: db.enquiries,
    quotation: db.quotations,
    order: db.orders,
    invoice: db.invoices,
    amc: db.amcs,
    service_order: db.serviceOrders,
  };
  const updated = [];
  for (const u of updates) {
    const coll = collMap[String(u.entity_type || "").toLowerCase()];
    if (!coll) return { ok: false, status: 400, detail: `Unsupported entity_type "${u.entity_type}".` };
    const rec = coll.find((x) => Number(x.id) === Number(u.id) && !x.deleted_at);
    if (!rec) return { ok: false, status: 404, detail: `${u.entity_type} #${u.id} not found.` };

    const prev = {
      business_segment_id: rec.business_segment_id || null,
      business_segment: rec.business_segment || null,
      industry: rec.industry || null,
      revenue_type: rec.revenue_type || null,
    };

    if (u.business_segment_id !== undefined || u.business_segment !== undefined) {
      const segRes = resolveSegment(db, { business_segment_id: u.business_segment_id, business_segment: u.business_segment }, { allowInactive: false });
      if (!segRes.ok) return { ok: false, status: 400, detail: segRes.error };
      rec.business_segment_id = segRes.segment.id;
      rec.business_segment = segRes.segment.name;
    }
    if (u.industry !== undefined) rec.industry = String(u.industry || "").trim();
    if (u.revenue_type !== undefined && u.revenue_type !== "") {
      const rt = validateRevenueType(u.revenue_type);
      if (!rt.ok) return { ok: false, status: 400, detail: rt.error };
      rec.revenue_type = rt.value;
    }
    rec.updated_at = new Date().toISOString();
    const nextSnap = {
      business_segment_id: rec.business_segment_id || null,
      business_segment: rec.business_segment || null,
      industry: rec.industry || null,
      revenue_type: rec.revenue_type || null,
    };
    addAudit(
      ctx.user,
      "crm",
      "HISTORICAL_CLASSIFICATION_FIX",
      `${u.entity_type}:${rec.id}`,
      rec.order_no || null,
      prev,
      nextSnap,
      u.reason || payload.reason || "Controlled historical data classification correction",
      ctx.ip
    );
    updated.push({ entity_type: u.entity_type, id: rec.id, ...nextSnap });
  }
  saveNow();
  return { ok: true, updated };
}

module.exports = {
  SEGMENT_CATEGORIES,
  DEFAULT_SEGMENT_CATALOG,
  LEGACY_SEGMENT_ALIASES,
  REVENUE_TYPES,
  MONTH_KEYS,
  FY_MONTH_META,
  createDefaultSegmentSeed,
  ensureBusinessSegmentsInitialized,
  syncActiveSegmentsArray,
  resolveSegment,
  normalizeRevenueType,
  validateRevenueType,
  canManageSegments,
  canManageSalesTargets,
  canFixHistoricalClassification,
  createBusinessSegment,
  updateBusinessSegment,
  toggleBusinessSegmentStatus,
  getCurrentIstDateParts,
  getFyBounds,
  getSalesTargets,
  upsertSalesTargets,
  getSalesTargetRevisions,
  reconcileGranularWithLegacyTargets,
  computeFixedTargetTracker,
  buildSalesPerformanceAnalytics,
  exportSalesPerformanceXlsx,
  listUnclassifiedHistoricalRecords,
  fixHistoricalRecordClassification,
};
