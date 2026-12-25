/** 請求書を出したあとの配車を、画面とデータベースの両方で止めるときの文言 */
export const INVOICE_LOCK_MESSAGE =
  'この配車は請求書を出したあとのため、売上と配車はロックを外すまで変更できません。仕入金額と支払付帯は直せます。ロックは請求・締め集計から外せます。';

export function invoiceLockMessage(error: string): string {
  return /invoice_locked/i.test(error) ? INVOICE_LOCK_MESSAGE : '';
}

export type InvoiceOutputCounts = {
  unitCount: number;
  confirmedCount: number;
  issuedCount: number;
};

/** 請求単位が1つ以上あり、全部に確認OKが付いている */
export function invoiceReady(counts: InvoiceOutputCounts): boolean {
  return counts.unitCount > 0 && counts.confirmedCount === counts.unitCount;
}

/** 一覧と明細で共通の、請求書ボタンのラベル */
export function invoiceOutputLabel(counts: InvoiceOutputCounts): string {
  const { unitCount, issuedCount } = counts;
  if (unitCount > 1 && issuedCount === 0) return 'まとめて請求書を出す';
  if (unitCount > 1 && issuedCount < unitCount) return '残りの請求書を出す';
  if (unitCount > 1) return 'まとめて再度出す';
  if (issuedCount > 0) return '再度出す';
  return '請求書を出す';
}

/** まだ確認が終わっていないときの案内 */
export function invoiceConfirmLabel(counts: InvoiceOutputCounts, noun: '現場' | '工事' | ''): string {
  const left = Math.max(0, counts.unitCount - counts.confirmedCount);
  if (counts.unitCount > 1 && noun) return `内容を確認（あと${left}${noun}）`;
  if (counts.confirmedCount > 0) return '内容を確認（確認OKを付ける）';
  return '内容を確認';
}
