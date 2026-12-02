$ErrorActionPreference = 'Stop'
$stateScript = Join-Path $PSScriptRoot 'production-state.ps1'
$global:mockStateJson = $null
$global:mockEtag = '"etag-1"'
$global:conflictNextPut = $false
$global:lastWriteHeaders = $null
$global:writeCount = 0
function az { $global:LASTEXITCODE = 0; 'offline-storage-token' }
function Invoke-WebRequest {
  param($Method, $Uri, $Headers, $InFile, [switch]$UseBasicParsing)
  if ($Method -eq 'Get') {
  if (-not $global:mockStateJson) { throw 'unexpected missing state in this fixture' }
    return [PSCustomObject]@{ Headers = @{ ETag = $global:mockEtag }; Content = $global:mockStateJson }
  }
  if ($Method -eq 'Put') {
    $global:lastWriteHeaders = $Headers.Clone()
    if ($global:conflictNextPut) { $global:conflictNextPut = $false; $global:mockEtag = '"concurrent-etag"'; throw 'simulated HTTP 412 precondition failure' }
    if ($Headers['If-Match'] -cne $global:mockEtag) { throw 'unexpected missing If-Match CAS' }
    $global:mockStateJson = [IO.File]::ReadAllText($InFile)
    $global:mockEtag = '"etag-' + (++$global:writeCount) + '"'
    return [PSCustomObject]@{ StatusCode = 201 }
  }
  throw 'Unexpected HTTP method in production state fixture.'
}
function Assert-StateThrows([scriptblock]$Action, [string]$Message, [string]$Label) {
  try { & $Action | Out-Null } catch { if ($_.Exception.Message -notmatch $Message) { throw "Unexpected error for ${Label}: $($_.Exception.Message)" }; return }
  throw "Expected rejection: $Label"
}
function Get-MockState { $global:mockStateJson | ConvertFrom-Json }

$storage = @('fgproduction001','release-state','production/current.json','test-operation')
$old = [ordered]@{
  version='v0.1.0'; baseReleaseTag=''; commit=('a' * 40); ciRunId='10'; apiPackageBlob='packages/old.zip'; apiPackageSha256=('1' * 64)
  azureDeploymentId='azure-old'; vercelDeploymentId='vercel-old'; vercelDeploymentUrl='https://old.vercel.app'; releaseStatus='published'
}
$global:mockStateJson = (@{ schemaVersion=1; priorPrevious=$null; previous=$null; current=$old; operation=$null } | ConvertTo-Json -Depth 8 -Compress)

$null = & $stateScript -Action begin -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation'
if ($global:lastWriteHeaders['If-Match'] -cne '"etag-1"') { throw 'Begin did not write with the retrieved ETag.' }
$begun = Get-MockState
if ($begun.operation.status -cne 'in-progress' -or $begun.previous.version -cne 'v0.1.0' -or $begun.current.version -cne 'v0.1.0') { throw 'Begin did not preserve prior/current release state.' }
Assert-StateThrows { & $stateScript -Action read -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' } 'interrupted production operation' 'ordinary reads block an in-progress rollout'

$metadata = @{ Version='v0.2.0'; Commit=('b' * 40); ApiPackageBlob='packages/new.zip'; ApiPackageSha256=('2' * 64); CiRunId='11'; AzureDeploymentId='azure-new'; VercelDeploymentId='vercel-new'; VercelDeploymentUrl='https://new.vercel.app' }
$global:conflictNextPut = $true
Assert-StateThrows { & $stateScript -Action ready -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' @metadata } 'Concurrent production state update rejected' 'ETag conflict'
$afterConflict = Get-MockState
if ($afterConflict.operation.status -cne 'in-progress' -or $afterConflict.current.version -cne 'v0.1.0' -or $global:lastWriteHeaders['If-Match'] -notlike '"etag-*"') { throw 'ETag conflict overwrote production state or lost CAS protection.' }

$null = & $stateScript -Action ready -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' @metadata
$pending = Get-MockState
if ($pending.operation.status -cne 'release-pending' -or $pending.current.releaseStatus -cne 'pending' -or $pending.previous.version -cne 'v0.1.0') { throw 'Healthy rollout did not enter release-pending while retaining rollback metadata.' }
$wrong = $metadata.Clone(); $wrong.Commit = 'c' * 40
Assert-StateThrows { & $stateScript -Action commit -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' @wrong } 'does not match the pending production record' 'release metadata mismatch'
$null = & $stateScript -Action commit -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' @metadata
$committed = Get-MockState
if ($committed.operation -or $committed.current.version -cne 'v0.2.0' -or $committed.current.releaseStatus -cne 'published' -or $committed.previous.version -cne 'v0.1.0') { throw 'Release commit did not atomically advance state.' }

$interrupted = [ordered]@{ schemaVersion=1; priorPrevious=$null; previous=$old; current=$committed.current; operation=@{ id='interrupted-run'; status='in-progress'; startedAt='2026-12-01T00:00:00Z' } }
$global:mockStateJson = $interrupted | ConvertTo-Json -Depth 8 -Compress
Assert-StateThrows { & $stateScript -Action rollback -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'wrong-run' -Version 'v0.1.0' } 'does not match the active state record' 'recovery operation identity'
$null = & $stateScript -Action rollback -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'interrupted-run' -Version 'v0.1.0' -Commit $old.commit -CiRunId $old.ciRunId -ApiPackageBlob $old.apiPackageBlob -ApiPackageSha256 $old.apiPackageSha256 -AzureDeploymentId $old.azureDeploymentId -VercelDeploymentId $old.vercelDeploymentId -VercelDeploymentUrl $old.vercelDeploymentUrl
$recovered = Get-MockState
if ($recovered.operation -or $recovered.current.version -cne 'v0.1.0' -or $recovered.current.commit -cne $old.commit) { throw 'Interrupted rollout recovery did not restore the recorded version.' }
Write-Output 'Production state semantics passed: guarded begin, release-pending retry state, mismatched release rejection, ETag conflict without overwrite, atomic commit and interrupted rollback recovery.'
