import { billingCloseKey, billingPeriod, closeLabel, SUMITOMO_CLOSE, SUMITOMO_PERIOD } from '@/lib/billing';
import { shiftIsoDate } from '@/lib/crane-utils';
import { isPerSiteTemplate } from '@/lib/invoice-templates';
import { isSumitomoCustomer, SUMITOMO_CUSTOMER_CODES } from '@/lib/invoice-sheet';
import { sameCode } from '@/lib/party-name';
import { findPurchaseAmount, purchaseHistory } from '@/lib/purchase-price';
import { finitePrice, rememberedUnitPrices, resolveBasePrice, sumExtraAmounts, type ModelPrice } from '@/lib/sales-price';
import { supabase } from '@/lib/supabase';

export const DISPATCH_LOOKBACK_DAYS = 7;
export const DISPATCH_LOOKAHEAD_DAYS = 14;
export const MONEY_LOOKBACK_DAYS = 90;
export const ALERT_SOON_DAYS = 30;

const PAGE = 1000;

export type TaskJob = {
  id: string;
  work_date: string;
  customer_code: string;
  customer_name: string;
  site_name: string;
  client_job_code: string;
  requested_model: string;
  shift_type: string;
  operator_name: string;
  operator_code: string;
  supplier_name: string;
  supplier_code: string;
  unit_price: number | null;
  total_sales_amount: number | null;
  purchase_amount: number | null;
  request_sent: boolean;
  is_cancelled: boolean;
  is_day_off: boolean;
};

export type NameOption = {
  id: string;
  name: string;
  kana?: string;
  searchWord?: string;
};

export type ActionJob = {
  id: string;
  work_date: string;
  title: string;
  detail: string;
  href: string;
  customer_name: string;
  site_name: string;
  requested_model: string;
  operator_name: string;
  operator_code: string;
  supplier_name: string;
  supplier_code: string;
  extraTotal: number;
  locked: boolean;
  suggestedPurchase: number | null;
};

export type AlertTask = {
  id: string;
  name: string;
  kind: string;
  date: string;
  days: number;
  overdue: boolean;
};

export type BillingLine = {
  id: string;
  date: string;
  site: string;
  model: string;
  amount: number | null;
  missing: boolean;
};

export type BillingUnit = {
  jobKey: string;
  label: string;
  code: string;
  confirmed: boolean;
  missingPrice: boolean;
  locked: boolean;
  lines: BillingLine[];
};

export type BillingTask = {
  id: string;
  name: string;
  detail: string;
  href: string;
  left: number;
  code: string;
  close: string;
  periodStart: string;
  units: BillingUnit[];
};

export type TodayTasks = {
  today: string;
  unassigned: ActionJob[];
  unsent: ActionJob[];
  unpriced: ActionJob[];
  purchaseMissing: ActionJob[];
  alerts: AlertTask[];
  billing: BillingTask[];
  operators: NameOption[];
  suppliers: NameOption[];
  notes: string[];
};

type Customer = {
  code: string;
  name: string;
  closing_day: unknown;
  kana: string;
  searchWord: string;
  partner_type: string;
};

type ExtraLine = { amount?: number | null; quantity?: number | null; unit_price?: number | null };

function text(value: unknown) {
  return String(value ?? '').trim();
}

function asAmount(value: unknown): number | null {
  if (value == null || value === '') return null;
  const amount = typeof value === 'number' ? value : Number(String(value).trim().replace(/,/g, ''));
  return Number.isFinite(amount) ? amount : null;
}

function jobHref(job: TaskJob, tab: 'sales' | 'hire') {
  return `/?job=${encodeURIComponent(job.id)}&date=${job.work_date}&tab=${tab}&back=${encodeURIComponent('/today')}`;
}

function jobTitle(job: TaskJob) {
  return job.site_name || job.customer_name || '現場未入力';
}

