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
  try { $evidence = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $Path).Path) | ConvertFrom-Json }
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
