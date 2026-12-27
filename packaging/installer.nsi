; ============================================================================
;  AI短片/漫剧工作台 安装程序（Windows ARM64 / x64 共用同一份脚本，编译时传参）
;
;  设计要点：
;   · 所有用户安装 → Program Files，需要管理员（UAC）
;   · 桌面按需求直接放一个 AI短片·漫剧工作台.exe（不是 .lnk），
;     它靠注册表 HKLM\Software\Qiyu Studio\InstallDir 找回安装目录（键名保留英文，仅内部使用）
;   · 数据（项目/媒体/资产/日志）放 %LOCALAPPDATA%\AIStudio\data，
;     避免往 Program Files 写文件而触发权限问题，也让多用户各自独立
;   · 卸载默认保留数据，另给一个「同时删除数据」的勾选项
;
;  编译：
;    makensis.exe /DSTAGE_DIR=<stage> /DAPP_VERSION=1.1.0 /DAPP_ARCH=arm64 /DOUT_FILE=... installer.nsi
; ============================================================================

Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifndef STAGE_DIR
  !error "必须传入 /DSTAGE_DIR=<待打包目录>"
!endif
!ifndef APP_VERSION
  !define APP_VERSION "1.1.0"
!endif
!ifndef APP_ARCH
  !define APP_ARCH "arm64"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "dist\Qiyu-Studio-Setup-${APP_ARCH}-v${APP_VERSION}.exe"
!endif
!ifndef PROJ_ROOT
  !define PROJ_ROOT ".."
!endif

!define APP_NAME "AI短片/漫剧工作台"
!define APP_PUBLISHER "AI短片/漫剧工作台"
!define APP_EXE "AI短片·漫剧工作台.exe"
!define REG_KEY "Software\Qiyu Studio"
!if "${APP_ARCH}" == "x86"
  !define REG_VIEW 32
!else
  !define REG_VIEW 64
!endif

Name "${APP_NAME} v${APP_VERSION} (${APP_ARCH})"
OutFile "${OUT_FILE}"
InstallDirRegKey HKLM "${REG_KEY}" "InstallDir"
Icon "${PROJ_ROOT}\assets\qiyu-studio.ico"
UninstallIcon "${PROJ_ROOT}\assets\qiyu-studio.ico"

; 测试模式：装到用户目录、注册表写 HKCU，无需 UAC，用于自动化验证安装/卸载全流程
!ifdef TEST_MODE
  RequestExecutionLevel user
  InstallDir "$LOCALAPPDATA\AIStudioTest"
  !define REG_ROOT "HKCU"
  !define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\AI短片·漫剧工作台 T2"
  !define DATA_SUBDIR "AIStudioTest"
!else
  RequestExecutionLevel admin
  !if "${APP_ARCH}" == "x86"
    InstallDir "$PROGRAMFILES\AI短片·漫剧工作台"
  !else
    InstallDir "$PROGRAMFILES64\AI短片·漫剧工作台"
  !endif
  !define REG_ROOT "HKLM"
  !define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\AI短片·漫剧工作台"
  !define DATA_SUBDIR "AIStudio"
!endif

SetCompressor /SOLID lzma

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "${APP_NAME} 安装程序 (${APP_ARCH})"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "${APP_PUBLISHER}"

!define MUI_ABORTWARNING
!define MUI_ICON "${PROJ_ROOT}\assets\qiyu-studio.ico"
!define MUI_UNICON "${PROJ_ROOT}\assets\qiyu-studio.ico"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${PROJ_ROOT}\LICENSE"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 AI短片/漫剧工作台"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

; ---------------------------------------------------------------------------
Function .onInit
  SetRegView ${REG_VIEW}
FunctionEnd

Function un.onInit
  SetRegView ${REG_VIEW}
FunctionEnd

