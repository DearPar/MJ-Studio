# -*- coding: utf-8 -*-
"""build.ps1 改为 tar 定点解压 + 唯一 staging 目录（幂等）"""
import io

p = 'packaging/build.ps1'
s = io.open(p, encoding='utf-8-sig').read()

start = s.find("  if ($Target -like 'win-*') {")
end = s.find("  }\n}", start)
if start < 0 or end < 0:
    raise SystemExit('未找到运行时函数体')

new_block = """  $inner = "node-$NodeVersion-$Target"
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
"""
s = s[:start] + new_block + s[end:]

old_stage = '  $stage = Join-Path $StageRoot "$label-v$Version"\n  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }'
new_stage = '  $stage = Join-Path $StageRoot ("$label-v$Version-" + (Get-Date -Format \'HHmmss\'))'
if old_stage in s:
    s = s.replace(old_stage, new_stage, 1)
else:
    print('!! staging 段落未匹配（继续）')

io.open(p, 'w', encoding='utf-8-sig', newline='\r\n').write(s)
print('build.ps1 已更新')
