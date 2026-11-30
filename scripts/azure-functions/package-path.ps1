function Resolve-ArtifactOutputPath {
  param(
    [Parameter(Mandatory = $true)][string]$RepositoryRoot,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
  )

  if ([IO.Path]::IsPathRooted($OutputDirectory)) {
    throw "OutputDirectory must be relative to artifacts."
  }
  $segments = $OutputDirectory -split '[\\/]'
  if ($segments -contains '..' -or $segments -contains '.') {
    throw "OutputDirectory cannot contain traversal segments."
  }
  if (-not $OutputDirectory.Trim()) { throw "OutputDirectory cannot be empty." }

  $artifactsPath = Join-Path $RepositoryRoot 'artifacts'
  if (-not (Test-Path -LiteralPath $artifactsPath)) {
    New-Item -ItemType Directory -Path $artifactsPath -Force | Out-Null
  }
  $artifactsItem = Get-Item -LiteralPath $artifactsPath -Force
  if (-not $artifactsItem.PSIsContainer -or ($artifactsItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "The artifacts directory must be a regular directory inside the repository."
  }
  $artifactsRoot = [IO.Path]::GetFullPath($artifactsItem.FullName)
  $candidate = [IO.Path]::GetFullPath((Join-Path $artifactsRoot $OutputDirectory))
  $prefix = $artifactsRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $candidate.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "OutputDirectory must resolve below artifacts."
  }

  $relative = $candidate.Substring($prefix.Length)
  $cursor = $artifactsRoot
  foreach ($segment in ($relative -split '[\\/]')) {
    $cursor = Join-Path $cursor $segment
    if (Test-Path -LiteralPath $cursor) {
      $item = Get-Item -LiteralPath $cursor -Force
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "OutputDirectory cannot traverse a symbolic link or reparse point."
      }
    }
  }
  return $candidate
}
