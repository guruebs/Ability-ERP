<#
  Ability ERP - Build a clean Windows Server 2022 production deployment ZIP.
  Excludes node_modules, ABILITY_ERP_DATA, .env secrets, logs, backups, and test artifacts.

  Usage:
    powershell -ExecutionPolicy Bypass -File deploy/windows/scripts/make_release.ps1 -OutputDir ./dist
#>
[CmdletBinding()]
param(
    [string]$RepoRoot  = (Split-Path $PSScriptRoot -Parent | Split-Path -Parent | Split-Path -Parent),
    [string]$OutputDir = (Join-Path (Get-Location) 'dist'),
    [string]$Version   = ('1.1.0_' + (Get-Date -Format 'yyyyMMdd_HHmm'))
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$stage = Join-Path $OutputDir "ability_erp_$Version"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

Write-Host "Staging clean Ability ERP release to $stage ..." -ForegroundColor Cyan

$excludeMatches = @(
    '*node_modules*', '*\.git*', '*ABILITY_ERP_DATA*', '*\run\*',
    '*frontend/build*', '*frontend/dist*', '*\.emergent*', '*\.playwright-cli*',
    '*test_reports*', '*\.env', '*\.env.*', '*.log', '*.db', '*.bak', '*.DS_Store'
)

Get-ChildItem -Path $RepoRoot -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($RepoRoot.Length + 1)
    $norm = $rel.Replace('\', '/')
    if ($norm -match '(^|/)(node_modules|\.git|ABILITY_ERP_DATA|run|frontend/build|frontend/dist|\.emergent|\.playwright-cli|test_reports)(/|$)') { return }
    if ($norm -match '(^|/)\.env(\.|$)' -and $norm -ne '.env.example') { return }
    if ($norm -match '\.(log|db|bak)$') { return }

    $dst = Join-Path $stage $rel
    $dstDir = Split-Path $dst -Parent
    if (-not (Test-Path $dstDir)) { New-Item -ItemType Directory -Path $dstDir -Force | Out-Null }
    Copy-Item -Path $_.FullName -Destination $dst -Force
}

@{
    version      = $Version
    built_at_utc = (Get-Date).ToUniversalTime().ToString('o')
    includes_env = $false
    includes_db  = $false
} | ConvertTo-Json | Set-Content -Path (Join-Path $stage 'BUILD_INFO.json') -Encoding UTF8

$zip = Join-Path $OutputDir "ability_erp_$Version.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal

Write-Host "Release package ready: $zip" -ForegroundColor Green
