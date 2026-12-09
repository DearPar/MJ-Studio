# =============================================================================
#  07-Verify.ps1 — 安装后自检（含启动 ComfyUI 做真实 API 校验）
# =============================================================================

function Invoke-VerifyPhase {
  param([string]$Distro, [int]$ComfyPort = 8188, [switch]$SkipStart, [switch]$Force)

  Write-Step '安装后自检'

  if (Test-Phase 'verify' -and -not $Force) {
    Write-Ok '已通过自检，跳过'
    return $true
  }

  # ---- 1. 离线检查（架构 / torch / 源码 / 模型文件）----
  $code = Invoke-WslScriptStream -Distro $Distro `
            -LocalPath (Join-Path $script:WslScriptDir '50-verify.sh')
  $offlineOk = ($code -eq 0)
  if ($offlineOk) { Write-Ok '离线自检通过' } else { Write-Warn "离线自检有 $code 项失败" }

  if ($SkipStart) {
    if ($offlineOk) { Set-Phase 'verify' }
    return $offlineOk
  }

  # ---- 2. 启动 ComfyUI（若未在跑）----
  $running = $false
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$ComfyPort/system_stats" -TimeoutSec 3 -UseBasicParsing
    $running = ($r.StatusCode -eq 200)
  } catch { }

  if (-not $running) {
    Write-Info '启动 ComfyUI（后台）…'
    Start-Process -FilePath 'wsl.exe' `
      -ArgumentList @('-d', $Distro, '-u', 'root', '--', 'bash', '/srv/qiyu/start-comfyui.sh') `
      -WindowStyle Minimized | Out-Null
  } else {
    Write-Info 'ComfyUI 已在运行'
  }

  Write-Info '等待 ComfyUI 就绪（最多 180 秒）…'
  if (-not (Wait-HttpOk -Url "http://127.0.0.1:$ComfyPort/system_stats" -TimeoutSec 180)) {
    Write-Err 'ComfyUI 未能在 180 秒内就绪'
    Write-Info '可手动排查：wsl -d ' + $Distro + ' -u root -- bash /srv/qiyu/start-comfyui.sh'
    return $false
  }

  # ---- 3. API 校验 ----
  try {
    $stats = Invoke-RestMethod -Uri "http://127.0.0.1:$ComfyPort/system_stats" -TimeoutSec 20
    $dev = $stats.devices | Select-Object -First 1
    Write-Ok "ComfyUI $($stats.system.comfyui_version) / torch $($stats.system.pytorch_version)"
    Write-Ok "GPU：$($dev.name)"
    Write-Info ("显存总量 {0:N1} GB" -f ($dev.vram_total / 1GB))

    $oi = Invoke-RestMethod -Uri "http://127.0.0.1:$ComfyPort/object_info" -TimeoutSec 60
    $names = $oi.PSObject.Properties.Name
    $need = @('MiniMaxH3ReferenceToVideo','MiniMaxH3ImageToVideo','MiniMaxH3LatentUpscaleWithModel',
              'MiniMaxH3FunControlNetApply','MiniMaxH3SigmaShift','BlockSparseAttention',
              'UNETLoader','CLIPLoader','VAELoader','LoraLoaderModelOnly','LatentUpscaleModelLoader')
    $miss = @()
    foreach ($n in $need) {
      if ($names -contains $n) { Write-Ok "节点 $n" } else { Write-Warn "节点缺失 $n"; $miss += $n }
    }
    Write-Info "节点总数：$($names.Count)"

    # 模型可见性
    $unets = $oi.UNETLoader.input.required.unet_name[0]
    if ($unets -is [array]) {
      $hit = $unets | Where-Object { $_ -match 'minimax_h3_fl2va_pruned_int8' }
      if ($hit) { Write-Ok "主模型可见：$hit" } else { Write-Warn '主模型未出现在 UNETLoader 列表中' }
    }

    if ($miss.Count -gt 0) { Write-Warn "缺失 $($miss.Count) 个节点，相关功能不可用" }
    else { Set-Phase 'verify'; Write-Ok '自检全部通过' }
    return ($miss.Count -eq 0)
  } catch {
    Write-Err "API 校验失败：$($_.Exception.Message)"
    return $false
  }
}
