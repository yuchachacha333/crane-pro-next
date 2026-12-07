# このパソコンの中だけで動く。127.0.0.1 以外からは接続できない。
# Excel の「PDFで保存」で、記入済みの請求書を PDF にする。窓は出さず、ログオン時に自動で始まる。
param([switch]$ExcelMode, [switch]$PingExcel, [switch]$BitnessReady)

$ErrorActionPreference = 'Stop'

$script:CraneExcelPids = @()

function Remember-CraneExcelPid($id) {
  if (-not $id) { return }
  $id = [int]$id
  $have = @($script:CraneExcelPids | Where-Object { $_ })
  if ($have -notcontains $id) { $have += $id }
  $script:CraneExcelPids = $have
  $script:CraneExcelPid = $id
  try {
    $dir = Join-Path $env:LOCALAPPDATA 'CranePro'
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $have | Set-Content -LiteralPath (Join-Path $dir 'excel-pids.txt') -Encoding ascii
  } catch {}
}

# 受付が残した Excel だけを閉じる。手で開いた Excel はコマンドが違うので触らない。
function Stop-OurExcel() {
  try {
    foreach ($id in @($script:CraneExcelPids)) {
      Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    }
    $script:CraneExcelPids = @()
    $script:CraneExcelPid = $null
    $file = Join-Path $env:LOCALAPPDATA 'CranePro\excel-pids.txt'
    if (Test-Path -LiteralPath $file) {
      foreach ($line in @(Get-Content -LiteralPath $file -ErrorAction SilentlyContinue)) {
        $saved = 0
        if (-not [int]::TryParse(([string]$line).Trim(), [ref]$saved)) { continue }
        $proc = Get-Process -Id $saved -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq 'EXCEL') {
          Stop-Process -Id $saved -Force -ErrorAction SilentlyContinue
        }
      }
      Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
    }
    Get-CimInstance Win32_Process -Filter "Name = 'EXCEL.EXE'" -ErrorAction SilentlyContinue | Where-Object {
      $cmd = [string]$_.CommandLine
      ($cmd -like '*/automation*') -or ($cmd -like '*-Embedding*')
    } | ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
    # この変換で増えた Excel だけ閉じる。開始前から開いていた Excel は残す。
    if ($script:CraneExcelArmed) {
      $keep = @($script:CraneExcelBefore)
      Get-Process -Name EXCEL -ErrorAction SilentlyContinue | Where-Object { $keep -notcontains $_.Id } | ForEach-Object {
        Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
      }
    }
    $script:CraneExcelArmed = $false
    $script:CraneExcelBefore = @()
  } catch {}
}

function Get-ExcelPath {
  $found = New-Object System.Collections.Generic.List[string]
  foreach ($key in @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\excel.exe',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\excel.exe'
  )) {
    $item = Get-Item $key -ErrorAction SilentlyContinue
    if (-not $item) { continue }
    $def = $item.GetValue('')
    $dir = $item.GetValue('Path')
    if ($def) { $found.Add([string]$def) }
    if ($dir) { $found.Add((Join-Path ([string]$dir) 'EXCEL.EXE')) }
  }
  foreach ($key in @(
    'HKLM:\SOFTWARE\Microsoft\Office\ClickToRun\Configuration',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Office\ClickToRun\Configuration'
  )) {
    $item = Get-Item $key -ErrorAction SilentlyContinue
    if (-not $item) { continue }
    $install = $item.GetValue('InstallPath')
    if (-not $install) { continue }
    foreach ($office in @('Office16', 'Office15')) {
      $found.Add((Join-Path ([string]$install) "root\$office\EXCEL.EXE"))
    }
  }
  foreach ($path in $found) {
    if ($path -and (Test-Path -LiteralPath $path)) { return $path }
  }
  return $null
}

function Test-ExeIs32Bit([string]$path) {
  $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
  try {
    $reader = New-Object System.IO.BinaryReader($stream)
    $stream.Position = 0x3C
    $pe = $reader.ReadInt32()
    $stream.Position = $pe + 4
    return $reader.ReadUInt16() -eq 0x14C
  } finally {
    $stream.Dispose()
  }
}

