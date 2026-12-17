$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$certFile = Join-Path $repoRoot "certs\biteway-lan.pem"
$keyFile = Join-Path $repoRoot "certs\biteway-lan-key.pem"
$rootCaFile = Join-Path $repoRoot "certs\biteway-rootCA.crt"

if (!(Test-Path $certFile) -or !(Test-Path $keyFile)) {
  Write-Error "Missing TLS certificate files in $repoRoot\certs. Run mkcert first."
  exit 1
}

Write-Host "Starting BiteWay HTTPS LAN development servers..." -ForegroundColor Cyan
Write-Host "  Frontend: https://192.168.18.182:3000" -ForegroundColor Green
Write-Host "  Backend : https://192.168.18.182:4000" -ForegroundColor Green
Write-Host "  Root CA : $rootCaFile" -ForegroundColor Yellow

$backendCmd = "Set-Location '$repoRoot\backend'; npm run dev:https"
$frontendCmd = "Set-Location '$repoRoot\frontend'; `$env:NEXT_PUBLIC_API_BASE_URL='https://192.168.18.182:4000'; `$env:NEXT_PUBLIC_API_URL='https://192.168.18.182:4000'; npm run dev:https"

Start-Process powershell -ArgumentList "-NoExit", "-Command", $backendCmd | Out-Null
Start-Process powershell -ArgumentList "-NoExit", "-Command", $frontendCmd | Out-Null
