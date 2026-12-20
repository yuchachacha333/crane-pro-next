import { readFile } from 'fs/promises';
import path from 'path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { excelSerial, fitMoney, fitText, shortDate, taxOf, yenText } from '@/lib/invoice-fit';
import { paginateRows, rowsForLines, type InvoiceSheetRow } from '@/lib/invoice-lines';
import { fillToeiPage, toeiBranchName, toeiInvoiceTotals, toeiPages, westernCloseDate, withSama } from '@/lib/invoice-toei';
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
  return restoreTemplatePrint(Buffer.from(buffer), template.fileName);
}

function wholeTag(xml: string, name: string) {
  const pair = xml.match(new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`));
  if (pair) return pair[0];
  const self = xml.match(new RegExp(`<${name}\\b[^>]*/>`));
  return self ? self[0] : '';
}

function putTag(xml: string, name: string, tag: string) {
  const pair = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`);
  const self = new RegExp(`<${name}\\b[^>]*/>`);
  if (!tag) return xml.replace(pair, '').replace(self, '');
  if (pair.test(xml)) return xml.replace(pair, tag);
  if (self.test(xml)) return xml.replace(self, tag);
  return xml.replace(/<pageMargins\b|<pageSetup\b|<dimension\b/, (found) => `${tag}${found}`);
}

/** exceljsが落とす図と印刷設定を、ひな形のまま戻す。縮尺や余白は変えない */
async function restoreTemplatePrint(buffer: Buffer, templateFile: string) {
  const zip = await JSZip.loadAsync(buffer);
  const original = await JSZip.loadAsync(await readFile(templatePath(templateFile)));
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const source = await original.file(sheetPath)!.async('string');
  let xml = await zip.file(sheetPath)!.async('string');
  for (const name of ['printOptions', 'pageMargins', 'pageSetup', 'headerFooter']) {
    xml = putTag(xml, name, wholeTag(source, name));
  }
  const setupPr = source.match(/<pageSetUpPr\b[^>]*\/>/)?.[0] || '';
  if (setupPr) {
    if (/<pageSetUpPr\b/.test(xml)) xml = xml.replace(/<pageSetUpPr\b[^>]*\/>/, setupPr);
    else if (/<sheetPr\b[^>]*\/>/.test(xml)) xml = xml.replace(/<sheetPr\b([^>]*)\/>/, `<sheetPr$1>${setupPr}</sheetPr>`);
    else if (/<sheetPr\b/.test(xml)) xml = xml.replace(/<sheetPr\b[^>]*>/, (tag) => `${tag}${setupPr}`);
    else xml = xml.replace(/<dimension\b/, `<sheetPr>${setupPr}</sheetPr><dimension`);
  }
  const drawing = source.match(/<drawing\b[^>]*\/>/)?.[0] || '';
  if (drawing) {
    xml = /<drawing\b/.test(xml) ? xml.replace(/<drawing\b[^>]*\/>/, drawing) : xml.replace('</worksheet>', `${drawing}</worksheet>`);
  }
  zip.file(sheetPath, xml);
  for (const name of Object.keys(original.files)) {
    if (/^xl\/(drawings\/|media\/|printerSettings\/)/.test(name)) {
      zip.file(name, await original.file(name)!.async('nodebuffer'));
    }
  }
  const relsPath = 'xl/worksheets/_rels/sheet1.xml.rels';
  const templateRels = original.file(relsPath);
  if (templateRels) zip.file(relsPath, await templateRels.async('nodebuffer'));
  const types = zip.file('[Content_Types].xml');
  const sourceTypes = await original.file('[Content_Types].xml')!.async('string');
  if (types) {
    let typesXml = await types.async('string');
    for (const part of sourceTypes.match(/<Default\b[^>]*\/>/g) || []) {
      const ext = part.match(/Extension="([^"]+)"/i)?.[1];
      if (ext && !new RegExp(`Extension="${ext}"`, 'i').test(typesXml)) {
        typesXml = typesXml.replace('<Default ', `${part}<Default `);
      }
    }
    for (const part of sourceTypes.match(/<Override\b[^>]*\/>/g) || []) {
      const partName = part.match(/PartName="([^"]+)"/)?.[1];
      if (partName && !typesXml.includes(`PartName="${partName}"`)) {
        typesXml = typesXml.replace('</Types>', `${part}</Types>`);
      }
    }
    zip.file('[Content_Types].xml', typesXml);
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

