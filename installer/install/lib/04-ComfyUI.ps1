# =============================================================================
#  04-ComfyUI.ps1 — 部署 ComfyUI
# =============================================================================

function Invoke-ComfyUIPhase {
  param([string]$Distro, [switch]$Force)

  Write-Step '部署 ComfyUI'

  if (Test-Phase 'comfyui' -and -not $Force) {
    Write-Ok '已安装过，跳过'
    return
  }

  $code = Invoke-WslScriptStream -Distro $Distro `
            -LocalPath (Join-Path $script:WslScriptDir '30-comfyui.sh')
  if ($code -ne 0) { throw "ComfyUI 部署失败（退出码 $code）" }

  # 可选自定义节点包（Kandinsky SR，工作流 12 用）。失败不阻塞主链路。
  Write-Info '安装可选自定义节点包（Kandinsky SR）…'
  $cnCode = Invoke-WslScriptStream -Distro $Distro `
              -LocalPath (Join-Path $script:WslScriptDir '35-custom-nodes.sh')
  if ($cnCode -ne 0) {
    Write-Warn '自定义节点包安装未完成，工作流 12 可能不可用（不影响其余 11 套）'
  } else {
    Write-Ok '自定义节点包就绪'
  }

  Set-Phase 'comfyui'
  Write-Ok 'ComfyUI 就绪'
}
