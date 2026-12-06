import { readFile } from 'fs/promises';
import path from 'path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { excelSerial, fitMoney, fitText, shortDate, taxOf, yenText } from '@/lib/invoice-fit';
import { paginateRows, rowsForLines, type InvoiceSheetRow } from '@/lib/invoice-lines';
import { fillToeiPage, toeiBranchName, toeiPages, westernCloseDate, withSama } from '@/lib/invoice-toei';
import type { InvoiceDraft, InvoiceTemplate } from '@/lib/invoice-templates';

function templatePath(fileName: string) {
  return path.join(process.cwd(), 'templates', fileName);
}

async function loadSheet(template: InvoiceTemplate) {
  const workbook = new ExcelJS.Workbook();
  const bytes = await readFile(templatePath(template.fileName));
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const sheet = workbook.getWorksheet(template.sheetName);
  if (!sheet) throw new Error(`ひな形にシート「${template.sheetName}」がありません`);
  return { workbook, sheet };
}

function writeText(sheet: ExcelJS.Worksheet, address: string, text: string) {
  if (!text) return;
  sheet.getCell(address).value = text;
}

function writeYen(sheet: ExcelJS.Worksheet, address: string, value: number, maxDigits: number, label: string) {
  const cell = sheet.getCell(address);
  cell.value = yenText(fitMoney(value, maxDigits, label));
  cell.numFmt = '@';
  cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: false, shrinkToFit: true };
}

function writeMoney(sheet: ExcelJS.Worksheet, address: string, value: number, maxDigits: number, label: string) {
  const cell = sheet.getCell(address);
  cell.value = fitMoney(value, maxDigits, label);
  cell.alignment = { ...(cell.alignment ?? {}), horizontal: 'right', vertical: 'middle', wrapText: false };
}

function writeWrapped(sheet: ExcelJS.Worksheet, address: string, text: string) {
  if (!text) return;
  const cell = sheet.getCell(address);
  cell.value = text;
  cell.alignment = {
    horizontal: 'left',
    vertical: 'middle',
    wrapText: text.includes('\n'),
    shrinkToFit: !text.includes('\n'),
  };
}

function fillLines(sheet: ExcelJS.Worksheet, template: InvoiceTemplate, lines: InvoiceSheetRow[]) {
  const { startRow, columns } = template.lines;
  lines.forEach((line, index) => {
    const row = startRow + index;
    if (columns.date && line.date) {
      writeText(sheet, `${columns.date.column}${row}`, fitText(shortDate(line.date), columns.date.maxChars));
    }
    if (columns.description) {
      writeWrapped(sheet, `${columns.description.column}${row}`, line.description);
    }
    if (columns.amount && line.amount != null) {
      writeMoney(sheet, `${columns.amount.column}${row}`, line.amount, columns.amount.maxDigits, '金額');
    }
    if (columns.note && line.note) {
      writeText(sheet, `${columns.note.column}${row}`, fitText(line.note, columns.note.maxChars));
    }
  });
}

async function fillPage(template: InvoiceTemplate, draft: InvoiceDraft, lines: InvoiceSheetRow[]) {
  const { workbook, sheet } = await loadSheet(template);
  const cells = template.cells;
  // 2枚目以降も、請求金額はこの請求書の全明細の合計
  const net = draft.lines.reduce((sum, line) => sum + line.amount, 0);
  const tax = taxOf(net);
  const gross = net + tax;

  if (cells.customerName) {
    const base = draft.customerName.replace(/[　\s]*御中\s*$/, '').trim();
    writeText(sheet, cells.customerName.cell, fitText(`${base}　御中`, cells.customerName.maxChars));
  }
  if (cells.issueDate) sheet.getCell(cells.issueDate.cell).value = excelSerial(draft.issueDate);
  if (cells.period) writeText(sheet, cells.period.cell, fitText(draft.periodLabel, cells.period.maxChars));
  if (cells.projectName) {
    const cell = sheet.getCell(cells.projectName.cell);
    cell.value = String(draft.projectName || '').trim();
    cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: false, shrinkToFit: true };
  }
  if (cells.staffName && draft.staffName) {
    const person = draft.staffName.replace(/様$/, '').trim();
    const cell = sheet.getCell(cells.staffName.cell);
    cell.value = fitText(`${person}様`, cells.staffName.maxChars);
    cell.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
  }
  if (cells.headerGross) writeYen(sheet, cells.headerGross.cell, gross, cells.headerGross.maxDigits, '請求金額');
  fillLines(sheet, template, lines);
  if (cells.net) writeMoney(sheet, cells.net.cell, net, cells.net.maxDigits, '税抜合計');
  if (cells.tax) writeMoney(sheet, cells.tax.cell, tax, cells.tax.maxDigits, '消費税');
  if (cells.gross) writeMoney(sheet, cells.gross.cell, gross, cells.gross.maxDigits, '税込合計');

  const buffer = await workbook.xlsx.writeBuffer();
  return centerInvoicePage(Buffer.from(buffer), template.fileName);
}

