Option Explicit
' China Law KB - open the frameless app window.
' Thin wrapper: the real launcher is LaunchFrameless.vbs (ASCII filename).
Dim fso, sh, here, t
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
t = fso.BuildPath(here, "LaunchFrameless.vbs")
sh.Run "wscript.exe """ & t & """", 0, False
