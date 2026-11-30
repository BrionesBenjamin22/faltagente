[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SubscriptionId,
  [Parameter(Mandatory)][string]$Commit,
  [Parameter(Mandatory)][string]$SecretDirectory,
  [Parameter(Mandatory)][string]$NeonProjectId,
  [Parameter(Mandatory)][string]$NeonBranchId,
  [Parameter(Mandatory)][string]$NeonEndpointId,
  [Parameter(Mandatory)][string]$DatabaseName,
  [Parameter(Mandatory)][string]$TargetEvidenceFile
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$appName = 'falta-gente-val-88b74fe6'
$vaultName = 'fg-val-kv-88b74fe6'
Assert-ProductionTarget $SubscriptionId $appName $vaultName
Assert-MainRelease $repoRoot $Commit
Assert-NeonTarget $NeonBranchId $NeonEndpointId $DatabaseName
$evidence = Read-NeonTargetEvidence $TargetEvidenceFile $NeonBranchId $NeonEndpointId $DatabaseName $NeonProjectId
$directory = (Resolve-Path -LiteralPath $SecretDirectory).Path
$runtimeRoot = Join-Path $repoRoot '.runtime'
if (($directory -eq $repoRoot -or $directory.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) -and
  -not ($directory -eq $runtimeRoot -or $directory.StartsWith($runtimeRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase))) {
  throw 'Keep secret files outside the repository or under the ignored .runtime directory.'
}
$app = Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName)
Assert-DisabledFlexApp (ConvertTo-FunctionAppState $app)
$vault = Invoke-AzureJson @('keyvault', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $vaultName)
foreach ($target in @($app, $vault)) {
  if ($target.tags.environment -cne 'production' -or $target.tags.product -cne 'falta-gente') { throw 'App and vault must be explicitly configured for Falta Gente production while disabled.' }
}
$required = @('database-url', 'jwt-secret', 'csrf-secret', 'brevo-api-key', 'notification-process-token')
$push = @('vapid-public-key', 'vapid-private-key', 'vapid-subject')
$pushCount = @($push | Where-Object { Test-Path -LiteralPath (Join-Path $directory $_) }).Count
if ($pushCount -notin @(0, 3)) { throw 'Supply the complete existing VAPID set when push is enabled.' }
$settingNames = Invoke-AzureJson @('functionapp', 'config', 'appsettings', 'list', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName, '--query', '[].name')
if (@($settingNames | Where-Object { $_ -in @('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT') }).Count -gt 0 -and $pushCount -ne 3) {
  throw 'Push references are enabled; supply all existing production VAPID values to preserve subscriptions.'
}
$selected = @($required)
if ($pushCount -eq 3) { $selected += $push }
foreach ($name in $selected) { Assert-SecretFile -Path (Join-Path $directory $name) -Name $name }
$database = [Uri]([IO.File]::ReadAllText((Join-Path $directory 'database-url')))
if ($database.Host -cne $evidence.hostname -or
  [Uri]::UnescapeDataString($database.AbsolutePath.TrimStart('/')) -cne $DatabaseName) {
  throw 'Runtime connection does not match the independently verified production endpoint and database.'
}
$jwt = [IO.File]::ReadAllText((Join-Path $directory 'jwt-secret'))
$csrf = [IO.File]::ReadAllText((Join-Path $directory 'csrf-secret'))
if ($jwt -ceq $csrf) { throw 'JWT and CSRF secrets must be independent; preserve their existing production values.' }
foreach ($name in $selected) {
  $null = Invoke-AzureJson @('keyvault', 'secret', 'set', '--subscription', $SubscriptionId, '--vault-name', $vaultName,
    '--name', $name, '--file', (Resolve-Path -LiteralPath (Join-Path $directory $name)).Path, '--encoding', 'utf-8',
    '--tags', 'environment=production', "neon-branch=$NeonBranchId", "neon-endpoint=$NeonEndpointId", "neon-database=$DatabaseName")
}
Assert-DisabledFlexApp (ConvertTo-FunctionAppState (Invoke-AzureJson @('functionapp', 'show', '--subscription', $SubscriptionId, '-g', 'rg-desarrollo-cloud', '-n', $appName)))
Write-Output 'Existing production secrets loaded from files; Function App remains disabled. No credentials were generated or printed.'
