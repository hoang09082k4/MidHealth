$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

$dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCommand) {
  $dockerCliCandidates = @(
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
  Start-Process -FilePath $desktopPath
  Write-Host 'Waiting for Docker Desktop to start...'
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    Start-Sleep -Seconds 2
    & docker info *> $null
    if ($LASTEXITCODE -eq 0) {
      $dockerReady = $true
      break
    }
  }
}

if (-not $dockerReady) {
  throw 'Docker Desktop is not ready. Wait for it to show Running, then try again.'
}

Write-Host 'Building and starting the MidHealth container...'
& docker compose -f compose.yaml up -d --build
if ($LASTEXITCODE -ne 0) {
  throw 'Could not start the MidHealth container. Review the Docker error above.'
}

Write-Host 'Waiting for the website to respond...'
$siteReady = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  try {
    $response = Invoke-WebRequest -Uri 'http://localhost:4001/api/health' -TimeoutSec 2 -UseBasicParsing
    if ($response.StatusCode -eq 200) {
      $siteReady = $true
      break
    }
  } catch { }
  Start-Sleep -Seconds 2
}
if (-not $siteReady) {
  throw 'Container started but the website did not respond at http://localhost:4001. Check logs with docker compose logs midhealth.'
}

Write-Host 'MidHealth is running at http://localhost:4001'
Start-Process 'http://localhost:4001'
