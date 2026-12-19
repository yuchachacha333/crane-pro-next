'use client';

import { useEffect, useState, type ReactNode } from 'react';
import AppSidebar from '@/components/app-sidebar';
import { formatJapaneseMonthDay, getTodayIso, getWeekday } from '@/lib/crane-utils';
import { loadTodayTasks, type AlertTask, type BillingTask, type TaskLink, type TodayTasks } from '@/lib/today-tasks';
import { getDefaultCompanyId } from '@/lib/supabase';

const PREVIEW = 8;

function alertLabel(row: AlertTask) {
  if (row.days < 0) return `${Math.abs(row.days)}日超過`;
  if (row.days === 0) return '今日まで';
  return `あと${row.days}日`;
}

function TaskSection({
  title,
  hint,
  count,
  empty,
  href,
  hrefLabel,
  failed,
  children,
}: {
  title: string;
  hint: string;
  count: number;
  empty: string;
  href: string;
  hrefLabel: string;
  failed?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div>
          <h2 className="text-lg font-black tracking-tight">
            {title}
            <span className={`ml-2 text-base ${!failed && count > 0 ? 'text-amber-800' : 'text-slate-400'}`}>
              {failed ? '—' : `${count}件`}
            </span>
          </h2>
          <p className="mt-1 text-sm font-bold text-slate-500">{hint}</p>
        </div>
        <a href={href} className="text-sm font-black text-teal-800 underline">
          {hrefLabel}
        </a>
      </div>
      {count === 0 ? <p className="px-4 py-4 text-sm font-bold text-slate-500">{empty}</p> : children}
    </section>
  );
}

function JobList({ rows }: { rows: TaskLink[] }) {
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, PREVIEW);
  return (
    <ul className="divide-y divide-slate-100">
      {shown.map((row) => (
        <li key={row.id}>
          <a href={row.href} className="block px-4 py-3 hover:bg-teal-50">
            <div className="font-black text-slate-950">{row.title}</div>
            <div className="mt-0.5 text-sm font-bold text-slate-500">{row.detail}</div>
          </a>
        </li>
      ))}
      {rows.length > PREVIEW && (
        <li className="px-4 py-2">
          <button type="button" onClick={() => setOpen((current) => !current)} className="text-sm font-black text-teal-800">
            {open ? '閉じる' : `残り ${rows.length - PREVIEW}件を見る`}
          </button>
        </li>
      )}
    </ul>
  );
}

function BillingList({ rows }: { rows: BillingTask[] }) {
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, PREVIEW);
  return (
    <ul className="divide-y divide-slate-100">
      {shown.map((row) => (
        <li key={row.id}>
          <a href={row.href} className="block px-4 py-3 hover:bg-teal-50">
            <div className="font-black text-slate-950">{row.name}</div>
            <div className="mt-0.5 text-sm font-bold text-slate-500">{row.detail}</div>
          </a>
        </li>
      ))}
      {rows.length > PREVIEW && (
        <li className="px-4 py-2">
          <button type="button" onClick={() => setOpen((current) => !current)} className="text-sm font-black text-teal-800">
            {open ? '閉じる' : `残り ${rows.length - PREVIEW}件を見る`}
          </button>
        </li>
      )}
    </ul>
  );
}

function AlertList({ rows }: { rows: AlertTask[] }) {
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, PREVIEW);
  return (
    <ul className="divide-y divide-slate-100">
      {shown.map((row) => (
        <li key={row.id}>
          <a href="/alerts" className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-teal-50">
            <div>
              <div className="font-black text-slate-950">{row.name}</div>
              <div className="mt-0.5 text-sm font-bold text-slate-500">
                {row.kind}　{formatJapaneseMonthDay(row.date)}
              </div>
            </div>
            <span className={`shrink-0 text-sm font-black ${row.overdue ? 'text-rose-700' : 'text-amber-800'}`}>{alertLabel(row)}</span>
          </a>
        </li>
      ))}
      {rows.length > PREVIEW && (
        <li className="px-4 py-2">
          <button type="button" onClick={() => setOpen((current) => !current)} className="text-sm font-black text-teal-800">
            {open ? '閉じる' : `残り ${rows.length - PREVIEW}件を見る`}
          </button>
        </li>
      )}
    </ul>
  );
}

