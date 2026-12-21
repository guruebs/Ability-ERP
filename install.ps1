<#
  ABILITY ERP - Production Installer Entrypoint Wrapper (install.ps1)
  Delegates directly to INSTALL_ABILITY_ERP.ps1 so running .\install.ps1,
  .\INSTALL_ABILITY_ERP.ps1, or INSTALL_ABILITY_ERP.bat invokes the exact same
  hardened, checkpoint-resumable Windows Server 2022 one-click installer.
#>
[CmdletBinding()]
param(
    [string]$AppDir = '',
    [string]$DataDir = '',
    [string]$BackupDir = '',
    [string]$LogDir = '',
    [string]$Domain = '',
    [int]$AppPort = 0,
    [string]$SqlServer = '',
    [int]$SqlPort = 0,
    [string]$SqlInstance = '',
    [string]$SqlDatabase = '',
    [string]$SqlUser = '',
    [switch]$SkipIIS,
    [switch]$SkipFrontendBuild,
    [switch]$AutoInstallDependencies,
    [switch]$Resume,
    [switch]$ForceFresh,
    [switch]$NonInteractive
)

$ErrorActionPreference = 'Stop'
$masterScript = Join-Path $PSScriptRoot 'INSTALL_ABILITY_ERP.ps1'
if (-not (Test-Path $masterScript)) {
    throw "Master installer not found: $masterScript"
}

& $masterScript @PSBoundParameters
exit $LASTEXITCODE
