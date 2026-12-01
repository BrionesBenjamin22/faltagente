[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$ResourceGroup,
  [Parameter(Mandatory)][string]$AppName,
  [Parameter(Mandatory)][string]$VaultName,
  [Parameter(Mandatory)][string]$StorageAccountName,
  [Parameter(Mandatory)][string]$PackageContainer,
  [Parameter(Mandatory)][string]$KuduStateBlobName,
  [Parameter(Mandatory)][string]$NeonBranchId,
  [Parameter(Mandatory)][string]$NeonEndpointId,
  [Parameter(Mandatory)][string]$DatabaseName,
  [Parameter(Mandatory)][string]$MigrationSecretName
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
Assert-ProductionTarget $SubscriptionId $AppName $VaultName
if ($ResourceGroup -notmatch '^[A-Za-z0-9._()-]{1,90}$' -or $MigrationSecretName -notmatch '^[A-Za-z0-9-]{1,127}$' -or $KuduStateBlobName -notmatch '^kudu-state-[0-9a-f]{64}\.json$') { throw 'Production resource group, migration secret or Kudu state blob configuration is invalid.' }
Assert-NeonTarget $NeonBranchId $NeonEndpointId $DatabaseName
$account = Invoke-AzureJson @('account','show','--subscription',$SubscriptionId)
if ($account.id -cne $SubscriptionId -or $account.state -cne 'Enabled') { throw 'Azure CLI is not authenticated to the selected enabled production subscription.' }
$app = Invoke-AzureJson @('functionapp','show','--subscription',$SubscriptionId,'-g',$ResourceGroup,'-n',$AppName)
$appState = ConvertTo-FunctionAppState $app
Assert-ActiveProductionApp $appState
if ($app.tags.environment -cne 'production' -or $app.tags.product -cne 'falta-gente') { throw 'Target Function App is not tagged for Falta Gente production.' }
$vault = Invoke-AzureJson @('keyvault','show','--subscription',$SubscriptionId,'-g',$ResourceGroup,'-n',$VaultName)
if ($vault.tags.environment -cne 'production' -or $vault.tags.product -cne 'falta-gente') { throw 'Target Key Vault is not tagged for Falta Gente production.' }
$reference = Invoke-AzureJson @('functionapp','config','appsettings','list','--subscription',$SubscriptionId,'-g',$ResourceGroup,'-n',$AppName,'--query',"[?name=='DATABASE_URL'].value | [0]")
if ($reference -cne "@Microsoft.KeyVault(SecretUri=https://$VaultName.vault.azure.net/secrets/database-url/)") { throw 'Function App database setting does not reference the configured Key Vault.' }
$metadata = Read-KeyVaultSecretMetadata $SubscriptionId $VaultName 'database-url'
Assert-DatabaseTargetMetadata $metadata.tags 'production' $NeonBranchId $NeonEndpointId $DatabaseName
$migrationSecret = Read-KeyVaultSecretMetadata $SubscriptionId $VaultName $MigrationSecretName
if (-not $migrationSecret.id -or $migrationSecret.id -notmatch ("/secrets/" + [regex]::Escape($MigrationSecretName) + '(/|$)')) { throw 'The dedicated read-only migration credential is missing from Key Vault.' }
$storage = Invoke-AzureJson @('storage','account','show','--subscription',$SubscriptionId,'-g',$ResourceGroup,'-n',$StorageAccountName)
if ($storage.tags.environment -cne 'production' -or $storage.tags.product -cne 'falta-gente') { throw 'Package storage is not tagged for Falta Gente production.' }
$container = Invoke-AzureJson @('storage','container','show','--subscription',$SubscriptionId,'--account-name',$StorageAccountName,'--name',$PackageContainer,'--auth-mode','login')
if ($container.properties.publicAccess) { throw 'Production package storage container must be private.' }
foreach ($policy in @('scm', 'ftp')) {
  $auth = Invoke-AzureJson @('rest','--method','get','--url',"https://management.azure.com$($app.id)/basicPublishingCredentialsPolicies/${policy}?api-version=2023-12-01")
  if ($auth.properties.allow -ne $false) { throw 'Basic publishing authentication must remain disabled.' }
}
Write-Output 'Production preflight passed: active target, Key Vault references, Neon metadata, private package storage and Basic Publishing Authentication policy verified.'
