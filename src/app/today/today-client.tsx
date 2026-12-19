'use client';

import { useEffect, useMemo, useState } from 'react';
import AppSidebar from '@/components/app-sidebar';
import NamePicker from '@/components/name-picker';
import { formatJapaneseMonthDay, getTodayIso, getWeekday } from '@/lib/crane-utils';
import { INVOICE_LOCK_MESSAGE, invoiceLockMessage } from '@/lib/invoice-lock';
import { latestPurchaseAmount } from '@/lib/purchase-price';
import { getDefaultCompanyId, supabase } from '@/lib/supabase';
import {
  loadTodayTasks,
  type ActionJob,
  type AlertTask,
  type BillingTask,
  type BillingUnit,
  type TodayTasks,
} from '@/lib/today-tasks';

const CONFIRM_HINT = '確認OKを保存するには、Supabaseで supabase/invoice_confirmations.sql を実行してください';

function alertLabel(row: AlertTask) {
  if (row.days < 0) return `${Math.abs(row.days)}日超過`;
  if (row.days === 0) return '今日まで';
  return `あと${row.days}日`;
}

function parseAmount(raw: string) {
  const text = raw.normalize('NFKC').trim().replace(/,/g, '');
  if (!text) return null;
  const amount = Number(text);
  return Number.isFinite(amount) ? amount : undefined;
}

function yen(amount: number | null) {
  if (amount == null) return '未入力';
  return `${amount.toLocaleString('ja-JP')}円`;
}

async function sameDayRows(companyId: string, workDate: string) {
  const { data, error } = await supabase
    .from('dispatches')
    .select('id, work_date, operator_name, supplier_name, site_name, is_cancelled, is_day_off')
    .eq('company_id', companyId)
    .eq('work_date', workDate);
  if (error) return [];
  return data ?? [];
}

function duplicateMessage(
  job: ActionJob,
  field: 'operator_name' | 'supplier_name',
  value: string,
  rows: { id?: string; operator_name?: string | null; supplier_name?: string | null; is_cancelled?: boolean | null; is_day_off?: boolean | null }[]
) {
  const label = field === 'operator_name' ? 'オペレーター' : '庸車先';
  const hit = rows.some(
    (row) =>
      row.id !== job.id &&
      !row.is_cancelled &&
      !row.is_day_off &&
      String(row[field] || '').trim() === value
  );
  return hit ? `${label}「${value}」が重複していますが登録していいですか？` : '';
}

function QueueChip({
  href,
  label,
  count,
  tone,
}: {
  href: string;
  label: string;
  count: number;
  tone: 'work' | 'warn';
}) {
  if (count === 0) return null;
  return (
    <a
      href={href}
      className={`rounded-full px-3 py-1.5 text-sm font-black ${
        tone === 'warn' ? 'bg-amber-100 text-amber-950' : 'bg-teal-800 text-white'
      }`}
    >
      {label} {count}
    </a>
  );
}

function JobHead({ job }: { job: ActionJob }) {
  return (
    <div className="min-w-0">
      <div className="font-black text-slate-950">{job.title}</div>
      <div className="mt-0.5 text-sm font-bold text-slate-500">{job.detail}</div>
      {job.locked && <p className="mt-1 text-sm font-bold text-rose-700">{INVOICE_LOCK_MESSAGE}</p>}
    </div>
  );
}