/** 84%縮小だと右だけ余る。用紙の左右中央に置く */
async function centerInvoicePage(buffer: Buffer, templateFile: string) {
  const zip = await JSZip.loadAsync(buffer);
  const sheetPath = 'xl/worksheets/sheet1.xml';
  let xml = await zip.file(sheetPath)!.async('string');
  xml = xml.replace(/<printOptions\b[^>]*\/>/g, '');
  xml = xml.replace('<pageMargins', '<printOptions horizontalCentered="1"/><pageMargins');
  xml = xml.replace(
    /<pageSetup\b[^>]*\/>/,
    '<pageSetup paperSize="9" scale="84" orientation="portrait"/>'
  );
  zip.file(sheetPath, xml);
  // exceljsは「注文書なし」などの図形を落とすので、ひな形の図の部品をそのまま戻す
  const original = await JSZip.loadAsync(await readFile(templatePath(templateFile)));
  for (const name of Object.keys(original.files)) {
    if (/^xl\/(drawings\/drawing1\.xml|drawings\/_rels\/drawing1\.xml\.rels|media\/[^/]+)$/.test(name)) {
      zip.file(name, await original.file(name)!.async('nodebuffer'));
    }
  }
  const types = zip.file('[Content_Types].xml');
  if (types) {
    let typesXml = await types.async('string');
    if (!/Extension="emf"/i.test(typesXml)) {
      typesXml = typesXml.replace('<Default ', '<Default Extension="emf" ContentType="image/x-emf"/><Default ');
      zip.file('[Content_Types].xml', typesXml);
    }
  }
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

function sharedItems(xml: string): string[] {
  return xml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
}

function rewriteShared(sheetXml: string, map: Map<number, number>) {
  return sheetXml.replace(/<c r="[^"]+"[^>]*\bt="s"[^>]*>\s*<v>(\d+)<\/v>\s*<\/c>/g, (full, index) => {
    const next = map.get(Number(index));
    if (next == null) return full;
    return full.replace(`<v>${index}</v>`, `<v>${next}</v>`);
  });
}

function rebuildShared(original: string, items: string[]) {
  const declaration = original.startsWith('<?xml') ? original.slice(0, original.indexOf('?>') + 2) : '';
  const open = original.match(/<sst\b[^>]*>/)?.[0];
  if (!open) throw new Error('ひな形の文字列表を読めません');
  let tag = open;
  tag = /uniqueCount="/.test(tag)
    ? tag.replace(/uniqueCount="\d+"/, `uniqueCount="${items.length}"`)
    : tag.replace('<sst', `<sst uniqueCount="${items.length}"`);
  tag = /count="/.test(tag)
    ? tag.replace(/count="\d+"/, `count="${items.length}"`)
    : tag.replace('<sst', `<sst count="${items.length}"`);
  return `${declaration}${tag}${items.join('')}</sst>`;
}

function marginNumber(tag: string, name: string) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? Number(match[1]) : 0;
}

function columnNumber(letters: string) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function columnPx(width: number) {
  return Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7);
}

/** 100%のときの中身の大きさ（mm）。プリンタではなく、用紙の寸法だけで決める */
function contentSizeMm(xml: string) {
  const landscape = /orientation="landscape"/.test(xml);
  const pageW = landscape ? 297 : 210;
  const pageH = landscape ? 210 : 297;
  const dim = xml.match(/<dimension\b[^>]*\bref="([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?"/);
  const endRow = dim ? Number(dim[4] || dim[2]) : 0;
  const endCol = dim ? columnNumber(dim[3] || dim[1]) : 0;
  const defaultH = Number(xml.match(/defaultRowHeight="([^"]+)"/)?.[1] || 15);
  const rowH = new Map<number, number>();
  for (const tag of xml.match(/<row\b[^>]*>/g) || []) {
    const row = Number(tag.match(/\br="(\d+)"/)?.[1] || 0);
    if (!row) continue;
    const ht = tag.match(/\bht="([^"]+)"/);
    rowH.set(row, ht ? Number(ht[1]) : defaultH);
  }
  const lastRow = endRow || Math.max(0, ...rowH.keys());
  let points = 0;
  for (let row = 1; row <= lastRow; row += 1) points += rowH.get(row) ?? defaultH;
  const widths = new Map<number, number>();
  for (const tag of xml.match(/<col\b[^>]*\/?>/g) || []) {
    const min = Number(tag.match(/\bmin="(\d+)"/)?.[1] || 0);
    const max = Number(tag.match(/\bmax="(\d+)"/)?.[1] || min);
    const width = Number(tag.match(/\bwidth="([^"]+)"/)?.[1] || 8);
    for (let col = min; col <= max && (!endCol || col <= endCol); col += 1) widths.set(col, width);
  }
  const lastCol = endCol || Math.max(0, ...widths.keys());
  let px = 0;
  for (let col = 1; col <= lastCol; col += 1) px += columnPx(widths.get(col) ?? 8);
  return { pageW, pageH, heightMm: points * (25.4 / 72), widthMm: px * (25.4 / 96) };
}

