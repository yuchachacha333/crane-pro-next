import { readFile } from 'fs/promises';
import path from 'path';
import { connection } from 'next/server';
import JSZip from 'jszip';
import { buildInstallerCmd } from '@/lib/invoice-helper-cmd';

export async function GET() {
  await connection();
  const root = process.cwd();
  const [installer, helper] = await Promise.all([
    readFile(path.join(root, 'scripts', 'install-invoice-pdf.ps1')),
    readFile(path.join(root, 'scripts', 'invoice-pdf-helper.ps1')),
  ]);
  const cmd = buildInstallerCmd(installer, helper);
  const note = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(
      '1. この zip を開く。\r\n2. install-invoice-pdf.cmd をダブルクリックする。解凍しなくても入れられます。\r\n3. 「Windows によって PC が保護されました」と出たら、「詳細情報」を押してから「実行」を押す。\r\n4. 「設定しました」と出れば完了。以後は自動で始まり、窓は出ません。\r\nExcelが開けないパソコンは、Excelを一度手で開いて閉じ、もう一度この cmd を実行してください。\r\n',
      'utf8'
    ),
  ]);
  const zip = new JSZip();
  zip.file('install-invoice-pdf.cmd', cmd);
  zip.file('はじめに.txt', note);
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="invoice-pdf-setup.zip"',
      'Cache-Control': 'no-store',
    },
  });
}
