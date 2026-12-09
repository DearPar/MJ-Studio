# =============================================================================
#  03-Python.ps1 — 安装 PyTorch (CUDA, aarch64)
# =============================================================================

function Invoke-PythonPhase {
  param([string]$Distro, [switch]$Force)

  Write-Step '安装 PyTorch + CUDA（aarch64 原生）'

  if (Test-Phase 'torch' -and -not $Force) {
    Write-Ok '已安装过，跳过'
    return
  }

  # 先按 cu134（匹配 CUDA 13.4/13.5 驱动）安装，失败回退 cu132
  $indexes = @(
    'https://download.pytorch.org/whl/cu134',
    'https://download.pytorch.org/whl/cu132',
    'https://download.pytorch.org/whl/cu130'
  )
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
