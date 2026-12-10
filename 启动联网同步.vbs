' China Law KB - start local auto-sync service silently (no console, no dialog)
' Safe to run repeatedly: exits immediately if the service is already listening.
Option Explicit
Dim fso, sh, here, script, cmd, ok, attempt, logPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

here = fso.GetParentFolderName(WScript.ScriptFullName)
script = fso.BuildPath(here, "sync-service.js")
logPath = fso.BuildPath(here, "sync-service.log")

Function ServiceUp()
  Dim h
  ServiceUp = False
  On Error Resume Next
  Set h = CreateObject("MSXML2.XMLHTTP")
  h.open "GET", "http://127.0.0.1:18730/health", False
  h.send
  If Err.Number = 0 Then
    If h.Status = 200 Then ServiceUp = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

Sub LogLine(msg)
  On Error Resume Next
  Dim f
  Set f = fso.OpenTextFile(logPath, 8, True)
  f.WriteLine Now & "  " & msg
  f.Close
  On Error GoTo 0
End Sub

If ServiceUp() Then WScript.Quit 0

If Not fso.FileExists(script) Then
  LogLine "sync-service.js not found in " & here
  WScript.Quit 1
End If

sh.CurrentDirectory = here
cmd = "node """ & script & """"
sh.Run cmd, 0, False

For attempt = 1 To 5
  WScript.Sleep 700
  If ServiceUp() Then
    LogLine "auto-sync service started"
    WScript.Quit 0
  End If
Next

LogLine "auto-sync service did not respond (is Node.js installed and in PATH?)"
WScript.Quit 1
