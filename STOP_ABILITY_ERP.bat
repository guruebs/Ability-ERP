@echo off
REM Ability ERP v1.0.0 - graceful shutdown. In-flight requests finish first; a process is only
REM forced to close after a timeout. The ERP stays stopped (watchdog will not restart it)
REM until START_ABILITY_ERP.bat is run or the server reboots.
setlocal
title Ability ERP - Stop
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
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\launcher\AbilityERP.ps1" -Action stop
set RC=%errorlevel%
echo.
pause
exit /b %RC%
