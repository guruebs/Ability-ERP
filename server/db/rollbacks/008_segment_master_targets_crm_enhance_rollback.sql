-- 008_segment_master_targets_crm_enhance_rollback.sql
-- Safe Rollback Script for Migration 008 (run manually only if reverting 008)
-- Note: Preserves existing pre-008 data. Drop new 008 columns/tables in reverse dependency order.

-- 1. Remove added columns on existing operational tables (only if safe & needed)
IF OBJECT_ID(N'dbo.service_orders', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.service_orders', 'site_address') IS NOT NULL ALTER TABLE dbo.service_orders DROP COLUMN site_address;
  IF COL_LENGTH('dbo.service_orders', 'project_name') IS NOT NULL ALTER TABLE dbo.service_orders DROP COLUMN project_name;
  IF COL_LENGTH('dbo.service_orders', 'revenue_type') IS NOT NULL ALTER TABLE dbo.service_orders DROP COLUMN revenue_type;
  IF COL_LENGTH('dbo.service_orders', 'industry') IS NOT NULL ALTER TABLE dbo.service_orders DROP COLUMN industry;
  IF COL_LENGTH('dbo.service_orders', 'business_segment') IS NOT NULL ALTER TABLE dbo.service_orders DROP COLUMN business_segment;
  IF COL_LENGTH('dbo.service_orders', 'business_segment_id') IS NOT NULL ALTER TABLE dbo.service_orders DROP COLUMN business_segment_id;
END
GO

IF OBJECT_ID(N'dbo.amc_contracts', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.amc_contracts', 'project_code') IS NOT NULL ALTER TABLE dbo.amc_contracts DROP COLUMN project_code;
  IF COL_LENGTH('dbo.amc_contracts', 'revenue_type') IS NOT NULL ALTER TABLE dbo.amc_contracts DROP COLUMN revenue_type;
  IF COL_LENGTH('dbo.amc_contracts', 'industry') IS NOT NULL ALTER TABLE dbo.amc_contracts DROP COLUMN industry;
  IF COL_LENGTH('dbo.amc_contracts', 'business_segment') IS NOT NULL ALTER TABLE dbo.amc_contracts DROP COLUMN business_segment;
  IF COL_LENGTH('dbo.amc_contracts', 'business_segment_id') IS NOT NULL ALTER TABLE dbo.amc_contracts DROP COLUMN business_segment_id;
END
GO

IF OBJECT_ID(N'dbo.invoices', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.invoices', 'revenue_type') IS NOT NULL ALTER TABLE dbo.invoices DROP COLUMN revenue_type;
  IF COL_LENGTH('dbo.invoices', 'industry') IS NOT NULL ALTER TABLE dbo.invoices DROP COLUMN industry;
  IF COL_LENGTH('dbo.invoices', 'business_segment') IS NOT NULL ALTER TABLE dbo.invoices DROP COLUMN business_segment;
  IF COL_LENGTH('dbo.invoices', 'business_segment_id') IS NOT NULL ALTER TABLE dbo.invoices DROP COLUMN business_segment_id;
  IF COL_LENGTH('dbo.invoices', 'service_order_id') IS NOT NULL ALTER TABLE dbo.invoices DROP COLUMN service_order_id;
END
GO

IF OBJECT_ID(N'dbo.orders', N'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.orders', 'quotation_id') IS NOT NULL ALTER TABLE dbo.orders DROP COLUMN quotation_id;
  IF COL_LENGTH('dbo.orders', 'enquiry_id') IS NOT NULL ALTER TABLE dbo.orders DROP COLUMN enquiry_id;
  IF COL_LENGTH('dbo.orders', 'revenue_type') IS NOT NULL ALTER TABLE dbo.orders DROP COLUMN revenue_type;
  IF COL_LENGTH('dbo.orders', 'industry') IS NOT NULL ALTER TABLE dbo.orders DROP COLUMN industry;
  IF COL_LENGTH('dbo.orders', 'business_segment_id') IS NOT NULL ALTER TABLE dbo.orders DROP COLUMN business_segment_id;
END
GO

-- 2. Drop newly introduced 008 tables
IF OBJECT_ID(N'dbo.receipts', N'U') IS NOT NULL DROP TABLE dbo.receipts;
IF OBJECT_ID(N'dbo.quotations', N'U') IS NOT NULL DROP TABLE dbo.quotations;
IF OBJECT_ID(N'dbo.enquiries', N'U') IS NOT NULL DROP TABLE dbo.enquiries;
IF OBJECT_ID(N'dbo.leads', N'U') IS NOT NULL DROP TABLE dbo.leads;
IF OBJECT_ID(N'dbo.sales_target_revisions', N'U') IS NOT NULL DROP TABLE dbo.sales_target_revisions;
IF OBJECT_ID(N'dbo.sales_targets', N'U') IS NOT NULL DROP TABLE dbo.sales_targets;
IF OBJECT_ID(N'dbo.business_segments', N'U') IS NOT NULL DROP TABLE dbo.business_segments;
GO

-- 3. Remove migration 008 record from schema_migrations if reverting
IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NOT NULL
  DELETE FROM dbo.schema_migrations WHERE version = N'008';
GO
