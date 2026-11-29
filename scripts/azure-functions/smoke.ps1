[CmdletBinding()]
param(
  [int]$Port = 7071,
  [string]$Image = "falta-gente-api-functions:smoke"
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$apiContainer = "falta-gente-functions-smoke-$([guid]::NewGuid().ToString('N'))"
$storageContainer = "falta-gente-azurite-smoke-$([guid]::NewGuid().ToString('N'))"
$databaseContainer = "falta-gente-postgis-smoke-$([guid]::NewGuid().ToString('N'))"
$storageName = "devstoreaccount1"
$storageKey = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw=="
$storageConnection = "DefaultEndpointsProtocol=http;AccountName=$storageName;AccountKey=$storageKey;BlobEndpoint=http://azurite:10000/$storageName;QueueEndpoint=http://azurite:10001/$storageName;TableEndpoint=http://azurite:10002/$storageName;"
$databaseUrl = "postgresql://local:local@postgres:5432/falta_gente_local?schema=public"

Push-Location $repoRoot
try {
  docker build --file apps/api/Dockerfile.functions --target smoke --tag $Image .
  if ($LASTEXITCODE -ne 0) { throw "Docker build failed with exit code $LASTEXITCODE" }
  docker network create $apiContainer | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not create smoke network" }
  docker run --detach --name $storageContainer --network $apiContainer --network-alias azurite mcr.microsoft.com/azure-storage/azurite:3.35.0 azurite --blobHost 0.0.0.0 --queueHost 0.0.0.0 --tableHost 0.0.0.0 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not start Azurite" }
  docker run --detach --name $databaseContainer --network $apiContainer --network-alias postgres `
    -e "POSTGRES_USER=local" -e "POSTGRES_PASSWORD=local" -e "POSTGRES_DB=falta_gente_local" `
    postgis/postgis:17-3.5-alpine | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not start ephemeral PostGIS" }

  $databaseDeadline = (Get-Date).AddMinutes(2)
  do {
    Start-Sleep -Seconds 2
    docker exec $databaseContainer pg_isready -h 127.0.0.1 -U local -d falta_gente_local 2>$null | Out-Null
    $databaseReady = $LASTEXITCODE -eq 0
  } while (-not $databaseReady -and (Get-Date) -lt $databaseDeadline)
  if (-not $databaseReady) {
    docker logs $databaseContainer 2>&1
    throw "Ephemeral PostGIS did not become ready"
  }
  docker exec $databaseContainer psql -h 127.0.0.1 -U local -d falta_gente_local -tAc "SELECT 1" | Out-Null
  if ($LASTEXITCODE -ne 0) {
    docker logs $databaseContainer 2>&1
    throw "Ephemeral PostGIS readiness probe failed"
  }
  $connectProbe = 'const {createRequire}=await import("node:module"); const require=createRequire(process.cwd()+"/apps/api/package.json"); const {PrismaClient}=require("@prisma/client"); const prisma=new PrismaClient(); await prisma.$queryRaw`SELECT 1`; await prisma.$disconnect();'
  $probeEncoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($connectProbe))
  $probeScript = "await import('data:text/javascript;base64,$probeEncoded')"
  docker run --rm --network $apiContainer -e "DATABASE_URL=$databaseUrl" --entrypoint node $Image --input-type=module -e $probeScript | Out-Null
  if ($LASTEXITCODE -ne 0) {
    docker logs $databaseContainer 2>&1
    throw "Prisma could not connect to ephemeral PostGIS from the Functions network"
  }
  docker run --rm --network $apiContainer -e "DATABASE_URL=$databaseUrl" --entrypoint node $Image `
    apps/api/node_modules/prisma/build/index.js migrate deploy --schema apps/api/prisma/schema.prisma | Out-Null
  if ($LASTEXITCODE -ne 0) {
    docker logs $databaseContainer 2>&1
    throw "Could not apply API migrations to ephemeral PostGIS"
  }
  $migrationCheckSql = 'SELECT count(*) FROM "_prisma_migrations" WHERE "migration_name"=''202611270002_atomic_throttling'' AND "finished_at" IS NOT NULL'
  $throttleMigrationCount = docker exec $databaseContainer psql -h 127.0.0.1 -U local -d falta_gente_local -tAc $migrationCheckSql | Out-String
  if ($LASTEXITCODE -ne 0 -or [int]$throttleMigrationCount.Trim() -lt 1) {
    throw "Latest shared throttling migration was not applied in the smoke database"
  }

  docker run --detach --name $apiContainer --network $apiContainer -p "127.0.0.1:${Port}:80" `
    -e "AzureWebJobsStorage=$storageConnection" `
    -e "FUNCTIONS_REQUEST_BODY_SIZE_LIMIT=102400" `
    -e "NODE_ENV=development" `
    -e "FALTA_GENTE_RUNTIME=azure-functions" `
    -e "AzureFunctionsJobHost__logging__console__isEnabled=true" `
    -e "AzureFunctionsJobHost__logging__logLevel__default=Information" `
    -e "AzureFunctionsJobHost__logging__logLevel__Host.Results=Information" `
    -e "CORS_ORIGINS=http://localhost:3000" `
    -e "FRONTEND_URL=http://localhost:3000" `
    -e "DATABASE_URL=$databaseUrl" `
    -e "JWT_SECRET=smoke-only-local-placeholder-secret" `
    -e "CSRF_SECRET=smoke-only-another-local-placeholder" `
    -e "BREVO_API_KEY=smoke-placeholder" `
    -e "EMAIL_FROM=local@example.invalid" $Image | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not start Functions host" }

  $deadline = (Get-Date).AddMinutes(2)
  $healthPassed = $false
  $timerPassed = $false
  do {
    Start-Sleep -Seconds 2
    try {
      $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3
      if ($response.StatusCode -eq 200) { $healthPassed = $true }
    } catch {
      if ((Get-Date) -ge $deadline) { throw }
    }
    $logs = docker logs $apiContainer 2>&1 | Out-String
    if ($logs -match 'Executed ''Functions\.falta-gente-waitlist-expiration''.*Succeeded') { $timerPassed = $true }
    if ($healthPassed -and $timerPassed) {
      Write-Output "Functions package smoke passed: extracted zip returned /health 200 and the Timer trigger completed successfully"
      return
    }
  } while ((Get-Date) -lt $deadline)
  throw "Functions smoke timed out before /health and Timer trigger both passed. Container logs: docker logs $apiContainer"
}
catch {
  Write-Output "Functions smoke failed. API container logs follow when available."
  docker logs $apiContainer 2>&1 | Out-String | Write-Output
  throw
}
finally {
  docker rm --force $apiContainer 2>$null | Out-Null
  docker rm --force $storageContainer 2>$null | Out-Null
  docker rm --force $databaseContainer 2>$null | Out-Null
  docker network rm $apiContainer 2>$null | Out-Null
  Pop-Location
}
