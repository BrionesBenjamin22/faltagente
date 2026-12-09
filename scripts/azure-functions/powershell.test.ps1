$ErrorActionPreference = 'Stop'
$scripts = @(
  'deployment-common.ps1',
  'publish-production.ps1',
  'package-check.ps1',
  'write-ci-manifest.ps1',
  'preflight-production.ps1',
  'observe-production.ps1',
  'production-state.ps1',
  'production.test.ps1',
  'production-state.test.ps1',
  'deployment.test.ps1'
)
foreach ($script in $scripts) {
  $path = Join-Path $PSScriptRoot $script
  $tokens = $null
  $errors = $null
  [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors) | Out-Null
  if ($errors.Count -gt 0) { throw "PowerShell syntax errors in $script`: $($errors -join '; ')" }
}
& (Join-Path $PSScriptRoot 'production.test.ps1')
& (Join-Path $PSScriptRoot 'production-state.test.ps1')
& (Join-Path $PSScriptRoot 'production-state-arguments.test.ps1')
& (Join-Path $PSScriptRoot 'deployment.test.ps1')
Write-Output 'PowerShell scripts parsed and deployment guards passed.'