function jobDetail(job: TaskJob, extra = '') {
  const parts = [job.work_date.slice(5).replace('-', '/'), job.customer_name || '得意先未入力', job.requested_model || '機種未入力'];
  if (extra) parts.push(extra);
  return parts.join('　');
}

function isUnassigned(job: TaskJob) {
  return !job.is_cancelled && !job.operator_name && !job.supplier_name;
}

async function loadPages<T>(load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) return { rows, error: error.message };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) return { rows, error: '' };
  }
}

async function loadDispatchRange(companyId: string, start: string, end: string) {
  const columns =
    'id, work_date, customer_code, customer_name, site_name, client_job_code, requested_model, shift_type, operator_name, operator_code, supplier_name, supplier_code, unit_price, total_sales_amount, purchase_amount, request_sent, is_cancelled, is_day_off';
  const fallback =
    'id, work_date, customer_code, customer_name, site_name, client_job_code, requested_model, shift_type, operator_name, supplier_name, unit_price, total_sales_amount, is_cancelled, is_day_off';

  const run = (fields: string) =>
    loadPages<Record<string, unknown>>(async (from, to) => {
      const { data, error } = await supabase
        .from('dispatches')
        .select(fields)
        .eq('company_id', companyId)
        .gte('work_date', start)
        .lte('work_date', end)
        .order('work_date', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to);
      return { data: (data ?? null) as Record<string, unknown>[] | null, error };
    });

  let fields = columns;
  let loaded = await run(fields);
  const notes: string[] = [];
  if (loaded.error && /purchase_amount/i.test(loaded.error)) {
    fields = fields.replace(', purchase_amount', '');
    notes.push('仕入金額の列がまだないため、仕入金額未入力は出せません。');
    loaded = await run(fields);
  }
  if (loaded.error && /request_sent/i.test(loaded.error)) {
    fields = fields.replace(', request_sent', '');
    notes.push('送付の列がまだないため、未送付は出せません。');
    loaded = await run(fields);
  }
  if (loaded.error && /client_job_code/i.test(loaded.error)) {
    fields = fields.replace(', client_job_code', '');
    loaded = await run(fields);
  }
  if (loaded.error) {
    loaded = await run(fallback);
    if (!loaded.error) notes.push('一部の列が読めなかったため、仕入金額と未送付は出せないことがあります。');
  }
  if (loaded.error) return { jobs: [] as TaskJob[], notes, error: loaded.error, hasPurchase: false, hasSent: false };

  const jobs = loaded.rows.map((row) => ({
    id: String(row.id),
    work_date: String(row.work_date || '').slice(0, 10),
    customer_code: text(row.customer_code),
    customer_name: text(row.customer_name),
    site_name: text(row.site_name),
    client_job_code: text(row.client_job_code),
    requested_model: text(row.requested_model),
    shift_type: text(row.shift_type),
    operator_name: text(row.operator_name),
    operator_code: text(row.operator_code),
    supplier_name: text(row.supplier_name),
    supplier_code: text(row.supplier_code),
    unit_price: asAmount(row.unit_price),
    total_sales_amount: asAmount(row.total_sales_amount),
    purchase_amount: asAmount(row.purchase_amount),
    request_sent: row.request_sent === true,
    is_cancelled: row.is_cancelled === true,
    is_day_off: row.is_day_off === true,
  }));
  return {
    jobs,
    notes,
    error: '',
    hasPurchase: fields.includes('purchase_amount'),
    hasSent: fields.includes('request_sent'),
  };
}

async function loadExtras(ids: string[]) {
  const map = new Map<string, ExtraLine[]>();
  for (let index = 0; index < ids.length; index += 100) {
    const slice = ids.slice(index, index + 100);
    const { data, error } = await supabase
      .from('dispatch_extras')
      .select('dispatch_id, amount, quantity, unit_price')
      .in('dispatch_id', slice);
    if (error) return { map, error: error.message };
    for (const line of data ?? []) {
      const id = String(line.dispatch_id);
      const list = map.get(id) ?? [];
      list.push(line);
      map.set(id, list);
    }
  }
  return { map, error: '' };
}

