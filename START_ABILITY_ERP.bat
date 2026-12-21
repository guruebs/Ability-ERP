@echo off
REM Ability ERP v1.1.0 - start AbilityERP Windows service, wait for /api/health, and open the browser.
setlocal
title Ability ERP - Start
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
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action start %*
set RC=%errorlevel%
if not "%RC%"=="0" (
    echo.
    echo START FAILED - read the red message above. Logs: ^<data folder^>\logs
    pause
    exit /b %RC%
)
timeout /t 10 >nul
exit /b 0
