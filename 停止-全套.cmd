@echo off
REM ===========================================================================
REM  Qiyu Studio stopper (wrapper)
REM  Pure ASCII on purpose: cmd.exe decodes .cmd by the local code page.
REM  All real logic and all Chinese output live in stop-all.ps1.
REM ===========================================================================
setlocal
set "HERE=%~dp0"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

if not exist "%HERE%stop-all.ps1" (
  echo.
  echo [ERROR] stop-all.ps1 not found next to this file.
  echo         Expected: %HERE%stop-all.ps1
  echo.
  pause
  exit /b 2
)

"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%HERE%stop-all.ps1" %*
set "RC=%ERRORLEVEL%"

if not "%RC%"=="0" (
  echo.
  echo [ERROR] stopper exited with code %RC%
  echo.
  pause
)

exit /b %RC%
