@echo off
REM Ability ERP - post-install verification script
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\..\..\deploy\windows\scripts\Verify-AbilityERP.ps1"
set RC=%errorlevel%
endlocal & exit /b %RC%
