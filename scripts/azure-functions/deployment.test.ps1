$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
function Assert-Throws([scriptblock]$Action, [string]$Label) {
  try { & $Action | Out-Null } catch { return }
  throw "Expected rejection: $Label"
}
function Get-BaselineIdentityScriptBlock {
  $workflowPath = Join-Path $PSScriptRoot '../../.github/workflows/production-baseline.yml'
  $workflow = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $workflowPath).Path)
  $stepMarker = '      - name: Read active Azure deployment and download its original package'
  $stepStart = $workflow.IndexOf($stepMarker, [StringComparison]::Ordinal)
  $startMarker = "          `$ErrorActionPreference = 'Stop'"
  $endMarker = '          $kuduPath = '
  $scriptStart = $workflow.IndexOf($startMarker, $stepStart, [StringComparison]::Ordinal)
  $scriptEnd = $workflow.IndexOf($endMarker, $scriptStart, [StringComparison]::Ordinal)
  if ($stepStart -lt 0 -or $scriptStart -lt 0 -or $scriptEnd -le $scriptStart) { throw 'Could not extract the production baseline identity check from its workflow.' }
  $scriptText = $workflow.Substring($scriptStart, $scriptEnd - $scriptStart)
  $scriptText = [regex]::Replace($scriptText, '(?m)^ {10}', '').TrimEnd("`r", "`n")
  return [scriptblock]::Create($scriptText)
}
$subscription = '11111111-1111-1111-1111-111111111111'
Assert-ValidationTarget $subscription 'falta-gente-val-abcd1234'
Assert-Throws { Assert-ValidationTarget $subscription 'falta-gente-production' } 'production app'
Assert-Throws { Assert-ValidationTarget 'not-a-uuid' 'falta-gente-val-abcd1234' } 'implicit subscription'
$nestedApp = [PSCustomObject]@{ id = '/offline/app'; kind = 'functionapp,linux'; properties = [PSCustomObject]@{
  enabled = $false; sku = 'FlexConsumption'; defaultHostName = 'falta-gente-val-abcd1234.azurewebsites.net'
} }
$normalizedApp = ConvertTo-FunctionAppState $nestedApp
Assert-DisabledFlexApp $normalizedApp
if ($normalizedApp.defaultHostName -ne 'falta-gente-val-abcd1234.azurewebsites.net' -or $normalizedApp.id -ne '/offline/app') { throw 'Nested ARM app normalization failed.' }
$flattenedApp = ConvertTo-FunctionAppState ([PSCustomObject]@{ id = '/offline/app'; enabled = $false; sku = 'FlexConsumption'; kind = 'functionapp,linux' })
Assert-DisabledFlexApp $flattenedApp
Assert-Throws { Assert-DisabledFlexApp (ConvertTo-FunctionAppState ([PSCustomObject]@{ id = '/offline/app' })) } 'missing app state'
Assert-DisabledFlexApp ([PSCustomObject]@{ enabled = $false; kind = 'functionapp,linux'; sku = 'FlexConsumption' })
Assert-Throws { Assert-DisabledFlexApp ([PSCustomObject]@{ enabled = $true; kind = 'functionapp,linux'; sku = 'FlexConsumption' }) } 'running app'
Assert-Throws { Assert-DisabledFlexApp ([PSCustomObject]@{ enabled = $false; kind = 'functionapp,linux'; sku = 'Dynamic' }) } 'incorrect plan'
Assert-PublishFlexApp ([PSCustomObject]@{ enabled = $false; kind = 'functionapp,linux'; sku = 'FlexConsumption' })
Assert-Throws { Assert-PublishFlexApp ([PSCustomObject]@{ enabled = $true; kind = 'functionapp,linux'; sku = 'FlexConsumption' }) } 'enabled app without explicit opt-in'
Assert-PublishFlexApp ([PSCustomObject]@{ enabled = $true; kind = 'functionapp,linux'; sku = 'FlexConsumption' }) $true
Assert-Throws { Assert-PublishFlexApp ([PSCustomObject]@{ enabled = $true; kind = 'functionapp,linux'; sku = 'Dynamic' }) $true } 'enabled app with wrong plan'
if (-not (Test-LegacyHostStorageSetting @('AzureWebJobsStorage', 'AzureWebJobsStorage__clientId'))) { throw 'Legacy host storage setting was not detected.' }
if (Test-LegacyHostStorageSetting @('AzureWebJobsStorage__accountName', 'AzureWebJobsStorage__clientId')) { throw 'Identity-only host settings were misidentified.' }
$sharedStatuses = @(1..100 | ForEach-Object { 200 }) + @(1..10 | ForEach-Object { 429 })
Assert-IdentityProbeResults $sharedStatuses 10 429
Assert-Throws { Assert-IdentityProbeResults (@(1..110 | ForEach-Object { 200 })) 10 200 } 'spoofed independent identity buckets'
Assert-Throws { Assert-IdentityProbeResults $sharedStatuses 51 429 } 'inconclusive throttle window'
Assert-Throws { Assert-IdentityProbeResults $sharedStatuses 10 200 } 'unspoofed identity bucket differs'
Assert-ApplicationThrottleResponse ([PSCustomObject]@{ code = 'REQUEST_ERROR'; requestId = 'offline-test-request' })
Assert-Throws { Assert-ApplicationThrottleResponse ([PSCustomObject]@{ code = 'REQUEST_ERROR'; requestId = 'request-id-unavailable' }) } 'untraced platform throttle'
Assert-Throws { Assert-ApplicationThrottleResponse ([PSCustomObject]@{ code = 'PLATFORM_THROTTLED'; requestId = 'offline-test-request' }) } 'platform throttle code'

