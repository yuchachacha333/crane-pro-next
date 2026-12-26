import { isSumitomoCustomer } from '@/lib/invoice-sheet';

export function closeKeyOf(value: unknown): string {
  const text = String(value ?? '')
    .replace(/\.0$/, '')
    .trim();
  if (!text) return '';
  if (text.includes('末')) return 'end';
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0) return '';
  if (number === 0) return '00';
  if (number >= 28) return 'end';
  return String(Math.round(number));
}

/** 住友林業は締日がない。印刷済みの記録は、月ごとの締め期間ではなくこのキーで残す。 */
export const SUMITOMO_PERIOD = '2000-01-01';
export const SUMITOMO_CLOSE = 'open';

/** 住友林業ホームエンジニアリングの請求締日。マスタが20日でも、画面では00日締めだけに出す。 */
export function billingCloseKey(customer: { code?: string | null; name?: string | null; closing_day?: unknown }): string {
  if (isSumitomoCustomer(String(customer.code ?? ''), String(customer.name ?? ''))) return '00';
  return closeKeyOf(customer.closing_day);
}

export function closeLabel(key: string): string {
  if (key === 'end') return '末日締め';
  if (key === '00') return '00日締め';
  return `${key}日締め`;
}

function closeDayNumber(key: string, monthEnd: number) {
  if (key === 'end') return monthEnd;
  if (key === '00') return 0;
  return Number(key);
}

/** 今日を過ぎていない、いちばん近い締め。25日を過ぎたら末日締め、のように次へ進む。 */
export function nextOpenClose(keys: string[], today = new Date()): string {
  const choices = keys.filter(Boolean);
  if (!choices.length) return '';
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const day = today.getDate();
  const ordered = [...choices].sort((a, b) => closeDayNumber(a, monthEnd) - closeDayNumber(b, monthEnd));
  const dated = ordered.filter((key) => key !== '00');
  const upcoming = dated.filter((key) => closeDayNumber(key, monthEnd) >= day);
  return upcoming[0] || dated[0] || ordered[0];
}

function lastDay(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function isoFromDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function billingPeriod(closeKey: string, iso: string): { start: string; end: string } | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match || !closeKey) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // 00日締めは、選んだ月の1日から末日まで（住友林業など締日0の得意先）
  if (closeKey === '00') {
    const end = lastDay(year, month);
    return {
      start: `${match[1]}-${match[2]}-01`,
      end: `${match[1]}-${match[2]}-${String(end).padStart(2, '0')}`,
    };
  }
  const closeDay = (y: number, m: number) =>
    closeKey === 'end' ? lastDay(y, m) : Math.min(Number(closeKey), lastDay(y, m));

  let endYear = year;
  let endMonth = month;
  if (closeKey !== 'end' && day > closeDay(year, month)) {
    endMonth += 1;
    if (endMonth > 12) {
      endMonth = 1;
      endYear += 1;
    }
  }
  const endDay = closeDay(endYear, endMonth);
  let startYear = endYear;
  let startMonth = endMonth - 1;
  if (startMonth < 1) {
    startMonth = 12;
    startYear -= 1;
  }
  const previous = closeDay(startYear, startMonth);
  const startDate = new Date(startYear, startMonth - 1, previous + 1);
  const endDate = new Date(endYear, endMonth - 1, endDay);
  return { start: isoFromDate(startDate), end: isoFromDate(endDate) };
}
