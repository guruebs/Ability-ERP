-- Ability ERP - Migration 004: Trading & AMC Order Workflow Automation Schema (SQL Server 2022)
-- Safe and repeatable: purely additive IF COL_LENGTH / IF OBJECT_ID IS NULL statements.
-- Never drops databases, tables, columns, or existing business records.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend dbo.orders with workflow, routing, and AMC assignment metadata
IF COL_LENGTH(N'dbo.orders', N'end_customer') IS NULL
    ALTER TABLE dbo.orders ADD end_customer NVARCHAR(240) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'sales_person_id') IS NULL
    ALTER TABLE dbo.orders ADD sales_person_id INT NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'assigned_department') IS NULL
    ALTER TABLE dbo.orders ADD assigned_department NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'workflow_type') IS NULL
    ALTER TABLE dbo.orders ADD workflow_type NVARCHAR(40) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'workflow_stage') IS NULL
    ALTER TABLE dbo.orders ADD workflow_stage NVARCHAR(60) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'current_department') IS NULL
    ALTER TABLE dbo.orders ADD current_department NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'next_department') IS NULL
    ALTER TABLE dbo.orders ADD next_department NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'current_responsible_user_id') IS NULL
    ALTER TABLE dbo.orders ADD current_responsible_user_id INT NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'previous_status') IS NULL
    ALTER TABLE dbo.orders ADD previous_status NVARCHAR(40) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'partial_invoicing_approved') IS NULL
    ALTER TABLE dbo.orders ADD partial_invoicing_approved BIT NOT NULL CONSTRAINT DF_orders_partial_inv DEFAULT (0);
GO

IF COL_LENGTH(N'dbo.orders', N'requires_advance_payment') IS NULL
    ALTER TABLE dbo.orders ADD requires_advance_payment BIT NOT NULL CONSTRAINT DF_orders_req_adv DEFAULT (0);
GO

IF COL_LENGTH(N'dbo.orders', N'amc_contract_id') IS NULL
    ALTER TABLE dbo.orders ADD amc_contract_id INT NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'service_manager_id') IS NULL
    ALTER TABLE dbo.orders ADD service_manager_id INT NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'assigned_engineer_id') IS NULL
    ALTER TABLE dbo.orders ADD assigned_engineer_id INT NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'payment_terms') IS NULL
    ALTER TABLE dbo.orders ADD payment_terms NVARCHAR(240) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'delivery_terms') IS NULL
    ALTER TABLE dbo.orders ADD delivery_terms NVARCHAR(240) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'remarks') IS NULL
    ALTER TABLE dbo.orders ADD remarks NVARCHAR(MAX) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_workflow_type_stage' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_workflow_type_stage ON dbo.orders (workflow_type, workflow_stage);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_current_department' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_current_department ON dbo.orders (current_department, status);
GO

-- 2. Extend dbo.purchase_orders with workflow stage & PR linkage
IF COL_LENGTH(N'dbo.purchase_orders', N'workflow_stage') IS NULL
    ALTER TABLE dbo.purchase_orders ADD workflow_stage NVARCHAR(60) NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'pr_id') IS NULL
    ALTER TABLE dbo.purchase_orders ADD pr_id INT NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'vendor_name') IS NULL
    ALTER TABLE dbo.purchase_orders ADD vendor_name NVARCHAR(240) NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'remarks') IS NULL
    ALTER TABLE dbo.purchase_orders ADD remarks NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'updated_at') IS NULL
    ALTER TABLE dbo.purchase_orders ADD updated_at NVARCHAR(64) NULL;
GO

