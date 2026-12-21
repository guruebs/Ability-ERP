@echo off
REM Ability ERP v1.0.0 - restore a backup.
REM   RESTORE_ABILITY_ERP.bat                    lists backups and asks which one
REM   RESTORE_ABILITY_ERP.bat manual_20260101_093000
REM Verifies the backup, asks you to type RESTORE, stops the ERP, takes a safety backup of
REM the CURRENT data, restores, then starts the ERP again.
setlocal
title Ability ERP - Restore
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
if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action restore
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action restore -Name "%~1"
)
set RC=%errorlevel%
echo.
pause
exit /b %RC%
