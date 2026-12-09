@echo off
REM ===========================================================================
REM  Qiyu Studio uninstaller (ASCII only)
REM ===========================================================================
setlocal
cd /d "%~dp0"

set "INSTALL_DIR=%LOCALAPPDATA%\QiyuStudio"
set "DISTRO=QiyuStudio"

echo ============================================================
echo   Qiyu Studio - uninstall
echo ============================================================
echo.
echo Will remove:
echo   Install dir : %INSTALL_DIR%
echo   WSL distro  : %DISTRO%  (ComfyUI + models inside will be deleted)
echo.
echo NOTE: if the installer reused an existing Ubuntu distro, that distro
echo       is NOT removed. Clean /srv/qiyu manually in that case.
echo.
set "CONFIRM="
set /p CONFIRM=Type YES and press Enter to continue:
if /i not "%CONFIRM%"=="YES" (
  echo Cancelled.
  pause
  exit /b 0
)

echo.
echo [1/4] Stopping Studio ...
taskkill /F /IM node.exe >nul 2>&1

echo [2/4] Unregistering WSL distro %DISTRO% ...
wsl --terminate %DISTRO% >nul 2>&1
wsl --unregister %DISTRO% >nul 2>&1

echo [3/4] Removing desktop shortcut ...
if exist "%USERPROFILE%\Desktop\Qiyu Studio.lnk" del /f /q "%USERPROFILE%\Desktop\Qiyu Studio.lnk" >nul 2>&1
if exist "%USERPROFILE%\OneDrive\Desktop\Qiyu Studio.lnk" del /f /q "%USERPROFILE%\OneDrive\Desktop\Qiyu Studio.lnk" >nul 2>&1

echo [4/4] Removing install directory ...
if exist "%INSTALL_DIR%" (
  rmdir /s /q "%INSTALL_DIR%"
  if exist "%INSTALL_DIR%" echo   Some files are locked. Reboot and delete manually.
) else (
  echo   Directory not found.
)

echo.
echo Uninstall finished.
echo If you kept a "# QiyuStudio managed" block in .wslconfig, remove it manually.
pause
