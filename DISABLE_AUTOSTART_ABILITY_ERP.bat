@echo off
REM Ability ERP v1.0.0 - DISABLE autostart. Removes Task Scheduler jobs and firewall rules.
REM The ERP stays installed and can still be started manually with START_ABILITY_ERP.bat.
setlocal
title Ability ERP - Disable autostart
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action disable-autostart
set RC=%errorlevel%
pause
exit /b %RC%
