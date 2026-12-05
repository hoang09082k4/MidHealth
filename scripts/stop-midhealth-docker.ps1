$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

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
  throw 'Docker CLI not found.'
}

& docker compose -f compose.yaml down
if ($LASTEXITCODE -ne 0) {
  throw 'Could not stop the MidHealth container.'
}
Write-Host 'MidHealth stopped. Supabase data was not changed.'
