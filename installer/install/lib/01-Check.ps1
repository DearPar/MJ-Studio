# =============================================================================
#  01-Check.ps1 — 环境预检
#  只读取信息，不做任何修改；输出结论供后续阶段决策
# =============================================================================

function Invoke-CheckPhase {
  param([string]$InstallDir, [switch]$IncludeModels)

  Write-Step '环境预检'

  $r = @{
    Ok            = $true
    Blockers      = @()
    Warnings      = @()
    IsArm64       = $false
    OsArchRaw     = ''
    OsBuild       = 0
    WslReady      = $false
    WslVersion    = ''
    HasGpu        = $false
    GpuName       = ''
    VramGB        = 0
    RamGB         = 0
    FreeDiskGB    = 0
    NeedDiskGB    = 0
    Port3090Free  = $true
    Port8188Free  = $true
    NetworkOk     = $false
  }

  # ---- 1. 架构 ----
  # 注意：在 ARM64 上若 PowerShell 自身是 x64 模拟态，RuntimeInformation 会返回 X64。
  # 必须综合 PROCESSOR_ARCHITEW6432 / WMI 判定真实操作系统架构。
  $archCandidates = @()
  if ($env:PROCESSOR_ARCHITEW6432) { $archCandidates += $env:PROCESSOR_ARCHITEW6432 }
  if ($env:PROCESSOR_ARCHITECTURE) { $archCandidates += $env:PROCESSOR_ARCHITECTURE }
  try { $archCandidates += [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() } catch { }
  try { $archCandidates += (Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue).OSArchitecture } catch { }

  $isArmOs = ($archCandidates -join '|') -match 'ARM\s*64|Arm64'
  $r.IsArm64 = [bool]$isArmOs
  $r.OsArchRaw = ($archCandidates -join ' | ')
  $psEmulated = ($env:PROCESSOR_ARCHITECTURE -eq 'AMD64') -and ($env:PROCESSOR_ARCHITEW6432 -eq 'ARM64')

  # 安装包架构标记（install/package-arch.txt，内容 arm64 | x64；缺省按 arm64）
  $pkgArch = 'arm64'
  $archMarker = Join-Path $script:PkgRoot 'install\package-arch.txt'
  if (Test-Path -LiteralPath $archMarker) {
    $pkgArch = (Get-Content -LiteralPath $archMarker -Raw).Trim().ToLower()
  }
  $r.PkgArch = $pkgArch
  $isX64Os = (-not $r.IsArm64) -and (($archCandidates -join '|') -match '64')

  if ($r.IsArm64) {
    Write-Ok '系统架构 ARM64'
    if ($psEmulated) {
      Write-Warn '当前 PowerShell 是 x64 模拟态（不影响安装，但建议用系统自带 PowerShell 运行以获得完整性能）'
    }
  } elseif ($isX64Os) {
    Write-Ok '系统架构 x64'
  } else {
    Write-Err "无法识别的系统架构：$($r.OsArchRaw)（需要 Windows 11 ARM64 或 x64）"
    $r.Blockers += '系统架构不受支持'
    $r.Ok = $false
  }

  if ($pkgArch -eq 'arm64' -and -not $r.IsArm64) {
    Write-Err "这是 ARM64 安装包，当前系统为 $($r.OsArchRaw)；x64 机器请下载 AI-Studio-Setup-x64 或 MJ-Studio-x64-Installer"
    $r.Blockers += '安装包与系统架构不匹配（ARM64 包）'
    $r.Ok = $false
  } elseif ($pkgArch -ne 'arm64' -and $r.IsArm64) {
    Write-Err "这是 $pkgArch 安装包，当前系统为 ARM64；请下载 AI-Studio-Setup-arm64 或 MJ-Studio-ARM64-Installer"
    $r.Blockers += '安装包与系统架构不匹配（x64 包）'
    $r.Ok = $false
  }

  # ---- 2. 操作系统版本 ----
  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
  $r.OsBuild = [int]$os.BuildNumber
  if ($r.OsBuild -ge 22000) {
    Write-Ok "Windows $($os.Caption) build $($r.OsBuild)"
  } else {
    Write-Err "Windows 版本过低（build $($r.OsBuild)），需要 Windows 11 (22000+)"
    $r.Blockers += 'Windows 版本过低'
    $r.Ok = $false
  }

  # ---- 3. 虚拟化 / WSL ----
  $cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue
  if ($cs.HypervisorPresent) { Write-Ok '虚拟化已启用' }
  else {
    Write-Warn '未检测到 Hypervisor，WSL2 可能无法启动（需在 BIOS 开启虚拟化）'
    $r.Warnings += '虚拟化未启用'
  }

  $wslExe = Get-Command wsl.exe -ErrorAction SilentlyContinue
  if ($wslExe) {
    $statusOk = $false
    try { $null = & wsl.exe --status 2>$null; $statusOk = ($LASTEXITCODE -eq 0) } catch { $statusOk = $false }
    if ($statusOk) {
      $r.WslReady = $true
      # 版本号仅作展示，wsl --version 输出为 UTF-16 易失真，取不到就显示“已就绪”
      $verText = ''
      try { $verText = ((& wsl.exe --version 2>$null) -join ' ') } catch { }
      if ($verText -match '\d+\.\d+\.\d+') { $r.WslVersion = $Matches[0] } else { $r.WslVersion = '已就绪' }
      Write-Ok "WSL 已安装：$($r.WslVersion)"
    } else {
      Write-Warn 'wsl.exe 存在但 WSL 尚未就绪，安装阶段会自动安装'
      $r.Warnings += 'WSL 运行时待安装'
    }
  } else {
    Write-Warn '未检测到 WSL，安装阶段会自动启用（需要管理员权限并可能重启）'
    $r.Warnings += 'WSL 未安装'
  }

  # ---- 4. 内存 ----
  $r.RamGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
  if ($r.RamGB -ge 32) { Write-Ok "物理内存 $($r.RamGB) GB" }
  else {
    Write-Warn "物理内存 $($r.RamGB) GB，低于推荐 32GB，可能频繁 offload 影响速度"
    $r.Warnings += '内存低于推荐值'
  }

  # ---- 5. GPU ----
  $smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
  if ($smi) {
    $q = & nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits 2>$null
    if ($q) {
      $first = ($q | Select-Object -First 1).ToString().Trim()
      $parts = $first -split ','
      $r.GpuName = $parts[0].Trim()
      if ($parts.Count -ge 2) { $r.VramGB = [math]::Round([double]$parts[1].Trim() / 1024, 1) }
      $r.HasGpu = $true
      Write-Ok "GPU：$($r.GpuName) / 显存 $($r.VramGB) GB"
      if ($r.VramGB -lt 16) {
        Write-Warn "显存 $($r.VramGB) GB 偏小，仅建议跑 480P 或使用云端算力"
        $r.Warnings += '显存偏低'
      }
    }
  }
  if (-not $r.HasGpu) {
    Write-Warn '未检测到 NVIDIA GPU 或驱动，本地出片将不可用（仍可使用云端算力）'
    $r.Warnings += '无 NVIDIA GPU'
  }

  # ---- 6. 磁盘 ----
  $drive = [System.IO.Path]::GetPathRoot($InstallDir)
  $di = New-Object System.IO.DriveInfo($drive)
  $r.FreeDiskGB = [math]::Round($di.AvailableFreeSpace / 1GB, 1)
  # 运行环境约 15GB；模型全量约 118GB
  $r.NeedDiskGB = if ($IncludeModels) { 145 } else { 20 }
  if ($r.FreeDiskGB -ge $r.NeedDiskGB) {
    Write-Ok "磁盘可用 $($r.FreeDiskGB) GB（需要约 $($r.NeedDiskGB) GB）"
  } else {
    Write-Err "磁盘可用 $($r.FreeDiskGB) GB，不足 $($r.NeedDiskGB) GB"
    $r.Blockers += "磁盘空间不足"
    $r.Ok = $false
  }

  # ---- 7. 端口 ----
  $r.Port3090Free = -not (Test-PortListening -Port 3090)
  $r.Port8188Free = -not (Test-PortListening -Port 8188)
  if (-not $r.Port3090Free) { Write-Warn '端口 3090 已被占用（若已有 Studio 在跑属正常）' }
  if (-not $r.Port8188Free) { Write-Warn '端口 8188 已被占用（若已有 ComfyUI 在跑属正常）' }

  # ---- 8. 网络 ----
  $targets = @(
    @{ Name = 'ModelScope'; Url = 'https://modelscope.cn' },
    @{ Name = 'PyPI 镜像';  Url = 'https://pypi.tuna.tsinghua.edu.cn/simple/' },
    @{ Name = 'GitHub';     Url = 'https://codeload.github.com' }
  )
  $okCount = 0
  foreach ($t in $targets) {
    try {
      $null = Invoke-WebRequest -Uri $t.Url -TimeoutSec 12 -UseBasicParsing -Method Head
      Write-Ok "网络可达：$($t.Name)"
      $okCount++
    } catch {
      try {
        $null = Invoke-WebRequest -Uri $t.Url -TimeoutSec 12 -UseBasicParsing
        Write-Ok "网络可达：$($t.Name)"
        $okCount++
      } catch {
        Write-Warn "网络不可达：$($t.Name)"
      }
    }
  }
  $r.NetworkOk = ($okCount -ge 2)
  if (-not $r.NetworkOk) { $r.Warnings += '网络连通性差，下载阶段可能很慢' }

  # ---- 汇总 ----
  Write-Host ''
  if ($r.Blockers.Count -gt 0) {
    Write-Err "存在 $($r.Blockers.Count) 项阻塞问题，无法继续："
    $r.Blockers | ForEach-Object { Write-Host "       - $_" -ForegroundColor Red }
  } elseif ($r.Warnings.Count -gt 0) {
    Write-Warn "预检通过，但有 $($r.Warnings.Count) 项提醒（不阻塞安装）"
  } else {
    Write-Ok '预检全部通过'
  }

  return $r
}
