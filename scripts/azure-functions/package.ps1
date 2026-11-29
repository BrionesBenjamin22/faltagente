[CmdletBinding()]
param(
  [string]$OutputDirectory = "azure-functions"
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$artifactOutputRoot = Join-Path $repoRoot "artifacts"
. (Join-Path $PSScriptRoot "package-path.ps1")
$outputPath = Resolve-ArtifactOutputPath -RepositoryRoot $repoRoot -OutputDirectory $OutputDirectory
$zipPath = Join-Path $outputPath "azure-functions.zip"
$outputRelativePath = Join-Path "artifacts" $OutputDirectory

if (Test-Path -LiteralPath $zipPath) {
  $zipItem = Get-Item -LiteralPath $zipPath -Force
  if ($zipItem.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "The package zip cannot be a symbolic link or reparse point."
  }
}

Push-Location $repoRoot
try {
  if (Test-Path -LiteralPath $outputPath) {
    $existingOutput = Get-Item -LiteralPath $outputPath -Force
    if (-not $existingOutput.PSIsContainer -or ($existingOutput.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw "The package output must be a regular directory."
    }
    Remove-Item -LiteralPath $outputPath -Recurse -Force
  }
  New-Item -ItemType Directory -Path $outputPath -Force | Out-Null
  docker buildx build --file apps/api/Dockerfile.functions --target package-output `
    --output "type=local,dest=$outputRelativePath" .
  if ($LASTEXITCODE -ne 0) { throw "Docker package build failed with exit code $LASTEXITCODE" }
  $exportedZipPath = Join-Path $outputPath "tmp/azure-functions.zip"
  if (-not (Test-Path -LiteralPath $exportedZipPath -PathType Leaf)) { throw "Linux Function App zip was not exported" }
  Move-Item -LiteralPath $exportedZipPath -Destination $zipPath
  if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) { throw "Linux Function App zip was not generated" }
  Remove-Item -LiteralPath (Join-Path $outputPath "tmp") -Recurse -Force
  Write-Output "Zip package: $zipPath"
}
finally {
  Pop-Location
}
