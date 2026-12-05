'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import AppSidebar from '@/components/app-sidebar';
import { formatJapaneseMonthDay, getTodayIso } from '@/lib/crane-utils';
import { getDefaultCompanyId, supabase } from '@/lib/supabase';

type Job = {
  id: string;
  work_date: string;
  customer_name: string | null;
  site_name: string | null;
  requested_model: string | null;
  supplier_code: string | null;
  supplier_name: string | null;
  purchase_amount?: number | string | null;
  is_cancelled: boolean | null;
};

type Row = {
  id: string;
  work_date: string;
  customer_name: string;
  site_name: string;
  model: string;
  supplierKey: string;
  supplierCode: string;
  supplierName: string;
  purchase_amount: number | null;
  extras: Extra[];
};

type Extra = {
  item_name: string;
  quantity: number;
  unit: string;
  unit_price: number;
};

const extraSum = (extras: Extra[]) => extras.reduce((total, e) => total + Number(e.quantity || 0) * Number(e.unit_price || 0), 0);

type Check = {
  supplier_key: string;
  supplier_code: string;
  supplier_name: string;
  invoice_total: number | null;
  confirmed: boolean;
};

type Group = {
  key: string;
  code: string;
  name: string;
  rows: Row[];
  sum: number;
  missing: number;
};

const money = (value: number) => `¥${Math.round(value).toLocaleString('ja-JP')}`;

function monthRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const last = new Date(year, monthNumber, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}` };
}

function shiftMonth(month: string, delta: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function asAmount(value: unknown): number | null {
  if (value == null || value === '') return null;
  const amount = typeof value === 'number' ? value : Number(String(value).trim().replace(/,/g, ''));
  return Number.isFinite(amount) ? amount : null;
}

function supplierKeyOf(code: string, name: string) {
  return code || `name:${name}`;
}

function totalsOf(rows: Row[]) {
  let sum = 0;
  let missing = 0;
  for (const row of rows) {
    if (row.purchase_amount == null) missing += 1;
    else sum += row.purchase_amount;
    sum += extraSum(row.extras);
  }
  return { sum, missing };
}

function amountsMatch(sum: number, missing: number, invoiceTotal: number | null) {
  return invoiceTotal != null && missing === 0 && Math.round(invoiceTotal) === Math.round(sum);
}

function diffText(sum: number, invoiceTotal: number | null) {
  if (invoiceTotal == null) return '総額を入れてください';
  const diff = Math.round(invoiceTotal - sum);
  if (diff === 0) return '一致';
  if (diff > 0) return `請求書が ${money(diff)} 多い`;
  return `入力が ${money(-diff)} 多い`;
}

function isMissingTable(message: string) {
  return /supplier_invoice_checks|schema cache|does not exist|relation/i.test(message);
}

const TABLE_HINT = '照合の記録を保存するには、Supabaseで supabase/supplier_invoice_checks.sql を実行してください。';
const AMOUNT_HINT = '仕入金額を保存するには、Supabaseで supabase/dispatch_purchase.sql を実行してください。';

export default function PayablesClient() {
  const [companyId, setCompanyId] = useState('');
  const [month, setMonth] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [invoiceDraft, setInvoiceDraft] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tableReady, setTableReady] = useState(true);
  const rowsRef = useRef(rows);
  const checksRef = useRef(checks);
  const savedAmounts = useRef(new Map<string, number | null>());
  const writes = useRef(new Map<string, Promise<unknown>>());

  function enqueue(key: string, task: () => Promise<void>) {
    const previous = writes.current.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    writes.current.set(key, run);
    return run;
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('month') || '';
    // 初期描画で今日の日付を読むと事前レンダリングが止まるため、月は描画後に決める。
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 売上集計と同じく、クライアントの日付で月を決める
    setMonth(/^\d{4}-\d{2}$/.test(requested) ? requested : getTodayIso().slice(0, 7));
    getDefaultCompanyId()
      .then(setCompanyId)
      .catch((err: Error) => {
        setError(err.message);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!companyId || !month) return;
    let cancelled = false;
    const { start, end } = monthRange(month);
    (async () => {
      const res = await supabase
        .from('dispatches')
        .select('id, work_date, customer_name, site_name, requested_model, supplier_code, supplier_name, purchase_amount, is_cancelled')
        .eq('company_id', companyId)
        .gte('work_date', start)
        .lte('work_date', end)
        .order('work_date', { ascending: true });
      if (cancelled) return;
      if (res.error) {
        setError(/purchase_amount/i.test(res.error.message) ? AMOUNT_HINT : res.error.message);
        setRows([]);
        setChecks({});
        setLoading(false);
        return;
      }
      const nextRows: Row[] = ((res.data ?? []) as Job[])
        .filter((job) => !job.is_cancelled)
        .map((job) => {
          const supplierCode = String(job.supplier_code || '').trim();
          const supplierName = String(job.supplier_name || '').trim();
          return {
            id: job.id,
            work_date: job.work_date,
            customer_name: String(job.customer_name || '').trim(),
            site_name: String(job.site_name || '').trim(),
            model: String(job.requested_model || '').trim(),
            supplierKey: supplierKeyOf(supplierCode, supplierName),
            supplierCode,
            supplierName,
            purchase_amount: asAmount(job.purchase_amount),
            extras: [] as Extra[],
          };
        })
        .filter((row) => row.supplierCode || row.supplierName);
      // 支払付帯明細（表が無い場合は付帯なしとして扱う）
      const byDispatch = new Map<string, Extra[]>();
      for (let i = 0; i < nextRows.length; i += 100) {
        const ids = nextRows.slice(i, i + 100).map((row) => row.id);
        const extraRes = await supabase
          .from('dispatch_purchase_extras')
          .select('dispatch_id, item_name, quantity, unit, unit_price, sort_order')
          .in('dispatch_id', ids)
          .order('sort_order', { ascending: true });
        if (extraRes.error) break;
        for (const item of extraRes.data ?? []) {
          const list = byDispatch.get(item.dispatch_id) ?? [];
          list.push({
            item_name: String(item.item_name || ''),
            quantity: Number(item.quantity ?? 1),
            unit: String(item.unit || ''),
            unit_price: Number(item.unit_price ?? 0),
          });
          byDispatch.set(item.dispatch_id, list);
        }
      }
      for (const row of nextRows) row.extras = byDispatch.get(row.id) ?? [];
      if (cancelled) return;
      const saved = new Map<string, number | null>();
      for (const row of nextRows) saved.set(row.id, row.purchase_amount);
      savedAmounts.current = saved;
      rowsRef.current = nextRows;

      const checkRes = await supabase
        .from('supplier_invoice_checks')
        .select('supplier_key, supplier_code, supplier_name, invoice_total, confirmed')
        .eq('company_id', companyId)
        .eq('month_start', start);
      if (cancelled) return;
      const nextChecks: Record<string, Check> = {};
      const drafts: Record<string, string> = {};
      if (checkRes.error) {
        setTableReady(false);
        setError(isMissingTable(checkRes.error.message) ? TABLE_HINT : checkRes.error.message);
      } else {
        setTableReady(true);
        setError('');
        for (const item of checkRes.data ?? []) {
          const key = String(item.supplier_key || '');
          if (!key) continue;
          const invoiceTotal = asAmount(item.invoice_total);
          nextChecks[key] = {
            supplier_key: key,
            supplier_code: String(item.supplier_code || ''),
            supplier_name: String(item.supplier_name || ''),
            invoice_total: invoiceTotal,
            confirmed: Boolean(item.confirmed),
          };
          drafts[key] = invoiceTotal == null ? '' : String(invoiceTotal);
        }
      }
      checksRef.current = nextChecks;
      setRows(nextRows);
      setChecks(nextChecks);
      setInvoiceDraft(drafts);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, month]);

  function chooseMonth(next: string) {
    setLoading(true);
    setOpen(null);
    setMonth(next);
    const url = new URL(window.location.href);
    url.searchParams.set('month', next);
    window.history.replaceState(null, '', url);
  }

  const groups = useMemo(() => {
    const bucket = new Map<string, Group>();
    for (const row of rows) {
      const group = bucket.get(row.supplierKey) ?? {
        key: row.supplierKey,
        code: row.supplierCode,
        name: row.supplierName || '仕入先名未入力',
        rows: [],
        sum: 0,
        missing: 0,
      };
      group.rows.push(row);
      if (!group.code && row.supplierCode) group.code = row.supplierCode;
      if (row.supplierName) group.name = row.supplierName;
      bucket.set(row.supplierKey, group);
    }
    const list = [...bucket.values()];
    for (const group of list) {
      const totals = totalsOf(group.rows);
      group.sum = totals.sum;
      group.missing = totals.missing;
    }
    list.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    return list;
  }, [rows]);

  const summary = useMemo(() => {
    let confirmed = 0;
    for (const group of groups) {
      const invoiceTotal = asAmount(invoiceDraft[group.key] ?? '');
      const stored = checks[group.key];
      if (stored?.confirmed && amountsMatch(group.sum, group.missing, invoiceTotal)) confirmed += 1;
    }
    return {
      suppliers: groups.length,
      sum: groups.reduce((total, group) => total + group.sum, 0),
      confirmed,
    };
  }, [groups, checks, invoiceDraft]);

  async function writeCheck(group: Group, invoiceTotal: number | null, confirmed?: boolean) {
    if (!tableReady) {
      setError(TABLE_HINT);
      return;
    }
    const payload: {
      company_id: string;
      month_start: string;
      supplier_key: string;
      supplier_code: string;
      supplier_name: string;
      invoice_total: number | null;
      updated_at: string;
      confirmed?: boolean;
      confirmed_at?: string | null;
    } = {
      company_id: companyId,
      month_start: `${month}-01`,
      supplier_key: group.key,
      supplier_code: group.code,
      supplier_name: group.name,
      invoice_total: invoiceTotal,
      updated_at: new Date().toISOString(),
    };
    if (confirmed !== undefined) {
      payload.confirmed = confirmed;
      payload.confirmed_at = confirmed ? new Date().toISOString() : null;
    }
    const res = await supabase.from('supplier_invoice_checks').upsert(payload, { onConflict: 'company_id,month_start,supplier_key' });
    if (res.error) {
      setError(isMissingTable(res.error.message) ? TABLE_HINT : res.error.message);
      if (isMissingTable(res.error.message)) setTableReady(false);
      return;
    }
    setChecks((current) => {
      const merged = {
        ...current,
        [group.key]: {
          supplier_key: group.key,
          supplier_code: group.code,
          supplier_name: group.name,
          invoice_total: invoiceTotal,
          confirmed: confirmed !== undefined ? confirmed : (current[group.key]?.confirmed ?? false),
        },
      };
      checksRef.current = merged;
      return merged;
    });
    setError('');
  }

  function saveCheck(group: Group, invoiceTotal: number | null, confirmed: boolean) {
    return enqueue(group.key, () => writeCheck(group, invoiceTotal, confirmed));
  }

  async function saveInvoice(group: Group, raw: string) {
    const invoiceTotal = asAmount(raw);
    const { sum, missing } = totalsOf(rowsRef.current.filter((row) => row.supplierKey === group.key));
    const stored = checksRef.current[group.key];
    const stillConfirmed = Boolean(stored?.confirmed) && amountsMatch(sum, missing, invoiceTotal);
    if (!stored && invoiceTotal == null) return;
    if (stored && stored.invoice_total === invoiceTotal && stored.confirmed === stillConfirmed) return;
    await enqueue(group.key, async () => {
      await writeCheck(group, invoiceTotal);
      if (stored?.confirmed && !amountsMatch(sum, missing, invoiceTotal)) await writeCheck(group, invoiceTotal, false);
    });
  }

  // 請求書の総額が未入力で、配車の仕入金額がすべて入っている仕入先は、その合計を入れた状態で見せる
  function draftOf(group: Group) {
    const typed = invoiceDraft[group.key];
    if (typed !== undefined) return typed;
    if (checks[group.key]) return '';
    return group.missing === 0 && group.sum > 0 ? String(Math.round(group.sum)) : '';
  }

  async function saveConfirmed(group: Group, confirmed: boolean) {
    const invoiceTotal = asAmount(draftOf(group));
    if (confirmed && !amountsMatch(group.sum, group.missing, invoiceTotal)) return;
    await saveCheck(group, invoiceTotal, confirmed);
  }

  function editExtras(rowId: string, lines: Extra[]) {
    const next = rowsRef.current.map((item) => (item.id === rowId ? { ...item, extras: lines } : item));
    rowsRef.current = next;
    setRows(next);
  }

  // 付帯明細の保存（配車の詳細の「支払付帯明細」と同じ表）
  async function persistExtras(rowId: string) {
    const row = rowsRef.current.find((item) => item.id === rowId);
    if (!row) return;
    const lines = row.extras.filter((e) => e.item_name.trim() !== '' || Number(e.unit_price || 0) !== 0);
    await enqueue(`extras:${rowId}`, async () => {
      const removed = await supabase.from('dispatch_purchase_extras').delete().eq('dispatch_id', rowId).eq('company_id', companyId);
      if (removed.error) {
        setError(removed.error.message);
        return;
      }
      if (lines.length > 0) {
        const added = await supabase.from('dispatch_purchase_extras').insert(
          lines.map((e, idx) => ({
            company_id: companyId,
            dispatch_id: rowId,
            item_name: e.item_name,
            quantity: Number(e.quantity || 0),
            unit: e.unit,
            unit_price: Number(e.unit_price || 0),
            amount: Number(e.quantity || 0) * Number(e.unit_price || 0),
            notes: '',
            sort_order: idx,
          }))
        );
        if (added.error) {
          setError(added.error.message);
          return;
        }
      }
      setError('');
    });
    const stored = checksRef.current[row.supplierKey];
    if (!stored?.confirmed) return;
    const siblings = rowsRef.current.filter((item) => item.supplierKey === row.supplierKey);
    const { sum, missing } = totalsOf(siblings);
    if (amountsMatch(sum, missing, stored.invoice_total)) return;
    const group = groups.find((item) => item.key === row.supplierKey);
    if (!group) return;
    await saveCheck({ ...group, rows: siblings, sum, missing }, stored.invoice_total, false);
  }

  async function saveAmount(row: Row, raw: string) {
    const amount = asAmount(raw);
    if (savedAmounts.current.get(row.id) === amount) return;
    const res = await supabase.from('dispatches').update({ purchase_amount: amount }).eq('id', row.id).eq('company_id', companyId);
    if (res.error) {
      setError(/purchase_amount/i.test(res.error.message) ? AMOUNT_HINT : res.error.message);
      const previous = savedAmounts.current.get(row.id) ?? null;
      const reverted = rowsRef.current.map((item) => (item.id === row.id ? { ...item, purchase_amount: previous } : item));
      rowsRef.current = reverted;
      setRows(reverted);
      return;
    }
    savedAmounts.current.set(row.id, amount);
    const nextRows = rowsRef.current.map((item) => (item.id === row.id ? { ...item, purchase_amount: amount } : item));
    rowsRef.current = nextRows;
    setRows(nextRows);
    setError('');
    const stored = checksRef.current[row.supplierKey];
    if (!stored?.confirmed) return;
    const siblings = nextRows.filter((item) => item.supplierKey === row.supplierKey);
    const { sum, missing } = totalsOf(siblings);
    if (amountsMatch(sum, missing, stored.invoice_total)) return;
    const group = groups.find((item) => item.key === row.supplierKey);
    if (!group) return;
    await saveCheck({ ...group, rows: siblings, sum, missing }, stored.invoice_total, false);
  }

  const th = 'border border-slate-500 px-3 py-2 font-extrabold whitespace-nowrap text-sm';
  const td = 'border border-slate-300 px-3 py-2.5';

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row">
      <AppSidebar active="payables" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">庸車支払の照合</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              月に1回、仕入先から来た請求書の税抜総額と、配車に入っている仕入金額の合計を照らします。残業や高速などの内訳は、届いた請求書を残して管理します。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => month && chooseMonth(shiftMonth(month, -1))} className="h-14 w-14 rounded-2xl border-2 border-slate-400 bg-white text-xl font-black">
              ◀
            </button>
            <input
              type="month"
              value={month}
              onChange={(event) => event.target.value && chooseMonth(event.target.value)}
              className="h-14 min-w-44 rounded-2xl border-2 border-slate-400 bg-white px-4 text-xl font-black text-black"
            />
            <button type="button" onClick={() => month && chooseMonth(shiftMonth(month, 1))} className="h-14 w-14 rounded-2xl border-2 border-slate-400 bg-white text-xl font-black">
              ▶
            </button>
          </div>
        </div>

        {error && <p className="mb-3 rounded-xl bg-rose-50 px-4 py-2 text-sm font-bold text-rose-800">{error}</p>}

        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[
            { label: '仕入先', value: `${summary.suppliers}社`, sub: 'この月の庸車' },
            { label: '入力合計（税抜）', value: money(summary.sum), sub: '配車の仕入金額' },
            { label: '確認済み', value: `${summary.confirmed} / ${summary.suppliers}社`, sub: summary.suppliers > 0 && summary.confirmed === summary.suppliers ? 'この月は確認が終わっています' : '総額が一致した仕入先' },
          ].map((card) => (
            <div key={card.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-sm font-extrabold text-slate-600">{card.label}</div>
              <div className="mt-1 text-2xl font-black text-black">{card.value}</div>
              <div className="text-xs font-bold text-slate-600">{card.sub}</div>
            </div>
          ))}
        </div>

        {loading && <p className="text-sm font-bold text-slate-600">集計しています...</p>}

        {!loading && !error && groups.length === 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm font-bold text-slate-600">この月の庸車はありません。</section>
        )}

        <div className="space-y-3">
          {groups.map((group) => {
            const draft = draftOf(group);
            const invoiceTotal = asAmount(draft);
            const matched = amountsMatch(group.sum, group.missing, invoiceTotal);
            const confirmed = Boolean(checks[group.key]?.confirmed) && matched;
            const isOpen = open === group.key;
            const status = confirmed ? '確認済み' : group.missing > 0 ? `未入力 ${group.missing}件` : invoiceTotal == null ? '総額未入力' : matched ? '金額一致・未確認' : '差額あり';
            const statusClass = confirmed ? 'bg-teal-100 text-teal-900' : 'bg-amber-100 text-amber-950';
            return (
              <section key={group.key} className={`rounded-2xl border bg-white shadow-sm ${confirmed ? 'border-teal-300' : 'border-slate-200'}`}>
                <div className="grid grid-cols-2 items-end gap-3 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_10rem_11rem_8.5rem_10rem]">
                  <div className="col-span-2 min-w-0 lg:col-span-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-black">{group.name}</h2>
                      <span className={`rounded-lg px-2 py-0.5 text-xs font-black ${statusClass}`}>{status}</span>
                    </div>
                    <p className="text-xs font-bold text-slate-600">
                      {group.rows.length}件　入力合計 {money(group.sum)}
                      {group.code ? `　コード ${group.code}` : ''}
                    </p>
                  </div>
                  <label className="block text-xs font-bold text-slate-600">
                    請求書の総額（税抜）
                    <input
                      inputMode="numeric"
                      value={draft}
                      onChange={(event) => setInvoiceDraft((current) => ({ ...current, [group.key]: event.target.value }))}
                      onBlur={(event) => void saveInvoice(group, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur();
                      }}
                      placeholder="例: 480000"
                      className="mt-1 block h-11 w-full min-w-0 rounded-xl border border-slate-300 px-3 text-right text-base font-black text-black"
                    />
                  </label>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-600">差額</div>
                    <div className={`text-sm font-black ${matched ? 'text-teal-800' : 'text-amber-900'}`}>{diffText(group.sum, invoiceTotal)}</div>
                  </div>
                  <label className={`flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-black ${matched ? 'border-teal-700 text-teal-900' : 'border-slate-200 text-slate-400'}`}>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={!matched}
                      onChange={(event) => void saveConfirmed(group, event.target.checked)}
                      className="h-5 w-5"
                    />
                    確認済み
                  </label>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : group.key)}
                    className="h-11 w-full whitespace-nowrap rounded-xl border border-slate-300 px-3 text-sm font-black"
                  >
                    {group.missing > 0 ? `未入力 ${group.missing}件を直す` : isOpen ? '明細を閉じる' : '明細'}
                  </button>
                </div>
                {isOpen && (
                  <div className="overflow-x-auto border-t border-slate-200">
                    <table className="w-full min-w-[760px] border-collapse text-sm">
                      <thead>
                        <tr className="bg-slate-800 text-left text-white">
                          <th className={th}>作業日</th>
                          <th className={th}>得意先</th>
                          <th className={th}>現場</th>
                          <th className={th}>機種</th>
                          <th className={`${th} text-right`}>基本の仕入金額（税抜）</th>
                          <th className={th}>配車</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.rows.map((row) => {
                          const back = `/payables?month=${month}`;
                          const href = `/?job=${encodeURIComponent(row.id)}&date=${row.work_date}&tab=hire&back=${encodeURIComponent(back)}`;
                          return (
                          <React.Fragment key={row.id}>
                            <tr className="bg-white">
                              <td className={`${td} whitespace-nowrap font-black`}>{formatJapaneseMonthDay(row.work_date)}</td>
                              <td className={`${td} font-bold`}>{row.customer_name || '—'}</td>
                              <td className={`${td} font-bold`}>{row.site_name || '現場未入力'}</td>
                              <td className={`${td} font-bold`}>{row.model || '機種未入力'}</td>
                              <td className={`${td} text-right`}>
                                <input
                                  inputMode="numeric"
                                  value={row.purchase_amount ?? ''}
                                  onChange={(event) => {
                                    const raw = event.target.value;
                                    if (raw !== '' && asAmount(raw) == null) return;
                                    const amount = raw === '' ? null : asAmount(raw);
                                    const next = rowsRef.current.map((item) => (item.id === row.id ? { ...item, purchase_amount: amount } : item));
                                    rowsRef.current = next;
                                    setRows(next);
                                  }}
                                  onBlur={(event) => void saveAmount(row, event.target.value)}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') event.currentTarget.blur();
                                  }}
                                  placeholder="未入力"
                                  className={`h-10 w-32 rounded-lg border px-2 text-right font-black ${row.purchase_amount == null ? 'border-amber-400 bg-amber-50' : 'border-slate-300'}`}
                                />
                              </td>
                              <td className={td}>
                                <a href={href} className="font-black text-teal-800 underline">
                                  開く
                                </a>
                              </td>
                            </tr>
                            <tr className="bg-slate-50">
                              <td colSpan={6} className="border border-slate-300 px-3 py-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-extrabold text-slate-700">
                                    支払付帯（残業・鉄板・高速代など）　この配車の支払合計 {money((row.purchase_amount ?? 0) + extraSum(row.extras))}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => editExtras(row.id, [...row.extras, { item_name: '', quantity: 1, unit: '', unit_price: 0 }])}
                                    className="text-xs font-bold text-teal-700 hover:underline"
                                  >
                                    + 付帯を追加
                                  </button>
                                </div>
                                {row.extras.map((line, i) => {
                                  const update = (patch: Partial<Extra>) =>
                                    editExtras(row.id, row.extras.map((item, idx) => (idx === i ? { ...item, ...patch } : item)));
                                  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
                                    if (event.key === 'Enter') event.currentTarget.blur();
                                  };
                                  const field = 'h-9 min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-sm font-bold';
                                  return (
                                    <div key={i} className="mt-2 grid grid-cols-[minmax(0,1fr)_4.5rem_4rem_6.5rem_7rem_2rem] items-center gap-2">
                                      <input
                                        value={line.item_name}
                                        placeholder="項目名（例: 残業代）"
                                        onChange={(event) => update({ item_name: event.target.value })}
                                        onBlur={() => void persistExtras(row.id)}
                                        onKeyDown={onKey}
                                        className={field}
                                      />
                                      <input
                                        type="number"
                                        value={line.quantity}
                                        placeholder="数量"
                                        onChange={(event) => update({ quantity: Number(event.target.value) })}
                                        onBlur={() => void persistExtras(row.id)}
                                        onKeyDown={onKey}
                                        className={`${field} text-right`}
                                      />
                                      <input
                                        value={line.unit}
                                        placeholder="単位"
                                        onChange={(event) => update({ unit: event.target.value })}
                                        onBlur={() => void persistExtras(row.id)}
                                        onKeyDown={onKey}
                                        className={`${field} text-center`}
                                      />
                                      <input
                                        type="number"
                                        value={line.unit_price || ''}
                                        placeholder="単価"
                                        onChange={(event) => update({ unit_price: Number(event.target.value) })}
                                        onBlur={() => void persistExtras(row.id)}
                                        onKeyDown={onKey}
                                        className={`${field} text-right`}
                                      />
                                      <div className="text-right text-sm font-extrabold">
                                        {money(Number(line.quantity || 0) * Number(line.unit_price || 0))}
                                      </div>
                                      <button
                                        type="button"
                                        aria-label="付帯を削除"
                                        onClick={() => {
                                          editExtras(row.id, row.extras.filter((_, idx) => idx !== i));
                                          void persistExtras(row.id);
                                        }}
                                        className="text-lg font-black text-rose-600"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  );
                                })}
                              </td>
                            </tr>
                          </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </main>
    </div>
  );
}
