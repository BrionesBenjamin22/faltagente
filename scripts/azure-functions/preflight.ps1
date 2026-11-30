[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [string]$QuotaEvidenceFile
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
Assert-ValidationTarget -SubscriptionId $SubscriptionId -AppName 'falta-gente-val-00000000'
$quota = $null
if (-not [string]::IsNullOrWhiteSpace($QuotaEvidenceFile)) {
  $quota = Read-FlexQuotaEvidence -Path $QuotaEvidenceFile -SubscriptionId $SubscriptionId
}
$account = Invoke-AzureJson -Arguments @('account', 'show', '--subscription', $SubscriptionId)
if ($account.state -ne 'Enabled' -or $account.id -ne $SubscriptionId) { throw 'The selected subscription must be enabled.' }
$group = Invoke-AzureJson -Arguments @('group', 'show', '--subscription', $SubscriptionId, '--name', 'rg-desarrollo-cloud')
foreach ($provider in @('Microsoft.Web', 'Microsoft.App', 'Microsoft.Storage', 'Microsoft.ManagedIdentity', 'Microsoft.KeyVault', 'Microsoft.Insights', 'Microsoft.OperationalInsights', 'Microsoft.Consumption')) {
  $registration = Invoke-AzureJson -Arguments @('provider', 'show', '--subscription', $SubscriptionId, '--namespace', $provider)
  if ($registration.registrationState -ne 'Registered') { throw "Provider $provider must already be registered; preflight does not register providers." }
}
$regions = Invoke-AzureJson -Arguments @('functionapp', 'list-flexconsumption-locations', '--subscription', $SubscriptionId)
if (-not ($regions | Where-Object { $_.name -eq 'brazilsouth' })) { throw 'Flex Consumption is unavailable in Brazil South.' }
$runtimes = Invoke-AzureJson -Arguments @('functionapp', 'list-flexconsumption-runtimes', '--subscription', $SubscriptionId, '--location', 'brazilsouth', '--runtime', 'node')
if (-not ($runtimes | Where-Object { $_.version -eq '22' })) { throw 'Node 22 is unavailable in Brazil South.' }
$permissions = Invoke-AzureJson -Arguments @('rest', '--method', 'get', '--url', "https://management.azure.com$($group.id)/providers/Microsoft.Authorization/permissions?api-version=2022-04-01")
foreach ($action in @('Microsoft.Web/serverfarms/write', 'Microsoft.Web/sites/write', 'Microsoft.Storage/storageAccounts/write',
  'Microsoft.ManagedIdentity/userAssignedIdentities/write', 'Microsoft.KeyVault/vaults/write',
  'Microsoft.Insights/components/write', 'Microsoft.OperationalInsights/workspaces/write',
  'Microsoft.Authorization/roleAssignments/write', 'Microsoft.Consumption/budgets/write')) {
  $allowed = $false
  foreach ($grant in $permissions.value) {
    $positive = @($grant.actions | Where-Object { $action -like $_ }).Count -gt 0
    $negative = @($grant.notActions | Where-Object { $action -like $_ }).Count -gt 0
    if ($positive -and -not $negative) { $allowed = $true }
  }
  if (-not $allowed) { throw "Required resource-group permission is missing: $action" }
}
# The Web usage API is not implemented for every subscription and its counters
# are not proof of Flex memory eligibility. Never substitute Container Apps quota.
# Confirm the actual subscription quota via Azure/support before applying a plan.
[PSCustomObject]@{
  SubscriptionId = $SubscriptionId
  ResourceGroup = 'rg-desarrollo-cloud'
  Region = 'brazilsouth'
  Runtime = 'node22'
  Permissions = 'Verified (ARM grants; deny assignments and policy still apply)'
  FlexQuota = $(if ($quota) { 'Verified recorded Azure evidence: ' + $quota.Source } else { 'UNVERIFIED: confirm subscription eligibility and regional memory quota in Azure before provision' })
  AvailableFlexMemoryMb = $(if ($quota) { $quota.AvailableMemoryMb } else { $null })
  RequiredMemoryMb = 8192
  MaximumInstancesPerFunctionGroup = 2
  HttpConcurrency = 4
  PrismaPool = 3
  ReadyToProvision = ($null -ne $quota)
}
