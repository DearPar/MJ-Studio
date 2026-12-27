#!/usr/bin/env python3
"""Build Windows x64/ARM64 portable ZIPs and NSIS installers on macOS or Windows."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
PKG = ROOT / "packaging"
CACHE = PKG / ".cache"
DIST = PKG / "dist"
VERSION = __import__("json").loads((ROOT / "package.json").read_text())["version"]

LAUNCH = r"""@echo off
setlocal
set "ROOT=%~dp0"
if not "%~1"=="" set "STUDIO_DATA_DIR=%~1"
if not defined STUDIO_DATA_DIR set "STUDIO_DATA_DIR=%LOCALAPPDATA%\AIStudio\data"
if not exist "%STUDIO_DATA_DIR%" mkdir "%STUDIO_DATA_DIR%"
cd /d "%ROOT%app"
"%ROOT%runtime\node\node.exe" "%ROOT%app\server\src\index.js" >> "%STUDIO_DATA_DIR%\studio.log" 2>&1
"""
PORTABLE = r"""@echo off
setlocal
set "ROOT=%~dp0"
powershell -NoProfile -Command "try { Invoke-RestMethod 'http://127.0.0.1:3090/api/health' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 start "" /b "%COMSPEC%" /c ""%ROOT%launch.cmd""
powershell -NoProfile -Command "for ($i=0; $i -lt 60; $i++) { try { Invoke-RestMethod 'http://127.0.0.1:3090/api/health' -TimeoutSec 2 | Out-Null; exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1"
if errorlevel 1 (
  echo Studio failed to start. Check %%LOCALAPPDATA%%\AIStudio\data\studio.log
  pause
  exit /b 1
)
start "" http://127.0.0.1:3090
"""
STOP = r"""param([string]$Root)
if (-not $Root) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$exe = Join-Path $Root 'runtime\node\node.exe'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $_.ExecutablePath -eq $exe -and $_.CommandLine -match 'server[\\/]src[\\/]index\.js'
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
"""
DEBUG = r"""@echo off
setlocal
set "STUDIO_DATA_DIR=%LOCALAPPDATA%\AIStudio\data"
if not exist "%STUDIO_DATA_DIR%" mkdir "%STUDIO_DATA_DIR%"
cd /d "%~dp0app"
"%~dp0runtime\node\node.exe" "%~dp0app\server\src\index.js"
pause
"""

def write_cmd(path, text):
    path.write_bytes(text.replace("\n", "\r\n").encode("ascii"))

def copy_payload(dest):
    app = dest / "app"
    (app / "server").mkdir(parents=True)
    ignore = shutil.ignore_patterns("*.bak*", "__pycache__", "*.pyc", ".DS_Store", ".env")
    for folder in ("src", "scripts"):
        shutil.copytree(ROOT / "server" / folder, app / "server" / folder, ignore=ignore)
    for file in ("package.json",):
        shutil.copy2(ROOT / "server" / file, app / "server" / file)
    modules = ROOT / "server" / "node_modules"
    if not modules.is_dir():
        raise RuntimeError("Run npm --prefix server ci before packaging")
    shutil.copytree(modules, app / "server" / "node_modules", symlinks=False,
                    ignore=shutil.ignore_patterns("qiyu-studio", ".bin", ".package-lock.json"))
    shutil.copytree(ROOT / "web" / "dist", app / "web" / "dist")
    for folder in ("skills", "workflows"):
        shutil.copytree(ROOT / folder, app / folder, ignore=ignore)
    shutil.copy2(ROOT / "package.json", app / "package.json")
    shutil.copy2(ROOT / ".env.example", app / ".env.example")
    example = ROOT / "config" / "extra_model_paths.example.yaml"
    if example.exists():
        (app / "config").mkdir()
        shutil.copy2(example, app / "config" / example.name)
    (app / "server" / "data").mkdir()

def compile_nsis(compiler, script, defines):
    # Native makensis accepts -D on Unix and /D on Windows.
    prefix = "/D" if os.name == "nt" else "-D"
    subprocess.run([compiler, "-V2" if os.name != "nt" else "/V2",
                    *[f"{prefix}{k}={v}" for k, v in defines.items()], str(script)],
                   cwd=PKG, check=True)

def add_runtime(dest, arch):
    inner = f"node-v22.23.4-win-{arch}"
    archive = CACHE / f"{inner}.zip"
    if not archive.exists():
        raise RuntimeError(f"Missing {archive}")
    node = dest / "runtime" / "node"
    node.mkdir(parents=True)
    with zipfile.ZipFile(archive) as z:
        for name, output in (("node.exe", "node.exe"), ("LICENSE", "LICENSE.node")):
            (node / output).write_bytes(z.read(f"{inner}/{name}"))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--makensis", default=shutil.which("makensis") or shutil.which("makensis.exe"))
    parser.add_argument("--with-deps", action="store_true", help="Bundle prepared FFmpeg, Python and ComfyUI source")
    parser.add_argument("--skip-build", action="store_true", help="Use existing web/dist")
    parser.add_argument("--targets", nargs="+", choices=["x86", "x64", "arm64"], default=["x86", "x64", "arm64"])
    args = parser.parse_args()
    if not args.makensis:
        parser.error("NSIS makensis is required")
    if not args.skip_build:
        subprocess.run(["npm", "--prefix", "web", "run", "build"], cwd=ROOT, check=True)
    if not (ROOT / "web" / "dist" / "index.html").exists():
        raise RuntimeError("Missing web/dist/index.html")
    DIST.mkdir(parents=True, exist_ok=True)
    (PKG / ".stage").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="windows-release-", dir=PKG / ".stage") as tmp:
        tmp = Path(tmp)
        for arch in args.targets:
            label = "ARM64" if arch == "arm64" else arch
            launcher = tmp / f"launcher-{arch}.exe"
            compile_nsis(args.makensis, PKG / "launcher.nsi",
                         {"PROJ_ROOT": ROOT, "APP_VERSION": VERSION, "APP_ARCH": arch, "OUT_FILE": launcher})
            stage = tmp / f"stage-{arch}"
            stage.mkdir()
            copy_payload(stage)
            add_runtime(stage, arch)
            if args.with_deps:
                deps = CACHE / "windows-deps"
                for source in (deps / arch / "python" / "python.exe", deps / arch / "ffmpeg" / "ffmpeg.exe",
                               deps / arch / "ffmpeg" / "ffprobe.exe", deps / "ComfyUI" / "main.py"):
                    if not source.is_file():
                        raise RuntimeError(f"Missing dependency {source}; run prepare-windows-deps.py")
                dest = stage / "app" / "deps"
                dest.mkdir()
                shutil.copytree(deps / arch / "python", dest / "python",
                                ignore=shutil.ignore_patterns("*.pdb", "__pycache__", "*.pyc"))
                shutil.copytree(deps / arch / "ffmpeg", dest / "ffmpeg")
                shutil.copytree(deps / "ComfyUI", dest / "ComfyUI")
                shutil.copy2(PKG / "windows-deps-sources.txt", dest / "SOURCES.txt")
            shutil.copy2(launcher, stage / "AI短片·漫剧工作台.exe")
            write_cmd(stage / "launch.cmd", LAUNCH)
            write_cmd(stage / "启动工作台.cmd", PORTABLE)
            write_cmd(stage / "启动工作台（调试）.cmd", DEBUG)
            (stage / "stop-service.ps1").write_text(STOP, encoding="utf-8-sig")
            (stage / "README.txt").write_text(
                f"AI短片/漫剧工作台 v{VERSION} Windows {label}\n"
                "便携版请双击 启动工作台.cmd。安装版可从桌面启动。\n"
                "数据保存在 %LOCALAPPDATA%\\AIStudio\\data。\n" +
                ("已内置 Python、FFmpeg 和 ComfyUI 源码。模型及 PyTorch 需另行配置。\n"
                 if args.with_deps else "ComfyUI、Python、FFmpeg 和模型需另行配置。\n"), encoding="utf-8-sig")
            suffix = "-with-deps" if args.with_deps else ""
            zip_path = DIST / f"Qiyu-Studio-Windows-{label}-v{VERSION}{suffix}.zip"
            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                for file in stage.rglob("*"):
                    if file.is_file():
                        z.write(file, str(Path("Qiyu-Studio") / file.relative_to(stage)))
            print("ZIP", zip_path, flush=True)
            out = DIST / f"Qiyu-Studio-Setup-{arch}-v{VERSION}{suffix}.exe"
            compile_nsis(args.makensis, PKG / "installer.nsi",
                         {"STAGE_DIR": stage, "APP_VERSION": VERSION, "APP_ARCH": arch,
                          "OUT_FILE": out, "PROJ_ROOT": ROOT})
            print("SETUP", out, flush=True)

if __name__ == "__main__":
    main()
