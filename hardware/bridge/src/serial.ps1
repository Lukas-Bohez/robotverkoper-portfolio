# Connects the standard input and output of this script to a serial (COM) port: what the bridge writes goes to the
# ESP32, what the ESP32 sends comes out as text. Only Windows has this script; Linux and macOS use stty (serial.ts).
# DTR and RTS stay off, so opening the port does not reset the ESP32. The script stops when the bridge closes it.
param(
  [Parameter(Mandatory = $true)][string]$Port,
  [int]$Baud = 115200
)
$ErrorActionPreference = 'Stop'
try {
  $serial = New-Object System.IO.Ports.SerialPort $Port, $Baud, 'None', 8, 'One'
  $serial.DtrEnable = $false
  $serial.RtsEnable = $false
  $serial.Encoding = [System.Text.Encoding]::ASCII
  $serial.Open()
} catch {
  [Console]::Error.WriteLine("Kan $Port niet openen: " + $_.Exception.Message)
  exit 2
}
$out = [Console]::Out
$pending = [Console]::In.ReadLineAsync()
try {
  while ($true) {
    if ($pending.IsCompleted) {
      $line = $pending.Result
      if ($null -eq $line) { break }
      $serial.Write($line + "`n")
      $pending = [Console]::In.ReadLineAsync()
    }
    if ($serial.BytesToRead -gt 0) {
      $out.Write($serial.ReadExisting())
      $out.Flush()
    }
    Start-Sleep -Milliseconds 10
  }
} catch {
  [Console]::Error.WriteLine('Seriële fout: ' + $_.Exception.Message)
  exit 3
} finally {
  if ($serial.IsOpen) { $serial.Close() }
}
