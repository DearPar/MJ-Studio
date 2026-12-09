# =============================================================================
#  05-Models.ps1 — 下载模型权重
# =============================================================================

function Get-ModelSelection {
  param([ValidateSet('core','standard','full')][string]$Tier = 'full')
  $manifestPath = Join-Path $script:PkgRoot 'install\models.json'
  $j = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $order = @{ 'core' = 0; 'standard' = 1; 'full' = 2 }
  $limit = $order[$Tier]
  return @($j.models | Where-Object { $order[$_.tier] -le $limit })
}

function Invoke-ModelsPhase {
  param([string]$Distro, [ValidateSet('core','standard','full')][string]$Tier = 'full', [switch]$Force)

  Write-Step "下载模型权重（档位：$Tier）"

  if (Test-Phase 'models' -and -not $Force) {
    Write-Ok '已下载过，跳过（用 -ForceModels 可强制重新校验）'
    return
  }

  $sel = Get-ModelSelection -Tier $Tier
  if (-not $sel -or $sel.Count -eq 0) { throw '模型清单为空，请检查 install\models.json' }

  $totalGB = [math]::Round((($sel | Measure-Object -Property sizeGB -Sum).Sum), 1)
  Write-Info "共 $($sel.Count) 个文件，约 $totalGB GB"
  $free = 0
  try {
    $code = Invoke-Wsl -Distro $Distro -Command "df -BG --output=avail /srv | tail -1 | tr -dc '0-9'" -AsRoot
    $free = [int]($code.Out.Trim())
  } catch { }
  if ($free -gt 0) {
    Write-Info "WSL 内可用空间 ${free} GB"
    if ($free -lt ($totalGB + 5)) {
      throw "磁盘空间不足：需要约 $($totalGB + 5)GB，可用 ${free}GB"
    }
  }

  # ---- 生成 aria2 输入清单 与 校验清单 ----
  $sb = New-Object System.Text.StringBuilder
  $mb = New-Object System.Text.StringBuilder
  $idx = 0
  $hfCount = 0
  foreach ($m in $sel) {
    $idx++
    # 支持逐条指定镜像：huggingface 走 hf-mirror（分支 main），缺省走 ModelScope（分支 master）
    if ($m.mirror -eq 'huggingface') {
      $url = "https://hf-mirror.com/$($m.repo)/resolve/main/$($m.remote)"
      $hfCount++
    } else {
      $url = "https://modelscope.cn/models/$($m.repo)/resolve/master/$($m.remote)"
    }
    $dir  = "/srv/qiyu/ComfyUI/models/$($m.destDir)"
    $name = Split-Path -Leaf $m.remote
    [void]$sb.AppendLine($url)
    [void]$sb.AppendLine("  dir=$dir")
    [void]$sb.AppendLine("  out=$name")
    [void]$mb.AppendLine("$dir|$($m.sizeGB)|$name")
    Write-Host ("      {0,2}. {1,-58} {2,6:N2} GB  [{3}]" -f $idx, $name, $m.sizeGB, $(if ($m.mirror -eq 'huggingface') { 'HF' } else { 'MS' })) -ForegroundColor DarkGray
  }
  if ($hfCount -gt 0) {
    Write-Info "$hfCount 个文件走 hf-mirror（单流较慢，aria2 会自动多连接）"
  }

  $tmpList = Join-Path $env:TEMP 'qiyu-model-list.txt'
  $tmpMan  = Join-Path $env:TEMP 'qiyu-model-manifest.tsv'
  [System.IO.File]::WriteAllText($tmpList, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
  [System.IO.File]::WriteAllText($tmpMan,  $mb.ToString(), (New-Object System.Text.UTF8Encoding($false)))

  Write-Info '推送清单到 WSL…'
  Send-WslScript -Distro $Distro -LocalPath $tmpList -RemotePath '/root/qiyu-model-list.txt'
  Send-WslScript -Distro $Distro -LocalPath $tmpMan  -RemotePath '/root/qiyu-model-manifest.tsv'

  Write-Info '开始下载（可中断，重跑会自动续传）…'
  $code = Invoke-WslScriptStream -Distro $Distro `
            -LocalPath (Join-Path $script:WslScriptDir '40-models.sh') `
            -ScriptArgs @('/root/qiyu-model-list.txt', '/root/qiyu-model-manifest.tsv', '4', '16')

  Remove-Item -LiteralPath $tmpList, $tmpMan -Force -ErrorAction SilentlyContinue

  if ($code -ne 0) {
    throw "有 $code 个模型文件未完成。修复网络后重新运行安装程序即可续传。"
  }

  Set-Phase 'models'
  Write-Ok "模型下载完成（$($sel.Count) 个文件 / $totalGB GB）"
}
