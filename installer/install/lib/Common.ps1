# =============================================================================
#  Common.ps1 — 安装器公共函数库
#  设计约束：
#    1. 不硬编码任何用户路径，全部由 $env 与本脚本位置推导
#    2. WSL 侧脚本一律 ASCII，避免 Windows→WSL 管道编码问题
#    3. 所有步骤写入状态文件，支持断点续跑
# =============================================================================

$ErrorActionPreference = 'Continue'
$ProgressPreference    = 'SilentlyContinue'

# ---- 路径与常量 --------------------------------------------------------------
$script:PkgRoot   = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # 安装包根
$script:RuntimeDir = Join-Path $script:PkgRoot 'runtime'
$script:WslScriptDir = Join-Path $script:PkgRoot 'install\wsl'

# WSL 内统一前缀（与用户已有环境隔离）
$script:WslPrefix   = '/srv/qiyu'
$script:WslComfyDir = '/srv/qiyu/ComfyUI'
$script:WslVenv     = '/srv/qiyu/venv'
$script:WslModels   = '/srv/qiyu/ComfyUI/models'

# 状态文件位置在安装目录，安装目录确定后才能用
$script:StateFile = $null
$script:LogFile   = $null

# ---- 输出 --------------------------------------------------------------------
function Write-Step { param([string]$m) Write-Host ""; Write-Host "==> $m" -ForegroundColor Cyan;  Add-Log "STEP  $m" }
function Write-Info { param([string]$m) Write-Host "    $m" -ForegroundColor Gray;                    Add-Log "INFO  $m" }
function Write-Ok   { param([string]$m) Write-Host "  [OK] $m" -ForegroundColor Green;               Add-Log "OK    $m" }
function Write-Warn { param([string]$m) Write-Host "  [!!] $m" -ForegroundColor Yellow;              Add-Log "WARN  $m" }
function Write-Err  { param([string]$m) Write-Host "  [XX] $m" -ForegroundColor Red;                 Add-Log "ERROR $m" }

function Add-Log {
  param([string]$m)
  if ($script:LogFile) {
    try {
      $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m
      [System.IO.File]::AppendAllText($script:LogFile, $line + [Environment]::NewLine, [Text.Encoding]::UTF8)
    } catch { }
  }
}

# ---- 状态 --------------------------------------------------------------------
function Initialize-State {
  param([string]$InstallDir)
  $script:StateFile = Join-Path $InstallDir '.install-state.json'
  $script:LogFile   = Join-Path $InstallDir 'install.log'
}

function Get-State {
  if (-not $script:StateFile -or -not (Test-Path -LiteralPath $script:StateFile)) { return @{} }
  try { return (Get-Content -LiteralPath $script:StateFile -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable) }
  catch { return @{} }
}

function Set-Phase {
  param([string]$Name, [string]$Value = 'done')
  $st = Get-State
  $st[$Name] = $Value
  $st['updatedAt'] = (Get-Date).ToString('o')
  try {
    [System.IO.File]::WriteAllText($script:StateFile, ($st | ConvertTo-Json -Depth 5), [Text.Encoding]::UTF8)
  } catch { Write-Warn "状态写入失败: $($_.Exception.Message)" }
}

function Test-Phase {
  param([string]$Name)
  $st = Get-State
  return ($st.ContainsKey($Name) -and $st[$Name] -eq 'done')
}

# ---- 环境判定 ----------------------------------------------------------------
function Get-WslDistros {
  try {
    $raw = & wsl.exe -l -q 2>$null
    return @($raw | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ })
  } catch { return @() }
}

function Test-WslDistro {
  param([string]$Name)
  return ((Get-WslDistros) -contains $Name)
}

function Get-WslVhdSizeGB {
  param([string]$Name)
  $base = Join-Path $env:LOCALAPPDATA 'WSL'
  if (-not (Test-Path $base)) { return 0 }
  # 通过注册表拿发行版 BasePath
  $reg = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss"
  $hit = Get-ChildItem $reg -ErrorAction SilentlyContinue |
         ForEach-Object { Get-ItemProperty $_.PSPath } |
         Where-Object { $_.DistributionName -eq $Name } | Select-Object -First 1
  if ($hit -and $hit.BasePath) {
    $p = $hit.BasePath -replace '^\\\\\?\\', ''
    $vhd = Join-Path $p 'ext4.vhdx'
    if (Test-Path -LiteralPath $vhd) {
      return [math]::Round((Get-Item -LiteralPath $vhd).Length / 1GB, 2)
    }
  }
  return 0
}

function Get-FreeSpaceGB {
  param([string]$Path)
  try {
    $d = New-Object System.IO.DriveInfo ([System.IO.Path]::GetPathRoot((Resolve-Path -LiteralPath $Path)))
    return [math]::Round($d.AvailableFreeSpace / 1GB, 1)
  } catch { return 0 }
}

