# -*- coding: utf-8 -*-
""".cmd 保持 CRLF；新增 packaging/.gitignore 与 README（幂等）"""
import io
import os

p = 'packaging/build.ps1'
s = io.open(p, encoding='utf-8-sig').read()
old = """    [System.IO.File]::WriteAllText((Join-Path $Root '启动工作台.cmd'), ($cmd -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))"""
new = """    [System.IO.File]::WriteAllText((Join-Path $Root '启动工作台.cmd'), ($cmd -replace "(?<!`r)`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))"""
if old in s:
    s = s.replace(old, new, 1)
    io.open(p, 'w', encoding='utf-8-sig', newline='\r\n').write(s)
    print('build.ps1 已改为 CRLF 写出 .cmd')
else:
    print('!! cmd 写出语句未匹配')

# .gitignore
gi = 'packaging/.gitignore'
if not os.path.exists(gi):
    io.open(gi, 'w', encoding='utf-8', newline='\n').write('.cache/\n.stage/\ndist/\n')
    print('packaging/.gitignore 已创建')

readme = io.open('packaging/README.md', 'w', encoding='utf-8', newline='\n')
readme.write('''# 便携安装包构建（Windows ARM64 / Windows x64 / macOS Apple Silicon）

产出的 zip 是**解压即用**的：包内自带 Node 运行时，不需要用户安装 Node / npm，也不需要开发环境。

## 构建

```powershell
# 三个目标全量打包（会先构建前端）
powershell -ExecutionPolicy Bypass -File packaging\\build.ps1

# 只打某一个
powershell -ExecutionPolicy Bypass -File packaging\\build.ps1 -Targets win-x64 -SkipBuild
```

产物在 `packaging/dist/`：

| 目标 | 文件 | 说明 |
|---|---|---|
| Windows ARM64 | `Qiyu-Studio-Windows-ARM64-v<版本>.zip` | 骁龙 X / RTX Spark 等 ARM64 Windows 11 |
| Windows x64 | `Qiyu-Studio-Windows-x64-v<版本>.zip` | 常规 Intel / AMD 机器 |
| macOS Apple Silicon | `Qiyu-Studio-macOS-AppleSilicon-v<版本>.zip` | M1/M2/M3/M4 |

## 包内结构

```
Qiyu-Studio/
  app/                工作台本体（server + web/dist + skills + workflows）
  runtime/node/      Node 运行时（win: node.exe / mac: bin/node）
  启动工作台.cmd      Windows 启动器
  启动工作台.command  macOS 启动器（首次使用需 chmod +x）
  README.txt          给最终用户的说明
```

## 运行时来源

`packaging/.cache/` 缓存官方 Node 发行包（默认 `v22.23.4`）：

- `node-v22.23.4-win-arm64.zip`
- `node-v22.23.4-win-x64.zip`
- `node-v22.23.4-darwin-arm64.tar.gz`

换版本：`-NodeVersion v22.24.0`，并把对应压缩包放进 `.cache/`（脚本不会联网下载）。

## 说明

- `.cache/ .stage/ dist/` 已在 `.gitignore` 中，不入库。
- 打包脚本用 `tar` 定点解压运行时（只取 node 与 LICENSE），避免展开上千个无用文件。
- 包内**不含** `.env`、`server/data`、API Key 与本机路径；首次启动自动创建数据目录。
- ComfyUI / ffmpeg / Python 为可选依赖，缺失时对应能力降级（见包内 README.txt）。
''')
readme.close()
print('packaging/README.md 已写入')
