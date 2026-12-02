$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
function Assert-Throws([scriptblock]$Action, [string]$Label) {
  try { & $Action | Out-Null } catch { return }
  throw "Expected rejection: $Label"
}
$subscription = '11111111-1111-1111-1111-111111111111'
Assert-ProductionTarget $subscription 'falta-gente-val-88b74fe6' 'fg-val-kv-88b74fe6'
Assert-Throws { Assert-ProductionTarget $subscription 'production' 'fg-val-kv-abcd1234' } 'invalid app name'
Assert-Throws { Assert-ProductionTarget 'invalid' 'falta-gente-val-88b74fe6' 'fg-val-kv-88b74fe6' } 'implicit subscription'
Assert-ActiveProductionApp ([PSCustomObject]@{ enabled = $true; kind = 'functionapp,linux'; sku = 'FlexConsumption' })
Assert-Throws { Assert-ActiveProductionApp ([PSCustomObject]@{ enabled = $false; kind = 'functionapp,linux'; sku = 'FlexConsumption' }) } 'production app must be active'
$metadata = [PSCustomObject]@{ environment = 'production'; 'neon-branch' = 'br-production'; 'neon-endpoint' = 'ep-production'; 'neon-database' = 'neondb' }
Assert-DatabaseTargetMetadata $metadata 'production' 'br-production' 'ep-production' 'neondb'
Assert-Throws { Assert-DatabaseTargetMetadata $metadata 'production' 'br-isolated' 'ep-production' 'neondb' } 'mismatched branch'
Assert-Throws { Assert-DatabaseTargetMetadata $metadata 'production' 'br-production' 'ep-isolated' 'neondb' } 'mismatched endpoint'
Assert-Throws { Assert-DatabaseTargetMetadata $metadata 'production' 'br-production' 'ep-production' 'other' } 'mismatched database'
Assert-Throws { Assert-DatabaseTargetMetadata $metadata 'validation' 'br-production' 'ep-production' 'neondb' } 'wrong environment'
Assert-Throws { Assert-DatabaseTargetMetadata ([PSCustomObject]@{ environment = 'production' }) 'production' 'br-production' 'ep-production' 'neondb' } 'missing metadata'
Assert-NonDestructiveTerraformPlan ([PSCustomObject]@{ resource_changes = @([PSCustomObject]@{ change = [PSCustomObject]@{ actions = @('update') } }) })
foreach ($actions in @(@('delete'), @('delete', 'create'), @('create', 'delete'))) {
  Assert-Throws { Assert-NonDestructiveTerraformPlan ([PSCustomObject]@{ resource_changes = @([PSCustomObject]@{ change = [PSCustomObject]@{ actions = $actions } }) }) } 'destructive Terraform plan'
}
$script:releaseCommit = 'a' * 40
$script:otherCommit = $script:releaseCommit
$script:pending = $null
function git {
  $global:LASTEXITCODE = 0
  if ($args -contains 'status') { return $script:pending }
  if ($args -contains 'refs/remotes/origin/main') { return $script:otherCommit }
  return $script:releaseCommit
}
try {
  Assert-MainRelease '.' $script:releaseCommit
  $script:otherCommit = 'b' * 40
  Assert-Throws { Assert-MainRelease '.' $script:releaseCommit } 'main reference differs'
  $script:otherCommit = $script:releaseCommit
  $script:pending = ' M apps/api/src/main.ts'
  Assert-Throws { Assert-MainRelease '.' $script:releaseCommit } 'dirty release'
  Assert-Throws { Assert-MainRelease '.' 'abc123' } 'abbreviated commit'
} finally { Remove-Item Function:git }
function az { $global:LASTEXITCODE = 0; '{"environment":"production"}' }
try { Assert-Throws { Assert-ValidationRuntimeMetadata $subscription 'falta-gente-val-88b74fe6' } 'validation publication into promoted production app' }
finally { Remove-Item Function:az }

$originalInsightsInvoker = (Get-Item Function:Invoke-AzureJson).ScriptBlock
$script:insightsCalls = @()
function Invoke-AzureJson {
  param([string[]]$Arguments)
  $script:insightsCalls += ,$Arguments
  if ($Arguments[0] -eq 'resource') { return '11111111-1111-1111-1111-111111111111' }
  return [PSCustomObject]@{ tables = @() }
}
try {
  $null = Invoke-ApplicationInsightsQuery 'insights-name' 'resource-group' $subscription "traces | where timestamp > ago(5m) and message == 'ok'"
  if ($script:insightsCalls.Count -ne 2 -or $script:insightsCalls[0] -notcontains '--resource-group' -or $script:insightsCalls[0] -notcontains 'resource-group' -or $script:insightsCalls[0] -notcontains '--subscription' -or $script:insightsCalls[0] -notcontains $subscription -or $script:insightsCalls[1] -notcontains 'https://api.applicationinsights.io') { throw 'Application Insights query target was not scoped correctly.' }
  if ($script:insightsCalls[1] -notcontains 'get' -or $script:insightsCalls[1] -notcontains 'https://api.applicationinsights.io/v1/apps/11111111-1111-1111-1111-111111111111/query?query=traces%20%7C%20where%20timestamp%20%3E%20ago%285m%29%20and%20message%20%3D%3D%20%27ok%27') { throw 'Application Insights query must use the encoded GET URL.' }
} finally { Set-Item Function:Invoke-AzureJson $originalInsightsInvoker }

