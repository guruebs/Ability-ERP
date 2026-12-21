<#
  ABILITY ERP - Windows Service, Automatic Startup, Crash Recovery, Watchdog & Firewall Setup
  Compiles the native .NET Windows Service supervisor (AbilityERPService.cs), registers/updates
  service 'AbilityERP' under least-privilege 'NT SERVICE\AbilityERP' with automatic crash recovery,
  grants exact NTFS permissions, registers Scheduled Tasks (Watchdog + NightlyBackup), verifies
  SQL Server port 1433 is not publicly exposed, starts the service, and checks /api/health.
#>
[CmdletBinding()]
param(
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$ServiceName = 'AbilityERP',
    [switch]$SkipTasks,
    [switch]$SkipFirewall,
    [string]$LogFile = ''
)

$ErrorActionPreference = 'Stop'

if (-not $AppDir) { $AppDir = $PSScriptRoot }
$AppDir = [System.IO.Path]::GetFullPath($AppDir)

function Read-DotEnvMap([string]$Path) {
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
        $parts = $t.Split('=', 2)
        $k = $parts[0].Trim().TrimStart([char]0xFEFF)
        $v = $parts[1].Trim()
        if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        $map[$k] = $v
    }
    return $map
}

if (-not $DataDir) {
    foreach ($c in @('E:\ABILITY_ERP_DATA', 'D:\ABILITY_ERP_DATA', 'C:\ABILITY_ERP_DATA', (Join-Path $AppDir 'ABILITY_ERP_DATA'))) {
        if (Test-Path (Join-Path $c 'config\.env')) { $DataDir = $c; break }
    }
    if (-not $DataDir) {
        if (Test-Path 'E:\') { $DataDir = 'E:\ABILITY_ERP_DATA' }
        elseif (Test-Path 'D:\') { $DataDir = 'D:\ABILITY_ERP_DATA' }
        else { $DataDir = 'C:\ABILITY_ERP_DATA' }
    }
}
$DataDir = [System.IO.Path]::GetFullPath($DataDir)

$envFile = Join-Path $DataDir 'config\.env'
$cfg = Read-DotEnvMap $envFile
if ($cfg['ERP_STORAGE_ROOT'] -and (Test-Path $cfg['ERP_STORAGE_ROOT'])) {
    $DataDir = [System.IO.Path]::GetFullPath($cfg['ERP_STORAGE_ROOT'])
}
$port = if ($cfg['APP_PORT'] -match '^\d+$') { [int]$cfg['APP_PORT'] } else { 3000 }
$hostBind = if ($cfg['HOST']) { $cfg['HOST'] } else { '127.0.0.1' }
$healthHost = if ($hostBind -in @('0.0.0.0', '::', '*', '')) { '127.0.0.1' } else { $hostBind }
$allowedNet = if ($cfg['ERP_ALLOWED_NETWORK']) { $cfg['ERP_ALLOWED_NETWORK'] } else { 'LocalSubnet' }
$logDir = if ($cfg['LOG_DIR']) { $cfg['LOG_DIR'] } else { Join-Path $DataDir 'logs' }
$backupDir = if ($cfg['BACKUP_DIR']) { $cfg['BACKUP_DIR'] } else { Join-Path $DataDir 'backups' }
$runDir = Join-Path $AppDir 'run'

New-Item -ItemType Directory -Force -Path $logDir, $backupDir, $runDir | Out-Null
if (-not $LogFile) { $LogFile = Join-Path $logDir 'install.log' }

function Write-SvcLog([string]$Msg, [string]$Level = 'INFO') {
    $line = '{0}  {1,-5}  [SVC] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($LogFile) {
        try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch { }
    }
}

function ConvertTo-Win32Arg([string]$Arg) {
    if ($null -eq $Arg) { return '""' }
    if ($Arg.Length -gt 0 -and $Arg -notmatch '[\s"]') { return $Arg }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    $backslashes = 0
    foreach ($ch in $Arg.ToCharArray()) {
        if ($ch -eq '\') {
            $backslashes++
        } elseif ($ch -eq '"') {
            if ($backslashes -gt 0) { [void]$sb.Append(('\' * ($backslashes * 2))); $backslashes = 0 }
            [void]$sb.Append('\"')
        } else {
            if ($backslashes -gt 0) { [void]$sb.Append(('\' * $backslashes)); $backslashes = 0 }
            [void]$sb.Append($ch)
        }
    }
    if ($backslashes -gt 0) { [void]$sb.Append(('\' * ($backslashes * 2))) }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function Invoke-Sc([string[]]$ArgTokens, [int[]]$AllowCodes = @(0)) {
    $scExe = Join-Path $env:SystemRoot 'System32\sc.exe'
    $rawArgs = ($ArgTokens | ForEach-Object { ConvertTo-Win32Arg $_ }) -join ' '
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $scExe
    $psi.Arguments = $rawArgs
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    [void]$p.Start()
    $errTask = $p.StandardError.ReadToEndAsync()
    $out = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    $err = $errTask.Result
    $rc = $p.ExitCode
    $p.Dispose()
    if (-not ($AllowCodes -contains $rc)) {
        throw "sc.exe $($ArgTokens[0]) failed (exit $rc): $out $err"
    }
    return $rc
}

# 1. Locate Node.js 20+ (supports v20, v22, v24, v26+) and .NET Framework csc.exe
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $nodeCmd -and (Test-Path 'C:\Program Files\nodejs\node.exe')) {
    $env:Path = "C:\Program Files\nodejs;$env:Path"
    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
}
if (-not $nodeCmd) { throw 'node.exe not found on PATH. Install Node.js 20+ LTS first.' }
$nodeExe = $nodeCmd.Source

$cscExe = @(
    "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:SystemRoot\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $cscExe) { throw '.NET Framework 4.x csc.exe not found; cannot build AbilityERP Windows Service host.' }

$svcSource = Join-Path $AppDir 'deploy\windows\service\AbilityERPService.cs'
if (-not (Test-Path $svcSource)) { throw "Service source file missing: $svcSource" }
$svcExe = Join-Path $runDir 'AbilityERPService.exe'

# 2. Stop existing service cleanly before recompiling
$existingSvc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingSvc -and $existingSvc.Status -ne 'Stopped') {
    Write-SvcLog "Stopping existing service '$ServiceName'..." 'INFO'
    Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
    try { $existingSvc.WaitForStatus('Stopped', (New-TimeSpan -Seconds 30)) } catch { }
    Start-Sleep -Seconds 1
}

$stopFlag = Join-Path $runDir 'STOPPED_BY_ADMIN'
if (Test-Path $stopFlag) { Remove-Item $stopFlag -Force -ErrorAction SilentlyContinue }

# 3. Compile native Windows Service executable
Write-SvcLog "Compiling Windows Service host -> $svcExe" 'INFO'
$cscOut = & $cscExe /nologo /target:exe /optimize+ "/out:$svcExe" /r:System.ServiceProcess.dll $svcSource 2>&1
$cscRc = $LASTEXITCODE
$global:LASTEXITCODE = 0
if ($cscRc -ne 0 -or -not (Test-Path $svcExe)) {
    throw "Failed to compile AbilityERPService.cs: $($cscOut -join "`n")"
}
Write-SvcLog 'Compiled AbilityERPService.exe successfully.' 'OK'

# 4. Register / update Windows Service under least-privilege NT SERVICE\AbilityERP
$binPath = "`"$svcExe`" --app-dir `"$AppDir`" --data-dir `"$DataDir`" --node-exe `"$nodeExe`" --port $port"
$serviceAccount = "NT SERVICE\$ServiceName"

if (-not $existingSvc) {
    Write-SvcLog "Creating Windows Service '$ServiceName'..." 'INFO'
    [void](Invoke-Sc @('create', $ServiceName, 'binPath=', $binPath, 'start=', 'auto', 'obj=', $serviceAccount, 'DisplayName=', 'Ability ERP Production Server'))
} else {
    Write-SvcLog "Updating existing Windows Service '$ServiceName'..." 'INFO'
    [void](Invoke-Sc @('config', $ServiceName, 'binPath=', $binPath, 'start=', 'auto', 'obj=', $serviceAccount, 'DisplayName=', 'Ability ERP Production Server'))
}

[void](Invoke-Sc @('description', $ServiceName, 'Ability ERP Production Server (Node.js + SQL Server 2022) managed supervisor service.'))
[void](Invoke-Sc @('sidtype', $ServiceName, 'unrestricted'))
[void](Invoke-Sc @('failureflag', $ServiceName, '1'))
[void](Invoke-Sc @('failure', $ServiceName, 'reset=', '86400', 'actions=', 'restart/5000/restart/15000/restart/30000'))
Write-SvcLog "Configured automatic startup and crash recovery policy for '$ServiceName'." 'OK'

# 5. Grant exact least-privilege NTFS permissions to NT SERVICE\AbilityERP
try {
    & icacls.exe $AppDir /grant "${serviceAccount}:(OI)(CI)(RX)" /T /C /Q 2>&1 | Out-Null
    & icacls.exe $DataDir /grant "${serviceAccount}:(OI)(CI)(M)" /T /C /Q 2>&1 | Out-Null
    & icacls.exe $logDir /grant "${serviceAccount}:(OI)(CI)(M)" /T /C /Q 2>&1 | Out-Null
    & icacls.exe $backupDir /grant "${serviceAccount}:(OI)(CI)(M)" /T /C /Q 2>&1 | Out-Null
    if (Test-Path $envFile) {
        & icacls.exe $envFile /inheritance:r /grant:r "SYSTEM:(F)" "BUILTIN\Administrators:(F)" "${serviceAccount}:(R)" 2>&1 | Out-Null
    }
    Write-SvcLog "Applied least-privilege NTFS ACLs for '$serviceAccount' (AppDir=RX, DataDir/LogDir/BackupDir=M, .env=R)." 'OK'
} catch {
    Write-SvcLog "NTFS ACL configuration warning: $($_.Exception.Message)" 'WARN'
}
$global:LASTEXITCODE = 0

# 6. Register Task Scheduler Watchdog (every 5 min) + Nightly Backup (02:00 AM)
if (-not $SkipTasks) {
    try {
        $taskPath = '\AbilityERP\'
        $backupScript = Join-Path $AppDir 'backup_database.ps1'
        if (Test-Path $backupScript) {
            $bAct = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$backupScript`" -Kind auto -AppDir `"$AppDir`" -DataDir `"$DataDir`""
            $bTrig = New-ScheduledTaskTrigger -Daily -At 2:00am
            $bPrin = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
            $bSet = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
            Register-ScheduledTask -TaskPath $taskPath -TaskName 'NightlyBackup' -Action $bAct -Trigger $bTrig -Principal $bPrin -Settings $bSet -Force | Out-Null
            Write-SvcLog 'Registered Scheduled Task \AbilityERP\NightlyBackup (Daily 02:00 AM).' 'OK'
        }

        $watchCmd = "if (-not (Test-Path '$stopFlag')) { `$s = Get-Service -Name '$ServiceName' -ErrorAction SilentlyContinue; if (`$s -and `$s.Status -ne 'Running') { Start-Service -Name '$ServiceName' } }"
        $wAct = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -Command `"$watchCmd`""
        $wTrig = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
        $wPrin = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
        $wSet = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskPath $taskPath -TaskName 'Watchdog' -Action $wAct -Trigger $wTrig -Principal $wPrin -Settings $wSet -Force | Out-Null
        Write-SvcLog 'Registered Scheduled Task \AbilityERP\Watchdog (Every 5 minutes).' 'OK'
    } catch {
        Write-SvcLog "Task Scheduler registration warning: $($_.Exception.Message)" 'WARN'
    }
}

# 7. Configure scoped Firewall rule only when binding externally; warn if SQL Server port 1433 is publicly exposed
if (-not $SkipFirewall) {
    try {
        if ($hostBind -ne '127.0.0.1') {
            $ruleName = "Ability ERP - App Port ($port)"
            if (-not (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)) {
                New-NetFirewallRule -DisplayName $ruleName -Group 'Ability ERP' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -RemoteAddress $allowedNet | Out-Null
            }
            Write-SvcLog "Configured scoped Firewall rule '$ruleName' (RemoteAddress=$allowedNet)." 'OK'
        } else {
            Write-SvcLog "Backend bound strictly to 127.0.0.1:$port behind IIS; no external port $port firewall rule created." 'OK'
        }

        $sqlPubRules = Get-NetFirewallPortFilter -Protocol TCP -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalPort -contains '1433' } |
            ForEach-Object { Get-NetFirewallRule -AssociatedNetFirewallPortFilter $_ -ErrorAction SilentlyContinue } |
            Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' }
        if ($sqlPubRules) {
            Write-SvcLog "SECURITY WARNING: Found enabled inbound Firewall rule(s) allowing TCP 1433: $(($sqlPubRules.DisplayName) -join ', '). Restrict SQL Server 1433 to loopback only." 'WARN'
        }
    } catch {
        Write-SvcLog "Firewall configuration warning: $($_.Exception.Message)" 'WARN'
    }
}

# 8. Start Windows Service and verify /api/health
Write-SvcLog "Starting Windows Service '$ServiceName'..." 'INFO'
Start-Service -Name $ServiceName

$healthUrl = "http://$($healthHost):$port/api/health"
$healthy = $false
$lastErr = ''
$lastHealth = $null
for ($i = 1; $i -le 30; $i++) {
    Start-Sleep -Seconds 2
    try {
        $resp = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 5
        if ($resp -and $resp.ok) {
            $healthy = $true
            $lastHealth = $resp
            Write-SvcLog "Health endpoint verified OK ($healthUrl) — DB=$($resp.database.dialect):$($resp.database.database_name), FrontendReady=$($resp.frontend_ready)." 'OK'
            break
        }
    } catch {
        $lastErr = $_.Exception.Message
    }
}

if (-not $healthy) {
    throw "Service '$ServiceName' started but $healthUrl did not report healthy within 60s. Last error: $lastErr. Check $logDir\erp-service.err.log"
}

$global:LASTEXITCODE = 0
return [ordered]@{
    ServiceName = $ServiceName
    HealthUrl   = $healthUrl
    Port        = $port
    Status      = 'Running'
    LogDir      = $logDir
    Health      = $lastHealth
}
