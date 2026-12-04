const COMPANY_MARKS = [
  '株式会社',
  '有限会社',
  '合同会社',
  '合資会社',
  '合名会社',
  '相互会社',
  '一般社団法人',
  '公益社団法人',
  '一般財団法人',
  '公益財団法人',
  '医療法人',
  '学校法人',
  '宗教法人',
  '社会福祉法人',
  '特定非営利活動法人',
  '協同組合',
  '㈱',
  '㈲',
  '（株）',
  '（有）',
  '(株)',
  '(有)',
];

function bare(name: string) {
  return String(name || '')
    .trim()
    .replace(/[　\s]*(御中|様)\s*$/u, '')
    .trim();
}

export function isCompanyName(name: string) {
  const text = bare(name).replace(/[\s　]/g, '');
  if (!text) return false;
  if (COMPANY_MARKS.some((mark) => text.includes(mark))) return true;
  return /(会社|法人|組合|興業|工業|建設|工務店)$/.test(text);
}

/** 提出先。担当者がいるときは敬称を付けない。担当者がいなければ、企業名は御中、人名は様。 */
export function partyLabel(name: string, hasContact = false) {
  const text = bare(name);
  if (!text) return '';
  if (hasContact) return text;
  return isCompanyName(text) ? `${text}　御中` : `${text}　様`;
}

/** 担当者。企業名でなければ、様が無ければ様をつける。 */
export function personLabel(name: string) {
  const text = bare(name);
  if (!text) return '';
  return isCompanyName(text) ? `${text}　御中` : `${text}　様`;
}

export function nextQuoteNo(existing: { quote_no: string }[], now: Date) {
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const used = existing
    .map((item) => String(item.quote_no || ''))
    .filter((no) => no.startsWith(`${day}-`))
    .map((no) => Number(no.slice(day.length + 1)))
    .filter((value) => Number.isFinite(value));
  const next = (used.length ? Math.max(...used) : 0) + 1;
  return `${day}-${String(next).padStart(2, '0')}`;
}
