# =============================================================================
#  02-Wsl.ps1 — 准备 WSL 发行版并安装系统级依赖
# =============================================================================

function Write-WslConfig {
  param([double]$TotalRamGB)

  $cfgPath = Join-Path $env:USERPROFILE '.wslconfig'
  $marker  = '# >>> QiyuStudio managed >>'
  $existing = if (Test-Path -LiteralPath $cfgPath) { Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 } else { '' }

  if ($existing -match '(?m)^\s*memory\s*=') {
    Write-Warn '已存在 memory 配置，不覆盖（如需更大内存请手动调整 .wslconfig）'
    return
  }
  if ($existing -match [regex]::Escape($marker)) {
    Write-Info '.wslconfig 已含托管配置，跳过'
    return
  }

  # 留 8-16GB 给 Windows，其余给 WSL
  $reserveGB = if ($TotalRamGB -ge 96) { 24 } elseif ($TotalRamGB -ge 64) { 18 } else { 10 }
  $memGB = [math]::Floor($TotalRamGB - $reserveGB)
  if ($memGB -lt 8) { $memGB = [math]::Max(8, [math]::Floor($TotalRamGB * 0.6)) }

  $block = @"

$marker
[wsl2]
# 由 Qiyu Studio 安装器写入；删除本段即可恢复默认
memory=${memGB}GB
processors=$([Environment]::ProcessorCount)
swap=16GB
# <<< QiyuStudio managed <<<
"@
  try {
    Add-Content -LiteralPath $cfgPath -Value $block -Encoding UTF8
    Write-Ok ".wslconfig 已写入内存配额 ${memGB}GB / $([Environment]::ProcessorCount) 核"
    Write-Info '该配置在下次 WSL 重启后生效'
  } catch {
    Write-Warn "写入 .wslconfig 失败：$($_.Exception.Message)"
  }
}

function New-QiyuDistro {
  param([string]$Distro, [string]$DataDir)

  Write-Info "创建独立发行版 $Distro（不影响你已有的发行版）"

  # 先确保有一个可用的 Ubuntu 源
  $distros = Get-WslDistros
  $src = 'Ubuntu-24.04'
  if (-not ($distros -contains $src)) {
    Write-Info '未找到 Ubuntu-24.04，正在安装（可能需要管理员权限）'
    & wsl.exe --install -d Ubuntu-24.04 --no-launch 2>&1 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    if (-not (Test-WslDistro $src)) {
      throw 'Ubuntu-24.04 安装失败，请手动执行 wsl --install -d Ubuntu-24.04 后重试'
    }
    Write-Ok 'Ubuntu-24.04 已就绪'
  }

  # 源发行版过大时不建议复制（会连带用户数据）
  $srcGb = Get-WslVhdSizeGB -Name $src
  if ($srcGb -gt 12) {
    Write-Warn "已有 $src 占用 ${srcGb}GB，复制会连带你的数据且耗时很长"
    Write-Warn "改为直接复用 $src，本安装器的所有内容都隔离在 $script:WslPrefix 下"
    return $src
  }

  # 导出 → 导入为新发行版
  $tmpTar = Join-Path $env:TEMP "qiyu-wsl-base.tar"
  if (Test-Path -LiteralPath $tmpTar) { Remove-Item -LiteralPath $tmpTar -Force }
  Write-Info "导出基础镜像（约 2GB，稍等）…"
  & wsl.exe --export $src $tmpTar 2>&1 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
  if (-not (Test-Path -LiteralPath $tmpTar)) { throw '导出失败，无法创建独立发行版' }

  if (Test-WslDistro $Distro) {
    Write-Info "$Distro 已存在，跳过导入"
  } else {
    Write-Info "导入为 $Distro …"
    & wsl.exe --import $Distro $DataDir $tmpTar --version 2 2>&1 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    if (-not (Test-WslDistro $Distro)) { throw "导入 $Distro 失败" }
    Write-Ok "$Distro 创建完成"
  }
  Remove-Item -LiteralPath $tmpTar -Force -ErrorAction SilentlyContinue
  return $Distro
}

function Invoke-WslPhase {
  param([string]$Distro, [string]$DataDir, [double]$TotalRamGB, [switch]$Force)

  Write-Step '准备 WSL 环境'

  if (Test-Phase 'wsl' -and -not $Force) {
    Write-Ok '已安装过，跳过（用 -Force 可强制重跑）'
    return $Distro
  }

  # 1. 选定发行版
  if (Test-WslDistro $Distro) {
    Write-Ok "$Distro 已存在，直接复用"
  } else {
    $used = New-QiyuDistro -Distro $Distro -DataDir $DataDir
    $Distro = $used
  }

  # 2. 内存配额
  Write-WslConfig -TotalRamGB $TotalRamGB

  # 3. 基础依赖
  Write-Info '安装系统依赖（python3-venv / ffmpeg / aria2 等）…'
  $code = Invoke-WslScriptStream -Distro $Distro -LocalPath (Join-Path $script:WslScriptDir '10-bootstrap.sh')
  if ($code -ne 0) { throw "系统依赖安装失败（退出码 $code）" }

  Set-Phase 'wsl'
  Set-Phase 'distro' $Distro
  Write-Ok 'WSL 环境就绪'
  return $Distro
}
