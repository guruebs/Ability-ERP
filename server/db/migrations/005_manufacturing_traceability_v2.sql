-- Ability ERP - Migration 005: Manufacturing Workflow, PO-SO Linkage, Serial Traceability, Packing List & Warranty V2.0 (SQL Server 2022)
-- Safe and repeatable: purely additive IF COL_LENGTH / IF OBJECT_ID IS NULL statements.
-- Never drops databases, tables, columns, or existing business records.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend dbo.orders with configurable warranty policy metadata
IF COL_LENGTH(N'dbo.orders', N'warranty_start_policy') IS NULL
    ALTER TABLE dbo.orders ADD warranty_start_policy NVARCHAR(40) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'warranty_period_months') IS NULL
    ALTER TABLE dbo.orders ADD warranty_period_months INT NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'warranty_custom_start_date') IS NULL
    ALTER TABLE dbo.orders ADD warranty_custom_start_date NVARCHAR(20) NULL;
GO

-- 2. Extend dbo.purchase_requisitions with Manufacturing Work Order linkage
IF COL_LENGTH(N'dbo.purchase_requisitions', N'work_order_id') IS NULL
    ALTER TABLE dbo.purchase_requisitions ADD work_order_id INT NULL;
GO

IF COL_LENGTH(N'dbo.purchase_requisitions', N'work_order_no') IS NULL
    ALTER TABLE dbo.purchase_requisitions ADD work_order_no NVARCHAR(80) NULL;
GO

-- 3. Extend dbo.purchase_orders with SO & Work Order linkage metadata
IF COL_LENGTH(N'dbo.purchase_orders', N'order_id') IS NULL
    ALTER TABLE dbo.purchase_orders ADD order_id INT NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'work_order_id') IS NULL
    ALTER TABLE dbo.purchase_orders ADD work_order_id INT NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'po_date') IS NULL
    ALTER TABLE dbo.purchase_orders ADD po_date NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.purchase_orders', N'expected_delivery_date') IS NULL
    ALTER TABLE dbo.purchase_orders ADD expected_delivery_date NVARCHAR(20) NULL;
GO

-- 4. Extend dbo.dispatch_notes with Packing List, Invoice, Weight & Warranty linkage
IF COL_LENGTH(N'dbo.dispatch_notes', N'invoice_id') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD invoice_id INT NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'invoice_no') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD invoice_no NVARCHAR(80) NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'packing_list_id') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD packing_list_id INT NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'packing_list_no') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD packing_list_no NVARCHAR(80) NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'warranty_cert_id') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD warranty_cert_id INT NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'total_packages') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD total_packages INT NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'net_weight_kg') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD net_weight_kg DECIMAL(18,3) NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'gross_weight_kg') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD gross_weight_kg DECIMAL(18,3) NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'prepared_by') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD prepared_by INT NULL;
GO

IF COL_LENGTH(N'dbo.dispatch_notes', N'approved_by') IS NULL
    ALTER TABLE dbo.dispatch_notes ADD approved_by INT NULL;
GO

