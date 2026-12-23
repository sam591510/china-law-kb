; ============================================================
; 中国法律知识库 · NSIS 安装脚本
;
; 目标：安装后目录只有两个文件 —— 主程序与卸载器，
;       与「法典笔记」的 Tauri NSIS 发行形态一致。
;       全部静态资源已由 build-exe.js 内嵌进主程序 SEA blob，
;       安装包只负责放置这一个文件，不附带 app/、VBS、JSON 等源码脚本。
;
; 用法（在项目根目录执行，需 NSIS 3.x 的 makensis.exe）：
;   makensis.exe build-installer.nsi
;   makensis.exe /DAPP_SRC=<主exe路径> build-installer.nsi   ; 指定其它位置的主程序
; 产物：ChinaLawKB-Setup-1.1.0.exe（与 Release 既有 ChinaLawKB.exe 保持同名风格；ASCII 名可避免上传 API 对中文 name 参数的编码问题）
; v1.1.0：安装完成页新增「在桌面创建快捷方式」复选框，取消勾选则不创建桌面快捷方式。
; ============================================================

Unicode true

!define APPNAME     "中国法律知识库"
!define APPNAME_EN  "ChinaLawKB"
!define APPVERSION  "1.1.0"
!define PUBLISHER   "sam591510"
!define EXENAME     "中国法律知识库.exe"
!define UNINSTNAME  "卸载中国法律知识库.exe"
!define UNINSTKEY   "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME_EN}"
!ifndef APP_SRC
  !define APP_SRC "中国法律知识库.exe"
!endif

Name              "${APPNAME} ${APPVERSION}"
OutFile           "ChinaLawKB-Setup-${APPVERSION}.exe"
InstallDir        "$LOCALAPPDATA\Programs\${APPNAME}"
InstallDirRegKey  HKCU "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor     /SOLID lzma
SetCompressorDictSize 32
ShowInstDetails   show
ShowUninstDetails show
BrandingText      "${APPNAME} ${APPVERSION}"

!include "MUI2.nsh"
!define MUI_ICON "app\icon.ico"
!define MUI_UNICON "app\icon.ico"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXENAME}"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 ${APPNAME}"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
; 完成页第二个复选框：借用 MUI 的 SHOWREADME 复选框 + SHOWREADME_FUNCTION 改造成自定义动作。
; 定义 SHOWREADME（值可为空，FUNCTION 存在时不会 ExecShell），默认勾选（不定义 NOTCHECKED），
; 勾选时点「完成」调用 CreateDesktopShortcut；取消勾选则不创建桌面快捷方式。
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "在桌面创建快捷方式"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopShortcut
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

; 完成页「在桌面创建快捷方式」勾选时调用（Leave 回调，点「完成」后执行）
Function CreateDesktopShortcut
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
FunctionEnd

Section "安装"
  ; 升级安装的失败链路：旧版会以后台服务形式常驻并占用 18730，同时锁住主程序文件。
  ;   a) 文件被锁 → File 覆盖失败，安装看似完成但目录里仍是旧 exe；
  ;   b) 即使文件替换成功 → 旧服务仍占着 18730，新 exe 启动时探测到「服务健康」就只当启动器，
  ;      浏览器拿到的仍是旧资源，界面不更新。
  ; 因此在写入前结束同名进程，并允许重试；仍失败则明确报错，不留下「假安装完成」。
  SetOutPath "$INSTDIR"
  SetOverwrite on
  StrCpy $9 0
  retryInstall:
    ; 先结束常驻后台服务；/T 连带结束其子进程，避免句柄延迟释放
    nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM "${EXENAME}" /F /T'
    Pop $0
    Pop $1
    DetailPrint "结束旧版进程：$1"
    ; 进程退出到句柄释放有短暂延迟，等一拍再写入
    Sleep 800
    ; 唯一被安装的文件：全部资源已内嵌在 SEA blob 中
    File "/oname=${EXENAME}" "${APP_SRC}"
    IfErrors 0 installed
    IntOp $9 $9 + 1
    DetailPrint "写入被占用，重试第 $9 次"
    IntCmp $9 3 0 retryInstall retryInstall
    MessageBox MB_ICONSTOP|MB_OK \
      "无法写入：$\r$\n$INSTDIR\${EXENAME}$\r$\n$\r$\n该文件仍被其他进程占用（通常是旧版后台服务未退出）。$\r$\n请在任务管理器中结束「${APPNAME}」后重新运行安装程序。"
    Abort
  installed:
  WriteUninstaller "$INSTDIR\${UNINSTNAME}"

  ; 开始菜单快捷方式始终创建（图标取主程序内嵌的 7 帧 ICO）
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut  "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0

  ; 桌面快捷方式改为完成页可选项：先清除升级安装时残留的旧快捷方式。
  ; 图形安装时由完成页复选框决定（见 CreateDesktopShortcut）；
  ; 静默安装不显示完成页，按「默认勾选」处理，直接创建，保持旧版行为。
  Delete "$DESKTOP\${APPNAME}.lnk"
  IfSilent 0 skipDesktop
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
skipDesktop:

  ; HKCU 卸载项：用户级安装，不需要管理员权限
  WriteRegStr   HKCU "${UNINSTKEY}" "DisplayName"          "${APPNAME} ${APPVERSION}"
  WriteRegStr   HKCU "${UNINSTKEY}" "DisplayVersion"       "${APPVERSION}"
  WriteRegStr   HKCU "${UNINSTKEY}" "Publisher"            "${PUBLISHER}"
  WriteRegStr   HKCU "${UNINSTKEY}" "InstallLocation"      "$INSTDIR"
  WriteRegStr   HKCU "${UNINSTKEY}" "DisplayIcon"          "$INSTDIR\${EXENAME},0"
  WriteRegStr   HKCU "${UNINSTKEY}" "UninstallString"      '"$INSTDIR\${UNINSTNAME}"'
  WriteRegStr   HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTNAME}" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify"             1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair"             1
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize"        89500
SectionEnd

Section "Uninstall"
  ; 与安装同理：常驻后台服务会锁住主程序文件，先结束再删，否则卸载后残留 exe
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM "${EXENAME}" /F /T'
  Pop $0
  Pop $1
  Sleep 800
  Delete "$INSTDIR\${EXENAME}"
  Delete "$INSTDIR\${UNINSTNAME}"
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk"
  RMDir  "$SMPROGRAMS\${APPNAME}"
  RMDir  "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTKEY}"

  ; 运行数据含用户收藏与笔记，默认保留，需显式确认才删除
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
    "是否一并删除本机运行数据？$\r$\n$\r$\n位置：$LOCALAPPDATA\ChinaLawKB\$\r$\n包含同步状态与浏览器配置（收藏、笔记、阅读历史）。$\r$\n选择「否」将保留这些数据。" \
    IDNO skipData
  RMDir /r "$LOCALAPPDATA\ChinaLawKB"
skipData:
SectionEnd
