@echo off
rem 開発用。配布する zip の cmd は src/lib/invoice-helper-cmd.ts が中身ごと作る。
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-invoice-pdf.ps1"
echo.
pause
