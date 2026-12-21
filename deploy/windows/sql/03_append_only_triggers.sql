-- Ability Automation ERP — append-only triggers for forensic audit tables.
-- Idempotent & database-name independent: runs against the active connection database
-- and creates each trigger ONLY if the corresponding table exists.

IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_audit_logs_immutable
        ON dbo.audit_logs INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''audit_logs is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

IF OBJECT_ID(N'dbo.login_history', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_login_history_immutable
        ON dbo.login_history INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''login_history is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

IF OBJECT_ID(N'dbo.approval_history', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_approval_history_immutable
        ON dbo.approval_history INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''approval_history is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

IF OBJECT_ID(N'dbo.order_status_history', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_order_status_history_immutable
        ON dbo.order_status_history INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''order_status_history is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

IF OBJECT_ID(N'dbo.quotation_approval_history', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_quotation_approval_history_immutable
        ON dbo.quotation_approval_history INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''quotation_approval_history is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

IF OBJECT_ID(N'dbo.boq_approval_history', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_boq_approval_history_immutable
        ON dbo.boq_approval_history INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''boq_approval_history is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

IF OBJECT_ID(N'dbo.drawing_history', N'U') IS NOT NULL
BEGIN
    EXEC(N'CREATE OR ALTER TRIGGER dbo.trg_drawing_history_immutable
        ON dbo.drawing_history INSTEAD OF UPDATE, DELETE AS
    BEGIN
        RAISERROR(N''drawing_history is append-only'', 16, 1);
        ROLLBACK TRANSACTION;
    END');
END;
GO

PRINT 'Append-only triggers verified/installed safely.';
