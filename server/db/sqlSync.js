"use strict";

const crypto = require("crypto");
const fs = require("fs");
const { isMssqlEnabled, getPool, closePool, testConnection, query } = require("./mssqlClient");
const { loadMigrationFiles, getAppliedMigrations } = require("./migrator");

let writeQueue = Promise.resolve();
let lastSyncedSnapshotHash = null;
let initializedMssql = false;
let mssqlFallbackToJson = false;
let lastDbError = null;

function serializeSnapshot(state) {
  return JSON.stringify({
    ...state,
    userFyPref: Array.from((state.userFyPref || new Map()).entries()),
    sessions: Array.from((state.sessions || new Map()).entries()),
    vendorSessions: Array.from((state.vendorSessions || new Map()).entries()),
    mfaPending: Array.from((state.mfaPending || new Map()).entries()),
  });
}

async function upsertRow(pool, sqlText, params) {
  const req = pool.request();
  for (const [k, v] of Object.entries(params || {})) {
    req.input(k, v === undefined ? null : v);
  }
  await req.query(sqlText);
}

async function syncRelationalCore(pool, state) {
  for (const [k, v] of Object.entries(state.settings || {})) {
    await upsertRow(
      pool,
      `UPDATE dbo.erp_settings SET setting_value = @val, updated_at = SYSUTCDATETIME() WHERE setting_key = @key;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.erp_settings (setting_key, setting_value) VALUES (@key, @val);`,
      { key: String(k).slice(0, 120), val: typeof v === "string" ? v : JSON.stringify(v) }
    );
  }

  for (const d of state.departments || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.departments SET code=@code, name=@name, data_scope=@scope, commercial_access=@com, is_active=@act WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.departments (id, code, name, data_scope, commercial_access, is_active) VALUES (@id, @code, @name, @scope, @com, @act);`,
      { id: Number(d.id), code: d.code, name: d.name, scope: d.data_scope || "ASSIGNED", com: d.commercial_access ? 1 : 0, act: d.is_active !== false ? 1 : 0 }
    );
  }

  for (const r of state.roles || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.roles SET name=@name, department_id=@deptId, department_code=@deptCode, level=@lvl, is_active=@act, permissions_json=@perms WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.roles (id, name, department_id, department_code, level, is_active, permissions_json) VALUES (@id, @name, @deptId, @deptCode, @lvl, @act, @perms);`,
      {
        id: Number(r.id),
        name: r.name,
        deptId: Number(r.department_id || 1),
        deptCode: r.department || null,
        lvl: r.level || null,
        act: r.is_active !== false ? 1 : 0,
        perms: JSON.stringify(r.permissions || []),
      }
    );
  }

  for (const u of state.users || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.users SET employee_code=@empCode, username=@uname, full_name=@fname, email=@email, department_id=@deptId, role_id=@roleId, password_hash=@pwHash, mfa_enabled=@mfa, must_change_password=@mcp, is_active=@act, last_login_at=@lastLogin WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.users (id, employee_code, username, full_name, email, department_id, role_id, password_hash, mfa_enabled, must_change_password, is_active, last_login_at, created_at) VALUES (@id, @empCode, @uname, @fname, @email, @deptId, @roleId, @pwHash, @mfa, @mcp, @act, @lastLogin, @createdAt);`,
      {
        id: Number(u.id),
        empCode: u.employee_code || `EMP-${u.id}`,
        uname: u.username,
        fname: u.full_name || u.username,
        email: u.email || null,
        deptId: Number(u.department_id || 1),
        roleId: Number(u.role_id || 1),
        pwHash: u.password_hash || "",
        mfa: u.mfa_enabled ? 1 : 0,
        mcp: u.must_change_password ? 1 : 0,
        act: u.is_active !== false ? 1 : 0,
        lastLogin: u.last_login_at || null,
        createdAt: u.created_at || null,
      }
    );
  }

  for (const fy of state.financialYears || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.financial_years SET code=@code, label=@label, start_date=@sd, end_date=@ed, status=@st, is_default=@def, is_current=@cur WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.financial_years (id, code, label, start_date, end_date, status, is_default, is_current) VALUES (@id, @code, @label, @sd, @ed, @st, @def, @cur);`,
      {
        id: Number(fy.id),
        code: fy.code,
        label: fy.label,
        sd: fy.start_date,
        ed: fy.end_date,
        st: fy.status || "OPEN",
        def: fy.is_default ? 1 : 0,
        cur: fy.is_current ? 1 : 0,
      }
    );
  }

  for (const seq of state.documentSequences || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.document_sequences SET doc_type=@dt, financial_year=@fy, prefix=@pfx, next_seq=@ns, padding=@pad, scope=@sc WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.document_sequences (id, doc_type, financial_year, prefix, next_seq, padding, scope) VALUES (@id, @dt, @fy, @pfx, @ns, @pad, @sc);`,
      {
        id: Number(seq.id),
        dt: seq.doc_type,
        fy: seq.financial_year || "2026-27",
        pfx: seq.prefix || "",
        ns: Number(seq.next_seq || 1),
        pad: Number(seq.padding || 4),
        sc: seq.scope || "FY",
      }
    );
  }

  for (const v of state.vendors || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.vendors SET vendor_code=@vc, name=@name, category=@cat, gstin=@gstin, pan=@pan, status=@st, is_active=@act WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.vendors (id, vendor_code, name, category, gstin, pan, status, is_active, created_at) VALUES (@id, @vc, @name, @cat, @gstin, @pan, @st, @act, @ca);`,
      {
        id: Number(v.id),
        vc: v.vendor_code || null,
        name: v.name || "",
        cat: v.category || null,
        gstin: v.gstin || null,
        pan: v.pan || null,
        st: v.status || "ACTIVE",
        act: v.is_active !== false ? 1 : 0,
        ca: v.created_at || null,
      }
    );
  }

  for (const bs of state.businessSegments || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.business_segments SET code=@code, name=@name, category=@cat, description=@desc, display_order=@do, is_active=@act, updated_by=@ub, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.business_segments (id, code, name, category, description, display_order, is_active, created_by, created_at, updated_by, updated_at) VALUES (@id, @code, @name, @cat, @desc, @do, @act, @cb, @ca, @ub, @ua);`,
      {
        id: Number(bs.id),
        code: bs.code,
        name: bs.name,
        cat: bs.category,
        desc: bs.description || null,
        do: Number(bs.display_order || 0),
        act: bs.is_active !== false ? 1 : 0,
        cb: bs.created_by ? Number(bs.created_by) : null,
        ca: bs.created_at || new Date().toISOString(),
        ub: bs.updated_by ? Number(bs.updated_by) : null,
        ua: bs.updated_at || null,
      }
    );
  }

  for (const o of state.orders || []) {
    if (o.deleted_at) continue;
    await upsertRow(
      pool,
      `UPDATE dbo.orders SET order_no=@ono, financial_year=@fy, order_date=@od, customer_id=@cid, enquiry_id=@eqid, quotation_id=@qtid, project_code=@pcode, project_name=@pname, project_location=@ploc, end_customer=@ecust, sales_person_id=@spid, assigned_department=@adept, workflow_type=@wtype, workflow_stage=@wstage, current_department=@cdept, next_department=@ndept, current_responsible_user_id=@cruid, previous_status=@pstat, partial_invoicing_approved=@pinv, requires_advance_payment=@radv, amc_contract_id=@amcid, service_manager_id=@smid, assigned_engineer_id=@aeid, payment_terms=@pterms, delivery_terms=@dterms, remarks=@rem, business_segment_id=@bsid, business_segment=@bseg, industry=@ind, revenue_type=@rtype, business_type=@btype, country=@country, order_type=@otype, order_currency=@ocur, basic_value=@bval, tax_amount=@tamt, freight_charges=@fchg, other_charges=@ochg, discount_amount=@disc, total_order_value=@tot, exchange_rate=@exr, inr_equivalent_value=@inreq, order_value=@oval, customer_po_no=@pono, customer_po_date=@podt, po_currency=@pocur, po_basic_value=@pob, po_tax_amount=@potax, po_other_charges=@poochg, po_discount=@podisc, po_total_value=@potot, po_exchange_rate=@poexr, po_converted_currency=@pocc, po_converted_value=@pocval, delivery_date=@ddt, priority=@pri, status=@st, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.orders (id, order_no, financial_year, order_date, customer_id, enquiry_id, quotation_id, project_code, project_name, project_location, end_customer, sales_person_id, assigned_department, workflow_type, workflow_stage, current_department, next_department, current_responsible_user_id, previous_status, partial_invoicing_approved, requires_advance_payment, amc_contract_id, service_manager_id, assigned_engineer_id, payment_terms, delivery_terms, remarks, business_segment_id, business_segment, industry, revenue_type, business_type, country, order_type, order_currency, basic_value, tax_amount, freight_charges, other_charges, discount_amount, total_order_value, exchange_rate, inr_equivalent_value, order_value, customer_po_no, customer_po_date, po_currency, po_basic_value, po_tax_amount, po_other_charges, po_discount, po_total_value, po_exchange_rate, po_converted_currency, po_converted_value, delivery_date, priority, status, created_at, updated_at) VALUES (@id, @ono, @fy, @od, @cid, @eqid, @qtid, @pcode, @pname, @ploc, @ecust, @spid, @adept, @wtype, @wstage, @cdept, @ndept, @cruid, @pstat, @pinv, @radv, @amcid, @smid, @aeid, @pterms, @dterms, @rem, @bsid, @bseg, @ind, @rtype, @btype, @country, @otype, @ocur, @bval, @tamt, @fchg, @ochg, @disc, @tot, @exr, @inreq, @oval, @pono, @podt, @pocur, @pob, @potax, @poochg, @podisc, @potot, @poexr, @pocc, @pocval, @ddt, @pri, @st, @ca, @ua);`,
      {
        id: Number(o.id),
        ono: o.order_no,
        fy: o.financial_year || null,
        od: o.order_date || null,
        cid: o.customer_id ? Number(o.customer_id) : null,
        eqid: o.enquiry_id ? Number(o.enquiry_id) : null,
        qtid: o.quotation_id ? Number(o.quotation_id) : null,
        pcode: o.project_code || null,
        pname: o.project_name || null,
        ploc: o.project_location || null,
        ecust: o.end_customer || null,
        spid: o.sales_person_id ? Number(o.sales_person_id) : o.sales_owner_id ? Number(o.sales_owner_id) : null,
        adept: o.assigned_department || null,
        wtype: o.workflow_type || null,
        wstage: o.workflow_stage || null,
        cdept: o.current_department || null,
        ndept: o.next_department || null,
        cruid: o.current_responsible_user_id ? Number(o.current_responsible_user_id) : null,
        pstat: o.previous_status || null,
        pinv: o.partial_invoicing_approved ? 1 : 0,
        radv: o.requires_advance_payment ? 1 : 0,
        amcid: o.amc_contract_id ? Number(o.amc_contract_id) : null,
        smid: o.service_manager_id ? Number(o.service_manager_id) : null,
        aeid: o.assigned_engineer_id ? Number(o.assigned_engineer_id) : null,
        pterms: o.payment_terms || null,
        dterms: o.delivery_terms || null,
        rem: o.remarks || null,
        bsid: o.business_segment_id ? Number(o.business_segment_id) : null,
        bseg: o.business_segment || null,
        ind: o.industry || null,
        rtype: o.revenue_type || null,
        btype: o.business_type || null,
        country: o.country || null,
        otype: o.order_type || null,
        ocur: o.order_currency || o.currency || null,
        bval: o.basic_value ?? null,
        tamt: o.tax_amount ?? null,
        fchg: o.freight_charges ?? null,
        ochg: o.other_charges ?? null,
        disc: o.discount_amount ?? null,
        tot: o.total_order_value ?? null,
        exr: o.exchange_rate ?? null,
        inreq: o.inr_equivalent_value ?? null,
        oval: o.order_value ?? null,
        pono: o.customer_po_no || null,
        podt: o.customer_po_date || null,
        pocur: o.po_currency || null,
        pob: o.po_basic_value ?? null,
        potax: o.po_tax_amount ?? null,
        poochg: o.po_other_charges ?? null,
        podisc: o.po_discount ?? null,
        potot: o.po_total_value ?? null,
        poexr: o.po_exchange_rate ?? null,
        pocc: o.po_converted_currency || null,
        pocval: o.po_converted_value ?? null,
        ddt: o.delivery_date || null,
        pri: o.priority || null,
        st: o.status || null,
        ca: o.created_at || null,
        ua: o.updated_at || null,
      }
    );

    for (const it of o.items || []) {
      await upsertRow(
        pool,
        `UPDATE dbo.order_items SET order_id=@oid, line_no=@lno, inventory_item_id=@iid, item_code=@icode, panel_type=@pt, description=@desc, qty=@qty, unit=@unit, unit_price=@up, line_total=@lt WHERE id=@id;
         IF @@ROWCOUNT = 0 INSERT INTO dbo.order_items (id, order_id, line_no, inventory_item_id, item_code, panel_type, description, qty, unit, unit_price, line_total) VALUES (@id, @oid, @lno, @iid, @icode, @pt, @desc, @qty, @unit, @up, @lt);`,
        {
          id: Number(it.id),
          oid: Number(o.id),
          lno: Number(it.line_no || 1),
          iid: it.inventory_item_id ? Number(it.inventory_item_id) : null,
          icode: it.item_code || null,
          pt: it.panel_type || null,
          desc: it.description || "",
          qty: Number(it.qty || 1),
          unit: it.unit || "Nos",
          up: Number(it.unit_price || 0),
          lt: Number(it.line_total ?? Number(it.qty || 1) * Number(it.unit_price || 0)),
        }
      );
    }
  }

  for (const pd of state.orderPoDocuments || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.order_po_documents SET order_id=@oid, document_id=@did, original_filename=@fn, mime_type=@mt, file_size=@fs, rel_path=@rp, sha256=@sha, uploaded_by=@ub, uploaded_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.order_po_documents (id, order_id, document_id, original_filename, mime_type, file_size, rel_path, sha256, uploaded_by, uploaded_at) VALUES (@id, @oid, @did, @fn, @mt, @fs, @rp, @sha, @ub, @ua);`,
      {
        id: Number(pd.id),
        oid: Number(pd.order_id),
        did: pd.document_id ? Number(pd.document_id) : null,
        fn: pd.original_filename || "po-doc",
        mt: pd.mime_type || null,
        fs: pd.file_size ?? null,
        rp: pd.rel_path || "",
        sha: pd.sha256 || null,
        ub: pd.uploaded_by ? Number(pd.uploaded_by) : null,
        ua: pd.uploaded_at || new Date().toISOString(),
      }
    );
  }

  for (const sd of state.orderSupportingDocuments || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.order_supporting_documents SET order_id=@oid, module_stage=@ms, doc_category=@cat, title=@tit, original_filename=@fn, mime_type=@mt, file_size=@fs, rel_path=@rp, sha256=@sha, remarks=@rem, uploaded_by=@ub, uploaded_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.order_supporting_documents (id, order_id, module_stage, doc_category, title, original_filename, mime_type, file_size, rel_path, sha256, remarks, uploaded_by, uploaded_at) VALUES (@id, @oid, @ms, @cat, @tit, @fn, @mt, @fs, @rp, @sha, @rem, @ub, @ua);`,
      {
        id: Number(sd.id),
        oid: Number(sd.order_id),
        ms: sd.module_stage || null,
        cat: sd.doc_category || null,
        tit: sd.title || sd.original_filename || null,
        fn: sd.original_filename || "document",
        mt: sd.mime_type || null,
        fs: sd.file_size ?? null,
        rp: sd.rel_path || "",
        sha: sd.sha256 || null,
        rem: sd.remarks || null,
        ub: sd.uploaded_by ? Number(sd.uploaded_by) : null,
        ua: sd.uploaded_at || new Date().toISOString(),
      }
    );
  }

  for (const resv of state.orderStockReservations || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.order_stock_reservations SET order_id=@oid, order_item_id=@oiid, inventory_item_id=@iid, item_code=@icode, required_qty=@rqty, reserved_qty=@resqty, dispatched_qty=@dqty, status=@st, reserved_by=@rby, reserved_at=@rat, released_at=@relat, remarks=@rem WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.order_stock_reservations (id, order_id, order_item_id, inventory_item_id, item_code, required_qty, reserved_qty, dispatched_qty, status, reserved_by, reserved_at, released_at, remarks) VALUES (@id, @oid, @oiid, @iid, @icode, @rqty, @resqty, @dqty, @st, @rby, @rat, @relat, @rem);`,
      {
        id: Number(resv.id),
        oid: Number(resv.order_id),
        oiid: resv.order_item_id ? Number(resv.order_item_id) : null,
        iid: Number(resv.inventory_item_id),
        icode: resv.item_code || null,
        rqty: Number(resv.required_qty || 0),
        resqty: Number(resv.reserved_qty || 0),
        dqty: Number(resv.dispatched_qty || 0),
        st: resv.status || "RESERVED",
        rby: resv.reserved_by ? Number(resv.reserved_by) : null,
        rat: resv.reserved_at || new Date().toISOString(),
        relat: resv.released_at || null,
        rem: resv.remarks || null,
      }
    );
  }

  for (const wh of (state.orderWorkflowHistory || []).slice(0, 200)) {
    await upsertRow(
      pool,
      `IF NOT EXISTS (SELECT 1 FROM dbo.order_workflow_history WHERE id = @id)
       INSERT INTO dbo.order_workflow_history (id, order_id, order_no, from_stage, to_stage, from_department, to_department, action, actor_user_id, actor_name, actor_department, is_override, remarks, created_at)
       VALUES (@id, @oid, @ono, @fs, @ts, @fd, @td, @act, @auid, @aname, @adept, @ovr, @rem, @ca);`,
      {
        id: Number(wh.id),
        oid: Number(wh.order_id),
        ono: wh.order_no || null,
        fs: wh.from_stage || null,
        ts: wh.to_stage || "",
        fd: wh.from_department || null,
        td: wh.to_department || null,
        act: wh.action || "TRANSITION",
        auid: wh.actor_user_id ? Number(wh.actor_user_id) : null,
        aname: wh.actor_name || null,
        adept: wh.actor_department || null,
        ovr: wh.is_override ? 1 : 0,
        rem: wh.remarks || null,
        ca: wh.created_at || new Date().toISOString(),
      }
    );
  }

  for (const pr of state.purchaseRequisitions || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.purchase_requisitions SET pr_no=@prno, order_id=@oid, order_no=@ono, requested_by=@rby, department_code=@dc, workflow_stage=@ws, status=@st, priority=@pri, needed_by=@nb, remarks=@rem, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.purchase_requisitions (id, pr_no, order_id, order_no, requested_by, department_code, workflow_stage, status, priority, needed_by, remarks, created_at, updated_at) VALUES (@id, @prno, @oid, @ono, @rby, @dc, @ws, @st, @pri, @nb, @rem, @ca, @ua);`,
      {
        id: Number(pr.id),
        prno: pr.pr_no,
        oid: pr.order_id ? Number(pr.order_id) : null,
        ono: pr.order_no || null,
        rby: pr.requested_by ? Number(pr.requested_by) : null,
        dc: pr.department_code || "STR",
        ws: pr.workflow_stage || null,
        st: pr.status || "OPEN",
        pri: pr.priority || "NORMAL",
        nb: pr.needed_by || null,
        rem: pr.remarks || null,
        ca: pr.created_at || new Date().toISOString(),
        ua: pr.updated_at || null,
      }
    );
    for (const pri of pr.items || []) {
      if (!pri.id) continue;
      await upsertRow(
        pool,
        `UPDATE dbo.purchase_requisition_items SET pr_id=@prid, order_id=@oid, order_item_id=@oiid, inventory_item_id=@iid, item_code=@icode, description=@desc, required_qty=@rqty, shortage_qty=@sqty, ordered_qty=@oqty, received_qty=@recqty, unit=@unit WHERE id=@id;
         IF @@ROWCOUNT = 0 INSERT INTO dbo.purchase_requisition_items (id, pr_id, order_id, order_item_id, inventory_item_id, item_code, description, required_qty, shortage_qty, ordered_qty, received_qty, unit) VALUES (@id, @prid, @oid, @oiid, @iid, @icode, @desc, @rqty, @sqty, @oqty, @recqty, @unit);`,
        {
          id: Number(pri.id),
          prid: Number(pr.id),
          oid: pr.order_id ? Number(pr.order_id) : null,
          oiid: pri.order_item_id ? Number(pri.order_item_id) : null,
          iid: pri.inventory_item_id ? Number(pri.inventory_item_id) : null,
          icode: pri.item_code || null,
          desc: pri.description || "",
          rqty: Number(pri.required_qty || pri.qty || 0),
          sqty: Number(pri.shortage_qty || pri.qty || 0),
          oqty: Number(pri.ordered_qty || 0),
          recqty: Number(pri.received_qty || 0),
          unit: pri.unit || "Nos",
        }
      );
    }
  }

  for (const po of state.purchaseOrders || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.purchase_orders SET po_no=@pono, vendor_id=@vid, order_id=@oid, po_date=@pdt, total_amount=@tot, status=@st, workflow_stage=@ws, pr_id=@prid, vendor_name=@vn, remarks=@rem, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.purchase_orders (id, po_no, vendor_id, order_id, po_date, total_amount, status, workflow_stage, pr_id, vendor_name, remarks, created_at, updated_at) VALUES (@id, @pono, @vid, @oid, @pdt, @tot, @st, @ws, @prid, @vn, @rem, @ca, @ua);`,
      {
        id: Number(po.id),
        pono: po.po_no,
        vid: po.vendor_id ? Number(po.vendor_id) : null,
        oid: po.order_id ? Number(po.order_id) : null,
        pdt: po.po_date || null,
        tot: Number(po.total_amount || 0),
        st: po.status || "DRAFT",
        ws: po.workflow_stage || null,
        prid: po.pr_id ? Number(po.pr_id) : null,
        vn: po.vendor_name || null,
        rem: po.remarks || null,
        ca: po.created_at || new Date().toISOString(),
        ua: po.updated_at || null,
      }
    );
  }

  for (const g of state.grns || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.grns SET grn_no=@gno, po_id=@pid, po_no=@pono, order_id=@oid, vendor_id=@vid, receipt_date=@rdt, challan_no=@cno, supplier_invoice_no=@sino, inspection_status=@ist, posted_to_inventory=@pti, received_by=@rby, remarks=@rem WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.grns (id, grn_no, po_id, po_no, order_id, vendor_id, receipt_date, challan_no, supplier_invoice_no, inspection_status, posted_to_inventory, received_by, remarks, created_at) VALUES (@id, @gno, @pid, @pono, @oid, @vid, @rdt, @cno, @sino, @ist, @pti, @rby, @rem, @ca);`,
      {
        id: Number(g.id),
        gno: g.grn_no,
        pid: Number(g.po_id),
        pono: g.po_no || null,
        oid: g.order_id ? Number(g.order_id) : null,
        vid: g.vendor_id ? Number(g.vendor_id) : null,
        rdt: g.receipt_date || g.grn_date || new Date().toISOString().slice(0, 10),
        cno: g.challan_no || null,
        sino: g.supplier_invoice_no || null,
        ist: g.inspection_status || "ACCEPTED",
        pti: g.posted_to_inventory ? 1 : 0,
        rby: g.received_by ? Number(g.received_by) : null,
        rem: g.remarks || null,
        ca: g.created_at || new Date().toISOString(),
      }
    );
    for (const gi of g.items || []) {
      if (!gi.id) continue;
      await upsertRow(
        pool,
        `UPDATE dbo.grn_items SET grn_id=@gid, po_id=@pid, order_id=@oid, inventory_item_id=@iid, item_code=@icode, description=@desc, ordered_qty=@oqty, received_qty=@rqty, accepted_qty=@aqty, rejected_qty=@rejqty, pending_qty=@pqty, unit=@unit WHERE id=@id;
         IF @@ROWCOUNT = 0 INSERT INTO dbo.grn_items (id, grn_id, po_id, order_id, inventory_item_id, item_code, description, ordered_qty, received_qty, accepted_qty, rejected_qty, pending_qty, unit) VALUES (@id, @gid, @pid, @oid, @iid, @icode, @desc, @oqty, @rqty, @aqty, @rejqty, @pqty, @unit);`,
        {
          id: Number(gi.id),
          gid: Number(g.id),
          pid: g.po_id ? Number(g.po_id) : null,
          oid: g.order_id ? Number(g.order_id) : null,
          iid: gi.inventory_item_id ? Number(gi.inventory_item_id) : null,
          icode: gi.item_code || null,
          desc: gi.description || null,
          oqty: Number(gi.ordered_qty || 0),
          rqty: Number(gi.received_qty || 0),
          aqty: Number(gi.accepted_qty ?? gi.received_qty ?? 0),
          rejqty: Number(gi.rejected_qty || 0),
          pqty: Number(gi.pending_qty || 0),
          unit: gi.unit || "Nos",
        }
      );
    }
  }

  for (const inv of state.invoices || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.invoices SET invoice_no=@ino, order_id=@oid, service_order_id=@soid, customer_id=@cid, amc_contract_id=@amcid, billing_schedule_id=@bsid, business_segment_id=@bsid2, business_segment=@bseg, industry=@ind, revenue_type=@rtype, invoice_date=@idt, due_date=@ddt, currency=@cur, subtotal=@sub, tax_amount=@tax, grand_total=@tot, paid_amount=@paid, status=@st, workflow_status=@ws, sent_to_customer_at=@sent WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.invoices (id, invoice_no, order_id, service_order_id, customer_id, amc_contract_id, billing_schedule_id, business_segment_id, business_segment, industry, revenue_type, invoice_date, due_date, currency, subtotal, tax_amount, grand_total, paid_amount, status, workflow_status, sent_to_customer_at, created_by, created_at) VALUES (@id, @ino, @oid, @soid, @cid, @amcid, @bsid, @bsid2, @bseg, @ind, @rtype, @idt, @ddt, @cur, @sub, @tax, @tot, @paid, @st, @ws, @sent, @cby, @ca);`,
      {
        id: Number(inv.id),
        ino: inv.invoice_no,
        oid: inv.order_id ? Number(inv.order_id) : null,
        soid: inv.service_order_id ? Number(inv.service_order_id) : null,
        cid: inv.customer_id ? Number(inv.customer_id) : null,
        amcid: inv.amc_contract_id ? Number(inv.amc_contract_id) : null,
        bsid: inv.billing_schedule_id ? Number(inv.billing_schedule_id) : null,
        bsid2: inv.business_segment_id ? Number(inv.business_segment_id) : null,
        bseg: inv.business_segment || null,
        ind: inv.industry || null,
        rtype: inv.revenue_type || null,
        idt: inv.invoice_date || null,
        ddt: inv.due_date || null,
        cur: inv.currency || "INR",
        sub: Number(inv.subtotal || 0),
        tax: Number(inv.tax_amount || 0),
        tot: Number(inv.grand_total || 0),
        paid: Number(inv.paid_amount || 0),
        st: inv.status || "UNPAID",
        ws: inv.workflow_status || null,
        sent: inv.sent_to_customer_at || null,
        cby: inv.created_by ? Number(inv.created_by) : null,
        ca: inv.created_at || new Date().toISOString(),
      }
    );
  }

  for (const dn of state.dispatchNotes || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.dispatch_notes SET dn_no=@dno, order_id=@oid, dispatch_date=@ddt, challan_no=@cno, eway_bill_no=@ewb, transporter=@tr, vehicle_no=@veh, lr_no=@lr, status=@st, stock_deducted=@sd WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.dispatch_notes (id, dn_no, order_id, dispatch_date, challan_no, eway_bill_no, transporter, vehicle_no, lr_no, status, stock_deducted, created_by, created_at) VALUES (@id, @dno, @oid, @ddt, @cno, @ewb, @tr, @veh, @lr, @st, @sd, @cby, @ca);`,
      {
        id: Number(dn.id),
        dno: dn.dn_no,
        oid: Number(dn.order_id || 0),
        ddt: dn.dispatch_date || null,
        cno: dn.challan_no || null,
        ewb: dn.eway_bill_no || null,
        tr: dn.transporter || null,
        veh: dn.vehicle_no || null,
        lr: dn.lr_no || null,
        st: dn.status || "DISPATCHED",
        sd: dn.stock_deducted ? 1 : 0,
        cby: dn.created_by ? Number(dn.created_by) : null,
        ca: dn.created_at || new Date().toISOString(),
      }
    );
    for (const di of dn.items || []) {
      if (!di.id) continue;
      await upsertRow(
        pool,
        `UPDATE dbo.dispatch_items SET dispatch_id=@did, order_id=@oid, order_item_id=@oiid, inventory_item_id=@iid, item_code=@icode, description=@desc, dispatched_qty=@dqty WHERE id=@id;
         IF @@ROWCOUNT = 0 INSERT INTO dbo.dispatch_items (id, dispatch_id, order_id, order_item_id, inventory_item_id, item_code, description, dispatched_qty) VALUES (@id, @did, @oid, @oiid, @iid, @icode, @desc, @dqty);`,
        {
          id: Number(di.id),
          did: Number(dn.id),
          oid: Number(dn.order_id || 0),
          oiid: di.order_item_id ? Number(di.order_item_id) : null,
          iid: di.inventory_item_id ? Number(di.inventory_item_id) : null,
          icode: di.item_code || null,
          desc: di.description || null,
          dqty: Number(di.dispatched_qty ?? di.qty ?? 0),
        }
      );
    }
  }

  for (const amc of state.amcs || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.amc_contracts SET amc_no=@ano, order_id=@oid, customer_id=@cid, business_segment_id=@bsid, business_segment=@bseg, industry=@ind, revenue_type=@rtype, project_code=@pcode, site_location=@loc, start_date=@sd, end_date=@ed, frequency=@freq, planned_visits=@pv, completed_visits=@cv, contract_value=@val, currency=@cur, payment_terms=@pt, sla=@sla, scope_text=@sc, exclusions_text=@ex, service_manager_id=@smid, assigned_engineer_id=@aeid, status=@st, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.amc_contracts (id, amc_no, order_id, customer_id, business_segment_id, business_segment, industry, revenue_type, project_code, site_location, start_date, end_date, frequency, planned_visits, completed_visits, contract_value, currency, payment_terms, sla, scope_text, exclusions_text, service_manager_id, assigned_engineer_id, status, created_at, updated_at) VALUES (@id, @ano, @oid, @cid, @bsid, @bseg, @ind, @rtype, @pcode, @loc, @sd, @ed, @freq, @pv, @cv, @val, @cur, @pt, @sla, @sc, @ex, @smid, @aeid, @st, @ca, @ua);`,
      {
        id: Number(amc.id),
        ano: amc.amc_no,
        oid: amc.order_id ? Number(amc.order_id) : null,
        cid: amc.customer_id ? Number(amc.customer_id) : null,
        bsid: amc.business_segment_id ? Number(amc.business_segment_id) : null,
        bseg: amc.business_segment || null,
        ind: amc.industry || null,
        rtype: amc.revenue_type || null,
        pcode: amc.project_code || null,
        loc: amc.site_location || null,
        sd: amc.start_date || null,
        ed: amc.end_date || null,
        freq: amc.frequency || amc.visit_frequency || null,
        pv: Number(amc.planned_visits || 0),
        cv: Number(amc.completed_visits || 0),
        val: Number(amc.contract_value || amc.value || 0),
        cur: amc.currency || "INR",
        pt: amc.payment_terms || null,
        sla: amc.sla || null,
        sc: amc.scope || amc.scope_text || null,
        ex: amc.exclusions || amc.exclusions_text || null,
        smid: amc.service_manager_id ? Number(amc.service_manager_id) : null,
        aeid: amc.assigned_engineer_id ? Number(amc.assigned_engineer_id) : null,
        st: amc.status || "ACTIVE",
        ca: amc.created_at || new Date().toISOString(),
        ua: amc.updated_at || null,
      }
    );
  }

  for (const v of state.amcServiceVisits || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.amc_service_visits SET amc_contract_id=@acid, order_id=@oid, visit_no=@vno, visit_type=@vt, scheduled_date=@sd, completed_date=@cd, engineer_id=@eid, engineer_name=@en, status=@st, technician_notes=@tn, mom_summary=@mom, report_filename=@rf WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.amc_service_visits (id, amc_contract_id, order_id, visit_no, visit_type, scheduled_date, completed_date, engineer_id, engineer_name, status, technician_notes, mom_summary, report_filename, created_at) VALUES (@id, @acid, @oid, @vno, @vt, @sd, @cd, @eid, @en, @st, @tn, @mom, @rf, @ca);`,
      {
        id: Number(v.id),
        acid: Number(v.amc_contract_id),
        oid: v.order_id ? Number(v.order_id) : null,
        vno: v.visit_no,
        vt: v.visit_type || "PM",
        sd: v.scheduled_date || null,
        cd: v.completed_date || null,
        eid: v.engineer_id ? Number(v.engineer_id) : null,
        en: v.engineer_name || null,
        st: v.status || "SCHEDULED",
        tn: v.technician_notes || null,
        mom: v.mom_summary || null,
        rf: v.report_filename || null,
        ca: v.created_at || new Date().toISOString(),
      }
    );
  }

  for (const bs of state.amcBillingSchedules || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.amc_billing_schedules SET amc_contract_id=@acid, order_id=@oid, milestone_no=@mno, milestone_label=@ml, due_date=@dd, amount=@amt, currency=@cur, status=@st, invoice_id=@iid, invoice_no=@ino, triggered_at=@ta WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.amc_billing_schedules (id, amc_contract_id, order_id, milestone_no, milestone_label, due_date, amount, currency, status, invoice_id, invoice_no, triggered_at, created_at) VALUES (@id, @acid, @oid, @mno, @ml, @dd, @amt, @cur, @st, @iid, @ino, @ta, @ca);`,
      {
        id: Number(bs.id),
        acid: Number(bs.amc_contract_id),
        oid: bs.order_id ? Number(bs.order_id) : null,
        mno: Number(bs.milestone_no || 1),
        ml: bs.milestone_label || "Milestone",
        dd: bs.due_date || null,
        amt: Number(bs.amount || 0),
        cur: bs.currency || "INR",
        st: bs.status || "PENDING",
        iid: bs.invoice_id ? Number(bs.invoice_id) : null,
        ino: bs.invoice_no || null,
        ta: bs.triggered_at || null,
        ca: bs.created_at || new Date().toISOString(),
      }
    );
  }

  for (const n of (state.notifications || []).slice(0, 100)) {
    await upsertRow(
      pool,
      `UPDATE dbo.notifications SET is_read=@ir, read_at=@ra WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.notifications (id, created_at, severity, module, event, title, body, link_path, target_department, target_user_id, order_id, is_read, read_at) VALUES (@id, @ca, @sev, @mod, @ev, @tit, @body, @lp, @td, @tuid, @oid, @ir, @ra);`,
      {
        id: Number(n.id),
        ca: n.created_at || new Date().toISOString(),
        sev: n.severity || "INFO",
        mod: n.module || "orders",
        ev: n.event || "NOTIFY",
        tit: String(n.title || "Notification").slice(0, 260),
        body: n.body || null,
        lp: n.link_path || null,
        td: n.target_department || null,
        tuid: n.target_user_id ? Number(n.target_user_id) : null,
        oid: n.order_id ? Number(n.order_id) : null,
        ir: n.is_read ? 1 : 0,
        ra: n.read_at || null,
      }
    );
  }

  for (const va of state.vendorApplications || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.vendor_applications SET application_no=@appNo, tracking_token=@tok, company_name=@comp, business_type=@bt, status=@st, vendor_id=@vid, vendor_code=@vcode, vendor_category=@vcat, submitted_at=@sa, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.vendor_applications (id, application_no, tracking_token, company_name, business_type, status, vendor_id, vendor_code, vendor_category, submitted_at, updated_at) VALUES (@id, @appNo, @tok, @comp, @bt, @st, @vid, @vcode, @vcat, @sa, @ua);`,
      {
        id: Number(va.id),
        appNo: va.application_no,
        tok: va.tracking_token || null,
        comp: va.company_name || "",
        bt: va.business_type || null,
        st: va.status || "DRAFT",
        vid: va.vendor_id ? Number(va.vendor_id) : null,
        vcode: va.vendor_code || null,
        vcat: va.vendor_category || null,
        sa: va.submitted_at || null,
        ua: va.updated_at || null,
      }
    );
  }

  for (const vi of state.vendorInvoices || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.vendor_invoices SET erp_invoice_ref=@ref, vendor_id=@vid, vendor_code=@vc, vendor_name=@vn, invoice_number=@ino, invoice_date=@idt, po_number=@po, project_name=@prj, basic_amount=@ba, cgst=@cg, sgst=@sg, igst=@ig, other_charges=@oc, tds_amount=@tds, total_amount=@tot, paid_amount=@paid, status=@st WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.vendor_invoices (id, erp_invoice_ref, vendor_id, vendor_code, vendor_name, invoice_number, invoice_date, po_number, project_name, basic_amount, cgst, sgst, igst, other_charges, tds_amount, total_amount, paid_amount, status, created_at) VALUES (@id, @ref, @vid, @vc, @vn, @ino, @idt, @po, @prj, @ba, @cg, @sg, @ig, @oc, @tds, @tot, @paid, @st, @ca);`,
      {
        id: Number(vi.id),
        ref: vi.erp_invoice_ref,
        vid: Number(vi.vendor_id),
        vc: vi.vendor_code || null,
        vn: vi.vendor_name || null,
        ino: vi.invoice_number,
        idt: vi.invoice_date,
        po: vi.po_number || null,
        prj: vi.project_name || null,
        ba: Number(vi.basic_amount || 0),
        cg: Number(vi.cgst || 0),
        sg: Number(vi.sgst || 0),
        ig: Number(vi.igst || 0),
        oc: Number(vi.other_charges || 0),
        tds: Number(vi.tds_amount || 0),
        tot: Number(vi.total_amount || 0),
        paid: Number(vi.paid_amount || 0),
        st: vi.status,
        ca: vi.created_at || new Date().toISOString(),
      }
    );
  }

  for (const vp of state.vendorPayments || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.vendor_payments SET payment_ref=@pref, vendor_id=@vid, invoice_id=@iid, amount=@amt, tds_deducted=@tds, payment_date=@pd, utr_reference=@utr, status=@st, created_by_user_id=@cby, approved_by_user_id=@aby WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.vendor_payments (id, payment_ref, vendor_id, invoice_id, amount, tds_deducted, payment_date, utr_reference, status, created_by_user_id, approved_by_user_id, created_at) VALUES (@id, @pref, @vid, @iid, @amt, @tds, @pd, @utr, @st, @cby, @aby, @ca);`,
      {
        id: Number(vp.id),
        pref: vp.payment_ref,
        vid: Number(vp.vendor_id),
        iid: Number(vp.invoice_id),
        amt: Number(vp.amount || 0),
        tds: Number(vp.tds_deducted || 0),
        pd: vp.payment_date || null,
        utr: vp.utr_reference || null,
        st: vp.status,
        cby: vp.created_by_user_id ? Number(vp.created_by_user_id) : null,
        aby: vp.approved_by_user_id ? Number(vp.approved_by_user_id) : null,
        ca: vp.created_at || new Date().toISOString(),
      }
    );
  }

  for (const tpl of state.emailTemplates || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.email_templates SET name=@name, subject=@subj, body=@body, enabled=@en WHERE event_key=@ek;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.email_templates (event_key, name, subject, body, enabled) VALUES (@ek, @name, @subj, @body, @en);`,
      {
        ek: tpl.event_key,
        name: tpl.name || tpl.event_key,
        subj: tpl.subject || "",
        body: tpl.body || "",
        en: tpl.enabled !== false ? 1 : 0,
      }
    );
  }

  for (const a of (state.auditLogs || []).slice(0, 50)) {
    await upsertRow(
      pool,
      `IF NOT EXISTS (SELECT 1 FROM dbo.audit_logs WHERE id = @id)
       INSERT INTO dbo.audit_logs (id, created_at, username, department, module, event_type, record_id, order_no, ip_address, remarks, prev_hash, entry_hash)
       VALUES (@id, @ca, @un, @dept, @mod, @ev, @rid, @ono, @ip, @rem, @ph, @eh);`,
      {
        id: Number(a.id),
        ca: a.created_at,
        un: a.username || null,
        dept: a.department || null,
        mod: a.module,
        ev: a.event_type,
        rid: a.record_id ? String(a.record_id) : null,
        ono: a.order_no || null,
        ip: a.ip_address || null,
        rem: a.remarks || null,
        ph: a.prev_hash || null,
        eh: a.entry_hash || null,
      }
    );
  }

  for (const wo of state.manufacturingWorkOrders || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.manufacturing_work_orders SET work_order_no=@wno, order_id=@oid, order_no=@ono, bom_id=@bid, bom_no=@bno, order_item_id=@oiid, item_code=@ic, product_name=@pn, product_model=@pm, planned_qty=@pq, produced_qty=@prq, qa_approved_qty=@qq, fg_transferred_qty=@fgq, scrapped_qty=@sq, batch_count=@bc, status=@st, workflow_stage=@ws, target_date=@td, started_at=@sa, completed_at=@ca2, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.manufacturing_work_orders (id, work_order_no, order_id, order_no, bom_id, bom_no, order_item_id, item_code, product_name, product_model, planned_qty, produced_qty, qa_approved_qty, fg_transferred_qty, scrapped_qty, batch_count, status, workflow_stage, target_date, started_at, completed_at, created_by, remarks, created_at, updated_at) VALUES (@id, @wno, @oid, @ono, @bid, @bno, @oiid, @ic, @pn, @pm, @pq, @prq, @qq, @fgq, @sq, @bc, @st, @ws, @td, @sa, @ca2, @cby, @rem, @ca, @ua);`,
      {
        id: Number(wo.id),
        wno: wo.work_order_no,
        oid: Number(wo.order_id || 0),
        ono: wo.order_no || null,
        bid: wo.bom_id ? Number(wo.bom_id) : null,
        bno: wo.bom_no || null,
        oiid: wo.order_item_id ? Number(wo.order_item_id) : null,
        ic: wo.item_code || null,
        pn: String(wo.product_name || "Finished Product").slice(0, 300),
        pm: wo.product_model || null,
        pq: Number(wo.planned_qty || 0),
        prq: Number(wo.produced_qty || 0),
        qq: Number(wo.qa_approved_qty || 0),
        fgq: Number(wo.fg_transferred_qty || 0),
        sq: Number(wo.scrapped_qty || 0),
        bc: Number(wo.batch_count || 0),
        st: wo.status || "PLANNED",
        ws: wo.workflow_stage || null,
        td: wo.target_date || null,
        sa: wo.started_at || null,
        ca2: wo.completed_at || null,
        cby: wo.created_by ? Number(wo.created_by) : null,
        rem: wo.remarks || null,
        ca: wo.created_at || new Date().toISOString(),
        ua: wo.updated_at || null,
      }
    );
  }

  for (const psa of state.poSoAllocations || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.po_so_allocations SET po_id=@pid, po_no=@pno, vendor_id=@vid, vendor_name=@vn, pr_id=@prid, pr_no=@prno, order_id=@oid, so_no=@sono, work_order_id=@woid, work_order_no=@wono, item_code=@ic, material_description=@md, required_qty=@rq, available_stock=@av, shortage_qty=@sh, allocated_qty=@aq, received_qty=@rcq, pending_qty=@pq, unit=@un, unit_rate=@ur, total_value=@tv, status=@st, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.po_so_allocations (id, po_id, po_no, po_date, expected_delivery_date, vendor_id, vendor_name, pr_id, pr_no, order_id, so_no, work_order_id, work_order_no, inventory_item_id, item_code, material_description, required_qty, available_stock, shortage_qty, allocated_qty, received_qty, pending_qty, unit, unit_rate, total_value, status, remarks, created_at, updated_at) VALUES (@id, @pid, @pno, @pd, @edd, @vid, @vn, @prid, @prno, @oid, @sono, @woid, @wono, @iid, @ic, @md, @rq, @av, @sh, @aq, @rcq, @pq, @un, @ur, @tv, @st, @rem, @ca, @ua);`,
      {
        id: Number(psa.id),
        pid: Number(psa.po_id),
        pno: psa.po_no || "",
        pd: psa.po_date || null,
        edd: psa.expected_delivery_date || null,
        vid: psa.vendor_id ? Number(psa.vendor_id) : null,
        vn: psa.vendor_name || null,
        prid: psa.pr_id ? Number(psa.pr_id) : null,
        prno: psa.pr_no || null,
        oid: Number(psa.order_id),
        sono: psa.so_no || "",
        woid: psa.work_order_id ? Number(psa.work_order_id) : null,
        wono: psa.work_order_no || null,
        iid: psa.inventory_item_id ? Number(psa.inventory_item_id) : null,
        ic: psa.item_code || null,
        md: String(psa.material_description || "Material").slice(0, 400),
        rq: Number(psa.required_qty || 0),
        av: Number(psa.available_stock || 0),
        sh: Number(psa.shortage_qty || 0),
        aq: Number(psa.allocated_qty || 0),
        rcq: Number(psa.received_qty || 0),
        pq: Number(psa.pending_qty || 0),
        un: psa.unit || "Nos",
        ur: Number(psa.unit_rate || 0),
        tv: Number(psa.total_value || 0),
        st: psa.status || "OPEN",
        rem: psa.remarks || null,
        ca: psa.created_at || new Date().toISOString(),
        ua: psa.updated_at || null,
      }
    );
  }

  for (const ps of state.productSerials || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.product_serials SET serial_no=@sn, work_order_id=@woid, batch_id=@bid, fgr_id=@fgrid, order_id=@oid, status=@st, dispatch_id=@did, dn_no=@dnno, invoice_id=@iid, invoice_no=@ino, warranty_cert_id=@wcid, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.product_serials (id, serial_no, inventory_item_id, item_code, product_name, product_model, work_order_id, work_order_no, batch_id, batch_no, fgr_id, fgr_no, order_id, order_no, customer_id, status, dispatch_id, dn_no, invoice_id, invoice_no, warranty_cert_id, remarks, created_by, created_at, updated_at) VALUES (@id, @sn, @inid, @ic, @pn, @pm, @woid, @wono, @bid, @bno, @fgrid, @fgrno, @oid, @ono, @cid, @st, @did, @dnno, @iid, @ino, @wcid, @rem, @cby, @ca, @ua);`,
      {
        id: Number(ps.id),
        sn: ps.serial_no,
        inid: ps.inventory_item_id ? Number(ps.inventory_item_id) : null,
        ic: ps.item_code || null,
        pn: String(ps.product_name || "Finished Product").slice(0, 300),
        pm: ps.product_model || null,
        woid: ps.work_order_id ? Number(ps.work_order_id) : null,
        wono: ps.work_order_no || null,
        bid: ps.batch_id ? Number(ps.batch_id) : null,
        bno: ps.batch_no || null,
        fgrid: ps.fgr_id ? Number(ps.fgr_id) : null,
        fgrno: ps.fgr_no || null,
        oid: ps.order_id ? Number(ps.order_id) : null,
        ono: ps.order_no || null,
        cid: ps.customer_id ? Number(ps.customer_id) : null,
        st: ps.status || "PRODUCED",
        did: ps.dispatch_id ? Number(ps.dispatch_id) : null,
        dnno: ps.dn_no || null,
        iid: ps.invoice_id ? Number(ps.invoice_id) : null,
        ino: ps.invoice_no || null,
        wcid: ps.warranty_cert_id ? Number(ps.warranty_cert_id) : null,
        rem: ps.remarks || null,
        cby: ps.created_by ? Number(ps.created_by) : null,
        ca: ps.created_at || new Date().toISOString(),
        ua: ps.updated_at || null,
      }
    );
  }

  for (const wc of state.warrantyCertificates || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.warranty_certificates SET is_latest=@il, status=@st, warranty_start_date=@wsd, warranty_expiry_date=@wed, dispatch_id=@did, dn_no=@dnno, invoice_id=@iid, invoice_no=@ino, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.warranty_certificates (id, certificate_no, revision_no, parent_certificate_id, revision_reason, is_latest, order_id, so_no, customer_po_no, customer_id, customer_name, project_name, work_order_id, work_order_no, bom_id, product_name, product_model, product_serial_id, product_serial_no, invoice_id, invoice_no, invoice_date, dispatch_id, dn_no, dispatch_date, start_policy, warranty_start_date, warranty_period_months, warranty_expiry_date, terms_conditions, authorized_signatory, components_json, status, generated_by, generated_at, created_at, updated_at) VALUES (@id, @cno, @rev, @pcid, @rr, @il, @oid, @sono, @cpo, @cid, @cname, @pname, @woid, @wono, @bid, @prn, @prm, @psid, @psno, @iid, @ino, @idt, @did, @dnno, @ddt, @sp, @wsd, @wpm, @wed, @tc, @asig, @comp, @st, @gby, @gat, @ca, @ua);`,
      {
        id: Number(wc.id),
        cno: wc.certificate_no,
        rev: Number(wc.revision_no || 0),
        pcid: wc.parent_certificate_id ? Number(wc.parent_certificate_id) : null,
        rr: wc.revision_reason || null,
        il: wc.is_latest !== false ? 1 : 0,
        oid: wc.order_id ? Number(wc.order_id) : null,
        sono: wc.so_no || null,
        cpo: wc.customer_po_no || null,
        cid: wc.customer_id ? Number(wc.customer_id) : null,
        cname: wc.customer_name || null,
        pname: wc.project_name || null,
        woid: wc.work_order_id ? Number(wc.work_order_id) : null,
        wono: wc.work_order_no || null,
        bid: wc.bom_id ? Number(wc.bom_id) : null,
        prn: String(wc.product_name || "Equipment").slice(0, 300),
        prm: wc.product_model || null,
        psid: wc.product_serial_id ? Number(wc.product_serial_id) : null,
        psno: wc.product_serial_no || null,
        iid: wc.invoice_id ? Number(wc.invoice_id) : null,
        ino: wc.invoice_no || null,
        idt: wc.invoice_date || null,
        did: wc.dispatch_id ? Number(wc.dispatch_id) : null,
        dnno: wc.dn_no || null,
        ddt: wc.dispatch_date || null,
        sp: wc.start_policy || "DISPATCH",
        wsd: wc.warranty_start_date || new Date().toISOString().slice(0, 10),
        wpm: Number(wc.warranty_period_months || 12),
        wed: wc.warranty_expiry_date || new Date().toISOString().slice(0, 10),
        tc: wc.terms_conditions || null,
        asig: wc.authorized_signatory || null,
        comp: JSON.stringify(wc.components || []),
        st: wc.status || "ACTIVE",
        gby: wc.generated_by ? Number(wc.generated_by) : null,
        gat: wc.generated_at || new Date().toISOString(),
        ca: wc.created_at || new Date().toISOString(),
        ua: wc.updated_at || null,
      }
    );
  }

  for (const t of state.internalTasks || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.internal_tasks SET title=@ti, description=@de, category=@cat, priority=@pri, status=@st, assignment_type=@at, reviewer_user_id=@ruid, reviewer_name=@rname, assigned_to_user_id=@auid, assigned_to_name=@aname, assigned_department=@adept, order_id=@oid, order_no=@ono, work_order_id=@woid, work_order_no=@wono, due_date=@dd, confirmed_deadline=@cd, accepted_at=@aa, accepted_by=@aby, progress_pct=@pp, progress_note=@pn, checklist_json=@cj, evidence_files_json=@efj, evidence_summary=@es, completion_summary=@cs, completion_date=@cdt, completed_at=@cmpa, submitted_for_review_at=@sfra, submitted_for_review_by=@sfrb, approved_by=@apby, approved_by_name=@apbn, approved_at=@apa, return_reason=@rr, returned_at=@ra, returned_by=@rby, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.internal_tasks (id, task_no, title, description, category, priority, status, assignment_type, created_by_user_id, created_by_name, reviewer_user_id, reviewer_name, assigned_to_user_id, assigned_to_name, assigned_department, order_id, order_no, work_order_id, work_order_no, due_date, confirmed_deadline, accepted_at, accepted_by, progress_pct, progress_note, checklist_json, evidence_files_json, evidence_summary, completion_summary, completion_date, completed_at, submitted_for_review_at, submitted_for_review_by, approved_by, approved_by_name, approved_at, return_reason, returned_at, returned_by, financial_year, created_at, updated_at) VALUES (@id, @tno, @ti, @de, @cat, @pri, @st, @at, @cbuid, @cbn, @ruid, @rname, @auid, @aname, @adept, @oid, @ono, @woid, @wono, @dd, @cd, @aa, @aby, @pp, @pn, @cj, @efj, @es, @cs, @cdt, @cmpa, @sfra, @sfrb, @apby, @apbn, @apa, @rr, @ra, @rby, @fy, @ca, @ua);`,
      {
        id: Number(t.id),
        tno: t.task_no,
        ti: String(t.title || "Task").slice(0, 300),
        de: t.description || null,
        cat: t.category || null,
        pri: t.priority || "MEDIUM",
        st: t.status || "CREATED",
        at: t.assignment_type || "EMPLOYEE",
        cbuid: Number(t.created_by_user_id || 0),
        cbn: t.created_by_name || null,
        ruid: t.reviewer_user_id ? Number(t.reviewer_user_id) : null,
        rname: t.reviewer_name || null,
        auid: t.assigned_to_user_id ? Number(t.assigned_to_user_id) : null,
        aname: t.assigned_to_name || null,
        adept: t.assigned_department || null,
        oid: t.order_id ? Number(t.order_id) : null,
        ono: t.order_no || null,
        woid: t.work_order_id ? Number(t.work_order_id) : null,
        wono: t.work_order_no || null,
        dd: t.due_date || null,
        cd: t.confirmed_deadline || null,
        aa: t.accepted_at || null,
        aby: t.accepted_by ? Number(t.accepted_by) : null,
        pp: Number(t.progress_pct || 0),
        pn: t.progress_note || null,
        cj: JSON.stringify(t.checklist || []),
        efj: JSON.stringify(t.evidence_files || []),
        es: t.evidence_summary || null,
        cs: t.completion_summary || null,
        cdt: t.completion_date || null,
        cmpa: t.completed_at || null,
        sfra: t.submitted_for_review_at || null,
        sfrb: t.submitted_for_review_by ? Number(t.submitted_for_review_by) : null,
        apby: t.approved_by ? Number(t.approved_by) : null,
        apbn: t.approved_by_name || null,
        apa: t.approved_at || null,
        rr: t.return_reason || null,
        ra: t.returned_at || null,
        rby: t.returned_by ? Number(t.returned_by) : null,
        fy: t.financial_year || null,
        ca: t.created_at || new Date().toISOString(),
        ua: t.updated_at || null,
      }
    );
    for (const act of t.activity_log || []) {
      await upsertRow(
        pool,
        `IF NOT EXISTS (SELECT 1 FROM dbo.internal_task_activities WHERE id=@id)
         INSERT INTO dbo.internal_task_activities (id, task_id, task_no, stage, action, actor_user_id, actor_name, notes, metadata_json, created_at)
         VALUES (@id, @tid, @tno, @stg, @act, @auid, @aname, @notes, @mj, @ca);`,
        {
          id: Number(act.id),
          tid: Number(t.id),
          tno: t.task_no,
          stg: act.stage || "CREATED",
          act: act.action || "UPDATE",
          auid: act.actor_user_id ? Number(act.actor_user_id) : null,
          aname: act.actor_name || null,
          notes: act.notes || null,
          mj: JSON.stringify(act.metadata || {}),
          ca: act.created_at || new Date().toISOString(),
        }
      );
    }
  }

  for (const eq of state.amcEquipment || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.amc_equipment SET amc_contract_id=@acid, customer_id=@cid, equipment_name=@en, equipment_category=@ec, make=@mk, model=@md, serial_number=@sn, qty=@qty, installed_location=@loc, installation_date=@id, warranty_start_date=@wsd, warranty_end_date=@wed, amc_coverage=@cov, coverage_override_json=@coj, equipment_condition=@cond, remarks=@rem, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.amc_equipment (id, equipment_code, amc_contract_id, customer_id, equipment_name, equipment_category, make, model, serial_number, qty, installed_location, installation_date, warranty_start_date, warranty_end_date, amc_coverage, coverage_override_json, equipment_condition, remarks, created_at, updated_at) VALUES (@id, @ecode, @acid, @cid, @en, @ec, @mk, @md, @sn, @qty, @loc, @id, @wsd, @wed, @cov, @coj, @cond, @rem, @ca, @ua);`,
      {
        id: Number(eq.id),
        ecode: eq.equipment_code || `EQ-${eq.id}`,
        acid: eq.amc_contract_id ? Number(eq.amc_contract_id) : null,
        cid: eq.customer_id ? Number(eq.customer_id) : null,
        en: String(eq.equipment_name || "Equipment").slice(0, 300),
        ec: eq.equipment_category || null,
        mk: eq.make || null,
        md: eq.model || null,
        sn: eq.serial_number || null,
        qty: Number(eq.qty || 1),
        loc: eq.installed_location || null,
        id: eq.installation_date || null,
        wsd: eq.warranty_start_date || null,
        wed: eq.warranty_end_date || null,
        cov: eq.amc_coverage || null,
        coj: eq.coverage_override ? JSON.stringify(eq.coverage_override) : null,
        cond: eq.equipment_condition || null,
        rem: eq.remarks || null,
        ca: eq.created_at || new Date().toISOString(),
        ua: eq.updated_at || null,
      }
    );
  }

  for (const so of state.serviceOrders || []) {
    if (so.deleted_at) continue;
    await upsertRow(
      pool,
      `UPDATE dbo.service_orders SET customer_id=@cid, order_id=@oid, amc_contract_id=@acid, amc_no=@ano, business_segment_id=@bsid, business_segment=@bseg, industry=@ind, revenue_type=@rtype, project_name=@pname, site_address=@saddr, equipment_id=@eqid, service_type=@stype, priority=@pri, status=@st, coverage_status=@cov, spares_covered=@spc, chargeable=@chg, commercial_review_status=@crs, assigned_coordinator_id=@acoid, assigned_engineer_id=@aeid, diagnosis=@diag, work_performed=@wp, pending_work=@pw, closure_mode=@cm, closed_at=@cla, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.service_orders (id, so_no, request_date, request_time, customer_id, customer_name, order_id, amc_contract_id, amc_no, business_segment_id, business_segment, industry, revenue_type, project_name, site_address, equipment_id, equipment_name, equipment_serial_no, service_type, priority, status, coverage_status, spares_covered, chargeable, commercial_review_status, assigned_coordinator_id, assigned_engineer_id, sla_response_due_at, sla_resolution_due_at, created_at, updated_at) VALUES (@id, @sono, @rdt, @rtm, @cid, @cname, @oid, @acid, @ano, @bsid, @bseg, @ind, @rtype, @pname, @saddr, @eqid, @eqname, @eqsn, @stype, @pri, @st, @cov, @spc, @chg, @crs, @acoid, @aeid, @sres, @srsl, @ca, @ua);`,
      {
        id: Number(so.id),
        sono: so.so_no,
        rdt: so.request_date || null,
        rtm: so.request_time || null,
        cid: so.customer_id ? Number(so.customer_id) : null,
        cname: so.customer_name || null,
        oid: so.order_id ? Number(so.order_id) : null,
        acid: so.amc_contract_id ? Number(so.amc_contract_id) : null,
        ano: so.amc_no || null,
        bsid: so.business_segment_id ? Number(so.business_segment_id) : null,
        bseg: so.business_segment || null,
        ind: so.industry || null,
        rtype: so.revenue_type || null,
        pname: so.project_name || null,
        saddr: so.site_address || null,
        eqid: so.equipment_id ? Number(so.equipment_id) : null,
        eqname: so.equipment_name || null,
        eqsn: so.equipment_serial_no || null,
        stype: so.service_type || "AMC_BREAKDOWN_SERVICE",
        pri: so.priority || "MEDIUM",
        st: so.status || "OPEN",
        cov: so.coverage_status || null,
        spc: so.spares_covered ? 1 : 0,
        chg: so.chargeable ? 1 : 0,
        crs: so.commercial_review_status || null,
        acoid: so.assigned_coordinator_id ? Number(so.assigned_coordinator_id) : null,
        aeid: so.assigned_engineer_id ? Number(so.assigned_engineer_id) : null,
        diag: so.diagnosis || null,
        wp: so.work_performed || null,
        pw: so.pending_work || null,
        cm: so.closure_mode || null,
        cla: so.closed_at || null,
        sres: so.sla_response_due_at || null,
        srsl: so.sla_resolution_due_at || null,
        ca: so.created_at || new Date().toISOString(),
        ua: so.updated_at || null,
      }
    );
  }

  for (const ins of state.qaInstruments || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.qa_calibration_instruments SET instrument_name=@name, make=@mk, model=@md, serial_no=@sn, calibration_cert_no=@ccn, calibration_date=@cd, calibration_due_date=@cdd, calibration_agency=@ca2, status=@st, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.qa_calibration_instruments (id, instrument_code, instrument_name, make, model, serial_no, calibration_cert_no, calibration_date, calibration_due_date, calibration_agency, status, created_at, updated_at) VALUES (@id, @ic, @name, @mk, @md, @sn, @ccn, @cd, @cdd, @ca2, @st, @ca, @ua);`,
      {
        id: Number(ins.id),
        ic: ins.instrument_code,
        name: String(ins.instrument_name || "Instrument").slice(0, 300),
        mk: ins.make || null,
        md: ins.model || null,
        sn: ins.serial_no || null,
        ccn: ins.calibration_cert_no || null,
        cd: ins.calibration_date || null,
        cdd: ins.calibration_due_date || null,
        ca2: ins.calibration_agency || null,
        st: ins.status || "ACTIVE",
        ca: ins.created_at || new Date().toISOString(),
        ua: ins.updated_at || null,
      }
    );
  }

  for (const sl of (state.slaEscalationLogs || []).slice(0, 200)) {
    await upsertRow(
      pool,
      `IF NOT EXISTS (SELECT 1 FROM dbo.sla_escalation_logs WHERE id=@id)
       INSERT INTO dbo.sla_escalation_logs (id, entity_type, entity_id, entity_ref, breach_kind, severity, target_department, target_user_id, details, created_at)
       VALUES (@id, @et, @eid, @er, @bk, @sev, @td, @tuid, @det, @ca);`,
      {
        id: Number(sl.id),
        et: sl.entity_type || "SERVICE_ORDER",
        eid: Number(sl.entity_id || 0),
        er: sl.entity_ref || null,
        bk: sl.breach_kind || "SLA_BREACH",
        sev: sl.severity || "WARNING",
        td: sl.target_department || null,
        tuid: sl.target_user_id ? Number(sl.target_user_id) : null,
        det: sl.details || null,
        ca: sl.created_at || new Date().toISOString(),
      }
    );
  }

  for (const stg of state.salesTargets || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.sales_targets SET salesperson_name=@spn, business_segment_name=@bsn, m4=@m4, m5=@m5, m6=@m6, m7=@m7, m8=@m8, m9=@m9, m10=@m10, m11=@m11, m12=@m12, m1=@m1, m2=@m2, m3=@m3, q1_target=@q1, q2_target=@q2, q3_target=@q3, q4_target=@q4, annual_target=@ann, notes=@notes, updated_by=@ub, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.sales_targets (id, financial_year, salesperson_id, salesperson_name, business_segment_id, business_segment_name, m4, m5, m6, m7, m8, m9, m10, m11, m12, m1, m2, m3, q1_target, q2_target, q3_target, q4_target, annual_target, notes, created_by, created_at, updated_by, updated_at) VALUES (@id, @fy, @spid, @spn, @bsid, @bsn, @m4, @m5, @m6, @m7, @m8, @m9, @m10, @m11, @m12, @m1, @m2, @m3, @q1, @q2, @q3, @q4, @ann, @notes, @cb, @ca, @ub, @ua);`,
      {
        id: Number(stg.id),
        fy: stg.financial_year,
        spid: Number(stg.salesperson_id),
        spn: stg.salesperson_name || null,
        bsid: Number(stg.business_segment_id),
        bsn: stg.business_segment_name || null,
        m4: Number(stg.m4 || 0),
        m5: Number(stg.m5 || 0),
        m6: Number(stg.m6 || 0),
        m7: Number(stg.m7 || 0),
        m8: Number(stg.m8 || 0),
        m9: Number(stg.m9 || 0),
        m10: Number(stg.m10 || 0),
        m11: Number(stg.m11 || 0),
        m12: Number(stg.m12 || 0),
        m1: Number(stg.m1 || 0),
        m2: Number(stg.m2 || 0),
        m3: Number(stg.m3 || 0),
        q1: Number(stg.q1_target || 0),
        q2: Number(stg.q2_target || 0),
        q3: Number(stg.q3_target || 0),
        q4: Number(stg.q4_target || 0),
        ann: Number(stg.annual_target || 0),
        notes: stg.notes || null,
        cb: stg.created_by ? Number(stg.created_by) : null,
        ca: stg.created_at || new Date().toISOString(),
        ub: stg.updated_by ? Number(stg.updated_by) : null,
        ua: stg.updated_at || null,
      }
    );
  }

  for (const str of (state.salesTargetRevisions || []).slice(0, 200)) {
    await upsertRow(
      pool,
      `IF NOT EXISTS (SELECT 1 FROM dbo.sales_target_revisions WHERE id=@id)
       INSERT INTO dbo.sales_target_revisions (id, target_id, financial_year, salesperson_id, salesperson_name, business_segment_id, business_segment_name, action, previous_months_json, new_months_json, previous_annual_target, new_annual_target, changed_by_user_id, changed_by_name, reason, created_at)
       VALUES (@id, @tid, @fy, @spid, @spn, @bsid, @bsn, @act, @pmj, @nmj, @pa, @na, @cbuid, @cbn, @rsn, @ca);`,
      {
        id: Number(str.id),
        tid: Number(str.target_id),
        fy: str.financial_year,
        spid: Number(str.salesperson_id),
        spn: str.salesperson_name || null,
        bsid: Number(str.business_segment_id),
        bsn: str.business_segment_name || null,
        act: str.action || "REVISE",
        pmj: str.previous_months_json || "{}",
        nmj: str.new_months_json || "{}",
        pa: Number(str.previous_annual_target || 0),
        na: Number(str.new_annual_target || 0),
        cbuid: str.changed_by_user_id ? Number(str.changed_by_user_id) : null,
        cbn: str.changed_by_name || null,
        rsn: str.reason || null,
        ca: str.created_at || new Date().toISOString(),
      }
    );
  }

  for (const l of state.leads || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.leads SET company_name=@cn, contact_person=@cp, designation=@des, phone=@ph, email=@em, city=@cty, state=@st, industry=@ind, business_segment_id=@bsid, business_segment=@bseg, lead_source=@ls, order_type=@ot, expected_value=@ev, expected_closure_date=@ecd, stage=@stg, owner_id=@oid, converted_enquiry_id=@ceid, notes=@notes, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.leads (id, lead_no, financial_year, company_name, contact_person, designation, phone, email, city, state, industry, business_segment_id, business_segment, lead_source, order_type, expected_value, expected_closure_date, stage, owner_id, converted_enquiry_id, notes, created_by, created_at, updated_at) VALUES (@id, @lno, @fy, @cn, @cp, @des, @ph, @em, @cty, @st, @ind, @bsid, @bseg, @ls, @ot, @ev, @ecd, @stg, @oid, @ceid, @notes, @cb, @ca, @ua);`,
      {
        id: Number(l.id),
        lno: l.lead_no,
        fy: l.financial_year || null,
        cn: String(l.company_name || "Lead").slice(0, 240),
        cp: l.contact_person || null,
        des: l.designation || null,
        ph: l.phone || null,
        em: l.email || null,
        cty: l.city || null,
        st: l.state || null,
        ind: l.industry || null,
        bsid: l.business_segment_id ? Number(l.business_segment_id) : null,
        bseg: l.business_segment || null,
        ls: l.lead_source || null,
        ot: l.order_type || null,
        ev: Number(l.expected_value || 0),
        ecd: l.expected_closure_date || null,
        stg: l.stage || "NEW",
        oid: l.owner_id ? Number(l.owner_id) : null,
        ceid: l.converted_enquiry_id ? Number(l.converted_enquiry_id) : null,
        notes: l.notes || null,
        cb: l.created_by ? Number(l.created_by) : null,
        ca: l.created_at || new Date().toISOString(),
        ua: l.updated_at || null,
      }
    );
  }

  for (const e of state.enquiries || []) {
    await upsertRow(
      pool,
      `UPDATE dbo.enquiries SET customer_id=@cid, lead_id=@lid, business_segment_id=@bsid, business_segment=@bseg, industry=@ind, revenue_type=@rtype, project_name=@pn, project_location=@pl, order_type=@ot, rfq_reference=@rfq, expected_value=@ev, expected_closure_date=@ecd, priority=@pri, stage=@stg, next_action=@na, next_action_date=@nad, owner_id=@oid, scope=@sc, remarks=@rem, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.enquiries (id, enquiry_no, financial_year, enquiry_date, customer_id, lead_id, business_segment_id, business_segment, industry, revenue_type, project_name, project_location, order_type, rfq_reference, expected_value, expected_closure_date, priority, stage, next_action, next_action_date, owner_id, scope, remarks, created_at, updated_at) VALUES (@id, @eno, @fy, @ed, @cid, @lid, @bsid, @bseg, @ind, @rtype, @pn, @pl, @ot, @rfq, @ev, @ecd, @pri, @stg, @na, @nad, @oid, @sc, @rem, @ca, @ua);`,
      {
        id: Number(e.id),
        eno: e.enquiry_no,
        fy: e.financial_year || null,
        ed: e.enquiry_date || null,
        cid: e.customer_id ? Number(e.customer_id) : null,
        lid: e.lead_id ? Number(e.lead_id) : null,
        bsid: e.business_segment_id ? Number(e.business_segment_id) : null,
        bseg: e.business_segment || null,
        ind: e.industry || null,
        rtype: e.revenue_type || null,
        pn: e.project_name || null,
        pl: e.project_location || null,
        ot: e.order_type || null,
        rfq: e.rfq_reference || null,
        ev: Number(e.expected_value || 0),
        ecd: e.expected_closure_date || null,
        pri: e.priority || null,
        stg: e.stage || "DRAFT",
        na: e.next_action || null,
        nad: e.next_action_date || null,
        oid: e.owner_id ? Number(e.owner_id) : null,
        sc: e.scope || null,
        rem: e.remarks || null,
        ca: e.created_at || new Date().toISOString(),
        ua: e.updated_at || null,
      }
    );
  }

  for (const q of state.quotations || []) {
    if (q.deleted_at) continue;
    await upsertRow(
      pool,
      `UPDATE dbo.quotations SET customer_id=@cid, enquiry_id=@eid, order_id=@oid, service_order_id=@soid, business_segment_id=@bsid, business_segment=@bseg, industry=@ind, revenue_type=@rtype, order_type=@ot, project_name=@pn, project_location=@pl, net_price=@np, tax_amount=@ta, grand_total=@gt, status=@st, outcome=@out, updated_at=@ua WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.quotations (id, quotation_no, base_no, revision, financial_year, quotation_date, customer_id, enquiry_id, order_id, service_order_id, business_segment_id, business_segment, industry, revenue_type, order_type, project_name, project_location, net_price, tax_amount, grand_total, status, outcome, created_by, created_at, updated_at) VALUES (@id, @qno, @bno, @rev, @fy, @qdt, @cid, @eid, @oid, @soid, @bsid, @bseg, @ind, @rtype, @ot, @pn, @pl, @np, @ta, @gt, @st, @out, @cb, @ca, @ua);`,
      {
        id: Number(q.id),
        qno: q.quotation_no || q.quote_no || `QTN-${q.id}`,
        bno: q.base_no || null,
        rev: Number(q.revision || 0),
        fy: q.financial_year || null,
        qdt: q.quotation_date || null,
        cid: q.customer_id ? Number(q.customer_id) : null,
        eid: q.enquiry_id ? Number(q.enquiry_id) : null,
        oid: q.order_id ? Number(q.order_id) : null,
        soid: q.service_order_id ? Number(q.service_order_id) : null,
        bsid: q.business_segment_id ? Number(q.business_segment_id) : null,
        bseg: q.business_segment || null,
        ind: q.industry || null,
        rtype: q.revenue_type || null,
        ot: q.order_type || null,
        pn: q.project_name || null,
        pl: q.project_location || null,
        np: Number(q.net_price || q.subtotal || 0),
        ta: Number(q.tax_amount || 0),
        gt: Number(q.grand_total || 0),
        st: q.status || "DRAFT",
        out: q.outcome || null,
        cb: q.created_by ? Number(q.created_by) : null,
        ca: q.created_at || new Date().toISOString(),
        ua: q.updated_at || null,
      }
    );
  }

  for (const r of state.receipts || []) {
    if (r.deleted_at) continue;
    await upsertRow(
      pool,
      `UPDATE dbo.receipts SET customer_id=@cid, invoice_id=@iid, order_id=@oid, business_segment_id=@bsid, business_segment=@bseg, industry=@ind, revenue_type=@rtype, receipt_date=@rdt, amount=@amt, mode=@md, reference=@ref WHERE id=@id;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.receipts (id, receipt_no, customer_id, invoice_id, order_id, business_segment_id, business_segment, industry, revenue_type, receipt_date, amount, mode, reference, created_by, created_at) VALUES (@id, @rno, @cid, @iid, @oid, @bsid, @bseg, @ind, @rtype, @rdt, @amt, @md, @ref, @cb, @ca);`,
      {
        id: Number(r.id),
        rno: r.receipt_no || `RCP-${r.id}`,
        cid: r.customer_id ? Number(r.customer_id) : null,
        iid: r.invoice_id ? Number(r.invoice_id) : null,
        oid: r.order_id ? Number(r.order_id) : null,
        bsid: r.business_segment_id ? Number(r.business_segment_id) : null,
        bseg: r.business_segment || null,
        ind: r.industry || null,
        rtype: r.revenue_type || null,
        rdt: r.receipt_date || null,
        amt: Number(r.amount || 0),
        md: r.mode || null,
        ref: r.reference || null,
        cb: r.created_by ? Number(r.created_by) : null,
        ca: r.created_at || new Date().toISOString(),
      }
    );
  }
}

async function persistToMssql(state) {
  if (!isMssqlEnabled() || !initializedMssql) return;
  const payload = serializeSnapshot(state);
  const checksum = crypto.createHash("sha256").update(payload, "utf8").digest("hex");
  if (checksum === lastSyncedSnapshotHash) return;

  const pool = await getPool();
  await upsertRow(
    pool,
    `UPDATE dbo.erp_state_snapshots
     SET schema_version = @ver, payload_json = @payload, checksum = @csum, updated_at = SYSUTCDATETIME()
     WHERE state_key = N'main';
     IF @@ROWCOUNT = 0
       INSERT INTO dbo.erp_state_snapshots (state_key, schema_version, payload_json, checksum)
       VALUES (N'main', @ver, @payload, @csum);`,
    { ver: "008", payload, csum: checksum }
  );
  await syncRelationalCore(pool, state);
  lastSyncedSnapshotHash = checksum;
  lastDbError = null;
}

function queueSqlPersist(state) {
  if (!isMssqlEnabled() || !initializedMssql) return writeQueue;
  writeQueue = writeQueue
    .then(() => persistToMssql(state))
    .catch((err) => {
      lastDbError = err.message;
      console.error("[MSSQL] Failed persisting state:", err.message);
    });
  return writeQueue;
}

async function flushSqlPersist(state) {
  if (!isMssqlEnabled() || !initializedMssql) return;
  writeQueue = writeQueue.then(() => persistToMssql(state));
  await writeQueue;
}

async function initSqlStore(dbRef, { hydrateState, createInitialState, ensureExtendedCollections, jsonStateFilePath }) {
  mssqlFallbackToJson = false;
  if (!isMssqlEnabled()) {
    initializedMssql = false;
    return { dialect: "json", connected: true, database_name: "local-json-store" };
  }

  const isProd = String(process.env.ERP_ENVIRONMENT || "development").toLowerCase() === "production";
  const strictMssql = isProd || String(process.env.MSSQL_STRICT || "").toLowerCase() === "true";
  const rawServer = String(process.env.MSSQL_SERVER || "127.0.0.1").trim().toLowerCase();
  const isLoopback = ["localhost", "127.0.0.1", "::1", ".", "(local)"].includes(rawServer);
  const inCloudPreview = Boolean(process.env.K_SERVICE || process.env.CLOUD_RUN_JOB);

  if (!strictMssql && inCloudPreview && isLoopback) {
    initializedMssql = false;
    mssqlFallbackToJson = true;
    lastDbError = "Cloud preview runtime uses local persistent JSON store";
    console.log("[DEV/PREVIEW] Cloud preview container detected; using local persistent JSON store.");
    return {
      dialect: "json",
      connected: true,
      database_name: "local-json-store",
      fallback_from_mssql: true,
    };
  }

  let info;
  let pool;
  let applied;
  try {
    info = await testConnection();
    pool = await getPool();

    const expected = loadMigrationFiles();
    applied = await getAppliedMigrations(pool);
    const appliedSet = new Set(applied.map((x) => x.version));
    const pending = expected.filter((m) => !appliedSet.has(m.version));
    if (pending.length > 0) {
      throw new Error(
        `Pending SQL Server migrations (${pending.map((p) => p.name).join(", ")}). Run INSTALL_ABILITY_ERP.bat or MIGRATE_DATABASE_ABILITY_ERP.bat first.`
      );
    }

    const snapRes = await query("SELECT payload_json, checksum FROM dbo.erp_state_snapshots WHERE state_key = N'main'");
    if (snapRes.recordset && snapRes.recordset.length > 0) {
      const raw = snapRes.recordset[0].payload_json;
      const parsed = JSON.parse(raw);
      const hydrated = ensureExtendedCollections(hydrateState(parsed, createInitialState()));
      for (const k of Object.keys(dbRef)) delete dbRef[k];
      Object.assign(dbRef, hydrated);
      lastSyncedSnapshotHash = snapRes.recordset[0].checksum || null;
    } else {
      // First-time SQL bootstrap: preserve any existing disk state if present, otherwise clean initial seed
      if (jsonStateFilePath && fs.existsSync(jsonStateFilePath)) {
        try {
          const diskParsed = JSON.parse(fs.readFileSync(jsonStateFilePath, "utf8"));
          const hydrated = ensureExtendedCollections(hydrateState(diskParsed, createInitialState()));
          for (const k of Object.keys(dbRef)) delete dbRef[k];
          Object.assign(dbRef, hydrated);
        } catch {
          // fallback to already-loaded clean initial state
        }
      }
      initializedMssql = true;
      await persistToMssql(dbRef);
    }
  } catch (err) {
    await closePool().catch(() => {});
    initializedMssql = false;
    lastDbError = err.message;
    if (strictMssql) {
      throw err;
    }
    mssqlFallbackToJson = true;
    console.log(`[DEV/PREVIEW] Using local persistent JSON store (MSSQL unavailable: ${err.message}).`);
    return {
      dialect: "json",
      connected: true,
      database_name: "local-json-store",
      fallback_from_mssql: true,
      mssql_error: err.message,
    };
  }

  initializedMssql = true;
  lastDbError = null;
  return {
    dialect: "mssql",
    connected: true,
    database_name: info.database_name,
    server_version: info.server_version,
    migrations_applied: applied.length,
  };
}

async function getDbHealth() {
  if (!isMssqlEnabled() || mssqlFallbackToJson) {
    return {
      dialect: "json",
      connected: true,
      database_name: "local-json-store",
      ...(mssqlFallbackToJson && lastDbError ? { fallback_reason: lastDbError } : {}),
    };
  }
  try {
    const info = await testConnection();
    return {
      dialect: "mssql",
      connected: true,
      database_name: info.database_name,
      server_version: info.server_version,
      last_sync_error: lastDbError,
    };
  } catch (err) {
    return {
      dialect: "mssql",
      connected: false,
      error: err.message,
    };
  }
}

module.exports = {
  initSqlStore,
  queueSqlPersist,
  flushSqlPersist,
  getDbHealth,
  persistToMssql,
};