function Get-PowerShellForExcel {
  $sys = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $excel = Get-ExcelPath
  if (-not $excel) { return $sys }
  $wow = Join-Path $env:WINDIR 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
  if ((Test-ExeIs32Bit $excel) -and (Test-Path -LiteralPath $wow)) { return $wow }
  return $sys
}

function Enter-ExcelBitness {
  if ($BitnessReady) { return }
  $target = Get-PowerShellForExcel
  $mine = (Get-Process -Id $PID).Path
  if (-not $target -or ($mine -eq $target)) { return }
  $arg = "-NoProfile -Sta -ExecutionPolicy Bypass -File `"$PSCommandPath`" -BitnessReady"
  if ($ExcelMode) { $arg += ' -ExcelMode' }
  if ($PingExcel) { $arg += ' -PingExcel' }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $target
  $psi.Arguments = $arg
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $proc = [System.Diagnostics.Process]::Start($psi)
  $stdout = $proc.StandardOutput.ReadToEnd()
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit()
  if ($stdout) { Write-Output $stdout.Trim() }
  if ($stderr) { [Console]::Error.WriteLine($stderr.Trim()) }
  exit $proc.ExitCode
}

function New-ExcelCom([string]$excelPath) {
  if (-not $excelPath) { throw 'このパソコンに Excel が見つかりません。' }
  # 開いている Excel に繋ぐと、その Excel が応答するまで止まり、終了時に相手のファイルも閉じる。
  # /x で別の Excel を出し、その窓だけを操作する。
  if (-not ('CraneExcel' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CraneExcel {
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint dwObjectID, ref Guid riid, out IntPtr ppvObject);
  [DllImport("oleaut32.dll")] static extern int GetActiveObject(ref Guid rclsid, IntPtr reserved, out IntPtr ppunk);
  static EnumProc keepAlive;
  static uint wantPid;
  static IntPtr foundHwnd;
  static bool OnWindow(IntPtr hWnd, IntPtr lParam) {
    uint owner;
    GetWindowThreadProcessId(hWnd, out owner);
    if (owner != wantPid) return true;
    var name = new StringBuilder(64);
    GetClassName(hWnd, name, name.Capacity);
    if (string.Equals(name.ToString(), "XLMAIN", StringComparison.OrdinalIgnoreCase)) {
      foundHwnd = hWnd;
      return false;
    }
    return true;
  }
  static object AsApp(object obj) {
    if (obj == null) return null;
    try {
      object app = obj.GetType().InvokeMember("Application", System.Reflection.BindingFlags.GetProperty | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance, null, obj, null);
      if (app != null) {
        if (!object.ReferenceEquals(app, obj)) {
          try { Marshal.ReleaseComObject(obj); } catch {}
        }
        return app;
      }
    } catch {}
    return obj;
  }
  static object FromUnknown(IntPtr unk) {
    if (unk == IntPtr.Zero) return null;
    try { return AsApp(Marshal.GetObjectForIUnknown(unk)); }
    finally { Marshal.Release(unk); }
  }
  public static IntPtr FindMain(uint pid) {
    foundHwnd = IntPtr.Zero;
    wantPid = pid;
    keepAlive = OnWindow;
    EnumWindows(keepAlive, IntPtr.Zero);
    return foundHwnd;
  }
  public static object TryFromWindow(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return null;
    Guid iid = new Guid("00020400-0000-0000-C000-000000000046");
    IntPtr unk = IntPtr.Zero;
    int hr = AccessibleObjectFromWindow(hwnd, 0xFFFFFFF0, ref iid, out unk);
    if (hr < 0 || unk == IntPtr.Zero) return null;
    return FromUnknown(unk);
  }
  public static object TryActiveExcel() {
    Guid clsid = new Guid("00024500-0000-0000-C000-000000000046");
    IntPtr unk = IntPtr.Zero;
    int hr = GetActiveObject(ref clsid, IntPtr.Zero, out unk);
    if (hr < 0 || unk == IntPtr.Zero) return null;
    return FromUnknown(unk);
  }
}
'@
  }
  # 前回の請求書で残った受付用の Excel を先に閉じる。2回目以降もここから始める。
  Stop-OurExcel
  Start-Sleep -Milliseconds 400
  $before = @(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  $script:CraneExcelBefore = @($before)
  $script:CraneExcelArmed = $true
  $proc = Start-Process -FilePath $excelPath -ArgumentList '/x', '/e', '/automation' -PassThru -WindowStyle Minimized
  Remember-CraneExcelPid $proc.Id
  $excel = $null
  $deadline = (Get-Date).AddSeconds(25)
  while ((Get-Date) -lt $deadline -and -not $excel) {
    Start-Sleep -Milliseconds 500
    $ids = New-Object System.Collections.Generic.List[int]
    try {
      if (-not $proc.HasExited) { $ids.Add([int]$proc.Id) }
    } catch {}
    $ours = @(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id })
    foreach ($item in $ours) {
      if (-not $ids.Contains([int]$item.Id)) { $ids.Add([int]$item.Id) }
    }
    foreach ($candidate in $ids) {
      Remember-CraneExcelPid $candidate
      $hwnd = [CraneExcel]::FindMain([uint32]$candidate)
      if ($hwnd -eq [IntPtr]::Zero) { continue }
      $excel = [CraneExcel]::TryFromWindow($hwnd)
      if ($excel) { break }
    }
    # ほかの Excel が動いていないときだけ、起動した側を実行中の Excel として受け取る。
    if (-not $excel -and $before.Count -eq 0 -and $ours.Count -eq 1) {
      $excel = [CraneExcel]::TryActiveExcel()
      if ($excel) { Remember-CraneExcelPid $ours[0].Id }
    }
  }
  if (-not $excel -and $before.Count -eq 0) {
    Stop-OurExcel
    Start-Sleep -Milliseconds 800
    try { $excel = New-Object -ComObject Excel.Application } catch {}
    if ($excel) {
      $born = @(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id })
      foreach ($item in $born) { Remember-CraneExcelPid $item.Id }
    }
  }
  if (-not $excel) {
    Stop-OurExcel
    throw 'Excelの準備が遅れました。もう一度、請求書ボタンを押してください。'
  }
  return $excel
}

function Prepare-Excel($excel) {
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.AskToUpdateLinks = $false
  $excel.ScreenUpdating = $false
  try { $excel.AutomationSecurity = 3 } catch {}
  try { $excel.Interactive = $false } catch {}
  # 保存されているプリンタがこのパソコンに無いと、開くときに Excel が止まる。問い合わせを止めてから開く。
  try { $excel.PrintCommunication = $false } catch {}
}

function Release-ComObject($obj) {
  if (-not $obj) { return }
  try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($obj) } catch {
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($obj) } catch {}
  }
}

function Close-ExcelApp($excel, $book) {
  if ($book) {
    try { $book.Close($false) | Out-Null } catch {}
    Release-ComObject $book
  }
  if ($excel) {
    try { $excel.DisplayAlerts = $false } catch {}
    try { $excel.Quit() | Out-Null } catch {}
    Release-ComObject $excel
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
  $deadline = (Get-Date).AddSeconds(4)
  while ((Get-Date) -lt $deadline) {
    $alive = $false
    foreach ($id in @($script:CraneExcelPids)) {
      if (Get-Process -Id $id -ErrorAction SilentlyContinue) { $alive = $true }
    }
    if (-not $alive) { break }
    Start-Sleep -Milliseconds 300
  }
  Stop-OurExcel
}

function Read-ZipEntryText($entry) {
  $stream = $entry.Open()
  $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8, $true)
  try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
}

function Write-ZipEntryText($zip, [string]$name, [string]$text) {
  $old = $zip.GetEntry($name)
  if ($old) { $old.Delete() }
  $entry = $zip.CreateEntry($name)
  $stream = $entry.Open()
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $writer = New-Object System.IO.StreamWriter($stream, $utf8)
  try { $writer.Write($text) } finally { $writer.Dispose() }
}

# 他のパソコンのプリンタ設定が残っていると、Excel がファイルを開かないことがある。縮尺と余白の指定は残す。
function Clear-WorkbookPrinter([string]$xlsxPath) {
  Add-Type -AssemblyName System.IO.Compression | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
  $zip = [System.IO.Compression.ZipFile]::Open($xlsxPath, [System.IO.Compression.ZipArchiveMode]::Update)
  try {
    $relNames = @()
    foreach ($entry in $zip.Entries) {
      if ($entry.FullName -like 'xl/worksheets/_rels/sheet*.xml.rels') { $relNames += $entry.FullName }
    }
    $printerIds = @{}
    foreach ($name in $relNames) {
      $xml = Read-ZipEntryText ($zip.GetEntry($name))
      $hits = [regex]::Matches($xml, '<Relationship\b[^>]*Type="[^"]*printerSettings"[^>]*/>')
      if ($hits.Count -eq 0) { continue }
      foreach ($hit in $hits) {
        $id = [regex]::Match($hit.Value, 'Id="(rId\d+)"').Groups[1].Value
        if ($id) { $printerIds[$id] = $true }
      }
      Write-ZipEntryText $zip $name ([regex]::Replace($xml, '<Relationship\b[^>]*Type="[^"]*printerSettings"[^>]*/>', ''))
    }
    if ($printerIds.Count -eq 0) { return }
    $sheetNames = @()
    foreach ($entry in $zip.Entries) {
      if ($entry.FullName -like 'xl/worksheets/sheet*.xml') { $sheetNames += $entry.FullName }
    }
    foreach ($name in $sheetNames) {
      $xml = Read-ZipEntryText ($zip.GetEntry($name))
      foreach ($id in $printerIds.Keys) { $xml = $xml.Replace(" r:id=`"$id`"", '') }
      Write-ZipEntryText $zip $name $xml
    }
  } finally {
    $zip.Dispose()
  }
}

