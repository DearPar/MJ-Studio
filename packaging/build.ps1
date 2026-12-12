#Requires -Version 5.1
<#
  AI短片/漫剧工作台 打包构建（便携 zip + Windows 安装程序）

  产物（packaging/dist/）：
    Qiyu-Studio-Setup-arm64-v1.1.0.exe     安装程序（桌面直接生成 AI短片·漫剧工作台.exe）
    Qiyu-Studio-Setup-x64-v1.1.0.exe       安装程序
    Qiyu-Studio-Windows-ARM64-v1.1.0.zip   便携版
    Qiyu-Studio-Windows-x64-v1.1.0.zip     便携版
    Qiyu-Studio-macOS-AppleSilicon-v1.1.0.zip

  用法：
    powershell -ExecutionPolicy Bypass -File packaging\build.ps1                    # 安装包 + 便携包
    powershell -ExecutionPolicy Bypass -File packaging\build.ps1 -Format installer   # 只出安装程序
    powershell -ExecutionPolicy Bypass -File packaging\build.ps1 -Targets win-x64 -SkipBuild
#>
param(
  [string[]]$Targets = @('win-arm64', 'win-x64', 'darwin-arm64'),
  [string]$NodeVersion = 'v22.23.4',
  [switch]$SkipBuild,
  [ValidateSet('both', 'zip', 'installer')]
  [string]$Format = 'both',
  # 测试模式：安装到 %LOCALAPPDATA%、注册表写 HKCU，无需 UAC，用于自动验证
  [switch]$TestMode,
  # 把 FFmpeg / Python / ComfyUI 源码预装进 app\deps（体积增大，开箱可用）
  [switch]$WithDeps,
  # 只准备 stage，不压缩（避免大包压缩耗时超过工具超时，可分段执行）
  [switch]$StageOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# powershell -File 传进来的数组会是一个 "a,b" 字符串，这里统一拆开
$Targets = @($Targets | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })

$PkgDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Studio = Split-Path -Parent $PkgDir
$Cache = Join-Path $PkgDir '.cache'
$StageRoot = Join-Path $PkgDir '.stage'
$Dist = Join-Path $PkgDir 'dist'
$Version = (Get-Content (Join-Path $Studio 'package.json') -Raw | ConvertFrom-Json).version

New-Item -ItemType Directory -Force -Path $Dist, $Cache, $StageRoot | Out-Null

function Write-Step($msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "   OK  $msg" -ForegroundColor Green }
function Write-Info($msg) { Write-Host "   $msg" -ForegroundColor DarkGray }

# ---------- 1. 构建前端 ----------
if (-not $SkipBuild) {
  Write-Step '构建前端（web/dist）'
  Push-Location $Studio
  try {
    & npm --prefix web run build 2>&1 | Select-Object -Last 3 | ForEach-Object { Write-Info $_ }
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败' }
    Write-Ok 'web/dist 已生成'
  } finally { Pop-Location }
}

# ---------- 2. 应用载荷 ----------
function Copy-AppPayload([string]$AppDir) {
  New-Item -ItemType Directory -Force -Path $AppDir | Out-Null

  Copy-Item (Join-Path $Studio 'server\src')      (Join-Path $AppDir 'server\src') -Recurse -Force
  Copy-Item (Join-Path $Studio 'server\scripts')  (Join-Path $AppDir 'server\scripts') -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item (Join-Path $Studio 'server\package.json') (Join-Path $AppDir 'server\package.json') -Force
  Copy-Item (Join-Path $Studio 'web\dist')        (Join-Path $AppDir 'web\dist') -Recurse -Force
  Copy-Item (Join-Path $Studio 'skills')          (Join-Path $AppDir 'skills') -Recurse -Force
  Copy-Item (Join-Path $Studio 'workflows')       (Join-Path $AppDir 'workflows') -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item (Join-Path $Studio 'package.json')    (Join-Path $AppDir 'package.json') -Force

  # server 依赖（剔除 file:.. 的根包链接，运行时不引用它）
  $nm = Join-Path $AppDir 'server\node_modules'
  robocopy (Join-Path $Studio 'server\node_modules') $nm /E /NFL /NDL /NJH /NJS /NP /XD (Join-Path $Studio 'server\node_modules\qiyu-studio') | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "复制 server/node_modules 失败 ($LASTEXITCODE)" }

  # 环境模板（不含任何本机密钥）
  $envExample = Join-Path $Studio '.env.example'
  if (Test-Path $envExample) { Copy-Item $envExample (Join-Path $AppDir '.env.example') -Force }
  $cfgExample = Join-Path $Studio 'config\extra_model_paths.example.yaml'
  if (Test-Path $cfgExample) {
    New-Item -ItemType Directory -Force -Path (Join-Path $AppDir 'config') | Out-Null
    Copy-Item $cfgExample (Join-Path $AppDir 'config\extra_model_paths.example.yaml') -Force
  }

  New-Item -ItemType Directory -Force -Path (Join-Path $AppDir 'server\data') | Out-Null
  Write-Ok '应用文件已就位'
}

