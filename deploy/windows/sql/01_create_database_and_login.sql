-- Ability ERP - SQL Server 2022 Database & Least-Privilege Login Reference Script
-- Run via INSTALL_ABILITY_ERP.bat automatically (with generated password, never hardcoded),
-- OR run manually via sqlcmd with -v APP_PASSWORD="<strong-32-char-secret>".
-- SAFE: Never drops an existing ABILITY_ERP database or erp login.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

USE master;
GO

-- 1. Create database only if missing (never drop/overwrite existing database)
IF DB_ID(N'ABILITY_ERP') IS NULL
BEGIN
    CREATE DATABASE [ABILITY_ERP] COLLATE Latin1_General_CI_AS;
    PRINT 'Database ABILITY_ERP created.';
END
ELSE
    PRINT 'Database ABILITY_ERP already exists - preserving all existing data.';
GO

-- 2. Create least-privilege runtime SQL login (password supplied externally via variable)
IF SUSER_ID(N'ability_erp_app') IS NULL
BEGIN
    CREATE LOGIN [ability_erp_app]
        WITH PASSWORD = N'$(APP_PASSWORD)',
             CHECK_POLICY = ON,
             CHECK_EXPIRATION = OFF,
             DEFAULT_DATABASE = [ABILITY_ERP];
    PRINT 'Login ability_erp_app created.';
END
ELSE
    PRINT 'Login ability_erp_app already exists.';
GO

-- 3. Grant ONLY least-privilege runtime permissions (SELECT/INSERT/UPDATE/DELETE + EXECUTE).
--    No db_owner, no db_ddladmin, no sysadmin at application runtime.
USE [ABILITY_ERP];
GO

IF USER_ID(N'ability_erp_app') IS NULL
BEGIN
    CREATE USER [ability_erp_app] FOR LOGIN [ability_erp_app];
    PRINT 'Database user ability_erp_app created.';
END
GO

ALTER ROLE [db_datareader] ADD MEMBER [ability_erp_app];
ALTER ROLE [db_datawriter] ADD MEMBER [ability_erp_app];
GRANT EXECUTE ON SCHEMA::[dbo] TO [ability_erp_app];
GO

-- Revoke high-privilege roles if accidentally granted previously
IF IS_ROLEMEMBER(N'db_owner', N'ability_erp_app') = 1
    ALTER ROLE [db_owner] DROP MEMBER [ability_erp_app];
IF IS_ROLEMEMBER(N'db_ddladmin', N'ability_erp_app') = 1
    ALTER ROLE [db_ddladmin] DROP MEMBER [ability_erp_app];
GO

SELECT @@VERSION AS sql_server_version, DB_NAME() AS current_database;
GO
