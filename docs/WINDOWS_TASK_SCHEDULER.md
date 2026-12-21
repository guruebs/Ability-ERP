> **SUPERSEDED by v1.0.0.** For installing, starting, stopping, backing up and restoring Ability ERP on Windows Server 2022 follow **[README_WINDOWS_DEPLOYMENT.md](../README_WINDOWS_DEPLOYMENT.md)** in the project root. Port numbers, service names and scripts in this older document (e.g. port 8001, NSSM, separate cron XML tasks) no longer apply.

# Windows Task Scheduler Configuration — Ability Automation ERP

**Branch:** `feature/windows-mssql-deploy` · **Target Host:** Windows Server 2022 · **Target Runtime:** Python 3.14.10

On Linux/preview the five recurring jobs are driven by `/.emergent/crons.yml` (platform scheduler). On the Windows production server we replace that mechanism with **Windows Task Scheduler**: each task fires a `POST` against the local ERP backend endpoint with the shared `WEBHOOK_CRON_SECRET` bearer token. The backend handlers are unchanged — they still acknowledge in &lt;1s and fan the work out onto a background task.

---

## 1. One-time server preparation

| Step | Action |
|---|---|
| 1 | Confirm the ERP Windows service is running and reachable at `http://localhost:8001` (adjust port if it was changed). |
| 2 | Open **Services → Windows Task Scheduler** (confirm the *Task Scheduler* service is `Running` / `Automatic`). |
| 3 | Record the value of `WEBHOOK_CRON_SECRET` from `D:\ABILITY_ERP\backend\.env`. All five tasks must use the same value. |
| 4 | Install `curl.exe` (Windows Server 2022 ships with `C:\Windows\System32\curl.exe` by default — verify with `where curl`). |
| 5 | Create a dedicated low-privilege service account **`ERP_CRON_RUNNER`** (local account, no interactive logon rights, Deny Logon Locally GPO). All five tasks run under this account. |
| 6 | Create `D:\ABILITY_ERP_DATA\logs\cron\` for per-task output logs. Grant the service account **Modify** on this folder only. |

---

## 2. The five scheduled jobs

All five jobs are **identical in shape**: they `POST` to a local URL with a bearer token and discard the body. The ERP replies 2xx immediately, then enqueues the real work.

| # | Task Name | Schedule (IST) | Endpoint | Purpose |
|---|---|---|---|---|
| 1 | `AbilityERP_WeeklyTimesheetNudge` | **Fri 18:00** | `POST /api/cron/timesheet-nudge` | In-app reminder to submit draft timesheet hours before Monday approval. |
| 2 | `AbilityERP_MonthlyBoardPack` | **1st–7th of month, Mon–Fri 09:00** (first working day) | `POST /api/cron/monthly-board-pack` | Email CRM board PDF to management. |
| 3 | `AbilityERP_DailySalesNudge` | **Mon–Fri 09:00** | `POST /api/cron/daily-sales-nudge` | Daily nudge to sales heads on critical-path quotations. |
| 4 | `AbilityERP_DailyBackupReminder` | **Daily 07:00** | `POST /api/cron/backup-reminder` | CRITICAL alert if no backup in the last 24h. |
| 5 | `AbilityERP_AppraisalReminders` | **Daily 08:00** | `POST /api/cron/appraisal-reminders` | In-app nudges for upcoming self-review / manager-review deadlines. |

**Timezone:** schedules above are IST. If the Windows server timezone is already set to `(UTC+05:30) Chennai, Kolkata, Mumbai, New Delhi`, schedule the times verbatim. Otherwise convert to the server's local time or use the Task Scheduler option *"Synchronize across time zones"* with the trigger time entered in IST.

---

## 3. Action command (same pattern for all five)

Each task runs a single wrapper script. Create **`D:\ABILITY_ERP\scripts\invoke_cron.cmd`**:

```bat
@echo off
REM Ability ERP cron invoker — called by Task Scheduler
REM %1 = endpoint path (e.g. /api/cron/timesheet-nudge)
REM %2 = task name for logging (e.g. AbilityERP_WeeklyTimesheetNudge)
setlocal
set ERP_BASE=http://localhost:8001
set LOGDIR=D:\ABILITY_ERP_DATA\logs\cron
set STAMP=%DATE:~-4%-%DATE:~4,2%-%DATE:~7,2%
set LOGFILE=%LOGDIR%\%STAMP%_%~2.log

REM Read secret from .env (single line, no spaces around the =)
for /f "tokens=1,* delims==" %%A in ('findstr /B /C:"WEBHOOK_CRON_SECRET=" D:\ABILITY_ERP\backend\.env') do set SECRET=%%B

