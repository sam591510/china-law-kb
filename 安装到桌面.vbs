Option Explicit
' China Law KB - create a desktop shortcut that opens the frameless PWA window.
' ASCII-only source; the shortcut name is assembled with ChrW().
Dim fso, sh, here, icon, launcher, nm, desk, lnkPath, lnk, wsh
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

here     = fso.GetParentFolderName(WScript.ScriptFullName)
icon     = fso.BuildPath(fso.BuildPath(here, "app"), "icon.ico")
launcher = fso.BuildPath(here, "LaunchFrameless.vbs")
wsh      = sh.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"

nm   = ChrW(20013) & ChrW(22269) & ChrW(27861) & ChrW(27835) & ChrW(30693) & ChrW(35782) & ChrW(24211)
desk = sh.SpecialFolders("Desktop")
lnkPath = fso.BuildPath(desk, nm & ".lnk")

Set lnk = sh.CreateShortcut(lnkPath)
lnk.TargetPath = wsh
lnk.Arguments = """" & launcher & """"
lnk.IconLocation = icon & ",0"
lnk.WorkingDirectory = here
lnk.Description = "China Law KB - Frameless Desktop Edition (353 laws / 24020 articles)"
lnk.Save

WScript.Echo "Desktop shortcut updated: " & lnkPath
