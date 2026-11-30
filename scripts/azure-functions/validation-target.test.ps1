$ErrorActionPreference = 'Stop'
$global:ValidationGuardScenario = 'valid'
function az {
  $global:LASTEXITCODE = 0
  $command = $args -join ' '
  $environment = if ($global:ValidationGuardScenario -eq 'production') { 'production' } else { 'validation' }
  if ($command.StartsWith('functionapp show')) {
    return (@{ enabled = ($global:ValidationGuardScenario -ne 'disabled'); sku = 'FlexConsumption'; kind = 'functionapp,linux'; tags = @{ environment = $environment; product = 'falta-gente' } } | ConvertTo-Json)
  }
  if ($command.StartsWith('keyvault show')) {
    $vaultEnvironment = if ($global:ValidationGuardScenario -eq 'production-vault') { 'production' } else { $environment }
    return (@{ tags = @{ environment = $vaultEnvironment; product = 'falta-gente' } } | ConvertTo-Json)
  }
  if ($command.StartsWith('functionapp config appsettings list')) {
    $vault = if ($global:ValidationGuardScenario -eq 'wrong-reference') { 'wrong-vault' } else { 'fg-val-kv-88b74fe6' }
    return ('@Microsoft.KeyVault(SecretUri=https://' + $vault + '.vault.azure.net/secrets/database-url/)' | ConvertTo-Json)
  }
  if ($command.StartsWith('keyvault secret list')) {
    $metadata = @{ environment = 'validation'; 'neon-branch' = 'br-floral-brook-b6s0r9fg'; 'neon-endpoint' = 'ep-raspy-dew-b664weuy'; 'neon-database' = 'neondb' }
    foreach ($key in @('environment', 'neon-branch', 'neon-endpoint', 'neon-database')) {
      if ($global:ValidationGuardScenario -eq $key) { $metadata[$key] = 'wrong' }
    }
    if ($global:ValidationGuardScenario -eq 'missing-metadata') { return '{}' }
    return ($metadata | ConvertTo-Json)
  }
  throw 'Unexpected command in offline validation guard test.'
}
try {
  $script = Join-Path $PSScriptRoot 'assert-validation-runtime.ps1'
  $subscription = '11111111-1111-1111-1111-111111111111'
  $result = & $script -SubscriptionId $subscription
  if ($result -cne 'ISOLATED_RUNTIME_VERIFIED') { throw 'Isolated runtime was not accepted.' }
  foreach ($scenario in @('production', 'disabled', 'production-vault', 'wrong-reference', 'environment', 'neon-branch', 'neon-endpoint', 'neon-database', 'missing-metadata')) {
    $global:ValidationGuardScenario = $scenario
    $rejected = $false
    try { & $script -SubscriptionId $subscription | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw "Unsafe runtime accepted: $scenario" }
  }
  Write-Output 'Remote validation runtime guard passed offline: isolated target accepted; promoted, disabled and mismatched targets rejected.'
}
finally {
  Remove-Item Function:az
  Remove-Variable ValidationGuardScenario -Scope Global
}
