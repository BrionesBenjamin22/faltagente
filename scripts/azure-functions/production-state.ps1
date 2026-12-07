[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('begin','ready','commit','rollback','abort','read')][string]$Action,
  [Parameter(Mandatory)][string]$StorageAccountName,
  [Parameter(Mandatory)][string]$ContainerName,
  [Parameter(Mandatory)][string]$BlobName,
  [Parameter(Mandatory)][string]$OperationId,
  [switch]$AllowMissing,
  [switch]$AllowInProgress,
  [string]$Version,
  [string]$BaseReleaseTag = '',
  [string]$Commit,
  [string]$ApiPackageBlob,
  [string]$ApiPackageSha256,
  [string]$CiRunId,
  [string]$AzureDeploymentId,
  [string]$VercelDeploymentId,
  [string]$VercelDeploymentUrl
)
$ErrorActionPreference = 'Stop'
if ($StorageAccountName -notmatch '^[a-z0-9]{3,24}$' -or $ContainerName -notmatch '^[a-z0-9-]{3,63}$' -or $BlobName -notmatch '^[a-zA-Z0-9._/-]{1,200}$' -or $BlobName.Contains('..')) {
  throw 'Private production state blob target is invalid.'
}
if ($Action -in @('begin','commit','rollback') -and $OperationId -notmatch '^[A-Za-z0-9._:-]{1,200}$') { throw 'Production state operation ID is invalid.' }
$token = $null
$temp = Join-Path ([IO.Path]::GetTempPath()) ('falta-gente-production-state-' + [guid]::NewGuid().ToString('N') + '.json')
$url = "https://$StorageAccountName.blob.core.windows.net/$ContainerName/$BlobName"
try {
  $token = (& az account get-access-token --resource 'https://storage.azure.com' --query accessToken -o tsv 2>$null | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($token)) { throw 'Could not acquire the scoped Azure Storage token.' }
  $headers = @{ Authorization = "Bearer $token"; 'x-ms-version' = '2023-11-03'; 'x-ms-date' = [DateTime]::UtcNow.ToString('R') }
  $current = $null; $etag = $null
  try {
    $download = Invoke-WebRequest -Method Get -Uri $url -Headers $headers -UseBasicParsing
    $etagValues = @($download.Headers['ETag'])
    if ($etagValues.Count -ne 1 -or $etagValues[0] -isnot [string] -or $etagValues[0] -notmatch '^"[^"\r\n,]+"$') {
      throw 'Production state blob returned a missing or invalid ETag.'
    }
    $etag = $etagValues[0]
    $current = $download.Content | ConvertFrom-Json
  } catch {
    $responseProperty = $_.Exception.PSObject.Properties['Response']
    $response = if ($responseProperty) { $responseProperty.Value } else { $null }
    $statusProperty = if ($response) { $response.PSObject.Properties['StatusCode'] } else { $null }
    $statusCode = $null
    if ($statusProperty) { try { $statusCode = [int]$statusProperty.Value } catch { $statusCode = $null } }
    if ($statusCode -eq 404) { $current = $null }
    else { throw 'Could not read private production state; response suppressed.' }
  }
  if ($Action -eq 'read') {
    if ($null -eq $current -and $AllowMissing) { Write-Output '{}'; return }
    if ($null -eq $current) { throw 'Production deployment state has not been initialized.' }
    if ($current.operation -and $current.operation.status -in @('in-progress','release-pending') -and -not $AllowInProgress) { throw 'An interrupted production operation must be recovered before another is accepted.' }
    Write-Output ($current | ConvertTo-Json -Depth 8 -Compress)
    return
  }
  if ($Action -eq 'begin') {
    if ($null -ne $current -and $current.operation -and $current.operation.status -in @('in-progress','release-pending')) { throw 'An interrupted production operation must be recovered before another is accepted.' }
    $next = [ordered]@{ schemaVersion = 1; priorPrevious = $current.previous; previous = $current.current; current = $current.current; operation = [ordered]@{ id = $OperationId; status = 'in-progress'; startedAt = [DateTimeOffset]::UtcNow.ToString('o') } }
  } else {
    if ($null -eq $current -or $null -eq $current.operation -or $current.operation.id -cne $OperationId) { throw 'The production operation ID does not match the active state record.' }
    if ($Action -eq 'ready') {
      if ($current.operation.status -cne 'in-progress') { throw 'Only an in-progress rollout can enter release-pending state.' }
      foreach ($value in @($Version,$Commit,$ApiPackageBlob,$ApiPackageSha256,$CiRunId,$AzureDeploymentId,$VercelDeploymentId,$VercelDeploymentUrl)) {
        if ([string]::IsNullOrWhiteSpace($value)) { throw 'Release-pending state requires complete deployment and CI metadata.' }
      }
      if ($Commit -notmatch '^[0-9a-f]{40}$' -or $ApiPackageSha256 -notmatch '^[0-9a-f]{64}$' -or $CiRunId -notmatch '^\d+$') { throw 'Release-pending provenance is invalid.' }
      $nextCurrent = [ordered]@{ version=$Version; baseReleaseTag=$BaseReleaseTag; commit=$Commit; ciRunId=$CiRunId; apiPackageBlob=$ApiPackageBlob; apiPackageSha256=$ApiPackageSha256; azureDeploymentId=$AzureDeploymentId; vercelDeploymentId=$VercelDeploymentId; vercelDeploymentUrl=$VercelDeploymentUrl; completedAt=[DateTimeOffset]::UtcNow.ToString('o'); releaseStatus='pending' }
      $next = [ordered]@{ schemaVersion=1; priorPrevious=$current.priorPrevious; previous=$current.previous; current=$nextCurrent; operation=[ordered]@{ id=$OperationId; status='release-pending'; startedAt=$current.operation.startedAt; releaseTag=$Version; baseReleaseTag=$BaseReleaseTag } }
    } elseif ($Action -eq 'commit') {
      if ($current.operation.status -eq 'release-pending') {
        if ($current.current.version -cne $Version -or $current.current.commit -cne $Commit -or $current.current.apiPackageBlob -cne $ApiPackageBlob -or $current.current.apiPackageSha256 -cne $ApiPackageSha256 -or $current.current.azureDeploymentId -cne $AzureDeploymentId -or $current.current.vercelDeploymentId -cne $VercelDeploymentId -or $current.current.vercelDeploymentUrl -cne $VercelDeploymentUrl) { throw 'Published release metadata does not match the pending production record.' }
        $current.current.releaseStatus = 'published'
        $next = [ordered]@{ schemaVersion=1; priorPrevious=$current.priorPrevious; previous=$current.previous; current=$current.current; operation=$null }
      } elseif ($current.operation.status -eq 'in-progress') {
        foreach ($value in @($Version,$Commit,$ApiPackageBlob,$ApiPackageSha256,$CiRunId,$AzureDeploymentId,$VercelDeploymentId,$VercelDeploymentUrl)) {
          if ([string]::IsNullOrWhiteSpace($value)) { throw 'Production state commit requires complete deployment metadata.' }
        }
        if ($ApiPackageSha256 -notmatch '^[0-9a-f]{64}$' -or $Commit -notmatch '^[0-9a-f]{40}$' -or $CiRunId -notmatch '^\d+$') { throw 'Production state provenance is invalid.' }
        $next = [ordered]@{ schemaVersion = 1; priorPrevious=$current.priorPrevious; previous = $current.previous; current = [ordered]@{ version=$Version; baseReleaseTag=$BaseReleaseTag; commit=$Commit; ciRunId=$CiRunId; apiPackageBlob=$ApiPackageBlob; apiPackageSha256=$ApiPackageSha256; azureDeploymentId=$AzureDeploymentId; vercelDeploymentId=$VercelDeploymentId; vercelDeploymentUrl=$VercelDeploymentUrl; completedAt=[DateTimeOffset]::UtcNow.ToString('o'); releaseStatus='published' }; operation = $null }
      } else { throw 'Production state is not ready to commit a release.' }
    } elseif ($current.operation.status -cne 'in-progress') {
      throw 'Only an in-progress operation can be rolled back or aborted.'
    }
    if ($Action -eq 'abort') {
      $next = [ordered]@{ schemaVersion = 1; priorPrevious=$current.priorPrevious; previous = $current.previous; current = $current.current; operation = $null }
    } elseif ($Action -eq 'rollback') {
      if ($null -eq $current.previous) { throw 'No previous production version is recorded for rollback.' }
      if ($Version -and $Version -cne $current.previous.version) { throw 'Recovery target does not match the recorded prior production version.' }
      $restored = $current.previous
      if ($Commit) { $restored.commit = $Commit }
      if ($CiRunId) { $restored.ciRunId = $CiRunId }
      if ($ApiPackageBlob) { $restored.apiPackageBlob = $ApiPackageBlob }
      if ($ApiPackageSha256) { $restored.apiPackageSha256 = $ApiPackageSha256 }
      if ($AzureDeploymentId) { $restored.azureDeploymentId = $AzureDeploymentId }
      if ($VercelDeploymentId) { $restored.vercelDeploymentId = $VercelDeploymentId }
      if ($VercelDeploymentUrl) { $restored.vercelDeploymentUrl = $VercelDeploymentUrl }
      $next = [ordered]@{ schemaVersion = 1; previous = $current.priorPrevious; current = $restored; operation = $null }
    }
  }
  [IO.File]::WriteAllText($temp, ($next | ConvertTo-Json -Depth 8 -Compress), [Text.UTF8Encoding]::new($false))
  $writeHeaders = @{ Authorization = "Bearer $token"; 'x-ms-version' = '2023-11-03'; 'x-ms-date' = [DateTime]::UtcNow.ToString('R'); 'x-ms-blob-type' = 'BlockBlob'; 'Content-Type' = 'application/json' }
  if ($etag) { $writeHeaders['If-Match'] = $etag } else { $writeHeaders['If-None-Match'] = '*' }
  try { $saved = Invoke-WebRequest -Method Put -Uri $url -Headers $writeHeaders -InFile $temp -UseBasicParsing }
  catch {
    $responseProperty = $_.Exception.PSObject.Properties['Response']
    $response = if ($responseProperty) { $responseProperty.Value } else { $null }
    $statusCode = $null
    $statusProperty = if ($response) { $response.PSObject.Properties['StatusCode'] } else { $null }
    if ($statusProperty) { try { $statusCode = [int]$statusProperty.Value } catch { $statusCode = $null } }
    if ($statusCode -eq 412) { throw 'Production state ETag precondition failed; no overwrite was confirmed.' }
    if ($null -ne $statusCode) {
      $storageErrorCode = $null
      $headersProperty = $response.PSObject.Properties['Headers']
      if ($headersProperty -and $headersProperty.Value) {
        try {
          $errorCodes = @($headersProperty.Value['x-ms-error-code'])
          $knownErrorCodes = @('AuthenticationFailed','AuthorizationFailure','AuthorizationPermissionMismatch','BlobNotFound','ConditionNotMet','ContainerNotFound','InvalidAuthenticationInfo','InvalidHeaderValue','MissingRequiredHeader','OperationTimedOut','ResourceNotFound','ServerBusy')
          if ($errorCodes.Count -eq 1 -and $errorCodes[0] -is [string] -and $errorCodes[0] -in $knownErrorCodes) { $storageErrorCode = $errorCodes[0] }
        } catch { $storageErrorCode = $null }
      }
      if ($storageErrorCode) { throw "Azure Storage rejected the production state write (HTTP $statusCode, $storageErrorCode)." }
      throw "Azure Storage rejected the production state write (HTTP $statusCode)."
    }
    throw 'Could not confirm the production state write; inspect the state before retrying.'
  }
  if ([int]$saved.StatusCode -notin @(200,201)) { throw 'Production state write did not complete.' }
  Write-Output 'Production state updated using conditional ETag validation.'
} finally {
  $token = $null
  if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
}