-- 3. Order line items table
IF OBJECT_ID(N'dbo.order_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_items (
        id INT NOT NULL PRIMARY KEY,
        order_id INT NOT NULL,
        line_no INT NOT NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        panel_type NVARCHAR(60) NULL,
        description NVARCHAR(500) NOT NULL,
        qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_order_items_qty DEFAULT (1),
        unit NVARCHAR(30) NULL,
        unit_price DECIMAL(18,4) NULL,
        line_total DECIMAL(18,4) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_order_items_order_id' AND object_id = OBJECT_ID(N'dbo.order_items'))
    CREATE INDEX IX_order_items_order_id ON dbo.order_items (order_id);
GO

-- 4. Order Supporting Documents (PO supporting docs, Purchase quotes, Service/MOM/Acceptance docs, etc.)
IF OBJECT_ID(N'dbo.order_supporting_documents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_supporting_documents (
        id INT NOT NULL PRIMARY KEY,
        order_id INT NOT NULL,
        module_stage NVARCHAR(60) NULL,
        doc_category NVARCHAR(80) NULL,
        title NVARCHAR(260) NULL,
        original_filename NVARCHAR(260) NOT NULL,
        mime_type NVARCHAR(160) NULL,
        file_size BIGINT NULL,
        rel_path NVARCHAR(500) NOT NULL,
        sha256 NVARCHAR(64) NULL,
        remarks NVARCHAR(500) NULL,
        uploaded_by INT NULL,
        uploaded_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_order_supp_docs_order_id' AND object_id = OBJECT_ID(N'dbo.order_supporting_documents'))
    CREATE INDEX IX_order_supp_docs_order_id ON dbo.order_supporting_documents (order_id, module_stage);
GO

-- 5. Order Stock Reservations (Store -> Inventory stock locking)
IF OBJECT_ID(N'dbo.order_stock_reservations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_stock_reservations (
        id INT NOT NULL PRIMARY KEY,
        order_id INT NOT NULL,
        order_item_id INT NULL,
        inventory_item_id INT NOT NULL,
        item_code NVARCHAR(80) NULL,
        required_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_res_req_qty DEFAULT (0),
        reserved_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_res_res_qty DEFAULT (0),
        dispatched_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_res_disp_qty DEFAULT (0),
        status NVARCHAR(40) NOT NULL CONSTRAINT DF_res_status DEFAULT (N'RESERVED'),
        reserved_by INT NULL,
        reserved_at NVARCHAR(64) NOT NULL,
        released_at NVARCHAR(64) NULL,
        remarks NVARCHAR(500) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_res_order_item' AND object_id = OBJECT_ID(N'dbo.order_stock_reservations'))
    CREATE INDEX IX_res_order_item ON dbo.order_stock_reservations (order_id, inventory_item_id, status);
GO

-- 6. Order Workflow History & Audit Timeline
IF OBJECT_ID(N'dbo.order_workflow_history', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_workflow_history (
        id INT NOT NULL PRIMARY KEY,
        order_id INT NOT NULL,
        order_no NVARCHAR(80) NULL,
        from_stage NVARCHAR(60) NULL,
        to_stage NVARCHAR(60) NOT NULL,
        from_department NVARCHAR(20) NULL,
        to_department NVARCHAR(20) NULL,
        action NVARCHAR(60) NOT NULL,
        actor_user_id INT NULL,
        actor_name NVARCHAR(150) NULL,
        actor_department NVARCHAR(20) NULL,
        is_override BIT NOT NULL CONSTRAINT DF_owh_override DEFAULT (0),
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_owh_order_id' AND object_id = OBJECT_ID(N'dbo.order_workflow_history'))
    CREATE INDEX IX_owh_order_id ON dbo.order_workflow_history (order_id, created_at DESC);
GO

-- 7. Purchase Requisitions & Items (Shortage indents generated from Store)
IF OBJECT_ID(N'dbo.purchase_requisitions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.purchase_requisitions (
        id INT NOT NULL PRIMARY KEY,
        pr_no NVARCHAR(80) NOT NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        requested_by INT NULL,
        department_code NVARCHAR(20) NULL,
        workflow_stage NVARCHAR(60) NULL,
        status NVARCHAR(40) NOT NULL,
        priority NVARCHAR(20) NULL,
        needed_by NVARCHAR(20) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.purchase_requisition_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.purchase_requisition_items (
        id INT NOT NULL PRIMARY KEY,
        pr_id INT NOT NULL,
        order_id INT NULL,
        order_item_id INT NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        description NVARCHAR(500) NOT NULL,
        required_qty DECIMAL(18,4) NOT NULL,
        shortage_qty DECIMAL(18,4) NOT NULL,
        ordered_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pri_ord DEFAULT (0),
        received_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pri_rec DEFAULT (0),
        unit NVARCHAR(30) NULL
    );
END
GO

-- 8. Goods Receipt Notes (Store Material Receipt & Quality Inspection)
IF OBJECT_ID(N'dbo.grns', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.grns (
        id INT NOT NULL PRIMARY KEY,
        grn_no NVARCHAR(80) NOT NULL,
        po_id INT NOT NULL,
        po_no NVARCHAR(80) NULL,
        order_id INT NULL,
        vendor_id INT NULL,
        receipt_date NVARCHAR(20) NOT NULL,
        challan_no NVARCHAR(120) NULL,
        supplier_invoice_no NVARCHAR(120) NULL,
        inspection_status NVARCHAR(40) NOT NULL CONSTRAINT DF_grn_insp DEFAULT (N'ACCEPTED'),
        posted_to_inventory BIT NOT NULL CONSTRAINT DF_grn_posted DEFAULT (0),
        received_by INT NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.grn_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.grn_items (
        id INT NOT NULL PRIMARY KEY,
        grn_id INT NOT NULL,
        po_id INT NULL,
        order_id INT NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        description NVARCHAR(500) NULL,
        ordered_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_gi_ord DEFAULT (0),
        received_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_gi_rec DEFAULT (0),
        accepted_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_gi_acc DEFAULT (0),
        rejected_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_gi_rej DEFAULT (0),
        pending_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_gi_pend DEFAULT (0),
        unit NVARCHAR(30) NULL
    );
END
GO

-- 9. Accounts Invoices (Customer Tax Invoices & Approval Lifecycle)
IF OBJECT_ID(N'dbo.invoices', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.invoices (
        id INT NOT NULL PRIMARY KEY,
        invoice_no NVARCHAR(80) NOT NULL,
        order_id INT NULL,
        customer_id INT NULL,
        amc_contract_id INT NULL,
        billing_schedule_id INT NULL,
        invoice_date NVARCHAR(20) NULL,
        due_date NVARCHAR(20) NULL,
        currency NVARCHAR(10) NULL,
        subtotal DECIMAL(18,2) NOT NULL CONSTRAINT DF_inv_sub DEFAULT (0),
        tax_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_inv_tax DEFAULT (0),
        grand_total DECIMAL(18,2) NOT NULL CONSTRAINT DF_inv_tot DEFAULT (0),
        paid_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_inv_paid DEFAULT (0),
        status NVARCHAR(40) NOT NULL,
        workflow_status NVARCHAR(60) NULL,
        sent_to_customer_at NVARCHAR(64) NULL,
        created_by INT NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_invoices_order_id' AND object_id = OBJECT_ID(N'dbo.invoices'))
    CREATE INDEX IX_invoices_order_id ON dbo.invoices (order_id, workflow_status);
GO

-- 10. Dispatch Notes & Dispatched Line Items
IF OBJECT_ID(N'dbo.dispatch_notes', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.dispatch_notes (
        id INT NOT NULL PRIMARY KEY,
        dn_no NVARCHAR(80) NOT NULL,
        order_id INT NOT NULL,
        dispatch_date NVARCHAR(20) NULL,
        challan_no NVARCHAR(120) NULL,
        eway_bill_no NVARCHAR(120) NULL,
        transporter NVARCHAR(180) NULL,
        vehicle_no NVARCHAR(60) NULL,
        lr_no NVARCHAR(120) NULL,
        status NVARCHAR(40) NOT NULL,
        stock_deducted BIT NOT NULL CONSTRAINT DF_dn_deducted DEFAULT (0),
        created_by INT NULL,
        created_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.dispatch_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.dispatch_items (
        id INT NOT NULL PRIMARY KEY,
        dispatch_id INT NOT NULL,
        order_id INT NOT NULL,
        order_item_id INT NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        description NVARCHAR(500) NULL,
        dispatched_qty DECIMAL(18,4) NOT NULL
    );
END
GO

-- 11. AMC Contracts, Service Visits & Periodic Billing Schedules
IF OBJECT_ID(N'dbo.amc_contracts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.amc_contracts (
        id INT NOT NULL PRIMARY KEY,
        amc_no NVARCHAR(80) NOT NULL,
        order_id INT NULL,
        customer_id INT NULL,
        site_location NVARCHAR(250) NULL,
        start_date NVARCHAR(20) NULL,
        end_date NVARCHAR(20) NULL,
        frequency NVARCHAR(40) NULL,
        planned_visits INT NOT NULL CONSTRAINT DF_amc_visits DEFAULT (0),
        completed_visits INT NOT NULL CONSTRAINT DF_amc_comp DEFAULT (0),
        contract_value DECIMAL(18,2) NULL,
        currency NVARCHAR(10) NULL,
        payment_terms NVARCHAR(240) NULL,
        sla NVARCHAR(240) NULL,
        scope_text NVARCHAR(MAX) NULL,
        exclusions_text NVARCHAR(MAX) NULL,
        service_manager_id INT NULL,
        assigned_engineer_id INT NULL,
        status NVARCHAR(40) NOT NULL,
        created_at NVARCHAR(64) NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_amc_order_id' AND object_id = OBJECT_ID(N'dbo.amc_contracts'))
    CREATE INDEX IX_amc_order_id ON dbo.amc_contracts (order_id, status);
GO

IF OBJECT_ID(N'dbo.amc_service_visits', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.amc_service_visits (
        id INT NOT NULL PRIMARY KEY,
        amc_contract_id INT NOT NULL,
        order_id INT NULL,
        visit_no NVARCHAR(80) NOT NULL,
        visit_type NVARCHAR(40) NOT NULL,
        scheduled_date NVARCHAR(20) NULL,
        completed_date NVARCHAR(20) NULL,
        engineer_id INT NULL,
        engineer_name NVARCHAR(150) NULL,
        status NVARCHAR(40) NOT NULL,
        technician_notes NVARCHAR(MAX) NULL,
        mom_summary NVARCHAR(MAX) NULL,
        report_filename NVARCHAR(260) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.amc_billing_schedules', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.amc_billing_schedules (
        id INT NOT NULL PRIMARY KEY,
        amc_contract_id INT NOT NULL,
        order_id INT NULL,
        milestone_no INT NOT NULL,
        milestone_label NVARCHAR(160) NOT NULL,
        due_date NVARCHAR(20) NULL,
        amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_amc_bill_amt DEFAULT (0),
        currency NVARCHAR(10) NULL,
        status NVARCHAR(40) NOT NULL,
        invoice_id INT NULL,
        invoice_no NVARCHAR(80) NULL,
        triggered_at NVARCHAR(64) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

-- 12. Department & User Notifications
IF OBJECT_ID(N'dbo.notifications', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.notifications (
        id INT NOT NULL PRIMARY KEY,
        created_at NVARCHAR(64) NOT NULL,
        severity NVARCHAR(20) NULL,
        module NVARCHAR(60) NULL,
        event NVARCHAR(80) NULL,
        title NVARCHAR(260) NOT NULL,
        body NVARCHAR(MAX) NULL,
        link_path NVARCHAR(260) NULL,
        target_department NVARCHAR(20) NULL,
        target_user_id INT NULL,
        order_id INT NULL,
        is_read BIT NOT NULL CONSTRAINT DF_notif_read DEFAULT (0),
        read_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_notifications_target' AND object_id = OBJECT_ID(N'dbo.notifications'))
    CREATE INDEX IX_notifications_target ON dbo.notifications (target_department, is_read, created_at DESC);
GO
