@echo off
REM ===========================================================================
REM  Diagnostic helper - writes install-log.txt next to this file
REM  Use this when the installer does not start.
REM ===========================================================================
setlocal
cd /d "%~dp0"

echo ============================================================
echo   Qiyu Studio - diagnostics
echo ============================================================
echo.
echo   Collecting environment info into install-log.txt ...
echo.

if not exist "%~dp0install\Boot.ps1" (
  echo [ERROR] install\Boot.ps1 not found.
  echo The archive was not fully extracted.
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install\Boot.ps1" -CheckOnly

echo.
echo Done. Log file: %~dp0install-log.txt
echo Open it and send the contents for support.
echo.
pause
