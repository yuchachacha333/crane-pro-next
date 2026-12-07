# 一度だけ実行する。以後は、このパソコンにログインするたびに、窓なしで受付が自動で始まる。
# 管理者権限は要らない。入れる先: %LOCALAPPDATA%\CranePro
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$target = Join-Path $env:LOCALAPPDATA 'CranePro'
New-Item -ItemType Directory -Path $target -Force | Out-Null

$helper = Join-Path $target 'invoice-pdf-helper.ps1'
Copy-Item -LiteralPath (Join-Path $here 'invoice-pdf-helper.ps1') -Destination $helper -Force
Unblock-File -LiteralPath $helper -ErrorAction SilentlyContinue
Unblock-File -LiteralPath $MyInvocation.MyCommand.Path -ErrorAction SilentlyContinue

$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'クレーンPRO 請求PDF受付.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe')
$shortcut.Arguments = "-NoProfile -Sta -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$helper`""
$shortcut.WorkingDirectory = $target
$shortcut.WindowStyle = 7
$shortcut.Save()

# いま動いているものがあれば入れ替え、すぐ使えるようにする
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object {
  $_.CommandLine -like '*invoice-pdf-helper.ps1*' -and $_.CommandLine -notlike '*-ExcelMode*'
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
Start-Process -FilePath $shortcut.TargetPath -ArgumentList $shortcut.Arguments -WindowStyle Hidden

Start-Sleep -Seconds 2
$listening = $false
$tcp = New-Object System.Net.Sockets.TcpClient
try {
  $tcp.Connect('127.0.0.1', 3100)
  $listening = $true
} catch {
  $listening = $false
} finally {
  $tcp.Dispose()
}

$pingPsi = New-Object System.Diagnostics.ProcessStartInfo
$pingPsi.FileName = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$pingPsi.Arguments = "-NoProfile -Sta -ExecutionPolicy Bypass -File `"$helper`" -PingExcel"
$pingPsi.UseShellExecute = $false
$pingPsi.CreateNoWindow = $true
$pingPsi.RedirectStandardOutput = $true
$pingPsi.RedirectStandardError = $true
$pingProc = [System.Diagnostics.Process]::Start($pingPsi)
$pingOutTask = $pingProc.StandardOutput.ReadToEndAsync()
$pingErrTask = $pingProc.StandardError.ReadToEndAsync()
if (-not $pingProc.WaitForExit(90000)) {
  try { $pingProc.Kill() } catch {}
  $excelOk = $false
  $ping = 'Excelの確認が時間内に終わりませんでした。'
} else {
  $excelOk = $pingProc.ExitCode -eq 0
  $ping = ("$($pingOutTask.Result)`n$($pingErrTask.Result)").Trim()
}
if ($listening -and $excelOk) {
  Write-Host '設定しました。これで、このパソコンでは請求書をExcelの用紙どおりのPDFにできます。' -ForegroundColor Green
} elseif (-not $listening) {
  Write-Host '入れましたが、受付が始まりませんでした。Windowsの警告が出ていないか確認してください。' -ForegroundColor Yellow
} else {
  Write-Host '受付は始まりましたが、このパソコンでは Excel を起動できませんでした。' -ForegroundColor Yellow
  Write-Host ($ping.Trim()) -ForegroundColor Yellow
  Write-Host 'Excel を一度手で開いて閉じたあと、このインストールをもう一度実行してください。' -ForegroundColor Yellow
}