function cellXfsOf(styles: string) {
  const start = styles.indexOf('<cellXfs');
  const end = styles.indexOf('</cellXfs>');
  if (start < 0 || end < 0) throw new Error('請求書の書式を読めません');
  const block = styles.slice(start, end);
  const items: string[] = [];
  let cursor = 0;
  while (cursor < block.length) {
    const at = block.indexOf('<xf', cursor);
    if (at < 0) break;
    const openEnd = block.indexOf('>', at);
    if (openEnd < 0) throw new Error('請求書の書式を読めません');
    const selfClosing = block[openEnd - 1] === '/';
    const close = selfClosing ? openEnd + 1 : block.indexOf('</xf>', openEnd) + '</xf>'.length;
    if (close <= openEnd) throw new Error('請求書の書式を読めません');
    items.push(block.slice(at, close));
    cursor = close;
  }
  return items;
}

function mergeCellXfs(baseStyles: string, extraStyles: string) {
  const baseItems = cellXfsOf(baseStyles);
  const extraItems = cellXfsOf(extraStyles);
  const indexOf = new Map(baseItems.map((item, index) => [item, index]));
  const map = new Map<number, number>();
  extraItems.forEach((item, index) => {
    const found = indexOf.get(item);
    if (found != null) {
      map.set(index, found);
      return;
    }
    const next = baseItems.length;
    baseItems.push(item);
    indexOf.set(item, next);
    map.set(index, next);
  });
  const start = baseStyles.indexOf('<cellXfs');
  const end = baseStyles.indexOf('</cellXfs>') + '</cellXfs>'.length;
  const open = `<cellXfs count="${baseItems.length}">`;
  return {
    styles: `${baseStyles.slice(0, start)}${open}${baseItems.join('')}</cellXfs>${baseStyles.slice(end)}`,
    map,
  };
}

function rewriteStyles(sheetXml: string, map: Map<number, number>) {
  return sheetXml.replace(/\ss="(\d+)"/g, (full, index) => {
    const next = map.get(Number(index));
    return next == null ? full : ` s="${next}"`;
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

/** ページごとの完成ブックを、ひな形と同じ印刷設定の複数シートにまとめる */
async function combinePages(buffers: Buffer[], printArea: string) {
  if (buffers.length === 1) return buffers[0];
  const base = await JSZip.loadAsync(buffers[0]);
  const items = sharedItems(await base.file('xl/sharedStrings.xml')!.async('string'));
  let workbookXml = await base.file('xl/workbook.xml')!.async('string');
  let relsXml = await base.file('xl/_rels/workbook.xml.rels')!.async('string');
  let typesXml = await base.file('[Content_Types].xml')!.async('string');
  const used = [...relsXml.matchAll(/Id="rId(\d+)"/g)].map((match) => Number(match[1]));
  let nextRid = Math.max(0, ...used) + 1;
  let stylesXml = await base.file('xl/styles.xml')!.async('string');

  for (let index = 1; index < buffers.length; index += 1) {
    const extra = await JSZip.loadAsync(buffers[index]);
    const extraItems = sharedItems(await extra.file('xl/sharedStrings.xml')!.async('string'));
    const map = new Map<number, number>();
    extraItems.forEach((item, itemIndex) => {
      map.set(itemIndex, items.length);
      items.push(item);
    });
    const merged = mergeCellXfs(stylesXml, await extra.file('xl/styles.xml')!.async('string'));
    stylesXml = merged.styles;
    const sheetName = `sheet${index + 1}.xml`;
    const sheetXml = rewriteStyles(
      rewriteShared(await extra.file('xl/worksheets/sheet1.xml')!.async('string'), map),
      merged.map
    );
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
  base.file('xl/styles.xml', stylesXml);
  // 2枚目以降の数式が1枚目の計算順に縛られないよう、計算チェーンは外して Excel に作り直させる
  if (base.file('xl/calcChain.xml')) {
    base.remove('xl/calcChain.xml');
    relsXml = relsXml.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/g, '');
    typesXml = typesXml.replace(/<Override\b[^>]*calcChain\.xml"[^>]*\/>/g, '');
  }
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
    const totals = toeiInvoiceTotals(draft);
    const buffers: Buffer[] = [];
    for (const page of toeiPages(draft)) buffers.push(await fillToeiPage(bytes, header, page, totals));
    return combinePages(buffers, '$A$1:$X$38');
  }
  const width = template.lines.columns.description?.maxChars ?? 18;
  const pages = paginateRows(rowsForLines(draft.lines, width), template.lines.pageSize);
  const buffers: Buffer[] = [];
  for (const page of pages) buffers.push(await fillPage(template, draft, page));
  return combinePages(buffers, '$A1:$N43');
}