function Convert-WithExcel([string]$xlsxPath, [string]$pdfPath) {
  $excelPath = Get-ExcelPath
  if (-not $excelPath) { throw 'このパソコンに Excel が見つかりません。' }
  Stop-OurExcel
  Start-Sleep -Milliseconds 400
  $excel = $null
  $book = $null
  try {
  $excel = New-ExcelCom $excelPath
  Prepare-Excel $excel
  # ダウンロード由来の印が付いていると、セキュリティで保護されたビューになり開けない
  Unblock-File -LiteralPath $xlsxPath -ErrorAction SilentlyContinue
  try {
    $book = $excel.Workbooks.Open($xlsxPath, 0, $true)
    if (-not $book -and $excel.ProtectedViewWindows.Count -ge 1) {
      $book = $excel.ProtectedViewWindows.Item(1).Edit()
    }
  } catch {
      Close-ExcelApp $excel $null
      $excel = $null
      Stop-OurExcel
    Clear-WorkbookPrinter $xlsxPath
    Start-Sleep -Milliseconds 400
    Unblock-File -LiteralPath $xlsxPath -ErrorAction SilentlyContinue
    $excel = New-ExcelCom $excelPath
    Prepare-Excel $excel
    $book = $excel.Workbooks.Open($xlsxPath, 0, $true)
    if (-not $book -and $excel.ProtectedViewWindows.Count -ge 1) {
      $book = $excel.ProtectedViewWindows.Item(1).Edit()
    }
    }
    if (-not $book) { throw 'このパソコンでは、セキュリティのため Excel が請求書を開けませんでした。' }
    try {
      $book.ExportAsFixedFormat(0, $pdfPath, 0, $false, $false, [Type]::Missing, [Type]::Missing, $false)
    } catch {
      try { $excel.PrintCommunication = $true } catch {}
      if (-not (Test-Path -LiteralPath $pdfPath)) {
        $book.ExportAsFixedFormat(0, $pdfPath, 0, $false, $false, [Type]::Missing, [Type]::Missing, $false)
      }
    }
  } finally {
    Close-ExcelApp $excel $book
  }
}

