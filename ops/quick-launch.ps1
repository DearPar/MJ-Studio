#Requires -Version 5.1
<#
  Qiyu Studio launcher (interactive).
  This file is intentionally 100% ASCII so Windows console code pages
  (CP936 / CP65001) can never garble it. Chinese lives in the app UI.

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File quick-launch.ps1
    ... -Action status
    ... -Action api
    ... -Action start -NoBrowser
#>
param(
  [ValidateSet('menu', 'start', 'status', 'stop', 'logs', 'api')]
  [string]$Action = 'menu',
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ProjectRoot = 'C:\Users\001\WorkBuddy\Wayne的Mac mini\类libtv工作台搭建\qiyu-studio'
$Launcher = Join-Path $ProjectRoot 'launch-all.ps1'
$Stopper = Join-Path $ProjectRoot 'Stop-Studio.ps1'
$AppUrl = 'http://127.0.0.1:3090/'

function Get-Http($url, [int]$timeout = 3) {
  try {
    $r = Invoke-WebRequest -Uri $url -TimeoutSec $timeout -UseBasicParsing
    return @{ ok = $true; status = [int]$r.StatusCode; body = $r.Content }
  } catch {
    return @{ ok = $false; status = 0; body = '' }
  }
}

function Show-Banner {
  Write-Host ''
  Write-Host '  +----------------------------------------------------+' -ForegroundColor DarkCyan
  Write-Host '  |   Qiyu Studio - AI Short Film / Comic Studio        |' -ForegroundColor Cyan
  Write-Host '  |   Launcher / Diagnostics                            |' -ForegroundColor Cyan
  Write-Host '  +----------------------------------------------------+' -ForegroundColor DarkCyan
}

function Show-Status {
  Write-Host ''
  Write-Host '  [Services]' -ForegroundColor White
  $studio = Get-Http $AppUrl 5
  $comfy = Get-Http 'http://127.0.0.1:8188/' 3
  $engine = Get-Http 'http://127.0.0.1:11435/health' 3

  if ($studio.ok) { Write-Host ("   Studio      : OK    " + $AppUrl) -ForegroundColor Green }
  else { Write-Host '   Studio      : DOWN  port 3090 not listening' -ForegroundColor Red }

  if ($comfy.ok) { Write-Host '   ComfyUI     : OK    port 8188 (WSL instance)' -ForegroundColor Green }
  else { Write-Host '   ComfyUI     : DOWN  port 8188 not listening' -ForegroundColor Yellow }

  if ($engine.ok) { Write-Host '   Local LLM   : OK    port 11435 (built-in engine)' -ForegroundColor Green }
  else { Write-Host '   Local LLM   : DOWN  port 11435 (auto-starts on first chat)' -ForegroundColor Yellow }

  if (-not $studio.ok) { Write-Host ''; return }

  $deps = Get-Http 'http://127.0.0.1:3090/api/deps/status' 5
  if ($deps.ok) {
    try {
      $d = $deps.body | ConvertFrom-Json
      Write-Host ''
      Write-Host '  [Runtime deps]' -ForegroundColor White
      foreach ($item in $d.deps) {
        if ($item.ready) { $state = 'OK'; $color = 'Green' }
        elseif ($item.external) { $state = 'OK (external instance)'; $color = 'Green' }
        else { $state = 'MISSING'; $color = 'Yellow' }
        $ver = ''
        # 仅当是本地安装版本时才拼接版本号（外部实例的 version 字段是中文，避免控制台编码问题）
        if ($item.ready -and $item.version) { $ver = ' - ' + $item.version }
        Write-Host ("   {0,-9} : {1}{2}" -f $item.name, $state, $ver) -ForegroundColor $color
      }
    } catch { }
  }

  $proj = Get-Http 'http://127.0.0.1:3090/api/project' 5
  $assets = Get-Http 'http://127.0.0.1:3090/api/assets' 5
  if ($proj.ok) {
    try {
      $p = $proj.body | ConvertFrom-Json
      $canvases = @($p.project.canvases)
      $active = $canvases | Where-Object { $_.id -eq $p.project.activeCanvasId } | Select-Object -First 1
      $nodeCount = 0
      if ($active) { $nodeCount = @($active.nodes).Count }
      $assetCount = 0
      if ($assets.ok) { $assetCount = @((($assets.body | ConvertFrom-Json).assets)).Count }
      Write-Host ''
      Write-Host '  [Project]' -ForegroundColor White
      Write-Host ("   canvases  : {0} (active has {1} nodes)" -f $canvases.Count, $nodeCount) -ForegroundColor Gray
      Write-Host ("   assets    : {0}" -f $assetCount) -ForegroundColor Gray
      Write-Host ("   revision  : {0}" -f $p.revision) -ForegroundColor DarkGray
    } catch { }
  }
  Write-Host ''
}

function Show-ApiCheck {
  Write-Host ''
  Write-Host '  [API self-check]' -ForegroundColor White
  $checks = @(
    @{ n = 'project'; u = '/api/project' },
    @{ n = 'assets'; u = '/api/assets' },
    @{ n = 'skills'; u = '/api/prompt-skills' },
    @{ n = 'agent roles'; u = '/api/agent/roles' },
    @{ n = 'llm config'; u = '/api/llm/config' },
    @{ n = 'local engine'; u = '/api/local-engine/status' },
    @{ n = 'runtime deps'; u = '/api/deps/status' },
    @{ n = 'queue'; u = '/api/queue' }
  )
  $bad = 0
  foreach ($c in $checks) {
    $r = Get-Http ('http://127.0.0.1:3090' + $c.u) 5
    if ($r.ok) {
      Write-Host ("   {0,-13} : OK {1}" -f $c.n, $r.status) -ForegroundColor Green
    } else {
      $bad = $bad + 1
      Write-Host ("   {0,-13} : FAIL {1}" -f $c.n, $c.u) -ForegroundColor Red
    }
  }
  if ($bad -eq 0) { Write-Host '   All endpoints OK - safe to run the pipeline.' -ForegroundColor Green }
  else { Write-Host ("   {0} endpoint(s) failing - send me the red lines." -f $bad) -ForegroundColor Yellow }
  Write-Host ''
}

function Ensure-Studio {
  param([switch]$Open)
  $studio = Get-Http ($AppUrl + 'api/health') 3
  if ($studio.ok) {
    Write-Host '  Studio already running, skip start.' -ForegroundColor DarkGray
  } else {
    Write-Host '  Starting Studio (first run also boots the built-in LLM engine)...' -ForegroundColor Yellow
    if (-not (Test-Path -LiteralPath $Launcher)) { throw "Launcher not found: $Launcher" }
    & $Launcher -NoBrowser
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Seconds 1
      if ((Get-Http ($AppUrl + 'api/health') 2).ok) { break }
    }
  }
  if (-not (Get-Http ($AppUrl + 'api/health') 3).ok) {
    Write-Host '  [X] Studio failed to start. Check logs:' -ForegroundColor Red
    Write-Host ("      " + (Join-Path $ProjectRoot 'data\logs')) -ForegroundColor DarkGray
    return $false
  }
  Write-Host '  [OK] Studio is ready' -ForegroundColor Green
  if ($Open -and -not $NoBrowser) {
    Write-Host '  Opening browser...' -ForegroundColor DarkGray
    Start-Process $AppUrl
  }
  return $true
}

