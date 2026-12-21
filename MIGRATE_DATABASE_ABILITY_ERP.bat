@echo off
REM Ability ERP - Run pending version-controlled SQL Server 2022 migrations safely.
REM Never drops databases, tables, or erases existing business records.
setlocal
title Ability ERP - Database Migrations
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting Administrator rights ...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action migrate
set RC=%errorlevel%
pause
exit /b %RC%
