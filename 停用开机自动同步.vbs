' China Law KB - disable auto-sync at logon
' Removes the launcher from the current user's Startup folder.
Option Explicit
Dim fso, sh, dst
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dst = fso.BuildPath(sh.SpecialFolders("Startup"), "ChinaLawKB-AutoSync.vbs")
If fso.FileExists(dst) Then fso.DeleteFile dst, True
