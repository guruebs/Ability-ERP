-- Ability ERP - Post-Install SQL Server 2022 Verification Script
-- Verifies database existence, migration history, core/vendor tables, and least-privilege runtime account.

USE [ABILITY_ERP];
GO

SELECT
    DB_NAME() AS database_name,
    @@VERSION AS sql_server_version,
    SERVERPROPERTY('IsIntegratedSecurityOnly') AS is_windows_auth_only;
GO

-- Applied migrations
SELECT version, name, checksum, applied_at
FROM dbo.schema_migrations
ORDER BY version ASC;
GO

-- Table count (core + vendor modules)
SELECT COUNT(*) AS table_count
FROM sys.tables
WHERE is_ms_shipped = 0;
GO

-- Least-privilege verification for runtime login ability_erp_app (should be 1, 1, 0, 0)
SELECT
    IS_ROLEMEMBER(N'db_datareader', N'ability_erp_app') AS has_datareader,
    IS_ROLEMEMBER(N'db_datawriter', N'ability_erp_app') AS has_datawriter,
    IS_ROLEMEMBER(N'db_ddladmin',   N'ability_erp_app') AS has_ddladmin_must_be_0,
    IS_ROLEMEMBER(N'db_owner',      N'ability_erp_app') AS has_db_owner_must_be_0;
GO
