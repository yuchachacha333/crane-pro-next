import type { SheetCell, SheetLayout } from '@/lib/sheet-layout';

export type InvoiceCustomer = {
  name: string;
  postal: string;
  address: string;
  closeDate?: string;
};

export type InvoiceLine = {
  date: string;
  machine: string;
  site: string;
  no: string;
  detail: string;
  qty: number | '';
  price: number | '';
  amount: number | '';
  note: string;
  start: string;
  end: string;
};

function plain(text: string) {
  return String(text || '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\u3000]/g, '')
    .toLowerCase();
}

function roleOf(label: string) {
  const key = plain(label);
  if (!key) return '';
  if (key === '日付' || key === '年月日') return 'date';
  if (key.includes('現場no') || key.includes('現場番号')) return 'no';
  if (key.includes('現場名')) return 'site';
  if (key.includes('内訳')) return 'detail';
  if (key.includes('工事内容') || key === '機種' || key.includes('品名')) return 'machine';
  if (key.includes('数量')) return 'qty';
  if (key.includes('単価')) return 'price';
  if (key.includes('金額') && !key.includes('合計') && !key.includes('請求')) return 'amount';
  if (key.includes('備考')) return 'note';
  if (key.includes('開始')) return 'start';
  if (key.includes('完了') || key.includes('終了')) return 'end';
  return '';
}

function headerRoles(row: { cells: SheetCell[] }) {
  const roles: Record<string, number> = {};
  row.cells.forEach((cell, col) => {
    const role = roleOf(cell.text);
    if (role && roles[role] == null) roles[role] = col;
  });
  const named = roles.date != null || roles.site != null || roles.machine != null || roles.no != null;
  const money = roles.qty != null || roles.price != null || roles.amount != null;
  return named && money ? roles : null;
}

function summaryKind(row: { cells: SheetCell[] }) {
  let kind = '';
  for (const cell of row.cells) {
    const key = plain(cell.text);
    if (!key) continue;
    if (key.includes('ご請求')) kind = 'bill';
    else if (key.includes('消費税')) kind = 'tax';
    else if (key.includes('小計')) kind = 'net';
    else if (key.includes('合計金額')) kind = 'gross';
    else if (key.startsWith('合計')) kind = kind || 'total';
  }
  return kind;
}

function moneyText(text: string) {
  const value = String(text ?? '').replace(/[,，\s\u3000円￥¥]/g, '');
  return /^-?\d+(\.\d+)?$/.test(value);
}

function withPostalMark(value: string) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.startsWith('〒') ? text : `〒${text}`;
}

function withAddressee(value: string) {
  const text = String(value || '')
    .trim()
    .replace(/[　\s]*御中\s*$/u, '')
    .trim();
  if (!text) return '';
  return `${text}　御中`;
}

function comma(value: number) {
  return String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function closeDateText(iso: string) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  return `${Number(match[1])}年${Number(match[2])}月${Number(match[3])}日`;
}

function invoiceSlotCount(source: SheetLayout) {
  let headerIndex = -1;
  source.rows.some((row, index) => {
    if (!headerRoles(row)) return false;
    headerIndex = index;
    return true;
  });
  if (headerIndex < 0) return 0;
  let count = 0;
  for (let index = headerIndex + 1; index < source.rows.length; index++) {
    if (summaryKind(source.rows[index])) break;
    count += 1;
  }
  return count;
}

function pageSlices<T>(lines: T[], pageSize: number): T[][] {
  const size = Math.max(1, pageSize);
  const pages: T[][] = [];
  for (let index = 0; index < lines.length; index += size) pages.push(lines.slice(index, index + size));
  if (!pages.length) pages.push([]);
  return pages;
}

