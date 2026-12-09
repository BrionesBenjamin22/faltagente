$ErrorActionPreference = 'Stop'

$workflowPath = Join-Path $PSScriptRoot '../../.github/workflows/deploy-production.yml'
$workflow = Get-Content -LiteralPath $workflowPath -Raw
if ($workflow -match '(?m)^\s*\$argsState\s*=\s*@\(' -or $workflow -match 'production-state\.ps1\s+@argsState\b') {
  throw 'Production deploy must not splat a string array into production-state.ps1.'
}
if ($workflow -notmatch '(?m)^\s*\$readStateParameters\s*=\s*@\{' -or $workflow -notmatch 'production-state\.ps1\s+@readStateParameters\b' -or
    $workflow -notmatch '(?m)^\s*\$beginStateParameters\s*=\s*@\{' -or $workflow -notmatch 'production-state\.ps1\s+@beginStateParameters\b') {
  throw 'Production deploy must use named hashtable splatting for both state read and begin.'
}

$stubPath = Join-Path ([IO.Path]::GetTempPath()) ('falta-gente-production-state-stub-' + [guid]::NewGuid().ToString('N') + '.ps1')
$stub = @'
param(
  [Parameter(Mandatory)][ValidateSet('read','begin')][string]$Action,
  [Parameter(Mandatory)][string]$StorageAccountName,
  [Parameter(Mandatory)][string]$ContainerName,
  [Parameter(Mandatory)][string]$BlobName,
  [Parameter(Mandatory)][string]$OperationId,
  [switch]$AllowMissing,
  [switch]$AllowInProgress
)
@{
  Action = $Action
  StorageAccountName = $StorageAccountName
  ContainerName = $ContainerName
  BlobName = $BlobName
  OperationId = $OperationId
  AllowMissing = [bool]$AllowMissing
  AllowInProgress = [bool]$AllowInProgress
} | ConvertTo-Json -Compress
'@

try {
  [IO.File]::WriteAllText($stubPath, $stub, [Text.UTF8Encoding]::new($false))
  $parameters = @{
    Action = 'read'
    StorageAccountName = 'fgproduction001'
    ContainerName = 'release-state'
    BlobName = 'production/current.json'
    OperationId = 'local-regression-test'
  }
  if ($true) { $parameters.AllowMissing = $true }
  if ($false) { $parameters.AllowInProgress = $true }
  $read = (& $stubPath @parameters | ConvertFrom-Json)
  if ($read.Action -cne 'read' -or -not $read.AllowMissing -or $read.AllowInProgress -or $read.OperationId -cne 'local-regression-test') {
    throw 'Hashtable splatting did not bind the read action and conditional switch parameters.'
  }

  $beginParameters = @{
    Action = 'begin'
    StorageAccountName = 'fgproduction001'
    ContainerName = 'release-state'
    BlobName = 'production/current.json'
    OperationId = 'local-regression-test'
  }
  $begin = (& $stubPath @beginParameters | ConvertFrom-Json)
  if ($begin.Action -cne 'begin' -or $begin.AllowMissing -or $begin.AllowInProgress) {
    throw 'Hashtable splatting did not bind begin or omitted switches correctly.'
  }
} finally {
  Remove-Item -LiteralPath $stubPath -Force -ErrorAction SilentlyContinue
}

Write-Output 'Production state workflow arguments passed: hashtable binding and optional switch parameters.'
