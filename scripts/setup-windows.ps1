<#
.SYNOPSIS
  One-shot, repeatable setup of Rumble Radar on a Windows PC (PowerShell 5.1) with your OWN local Postgres.

.DESCRIPTION
  Safe to run again and again. In order it:
    1. checks git, node and ffmpeg
    2. git fetch + checkout of the branch
    3. npm install
    4. creates .env from .env.example if missing (asks only for values that are missing, never prints secrets)
    5. starts the portable Postgres when it is found but not running
    6. prisma migrate deploy, then prisma generate
    7. creates voice-py\.venv and installs Chatterbox (only when Python 3.10 or 3.11 exists)
    8. prints the commands to start the app and the worker

  npx is broken on this PC, so every tool is called as: node node_modules\...

.PARAMETER Branch
  Branch to check out. Default: integration/rumble-radar-complete

.PARAMETER SkipGit
  Do not fetch/checkout/pull.

.PARAMETER SkipVoice
  Do not create the voice-py venv.

.PARAMETER NoPrompt
  Never ask questions (for unattended runs). Missing optional keys are left empty.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1
#>
param(
  [string]$Branch = "integration/rumble-radar-complete",
  [switch]$SkipGit,
  [switch]$SkipVoice,
  [switch]$NoPrompt
)

# Native commands are checked through $LASTEXITCODE, so do not stop on stderr text (PowerShell 5 quirk).
$ErrorActionPreference = "Continue"
$script:Warnings = New-Object System.Collections.ArrayList

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

function Say([string]$text)  { Write-Host $text }
function Step([string]$text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Ok([string]$text)   { Write-Host "   OK    $text" -ForegroundColor Green }
function Note([string]$text) { Write-Host "   NOTE  $text" -ForegroundColor Yellow; [void]$script:Warnings.Add($text) }
function Fail([string]$text) { Write-Host ""; Write-Host "   STOP  $text" -ForegroundColor Red; exit 1 }

function Test-Command([string]$name) {
  return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

function Test-Port([string]$hostName, [int]$port, [int]$timeoutMs = 1500) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $async = $client.BeginConnect($hostName, $port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne($timeoutMs, $false)) { return $false }
    $client.EndConnect($async)
    return $client.Connected
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

# ---- .env helpers (never print values) -----------------------------------
$EnvFile = Join-Path $RepoRoot ".env"

function Read-EnvValue([string]$key) {
  if (-not (Test-Path $EnvFile)) { return "" }
  foreach ($line in [System.IO.File]::ReadAllLines($EnvFile)) {
    if ($line -match ('^\s*' + [regex]::Escape($key) + '\s*=\s*(.*)$')) {
      $v = $Matches[1].Trim()
      if ($v.Length -ge 2 -and $v.StartsWith('"') -and $v.EndsWith('"')) { $v = $v.Substring(1, $v.Length - 2) }
      return $v
    }
  }
  return ""
}

function Write-EnvValue([string]$key, [string]$value) {
  $lines = New-Object System.Collections.ArrayList
  foreach ($l in [System.IO.File]::ReadAllLines($EnvFile)) { [void]$lines.Add($l) }
  $done = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match ('^\s*' + [regex]::Escape($key) + '\s*=')) {
      $lines[$i] = $key + '="' + $value + '"'
      $done = $true
      break
    }
  }
  if (-not $done) { [void]$lines.Add($key + '="' + $value + '"') }
  # UTF-8 without BOM so dotenv and Prisma read the first line correctly.
  [System.IO.File]::WriteAllLines($EnvFile, [string[]]$lines.ToArray(), (New-Object System.Text.UTF8Encoding($false)))
}

