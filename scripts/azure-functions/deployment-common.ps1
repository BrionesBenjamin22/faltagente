Set-StrictMode -Version Latest

function Invoke-AzureJson {
  param([Parameter(Mandatory)][string[]]$Arguments)
  # Capture stderr too: provider errors can include configuration values.
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $result = & az @Arguments --only-show-errors --output json 2>&1
    $exitCode = $LASTEXITCODE
  }
  catch { throw 'Azure operation failed; diagnostic output was suppressed to protect secrets.' }
  finally { $ErrorActionPreference = $previousPreference }
  if ($exitCode -ne 0) { throw 'Azure operation failed. Inspect its status in Azure; CLI output was suppressed to protect secrets.' }
  if ($result) {
    try { return ($result -join "`n" | ConvertFrom-Json) }
    catch { throw 'Azure returned an unreadable response; diagnostic output was suppressed to protect secrets.' }
  }
}

function Invoke-ApplicationInsightsQuery {
  param([string]$Name, [string]$ResourceGroup, [string]$SubscriptionId, [string]$Query)
  $appId = Invoke-AzureJson @('resource','show','--resource-type','Microsoft.Insights/components','--name',$Name,'--resource-group',$ResourceGroup,'--subscription',$SubscriptionId,'--query','properties.AppId')
  if ($appId -notmatch '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') { throw 'Application Insights application ID is invalid.' }
  $encoded = [Uri]::EscapeDataString($Query).Replace('(', '%28').Replace(')', '%29').Replace("'", '%27')
  return Invoke-AzureJson @('rest','--method','get','--url',"https://api.applicationinsights.io/v1/apps/$appId/query?query=$encoded",'--resource','https://api.applicationinsights.io')
}

function Assert-ValidationTarget {
  param([string]$SubscriptionId, [string]$AppName)
  if ($SubscriptionId -notmatch '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') { throw 'An explicit subscription UUID is required.' }
  if ($AppName -notmatch '^falta-gente-val-[a-z0-9]{8}$') { throw 'Only the isolated falta-gente validation Function App is supported.' }
}

function ConvertTo-FunctionAppState {
  param([Parameter(Mandatory)]$App)
  $nested = $null
  if ($App.PSObject.Properties['properties']) { $nested = $App.properties }
  $result = [ordered]@{}
  foreach ($name in @('id', 'kind', 'enabled', 'sku', 'defaultHostName')) {
    $value = $null
    if ($name -in @('id', 'kind') -and $App.PSObject.Properties[$name]) { $value = $App.$name }
    elseif ($null -ne $nested -and $nested.PSObject.Properties[$name]) { $value = $nested.$name }
    elseif ($App.PSObject.Properties[$name]) { $value = $App.$name }
    $result[$name] = $value
  }
  return [PSCustomObject]$result
}

function Assert-DisabledFlexApp {
  param($App)
  if ($App.enabled -ne $false) { throw 'Disable the Function App before loading secrets or publishing.' }
  if ($App.kind -notmatch 'functionapp' -or $App.kind -notmatch 'linux' -or $App.sku -ne 'FlexConsumption') {
    throw 'The target must be a Linux Flex Consumption Function App.'
  }
}

function Assert-PublishFlexApp {
  param($App, [bool]$AllowEnabledIsolated = $false)
  if ($App.kind -notmatch 'functionapp' -or $App.kind -notmatch 'linux' -or $App.sku -ne 'FlexConsumption' -or
      ($App.enabled -ne $false -and -not ($AllowEnabledIsolated -and $App.enabled -eq $true))) {
    throw 'Invalid Function App state for isolated publication.'
  }
}

function Test-LegacyHostStorageSetting {
  param([string[]]$Names)
  return @($Names) -contains 'AzureWebJobsStorage'
}

