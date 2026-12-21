<#
  ABILITY ERP - Safe Production Uninstaller
  Removes the AbilityERP Windows Service, Scheduled Tasks, Firewall rules, and optionally the IIS reverse proxy site.
  STRICT NON-DESTRUCTIVE GUARANTEE:
    - NEVER drops or modifies the Microsoft SQL Server 2022 database.
    - NEVER deletes <DataDir> (E:\ABILITY_ERP_DATA), uploaded drawings/documents, backups, logs, or config\.env.
#>
[CmdletBinding()]
param(
    [string]$ServiceName = 'AbilityERP',
    [string]$SiteName = 'AbilityERP',
    [switch]$RemoveIisSite,
    [switch]$Yes
)

$ErrorActionPreference = 'Continue'

Write-Host '============================================================================' -ForegroundColor Cyan
Write-Host '  ABILITY ERP - Safe Uninstaller (Production Data Preserved)' -ForegroundColor Cyan
Write-Host '============================================================================' -ForegroundColor Cyan
Write-Host ''
Write-Host 'This will remove:' -ForegroundColor Yellow
Write-Host "  - Windows Service '$ServiceName'"
Write-Host '  - Task Scheduler jobs under \AbilityERP\'
Write-Host "  - Windows Firewall rules in group 'Ability ERP'"
if ($RemoveIisSite) {
    Write-Host "  - IIS Reverse Proxy Site '$SiteName' and App Pool '${SiteName}_ProxyPool'"
}
Write-Host ''
Write-Host 'The following WILL NOT BE TOUCHED or deleted:' -ForegroundColor Green
Write-Host '  - Your Microsoft SQL Server 2022 database (ABILITY_ERP)'
Write-Host '  - Your Data directory (E:\ABILITY_ERP_DATA or C:\ABILITY_ERP_DATA)'
Write-Host '  - All uploaded documents, backups, logs, and config\.env'
Write-Host ''

if (-not $Yes) {
    $ans = Read-Host 'Type UNINSTALL to proceed'
    if ($ans -ne 'UNINSTALL') {
        Write-Host 'Uninstall cancelled. Nothing changed.' -ForegroundColor Gray
        exit 0
    }
}

# 1. Stop and remove Windows Service
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc) {
    if ($svc.Status -ne 'Stopped') {
        Write-Host "Stopping Windows Service '$ServiceName'..." -ForegroundColor Cyan
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        try { $svc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 25)) } catch { }
    }
    Write-Host "Deleting Windows Service '$ServiceName'..." -ForegroundColor Cyan
    & sc.exe delete $ServiceName | Out-Null
    Write-Host "Service '$ServiceName' removed." -ForegroundColor Green
} else {
    Write-Host "Service '$ServiceName' is not installed." -ForegroundColor Gray
}

# 2. Remove Task Scheduler tasks under \AbilityERP\
try {
    $tasks = Get-ScheduledTask -TaskPath '\AbilityERP\' -ErrorAction SilentlyContinue
    if ($tasks) {
        foreach ($t in $tasks) {
            Unregister-ScheduledTask -TaskPath '\AbilityERP\' -TaskName $t.TaskName -Confirm:$false -ErrorAction SilentlyContinue
            Write-Host "Removed scheduled task: \AbilityERP\$($t.TaskName)" -ForegroundColor Green
        }
    }
} catch {
    Write-Host "Task Scheduler cleanup warning: $($_.Exception.Message)" -ForegroundColor Yellow
}

# 3. Remove Windows Firewall rules in group 'Ability ERP'
try {
    $rules = Get-NetFirewallRule -Group 'Ability ERP' -ErrorAction SilentlyContinue
    if ($rules) {
        $rules | Remove-NetFirewallRule -ErrorAction SilentlyContinue
        Write-Host "Removed Windows Firewall rules in group 'Ability ERP'." -ForegroundColor Green
    }
} catch {
    Write-Host "Firewall cleanup warning: $($_.Exception.Message)" -ForegroundColor Yellow
}

# 4. Optionally remove IIS site & app pool (never deletes SQL DB or DataDir)
if ($RemoveIisSite -and (Get-Module -ListAvailable -Name WebAdministration)) {
    try {
        Import-Module WebAdministration -ErrorAction SilentlyContinue
        if (Test-Path "IIS:\Sites\$SiteName") {
            Stop-Website -Name $SiteName -ErrorAction SilentlyContinue
            Remove-Website -Name $SiteName -ErrorAction SilentlyContinue
            Write-Host "Removed IIS Website '$SiteName'." -ForegroundColor Green
        }
        $pool = "${SiteName}_ProxyPool"
        if (Test-Path "IIS:\AppPools\$pool") {
            Remove-WebAppPool -Name $pool -ErrorAction SilentlyContinue
            Write-Host "Removed IIS App Pool '$pool'." -ForegroundColor Green
        }
    } catch {
        Write-Host "IIS cleanup warning: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

Write-Host ''
Write-Host 'Uninstall complete. Your SQL Server database, uploaded documents, backups, and .env configuration remain completely intact.' -ForegroundColor Green
exit 0
