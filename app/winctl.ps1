# ChinaLawKB portable exe - native frameless window control
# Invoked by sea-entry.js through:
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <utf16le base64>
# The caller prepends two assignments before this script:
#   $Action='ensure'; $Title='ChinaLawKB-Frameless';
# It prints exactly one compressed JSON object on stdout.

if (-not $Action) { $Action = 'status' }
if (-not $Title)  { $Title = 'ChinaLawKB-Frameless' }

$ErrorActionPreference = 'Stop'
$result = @{ ok = $false; action = $Action; frameless = $false }

try {
  # Reflection-emitted P/Invoke: no Add-Type, no compilation, works under default policy.
  $an  = New-Object System.Reflection.AssemblyName('ChinaLawKBW32')
  $ab  = [System.Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly($an, [System.Reflection.Emit.AssemblyBuilderAccess]::Run)
  $mod = $ab.DefineDynamicModule('M')
  $tb  = $mod.DefineType('W', [System.Reflection.TypeAttributes]::Public -bor [System.Reflection.TypeAttributes]::Class)
  $ma  = [System.Reflection.MethodAttributes]::Public -bor [System.Reflection.MethodAttributes]::Static -bor [System.Reflection.MethodAttributes]::PinvokeImpl

  function Add-Native($n, $d, $r, $a) {
    $m = $tb.DefinePInvokeMethod($n, $d, $ma, [System.Reflection.CallingConventions]::Standard,
                                 $r, $a, [System.Runtime.InteropServices.CallingConvention]::Winapi,
                                 [System.Runtime.InteropServices.CharSet]::Auto)
    $m.SetImplementationFlags([System.Reflection.MethodImplAttributes]::PreserveSig)
  }
  Add-Native 'GetWindowLong'  'user32.dll' ([int])   ([type[]]@([IntPtr], [int]))
  Add-Native 'SetWindowLong'  'user32.dll' ([int])   ([type[]]@([IntPtr], [int], [int]))
  Add-Native 'SetWindowPos'   'user32.dll' ([bool])  ([type[]]@([IntPtr], [IntPtr], [int], [int], [int], [int], [uint32]))
  Add-Native 'ShowWindow'     'user32.dll' ([bool])  ([type[]]@([IntPtr], [int]))
  Add-Native 'IsZoomed'       'user32.dll' ([bool])  ([type[]]@([IntPtr]))
  Add-Native 'PostMessage'    'user32.dll' ([bool])  ([type[]]@([IntPtr], [uint32], [IntPtr], [IntPtr]))
  Add-Native 'ReleaseCapture' 'user32.dll' ([bool])  ([type[]]@())
  Add-Native 'SendMessage'    'user32.dll' ([IntPtr]) ([type[]]@([IntPtr], [uint32], [IntPtr], [IntPtr]))
  Add-Native 'GetWindowRect'  'user32.dll' ([bool])   ([type[]]@([IntPtr], [IntPtr]))
  Add-Native 'GetClientRect'  'user32.dll' ([bool])   ([type[]]@([IntPtr], [IntPtr]))
  Add-Native 'GetAsyncKeyState' 'user32.dll' ([int16]) ([type[]]@([int]))
  $W = $tb.CreateType()
  function Call-Native($n, $argv) { $W.GetMethod($n).Invoke($null, $argv) }

  $CAPTION  = 0x00C00000   # WS_BORDER | WS_DLGFRAME
  $SWP_FRAME = [uint32]0x0037   # NOMOVE|NOSIZE|NOZORDER|NOACTIVATE|FRAMECHANGED
  $WM_CLOSE       = [uint32]0x0010
  $WM_NCLBUTTONDOWN = [uint32]0x00A1
  $HTCAPTION       = [IntPtr]2

  function Get-Target {
    $list = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
      ($_.ProcessName -eq 'msedge' -or $_.ProcessName -eq 'chrome') -and
      $_.MainWindowHandle -ne 0 -and
      $_.MainWindowTitle -like ($Title + '*')
    })
    if ($list.Count -eq 0) { return [IntPtr]::Zero }
    return [IntPtr]$list[0].MainWindowHandle
  }

  $h = Get-Target
  if ($h -eq [IntPtr]::Zero) {
    $result.error = 'window not found'
  } else {
    $style = Call-Native 'GetWindowLong' @($h, -16)
    $result.hwnd = [int64]$h.ToInt64()
    $result.style = ('0x{0:X8}' -f $style)
    # 所有动作都返回真实的无边框状态，避免调用方误读默认值
    $result.frameless = (($style -band $CAPTION) -eq 0)

    switch ($Action) {
      'ensure' {
        $new = $style -band (-bnot $CAPTION)
        if ($new -ne $style) {
          Call-Native 'SetWindowLong' @($h, -16, [int]$new) | Out-Null
          Call-Native 'SetWindowPos'  @($h, [IntPtr]::Zero, 0, 0, 0, 0, $SWP_FRAME) | Out-Null
        }
        $after = Call-Native 'GetWindowLong' @($h, -16)
        $result.frameless = (($after -band $CAPTION) -eq 0)
        $result.styleAfter = ('0x{0:X8}' -f $after)
        $result.ok = $true
      }
      'status' {
        $result.frameless = (($style -band $CAPTION) -eq 0)
        $result.ok = $true
      }
      'min' {
        Call-Native 'ShowWindow' @($h, 6) | Out-Null
        $result.ok = $true
      }
      'max' {
        Call-Native 'ShowWindow' @($h, 3) | Out-Null
        $result.ok = $true
      }
      'toggle' {
        if (Call-Native 'IsZoomed' @($h)) { Call-Native 'ShowWindow' @($h, 9) | Out-Null }
        else { Call-Native 'ShowWindow' @($h, 3) | Out-Null }
        $result.ok = $true
      }
      'close' {
        Call-Native 'PostMessage' @($h, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
        $result.ok = $true
      }
      'measure' {
        # 诊断用：比较窗口矩形与客户区，确认系统标题栏确实已被移除
        $r = [Runtime.InteropServices.Marshal]::AllocHGlobal(16)
        $c = [Runtime.InteropServices.Marshal]::AllocHGlobal(16)
        Call-Native 'GetWindowRect' @($h, $r) | Out-Null
        Call-Native 'GetClientRect' @($h, $c) | Out-Null
        $M = [Runtime.InteropServices.Marshal]
        $ww = $M::ReadInt32($r, 8)  - $M::ReadInt32($r, 0)
        $wh = $M::ReadInt32($r, 12) - $M::ReadInt32($r, 4)
        $cw = $M::ReadInt32($c, 8)
        $chh = $M::ReadInt32($c, 12)
        $result.windowW = $ww; $result.windowH = $wh
        $result.clientW = $cw; $result.clientH = $chh
        $result.ncW = $ww - $cw; $result.ncH = $wh - $chh
        $M::FreeHGlobal($r); $M::FreeHGlobal($c)
        $result.ok = $true
      }
      'drag' {
        # 仅在鼠标左键确实按住时进入系统移动循环；避免无真实按下时误入循环导致窗口异常
        # SHORT 最高位(0x8000)置位即为按住；以「负数」判断最稳妥，避开有符号转换陷阱
        $ks = Call-Native 'GetAsyncKeyState' @(0x01)
        if ($ks -lt 0) {
          Call-Native 'ReleaseCapture' @() | Out-Null
          Call-Native 'SendMessage' @($h, $WM_NCLBUTTONDOWN, $HTCAPTION, [IntPtr]::Zero) | Out-Null
          $result.moved = $true
        } else {
          $result.moved = $false
          $result.note = 'left button not held; ignored'
        }
        $result.ok = $true
      }
      default { $result.error = 'unsupported action' }
    }
  }
} catch {
  $result.error = [string]$_.Exception.Message
  $result.error = $result.error -replace '[^\x20-\x7E]', '?'
}

Write-Output ($result | ConvertTo-Json -Compress)
