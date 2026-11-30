[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$AppName,
  [string]$PackagePath
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
if ([string]::IsNullOrWhiteSpace($PackagePath)) {
  $PackagePath = Join-Path $PSScriptRoot '../../artifacts/azure-functions/azure-functions.zip'
}
Assert-ValidationTarget -SubscriptionId $SubscriptionId -AppName $AppName
Assert-ValidationRuntimeMetadata -SubscriptionId $SubscriptionId -AppName $AppName
Assert-LinuxFunctionPackage -Path $PackagePath
$app = Invoke-AzureJson -Arguments @('functionapp', 'show', '--subscription', $SubscriptionId, '--resource-group', 'rg-desarrollo-cloud', '--name', $AppName)
$app = ConvertTo-FunctionAppState $app
Assert-DisabledFlexApp -App $app
foreach ($policy in @('scm', 'ftp')) {
  $auth = Invoke-AzureJson -Arguments @('rest', '--method', 'get', '--url', "https://management.azure.com$($app.id)/basicPublishingCredentialsPolicies/${policy}?api-version=2023-12-01")
  if ($auth.properties.allow -ne $false) { throw 'Basic publishing authentication must be disabled.' }
}
# Azure CLI selects OneDeploy for Flex Consumption and Entra authentication
# when publishing credentials are disabled. Never fetch publishing profiles.
$null = Invoke-AzureJson -Arguments @('functionapp', 'deployment', 'source', 'config-zip', '--subscription', $SubscriptionId,
  '--resource-group', 'rg-desarrollo-cloud', '--name', $AppName, '--src', (Resolve-Path -LiteralPath $PackagePath).Path,
  '--build-remote', 'false', '--timeout', '600')
$after = Invoke-AzureJson -Arguments @('functionapp', 'show', '--subscription', $SubscriptionId, '--resource-group', 'rg-desarrollo-cloud', '--name', $AppName)
$after = ConvertTo-FunctionAppState $after
Assert-DisabledFlexApp -App $after
Write-Output 'Linux package published; the validation Function App remains disabled.'