curl.exe -sS -X POST ^
  -H "Authorization: Bearer %SECRET%" ^
  -H "Content-Type: application/json" ^
  --max-time 30 ^
  "%ERP_BASE%%~1" >> "%LOGFILE%" 2>&1
echo. >> "%LOGFILE%"
endlocal
```

Each task then uses:

- **Program / script:** `D:\ABILITY_ERP\scripts\invoke_cron.cmd`
- **Add arguments:** `/api/cron/<endpoint>  <TaskName>` (two positional args)
- **Start in:** `D:\ABILITY_ERP\scripts`

---

## 4. Importable XML task definitions

All five XML files are provided under `deploy/windows/task_scheduler/`. To install:

```powershell
PS&gt; cd D:\ABILITY_ERP\deploy\windows\task_scheduler
PS&gt; schtasks /Create /TN "AbilityERP_WeeklyTimesheetNudge"  /XML .\weekly_timesheet_nudge.xml  /RU ERP_CRON_RUNNER /RP *
PS&gt; schtasks /Create /TN "AbilityERP_MonthlyBoardPack"      /XML .\monthly_board_pack.xml      /RU ERP_CRON_RUNNER /RP *
PS&gt; schtasks /Create /TN "AbilityERP_DailySalesNudge"       /XML .\daily_sales_nudge.xml       /RU ERP_CRON_RUNNER /RP *
PS&gt; schtasks /Create /TN "AbilityERP_DailyBackupReminder"   /XML .\daily_backup_reminder.xml   /RU ERP_CRON_RUNNER /RP *
PS&gt; schtasks /Create /TN "AbilityERP_AppraisalReminders"    /XML .\appraisal_reminders.xml    /RU ERP_CRON_RUNNER /RP *
```

The `/RP *` flag will prompt for the service-account password once per task and save it encrypted under the Task Scheduler store.

A representative XML snippet (weekly timesheet nudge — Fri 18:00 IST):

```xml
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Ability ERP — weekly timesheet nudge (Fri 18:00 IST)</Description>
    <Author>Ability Automation</Author>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2026-11-21T18:00:00+05:30</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByWeek>
        <DaysOfWeek><Friday/></DaysOfWeek>
        <WeeksInterval>1</WeeksInterval>
      </ScheduleByWeek>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>ERP_CRON_RUNNER</UserId>
      <LogonType>Password</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>
    <Enabled>true</Enabled>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>D:\ABILITY_ERP\scripts\invoke_cron.cmd</Command>
      <Arguments>/api/cron/timesheet-nudge AbilityERP_WeeklyTimesheetNudge</Arguments>
      <WorkingDirectory>D:\ABILITY_ERP\scripts</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
```

---

## 5. Monthly board pack — special case (first working day 09:00)

Task Scheduler cannot express "first working day of the month" natively. Two safe options:

**Option A (recommended) — daily 1st–7th, filter in backend**

- Trigger: every day 1st–7th of the month, 09:00.
- The ERP endpoint already knows whether the current day is the first working day; if not, it ACKs 200 and returns without side-effects. (Add this guard in `routes/digest.py` if not already present.)

**Option B — fixed calendar**

- Trigger: 1st, 2nd, 3rd of each month at 09:00 (covers weekends falling on the 1st–2nd).

XML trigger for Option A:
```xml
<CalendarTrigger>
  <StartBoundary>2026-12-01T09:00:00+05:30</StartBoundary>
  <Enabled>true</Enabled>
  <ScheduleByMonth>
    <DaysOfMonth>
      <Day>1</Day><Day>2</Day><Day>3</Day><Day>4</Day>
      <Day>5</Day><Day>6</Day><Day>7</Day>
    </DaysOfMonth>
    <Months>
      <January/><February/><March/><April/><May/><June/>
      <July/><August/><September/><October/><November/><December/>
    </Months>
  </ScheduleByMonth>
</CalendarTrigger>
```

---

## 6. Verification & monitoring

```powershell
PS> schtasks /Query /TN "AbilityERP_DailyBackupReminder" /V /FO LIST | Select-String "Last Run Time","Last Result","Next Run Time"
```

- **Last Result = 0 (0x0)** → task executed successfully. The actual HTTP outcome is in `D:\ABILITY_ERP_DATA\logs\cron\*.log`.
- Check the ERP audit log (Settings → Audit) — each successful cron fan-out writes an audit row.
- Backup overdue alerts land in the in-app bell for admins; verify by stopping backups for &gt;24h in a non-production clone.

---

## 7. Decommissioning the Linux platform scheduler

On the Windows server, `.emergent/crons.yml` is **not read** — the platform scheduler is Linux-only. It is kept in the repo for the preview/staging environments. **No action required** to "turn it off" on Windows; simply do not run the Emergent agent runtime on the Windows host.
