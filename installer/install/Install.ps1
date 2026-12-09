# =============================================================================
#  Qiyu Studio — Windows on ARM64 一键安装器
#  用法：
#    .\Install.ps1                          # 全量安装（含全部模型）
#    .\Install.ps1 -Tier core               # 只装出片必需模型
#    .\Install.ps1 -InstallDir D:\Qiyu      # 指定安装目录
#    .\Install.ps1 -SkipModels              # 不下载模型
#    .\Install.ps1 -Force                   # 全部重跑
#    .\Install.ps1 -Phases wsl,torch        # 只跑指定阶段
# =============================================================================
[CmdletBinding()]
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'QiyuStudio'),
  [string]$DistroName = 'QiyuStudio',
  [ValidateSet('core','standard','full')][string]$Tier = 'full',
  [string[]]$Phases = @('check','wsl','torch','comfyui','models','studio','verify'),
  [switch]$SkipModels,
  [switch]$SkipVerify,
  [switch]$SkipCheck,
  [switch]$Force,
  [switch]$ForceModels
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

# ---- 修复 Start-Process 的环境变量大小写冲突（关键）----
# 同时存在 HTTPS_PROXY 与 https_proxy（代理软件常见）时，PowerShell 5.1 的
# Start-Process 会抛 "已添加项。字典中的关键字…"，导致 wsl.exe 等子进程无法启动。
try {
  $allEnv = [Environment]::GetEnvironmentVariables('Process')
  foreach ($grp in ($allEnv.Keys | Group-Object { $_.ToLowerInvariant() })) {
    if (@($grp.Group).Count -le 1) { continue }
    $names = @($grp.Group)
    $keep  = $names | Where-Object { $_ -ceq $_.ToUpperInvariant() } | Select-Object -First 1
    if (-not $keep) { $keep = $names[0] }
    foreach ($nm in $names) {
      if ($nm -cne $keep) { [Environment]::SetEnvironmentVariable($nm, $null, 'Process') }
    }
  }
} catch { }

# ---- 载入函数库 ----
$libDir = Join-Path $PSScriptRoot 'lib'
foreach ($f in @('Common.ps1','01-Check.ps1','02-Wsl.ps1','03-Python.ps1','04-ComfyUI.ps1','05-Models.ps1','06-Studio.ps1','07-Verify.ps1')) {
  $p = Join-Path $libDir $f
  if (-not (Test-Path -LiteralPath $p)) { throw "安装器文件缺失：$p`n请确认整个目录是从压缩包完整解压的。" }
  . $p
}

# ---- 初始化 ----
function Initialize-InstallDir {
  if (-not (Test-Path -LiteralPath $InstallDir)) {
    [System.IO.Directory]::CreateDirectory($InstallDir) | Out-Null
  }
  Initialize-State -InstallDir $InstallDir
}

function Show-Banner {
  Write-Host ''
  Write-Host '============================================================' -ForegroundColor Cyan
  Write-Host '  Qiyu Studio  ·  Windows on ARM64 一键安装器' -ForegroundColor Cyan
  Write-Host '  ComfyUI + MiniMax H3 本地视频工作台' -ForegroundColor DarkGray
  Write-Host '============================================================' -ForegroundColor Cyan
  Write-Host ("  安装目录 : {0}" -f $InstallDir)
  Write-Host ("  WSL 发行版: {0}" -f $DistroName)
  Write-Host ("  模型档位 : {0}" -f $(if ($SkipModels) { '跳过' } else { $Tier }))
  Write-Host ("  阶段     : {0}" -f ($Phases -join ', '))
  Write-Host ''
}

function Test-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $pr = New-Object Security.Principal.WindowsPrincipal($id)
  return $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# ---- 主流程 ----
$swTotal = [System.Diagnostics.Stopwatch]::StartNew()
Initialize-InstallDir
Show-Banner
Add-Log "==== Qiyu Studio installer start ==== InstallDir=$InstallDir Distro=$DistroName Tier=$Tier Phases=$($Phases -join ',')"

if (($Phases -contains 'wsl') -and -not (Test-Admin)) {
  Write-Warn '当前不是管理员权限。若需安装 WSL 或首次创建发行版，可能会失败。'
  Write-Warn '建议：右键“以管理员身份运行”。'
  Start-Sleep -Seconds 2
}