# ---- WSL 执行 ----------------------------------------------------------------
function Invoke-Wsl {
  param(
    [string]$Distro,
    [string]$Command,
    [switch]$AsRoot,
    [int]$TimeoutSec = 0
  )
  $wargs = @('-d', $Distro, '--')
  if ($AsRoot) { $wargs += @('-u', 'root') }
  $wargs += @('bash', '-lc', $Command)

  if ($TimeoutSec -gt 0) {
    $job = Start-Job -ScriptBlock {
      param($a)
      $out = & wsl.exe @a 2>&1
      return @{ Out = ($out | Out-String); Code = $LASTEXITCODE }
    } -ArgumentList (,$wargs)
    if (-not (Wait-Job $job -Timeout $TimeoutSec)) { Stop-Job $job -ErrorAction SilentlyContinue; Remove-Job $job -Force; return @{ Out = 'timeout'; Code = 124 } }
    $r = Receive-Job $job; Remove-Job $job -Force
    return $r
  }
  $out = & wsl.exe @wargs 2>&1
  return @{ Out = ($out | Out-String); Code = $LASTEXITCODE }
}

# 把 Windows 上的 .sh 推送到 WSL 再执行，规避路径/编码问题
function Send-WslScript {
  param([string]$Distro, [string]$LocalPath, [string]$RemotePath)
  $txt = Get-Content -LiteralPath $LocalPath -Raw -Encoding UTF8
  $txt = $txt -replace "`r`n", "`n"
  if ($txt -match '[^\x00-\x7F]') {
    Write-Warn "$(Split-Path -Leaf $LocalPath) 含非 ASCII 字符，WSL 脚本应为纯英文"
  }
  $txt | & wsl.exe -d $Distro -u root -- bash -c "cat > $RemotePath" 2>&1 | Out-Null
  $chk = Invoke-Wsl -Distro $Distro -Command "test -s $RemotePath && echo yes || echo no" -AsRoot
  if ($chk.Out.Trim() -ne 'yes') { throw "脚本推送失败: $LocalPath -> $RemotePath" }
}

function Invoke-WslScript {
  param([string]$Distro, [string]$LocalPath, [int]$TimeoutSec = 0)
  $name = Split-Path -Leaf $LocalPath
  $remote = "/root/$name"
  Send-WslScript -Distro $Distro -LocalPath $LocalPath -RemotePath $remote
  Add-Log "RUN   wsl $Distro :: $remote"
  $r = Invoke-Wsl -Distro $Distro -Command "bash $remote" -AsRoot -TimeoutSec $TimeoutSec
  return $r
}

# ---- 杂项 --------------------------------------------------------------------
function Test-PortListening {
  param([int]$Port)
  try {
    $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return [bool]$c
  } catch { return $false }
}

function Wait-HttpOk {
  param([string]$Url, [int]$TimeoutSec = 120)
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -Uri $Url -TimeoutSec 5 -UseBasicParsing
      if ($r.StatusCode -eq 200) { return $true }
    } catch { }
    Start-Sleep -Seconds 2
  }
  return $false
}

# 流式执行 WSL 脚本：输出实时显示并落日志，返回退出码
function Invoke-WslScriptStream {
  param(
    [string]$Distro,
    [string]$LocalPath,
    [string[]]$ScriptArgs = @()
  )
  $name   = Split-Path -Leaf $LocalPath
  $remote = "/root/$name"
  Send-WslScript -Distro $Distro -LocalPath $LocalPath -RemotePath $remote

  $argLine = ($ScriptArgs | ForEach-Object { "'" + ($_ -replace "'", "'\''") + "'" }) -join ' '
  $cmd = if ($argLine) { "bash $remote $argLine" } else { "bash $remote" }
  Add-Log "STREAM wsl $Distro :: $cmd"

  $wargs = @('-d', $Distro, '-u', 'root', '--', 'bash', '-lc', $cmd)
  $lines = New-Object System.Collections.Generic.List[string]
  & wsl.exe @wargs 2>&1 | ForEach-Object {
    $s = $_.ToString()
    $lines.Add($s) | Out-Null
    Write-Host $s
  }
  $code = $LASTEXITCODE
  if ($script:LogFile) {
    try { [System.IO.File]::AppendAllText($script:LogFile, ($lines -join [Environment]::NewLine) + [Environment]::NewLine, [Text.Encoding]::UTF8) } catch { }
  }
  return $code
}

# 判断当前是否有发行版在运行
function Get-RunningWslDistros {
  $out = & wsl.exe -l -v 2>$null
  $running = @()
  foreach ($line in $out) {
    $t = ($line -replace "`0", '').Trim()
    if ($t -match '^\*?\s*(\S+)\s+(Running|Stopped)\s+\d+') {
      if ($matches[2] -eq 'Running') { $running += $matches[1] }
    }
  }
  return $running
}