-- 5. Manufacturing Work Orders
IF OBJECT_ID(N'dbo.manufacturing_work_orders', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.manufacturing_work_orders (
        id INT NOT NULL PRIMARY KEY,
        work_order_no NVARCHAR(80) NOT NULL,
        order_id INT NOT NULL,
        order_no NVARCHAR(80) NULL,
        bom_id INT NULL,
        bom_no NVARCHAR(80) NULL,
        order_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        product_name NVARCHAR(300) NOT NULL,
        product_model NVARCHAR(160) NULL,
        planned_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_mwo_planned DEFAULT (1),
        produced_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_mwo_produced DEFAULT (0),
        qa_approved_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_mwo_qa_app DEFAULT (0),
        fg_transferred_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_mwo_fg_tr DEFAULT (0),
        scrapped_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_mwo_scrap DEFAULT (0),
        batch_count INT NOT NULL CONSTRAINT DF_mwo_batches DEFAULT (0),
        status NVARCHAR(40) NOT NULL,
        workflow_stage NVARCHAR(60) NULL,
        target_date NVARCHAR(20) NULL,
        started_at NVARCHAR(64) NULL,
        completed_at NVARCHAR(64) NULL,
        created_by INT NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_mwo_order_id' AND object_id = OBJECT_ID(N'dbo.manufacturing_work_orders'))
    CREATE INDEX IX_mwo_order_id ON dbo.manufacturing_work_orders (order_id, status);
GO

-- 6. Raw Material Issues, Unused Returns & Scrap Logs
IF OBJECT_ID(N'dbo.material_issues', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.material_issues (
        id INT NOT NULL PRIMARY KEY,
        issue_no NVARCHAR(80) NOT NULL,
        issue_type NVARCHAR(20) NOT NULL,
        work_order_id INT NOT NULL,
        work_order_no NVARCHAR(80) NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        batch_id INT NULL,
        issued_by INT NULL,
        reason NVARCHAR(240) NULL,
        remarks NVARCHAR(MAX) NULL,
        status NVARCHAR(40) NOT NULL,
        items_json NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_mat_issues_wo_id' AND object_id = OBJECT_ID(N'dbo.material_issues'))
    CREATE INDEX IX_mat_issues_wo_id ON dbo.material_issues (work_order_id, issue_type);
GO

-- 7. Production Batches (supports partial production & multiple batches per SO/WO)
IF OBJECT_ID(N'dbo.production_batches', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.production_batches (
        id INT NOT NULL PRIMARY KEY,
        batch_no NVARCHAR(80) NOT NULL,
        work_order_id INT NOT NULL,
        work_order_no NVARCHAR(80) NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        planned_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pb_planned DEFAULT (0),
        completed_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pb_comp DEFAULT (0),
        accepted_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pb_acc DEFAULT (0),
        rejected_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pb_rej DEFAULT (0),
        scrapped_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_pb_scrap DEFAULT (0),
        status NVARCHAR(40) NOT NULL,
        qa_status NVARCHAR(40) NOT NULL CONSTRAINT DF_pb_qa DEFAULT (N'PENDING'),
        fg_transferred BIT NOT NULL CONSTRAINT DF_pb_fg DEFAULT (0),
        operator_name NVARCHAR(150) NULL,
        started_at NVARCHAR(64) NULL,
        completed_at NVARCHAR(64) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_by INT NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_pb_wo_id' AND object_id = OBJECT_ID(N'dbo.production_batches'))
    CREATE INDEX IX_pb_wo_id ON dbo.production_batches (work_order_id, qa_status);
GO

-- 8. Manufacturing Quality Inspections
IF OBJECT_ID(N'dbo.quality_inspections', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.quality_inspections (
        id INT NOT NULL PRIMARY KEY,
        inspection_no NVARCHAR(80) NOT NULL,
        work_order_id INT NOT NULL,
        work_order_no NVARCHAR(80) NULL,
        batch_id INT NULL,
        batch_no NVARCHAR(80) NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        inspected_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_qi_insp DEFAULT (0),
        passed_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_qi_pass DEFAULT (0),
        rejected_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_qi_rej DEFAULT (0),
        rework_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_qi_rew DEFAULT (0),
        result NVARCHAR(40) NOT NULL,
        status NVARCHAR(40) NOT NULL,
        checklist_json NVARCHAR(MAX) NULL,
        inspector_id INT NULL,
        inspector_name NVARCHAR(150) NULL,
        inspected_at NVARCHAR(64) NULL,
        approved_by INT NULL,
        approved_at NVARCHAR(64) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_qi_wo_batch' AND object_id = OBJECT_ID(N'dbo.quality_inspections'))
    CREATE INDEX IX_qi_wo_batch ON dbo.quality_inspections (work_order_id, batch_id, status);
GO

-- 9. Finished Goods Receipts (QA-gated transfer into FG Inventory)
IF OBJECT_ID(N'dbo.finished_goods_receipts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.finished_goods_receipts (
        id INT NOT NULL PRIMARY KEY,
        fgr_no NVARCHAR(80) NOT NULL,
        work_order_id INT NOT NULL,
        work_order_no NVARCHAR(80) NULL,
        batch_id INT NULL,
        batch_no NVARCHAR(80) NULL,
        quality_inspection_id INT NOT NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        product_name NVARCHAR(300) NULL,
        accepted_qty DECIMAL(18,4) NOT NULL,
        serial_numbers_json NVARCHAR(MAX) NULL,
        posted_to_inventory BIT NOT NULL CONSTRAINT DF_fgr_posted DEFAULT (0),
        received_by INT NULL,
        receipt_date NVARCHAR(20) NOT NULL,
        remarks NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

-- 10. Finished Product Serial Registry
IF OBJECT_ID(N'dbo.product_serials', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.product_serials (
        id INT NOT NULL PRIMARY KEY,
        serial_no NVARCHAR(140) NOT NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        product_name NVARCHAR(300) NOT NULL,
        product_model NVARCHAR(160) NULL,
        work_order_id INT NULL,
        work_order_no NVARCHAR(80) NULL,
        batch_id INT NULL,
        batch_no NVARCHAR(80) NULL,
        fgr_id INT NULL,
        fgr_no NVARCHAR(80) NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        customer_id INT NULL,
        status NVARCHAR(40) NOT NULL,
        dispatch_id INT NULL,
        dn_no NVARCHAR(80) NULL,
        invoice_id INT NULL,
        invoice_no NVARCHAR(80) NULL,
        warranty_cert_id INT NULL,
        remarks NVARCHAR(MAX) NULL,
        created_by INT NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_product_serials_serial' AND object_id = OBJECT_ID(N'dbo.product_serials'))
    CREATE INDEX IX_product_serials_serial ON dbo.product_serials (serial_no, order_id, status);
GO

-- 11. Material Serial & Batch Lot Registry (GRN/Stock component traceability)
IF OBJECT_ID(N'dbo.material_serials', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.material_serials (
        id INT NOT NULL PRIMARY KEY,
        tracking_type NVARCHAR(20) NOT NULL CONSTRAINT DF_ms_type DEFAULT (N'SERIAL'),
        material_code NVARCHAR(80) NULL,
        material_description NVARCHAR(300) NOT NULL,
        inventory_item_id INT NULL,
        manufacturer NVARCHAR(180) NULL,
        brand NVARCHAR(160) NULL,
        model_number NVARCHAR(160) NULL,
        supplier_id INT NULL,
        supplier_name NVARCHAR(240) NULL,
        supplier_invoice_grn_ref NVARCHAR(160) NULL,
        grn_id INT NULL,
        grn_no NVARCHAR(80) NULL,
        material_serial_number NVARCHAR(160) NULL,
        batch_number NVARCHAR(160) NULL,
        total_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_ms_tot DEFAULT (1),
        available_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_ms_avail DEFAULT (1),
        allocated_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_ms_alloc DEFAULT (0),
        status NVARCHAR(40) NOT NULL,
        received_date NVARCHAR(20) NULL,
        remarks NVARCHAR(MAX) NULL,
        created_by INT NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_material_serials_lookup' AND object_id = OBJECT_ID(N'dbo.material_serials'))
    CREATE INDEX IX_material_serials_lookup ON dbo.material_serials (material_serial_number, batch_number, material_code);
GO

-- 12. Bidirectional Material-to-Product Serial Allocations
IF OBJECT_ID(N'dbo.serial_allocations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.serial_allocations (
        id INT NOT NULL PRIMARY KEY,
        product_serial_id INT NOT NULL,
        finished_product_serial_number NVARCHAR(140) NOT NULL,
        work_order_id INT NULL,
        production_work_order NVARCHAR(80) NULL,
        batch_id INT NULL,
        material_serial_id INT NULL,
        material_code NVARCHAR(80) NULL,
        material_description NVARCHAR(300) NOT NULL,
        manufacturer NVARCHAR(180) NULL,
        brand NVARCHAR(160) NULL,
        model_number NVARCHAR(160) NULL,
        supplier NVARCHAR(240) NULL,
        supplier_invoice_grn_ref NVARCHAR(160) NULL,
        material_serial_number NVARCHAR(160) NULL,
        batch_number NVARCHAR(160) NULL,
        qty_consumed DECIMAL(18,4) NOT NULL CONSTRAINT DF_sa_qty DEFAULT (1),
        customer_so_id INT NULL,
        customer_so_number NVARCHAR(80) NULL,
        dispatch_id INT NULL,
        dispatch_reference NVARCHAR(80) NULL,
        status NVARCHAR(40) NOT NULL CONSTRAINT DF_sa_status DEFAULT (N'ACTIVE'),
        allocated_by INT NULL,
        allocated_at NVARCHAR(64) NOT NULL,
        deallocated_at NVARCHAR(64) NULL,
        remarks NVARCHAR(500) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_sa_fg_mat' AND object_id = OBJECT_ID(N'dbo.serial_allocations'))
    CREATE INDEX IX_sa_fg_mat ON dbo.serial_allocations (product_serial_id, material_serial_id, status);
GO

-- 13. Purchase Order to Sales Order Item-Level Allocations
IF OBJECT_ID(N'dbo.po_so_allocations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.po_so_allocations (
        id INT NOT NULL PRIMARY KEY,
        po_id INT NOT NULL,
        po_no NVARCHAR(80) NOT NULL,
        po_date NVARCHAR(20) NULL,
        expected_delivery_date NVARCHAR(20) NULL,
        vendor_id INT NULL,
        vendor_name NVARCHAR(240) NULL,
        pr_id INT NULL,
        pr_no NVARCHAR(80) NULL,
        order_id INT NOT NULL,
        so_no NVARCHAR(80) NOT NULL,
        work_order_id INT NULL,
        work_order_no NVARCHAR(80) NULL,
        inventory_item_id INT NULL,
        item_code NVARCHAR(80) NULL,
        material_description NVARCHAR(400) NOT NULL,
        required_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_req DEFAULT (0),
        available_stock DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_avail DEFAULT (0),
        shortage_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_short DEFAULT (0),
        allocated_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_alloc DEFAULT (0),
        received_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_rec DEFAULT (0),
        pending_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_pend DEFAULT (0),
        unit NVARCHAR(30) NULL,
        unit_rate DECIMAL(18,4) NOT NULL CONSTRAINT DF_psa_rate DEFAULT (0),
        total_value DECIMAL(18,2) NOT NULL CONSTRAINT DF_psa_val DEFAULT (0),
        status NVARCHAR(40) NOT NULL,
        remarks NVARCHAR(500) NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_psa_po_so' AND object_id = OBJECT_ID(N'dbo.po_so_allocations'))
    CREATE INDEX IX_psa_po_so ON dbo.po_so_allocations (po_id, order_id, status);
GO

-- 14. Automated Packing Lists & Package Breakdown
IF OBJECT_ID(N'dbo.packing_lists', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.packing_lists (
        id INT NOT NULL PRIMARY KEY,
        packing_list_no NVARCHAR(80) NOT NULL,
        dn_id INT NULL,
        dn_no NVARCHAR(80) NULL,
        order_id INT NULL,
        so_no NVARCHAR(80) NULL,
        customer_po_no NVARCHAR(120) NULL,
        customer_id INT NULL,
        customer_name NVARCHAR(240) NULL,
        end_customer NVARCHAR(240) NULL,
        project_name NVARCHAR(300) NULL,
        invoice_id INT NULL,
        invoice_no NVARCHAR(80) NULL,
        total_packages INT NOT NULL CONSTRAINT DF_pl_pkgs DEFAULT (1),
        net_weight_kg DECIMAL(18,3) NOT NULL CONSTRAINT DF_pl_net DEFAULT (0),
        gross_weight_kg DECIMAL(18,3) NOT NULL CONSTRAINT DF_pl_gross DEFAULT (0),
        dispatch_date NVARCHAR(20) NULL,
        prepared_by INT NULL,
        prepared_by_name NVARCHAR(150) NULL,
        approved_by INT NULL,
        approved_by_name NVARCHAR(150) NULL,
        status NVARCHAR(40) NOT NULL,
        payload_json NVARCHAR(MAX) NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF OBJECT_ID(N'dbo.packing_list_packages', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.packing_list_packages (
        id INT NOT NULL PRIMARY KEY,
        packing_list_id INT NOT NULL,
        package_no NVARCHAR(60) NOT NULL,
        dimensions NVARCHAR(120) NULL,
        net_weight_kg DECIMAL(18,3) NOT NULL CONSTRAINT DF_plp_net DEFAULT (0),
        gross_weight_kg DECIMAL(18,3) NOT NULL CONSTRAINT DF_plp_gross DEFAULT (0),
        total_qty DECIMAL(18,4) NOT NULL CONSTRAINT DF_plp_qty DEFAULT (0),
        serials_json NVARCHAR(MAX) NULL,
        items_json NVARCHAR(MAX) NULL,
        remarks NVARCHAR(500) NULL
    );
END
GO

-- 15. Warranty Terms Policies & Automated Warranty Certificates
IF OBJECT_ID(N'dbo.warranty_terms_policies', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.warranty_terms_policies (
        id INT NOT NULL PRIMARY KEY,
        policy_code NVARCHAR(60) NOT NULL,
        policy_name NVARCHAR(160) NOT NULL,
        start_basis NVARCHAR(40) NOT NULL,
        duration_months INT NOT NULL CONSTRAINT DF_wtp_months DEFAULT (12),
        terms_text NVARCHAR(MAX) NULL,
        is_default BIT NOT NULL CONSTRAINT DF_wtp_def DEFAULT (0),
        is_active BIT NOT NULL CONSTRAINT DF_wtp_act DEFAULT (1),
        created_at NVARCHAR(64) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.warranty_certificates', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.warranty_certificates (
        id INT NOT NULL PRIMARY KEY,
        certificate_no NVARCHAR(80) NOT NULL,
        revision_no INT NOT NULL CONSTRAINT DF_wc_rev DEFAULT (0),
        parent_certificate_id INT NULL,
        revision_reason NVARCHAR(500) NULL,
        is_latest BIT NOT NULL CONSTRAINT DF_wc_latest DEFAULT (1),
        order_id INT NULL,
        so_no NVARCHAR(80) NULL,
        customer_po_no NVARCHAR(120) NULL,
        customer_id INT NULL,
        customer_name NVARCHAR(240) NULL,
        project_name NVARCHAR(300) NULL,
        work_order_id INT NULL,
        work_order_no NVARCHAR(80) NULL,
        bom_id INT NULL,
        product_name NVARCHAR(300) NOT NULL,
        product_model NVARCHAR(160) NULL,
        product_serial_id INT NULL,
        product_serial_no NVARCHAR(140) NULL,
        invoice_id INT NULL,
        invoice_no NVARCHAR(80) NULL,
        invoice_date NVARCHAR(20) NULL,
        dispatch_id INT NULL,
        dn_no NVARCHAR(80) NULL,
        dispatch_date NVARCHAR(20) NULL,
        start_policy NVARCHAR(40) NOT NULL,
        warranty_start_date NVARCHAR(20) NOT NULL,
        warranty_period_months INT NOT NULL CONSTRAINT DF_wc_months DEFAULT (12),
        warranty_expiry_date NVARCHAR(20) NOT NULL,
        terms_conditions NVARCHAR(MAX) NULL,
        authorized_signatory NVARCHAR(160) NULL,
        components_json NVARCHAR(MAX) NULL,
        status NVARCHAR(40) NOT NULL,
        generated_by INT NULL,
        generated_at NVARCHAR(64) NOT NULL,
        created_at NVARCHAR(64) NOT NULL,
        updated_at NVARCHAR(64) NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_wc_order_serial' AND object_id = OBJECT_ID(N'dbo.warranty_certificates'))
    CREATE INDEX IX_wc_order_serial ON dbo.warranty_certificates (order_id, product_serial_id, is_latest);
GO