function daysUntil(iso: string, today: string) {
  const target = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = today.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!target || !base) return null;
  const targetUtc = Date.UTC(Number(target[1]), Number(target[2]) - 1, Number(target[3]));
  const baseUtc = Date.UTC(Number(base[1]), Number(base[2]) - 1, Number(base[3]));
  return Math.round((targetUtc - baseUtc) / 86400000);
}

async function loadAlerts(companyId: string, today: string) {
  const notes: string[] = [];
  const rows: AlertTask[] = [];
  const [vehicles, products] = await Promise.all([
    supabase
      .from('vehicle_inspections')
      .select('id, product_name, inspection_expiry, crane_inspection_expiry, compulsory_insurance_expiry, voluntary_insurance_expiry')
      .eq('company_id', companyId),
    supabase
      .from('products')
      .select('id, name, is_scrapped, inspection_expiry, crane_inspection_expiry, lower_inspection_expiry, upper_inspection_expiry')
      .eq('company_id', companyId),
  ]);
  if (vehicles.error) {
    if (vehicles.error.message.includes('permission denied') || vehicles.error.code === '42501') {
      notes.push('車検日確認マスタを読む権限がないため、保険期限は期限アラート画面で確認してください。');
    } else {
      notes.push(vehicles.error.message);
    }
  }
  if (products.error) notes.push(products.error.message);

  const push = (id: string, name: string, kind: string, raw: unknown) => {
    if (!raw) return;
    const date = String(raw).slice(0, 10);
    const days = daysUntil(date, today);
    if (days == null || days > ALERT_SOON_DAYS) return;
    rows.push({ id, name, kind, date, days, overdue: days < 0 });
  };

  if (!vehicles.error) {
    for (const vehicle of (vehicles.data ?? []) as Record<string, string | null>[]) {
      const name = vehicle.product_name || '名称未設定';
      push(`v-${vehicle.id}-inspection`, name, '車検満了日', vehicle.inspection_expiry);
      push(`v-${vehicle.id}-crane`, name, 'クレーン検査満了日', vehicle.crane_inspection_expiry);
      push(`v-${vehicle.id}-jibaiseki`, name, '自賠責保険有効期限', vehicle.compulsory_insurance_expiry);
      push(`v-${vehicle.id}-nini`, name, '任意保険有効期限', vehicle.voluntary_insurance_expiry);
    }
  }
  for (const product of (products.data ?? []) as Record<string, string | boolean | null>[]) {
    if (product.is_scrapped === true) continue;
    const name = String(product.name || '名称未設定');
    push(`p-${product.id}-inspection`, name, '車検満了日', product.inspection_expiry);
    push(`p-${product.id}-crane`, name, 'クレーン検査満了日', product.crane_inspection_expiry);
    push(`p-${product.id}-lower`, name, '下車検満了日', product.lower_inspection_expiry);
    push(`p-${product.id}-upper`, name, '上車検満了日', product.upper_inspection_expiry);
  }
  rows.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name, 'ja'));
  return { rows, notes };
}

function customerOf(customers: Customer[], code: string, name: string) {
  return customers.find((customer) => (code && sameCode(customer.code, code)) || (!code && customer.name === name));
}

function siteKey(job: TaskJob, byJobCode: boolean) {
  if (byJobCode) return job.client_job_code || `未入力:${job.site_name || '現場未入力'}`;
  return job.site_name || '現場未入力';
}

function confirmJobKey(job: TaskJob, byJobCode: boolean, perSite: boolean) {
  if (byJobCode) return job.client_job_code || `name:${job.site_name || '現場未入力'}`;
  if (perSite) return `name:${job.site_name || '現場未入力'}`;
  return '';
}

