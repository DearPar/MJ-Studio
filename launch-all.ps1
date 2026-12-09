#Requires -Version 5.1
<#
  Qiyu Studio 一键启动 (Windows 11 ARM64 / RTX Spark)

  行为:
    1) 检测 ComfyUI :8188 是否已在运行，未运行则拉起 WSL2 内的实例
    2) 检测 Studio  :3090 是否已在运行，未运行则用包内原生 ARM64 Node 拉起
    3) 两个服务都就绪后打开浏览器

  幂等: 已在运行的服务会跳过，不会重复启动或抢占端口。
#>
param(
  [switch]$NoBrowser,
  [int]$ComfyTimeout = 180,
  [int]$StudioTimeout = 90
)

$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# ---------------------------------------------------------------------------
# 修复 PowerShell 5.1 的 Start-Process 环境块大小写冲突
#   若环境里同时存在 HTTPS_PROXY 与 https_proxy（代理软件常见），
#   Start-Process 会抛 "已添加项。字典中的关键字..." 而无法启动任何子进程。
#   这里按小写归并，每组只保留一个大写形式的键，其余从进程环境移除。
# ---------------------------------------------------------------------------
function Repair-DuplicateEnvKeys {
  $all = [Environment]::GetEnvironmentVariables('Process')
  $groups = $all.Keys | Group-Object { $_.ToLowerInvariant() }
  $removed = 0
  foreach ($g in $groups) {
    if (@($g.Group).Count -le 1) { continue }
    $names = @($g.Group)
    $keep  = $names | Where-Object { $_ -ceq $_.ToUpperInvariant() } | Select-Object -First 1
    if (-not $keep) { $keep = $names[0] }
    foreach ($n in $names) {
      if ($n -cne $keep) {
        [Environment]::SetEnvironmentVariable($n, $null, 'Process')
        $removed++
      }
    }
  }
  return $removed
}
$dupRemoved = Repair-DuplicateEnvKeys

$StudioDir = $PSScriptRoot
$Root      = [System.IO.Path]::GetDirectoryName($StudioDir)
$NodeExe   = Join-Path $Root 'toolchain\node-v22.23.5-win-arm64\node.exe'
$WslDistro = 'Ubuntu-24.04'
$AsciiWsl  = '/mnt/c/Users/001/qiyu/start-comfyui.sh'
$ProjWsl   = '/mnt/c/Users/001/WorkBuddy/Wayne的Mac mini/类libtv工作台搭建/ops/wsl-start-comfyui.sh'

$ComfyHealth  = 'http://127.0.0.1:8188/system_stats'
$StudioHealth = 'http://127.0.0.1:3090/api/health'
$StudioHome   = 'http://127.0.0.1:3090/'

function Write-Step([string]$Text) {
  Write-Host ''
  Write-Host "[*] $Text" -ForegroundColor Cyan
}
function Write-Ok([string]$Text)   { Write-Host "    OK   $Text" -ForegroundColor Green }
function Write-Warn2([string]$Text){ Write-Host "    WARN $Text" -ForegroundColor Yellow }
function Write-Err2([string]$Text) { Write-Host "    FAIL $Text" -ForegroundColor Red }

function Test-Endpoint([string]$Url, [int]$TimeoutSec = 3) {
  try {
    $r = Invoke-WebRequest -Uri $Url -TimeoutSec $TimeoutSec -UseBasicParsing
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Wait-Endpoint([string]$Url, [int]$Seconds) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
    if (Test-Endpoint -Url $Url -TimeoutSec 2) { return $true }
    Write-Host '.' -NoNewline
    Start-Sleep -Milliseconds 1500
  }
  return $false
}