; ---------------------------------------------------------------------------
Section "Install"

  SetRegView ${REG_VIEW}
  SetOutPath "$INSTDIR"

  ; 先关掉可能正在运行的旧实例，避免文件占用导致覆盖失败
  InitPluginsDir
  File "/oname=$PLUGINSDIR\stop-service.ps1" "${STAGE_DIR}\stop-service.ps1"
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\stop-service.ps1" -Root "$INSTDIR"'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'cmd /c taskkill /F /IM "${APP_EXE}" >nul 2>&1'
  Pop $0
  Pop $1
  Sleep 800

  ; 载荷：AI短片·漫剧工作台.exe / launch.cmd / app\ / runtime\ / deps\ / README.txt
  File /r "${STAGE_DIR}\*.*"

  ; ---- 桌面：按需求直接放 exe（当前用户桌面） ----
  SetShellVarContext current
  CopyFiles /SILENT "$INSTDIR\${APP_EXE}" "$DESKTOP\${APP_EXE}"

  ; ---- 开始菜单 ----
  CreateDirectory "$SMPROGRAMS\AI短片·漫剧工作台"
  CreateShortCut "$SMPROGRAMS\AI短片·漫剧工作台\AI短片·漫剧工作台.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut "$SMPROGRAMS\AI短片·漫剧工作台\运行日志.lnk" "$WINDIR\notepad.exe" '"$LOCALAPPDATA\${DATA_SUBDIR}\data\studio.log"'
  CreateShortCut "$SMPROGRAMS\AI短片·漫剧工作台\数据目录.lnk" "$WINDIR\explorer.exe" '"$LOCALAPPDATA\${DATA_SUBDIR}\data"'
  CreateShortCut "$SMPROGRAMS\AI短片·漫剧工作台\卸载.lnk" "$INSTDIR\Uninstall.exe"

  ; ---- 卸载程序与注册表 ----
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr ${REG_ROOT} "${REG_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr ${REG_ROOT} "${REG_KEY}" "Version" "${APP_VERSION}"
  WriteRegStr ${REG_ROOT} "${REG_KEY}" "Arch" "${APP_ARCH}"
  WriteRegStr ${REG_ROOT} "${REG_KEY}" "DataSubDir" "${DATA_SUBDIR}"

  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr ${REG_ROOT} "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD ${REG_ROOT} "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD ${REG_ROOT} "${UNINST_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD ${REG_ROOT} "${UNINST_KEY}" "EstimatedSize" "$0"

SectionEnd

; ---------------------------------------------------------------------------
Section "Uninstall"

  SetRegView ${REG_VIEW}

  ; 用安装目录下的 stop-service.ps1 精确结束本实例（按命令行匹配，不误伤其他 node 程序）
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\stop-service.ps1"'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'cmd /c taskkill /F /IM "${APP_EXE}" >nul 2>&1'
  Pop $0
  Pop $1
  Sleep 800

  SetShellVarContext current
  Delete "$DESKTOP\${APP_EXE}"
  Delete "$SMPROGRAMS\AI短片·漫剧工作台\AI短片·漫剧工作台.lnk"
  Delete "$SMPROGRAMS\AI短片·漫剧工作台\运行日志.lnk"
  Delete "$SMPROGRAMS\AI短片·漫剧工作台\数据目录.lnk"
  Delete "$SMPROGRAMS\AI短片·漫剧工作台\卸载.lnk"
  RMDir "$SMPROGRAMS\AI短片·漫剧工作台"

  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\assets"
  Delete "$INSTDIR\launch.cmd"
  Delete "$INSTDIR\stop-service.ps1"
  Delete "$INSTDIR\启动工作台（调试）.cmd"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\Uninstall.exe"

  ; RMDir /r 对几千个文件的 app 目录经常删不干净（长路径/只读），再用 PowerShell 兜一遍
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Test-Path -LiteralPath ''$INSTDIR'') { Remove-Item -LiteralPath ''$INSTDIR'' -Recurse -Force -ErrorAction SilentlyContinue }"'
  Pop $0
  Pop $1
  RMDir "$INSTDIR"

  DeleteRegKey ${REG_ROOT} "${UNINST_KEY}"
  DeleteRegKey ${REG_ROOT} "${REG_KEY}"

  ; 数据目录单独询问：默认保留，避免误删作品；静默卸载（/S）直接保留，不阻塞
  IfSilent keep_data
  MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除本机的项目、媒体与资产数据？$\r$\n$\r$\n位置：$LOCALAPPDATA\${DATA_SUBDIR}$\r$\n$\r$\n建议选「否」保留作品，日后重装可直接接着用。" /SD IDNO IDYES deldata
  Goto keep_data
  deldata:
    RMDir /r "$LOCALAPPDATA\${DATA_SUBDIR}"
  keep_data:

SectionEnd