function hasStamp(stamps: Set<string>, close: string, code: string, jobKey: string) {
  for (const stamp of stamps) {
    const parts = stamp.split('|');
    if (parts[0] !== close) continue;
    if (parts.slice(2).join('|') !== jobKey) continue;
    if (sameCode(parts[1] || '', code) || parts[1] === code) return true;
  }
  return false;
}

function toActionJob(
  job: TaskJob,
  tab: 'sales' | 'hire',
  extra: string,
  locked: Set<string>,
  extraTotal = 0,
  suggestedPurchase: number | null = null
): ActionJob {
  return {
    id: job.id,
    work_date: job.work_date,
    title: jobTitle(job),
    detail: jobDetail(job, extra),
    href: jobHref(job, tab),
    customer_name: job.customer_name,
    site_name: job.site_name,
    requested_model: job.requested_model,
    operator_name: job.operator_name,
    operator_code: job.operator_code,
    supplier_name: job.supplier_name,
    supplier_code: job.supplier_code,
    extraTotal,
    locked: locked.has(job.id),
    suggestedPurchase,
  };
}

function jobMoney(job: TaskJob, extras: Map<string, ExtraLine[]>, models: ModelPrice[], remembered: Map<string, number>) {
  const extraTotal = sumExtraAmounts(extras.get(job.id) ?? []);
  const base = resolveBasePrice(job, extraTotal, models, remembered);
  const missing = base == null && !extraTotal;
  return { extraTotal, base, missing, amount: missing ? null : (base ?? 0) + extraTotal };
}

async function loadLocks(companyId: string, ids: string[]) {
  const locked = new Set<string>();
  const unique = [...new Set(ids.filter(Boolean))];
  for (let index = 0; index < unique.length; index += 100) {
    const slice = unique.slice(index, index + 100);
    const { data, error } = await supabase
      .from('dispatch_invoice_locks')
      .select('dispatch_id')
      .eq('company_id', companyId)
      .in('dispatch_id', slice);
    if (error) return locked;
    for (const row of data ?? []) locked.add(String(row.dispatch_id));
  }
  return locked;
}

async function loadCustomers(companyId: string) {
  const full = await supabase
    .from('customers')
    .select('code, name, closing_day, kana, search_word, partner_type')
    .eq('company_id', companyId);
  if (!full.error) return { rows: (full.data ?? []) as Record<string, unknown>[], error: '' };
  const basic = await supabase.from('customers').select('code, name, closing_day').eq('company_id', companyId);
  return {
    rows: (basic.data ?? []) as Record<string, unknown>[],
    error: basic.error?.message || full.error.message,
  };
}

async function loadOperators(companyId: string) {
  const full = await supabase.from('operators').select('code, name, kana').eq('company_id', companyId);
  if (!full.error) {
    return {
      rows: ((full.data ?? []) as Record<string, unknown>[])
        .filter((row) => text(row.name))
        .map((row) => ({
          id: text(row.code) || text(row.name),
          name: text(row.name),
          kana: text(row.kana),
        })),
      error: '',
    };
  }
  const basic = await supabase.from('operators').select('code, name').eq('company_id', companyId);
  return {
    rows: ((basic.data ?? []) as Record<string, unknown>[])
      .filter((row) => text(row.name))
      .map((row) => ({
        id: text(row.code) || text(row.name),
        name: text(row.name),
      })),
    error: basic.error?.message || '',
  };
}

function billingLines(
  jobs: TaskJob[],
  extras: Map<string, ExtraLine[]>,
  models: ModelPrice[],
  remembered: Map<string, number>
): BillingLine[] {
  return jobs
    .slice()
    .sort((a, b) => a.work_date.localeCompare(b.work_date) || a.id.localeCompare(b.id))
    .map((job) => {
      const money = jobMoney(job, extras, models, remembered);
      return {
        id: job.id,
        date: job.work_date.slice(5).replace('-', '/'),
        site: job.site_name || '現場未入力',
        model: job.requested_model || '機種未入力',
        amount: money.amount,
        missing: money.missing,
      };
    });
}

