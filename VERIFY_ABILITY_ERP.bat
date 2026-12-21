@echo off
REM ABILITY ERP - Complete 12-Point Production Verification Suite
setlocal
title ABILITY ERP - Production Verification
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0VERIFY_ABILITY_ERP.ps1" %*
set RC=%errorlevel%
pause
exit /b %RC%
