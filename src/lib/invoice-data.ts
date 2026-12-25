import { getDefaultCompanyId } from '@/lib/supabase';
import { createServerSupabase } from '@/lib/supabase-server';
import type { InvoiceDraft, InvoiceLine, InvoiceTemplate } from '@/lib/invoice-templates';
import { finitePrice, rememberedUnitPrices, resolveBasePrice } from '@/lib/sales-price';

type JobRow = {
  id: string;
  work_date: string;
  customer_code: string | null;
  customer_name: string | null;
  site_name: string | null;
  client_job_code?: string | null;
  contact_name?: string | null;
  requested_model: string | null;
  unit_price: number | null;
  total_sales_amount: number | null;
  notes: string | null;
  invoice_note?: string | null;
  is_cancelled: boolean | null;
  is_day_off?: boolean | null;
  start_time: string | null;
  shift_type?: string | null;
};

type ExtraRow = { name: string; amount: number; quantity: number; unitPrice: number | null };

function sameCode(left: string, right: string) {
  if (left === right) return true;
  return /^\d+$/.test(left) && /^\d+$/.test(right) && Number(left) === Number(right);
}

function mailAddress(value: string) {
  const text = String(value || '').replace(/[\r\n\s]/g, '');
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(text) ? text : '';
}

/** 渡部様・渡部 さま を、担当者マスタの「渡部」と突き合わせる */
function personKey(value: string) {
  return value
    .normalize('NFKC')
    .replace(/[\s　]+/g, '')
    .replace(/(様|さま|サマ)$/u, '');
}

function staffNameOf(jobs: JobRow[], fallback: string) {
  const counts = new Map<string, { n: number; date: string }>();
  for (const job of jobs) {
    const name = personKey(String(job.contact_name || ''));
    if (!name) continue;
    const current = counts.get(name) ?? { n: 0, date: '' };
    current.n += 1;
    if (job.work_date > current.date) current.date = job.work_date;
    counts.set(name, current);
  }
  const picked = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || b[1].date.localeCompare(a[1].date))[0]?.[0];
  return picked || personKey(fallback);
}

function siteLabel(name: string | null | undefined) {
  return String(name || '').trim() || '現場未入力';
}

function siteJobKey(siteName: string) {
  return `name:${siteLabel(siteName)}`;
}

async function savedStaffName(
  db: Awaited<ReturnType<typeof createServerSupabase>>,
  companyId: string,
  code: string,
  start: string,
  close: string,
  siteName: string
) {
  const choiceRes = await db
    .from('invoice_staff_choices')
    .select('customer_code, job_key, staff_name, close_key')
    .eq('company_id', companyId)
    .eq('period_start', start);
  if (choiceRes.error) return '';
  const wantedKey = siteJobKey(siteName);
  const rows = (choiceRes.data ?? []) as {
    customer_code?: string | null;
    job_key?: string | null;
    staff_name?: string | null;
    close_key?: string | null;
  }[];
  const matched = rows.filter(
    (row) => sameCode(String(row.customer_code || ''), code) && String(row.job_key || '') === wantedKey
  );
  const preferred = close ? matched.find((row) => String(row.close_key || '') === close) : undefined;
  return personKey(String((preferred ?? matched[0])?.staff_name || ''));
}

