import type { InvoiceLine } from './invoice-templates';

/** 用紙の1行。続き行は日付・金額を空にする */
export type InvoiceSheetRow = {
  date: string;
  description: string;
  amount: number | null;
  note: string;
};

function pieces(text: string, width: number): string[] {
  const chars = [...String(text || '').replace(/\r?\n/g, '').trim()];
  if (!chars.length) return [];
  if (width <= 0) return [chars.join('')];
  const lines: string[] = [];
  for (let index = 0; index < chars.length; index += width) lines.push(chars.slice(index, index + width).join(''));
  return lines;
}

/**
 * 品名は1行目が機種、2行目が現場名。
 * その2行が欄の幅に収まらないときは、金額を付けずに次の行へ続ける。
 */
export function rowsForLine(line: InvoiceLine, width: number): InvoiceSheetRow[] {
  const visual = [...pieces(line.machine, width), ...pieces(line.site, width)];
  const lines = visual.length ? visual : [''];
  const cells: string[] = [];
  for (let index = 0; index < lines.length; index += 2) cells.push(lines.slice(index, index + 2).join('\n'));
  return cells.map((text, index) => ({
    date: index === 0 ? line.date : '',
    description: text,
    amount: index === 0 ? line.amount : null,
    note: index === 0 ? line.note : '',
  }));
}

export function rowsForLines(lines: InvoiceLine[], width: number): InvoiceSheetRow[] {
  return lines.flatMap((line) => rowsForLine(line, width));
}

/** 品名欄の行数を超えた分は、次の用紙へ続ける */
export function paginateRows<T>(rows: T[], pageSize: number): T[][] {
  const size = Math.max(1, pageSize);
  const pages: T[][] = [];
  for (let index = 0; index < rows.length; index += size) pages.push(rows.slice(index, index + size));
  if (!pages.length) pages.push([]);
  return pages;
}
