[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$AppName,
  [Parameter(Mandatory)][string]$VaultName,
  [Parameter(Mandatory)][string]$SecretDirectory,
  [Parameter(Mandatory)][string]$IsolatedNeonBranchId,
  [Parameter(Mandatory)][string]$IsolatedNeonEndpointId
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
Assert-ValidationTarget -SubscriptionId $SubscriptionId -AppName $AppName
if ($VaultName -notmatch '^fg-val-kv-[a-z0-9]{8}$') { throw 'Only the validation Key Vault is supported.' }
if ($IsolatedNeonBranchId -notmatch '^br-[a-z0-9-]+$') { throw 'An explicitly verified azure-validation Neon branch ID is required.' }
if ($IsolatedNeonEndpointId -notmatch '^ep-[a-z0-9-]+$') { throw 'The independently verified azure-validation endpoint ID is required.' }
if ($VaultName.Substring($VaultName.Length - 8) -ne $AppName.Substring($AppName.Length - 8)) { throw 'The app and vault must have the same validation suffix.' }
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$directory = (Resolve-Path -LiteralPath $SecretDirectory).Path
$runtimeRoot = Join-Path $repoRoot '.runtime'
if (($directory -eq $repoRoot -or $directory.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) -and
  -not ($directory -eq $runtimeRoot -or $directory.StartsWith($runtimeRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase))) {
  throw 'Keep secret files outside the repository or under the ignored .runtime directory.'
}
$app = Invoke-AzureJson -Arguments @('functionapp', 'show', '--subscription', $SubscriptionId, '--resource-group', 'rg-desarrollo-cloud', '--name', $AppName)
$app = ConvertTo-FunctionAppState $app
Assert-DisabledFlexApp -App $app
$appTags = Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $AppName, '--query', 'tags')
if ($null -eq $appTags -or -not $appTags.PSObject.Properties['environment'] -or $appTags.environment -cne 'validation') { throw 'Validation secrets cannot be loaded into a production app.' }
$vault = Invoke-AzureJson -Arguments @('keyvault', 'show', '--subscription', $SubscriptionId, '--resource-group', 'rg-desarrollo-cloud', '--name', $VaultName)
if ($vault.tags.environment -ne 'validation' -or $vault.tags.product -ne 'falta-gente') { throw 'The vault must belong to Falta Gente validation.' }
$required = @('database-url', 'jwt-secret', 'csrf-secret', 'brevo-api-key', 'notification-process-token')
$optional = @('vapid-public-key', 'vapid-private-key', 'vapid-subject')
$selected = @($required)
foreach ($name in $optional) { if (Test-Path -LiteralPath (Join-Path $SecretDirectory $name)) { $selected += $name } }
# Validate the complete set before any remote write; no direct migration URL is accepted.
foreach ($name in $selected) { Assert-SecretFile -Path (Join-Path $SecretDirectory $name) -Name $name }
$database = [Uri]([IO.File]::ReadAllText((Join-Path $SecretDirectory 'database-url')))
if (-not $database.Host.StartsWith($IsolatedNeonEndpointId + '-pooler.', [StringComparison]::Ordinal)) {
  throw 'The runtime connection does not match the independently verified isolated Neon endpoint.'
}
$jwt = [IO.File]::ReadAllText((Join-Path $SecretDirectory 'jwt-secret'))
$csrf = [IO.File]::ReadAllText((Join-Path $SecretDirectory 'csrf-secret'))
if ($jwt -eq $csrf) { throw 'JWT and CSRF secrets must be independent.' }
foreach ($name in $selected) {
  $null = Invoke-AzureJson -Arguments @('keyvault', 'secret', 'set', '--subscription', $SubscriptionId, '--vault-name', $VaultName,
    '--name', $name, '--file', (Resolve-Path -LiteralPath (Join-Path $SecretDirectory $name)).Path, '--encoding', 'utf-8',
    '--tags', 'environment=validation', "neon-branch=$IsolatedNeonBranchId", "neon-endpoint=$IsolatedNeonEndpointId", "neon-database=$([Uri]::UnescapeDataString($database.AbsolutePath.TrimStart('/')))")
}
Write-Output 'Validation secrets loaded from files; the Function App remains disabled.'
