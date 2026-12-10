' China Law KB - enable auto-sync at logon
' Copies the ASCII-only launcher into the current user's Startup folder.
Option Explicit
Dim fso, sh, here, src, dst
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
src = fso.BuildPath(here, "StartupLauncher.vbs")
dst = fso.BuildPath(sh.SpecialFolders("Startup"), "ChinaLawKB-AutoSync.vbs")
If Not fso.FileExists(src) Then WScript.Quit 1
fso.CopyFile src, dst, True
