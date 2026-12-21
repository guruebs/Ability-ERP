-- 007_advanced_amc_service_and_controls.sql
-- Ability ERP - SQL Server 2022 Schema Extension for:
-- Phase 1 & 2: Comprehensive / Non-Comprehensive AMC Master, Equipment Register, Alerts & Renewals
-- Phase 3 & 4: Service Order Master, Field Visits, Inventory-Linked Spares, Versioned PLC/SCADA Backup Vault & OTP Closure
-- Phase 5: Automated SLA Escalation Engine, Customer Credit Hold / AR Aging Dispatch Gate, QA Calibration Instruments

-- ============================================================================
-- 1. Extend dbo.amc_contracts with full Commercial, Coverage & Renewal fields
-- ============================================================================
IF OBJECT_ID(N'dbo.amc_contracts', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.amc_contracts', 'amc_title') IS NULL
    ALTER TABLE dbo.amc_contracts ADD amc_title NVARCHAR(300) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'amc_type') IS NULL
    ALTER TABLE dbo.amc_contracts ADD amc_type NVARCHAR(40) NOT NULL CONSTRAINT DF_amc_type DEFAULT 'C_AMC';
  IF COL_LENGTH('dbo.amc_contracts', 'customer_gstin') IS NULL
    ALTER TABLE dbo.amc_contracts ADD customer_gstin NVARCHAR(32) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'billing_address') IS NULL
    ALTER TABLE dbo.amc_contracts ADD billing_address NVARCHAR(600) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'service_address') IS NULL
    ALTER TABLE dbo.amc_contracts ADD service_address NVARCHAR(600) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'project_name') IS NULL
    ALTER TABLE dbo.amc_contracts ADD project_name NVARCHAR(300) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'plant_name') IS NULL
    ALTER TABLE dbo.amc_contracts ADD plant_name NVARCHAR(240) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'contact_person') IS NULL
    ALTER TABLE dbo.amc_contracts ADD contact_person NVARCHAR(160) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'contact_phone') IS NULL
    ALTER TABLE dbo.amc_contracts ADD contact_phone NVARCHAR(40) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'contact_email') IS NULL
    ALTER TABLE dbo.amc_contracts ADD contact_email NVARCHAR(160) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'customer_po_no') IS NULL
    ALTER TABLE dbo.amc_contracts ADD customer_po_no NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'po_date') IS NULL
    ALTER TABLE dbo.amc_contracts ADD po_date NVARCHAR(20) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'quotation_no') IS NULL
    ALTER TABLE dbo.amc_contracts ADD quotation_no NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'quotation_date') IS NULL
    ALTER TABLE dbo.amc_contracts ADD quotation_date NVARCHAR(20) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'agreement_no') IS NULL
    ALTER TABLE dbo.amc_contracts ADD agreement_no NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'basic_value') IS NULL
    ALTER TABLE dbo.amc_contracts ADD basic_value DECIMAL(18,2) NOT NULL CONSTRAINT DF_amc_basic DEFAULT 0;
  IF COL_LENGTH('dbo.amc_contracts', 'gst_percent') IS NULL
    ALTER TABLE dbo.amc_contracts ADD gst_percent DECIMAL(6,2) NOT NULL CONSTRAINT DF_amc_gstp DEFAULT 18;
  IF COL_LENGTH('dbo.amc_contracts', 'gst_amount') IS NULL
    ALTER TABLE dbo.amc_contracts ADD gst_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_amc_gsta DEFAULT 0;
  IF COL_LENGTH('dbo.amc_contracts', 'total_contract_value') IS NULL
    ALTER TABLE dbo.amc_contracts ADD total_contract_value DECIMAL(18,2) NOT NULL CONSTRAINT DF_amc_tot DEFAULT 0;
  IF COL_LENGTH('dbo.amc_contracts', 'billing_frequency') IS NULL
    ALTER TABLE dbo.amc_contracts ADD billing_frequency NVARCHAR(40) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'advance_amount') IS NULL
    ALTER TABLE dbo.amc_contracts ADD advance_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_amc_adv DEFAULT 0;
  IF COL_LENGTH('dbo.amc_contracts', 'outstanding_amount') IS NULL
    ALTER TABLE dbo.amc_contracts ADD outstanding_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_amc_out DEFAULT 0;
  IF COL_LENGTH('dbo.amc_contracts', 'payment_status') IS NULL
    ALTER TABLE dbo.amc_contracts ADD payment_status NVARCHAR(32) NOT NULL CONSTRAINT DF_amc_pstat DEFAULT 'UNPAID';
  IF COL_LENGTH('dbo.amc_contracts', 'coverage_json') IS NULL
    ALTER TABLE dbo.amc_contracts ADD coverage_json NVARCHAR(MAX) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'excluded_items') IS NULL
    ALTER TABLE dbo.amc_contracts ADD excluded_items NVARCHAR(MAX) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'contract_conditions') IS NULL
    ALTER TABLE dbo.amc_contracts ADD contract_conditions NVARCHAR(MAX) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'support_days') IS NULL
    ALTER TABLE dbo.amc_contracts ADD support_days NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'support_hours') IS NULL
    ALTER TABLE dbo.amc_contracts ADD support_hours NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'response_sla_hours') IS NULL
    ALTER TABLE dbo.amc_contracts ADD response_sla_hours INT NOT NULL CONSTRAINT DF_amc_rsla DEFAULT 4;
  IF COL_LENGTH('dbo.amc_contracts', 'resolution_target_hours') IS NULL
    ALTER TABLE dbo.amc_contracts ADD resolution_target_hours INT NOT NULL CONSTRAINT DF_amc_rtgt DEFAULT 24;
  IF COL_LENGTH('dbo.amc_contracts', 'escalation_contact') IS NULL
    ALTER TABLE dbo.amc_contracts ADD escalation_contact NVARCHAR(200) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'service_coordinator_id') IS NULL
    ALTER TABLE dbo.amc_contracts ADD service_coordinator_id INT NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'responsible_department') IS NULL
    ALTER TABLE dbo.amc_contracts ADD responsible_department NVARCHAR(32) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'backup_engineer_id') IS NULL
    ALTER TABLE dbo.amc_contracts ADD backup_engineer_id INT NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'renewal_date') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewal_date NVARCHAR(20) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'renewal_reminder_date') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewal_reminder_date NVARCHAR(20) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'renewal_status') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewal_status NVARCHAR(40) NOT NULL CONSTRAINT DF_amc_rstat DEFAULT 'NOT_STARTED';
  IF COL_LENGTH('dbo.amc_contracts', 'renewal_quotation_no') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewal_quotation_no NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'renewal_value') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewal_value DECIMAL(18,2) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'renewal_po_no') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewal_po_no NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'renewed_from_id') IS NULL
    ALTER TABLE dbo.amc_contracts ADD renewed_from_id INT NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'overlap_exception_approved') IS NULL
    ALTER TABLE dbo.amc_contracts ADD overlap_exception_approved BIT NOT NULL CONSTRAINT DF_amc_ovlp DEFAULT 0;
  IF COL_LENGTH('dbo.amc_contracts', 'overlap_exception_reason') IS NULL
    ALTER TABLE dbo.amc_contracts ADD overlap_exception_reason NVARCHAR(500) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'approved_by') IS NULL
    ALTER TABLE dbo.amc_contracts ADD approved_by INT NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'approved_at') IS NULL
    ALTER TABLE dbo.amc_contracts ADD approved_at NVARCHAR(40) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'created_by') IS NULL
    ALTER TABLE dbo.amc_contracts ADD created_by INT NULL;
