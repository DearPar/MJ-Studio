; ============================================================================
;  AI短片/漫剧工作台 启动器（桌面那个 exe）
;
;  它不是安装程序，而是一个极小的 GUI 程序：
;   1. 从注册表读出安装目录（所有用户安装，写 HKLM）
;   2. 看 3090 端口是否已在跑；已跑就只开浏览器
;   3. 没跑就以隐藏窗口执行 launch.cmd，然后在 30 秒内等端口就绪
;   4. 打开 http://127.0.0.1:3090
;
;  为什么逻辑放在 launch.cmd：cmd 里的引号/重定向比 NSIS 字符串可靠，
;  出问题时用户能直接看 .cmd 和 studio.log，排查成本低。
;
;  编译：makensis.exe /DPROJ_ROOT=<项目根> /DAPP_VERSION=1.1.0 launcher.nsi
; ============================================================================

Unicode true
!include "LogicLib.nsh"

!ifndef PROJ_ROOT
  !define PROJ_ROOT ".."
!endif
!ifndef APP_VERSION
  !define APP_VERSION "1.1.0"
!endif
!ifndef OUT_FILE
  !define OUT_FILE ".tools\out\AI短片·漫剧工作台.exe"
!endif

!define APP_NAME "AI短片·漫剧工作台"
!define REG_KEY "Software\Qiyu Studio"
!define APP_PORT 3090
!ifndef APP_ARCH
  !define APP_ARCH "x64"
!endif
!if "${APP_ARCH}" == "x86"
  !define PRIMARY_VIEW 32
  !define SECONDARY_VIEW 64
!else
  !define PRIMARY_VIEW 64
  !define SECONDARY_VIEW 32
!endif

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
Icon "${PROJ_ROOT}\assets\qiyu-studio.ico"
UninstallIcon "${PROJ_ROOT}\assets\qiyu-studio.ico"
SilentInstall silent
RequestExecutionLevel user
SetCompressor /SOLID lzma

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "AI短片/漫剧工作台 启动器"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "AI短片/漫剧工作台"

Section "Launch"

  ; ---- 1. 找安装目录：HKCU → HKLM(64) → HKLM(32)，每个候选都要有 launch.cmd 才算数 ----
  ; 只校验非空不够：旧版本残留的 InstallDir 会让桌面 exe 去启动一个已经删掉的安装。
  ; 用户级安装优先于机器级，符合「后装的覆盖先装的」直觉。
  StrCpy $0 ""
  SetRegView ${PRIMARY_VIEW}
  ReadRegStr $7 HKCU "${REG_KEY}" "InstallDir"
  ${If} $7 != ""
    ${If} ${FileExists} "$7\launch.cmd"
      StrCpy $0 $7
    ${EndIf}
  ${EndIf}
  ${If} $0 == ""
    ReadRegStr $7 HKLM "${REG_KEY}" "InstallDir"
    ${If} $7 != ""
      ${If} ${FileExists} "$7\launch.cmd"
        StrCpy $0 $7
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $0 == ""
    SetRegView ${SECONDARY_VIEW}
    ReadRegStr $7 HKLM "${REG_KEY}" "InstallDir"
    ${If} $7 != ""
      ${If} ${FileExists} "$7\launch.cmd"
        StrCpy $0 $7
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${If} $0 == ""
    MessageBox MB_ICONSTOP|MB_OK "找不到 AI短片/漫剧工作台的安装位置。$\r$\n请重新运行安装程序（AI短片漫剧工作台-Setup-*.exe）修复安装。"
    Abort
  ${EndIf}

  ${IfNot} ${FileExists} "$0\runtime\node\node.exe"
    MessageBox MB_ICONSTOP|MB_OK "安装目录不完整：$\r$\n$0$\r$\n缺少 Node 运行时，请重新安装。"
    Abort
  ${EndIf}

  ; ---- 2. 数据目录 ----
  ; 注册表只存「子目录名」，由启动器在当前用户下拼出 %LOCALAPPDATA%\<子目录>\data，
  ; 避免安装器提权后把管理员账户的路径写死
  SetShellVarContext current
  ReadRegStr $6 HKCU "${REG_KEY}" "DataSubDir"
  ${If} $6 == ""
    ReadRegStr $6 HKLM "${REG_KEY}" "DataSubDir"
  ${EndIf}
  ${If} $6 == ""
    StrCpy $6 "AI短片·漫剧工作台"
  ${EndIf}
  StrCpy $5 "$LOCALAPPDATA\$6\data"
  CreateDirectory "$5"

  ; ---- 3. 已经在跑？直接开浏览器 ----
  nsExec::ExecToStack 'cmd /c netstat -ano | findstr /C:":${APP_PORT}" | findstr /C:"LISTENING"'
  Pop $1
  Pop $2

  ${If} $1 == "0"
    ExecShell "open" "http://127.0.0.1:${APP_PORT}"
    Quit
  ${EndIf}

  ; ---- 4. 隐藏启动：数据目录用参数传给 launch.cmd ----
  ; ExecShell 走 shell 代理，不继承本进程 set 的环境变量，所以必须传参
  ExecShell "open" "$WINDIR\System32\cmd.exe" '/c ""$0\launch.cmd" "$5""' SW_HIDE

  ; ---- 5. 等端口就绪，最多 30 秒 ----
  StrCpy $3 0
  StrCpy $4 0
  ${Do}
    Sleep 500
    nsExec::ExecToStack 'cmd /c netstat -ano | findstr /C:":${APP_PORT}" | findstr /C:"LISTENING"'
    Pop $1
    Pop $2
    ${If} $1 == "0"
      StrCpy $4 1
      ${Break}
    ${EndIf}
    IntOp $3 $3 + 1
  ${LoopUntil} $3 >= 60

  ; ---- 6. 开浏览器 ----
  ExecShell "open" "http://127.0.0.1:${APP_PORT}"

  ${If} $4 == "0"
    ; 30 秒还没起来：给出可操作的信息，而不是静默失败
    MessageBox MB_ICONEXCLAMATION|MB_OK "服务启动超时。$\r$\n$\r$\n可能原因：首次启动要建数据目录、杀毒软件拦截、或端口 ${APP_PORT} 被占用。$\r$\n$\r$\n日志：$5\studio.log$\r$\n也可以到开始菜单运行「AI短片/漫剧工作台 → 运行日志」。"
  ${EndIf}

SectionEnd
