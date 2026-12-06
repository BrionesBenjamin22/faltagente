[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ApiOrigin,
  [Parameter(Mandatory)][string]$FrontendOrigin,
  [Parameter(Mandatory)][string]$ApplicationInsightsName,
  [Parameter(Mandatory)][string]$ResourceGroup,
  [Parameter(Mandatory)][string]$SubscriptionId,
  [int]$ObservationMinutes = 10,
  [int]$IntervalSeconds = 30
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
if ($ObservationMinutes -ne 10 -or $IntervalSeconds -ne 30) { throw 'Production observation is fixed at ten minutes with thirty-second checks.' }
if ($ApplicationInsightsName -notmatch '^[a-zA-Z0-9-]{1,260}$') { throw 'Application Insights target is invalid.' }
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$deadline = [DateTimeOffset]::UtcNow.AddMinutes($ObservationMinutes)
$timerDeadline = [DateTimeOffset]::UtcNow.AddMinutes(5)
$failed = 0
$lastTimerSuccess = $null
$failureCount = 0
$query = "traces | where timestamp > ago(5m) and message contains 'Functions.falta-gente-waitlist-expiration' and message contains 'Succeeded' | top 1 by timestamp desc | project timestamp"
while ([DateTimeOffset]::UtcNow -lt $deadline) {
  $healthy = $false
  try {
    $env:SMOKE_API_ORIGIN = $ApiOrigin
    $env:SMOKE_FRONTEND_ORIGIN = $FrontendOrigin
    & node (Join-Path $repoRoot 'scripts/release/production-smoke.mjs') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Smoke check failed.' }
    $healthy = $true
    $failureCount = 0
  } catch {
    $failureCount++
    if ($failureCount -ge 3) { throw 'Three production smoke checks failed consecutively; start coordinated rollback.' }
  }
  try {
    $result = Invoke-ApplicationInsightsQuery $ApplicationInsightsName $ResourceGroup $SubscriptionId $query
    $rows = @($result.tables[0].rows)
    if ($rows.Count -gt 0) { $lastTimerSuccess = [DateTimeOffset]::Parse([string]$rows[0][0]) }
  } catch { throw 'Timer trigger health could not be verified; start coordinated rollback.' }
  if ($null -eq $lastTimerSuccess -or $lastTimerSuccess -lt [DateTimeOffset]::UtcNow.AddMinutes(-5)) {
    if ([DateTimeOffset]::UtcNow -ge $timerDeadline) { throw 'No successful waitlist-expiration timer execution was observed within five minutes; start coordinated rollback.' }
  }
  if ([DateTimeOffset]::UtcNow -lt $deadline) { Start-Sleep -Seconds $IntervalSeconds }
}
Write-Output 'Production smoke passed for ten minutes; timer trigger reported a successful run within each five-minute window.'
