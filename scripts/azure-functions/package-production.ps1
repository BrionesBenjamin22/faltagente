[CmdletBinding()]
param([Parameter(Mandatory)][string]$Commit)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
Assert-MainRelease $repoRoot $Commit
# Rebuild Linux output from the clean, integrated source; never bless an old ZIP.
& (Join-Path $PSScriptRoot 'package.ps1') -OutputDirectory 'azure-functions-production'
Assert-MainRelease $repoRoot $Commit
$packagePath = Join-Path $repoRoot 'artifacts/azure-functions-production/azure-functions.zip'
Assert-LinuxFunctionPackage $packagePath
$manifest = @{ commit = $Commit; sha256 = (Get-FileHash -LiteralPath $packagePath -Algorithm SHA256).Hash.ToLowerInvariant() }
[IO.File]::WriteAllText($packagePath + '.release.json', ($manifest | ConvertTo-Json))
Write-Output "Production package rebuilt for main commit $Commit; hash recorded in release manifest."
