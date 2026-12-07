'use client';

import { useEffect, useMemo, useState } from 'react';
import AppSidebar from '@/components/app-sidebar';
import SalesTrend from '@/components/sales-trend';
import { formatJapaneseMonthDay, getTodayIso } from '@/lib/crane-utils';
import { finitePrice, rememberedUnitPrices, resolveBasePrice, type ModelPrice } from '@/lib/sales-price';
import { splitSales } from '@/lib/sales-split';
import { getDefaultCompanyId, supabase } from '@/lib/supabase';

type Job = {
  id: string;
  work_date: string;
  customer_code: string | null;
  customer_name: string | null;
  site_name: string | null;
  requested_model: string | null;
  shift_type?: string | null;
  supplier_name: string | null;
  operator_name: string | null;
  unit_price: number | null;
  total_sales_amount: number | null;
  purchase_amount?: number | null;
  is_cancelled: boolean | null;
  is_day_off?: boolean | null;
};
type Extra = { name: string; amount: number };
type Row = Job & { base: number | null; extras: Extra[]; extraTotal: number; amount: number };
type Group = { key: string; name: string; rows: Row[]; sales: number; extra: number; cost: number; costMissing: number; unpriced: number };
type View = 'customer' | 'supplier' | 'model' | 'trend';

const money = (v: number) => `¥${Math.round(v).toLocaleString('ja-JP')}`;