export function fillInvoiceLayout(
  source: SheetLayout,
  lines: InvoiceLine[],
  customer: InvoiceCustomer,
  rate = 10,
  included = false,
  totalsFrom: InvoiceLine[] = lines
) {
  const layout = JSON.parse(JSON.stringify(source)) as SheetLayout;
  for (const row of layout.rows) {
    for (const cell of row.cells) {
      cell.text = String(cell.text || '')
        .replaceAll('【得意先郵便番号】', withPostalMark(customer.postal || ''))
        .replaceAll('【得意先住所】', customer.address || '')
        .replaceAll('【得意先名】', withAddressee(customer.name || ''))
        .replaceAll('{{企業名}}', customer.name || '');
    }
  }
  // 請求書タイトルの下の日付は、今日ではなくその請求の締め日
  {
    const dateRow = layout.rows[2];
    const closeText = closeDateText(customer.closeDate || '');
    if (dateRow && dateRow.cells[5] && closeText && !String(dateRow.cells[5].text || '').trim()) {
      dateRow.cells[5].text = closeText;
      dateRow.cells[5].align = 'center';
    }
  }
  let headerIndex = -1;
  let roles: Record<string, number> | null = null;
  layout.rows.some((row, index) => {
    const found = headerRoles(row);
    if (!found) return false;
    headerIndex = index;
    roles = found;
    return true;
  });
  if (!roles) return { layout, omitted: lines.length, warning: '明細の見出しが見つかりません' };
  const slots = [];
  for (let index = headerIndex + 1; index < layout.rows.length; index++) {
    if (summaryKind(layout.rows[index])) break;
    slots.push(layout.rows[index]);
  }
  const fields = ['date', 'machine', 'site', 'no', 'detail', 'qty', 'price', 'amount', 'note', 'start', 'end'] as const;
  slots.forEach((row, lineIndex) => {
    for (const field of fields) {
      const col = roles?.[field];
      if (col == null) continue;
      if (row.cells[col]) row.cells[col].text = '';
    }
    for (const cell of row.cells) {
      if (plain(cell.text) === '残金') cell.text = '';
    }
    const line = lines[lineIndex];
    if (!line) return;
    for (const field of fields) {
      const col = roles?.[field];
      if (col == null) continue;
      const cell = row.cells[col];
      if (!cell) continue;
      const value = line[field];
      cell.text = value == null || value === '' ? '' : field === 'price' || field === 'amount' ? comma(Number(value)) : String(value);
      cell.bold = true;
      if (field === 'qty' || field === 'price' || field === 'amount') {
        cell.align = 'right';
        cell.wrap = false;
      }
      if (field === 'site' && cell.text.includes('\n')) {
        cell.wrap = true;
        row.height = Math.max(Number(row.height) || 18, 32);
      }
    }
  });
  // 機種が見切れないよう、現場名の列から幅を分けてもらう（現場名は短くなってよい）
  {
    const machineCol = (roles as Record<string, number> | null)?.machine;
    const siteCol = (roles as Record<string, number> | null)?.site;
    if (machineCol != null && siteCol != null && machineCol !== siteCol && Array.isArray(layout.cols)) {
      const units = (text: string) => Array.from(text).reduce((sum, ch) => sum + (/[\u0000-\u00ff\uff61-\uff9f]/.test(ch) ? 1 : 2), 0);
      const longest = Math.max(0, ...totalsFrom.map((line) => units(String(line.machine || ''))));
      const cols = layout.cols as unknown as number[];
      let need = longest * 0.85 + 1.5 - Number(cols[machineCol] || 0);
      for (let c = siteCol; need > 0 && c < siteCol + 3 && c < cols.length; c++) {
        const give = Math.min(need, Math.max(0, Number(cols[c]) - 2));
        cols[c] = Number(cols[c]) - give;
        cols[machineCol] = Number(cols[machineCol]) + give;
        need -= give;
      }
    }
  }
  let base = 0;
  for (const line of totalsFrom) {
    const amount = Number(String(line.amount ?? '').replace(/,/g, ''));
    if (!Number.isNaN(amount)) base += amount;
  }
  base = Math.round(base);
  const tax = included ? Math.round((base * rate) / (100 + rate)) : Math.round((base * rate) / 100);
  const net = included ? base - tax : base;
  const gross = included ? base : base + tax;
  const kinds = layout.rows.map(summaryKind);
  const hasBill = kinds.includes('bill');
  const summaryValue = (kind: string) => {
    if (kind === 'tax') return tax;
    if (kind === 'net') return net;
    if (kind === 'bill' || kind === 'gross') return gross;
    if (kind === 'total') return hasBill ? net : gross;
    return null;
  };
  for (const row of layout.rows) {
    const kind = summaryKind(row);
    const value = summaryValue(kind);
    if (value == null) continue;
    for (const cell of row.cells) {
      if (moneyText(cell.text) || cell.formula) {
        cell.text = `¥${comma(value)}`;
        cell.align = 'right';
        cell.wrap = false;
        cell.bold = true;
        cell.formula = false;
      }
    }
  }
  return { layout, omitted: Math.max(0, lines.length - slots.length), warning: '' };
}

