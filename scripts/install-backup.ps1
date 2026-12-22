# 一度だけ実行する。以後は、このパソコンで毎日 21:00 に表のバックアップを取る。
# パソコンが切れていたときは、次にログインしたときに取る。管理者権限は要らない。
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$targetDir = Join-Path $env:LOCALAPPDATA 'CranePro'
New-Item -ItemType Directory -Path $targetDir -Force | Out-Null

$script = Join-Path $targetDir 'backup-db.ps1'
Copy-Item -LiteralPath (Join-Path $here 'backup-db.ps1') -Destination $script -Force
Unblock-File -LiteralPath $script -ErrorAction SilentlyContinue

$passwordDir = Join-Path $env:USERPROFILE '.crane-pro'
$passwordFile = Join-Path $passwordDir 'db-password.txt'
New-Item -ItemType Directory -Path $passwordDir -Force | Out-Null
if (-not (Test-Path -LiteralPath $passwordFile)) {
  throw @"
データベースのパスワードを、次のファイルへ1行で保存してから、もう一度実行してください。
$passwordFile

パスワードの確認と再設定:
https://supabase.com/dashboard/project/mwdncojkmjewgiqkyllc/database/settings
"@
}

$bundled = Join-Path $env:LOCALAPPDATA 'CranePro\pgsql\bin\pg_dump.exe'
$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
$postgresBins = @()
$root = Join-Path $env:ProgramFiles 'PostgreSQL'
if (Test-Path -LiteralPath $root) {
  $postgresBins = @(Get-ChildItem -LiteralPath $root -Filter pg_dump.exe -Recurse -ErrorAction SilentlyContinue)
}
if (-not (Test-Path -LiteralPath $bundled) -and -not $pgDump -and $postgresBins.Count -eq 0) {
  throw "pg_dump が見つかりません。PostgreSQL 17 を入れてから、もう一度実行してください。`nhttps://www.postgresql.org/download/windows/"
}

$powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $powershell -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Daily -At '21:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$taskName = 'クレーンPRO データベースバックアップ'
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

Write-Output "毎日 21:00 に登録しました。いま1回取ります。"
& $powershell -NoProfile -ExecutionPolicy Bypass -File $script
Write-Output "保存先: $([Environment]::GetFolderPath('MyDocuments'))\クレーンPROバックアップ"
