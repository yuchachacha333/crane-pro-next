import JSZip from 'jszip';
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
  const shown = value === 0 ? '' : formatNum(value);
  return xml.replace(pattern, `$1${shown}$2`);
}

/** 12月7日を 12/7 と書く。先頭の0は付けない */
export function monthSlashDay(iso: string) {
  const match = String(iso || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return '';
  return `${Number(match[2])}/${Number(match[3])}`;
}

/** いまの表示のまま、0だけ出さない。38は #,##0、82は円表示 */
const ZERO_HIDE_FORMATS = [
  { id: '180', code: '#,##0_);[Red](#,##0);', styles: [8, 12, 74] },
  { id: '181', code: '"¥"#,##0;[Red]"¥"\\-#,##0;', styles: [82] },
];

function mapCellXfs(block: string, edit: (xf: string, index: number) => string) {
  let out = '';
  let cursor = 0;
  let index = 0;
  while (cursor < block.length) {
    const at = block.indexOf('<xf', cursor);
    if (at < 0) {
      out += block.slice(cursor);
      break;
    }
    out += block.slice(cursor, at);
    const openEnd = block.indexOf('>', at);
    if (openEnd < 0) throw new Error('書式の xf を読めません');
    const selfClosing = block[openEnd - 1] === '/';
    const end = selfClosing ? openEnd + 1 : block.indexOf('</xf>', openEnd) + '</xf>'.length;
    if (end <= openEnd) throw new Error('書式の xf を読めません');
    out += edit(block.slice(at, end), index);
    index += 1;
    cursor = end;
  }
  return out;
}

function xmlAttr(text: string) {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** 金額の0は数式を残したまま表示しない */
function hideZeroAmounts(styles: string) {
  const pending = ZERO_HIDE_FORMATS.filter((fmt) => !styles.includes(`formatCode="${xmlAttr(fmt.code)}"`));
  if (!styles.includes('<numFmts') || !styles.includes('</numFmts>')) throw new Error('ひな形の表示形式を読めません');
  let xml = styles;
  if (pending.length) {
    const tags = pending.map((fmt) => `<numFmt numFmtId="${fmt.id}" formatCode="${xmlAttr(fmt.code)}"/>`).join('');
    xml = xml
      .replace(/<numFmts count="(\d+)"/, (_full, count: string) => `<numFmts count="${Number(count) + pending.length}"`)
      .replace('</numFmts>', `${tags}</numFmts>`);
  }
  const styleToId = new Map<number, string>();
  for (const fmt of ZERO_HIDE_FORMATS) {
    for (const index of fmt.styles) styleToId.set(index, fmt.id);
  }
  const start = xml.indexOf('<cellXfs');
  const end = xml.indexOf('</cellXfs>');
  if (start < 0 || end < 0) throw new Error('ひな形の書式を読めません');
  const next = mapCellXfs(xml.slice(start, end), (xf, index) => {
    const formatId = styleToId.get(index);
    if (!formatId) return xf;
    if (!/numFmtId="\d+"/.test(xf)) throw new Error(`書式 ${index} に表示形式がありません`);
    return xf.replace(/numFmtId="\d+"/, `numFmtId="${formatId}"`);
  });
  return xml.slice(0, start) + next + xml.slice(end);
}

function lineAmount(row: ToeiRow) {
  if (row.qty == null || row.price == null) return 0;
  return row.qty * row.price;
}

/** この請求書の全明細。2枚目以降も同じ合計を書く */
export function toeiInvoiceTotals(draft: InvoiceDraft) {
  const net = toeiRows(draft).reduce((sum, row) => sum + lineAmount(row), 0);
  const tax = net * 0.1;
  return { net, tax, gross: net + tax };
}

function writeAmount(xml: string, address: string, value: number) {
  const pattern = new RegExp(`<c r="${address}"([^>/]*?)(?:/>|>([\\s\\S]*?)</c>)`);
  if (!pattern.test(xml)) throw new Error(`ひな形にセル ${address} がありません`);
  const shown = value === 0 ? '' : formatNum(value);
  return xml.replace(pattern, (_full, attrs: string) => {
    const style = attrs.replace(/\s+t="[^"]*"/g, '');
    return shown ? `<c r="${address}"${style}><v>${shown}</v></c>` : `<c r="${address}"${style}/>`;
  });
}

/** ひな形の数式・書式・図を残したまま、入力欄だけ書く */
export async function fillToeiPage(
  template: Buffer,
  header: { closeDate: string; branch: string; staff: string },
  rows: ToeiRow[],
  totals?: { net: number; tax: number; gross: number }
) {
  const zip = await JSZip.loadAsync(template);
  let sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  let shared = await zip.file('xl/sharedStrings.xml')!.async('string');
  const styles = await zip.file('xl/styles.xml')!.async('string');
  zip.file('xl/styles.xml', hideZeroAmounts(styles));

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
    const completed = monthSlashDay(row.start);
    if (completed) ({ sheet, shared } = writeText(sheet, shared, `T${line}`, completed));
    sheet = setCached(sheet, `P${line}`, amount);
  }

  const pageNet = amounts.reduce((sum, value) => sum + value, 0);
  const net = totals?.net ?? pageNet;
  const tax = totals?.tax ?? net * 0.1;
  const gross = totals?.gross ?? net + tax;
  if (net === pageNet) {
    sheet = setCached(sheet, 'P32', net);
    sheet = setCached(sheet, 'P34', tax);
    sheet = setCached(sheet, 'N36', gross);
    sheet = setCached(sheet, 'E19', gross);
  } else {
    // 2枚目以降も全明細の合計を出し、Excelの再計算でページ内合計に戻さない
    sheet = writeAmount(sheet, 'P32', net);
    sheet = writeAmount(sheet, 'P34', tax);
    sheet = writeAmount(sheet, 'N36', gross);
    sheet = writeAmount(sheet, 'E19', gross);
  }

  zip.file('xl/worksheets/sheet1.xml', sheet);
  zip.file('xl/sharedStrings.xml', shared);
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}