/** 明細が用紙の行数を超えたら、合計は全件のまま次の用紙へ続ける */
export function fillInvoiceLayouts(
  source: SheetLayout,
  lines: InvoiceLine[],
  customer: InvoiceCustomer,
  rate = 10,
  included = false
) {
  const pages = pageSlices(lines, invoiceSlotCount(source) || lines.length || 1);
  const filled = pages.map((page) => fillInvoiceLayout(source, page, customer, rate, included, lines));
  return {
    layouts: filled.map((page) => page.layout),
    omitted: 0,
    warning: filled.find((page) => page.warning)?.warning || '',
  };
}

export const SUMITOMO_CUSTOMER_CODES = ['0204', '0232', '0488'];

export function isSumitomoCustomer(code: string, name = '') {
  const value = String(code || '').trim();
  if (value && SUMITOMO_CUSTOMER_CODES.some((item) => item === value || (Number(item) === Number(value) && /^\d+$/.test(value)))) {
    return true;
  }
  return String(name || '').replace(/[\s\u3000]/g, '').includes('住友林業ホームエンジニアリング');
}

export type SumitomoLine = {
  machine: string;
  date: string;
  site: string;
  qty: number | '';
  unit: string;
  price: number | '';
  amount: number | '';
  note: string;
};

export type SumitomoHead = {
  postal: string;
  address: string;
  contact: string;
  quoteNo: string;
  jobCode: string;
  issueDate: string;
};

function moneyOf(value: number | '') {
  if (value === '' || value == null) return '';
  const amount = Number(value);
  return Number.isFinite(amount) ? comma(amount) : '';
}

function sumitomoSlotCount(source: SheetLayout) {
  let count = 0;
  source.rows.forEach((row) => {
    if (row.cells.some((cell) => cell.text.includes('【機種】'))) count += 1;
  });
  return count;
}