END;
GO

-- ============================================================================
-- 2. AMC Equipment Register, Alert Logs & Documents
-- ============================================================================
IF OBJECT_ID(N'dbo.amc_equipment', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.amc_equipment (
    id INT NOT NULL PRIMARY KEY,
    amc_contract_id INT NULL,
    customer_id INT NULL,
    equipment_code NVARCHAR(80) NOT NULL,
    equipment_name NVARCHAR(240) NOT NULL,
    equipment_category NVARCHAR(80) NULL,
    make NVARCHAR(120) NULL,
    model NVARCHAR(120) NULL,
    serial_number NVARCHAR(120) NULL,
    qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_amceq_qty DEFAULT 1,
    installed_location NVARCHAR(300) NULL,
    installation_date NVARCHAR(20) NULL,
    warranty_start_date NVARCHAR(20) NULL,
    warranty_end_date NVARCHAR(20) NULL,
    amc_coverage NVARCHAR(60) NULL,
    coverage_override_json NVARCHAR(MAX) NULL,
    equipment_condition NVARCHAR(60) NULL,
    remarks NVARCHAR(1000) NULL,
    created_at NVARCHAR(40) NOT NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE INDEX IX_amc_equipment_contract ON dbo.amc_equipment(amc_contract_id, serial_number);
END;
GO

IF OBJECT_ID(N'dbo.amc_alert_logs', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.amc_alert_logs (
    id INT NOT NULL PRIMARY KEY,
    amc_contract_id INT NOT NULL,
    alert_bucket NVARCHAR(32) NOT NULL,
    alert_date NVARCHAR(20) NOT NULL,
    days_to_expiry INT NOT NULL,
    notified_user_id INT NULL,
    created_at NVARCHAR(40) NOT NULL
  );
  CREATE UNIQUE INDEX UX_amc_alert_dedup ON dbo.amc_alert_logs(amc_contract_id, alert_bucket);
END;
GO

IF OBJECT_ID(N'dbo.amc_documents', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.amc_documents (
    id INT NOT NULL PRIMARY KEY,
    amc_contract_id INT NOT NULL,
    doc_category NVARCHAR(64) NOT NULL,
    title NVARCHAR(240) NULL,
    original_filename NVARCHAR(260) NOT NULL,
    mime_type NVARCHAR(120) NULL,
    file_size BIGINT NULL,
    rel_path NVARCHAR(500) NOT NULL,
    sha256 NVARCHAR(128) NULL,
    uploaded_by INT NULL,
    uploaded_at NVARCHAR(40) NOT NULL
  );
END;
GO

-- ============================================================================
-- 3. Service Order Master, Reassignments, Field Visits, Spares, Backup Vault, OTP & Charges
-- ============================================================================
IF OBJECT_ID(N'dbo.service_orders', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.service_orders (
    id INT NOT NULL PRIMARY KEY,
    so_no NVARCHAR(64) NOT NULL UNIQUE,
    request_date NVARCHAR(20) NOT NULL,
    request_time NVARCHAR(20) NULL,
    customer_id INT NULL,
    customer_contact_person NVARCHAR(160) NULL,
    contact_phone NVARCHAR(40) NULL,
    contact_email NVARCHAR(160) NULL,
    order_id INT NULL,
    project_name NVARCHAR(300) NULL,
    plant_name NVARCHAR(240) NULL,
    site_address NVARCHAR(500) NULL,
    equipment_id INT NULL,
    equipment_name NVARCHAR(240) NULL,
    equipment_serial_no NVARCHAR(120) NULL,
    amc_contract_id INT NULL,
    amc_no NVARCHAR(64) NULL,
    amc_type NVARCHAR(40) NULL,
    amc_start_date NVARCHAR(20) NULL,
    amc_end_date NVARCHAR(20) NULL,
    amc_validity_status NVARCHAR(40) NULL,
    warranty_cert_id INT NULL,
    service_type NVARCHAR(64) NOT NULL,
    priority NVARCHAR(32) NOT NULL CONSTRAINT DF_so_pri DEFAULT 'MEDIUM',
    complaint_description NVARCHAR(MAX) NULL,
    requested_visit_date NVARCHAR(20) NULL,
    assigned_coordinator_id INT NULL,
    assigned_engineer_id INT NULL,
    department_code NVARCHAR(32) NOT NULL CONSTRAINT DF_so_dept DEFAULT 'SRV',
    coverage_status NVARCHAR(40) NOT NULL CONSTRAINT DF_so_cov DEFAULT 'COMMERCIAL_REVIEW',
    chargeable BIT NOT NULL CONSTRAINT DF_so_chg DEFAULT 1,
    commercial_review_status NVARCHAR(40) NULL,
    paid_service_approved BIT NOT NULL CONSTRAINT DF_so_paidapp DEFAULT 0,
    sla_response_due_at NVARCHAR(40) NULL,
    sla_resolution_due_at NVARCHAR(40) NULL,
    first_response_at NVARCHAR(40) NULL,
    status NVARCHAR(40) NOT NULL CONSTRAINT DF_so_stat DEFAULT 'OPEN',
    diagnosis NVARCHAR(MAX) NULL,
    work_performed NVARCHAR(MAX) NULL,
    pending_work NVARCHAR(MAX) NULL,
    service_remarks NVARCHAR(MAX) NULL,
    closure_mode NVARCHAR(40) NULL,
    closed_at NVARCHAR(40) NULL,
    closed_by INT NULL,
    created_by INT NULL,
    created_at NVARCHAR(40) NOT NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE INDEX IX_service_orders_status ON dbo.service_orders(status, priority, assigned_engineer_id);
END;
GO

IF OBJECT_ID(N'dbo.service_order_reassignments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.service_order_reassignments (
    id INT NOT NULL PRIMARY KEY,
    service_order_id INT NOT NULL,
    from_engineer_id INT NULL,
    to_engineer_id INT NOT NULL,
    requested_by INT NULL,
    approved_by INT NULL,
    status NVARCHAR(32) NOT NULL CONSTRAINT DF_soreass_st DEFAULT 'PENDING_APPROVAL',
    reason NVARCHAR(600) NULL,
    planned_visit_date NVARCHAR(20) NULL,
    expected_completion_date NVARCHAR(20) NULL,
    engineer_instructions NVARCHAR(1000) NULL,
    created_at NVARCHAR(40) NOT NULL,
    decided_at NVARCHAR(40) NULL
  );
END;
GO

IF OBJECT_ID(N'dbo.service_order_visits', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.service_order_visits (
    id INT NOT NULL PRIMARY KEY,
    service_order_id INT NOT NULL,
    engineer_id INT NULL,
    visit_no NVARCHAR(64) NOT NULL,
    planned_date NVARCHAR(20) NULL,
    check_in_at NVARCHAR(40) NULL,
    check_out_at NVARCHAR(40) NULL,
    check_in_location NVARCHAR(300) NULL,
    diagnosis NVARCHAR(MAX) NULL,
    work_performed NVARCHAR(MAX) NULL,
    pending_work NVARCHAR(MAX) NULL,
    remarks NVARCHAR(MAX) NULL,
    status NVARCHAR(32) NOT NULL CONSTRAINT DF_sov_st DEFAULT 'SCHEDULED',
    created_at NVARCHAR(40) NOT NULL,
    updated_at NVARCHAR(40) NULL
  );
END;
GO

IF OBJECT_ID(N'dbo.service_order_spares', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.service_order_spares (
    id INT NOT NULL PRIMARY KEY,
    service_order_id INT NOT NULL,
    visit_id INT NULL,
    inventory_item_id INT NOT NULL,
    item_code NVARCHAR(80) NULL,
    item_name NVARCHAR(240) NULL,
    qty_requested DECIMAL(18,4) NOT NULL CONSTRAINT DF_sosp_req DEFAULT 0,
    qty_issued DECIMAL(18,4) NOT NULL CONSTRAINT DF_sosp_iss DEFAULT 0,
    qty_consumed DECIMAL(18,4) NOT NULL CONSTRAINT DF_sosp_con DEFAULT 0,
    qty_returned DECIMAL(18,4) NOT NULL CONSTRAINT DF_sosp_ret DEFAULT 0,
    unit NVARCHAR(32) NULL,
    unit_price DECIMAL(18,2) NOT NULL CONSTRAINT DF_sosp_up DEFAULT 0,
    chargeable BIT NOT NULL CONSTRAINT DF_sosp_chg DEFAULT 1,
    stores_status NVARCHAR(32) NOT NULL CONSTRAINT DF_sosp_st DEFAULT 'REQUESTED',
    issued_by INT NULL,
    issued_at NVARCHAR(40) NULL,
    returned_at NVARCHAR(40) NULL,
    remarks NVARCHAR(600) NULL,
    created_at NVARCHAR(40) NOT NULL
  );
END;
GO

IF OBJECT_ID(N'dbo.plc_scada_backups', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.plc_scada_backups (
    id INT NOT NULL PRIMARY KEY,
    service_order_id INT NULL,
    amc_contract_id INT NULL,
    customer_id INT NULL,
    equipment_id INT NULL,
    backup_type NVARCHAR(40) NOT NULL,
    system_name NVARCHAR(240) NULL,
    controller_model NVARCHAR(160) NULL,
    version_no INT NOT NULL CONSTRAINT DF_plcb_ver DEFAULT 1,
    change_summary NVARCHAR(1000) NULL,
    original_filename NVARCHAR(260) NOT NULL,
    mime_type NVARCHAR(120) NULL,
    file_size BIGINT NULL,
    rel_path NVARCHAR(500) NOT NULL,
    sha256 NVARCHAR(128) NOT NULL,
    is_latest BIT NOT NULL CONSTRAINT DF_plcb_lat DEFAULT 1,
    uploaded_by INT NULL,
    uploaded_at NVARCHAR(40) NOT NULL
  );
END;
GO

IF OBJECT_ID(N'dbo.service_closure_otps', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.service_closure_otps (
    id INT NOT NULL PRIMARY KEY,
    service_order_id INT NOT NULL,
    customer_id INT NULL,
    portal_user_id INT NULL,
    otp_salt NVARCHAR(64) NOT NULL,
    otp_hash NVARCHAR(128) NOT NULL,
    expires_at NVARCHAR(40) NOT NULL,
    attempts INT NOT NULL CONSTRAINT DF_sotp_att DEFAULT 0,
    max_attempts INT NOT NULL CONSTRAINT DF_sotp_max DEFAULT 5,
    status NVARCHAR(32) NOT NULL CONSTRAINT DF_sotp_st DEFAULT 'ACTIVE',
    exception_reason NVARCHAR(500) NULL,
    verified_at NVARCHAR(40) NULL,
    verified_by INT NULL,
    created_at NVARCHAR(40) NOT NULL
  );
END;
GO

IF OBJECT_ID(N'dbo.service_order_charges', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.service_order_charges (
    id INT NOT NULL PRIMARY KEY,
    service_order_id INT NOT NULL,
    doc_type NVARCHAR(32) NOT NULL,
    invoice_id INT NULL,
    quotation_id INT NULL,
    labour_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_lab DEFAULT 0,
    spares_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_spr DEFAULT 0,
    travel_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_trv DEFAULT 0,
    other_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_oth DEFAULT 0,
    subtotal DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_sub DEFAULT 0,
    gst_percent DECIMAL(6,2) NOT NULL CONSTRAINT DF_sochg_gstp DEFAULT 18,
    tax_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_tax DEFAULT 0,
    grand_total DECIMAL(18,2) NOT NULL CONSTRAINT DF_sochg_gtot DEFAULT 0,
    status NVARCHAR(32) NOT NULL CONSTRAINT DF_sochg_st DEFAULT 'GENERATED',
    created_by INT NULL,
    created_at NVARCHAR(40) NOT NULL
  );
END;
GO

-- ============================================================================
-- 4. Phase 5: Customer Credit Hold & AR Aging Gate, QA Calibration, SLA Escalations
-- ============================================================================
IF OBJECT_ID(N'dbo.customers', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.customers', 'credit_hold') IS NULL
    ALTER TABLE dbo.customers ADD credit_hold BIT NOT NULL CONSTRAINT DF_cust_chold DEFAULT 0;
  IF COL_LENGTH('dbo.customers', 'credit_hold_reason') IS NULL
    ALTER TABLE dbo.customers ADD credit_hold_reason NVARCHAR(500) NULL;
  IF COL_LENGTH('dbo.customers', 'credit_hold_by') IS NULL
    ALTER TABLE dbo.customers ADD credit_hold_by INT NULL;
  IF COL_LENGTH('dbo.customers', 'credit_hold_at') IS NULL
    ALTER TABLE dbo.customers ADD credit_hold_at NVARCHAR(40) NULL;
  IF COL_LENGTH('dbo.customers', 'max_overdue_days') IS NULL
    ALTER TABLE dbo.customers ADD max_overdue_days INT NOT NULL CONSTRAINT DF_cust_mod DEFAULT 60;
END;
GO

IF OBJECT_ID(N'dbo.qa_calibration_instruments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.qa_calibration_instruments (
    id INT NOT NULL PRIMARY KEY,
    instrument_code NVARCHAR(80) NOT NULL UNIQUE,
    name NVARCHAR(240) NOT NULL,
    category NVARCHAR(80) NULL,
    make NVARCHAR(120) NULL,
    model NVARCHAR(120) NULL,
    serial_no NVARCHAR(120) NULL,
    last_calibrated_date NVARCHAR(20) NULL,
    calibration_due_date NVARCHAR(20) NOT NULL,
    certificate_no NVARCHAR(120) NULL,
    cal_agency NVARCHAR(200) NULL,
    status NVARCHAR(32) NOT NULL CONSTRAINT DF_qai_st DEFAULT 'CALIBRATED',
    is_active BIT NOT NULL CONSTRAINT DF_qai_act DEFAULT 1,
    created_at NVARCHAR(40) NOT NULL,
    updated_at NVARCHAR(40) NULL
  );
END;
GO

IF OBJECT_ID(N'dbo.qa_reports', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.qa_reports', 'instrument_ids_json') IS NULL
    ALTER TABLE dbo.qa_reports ADD instrument_ids_json NVARCHAR(MAX) NULL;
END;
GO

IF OBJECT_ID(N'dbo.sla_escalation_logs', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sla_escalation_logs (
    id INT NOT NULL PRIMARY KEY,
    entity_type NVARCHAR(40) NOT NULL,
    entity_id INT NOT NULL,
    entity_ref NVARCHAR(80) NOT NULL,
    sla_bucket NVARCHAR(40) NOT NULL,
    escalation_date NVARCHAR(20) NOT NULL,
    task_id INT NULL,
    created_at NVARCHAR(40) NOT NULL
  );
  CREATE UNIQUE INDEX UX_sla_esc_dedup ON dbo.sla_escalation_logs(entity_type, entity_id, sla_bucket, escalation_date);
END;
GO
