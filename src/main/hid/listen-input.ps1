# Opens a HID collection read-only and prints the input reports that arrive within ListenMs, one hex
# line each. For receivers that only broadcast, when a vendor app holds the collection without sharing
# write access: hidapi then falls back to a handle that can't read, but a read-only open still works.
param([string]$Path, [int]$ListenMs = 5500)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class HidListen {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("hid.dll", SetLastError = true)]
  public static extern bool HidD_GetPreparsedData(SafeFileHandle h, out IntPtr data);
  [DllImport("hid.dll", SetLastError = true)]
  public static extern bool HidD_FreePreparsedData(IntPtr data);
  [DllImport("hid.dll", SetLastError = true)]
  public static extern int HidP_GetCaps(IntPtr data, byte[] caps);
}
'@
# GENERIC_READ, share read and write, OPEN_EXISTING, FILE_FLAG_OVERLAPPED
$handle = [HidListen]::CreateFile($Path, 0x80000000L, 3, [IntPtr]::Zero, 3, 0x40000000, [IntPtr]::Zero)
if ($handle.IsInvalid) { exit 2 }
try {
  $size = 65
  $data = [IntPtr]::Zero
  if ([HidListen]::HidD_GetPreparsedData($handle, [ref]$data)) {
    $caps = New-Object byte[] 64
    if ([HidListen]::HidP_GetCaps($data, $caps) -eq 0x110000) { $size = [BitConverter]::ToUInt16($caps, 4) }
    [void][HidListen]::HidD_FreePreparsedData($data)
  }
  if ($size -lt 1) { exit 3 }
  $stream = New-Object System.IO.FileStream($handle, [System.IO.FileAccess]::Read, $size, $true)
  $stopAt = [DateTime]::UtcNow.AddMilliseconds($ListenMs)
  while ($true) {
    $left = [int]($stopAt - [DateTime]::UtcNow).TotalMilliseconds
    if ($left -le 0) { break }
    $buffer = New-Object byte[] $size
    $task = $stream.ReadAsync($buffer, 0, $size)
    if (-not $task.Wait($left)) { break }
    if ($task.Result -gt 0) { [Console]::Out.WriteLine((($buffer[0..($task.Result - 1)] | ForEach-Object { $_.ToString('x2') }) -join '')) }
  }
} finally {
  $handle.Dispose()
}
