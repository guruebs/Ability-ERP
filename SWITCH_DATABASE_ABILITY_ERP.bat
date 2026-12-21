@echo off
REM Ability ERP v1.1.0 - safely switch DB_DIALECT in E:\ABILITY_ERP_DATA\config\.env between SQL Server 2022 (mssql) and JSON store.
REM Preserves existing databases and business data.
setlocal
title Ability ERP - Switch database
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action switch-db
set RC=%errorlevel%
pause
exit /b %RC%
