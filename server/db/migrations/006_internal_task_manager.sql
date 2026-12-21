-- Ability ERP - Migration 006: Internal Task Manager Workflow (SQL Server 2022)
-- Safe and repeatable: purely additive IF OBJECT_ID IS NULL statements.
-- Never drops databases, tables, columns, or existing business records.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.internal_tasks', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.internal_tasks (
        id INT NOT NULL PRIMARY KEY,
        task_no NVARCHAR(80) NOT NULL UNIQUE,
        title NVARCHAR(300) NOT NULL,
        description NVARCHAR(MAX) NULL,
        category NVARCHAR(80) NULL,
        priority NVARCHAR(30) NOT NULL DEFAULT N'MEDIUM',
        status NVARCHAR(40) NOT NULL DEFAULT N'CREATED',
        assignment_type NVARCHAR(30) NOT NULL DEFAULT N'EMPLOYEE',
        created_by_user_id INT NOT NULL,
        created_by_name NVARCHAR(200) NULL,
        reviewer_user_id INT NULL,
        reviewer_name NVARCHAR(200) NULL,
        assigned_to_user_id INT NULL,
        assigned_to_name NVARCHAR(200) NULL,
        assigned_department NVARCHAR(40) NULL,
        order_id INT NULL,
        order_no NVARCHAR(80) NULL,
        work_order_id INT NULL,
        work_order_no NVARCHAR(80) NULL,
        due_date NVARCHAR(20) NULL,
        confirmed_deadline NVARCHAR(20) NULL,
        accepted_at NVARCHAR(40) NULL,
        accepted_by INT NULL,
        progress_pct INT NOT NULL DEFAULT 0,
        progress_note NVARCHAR(MAX) NULL,
        checklist_json NVARCHAR(MAX) NULL,
        evidence_files_json NVARCHAR(MAX) NULL,
        evidence_summary NVARCHAR(MAX) NULL,
        completion_summary NVARCHAR(MAX) NULL,
        completion_date NVARCHAR(20) NULL,
        completed_at NVARCHAR(40) NULL,
        submitted_for_review_at NVARCHAR(40) NULL,
        submitted_for_review_by INT NULL,
        approved_by INT NULL,
        approved_by_name NVARCHAR(200) NULL,
        approved_at NVARCHAR(40) NULL,
        return_reason NVARCHAR(MAX) NULL,
        returned_at NVARCHAR(40) NULL,
        returned_by INT NULL,
        financial_year NVARCHAR(20) NULL,
        created_at NVARCHAR(40) NOT NULL,
        updated_at NVARCHAR(40) NULL
    );
    CREATE INDEX IX_internal_tasks_status ON dbo.internal_tasks(status);
    CREATE INDEX IX_internal_tasks_assignee ON dbo.internal_tasks(assigned_to_user_id);
    CREATE INDEX IX_internal_tasks_dept ON dbo.internal_tasks(assigned_department);
    CREATE INDEX IX_internal_tasks_creator ON dbo.internal_tasks(created_by_user_id);
END
GO

IF OBJECT_ID(N'dbo.internal_task_activities', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.internal_task_activities (
        id INT NOT NULL PRIMARY KEY,
        task_id INT NOT NULL,
        task_no NVARCHAR(80) NULL,
        stage NVARCHAR(40) NOT NULL,
        action NVARCHAR(80) NOT NULL,
        actor_user_id INT NULL,
        actor_name NVARCHAR(200) NULL,
        notes NVARCHAR(MAX) NULL,
        metadata_json NVARCHAR(MAX) NULL,
        created_at NVARCHAR(40) NOT NULL
    );
    CREATE INDEX IX_internal_task_activities_task ON dbo.internal_task_activities(task_id);
END
GO
