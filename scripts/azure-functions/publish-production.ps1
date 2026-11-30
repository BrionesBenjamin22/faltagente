[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$Commit,
  [Parameter(Mandatory)][string]$NeonProjectId,
  [Parameter(Mandatory)][string]$NeonBranchId,
  [Parameter(Mandatory)][string]$NeonEndpointId,
  [Parameter(Mandatory)][string]$DatabaseName,
  [Parameter(Mandatory)][string]$TargetEvidenceFile,
  [string]$PackagePath
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$appName = 'falta-gente-val-88b74fe6'
$vaultName = 'fg-val-kv-88b74fe6'
Assert-ProductionTarget $SubscriptionId $appName $vaultName
Assert-MainRelease $repoRoot $Commit
Assert-NeonTarget $NeonBranchId $NeonEndpointId $DatabaseName
$null = Read-NeonTargetEvidence $TargetEvidenceFile $NeonBranchId $NeonEndpointId $DatabaseName $NeonProjectId
if ([string]::IsNullOrWhiteSpace($PackagePath)) { $PackagePath = Join-Path $repoRoot 'artifacts/azure-functions-production/azure-functions.zip' }
Assert-ProductionPackage $PackagePath $Commit
$app = Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName)
Assert-DisabledFlexApp (ConvertTo-FunctionAppState $app)
if ($app.tags.environment -cne 'production') { throw 'The app must be explicitly configured for production while disabled.' }
$vault = Invoke-AzureJson @('keyvault', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $vaultName)
if ($vault.tags.environment -cne 'production') { throw 'The vault must be explicitly configured for production.' }
$reference = Invoke-AzureJson @('functionapp', 'config', 'appsettings', 'list', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName, '--query', "[?name=='DATABASE_URL'].value | [0]")
if ($reference -cne "@Microsoft.KeyVault(SecretUri=https://$vaultName.vault.azure.net/secrets/database-url/)") { throw 'Production database must use the approved Key Vault reference.' }
$metadata = Invoke-AzureJson @('keyvault', 'secret', 'list', '--subscription', $SubscriptionId, '--vault-name', $vaultName, '--query', "[?name=='database-url'].tags | [0]")
Assert-DatabaseTargetMetadata $metadata 'production' $NeonBranchId $NeonEndpointId $DatabaseName
foreach ($policy in @('scm', 'ftp')) {
  $auth = Invoke-AzureJson @('rest', '--method', 'get', '--url', "https://management.azure.com$($app.id)/basicPublishingCredentialsPolicies/${policy}?api-version=2023-12-01")
  if ($auth.properties.allow -ne $false) { throw 'Basic publishing authentication must be disabled.' }
}
Publish-ArmFunctionPackage $SubscriptionId $appName $app.id $PackagePath
Assert-DisabledFlexApp (ConvertTo-FunctionAppState (Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName)))
Write-Output "Production package published for commit $Commit; Function App remains disabled. Verify deployment completion before cutover."
