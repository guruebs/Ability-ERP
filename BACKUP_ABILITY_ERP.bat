@echo off
REM Ability ERP v1.0.0 - take a manual backup now (database + all documents, verified).
REM Safe while employees are working. Manual backups are never deleted automatically.
REM A nightly automatic backup also runs at 01:30 (Task Scheduler: AbilityERP\NightlyBackup).
setlocal
title Ability ERP - Backup
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting administrator rights ...
    if "%~1"=="" (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    ) else (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
    )
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action backup -Kind manual
set RC=%errorlevel%
echo.
if not "%RC%"=="0" (echo BACKUP FAILED - see the message above.) else (echo BACKUP OK.)
pause
exit /b %RC%
