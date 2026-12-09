param([int]$Owner, [string]$Action, [string]$Path)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class StudioSmokeWindows {
  public delegate bool Visit(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr hwnd, Visit callback, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder name, int length);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr param, string value);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr param, StringBuilder value, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr param, IntPtr data);

  public static IntPtr Find(uint owner, string title, bool appOnly) {
    IntPtr result = IntPtr.Zero;
    EnumWindows((hwnd, data) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      var name = new StringBuilder(512);
      if (pid != owner || !IsWindowVisible(hwnd) || GetWindowText(hwnd, name, name.Capacity) == 0 || !name.ToString().Contains(title))
        return true;
      if (appOnly) {
        GetClassName(hwnd, name, name.Capacity);
        if (name.ToString() != "Chrome_WidgetWin_1") return true;
      }
      result = hwnd;
      return false;
    }, IntPtr.Zero);
    return result;
  }

  public static IntPtr FileNameEdit(IntPtr window) {
    IntPtr result = IntPtr.Zero;
    EnumChildWindows(window, (hwnd, data) => {
      var name = new StringBuilder(128);
      GetClassName(hwnd, name, name.Capacity);
      if (name.ToString() != "Edit") return true;
      GetClassName(GetParent(hwnd), name, name.Capacity);
      if (!name.ToString().StartsWith("ComboBox", StringComparison.Ordinal)) return true;
      result = hwnd;
      return false;
    }, IntPtr.Zero);
    return result;
  }

  public static IntPtr FindButton(uint owner, string label) {
    IntPtr result = IntPtr.Zero;
    EnumWindows((window, data) => {
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      if (pid != owner) return true;
      EnumChildWindows(window, (hwnd, childData) => {
        var text = new StringBuilder(128);
        IntPtr count;
        SendMessageTimeout(hwnd, 13, (IntPtr)text.Capacity, text, 2, 100, out count);
        if (text.ToString().Replace("&", "") != label) return true;
        result = hwnd;
        return false;
      }, IntPtr.Zero);
      return result == IntPtr.Zero;
    }, IntPtr.Zero);
    return result;
  }
}
'@

if ($Action -eq 'button') {
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    $button = [StudioSmokeWindows]::FindButton($Owner, $Path)
    if ($button -ne [IntPtr]::Zero) {
      [void][StudioSmokeWindows]::SendMessage($button, 245, [IntPtr]::Zero, $null)
      return
    }
    Start-Sleep -Milliseconds 100
  }
  throw "Native button unavailable: $Path"
}

$title = switch ($Action) {
  'select' { 'Choose a name and location' }
  'quit' { 'API Scenario Studio' }
  default { throw "Unknown smoke action: $Action" }
}
$handle = [IntPtr]::Zero
for ($attempt = 0; $attempt -lt 100; $attempt++) {
  $handle = [StudioSmokeWindows]::Find($Owner, $title, ($Action -eq 'quit'))
  if ($handle -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 100
}
if ($handle -eq [IntPtr]::Zero) { throw "Native window unavailable: $title" }
if ($Action -eq 'quit') {
  if (-not [StudioSmokeWindows]::PostMessage($handle, 16, [IntPtr]::Zero, [IntPtr]::Zero)) {
    throw 'Could not request native window close'
  }
  return
}

$edit = [StudioSmokeWindows]::FileNameEdit($handle)
if ($edit -eq [IntPtr]::Zero) { throw 'Native file-name field unavailable' }
if ([StudioSmokeWindows]::SendMessage($edit, 12, [IntPtr]::Zero, $Path) -eq [IntPtr]::Zero) {
  throw 'Could not enter the native file name'
}
$button = [StudioSmokeWindows]::GetDlgItem($handle, 1)
if ($button -eq [IntPtr]::Zero) { throw 'Native confirmation button unavailable' }
[void][StudioSmokeWindows]::SendMessage($button, 245, [IntPtr]::Zero, $null)
