<#
.SYNOPSIS
  Starts Rumble Radar on this PC: the app (port 38471) and the worker (port 8080), each in its own window.

.PARAMETER Voice
  Also start the voice-cloning sidecar (port 8095) in a third window, if voice-py\.venv exists.

.PARAMETER NoBrowser
  Do not open http://localhost:38471.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1
#>
param(
  [switch]$Voice,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Continue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

function Test-Port([string]$hostName, [int]$port, [int]$timeoutMs = 1500) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $async = $client.BeginConnect($hostName, $port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne($timeoutMs, $false)) { return $false }
    $client.EndConnect($async)
    return $client.Connected
  } catch { return $false } finally { $client.Close() }
}

if (-not (Test-Path (Join-Path $RepoRoot ".env"))) {
  Write-Host "No .env yet. Run first:  powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path (Join-Path $RepoRoot "node_modules\next\dist\bin\next"))) {
  Write-Host "Dependencies are missing. Run first:  powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1" -ForegroundColor Red
  exit 1
}
if (-not (Test-Port "127.0.0.1" 54329)) {
  Write-Host "Postgres is not answering on port 54329. Run scripts\setup-windows.ps1 once; it starts the portable Postgres." -ForegroundColor Yellow
}

$appCmd    = "Set-Location '$RepoRoot'; `$Host.UI.RawUI.WindowTitle = 'Rumble Radar - app :38471'; node node_modules\next\dist\bin\next dev -p 38471"
$workerCmd = "Set-Location '$RepoRoot'; `$Host.UI.RawUI.WindowTitle = 'Rumble Radar - worker :8080'; node node_modules\tsx\dist\cli.mjs scripts\worker.ts"

if (Test-Port "127.0.0.1" 38471) {
  Write-Host "App already running on port 38471 (left alone)."
} else {
  Start-Process powershell -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $appCmd) | Out-Null
  Write-Host "Started the app window (port 38471)."
}
if (Test-Port "127.0.0.1" 8080) {
  Write-Host "Worker already running on port 8080 (left alone)."
} else {
  Start-Process powershell -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $workerCmd) | Out-Null
  Write-Host "Started the worker window (port 8080)."
}

if ($Voice) {
  $venvPython = Join-Path $RepoRoot "voice-py\.venv\Scripts\python.exe"
  if (-not (Test-Path $venvPython)) {
    Write-Host "voice-py\.venv not found, so the voice sidecar was not started. Run scripts\setup-windows.ps1 with Python 3.10/3.11 installed." -ForegroundColor Yellow
  } elseif (Test-Port "127.0.0.1" 8095) {
    Write-Host "Voice sidecar already running on port 8095 (left alone)."
  } else {
    $voiceCmd = "Set-Location '$RepoRoot'; `$Host.UI.RawUI.WindowTitle = 'Rumble Radar - voice :8095'; & '$venvPython' voice-py\server.py"
    Start-Process powershell -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $voiceCmd) | Out-Null
    Write-Host "Started the voice sidecar window (port 8095)."
  }
}

if (-not $NoBrowser) {
  Start-Sleep -Seconds 6
  Start-Process "http://localhost:38471"
}
Write-Host "Open http://localhost:38471  (close the windows to stop)."