function Test-PortListening([int]$Port) {
  try {
    $null = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/" -f $Port) -TimeoutSec 2 -UseBasicParsing
    return $true
  } catch {
    $resp = $_.Exception.Response
    if ($resp) { return $true }
    return $false
  }
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  Qiyu Studio 一键启动' -ForegroundColor Cyan
Write-Host '  ComfyUI :8188  +  Studio :3090' -ForegroundColor DarkGray
Write-Host '============================================================' -ForegroundColor Cyan

if ($dupRemoved -gt 0) {
  Write-Host ("  已修正 {0} 个大小写重复的环境变量（否则无法启动子进程）" -f $dupRemoved) -ForegroundColor DarkGray
}

# ---------- 0. 前置文件检查 ----------
Write-Step '检查运行文件'
$missing = @()
if (-not (Test-Path -LiteralPath $NodeExe))                            { $missing += "node.exe  ($NodeExe)" }
if (-not (Test-Path -LiteralPath (Join-Path $StudioDir 'server\src\index.js')))  { $missing += 'server\src\index.js' }
if (-not (Test-Path -LiteralPath (Join-Path $StudioDir 'web\dist\index.html')))  { $missing += 'web\dist\index.html' }
if (-not (Test-Path -LiteralPath (Join-Path $StudioDir 'server\node_modules')))  { $missing += 'server\node_modules' }

if ($missing.Count -gt 0) {
  foreach ($m in $missing) { Write-Err2 "缺少 $m" }
  Write-Host ''
  Write-Host '启动失败：运行文件不完整。请重新解压完整的部署目录。' -ForegroundColor Red
  Write-Host ''
  Write-Host '按回车键关闭…' -ForegroundColor Yellow
  try { Read-Host | Out-Null } catch { Start-Sleep -Seconds 30 }
  exit 2
}
Write-Ok '运行文件完整'

# ---------- 1. ComfyUI ----------
Write-Step '检查 ComfyUI (WSL2 aarch64)'
if (Test-Endpoint -Url $ComfyHealth -TimeoutSec 3) {
  Write-Ok 'ComfyUI 已在运行，跳过启动'
} else {
  $wslScript = if (Test-Path -LiteralPath 'C:\Users\001\qiyu\start-comfyui.sh') { $AsciiWsl } else { $ProjWsl }
  $wslCmdLine = '-d {0} -- bash "{1}"' -f $WslDistro, $wslScript
  Write-Host "    启动中（会弹出一个最小化的 ComfyUI 窗口）…" -ForegroundColor DarkGray
  try {
    Start-Process -FilePath 'wsl.exe' -ArgumentList $wslCmdLine -WindowStyle Minimized | Out-Null
  } catch {
    Write-Err2 "无法调用 wsl.exe：$($_.Exception.Message)"
  }
  Write-Host '    等待加载模型索引' -NoNewline -ForegroundColor DarkGray
  if (Wait-Endpoint -Url $ComfyHealth -Seconds $ComfyTimeout) {
    Write-Host ''
    Write-Ok 'ComfyUI 已就绪'
  } else {
    Write-Host ''
    Write-Err2 "ComfyUI 在 $ComfyTimeout 秒内未就绪"
    Write-Host '    排查：查看最小化的 ComfyUI 窗口，或运行下面这条命令看报错：' -ForegroundColor Yellow
    Write-Host "      wsl -d $WslDistro -- bash $wslScript" -ForegroundColor DarkGray
  }
}

# ---------- 2. Studio ----------
Write-Step '检查 Studio (:3090)'
if (Test-Endpoint -Url $StudioHealth -TimeoutSec 3) {
  Write-Ok 'Studio 已在运行，跳过启动'
} else {
  $env:PATH = "$([System.IO.Path]::GetDirectoryName($NodeExe));$env:PATH"
  Write-Host '    启动中（原生 ARM64 Node）…' -ForegroundColor DarkGray
  try {
    Start-Process -FilePath $NodeExe -ArgumentList 'server/src/index.js' `
                  -WorkingDirectory $StudioDir -WindowStyle Hidden | Out-Null
  } catch {
    Write-Err2 "Studio 启动失败：$($_.Exception.Message)"
  }
  Write-Host '    等待服务监听' -NoNewline -ForegroundColor DarkGray
  if (Wait-Endpoint -Url $StudioHealth -Seconds $StudioTimeout) {
    Write-Host ''
    Write-Ok 'Studio 已就绪'
  } else {
    Write-Host ''
    Write-Err2 "Studio 在 $StudioTimeout 秒内未就绪"
    if (Test-PortListening -Port 3090) {
      Write-Host '    端口 3090 已被占用，可能是旧实例残留。先运行「停止-全套.cmd」再试。' -ForegroundColor Yellow
    }
  }
}

# ---------- 3. 汇总 ----------
$comfyOk  = Test-Endpoint -Url $ComfyHealth -TimeoutSec 3
$studioOk = Test-Endpoint -Url $StudioHealth -TimeoutSec 3

Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host ('  ComfyUI  : ' + $(if ($comfyOk)  { '就绪  http://127.0.0.1:8188' } else { '未就绪' })) -ForegroundColor $(if ($comfyOk)  { 'Green' } else { 'Red' })
Write-Host ('  Studio   : ' + $(if ($studioOk) { '就绪  http://127.0.0.1:3090' } else { '未就绪' })) -ForegroundColor $(if ($studioOk) { 'Green' } else { 'Red' })
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray

if ($studioOk) {
  if (-not $NoBrowser) {
    Write-Host '  正在打开浏览器…' -ForegroundColor DarkGray
    Start-Process $StudioHome | Out-Null
  }
  Write-Host ''
  Write-Host '  提示：关掉最小化的 ComfyUI 窗口即可停止 WSL 侧的 ComfyUI。' -ForegroundColor DarkGray
  Write-Host '        停止 Studio 请运行「停止-全套.cmd」。' -ForegroundColor DarkGray
}

Write-Host ''
if ($comfyOk -and $studioOk) {
  Write-Host '  启动完成。本窗口 5 秒后自动关闭。' -ForegroundColor Green
  Start-Sleep -Seconds 5
  exit 0
} else {
  Write-Host '  有服务未就绪，请按上面的提示排查。' -ForegroundColor Yellow
  Write-Host '  按回车键关闭…' -ForegroundColor Yellow
  try { Read-Host | Out-Null } catch { Start-Sleep -Seconds 30 }
  exit 1
}
