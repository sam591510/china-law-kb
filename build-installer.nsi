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
; 产物：ChinaLawKB-Setup-1.0.0.exe（与 Release 既有 ChinaLawKB.exe 保持同名风格；ASCII 名可避免上传 API 对中文 name 参数的编码问题）
; ============================================================

Unicode true

!define APPNAME     "中国法律知识库"
!define APPNAME_EN  "ChinaLawKB"
!define APPVERSION  "1.0.0"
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
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "安装"
  SetOutPath "$INSTDIR"
  SetOverwrite on
  ; 唯一被安装的文件：全部资源已内嵌在 SEA blob 中
  File "/oname=${EXENAME}" "${APP_SRC}"
  WriteUninstaller "$INSTDIR\${UNINSTNAME}"

  ; 快捷方式（图标取主程序内嵌的 7 帧 ICO）
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut  "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  CreateShortCut  "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0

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
