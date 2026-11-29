# Talks to a USB device's virtual COM port, for headsets whose dongle answers there instead of over HID.
# Finds the port by the device's vendor and product id, sends each request as one 64-byte frame and
# prints what came back, one hex line per request. A request is done once a 64-byte frame echoing its
# first two bytes after the lead byte has arrived, or after TimeoutMs.
# Exit codes: 4 no such port, 5 the port is busy (the vendor's own app holds it).
param([string]$Vid, [string]$ProductId, [string]$Requests, [int]$Baud = 9600, [int]$TimeoutMs = 800)
$ErrorActionPreference = 'Stop'
$ports = @()
Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Enum\USB' -ErrorAction SilentlyContinue |
  Where-Object { $_.PSChildName -like "VID_$Vid&PID_$ProductId*" } |
  ForEach-Object {
    Get-ChildItem $_.PSPath -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Get-ItemProperty -Path (Join-Path $_.PSPath 'Device Parameters') -Name PortName -ErrorAction SilentlyContinue
      if ($p -and $p.PortName) { $ports += $p.PortName }
    }
  }
$present = [System.IO.Ports.SerialPort]::GetPortNames()
$port = $ports | Where-Object { $present -contains $_ } | Select-Object -First 1
if (-not $port) { exit 4 }
$sp = New-Object System.IO.Ports.SerialPort $port, $Baud, ([System.IO.Ports.Parity]::None), 8, ([System.IO.Ports.StopBits]::One)
$sp.Handshake = [System.IO.Ports.Handshake]::None
$sp.ReadTimeout = 100
$sp.WriteTimeout = 500
try { $sp.Open() } catch { exit 5 }
try {
  foreach ($hex in $Requests.Split(',')) {
    $frame = New-Object byte[] 64
    for ($i = 0; $i -lt $hex.Length / 2 -and $i -lt 64; $i++) { $frame[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
    $sp.DiscardInBuffer()
    $sp.Write($frame, 0, 64)
    $got = New-Object System.Collections.Generic.List[byte]
    $stopAt = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    $done = $false
    while (-not $done -and [DateTime]::UtcNow -lt $stopAt) {
      $n = $sp.BytesToRead
      if ($n -le 0) { Start-Sleep -Milliseconds 20; continue }
      $buf = New-Object byte[] $n
      $read = $sp.Read($buf, 0, $n)
      for ($i = 0; $i -lt $read; $i++) { $got.Add($buf[$i]) }
      for ($at = 0; $at + 64 -le $got.Count; $at += 64) {
        if ($got[$at + 1] -eq $frame[1] -and $got[$at + 2] -eq $frame[2]) { $done = $true }
      }
    }
    [Console]::Out.WriteLine((($got | ForEach-Object { $_.ToString('x2') }) -join ''))
  }
} finally {
  $sp.Close()
}
