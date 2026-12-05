$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$siteUrl = 'http://midhealth.clinic'

$dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCommand) {
  $dockerCliCandidates = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'),
    'C:\Program Files\Docker\Docker\resources\bin\docker.exe',
    'C:\Program Files (x86)\Docker\Docker\resources\bin\docker.exe'
  )
  $dockerCliPath = $dockerCliCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($dockerCliPath) {
    $env:PATH = (Split-Path -Parent $dockerCliPath) + ';' + $env:PATH
    $dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
  }
}
if (-not $dockerCommand) {
  throw 'Docker CLI not found. Install Docker Desktop once, then run start-midhealth.bat again.'
}

$desktopCandidates = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe'),
  'C:\Program Files\Docker\Docker\Docker Desktop.exe',
  'C:\Program Files (x86)\Docker\Docker\Docker Desktop.exe'
)
$desktopPath = $desktopCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1

$backendEnv = Join-Path $projectRoot 'backend\.env'
if (-not (Test-Path -LiteralPath $backendEnv)) {
  throw 'backend\.env is missing. Copy backend\.env.example to backend\.env and add the service settings.'
}

$credentialLine = Get-Content -LiteralPath $backendEnv | Where-Object { $_ -match '^\s*GOOGLE_APPLICATION_CREDENTIALS\s*=' } | Select-Object -First 1
if (-not $credentialLine) {
  throw 'GOOGLE_APPLICATION_CREDENTIALS is missing from backend\.env.'
}
$credentialPath = ($credentialLine -replace '^\s*GOOGLE_APPLICATION_CREDENTIALS\s*=', '').Trim().Trim([char]34).Trim([char]39)
if (-not $credentialPath) {
  throw 'GOOGLE_APPLICATION_CREDENTIALS must point to the Firebase service-account file.'
}
if (-not [IO.Path]::IsPathRooted($credentialPath)) {
  $credentialPath = Join-Path $projectRoot $credentialPath
}
if (-not (Test-Path -LiteralPath $credentialPath -PathType Leaf)) {
  throw 'The Firebase service-account file configured in backend\.env was not found.'
}
$env:GOOGLE_APPLICATION_CREDENTIALS = (Resolve-Path -LiteralPath $credentialPath).Path.Replace('\', '/')

try {
  & docker info *> $null
  $dockerReady = $LASTEXITCODE -eq 0
} catch {
  $dockerReady = $false
}

if (-not $dockerReady) {
  if (-not $desktopPath) {
    throw 'Docker Engine is stopped and Docker Desktop could not be found.'
  }
  Start-Process -FilePath $desktopPath -WindowStyle Hidden
  Write-Host 'Waiting for Docker Desktop to start...'
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    Start-Sleep -Seconds 2
    try {
      & docker info *> $null
      if ($LASTEXITCODE -eq 0) {
        $dockerReady = $true
        break
      }
    } catch { }
  }
}

if (-not $dockerReady) {
  throw 'Docker Desktop is not ready. Wait for it to show Running, then try again.'
}

Write-Host 'Building and starting MidHealth...'
& docker compose -f compose.yaml up -d --build --wait --wait-timeout 120
if ($LASTEXITCODE -ne 0) {
  throw 'Could not start MidHealth. Review the Docker error above.'
}

Write-Host 'Waiting for the website to respond...'
$siteReady = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  try {
    $response = Invoke-WebRequest -Uri "$siteUrl/api/health" -TimeoutSec 2 -UseBasicParsing
    $health = $response.Content | ConvertFrom-Json
    if ($response.StatusCode -eq 200 -and $health.service -eq 'midhealth-backend' -and $health.scheduleProposalsApi -ge 2) {
      $siteReady = $true
      break
    }
    $healthError = 'The server is using an older schedule proposal API. Check which service is listening at the site URL.'
  } catch {
    $healthError = $_.Exception.Message
  }
  Start-Sleep -Seconds 2
}
if (-not $siteReady) {
  throw "Could not reach $siteUrl. $healthError Check logs with docker compose logs midhealth."
}

Write-Host "MidHealth is running at $siteUrl"
Start-Process $siteUrl