$check = $null
$distro = $DistroName
$success = $false

try {
  # ---- 1. 预检 ----
  if ($Phases -contains 'check' -and -not $SkipCheck) {
    $check = Invoke-CheckPhase -InstallDir $InstallDir -IncludeModels:(-not $SkipModels)
    if (-not $check.Ok) {
      Write-Err '预检未通过，终止安装。请按上面提示处理后重试。'
      Set-Phase 'check' 'failed'
      exit 2
    }
    Set-Phase 'check'
  }

  $ramGB = if ($check) { $check.RamGB } else { [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1) }

  # ---- 2. WSL ----
  if ($Phases -contains 'wsl') {
    $dataDir = Join-Path $InstallDir 'wsl'
    $distro = Invoke-WslPhase -Distro $DistroName -DataDir $dataDir -TotalRamGB $ramGB -Force:$Force
  } else {
    $st = Get-State
    if ($st.ContainsKey('distro')) { $distro = $st['distro'] }
    if (-not (Test-WslDistro $distro)) {
      # 兜底：找任意 Ubuntu
      $cand = (Get-WslDistros) | Where-Object { $_ -like 'Ubuntu*' } | Select-Object -First 1
      if ($cand) { $distro = $cand } else { throw "找不到可用的 WSL 发行版（$DistroName）" }
    }
  }

  # ---- 3. PyTorch ----
  if ($Phases -contains 'torch') { Invoke-PythonPhase -Distro $distro -Force:$Force }

  # ---- 4. ComfyUI ----
  if ($Phases -contains 'comfyui') { Invoke-ComfyUIPhase -Distro $distro -Force:$Force }

  # ---- 5. 模型 ----
  if (($Phases -contains 'models') -and -not $SkipModels) {
    Invoke-ModelsPhase -Distro $distro -Tier $Tier -Force:$ForceModels
  } elseif ($SkipModels) {
    Write-Step '模型下载'
    Write-Warn '按参数要求跳过。稍后可再运行：.\Install.ps1 -Phases models -Tier full'
  }

  # ---- 6. Studio ----
  if ($Phases -contains 'studio') { Invoke-StudioPhase -Distro $distro -InstallDir $InstallDir -Force:$Force }

  # ---- 7. 自检 ----
  if (($Phases -contains 'verify') -and -not $SkipVerify) {
    $success = Invoke-VerifyPhase -Distro $distro -SkipStart:$false -Force:$Force
  } else {
    $success = $true
  }
}
catch {
  Write-Host ''
  Write-Err ("安装中断：{0}" -f $_.Exception.Message)
  Add-Log "FATAL $($_.Exception.Message)"
  Write-Host ''
  Write-Host '  已完成的阶段会记录在状态文件中，修复问题后重新运行本程序即可从断点继续。' -ForegroundColor Yellow
  Write-Host "  状态文件：$(Join-Path $InstallDir '.install-state.json')" -ForegroundColor DarkGray
  Write-Host "  安装日志：$(Join-Path $InstallDir 'install.log')" -ForegroundColor DarkGray
  exit 1
}

# ---- 收尾 ----
$swTotal.Stop()
Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
if ($success) {
  Write-Host '  安装完成' -ForegroundColor Green
} else {
  Write-Host '  安装基本完成，但自检有告警（见上）' -ForegroundColor Yellow
}
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ("  耗时     : {0:N0} 分 {1:N0} 秒" -f [math]::Floor($swTotal.Elapsed.TotalMinutes), ($swTotal.Elapsed.TotalSeconds % 60))
Write-Host ("  安装目录 : {0}" -f $InstallDir)
Write-Host ("  WSL      : {0}  (/srv/qiyu)" -f $distro)
Write-Host ''
Write-Host '  启动方式：' -ForegroundColor White
Write-Host '    1) 桌面快捷方式 "Qiyu Studio"' -ForegroundColor Gray
Write-Host ("    2) 或双击 {0}" -f (Join-Path $InstallDir '启动-全套.cmd')) -ForegroundColor Gray
Write-Host '    3) 浏览器打开 http://127.0.0.1:3090' -ForegroundColor Gray
Write-Host ''
Add-Log "==== installer end: success=$success elapsed=$($swTotal.Elapsed) ===="
if (-not $success) { exit 3 }