export default function TodayClient() {
  const [today, setToday] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [tasks, setTasks] = useState<TodayTasks | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});
  const [purchaseDraft, setPurchaseDraft] = useState<Record<string, string>>({});

  async function reload(id: string, iso: string) {
    const loaded = await loadTodayTasks(id, iso);
    setError(loaded.error);
    setTasks(loaded.tasks);
  }

  useEffect(() => {
    const iso = getTodayIso();
    setToday(iso);
    let cancelled = false;
    getDefaultCompanyId()
      .then(async (id) => {
        if (cancelled) return;
        setCompanyId(id);
        const loaded = await loadTodayTasks(id, iso);
        if (cancelled) return;
        setError(loaded.error);
        setTasks(loaded.tasks);
        setLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message || '今日やることを読めませんでした');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const workCount = tasks
    ? tasks.unassigned.length + tasks.unsent.length + tasks.unpriced.length + tasks.purchaseMissing.length + tasks.billing.length
    : 0;

  const operators = tasks?.operators ?? [];
  const suppliers = tasks?.suppliers ?? [];

  async function savePatch(job: ActionJob, patch: Record<string, unknown>, done: string) {
    if (!companyId) return false;
    if (job.locked) {
      setError(INVOICE_LOCK_MESSAGE);
      return false;
    }
    setBusyId(job.id);
    setError('');
    const { error: saveError } = await supabase.from('dispatches').update(patch).eq('id', job.id).eq('company_id', companyId);
    setBusyId('');
    if (saveError) {
      setError(invoiceLockMessage(saveError.message) || saveError.message);
      return false;
    }
    setNotice(done);
    await reload(companyId, today);
    return true;
  }

  async function assignOperator(job: ActionJob, name: string, id?: string) {
    const operator = name.trim();
    if (!operator || !companyId) return;
    const rows = await sameDayRows(companyId, job.work_date);
    const warning = duplicateMessage(job, 'operator_name', operator, rows);
    if (warning && !window.confirm(warning)) return;
    const hit = operators.find((item) => item.id === id || item.name === operator);
    await savePatch(
      job,
      {
        operator_name: operator,
        operator_code: hit?.id || '',
        supplier_name: '',
        supplier_code: '',
        is_dispatched: true,
      },
      `${job.title} にオペレーターを入れました`
    );
  }

  async function assignSupplier(job: ActionJob, name: string, id?: string) {
    const supplier = name.trim();
    if (!supplier || !companyId) return;
    const rows = await sameDayRows(companyId, job.work_date);
    const warning = duplicateMessage(job, 'supplier_name', supplier, rows);
    if (warning && !window.confirm(warning)) return;
    const hit = suppliers.find((item) => item.id === id || item.name === supplier);
    const saved = await savePatch(
      job,
      {
        supplier_name: supplier,
        supplier_code: hit?.id || '',
        operator_name: '',
        operator_code: '',
        is_dispatched: true,
      },
      `${job.title} に庸車先を入れました`
    );
    if (!saved) return;
    const amount = await latestPurchaseAmount(companyId, hit?.id || '', supplier, job.requested_model, job.id);
    if (amount == null) return;
    const { error: purchaseError } = await supabase
      .from('dispatches')
      .update({ purchase_amount: amount })
      .eq('id', job.id)
      .eq('company_id', companyId)
      .is('purchase_amount', null);
    if (!purchaseError) await reload(companyId, today);
  }

  async function markSent(job: ActionJob) {
    await savePatch(
      job,
      { request_sent: true, request_sent_at: new Date().toISOString() },
      `${job.title} を送付済みにしました`
    );
  }

  async function savePrice(job: ActionJob) {
    const value = parseAmount(priceDraft[job.id] ?? '');
    if (value == null || value === undefined) {
      setError('単価を数字で入れてください');
      return;
    }
    const total = value + job.extraTotal;
    await savePatch(
      job,
      { unit_price: value, total_sales_amount: total > 0 ? total : value },
      `${job.title} の単価を保存しました`
    );
  }

  async function savePurchase(job: ActionJob, raw?: string) {
    const fallback = job.suggestedPurchase != null ? String(job.suggestedPurchase) : '';
    const value = parseAmount(raw ?? purchaseDraft[job.id] ?? fallback);
    if (value == null || value === undefined) {
      setError('仕入金額を数字で入れてください');
      return;
    }
    await savePatch(job, { purchase_amount: value }, `${job.title} の仕入金額を保存しました`);
  }

  async function confirmUnit(task: BillingTask, unit: BillingUnit) {
    if (!companyId || unit.confirmed || unit.locked) return;
    if (unit.missingPrice) {
      setError('単価が空の行があるので、確認OKはまだ付けられません');
      return;
    }
    setBusyId(`${task.id}:${unit.jobKey}`);
    setError('');
    const { error: confirmError } = await supabase.from('invoice_confirmations').upsert(
      {
        company_id: companyId,
        period_start: task.periodStart,
        close_key: task.close,
        customer_code: unit.code,
        job_key: unit.jobKey,
        confirmed_at: new Date().toISOString(),
      },
      { onConflict: 'company_id,period_start,close_key,customer_code,job_key' }
    );
    setBusyId('');
    if (confirmError) {
      setError(/invoice_confirmations|schema cache/i.test(confirmError.message) ? CONFIRM_HINT : confirmError.message);
      return;
    }
    setNotice(`${task.name} の確認OKを付けました`);
    await reload(companyId, today);
  }

  const failed = Boolean(error) && (!tasks || emptyBoard(tasks));

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row">
      <AppSidebar active="today" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <div className="mb-4">
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">今日やること</h1>
          <p className="mt-1 text-sm font-bold text-slate-600">
            配車・送付・金額・確認OKを、この画面で進めます。明細を直すときは配車か請求を開きます。
          </p>
          {today && (
            <p className="mt-2 text-base font-black text-slate-800">
              {formatJapaneseMonthDay(today)}（{getWeekday(today)}）
              {!loading && !failed && tasks && <span className="ml-3 text-sm font-bold text-slate-500">作業の残り {workCount}件</span>}
            </p>
          )}
        </div>

        {(error || notice) && (
          <div className="sticky top-2 z-20 mb-4 grid gap-2">
            {error && <p className="rounded-xl bg-rose-50 px-4 py-2 text-sm font-bold text-rose-800 shadow-sm">{error}</p>}
            {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-900 shadow-sm">{notice}</p>}
          </div>
        )}
        {tasks?.notes.map((note) => (
          <p key={note} className="mb-3 rounded-xl bg-amber-50 px-4 py-2 text-sm font-bold text-amber-950">
            {note}
          </p>
        ))}
        {loading && <p className="text-sm font-bold text-slate-500">確認しています...</p>}

        {!loading && (failed || !tasks) && (
          <p className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-bold text-slate-600">
            件数を出せませんでした。接続できると、未配車・未送付・金額・請求をここで処理できます。
          </p>
        )}

        {!loading && tasks && !failed && (
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              <QueueChip href="#unassigned" label="未配車" count={tasks.unassigned.length} tone="work" />
              <QueueChip href="#unsent" label="未送付" count={tasks.unsent.length} tone="work" />
              <QueueChip href="#unpriced" label="単価" count={tasks.unpriced.length} tone="work" />
              <QueueChip href="#purchase" label="仕入" count={tasks.purchaseMissing.length} tone="work" />
              <QueueChip href="#billing" label="請求" count={tasks.billing.length} tone="work" />
              <QueueChip href="#alerts" label="期限" count={tasks.alerts.length} tone="warn" />
            </div>

            {workCount === 0 && tasks.alerts.length === 0 && (
              <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-5 text-base font-black text-emerald-950">
                今日やる作業はありません。
              </p>
            )}

            {tasks.unassigned.length > 0 && (
              <section id="unassigned" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <SectionHead
                  title="未配車"
                  count={tasks.unassigned.length}
                  hint="オペレーターか庸車先を選ぶと、その場で保存します。過去7日と先14日です。"
                  href={`/?date=${today}&filter=open`}
                  hrefLabel="配車ボード"
                />
                <ul className="divide-y divide-slate-100">
                  {tasks.unassigned.map((job) => (
                    <li key={job.id} className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)] md:items-start">
                      <JobHead job={job} />
                      <div className="grid gap-2">
                        <NamePicker
                          panel
                          browse
                          value=""
                          items={operators}
                          title="オペレーターを選ぶ"
                          placeholder="オペレーターを選ぶ"
                          disabled={job.locked || busyId === job.id}
                          onSelect={(name, id) => void assignOperator(job, name, id)}
                          className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-bold"
                        />
                        <NamePicker
                          panel
                          browse
                          value=""
                          items={suppliers}
                          title="庸車先を選ぶ"
                          placeholder="庸車先を選ぶ"
                          disabled={job.locked || busyId === job.id}
                          onSelect={(name, id) => void assignSupplier(job, name, id)}
                          className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-bold"
                        />
                        <a href={job.href} className="text-sm font-black text-teal-800 underline">
                          配車を開く
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tasks.unsent.length > 0 && (
              <section id="unsent" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <SectionHead
                  title="指示書・依頼書の未送付"
                  count={tasks.unsent.length}
                  hint="相手に渡したら、ここで送付済みにします。"
                  href={`/?date=${today}`}
                  hrefLabel="配車ボード"
                />
                <ul className="divide-y divide-slate-100">
                  {tasks.unsent.map((job) => (
                    <li key={job.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-4">
                      <JobHead job={job} />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={job.locked || busyId === job.id}
                          onClick={() => void markSent(job)}
                          className="h-11 rounded-xl bg-teal-800 px-4 text-sm font-black text-white disabled:bg-slate-300"
                        >
                          送付済みにする
                        </button>
                        <a href={job.href} className="text-sm font-black text-teal-800 underline">
                          指示・依頼を開く
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tasks.unpriced.length > 0 && (
              <section id="unpriced" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <SectionHead
                  title="単価未入力"
                  count={tasks.unpriced.length}
                  hint="基本単価を入れて保存します。付帯がある行は、基本＋付帯が売上合計になります。直近90日です。"
                  href="/sales"
                  hrefLabel="売上集計"
                />
                <ul className="divide-y divide-slate-100">
                  {tasks.unpriced.map((job) => (
                    <li key={job.id} className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_16rem] md:items-start">
                      <JobHead job={job} />
                      <div className="grid gap-2">
                        <label className="text-xs font-black text-slate-500">
                          基本単価
                          <input
                            inputMode="decimal"
                            value={priceDraft[job.id] ?? ''}
                            disabled={job.locked || busyId === job.id}
                            onChange={(event) => setPriceDraft((current) => ({ ...current, [job.id]: event.target.value }))}
                            className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 text-base font-bold"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={job.locked || busyId === job.id}
                          onClick={() => void savePrice(job)}
                          className="h-11 rounded-xl bg-teal-800 px-4 text-sm font-black text-white disabled:bg-slate-300"
                        >
                          単価を保存
                        </button>
                        <a href={job.href} className="text-sm font-black text-teal-800 underline">
                          売上詳細を開く
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tasks.purchaseMissing.length > 0 && (
              <section id="purchase" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <SectionHead
                  title="仕入金額未入力"
                  count={tasks.purchaseMissing.length}
                  hint="庸車の仕入金額を入れて保存します。同じ庸車と機種の直近金額があれば、それを使えます。"
                  href={`/payables?month=${today.slice(0, 7)}`}
                  hrefLabel="庸車支払"
                />
                <ul className="divide-y divide-slate-100">
                  {tasks.purchaseMissing.map((job) => (
                    <li key={job.id} className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_16rem] md:items-start">
                      <JobHead job={job} />
                      <div className="grid gap-2">
                        <label className="text-xs font-black text-slate-500">
                          仕入金額
                          <input
                            inputMode="decimal"
                            value={purchaseDraft[job.id] ?? (job.suggestedPurchase != null ? String(job.suggestedPurchase) : '')}
                            disabled={job.locked || busyId === job.id}
                            onChange={(event) => setPurchaseDraft((current) => ({ ...current, [job.id]: event.target.value }))}
                            className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 text-base font-bold"
                          />
                        </label>
                        {job.suggestedPurchase != null && (
                          <p className="text-xs font-bold text-slate-500">直近の仕入金額 {yen(job.suggestedPurchase)}</p>
                        )}
                        <button
                          type="button"
                          disabled={job.locked || busyId === job.id}
                          onClick={() => void savePurchase(job)}
                          className="h-11 rounded-xl bg-teal-800 px-4 text-sm font-black text-white disabled:bg-slate-300"
                        >
                          仕入金額を保存
                        </button>
                        <a href={job.href} className="text-sm font-black text-teal-800 underline">
                          配車を開く
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tasks.billing.length > 0 && (
              <section id="billing" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <SectionHead
                  title="未確認の請求"
                  count={tasks.billing.length}
                  hint="明細を見てから確認OKを付けます。単価が空の行がある単位は、まだ確認できません。印刷は請求画面です。"
                  href="/billing"
                  hrefLabel="請求・締め集計"
                />
                <ul className="divide-y divide-slate-100">
                  {tasks.billing.map((task) => (
                    <li key={task.id} className="px-4 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="font-black text-slate-950">{task.name}</div>
                          <div className="mt-0.5 text-sm font-bold text-slate-500">{task.detail}</div>
                        </div>
                        <a href={task.href} className="text-sm font-black text-teal-800 underline">
                          請求を開く
                        </a>
                      </div>
                      <div className="mt-3 grid gap-3">
                        {task.units.map((unit) => (
                          <div key={`${task.id}:${unit.jobKey}`} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-black text-slate-900">{unit.label}</div>
                              {unit.confirmed ? (
                                <span className="text-sm font-black text-emerald-800">確認OK済み</span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={unit.locked || unit.missingPrice || busyId === `${task.id}:${unit.jobKey}`}
                                  onClick={() => void confirmUnit(task, unit)}
                                  className="h-10 rounded-xl bg-teal-800 px-3 text-sm font-black text-white disabled:bg-slate-300"
                                >
                                  確認OK
                                </button>
                              )}
                            </div>
                            {unit.locked && <p className="mt-2 text-sm font-bold text-rose-700">{INVOICE_LOCK_MESSAGE}</p>}
                            {unit.missingPrice && (
                              <p className="mt-2 text-sm font-bold text-amber-900">単価が空の行があるので、先に単価を入れてください。</p>
                            )}
                            <ul className="mt-2 grid gap-1">
                              {unit.lines.map((line) => (
                                <li key={line.id} className="flex flex-wrap justify-between gap-2 text-sm font-bold text-slate-600">
                                  <span>
                                    {line.date}　{line.site}　{line.model}
                                  </span>
                                  <span className={line.missing ? 'text-amber-800' : 'text-slate-800'}>{yen(line.amount)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tasks.alerts.length > 0 && (
              <section id="alerts" className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm">
                <SectionHead
                  title="期限アラート"
                  count={tasks.alerts.length}
                  hint="車検・クレーン検査・保険の期限です。更新は期限アラート画面で確認します。"
                  href="/alerts"
                  hrefLabel="期限アラート"
                />
                <ul className="divide-y divide-slate-100">
                  {tasks.alerts.map((row) => (
                    <li key={row.id}>
                      <a href="/alerts" className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-amber-50">
                        <div>
                          <div className="font-black text-slate-950">{row.name}</div>
                          <div className="mt-0.5 text-sm font-bold text-slate-500">
                            {row.kind}　{formatJapaneseMonthDay(row.date)}
                          </div>
                        </div>
                        <span className={`shrink-0 text-sm font-black ${row.overdue ? 'text-rose-700' : 'text-amber-800'}`}>
                          {alertLabel(row)}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function emptyBoard(tasks: TodayTasks) {
  return (
    tasks.unassigned.length === 0 &&
    tasks.unsent.length === 0 &&
    tasks.unpriced.length === 0 &&
    tasks.purchaseMissing.length === 0 &&
    tasks.billing.length === 0 &&
    tasks.alerts.length === 0
  );
}

function SectionHead({
  title,
  count,
  hint,
  href,
  hrefLabel,
}: {
  title: string;
  count: number;
  hint: string;
  href: string;
  hrefLabel: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
      <div>
        <h2 className="text-lg font-black tracking-tight">
          {title}
          <span className="ml-2 text-base text-amber-800">{count}件</span>
        </h2>
        <p className="mt-1 text-sm font-bold text-slate-500">{hint}</p>
      </div>
      <a href={href} className="text-sm font-black text-teal-800 underline">
        {hrefLabel}
      </a>
    </div>
  );
}
