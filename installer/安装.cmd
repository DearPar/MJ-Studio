@echo off
REM ===========================================================================
REM  Qiyu Studio installer launcher (ASCII only, safe under any code page)
REM ===========================================================================
setlocal
cd /d "%~dp0"

set "BOOT=%~dp0install\Boot.ps1"

if not exist "%BOOT%" (
  echo.
  echo [ERROR] install\Boot.ps1 not found.
  echo Path checked: %BOOT%
  echo.
  echo Please make sure you have FULLY EXTRACTED the archive first.
  echo Running directly from inside a .zip window does not work.
  echo.
  pause
  exit /b 1
)

echo ============================================================
echo   Qiyu Studio - Windows on ARM64 installer
echo ============================================================
echo.
echo   Package : %~dp0
echo   Log     : %~dp0install-log.txt
echo.
echo   A UAC prompt will appear. Click "Yes" to continue.
echo   If nothing happens, check the log file above.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%BOOT%"
set "RC=%errorlevel%"

echo.
if "%RC%"=="0" (
  echo Installer finished successfully.
) else (
  echo Installer exited with code %RC%.
  echo See install-log.txt for details.
)
echo.
pause
exit /b %RC%
