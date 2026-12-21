-- Ability ERP - Migration 001: Initial ERP Schema & Indexes (SQL Server 2022)
-- Safe and repeatable: never drops databases, tables, or existing business records.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.schema_migrations (
        id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        version NVARCHAR(32) NOT NULL UNIQUE,
        name NVARCHAR(200) NOT NULL,
        checksum NVARCHAR(64) NOT NULL,
        applied_at DATETIME2 NOT NULL CONSTRAINT DF_schema_migrations_applied_at DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID(N'dbo.erp_state_snapshots', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.erp_state_snapshots (
        state_key NVARCHAR(64) NOT NULL PRIMARY KEY,
        schema_version NVARCHAR(32) NOT NULL,
        payload_json NVARCHAR(MAX) NOT NULL,
        checksum NVARCHAR(64) NOT NULL,
        updated_at DATETIME2 NOT NULL CONSTRAINT DF_erp_state_snapshots_updated_at DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID(N'dbo.erp_settings', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.erp_settings (
        setting_key NVARCHAR(120) NOT NULL PRIMARY KEY,
        setting_value NVARCHAR(MAX) NULL,
        updated_at DATETIME2 NOT NULL CONSTRAINT DF_erp_settings_updated_at DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID(N'dbo.departments', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.departments (
        id INT NOT NULL PRIMARY KEY,
        code NVARCHAR(20) NOT NULL UNIQUE,
        name NVARCHAR(120) NOT NULL,
        data_scope NVARCHAR(30) NOT NULL,
        commercial_access BIT NOT NULL CONSTRAINT DF_departments_commercial DEFAULT (0),
        is_active BIT NOT NULL CONSTRAINT DF_departments_active DEFAULT (1)
    );
END
GO

IF OBJECT_ID(N'dbo.roles', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.roles (
        id INT NOT NULL PRIMARY KEY,
        name NVARCHAR(120) NOT NULL UNIQUE,
        department_id INT NOT NULL,
        department_code NVARCHAR(20) NULL,
        level NVARCHAR(30) NULL,
        is_active BIT NOT NULL CONSTRAINT DF_roles_active DEFAULT (1),
        permissions_json NVARCHAR(MAX) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.users', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.users (
        id INT NOT NULL PRIMARY KEY,
        employee_code NVARCHAR(40) NOT NULL,
        username NVARCHAR(80) NOT NULL UNIQUE,
        full_name NVARCHAR(150) NOT NULL,
        email NVARCHAR(180) NULL,
        department_id INT NOT NULL,
        role_id INT NOT NULL,
        password_hash NVARCHAR(200) NOT NULL,
        mfa_enabled BIT NOT NULL CONSTRAINT DF_users_mfa DEFAULT (0),
        must_change_password BIT NOT NULL CONSTRAINT DF_users_mcp DEFAULT (0),
        is_active BIT NOT NULL CONSTRAINT DF_users_active DEFAULT (1),
        last_login_at NVARCHAR(64) NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_users_department_id' AND object_id = OBJECT_ID(N'dbo.users'))
    CREATE INDEX IX_users_department_id ON dbo.users (department_id);
GO

IF OBJECT_ID(N'dbo.financial_years', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.financial_years (
        id INT NOT NULL PRIMARY KEY,
        code NVARCHAR(20) NOT NULL UNIQUE,
        label NVARCHAR(60) NOT NULL,
        start_date NVARCHAR(20) NOT NULL,
        end_date NVARCHAR(20) NOT NULL,
        status NVARCHAR(20) NOT NULL,
        is_default BIT NOT NULL CONSTRAINT DF_fy_default DEFAULT (0),
        is_current BIT NOT NULL CONSTRAINT DF_fy_current DEFAULT (0)
    );
END
GO

IF OBJECT_ID(N'dbo.document_sequences', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.document_sequences (
        id INT NOT NULL PRIMARY KEY,
        doc_type NVARCHAR(40) NOT NULL,
        financial_year NVARCHAR(20) NOT NULL,
        prefix NVARCHAR(80) NOT NULL,
        next_seq INT NOT NULL,
        padding INT NOT NULL,
        scope NVARCHAR(20) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_doc_seq_type_fy' AND object_id = OBJECT_ID(N'dbo.document_sequences'))
    CREATE INDEX IX_doc_seq_type_fy ON dbo.document_sequences (doc_type, financial_year);
GO

IF OBJECT_ID(N'dbo.customers', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.customers (
        id INT NOT NULL PRIMARY KEY,
        customer_code NVARCHAR(40) NULL,
        name NVARCHAR(240) NOT NULL,
        gstin NVARCHAR(30) NULL,
        pan NVARCHAR(20) NULL,
        city NVARCHAR(100) NULL,
        is_active BIT NOT NULL CONSTRAINT DF_customers_active DEFAULT (1),
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_customers_code' AND object_id = OBJECT_ID(N'dbo.customers'))
    CREATE INDEX IX_customers_code ON dbo.customers (customer_code);
GO

IF OBJECT_ID(N'dbo.vendors', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendors (
        id INT NOT NULL PRIMARY KEY,
        vendor_code NVARCHAR(40) NULL,
        name NVARCHAR(240) NOT NULL,
        category NVARCHAR(100) NULL,
        gstin NVARCHAR(30) NULL,
        pan NVARCHAR(20) NULL,
        status NVARCHAR(40) NULL,
        is_active BIT NOT NULL CONSTRAINT DF_vendors_active DEFAULT (1),
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_vendors_code' AND object_id = OBJECT_ID(N'dbo.vendors'))
    CREATE INDEX IX_vendors_code ON dbo.vendors (vendor_code);
GO

IF OBJECT_ID(N'dbo.orders', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.orders (
        id INT NOT NULL PRIMARY KEY,
        order_no NVARCHAR(80) NOT NULL,
        financial_year NVARCHAR(20) NULL,
        order_date NVARCHAR(20) NULL,
        customer_id INT NULL,
        project_name NVARCHAR(250) NULL,
        order_value DECIMAL(18,2) NULL,
        status NVARCHAR(40) NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_order_no' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_order_no ON dbo.orders (order_no);
GO

IF OBJECT_ID(N'dbo.purchase_orders', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.purchase_orders (
        id INT NOT NULL PRIMARY KEY,
        po_no NVARCHAR(80) NOT NULL,
        vendor_id INT NULL,
        order_id INT NULL,
        po_date NVARCHAR(20) NULL,
        total_amount DECIMAL(18,2) NULL,
        status NVARCHAR(40) NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_po_no' AND object_id = OBJECT_ID(N'dbo.purchase_orders'))
    CREATE INDEX IX_po_no ON dbo.purchase_orders (po_no);
GO

IF OBJECT_ID(N'dbo.documents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.documents (
        id INT NOT NULL PRIMARY KEY,
        doc_no NVARCHAR(80) NOT NULL,
        order_id INT NULL,
        category_code NVARCHAR(40) NULL,
        filename NVARCHAR(260) NULL,
        rel_path NVARCHAR(500) NULL,
        sha256 NVARCHAR(64) NULL,
        status NVARCHAR(40) NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_documents_order_id' AND object_id = OBJECT_ID(N'dbo.documents'))
    CREATE INDEX IX_documents_order_id ON dbo.documents (order_id);
GO

IF OBJECT_ID(N'dbo.qr_tokens', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.qr_tokens (
        id INT NOT NULL PRIMARY KEY,
        token NVARCHAR(120) NOT NULL UNIQUE,
        entity_type NVARCHAR(30) NOT NULL,
        entity_id INT NOT NULL,
        is_active BIT NOT NULL CONSTRAINT DF_qr_active DEFAULT (1),
        created_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.audit_logs (
        id INT NOT NULL PRIMARY KEY,
        created_at NVARCHAR(64) NOT NULL,
        username NVARCHAR(80) NULL,
        department NVARCHAR(20) NULL,
        module NVARCHAR(60) NOT NULL,
        event_type NVARCHAR(60) NOT NULL,
        record_id NVARCHAR(120) NULL,
        order_no NVARCHAR(80) NULL,
        ip_address NVARCHAR(64) NULL,
        remarks NVARCHAR(MAX) NULL,
        prev_hash NVARCHAR(64) NULL,
        entry_hash NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_audit_logs_created_at' AND object_id = OBJECT_ID(N'dbo.audit_logs'))
    CREATE INDEX IX_audit_logs_created_at ON dbo.audit_logs (created_at DESC);
GO

IF OBJECT_ID(N'dbo.login_history', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.login_history (
        id INT NOT NULL PRIMARY KEY,
        created_at NVARCHAR(64) NOT NULL,
        user_id INT NULL,
        username NVARCHAR(80) NULL,
        event NVARCHAR(40) NOT NULL,
        ip_address NVARCHAR(64) NULL,
        remarks NVARCHAR(500) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.backups', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.backups (
        id INT NOT NULL PRIMARY KEY,
        snapshot_name NVARCHAR(160) NOT NULL,
        scope NVARCHAR(40) NOT NULL,
        target_kind NVARCHAR(40) NULL,
        size_bytes BIGINT NULL,
        sha256 NVARCHAR(64) NULL,
        status NVARCHAR(40) NULL,
        created_by NVARCHAR(80) NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO
