/**
 * zipの中から直接開いても動くcmd。
 * EncodedCommand は、パソコンのセキュリティに「難読化」として止められるので使わない。
 * 隣のps1は展開されないため、中に埋め込んでおく。
 */
function wrapBase64(bytes: Buffer) {
  return bytes.toString('base64').replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, '');
}

export function buildInstallerCmd(installer: Buffer, helper: Buffer) {
  const command = [
    "$ErrorActionPreference='Stop'",
    '$t=Get-Content -LiteralPath $env:CRANE_CMD -Raw',
    "if($t -notmatch '(?s)::INSTALL::\\r?\\n(.+?)\\r?\\n::HELPER::\\r?\\n(.+?)\\r?\\n::END::'){ Write-Host 'payload missing'; exit 1 }",
    "$d=Join-Path $env:TEMP 'CraneProSetup'",
    'New-Item -ItemType Directory -Force -Path $d | Out-Null',
    "[IO.File]::WriteAllBytes((Join-Path $d 'install-invoice-pdf.ps1'), [Convert]::FromBase64String(($Matches[1] -replace '\\s','')))",
    "[IO.File]::WriteAllBytes((Join-Path $d 'invoice-pdf-helper.ps1'), [Convert]::FromBase64String(($Matches[2] -replace '\\s','')))",
    "Unblock-File -LiteralPath (Join-Path $d 'install-invoice-pdf.ps1') -ErrorAction SilentlyContinue",
    "Unblock-File -LiteralPath (Join-Path $d 'invoice-pdf-helper.ps1') -ErrorAction SilentlyContinue",
    "& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $d 'install-invoice-pdf.ps1')",
    'if(-not $?){ exit 1 }',
    'exit 0',
  ].join('; ');
  if (command.includes('%') || command.includes('"') || command.includes('\n') || command.length > 7000) {
    throw new Error('cmd の起動コマンドを安全に置けません');
  }
  const text = [
    '@echo off',
    'setlocal',
    'set "CRANE_CMD=%~f0"',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${command}"`,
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