$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('falta-gente-deployment-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sandbox | Out-Null
try {
  $evidencePath = Join-Path $sandbox 'quota.json'
  $now = [DateTimeOffset]::Parse('2026-11-29T23:00:00Z')
  $evidence = @{
    subscriptionId = $subscription; region = 'brazilsouth'; availableMemoryMb = 8192
    checkedAt = '2026-11-29T22:00:00Z'; source = 'AzurePortal'; reference = 'offline-test-only'
  }
  function Save-Evidence { [IO.File]::WriteAllText($evidencePath, ($evidence | ConvertTo-Json)) }
  Save-Evidence
  $verified = Read-FlexQuotaEvidence $evidencePath $subscription $now
  if ($verified.AvailableMemoryMb -ne 8192) { throw 'Valid quota evidence was not accepted.' }
  $evidence.subscriptionId = '22222222-2222-2222-2222-222222222222'
  Save-Evidence
  Assert-Throws { Read-FlexQuotaEvidence $evidencePath $subscription $now } 'wrong quota subscription'
  $evidence.subscriptionId = $subscription
  $evidence.checkedAt = '2026-11-28T22:59:59Z'
  Save-Evidence
  Assert-Throws { Read-FlexQuotaEvidence $evidencePath $subscription $now } 'stale quota evidence'
  $evidence.checkedAt = '2026-11-29T23:03:00Z'
  Save-Evidence
  Assert-Throws { Read-FlexQuotaEvidence $evidencePath $subscription $now } 'future quota evidence'
  $evidence.checkedAt = '2026-11-29T22:00:00Z'
  $evidence.availableMemoryMb = 8191
  Save-Evidence
  Assert-Throws { Read-FlexQuotaEvidence $evidencePath $subscription $now } 'insufficient quota'
  $evidence.availableMemoryMb = 8192
  $evidence.region = 'eastus'
  Save-Evidence
  Assert-Throws { Read-FlexQuotaEvidence $evidencePath $subscription $now } 'wrong quota region'
  $evidence.region = 'brazilsouth'
  $evidence.source = 'DefaultQuotaAssumption'
  Save-Evidence
  Assert-Throws { Read-FlexQuotaEvidence $evidencePath $subscription $now } 'unverified source'

  $secret = Join-Path $sandbox 'database-url'
  [IO.File]::WriteAllText($secret, 'postgresql://fake:fake@ep-validation-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require')
  Assert-SecretFile $secret 'database-url'
  [IO.File]::WriteAllText($secret, 'postgresql://fake:fake@ep-validation.us-east-2.aws.neon.tech/neondb?sslmode=require')
  Assert-Throws { Assert-SecretFile $secret 'database-url' } 'direct runtime URL'
  [IO.File]::WriteAllText($secret, 'postgresql://fake:fake@ep-validation-pooler.us-east-2.aws.neon.tech/neondb')
  Assert-Throws { Assert-SecretFile $secret 'database-url' } 'runtime without TLS'
  [IO.File]::WriteAllText($secret, 'postgresql://fake:fake@ep-validation-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&sslmode=disable')
  Assert-Throws { Assert-SecretFile $secret 'database-url' } 'duplicate TLS modes'
  [IO.File]::WriteAllText($secret, "secret`n")
  Assert-Throws { Assert-SecretFile $secret 'brevo-api-key' } 'newline in secret'
  [IO.File]::WriteAllText($secret, 'short')
  Assert-Throws { Assert-SecretFile $secret 'jwt-secret' } 'weak session secret'

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  Add-Type -AssemblyName System.IO.Compression
  $package = Join-Path $sandbox 'package.zip'
  $zip = [IO.Compression.ZipFile]::Open($package, [IO.Compression.ZipArchiveMode]::Create)
  foreach ($entry in @('host.json', 'package.json', 'apps/api/dist/functions/index.js', 'node_modules/libquery_engine-debian-openssl-3.0.x.so.node')) {
    $null = $zip.CreateEntry($entry)
  }
  $zip.Dispose()
  Assert-LinuxFunctionPackage $package
  function Add-PackageTestEntry([string]$Name, [string]$Content) {
    $archive = [IO.Compression.ZipFile]::Open($package, [IO.Compression.ZipArchiveMode]::Update)
    try {
      $old = $archive.GetEntry($Name); if ($old) { $old.Delete() }
      $entry = $archive.CreateEntry($Name)
      $writer = [IO.StreamWriter]::new($entry.Open())
      try { $writer.Write($Content) } finally { $writer.Dispose() }
    } finally { $archive.Dispose() }
  }
  $sample = 'postgresql://login:password@'
  Add-PackageTestEntry 'node_modules/prisma/build/index.js' $sample
  & (Join-Path $PSScriptRoot 'package-check.ps1') -PackagePath $package | Out-Null
  Add-PackageTestEntry 'node_modules/prisma/build/index.js' ($sample + ' postgresql://fake:secret@')
  Assert-Throws { & (Join-Path $PSScriptRoot 'package-check.ps1') -PackagePath $package } 'additional credential after Prisma example'
  Add-PackageTestEntry 'node_modules/prisma/build/index.js' $sample
  Add-PackageTestEntry 'apps/api/dist/other.js' $sample
  Assert-Throws { & (Join-Path $PSScriptRoot 'package-check.ps1') -PackagePath $package } 'example outside allowed Prisma file'
  Add-PackageTestEntry 'apps/api/dist/other.js' 'safe'
  $zip = [IO.Compression.ZipFile]::Open($package, [IO.Compression.ZipArchiveMode]::Update)
  $null = $zip.CreateEntry('.env.production')
  $zip.Dispose()
  Assert-Throws { Assert-LinuxFunctionPackage $package } 'secret in deployment package'

  function az { $global:LASTEXITCODE = 1; Write-Error 'sensitive-provider-payload'; 'sensitive-provider-payload' }
  $rejected = $false
  try { Invoke-AzureJson -Arguments @('test') | Out-Null }
  catch { $rejected = $true; if ($_.Exception.Message -like '*sensitive-provider-payload*') { throw 'Azure error leaked secret output.' } }
  if (-not $rejected) { throw 'Expected Azure error rejection.' }
  function az { $global:LASTEXITCODE = 0; 'not-json-sensitive-provider-payload' }
  $rejected = $false
  try { Invoke-AzureJson -Arguments @('test') | Out-Null }
  catch { $rejected = $true; if ($_.Exception.Message -like '*sensitive-provider-payload*') { throw 'JSON error leaked secret output.' } }
  if (-not $rejected) { throw 'Expected JSON error rejection.' }
  $expectedProductionApp = 'falta-gente-val-88b74fe6'
  $expectedProductionHost = 'falta-gente-val-88b74fe6.azurewebsites.net'
  $env:AZURE_SUBSCRIPTION_ID = $subscription
  $env:AZURE_RESOURCE_GROUP = 'offline-test-resource-group'
  $env:AZURE_FUNCTION_APP_NAME = $expectedProductionApp
  $baselineIdentityCheck = Get-BaselineIdentityScriptBlock
  function az { $global:LASTEXITCODE = 0; '{"name":"falta-gente-val-88b74fe6","properties":{"defaultHostName":"falta-gente-val-88b74fe6.azurewebsites.net"}}' }
  & $baselineIdentityCheck
  function az { $global:LASTEXITCODE = 0; '{"name":"falta-gente-val-88b74fe6","defaultHostName":"falta-gente-val-88b74fe6.azurewebsites.net"}' }
  & $baselineIdentityCheck
  function az { $global:LASTEXITCODE = 0; '{"name":"falta-gente-production","properties":{"defaultHostName":"falta-gente-val-88b74fe6.azurewebsites.net"}}' }
  Assert-Throws { & $baselineIdentityCheck } 'production baseline rejects mismatched app name'
  function az { $global:LASTEXITCODE = 0; '{"name":"falta-gente-val-88b74fe6","properties":{"defaultHostName":"unexpected.azurewebsites.net"}}' }
  Assert-Throws { & $baselineIdentityCheck } 'production baseline rejects mismatched hostname'
  function az { $global:LASTEXITCODE = 0; '{"name":"falta-gente-val-88b74fe6","defaultHostName":"falta-gente-val-88b74fe6.azurewebsites.net","properties":{"defaultHostName":"unexpected.azurewebsites.net"}}' }
  Assert-Throws { & $baselineIdentityCheck } 'production baseline rejects conflicting hostnames'
  function az { $global:LASTEXITCODE = 1; Write-Error 'sensitive-provider-payload'; 'sensitive-provider-payload' }
  $rejected = $false
  try { & $baselineIdentityCheck } catch { $rejected = $true; if ($_.Exception.Message -like '*sensitive-provider-payload*') { throw 'Baseline Azure error leaked provider output.' } }
  if (-not $rejected) { throw 'Expected baseline Azure query failure.' }
  function az { $global:LASTEXITCODE = 0; '{"enabled":false,"sku":"FlexConsumption","kind":"functionapp,linux","defaultHostName":"falta-gente-val-abcd1234.azurewebsites.net"}' }
  Assert-Throws { & (Join-Path $PSScriptRoot 'live-validation.ps1') -SubscriptionId $subscription -AppName 'falta-gente-production' -VaultName 'fg-val-kv-abcd1234' -IsolatedNeonBranchId 'br-offline' } 'live probe production target'
  Assert-Throws { & (Join-Path $PSScriptRoot 'live-validation.ps1') -SubscriptionId $subscription -AppName 'falta-gente-val-abcd1234' -VaultName 'fg-val-kv-abcd1234' -IsolatedNeonBranchId 'br-offline' } 'live probe disabled app'
  Assert-Throws { & (Join-Path $PSScriptRoot 'live-validation.ps1') -SubscriptionId $subscription -AppName 'falta-gente-val-abcd1234' -VaultName 'fg-val-kv-ffffffff' -IsolatedNeonBranchId 'br-offline' } 'live probe mismatched vault'
  Remove-Item Function:az
  Write-Output 'Deployment guards passed: target, disabled Flex, pooled TLS, secret input, ZIP contents, quota evidence and error redaction.'
}
finally {
  $resolved = [IO.Path]::GetFullPath($sandbox)
  if (-not $resolved.StartsWith([IO.Path]::GetTempPath(), [StringComparison]::OrdinalIgnoreCase) -or
    -not ([IO.Path]::GetFileName($resolved)).StartsWith('falta-gente-deployment-')) { throw 'Unexpected cleanup path.' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
