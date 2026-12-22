# クレーンPRO の表を、このパソコンへ SQL ファイルで残す。
# 添付 PDF とログイン利用者は入らない。データベースのパスワードは引数に渡さない。
$ErrorActionPreference = 'Stop'

$projectRef = 'mwdncojkmjewgiqkyllc'
$dbHost = 'aws-0-ap-southeast-2.pooler.supabase.com'
$dbPort = '5432'
$dbUser = "postgres.$projectRef"
$dbName = 'postgres'
$keep = 30

function Find-PgDump {
  $bundled = Join-Path $env:LOCALAPPDATA 'CranePro\pgsql\bin\pg_dump.exe'
  if (Test-Path -LiteralPath $bundled) { return $bundled }
  $command = Get-Command pg_dump -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $roots = @((Join-Path $env:ProgramFiles 'PostgreSQL'))
  if (${env:ProgramFiles(x86)}) { $roots += (Join-Path ${env:ProgramFiles(x86)} 'PostgreSQL') }
  $found = foreach ($root in $roots) {
    if (Test-Path -LiteralPath $root) {
      Get-ChildItem -LiteralPath $root -Filter pg_dump.exe -Recurse -ErrorAction SilentlyContinue
    }
  }
  $picked = $found | Sort-Object FullName -Descending | Select-Object -First 1
  if ($picked) { return $picked.FullName }
  return $null
}

function Read-DbPassword {
  $path = Join-Path $env:USERPROFILE '.crane-pro\db-password.txt'
  if (-not (Test-Path -LiteralPath $path)) {
    throw "データベースのパスワードファイルがありません。`n$path`n中身はパスワード1行だけにしてください。チャットやリポジトリには置かないでください。"
  }
  $line = Get-Content -LiteralPath $path | Where-Object { $_.Trim() -ne '' } | Select-Object -First 1
  $password = ([string]$line).Trim().Trim([char]0xFEFF).Trim('"').Trim("'")
  if (-not $password -or $password -like '*ここ*') {
    throw "パスワードファイルが空です。`n$path"
  }
  return $password
}

$pgDump = Find-PgDump
if (-not $pgDump) {
  throw "pg_dump が見つかりません。PostgreSQL 17 を入れてから、もう一度実行してください。`nhttps://www.postgresql.org/download/windows/"
}

$password = Read-DbPassword
$directory = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'クレーンPROバックアップ'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$target = Join-Path $directory "crane-pro-$stamp.sql"
$log = Join-Path $directory 'backup.log'

$env:PGPASSWORD = $password
$env:PGSSLMODE = 'require'
try {
  & $pgDump `
    --host=$dbHost `
    --port=$dbPort `
    --username=$dbUser `
    --dbname=$dbName `
    --schema=public `
    --format=p `
    --encoding=UTF8 `
    --no-owner `
    --clean `
    --if-exists `
    --file=$target
  if ($LASTEXITCODE -ne 0) {
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force }
    throw "pg_dump が失敗しました（終了コード $LASTEXITCODE）。"
  }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

$notice = @"
-- このファイルは public の表です。添付PDFとログイン利用者は入っていません。
-- 中身をデータベースで実行すると、今の表はこの時点の内容に置き換わります。

"@
$utf8 = New-Object System.Text.UTF8Encoding $false
$dump = [System.IO.File]::ReadAllText($target, $utf8)
[System.IO.File]::WriteAllText($target, ($notice + $dump), $utf8)

Get-ChildItem -LiteralPath $directory -Filter 'crane-pro-*.sql' |
  Sort-Object LastWriteTime -Descending |
  Select-Object -Skip $keep |
  Remove-Item -Force

$line = '{0} 保存 {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $target
[System.IO.File]::AppendAllText($log, ($line + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding $true))
Write-Output $line
