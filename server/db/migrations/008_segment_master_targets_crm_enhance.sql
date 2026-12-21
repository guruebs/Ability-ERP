-- 008_segment_master_targets_crm_enhance.sql
-- Ability ERP - SQL Server 2022 Non-Destructive Schema Extension for:
-- 1. Centralized Business Segment Master (dbo.business_segments)
-- 2. Manual Sales Targets & Immutable Revision Audit (dbo.sales_targets, dbo.sales_target_revisions)
-- 3. Business Segment, Industry & Revenue Type across CRM, Orders, Invoices, Receipts, Service & AMC

-- ============================================================================
-- 1. Centralized Business Segment Master
-- ============================================================================
IF OBJECT_ID(N'dbo.business_segments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.business_segments (
    id INT NOT NULL PRIMARY KEY,
    code NVARCHAR(64) NOT NULL,
    name NVARCHAR(180) NOT NULL,
    category NVARCHAR(120) NOT NULL,
    description NVARCHAR(500) NULL,
    display_order INT NOT NULL CONSTRAINT DF_bs_order DEFAULT 0,
    is_active BIT NOT NULL CONSTRAINT DF_bs_active DEFAULT 1,
    created_by INT NULL,
    created_at NVARCHAR(40) NULL,
    updated_by INT NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE UNIQUE INDEX UX_business_segments_name ON dbo.business_segments (name);
  CREATE UNIQUE INDEX UX_business_segments_code ON dbo.business_segments (code);
  CREATE INDEX IX_business_segments_category_active ON dbo.business_segments (category, is_active);
END
GO

-- ============================================================================
-- 2. Granular Manual Sales Targets & Revision Audit History
-- ============================================================================
IF OBJECT_ID(N'dbo.sales_targets', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sales_targets (
    id INT NOT NULL PRIMARY KEY,
    financial_year NVARCHAR(20) NOT NULL,
    salesperson_id INT NOT NULL,
    salesperson_name NVARCHAR(180) NULL,
    business_segment_id INT NOT NULL,
    business_segment_name NVARCHAR(180) NULL,
    m4 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m4 DEFAULT 0,
    m5 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m5 DEFAULT 0,
    m6 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m6 DEFAULT 0,
    m7 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m7 DEFAULT 0,
    m8 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m8 DEFAULT 0,
    m9 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m9 DEFAULT 0,
    m10 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m10 DEFAULT 0,
    m11 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m11 DEFAULT 0,
    m12 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m12 DEFAULT 0,
    m1 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m1 DEFAULT 0,
    m2 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m2 DEFAULT 0,
    m3 DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_m3 DEFAULT 0,
    q1_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_q1 DEFAULT 0,
    q2_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_q2 DEFAULT 0,
    q3_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_q3 DEFAULT 0,
    q4_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_q4 DEFAULT 0,
    annual_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_st_ann DEFAULT 0,
    notes NVARCHAR(500) NULL,
    created_by INT NULL,
    created_at NVARCHAR(40) NULL,
    updated_by INT NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE UNIQUE INDEX UX_sales_targets_fy_sp_seg ON dbo.sales_targets (financial_year, salesperson_id, business_segment_id);
  CREATE INDEX IX_sales_targets_fy ON dbo.sales_targets (financial_year, salesperson_id);
END
GO

IF OBJECT_ID(N'dbo.sales_target_revisions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sales_target_revisions (
    id INT NOT NULL PRIMARY KEY,
    target_id INT NOT NULL,
    financial_year NVARCHAR(20) NOT NULL,
    salesperson_id INT NOT NULL,
    salesperson_name NVARCHAR(180) NULL,
    business_segment_id INT NOT NULL,
    business_segment_name NVARCHAR(180) NULL,
    action NVARCHAR(32) NOT NULL,
    previous_months_json NVARCHAR(MAX) NULL,
    new_months_json NVARCHAR(MAX) NULL,
    previous_annual_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_str_prev DEFAULT 0,
    new_annual_target DECIMAL(18,2) NOT NULL CONSTRAINT DF_str_new DEFAULT 0,
    changed_by_user_id INT NULL,
    changed_by_name NVARCHAR(180) NULL,
    reason NVARCHAR(500) NULL,
    created_at NVARCHAR(40) NOT NULL
  );
  CREATE INDEX IX_sales_target_revisions_fy ON dbo.sales_target_revisions (financial_year, salesperson_id, created_at);
END
GO

-- ============================================================================
-- 3. CRM Tables (Leads, Enquiries, Quotations) & Customer Receipts
--    Safe additive creation so relational SQL mirrors full Lead-to-Collection
-- ============================================================================
IF OBJECT_ID(N'dbo.leads', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.leads (
    id INT NOT NULL PRIMARY KEY,
    lead_no NVARCHAR(64) NOT NULL,
    financial_year NVARCHAR(20) NULL,
    company_name NVARCHAR(240) NOT NULL,
    contact_person NVARCHAR(160) NULL,
    designation NVARCHAR(120) NULL,
    phone NVARCHAR(60) NULL,
    email NVARCHAR(160) NULL,
    city NVARCHAR(120) NULL,
    state NVARCHAR(120) NULL,
    industry NVARCHAR(160) NULL,
    business_segment_id INT NULL,
    business_segment NVARCHAR(180) NULL,
    lead_source NVARCHAR(120) NULL,
    order_type NVARCHAR(80) NULL,
    expected_value DECIMAL(18,2) NOT NULL CONSTRAINT DF_leads_ev DEFAULT 0,
    expected_closure_date NVARCHAR(20) NULL,
    stage NVARCHAR(40) NOT NULL CONSTRAINT DF_leads_stg DEFAULT 'NEW',
    owner_id INT NULL,
    converted_enquiry_id INT NULL,
    notes NVARCHAR(MAX) NULL,
    created_by INT NULL,
    created_at NVARCHAR(40) NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE INDEX IX_leads_seg_stage ON dbo.leads (business_segment_id, stage);
END
GO

IF OBJECT_ID(N'dbo.enquiries', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.enquiries (
    id INT NOT NULL PRIMARY KEY,
    enquiry_no NVARCHAR(64) NOT NULL,
    financial_year NVARCHAR(20) NULL,
    enquiry_date NVARCHAR(20) NULL,
    customer_id INT NULL,
    lead_id INT NULL,
    business_segment_id INT NULL,
    business_segment NVARCHAR(180) NULL,
    industry NVARCHAR(160) NULL,
    revenue_type NVARCHAR(80) NULL,
    project_name NVARCHAR(300) NULL,
    project_location NVARCHAR(240) NULL,
    order_type NVARCHAR(80) NULL,
    rfq_reference NVARCHAR(160) NULL,
    expected_value DECIMAL(18,2) NOT NULL CONSTRAINT DF_enq_ev DEFAULT 0,
    expected_closure_date NVARCHAR(20) NULL,
    priority NVARCHAR(32) NULL,
    stage NVARCHAR(40) NOT NULL CONSTRAINT DF_enq_stg DEFAULT 'DRAFT',
    next_action NVARCHAR(300) NULL,
    next_action_date NVARCHAR(20) NULL,
    owner_id INT NULL,
    scope NVARCHAR(MAX) NULL,
    remarks NVARCHAR(MAX) NULL,
    created_at NVARCHAR(40) NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE INDEX IX_enquiries_seg_stage ON dbo.enquiries (business_segment_id, stage);
END
GO

IF OBJECT_ID(N'dbo.quotations', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.quotations (
    id INT NOT NULL PRIMARY KEY,
    quotation_no NVARCHAR(64) NOT NULL,
    base_no NVARCHAR(64) NULL,
    revision INT NOT NULL CONSTRAINT DF_qtn_rev DEFAULT 0,
    financial_year NVARCHAR(20) NULL,
    quotation_date NVARCHAR(20) NULL,
    customer_id INT NULL,
    enquiry_id INT NULL,
    order_id INT NULL,
    service_order_id INT NULL,
    business_segment_id INT NULL,
    business_segment NVARCHAR(180) NULL,
    industry NVARCHAR(160) NULL,
    revenue_type NVARCHAR(80) NULL,
    order_type NVARCHAR(80) NULL,
    project_name NVARCHAR(300) NULL,
    project_location NVARCHAR(240) NULL,
    net_price DECIMAL(18,2) NOT NULL CONSTRAINT DF_qtn_net DEFAULT 0,
    tax_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_qtn_tax DEFAULT 0,
    grand_total DECIMAL(18,2) NOT NULL CONSTRAINT DF_qtn_tot DEFAULT 0,
    status NVARCHAR(40) NOT NULL CONSTRAINT DF_qtn_st DEFAULT 'DRAFT',
    outcome NVARCHAR(40) NULL,
    created_by INT NULL,
    created_at NVARCHAR(40) NULL,
    updated_at NVARCHAR(40) NULL
  );
  CREATE INDEX IX_quotations_seg_status ON dbo.quotations (business_segment_id, status);
END
GO

IF OBJECT_ID(N'dbo.receipts', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.receipts (
    id INT NOT NULL PRIMARY KEY,
    receipt_no NVARCHAR(64) NOT NULL,
    customer_id INT NULL,
    invoice_id INT NULL,
    order_id INT NULL,
    business_segment_id INT NULL,
    business_segment NVARCHAR(180) NULL,
    industry NVARCHAR(160) NULL,
    revenue_type NVARCHAR(80) NULL,
    receipt_date NVARCHAR(20) NULL,
    amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_rcpt_amt DEFAULT 0,
    mode NVARCHAR(40) NULL,
    reference NVARCHAR(160) NULL,
    created_by INT NULL,
    created_at NVARCHAR(40) NULL
  );
  CREATE INDEX IX_receipts_seg ON dbo.receipts (business_segment_id, receipt_date);
END
GO

-- ============================================================================
-- 4. Extend Existing Operational Tables Non-Destructively
--    (dbo.orders, dbo.invoices, dbo.amc_contracts, dbo.service_orders)
-- ============================================================================
IF OBJECT_ID(N'dbo.orders', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.orders', 'business_segment_id') IS NULL
    ALTER TABLE dbo.orders ADD business_segment_id INT NULL;
  IF COL_LENGTH('dbo.orders', 'industry') IS NULL
    ALTER TABLE dbo.orders ADD industry NVARCHAR(160) NULL;
  IF COL_LENGTH('dbo.orders', 'revenue_type') IS NULL
    ALTER TABLE dbo.orders ADD revenue_type NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.orders', 'enquiry_id') IS NULL
    ALTER TABLE dbo.orders ADD enquiry_id INT NULL;
  IF COL_LENGTH('dbo.orders', 'quotation_id') IS NULL
    ALTER TABLE dbo.orders ADD quotation_id INT NULL;
END
GO

IF OBJECT_ID(N'dbo.invoices', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.invoices', 'service_order_id') IS NULL
    ALTER TABLE dbo.invoices ADD service_order_id INT NULL;
  IF COL_LENGTH('dbo.invoices', 'business_segment_id') IS NULL
    ALTER TABLE dbo.invoices ADD business_segment_id INT NULL;
  IF COL_LENGTH('dbo.invoices', 'business_segment') IS NULL
    ALTER TABLE dbo.invoices ADD business_segment NVARCHAR(180) NULL;
  IF COL_LENGTH('dbo.invoices', 'industry') IS NULL
    ALTER TABLE dbo.invoices ADD industry NVARCHAR(160) NULL;
  IF COL_LENGTH('dbo.invoices', 'revenue_type') IS NULL
    ALTER TABLE dbo.invoices ADD revenue_type NVARCHAR(80) NULL;
END
GO

IF OBJECT_ID(N'dbo.amc_contracts', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.amc_contracts', 'business_segment_id') IS NULL
    ALTER TABLE dbo.amc_contracts ADD business_segment_id INT NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'business_segment') IS NULL
    ALTER TABLE dbo.amc_contracts ADD business_segment NVARCHAR(180) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'industry') IS NULL
    ALTER TABLE dbo.amc_contracts ADD industry NVARCHAR(160) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'revenue_type') IS NULL
    ALTER TABLE dbo.amc_contracts ADD revenue_type NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.amc_contracts', 'project_code') IS NULL
    ALTER TABLE dbo.amc_contracts ADD project_code NVARCHAR(80) NULL;
END
GO

IF OBJECT_ID(N'dbo.service_orders', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.service_orders', 'business_segment_id') IS NULL
    ALTER TABLE dbo.service_orders ADD business_segment_id INT NULL;
  IF COL_LENGTH('dbo.service_orders', 'business_segment') IS NULL
    ALTER TABLE dbo.service_orders ADD business_segment NVARCHAR(180) NULL;
  IF COL_LENGTH('dbo.service_orders', 'industry') IS NULL
    ALTER TABLE dbo.service_orders ADD industry NVARCHAR(160) NULL;
  IF COL_LENGTH('dbo.service_orders', 'revenue_type') IS NULL
    ALTER TABLE dbo.service_orders ADD revenue_type NVARCHAR(80) NULL;
  IF COL_LENGTH('dbo.service_orders', 'project_name') IS NULL
    ALTER TABLE dbo.service_orders ADD project_name NVARCHAR(300) NULL;
  IF COL_LENGTH('dbo.service_orders', 'site_address') IS NULL
    ALTER TABLE dbo.service_orders ADD site_address NVARCHAR(500) NULL;
END
GO
