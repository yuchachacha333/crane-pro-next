/** zipの中から直接開いても動くcmd。隣のps1は展開されないため、中に埋め込んでおく */
const BOOTSTRAP = String.raw`
$ErrorActionPreference = 'Stop'
$t = Get-Content -LiteralPath $env:CRANE_CMD -Raw
if ($t -notmatch '(?s)::INSTALL::\r?\n(.+?)\r?\n::HELPER::\r?\n(.+?)\r?\n::END::') {
  Write-Host 'インストーラの中身を読めませんでした。請求画面からもう一度ダウンロードしてください。'
  exit 1
}
$d = Join-Path $env:TEMP 'CraneProSetup'
New-Item -ItemType Directory -Force -Path $d | Out-Null
[IO.File]::WriteAllBytes((Join-Path $d 'install-invoice-pdf.ps1'), [Convert]::FromBase64String(($Matches[1] -replace '\s','')))
[IO.File]::WriteAllBytes((Join-Path $d 'invoice-pdf-helper.ps1'), [Convert]::FromBase64String(($Matches[2] -replace '\s','')))
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $d 'install-invoice-pdf.ps1')
if (-not $?) { exit 1 }
exit 0
`.trim();

function wrapBase64(bytes: Buffer) {
  return bytes.toString('base64').replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, '');
}

export function buildInstallerCmd(installer: Buffer, helper: Buffer) {
  const encoded = Buffer.from(BOOTSTRAP, 'utf16le').toString('base64');
  if (encoded.includes('%') || encoded.includes('\n') || encoded.includes('"')) {
    throw new Error('EncodedCommand に使えない文字があります');
  }
  const text = [
    '@echo off',
    'setlocal',
    'set "CRANE_CMD=%~f0"',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
    'echo.',
    'pause',
    'exit /b',
    '::INSTALL::',
    wrapBase64(installer),
    '::HELPER::',
    wrapBase64(helper),
    '::END::',
    '',
  ].join('\r\n');
  if ([...text].some((ch) => ch.charCodeAt(0) > 127)) {
    throw new Error('cmd は ASCII だけにしてください');
  }
  return Buffer.from(text, 'ascii');
}
