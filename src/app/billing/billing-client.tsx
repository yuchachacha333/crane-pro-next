'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pencil } from 'lucide-react';
import AppSidebar from '@/components/app-sidebar';
import InvoicePreview from '@/components/invoice-preview';
import TemplateInvoice from '@/components/template-invoice';
import { SUMITOMO_CLOSE, SUMITOMO_PERIOD, billingCloseKey, billingPeriod, closeLabel } from '@/lib/billing';
import { formatJapaneseMonthDay, getTodayIso } from '@/lib/crane-utils';
import { gmailComposeUrl } from '@/lib/gmail-compose';
import { finitePrice, rememberedUnitPrices, resolveBasePrice, type ModelPrice } from '@/lib/sales-price';
import { isSumitomoCustomer, type InvoiceLine, type SumitomoLine } from '@/lib/invoice-sheet';
import { invoiceConfirmLabel, invoiceLockMessage, invoiceOutputLabel, invoiceReady, type InvoiceOutputCounts } from '@/lib/invoice-lock';
import { invoiceTemplateFor, isPerSiteTemplate, isSatsumaCustomer } from '@/lib/invoice-templates';
import { zipStored } from '@/lib/zip-files';
import type { SheetLayout } from '@/lib/sheet-layout';
import { getDefaultCompanyId, supabase } from '@/lib/supabase';

type Customer = {
  code: string;
  name: string;
  closing_day: number | string | null;
  postal_code: string | null;
  address1: string | null;
  address2: string | null;
};
type Job = {
  id: string;
  work_date: string;
  customer_code: string | null;
  customer_name: string | null;
  site_name: string | null;
  client_job_code?: string | null;
  contact_name?: string | null;
  requested_model: string | null;
  operator_name: string | null;
  supplier_name: string | null;
  unit_price: number | null;
  total_sales_amount: number | null;
  notes: string | null;
  invoice_note?: string | null;
  is_cancelled: boolean | null;
  is_day_off?: boolean | null;
  start_time: string | null;
  end_time: string | null;
  work_hours: number | null;
  shift_type?: string | null;
};

type ExtraRow = { id?: string; name: string; quantity: number; unit: string; unit_price: number; amount: number };
type BillJob = Job & { amount: number; missing: boolean; base: number | null; extraLines: ExtraRow[]; extraTotal: number };
type SiteGroup = { name: string; jobCode: string; amount: number; jobs: BillJob[] };
type BundleStep = { group: Group; unitIndex: number; n: number; total: number };
type Group = {
  code: string;
  name: string;
  address: string;
  jobs: BillJob[];
  sites: SiteGroup[];
  amount: number;
  missing: number;
};

function money(value: number): string {
  return `¥${Math.round(value).toLocaleString('ja-JP')}`;
}

function sameCode(left: string, right: string) {
  const a = left.trim();
  const b = right.trim();
  if (a === b) return true;
  return /^\d+$/.test(a) && /^\d+$/.test(b) && Number(a) === Number(b);
}

function codeVariants(code: string) {
  const text = code.trim();
  const variants = new Set<string>([text]);
  if (/^\d+$/.test(text)) {
    variants.add(String(Number(text)));
    variants.add(String(Number(text)).padStart(4, '0'));
  }
  return [...variants];
}

function workSpan(jobs: { work_date: string }[]) {
  const dates = jobs.map((job) => job.work_date).filter(Boolean).sort();
  if (!dates.length) return '';
  const first = formatJapaneseMonthDay(dates[0]);
  const last = formatJapaneseMonthDay(dates[dates.length - 1]);
  return first === last ? first : `${first}〜${last}`;
}

const DISPATCH_COLUMNS =
  'id, work_date, customer_code, customer_name, site_name, client_job_code, contact_name, requested_model, shift_type, operator_name, supplier_name, unit_price, total_sales_amount, notes, invoice_note, is_cancelled, is_day_off, start_time, end_time, work_hours';

function packByJobCode(rows: BillJob[], labelOf: (code: string) => { name: string; address: string } | undefined): Group[] {
  const bucket = new Map<string, Group>();
  for (const job of rows) {
    const code = (job.customer_code || '').trim();
    const party = labelOf(code);
    const current = bucket.get(code) ?? {
      code,
      name: party?.name || job.customer_name || code,
      address: party?.address || '',
      jobs: [],
      sites: [],
      amount: 0,
      missing: 0,
    };
    current.jobs.push(job);
    current.amount += job.amount;
    if (job.missing) current.missing += 1;
    bucket.set(code, current);
  }
  const list = [...bucket.values()];
  for (const group of list) {
    const sites = new Map<string, SiteGroup>();
    group.jobs.sort((a, b) => a.work_date.localeCompare(b.work_date) || (a.start_time || '').localeCompare(b.start_time || ''));
    for (const job of group.jobs) {
      const jobCode = String(job.client_job_code || '').trim();
      const name = String(job.site_name || '').trim() || '現場未入力';
      const key = jobCode || `未入力:${name}`;
      const site = sites.get(key) ?? { name, jobCode, amount: 0, jobs: [] };
      if (name && !site.name.split('、').includes(name)) {
        site.name = site.jobs.length ? `${site.name}、${name}` : name;
      }
      site.jobs.push(job);
      site.amount += job.amount;
      sites.set(key, site);
    }
    group.sites = [...sites.values()].sort((a, b) => (a.jobCode || a.name).localeCompare(b.jobCode || b.name, 'ja'));
  }
  list.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  return list;
}

const CONFIRM_HINT = '確認OKを保存するには、Supabaseで supabase/invoice_confirmations.sql を実行してください';
const STAFF_HINT = '担当者の選択を残すには、Supabaseで supabase/invoice_staff_choices.sql を実行してください';

function excelFail(text: string) {
  if (/応答しない|準備が遅れ/.test(text)) {
    return `${text} 続く場合は、画面の「Excel受付を入れる」を押して入れ直してください。`;
  }
  return text;
}

const MAIL_RULE = '▲'.repeat(23);

function siteLabelOf(group: Group) {
  const names = [...new Set(group.sites.map((site) => site.name.trim()).filter((name) => name && name !== '現場未入力'))];
  return names.length ? names.join('、') : '現場';
}

function invoicePdfName(site: string, month: number) {
  const safe = site.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || '現場';
  return `${safe} ${month}月分請求書.pdf`;
}

function companyMail(lines: string[], site: string, month: number) {
  return {
    subject: `${month}月分請求書　山科重機工業`,
    body: [
      ...lines,
      '',
      'いつも大変お世話になっております。',
      `${site}の${month}月分請求書を添付させていただきます。`,
      'ご確認の程よろしくお願いいたします。',
      '',
      MAIL_RULE,
      '〒273-0112　千葉県鎌ケ谷市東中沢3-3-73',
      '山科重機工業有限会社',
      'E-mail   yamashina@cr-yjk.jp',
      'TEL 047-446-6549   FAX 047-498-9461',
      MAIL_RULE,
    ].join('\r\n'),
    fileName: invoicePdfName(site, month),
  };
}

function satsumaMail(person: string, site: string, month: number) {
  const name = person.replace(/様$/, '').trim() || 'ご担当者';
  return companyMail(['薩摩建設株式会社', `${name}様`], site, month);
}

function toeiMail(person: string, site: string, month: number, customerName: string) {
  const name = person.replace(/様$/, '').trim() || 'ご担当者';
  const branch = customerName.normalize('NFKC').split('東栄住宅')[1]?.trim() || '';
  return companyMail(['株式会社　東栄住宅', ...(branch ? [branch] : []), `${name}様`], site, month);
}

// 売上合計(total_sales_amount)は「基本＋付帯」で保存されるため、付帯を二重に足さない。
// 基本は売上単価を優先し、無ければ合計から付帯を引いて求める。
function machineUnit(
  models: { name: string; unit_name?: string | null }[],
  modelName: string | null | undefined
) {
  const name = String(modelName || '').trim();
  const model = models.find((item) => String(item.name || '').trim() === name);
  return String(model?.unit_name || '').trim() || '式';
}

function priced(job: Job, extra: number, models: ModelPrice[], remembered: Map<string, number>) {
  const base = resolveBasePrice(job, extra, models, remembered);
  return { base, amount: (base ?? 0) + extra, missing: base == null && !extra };
}

function timeRange(job: Job): string {
  const start = (job.start_time || '').trim();
  const end = (job.end_time || '').trim();
  return start || end ? `${start || '—'}〜${end || '—'}` : '—';
}

