$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'package-path.ps1')

function Assert-Throws([scriptblock]$Action, [string]$Label) {
  try { & $Action } catch { return }
  throw "Expected rejection for $Label"
}

$sandbox = Join-Path ([IO.Path]::GetTempPath()) "falta-gente-package-path-$([guid]::NewGuid().ToString('N'))"
$repo = Join-Path $sandbox 'repo'
$outside = Join-Path $sandbox 'outside'
New-Item -ItemType Directory -Path $repo -Force | Out-Null
New-Item -ItemType Directory -Path $outside -Force | Out-Null
try {
  $valid = Resolve-ArtifactOutputPath -RepositoryRoot $repo -OutputDirectory 'azure-functions/nested'
  if (-not $valid.StartsWith((Join-Path $repo 'artifacts'), [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Valid artifact path escaped the artifacts directory.'
  }
  Assert-Throws { Resolve-ArtifactOutputPath -RepositoryRoot $repo -OutputDirectory '../outside' } 'parent traversal'
  Assert-Throws { Resolve-ArtifactOutputPath -RepositoryRoot $repo -OutputDirectory ([IO.Path]::GetFullPath($outside)) } 'absolute path'

  $link = Join-Path $repo 'artifacts/linked'
  New-Item -ItemType Junction -Path $link -Target $outside | Out-Null
  Assert-Throws { Resolve-ArtifactOutputPath -RepositoryRoot $repo -OutputDirectory 'linked/payload' } 'junction traversal'
  Write-Output 'Package output path tests passed (valid, traversal, absolute, junction).'
}
finally {
  if (Test-Path -LiteralPath $repo) { Remove-Item -LiteralPath $repo -Recurse -Force }
  if (Test-Path -LiteralPath $outside) { Remove-Item -LiteralPath $outside -Recurse -Force }
  if (Test-Path -LiteralPath $sandbox) { Remove-Item -LiteralPath $sandbox -Recurse -Force }
}
