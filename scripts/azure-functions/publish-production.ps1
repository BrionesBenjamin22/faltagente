[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$Commit,
  [Parameter(Mandatory)][string]$NeonProjectId,
  [Parameter(Mandatory)][string]$NeonBranchId,
  [Parameter(Mandatory)][string]$NeonEndpointId,
  [Parameter(Mandatory)][string]$DatabaseName,
  [Parameter(Mandatory)][string]$TargetEvidenceFile,
  [Parameter(Mandatory)][string]$AppName,
  [Parameter(Mandatory)][string]$VaultName,
  [Parameter(Mandatory)][string]$StorageAccountName,
  [string]$ResourceGroup = 'rg-desarrollo-cloud',
  [string]$PackageContainer = 'packages',
  [string]$DeploymentEvidenceFile,
  [switch]$Rollback,
  [string]$PackagePath
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
Assert-ProductionTarget $SubscriptionId $AppName $VaultName
if ($Rollback) {
  $tagCommit = & git -C $repoRoot rev-parse --verify "refs/tags/v$Commit^{commit}" 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $tagCommit) { throw 'Rollback target must be an existing published version tag.' }
  $Commit = $tagCommit
} else {
  Assert-MainRelease $repoRoot $Commit
}
Assert-NeonTarget $NeonBranchId $NeonEndpointId $DatabaseName
$null = Read-NeonTargetEvidence $TargetEvidenceFile $NeonBranchId $NeonEndpointId $DatabaseName $NeonProjectId
if ([string]::IsNullOrWhiteSpace($PackagePath)) { $PackagePath = Join-Path $repoRoot 'artifacts/azure-functions-production/azure-functions.zip' }
Assert-ProductionPackage $PackagePath $Commit
$app = Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', $ResourceGroup, '-n', $AppName)
Assert-ActiveProductionApp (ConvertTo-FunctionAppState $app)
if ($app.tags.environment -cne 'production' -or $app.tags.product -cne 'falta-gente') { throw 'The active Function App must be explicitly tagged for Falta Gente production.' }
$vault = Invoke-AzureJson @('keyvault', 'show', '--subscription', $SubscriptionId, '-g', $ResourceGroup, '-n', $VaultName)
if ($vault.tags.environment -cne 'production') { throw 'The vault must be explicitly configured for production.' }
$reference = Invoke-AzureJson @('functionapp', 'config', 'appsettings', 'list', '--subscription', $SubscriptionId, '-g', $ResourceGroup, '-n', $AppName, '--query', "[?name=='DATABASE_URL'].value | [0]")
if ($reference -cne "@Microsoft.KeyVault(SecretUri=https://$VaultName.vault.azure.net/secrets/database-url/)") { throw 'Production database must use the approved Key Vault reference.' }
$metadata = Invoke-AzureJson @('keyvault', 'secret', 'show', '--subscription', $SubscriptionId, '--vault-name', $VaultName, '--name', 'database-url', '--query', 'tags')
Assert-DatabaseTargetMetadata $metadata 'production' $NeonBranchId $NeonEndpointId $DatabaseName
foreach ($policy in @('scm', 'ftp')) {
  $auth = Invoke-AzureJson @('rest', '--method', 'get', '--url', "https://management.azure.com$($app.id)/basicPublishingCredentialsPolicies/${policy}?api-version=2023-12-01")
  if ($auth.properties.allow -ne $false) { throw 'Basic publishing authentication must be disabled.' }
}
$deployment = Publish-ArmFunctionPackage $SubscriptionId $AppName $app.id $PackagePath $StorageAccountName $ResourceGroup $PackageContainer
if ($null -eq $deployment -or $deployment.status -cne 'Succeeded' -or [string]::IsNullOrWhiteSpace($deployment.operationId)) { throw 'Azure deployment completion evidence is missing.' }
Assert-ActiveProductionApp (ConvertTo-FunctionAppState (Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', $ResourceGroup, '-n', $AppName)))
if (-not [string]::IsNullOrWhiteSpace($DeploymentEvidenceFile)) {
  $evidence = [ordered]@{ commit = $Commit; packageSha256 = (Get-FileHash -LiteralPath $PackagePath -Algorithm SHA256).Hash.ToLowerInvariant(); azureDeploymentId = $deployment.operationId; apiPackageBlob = $deployment.packageBlob; status = $deployment.status }
  [IO.File]::WriteAllText($DeploymentEvidenceFile, ($evidence | ConvertTo-Json -Depth 4) + "`n", [Text.UTF8Encoding]::new($false))
}
Write-Output "Production package completed for commit $Commit; Function App remains active. Verify smoke tests before frontend promotion."
