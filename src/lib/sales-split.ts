export type SalesJob = {
  supplier_name?: string | null;
  operator_name?: string | null;
  operator_code?: string | null;
  amount: number;
  purchase_amount?: number | null;
};

export type SalesSplit = {
  sales: number;
  ownIncome: number;
  ownCount: number;
  outsourcedSales: number;
  outsourcedCount: number;
  unassignedSales: number;
  unassignedCount: number;
  cost: number;
  costMissing: number;
  margin: number;
  gross: number;
};

export function outsourcedJob(job: { supplier_name?: string | null }) {
  return Boolean(String(job.supplier_name || '').trim());
}

/** 自社オペレーターが入っている配車。庸車先がある行は含めない。 */
export function ownOperatorJob(job: { supplier_name?: string | null; operator_name?: string | null; operator_code?: string | null }) {
  if (outsourcedJob(job)) return false;
  return Boolean(String(job.operator_name || '').trim() || String(job.operator_code || '').trim());
}

function knownCost(value: number | null | undefined) {
  if (value == null) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

/** 自社で配車した収入と、他社へ配車したときのマージンに分ける。 */
export function splitSales(jobs: SalesJob[]): SalesSplit {
  const totals: SalesSplit = {
    sales: 0,
    ownIncome: 0,
    ownCount: 0,
    outsourcedSales: 0,
    outsourcedCount: 0,
    unassignedSales: 0,
    unassignedCount: 0,
    cost: 0,
    costMissing: 0,
    margin: 0,
    gross: 0,
  };
  for (const job of jobs) {
    const amount = Number(job.amount) || 0;
    totals.sales += amount;
    if (!outsourcedJob(job)) {
      if (ownOperatorJob(job)) {
        totals.ownIncome += amount;
        totals.ownCount += 1;
      } else {
        totals.unassignedSales += amount;
        totals.unassignedCount += 1;
      }
      continue;
    }
    totals.outsourcedSales += amount;
    totals.outsourcedCount += 1;
    const cost = knownCost(job.purchase_amount);
    if (cost == null) totals.costMissing += 1;
    else totals.cost += cost;
  }
  totals.margin = totals.outsourcedSales - totals.cost;
  totals.gross = totals.ownIncome + totals.margin;
  return totals;
}

export function monthsBetween(start: string, end: string) {
  const from = start <= end ? start : end;
  const to = start <= end ? end : start;
  const [ys, ms] = from.slice(0, 7).split('-').map(Number);
  const [ye, me] = to.slice(0, 7).split('-').map(Number);
  if (!ys || !ms || !ye || !me) return [];
  const months: string[] = [];
  let year = ys;
  let month = ms;
  while (year < ye || (year === ye && month <= me)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    if (months.length > 60) break;
  }
  return months;
}

export function monthLabel(month: string) {
  const [year, mon] = month.split('-');
  return `${year.slice(2)}/${Number(mon)}`;
}