function Stop-All {
  Write-Host '  Stopping Studio...' -ForegroundColor Yellow
  if (Test-Path -LiteralPath $Stopper) { & $Stopper }
  else {
    $c = Get-NetTCPConnection -LocalPort 3090 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }
  }
  Start-Sleep -Seconds 2
  if ((Get-Http ($AppUrl + 'api/health') 2).ok) { Write-Host '  [X] Port 3090 still listening, kill it manually.' -ForegroundColor Red }
  else { Write-Host '  [OK] Studio stopped' -ForegroundColor Green }
  Write-Host '  Note: ComfyUI runs inside WSL - close its window to stop it.' -ForegroundColor DarkGray
}

function Open-Logs {
  $dir = Join-Path $ProjectRoot 'data\logs'
  if (Test-Path -LiteralPath $dir) {
    Start-Process explorer.exe $dir
    Write-Host ("  Opened: " + $dir) -ForegroundColor Green
  } else {
    Write-Host ("  Log dir not found (server never started?): " + $dir) -ForegroundColor Yellow
  }
}

function Pause-Key {
  Write-Host ''
  Write-Host '  Press Enter to return to menu...' -ForegroundColor DarkGray
  Read-Host | Out-Null
}

function Menu {
  while ($true) {
    Show-Banner
    Show-Status
    Write-Host '  [Actions]' -ForegroundColor White
    Write-Host '   1  Start and open the app (default)'
    Write-Host '   2  Start services only (no browser)'
    Write-Host '   3  Refresh status'
    Write-Host '   4  API self-check (run this before testing)'
    Write-Host '   5  Open log folder'
    Write-Host '   6  Stop all services'
    Write-Host '   0  Exit'
    Write-Host ''
    $choice = Read-Host '  Select (Enter = 1)'
    if ([string]::IsNullOrWhiteSpace($choice)) { $choice = '1' }
    switch ($choice.Trim()) {
      '1' { Ensure-Studio -Open | Out-Null; Pause-Key }
      '2' { Ensure-Studio | Out-Null; Pause-Key }
      '3' { }
      '4' { Show-ApiCheck; Pause-Key }
      '5' { Open-Logs; Pause-Key }
      '6' { Stop-All; Pause-Key }
      '0' { return }
      default { Write-Host ("  Invalid option: " + $choice) -ForegroundColor Yellow; Start-Sleep -Milliseconds 600 }
    }
  }
}

switch ($Action) {
  'status' { Show-Banner; Show-Status }
  'api' { Show-Banner; Show-ApiCheck }
  'start' { Show-Banner; Ensure-Studio -Open | Out-Null }
  'stop' { Show-Banner; Stop-All }
  'logs' { Show-Banner; Open-Logs }
  default { Menu }
}