function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}` };
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function loadSalesRows(companyId: string, start: string, end: string): Promise<{ rows: Row[]; error: string }> {
  const from = start <= end ? start : end;
  const to = start <= end ? end : start;
  const res = await supabase
    .from('dispatches')
    .select('*')
    .eq('company_id', companyId)
    .gte('work_date', from)
    .lte('work_date', to)
    .order('work_date', { ascending: true });
  if (res.error) return { rows: [], error: res.error.message };
  const jobs = ((res.data ?? []) as Job[]).filter((job) => !job.is_cancelled && !job.is_day_off);
  const modelRes = await supabase
    .from('machine_models')
    .select('name, standard_price_a, night_standard_price')
    .eq('company_id', companyId);
  const models = (modelRes.error ? [] : (modelRes.data ?? [])) as ModelPrice[];
  const remembered = await rememberedUnitPrices(
    companyId,
    jobs
      .filter((job) => finitePrice(job.unit_price) == null)
      .map((job) => ({
        customerCode: job.customer_code || '',
        customerName: job.customer_name || '',
        model: job.requested_model || '',
        shift: job.shift_type || '',
      }))
  );
  const map: Record<string, Extra[]> = {};
  const ids = jobs.map((job) => job.id);
  for (let i = 0; i < ids.length; i += 100) {
    const ex = await supabase
      .from('dispatch_extras')
      .select('dispatch_id, item_name, amount')
      .in('dispatch_id', ids.slice(i, i + 100));
    for (const line of ex.data ?? []) {
      (map[String(line.dispatch_id)] ??= []).push({ name: String(line.item_name || '付帯'), amount: Number(line.amount || 0) });
    }
  }
  return {
    error: '',
    rows: jobs.map((job) => {
      const extras = map[job.id] ?? [];
      const extraTotal = extras.reduce((sum, extra) => sum + extra.amount, 0);
      const base = resolveBasePrice(job, extraTotal, models, remembered);
      return { ...job, base, extras, extraTotal, amount: (base ?? 0) + extraTotal };
    }),
  };
}

export default function SalesClient() {
  const [companyId, setCompanyId] = useState('');
  const [month, setMonth] = useState('');
  const [view, setView] = useState<View>('customer');
  const [rows, setRows] = useState<Row[]>([]);
  const [trendRows, setTrendRows] = useState<Row[]>([]);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [trendLoading, setTrendLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const today = getTodayIso();
    setMonth(today.slice(0, 7));
    setRange({ start: `${today.slice(0, 4)}-01-01`, end: `${today.slice(0, 4)}-12-31` });
    getDefaultCompanyId()
      .then(setCompanyId)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!companyId || !month) return;
    let cancelled = false;
    setLoading(true);
    setOpen(null);
    const { start, end } = monthRange(month);
    loadSalesRows(companyId, start, end)
      .then((loaded) => {
        if (cancelled) return;
        setError(loaded.error);
        setRows(loaded.rows);
        setLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message);
        setRows([]);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, month]);

  useEffect(() => {
    if (view !== 'trend' || !companyId || !range) return;
    let cancelled = false;
    setTrendLoading(true);
    loadSalesRows(companyId, range.start, range.end)
      .then((loaded) => {
        if (cancelled) return;
        setError(loaded.error);
        setTrendRows(loaded.rows);
        setTrendLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message);
        setTrendRows([]);
        setTrendLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, companyId, range]);

  const totals = useMemo(() => ({ ...splitSales(rows), count: rows.length }), [rows]);

  const groups = useMemo(() => {
    const bucket = new Map<string, Group>();
    for (const row of rows) {
      let key: string;
      let name: string;
      if (view === 'customer') {
        key = row.customer_name || row.customer_code || '';
        name = row.customer_name || '得意先未入力';
      } else if (view === 'supplier') {
        if (!(row.supplier_name || '').trim()) continue;
        key = row.supplier_name as string;
        name = key;
      } else {
        key = (row.requested_model || '').trim();
        name = key || '機種未入力';
      }
      const g = bucket.get(key || name) ?? { key: key || name, name, rows: [], sales: 0, extra: 0, cost: 0, costMissing: 0, unpriced: 0 };
      g.rows.push(row);
      g.sales += row.amount;
      g.extra += row.extraTotal;
      if ((row.supplier_name || '').trim()) {
        g.cost += Number(row.purchase_amount || 0);
        if (row.purchase_amount == null) g.costMissing += 1;
      }
      if (row.base == null && !row.extraTotal) g.unpriced += 1;
      bucket.set(g.key, g);
    }
    const list = [...bucket.values()];
    list.sort((a, b) => (view === 'supplier' ? b.cost - a.cost || b.sales - a.sales : b.sales - a.sales));
    return list;
  }, [rows, view]);

  const tabs: { key: View; label: string }[] = [
    { key: 'customer', label: '得意先別（売上）' },
    { key: 'supplier', label: '外注先別（支払）' },
    { key: 'model', label: '機種別' },
    { key: 'trend', label: '期間の推移' },
  ];

  const th = 'border border-slate-500 px-3 py-2 font-extrabold whitespace-nowrap text-sm';
  const td = 'border border-slate-300 px-3 py-2.5 whitespace-nowrap';
  const columns = view === 'supplier' ? 7 : view === 'model' ? 4 : 6;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row">
      <AppSidebar active="sales" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">売上集計</h1>
            <p className="text-sm text-slate-600 mt-1">
              自社で配車した収入は配車収入、他社へ配車した分は請求額から外注費を引いたマージンです。粗利益はその合計です。基本単価は配車の単価を使い、未保存の行は得意先・機種の自動単価で計上します（キャンセルは除きます）。
            </p>
          </div>
          {view !== 'trend' && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} className="h-14 w-14 rounded-2xl border-2 border-slate-400 bg-white text-xl font-black">
              ◀
            </button>
            <input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="h-14 min-w-44 rounded-2xl border-2 border-slate-400 bg-white px-4 text-xl font-black text-black"
            />
            <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} className="h-14 w-14 rounded-2xl border-2 border-slate-400 bg-white text-xl font-black">
              ▶
            </button>
          </div>
          )}
        </div>

        {error && <p className="mb-3 text-sm font-bold text-rose-700">{error}</p>}

        {view !== 'trend' && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            { label: '総売上', value: money(totals.sales), sub: `${totals.count}件`, tone: '' },
            { label: '配車収入', value: money(totals.ownIncome), sub: `自社で配車した ${totals.ownCount}件`, tone: 'border-teal-700 bg-teal-50' },
            { label: '他社配車のマージン', value: money(totals.margin), sub: `他社へ配車した ${totals.outsourcedCount}件`, tone: 'border-amber-600 bg-amber-50' },
            { label: '外注費', value: money(totals.cost), sub: totals.costMissing ? `仕入額が未設定 ${totals.costMissing}件` : '他社へ支払う金額', tone: '' },
            {
              label: '粗利益',
              value: money(totals.gross),
              sub: totals.sales ? `配車収入 + マージン　${Math.round((totals.gross / totals.sales) * 1000) / 10}%` : '配車収入 + マージン',
              tone: '',
            },
          ].map((card) => (
            <div key={card.label} className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${card.tone}`}>
              <div className="text-sm font-extrabold text-slate-600">{card.label}</div>
              <div className="mt-1 text-2xl font-black text-black">{card.value}</div>
              {card.sub && <div className="text-xs font-bold text-slate-600">{card.sub}</div>}
            </div>
          ))}
        </div>
        )}

        <div className="mb-3 flex gap-2 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setView(t.key);
                setOpen(null);
              }}
              className={`h-12 shrink-0 rounded-xl px-5 text-base font-black ${view === t.key ? 'bg-[#121826] text-white' : 'bg-white border-2 border-slate-300 text-black'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {view === 'supplier' && (
          <p className={`mb-3 rounded-xl px-4 py-2 text-sm font-bold ${totals.costMissing > 0 ? 'bg-amber-50 text-amber-900' : 'bg-white text-slate-700'}`}>
            {totals.costMissing > 0
              ? `仕入金額が未入力の外注が ${totals.costMissing}件あります。配車の「詳細」→「配車・作業指示・支払」で入力すると、ここに支払額が出ます。`
              : '外注先ごとの支払額です。'}
            <a href="/payables" className="ml-1 underline">
              庸車支払
            </a>
            で、月に1回、請求書の総額と照らして確認・訂正できます。
          </p>
        )}
        {view !== 'trend' && loading && <p className="text-sm font-bold text-slate-600">集計しています...</p>}

        {view === 'trend' && range && (
          <SalesTrend
            rows={trendRows}
            start={range.start}
            end={range.end}
            loading={trendLoading}
            onChange={setRange}
          />
        )}

        {view !== 'trend' && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-base">
              <thead>
                <tr className="bg-slate-800 text-left text-white">
                  <th className={th}>{view === 'customer' ? '得意先' : view === 'supplier' ? '外注先' : '機種'}</th>
                  <th className={`${th} text-right`}>件数</th>
                  {view === 'supplier' && <th className={th}>利用機種</th>}
                  <th className={`${th} text-right`}>売上</th>
                  <th className={`${th} text-right`}>うち付帯</th>
                  {view !== 'model' && <th className={`${th} text-right`}>外注支払</th>}
                  {view !== 'model' && <th className={`${th} text-right`}>粗利</th>}
                </tr>
              </thead>
              <tbody>
                {groups.length === 0 && !loading ? (
                  <tr>
                    <td colSpan={columns} className="border border-slate-300 px-4 py-6 text-sm font-bold text-slate-600">
                      この月のデータはありません。
                    </td>
                  </tr>
                ) : (
                  groups.map((g) => {
                  const isOpen = open === g.key;
                  const models = [...new Set(g.rows.map((row) => (row.requested_model || '').trim() || '機種未入力'))];
                  const summary = (
                      <tr
                        key={g.key}
                        onClick={() => setOpen(isOpen ? null : g.key)}
                        className="cursor-pointer border-t border-slate-200 hover:bg-teal-50"
                      >
                        <td className={`${td} font-black`}>
                          {isOpen ? '▼' : '▶'} {g.name}
                          {g.unpriced > 0 && <span className="ml-2 text-xs font-bold text-rose-700">単価未入力 {g.unpriced}件</span>}
                        </td>
                        <td className={`${td} text-right font-bold`}>{g.rows.length}</td>
                        {view === 'supplier' && (
                          <td className="border border-slate-300 px-3 py-2.5 text-sm font-bold whitespace-normal">{models.join('、')}</td>
                        )}
                        <td className={`${td} text-right font-black`}>{money(g.sales)}</td>
                        <td className={`${td} text-right font-bold`}>{g.extra ? money(g.extra) : '—'}</td>
                        {view !== 'model' && (
                          <td className={`${td} text-right font-bold`}>
                            {g.cost ? money(g.cost) : '—'}
                            {g.costMissing > 0 && <span className="ml-1 text-xs text-amber-800">仕入額未設定{g.costMissing}件</span>}
                          </td>
                        )}
                        {view !== 'model' && (
                          <td className={`${td} text-right font-black`}>{g.cost || view === 'supplier' ? money(g.sales - g.cost) : '—'}</td>
                        )}
                      </tr>
                  );
                  const detail = isOpen
                    ? g.rows.map((r) => {
                          const unpriced = r.base == null && !r.extraTotal;
                          const hasSup = Boolean((r.supplier_name || '').trim());
                          const cost = r.purchase_amount != null ? Number(r.purchase_amount) : null;
                          return (
                            <tr key={r.id} className="bg-slate-50 text-sm">
                              <td className="border border-slate-300 py-2 pl-8 pr-3">
                                <div className="font-bold">
                                  {formatJapaneseMonthDay(r.work_date)}　{r.site_name || '現場未入力'}
                                </div>
                                <div className="text-xs font-bold text-slate-600">
                                  {(view === 'supplier' ? r.customer_name : view === 'customer' ? r.requested_model : r.customer_name) || '—'}
                                  {r.extras.length > 0 && `　付帯: ${r.extras.map((e) => `${e.name} ${money(e.amount)}`).join('、')}`}
                                </div>
                              </td>
                              <td className="border border-slate-300" />
                              {view === 'supplier' && (
                                <td className="border border-slate-300 px-3 py-2 font-black text-black">
                                  {(r.requested_model || '').trim() || '機種未入力'}
                                </td>
                              )}
                              <td className={`${td} text-right font-bold`}>{unpriced ? '未入力' : money(r.amount)}</td>
                              <td className={`${td} text-right font-bold`}>{r.extraTotal ? money(r.extraTotal) : '—'}</td>
                              {view !== 'model' && (
                                <td className={`${td} text-right font-bold`}>
                                  {!hasSup ? (
                                    '配車収入'
                                  ) : (
                                    <>
                                      {view === 'customer' && <span className="mr-1 text-xs">{r.supplier_name}</span>}
                                      {cost != null ? money(cost) : <span className="text-xs text-amber-800">仕入額 未設定</span>}
                                    </>
                                  )}
                                </td>
                              )}
                              {view !== 'model' && (
                                <td className={`${td} text-right font-bold`}>
                                  {!hasSup ? (unpriced ? '—' : money(r.amount)) : cost != null ? money(r.amount - cost) : '—'}
                                </td>
                              )}
                            </tr>
                          );
                        })
                    : [];
                  return [summary, ...detail];
                  })
                )}
              </tbody>
              {groups.length > 0 && (
                <tfoot>
                  <tr className="border-t-4 border-slate-800 bg-slate-50 font-black">
                    <td className={td}>合計</td>
                    <td className={`${td} text-right`}>{groups.reduce((s, g) => s + g.rows.length, 0)}</td>
                    {view === 'supplier' && <td className={td} />}
                    <td className={`${td} text-right`}>{money(groups.reduce((s, g) => s + g.sales, 0))}</td>
                    <td className={`${td} text-right`}>{money(groups.reduce((s, g) => s + g.extra, 0))}</td>
                    {view !== 'model' && <td className={`${td} text-right`}>{money(groups.reduce((s, g) => s + g.cost, 0))}</td>}
                    {view !== 'model' && (
                      <td className={`${td} text-right`}>{money(groups.reduce((s, g) => s + g.sales - g.cost, 0))}</td>
                    )}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
        )}
      </main>
    </div>
  );
}
