-- Ability ERP - Migration 003: Orders Module Enhancement (Business Classification, Multi-Currency, Financials & Customer PO)
-- Safe and repeatable for SQL Server 2022: never drops tables, databases, or existing order records.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH(N'dbo.orders', N'project_code') IS NULL
    ALTER TABLE dbo.orders ADD project_code NVARCHAR(80) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'project_location') IS NULL
    ALTER TABLE dbo.orders ADD project_location NVARCHAR(250) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'business_segment') IS NULL
    ALTER TABLE dbo.orders ADD business_segment NVARCHAR(160) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'business_type') IS NULL
    ALTER TABLE dbo.orders ADD business_type NVARCHAR(30) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'country') IS NULL
    ALTER TABLE dbo.orders ADD country NVARCHAR(100) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'order_type') IS NULL
    ALTER TABLE dbo.orders ADD order_type NVARCHAR(60) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'order_currency') IS NULL
    ALTER TABLE dbo.orders ADD order_currency NVARCHAR(10) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'basic_value') IS NULL
    ALTER TABLE dbo.orders ADD basic_value DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'tax_amount') IS NULL
    ALTER TABLE dbo.orders ADD tax_amount DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'freight_charges') IS NULL
    ALTER TABLE dbo.orders ADD freight_charges DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'other_charges') IS NULL
    ALTER TABLE dbo.orders ADD other_charges DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'discount_amount') IS NULL
    ALTER TABLE dbo.orders ADD discount_amount DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'total_order_value') IS NULL
    ALTER TABLE dbo.orders ADD total_order_value DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'exchange_rate') IS NULL
    ALTER TABLE dbo.orders ADD exchange_rate DECIMAL(18,6) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'inr_equivalent_value') IS NULL
    ALTER TABLE dbo.orders ADD inr_equivalent_value DECIMAL(18,2) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'customer_po_no') IS NULL
    ALTER TABLE dbo.orders ADD customer_po_no NVARCHAR(120) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'customer_po_date') IS NULL
    ALTER TABLE dbo.orders ADD customer_po_date NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_currency') IS NULL
    ALTER TABLE dbo.orders ADD po_currency NVARCHAR(10) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_basic_value') IS NULL
    ALTER TABLE dbo.orders ADD po_basic_value DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_tax_amount') IS NULL
    ALTER TABLE dbo.orders ADD po_tax_amount DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_other_charges') IS NULL
    ALTER TABLE dbo.orders ADD po_other_charges DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_discount') IS NULL
    ALTER TABLE dbo.orders ADD po_discount DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_total_value') IS NULL
    ALTER TABLE dbo.orders ADD po_total_value DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_exchange_rate') IS NULL
    ALTER TABLE dbo.orders ADD po_exchange_rate DECIMAL(18,6) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_converted_currency') IS NULL
    ALTER TABLE dbo.orders ADD po_converted_currency NVARCHAR(10) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'po_converted_value') IS NULL
    ALTER TABLE dbo.orders ADD po_converted_value DECIMAL(18,4) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'delivery_date') IS NULL
    ALTER TABLE dbo.orders ADD delivery_date NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'priority') IS NULL
    ALTER TABLE dbo.orders ADD priority NVARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.orders', N'updated_at') IS NULL
    ALTER TABLE dbo.orders ADD updated_at NVARCHAR(64) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_business_type' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_business_type ON dbo.orders (business_type);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_order_type' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_order_type ON dbo.orders (order_type);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_country' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_country ON dbo.orders (country);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_currency' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_currency ON dbo.orders (order_currency);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_order_date' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_order_date ON dbo.orders (order_date);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_orders_customer_po_no' AND object_id = OBJECT_ID(N'dbo.orders'))
    CREATE INDEX IX_orders_customer_po_no ON dbo.orders (customer_po_no);
GO

IF OBJECT_ID(N'dbo.order_po_documents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_po_documents (
        id INT NOT NULL PRIMARY KEY,
        order_id INT NOT NULL,
        document_id INT NULL,
        original_filename NVARCHAR(260) NOT NULL,
        mime_type NVARCHAR(160) NULL,
        file_size BIGINT NULL,
        rel_path NVARCHAR(500) NOT NULL,
        sha256 NVARCHAR(64) NULL,
        uploaded_by INT NULL,
        uploaded_at NVARCHAR(64) NOT NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_order_po_docs_order_id' AND object_id = OBJECT_ID(N'dbo.order_po_documents'))
    CREATE INDEX IX_order_po_docs_order_id ON dbo.order_po_documents (order_id);
GO
