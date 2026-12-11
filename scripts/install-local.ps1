<#
.SYNOPSIS
  Build the plugin and install it into your local Camunda Desktop Modeler.
.DESCRIPTION
  Copies index.js, dist/, style/, LICENSE and README.md into
  %APPDATA%\camunda-modeler\resources\plugins\itba-process-viewer (or -PluginsDir).
  Restart the Modeler afterwards.
.EXAMPLE
  npm run install-local
.EXAMPLE
  pwsh scripts/install-local.ps1 -PluginsDir "C:\Tools\camunda-modeler\resources\plugins"
#>
param(
  [string]$PluginsDir = (Join-Path $env:APPDATA 'camunda-modeler\resources\plugins'),
  [switch]$NoBuild
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

if (-not $NoBuild) {
  Push-Location $root
  try { npm run build; if ($LASTEXITCODE) { throw 'Build failed' } } finally { Pop-Location }
}

$target = Join-Path $PluginsDir 'itba-process-viewer'
if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
New-Item -ItemType Directory -Force $target | Out-Null

foreach ($item in 'index.js', 'dist', 'style', 'LICENSE', 'README.md') {
  Copy-Item -LiteralPath (Join-Path $root $item) -Destination $target -Recurse
}
Write-Host "Installed to $target. Restart Camunda Modeler to load it."
