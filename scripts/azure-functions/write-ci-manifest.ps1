[CmdletBinding()]
param([Parameter(Mandatory)][string]$PackagePath)
$ErrorActionPreference = 'Stop'
if ($env:CI_COMMIT -notmatch '^[0-9a-f]{40}$' -or $env:CI_RUN_ID -notmatch '^\d+$' -or $env:CI_RUN_ATTEMPT -notmatch '^\d+$') {
  throw 'Manifest provenance requires a full commit SHA and numeric CI run identifiers.'
}
if (-not [IO.Path]::IsPathRooted($PackagePath)) { $PackagePath = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path $PackagePath }
if (-not (Test-Path -LiteralPath $PackagePath -PathType Leaf)) { throw 'The Functions package is missing.' }
$hash = (Get-FileHash -LiteralPath $PackagePath -Algorithm SHA256).Hash.ToLowerInvariant()
$manifest = [ordered]@{
  schemaVersion = 1
  commit = $env:CI_COMMIT
  ciRunId = $env:CI_RUN_ID
  ciRunAttempt = $env:CI_RUN_ATTEMPT
  package = [ordered]@{ file = 'azure-functions.zip'; sha256 = $hash }
}
[IO.File]::WriteAllText((Join-Path (Split-Path -Parent $PackagePath) 'manifest.json'), ($manifest | ConvertTo-Json -Depth 4) + "`n", [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($PackagePath + '.sha256', "$hash  azure-functions.zip`n", [Text.UTF8Encoding]::new($false))
Write-Output 'CI package manifest and checksum written.'