export default function BillingClient() {
  const [companyId, setCompanyId] = useState('');
  const [anchor, setAnchor] = useState('');
  const [close, setClose] = useState('');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [contactNames, setContactNames] = useState<Record<string, string[]>>({});
  const [staffChoices, setStaffChoices] = useState<Record<string, string>>({});
  const [models, setModels] = useState<
    { name: string; standard_price_a: number | null; night_standard_price: number | null; unit_name?: string | null }[]
  >([]);
  const [extraUnits, setExtraUnits] = useState<Record<string, string>>({});
  const [jobs, setJobs] = useState<Job[]>([]);
  const [autoPrices, setAutoPrices] = useState<Map<string, number>>(new Map());
  const [extras, setExtras] = useState<Record<string, ExtraRow[]>>({});
  const [detail, setDetail] = useState<{ code: string; mode: 'flat' | 'site' } | null>(null);
  const [invoice, setInvoice] = useState<{
    name: string;
    postal: string;
    address: string;
    closeDate: string;
    lines: InvoiceLine[];
    sumitomo?: { contact: string; quoteNo: string; jobCode: string; lines: SumitomoLine[] };
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [pdfMode, setPdfMode] = useState<'print' | 'mail' | null>(null);
  const [sheet, setSheet] = useState<{ layouts: SheetLayout[]; title: string; excelPdf?: File | null; excelNote?: string; gmail?: { href: string; popup: Window | null; to: string } } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const pdfLock = useRef(false);
  // 請求書を出した記録（印刷・送付）。キーは「得意先コード|工事キー」
  const [issues, setIssues] = useState<Record<string, { print?: string; mail?: string }>>({});
  const [confirmed, setConfirmed] = useState<Record<string, string>>({});
  const [lockedIds, setLockedIds] = useState<Set<string>>(new Set());
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [showPrinted, setShowPrinted] = useState(false);
  const [sumitomoJobs, setSumitomoJobs] = useState<Job[]>([]);
  const [sumitomoExtras, setSumitomoExtras] = useState<Record<string, ExtraRow[]>>({});
  const [sumitomoAuto, setSumitomoAuto] = useState<Map<string, number>>(new Map());
  const [sumitomoLoading, setSumitomoLoading] = useState(false);
  const [bundleLead, setBundleLead] = useState('');
  const [excelHelper, setExcelHelper] = useState<'unknown' | 'missing' | 'stale' | 'ready'>('unknown');
  const issueTarget = useRef<{ code: string; jobKey: string; jobIds: string[] } | null>(null);
  const sumitomoIdRef = useRef<Set<string>>(new Set());
  const bundleRest = useRef<BundleStep[]>([]);
  const [bundleNext, setBundleNext] = useState<(() => void) | null>(null);

  // 訂正処理から戻ってきた時は、同じ基準日・締め・得意先ページを開く
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const a = params.get('anchor') || '';
    setAnchor(/^\d{4}-\d{2}-\d{2}$/.test(a) ? a : getTodayIso());
    const c = params.get('close') || '';
    if (c) setClose(c);
    const code = params.get('code');
    if (code != null && params.has('code')) setDetail({ code, mode: params.get('mode') === 'site' ? 'site' : 'flat' });
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('http://127.0.0.1:3100/ping', { signal: AbortSignal.timeout(1500) })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error('ping'))))
      .then((text) => {
        if (cancelled) return;
        const body = text.trim();
        if (body === 'ok v2') setExcelHelper('ready');
        else if (body === 'ok' || body.startsWith('ok ')) setExcelHelper('stale');
        else setExcelHelper('missing');
      })
      .catch(() => {
        if (!cancelled) setExcelHelper('missing');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getDefaultCompanyId()
      .then(async (id) => {
        if (cancelled) return;
        setCompanyId(id);
        const { data, error: queryError } = await supabase
          .from('customers')
          .select('code, name, closing_day, postal_code, address1, address2')
          .eq('company_id', id);
        if (cancelled) return;
        if (queryError) setError(queryError.message);
        else setCustomers((data ?? []) as Customer[]);
        const contactRes = await supabase
          .from('customer_contacts')
          .select('customer_code, name')
          .eq('company_id', id);
        if (!cancelled && !contactRes.error) {
          const byCustomer: Record<string, string[]> = {};
          for (const row of contactRes.data ?? []) {
            const code = String(row.customer_code || '').trim();
            const name = String(row.name || '').replace(/様$/, '').trim();
            if (!code || !name) continue;
            const list = (byCustomer[code] ??= []);
            if (!list.includes(name)) list.push(name);
          }
          for (const list of Object.values(byCustomer)) list.sort((a, b) => a.localeCompare(b, 'ja'));
          setContactNames(byCustomer);
        }
        const modelRes = await supabase
          .from('machine_models')
          .select('name, standard_price_a, night_standard_price, unit_name')
          .eq('company_id', id);
        const modelRows = modelRes.error && /unit_name/i.test(modelRes.error.message)
          ? (
              await supabase
                .from('machine_models')
                .select('name, standard_price_a, night_standard_price')
                .eq('company_id', id)
            ).data
          : modelRes.data;
        if (!cancelled && modelRows) setModels(modelRows);
        const extraRes = await supabase
          .from('products')
          .select('name, unit_name')
          .eq('company_id', id)
          .eq('category1', '付帯');
        if (!cancelled && !extraRes.error) {
          const units: Record<string, string> = {};
          for (const row of extraRes.data ?? []) {
            const unit = String(row.unit_name || '').trim();
            if (row.name && unit) units[String(row.name)] = unit;
          }
          setExtraUnits(units);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message || '会社マスタを読み込めません');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const closes = useMemo(() => {
    const seen = new Set<string>();
    for (const customer of customers) {
      const key = billingCloseKey(customer);
      if (key) seen.add(key);
    }
    return [...seen].sort((a, b) => {
      if (a === 'end') return 1;
      if (b === 'end') return -1;
      return Number(a) - Number(b);
    });
  }, [customers]);

  useEffect(() => {
    if (close || !closes.length) return;
    // 今日の日付にいちばん近い締め日を初期表示にする
    const now = new Date();
    const today = now.getDate();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const dayOf = (key: string) => (key === 'end' ? monthEnd : Number(key));
    const nearest = [...closes].sort((x, y) => Math.abs(dayOf(x) - today) - Math.abs(dayOf(y) - today))[0];
    setClose(nearest);
  }, [close, closes]);

  const period = anchor && close ? billingPeriod(close, anchor) : null;

  useEffect(() => {
    if (!companyId || !anchor || !close) return;
    const nextPeriod = billingPeriod(close, anchor);
    if (!nextPeriod) return;
    let cancelled = false;
    setLoading(true);
    const columns =
      'id, work_date, customer_code, customer_name, site_name, client_job_code, contact_name, requested_model, shift_type, operator_name, supplier_name, unit_price, total_sales_amount, notes, invoice_note, is_cancelled, is_day_off, start_time, end_time, work_hours';
    const loadJobs = (fields: string) =>
      supabase
        .from('dispatches')
        .select(fields)
        .eq('company_id', companyId)
        .gte('work_date', nextPeriod.start)
        .lte('work_date', nextPeriod.end);
    loadJobs(columns).then(async (first) => {
      let result = first;
      let fields = columns;
      if (result.error && /invoice_note/i.test(result.error.message)) {
        fields = fields.replace(', invoice_note', '');
        result = await loadJobs(fields);
      }
      if (result.error && /client_job_code/i.test(result.error.message)) {
        fields = fields.replace(', client_job_code', '');
        result = await loadJobs(fields);
      }
      if (result.error && /contact_name/i.test(result.error.message)) {
        fields = fields.replace(', contact_name', '');
        result = await loadJobs(fields);
      }
      const { data, error: queryError } = result;
        if (cancelled) return;
        if (queryError) {
          setLoading(false);
          setJobs([]);
          setExtras({});
          setError(queryError.message);
          return;
        }
        const rows = (data ?? []) as unknown as Job[];
        const extraMap: Record<string, ExtraRow[]> = {};
        const ids = rows.map((row) => row.id);
        for (let index = 0; index < ids.length; index += 100) {
          const slice = ids.slice(index, index + 100);
          const extraRes = await supabase
            .from('dispatch_extras')
            .select('id, dispatch_id, item_name, quantity, unit, unit_price, amount, sort_order')
            .in('dispatch_id', slice)
            .order('sort_order', { ascending: true });
          for (const line of extraRes.data ?? []) {
            const id = String(line.dispatch_id);
            const quantity = Number(line.quantity ?? 1);
            const unitPrice = Number(line.unit_price ?? 0);
            const amount = line.amount != null ? Number(line.amount) : quantity * unitPrice;
            if (!amount && !line.item_name) continue;
            (extraMap[id] ??= []).push({
              id: line.id ? String(line.id) : undefined,
              name: String(line.item_name || '付帯'),
              quantity,
              unit: String(line.unit || ''),
              unit_price: unitPrice,
              amount,
            });
          }
        }
        if (cancelled) return;
        const auto = await rememberedUnitPrices(
          companyId,
          rows
            .filter((row) => !row.is_cancelled && finitePrice(row.unit_price) == null)
            .map((row) => ({
              customerCode: String(row.customer_code || ''),
              customerName: String(row.customer_name || ''),
              model: String(row.requested_model || ''),
              shift: String(row.shift_type || ''),
            }))
        );
        if (cancelled) return;
        setError('');
        setAutoPrices(auto);
        setJobs(rows);
        setExtras(extraMap);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, anchor, close]);

  // 住友林業は00日締め。印刷していない配車を月をまたいで集め、00日締めを選んだときだけ出す。
  useEffect(() => {
    if (!companyId) return;
    const codes = [...new Set(customers.filter((customer) => isSumitomoCustomer(customer.code, customer.name)).flatMap((customer) => codeVariants(customer.code)))];
    if (codes.length === 0) {
      sumitomoIdRef.current = new Set();
      setSumitomoJobs([]);
      setSumitomoExtras({});
      setSumitomoLoading(false);
      return;
    }
    let cancelled = false;
    setSumitomoLoading(true);
    const loadPage = async (fields: string, from: number) => {
      const pageSize = 1000;
      return supabase
        .from('dispatches')
        .select(fields)
        .eq('company_id', companyId)
        .in('customer_code', codes)
        .order('work_date', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);
    };
    void (async () => {
      let fields = DISPATCH_COLUMNS;
      const rows: Job[] = [];
      for (let from = 0; ; from += 1000) {
        let result = await loadPage(fields, from);
        if (result.error && /invoice_note/i.test(result.error.message)) {
          fields = fields.replace(', invoice_note', '');
          result = await loadPage(fields, from);
        }
        if (result.error && /client_job_code/i.test(result.error.message)) {
          fields = fields.replace(', client_job_code', '');
          result = await loadPage(fields, from);
        }
        if (result.error && /contact_name/i.test(result.error.message)) {
          fields = fields.replace(', contact_name', '');
          result = await loadPage(fields, from);
        }
        if (cancelled) return;
        if (result.error) {
          setSumitomoLoading(false);
          setError(result.error.message);
          return;
        }
        const batch = (result.data ?? []) as unknown as Job[];
        rows.push(...batch);
        if (batch.length < 1000) break;
      }
      const extraMap: Record<string, ExtraRow[]> = {};
      const ids = rows.map((row) => row.id);
      for (let index = 0; index < ids.length; index += 100) {
        const slice = ids.slice(index, index + 100);
        const extraRes = await supabase
          .from('dispatch_extras')
          .select('id, dispatch_id, item_name, quantity, unit, unit_price, amount, sort_order')
          .in('dispatch_id', slice)
          .order('sort_order', { ascending: true });
        for (const line of extraRes.data ?? []) {
          const id = String(line.dispatch_id);
          const quantity = Number(line.quantity ?? 1);
          const unitPrice = Number(line.unit_price ?? 0);
          const amount = line.amount != null ? Number(line.amount) : quantity * unitPrice;
          if (!amount && !line.item_name) continue;
          (extraMap[id] ??= []).push({
            id: line.id ? String(line.id) : undefined,
            name: String(line.item_name || '付帯'),
            quantity,
            unit: String(line.unit || ''),
            unit_price: unitPrice,
            amount,
          });
        }
      }
      const locked = new Set<string>();
      let lockFailed = false;
      for (let index = 0; index < ids.length; index += 100) {
        const slice = ids.slice(index, index + 100);
        const lockRes = await supabase.from('dispatch_invoice_locks').select('dispatch_id').eq('company_id', companyId).in('dispatch_id', slice);
        if (lockRes.error) {
          lockFailed = true;
          break;
        }
        for (const row of lockRes.data ?? []) locked.add(String(row.dispatch_id));
      }
      const auto = await rememberedUnitPrices(
        companyId,
        rows
          .filter((row) => !row.is_cancelled && !row.is_day_off && !locked.has(row.id) && finitePrice(row.unit_price) == null)
          .map((row) => ({
            customerCode: String(row.customer_code || ''),
            customerName: String(row.customer_name || ''),
            model: String(row.requested_model || ''),
            shift: String(row.shift_type || ''),
          }))
      );
      const issueRes = await supabase
        .from('invoice_issues')
        .select('customer_code, job_key, kind, issued_at')
        .eq('company_id', companyId)
        .eq('period_start', SUMITOMO_PERIOD)
        .eq('close_key', SUMITOMO_CLOSE);
      const confirmRes = await supabase
        .from('invoice_confirmations')
        .select('customer_code, job_key, confirmed_at')
        .eq('company_id', companyId)
        .eq('period_start', SUMITOMO_PERIOD)
        .eq('close_key', SUMITOMO_CLOSE);
      if (cancelled) return;
      sumitomoIdRef.current = new Set(ids);
      setSumitomoJobs(rows);
      setSumitomoExtras(extraMap);
      setSumitomoAuto(auto);
      if (lockFailed) {
        setError('印刷済みの記録を読み込めませんでした。一覧を開き直してください。');
      } else {
        setLockedIds((current) => {
          const next = new Set(current);
          for (const id of ids) {
            if (locked.has(id)) next.add(id);
            else next.delete(id);
          }
          return next;
        });
      }
      if (!issueRes.error) {
        setIssues((current) => {
          const next = { ...current };
          for (const key of Object.keys(next)) {
            if (codes.some((item) => sameCode(item, key.split('|')[0] || ''))) delete next[key];
          }
          for (const row of issueRes.data ?? []) {
            const key = `${String(row.customer_code || '')}|${String(row.job_key || '')}`;
            const entry = { ...(next[key] ?? {}) };
            const kind: 'print' | 'mail' | '' = row.kind === 'print' ? 'print' : row.kind === 'mail' ? 'mail' : '';
            if (kind) entry[kind] = String(row.issued_at || '');
            next[key] = entry;
          }
          return next;
        });
      }
      if (!confirmRes.error) {
        setConfirmed((current) => {
          const next = { ...current };
          for (const key of Object.keys(next)) {
            if (codes.some((item) => sameCode(item, key.split('|')[0] || ''))) delete next[key];
          }
          for (const row of confirmRes.data ?? []) {
            next[`${String(row.customer_code || '')}|${String(row.job_key || '')}`] = String(row.confirmed_at || '');
          }
          return next;
        });
      }
      setSumitomoLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, customers]);

  const closeByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const customer of customers) map.set(customer.code, billingCloseKey(customer));
    return map;
  }, [customers]);

  const nameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const customer of customers) map.set(customer.code, customer.name);
    return map;
  }, [customers]);

  const addressByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const customer of customers) {
      map.set(customer.code, [customer.address1, customer.address2].filter(Boolean).join(' '));
    }
    return map;
  }, [customers]);

  const partyIsSumitomo = useCallback((code: string, name = '') => {
    if (isSumitomoCustomer(code, name)) return true;
    const master = customers.find((customer) => sameCode(customer.code, code));
    return Boolean(master && isSumitomoCustomer(master.code, master.name));
  }, [customers]);

  const { groups, skipped } = useMemo(() => {
    const bucket = new Map<string, Group>();
    let skippedCount = 0;
    for (const job of jobs) {
      if (job.is_cancelled || job.is_day_off) continue;
      const code = (job.customer_code || '').trim();
      // 住友林業は00日締めの別枠だけに出す。マスタの締日が20でも、ここには載せない。
      if (partyIsSumitomo(code, job.customer_name || '')) continue;
      const key = code ? closeByCode.get(code) || '' : '';
      if (key !== close) {
        skippedCount += 1;
        continue;
      }
      const extraLines = extras[job.id] ?? [];
      const extraTotal = extraLines.reduce((sum, line) => sum + line.amount, 0);
      const price = priced(job, extraTotal, models, autoPrices);
      const current = bucket.get(code) ?? {
        code,
        name: nameByCode.get(code) || job.customer_name || code,
        address: addressByCode.get(code) || '',
        jobs: [],
        sites: [],
        amount: 0,
        missing: 0,
      };
      current.jobs.push({ ...job, amount: price.amount, missing: price.missing, base: price.base, extraLines, extraTotal });
      current.amount += price.amount;
      if (price.missing) current.missing += 1;
      bucket.set(code, current);
    }
    const list = [...bucket.values()].map((group) => {
      const byJobCode = isSumitomoCustomer(group.code, group.name);
      const sites = new Map<string, SiteGroup>();
      group.jobs.sort((a, b) => a.work_date.localeCompare(b.work_date) || (a.start_time || '').localeCompare(b.start_time || ''));
      for (const job of group.jobs) {
        const jobCode = String(job.client_job_code || '').trim();
        const name = String(job.site_name || '').trim() || '現場未入力';
        const key = byJobCode ? jobCode || `未入力:${name}` : name;
        const site = sites.get(key) ?? { name, jobCode: byJobCode ? jobCode : '', amount: 0, jobs: [] };
        if (byJobCode && name && !site.name.split('、').includes(name)) {
          site.name = site.jobs.length ? `${site.name}、${name}` : name;
        }
        site.jobs.push(job);
        site.amount += job.amount;
        sites.set(key, site);
      }
      group.sites = [...sites.values()].sort((a, b) => (a.jobCode || a.name).localeCompare(b.jobCode || b.name, 'ja'));
      group.jobs.sort((a, b) => a.work_date.localeCompare(b.work_date) || (a.site_name || '').localeCompare(b.site_name || '', 'ja'));
      return group;
    });
    list.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    return { groups: list, skipped: skippedCount };
  }, [jobs, extras, close, closeByCode, nameByCode, addressByCode, models, autoPrices, partyIsSumitomo]);

  const total = groups.reduce((sum, group) => sum + group.amount, 0);

  const sumitomoLists = useMemo(() => {
    const labelOf = (code: string) => {
      const party = customers.find((customer) => sameCode(customer.code, code));
      if (!party) return undefined;
      return { name: party.name, address: [party.address1, party.address2].filter(Boolean).join(' ') };
    };
    const priceOf = (job: Job): BillJob => {
      const extraLines = sumitomoExtras[job.id] ?? [];
      const extraTotal = extraLines.reduce((sum, line) => sum + line.amount, 0);
      const price = priced(job, extraTotal, models, sumitomoAuto);
      return { ...job, amount: price.amount, missing: price.missing, base: price.base, extraLines, extraTotal };
    };
    const openRows: BillJob[] = [];
    const printedRows: BillJob[] = [];
    for (const job of sumitomoJobs) {
      if (job.is_cancelled || job.is_day_off) continue;
      if (!partyIsSumitomo(job.customer_code || '', job.customer_name || '')) continue;
      const row = priceOf(job);
      if (lockedIds.has(job.id)) printedRows.push(row);
      else openRows.push(row);
    }
    return { open: packByJobCode(openRows, labelOf), printed: packByJobCode(printedRows, labelOf) };
  }, [sumitomoJobs, sumitomoExtras, sumitomoAuto, models, customers, lockedIds, partyIsSumitomo]);

  const selected = detail
    ? groups.find((group) => sameCode(group.code, detail.code)) || sumitomoLists.open.find((group) => sameCode(group.code, detail.code))
    : undefined;

  function toNumber(raw: string): number | null | undefined {
    const text = raw.trim().replace(/,/g, '');
    if (text === '') return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : undefined;
  }

  // 請求明細の売上単価をその場で直す（配車の詳細と同じ項目に保存）
  async function saveUnitPrice(job: BillJob, raw: string) {
    const value = toNumber(raw);
    if (value === undefined) return;
    if (value === job.base || (value === null && job.base == null)) return;
    const total = (value ?? 0) + job.extraTotal;
    const { error: saveError } = await supabase
      .from('dispatches')
      .update({ unit_price: value, total_sales_amount: total > 0 ? total : value })
      .eq('id', job.id)
      .eq('company_id', companyId);
    if (saveError) {
      setError(invoiceLockMessage(saveError.message) || saveError.message);
      return;
    }
    setError('');
    setNotice('売上単価を保存しました');
    setJobs((current) =>
      current.map((item) => (item.id === job.id ? { ...item, unit_price: value, total_sales_amount: total > 0 ? total : value } : item))
    );
  }

  // 付帯の数量・単価をその場で直す
  async function saveExtraLine(job: BillJob, index: number, patch: { quantity?: number; unit_price?: number }) {
    const line = job.extraLines[index];
    if (!line?.id) {
      setError('この付帯は、訂正処理から直してください');
      return;
    }
    const quantity = patch.quantity ?? line.quantity;
    const unitPrice = patch.unit_price ?? line.unit_price;
    if (quantity === line.quantity && unitPrice === line.unit_price) return;
    const amount = quantity * unitPrice;
    const { error: lineError } = await supabase
      .from('dispatch_extras')
      .update({ quantity, unit_price: unitPrice, amount })
      .eq('id', line.id)
      .eq('company_id', companyId);
    if (lineError) {
      setError(invoiceLockMessage(lineError.message) || lineError.message);
      return;
    }
    const nextLines = job.extraLines.map((item, i) => (i === index ? { ...item, quantity, unit_price: unitPrice, amount } : item));
    const nextExtraTotal = nextLines.reduce((sum, item) => sum + item.amount, 0);
    const total = (job.base ?? 0) + nextExtraTotal;
    const totalRes = await supabase
      .from('dispatches')
      .update({ total_sales_amount: total > 0 ? total : null })
      .eq('id', job.id)
      .eq('company_id', companyId);
    if (totalRes.error) {
      setError(totalRes.error.message);
      return;
    }
    setError('');
    setNotice('付帯を保存しました');
    setExtras((current) => ({ ...current, [job.id]: nextLines }));
    setJobs((current) => current.map((item) => (item.id === job.id ? { ...item, total_sales_amount: total > 0 ? total : null } : item)));
  }

  function amountLabel(group: { amount: number; missing: number }) {
    const text = group.missing && !group.amount ? '単価未入力' : money(group.amount);
    return group.missing && group.amount ? `${text}（未入力 ${group.missing}件）` : text;
  }

  function unitOfExtra(line: ExtraRow) {
    return line.unit || extraUnits[line.name] || '';
  }

  function bySite(group: { name: string; code: string }) {
    return isSumitomoCustomer(group.code, group.name) || isPerSiteTemplate(group.name, group.code);
  }

  async function loadTemplateLayouts(group: Group, siteName?: string) {
    if (!period) throw new Error('対象期間がありません');
    const params = new URLSearchParams({ code: group.code, start: period.start, end: period.end, close });
    if (siteName) params.set('site', siteName);
    const response = await fetch(`/api/invoices/layout?${params}`);
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || '請求書を作れませんでした');
    }
    return (await response.json()) as { layouts: SheetLayout[]; staff: string; email: string; xlsx: string };
  }

  /** この端末にExcel受付があれば、Excelで作ったPDFを返す。受付が無ければ file も error も空 */
  async function excelPdfOf(xlsxBase64: string, name: string) {
    try {
      const bytes = Uint8Array.from(atob(xlsxBase64), (ch) => ch.charCodeAt(0));
      const response = await fetch('http://127.0.0.1:3100/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        body: new Blob([bytes]),
        signal: AbortSignal.timeout(100000),
      });
      if (!response.ok) {
        const text = (await response.text()).replace(/\s+/g, ' ').trim();
        return { file: null as File | null, error: excelFail(text || 'このパソコンでは Excel を起動できませんでした。') };
      }
      return { file: new File([await response.blob()], name, { type: 'application/pdf' }), error: '' };
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        return {
          file: null as File | null,
          error: excelFail('Excelが応答しないため中断しました。開いている Excel を閉じて、もう一度押してください。'),
        };
      }
      return { file: null as File | null, error: '' };
    }
  }

  // 出した記録を読む・残す
  const issueKey = (code: string, jobKey: string) => `${code}|${jobKey}`;
  const siteJobKey = (site: SiteGroup) => site.jobCode || `name:${site.name}`;

  useEffect(() => {
    if (!companyId || !period || !close) return;
    let cancelled = false;
    supabase
      .from('invoice_issues')
      .select('customer_code, job_key, kind, issued_at')
      .eq('company_id', companyId)
      .eq('period_start', period.start)
      .eq('close_key', close)
      .then(({ data, error: issueError }) => {
        if (cancelled) return;
        const next: Record<string, { print?: string; mail?: string }> = {};
        if (!issueError) {
          for (const row of data ?? []) {
            const code = String(row.customer_code || '');
            if (partyIsSumitomo(code)) continue;
            const key = issueKey(code, String(row.job_key || ''));
            const entry = (next[key] ??= {});
            if (row.kind === 'print' || row.kind === 'mail') entry[row.kind as 'print' | 'mail'] = String(row.issued_at || '');
          }
        }
        setIssues((current) => {
          const kept: Record<string, { print?: string; mail?: string }> = {};
          for (const [key, value] of Object.entries(current)) {
            if (partyIsSumitomo(key.split('|')[0] || '')) kept[key] = value;
          }
          return { ...next, ...kept };
        });
      });
    supabase
      .from('invoice_confirmations')
      .select('customer_code, job_key, confirmed_at')
      .eq('company_id', companyId)
      .eq('period_start', period.start)
      .eq('close_key', close)
      .then(({ data, error: confirmError }) => {
        if (cancelled || confirmError) return;
        const next: Record<string, string> = {};
        for (const row of data ?? []) {
          const code = String(row.customer_code || '');
          if (partyIsSumitomo(code)) continue;
          next[issueKey(code, String(row.job_key || ''))] = String(row.confirmed_at || '');
        }
        setConfirmed((current) => {
          const kept: Record<string, string> = {};
          for (const [key, value] of Object.entries(current)) {
            if (partyIsSumitomo(key.split('|')[0] || '')) kept[key] = value;
          }
          return { ...next, ...kept };
        });
      });
    supabase
      .from('invoice_staff_choices')
      .select('customer_code, job_key, staff_name')
      .eq('company_id', companyId)
      .eq('period_start', period.start)
      .eq('close_key', close)
      .then(({ data, error: staffError }) => {
        if (cancelled) return;
        if (staffError) {
          if (/invoice_staff_choices|schema cache/i.test(staffError.message)) setError(STAFF_HINT);
          return;
        }
        const next: Record<string, string> = {};
        for (const row of data ?? []) {
          const name = String(row.staff_name || '').replace(/様$/, '').trim();
          if (!name) continue;
          next[issueKey(String(row.customer_code || ''), String(row.job_key || ''))] = name;
        }
        setStaffChoices(next);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, period?.start, close]);

  useEffect(() => {
    if (!companyId || jobs.length === 0) {
      setLockedIds((current) => {
        const next = new Set<string>();
        for (const id of current) if (sumitomoIdRef.current.has(id)) next.add(id);
        return next;
      });
      return;
    }
    let cancelled = false;
    const ids = jobs.map((job) => job.id);
    const locked = new Set<string>();
    void (async () => {
      for (let index = 0; index < ids.length; index += 100) {
        const slice = ids.slice(index, index + 100);
        const { data, error: lockError } = await supabase
          .from('dispatch_invoice_locks')
          .select('dispatch_id')
          .eq('company_id', companyId)
          .in('dispatch_id', slice);
        if (cancelled || lockError) return;
        for (const row of data ?? []) locked.add(String(row.dispatch_id));
      }
      if (cancelled) return;
      setLockedIds((current) => {
        const next = new Set<string>();
        for (const id of current) if (sumitomoIdRef.current.has(id)) next.add(id);
        for (const id of locked) if (!sumitomoIdRef.current.has(id)) next.add(id);
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, jobs]);

  function recordScope(code: string) {
    if (partyIsSumitomo(code)) return { periodStart: SUMITOMO_PERIOD, closeKey: SUMITOMO_CLOSE };
    if (!period) return null;
    return { periodStart: period.start, closeKey: close };
  }

  async function markIssued(kind: 'print' | 'mail') {
    const target = issueTarget.current;
    const scope = target ? recordScope(target.code) : null;
    if (!target || !scope || !companyId) return;
    const now = new Date().toISOString();
    const key = issueKey(target.code, target.jobKey);
    const sumitomo = partyIsSumitomo(target.code);
    setIssues((current) => ({ ...current, [key]: { ...current[key], [kind]: now } }));
    const { error: markError } = await supabase.from('invoice_issues').upsert(
      {
        company_id: companyId,
        period_start: scope.periodStart,
        close_key: scope.closeKey,
        customer_code: target.code,
        job_key: target.jobKey,
        kind,
        issued_at: now,
      },
      { onConflict: 'company_id,period_start,close_key,customer_code,job_key,kind' }
    );
    if (markError) {
      setError(`出した記録を保存できませんでした: ${markError.message}`);
      return;
    }
    if (target.jobIds.length === 0) return;
    const rows = target.jobIds.map((id) => ({
      company_id: companyId,
      dispatch_id: id,
      period_start: scope.periodStart,
      close_key: scope.closeKey,
      customer_code: target.code,
      job_key: target.jobKey,
      locked_at: now,
    }));
    const { error: lockError } = await supabase.from('dispatch_invoice_locks').upsert(rows, { onConflict: 'company_id,dispatch_id' });
    if (lockError) {
      setError(invoiceLockMessage(lockError.message) || (/dispatch_invoice_locks|schema cache/i.test(lockError.message) ? CONFIRM_HINT : `ロックを保存できませんでした: ${lockError.message}`));
      return;
    }
    setLockedIds((current) => new Set([...current, ...target.jobIds]));
    if (sumitomo) {
      await supabase
        .from('invoice_confirmations')
        .delete()
        .eq('company_id', companyId)
        .eq('period_start', scope.periodStart)
        .eq('close_key', scope.closeKey)
        .eq('customer_code', target.code)
        .eq('job_key', target.jobKey);
      setConfirmed((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      if (bundleRest.current.length === 0) {
        setNotice('請求書を出しました。印刷済みにしたので、この工事は次の一覧から外れます。');
      }
      return;
    }
    if (bundleRest.current.length === 0) {
      setNotice('請求書を出しました。この配車はロックしたので、直すときは「ロックを外す」を押してください。');
    }
  }

  const issuedOn = (value?: string) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? `${date.getMonth() + 1}/${date.getDate()}` : '';
  };
  const isIssued = (code: string, jobKey: string) => {
    const entry = issues[issueKey(code, jobKey)];
    return Boolean(entry?.print || entry?.mail);
  };
  function issueBadge(code: string, jobKey: string) {
    const entry = issues[issueKey(code, jobKey)];
    if (!entry?.print && !entry?.mail) return null;
    return (
      <span className="inline-flex flex-wrap gap-1">
        {entry.print ? (
          <span className="rounded-md bg-slate-200 px-1.5 py-0.5 text-[11px] font-black text-slate-800">印刷済み {issuedOn(entry.print)}</span>
        ) : null}
        {entry.mail ? (
          <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-[11px] font-black text-sky-900">送付済み {issuedOn(entry.mail)}</span>
        ) : null}
      </span>
    );
  }

  type OutputUnit = { jobKey: string; label: string; jobIds: string[]; site?: SiteGroup; index: number };

  function unitsOf(group: Group): OutputUnit[] {
    if (bySite(group)) {
      return group.sites.map((site, index) => ({
        jobKey: siteJobKey(site),
        label: site.jobCode ? `${site.jobCode} ${site.name}` : site.name,
        jobIds: site.jobs.map((job) => job.id),
        site,
        index,
      }));
    }
    return [{ jobKey: '', label: group.name, jobIds: group.jobs.map((job) => job.id), index: 0 }];
  }

  function countsOf(group: Group): InvoiceOutputCounts {
    const units = unitsOf(group);
    return {
      unitCount: units.length,
      confirmedCount: units.filter((unit) => confirmed[issueKey(group.code, unit.jobKey)]).length,
      issuedCount: units.filter((unit) =>
        isSumitomoCustomer(group.code, group.name) ? unit.jobIds.length > 0 && unit.jobIds.every((id) => lockedIds.has(id)) : isIssued(group.code, unit.jobKey)
      ).length,
    };
  }

  function nounOf(group: Group): '現場' | '工事' | '' {
    if (isSumitomoCustomer(group.code, group.name)) return '工事';
    if (isPerSiteTemplate(group.name, group.code)) return '現場';
    return '';
  }

  function groupLocked(group: Group) {
    return group.jobs.some((job) => lockedIds.has(job.id));
  }

  function unitLocked(unit: OutputUnit) {
    return unit.jobIds.some((id) => lockedIds.has(id));
  }

  function lockByUnit(group: Group) {
    return bySite(group) || detail?.mode === 'site';
  }

  function namesForCustomer(code: string) {
    const names: string[] = [];
    for (const [key, list] of Object.entries(contactNames)) {
      if (!sameCode(key, code)) continue;
      for (const name of list) if (!names.includes(name)) names.push(name);
    }
    return names.sort((a, b) => a.localeCompare(b, 'ja'));
  }

  function staffChoiceOf(code: string, jobKey: string) {
    const direct = staffChoices[issueKey(code, jobKey)];
    if (direct) return direct;
    const found = Object.entries(staffChoices).find(([key, name]) => {
      const [savedCode, savedJob] = key.split('|');
      return Boolean(name) && sameCode(savedCode || '', code) && savedJob === jobKey;
    });
    return found?.[1] || '';
  }

  function staffOfSite(group: Group, site: SiteGroup) {
    return staffChoiceOf(group.code, siteJobKey(site)) || pickContact(site.jobs);
  }

  async function saveStaffChoice(group: Group, site: SiteGroup, staffName: string) {
    const scope = recordScope(group.code);
    const name = staffName.replace(/様$/, '').trim();
    if (!scope || !companyId || !name) return;
    const jobKey = siteJobKey(site);
    const key = issueKey(group.code, jobKey);
    const previous = staffChoices[key] || '';
    setStaffChoices((current) => ({ ...current, [key]: name }));
    const { error: saveError } = await supabase.from('invoice_staff_choices').upsert(
      {
        company_id: companyId,
        period_start: scope.periodStart,
        close_key: scope.closeKey,
        customer_code: group.code,
        job_key: jobKey,
        staff_name: name,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'company_id,period_start,close_key,customer_code,job_key' }
    );
    if (saveError) {
      setStaffChoices((current) => {
        const next = { ...current };
        if (previous) next[key] = previous;
        else delete next[key];
        return next;
      });
      setError(/invoice_staff_choices|schema cache/i.test(saveError.message) ? STAFF_HINT : saveError.message);
      return;
    }
    setError('');
    setNotice(`${site.name} の担当者を ${name} にしました`);
  }

  function staffSelect(group: Group, site: SiteGroup) {
    if (!isSatsumaCustomer(group.name, group.code)) return null;
    const names = namesForCustomer(group.code);
    const current = staffOfSite(group, site);
    if (current && !names.includes(current)) names.unshift(current);
    const locked = unitLocked(siteUnit(group, site));
    return (
      <label className="ml-2 inline-flex items-center gap-1 text-xs font-black text-slate-700">
        担当者
        <select
          value={current}
          disabled={locked || names.length === 0}
          onChange={(event) => void saveStaffChoice(group, site, event.target.value)}
          className="h-8 max-w-44 rounded-lg border border-slate-400 bg-white px-2 text-sm font-black text-slate-900 disabled:bg-slate-100"
        >
          {current ? null : <option value="">担当者を選ぶ</option>}
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
    );
  }

  async function toggleConfirm(group: Group, unit: OutputUnit) {
    const scope = recordScope(group.code);
    if (!scope || !companyId || unitLocked(unit)) return;
    const key = issueKey(group.code, unit.jobKey);
    const on = !confirmed[key];
    setConfirmed((current) => {
      const next = { ...current };
      if (on) next[key] = new Date().toISOString();
      else delete next[key];
      return next;
    });
    if (on) {
      const { error: confirmError } = await supabase.from('invoice_confirmations').upsert(
        {
          company_id: companyId,
          period_start: scope.periodStart,
          close_key: scope.closeKey,
          customer_code: group.code,
          job_key: unit.jobKey,
          confirmed_at: new Date().toISOString(),
        },
        { onConflict: 'company_id,period_start,close_key,customer_code,job_key' }
      );
      if (confirmError) {
        setConfirmed((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
        setError(/invoice_confirmations|schema cache/i.test(confirmError.message) ? CONFIRM_HINT : confirmError.message);
      }
      return;
    }
    const { error: confirmError } = await supabase
      .from('invoice_confirmations')
      .delete()
      .eq('company_id', companyId)
      .eq('period_start', scope.periodStart)
      .eq('close_key', scope.closeKey)
      .eq('customer_code', group.code)
      .eq('job_key', unit.jobKey);
    if (confirmError) {
      setError(/invoice_confirmations|schema cache/i.test(confirmError.message) ? CONFIRM_HINT : confirmError.message);
    }
  }

  async function unlockJobs(group: Group, ids: string[], jobKeys: string[], confirmText: string, doneText: string) {
    const scope = recordScope(group.code);
    if (!scope || !companyId || ids.length === 0) return;
    if (!window.confirm(confirmText)) return;
    const { error: lockError } = await supabase.from('dispatch_invoice_locks').delete().eq('company_id', companyId).in('dispatch_id', ids);
    if (lockError) {
      setError(/dispatch_invoice_locks|schema cache/i.test(lockError.message) ? CONFIRM_HINT : lockError.message);
      return;
    }
    let confirmQuery = supabase
      .from('invoice_confirmations')
      .delete()
      .eq('company_id', companyId)
      .eq('period_start', scope.periodStart)
      .eq('close_key', scope.closeKey)
      .eq('customer_code', group.code);
    if (jobKeys.length === 1) confirmQuery = confirmQuery.eq('job_key', jobKeys[0]);
    const { error: confirmError } = await confirmQuery;
    if (confirmError) {
      setError(/invoice_confirmations|schema cache/i.test(confirmError.message) ? CONFIRM_HINT : confirmError.message);
    }
    setLockedIds((current) => {
      const next = new Set(current);
      for (const id of ids) next.delete(id);
      return next;
    });
    setConfirmed((current) => {
      const next = { ...current };
      for (const jobKey of jobKeys) delete next[issueKey(group.code, jobKey)];
      return next;
    });
    setNotice(doneText);
  }

  async function unlockGroup(group: Group) {
    await unlockJobs(
      group,
      group.jobs.map((job) => job.id),
      unitsOf(group).map((unit) => unit.jobKey),
      'この得意先のロックを外します。直したあとは、もう一度確認OKを付けてから請求書を出してください。',
      'ロックを外しました。直したあとは、確認OKを付けてから請求書を出してください。'
    );
  }

  async function unlockUnit(group: Group, unit: OutputUnit) {
    await unlockJobs(
      group,
      unit.jobIds,
      [unit.jobKey],
      `「${unit.label}」のロックを外します。直したあとは、もう一度確認OKを付けてから請求書を出してください。`,
      `「${unit.label}」のロックを外しました。直したあとは、確認OKを付けてから請求書を出してください。`
    );
  }

  function unitUnlockButton(group: Group, unit: OutputUnit) {
    if (!unitLocked(unit)) return null;
    return (
      <button
        type="button"
        onClick={() => void unlockUnit(group, unit)}
        className="mr-2 h-8 rounded-lg border-2 border-slate-900 bg-white px-3 text-xs font-extrabold text-slate-900"
      >
        ロックを外す
      </button>
    );
  }

  async function setSumitomoPrinted(group: Group, site: SiteGroup, printed: boolean) {
    if (!companyId) return;
    const jobIds = site.jobs.map((job) => job.id);
    if (jobIds.length === 0) return;
    const jobKey = siteJobKey(site);
    const key = issueKey(group.code, jobKey);
    if (!printed) {
      if (!window.confirm('印刷済みを外すと、この工事がもう一度一覧に出ます。')) return;
      const { error: lockError } = await supabase.from('dispatch_invoice_locks').delete().eq('company_id', companyId).in('dispatch_id', jobIds);
      if (lockError) {
        setError(/dispatch_invoice_locks|schema cache/i.test(lockError.message) ? CONFIRM_HINT : lockError.message);
        return;
      }
      await supabase
        .from('invoice_issues')
        .delete()
        .eq('company_id', companyId)
        .eq('period_start', SUMITOMO_PERIOD)
        .eq('close_key', SUMITOMO_CLOSE)
        .eq('customer_code', group.code)
        .eq('job_key', jobKey)
        .eq('kind', 'print');
      setLockedIds((current) => {
        const next = new Set(current);
        for (const id of jobIds) next.delete(id);
        return next;
      });
      setIssues((current) => {
        const next = { ...current };
        const entry = { ...(next[key] ?? {}) };
        delete entry.print;
        if (!entry.mail) delete next[key];
        else next[key] = entry;
        return next;
      });
      setNotice('印刷済みを外しました。この工事は一覧に戻ります。');
      return;
    }
    const now = new Date().toISOString();
    const rows = jobIds.map((id) => ({
      company_id: companyId,
      dispatch_id: id,
      period_start: SUMITOMO_PERIOD,
      close_key: SUMITOMO_CLOSE,
      customer_code: group.code,
      job_key: jobKey,
      locked_at: now,
    }));
    for (let index = 0; index < rows.length; index += 100) {
      const { error: lockError } = await supabase
        .from('dispatch_invoice_locks')
        .upsert(rows.slice(index, index + 100), { onConflict: 'company_id,dispatch_id' });
      if (lockError) {
        setError(/dispatch_invoice_locks|schema cache/i.test(lockError.message) ? CONFIRM_HINT : `印刷済みを保存できませんでした: ${lockError.message}`);
        return;
      }
    }
    const { error: markError } = await supabase.from('invoice_issues').upsert(
      {
        company_id: companyId,
        period_start: SUMITOMO_PERIOD,
        close_key: SUMITOMO_CLOSE,
        customer_code: group.code,
        job_key: jobKey,
        kind: 'print',
        issued_at: now,
      },
      { onConflict: 'company_id,period_start,close_key,customer_code,job_key,kind' }
    );
    if (markError) {
      setError(`印刷済みを保存できませんでした: ${markError.message}`);
      return;
    }
    await supabase
      .from('invoice_confirmations')
      .delete()
      .eq('company_id', companyId)
      .eq('period_start', SUMITOMO_PERIOD)
      .eq('close_key', SUMITOMO_CLOSE)
      .eq('customer_code', group.code)
      .eq('job_key', jobKey);
    setLockedIds((current) => new Set([...current, ...jobIds]));
    setIssues((current) => ({ ...current, [key]: { ...current[key], print: now } }));
    setConfirmed((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setNotice('印刷済みにしました。この工事は次の一覧から外れます。');
  }

  function printedBox(group: Group, site: SiteGroup, checked: boolean) {
    return (
      <label
        className={`mr-3 inline-flex h-8 items-center gap-2 rounded-lg border px-2 text-xs font-black ${checked ? 'border-slate-500 bg-slate-200 text-slate-800' : 'border-slate-400 bg-white text-slate-900'}`}
      >
        <input type="checkbox" className="h-4 w-4" checked={checked} onChange={() => void setSumitomoPrinted(group, site, !checked)} />
        印刷済み
      </label>
    );
  }

  function rememberTarget(group: Group, unit: OutputUnit) {
    issueTarget.current = { code: group.code, jobKey: unit.jobKey, jobIds: unit.jobIds };
  }

  function clearBundle() {
    bundleRest.current = [];
    setBundleNext(null);
    setBundleLead('');
  }

  async function presentUnit(group: Group, unit: OutputUnit, kind: 'print' | 'mail', lead: string) {
    rememberTarget(group, unit);
    setBundleLead(lead);
    if (isSumitomoCustomer(group.code, group.name) && unit.site) {
      openSumitomo(group, unit.site, unit.index);
      return;
    }
    if (invoiceTemplateFor(group.name, group.code)) {
      if (kind === 'mail') await mailTemplate(group, unit.site, lead);
      else await printTemplate(group, unit.site, lead);
      return;
    }
    openInvoice(group);
  }

  function continueBundle(group: Group, kind: 'print' | 'mail') {
    const step = bundleRest.current.shift();
    if (!step) {
      clearBundle();
      return;
    }
    const unit = unitsOf(step.group)[step.unitIndex];
    if (!unit) return;
    const lead = step.total > 1 ? `${step.n}/${step.total}` : '';
    setBundleNext(() => (bundleRest.current.length ? () => continueBundle(group, kind) : null));
    void presentUnit(step.group, unit, kind, lead);
  }

  async function outputGroup(group: Group, kind: 'print' | 'mail') {
    if (!invoiceReady(countsOf(group))) {
      setDetail({ code: group.code, mode: bySite(group) ? 'site' : 'flat' });
      setNotice('明細を見て、確認OKを付けてから請求書を出してください。');
      return;
    }
    const units = unitsOf(group);
    const pending = units.filter((unit) =>
      isSumitomoCustomer(group.code, group.name) ? !unit.jobIds.every((id) => lockedIds.has(id)) : !isIssued(group.code, unit.jobKey)
    );
    const chosen = pending.length ? pending : units;
    const steps: BundleStep[] = chosen.map((unit, index) => ({
      group,
      unitIndex: units.indexOf(unit),
      n: index + 1,
      total: chosen.length,
    }));
    if (!steps[0]) return;
    bundleRest.current = steps.slice(1);
    setBundleNext(() => (bundleRest.current.length ? () => continueBundle(group, kind) : null));
    const first = units[steps[0].unitIndex];
    if (!first) return;
    await presentUnit(group, first, kind, steps[0].total > 1 ? `1/${steps[0].total}` : '');
  }

  function confirmControl(group: Group, unit: OutputUnit) {
    const on = Boolean(confirmed[issueKey(group.code, unit.jobKey)]);
    const locked = unitLocked(unit);
    return (
      <label className={`mr-3 inline-flex h-8 items-center gap-2 rounded-lg border px-2 text-xs font-black ${on ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-amber-500 bg-amber-50 text-amber-950'}`}>
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={on}
          disabled={locked}
          onChange={() => void toggleConfirm(group, unit)}
        />
        確認OK
      </label>
    );
  }

  function outputControls(group: Group, mail: boolean, place: 'list' | 'detail' = 'list', perSiteOnly = false) {
    const counts = countsOf(group);
    const ready = invoiceReady(counts);
    if (perSiteOnly) {
      return null;
    }
    return (
      <>
        {ready && isPerSiteTemplate(group.name, group.code) ? (
          <button
            type="button"
            disabled={pdfMode !== null}
            onClick={() => void downloadSitePdfs(group)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-sm font-extrabold text-white disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {pdfMode === 'print' ? 'PDFを作成中' : 'PDF一括出力'}
          </button>
        ) : ready ? (
          <button
            type="button"
            disabled={pdfMode !== null}
            onClick={() => void outputGroup(group, 'print')}
            className="h-9 rounded-lg bg-slate-900 px-3 text-sm font-extrabold text-white disabled:opacity-60"
          >
            {pdfMode === 'print' ? '用紙を作成中' : invoiceOutputLabel(counts)}
          </button>
        ) : place === 'detail' ? (
          <span className="inline-flex h-9 items-center rounded-lg bg-slate-200 px-3 text-sm font-extrabold text-slate-700">
            {counts.unitCount > 1 ? `確認OKがあと${counts.unitCount - counts.confirmedCount}${nounOf(group)}` : '確認OKを付けると出せます'}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setDetail({ code: group.code, mode: bySite(group) ? 'site' : 'flat' })}
            className="h-9 rounded-lg bg-amber-400 px-3 text-sm font-extrabold text-slate-950"
          >
            {invoiceConfirmLabel(counts, nounOf(group))}
          </button>
        )}
        {ready && mail && !bySite(group) && invoiceTemplateFor(group.name, group.code) ? (
          <button
            type="button"
            disabled={pdfMode !== null}
            onClick={() => void outputGroup(group, 'mail')}
            className="h-9 rounded-lg bg-teal-700 px-3 text-sm font-extrabold text-white disabled:opacity-60"
          >
            {pdfMode === 'mail' ? '作成しています' : 'Gmailで開く'}
          </button>
        ) : null}
        {groupLocked(group) && !lockByUnit(group) ? (
          <button type="button" onClick={() => void unlockGroup(group)} className="h-9 rounded-lg border-2 border-slate-900 bg-white px-3 text-sm font-extrabold text-slate-900">
            ロックを外す
          </button>
        ) : null}
      </>
    );
  }

  function unitIsConfirmed(group: Group, unit: OutputUnit | undefined) {
    return Boolean(unit && confirmed[issueKey(group.code, unit.jobKey)]);
  }

  function siteOutputButtons(group: Group, site: SiteGroup) {
    if (!isPerSiteTemplate(group.name, group.code) || !unitIsConfirmed(group, unitFor(group, site))) return null;
    const done = isIssued(group.code, siteJobKey(site));
    return (
      <>
        <button
          type="button"
          disabled={pdfMode !== null}
          onClick={() => {
            clearBundle();
            void printTemplate(group, site);
          }}
          className={`mr-2 h-8 rounded-lg px-3 text-xs font-extrabold disabled:opacity-60 ${done ? 'border-2 border-slate-900 bg-white text-slate-900' : 'bg-slate-900 text-white'}`}
        >
          {done ? '再出力' : '請求書'}
        </button>
        <button
          type="button"
          disabled={pdfMode !== null}
          onClick={() => {
            clearBundle();
            void mailTemplate(group, site);
          }}
          className="mr-3 h-8 rounded-lg bg-teal-700 px-3 text-xs font-extrabold text-white disabled:opacity-60"
        >
          Gmail
        </button>
      </>
    );
  }

  function plainSiteOutput(group: Group, site: SiteGroup) {
    if (bySite(group)) return null;
    const unit = siteUnit(group, site);
    const on = unitIsConfirmed(group, unit);
    const done = isIssued(group.code, unit.jobKey);
    return (
      <button
        type="button"
        disabled={!on || pdfMode !== null}
        onClick={() => openInvoice(group, site)}
        className={`mr-3 h-8 rounded-lg px-3 text-xs font-extrabold disabled:opacity-40 ${done ? 'border-2 border-slate-900 bg-white text-slate-900' : 'bg-slate-900 text-white'}`}
      >
        {done ? '再出力' : '請求書'}
      </button>
    );
  }

  function sumitomoOutputButton(group: Group, site: SiteGroup, index: number) {
    if (!isSumitomoCustomer(group.code, group.name) || !unitIsConfirmed(group, unitFor(group, site))) return null;
    const done = site.jobs.length > 0 && site.jobs.every((job) => lockedIds.has(job.id));
    return (
      <button
        type="button"
        onClick={() => {
          clearBundle();
          openSumitomo(group, site, index);
        }}
        className={`mr-3 h-8 rounded-lg px-3 text-xs font-extrabold ${done ? 'border-2 border-teal-700 bg-white text-teal-800' : 'bg-teal-700 text-white'}`}
      >
        {done ? '再出力' : '請求書'}
      </button>
    );
  }

  async function downloadSitePdfs(group: Group) {
    if (!period || pdfLock.current || !invoiceReady(countsOf(group))) return;
    pdfLock.current = true;
    setPdfMode('print');
    setError('');
    setNotice('');
    try {
      const units = unitsOf(group);
      const month = Number(period.end.slice(5, 7));
      const files: { name: string; bytes: Uint8Array }[] = [];
      for (const unit of units) {
        const { xlsx } = await loadTemplateLayouts(group, unit.site?.name);
        const name = invoicePdfName(unit.site?.name || unit.label, month);
        const excel = await excelPdfOf(xlsx, name);
        if (!excel.file) {
          setError(excel.error || `${unit.label} のPDFを作れませんでした。Excel受付を入れてから、もう一度押してください。`);
          return;
        }
        files.push({ name, bytes: new Uint8Array(await excel.file.arrayBuffer()) });
      }
      const zipName = `${group.name} ${month}月分請求書.zip`.replace(/[\\/:*?"<>|]/g, ' ');
      const url = URL.createObjectURL(zipStored(files));
      const link = document.createElement('a');
      link.href = url;
      link.download = zipName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      for (const unit of units) {
        issueTarget.current = { code: group.code, jobKey: unit.jobKey, jobIds: unit.jobIds };
        await markIssued('print');
      }
      setNotice(`${files.length}現場のPDFを保存しました。この配車はロックしました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDFをまとめられませんでした');
    } finally {
      pdfLock.current = false;
      setPdfMode(null);
    }
  }

  function unitFor(group: Group, site?: SiteGroup) {
    const units = unitsOf(group);
    if (!site) return units[0];
    const key = siteJobKey(site);
    return units.find((unit) => unit.jobKey === key) ?? units[0];
  }

  async function printTemplate(group: Group, site?: SiteGroup, lead = '') {
    const unit = unitFor(group, site);
    if (bySite(group) && !unitIsConfirmed(group, unit)) {
      setNotice('確認OKを付けてから、この請求書を出してください。');
      return;
    }
    issueTarget.current = { code: group.code, jobKey: unit?.jobKey ?? '', jobIds: unit?.jobIds ?? [] };
    if (!period || pdfLock.current) return;
    pdfLock.current = true;
    setPdfMode('print');
    setError('');
    setNotice('');
    try {
      const { layouts, xlsx } = await loadTemplateLayouts(group, site?.name);
      const month = Number(period.end.slice(5, 7));
      const name = invoicePdfName(site?.name || siteLabelOf(group), month);
      const excel = await excelPdfOf(xlsx, name);
      if (excel.error) setError(excel.error);
      const title = `${lead ? `${lead}　` : ''}${name.replace(/\.pdf$/, '')}`;
      setSheet({ layouts, excelPdf: excel.file, excelNote: excel.error, title });
    } catch (err) {
      setError(err instanceof Error ? err.message : '請求書を作れませんでした');
    } finally {
      pdfLock.current = false;
      setPdfMode(null);
    }
  }

  async function mailTemplate(group: Group, site?: SiteGroup, lead = '') {
    const unit = unitFor(group, site);
    if (bySite(group) && !unitIsConfirmed(group, unit)) {
      setNotice('確認OKを付けてから、この請求書を出してください。');
      return;
    }
    issueTarget.current = { code: group.code, jobKey: unit?.jobKey ?? '', jobIds: unit?.jobIds ?? [] };
    if (!period || pdfLock.current) return;
    const popup = window.open('about:blank', '_blank');
    pdfLock.current = true;
    setPdfMode('mail');
    setError('');
    setNotice('');
    try {
      const { layouts, staff, email, xlsx } = await loadTemplateLayouts(group, site?.name);
      const month = Number(period.end.slice(5, 7));
      const templateId = invoiceTemplateFor(group.name, group.code)?.id;
      const place = site?.name || siteLabelOf(group);
      const mail = templateId === 'toei' ? toeiMail(staff, place, month, group.name) : satsumaMail(staff, place, month);
      const gmailHref = gmailComposeUrl({ to: email, subject: mail.subject, body: mail.body });
      const excel = await excelPdfOf(xlsx, mail.fileName);
      if (excel.error) setError(excel.error);
      setSheet({
        layouts,
        excelPdf: excel.file,
        excelNote: excel.error,
        title: `${lead ? `${lead}　` : ''}${mail.fileName.replace(/\.pdf$/, '')}`,
        gmail: { href: gmailHref, popup, to: email || '' },
      });
    } catch (err) {
      popup?.close();
      setError(err instanceof Error ? err.message : 'メールを開けませんでした');
    } finally {
      pdfLock.current = false;
      setPdfMode(null);
    }
  }

  function siteUnit(group: Group, site: SiteGroup, index = 0): OutputUnit {
    if (bySite(group)) return unitFor(group, site);
    return {
      jobKey: siteJobKey(site),
      label: site.name,
      jobIds: site.jobs.map((job) => job.id),
      site,
      index,
    };
  }

  function openInvoice(group: Group, site?: SiteGroup) {
    const unit = site ? siteUnit(group, site) : unitFor(group);
    if (site && !unitIsConfirmed(group, unit)) {
      setNotice('確認OKを付けてから、この現場の請求書を出してください。');
      return;
    }
    issueTarget.current = { code: group.code, jobKey: unit?.jobKey ?? '', jobIds: unit?.jobIds ?? [] };
    if (site) {
      clearBundle();
      setBundleLead(site.name);
    }
    const party = customers.find((customer) => customer.code === group.code);
    const lines: InvoiceLine[] = (site ? site.jobs : group.jobs).flatMap((job) => {
      const parts = String(job.work_date || '').match(/^\d{4}-(\d{2})-(\d{2})/);
      const shown = parts ? `${Number(parts[1])}/${Number(parts[2])}` : job.work_date;
      const code = String(job.client_job_code || '').trim();
      const site = code ? `${job.site_name || '現場未入力'}\n${code}` : job.site_name || '現場未入力';
      const unpriced = job.base == null;
      const main: InvoiceLine = {
        date: shown,
        machine: job.requested_model || '',
        site,
        no: '',
        detail: '',
        qty: unpriced ? '' : 1,
        price: unpriced ? '' : job.base ?? '',
        amount: unpriced ? '' : job.base ?? '',
        note: [job.invoice_note || '', unpriced ? '単価未入力' : ''].filter(Boolean).join(' '),
        start: shown,
        end: shown,
      };
      // 付帯は合算せず、1項目ずつ別の行にする
      const extraRows: InvoiceLine[] = job.extraLines.map((line) => ({
        date: shown,
        machine: line.name,
        site,
        no: '',
        detail: '',
        qty: line.quantity,
        price: line.unit_price,
        amount: line.amount,
        note: unitOfExtra(line) ? `単位: ${unitOfExtra(line)}` : '',
        start: shown,
        end: shown,
      }));
      return [main, ...extraRows];
    });
    setInvoice({
      name: group.name,
      postal: postalOf(party?.postal_code),
      address: [party?.address1, party?.address2].filter(Boolean).join(' '),
      closeDate: period?.end || '',
      lines,
    });
  }

  function shownDay(value: string) {
    const parts = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return parts ? `${parts[1]}/${parts[2]}/${parts[3]}` : value;
  }

  function postalOf(value: string | null | undefined) {
    const text = String(value || '').trim();
    if (!text) return '';
    return text.startsWith('〒') ? text : `〒${text}`;
  }

  function pickContact(jobs: BillJob[]) {
    const counts = new Map<string, { n: number; date: string }>();
    for (const job of jobs) {
      const name = String(job.contact_name || '').replace(/様$/, '').trim();
      if (!name) continue;
      const current = counts.get(name) ?? { n: 0, date: '' };
      current.n += 1;
      if (job.work_date > current.date) current.date = job.work_date;
      counts.set(name, current);
    }
    return [...counts.entries()].sort((a, b) => b[1].n - a[1].n || b[1].date.localeCompare(a[1].date))[0]?.[0] || '';
  }

  function openSumitomo(group: Group, site: SiteGroup, index: number) {
    const unit = unitFor(group, site);
    if (!unitIsConfirmed(group, unit)) {
      setNotice('確認OKを付けてから、この工事の請求書を出してください。');
      return;
    }
    issueTarget.current = { code: group.code, jobKey: unit?.jobKey ?? siteJobKey(site), jobIds: unit?.jobIds ?? site.jobs.map((job) => job.id) };
    const party = customers.find((customer) => sameCode(customer.code, group.code));
    const latest = [...site.jobs].map((job) => job.work_date).sort().at(-1) || anchor || '';
    const month = latest.slice(0, 7).replace('-', '');
    const contactKey = Object.keys(contactNames).find((key) => sameCode(key, group.code)) || group.code;
    const lines: SumitomoLine[] = site.jobs.flatMap((job) => {
      const unpriced = job.base == null;
      const main: SumitomoLine = {
        machine: job.requested_model || '',
        date: shownDay(job.work_date),
        site: job.site_name || '',
        qty: unpriced ? '' : 1,
        unit: unpriced ? '' : machineUnit(models, job.requested_model),
        price: unpriced ? '' : job.base ?? '',
        amount: unpriced ? '' : job.base ?? '',
        note: unpriced ? '単価未入力' : '',
      };
      const extras: SumitomoLine[] = job.extraLines.map((line) => ({
        machine: line.name,
        date: '',
        site: '',
        qty: line.quantity,
        unit: unitOfExtra(line),
        price: line.unit_price,
        amount: line.amount,
        note: '',
      }));
      return [main, ...extras];
    });
    setInvoice({
      name: group.name,
      postal: postalOf(party?.postal_code),
      address: [party?.address1, party?.address2].filter(Boolean).join(' '),
      closeDate: period?.end || '',
      lines: [],
      sumitomo: {
        contact: pickContact(site.jobs) || (contactNames[contactKey] || [])[0] || '',
        quoteNo: `${month}-${String(index + 1).padStart(2, '0')}`,
        jobCode: site.jobCode,
        lines,
      },
    });
  }

  // 請求明細の1件分（本体の行＋付帯売上の行）
  function siteHeading(site: SiteGroup) {
    const span = partyIsSumitomo(detail?.code || '') ? workSpan(site.jobs) : '';
    const withSpan = (text: string) => (span ? `${text}　${span}` : text);
    if (site.jobCode) return withSpan(`工事コード ${site.jobCode}　${site.name}`);
    if (partyIsSumitomo(detail?.code || '')) return withSpan(`工事コード未入力　${site.name}`);
    const codes = [...new Set(site.jobs.map((job) => String(job.client_job_code || '').trim()).filter(Boolean))];
    return codes.length ? `現場：${site.name}　${codes.join('、')}` : `現場：${site.name}`;
  }

  function jobRows(job: BillJob) {
    const hours = job.work_hours == null ? '—' : `${job.work_hours}`;
    const locked = lockedIds.has(job.id);
    const back = `/billing?anchor=${anchor}&close=${close}&code=${encodeURIComponent(detail?.code ?? '')}&mode=${detail?.mode ?? 'flat'}`;
    const fix = `/?job=${encodeURIComponent(job.id)}&date=${job.work_date}&tab=sales&back=${encodeURIComponent(back)}`;
    return [
      <tr key={job.id} className="border-t border-slate-200 align-middle">
        <td className="px-3 py-3 whitespace-nowrap font-black">{formatJapaneseMonthDay(job.work_date)}</td>
        <td className="px-3 py-3 font-bold">{job.requested_model || '機種未入力'}</td>
        <td className="px-3 py-3 whitespace-nowrap font-bold">{timeRange(job)}</td>
        <td className="px-3 py-3 text-right font-bold">1</td>
        <td className="px-3 py-3 font-bold">{machineUnit(models, job.requested_model)}</td>
        <td className="px-3 py-3 text-right font-bold">{hours}</td>
        <td className="px-2 py-2 text-right">
          <input
            key={`${job.id}-${job.base ?? ''}`}
            inputMode="numeric"
            defaultValue={job.base ?? ''}
            placeholder="未入力"
            aria-label="売上単価"
            disabled={locked}
            onBlur={(event) => void saveUnitPrice(job, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
            className={`h-10 w-28 rounded-lg border px-2 text-right font-black disabled:bg-slate-100 ${job.base == null ? 'border-amber-400 bg-amber-50' : 'border-slate-300 bg-white'}`}
          />
        </td>
        <td className="px-3 py-3 font-bold">
          <div>{job.site_name || '現場未入力'}</div>
          {job.client_job_code?.trim() ? <div className="text-[11px] font-black text-slate-500">{job.client_job_code}</div> : null}
        </td>
        <td className="px-3 py-3 text-right whitespace-nowrap font-black">{job.base == null ? '単価未入力' : money(job.base)}</td>
        <td className="sticky right-0 bg-white px-2 py-2 text-center shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.25)]">
          {locked ? (
            <span className="inline-flex min-w-16 flex-col items-center rounded-xl border-2 border-slate-400 px-2 py-1 text-slate-600" title="請求書を出したあとのため、ロックを外すまで変更できません">
              <span className="text-[11px] font-black leading-tight">ロック中</span>
            </span>
          ) : (
            <a
              href={fix}
              title="訂正処理（配車の詳細・売上明細へ）"
              className="inline-flex min-w-16 flex-col items-center rounded-xl border-2 border-teal-700 px-2 py-1 text-teal-800"
            >
              <Pencil className="h-5 w-5" />
              <span className="text-[11px] font-black leading-tight">訂正処理</span>
            </a>
          )}
        </td>
      </tr>,
      ...job.extraLines.map((line, index) => (
        <tr key={`${job.id}-x${index}`} className="bg-amber-50 text-amber-950">
          <td className="px-3 py-1.5" />
          <td className="px-3 py-1.5 font-extrabold" colSpan={2}>
            └ 付帯売上　{line.name}
          </td>
          <td className="px-2 py-1 text-right">
            <input
              key={`${job.id}-q${index}-${line.quantity}`}
              inputMode="decimal"
              defaultValue={line.quantity}
              aria-label="付帯の数量"
              disabled={locked}
              onBlur={(event) => {
                const value = toNumber(event.target.value);
                if (value != null) void saveExtraLine(job, index, { quantity: value });
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
              className="h-9 w-16 rounded-lg border border-amber-300 bg-white px-2 text-right font-bold"
            />
          </td>
          <td className="px-3 py-1.5 font-bold">{unitOfExtra(line)}</td>
          <td className="px-3 py-1.5" />
          <td className="px-2 py-1 text-right">
            <input
              key={`${job.id}-p${index}-${line.unit_price}`}
              inputMode="numeric"
              defaultValue={line.unit_price}
              aria-label="付帯の単価"
              disabled={locked}
              onBlur={(event) => {
                const value = toNumber(event.target.value);
                if (value != null) void saveExtraLine(job, index, { unit_price: value });
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
              className="h-9 w-28 rounded-lg border border-amber-300 bg-white px-2 text-right font-bold"
            />
          </td>
          <td className="px-3 py-1.5" />
          <td className="px-3 py-1.5 text-right whitespace-nowrap font-bold">{money(line.amount)}</td>
          <td className="sticky right-0 bg-amber-50 px-2" />
        </tr>
      )),
    ];
  }

  const detailHead = ['作業日', '商品名', '時間帯（開始〜終了）', '数量', '単位', '時間', '売上単価', '現場名', '金額', '訂正'];

  return (
    <div className={`min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row ${invoice ? 'print:hidden' : ''}`}>
      <AppSidebar active="billing" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">請求・締め集計</h1>
            <p className="text-sm text-slate-500 mt-1">
              取引先の請求締日で期間を切り、キャンセルを除いた配車を得意先ごとに集めます。
            </p>
            {excelHelper === 'missing' ? (
              <p className="mt-3 max-w-3xl rounded-xl border-2 border-slate-800 bg-white px-4 py-3 text-sm font-bold leading-relaxed text-slate-900">
                このパソコンにはExcel受付が入っていないため、簡易表示です。Excelの用紙どおりにするには、
                <a href="/api/invoices/helper" className="mx-1 whitespace-nowrap font-black underline">
                  Excel受付を入れる
                </a>
                を一度だけ行ってください。一度入れたあとは、別の請求書もボタンを押すだけで出ます。「Windows によって PC が保護されました」と出たら、「詳細情報」から実行します。
              </p>
            ) : null}
            {excelHelper === 'stale' ? (
              <p className="mt-3 max-w-3xl rounded-xl border-2 border-amber-500 bg-amber-50 px-4 py-3 text-sm font-bold leading-relaxed text-amber-950">
                2回目以降の請求書が止まるときは、
                <a href="/api/invoices/helper" className="mx-1 font-black underline">
                  Excel受付を入れ直す
                </a>
                を一度押してください。入れ直すと、現場を続けて出せます。
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={anchor.slice(0, 7)}
              onChange={(event) => event.target.value && setAnchor(`${event.target.value}-01`)}
              className="h-14 min-w-52 rounded-2xl border-2 border-slate-400 bg-white px-4 text-xl font-black text-black"
            />
            <select
              value={close}
              onChange={(event) => {
                const next = event.target.value;
                setClose(next);
                if (next === '00') return;
                setDetail((current) => {
                  if (!current) return current;
                  const master = customers.find((customer) => sameCode(customer.code, current.code));
                  return master && isSumitomoCustomer(master.code, master.name) ? null : current;
                });
              }}
              className="h-14 min-w-44 rounded-2xl border-2 border-slate-400 bg-white px-4 text-xl font-black text-black"
            >
              {closes.map((key) => (
                <option key={key} value={key}>
                  {closeLabel(key)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {period && (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm font-extrabold text-slate-700">
              対象期間 {formatJapaneseMonthDay(period.start)} 〜 {formatJapaneseMonthDay(period.end)}　
              {groups.length}社　合計 {money(total)}
            </p>
            {!selected && (
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-extrabold">
                <input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} className="h-4 w-4" />
                未処理だけ表示
              </label>
            )}
          </div>
        )}
        {error && <p className="mb-4 text-sm font-bold text-rose-700">{error}</p>}
        {notice && <p className="mb-4 text-sm font-bold text-teal-800">{notice}</p>}
        {loading && <p className="text-sm font-bold text-slate-500">集計しています...</p>}

        {!loading && groups.length === 0 && !selected && !(close === '00' && customers.some((customer) => isSumitomoCustomer(customer.code, customer.name))) && (
          <section className="bg-white border border-slate-200 rounded-2xl p-6 text-sm font-bold text-slate-500">
            この締め期間に、締日が一致する配車はありません。配車ボードで入力した行が対象です。
          </section>
        )}

        {!selected && close === '00' && customers.some((customer) => isSumitomoCustomer(customer.code, customer.name)) && (
          <section className="mb-6 overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black">住友林業ホームエンジニアリング</h2>
                  <p className="mt-1 max-w-3xl text-sm font-bold leading-relaxed text-slate-600">
                    00日締めです。印刷していない工事は、月をまたいでもここに残ります。20日締めなど、ほかの締日には出しません。印刷済みにすると、その工事は次から出てきません。
                  </p>
                </div>
                <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-extrabold">
                  <input type="checkbox" checked={showPrinted} onChange={(event) => setShowPrinted(event.target.checked)} className="h-4 w-4" />
                  印刷済みも表示
                </label>
              </div>
              <p className="mt-2 text-sm font-extrabold text-slate-700">
                未印刷 {sumitomoLists.open.reduce((sum, group) => sum + group.sites.length, 0)}工事　合計{' '}
                {money(sumitomoLists.open.reduce((sum, group) => sum + group.amount, 0))}
              </p>
            </div>
            {sumitomoLoading && <p className="px-4 py-3 text-sm font-bold text-slate-500">集計しています...</p>}
            {!sumitomoLoading && sumitomoLists.open.every((group) => group.sites.length === 0) && (
              <p className="px-4 py-4 text-sm font-bold text-slate-600">印刷していない工事はありません。</p>
            )}
            {sumitomoLists.open.map((group) => (
              <div key={group.code} className="border-t border-slate-200">
                <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="text-lg font-black leading-tight">{group.name}</div>
                    <div className="mt-1 text-sm font-bold text-slate-600">
                      {group.jobs.length}件　{group.sites.length}工事　
                      <span className="font-black text-slate-900">{amountLabel(group)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetail({ code: group.code, mode: 'site' })}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-extrabold text-slate-800"
                  >
                    工事別の請求明細
                  </button>
                  {outputControls(group, false)}
                </div>
                <ul className="divide-y divide-slate-100 border-t border-slate-100 bg-white">
                  {group.sites.map((site, index) => (
                    <li key={`${site.jobCode}:${site.name}:${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                      {printedBox(group, site, false)}
                      <span
                        className={`w-28 shrink-0 rounded-md px-2 py-1 text-center text-xs font-black tabular-nums ${site.jobCode ? 'bg-slate-800 text-white' : 'bg-amber-100 text-amber-900'}`}
                      >
                        {site.jobCode || 'コード未入力'}
                      </span>
                      <span className="min-w-0 flex-1 basis-44 text-sm font-bold text-slate-900">{site.name}</span>
                      <span className="text-xs font-bold text-slate-500">{workSpan(site.jobs)}</span>
                      <span className="w-24 shrink-0 text-right text-sm font-black tabular-nums text-slate-900">{money(site.amount)}</span>
                      <span className={`shrink-0 text-xs font-black ${confirmed[issueKey(group.code, siteJobKey(site))] ? 'text-teal-800' : 'text-amber-800'}`}>
                        {confirmed[issueKey(group.code, siteJobKey(site))] ? '確認OK' : '未確認'}
                      </span>
                      {sumitomoOutputButton(group, site, index)}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {showPrinted && (
              <div className="border-t border-slate-200 bg-slate-50">
                <p className="px-4 pt-3 text-xs font-black text-slate-500">印刷済みの工事</p>
                {sumitomoLists.printed.every((group) => group.sites.length === 0) ? (
                  <p className="px-4 py-3 text-sm font-bold text-slate-600">印刷済みの工事はありません。</p>
                ) : (
                  sumitomoLists.printed.map((group) => (
                    <ul key={group.code} className="divide-y divide-slate-200">
                      {group.sites.map((site, index) => (
                        <li key={`${site.jobCode}:${site.name}:${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                          {printedBox(group, site, true)}
                          <span className="w-28 shrink-0 rounded-md bg-slate-500 px-2 py-1 text-center text-xs font-black tabular-nums text-white">
                            {site.jobCode || 'コード未入力'}
                          </span>
                          <span className="min-w-0 flex-1 basis-44 text-sm font-bold text-slate-700">{site.name}</span>
                          <span className="text-xs font-bold text-slate-500">{workSpan(site.jobs)}</span>
                          <span className="w-24 shrink-0 text-right text-sm font-black tabular-nums text-slate-700">{money(site.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  ))
                )}
              </div>
            )}
          </section>
        )}

        {selected ? (
          <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-100">
              {bySite(selected) ? (
                <p className="text-xs font-bold text-slate-600">
                  {isSumitomoCustomer(selected.code, selected.name)
                    ? '確認OKを付けた工事から出せます。印刷済みにすると、その工事は次から出てきません。月をまたいだ分も、印刷するまで残ります。'
                    : '確認OKを付けた現場から出せます。全部付くと、まとめて出せます。'}
                </p>
              ) : detail?.mode === 'site' ? (
                <p className="text-xs font-bold text-slate-600">確認OKを付けた現場から、その現場の請求書を出せます。</p>
              ) : (
                confirmControl(selected, unitsOf(selected)[0])
              )}
              {outputControls(selected, true, 'detail', detail?.mode === 'site' && !bySite(selected))}
              {invoiceTemplateFor(selected.name, selected.code) && (excelHelper === 'missing' || excelHelper === 'stale') ? (
                <a href="/api/invoices/helper" className="text-xs font-black text-slate-900 underline">
                  {excelHelper === 'stale' ? 'Excel受付を入れ直す' : 'Excel受付を入れる（このパソコンで一度だけ）'}
                </a>
              ) : null}
              <button type="button" onClick={() => setDetail(null)} className="h-9 px-3 rounded-lg border border-slate-300 text-sm font-extrabold">
                得意先一覧
              </button>
            </div>
            <div className="px-4 py-3">
              <h2 className="text-xl font-extrabold">{selected.name}</h2>
              {selected.address && <p className="text-sm font-bold text-slate-600">{selected.address}</p>}
              <p className="text-sm font-bold text-slate-500">
                {isSumitomoCustomer(selected.code, selected.name) ? '工事コード別の請求' : isPerSiteTemplate(selected.name, selected.code) || detail?.mode === 'site' ? '現場別の請求' : '請求明細'}　{selected.jobs.length}件　{amountLabel(selected)}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-base">
                <thead>
                  <tr className="bg-slate-800 text-left text-sm text-white">
                    {detailHead.map((label, index) => (
                      <th
                        key={label}
                        className={`px-3 py-2 font-extrabold whitespace-nowrap ${index === 9 ? 'sticky right-0 bg-slate-800 text-center' : ''} ${[3, 5, 6, 8].includes(index) ? 'text-right' : ''}`}
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {detail?.mode === 'site' || isPerSiteTemplate(selected.name, selected.code)
                    ? selected.sites.map((site, index) => (
                        <React.Fragment key={`${site.jobCode}:${site.name}:${index}`}>
                          <tr className="border-t-2 border-slate-300 bg-slate-100">
                            <td colSpan={8} className="px-3 py-2 font-black">
                              {isSumitomoCustomer(selected.code, selected.name) ? printedBox(selected, site, false) : null}
                              {bySite(selected) || detail?.mode === 'site' ? confirmControl(selected, siteUnit(selected, site, index)) : null}
                              {siteOutputButtons(selected, site)}
                              {sumitomoOutputButton(selected, site, index)}
                              {detail?.mode === 'site' ? plainSiteOutput(selected, site) : null}
                              {lockByUnit(selected) && !isSumitomoCustomer(selected.code, selected.name)
                                ? unitUnlockButton(selected, siteUnit(selected, site, index))
                                : null}
                              {siteHeading(site)}
                              {staffSelect(selected, site)}
                              {(bySite(selected) || detail?.mode === 'site') && !isSumitomoCustomer(selected.code, selected.name) ? (
                                <span className="ml-2">{issueBadge(selected.code, siteJobKey(site))}</span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap font-black">小計 {money(site.amount)}</td>
                            <td className="sticky right-0 bg-slate-100" />
                          </tr>
                          {site.jobs.flatMap((job) => jobRows(job))}
                        </React.Fragment>
                      ))
                    : selected.jobs.flatMap((job) => jobRows(job))}
                </tbody>
                <tfoot>
                  <tr className="border-t-4 border-slate-800 bg-slate-50">
                    <td colSpan={8} className="px-3 py-4 text-right text-lg font-black">
                      累計金額（{selected.jobs.length}件
                      {selected.jobs.some((job) => job.extraTotal) &&
                        `／うち付帯売上 ${money(selected.jobs.reduce((sum, job) => sum + job.extraTotal, 0))}`}
                      ）
                    </td>
                    <td className="px-3 py-4 text-right whitespace-nowrap text-2xl font-black">{money(selected.amount)}</td>
                    <td className="sticky right-0 bg-slate-50" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        ) : (
          <div className="space-y-3">
            {onlyOpen && groups.every((group) => (bySite(group) ? group.sites.every((site) => isIssued(group.code, siteJobKey(site))) : isIssued(group.code, ''))) && groups.length > 0 && (
              <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm font-bold text-slate-600">
                この締めの請求書は、すべて出し終わっています。
              </p>
            )}
            {groups
              .filter((group) =>
                !onlyOpen
                  ? true
                  : bySite(group)
                    ? group.sites.some((site) => !isIssued(group.code, siteJobKey(site)))
                    : !isIssued(group.code, '')
              )
              .map((group) => (
              <section key={group.code} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex flex-wrap items-center gap-2 text-lg font-black leading-tight">
                      {group.name}
                      {!bySite(group) ? issueBadge(group.code, '') : null}
                    </div>
                    {group.address && <div className="mt-0.5 text-xs font-bold text-slate-500">{group.address}</div>}
                    <div className="mt-1 text-sm font-bold text-slate-600">
                      {group.jobs.length}件
                      {isSumitomoCustomer(group.code, group.name) ? `　${group.sites.length}工事` : ''}
                      {isPerSiteTemplate(group.name, group.code) ? `　${group.sites.length}現場` : ''}　
                      <span className="font-black text-slate-900">{amountLabel(group)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDetail({ code: group.code, mode: bySite(group) ? 'site' : 'flat' })}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-extrabold text-slate-800 hover:bg-slate-50"
                    >
                      {isSumitomoCustomer(group.code, group.name) ? '工事別の請求明細' : isPerSiteTemplate(group.name, group.code) ? '現場別の請求明細' : '請求明細'}
                    </button>
                    {!bySite(group) && (
                      <button
                        type="button"
                        onClick={() => setDetail({ code: group.code, mode: 'site' })}
                        className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-extrabold text-slate-800 hover:bg-slate-50"
                      >
                        現場別請求明細
                      </button>
                    )}
                    {outputControls(group, true)}
                  </div>
                </div>
                {isPerSiteTemplate(group.name, group.code) && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-200 bg-slate-50">
                    {group.sites.map((site, index) => {
                      const done = isIssued(group.code, siteJobKey(site));
                      if (onlyOpen && done) return null;
                      return (
                        <li key={`${site.name}:${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                          <span className="min-w-0 flex-1 basis-44 text-sm font-bold text-slate-900">{site.name}</span>
                          {staffSelect(group, site)}
                          <span className="w-24 shrink-0 text-right text-sm font-black tabular-nums text-slate-900">{money(site.amount)}</span>
                          {issueBadge(group.code, siteJobKey(site)) ? (
                            <span className="flex w-full shrink-0 items-center sm:w-44">{issueBadge(group.code, siteJobKey(site))}</span>
                          ) : (
                            <span className="hidden w-44 shrink-0 sm:block" />
                          )}
                          <span className={`shrink-0 text-xs font-black ${confirmed[issueKey(group.code, siteJobKey(site))] ? 'text-teal-800' : 'text-amber-800'}`}>
                            {confirmed[issueKey(group.code, siteJobKey(site))] ? '確認OK' : '未確認'}
                          </span>
                          {lockByUnit(group) ? unitUnlockButton(group, unitFor(group, site)!) : null}
                          {siteOutputButtons(group, site)}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {isSumitomoCustomer(group.code, group.name) && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-200 bg-slate-50">
                    {group.sites.map((site, index) => {
                      const done = isIssued(group.code, siteJobKey(site));
                      if (onlyOpen && done) return null;
                      return (
                        <li key={`${site.jobCode}:${site.name}:${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                          <span
                            className={`w-28 shrink-0 rounded-md px-2 py-1 text-center text-xs font-black tabular-nums ${site.jobCode ? 'bg-slate-800 text-white' : 'bg-amber-100 text-amber-900'}`}
                          >
                            {site.jobCode || 'コード未入力'}
                          </span>
                          <span className="min-w-0 flex-1 basis-44 text-sm font-bold text-slate-900">{site.name}</span>
                          <span className="w-24 shrink-0 text-right text-sm font-black tabular-nums text-slate-900">{money(site.amount)}</span>
                          {issueBadge(group.code, siteJobKey(site)) ? (
                            <span className="flex w-full shrink-0 items-center sm:w-44">{issueBadge(group.code, siteJobKey(site))}</span>
                          ) : (
                            <span className="hidden w-44 shrink-0 sm:block" />
                          )}
                          <span className={`shrink-0 text-xs font-black ${confirmed[issueKey(group.code, siteJobKey(site))] ? 'text-teal-800' : 'text-amber-800'}`}>
                            {confirmed[issueKey(group.code, siteJobKey(site))] ? '確認OK' : '未確認'}
                          </span>
                          {sumitomoOutputButton(group, site, index)}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
        {!loading && skipped > 0 && (
          <p className="mt-4 text-xs font-bold text-slate-500">
            締日が違う、または得意先コードが空の配車 {skipped}件は、この締めに含めていません。
          </p>
        )}
      </main>
      {sheet && (
        <TemplateInvoice
          layouts={sheet.layouts}
          excelPdf={sheet.excelPdf}
          excelNote={sheet.excelNote}
          title={sheet.title}
          gmail={sheet.gmail}
          onClose={() => {
            setSheet(null);
            if (bundleRest.current.length) {
              clearBundle();
              setNotice('続きの請求書は、もう一度「まとめて請求書を出す」から出せます。');
            }
          }}
          onPrint={() => void markIssued('print')}
          onMail={() => void markIssued('mail')}
          onNext={bundleNext ?? undefined}
        />
      )}
      {invoice && (
        <InvoicePreview
          customer={{ name: invoice.name, postal: invoice.postal, address: invoice.address, closeDate: invoice.closeDate }}
          lines={invoice.lines}
          sumitomo={invoice.sumitomo}
          progress={bundleLead}
          onClose={() => {
            setInvoice(null);
            if (bundleRest.current.length) {
              clearBundle();
              setNotice('続きの請求書は、もう一度「まとめて請求書を出す」から出せます。');
            } else {
              setBundleLead('');
            }
          }}
          onPrint={() => void markIssued('print')}
          onShare={() => void markIssued('mail')}
          onNext={bundleNext ?? undefined}
        />
      )}
    </div>
  );
}