async function loadSumitomoJobs(companyId: string) {
  const codes = [...new Set(SUMITOMO_CUSTOMER_CODES.flatMap((code) => [code, String(Number(code)), String(Number(code)).padStart(4, '0')]))];
  const columns =
    'id, work_date, customer_code, customer_name, site_name, client_job_code, requested_model, shift_type, operator_name, supplier_name, unit_price, total_sales_amount, is_cancelled, is_day_off';
  const loaded = await loadPages<Record<string, unknown>>(async (from, to) => {
    const { data, error } = await supabase
      .from('dispatches')
      .select(columns)
      .eq('company_id', companyId)
      .in('customer_code', codes)
      .order('work_date', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to);
    return { data: (data ?? null) as Record<string, unknown>[] | null, error };
  });
  if (loaded.error) return { jobs: [] as TaskJob[], error: loaded.error };
  return {
    error: '',
    jobs: loaded.rows.map((row) => ({
      id: String(row.id),
      work_date: String(row.work_date || '').slice(0, 10),
      customer_code: text(row.customer_code),
      customer_name: text(row.customer_name),
      site_name: text(row.site_name),
      client_job_code: text(row.client_job_code),
      requested_model: text(row.requested_model),
      shift_type: text(row.shift_type),
      operator_name: text(row.operator_name),
      operator_code: text(row.operator_code),
      supplier_name: text(row.supplier_name),
      supplier_code: text(row.supplier_code),
      unit_price: asAmount(row.unit_price),
      total_sales_amount: asAmount(row.total_sales_amount),
      purchase_amount: null,
      request_sent: false,
      is_cancelled: row.is_cancelled === true,
      is_day_off: row.is_day_off === true,
    })),
  };
}