if ($PingExcel -or $ExcelMode) {
  Enter-ExcelBitness
}

if ($PingExcel) {
  try {
    $path = Get-ExcelPath
    if (-not $path) { throw 'このパソコンに Excel が見つかりません。' }
    $excel = New-ExcelCom $path
    Close-ExcelApp $excel $null
    Write-Output 'OK'
    exit 0
  } catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
  }
}

if ($ExcelMode) {
  try {
    Convert-WithExcel $env:CRANE_XLSX $env:CRANE_PDF
    if (-not (Test-Path -LiteralPath $env:CRANE_PDF)) { exit 1 }
    exit 0
  } catch {
    $text = $_.Exception.Message
    if ($env:CRANE_ERR) { Set-Content -LiteralPath $env:CRANE_ERR -Value $text -Encoding UTF8 }
    [Console]::Error.WriteLine($text)
    exit 1
  }
}

# 二重起動を避ける。すでに動いていれば何もしない。
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 3100)
try {
  $listener.Start()
} catch {
  exit 0
}

# 前回の変換で残った受付用 Excel がいなくなるまで待つ。残ったままだと、2回目の起動が固まる。
function Wait-OurExcelGone {
  $deadline = (Get-Date).AddSeconds(8)
  while ((Get-Date) -lt $deadline) {
    Stop-OurExcel
    $left = @(Get-CimInstance Win32_Process -Filter "Name = 'EXCEL.EXE'" -ErrorAction SilentlyContinue | Where-Object {
      $cmd = [string]$_.CommandLine
      ($cmd -like '*/automation*') -or ($cmd -like '*-Embedding*')
    })
    if ($left.Count -eq 0) { return }
    foreach ($item in $left) {
      Stop-Process -Id $item.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
  }
}

# Excel が固まっても受付ごと止まらないよう、変換は別の窓なしプロセスで行う。
# 1回目のあとに Excel が残ると2回目が固まるので、失敗したら残った Excel を閉じてもう一度だけ試す。
function Invoke-ExcelConvert([string]$xlsxPath, [string]$pdfPath) {
  $excelPath = Get-ExcelPath
  if (-not $excelPath) { throw 'このパソコンに Excel が見つかりません。' }
  $errPath = "$pdfPath.err"
  $last = 'Excelが応答しないため中断しました。開いている Excel を閉じて、もう一度押してください。続く場合は Excel受付を入れ直してください。'
  foreach ($try in 1, 2) {
    if (Test-Path -LiteralPath $pdfPath) { Remove-Item -LiteralPath $pdfPath -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $errPath) { Remove-Item -LiteralPath $errPath -Force -ErrorAction SilentlyContinue }
    Wait-OurExcelGone
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = Get-PowerShellForExcel
    $psi.Arguments = "-NoProfile -Sta -ExecutionPolicy Bypass -File `"$PSCommandPath`" -ExcelMode -BitnessReady"
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.EnvironmentVariables['CRANE_XLSX'] = $xlsxPath
    $psi.EnvironmentVariables['CRANE_PDF'] = $pdfPath
    $psi.EnvironmentVariables['CRANE_ERR'] = $errPath
    $child = [System.Diagnostics.Process]::Start($psi)
    $finished = $false
    try {
      $finished = $child.WaitForExit(40000)
      if (-not $finished) {
        try { $child.Kill() } catch {}
        $last = 'Excelが応答しないため中断しました。開いている Excel を閉じて、もう一度押してください。続く場合は Excel受付を入れ直してください。'
      } elseif ($child.ExitCode -eq 0 -and (Test-Path -LiteralPath $pdfPath)) {
        return
      } else {
        $detail = ''
        if (Test-Path -LiteralPath $errPath) {
          $detail = (Get-Content -LiteralPath $errPath -Raw -ErrorAction SilentlyContinue)
        }
        $detail = "$detail".Trim()
        $last = $(if ($detail) { $detail } else { 'このパソコンの Excel で請求書を開けませんでした。' })
      }
    } finally {
      Stop-OurExcel
      Wait-OurExcelGone
    }
  }
  throw $last
}

function Read-HttpRequest($stream) {
  $data = New-Object System.Collections.Generic.List[byte]
  $buf = New-Object byte[] 65536
  $headerEnd = -1
  while ($headerEnd -lt 0) {
    $n = $stream.Read($buf, 0, $buf.Length)
    if ($n -le 0) { return $null }
    for ($i = 0; $i -lt $n; $i++) { $data.Add($buf[$i]) }
    for ($i = 0; $i -le $data.Count - 4; $i++) {
      if ($data[$i] -eq 13 -and $data[$i + 1] -eq 10 -and $data[$i + 2] -eq 13 -and $data[$i + 3] -eq 10) {
        $headerEnd = $i
        break
      }
    }
  }
  $headerBytes = $data.GetRange(0, $headerEnd).ToArray()
  $header = [System.Text.Encoding]::ASCII.GetString($headerBytes)
  $length = 0
  foreach ($line in ($header -split "`r`n")) {
    if ($line -match '^Content-Length:\s*(\d+)') { $length = [int]$Matches[1] }
  }
  $body = New-Object System.Collections.Generic.List[byte]
  if ($data.Count -gt $headerEnd + 4) {
    $body.AddRange($data.GetRange($headerEnd + 4, $data.Count - ($headerEnd + 4)))
  }
  while ($body.Count -lt $length) {
    $n = $stream.Read($buf, 0, $buf.Length)
    if ($n -le 0) { break }
    $take = [Math]::Min($n, $length - $body.Count)
    for ($i = 0; $i -lt $take; $i++) { $body.Add($buf[$i]) }
  }
  $method = ($header -split ' ')[0]
  $path = (($header -split ' ')[1] -split '\?')[0]
  return @{ Method = $method; Path = $path; Body = $body.ToArray() }
}

function Write-Http($stream, [int]$status, [string]$statusText, [byte[]]$body, [string]$type) {
  $head = "HTTP/1.1 $status $statusText`r`n" +
    "Content-Type: $type`r`n" +
    "Content-Length: $($body.Length)`r`n" +
    "Access-Control-Allow-Origin: *`r`n" +
    "Access-Control-Allow-Private-Network: true`r`n" +
    "Connection: close`r`n`r`n"
  $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($headBytes, 0, $headBytes.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
  $stream.Flush()
}

while ($true) {
  $client = $listener.AcceptTcpClient()
  $stream = $client.GetStream()
  $stream.ReadTimeout = 60000
  try {
    $request = Read-HttpRequest $stream
    if (-not $request) { continue }
    if ($request.Method -eq 'OPTIONS') {
      $head = "HTTP/1.1 204 No Content`r`n" +
        "Access-Control-Allow-Origin: *`r`n" +
        "Access-Control-Allow-Methods: GET, POST, OPTIONS`r`n" +
        "Access-Control-Allow-Headers: Content-Type`r`n" +
        "Access-Control-Allow-Private-Network: true`r`n" +
        "Content-Length: 0`r`nConnection: close`r`n`r`n"
      $bytes = [System.Text.Encoding]::ASCII.GetBytes($head)
      $stream.Write($bytes, 0, $bytes.Length)
      continue
    }
    if ($request.Method -eq 'GET' -and $request.Path -eq '/ping') {
      Write-Http $stream 200 'OK' ([System.Text.Encoding]::ASCII.GetBytes('ok v2')) 'text/plain'
      continue
    }
    if ($request.Method -ne 'POST' -or $request.Path -ne '/convert') {
      $msg = [System.Text.Encoding]::UTF8.GetBytes('変換口ではありません')
      Write-Http $stream 404 'Not Found' $msg 'text/plain; charset=utf-8'
      continue
    }
    $dir = Join-Path $env:TEMP ("invoice-pdf-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    $xlsxPath = Join-Path $dir 'invoice.xlsx'
    $pdfPath = Join-Path $dir 'invoice.pdf'
    try {
      [System.IO.File]::WriteAllBytes($xlsxPath, $request.Body)
      if ((Get-Item -LiteralPath $xlsxPath).Length -lt 100) {
        $msg = [System.Text.Encoding]::UTF8.GetBytes('Excelデータが空です')
        Write-Http $stream 400 'Bad Request' $msg 'text/plain; charset=utf-8'
        continue
      }
      Invoke-ExcelConvert $xlsxPath $pdfPath
      $pdf = [System.IO.File]::ReadAllBytes($pdfPath)
      Write-Http $stream 200 'OK' $pdf 'application/pdf'
    } catch {
      $msg = [System.Text.Encoding]::UTF8.GetBytes($_.Exception.Message)
      Write-Http $stream 500 'Error' $msg 'text/plain; charset=utf-8'
    } finally {
      Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    }
  } catch {
  } finally {
    $client.Close()
  }
}