# ---------- 3. 运行时 ----------
function Add-NodeRuntime([string]$Root, [string]$Target) {
  $runtimeDir = Join-Path $Root 'runtime\node'
  New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null

  $inner = "node-$NodeVersion-$Target"
  if ($Target -like 'win-*') {
    $zip = Join-Path $Cache "$inner.zip"
    if (-not (Test-Path $zip)) { throw "缺少运行时：$zip" }
    & tar -xf $zip -C $runtimeDir --strip-components=1 "$inner/node.exe" "$inner/LICENSE"
    if ($LASTEXITCODE -ne 0) { throw "解压 $Target 运行时失败" }
    if (Test-Path (Join-Path $runtimeDir 'LICENSE')) { Move-Item (Join-Path $runtimeDir 'LICENSE') (Join-Path $runtimeDir 'LICENSE.node') -Force }
    Write-Ok "Node 运行时（$Target）已放入"
  } else {
    $tar = Join-Path $Cache "$inner.tar.gz"
    if (-not (Test-Path $tar)) { throw "缺少运行时：$tar" }
    & tar -xzf $tar -C $runtimeDir --strip-components=1 "$inner/bin/node" "$inner/LICENSE"
    if ($LASTEXITCODE -ne 0) { throw "解压 $Target 运行时失败" }
    if (Test-Path (Join-Path $runtimeDir 'LICENSE')) { Move-Item (Join-Path $runtimeDir 'LICENSE') (Join-Path $runtimeDir 'LICENSE.node') -Force }
    Write-Ok "Node 运行时（$Target）已放入"
  }
}

# ---------- 4. 启动器与说明 ----------
function Add-LauncherExe([string]$Root) {
  # 桌面那个 exe：由 launcher.nsi 编译而来，读注册表定位安装目录
  # 文件名带间隔号（Windows 文件名不能含 /），显示名仍是「AI短片/漫剧工作台」
  $name = 'AI短片·漫剧工作台.exe'
  $src = Join-Path $PkgDir ".tools\out\$name"
  if (-not (Test-Path $src)) {
    throw "缺少启动器 exe：$src`n先编译它：makensis /DPROJ_ROOT=... launcher.nsi"
  }
  Copy-Item $src (Join-Path $Root $name) -Force
  Write-Ok "$name（启动器）已放入"
}