function disableFitToPage(xml: string) {
  if (/<pageSetUpPr\b/.test(xml)) {
    return xml.replace(/<pageSetUpPr\b[^>]*\/?>/, (tag) =>
      /fitToPage=/.test(tag) ? tag.replace(/fitToPage="[^"]*"/, 'fitToPage="0"') : tag.replace(/<pageSetUpPr\b/, '<pageSetUpPr fitToPage="0"')
    );
  }
  if (/<sheetPr\b[^>]*\/>/.test(xml)) {
    return xml.replace(/<sheetPr\b([^>]*)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="0"/></sheetPr>');
  }
  if (/<sheetPr\b/.test(xml)) {
    return xml.replace(/<sheetPr\b[^>]*>/, (tag) => `${tag}<pageSetUpPr fitToPage="0"/>`);
  }
  return xml.replace(/<dimension\b/, '<sheetPr><pageSetUpPr fitToPage="0"/></sheetPr><dimension');
}

/**
 * プリンタの「ページに合わせる」を使わない。
 * 合わせる設定だと、パソコンの印刷領域で横が縮み、確認印や社印が枠から外れる。
 * ひな形の縮尺のまま、上下の余白だけを用紙に収まる範囲へ揃える。
 */
function fitSheetXml(xml: string) {
  xml = disableFitToPage(xml);
  const designed = Number(xml.match(/<pageSetup\b[^>]*\bscale="([^"]*)"/)?.[1] || 100);
  const size = contentSizeMm(xml);
  const marginsTag = xml.match(/<pageMargins\b[^>]*\/>/)?.[0] || '';
  const mmOf = (name: string, fallback: number) => {
    const value = marginsTag ? marginNumber(marginsTag, name) : 0;
    return value ? value * 25.4 : fallback;
  };
  // 12mmより狭いと、余白の広いプリンタがページ全体を縮小して印がずれる
  const floor = 12;
  let top = Math.max(mmOf('top', 19), floor);
  let bottom = Math.max(mmOf('bottom', 15), floor);
  let left = Math.max(mmOf('left', 10), floor);
  let right = Math.max(mmOf('right', 10), floor);
  let scale = designed;
  const overflowOf = (vertical: number) => top + bottom + vertical + 0.6 - size.pageH;
  let overflow = overflowOf((size.heightMm * scale) / 100);
  if (overflow > 0) {
    const fromTop = Math.min(Math.max(0, top - floor), overflow);
    top -= fromTop;
    overflow -= fromTop;
    const fromBottom = Math.min(Math.max(0, bottom - floor), overflow);
    bottom -= fromBottom;
    overflow -= fromBottom;
  }
  if (overflow > 0 && size.heightMm > 0) {
    scale = Math.min(scale, ((size.pageH - top - bottom - 0.6) / size.heightMm) * 100);
  }
  const widthOverflow = left + right + (size.widthMm * scale) / 100 + 0.6 - size.pageW;
  if (widthOverflow > 0 && size.widthMm > 0) {
    scale = Math.min(scale, ((size.pageW - left - right - 0.6) / size.widthMm) * 100);
  }
  scale = Math.max(30, Math.round(scale * 10) / 10);
  const scaleText = Number.isInteger(scale) ? String(scale) : String(scale);
  const rewriteSetup = (attrs: string) => {
    const paper = attrs.match(/paperSize="[^"]*"/)?.[0] ?? 'paperSize="9"';
    const orient = attrs.match(/orientation="[^"]*"/)?.[0] ?? 'orientation="portrait"';
    return `<pageSetup ${paper} scale="${scaleText}" ${orient}/>`;
  };
  xml = xml.replace(/<pageSetup\b([^>]*)\/>/, (_all, attrs: string) => rewriteSetup(attrs));
  xml = xml.replace(/<pageSetup\b([^>]*)>[\s\S]*?<\/pageSetup>/, (_all, attrs: string) => rewriteSetup(attrs));
  const inches = (mm: number) => Math.round((mm / 25.4) * 1000) / 1000;
  xml = xml.replace(/<pageMargins\b[^>]*\/>/, (tag) => {
    const keep = (name: string) => marginNumber(tag, name);
    return `<pageMargins left="${inches(left)}" right="${inches(right)}" top="${inches(top)}" bottom="${inches(bottom)}" header="${keep('header')}" footer="${keep('footer')}"/>`;
  });
  return xml;
}

/** ひな形に埋め込まれたプリンタ設定を外し、どのパソコンでも同じ縮尺で1枚に収める */
async function fitWorkbookToPrinter(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const sheets = Object.keys(zip.files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  for (const name of sheets) {
    zip.file(name, fitSheetXml(await zip.file(name)!.async('string')));
    const relsPath = name.replace('worksheets/', 'worksheets/_rels/').replace(/\.xml$/, '.xml.rels');
    const rels = zip.file(relsPath);
    if (!rels) continue;
    const relsXml = (await rels.async('string')).replace(/<Relationship\b[^>]*relationships\/printerSettings[^>]*\/>/g, '');
    zip.file(relsPath, relsXml);
  }
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

/** ページごとの完成ブックを、同じ印刷設定の複数シートにまとめる */
async function combinePages(buffers: Buffer[], printArea: string) {
  buffers = await Promise.all(buffers.map((buffer) => fitWorkbookToPrinter(buffer)));
  if (buffers.length === 1) return buffers[0];
  const base = await JSZip.loadAsync(buffers[0]);
  const items = sharedItems(await base.file('xl/sharedStrings.xml')!.async('string'));
  let workbookXml = await base.file('xl/workbook.xml')!.async('string');
  let relsXml = await base.file('xl/_rels/workbook.xml.rels')!.async('string');
  let typesXml = await base.file('[Content_Types].xml')!.async('string');
  const used = [...relsXml.matchAll(/Id="rId(\d+)"/g)].map((match) => Number(match[1]));
  let nextRid = Math.max(0, ...used) + 1;

  for (let index = 1; index < buffers.length; index += 1) {
    const extra = await JSZip.loadAsync(buffers[index]);
    const extraItems = sharedItems(await extra.file('xl/sharedStrings.xml')!.async('string'));
    const map = new Map<number, number>();
    extraItems.forEach((item, itemIndex) => {
      map.set(itemIndex, items.length);
      items.push(item);
    });
    const sheetName = `sheet${index + 1}.xml`;
    const sheetXml = rewriteShared(await extra.file('xl/worksheets/sheet1.xml')!.async('string'), map);
    base.file(`xl/worksheets/${sheetName}`, sheetXml);
    const rels = await extra.file('xl/worksheets/_rels/sheet1.xml.rels')!.async('string');
    base.file(`xl/worksheets/_rels/sheet${index + 1}.xml.rels`, rels);
    const title = `請求書${index + 1}`;
    const rid = `rId${nextRid}`;
    nextRid += 1;
    workbookXml = workbookXml.replace(
      '</sheets>',
      `<sheet sheetId="${index + 1}" name="${title}" state="visible" r:id="${rid}"/></sheets>`
    );
    workbookXml = workbookXml.replace(
      '</definedNames>',
      `<definedName name="_xlnm.Print_Area" localSheetId="${index}">&apos;${title}&apos;!${printArea}</definedName></definedNames>`
    );
    relsXml = relsXml.replace(
      '</Relationships>',
      `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/${sheetName}"/></Relationships>`
    );
    typesXml = typesXml.replace(
      '</Types>',
      `<Override PartName="/xl/worksheets/${sheetName}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
    );
  }

  const originalSst = await base.file('xl/sharedStrings.xml')!.async('string');
  base.file('xl/sharedStrings.xml', rebuildShared(originalSst, items));
  base.file('xl/workbook.xml', workbookXml);
  base.file('xl/_rels/workbook.xml.rels', relsXml);
  base.file('[Content_Types].xml', typesXml);
  return Buffer.from(await base.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

export async function buildInvoiceXlsx(template: InvoiceTemplate, draft: InvoiceDraft) {
  if (template.id === 'toei') {
    const bytes = await readFile(templatePath(template.fileName));
    const header = {
      closeDate: westernCloseDate(draft.issueDate),
      branch: toeiBranchName(draft.customerName),
      staff: withSama(draft.staffName),
    };
    const buffers: Buffer[] = [];
    for (const page of toeiPages(draft)) buffers.push(await fillToeiPage(bytes, header, page));
    return combinePages(buffers, '$A$1:$X$38');
  }
  const width = template.lines.columns.description?.maxChars ?? 18;
  const pages = paginateRows(rowsForLines(draft.lines, width), template.lines.pageSize);
  const buffers: Buffer[] = [];
  for (const page of pages) buffers.push(await fillPage(template, draft, page));
  return combinePages(buffers, '$A1:$N43');
}