async function loadBilling(
  companyId: string,
  today: string,
  customers: Customer[],
  jobs: TaskJob[],
  extras: Map<string, ExtraLine[]>,
  models: ModelPrice[],
  remembered: Map<string, number>,
  locked: Set<string>
) {
  const notes: string[] = [];
  const tasks: BillingTask[] = [];
  const closes = [...new Set(customers.map((customer) => billingCloseKey(customer)).filter(Boolean))];

  const confirmed = new Set<string>();
  const issued = new Set<string>();
  let confirmReady = true;

  for (const close of closes) {
    if (close === '00') continue;
    const period = billingPeriod(close, today);
    if (!period) continue;
    const [confirmRes, issueRes] = await Promise.all([
      supabase
        .from('invoice_confirmations')
        .select('customer_code, job_key')
        .eq('company_id', companyId)
        .eq('period_start', period.start)
        .eq('close_key', close),
      supabase
        .from('invoice_issues')
        .select('customer_code, job_key, kind')
        .eq('company_id', companyId)
        .eq('period_start', period.start)
        .eq('close_key', close),
    ]);
    if (confirmRes.error) {
      confirmReady = false;
      if (/invoice_confirmations|schema cache|does not exist/i.test(confirmRes.error.message)) {
        notes.push('確認OKの記録がまだないため、請求は未出力の得意先を出します。');
      } else {
        notes.push(confirmRes.error.message);
      }
    } else {
      for (const row of confirmRes.data ?? []) {
        confirmed.add(`${close}|${text(row.customer_code)}|${text(row.job_key)}`);
      }
    }
    if (!issueRes.error) {
      for (const row of issueRes.data ?? []) {
        if (row.kind === 'print' || row.kind === 'mail') {
          issued.add(`${close}|${text(row.customer_code)}|${text(row.job_key)}`);
        }
      }
    }
  }

  const sumitomoConfirm = await supabase
    .from('invoice_confirmations')
    .select('customer_code, job_key')
    .eq('company_id', companyId)
    .eq('period_start', SUMITOMO_PERIOD)
    .eq('close_key', SUMITOMO_CLOSE);
  if (!sumitomoConfirm.error) {
    for (const row of sumitomoConfirm.data ?? []) {
      confirmed.add(`00|${text(row.customer_code)}|${text(row.job_key)}`);
    }
  }

  const sumitomoLoad = await loadSumitomoJobs(companyId);
  if (sumitomoLoad.error) notes.push(sumitomoLoad.error);
  const sumitomoJobs = sumitomoLoad.jobs.filter(
    (job) => !job.is_cancelled && !job.is_day_off && isSumitomoCustomer(job.customer_code, job.customer_name)
  );
  const sumitomoLocks = await loadLocks(
    companyId,
    sumitomoJobs.map((job) => job.id)
  );
  for (const id of sumitomoLocks) locked.add(id);
  const sumitomoExtras = await loadExtras(sumitomoJobs.map((job) => job.id));
  if (sumitomoExtras.error) notes.push(sumitomoExtras.error);
  for (const [id, lines] of sumitomoExtras.map) extras.set(id, lines);
  const sumitomoRemembered = await rememberedUnitPrices(
    companyId,
    sumitomoJobs
      .filter((job) => finitePrice(job.unit_price) == null)
      .map((job) => ({
        customerCode: job.customer_code,
        customerName: job.customer_name,
        model: job.requested_model,
        shift: job.shift_type,
      }))
  );
  for (const [key, amount] of sumitomoRemembered) {
    if (!remembered.has(key)) remembered.set(key, amount);
  }

  for (const close of closes) {
    if (close === '00') continue;
    const period = billingPeriod(close, today);
    if (!period) continue;
    const groups = new Map<string, { code: string; name: string; jobs: TaskJob[] }>();
    for (const job of jobs) {
      if (job.is_cancelled || job.is_day_off) continue;
      if (job.work_date < period.start || job.work_date > period.end) continue;
      if (isSumitomoCustomer(job.customer_code, job.customer_name)) continue;
      const customer = customerOf(customers, job.customer_code, job.customer_name);
      const key = customer ? billingCloseKey(customer) : '';
      if (key !== close) continue;
      const code = customer?.code || job.customer_code;
      const group = groups.get(code) ?? { code, name: customer?.name || job.customer_name || code, jobs: [] };
      group.jobs.push(job);
      groups.set(code, group);
    }

    for (const group of groups.values()) {
      const perSite = isPerSiteTemplate(group.name, group.code);
      const units = new Map<string, string>();
      if (perSite) {
        for (const job of group.jobs) units.set(confirmJobKey(job, false, true), job.site_name || '現場未入力');
      } else {
        units.set('', group.name);
      }
      const unitRows: BillingUnit[] = [];
      let left = 0;
      for (const [jobKey, label] of units) {
        const done = hasStamp(issued, close, group.code, jobKey);
        const ok = hasStamp(confirmed, close, group.code, jobKey);
        if (done || (confirmReady && ok)) continue;
        left += 1;
        const unitJobs = perSite ? group.jobs.filter((job) => confirmJobKey(job, false, true) === jobKey) : group.jobs;
        const lines = billingLines(unitJobs, extras, models, remembered);
        unitRows.push({
          jobKey,
          label,
          code: group.code,
          confirmed: ok,
          missingPrice: lines.some((line) => line.missing),
          locked: unitJobs.some((job) => locked.has(job.id)),
          lines,
        });
      }
      if (left === 0) continue;
      const href = `/billing?anchor=${today}&close=${encodeURIComponent(close)}&code=${encodeURIComponent(group.code)}&mode=${perSite ? 'site' : 'flat'}`;
      tasks.push({
        id: `${close}-${group.code}`,
        name: group.name,
        detail: `${closeLabel(close)}　${period.start.slice(5).replace('-', '/')}〜${period.end.slice(5).replace('-', '/')}　確認OKがあと${left}${perSite ? '現場' : '件'}`,
        href,
        left,
        code: group.code,
        close,
        periodStart: period.start,
        units: unitRows,
      });
    }
  }

  const openSumitomo = sumitomoJobs.filter((job) => !locked.has(job.id));
  if (openSumitomo.length > 0) {
    const sites = new Map<string, { code: string; name: string; label: string; jobKey: string; jobs: TaskJob[]; confirmed: boolean }>();
    for (const job of openSumitomo) {
      const code = job.customer_code || SUMITOMO_CUSTOMER_CODES[0] || '';
      const key = `${code}|${siteKey(job, true)}`;
      const jobKey = confirmJobKey(job, true, true);
      const current = sites.get(key) ?? {
        code,
        name: job.customer_name || '住友林業ホームエンジニアリング',
        label: job.client_job_code ? `${job.client_job_code}　${job.site_name || '現場未入力'}` : job.site_name || '現場未入力',
        jobKey,
        jobs: [],
        confirmed: hasStamp(confirmed, '00', code, jobKey),
      };
      current.jobs.push(job);
      sites.set(key, current);
    }
    const pending = [...sites.values()].filter((site) => !site.confirmed);
    const target = pending.length > 0 ? pending : [...sites.values()];
    if (target.length > 0) {
      const units = target.map((site) => {
        const lines = billingLines(site.jobs, extras, models, remembered);
        return {
          jobKey: site.jobKey,
          label: site.label,
          code: site.code,
          confirmed: site.confirmed,
          missingPrice: lines.some((line) => line.missing),
          locked: site.jobs.some((job) => locked.has(job.id)),
          lines,
        };
      });
      tasks.push({
        id: 'sumitomo-open',
        name: '住友林業ホームエンジニアリング',
        detail:
          pending.length > 0
            ? `未印刷 ${sites.size}工事　確認OKがあと${pending.length}工事`
            : `確認OK済み　未印刷 ${sites.size}工事`,
        href: `/billing?anchor=${today}&close=00`,
        left: pending.length || sites.size,
        code: target[0]?.code || SUMITOMO_CUSTOMER_CODES[0] || '',
        close: SUMITOMO_CLOSE,
        periodStart: SUMITOMO_PERIOD,
        units,
      });
    }
  }

  tasks.sort((a, b) => b.left - a.left || a.name.localeCompare(b.name, 'ja'));
  return { tasks, notes };
}