export function fillSumitomoLayout(
  source: SheetLayout,
  lines: SumitomoLine[],
  head: SumitomoHead,
  totalsFrom: SumitomoLine[] = lines
) {
  const layout = JSON.parse(JSON.stringify(source)) as SheetLayout;
  const slots: { index: number; machineCol: number; dateCol: number; qtyCol: number; siteIndex: number; siteCol: number }[] = [];
  layout.rows.forEach((row, index) => {
    const machineCol = row.cells.findIndex((cell) => cell.text.includes('【機種】'));
    if (machineCol < 0) return;
    const siteRow = layout.rows[index + 1];
    slots.push({
      index,
      machineCol,
      dateCol: row.cells.findIndex((cell) => cell.text.includes('【作業日】')),
      qtyCol: row.cells.findIndex((cell) => cell.text.includes('【数量】')),
      siteIndex: index + 1,
      siteCol: siteRow ? siteRow.cells.findIndex((cell) => cell.text.includes('【現場名】')) : -1,
    });
  });
  let unitCol = -1;
  let priceCol = -1;
  let amountCol = -1;
  let noteCol = -1;
  for (const row of layout.rows) {
    row.cells.forEach((cell, col) => {
      if (cell.text.includes('【')) return;
      const key = plain(cell.text);
      if (key === '単位') unitCol = col;
      else if (key === '単価') priceCol = col;
      else if (key === '金額') amountCol = col;
      else if (key === '備考') noteCol = col;
    });
  }
  const write = (rowIndex: number, col: number, text: string, align?: string) => {
    const cell = col < 0 ? undefined : layout.rows[rowIndex]?.cells[col];
    if (!cell) return;
    cell.text = text;
    cell.formula = false;
    if (align) {
      cell.align = align;
      if (align === 'right') cell.wrap = false;
    }
  };
  slots.forEach((slot, index) => {
    const line = lines[index];
    write(slot.index, slot.machineCol, line?.machine || '');
    write(slot.index, slot.dateCol, line?.date || '');
    write(slot.index, slot.qtyCol, line && line.qty !== '' ? String(line.qty) : '', 'right');
    write(slot.siteIndex, slot.siteCol, line?.site || '');
    write(slot.index, unitCol, line?.unit || '');
    write(slot.index, priceCol, line ? moneyOf(line.price) : '', 'right');
    write(slot.index, amountCol, line ? moneyOf(line.amount) : '', 'right');
    write(slot.index, noteCol, line?.note || '');
  });
  for (const row of layout.rows) {
    for (const cell of row.cells) {
      if (!cell.text.includes('【')) continue;
      const contact = head.contact.trim();
      cell.text = cell.text
        .replaceAll('【郵便番号】', head.postal)
        .replaceAll('【住所】', head.address)
        .replaceAll('【担当者】様', contact ? `${contact}様` : '')
        .replaceAll('【担当者】', contact)
        .replaceAll('【見積番号】', head.quoteNo)
        .replaceAll('【工事番号】', head.jobCode);
      cell.formula = false;
    }
  }
  for (const row of layout.rows.slice(0, 8)) {
    for (const cell of row.cells) {
      if (cell.formula && /^\d{4,6}$/.test(String(cell.text || '').trim())) {
        cell.text = head.issueDate;
        cell.formula = false;
      }
    }
  }
  let net = 0;
  for (const line of totalsFrom) {
    if (line.amount !== '') {
      const amount = Number(line.amount);
      if (Number.isFinite(amount)) net += amount;
    }
  }
  net = Math.round(net);
  const tax = Math.round(net * 0.1);
  // 合計請求金額は消費税を足した額。10％対象と明細の合計は税抜のまま。
  const gross = net + tax;
  const firstLine = slots[0]?.index ?? layout.rows.length;
  const yen: SheetCell[] = [];
  const zeros: SheetCell[] = [];
  layout.rows.forEach((row, index) => {
    if (index >= firstLine) return;
    for (const cell of row.cells) {
      if (!cell.formula) continue;
      if (/^\\0-?$/.test(cell.text)) yen.push(cell);
      else if (cell.text === '0') zeros.push(cell);
    }
  });
  const yenText = (value: number) => `¥${comma(value)}`;
  if (yen[0]) {
    yen[0].text = `¥${comma(gross)}-`;
    yen[0].align = 'right';
    yen[0].formula = false;
  }
  if (yen[1]) {
    yen[1].text = `¥${comma(tax)}-`;
    yen[1].align = 'right';
    yen[1].formula = false;
  }
  if (zeros[0]) {
    zeros[0].text = yenText(net);
    zeros[0].align = 'right';
    zeros[0].formula = false;
  }
  if (zeros[1]) {
    zeros[1].text = yenText(tax);
    zeros[1].align = 'right';
    zeros[1].formula = false;
  }
  const qtyCol = slots[0]?.qtyCol ?? -1;
  for (let index = layout.rows.length - 1; index >= 0; index -= 1) {
    const amountCell = amountCol < 0 ? undefined : layout.rows[index].cells[amountCol];
    if (amountCell?.formula) {
      amountCell.text = yenText(net);
      amountCell.align = 'right';
      amountCell.formula = false;
      break;
    }
  }
  for (let index = layout.rows.length - 1; index >= 0; index -= 1) {
    const qtyCell = qtyCol < 0 ? undefined : layout.rows[index].cells[qtyCol];
    if (qtyCell?.formula) {
      qtyCell.text = '';
      qtyCell.formula = false;
      break;
    }
  }
  return {
    layout,
    omitted: Math.max(0, lines.length - slots.length),
    warning: slots.length ? '' : '明細の欄が見つかりません',
  };
}

/** 明細が用紙の行数を超えたら、合計は全件のまま次の用紙へ続ける */
export function fillSumitomoLayouts(source: SheetLayout, lines: SumitomoLine[], head: SumitomoHead) {
  const pages = pageSlices(lines, sumitomoSlotCount(source) || lines.length || 1);
  const filled = pages.map((page) => fillSumitomoLayout(source, page, head, lines));
  return {
    layouts: filled.map((page) => page.layout),
    omitted: 0,
    warning: filled.find((page) => page.warning)?.warning || '',
  };
}

export type QuoteLine = {
  machine: string;
  date: string;
  site: string;
  qty: number | string;
  unit: string;
  price: number | '';
  amount: number | '';
  note: string;
};

export type QuoteCustomer = InvoiceCustomer & {
  contact?: string;
  subject?: string;
  quoteNo?: string;
  remark?: string;
};

function quoteMoneyKind(label: string) {
  const key = plain(label);
  if (!key || key.includes('機種') || key.includes('単価')) return '';
  if (key.includes('合計請求')) return 'gross';
  if (key.includes('消費税')) return 'tax';
  if (key.includes('対象')) return 'net';
  if (key.includes('合計')) return 'net';
  return '';
}

function paintMoney(cell: SheetCell, value: number) {
  cell.text = `¥${comma(value)}`;
  cell.formula = false;
  cell.align = 'right';
  cell.wrap = false;
  cell.bold = true;
}

