[CmdletBinding()]
param([Parameter(Mandatory)][string]$PackagePath)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
if (-not [IO.Path]::IsPathRooted($PackagePath)) { $PackagePath = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path $PackagePath }
Assert-LinuxFunctionPackage $PackagePath
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $PackagePath).Path)
try {
  $secretPattern = '(?i)(-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|https://[^\s"'']+\?sv=\d{4}-\d{2}-\d{2}[^\s"'']*sig=|postgres(?:ql)?://[^\s"'']+:[^\s"'']+@|VERCEL_TOKEN\s*[=:]\s*\S+|gh[pousr]_[A-Za-z0-9]{20,})'
  foreach ($entry in $zip.Entries) {
    if ($entry.Length -gt 0 -and $entry.Length -lt 4MB -and $entry.FullName -match '\.(json|js|mjs|cjs|ts|txt|ya?ml|sql|prisma|conf|config)$') {
      $reader = [IO.StreamReader]::new($entry.Open())
      try { $contents = $reader.ReadToEnd() } finally { $reader.Dispose() }
      foreach ($match in [regex]::Matches($contents, $secretPattern)) {
        # Prisma CLI embeds this exact documentation placeholder; all other matches remain blocked.
        if ($entry.FullName -ceq 'node_modules/prisma/build/index.js' -and $match.Value -ceq 'postgresql://login:password@') { continue }
        throw 'Package contains content matching a credential or private-key pattern.'
      }
    }
  }
}
finally { $zip.Dispose() }
Write-Output 'Linux Functions package structure and secret-pattern checks passed.'
