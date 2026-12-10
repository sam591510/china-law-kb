Option Explicit
' China Law KB - launch the installed PWA in frameless (Window Controls Overlay) mode.
' ASCII-only source; all paths are resolved at runtime, no literal CJK characters.
Dim fso, sh, here, local, waDir, fld, nm, appId, edge, cmd, http, ok
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)

' --- 1) find the installed web app id (Edge stores it as _crx__<id>) ---
appId = ""
local = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%")
waDir = fso.BuildPath(local, "Microsoft\Edge\User Data\Default\Web Applications")
If fso.FolderExists(waDir) Then
  For Each fld In fso.GetFolder(waDir).SubFolders
    nm = fld.Name
    If Left(nm, 6) = "_crx__" Then
      appId = Mid(nm, 7)
      Exit For
    End If
  Next
End If
If appId = "" Then appId = "obbbhjjbndeclmlbeopiafghfdeiekjc"

' --- 2) make sure the local service is listening (app shell + online supplements) ---
ok = False
On Error Resume Next
Set http = CreateObject("MSXML2.XMLHTTP")
http.open "GET", "http://127.0.0.1:18730/health", False
http.send
If Err.Number = 0 Then
  If http.Status = 200 Then ok = True
End If
On Error GoTo 0
If Not ok Then
  sh.Run "node """ & fso.BuildPath(here, "sync-service.js") & """", 0, False
  WScript.Sleep 1500
End If

' --- 3) locate Edge ---
edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
If Not fso.FileExists(edge) Then edge = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
If Not fso.FileExists(edge) Then
  MsgBox "Microsoft Edge not found.", 48, "ChinaLawKB"
  WScript.Quit 1
End If

' --- 4) launch the frameless PWA window ---
cmd = """" & edge & """ --app-id=" & appId & " --profile-directory=Default --no-first-run --no-default-browser-check"
sh.Run cmd, 1, False