/** 自社見積書。明細は2行で1件。合計請求金額は税込、10％対象は税別。 */
export function fillQuoteLayout(source: SheetLayout, lines: QuoteLine[], customer: QuoteCustomer) {
  const layout = JSON.parse(JSON.stringify(source)) as SheetLayout;
  const now = new Date();
  const issue = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
  for (const row of layout.rows) {
    for (const cell of row.cells) {
      cell.text = String(cell.text || '')
        .replaceAll('【得意先郵便番号】', customer.postal || '')
        .replaceAll('【得意先住所】', customer.address || '')
        .replaceAll('【得意先名】', customer.name || '')
        .replaceAll('【担当者】', customer.contact || '');
    }
  }
  for (const row of layout.rows) {
    const label = row.cells.findIndex((cell) => plain(cell.text) === '件名：' || plain(cell.text) === '件名:');
    if (label < 0) continue;
    const labelCell = row.cells[label];
    labelCell.text = '件名：';
    labelCell.align = 'left';
    labelCell.valign = 'center';
    labelCell.wrap = false;
    if (!customer.subject) break;
    const cell = row.cells[label + 1];
    if (!cell) break;
    cell.text = customer.subject;
    cell.bold = true;
    cell.wrap = false;
    cell.align = 'left';
    cell.valign = 'center';
    break;
  }
  for (const row of layout.rows) {
    if (!row.cells.some((cell) => plain(cell.text).startsWith('no'))) continue;
    for (const cell of row.cells) {
      if (plain(cell.text).startsWith('no') && !cell.formula) {
        cell.text = customer.quoteNo ? `No. ${customer.quoteNo}` : 'No.';
        cell.bold = true;
        continue;
      }
      if (!cell.formula) continue;
      cell.text = issue;
      cell.formula = false;
      cell.align = 'center';
      cell.bold = true;
    }
    break;
  }

  let headerIndex = -1;
  let descCol = -1;
  let qtyCol = -1;
  let unitCol = -1;
  let priceCol = -1;
  let amountCol = -1;
  let noteCol = -1;
  layout.rows.some((row, index) => {
    let foundDesc = -1;
    let foundQty = -1;
    let foundUnit = -1;
    let foundPrice = -1;
    let foundAmount = -1;
    let foundNote = -1;
    row.cells.forEach((cell, col) => {
      const key = plain(cell.text);
      if (!key) return;
      if (key === '機種' || (key.includes('機種') && key.includes('現場名'))) foundDesc = col;
      else if (key.includes('数量')) foundQty = col;
      else if (key === '単位' || key.startsWith('単位')) foundUnit = col;
      else if (key.includes('単価')) foundPrice = col;
      else if (key.includes('金額') && !key.includes('合計') && !key.includes('請求')) foundAmount = col;
      else if (key.includes('備考')) foundNote = col;
    });
    if (foundDesc < 0 || foundAmount < 0) return false;
    headerIndex = index;
    descCol = foundDesc;
    qtyCol = foundQty;
    unitCol = foundUnit;
    priceCol = foundPrice;
    amountCol = foundAmount;
    noteCol = foundNote;
    return true;
  });
  if (headerIndex < 0) return { layout, omitted: lines.length, warning: '明細の見出しが見つかりません' };

  let totalIndex = layout.rows.length;
  for (let index = headerIndex + 1; index < layout.rows.length; index += 1) {
    const label = layout.rows[index].cells.some((cell) => {
      const key = plain(cell.text);
      return key === '合計' || (key.startsWith('合計') && !key.includes('請求'));
    });
    if (label) {
      totalIndex = index;
      break;
    }
  }

  const used = new Set<number>();
  const slots: (typeof layout.rows)[] = [];
  for (let index = headerIndex + 1; index < totalIndex; index += 1) {
    if (used.has(index)) continue;
    const row = layout.rows[index];
    const merge = (layout.merges || []).find(
      (item) => item.r === row.n - 1 && item.rows > 1 && (item.c === qtyCol || item.c === amountCol || item.c === priceCol)
    );
    const group = [row];
    used.add(index);
    if (merge) {
      for (let offset = 1; offset < merge.rows; offset += 1) {
        const next = layout.rows.findIndex((item) => item.n === row.n + offset);
        if (next < 0 || next >= totalIndex) continue;
        used.add(next);
        group.push(layout.rows[next]);
      }
    }
    slots.push(group);
  }

  const write = (row: (typeof layout.rows)[number] | undefined, col: number, text: string, right = false) => {
    if (!row || col < 0) return;
    const cell = row.cells[col];
    if (!cell) return;
    cell.text = text;
    cell.formula = false;
    cell.bold = Boolean(text);
    if (right) {
      cell.align = 'right';
      cell.wrap = false;
    }
  };

  slots.forEach((group, lineIndex) => {
    const cols = [descCol, qtyCol, unitCol, priceCol, amountCol, noteCol];
    for (const row of group) {
      for (const col of cols) {
        if (col >= 0 && row.cells[col]) {
          row.cells[col].text = '';
          row.cells[col].formula = false;
        }
      }
    }
    const line = lines[lineIndex];
    if (!line) return;
    const top = group[0];
    const bottom = group[1] || group[0];
    const place = [line.date, line.site].filter(Boolean).join('　');
    write(top, descCol, line.machine || place);
    if (group[1] && !line.machine) write(bottom, descCol, place);
    const descCell = top.cells[descCol];
    if (descCell && line.machine) {
      descCell.align = 'center';
      descCell.valign = 'center';
      descCell.wrap = true;
      const headerMerge = (layout.merges || []).find((merge) => merge.r === layout.rows[headerIndex].n - 1 && merge.c === descCol);
      const descCols = headerMerge?.cols || 1;
      const topNo = top.n - 1;
      const rowSpan = bottom.n - top.n + 1;
      layout.merges = (layout.merges || []).filter((merge) => {
        const hitsRow = merge.r < topNo + rowSpan && merge.r + merge.rows > topNo;
        const hitsCol = merge.c < descCol + descCols && merge.c + merge.cols > descCol;
        return !(hitsRow && hitsCol);
      });
      layout.merges.push({ r: topNo, c: descCol, rows: rowSpan, cols: descCols });
    }
    const priced = line.amount !== '' && line.amount != null;
    write(top, qtyCol, line.qty === '' || line.qty == null ? '' : String(line.qty));
    write(top, unitCol, line.unit || '');
    for (const col of [qtyCol, unitCol]) {
      const cell = top.cells[col];
      if (!cell || col < 0) continue;
      cell.align = 'center';
      cell.valign = 'center';
    }
    write(top, priceCol, line.price === '' || line.price == null ? '' : comma(Number(line.price)), true);
    write(top, amountCol, priced ? comma(Number(line.amount)) : '', true);
    write(top, noteCol, line.note || '');
    const noteCell = top.cells[noteCol];
    if (noteCell && noteCell.text) noteCell.wrap = true;
  });

  let base = 0;
  for (const line of lines) {
    if (line.amount === '' || line.amount == null) continue;
    const amount = Number(line.amount);
    if (Number.isFinite(amount)) base += amount;
  }
  base = Math.round(base);
  const tax = Math.round(base * 0.1);
  const footer = layout.rows[totalIndex];
  if (footer && totalIndex < layout.rows.length) {
    for (const cell of footer.cells) {
      if (cell.formula || moneyText(cell.text)) paintMoney(cell, base);
    }
  }
  const colKind: string[] = [];
  for (let index = 0; index < headerIndex; index += 1) {
    let left = '';
    layout.rows[index].cells.forEach((cell, col) => {
      const kind = quoteMoneyKind(cell.text);
      if (kind && !cell.formula) {
        colKind[col] = kind;
        left = kind;
      }
      if (!(cell.formula || moneyText(cell.text))) return;
      const use = colKind[col] || left;
      if (use === 'tax') paintMoney(cell, tax);
      else if (use === 'gross') paintMoney(cell, base + tax);
      else if (use === 'net') paintMoney(cell, base);
    });
  }
  const remark = String(customer.remark || '').trim();
  if (remark) {
    for (let index = totalIndex + 1; index < layout.rows.length; index += 1) {
      const row = layout.rows[index];
      if (!row.cells.some((cell) => plain(cell.text) === '備考')) continue;
      const box = (layout.merges || []).find((merge) => merge.r >= row.n && merge.cols >= 4);
      const target = box ? layout.rows.find((item) => item.n === box.r + 1) : layout.rows[index + 1];
      const cell = target?.cells[box ? box.c : 0];
      if (!cell) break;
      cell.text = remark;
      cell.wrap = true;
      cell.align = 'left';
      cell.valign = 'top';
      cell.bold = false;
      break;
    }
  }
  return { layout, omitted: Math.max(0, lines.length - slots.length), warning: '' };
}