function Assert-LinuxFunctionPackage {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'The Linux ZIP package does not exist.' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Path).Path)
  try {
    $names = @($zip.Entries | ForEach-Object { $_.FullName })
    foreach ($required in @('host.json', 'package.json', 'apps/api/dist/functions/index.js')) {
      if ($names -notcontains $required) { throw "Package is missing $required at its expected root." }
    }
    foreach ($name in $names) {
      if ($name -match '(^|/)(\.env[^/]*|local\.settings\.json)$' -or $name -match '(^/|(^|/)\.\.(/|$)|\\)') {
        throw 'Package contains a secret settings file or unsafe entry path.'
      }
    }
    if (-not ($names | Where-Object { $_ -match 'libquery_engine-debian-openssl-3\.0\.x\.so\.node$' })) {
      throw 'Package does not contain the Linux Prisma engine.'
    }
  }
  finally { $zip.Dispose() }
}

function Assert-SecretFile {
  param([string]$Path, [string]$Name)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing file for secret $Name." }
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Secret files cannot be links.' }
  $value = [IO.File]::ReadAllText($item.FullName)
  if ([string]::IsNullOrWhiteSpace($value) -or $value.Contains("`n") -or $value.Contains("`r")) { throw "Secret $Name must contain one nonempty value, without a trailing newline." }
  if ($Name -in @('jwt-secret', 'csrf-secret') -and $value.Length -lt 32) { throw 'Session and CSRF secrets must contain at least 32 characters.' }
  if ($Name -eq 'database-url') {
    $uri = $null
    if (-not [Uri]::TryCreate($value, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -notin @('postgresql', 'postgres') -or
      $uri.Host -notmatch '^ep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech$' -or
      [string]::IsNullOrWhiteSpace($uri.UserInfo) -or $uri.AbsolutePath -eq '/' -or
      $uri.Query -notmatch '(^|[?&])sslmode=(require|verify-full)(&|$)') {
      throw 'Runtime database URL must be a TLS Neon pooled connection.'
    }
    $sslModes = @($uri.Query.TrimStart('?').Split('&') | Where-Object { [Uri]::UnescapeDataString($_.Split('=')[0]) -eq 'sslmode' })
    if ($sslModes.Count -ne 1) { throw 'Runtime database URL must have exactly one TLS mode.' }
  }
}

function Read-FlexQuotaEvidence {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$SubscriptionId,
    [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow
  )
  try { $evidence = ConvertFrom-JsonPreservingDateStrings ([IO.File]::ReadAllText((Resolve-Path -LiteralPath $Path).Path)) }
  catch { throw 'Quota evidence must be an existing JSON file.' }
  foreach ($field in @('subscriptionId', 'region', 'availableMemoryMb', 'checkedAt', 'source', 'reference')) {
    if ($null -eq $evidence.PSObject.Properties[$field]) { throw "Quota evidence is missing $field." }
  }
  if ($evidence.subscriptionId -ne $SubscriptionId -or $evidence.region -cne 'brazilsouth') {
    throw 'Quota evidence must match the selected subscription and Brazil South.'
  }
  if ($evidence.source -cnotin @('AzurePortal', 'AzureSupport') -or
    $evidence.reference -isnot [string] -or [string]::IsNullOrWhiteSpace($evidence.reference)) {
    throw 'Quota evidence requires an AzurePortal or AzureSupport source and its reference.'
  }
  $available = 0L
  if (-not [long]::TryParse([string]$evidence.availableMemoryMb, [ref]$available) -or $available -lt 8192) {
    throw 'Quota evidence must confirm at least 8192 MB of available regional Flex memory.'
  }
  $checkedAt = [DateTimeOffset]::MinValue
  if ($evidence.checkedAt -isnot [string] -or $evidence.checkedAt -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$' -or
    -not [DateTimeOffset]::TryParse($evidence.checkedAt, [Globalization.CultureInfo]::InvariantCulture,
      [Globalization.DateTimeStyles]::None, [ref]$checkedAt)) {
    throw 'Quota checkedAt must be an ISO 8601 UTC timestamp ending in Z.'
  }
  if ($checkedAt -lt $Now.AddHours(-24) -or $checkedAt -gt $Now.AddMinutes(2)) {
    throw 'Quota evidence must be no older than 24 hours and must not be future dated.'
  }
  # This validates recorded Azure evidence; it does not manufacture or query quota.
  return [PSCustomObject]@{ AvailableMemoryMb = $available; CheckedAt = $checkedAt; Source = $evidence.source }
}

function Assert-IdentityProbeResults {
  param([int[]]$Statuses, [double]$ElapsedSeconds, [int]$UnspoofedStatus)
  if ($ElapsedSeconds -ge 50) { throw 'Identity probe inconclusive: requests exceeded the bounded throttle window.' }
  if ($Statuses.Count -ne 110 -or @($Statuses | Where-Object { $_ -notin @(200, 429) }).Count -gt 0) {
    throw 'Identity probe failed: an unexpected response interrupted the bounded health requests.'
  }
  if (@($Statuses | Where-Object { $_ -eq 429 }).Count -eq 0 -or $UnspoofedStatus -ne 429) {
    throw 'Identity probe failed: forged client headers did not share the unspoofed throttle bucket. Do not move production.'
  }
}

function Assert-ApplicationThrottleResponse {
  param($Body)
  if ($null -eq $Body -or $Body.code -ne 'REQUEST_ERROR' -or $Body.requestId -isnot [string] -or
    [string]::IsNullOrWhiteSpace($Body.requestId) -or $Body.requestId -eq 'request-id-unavailable') {
    throw 'The 429 response must originate from the application throttler, not the Azure ingress.'
  }
}

function Assert-MainRelease {
  param([Parameter(Mandatory)][string]$RepositoryRoot, [Parameter(Mandatory)][string]$Commit)
  if ($Commit -notmatch '^[0-9a-f]{40}$') { throw 'An explicit full release commit is required.' }
  foreach ($reference in @('HEAD', 'refs/heads/main', 'refs/remotes/origin/main')) {
    $resolved = & git -C $RepositoryRoot rev-parse --verify $reference 2>$null
    if ($LASTEXITCODE -ne 0 -or $resolved -cne $Commit) { throw 'Release must match HEAD, main and the fetched origin/main reference. Integrate and fetch before releasing.' }
  }
  $pending = & git -C $RepositoryRoot status --porcelain --untracked-files=all 2>$null
  if ($LASTEXITCODE -ne 0 -or $pending) { throw 'Release requires a clean working tree.' }
}

function Assert-ProductionTarget {
  param([string]$SubscriptionId, [string]$AppName, [string]$VaultName)
  if ($SubscriptionId -notmatch '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') { throw 'An explicit subscription UUID is required.' }
  if ($AppName -notmatch '^falta-gente-[a-z0-9-]{3,48}$' -or $VaultName -notmatch '^[a-z0-9-]{3,24}$') {
    throw 'Production Function App and Key Vault names must be explicit valid Azure resource names.'
  }
}

function Read-KeyVaultSecretMetadata {
  param([Parameter(Mandatory)][string]$SubscriptionId, [Parameter(Mandatory)][string]$VaultName, [Parameter(Mandatory)][string]$SecretName)
  $versions = Invoke-AzureJson @('keyvault','secret','list-versions','--subscription',$SubscriptionId,'--vault-name',$VaultName,'--name',$SecretName)
  $ordered = foreach ($version in @($versions)) {
    $created = $null
    try {
      $rawCreated = $version.attributes.created
      if ($rawCreated -is [DateTimeOffset]) { $created = $rawCreated }
      elseif ($rawCreated -is [DateTime]) { $created = [DateTimeOffset]$rawCreated }
      elseif ($rawCreated -is [string] -and $rawCreated -match '^\d{4}-\d{2}-\d{2}T') { $created = [DateTimeOffset]::Parse($rawCreated, [Globalization.CultureInfo]::InvariantCulture) }
      elseif ($rawCreated -is [byte] -or $rawCreated -is [int16] -or $rawCreated -is [int32] -or $rawCreated -is [int64]) { $created = [DateTimeOffset]::FromUnixTimeSeconds([long]$rawCreated) }
      else { throw 'unsupported created type' }
    } catch { throw "Key Vault version metadata has an invalid created time for $SecretName." }
    [PSCustomObject]@{ Version=$version; Created=$created }
  }
  $latest = $ordered | Sort-Object Created -Descending | Select-Object -First 1
  $valueProperty = if ($latest) { $latest.Version.PSObject.Properties['value'] } else { $null }
  if (-not $latest -or $latest.Version.attributes.enabled -ne $true -or -not $latest.Version.id -or ($valueProperty -and $valueProperty.Value)) {
    throw "The latest Key Vault version metadata is disabled, missing, or unexpectedly value-bearing for $SecretName."
  }
  $latest = $latest.Version
  return $latest
}

function Assert-ActiveProductionApp {
  param($App)
  Assert-PublishFlexApp $App $true
  if ($App.enabled -ne $true) { throw 'Production deployment requires the existing Function App to be active.' }
}

function Assert-NeonTarget {
  param([string]$BranchId, [string]$EndpointId, [string]$DatabaseName)
  if ($BranchId -notmatch '^br-[a-z0-9-]+$' -or $EndpointId -notmatch '^ep-[a-z0-9-]+$' -or $DatabaseName -notmatch '^[a-zA-Z0-9_-]+$') {
    throw 'An independently verified Neon branch, endpoint and database are required.'
  }
}

function ConvertFrom-JsonPreservingDateStrings {
  param([string]$Json)
  $command = Get-Command ConvertFrom-Json -CommandType Cmdlet
  if ($command.Parameters.ContainsKey('DateKind')) {
    return $Json | ConvertFrom-Json -DateKind String
  }
  return $Json | ConvertFrom-Json
}

function Read-NeonTargetEvidence {
  param([string]$Path, [string]$BranchId, [string]$EndpointId, [string]$DatabaseName, [string]$ProjectId, [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow)
  Assert-NeonTarget $BranchId $EndpointId $DatabaseName
  if ($BranchId -ceq 'br-floral-brook-b6s0r9fg' -or $EndpointId -ceq 'ep-raspy-dew-b664weuy') {
    throw 'The known isolated Azure validation branch and endpoint cannot be used as production.'
  }
  try { $evidence = ConvertFrom-JsonPreservingDateStrings ([IO.File]::ReadAllText((Resolve-Path -LiteralPath $Path).Path)) }
  catch { throw 'Supply nonsecret production target evidence recorded from Neon, separate from Key Vault metadata.' }
  foreach ($field in @('source', 'projectId', 'branchId', 'endpointId', 'databaseName', 'hostname', 'checkedAt')) {
    if (-not $evidence.PSObject.Properties[$field]) { throw "Neon target evidence is missing $field." }
  }
  if ($evidence.source -cnotin @('NeonAPI', 'NeonConsole') -or $ProjectId -notmatch '^[a-z0-9-]+$' -or $evidence.projectId -cne $ProjectId -or
    $evidence.branchId -cne $BranchId -or $evidence.endpointId -cne $EndpointId -or $evidence.databaseName -cne $DatabaseName -or
    $evidence.hostname -cnotmatch ('^' + [regex]::Escape($EndpointId) + '-pooler\.[a-z0-9.-]+\.neon\.tech$')) {
    throw 'Neon provider evidence must match the independently selected production project, branch, endpoint, host and database.'
  }
  $checkedAt = [DateTimeOffset]::MinValue
  if ($evidence.checkedAt -isnot [string] -or $evidence.checkedAt -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$' -or
    -not [DateTimeOffset]::TryParse([string]$evidence.checkedAt, [ref]$checkedAt) -or $checkedAt -lt $Now.AddHours(-24) -or $checkedAt -gt $Now.AddMinutes(2)) {
    throw 'Neon provider evidence must be no older than 24 hours and cannot be future dated.'
  }
  return $evidence
}

function Assert-DatabaseTargetMetadata {
  param($Metadata, [string]$Environment, [string]$BranchId, [string]$EndpointId, [string]$DatabaseName)
  Assert-NeonTarget $BranchId $EndpointId $DatabaseName
  foreach ($pair in @(@('environment', $Environment), @('neon-branch', $BranchId), @('neon-endpoint', $EndpointId), @('neon-database', $DatabaseName))) {
    if ($null -eq $Metadata -or -not $Metadata.PSObject.Properties[$pair[0]] -or $Metadata.($pair[0]) -cne $pair[1]) {
      throw 'Database secret metadata does not match the independently verified deployment target.'
    }
  }
}

function Assert-ValidationRuntimeMetadata {
  param([string]$SubscriptionId, [string]$AppName)
  Assert-ValidationTarget $SubscriptionId $AppName
  $vaultName = 'fg-val-kv-' + $AppName.Substring($AppName.Length - 8)
  foreach ($arguments in @(
    @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $AppName, '--query', 'tags'),
    @('keyvault', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $vaultName, '--query', 'tags'),
    @('keyvault', 'secret', 'list', '--subscription', $SubscriptionId, '--vault-name', $vaultName, '--query', "[?name=='database-url'].tags | [0]")
  )) {
    $tags = Invoke-AzureJson -Arguments $arguments
    if ($null -eq $tags -or -not $tags.PSObject.Properties['environment'] -or $tags.environment -cne 'validation') {
      throw 'Validation operations require an isolated validation app, vault and database secret; production is forbidden.'
    }
  }
}

function Assert-ProductionPackage {
  param([string]$PackagePath, [string]$Commit)
  Assert-LinuxFunctionPackage $PackagePath
  try { $manifest = [IO.File]::ReadAllText($PackagePath + '.release.json') | ConvertFrom-Json }
  catch { throw 'Production package requires its release manifest from package-production.ps1.' }
  if ($manifest.commit -cne $Commit -or $manifest.sha256 -cne (Get-FileHash -LiteralPath $PackagePath -Algorithm SHA256).Hash.ToLowerInvariant()) {
    throw 'Package hash or release commit does not match the production manifest.'
  }
}

function Assert-NonDestructiveTerraformPlan {
  param([Parameter(Mandatory)]$Plan)
  if (-not $Plan.PSObject.Properties['resource_changes']) { throw 'A Terraform JSON plan with resource_changes is required.' }
  foreach ($resource in $Plan.resource_changes) {
    if (@($resource.change.actions) -contains 'delete') { throw 'Production transition cannot delete or replace resources. Review the plan without applying it.' }
  }
}

function Read-ActiveKuduDeployment {
  param([Parameter(Mandatory)][string]$StorageAccountName, [Parameter(Mandatory)][string]$PackageContainer,
    [Parameter(Mandatory)][string]$KuduStateBlobName)
  if ($KuduStateBlobName -notmatch '^kudu-state-[0-9a-f]{64}\.json$') { throw 'An explicit Kudu state blob name is required.' }
  $path = Join-Path ([IO.Path]::GetTempPath()) ('falta-gente-kudu-state-' + [guid]::NewGuid().ToString('N') + '.json')
  try {
    $null = & az storage blob download --account-name $StorageAccountName --container-name $PackageContainer --name $KuduStateBlobName --auth-mode login --file $path --overwrite --no-progress --only-show-errors --output none 2>$null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Kudu state blob read failed.' }
    try { $state = [IO.File]::ReadAllText($path) | ConvertFrom-Json }
    catch { throw 'Kudu state metadata is invalid JSON.' }
    $id = [string]$state.ActiveDeploymentId
    if (-not $id -or $state.LatestDeploymentId -cne $id) { throw 'Kudu active and latest deployment identifiers do not match.' }
    $recordProperty = $state.Deployments.PSObject.Properties[$id]
    if (-not $recordProperty) { throw 'Kudu active deployment record is missing.' }
    $record = $recordProperty.Value
    if ($record.Id -cne $id -or $record.Status -ne 4 -or $record.Complete -ne $true) { throw 'Kudu active deployment is not complete and successful.' }
    $packageUri = $null
    if (-not [Uri]::TryCreate([string]$record.SourcePackageUri, [UriKind]::Absolute, [ref]$packageUri) -or
      $packageUri.Host -cne "$StorageAccountName.blob.core.windows.net" -or $packageUri.Query.Length -lt 2 -or $packageUri.Fragment) {
      throw 'Kudu source package metadata is not a private Azure package URI.'
    }
    $prefix = "/$PackageContainer/"
    if (-not $packageUri.AbsolutePath.StartsWith($prefix, [StringComparison]::Ordinal)) { throw 'Kudu source package is outside the private package container.' }
    $packageBlob = [Uri]::UnescapeDataString($packageUri.AbsolutePath.Substring($prefix.Length))
    if (-not $packageBlob -or $packageBlob.Contains('/') -or $packageBlob -notmatch '^release-[0-9a-f]{32}\.zip$') { throw 'Kudu source package name is invalid.' }
    $startTime = [DateTimeOffset]::MinValue
    if (-not [DateTimeOffset]::TryParse([string]$record.StartTime, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeUniversal, [ref]$startTime)) { throw 'Kudu active deployment start time is invalid.' }
    return [PSCustomObject]@{ Id = $id; StartTime = $startTime; PackageBlob = $packageBlob }
  } catch { throw 'Kudu deployment metadata could not be verified; response suppressed.' }
  finally { if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force } }
}

