[CmdletBinding()]
param([Parameter(Mandatory)][string]$PlanPath)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$planFile = (Resolve-Path -LiteralPath $PlanPath).Path
$terraformRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../infra/azure/terraform/validation')).Path
# JSON plans can contain credentials. Capture output in memory and never print it.
$rawPlan = $null
try {
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $rawPlan = & terraform "-chdir=$terraformRoot" show -json $planFile 2>&1
    $exitCode = $LASTEXITCODE
  } catch { throw 'Unable to inspect Terraform plan; provider output suppressed.' }
  finally { $ErrorActionPreference = $previousPreference }
  if ($exitCode -ne 0) { throw 'Unable to inspect Terraform plan; provider output suppressed.' }
  try { $plan = ($rawPlan -join "`n") | ConvertFrom-Json }
  catch { throw 'Terraform plan was not readable JSON; output suppressed.' }
  Assert-NonDestructiveTerraformPlan $plan
  if ($plan.variables.deployment_environment.value -cne 'production') { throw 'The reviewed plan must explicitly target production.' }
  $runtime = @($plan.resource_changes | Where-Object { $_.address -ceq 'azurerm_function_app_flex_consumption.runtime' })
  if ($runtime.Count -ne 1 -or $runtime[0].change.after.name -cne 'falta-gente-val-88b74fe6') { throw 'The plan must target the existing approved Function App.' }
  Write-Output 'Production plan targets the approved existing app and contains no deletions or replacements. No changes were applied.'
} finally { $rawPlan = $null }
