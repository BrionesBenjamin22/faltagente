[CmdletBinding()]
param([Parameter(Mandatory)][string]$SubscriptionId)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$appName = 'falta-gente-val-88b74fe6'
$vaultName = 'fg-val-kv-88b74fe6'
Assert-ValidationTarget $SubscriptionId $appName
$app = Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName)
if ($app.tags.environment -cne 'validation' -or $app.tags.product -cne 'falta-gente') {
  throw 'The runtime is not classified as isolated validation.'
}
$state = ConvertTo-FunctionAppState $app
if ($state.enabled -ne $true -or $state.kind -notmatch 'linux' -or $state.kind -notmatch 'functionapp' -or $state.sku -ne 'FlexConsumption') {
  throw 'The isolated runtime must be an enabled Linux Flex Function App.'
}
$vault = Invoke-AzureJson @('keyvault', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $vaultName)
if ($vault.tags.environment -cne 'validation' -or $vault.tags.product -cne 'falta-gente') {
  throw 'The vault is not classified as isolated validation.'
}
$reference = Invoke-AzureJson @('functionapp', 'config', 'appsettings', 'list', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName, '--query', "[?name=='DATABASE_URL'].value | [0]")
if ($reference -cne ('@Microsoft.KeyVault(SecretUri=https://' + $vaultName + '.vault.azure.net/secrets/database-url/)')) {
  throw 'The runtime must use the isolated database secret reference.'
}
$metadata = Invoke-AzureJson @('keyvault', 'secret', 'list', '--subscription', $SubscriptionId, '--vault-name', $vaultName, '--query', "[?name=='database-url'].tags | [0]")
if ($metadata.environment -cne 'validation' -or $metadata.'neon-branch' -cne 'br-floral-brook-b6s0r9fg' -or
    $metadata.'neon-endpoint' -cne 'ep-raspy-dew-b664weuy' -or $metadata.'neon-database' -cne 'neondb') {
  throw 'Remote database metadata does not match the verified isolated target.'
}
Write-Output 'ISOLATED_RUNTIME_VERIFIED'
