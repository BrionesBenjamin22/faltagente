[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$AppName,
  [Parameter(Mandatory)][string]$VaultName,
  [Parameter(Mandatory)][string]$IsolatedNeonBranchId,
  [switch]$TestClientIdentity
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
Assert-ValidationTarget -SubscriptionId $SubscriptionId -AppName $AppName
Assert-ValidationRuntimeMetadata -SubscriptionId $SubscriptionId -AppName $AppName
if ($VaultName -ne ('fg-val-kv-' + $AppName.Substring($AppName.Length - 8)) -or
  $IsolatedNeonBranchId -notmatch '^br-[a-z0-9-]+$') { throw 'Specify the matching validation vault and independently verified isolated Neon branch.' }
$app = Invoke-AzureJson -Arguments @('functionapp', 'show', '--subscription', $SubscriptionId, '--resource-group', 'rg-desarrollo-cloud', '--name', $AppName)
$app = ConvertTo-FunctionAppState $app
if ($app.enabled -ne $true -or $app.sku -ne 'FlexConsumption' -or $app.kind -notmatch 'linux' -or
  $app.defaultHostName -notmatch ('^' + [regex]::Escape($AppName) + '([.-][a-z0-9-]+)*\.azurewebsites\.net$')) {
  throw 'The validation target must be an enabled Linux Flex app with its Azure HTTPS hostname.'
}
$databaseReference = Invoke-AzureJson -Arguments @('functionapp', 'config', 'appsettings', 'list', '--subscription', $SubscriptionId,
  '--resource-group', 'rg-desarrollo-cloud', '--name', $AppName, '--query', "[?name=='DATABASE_URL'].value | [0]")
$expectedReference = '@Microsoft.KeyVault(SecretUri=https://' + $VaultName + '.vault.azure.net/secrets/database-url/)'
if ($databaseReference -cne $expectedReference) { throw 'Runtime database configuration must use the matching validation Key Vault reference.' }
# Metadata only: secret list does not return the connection value. The operator
# independently verifies that this branch is azure-validation when loading it.
$databaseMetadata = Invoke-AzureJson -Arguments @('keyvault', 'secret', 'list', '--subscription', $SubscriptionId, '--vault-name', $VaultName,
  '--query', "[?name=='database-url'].tags | [0]")
if ($null -eq $databaseMetadata -or $databaseMetadata.environment -ne 'validation' -or $databaseMetadata.'neon-branch' -ne $IsolatedNeonBranchId) {
  throw 'Database secret metadata does not match the independently verified isolated Neon branch.'
}

Add-Type -AssemblyName System.Net.Http
$handler = New-Object Net.Http.HttpClientHandler
$handler.UseCookies = $false
$handler.AllowAutoRedirect = $false
$client = New-Object Net.Http.HttpClient($handler)
$client.Timeout = [TimeSpan]::FromSeconds(90)
$probeTimeoutSeconds = 90
$baseUrl = 'https://' + $app.defaultHostName
function Send-Probe([string]$Path, [hashtable]$Headers = @{}) {
  $request = New-Object Net.Http.HttpRequestMessage([Net.Http.HttpMethod]::Get, ($baseUrl + $Path))
  foreach ($header in $Headers.GetEnumerator()) { $null = $request.Headers.TryAddWithoutValidation($header.Key, [string]$header.Value) }
  $cancellation = New-Object Threading.CancellationTokenSource
  $cancellation.CancelAfter([TimeSpan]::FromSeconds($probeTimeoutSeconds))
  return [PSCustomObject]@{ Request = $request; Cancellation = $cancellation; Task = $client.SendAsync($request, $cancellation.Token) }
}
function Complete-Probe($Pending, [switch]$ReadJson) {
  $response = $null
  try {
    $response = $Pending.Task.GetAwaiter().GetResult()
    $status = [int]$response.StatusCode
    $body = $null
    if (($ReadJson -and $status -eq 200) -or $status -eq 429) { $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json }
    if ($status -eq 429) { Assert-ApplicationThrottleResponse -Body $body }
    return [PSCustomObject]@{ Status = $status; Body = $body }
  }
  catch { throw 'Azure HTTP probe failed; response content and headers were suppressed.' }
  finally { if ($response) { $response.Dispose() }; $Pending.Request.Dispose(); $Pending.Cancellation.Dispose() }
}
try {
  $cold = [Diagnostics.Stopwatch]::StartNew()
  $health = Complete-Probe (Send-Probe '/health') -ReadJson
  $cold.Stop()
  if ($health.Status -ne 200 -or $health.Body.status -ne 'ok') { throw 'Health probe failed. Wait for availability or the throttle window before retrying.' }
  $sports = Complete-Probe (Send-Probe '/api/v1/sports') -ReadJson
  if ($sports.Status -ne 200 -or $null -eq $sports.Body.PSObject.Properties['items']) { throw 'Sports query did not return the expected database-backed response.' }
  Write-Output ('Azure health and database-backed sports query passed. Initial response: {0:N2}s; sports: {1}.' -f $cold.Elapsed.TotalSeconds, @($sports.Body.items).Count)
  if ($TestClientIdentity) {
    $probeTimeoutSeconds = 15
    $malformed = Complete-Probe (Send-Probe '/health' @{ 'client-ip' = 'forged-invalid-address'; 'X-Forwarded-For' = '192.0.2.200' })
    if ($malformed.Status -ne 200) { throw 'Identity probe failed: caller-supplied client-ip was not safely replaced. Do not move production.' }
    $statuses = New-Object 'Collections.Generic.List[int]'
    $window = [Diagnostics.Stopwatch]::StartNew()
    for ($offset = 0; $offset -lt 110; $offset += 4) {
      if ($window.Elapsed.TotalSeconds -ge 45) { throw 'Identity probe inconclusive: request window exhausted.' }
      $pending = @()
      for ($index = $offset; $index -lt [Math]::Min($offset + 4, 110); $index++) {
        $pending += Send-Probe '/health' @{ 'client-ip' = ('192.0.2.' + ($index + 1)); 'X-Forwarded-For' = ('198.51.100.' + ($index + 1)) }
      }
      foreach ($item in $pending) { $statuses.Add((Complete-Probe $item).Status) }
    }
    $unspoofed = Complete-Probe (Send-Probe '/health')
    $window.Stop()
    Assert-IdentityProbeResults -Statuses $statuses.ToArray() -ElapsedSeconds $window.Elapsed.TotalSeconds -UnspoofedStatus $unspoofed.Status
    Write-Output 'Direct Azure identity probe passed: varied forged headers share the unspoofed rate-limit bucket. Allow its 60-second window to expire before manual testing.'
  }
}
finally { $client.Dispose(); $handler.Dispose() }