$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('falta-gente-production-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sandbox | Out-Null
try {
  $evidencePath = Join-Path $sandbox 'neon.json'
  $now = [DateTimeOffset]::Parse('2026-11-30T12:00:00Z')
  $validCheckedAt = $now.AddHours(-1).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
  $evidence = @{ source = 'NeonAPI'; projectId = 'project-example'; branchId = 'br-production'; endpointId = 'ep-production'; databaseName = 'neondb'; hostname = 'ep-production-pooler.us-east-2.aws.neon.tech'; checkedAt = $validCheckedAt }
  function Save-Evidence { [IO.File]::WriteAllText($evidencePath, ($evidence | ConvertTo-Json)) }
  Save-Evidence
  $null = Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now
  $evidence.checkedAt = $now.AddHours(-24).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  $null = Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now
  $evidence.checkedAt = $now.AddHours(-24).AddSeconds(-1).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'provider evidence older than 24 hours'
  $evidence.checkedAt = $now.AddMinutes(2).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  $null = Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now
  $evidence.checkedAt = $now.AddMinutes(2).AddSeconds(1).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'provider evidence more than two minutes in future'
  $evidence.checkedAt = $now.AddHours(-1).ToString('yyyy-MM-ddTHH:mm:sszzz', [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'provider evidence timestamp must end in Z'
  $evidence.checkedAt = $validCheckedAt; Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-floral-brook-b6s0r9fg' 'ep-production' 'neondb' 'project-example' $now } 'known validation branch cannot become production'
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-raspy-dew-b664weuy' 'neondb' 'project-example' $now } 'known validation endpoint cannot become production'
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-other' $now } 'provider evidence project mismatch'
  $evidence.endpointId = 'ep-isolated'; Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'provider evidence endpoint mismatch'
  $evidence.endpointId = 'ep-production'; $evidence.checkedAt = $now.AddHours(-25).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'stale provider evidence'
  $evidence.checkedAt = $now.AddMinutes(3).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'future provider evidence'
  $evidence.checkedAt = $now.AddHours(-1).ToString("yyyy-MM-ddTHH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture); $evidence.source = 'KeyVaultTags'; Save-Evidence
  Assert-Throws { Read-NeonTargetEvidence $evidencePath 'br-production' 'ep-production' 'neondb' 'project-example' $now } 'self-written tags are not provider evidence'

  $originalMetadataReader = (Get-Item Function:Invoke-AzureJson).ScriptBlock
  $script:metadataVersions = @(
    [PSCustomObject]@{ id='https://vault/secrets/database-url/v1'; tags=[PSCustomObject]@{ environment='production'; 'neon-branch'='br-production'; 'neon-endpoint'='ep-production'; 'neon-database'='neondb' }; attributes=@{ enabled=$true; created=1796032800L } },
    [PSCustomObject]@{ id='https://vault/secrets/database-url/v2'; tags=[PSCustomObject]@{ environment='production'; 'neon-branch'='br-production'; 'neon-endpoint'='ep-production'; 'neon-database'='neondb' }; attributes=@{ enabled=$true; created='2026-11-30T20:00:00Z' } }
  )
  $script:metadataReadCommand = $null
  function Invoke-AzureJson { param([string[]]$Arguments); $script:metadataReadCommand = $Arguments; if ($Arguments -contains 'show') { throw 'secret value read is forbidden in this test' }; if ($Arguments -notcontains 'list-versions') { throw 'metadata reader must list version metadata' }; return $script:metadataVersions }
  try {
    $latest = Read-KeyVaultSecretMetadata $subscription 'vault' 'database-url'
    if ($latest.id -notlike '*/v2' -or $latest.PSObject.Properties['value'] -or $script:metadataReadCommand -contains 'show') { throw 'Database metadata reader returned a value or did not select the latest metadata version.' }
    Assert-DatabaseTargetMetadata $latest.tags 'production' 'br-production' 'ep-production' 'neondb'
    $script:metadataVersions[1].attributes.enabled = $false
    Assert-Throws { Read-KeyVaultSecretMetadata $subscription 'vault' 'database-url' } 'latest Key Vault version metadata is disabled' 'disabled newest secret version'
  } finally { Set-Item Function:Invoke-AzureJson $originalMetadataReader }

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  Add-Type -AssemblyName System.IO.Compression
  $package = Join-Path $sandbox 'package.zip'
  $zip = [IO.Compression.ZipFile]::Open($package, [IO.Compression.ZipArchiveMode]::Create)
  foreach ($entry in @('host.json', 'package.json', 'apps/api/dist/functions/index.js', 'node_modules/libquery_engine-debian-openssl-3.0.x.so.node')) { $null = $zip.CreateEntry($entry) }
  $zip.Dispose()
  Assert-Throws { Assert-ProductionPackage $package $script:releaseCommit } 'ZIP without release provenance'
  $manifest = @{ commit = $script:releaseCommit; sha256 = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant() }
  [IO.File]::WriteAllText($package + '.release.json', ($manifest | ConvertTo-Json))
  Assert-ProductionPackage $package $script:releaseCommit
  Assert-Throws { Assert-ProductionPackage $package ('b' * 40) } 'release provenance commit mismatch'
  $manifest.sha256 = '0' * 64
  [IO.File]::WriteAllText($package + '.release.json', ($manifest | ConvertTo-Json))
  Assert-Throws { Assert-ProductionPackage $package $script:releaseCommit } 'modified package'

  $originalAzureInvoker = (Get-Item Function:Invoke-AzureJson).ScriptBlock
  $script:legacyDeleted = $false
  $script:deploymentUri = $null
  $script:failHttp = $false
  $script:kuduReadCount = 0
  $script:responseStatus = 202
  $script:keepPriorActive = $false
  $script:invalidActiveMetadata = $false
  $script:requestedPackageUri = $null
  $kuduStateBlob = 'kudu-state-' + ('a' * 64) + '.json'
  function Start-Sleep { param([int]$Seconds) }
  function az {
    $Arguments = $args
    if ($Arguments -notcontains 'download' -or $Arguments -notcontains $kuduStateBlob -or $Arguments -notcontains '--no-progress') { $global:LASTEXITCODE = 1; return }
    $file = $Arguments[[Array]::IndexOf($Arguments, '--file') + 1]
    $script:kuduReadCount++
    $id = if ($script:kuduReadCount -eq 1 -or $script:keepPriorActive) { 'old-deployment' } else { 'new-deployment' }
    $source = if ($id -eq 'old-deployment') { 'https://faltagenteval88b74fe6.blob.core.windows.net/packages/release-' + ('a' * 32) + '.zip?offline-sensitive-sas' } else { $script:requestedPackageUri }
    if ($script:invalidActiveMetadata) { $id = 'new-deployment' }
    $status = if ($script:invalidActiveMetadata) { 3 } else { 4 }
    $complete = -not $script:invalidActiveMetadata
    $record = @{ Id=$id; Status=$status; Complete=$complete; StartTime=[DateTimeOffset]::UtcNow.ToString('o'); SourcePackageUri=$source; UploadedPackageName="$id.zip" }
    $state = @{ ActiveDeploymentId=$id; LatestDeploymentId=$id; Deployments=@{ $id=$record } }
    [IO.File]::WriteAllText($file, ($state | ConvertTo-Json -Depth 8 -Compress))
    $global:LASTEXITCODE = 0
  }
  function Invoke-AzureJson {
    param([string[]]$Arguments)
    if ($Arguments -contains '[].name') { return @('AzureWebJobsStorage', 'AzureWebJobsStorage__credential') }
    if ($Arguments -contains 'delete') { $script:legacyDeleted = $true; return }
    if ($Arguments -contains 'upload') {
      if ($Arguments -notcontains '--auth-mode' -or $Arguments -notcontains 'login') { throw 'Package upload must use Entra authentication.' }
    }
    if ($Arguments -contains 'generate-sas') {
      $permissionIndex = [Array]::IndexOf($Arguments, '--permissions')
      if ($permissionIndex -lt 0 -or $Arguments[$permissionIndex + 1] -cne 'r' -or $Arguments -notcontains '--https-only' -or $Arguments -notcontains '--as-user' -or $Arguments -notcontains 'login') { throw 'Package SAS must be read-only, HTTPS-only and user delegated.' }
      return 'offline-sensitive-sas'
    }
    if ($Arguments -contains 'get-access-token') { return [PSCustomObject]@{ accessToken = 'offline-sensitive-token' } }
    return $null
  }
  function Invoke-WebRequest {
    param($Method, $Uri, $Headers, $ContentType, $Body, [switch]$UseBasicParsing)
    if ($script:failHttp) { throw 'offline-sensitive-provider-body' }
    if ($Method -eq 'Get') { return [PSCustomObject]@{ Content = '{"status":"Succeeded"}' } }
    $script:deploymentUri = $Uri
    if ($Headers.Authorization -cne 'Bearer offline-sensitive-token') { throw 'Missing in-memory ARM authorization.' }
    $payload = $Body | ConvertFrom-Json
    if ($payload.properties.type -cne 'zip' -or $payload.properties.packageUri -notlike 'https://faltagenteval88b74fe6.blob.core.windows.net/packages/release-*.zip?offline-sensitive-sas') { throw 'Unexpected private package destination.' }
    $script:requestedPackageUri = $payload.properties.packageUri
    if ($script:responseStatus -eq 202) { return [PSCustomObject]@{ StatusCode = 202; Headers = @{ 'Azure-AsyncOperation' = 'https://management.azure.com/status/offline' } } }
    return [PSCustomObject]@{ StatusCode = $script:responseStatus; Headers = @{} }
  }
  try {
    $appId = '/subscriptions/' + $subscription + '/resourceGroups/rg-desarrollo-cloud/providers/Microsoft.Web/sites/falta-gente-val-88b74fe6'
    $output = Publish-ArmFunctionPackage $subscription 'falta-gente-val-88b74fe6' $appId $package 'faltagenteval88b74fe6' 'rg-desarrollo-cloud' 'packages' $kuduStateBlob
    if (-not $script:legacyDeleted -or $script:deploymentUri -cne "https://management.azure.com${appId}/extensions/onedeploy?api-version=2023-12-01" -or $output -like '*sensitive*') { throw 'ARM publication did not preserve managed identity or redaction.' }
    foreach ($code in @(200, 201)) {
      $script:responseStatus = $code; $script:kuduReadCount = 0; $script:keepPriorActive = $false
      $accepted = Publish-ArmFunctionPackage $subscription 'falta-gente-val-88b74fe6' $appId $package 'faltagenteval88b74fe6' 'rg-desarrollo-cloud' 'packages' $kuduStateBlob
      if ($accepted.status -cne 'Succeeded' -or $accepted.operationId -cne 'new-deployment') { throw "HTTP $code was accepted without confirming new active deployment metadata." }
    }
    $script:responseStatus = 200; $script:kuduReadCount = 0; $script:keepPriorActive = $true
    $rejectedActive = $false
    try { Publish-ArmFunctionPackage $subscription 'falta-gente-val-88b74fe6' $appId $package 'faltagenteval88b74fe6' 'rg-desarrollo-cloud' 'packages' $kuduStateBlob | Out-Null } catch { $rejectedActive = $true }
    if (-not $rejectedActive) { throw 'An HTTP success that left the prior Kudu deployment active was accepted.' }
    $script:keepPriorActive = $false; $script:invalidActiveMetadata = $true; $script:kuduReadCount = 0
    $rejectedIncomplete = $false
    try { Publish-ArmFunctionPackage $subscription 'falta-gente-val-88b74fe6' $appId $package 'faltagenteval88b74fe6' 'rg-desarrollo-cloud' 'packages' $kuduStateBlob | Out-Null } catch { $rejectedIncomplete = $true }
    if (-not $rejectedIncomplete) { throw 'An incomplete/failed Kudu deployment was accepted.' }
    $script:invalidActiveMetadata = $false; $script:responseStatus = 202; $script:kuduReadCount = 0
    $script:failHttp = $true
    $rejected = $false
    try { Publish-ArmFunctionPackage $subscription 'falta-gente-val-88b74fe6' $appId $package 'faltagenteval88b74fe6' 'rg-desarrollo-cloud' 'packages' $kuduStateBlob | Out-Null }
    catch { $rejected = $true; if ($_.Exception.Message -like '*sensitive*') { throw 'ARM error leaked credentials or response content.' } }
    if (-not $rejected) { throw 'Expected ARM publication failure.' }
  } finally {
    Remove-Item Function:Start-Sleep
    Remove-Item Function:az
    Set-Item Function:Invoke-AzureJson $originalAzureInvoker
    Remove-Item Function:Invoke-WebRequest
  }
  Write-Output 'Production guards passed: approved resources, main commit, clean tree, package provenance, provider evidence, target metadata, isolation and nondestructive plan.'
} finally {
  $resolved = [IO.Path]::GetFullPath($sandbox)
  if (-not $resolved.StartsWith([IO.Path]::GetTempPath(), [StringComparison]::OrdinalIgnoreCase) -or -not ([IO.Path]::GetFileName($resolved)).StartsWith('falta-gente-production-test-')) { throw 'Unexpected cleanup path.' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
