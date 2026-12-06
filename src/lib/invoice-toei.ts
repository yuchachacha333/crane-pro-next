import JSZip from 'jszip';
import { excelSerial } from '@/lib/invoice-fit';
import { paginateRows } from '@/lib/invoice-lines';
import type { InvoiceDraft } from '@/lib/invoice-templates';

/** 金額の数式がある明細行。23行目から30行目まで */
export const TOEI_LINE_START = 23;
export const TOEI_PAGE_SIZE = 8;

export type ToeiRow = {
  jobCode: string;
  site: string;
  work: string;
  qty: number | null;
  price: number | null;
  start: string;
};

export function toeiBranchName(customerName: string): string {
  const text = String(customerName || '').normalize('NFKC');
  const mark = '東栄住宅';
  const at = text.indexOf(mark);
  if (at < 0) return '';
  return text
    .slice(at + mark.length)
    .replace(/^[\s]+/, '')
    .replace(/[\s]+$/, '')
    .trim();
}

export function withSama(name: string): string {
  const person = String(name || '')
    .replace(/[\s]*様$/, '')
    .trim();
  return person ? `${person}様` : '';
}

/** 締め日を西暦で書く。例: 2026年12月20日 */
export function westernCloseDate(iso: string): string {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

export function toeiRows(draft: InvoiceDraft): ToeiRow[] {
  return draft.lines.map((line) => {
    const identity = line.showSite !== false;
    return {
      jobCode: identity ? String(line.jobCode || '').trim() : '',
      site: identity ? String(line.site || '').trim() : '',
      work: String(line.machine || '').trim(),
      qty: line.qty,
      price: line.price,
      start: String(line.date || ''),
    };
  });
}

export function toeiPages(draft: InvoiceDraft): ToeiRow[][] {
  return paginateRows(toeiRows(draft), TOEI_PAGE_SIZE);
}

function escapeXml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatNum(value: number) {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function addString(shared: string, text: string) {
  const current = Number(shared.match(/uniqueCount="(\d+)"/)?.[1] || '0');
  const item = `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`;
  const next = shared
    .replace('</sst>', `${item}</sst>`)
    .replace(/uniqueCount="\d+"/, `uniqueCount="${current + 1}"`)
    .replace(/count="\d+"/, `count="${current + 1}"`);
  return { shared: next, index: current };
}

function writeCell(xml: string, address: string, body: string, type?: 's') {
  const pattern = new RegExp(`<c r="${address}"([^>/]*?)(?:/>|>([\\s\\S]*?)</c>)`);
  if (!pattern.test(xml)) throw new Error(`ひな形にセル ${address} がありません`);
  return xml.replace(pattern, (_full, attrs: string) => {
    const style = attrs.replace(/\s+t="[^"]*"/g, '');
    const kind = type === 's' ? ' t="s"' : '';
    return `<c r="${address}"${style}${kind}>${body}</c>`;
  });
}

function writeText(sheet: string, shared: string, address: string, text: string) {
  if (!text) return { sheet, shared };
  const added = addString(shared, text);
  return { sheet: writeCell(sheet, address, `<v>${added.index}</v>`, 's'), shared: added.shared };
}

function writeNumber(sheet: string, address: string, value: number) {
  return writeCell(sheet, address, `<v>${formatNum(value)}</v>`);
}

function setCached(xml: string, address: string, value: number) {
  const pattern = new RegExp(`(<c r="${address}"[^>]*>\\s*<f\\b[^>]*?(?:/>|>[\\s\\S]*?</f>)\\s*<v>)[^<]*(</v>)`);
  if (!pattern.test(xml)) throw new Error(`ひな形の数式 ${address} を読めません`);
  return xml.replace(pattern, `$1${formatNum(value)}$2`);
}

function lineAmount(row: ToeiRow) {
  if (row.qty == null || row.price == null) return 0;
  return row.qty * row.price;
}

/** ひな形の数式・書式・図を残したまま、入力欄だけ書く */
export async function fillToeiPage(template: Buffer, header: { closeDate: string; branch: string; staff: string }, rows: ToeiRow[]) {
  const zip = await JSZip.loadAsync(template);
  let sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  let shared = await zip.file('xl/sharedStrings.xml')!.async('string');

  ({ sheet, shared } = writeText(sheet, shared, 'T1', header.closeDate));
  ({ sheet, shared } = writeText(sheet, shared, 'C7', header.branch));
  ({ sheet, shared } = writeText(sheet, shared, 'C10', header.staff));

  const amounts: number[] = [];
  for (let index = 0; index < TOEI_PAGE_SIZE; index += 1) {
    const row = rows[index];
    const line = TOEI_LINE_START + index;
    const amount = row ? lineAmount(row) : 0;
    amounts.push(amount);
    if (!row) {
      sheet = setCached(sheet, `P${line}`, 0);
      continue;
    }
    ({ sheet, shared } = writeText(sheet, shared, `C${line}`, row.jobCode));
    ({ sheet, shared } = writeText(sheet, shared, `E${line}`, row.site));
    ({ sheet, shared } = writeText(sheet, shared, `I${line}`, row.work));
    if (row.qty != null) sheet = writeNumber(sheet, `L${line}`, row.qty);
    if (row.price != null) sheet = writeNumber(sheet, `N${line}`, row.price);
    if (row.start) sheet = writeNumber(sheet, `R${line}`, excelSerial(row.start));
    sheet = setCached(sheet, `P${line}`, amount);
  }

  const net = amounts.reduce((sum, value) => sum + value, 0);
  const tax = net * 0.1;
  const gross = net + tax;
  sheet = setCached(sheet, 'P32', net);
  sheet = setCached(sheet, 'P34', tax);
  sheet = setCached(sheet, 'N36', gross);
  sheet = setCached(sheet, 'E19', gross);

  zip.file('xl/worksheets/sheet1.xml', sheet);
  zip.file('xl/sharedStrings.xml', shared);
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}
