$ErrorActionPreference = 'Stop'
$stateScript = Join-Path $PSScriptRoot 'production-state.ps1'
$global:mockStateJson = $null
$global:mockEtag = '"etag-1"'
$global:mockEtagAsArray = $false
$global:mockEtagMode = 'single'
$global:conflictNextPut = $false
$global:writeFailureStatus = $null
$global:writeFailureCode = 'AuthorizationPermissionMismatch'
$global:lastWriteHeaders = $null
$global:lastReadEtagType = $null
$global:writeCount = 0
function az { $global:LASTEXITCODE = 0; 'offline-storage-token' }
function New-MockStorageError([int]$StatusCode, [string]$ErrorCode) {
  $response = [PSCustomObject]@{ StatusCode = $StatusCode; Headers = @{ 'x-ms-error-code' = $ErrorCode } }
  $exception = [Exception]::new('simulated storage response')
  $exception | Add-Member -MemberType NoteProperty -Name Response -Value $response
  return $exception
}
function Invoke-WebRequest {
  param($Method, $Uri, $Headers, $InFile, [switch]$UseBasicParsing)
  if ($Method -eq 'Get') {
    if (-not $global:mockStateJson) { throw 'unexpected missing state in this fixture' }
    $responseHeaders = @{}
    if ($global:mockEtagMode -eq 'multiple') { $responseHeaders['ETag'] = [string[]]@('"etag-1"','"etag-2"') }
    elseif ($global:mockEtagMode -eq 'missing') { }
    elseif ($global:mockEtagMode -eq 'invalid') { $responseHeaders['ETag'] = '"bad,etag"' }
    elseif ($global:mockEtagAsArray) { $responseHeaders['ETag'] = [string[]]@($global:mockEtag) }
    else { $responseHeaders['ETag'] = $global:mockEtag }
    $global:lastReadEtagType = if ($responseHeaders.ContainsKey('ETag')) { $responseHeaders['ETag'].GetType().FullName } else { $null }
    if ($global:mockEtagAsArray -and $global:mockEtagMode -eq 'single' -and $responseHeaders['ETag'] -isnot [string[]]) { throw 'ETag fixture is not a string array.' }
    return [PSCustomObject]@{ Headers = $responseHeaders; Content = $global:mockStateJson }
  }
  if ($Method -eq 'Put') {
    $global:lastWriteHeaders = $Headers.Clone()
    if ($global:writeFailureStatus -eq 'network') { throw 'simulated-provider-payload' }
    if ($null -ne $global:writeFailureStatus) { throw (New-MockStorageError $global:writeFailureStatus $global:writeFailureCode) }
    if ($global:conflictNextPut) { $global:conflictNextPut = $false; $global:mockEtag = '"concurrent-etag"'; throw (New-MockStorageError 412 'ConditionNotMet') }
    if ($Headers['If-Match'] -isnot [string]) { throw (New-MockStorageError 400 'InvalidHeaderValue') }
    if ($Headers['If-Match'] -cne $global:mockEtag) { throw (New-MockStorageError 412 'ConditionNotMet') }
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
$global:mockEtagAsArray = $true
$global:conflictNextPut = $true
Assert-StateThrows { & $stateScript -Action ready -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' @metadata } 'ETag precondition failed' 'ETag conflict'
if ($global:lastReadEtagType -cne 'System.String[]') { throw 'The ready regression fixture did not provide a string-array ETag.' }
$afterConflict = Get-MockState
if ($afterConflict.operation.status -cne 'in-progress' -or $afterConflict.current.version -cne 'v0.1.0' -or $global:lastWriteHeaders['If-Match'] -isnot [string] -or $global:lastWriteHeaders['If-Match'] -notlike '"etag-*"') { throw 'ETag conflict overwrote production state or lost scalar CAS protection.' }

$null = & $stateScript -Action ready -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' @metadata
if ($global:lastReadEtagType -cne 'System.String[]' -or $global:lastWriteHeaders['If-Match'] -isnot [string]) { throw 'Ready did not normalize the string-array ETag to a scalar If-Match header.' }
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
$null = & $stateScript -Action begin -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'abort-array-etag'
$httpFailures = @(
  @{ Status=401; Code='AuthenticationFailed' },
  @{ Status=403; Code='AuthorizationPermissionMismatch' },
  @{ Status=500; Code='ServerBusy' }
)
foreach ($failure in $httpFailures) {
  $global:writeFailureStatus = $failure.Status
  $global:writeFailureCode = $failure.Code
  $rejected = $false
  try { & $stateScript -Action abort -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'abort-array-etag' | Out-Null }
  catch {
    $rejected = $true
    if ($_.Exception.Message -notmatch "HTTP $($failure.Status)" -or $_.Exception.Message -notmatch [regex]::Escape($failure.Code) -or $_.Exception.Message -match 'simulated-provider-payload|Concurrent production state') { throw "HTTP $($failure.Status) diagnostics were unsafe or mislabeled." }
  }
  if (-not $rejected) { throw "Expected HTTP $($failure.Status) for abort." }
}
$global:writeFailureStatus = 403
$global:writeFailureCode = 'untrusted-provider-detail'
$rejected = $false
try { & $stateScript -Action abort -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'abort-array-etag' | Out-Null }
catch {
  $rejected = $true
  if ($_.Exception.Message -notmatch 'HTTP 403' -or $_.Exception.Message -match 'untrusted-provider-detail|simulated-provider-payload|Concurrent production state') { throw 'Untrusted storage diagnostics were leaked or mislabeled.' }
}
if (-not $rejected) { throw 'Expected untrusted HTTP failure for abort.' }
$failedAbort = Get-MockState
if ($failedAbort.operation.status -cne 'in-progress' -or $global:lastWriteHeaders['If-Match'] -isnot [string]) { throw 'Failed abort changed state or did not use scalar ETag.' }
$global:writeFailureStatus = $null
$global:writeFailureStatus = 'network'
$rejected = $false
try { & $stateScript -Action abort -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'abort-array-etag' | Out-Null }
catch {
  $rejected = $true
  if ($_.Exception.Message -notmatch 'inspect the state before retrying' -or $_.Exception.Message -match 'simulated-provider-payload|Concurrent production state') { throw 'Transport failure diagnostics were unsafe or mislabeled.' }
}
if (-not $rejected) { throw 'Expected transport failure for abort.' }
$global:writeFailureStatus = $null
$null = & $stateScript -Action abort -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'abort-array-etag'
if ($global:lastReadEtagType -cne 'System.String[]' -or $global:lastWriteHeaders['If-Match'] -isnot [string]) { throw 'Abort did not normalize the string-array ETag to a scalar If-Match header.' }
$aborted = Get-MockState
if ($aborted.operation -or $aborted.current.version -cne 'v0.1.0') { throw 'Array-header abort did not preserve release state while clearing the operation.' }
$writesBeforeBadEtag = $global:writeCount
foreach ($mode in @('missing','multiple','invalid')) {
  $global:mockEtagMode = $mode
  Assert-StateThrows { & $stateScript -Action read -StorageAccountName $storage[0] -ContainerName $storage[1] -BlobName $storage[2] -OperationId 'test-operation' } 'Could not read private production state' "invalid ETag mode $mode"
  if ($global:writeCount -ne $writesBeforeBadEtag) { throw "Invalid ETag mode $mode attempted to write state." }
}
if ($global:mockEtagMode -ne 'single') { $global:mockEtagMode = 'single' }
Write-Output 'Production state semantics passed: guarded begin, scalar ETag CAS, conflict without overwrite, safe HTTP diagnostics, pending release, atomic commit and interrupted rollback recovery.'
