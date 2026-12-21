@echo off
REM Ability ERP - Safe Uninstall
REM Stops and removes the AbilityERP Windows Service, scheduled tasks, and firewall rules.
REM NEVER deletes the SQL Server database (ABILITY_ERP) or E:\ABILITY_ERP_DATA business data!
setlocal
title Ability ERP - Safe Uninstall
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting Administrator rights ...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
echo This removes Ability ERP Windows service, Task Scheduler jobs, and firewall rules.
echo Your SQL Server database (ABILITY_ERP) and E:\ABILITY_ERP_DATA folder will NOT be touched.
set /p CONFIRM="Type UNINSTALL to continue: "
if /i NOT "%CONFIRM%"=="UNINSTALL" (
    echo Uninstall cancelled.
    pause
    exit /b 0
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action uninstall
set RC=%errorlevel%
pause
exit /b %RC%
