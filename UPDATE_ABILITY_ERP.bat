@echo off
REM ============================================================================
REM  ABILITY ERP - One-Click Safe Production Updater (Zero Data Loss)
REM  Updates ABILITY ERP from a new GitHub ZIP release or extracted folder
REM  WITHOUT losing database records, employee accounts, customers, enquiries,
REM  purchase/sales records, inventory, uploaded documents, or .env config.
REM
REM  Usage:
REM    UPDATE_ABILITY_ERP.bat
REM    UPDATE_ABILITY_ERP.bat "C:\Releases\ability-erp-latest.zip"
REM    UPDATE_ABILITY_ERP.bat "C:\Releases\ability-erp-main"
REM ============================================================================
setlocal EnableExtensions
title ABILITY ERP - Safe Production Updater

cd /d "%~dp0"

REM Verify Administrator privileges and self-elevate via UAC if needed
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting Administrator privileges via Windows UAC...
    if "%~1"=="" (
        powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    ) else (
        powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
    )
    exit /b %errorlevel%
)

echo ============================================================================
echo   ABILITY ERP - Zero-Data-Loss Production Updater
echo ============================================================================
echo.

if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update_ability_erp.ps1"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update_ability_erp.ps1" -SourcePath "%~1" %2 %3 %4 %5
)
set "RC=%errorlevel%"

echo.
if not "%RC%"=="0" (
    echo [ERROR] Update did not complete cleanly (exit code %RC%^).
    echo Your pre-update backup and database remain safe. Check DATA\logs\update.log.
) else (
    echo [OK] ABILITY ERP update completed and verified successfully.
)
echo.
pause
exit /b %RC%
