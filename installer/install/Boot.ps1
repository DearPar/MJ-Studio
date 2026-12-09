# =============================================================================
#  Boot.ps1 — 安装引导器
#  职责：
#    1. 从第一行起就写日志，任何失败都留痕
#    2. Unicode 安全的自动提权（不经过 cmd 的代码页转换）
#    3. 无论成功失败都暂停，窗口不会静默消失
#  用法：
#    powershell -ExecutionPolicy Bypass -File install\Boot.ps1
#    powershell -ExecutionPolicy Bypass -File install\Boot.ps1 -CheckOnly
# =============================================================================
param(
  [switch]$CheckOnly,
  [switch]$NoPause,
  [string[]]$InstallArgs = @()
)

$ErrorActionPreference = 'Stop'

# ---- 修复 Start-Process 的环境变量大小写冲突（关键）----
# 若环境里同时存在 HTTPS_PROXY 与 https_proxy（代理软件非常常见），
# PowerShell 5.1 的 Start-Process 会抛 "已添加项。字典中的关键字…"，
# 导致提权与所有子进程启动失败。必须在任何 Start-Process 之前处理。
$envKeyFixCount = 0
try {
  $allEnv = [Environment]::GetEnvironmentVariables('Process')
  foreach ($grp in ($allEnv.Keys | Group-Object { $_.ToLowerInvariant() })) {
    if (@($grp.Group).Count -le 1) { continue }
    $names = @($grp.Group)
    $keep  = $names | Where-Object { $_ -ceq $_.ToUpperInvariant() } | Select-Object -First 1
    if (-not $keep) { $keep = $names[0] }
    foreach ($nm in $names) {
      if ($nm -cne $keep) {
        [Environment]::SetEnvironmentVariable($nm, $null, 'Process')
        $envKeyFixCount++
      }
    }
  }
} catch { }

$pkgRoot  = Split-Path -Parent $PSScriptRoot
$logPath  = Join-Path $pkgRoot 'install-log.txt'
$installPs1 = Join-Path $PSScriptRoot 'Install.ps1'

function Write-Log {
  param([string]$msg)
  $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  try { [System.IO.File]::AppendAllText($logPath, $line + "`r`n", [Text.Encoding]::UTF8) } catch { }
  Write-Host $line
}

function Pause-Exit {
  param([int]$code = 1)
  if (-not $NoPause) {
    Write-Host ''
    Write-Host '按回车键关闭此窗口…' -ForegroundColor Yellow
    try { Read-Host | Out-Null } catch { }
  }
  exit $code
}

# ---- 日志头 ----
try {
  if (Test-Path -LiteralPath $logPath) { Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue }
  [System.IO.File]::WriteAllText($logPath, '', [Text.Encoding]::UTF8)
} catch { }

Write-Log '===== Qiyu Studio 安装引导开始 ====='
Write-Log "包目录      : $pkgRoot"
if ($envKeyFixCount -gt 0) {
  Write-Log "环境变量    : 已修正 $envKeyFixCount 个大小写重复项（否则无法启动子进程）"
}

# ---- 检测"从压缩包内部直接运行" ----
# 资源管理器双击 zip 里的文件时，会解压到 %TEMP%\Temp1_xxx.zip\ 之类的临时目录
$looksLikeZipTemp = ($pkgRoot -match '\\Temp\d*_[^\\]+\.zip\\') -or
                    ($pkgRoot -match '\\Temp\\[^\\]*\.zip\\') -or
                    ($pkgRoot -match '\\7z[^\\]*\\') -or
                    ($pkgRoot -match '\\Rar\$')
if ($looksLikeZipTemp) {
  Write-Log '检测到当前运行在压缩包临时目录中：'
  Write-Log "  $pkgRoot"
  Write-Log '这是"双击后没反应/一闪而过"的最常见原因 —— 临时目录里的文件不完整且会被清理。'
  Write-Log ''
  Write-Log '正确做法：先把整个压缩包【完整解压】到一个普通文件夹（例如 D:\Qiyu），'
  Write-Log '再进入那个文件夹双击 安装.cmd。'
  Write-Log '不要在压缩包窗口里直接双击运行。'
  Pause-Exit 4
}

