#Requires -Version 5.1
<#
  Qiyu Studio 一键停止
    1) 结束监听 :3090 的 Studio 进程（含包内 ARM64 Node 启动的实例）
    2) 结束 WSL2 内的 ComfyUI
    3) 复核两个端口已释放
#>
$ErrorActionPreference = 'Continue'
$ProgressPreference    = 'SilentlyContinue'

$StudioDir = $PSScriptRoot
$WslDistro = 'Ubuntu-24.04'
$StopWsl   = '/mnt/c/Users/001/qiyu/stop-comfyui.sh'

function Write-Step([string]$Text) {
  Write-Host ''
  Write-Host "[*] $Text" -ForegroundColor Cyan
}
function Write-Ok([string]$Text)   { Write-Host "    OK   $Text" -ForegroundColor Green }
function Write-Warn2([string]$Text){ Write-Host "    WARN $Text" -ForegroundColor Yellow }

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  Qiyu Studio 一键停止' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan

# ---------- 1. Studio ----------
Write-Step '停止 Studio (:3090)'
$pids = @()

# 主判定：命令行含 server/src/index.js（最可靠，不依赖 TCP 连接状态）
try {
  $pids = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine -like '*server/src/index.js*' } |
            Select-Object -ExpandProperty ProcessId)
} catch { }

# 兜底：占用 3090 的进程（任何状态，不限定 Listen）
if ($pids.Count -eq 0) {
  try {
    $pids = @(Get-NetTCPConnection -LocalPort 3090 -ErrorAction SilentlyContinue |
              Select-Object -ExpandProperty OwningProcess -Unique |
              Where-Object { $_ -gt 0 })
  } catch { }
}

if ($pids.Count -eq 0) {
  Write-Ok 'Studio 未在运行'
} else {
  foreach ($procId in $pids) {
    try {
      Stop-Process -Id $procId -Force -ErrorAction Stop
      Write-Ok "已结束进程 PID $procId"
    } catch {
      Write-Warn2 "无法结束 PID $procId ：$($_.Exception.Message)"
    }
  }
}

# ---------- 2. ComfyUI ----------
Write-Step '停止 ComfyUI (WSL2)'
try {
  $out = & wsl.exe -d $WslDistro -- bash $StopWsl 2>&1
  foreach ($line in $out) { Write-Host "    $line" -ForegroundColor DarkGray }
} catch {
  Write-Warn2 "调用 WSL 失败：$($_.Exception.Message)"
}

# ---------- 3. 复核 ----------
Write-Step '复核端口'
Start-Sleep -Seconds 2
foreach ($item in @(@{ Port = 3090; Name = 'Studio' }, @{ Port = 8188; Name = 'ComfyUI' })) {
  $still = $false
  try {
    $c = Get-NetTCPConnection -LocalPort $item.Port -State Listen -ErrorAction SilentlyContinue
    $still = ($null -ne $c)
  } catch { }
  if ($still) { Write-Warn2 "$($item.Name) :$($item.Port) 仍在监听" }
  else        { Write-Ok   "$($item.Name) :$($item.Port) 已释放" }
}

Write-Host ''
Write-Host '  停止流程结束。本窗口 4 秒后自动关闭。' -ForegroundColor Green
Start-Sleep -Seconds 4
exit 0
