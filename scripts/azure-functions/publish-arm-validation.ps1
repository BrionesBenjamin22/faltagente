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
# The platform may inject a legacy connection string that takes precedence over
# the managed-identity settings. Delete it by name without reading its value.
$names = Invoke-AzureJson @('functionapp','config','appsettings','list','--subscription',$SubscriptionId,'-g','rg-desarrollo-cloud','-n',$AppName,'--query','[].name')
if (Test-LegacyHostStorageSetting $names) {
  $null = Invoke-AzureJson @('functionapp','config','appsettings','delete','--subscription',$SubscriptionId,'-g','rg-desarrollo-cloud','-n',$AppName,'--setting-names','AzureWebJobsStorage')
}
$storage = 'faltagenteval' + $suffix
$blob = 'validation-' + [guid]::NewGuid().ToString('N') + '.zip'
$null = Invoke-AzureJson @('storage','blob','upload','--subscription',$SubscriptionId,'--account-name',$storage,'--container-name','packages','--name',$blob,'--file',(Resolve-Path -LiteralPath $PackagePath).Path,'--auth-mode','login','--no-progress')
$expiry = (Get-Date).ToUniversalTime().AddMinutes(30).ToString('yyyy-MM-ddTHH:mmZ')
$sas = $null; $token = $null; $body = $null
try {
  $sas = Invoke-AzureJson @('storage','blob','generate-sas','--subscription',$SubscriptionId,'--account-name',$storage,'--container-name','packages','--name',$blob,'--permissions','r','--expiry',$expiry,'--https-only','--auth-mode','login','--as-user')
  $token = (Invoke-AzureJson @('account','get-access-token','--subscription',$SubscriptionId,'--resource','https://management.azure.com')).accessToken
  if ([string]::IsNullOrWhiteSpace($sas) -or [string]::IsNullOrWhiteSpace($token)) { throw 'Unable to authenticate deployment.' }
  $body = @{ properties = @{ packageUri = "https://$storage.blob.core.windows.net/packages/${blob}?$sas"; type = 'zip'; restart = $true } } | ConvertTo-Json -Compress
  $uri = "https://management.azure.com$($app.id)/extensions/onedeploy?api-version=2023-12-01"
  try { $response = Invoke-WebRequest -Method Put -Uri $uri -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json' -Body $body -UseBasicParsing }
  catch { throw 'ARM deployment request failed; response suppressed to protect credentials.' }
  if ($response.StatusCode -notin @(200, 201, 202)) { throw 'ARM deployment was not accepted.' }
  Write-Output ("ARM deployment accepted (HTTP {0}); verify deployment completion and health." -f $response.StatusCode)
}
finally { $sas = $null; $token = $null; $body = $null }
