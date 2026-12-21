-- Ability ERP - Migration 002: Vendor Registration, Invoice & Payment Schema (SQL Server 2022)
-- Safe and repeatable: never drops databases, tables, or existing business records.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.vendor_applications', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_applications (
        id INT NOT NULL PRIMARY KEY,
        application_no NVARCHAR(60) NOT NULL UNIQUE,
        tracking_token NVARCHAR(120) NULL,
        company_name NVARCHAR(240) NOT NULL,
        business_type NVARCHAR(60) NULL,
        status NVARCHAR(40) NOT NULL,
        vendor_id INT NULL,
        vendor_code NVARCHAR(40) NULL,
        vendor_category NVARCHAR(100) NULL,
        submitted_at NVARCHAR(64) NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_vendor_apps_status' AND object_id = OBJECT_ID(N'dbo.vendor_applications'))
    CREATE INDEX IX_vendor_apps_status ON dbo.vendor_applications (status);
GO

IF OBJECT_ID(N'dbo.vendor_contacts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_contacts (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NULL,
        application_id INT NULL,
        contact_person NVARCHAR(150) NULL,
        designation NVARCHAR(100) NULL,
        mobile NVARCHAR(30) NULL,
        email NVARCHAR(180) NULL,
        website NVARCHAR(200) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_addresses', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_addresses (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NULL,
        application_id INT NULL,
        address NVARCHAR(500) NULL,
        city NVARCHAR(100) NULL,
        state NVARCHAR(100) NULL,
        pincode NVARCHAR(20) NULL,
        country NVARCHAR(80) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_tax_details', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_tax_details (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NULL,
        application_id INT NULL,
        pan NVARCHAR(20) NULL,
        gst_registered BIT NOT NULL CONSTRAINT DF_vtax_gstreg DEFAULT (0),
        gstin NVARCHAR(30) NULL,
        gst_type NVARCHAR(60) NULL,
        gst_address NVARCHAR(500) NULL,
        msme_registered BIT NOT NULL CONSTRAINT DF_vtax_msme DEFAULT (0),
        udyam_no NVARCHAR(60) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_bank_details', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_bank_details (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NULL,
        application_id INT NULL,
        account_holder_name NVARCHAR(180) NULL,
        bank_name NVARCHAR(180) NULL,
        branch_name NVARCHAR(180) NULL,
        account_number_enc NVARCHAR(500) NULL,
        account_number_masked NVARCHAR(40) NULL,
        ifsc_code NVARCHAR(20) NULL,
        account_type NVARCHAR(40) NULL,
        verified BIT NOT NULL CONSTRAINT DF_vbank_verified DEFAULT (0)
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_documents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_documents (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NULL,
        application_id INT NULL,
        doc_type NVARCHAR(60) NOT NULL,
        original_filename NVARCHAR(260) NOT NULL,
        rel_path NVARCHAR(500) NOT NULL,
        file_size BIGINT NULL,
        sha256 NVARCHAR(64) NULL,
        uploaded_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_approval_history', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_approval_history (
        id INT NOT NULL PRIMARY KEY,
        application_id INT NOT NULL,
        action NVARCHAR(40) NOT NULL,
        from_status NVARCHAR(40) NULL,
        to_status NVARCHAR(40) NOT NULL,
        actor_name NVARCHAR(150) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_users', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_users (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NOT NULL,
        username NVARCHAR(80) NOT NULL UNIQUE,
        email NVARCHAR(180) NOT NULL,
        password_hash NVARCHAR(200) NOT NULL,
        must_change_password BIT NOT NULL CONSTRAINT DF_vusers_mcp DEFAULT (1),
        is_active BIT NOT NULL CONSTRAINT DF_vusers_active DEFAULT (1),
        created_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_change_requests', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_change_requests (
        id INT NOT NULL PRIMARY KEY,
        vendor_id INT NOT NULL,
        request_type NVARCHAR(40) NOT NULL,
        status NVARCHAR(40) NOT NULL,
        payload_json NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_invoices', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_invoices (
        id INT NOT NULL PRIMARY KEY,
        erp_invoice_ref NVARCHAR(60) NOT NULL UNIQUE,
        vendor_id INT NOT NULL,
        vendor_code NVARCHAR(40) NULL,
        vendor_name NVARCHAR(240) NULL,
        invoice_number NVARCHAR(80) NOT NULL,
        invoice_date NVARCHAR(20) NOT NULL,
        po_number NVARCHAR(80) NULL,
        project_name NVARCHAR(240) NULL,
        basic_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_basic DEFAULT (0),
        cgst DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_cgst DEFAULT (0),
        sgst DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_sgst DEFAULT (0),
        igst DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_igst DEFAULT (0),
        other_charges DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_other DEFAULT (0),
        tds_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_tds DEFAULT (0),
        total_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_total DEFAULT (0),
        paid_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_vinv_paid DEFAULT (0),
        status NVARCHAR(40) NOT NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_vendor_invoices_vendor_status' AND object_id = OBJECT_ID(N'dbo.vendor_invoices'))
    CREATE INDEX IX_vendor_invoices_vendor_status ON dbo.vendor_invoices (vendor_id, status);
GO

IF OBJECT_ID(N'dbo.vendor_invoice_documents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_invoice_documents (
        id INT NOT NULL PRIMARY KEY,
        invoice_id INT NOT NULL,
        doc_kind NVARCHAR(40) NOT NULL,
        original_filename NVARCHAR(260) NOT NULL,
        rel_path NVARCHAR(500) NOT NULL,
        sha256 NVARCHAR(64) NULL,
        uploaded_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.invoice_approval_history', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.invoice_approval_history (
        id INT NOT NULL PRIMARY KEY,
        invoice_id INT NOT NULL,
        stage NVARCHAR(40) NOT NULL,
        action NVARCHAR(40) NOT NULL,
        actor_name NVARCHAR(150) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.vendor_payments', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.vendor_payments (
        id INT NOT NULL PRIMARY KEY,
        payment_ref NVARCHAR(60) NOT NULL UNIQUE,
        vendor_id INT NOT NULL,
        invoice_id INT NOT NULL,
        amount DECIMAL(18,2) NOT NULL,
        tds_deducted DECIMAL(18,2) NOT NULL CONSTRAINT DF_vpay_tds DEFAULT (0),
        payment_date NVARCHAR(20) NULL,
        utr_reference NVARCHAR(120) NULL,
        status NVARCHAR(40) NOT NULL,
        created_by_user_id INT NULL,
        approved_by_user_id INT NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_vendor_payments_status' AND object_id = OBJECT_ID(N'dbo.vendor_payments'))
    CREATE INDEX IX_vendor_payments_status ON dbo.vendor_payments (status);
GO

IF OBJECT_ID(N'dbo.payment_approval_history', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.payment_approval_history (
        id INT NOT NULL PRIMARY KEY,
        payment_id INT NOT NULL,
        action NVARCHAR(40) NOT NULL,
        actor_name NVARCHAR(150) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.email_templates', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_templates (
        event_key NVARCHAR(80) NOT NULL PRIMARY KEY,
        name NVARCHAR(160) NOT NULL,
        subject NVARCHAR(300) NOT NULL,
        body NVARCHAR(MAX) NOT NULL,
        enabled BIT NOT NULL CONSTRAINT DF_etpl_enabled DEFAULT (1)
    );
END
GO

IF OBJECT_ID(N'dbo.email_outbox', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_outbox (
        id INT NOT NULL PRIMARY KEY,
        event_key NVARCHAR(80) NOT NULL,
        to_email NVARCHAR(240) NOT NULL,
        subject NVARCHAR(300) NOT NULL,
        status NVARCHAR(40) NOT NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_email_outbox_event' AND object_id = OBJECT_ID(N'dbo.email_outbox'))
    CREATE INDEX IX_email_outbox_event ON dbo.email_outbox (event_key, created_at DESC);
GO