function Write-Launchers([string]$Root, [string]$Target) {
  if ($Target -like 'win-*') {
    # launch.cmd：给 AI短片·漫剧工作台.exe 静默调用，数据写到 %LOCALAPPDATA%，日志落盘
    # 全部 ASCII，避免代码页问题
    # launch.cmd：给启动器静默调用。整个文件保持纯 ASCII ——
    # cmd 按系统代码页（GBK）解析脚本，写死中文路径会变乱码；数据目录优先用启动器传入的参数，
    # 回退也用 ASCII 路径（AIStudio），保证任何情况下都不会写进安装目录。
    $silent = @'
@echo off
setlocal
set "ROOT=%~dp0"
if not "%~1"=="" set "STUDIO_DATA_DIR=%~1"
if not defined STUDIO_DATA_DIR set "STUDIO_DATA_DIR=%LOCALAPPDATA%\AIStudio\data"
if not exist "%STUDIO_DATA_DIR%" mkdir "%STUDIO_DATA_DIR%"
echo [launch] %DATE% %TIME% data=%STUDIO_DATA_DIR% >> "%STUDIO_DATA_DIR%\studio.log"
cd /d "%ROOT%app"
"%ROOT%runtime\node\node.exe" server\src\index.js >> "%STUDIO_DATA_DIR%\studio.log" 2>&1
'@
    [System.IO.File]::WriteAllText((Join-Path $Root 'launch.cmd'), ($silent -replace "(?<!`r)`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))

    # 调试用：带控制台与实时日志，排查问题时双击它
    $cmd = @'
@echo off
chcp 65001 >nul
setlocal
set "ROOT=%~dp0"
set "DATA=%LOCALAPPDATA%\AIStudio\data"
if not exist "%DATA%" mkdir "%DATA%"
set "STUDIO_DATA_DIR=%DATA%"
set "NODE=%ROOT%runtime\node\node.exe"
if not exist "%NODE%" set "NODE=node"
if not exist "%ROOT%app\server\src\index.js" (
  echo [错误] app 目录不完整，请重新安装。
  pause
  exit /b 2
)
netstat -ano | findstr /R /C:"127.0.0.1:3090 .*LISTENING" >nul
if errorlevel 1 (
  start "" cmd /c "timeout /t 6 >nul & start http://127.0.0.1:3090"
) else (
  start "" http://127.0.0.1:3090
)
cd /d "%ROOT%app"
"%NODE%" server\src\index.js
if errorlevel 1 (
  echo.
  echo [错误] 工作台退出，请把上面的报错截图反馈。
  pause
)
'@
    [System.IO.File]::WriteAllText((Join-Path $Root '启动工作台（调试）.cmd'), ($cmd -replace "(?<!`r)`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))

    # 可靠停止服务：只杀「命令行里带本安装目录」的 node，不误伤其他 Node 程序
    # （纯 ASCII，交给 powershell -File 调用）
    $stopPs1 = @'
param([string]$Root)
# Stop Qiyu/AI-studio node processes only (matched by command line), never other Node apps.
if (-not $Root) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$hits = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  if (-not $_.CommandLine) { return $false }
  if ($_.CommandLine -notmatch 'server[\\/]src[\\/]index\.js') { return $false }
  ($_.CommandLine -like "*$Root*") -or ($_.CommandLine -like '*AI短片*') -or ($_.CommandLine -like '*Qiyu Studio*')
}
foreach ($h in $hits) {
  try { Stop-Process -Id $h.ProcessId -Force -ErrorAction Stop; Write-Host "stopped pid $($h.ProcessId)" } catch { }
}
if (-not $hits) { Write-Host "no running instance" }
'@
    [System.IO.File]::WriteAllText((Join-Path $Root 'stop-service.ps1'), ($stopPs1 -replace "(?<!`r)`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))

    Write-Ok 'launch.cmd / 调试启动 / 停止脚本 已生成'
  } else {
    $sh = @'
#!/bin/bash
# Qiyu Studio · macOS Apple Silicon 启动器
cd "$(dirname "$0")" || exit 2
NODE="./runtime/node/bin/node"
if [ ! -x "$NODE" ]; then NODE="$(command -v node)"; fi
if [ -z "$NODE" ]; then
  echo "未找到 Node 运行时：runtime/node/bin/node 缺失，且系统没有 node"
  read -n 1 -s -r -p "按任意键关闭…"
  exit 2
fi
cd app || exit 2
( sleep 6; open "http://127.0.0.1:3090" >/dev/null 2>&1 ) &
exec "$NODE" server/src/index.js
'@
    $launcher = Join-Path $Root '启动工作台.command'
    [System.IO.File]::WriteAllText($launcher, ($sh -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
    Write-Ok '启动工作台.command 已生成（首次使用需 chmod +x）'
  }

  $readme = @"
AI短片/漫剧工作台 v$Version · $Target
============================================================

启动：双击「AI短片·漫剧工作台.exe」（或桌面上那个同名图标），浏览器会自动打开 http://127.0.0.1:3090
      它是静默启动的，不会留黑框；服务已在运行时只会再打开一次网页。
停止：开始菜单 →「AI短片/漫剧工作台 → 卸载」会先结束进程；或者任务管理器结束 node.exe。
      平时不用管，关掉浏览器不影响后台，下次双击会复用同一个服务。
日志：%LOCALAPPDATA%\AIStudio\data\studio.log
      也可以从开始菜单「AI短片/漫剧工作台 → 运行日志」直接打开。

目录说明
  AI短片·漫剧工作台.exe      启动器（读注册表定位安装目录，不需要管理员）
  launch.cmd           启动器实际调用的脚本，想做自定义可以改这个
  启动工作台（调试）.cmd  带控制台和实时日志，排查问题时用
  app\                 工作台本体（server + web/dist + skills + workflows）
  app\deps\            预装运行依赖（FFmpeg / Python / ComfyUI 源码）
  runtime\node         Node 运行时（已内置，无需另装）

数据位置
  %LOCALAPPDATA%\AIStudio\data
  项目、媒体、资产、队列、日志都在这里；装在 Program Files 也不会遇到写权限问题，
  同一台机器多个 Windows 账号各自独立。卸载默认保留，重装可接着用。

运行依赖
  ① 安装包已带：FFmpeg（剪辑/抽帧/时长探测）、Python（独立解释器，不影响系统）
  ② ComfyUI 与 PyTorch 见 deps\ 目录与程序内「设置 → 运行依赖」
     Windows x64 可直接用 CUDA 版 PyTorch；
     Windows ARM64 目前没有 CUDA 版 PyTorch 轮子，生图生视频需走 WSL 或 Linux 端。

配置
  app\.env.example 复制为 app\.env 再按需修改（端口、ComfyUI 地址、模型目录等）。
  API Key、本机路径都不包含在这个包里。

常见问题
  · 端口被占用：改 app\.env 的 PORT 后重启（启动器按 3090 探活）。
  · 首次启动慢：要建数据目录、写 db.json，属正常。
  · 桌面图标双击没反应：多半是安装目录被移动，重跑安装程序修复即可。
"@
  Set-Content -Path (Join-Path $Root 'README.txt') -Value $readme -Encoding UTF8
}

# ---------- 4.5 预装运行依赖（app\deps\） ----------
# 注意：安装后 server 的 PROJECT_ROOT = app\，所以依赖必须落在 app\deps
function Add-BundledDeps([string]$AppDir, [string]$Target) {
  if (-not $WithDeps) { return }

  $depsDir = Join-Path $AppDir 'deps'
  $ffDir = Join-Path $depsDir 'ffmpeg'
  New-Item -ItemType Directory -Force -Path $ffDir | Out-Null

  # FFmpeg：ARM64 用本机 toolchain 那份，x64 用缓存里下好的 ffmpeg-static
  if ($Target -eq 'win-arm64') {
    $src = Join-Path (Split-Path -Parent $Studio) 'toolchain\ffmpeg'
    if (-not (Test-Path (Join-Path $src 'ffmpeg.exe'))) { throw "缺少 ARM64 ffmpeg：$src" }
    Copy-Item (Join-Path $src 'ffmpeg.exe')  $ffDir -Force
    Copy-Item (Join-Path $src 'ffprobe.exe') $ffDir -Force
  } elseif ($Target -eq 'win-x64') {
    $src = Join-Path $Cache 'ffmpeg-x64'
    if (-not (Test-Path (Join-Path $src 'ffmpeg.exe'))) { throw "缺少 x64 ffmpeg：$src（先解压 ffmpeg-static）" }
    Copy-Item (Join-Path $src 'ffmpeg.exe')  $ffDir -Force
    Copy-Item (Join-Path $src 'ffprobe.exe') $ffDir -Force
  }

  # Python：python-build-standalone 的可移植解释器（不打进系统，不改 PATH）
  $pyDst = Join-Path $depsDir 'python'
  if ($Target -eq 'win-arm64') {
    $pySrc = Join-Path $Studio 'deps\python'
  } else {
    $pySrc = Join-Path $Cache 'python-x64\python'
  }
  if (-not (Test-Path (Join-Path $pySrc 'python.exe'))) { throw "缺少 Python 解释器：$pySrc" }
  Copy-Item $pySrc $pyDst -Recurse -Force

  # ComfyUI 源码（不含权重）：指向外部 models 目录，权重另行放
  $comfySrc = Join-Path $Cache 'ComfyUI-src'
  if (-not (Test-Path (Join-Path $comfySrc 'main.py'))) { throw "缺少 ComfyUI 源码：$comfySrc" }
  Copy-Item $comfySrc (Join-Path $depsDir 'ComfyUI') -Recurse -Force

  $mb = [math]::Round(((Get-ChildItem $depsDir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 0)
  Write-Ok "预装依赖已就位（FFmpeg + Python + ComfyUI，$mb MB）"

  if ($Target -eq 'win-arm64') {
    Write-Info 'ARM64：PyTorch 无 CUDA 轮子，ComfyUI 需 WSL/Linux 端运行，本包不含 torch'
  }
}

# ---------- 5. 安装程序 ----------
function Build-Installer([string]$StageRootDir, [string]$Target, [string]$Label) {
  $mk = Get-ChildItem (Join-Path $PkgDir '.tools') -Recurse -Filter makensis.exe -ErrorAction SilentlyContinue |
        Select-Object -First 1
  if (-not $mk) { throw "缺少 makensis.exe：请把 NSIS 解压到 packaging\.tools\ 下" }

  $arch = if ($Target -eq 'win-arm64') { 'arm64' } else { 'x64' }
  $suffix = if ($TestMode) { '-test' } else { '' }
  $outFile = Join-Path $Dist ("Qiyu-Studio-Setup-$arch-v$Version$suffix.exe")
  if (Test-Path $outFile) { Remove-Item $outFile -Force }

  $mkArgs = @(
    "/DSTAGE_DIR=$StageRootDir",
    "/DAPP_VERSION=$Version",
    "/DAPP_ARCH=$arch",
    "/DOUT_FILE=$outFile",
    "/DPROJ_ROOT=$PkgDir\.."
  )
  if ($TestMode) { $mkArgs += '/DTEST_MODE' }
  $mkArgs += 'installer.nsi'

  Push-Location $PkgDir
  try {
    & $mk.FullName @mkArgs 2>&1 |
      ForEach-Object { if ($_ -match 'Output:|Total size|Error|error|warning') { Write-Info $_ } }
    if ($LASTEXITCODE -ne 0) { throw "makensis 失败（$Target），退出码 $LASTEXITCODE" }
  } finally { Pop-Location }

  $sizeMB = [math]::Round((Get-Item $outFile).Length / 1MB, 1)
  Write-Ok "$(Split-Path $outFile -Leaf)（$sizeMB MB）"
}

# ---------- 6. 打包 ----------
$nameMap = @{
  'win-arm64'    = 'Qiyu-Studio-Windows-ARM64'
  'win-x64'      = 'Qiyu-Studio-Windows-x64'
  'darwin-arm64' = 'Qiyu-Studio-macOS-AppleSilicon'
}

foreach ($t in $Targets) {
  Write-Step "打包 $t"
  $label = $nameMap[$t]
  if (-not $label) { Write-Info "未知目标，跳过：$t"; continue }

  $stage = Join-Path $StageRoot ("$label-v$Version-" + (Get-Date -Format 'HHmmss'))
  # 便携版多一层 Qiyu-Studio 目录；安装程序直接以内容为根（安装后就是 Program Files\AI短片·漫剧工作台）
  $root = if ($Format -eq 'installer') { $stage } else { Join-Path $stage 'Qiyu-Studio' }
  New-Item -ItemType Directory -Force -Path $root | Out-Null

  Copy-AppPayload (Join-Path $root 'app')
  Add-BundledDeps (Join-Path $root 'app') $t
  Add-NodeRuntime $root $t
  Write-Launchers $root $t
  if ($t -like 'win-*') { Add-LauncherExe $root }

  if ($StageOnly) {
    Write-Ok "stage 已就绪：$root"
    continue
  }

  $wantZip = $Format -in @('both', 'zip') -or ($t -notlike 'win-*')
  $wantInstaller = $Format -in @('both', 'installer') -and ($t -like 'win-*')

  if ($wantZip) {
    $zipPath = Join-Path $Dist "$label-v$Version.zip"
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    $zipRoot = if ($Format -eq 'installer') { Join-Path $stage 'Qiyu-Studio' } else { $root }
    if ($Format -eq 'installer') {
      # installer 模式下 stage 根就是内容根，zip 需要一个外层目录名
      $zipRoot = $stage
      $wrap = Join-Path $StageRoot ("wrap-$label-v$Version")
      New-Item -ItemType Directory -Force -Path (Join-Path $wrap 'Qiyu-Studio') | Out-Null
      Copy-Item (Join-Path $stage '*') (Join-Path $wrap 'Qiyu-Studio') -Recurse -Force
      $zipRoot = Join-Path $wrap 'Qiyu-Studio'
    }
    Compress-Archive -Path $zipRoot -DestinationPath $zipPath -CompressionLevel Optimal
    $sizeMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
    Write-Ok "$label-v$Version.zip（$sizeMB MB）"
  }

  if ($wantInstaller) {
    Build-Installer $stage $t $label
  }
}

Write-Step '完成'
Get-ChildItem $Dist | Where-Object { $_.Extension -in @('.zip', '.exe') } |
  Sort-Object Name | ForEach-Object {
    Write-Host ("   {0}  {1} MB" -f $_.Name, [math]::Round($_.Length / 1MB, 1)) -ForegroundColor Green
  }
Write-Host ''
