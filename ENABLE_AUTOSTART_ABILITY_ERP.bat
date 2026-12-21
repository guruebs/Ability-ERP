@echo off
REM Ability ERP v1.1.0 - enable Windows Firewall rule (TCP 3000, LocalSubnet only) and
REM Task Scheduler jobs under \AbilityERP\ (Watchdog + NightlyBackup). SQL port 1433 is never exposed.
setlocal
title Ability ERP - Enable autostart
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting administrator rights ...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action enable-autostart
set RC=%errorlevel%
echo.
if "%RC%"=="0" (
    echo AUTOSTART ENABLED. Reboot once to verify the ERP comes back up on its own.
) else (
    echo FAILED - see the message above and the install.log.
)
pause
exit /b %RC%
