# =============================================================================
#  03-Python.ps1 — 安装 PyTorch (CUDA, aarch64)
# =============================================================================

function Invoke-PythonPhase {
  param([string]$Distro, [switch]$Force)

  # 按安装包架构选 PyTorch 轮子：ARM64 用 cu13x，x64 用 cu12x/cu11x（兼容 50/40/30 系）
  $pkgArch = 'arm64'
  $archMarker = Join-Path $script:PkgRoot 'install\package-arch.txt'
  if (Test-Path -LiteralPath $archMarker) {
    $pkgArch = (Get-Content -LiteralPath $archMarker -Raw).Trim().ToLower()
  }

  if ($pkgArch -eq 'arm64') {
    Write-Step '安装 PyTorch + CUDA（aarch64 原生）'
  } else {
    Write-Step "安装 PyTorch + CUDA（$pkgArch / x86_64 轮子）"
  }

  if (Test-Phase 'torch' -and -not $Force) {
    Write-Ok '已安装过，跳过'
    return
  }

  if ($pkgArch -eq 'arm64') {
    # cu134（匹配 CUDA 13.4/13.5 驱动）→ 回退 cu132 / cu130
    $indexes = @(
      'https://download.pytorch.org/whl/cu134',
      'https://download.pytorch.org/whl/cu132',
      'https://download.pytorch.org/whl/cu130'
    )
  } else {
    # x64：cu128 覆盖 RTX 50 系（Blackwell），逐级回退到 cu118 兼容老卡
    $indexes = @(
      'https://download.pytorch.org/whl/cu128',
      'https://download.pytorch.org/whl/cu126',
      'https://download.pytorch.org/whl/cu124',
      'https://download.pytorch.org/whl/cu121',
      'https://download.pytorch.org/whl/cu118'
    )
  }
  $ok = $false
  foreach ($idx in $indexes) {
    Write-Info "尝试索引：$idx"
    $code = Invoke-WslScriptStream -Distro $Distro `
              -LocalPath (Join-Path $script:WslScriptDir '20-torch.sh') `
              -ScriptArgs @($idx)
    if ($code -eq 0) { $ok = $true; break }
    Write-Warn "该索引失败（退出码 $code），换下一个"
  }
  if (-not $ok) { throw 'PyTorch 安装失败：所有 CUDA 索引均未成功' }

  Set-Phase 'torch'
  Write-Ok 'PyTorch CUDA 就绪'
}
