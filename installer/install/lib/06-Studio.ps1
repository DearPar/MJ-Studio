# =============================================================================
#  06-Studio.ps1 — 部署 Qiyu Studio 到安装目录并生成启动器
# =============================================================================

function Copy-Tree {
  param([string]$Source, [string]$Destination)
  if (-not (Test-Path -LiteralPath $Source)) { throw "源目录不存在: $Source" }
  [System.IO.Directory]::CreateDirectory($Destination) | Out-Null
  $root = (Resolve-Path -LiteralPath $Source).Path.TrimEnd('\')
  $files = Get-ChildItem -LiteralPath $root -Recurse -File -Force
  foreach ($f in $files) {
    $rel = $f.FullName.Substring($root.Length).TrimStart('\')
    $tf  = Join-Path $Destination $rel
    $td  = [System.IO.Path]::GetDirectoryName($tf)
    if (-not (Test-Path -LiteralPath $td)) { [System.IO.Directory]::CreateDirectory($td) | Out-Null }
    [System.IO.File]::Copy($f.FullName, $tf, $true)
  }
  return $files.Count
}

function New-Shortcut {
  param([string]$LinkPath, [string]$TargetPath, [string]$WorkDir, [string]$Desc, [string]$IconPath)
  try {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($LinkPath)
    $sc.TargetPath = $TargetPath
    $sc.WorkingDirectory = $WorkDir
    $sc.Description = $Desc
    if ($IconPath -and (Test-Path -LiteralPath $IconPath)) { $sc.IconLocation = $IconPath }
    $sc.Save()
    return $true
  } catch { return $false }
}

function Invoke-StudioPhase {
  param([string]$Distro, [string]$InstallDir, [switch]$Force)

  Write-Step '部署 Qiyu Studio'

  if (Test-Phase 'studio' -and -not $Force -and (Test-Path (Join-Path $InstallDir 'studio\server\src\index.js'))) {
    Write-Ok '已部署，跳过'
  } else {
    $srcStudio = Join-Path $script:RuntimeDir 'studio'
    $dstStudio = Join-Path $InstallDir 'studio'
    Write-Info "复制 Studio 到 $dstStudio"
    $n = Copy-Tree -Source $srcStudio -Destination $dstStudio
    Write-Ok "已复制 $n 个文件"

    # ffmpeg
    $srcFf = Join-Path $script:RuntimeDir 'ffmpeg'
    $dstFf = Join-Path $InstallDir 'runtime\ffmpeg'
    if (Test-Path -LiteralPath $srcFf) {
      $m = Copy-Tree -Source $srcFf -Destination $dstFf
      Write-Ok "已复制 ffmpeg（$m 个文件）"
    }

    # node（便携版，按需复制，体积较大）
    $srcNode = Join-Path $script:RuntimeDir 'node'
    $dstNode = Join-Path $InstallDir 'runtime\node'
    if ((Test-Path -LiteralPath $srcNode) -and -not (Test-Path (Join-Path $dstNode 'node.exe'))) {
      Write-Info '复制便携 Node 运行时…'
      $k = Copy-Tree -Source $srcNode -Destination $dstNode
      Write-Ok "已复制 Node（$k 个文件）"
    }
    Set-Phase 'studio'
  }

  # ---- 写 .env ----
  $envPath = Join-Path $InstallDir 'studio\.env'
  $ffmpeg  = Join-Path $InstallDir 'runtime\ffmpeg\ffmpeg.exe'
  $ffprobe = Join-Path $InstallDir 'runtime\ffmpeg\ffprobe.exe'
  $envBody = @"
# 由 Qiyu Studio 安装器生成 $(Get-Date -Format 'yyyy-MM-dd HH:mm')
# 如需修改，改完重启 Studio 生效
PORT=3090
COMFYUI_URL=http://127.0.0.1:8188

# ComfyUI 运行在 WSL 中，以下两项留空（Windows 路径对 Linux 侧无效）
COMFYUI_DIR=
COMFYUI_PYTHON=

# 参考信息：WSL 内模型目录
COMFY_MODELS_ROOT=

FFMPEG_PATH=$ffmpeg
FFPROBE_PATH=$ffprobe

HF_HOME=
TORCH_HOME=
LOCAL_VLM_DIR=
LOCAL_VLM_MODEL=Qwen/Qwen2.5-VL-3B-Instruct
"@
  [System.IO.File]::WriteAllText($envPath, $envBody, (New-Object System.Text.UTF8Encoding($false)))
  Write-Ok '.env 已生成（路径已适配本机）'

  # ---- 推送 ComfyUI 启动脚本到 WSL 固定位置 ----
  try {
    $remoteStart = '/srv/qiyu/start-comfyui.sh'
    Send-WslScript -Distro $Distro `
      -LocalPath (Join-Path $script:WslScriptDir 'start-comfyui.sh') `
      -RemotePath $remoteStart
    Invoke-Wsl -Distro $Distro -Command 'chmod +x /srv/qiyu/start-comfyui.sh && echo ok' -AsRoot | Out-Null
    Write-Ok 'ComfyUI 启动脚本已部署到 /srv/qiyu/start-comfyui.sh'
  } catch { Write-Warn "启动脚本推送失败：$($_.Exception.Message)" }

  # ---- 生成启动器 ----
  $nodeDir = Join-Path $InstallDir 'runtime\node'

  $startStudio = @"
@echo off
chcp 65001 >nul
setlocal
set "PATH=$nodeDir;%PATH%"
cd /d "$(Join-Path $InstallDir 'studio')"
echo ============================================================
echo   Qiyu Studio  (http://127.0.0.1:3090)
echo ============================================================
node server/src/index.js
echo.
echo [Studio exited] Press any key to close...
pause >nul
"@
  [System.IO.File]::WriteAllText((Join-Path $InstallDir '启动-Studio.cmd'), $startStudio, (New-Object System.Text.UTF8Encoding($false)))

  $startAll = @"
@echo off
chcp 65001 >nul
setlocal
echo ============================================================
echo   Qiyu Studio - full stack
echo   ComfyUI (WSL) : http://127.0.0.1:8188
echo   Studio        : http://127.0.0.1:3090
echo ============================================================
echo.
start "ComfyUI (WSL)" wsl -d $Distro -u root -- bash /srv/qiyu/start-comfyui.sh
echo Waiting for ComfyUI...
timeout /t 25 /nobreak >nul
start "Qiyu Studio" cmd /c ""$(Join-Path $InstallDir '启动-Studio.cmd')""
timeout /t 6 /nobreak >nul
start "" "http://127.0.0.1:3090"
echo.
echo Done. Keep both windows open.
timeout /t 6 /nobreak >nul
"@
  [System.IO.File]::WriteAllText((Join-Path $InstallDir '启动-全套.cmd'), $startAll, (New-Object System.Text.UTF8Encoding($false)))

  $stopAll = @"
@echo off
chcp 65001 >nul
echo Stopping Studio...
taskkill /F /IM node.exe >nul 2>&1
echo Stopping WSL...
wsl --shutdown
echo Stopped.
timeout /t 3 /nobreak >nul
"@
  [System.IO.File]::WriteAllText((Join-Path $InstallDir '停止-全套.cmd'), $stopAll, (New-Object System.Text.UTF8Encoding($false)))
  Write-Ok '启动器已生成（启动-全套 / 启动-Studio / 停止-全套）'

  # ---- 桌面快捷方式 ----
  $desktop = [Environment]::GetFolderPath('Desktop')
  $lnk = Join-Path $desktop 'Qiyu Studio.lnk'
  $ok = New-Shortcut -LinkPath $lnk `
          -TargetPath (Join-Path $InstallDir '启动-全套.cmd') `
          -WorkDir $InstallDir `
          -Desc 'Qiyu Studio 本地 AI 视频工作台'
  if ($ok) { Write-Ok "桌面快捷方式已创建：$lnk" } else { Write-Warn '桌面快捷方式创建失败（不影响使用）' }
}