export async function loadTodayTasks(companyId: string, today: string): Promise<{ tasks: TodayTasks; error: string }> {
  const dispatchStart = shiftIsoDate(today, -DISPATCH_LOOKBACK_DAYS);
  const dispatchEnd = shiftIsoDate(today, DISPATCH_LOOKAHEAD_DAYS);
  const moneyStart = shiftIsoDate(today, -MONEY_LOOKBACK_DAYS);
  const rangeStart = moneyStart < dispatchStart ? moneyStart : dispatchStart;

  const [dispatchLoad, customerLoad, modelRes, alerts, operatorLoad, history] = await Promise.all([
    loadDispatchRange(companyId, rangeStart, dispatchEnd),
    loadCustomers(companyId),
    supabase.from('machine_models').select('name, standard_price_a, night_standard_price').eq('company_id', companyId),
    loadAlerts(companyId, today),
    loadOperators(companyId),
    purchaseHistory(companyId),
  ]);

  const notes = [...dispatchLoad.notes, ...alerts.notes];
  if (dispatchLoad.error) {
    return {
      error: dispatchLoad.error,
      tasks: emptyTasks(today, notes),
    };
  }
  if (customerLoad.error) notes.push(customerLoad.error);
  if (operatorLoad.error) notes.push(operatorLoad.error);

  const customers = customerLoad.rows.map((row) => ({
    code: text(row.code),
    name: text(row.name),
    closing_day: row.closing_day,
    kana: text(row.kana),
    searchWord: text(row.search_word),
    partner_type: text(row.partner_type),
  }));
  const models = (modelRes.error ? [] : (modelRes.data ?? [])) as ModelPrice[];
  const jobs = dispatchLoad.jobs;
  const operators = operatorLoad.rows;
  const suppliers = customers
    .filter((customer) => customer.name && customer.partner_type.includes('仕入'))
    .map((customer) => ({
      id: customer.code || customer.name,
      name: customer.name,
      kana: customer.kana,
      searchWord: customer.searchWord,
    }));

  const boardJobs = jobs.filter((job) => job.work_date >= dispatchStart && job.work_date <= dispatchEnd);
  const moneyJobs = jobs.filter((job) => !job.is_cancelled && !job.is_day_off && job.work_date >= moneyStart && job.work_date <= today);

  const closes = [...new Set(customers.map((customer) => billingCloseKey(customer)).filter((key) => key && key !== '00'))];
  const periods = closes.map((close) => billingPeriod(close, today)).filter((period): period is { start: string; end: string } => Boolean(period));
  const billStart = periods.reduce((min, period) => (period.start < min ? period.start : min), today);
  const billEnd = periods.reduce((max, period) => (period.end > max ? period.end : max), today);
  let billingJobs = jobs;
  if (billStart !== rangeStart || billEnd !== dispatchEnd) {
    const billingLoad = await loadDispatchRange(companyId, billStart, billEnd);
    if (billingLoad.error) notes.push(billingLoad.error);
    else billingJobs = billingLoad.jobs;
  }

  const extraIds = [...new Set([...moneyJobs, ...billingJobs].map((job) => job.id))];
  const extras = await loadExtras(extraIds);
  if (extras.error) notes.push(extras.error);

  const remembered = await rememberedUnitPrices(
    companyId,
    [...moneyJobs, ...billingJobs]
      .filter((job) => finitePrice(job.unit_price) == null)
      .map((job) => ({
        customerCode: job.customer_code,
        customerName: job.customer_name,
        model: job.requested_model,
        shift: job.shift_type,
      }))
  );

  const locked = await loadLocks(
    companyId,
    [...boardJobs, ...moneyJobs, ...billingJobs].map((job) => job.id)
  );

  const unassigned = boardJobs.filter(isUnassigned).map((job) => toActionJob(job, 'hire', '', locked));

  const unsent = dispatchLoad.hasSent
    ? boardJobs
        .filter((job) => !job.is_cancelled && !job.is_day_off && (job.operator_name || job.supplier_name) && !job.request_sent)
        .map((job) => toActionJob(job, 'hire', job.supplier_name ? `庸車 ${job.supplier_name}` : `オペ ${job.operator_name}`, locked))
    : [];

  const unpriced = moneyJobs
    .filter((job) => jobMoney(job, extras.map, models, remembered).missing)
    .map((job) => toActionJob(job, 'sales', '', locked, jobMoney(job, extras.map, models, remembered).extraTotal));

  const purchaseMissing = dispatchLoad.hasPurchase
    ? moneyJobs
        .filter((job) => job.supplier_name && job.purchase_amount == null)
        .map((job) =>
          toActionJob(
            job,
            'hire',
            `庸車 ${job.supplier_name}`,
            locked,
            0,
            findPurchaseAmount(history, job.supplier_code, job.supplier_name, job.requested_model, job.id)
          )
        )
    : [];

  const billing = await loadBilling(companyId, today, customers, billingJobs, extras.map, models, remembered, locked);
  notes.push(...billing.notes);

  return {
    error: '',
    tasks: {
      today,
      unassigned,
      unsent,
      unpriced,
      purchaseMissing,
      alerts: alerts.rows,
      billing: billing.tasks,
      operators,
      suppliers,
      notes: [...new Set(notes.filter(Boolean))],
    },
  };
}

function emptyTasks(today: string, notes: string[]): TodayTasks {
  return {
    today,
    unassigned: [],
    unsent: [],
    unpriced: [],
    purchaseMissing: [],
    alerts: [],
    billing: [],
    operators: [],
    suppliers: [],
    notes,
  };
}