export async function loadInvoiceDraft(
  _template: InvoiceTemplate,
  code: string,
  start: string,
  end: string,
  siteName?: string,
  close?: string
): Promise<InvoiceDraft> {
  const db = await createServerSupabase();
  const companyId = await getDefaultCompanyId(db);
  type CustomerRow = { code?: string | null; name?: string | null; sales_staff_name?: string | null };
  const withStaff = await db.from('customers').select('code, name, sales_staff_name').eq('company_id', companyId);
  let customerRows: CustomerRow[] = [];
  if (withStaff.error && /sales_staff_name/i.test(withStaff.error.message)) {
    const plain = await db.from('customers').select('code, name').eq('company_id', companyId);
    if (plain.error) throw new Error(plain.error.message);
    customerRows = plain.data ?? [];
  } else if (withStaff.error) {
    throw new Error(withStaff.error.message);
  } else {
    customerRows = withStaff.data ?? [];
  }
  const named = customerRows.find((row) => sameCode(String(row.code || ''), code));
  if (!named) throw new Error('得意先が見つかりません');

  let columns =
    'id, work_date, customer_code, customer_name, site_name, client_job_code, contact_name, requested_model, shift_type, unit_price, total_sales_amount, notes, invoice_note, is_cancelled, is_day_off, start_time';
  let jobsRes = await db
    .from('dispatches')
    .select(columns)
    .eq('company_id', companyId)
    .gte('work_date', start)
    .lte('work_date', end);
  if (jobsRes.error && /invoice_note/i.test(jobsRes.error.message)) {
    columns = columns.replace(', invoice_note', '');
    jobsRes = await db
      .from('dispatches')
      .select(columns)
      .eq('company_id', companyId)
      .gte('work_date', start)
      .lte('work_date', end);
  }
  if (jobsRes.error && /is_day_off/i.test(jobsRes.error.message)) {
    columns = columns.replace(', is_day_off', '');
    jobsRes = await db
      .from('dispatches')
      .select(columns)
      .eq('company_id', companyId)
      .gte('work_date', start)
      .lte('work_date', end);
  }
  if (jobsRes.error && /contact_name/i.test(jobsRes.error.message)) {
    columns = columns.replace(', contact_name', '');
    jobsRes = await db
      .from('dispatches')
      .select(columns)
      .eq('company_id', companyId)
      .gte('work_date', start)
      .lte('work_date', end);
  }
  if (jobsRes.error && /client_job_code/i.test(jobsRes.error.message)) {
    columns = columns.replace(', client_job_code', '');
    jobsRes = await db
      .from('dispatches')
      .select(columns)
      .eq('company_id', companyId)
      .gte('work_date', start)
      .lte('work_date', end);
  }
  if (jobsRes.error) throw new Error(jobsRes.error.message);
  const wantedSite = siteName == null ? '' : siteLabel(siteName);
  const jobs = ((jobsRes.data ?? []) as unknown as JobRow[])
    .filter((job) => !job.is_cancelled && !job.is_day_off && sameCode(String(job.customer_code || ''), code))
    .filter((job) => !wantedSite || siteLabel(job.site_name) === wantedSite)
    .sort((a, b) => a.work_date.localeCompare(b.work_date) || String(a.start_time || '').localeCompare(String(b.start_time || '')));

  const modelRes = await db
    .from('machine_models')
    .select('name, standard_price_a, night_standard_price')
    .eq('company_id', companyId);
  const models = modelRes.error
    ? []
    : ((modelRes.data ?? []) as { name: string; standard_price_a: number | null; night_standard_price: number | null }[]);

  const extras = new Map<string, ExtraRow[]>();
  const ids = jobs.map((job) => job.id);
  for (let index = 0; index < ids.length; index += 100) {
    const slice = ids.slice(index, index + 100);
    if (slice.length === 0) continue;
    const extraRes = await db
      .from('dispatch_extras')
      .select('dispatch_id, item_name, quantity, unit_price, amount, sort_order')
      .in('dispatch_id', slice)
      .order('sort_order', { ascending: true });
    if (extraRes.error) break;
    for (const line of extraRes.data ?? []) {
      const quantity = Number(line.quantity ?? 1);
      const unitPrice = line.unit_price == null || line.unit_price === '' ? null : Number(line.unit_price);
      const amount = line.amount != null ? Number(line.amount) : (unitPrice ?? 0) * (Number.isFinite(quantity) ? quantity : 0);
      if (!amount && !line.item_name) continue;
      const id = String(line.dispatch_id);
      const list = extras.get(id) ?? [];
      list.push({
        name: String(line.item_name || '付帯'),
        amount,
        quantity: Number.isFinite(quantity) ? quantity : 1,
        unitPrice: unitPrice != null && Number.isFinite(unitPrice) ? unitPrice : null,
      });
      extras.set(id, list);
    }
  }

  const remembered = await rememberedUnitPrices(
    companyId,
    jobs
      .filter((job) => finitePrice(job.unit_price) == null)
      .map((job) => ({
        customerCode: String(job.customer_code || ''),
        customerName: String(job.customer_name || ''),
        model: String(job.requested_model || ''),
        shift: String(job.shift_type || ''),
      })),
    db
  );

  const lines: InvoiceLine[] = [];
  const toei = _template.id === 'toei';
  for (const job of jobs) {
    const extraLines = extras.get(job.id) ?? [];
    const extraTotal = extraLines.reduce((sum, line) => sum + line.amount, 0);
    const base = resolveBasePrice(job, extraTotal, models, remembered);
    const jobCode = String(job.client_job_code || '').trim();
    if (toei) {
      const price = base == null ? null : Math.round(base);
      lines.push({
        date: job.work_date,
        site: String(job.site_name || ''),
        machine: String(job.requested_model || ''),
        qty: price == null ? null : 1,
        price,
        amount: price ?? 0,
        note: '',
        jobCode,
        showSite: true,
      });
      for (const extra of extraLines) {
        const named = extra.name.trim();
        const priced = extra.unitPrice != null && extra.unitPrice !== 0;
        const qty = priced ? (extra.quantity > 0 ? extra.quantity : 1) : extra.amount ? 1 : null;
        const price = priced ? Math.round(extra.unitPrice as number) : extra.amount ? Math.round(extra.amount) : null;
        if (!named && price == null) continue;
        lines.push({
          date: job.work_date,
          site: String(job.site_name || ''),
          machine: named || '付帯',
          qty,
          price,
          amount: Math.round((qty ?? 0) * (price ?? 0)),
          note: '',
          jobCode,
          showSite: false,
        });
      }
      continue;
    }
    lines.push({
      date: job.work_date,
      site: String(job.site_name || ''),
      machine: String(job.requested_model || ''),
      qty: null,
      price: null,
      amount: Math.round(base ?? 0),
      note: String(job.invoice_note || ''),
    });
    for (const extra of extraLines) {
      lines.push({
        date: job.work_date,
        site: String(job.site_name || ''),
        machine: extra.name,
        qty: null,
        price: null,
        amount: Math.round(extra.amount),
        note: '',
      });
    }
  }

  const sites = [...new Set(jobs.map((job) => siteLabel(job.site_name)))];
  const savedStaff =
    _template.id === 'satsuma' && wantedSite
      ? await savedStaffName(db, companyId, code, start, String(close || ''), wantedSite)
      : '';
  const staffName = savedStaff || staffNameOf(jobs, String(named.sales_staff_name || ''));
  let staffEmail = '';
  const contactRes = await db
    .from('customer_contacts')
    .select('name, email, customer_code')
    .eq('company_id', companyId);
  if (!contactRes.error) {
    const wanted = personKey(staffName);
    const people = (contactRes.data ?? []) as { name?: string | null; email?: string | null; customer_code?: string | null }[];
    const namedPeople = people.filter((person) => personKey(String(person.name || '')) === wanted);
    const forCustomer = namedPeople.filter((person) => sameCode(String(person.customer_code || ''), code));
    const picked = [...forCustomer, ...namedPeople].map((person) => mailAddress(String(person.email || ''))).find(Boolean);
    staffEmail = picked || '';
  }
  return {
    customerName: String(named.name || ''),
    issueDate: end,
    periodLabel: `${start}〜${end}`,
    projectName: wantedSite || (sites.length === 1 ? sites[0] : sites.length > 1 ? '明細記載のとおり' : ''),
    staffName,
    staffEmail,
    lines,
  };
}
