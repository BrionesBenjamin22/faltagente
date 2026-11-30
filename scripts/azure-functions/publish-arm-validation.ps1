[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$AppName,
  [Parameter(Mandatory)][string]$IsolatedNeonBranchId,
  [string]$PackagePath,
  [switch]$AllowEnabledIsolated
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
if ([string]::IsNullOrWhiteSpace($PackagePath)) { $PackagePath = Join-Path $PSScriptRoot '../../artifacts/azure-functions/azure-functions.zip' }
Assert-ValidationTarget $SubscriptionId $AppName
Assert-ValidationRuntimeMetadata $SubscriptionId $AppName
if ($IsolatedNeonBranchId -notmatch '^br-[a-z0-9-]+$') { throw 'An isolated Neon branch is required.' }
Assert-LinuxFunctionPackage $PackagePath
$suffix = $AppName.Substring($AppName.Length - 8)
$app = ConvertTo-FunctionAppState (Invoke-AzureJson @('functionapp','show','--subscription',$SubscriptionId,'-g','rg-desarrollo-cloud','-n',$AppName))
Assert-PublishFlexApp $app $AllowEnabledIsolated.IsPresent
$vault = 'fg-val-kv-' + $suffix
$reference = Invoke-AzureJson @('functionapp','config','appsettings','list','--subscription',$SubscriptionId,'-g','rg-desarrollo-cloud','-n',$AppName,'--query',"[?name=='DATABASE_URL'].value | [0]")
if ($reference -cne ('@Microsoft.KeyVault(SecretUri=https://' + $vault + '.vault.azure.net/secrets/database-url/)')) { throw 'Database reference does not match the isolated vault.' }
$metadata = Invoke-AzureJson @('keyvault','secret','list','--subscription',$SubscriptionId,'--vault-name',$vault,'--query',"[?name=='database-url'].tags | [0]")
if ($metadata.environment -ne 'validation' -or $metadata.'neon-branch' -ne $IsolatedNeonBranchId) { throw 'Database secret metadata does not match the isolated branch.' }
foreach ($policy in @('scm','ftp')) {
  $auth = Invoke-AzureJson @('rest','--method','get','--url',"https://management.azure.com$($app.id)/basicPublishingCredentialsPolicies/${policy}?api-version=2023-12-01")
  if ($auth.properties.allow -ne $false) { throw 'Basic publishing authentication must be disabled.' }
}
Publish-ArmFunctionPackage $SubscriptionId $AppName $app.id $PackagePath
