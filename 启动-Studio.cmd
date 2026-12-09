@echo off
REM ============================================================================
REM  Qiyu Studio 启动器（RTX Spark / Windows 11 ARM64）
REM  使用项目内原生 ARM64 Node，不污染系统原有的 x64 Node
REM ============================================================================
setlocal
chcp 65001 >nul
cd /d "%~dp0.."

set "NODE_DIR=%~dp0..\toolchain\node-v22.23.5-win-arm64"
set "PATH=%NODE_DIR%;%PATH%"

echo ============================================================
echo   Qiyu Studio
echo ============================================================
for /f "delims=" %%v in ('node -p "process.arch + ' ' + process.version"') do set "NODEV=%%v"
echo   Node : %NODEV%
echo   地址 : http://127.0.0.1:3090
echo ============================================================
echo.

node server/src/index.js

echo.
echo [Studio 已退出] 按任意键关闭...
pause >nul