function Read-Secret([string]$label) {
  $secure = Read-Host -Prompt $label -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function New-Token {
  $bytes = New-Object byte[] 32
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  $rng.GetBytes($bytes)
  $rng.Dispose()
  return (($bytes | ForEach-Object { $_.ToString("x2") }) -join "")
}

# ===========================================================================
Step "1/8 Checking tools"
if (-not (Test-Command "git"))  { Fail "git is missing. Install it:  winget install --id Git.Git -e" }
Ok ("git " + ((& git --version) -replace "git version ", ""))
if (-not (Test-Command "node")) { Fail "Node.js is missing. Install it:  winget install --id OpenJS.NodeJS.LTS -e   (then reopen PowerShell)" }
$nodeVersion = (& node --version).Trim()
$nodeMajor = [int](($nodeVersion -replace "^v", "").Split(".")[0])
if ($nodeMajor -lt 20) { Fail "Node $nodeVersion is too old. Rumble Radar needs Node 20 or newer:  winget install --id OpenJS.NodeJS.LTS -e" }
Ok "node $nodeVersion"
if (Test-Command "ffmpeg") {
  Ok "ffmpeg found"
} else {
  Note "ffmpeg is missing. Videos cannot render without it. Run this, then close and reopen PowerShell:  winget install --id Gyan.FFmpeg -e"
}
if (-not (Test-Command "npm")) { Fail "npm was not found next to node. Reinstall Node.js." }

# ===========================================================================
Step "2/8 Getting the code ($Branch)"
if ($SkipGit) {
  Ok "skipped (-SkipGit)"
} elseif (-not (Test-Path (Join-Path $RepoRoot ".git"))) {
  Note "This folder is not a git repository. Skipping fetch/checkout."
} else {
  & git fetch origin
  if ($LASTEXITCODE -ne 0) { Note "git fetch failed (offline?). Continuing with the code already here." }
  $current = (& git rev-parse --abbrev-ref HEAD).Trim()
  $dirty = (& git status --porcelain --untracked-files=no) -join ""
  if ($current -eq $Branch) {
    Ok "already on $Branch"
  } elseif ($dirty) {
    Note "You have uncommitted changes, so I did not switch from '$current' to '$Branch'. Commit or stash them, then run this again."
  } else {
    & git rev-parse --verify --quiet ("refs/heads/" + $Branch) | Out-Null
    if ($LASTEXITCODE -eq 0) {
      & git checkout $Branch
    } else {
      & git checkout -B $Branch ("origin/" + $Branch)
    }
    if ($LASTEXITCODE -ne 0) { Fail "Could not check out $Branch. Is it pushed to GitHub?" }
    Ok "on $Branch"
  }
  $current = (& git rev-parse --abbrev-ref HEAD).Trim()
  if ($current -eq $Branch -and -not $dirty) {
    & git pull --ff-only origin $Branch
    if ($LASTEXITCODE -ne 0) { Note "git pull --ff-only did not fast-forward. Your local branch has its own commits; leaving it alone." }
  }
  Ok ("at " + (& git rev-parse --short HEAD).Trim())
}

# ===========================================================================
Step "3/8 npm install"
& npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Fail "npm install failed. Read the error above." }
Ok "dependencies installed"

# ===========================================================================
Step "4/8 .env"
$defaultDb = "postgresql://radar:radar@127.0.0.1:54329/radar"
if (-not (Test-Path $EnvFile)) {
  $example = Join-Path $RepoRoot ".env.example"
  if (-not (Test-Path $example)) { Fail ".env.example is missing, cannot create .env." }
  Copy-Item $example $EnvFile
  Ok "created .env from .env.example"
} else {
  Ok ".env already exists (kept)"
}

$dbUrl = Read-EnvValue "DATABASE_URL"
if (-not $dbUrl) {
  if ($NoPrompt) {
    $dbUrl = $defaultDb
  } else {
    $answer = Read-Host -Prompt "DATABASE_URL for your local Postgres [Enter = $defaultDb]"
    if ($answer.Trim()) { $dbUrl = $answer.Trim() } else { $dbUrl = $defaultDb }
  }
  Write-EnvValue "DATABASE_URL" $dbUrl
  Ok "DATABASE_URL set (local Postgres)"
} else {
  Ok "DATABASE_URL already set"
}

$workerToken = Read-EnvValue "WORKER_API_TOKEN"
if ((-not $workerToken) -or ($workerToken -eq "change-me")) {
  Write-EnvValue "WORKER_API_TOKEN" (New-Token)
  Ok "WORKER_API_TOKEN generated (not shown)"
} else {
  Ok "WORKER_API_TOKEN already set"
}
if (-not (Read-EnvValue "WORKER_URL")) { Write-EnvValue "WORKER_URL" "http://127.0.0.1:8080"; Ok "WORKER_URL set" }
if (-not (Read-EnvValue "WORKER_PORT")) { Write-EnvValue "WORKER_PORT" "8080" }

# Optional key for the talking-anchor avatar. Only asked when empty. Enter skips it.
if ((-not (Read-EnvValue "FAL_KEY")) -and (-not $NoPrompt)) {
  Say "   Optional: FAL_KEY (fal.ai) turns your photo into a talking anchor. Nothing is billed until you approve a render."
  $fal = Read-Secret "FAL_KEY [Enter to skip]"
  if ($fal.Trim()) { Write-EnvValue "FAL_KEY" $fal.Trim(); Ok "FAL_KEY saved (not shown)" } else { Say "   FAL_KEY skipped. The free puppet avatar will be used." }
  $fal = $null
}