function Assert-NewActiveKuduDeployment {
  param([Parameter(Mandatory)][string]$StorageAccountName, [Parameter(Mandatory)][string]$PackageContainer,
    [Parameter(Mandatory)][string]$KuduStateBlobName, [Parameter(Mandatory)][string]$ExpectedPackageBlob,
    [string]$PreviousDeploymentId, [Parameter(Mandatory)][DateTimeOffset]$PublishStartedAt)
  $active = Read-ActiveKuduDeployment $StorageAccountName $PackageContainer $KuduStateBlobName
  if ($active.Id -ceq $PreviousDeploymentId) { throw 'Kudu still reports the prior package as active.' }
  if ($null -eq $active.StartTime -or $active.StartTime -lt $PublishStartedAt.AddSeconds(-5)) {
    throw 'Kudu active package metadata does not prove a deployment completed for this publication.'
  }
  if ($active.PackageBlob -cne $ExpectedPackageBlob) { throw 'Kudu active deployment source package does not match the package just published.' }
  return $active
}

function Publish-ArmFunctionPackage {
  param([string]$SubscriptionId, [string]$AppName, [string]$AppId, [string]$PackagePath,
    [string]$StorageAccountName, [string]$ResourceGroup = 'rg-desarrollo-cloud', [string]$PackageContainer = 'packages',
    [Parameter(Mandatory)][string]$KuduStateBlobName)
  # Caller verifies environment, database metadata and app state before this write.
  if ([string]::IsNullOrWhiteSpace($StorageAccountName)) {
    $suffix = $AppName.Substring($AppName.Length - 8)
    $StorageAccountName = 'faltagenteval' + $suffix
  }
  if ($StorageAccountName -notmatch '^[a-z0-9]{3,24}$' -or $PackageContainer -notmatch '^[a-z0-9-]{3,63}$') {
    throw 'Production package storage target is invalid.'
  }
  $names = Invoke-AzureJson @('functionapp','config','appsettings','list','--subscription',$SubscriptionId,'-g',$ResourceGroup,'-n',$AppName,'--query','[].name')
  if (Test-LegacyHostStorageSetting $names) {
    $null = Invoke-AzureJson @('functionapp','config','appsettings','delete','--subscription',$SubscriptionId,'-g',$ResourceGroup,'-n',$AppName,'--setting-names','AzureWebJobsStorage')
  }
  $blob = 'release-' + [guid]::NewGuid().ToString('N') + '.zip'
  $null = Invoke-AzureJson @('storage','blob','upload','--subscription',$SubscriptionId,'--account-name',$StorageAccountName,'--container-name',$PackageContainer,'--name',$blob,'--file',(Resolve-Path -LiteralPath $PackagePath).Path,'--auth-mode','login','--no-progress')
  $expiry = (Get-Date).ToUniversalTime().AddMinutes(30).ToString('yyyy-MM-ddTHH:mmZ')
  $sas = $null; $token = $null; $body = $null
  try {
    $sas = Invoke-AzureJson @('storage','blob','generate-sas','--subscription',$SubscriptionId,'--account-name',$StorageAccountName,'--container-name',$PackageContainer,'--name',$blob,'--permissions','r','--expiry',$expiry,'--https-only','--auth-mode','login','--as-user')
    $token = (Invoke-AzureJson @('account','get-access-token','--subscription',$SubscriptionId,'--resource','https://management.azure.com')).accessToken
    if ([string]::IsNullOrWhiteSpace($sas) -or [string]::IsNullOrWhiteSpace($token)) { throw 'Unable to authenticate deployment.' }
    $before = Read-ActiveKuduDeployment $StorageAccountName $PackageContainer $KuduStateBlobName
    $publishStartedAt = [DateTimeOffset]::UtcNow
    $body = @{ properties = @{ packageUri = "https://$StorageAccountName.blob.core.windows.net/$PackageContainer/${blob}?$sas"; type = 'zip'; restart = $true } } | ConvertTo-Json -Compress
    $uri = "https://management.azure.com${AppId}/extensions/onedeploy?api-version=2023-12-01"
    try { $response = Invoke-WebRequest -Method Put -Uri $uri -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json' -Body $body -UseBasicParsing }
    catch { throw 'ARM deployment request failed; response suppressed to protect credentials.' }
    if ($response.StatusCode -in @(200, 201)) {
      $active = Assert-NewActiveKuduDeployment $StorageAccountName $PackageContainer $KuduStateBlobName $blob $before.Id $publishStartedAt
      return [PSCustomObject]@{ operationId = $active.Id; packageBlob = $blob; status = 'Succeeded' }
    }
    if ($response.StatusCode -ne 202) { throw 'ARM deployment was not accepted.' }
    $pollUrl = $response.Headers['Azure-AsyncOperation']
    if (-not $pollUrl) { $pollUrl = $response.Headers['Location'] }
    if (-not $pollUrl -or $pollUrl -notmatch '^https://management\.azure\.com/') { throw 'ARM did not return a verifiable asynchronous operation URL.' }
    $deadline = [DateTimeOffset]::UtcNow.AddMinutes(10)
    do {
      Start-Sleep -Seconds 10
      try { $poll = Invoke-WebRequest -Method Get -Uri $pollUrl -Headers @{ Authorization = "Bearer $token" } -UseBasicParsing }
      catch { throw 'ARM deployment status could not be verified; response suppressed.' }
      try { $operation = $poll.Content | ConvertFrom-Json }
      catch { throw 'ARM deployment status was unreadable; response suppressed.' }
      $state = $operation.status
      if (-not $state) { $state = $operation.properties.provisioningState }
      if ($state -in @('Failed', 'Canceled', 'Cancelled')) { throw 'ARM package deployment failed; inspect the operation in Azure.' }
      if ($state -eq 'Succeeded') {
        $active = Assert-NewActiveKuduDeployment $StorageAccountName $PackageContainer $KuduStateBlobName $blob $before.Id $publishStartedAt
        return [PSCustomObject]@{ operationId = $active.Id; packageBlob = $blob; status = 'Succeeded' }
      }
      if ([DateTimeOffset]::UtcNow -ge $deadline) { throw 'ARM package deployment completion timed out.' }
    } while ($true)
  }
  finally { $sas = $null; $token = $null; $body = $null }
}