export default function TodayClient() {
  const [today, setToday] = useState('');
  const [tasks, setTasks] = useState<TodayTasks | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const iso = getTodayIso();
    setToday(iso);
    let cancelled = false;
    getDefaultCompanyId()
      .then((companyId) => loadTodayTasks(companyId, iso))
      .then((loaded) => {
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

  const total = tasks
    ? tasks.unassigned.length +
      tasks.unsent.length +
      tasks.unpriced.length +
      tasks.purchaseMissing.length +
      tasks.alerts.length +
      tasks.billing.length
    : 0;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row">
      <AppSidebar active="today" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <div className="mb-4">
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">今日やること</h1>
          <p className="mt-1 text-sm font-bold text-slate-600">
            配車の次に、漏れやすい作業をまとめています。行を押すと、その配車や請求が開きます。
          </p>
          {today && (
            <p className="mt-2 text-base font-black text-slate-800">
              {formatJapaneseMonthDay(today)}（{getWeekday(today)}）
              {!loading && !error && <span className="ml-3 text-sm font-bold text-slate-500">残り {total}件</span>}
            </p>
          )}
        </div>

        {error && <p className="mb-4 text-sm font-bold text-rose-700">{error}</p>}
        {tasks?.notes.map((note) => (
          <p key={note} className="mb-3 rounded-xl bg-amber-50 px-4 py-2 text-sm font-bold text-amber-950">
            {note}
          </p>
        ))}
        {loading && <p className="text-sm font-bold text-slate-500">確認しています...</p>}

        {!loading && (
          <div className="grid gap-4">
            <TaskSection
              title="未配車"
              hint="今日の前後で、オペレーターも庸車も空の配車です。過去7日と先14日を見ます。"
              count={tasks?.unassigned.length ?? 0}
              empty={error ? '件数を出せませんでした。' : '未配車はありません。'}
              href={`/?date=${today}&filter=open`}
              hrefLabel="今日の配車を開く"
              failed={Boolean(error)}
            >
              <JobList rows={tasks?.unassigned ?? []} />
            </TaskSection>

            <TaskSection
              title="指示書・依頼書の未送付"
              hint="オペレーターか庸車が入っていて、まだ送付済みになっていない配車です。"
              count={tasks?.unsent.length ?? 0}
              empty={error ? '件数を出せませんでした。' : '未送付はありません。'}
              href={`/?date=${today}`}
              hrefLabel="今日の配車を開く"
              failed={Boolean(error)}
            >
              <JobList rows={tasks?.unsent ?? []} />
            </TaskSection>

            <TaskSection
              title="単価未入力"
              hint="作業日が今日までの配車で、基本単価も付帯も決まっていない行です。直近90日を見ます。"
              count={tasks?.unpriced.length ?? 0}
              empty={error ? '件数を出せませんでした。' : '単価未入力はありません。'}
              href="/sales"
              hrefLabel="売上集計を開く"
              failed={Boolean(error)}
            >
              <JobList rows={tasks?.unpriced ?? []} />
            </TaskSection>

            <TaskSection
              title="仕入金額未入力"
              hint="庸車が入っていて、仕入金額が空の配車です。直近90日を見ます。"
              count={tasks?.purchaseMissing.length ?? 0}
              empty={error ? '件数を出せませんでした。' : '仕入金額未入力はありません。'}
              href={`/payables?month=${today.slice(0, 7)}`}
              hrefLabel="庸車支払を開く"
              failed={Boolean(error)}
            >
              <JobList rows={tasks?.purchaseMissing ?? []} />
            </TaskSection>

            <TaskSection
              title="期限アラート"
              hint="車検・クレーン検査・保険のうち、期限超過と30日以内です。"
              count={tasks?.alerts.length ?? 0}
              empty={error ? '件数を出せませんでした。' : '30日以内の期限はありません。'}
              href="/alerts"
              hrefLabel="期限アラートを開く"
              failed={Boolean(error)}
            >
              <AlertList rows={tasks?.alerts ?? []} />
            </TaskSection>

            <TaskSection
              title="未確認の請求"
              hint="今日時点の締め期間で、まだ確認OKが付いていない得意先です。住友林業は未印刷の工事です。"
              count={tasks?.billing.length ?? 0}
              empty={error ? '件数を出せませんでした。' : '未確認の請求はありません。'}
              href="/billing"
              hrefLabel="請求・締め集計を開く"
              failed={Boolean(error)}
            >
              <BillingList rows={tasks?.billing ?? []} />
            </TaskSection>
          </div>
        )}
      </main>
    </div>
  );
}
