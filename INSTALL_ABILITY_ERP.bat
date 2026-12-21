@echo off
REM ============================================================================
REM  ABILITY ERP - One-Click Production Installer for Windows Server 2022
REM  Target Stack: Windows Server 2022 + IIS Reverse Proxy + Node.js v20-v26+ + SQL Server 2022 Express
REM  Domain: erp.abilityautomation.com | App: E:\ABILITY_ERP | Data: E:\ABILITY_ERP_DATA
REM
REM  Usage:
REM    INSTALL_ABILITY_ERP.bat                    Interactive one-click installer
REM    INSTALL_ABILITY_ERP.bat -Resume            Resume from last completed stage
REM    INSTALL_ABILITY_ERP.bat -SkipIIS           Install without IIS reverse proxy
REM    INSTALL_ABILITY_ERP.bat -SkipFrontendBuild Use pre-built frontend bundle
REM
REM  SAFETY GUARANTEE:
REM    - Never drops or overwrites existing SQL Server database ABILITY_ERP.
REM    - Never overwrites existing encryption secrets, admin passwords, or uploaded files.
REM    - Takes and SHA-256 validates a pre-install backup before modifying AppDir.
REM ============================================================================
setlocal EnableExtensions
title ABILITY ERP - Production One-Click Installer

cd /d "%~dp0"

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
echo   ABILITY ERP - Windows Server 2022 Production Installer
echo   Domain: erp.abilityautomation.com  ^|  Database: SQL Server 2022
echo ============================================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSTALL_ABILITY_ERP.ps1" %*
set "RC=%errorlevel%"

echo.
if not "%RC%"=="0" (
    echo [ERROR] Installation finished with errors (exit code %RC%^).
    echo Safe Resume: re-run INSTALL_ABILITY_ERP.bat -Resume after fixing the reported issue.
) else (
    echo [OK] ABILITY ERP installation and verification completed successfully.
)
echo.
pause
exit /b %RC%
