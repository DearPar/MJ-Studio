@echo off
REM ===========================================================================
REM  Qiyu Studio launcher (wrapper)
REM  Pure ASCII on purpose: cmd.exe decodes .cmd by the local code page, so any
REM  non-ASCII byte here could break parsing on a Chinese Windows install.
REM  All real logic and all Chinese output live in launch-all.ps1.
REM ===========================================================================
setlocal
set "HERE=%~dp0"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

if not exist "%HERE%launch-all.ps1" (
  echo.
  echo [ERROR] launch-all.ps1 not found next to this file.
  echo         Expected: %HERE%launch-all.ps1
  echo.
  pause
  exit /b 2
)

"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%HERE%launch-all.ps1" %*
set "RC=%ERRORLEVEL%"

if not "%RC%"=="0" (
  echo.
  echo [ERROR] launcher exited with code %RC%
  echo.
  pause
)

exit /b %RC%