Write-Log "PowerShell  : $($PSVersionTable.PSVersion) / $($PSVersionTable.PSEdition)"
Write-Log "进程架构    : $([System.Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture)"
Write-Log "系统架构    : $([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture)"
Write-Log "命令行路径  : $PSCommandPath"

# ---- 环境快照（便于排错）----
try {
  $os = Get-CimInstance Win32_OperatingSystem
  Write-Log "OS          : $($os.Caption) build $($os.BuildNumber) $($os.OSArchitecture)"
  Write-Log "PROCESSOR_ARCHITECTURE   : $env:PROCESSOR_ARCHITECTURE"
  Write-Log "PROCESSOR_ARCHITEW6432   : $env:PROCESSOR_ARCHITEW6432"
} catch { Write-Log "环境快照失败: $($_.Exception.Message)" }

# ---- 关键文件检查 ----
Write-Log '--- 文件完整性 ---'
$required = @(
  'install\Install.ps1',
  'install\lib\Common.ps1',
  'install\models.json',
  'runtime\node\node.exe',
  'runtime\ffmpeg\ffmpeg.exe',
  'runtime\studio\server\src\index.js',
  'runtime\studio\web\dist\index.html'
)
$missing = @()
foreach ($r in $required) {
  $p = Join-Path $pkgRoot $r
  if (Test-Path -LiteralPath $p) { Write-Log "  OK   $r" }
  else { Write-Log "  MISS $r"; $missing += $r }
}
if ($missing.Count -gt 0) {
  Write-Log "缺少 $($missing.Count) 个必需文件。压缩包可能没有完整解压，或被杀毒软件隔离。"
  Write-Log '请重新解压整个压缩包后再运行（不要在压缩包窗口里直接双击）。'
  Pause-Exit 2
}

# ---- 管理员判定 ----
$isAdmin = $false
try {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $pr = New-Object Security.Principal.WindowsPrincipal($id)
  $isAdmin = $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { }
Write-Log "管理员权限  : $isAdmin"

if ($CheckOnly) {
  Write-Log '--- CheckOnly 模式，仅做诊断，不安装 ---'
  Write-Log '诊断完成。'
  Pause-Exit 0
}

# ---- 自动提权 ----
if (-not $isAdmin) {
  Write-Log '当前非管理员，正在请求提权（会出现 UAC 弹窗，请点"是"）…'
  try {
    $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath)
    Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs | Out-Null
    Write-Log '已拉起提权窗口。本窗口可以关闭，请在**新弹出的窗口**里继续。'
    Write-Log '如果没有任何新窗口出现，说明 UAC 被取消 —— 请重新运行并点"是"。'
  } catch {
    Write-Log "提权失败: $($_.Exception.Message)"
    Write-Log '可能原因：UAC 被取消、组策略禁止提权、或当前账户不是管理员组。'
    Write-Log '替代方案：右键点击"安装.cmd" → 选择"以管理员身份运行"。'
    Pause-Exit 3
  }
  Pause-Exit 0
}

# ---- 正式安装 ----
Write-Log '已获得管理员权限，开始安装…'
Write-Host ''
try {
  if (-not (Test-Path -LiteralPath $installPs1)) { throw "Install.ps1 不存在: $installPs1" }
  if ($InstallArgs.Count -gt 0) {
    & $installPs1 @InstallArgs
  } else {
    & $installPs1
  }
  $code = if ($LASTEXITCODE -ne $null) { [int]$LASTEXITCODE } else { 0 }
} catch {
  Write-Log "安装异常中断: $($_.Exception.Message)"
  Write-Log "位置: $($_.InvocationInfo.PositionMessage)"
  $code = 1
}

Write-Log "===== 引导结束，返回码 $code ====="
if ($code -ne 0) {
  Write-Log '安装未正常完成。请把 install-log.txt 发给技术支持。'
}
Pause-Exit $code
