@echo off
REM Ability ERP v1.0.0 - show whether the backend, web server and scheduled tasks are running.
setlocal
title Ability ERP - Status
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action status
pause