# Keep generated folders and secrets out of git (the folders are already in .gitignore).
foreach ($dir in @("secrets", "data\renders")) {
  $p = Join-Path $RepoRoot $dir
  if (-not (Test-Path $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
}

# ===========================================================================
Step "5/8 Postgres (your own database)"
$dbHost = "127.0.0.1"
$dbPort = 54329
if ($dbUrl -match '@([^:/@]+):(\d+)/') { $dbHost = $Matches[1]; $dbPort = [int]$Matches[2] }
elseif ($dbUrl -match '@([^:/@]+)/')   { $dbHost = $Matches[1]; $dbPort = 5432 }
if (@("localhost", "127.0.0.1", "::1") -notcontains $dbHost) {
  Note "DATABASE_URL points at $dbHost, not this PC. If that is Supabase or a cloud DB that is fine; skipping the local Postgres start."
} elseif (Test-Port "127.0.0.1" $dbPort) {
  Ok "Postgres is already running on port $dbPort"
} else {
  Say "   Postgres is not answering on port $dbPort. Looking for the portable install..."
  $roots = New-Object System.Collections.ArrayList
  if ($env:PG_BIN) { [void]$roots.Add($env:PG_BIN) }
  foreach ($candidate in @(
      "C:\Rumble-Video-tool\pgsql\bin",
      "C:\Rumble-Video-tool\postgres\bin",
      "C:\Rumble-Video-tool\Reseach-tool\pgsql\bin",
      "C:\Rumble-Video-tool\Reseach-tool\postgres\bin",
      "C:\pgsql\bin",
      "C:\postgres\bin",
      (Join-Path $env:USERPROFILE "pgsql\bin"),
      (Join-Path $env:LOCALAPPDATA "pgsql\bin")
    )) { if ($candidate -and (Test-Path (Join-Path $candidate "pg_ctl.exe"))) { [void]$roots.Add($candidate) } }
  foreach ($base in @("C:\Rumble-Video-tool", "C:\Program Files\PostgreSQL")) {
    if (Test-Path $base) {
      $hit = Get-ChildItem -Path $base -Filter "pg_ctl.exe" -Recurse -Depth 5 -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($hit) { [void]$roots.Add($hit.DirectoryName) }
    }
  }
  $pgBin = $null
  foreach ($r in $roots) { if ($r -and (Test-Path (Join-Path $r "pg_ctl.exe"))) { $pgBin = $r; break } }

  $pgData = $env:PGDATA
  if ($pgBin -and -not $pgData) {
    $parent = Split-Path -Parent $pgBin
    foreach ($d in @("data", "pgdata", "db", "..\data", "..\pgdata", "..\radar-data")) {
      $cand = Join-Path $parent $d
      if (Test-Path (Join-Path $cand "PG_VERSION")) { $pgData = (Resolve-Path $cand).Path; break }
    }
    if (-not $pgData) {
      $found = Get-ChildItem -Path (Split-Path -Parent $parent) -Filter "PG_VERSION" -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { $pgData = $found.DirectoryName }
    }
  }

  if ($pgBin -and $pgData) {
    Say "   Starting Postgres from $pgBin (data: $pgData)"
    $logFile = Join-Path (Split-Path -Parent $pgData) "radar-postgres.log"
    & (Join-Path $pgBin "pg_ctl.exe") -D $pgData -o ("-p " + $dbPort) -l $logFile start
    $up = $false
    for ($i = 0; $i -lt 20; $i++) {
      if (Test-Port "127.0.0.1" $dbPort) { $up = $true; break }
      Start-Sleep -Seconds 1
    }
    if ($up) { Ok "Postgres started on port $dbPort" }
    else { Fail "Postgres did not come up. Read $logFile for the reason." }
  } else {
    Say ""
    Say "   Could not find your portable Postgres automatically."
    Say "   Start it yourself, in another PowerShell window, then run this script again:"
    Say "     <your-postgres-folder>\bin\pg_ctl.exe -D <your-postgres-folder>\data -o `"-p $dbPort`" -l <your-postgres-folder>\radar-postgres.log start"
    Say "   Tip: set `$env:PG_BIN = 'C:\path\to\pgsql\bin' and `$env:PGDATA = 'C:\path\to\data' before running this script to point at it."
    Say "   First time ever? Create the database once:"
    Say "     <bin>\initdb.exe -D <data> -U radar --auth=trust   then   <bin>\createdb.exe -h 127.0.0.1 -p $dbPort -U radar radar"
    Fail "Postgres is not running on port $dbPort."
  }
}

# ===========================================================================
Step "6/8 Database migrations"
$prisma = Join-Path $RepoRoot "node_modules\prisma\build\index.js"
if (-not (Test-Path $prisma)) { Fail "node_modules\prisma is missing. npm install did not finish." }
& node $prisma migrate deploy
if ($LASTEXITCODE -ne 0) { Fail "prisma migrate deploy failed. Check DATABASE_URL in .env and that Postgres is running." }
Ok "migrations applied"
& node $prisma generate
if ($LASTEXITCODE -ne 0) { Fail "prisma generate failed." }
Ok "prisma client generated"

# ===========================================================================
Step "7/8 Voice cloning (Chatterbox, optional)"
$venvPython = Join-Path $RepoRoot "voice-py\.venv\Scripts\python.exe"
if ($SkipVoice) {
  Ok "skipped (-SkipVoice)"
} else {
  if (-not (Test-Path $venvPython)) {
    $pyCmd = $null
    $pyArgs = @()
    foreach ($v in @("3.11", "3.10")) {
      if (Test-Command "py") {
        & py ("-" + $v) --version 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { $pyCmd = "py"; $pyArgs = @("-" + $v); break }
      }
    }
    if (-not $pyCmd -and (Test-Command "python")) {
      $ver = (& python --version 2>&1 | Out-String).Trim()
      if ($ver -match 'Python 3\.(10|11)\.') { $pyCmd = "python"; $pyArgs = @() }
    }
    if ($pyCmd) {
      Say "   Creating voice-py\.venv with $pyCmd $($pyArgs -join ' ')"
      & $pyCmd @pyArgs -m venv (Join-Path $RepoRoot "voice-py\.venv")
      if ($LASTEXITCODE -ne 0) { Note "Could not create the venv. Voice cloning skipped; the built-in voice still works." }
    } else {
      Note "Python 3.10 or 3.11 was not found, so voice cloning is skipped (the built-in voice still works). To enable it:  winget install --id Python.Python.3.11 -e   then run this script again."
    }
  }
  if (Test-Path $venvPython) {
    & $venvPython -c "import chatterbox" 2>$null
    if ($LASTEXITCODE -eq 0) {
      Ok "Chatterbox already installed"
    } else {
      Say "   Installing Chatterbox (a few GB, takes several minutes the first time)..."
      & $venvPython -m pip install --upgrade pip
      & $venvPython -m pip install torch --index-url https://download.pytorch.org/whl/cpu
      & $venvPython -m pip install -r (Join-Path $RepoRoot "voice-py\requirements.txt")
      & $venvPython -c "import chatterbox" 2>$null
      if ($LASTEXITCODE -eq 0) { Ok "Chatterbox installed" }
      else { Note "Chatterbox did not install cleanly. Run this script again, or see docs\tv-news-v2.md." }
    }
    if ((-not (Read-EnvValue "VOICE_CLONE_URL"))) {
      Write-EnvValue "VOICE_CLONE_URL" "http://127.0.0.1:8095"
      Ok "VOICE_CLONE_URL set to http://127.0.0.1:8095"
    }
  }
}

# ===========================================================================
Step "8/8 Done. How to run it"
Say ""
Say "   Easiest (opens the app and the worker in two windows):"
Say "     powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1"
Say ""
Say "   Or by hand, in two PowerShell windows, from $RepoRoot :"
Say "     Window 1 (app, port 38471):  node node_modules\next\dist\bin\next dev -p 38471"
Say "     Window 2 (worker, port 8080): node node_modules\tsx\dist\cli.mjs scripts\worker.ts"
Say "     Optional voice sidecar:       voice-py\.venv\Scripts\python.exe voice-py\server.py"
Say ""
Say "   Then open http://localhost:38471"
Say "   One-time Rumble sign-in (saves a session, never your password):  node node_modules\tsx\dist\cli.mjs scripts\rumble-login.ts"
if ($script:Warnings.Count -gt 0) {
  Say ""
  Write-Host "   Things to look at:" -ForegroundColor Yellow
  foreach ($w in $script:Warnings) { Write-Host ("    - " + $w) -ForegroundColor Yellow }
}
