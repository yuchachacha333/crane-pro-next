'use client';

import { useEffect, useMemo, useState } from 'react';
import AppSidebar from '@/components/app-sidebar';
import AttendancePrint from '@/components/attendance-print';
import { buildAttendance, overtimeAmount, payrollClosingMonth, payrollPeriod, type AttendanceJob, type OperatorMaster } from '@/lib/attendance';
import { formatJapaneseMonthDay, getTodayIso, getWeekday } from '@/lib/crane-utils';
import { getDefaultCompany, supabase } from '@/lib/supabase';

function shiftMonth(month: string, delta: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function hoursOf(value: number) {
  return `${Math.round(value * 10) / 10}h`;
}

function money(value: number) {
  return `¥${Math.round(value).toLocaleString('ja-JP')}`;
}

const columnTone = {
  day: 'border-l border-slate-200',
  night: 'border-l border-slate-200',
  overtime: 'border-l border-slate-200',
  total: 'border-l border-slate-200',
} as const;

function PayCell({
  count,
  amount,
  plannedCount,
  plannedAmount,
  tone,
  emptyLabel = '未設定',
}: {
  count: string;
  amount: number | null;
  plannedCount?: string;
  plannedAmount?: number | null;
  tone: keyof typeof columnTone;
  emptyLabel?: string;
}) {
  return (
    <td className={`bg-white px-3 py-3 text-right align-middle whitespace-nowrap group-hover:bg-slate-50 ${columnTone[tone]}`}>
      <div className="leading-tight">
        <div className="flex items-baseline justify-end gap-3">
          {count ? <span className="text-base font-black text-black">{count}</span> : null}
          <span className="text-lg font-black text-[#1a4f86]">{amount == null ? emptyLabel : money(amount)}</span>
        </div>
        {plannedCount || plannedAmount != null ? (
          <div className="mt-1 flex items-baseline justify-end gap-3 text-sm">
            <span className="font-bold text-slate-500">予定</span>
            {plannedCount ? <span className="font-black text-black">{plannedCount}</span> : null}
            {plannedAmount != null && <span className="font-black text-[#1a4f86]">{money(plannedAmount)}</span>}
          </div>
        ) : null}
      </div>
    </td>
  );
}

export default function AttendanceClient() {
  const [companyId, setCompanyId] = useState('');
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [today, setToday] = useState('');
  const [month, setMonth] = useState('');
  const [operators, setOperators] = useState<OperatorMaster[]>([]);
  const [jobs, setJobs] = useState<AttendanceJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [wageColumnMissing, setWageColumnMissing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [showIdle, setShowIdle] = useState(false);

  useEffect(() => {
    const iso = getTodayIso();
    setToday(iso);
    setMonth(payrollClosingMonth(iso));
    getDefaultCompany()
      .then((company) => {
        setCompanyId(company.id);
        setCompanyName(company.name);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    const apply = (rows: OperatorMaster[], missingWageColumn: boolean, queryError?: string) => {
      if (cancelled) return;
      if (queryError) setError(queryError);
      else setOperators(rows);
      setWageColumnMissing(missingWageColumn);
    };
    supabase
      .from('operators')
      .select('code, name, sort_order, daily_wage')
      .eq('company_id', companyId)
      .order('sort_order', { ascending: true })
      .then(({ data, error: queryError }) => {
        if (cancelled) return;
        if (queryError && /daily_wage/i.test(queryError.message)) {
          supabase
            .from('operators')
            .select('code, name, sort_order')
            .eq('company_id', companyId)
            .order('sort_order', { ascending: true })
            .then(({ data: plain, error: plainError }) => {
              apply((plain ?? []) as OperatorMaster[], true, plainError?.message);
            });
          return;
        }
        apply((data ?? []) as OperatorMaster[], false, queryError?.message);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  useEffect(() => {
    if (!companyId || !month) return;
    let cancelled = false;
    setLoading(true);
    setOpen(null);
    setShowIdle(false);
    const period = payrollPeriod(month);
    if (!period) return;
    const { start, end } = period;
    supabase
      .from('dispatches')
      .select(
        'id, work_date, operator_code, operator_name, supplier_name, is_cancelled, is_day_off, shift_type, start_time, end_time, work_hours, site_name, customer_name, requested_model, unit_price, total_sales_amount'
      )
      .eq('company_id', companyId)
      .gte('work_date', start)
      .lte('work_date', end)
      .order('work_date', { ascending: true })
      .then(({ data, error: queryError }) => {
        if (cancelled) return;
        if (queryError) {
          setError(queryError.message);
          setJobs([]);
        } else {
          setError('');
          setJobs((data ?? []) as AttendanceJob[]);
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, month]);

  const period = month ? payrollPeriod(month) : null;
  const people = useMemo(
    () => (today && companyName != null ? buildAttendance(operators, jobs, today, companyName) : []),
    [operators, jobs, today, companyName]
  );
  const active = people.filter((person) => person.dayCount > 0);
  const idle = people.filter((person) => person.dayCount === 0);
  const totals = useMemo(
    () => ({
      people: active.length,
      days: active.reduce((sum, person) => sum + person.dayCount, 0),
      scheduledDays: active.reduce((sum, person) => sum + person.scheduledDays, 0),
      hours: Math.round(active.reduce((sum, person) => sum + person.hours, 0) * 10) / 10,
      scheduledHours: Math.round(active.reduce((sum, person) => sum + person.scheduledHours, 0) * 10) / 10,
      overtime: Math.round(active.reduce((sum, person) => sum + person.overtime, 0) * 10) / 10,
      scheduledOvertime: Math.round(active.reduce((sum, person) => sum + person.scheduledOvertime, 0) * 10) / 10,
      night: active.reduce((sum, person) => sum + person.nightWorked, 0),
      scheduledNight: active.reduce((sum, person) => sum + person.nightScheduled, 0),
      day: active.reduce((sum, person) => sum + person.dayWorked, 0),
      scheduledDay: active.reduce((sum, person) => sum + person.dayScheduled, 0),
      overtimeWorked: Math.round(active.reduce((sum, person) => sum + person.overtimeWorked, 0) * 10) / 10,
      dayPay: active.reduce((sum, person) => sum + (person.dayPay ?? 0), 0),
      nightPay: active.reduce((sum, person) => sum + (person.nightPay ?? 0), 0),
      overtimePay: active.reduce((sum, person) => sum + (person.overtimePay ?? 0), 0),
      pay: active.reduce((sum, person) => sum + (person.pay ?? 0), 0),
      scheduledPay: active.reduce((sum, person) => sum + (person.scheduledPay ?? 0), 0),
      sales: active.reduce((sum, person) => sum + (person.sales ?? 0), 0),
      scheduledSales: active.reduce((sum, person) => sum + (person.scheduledSales ?? 0), 0),
      salesKnown:
        active.length > 0 &&
        (active.some((person) => person.sales != null) || active.every((person) => person.workedDays === 0)),
      unsetWage: active.filter((person) => person.dailyWage == null).length,
    }),
    [active]
  );

  const payKnown = totals.people === 0 || totals.unsetWage !== totals.people;

  return (
    <>
    <div className="attendance-screen min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row">
      <AppSidebar active="attendance" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">出勤・給与</h1>
            <p className="mt-1 text-sm text-slate-600">20日締め。今日までの出勤が給与で、明日以降は予定として分けています。</p>
            {wageColumnMissing && (
              <p className="mt-1 text-sm font-bold text-amber-800">
                従業員ごとの日給を保存するには、Supabaseで supabase/operator_daily_wage.sql を実行してください。それまでは山科重機工業の日給2万円で計算します。
              </p>
            )}
            {period && (
              <p className="mt-1 text-base font-black text-slate-800">
                {Number(period.end.slice(5, 7))}月度　{formatJapaneseMonthDay(period.start)}〜{formatJapaneseMonthDay(period.end)}
              </p>
            )}
          </div>
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:shrink-0">
            <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} className="h-14 w-12 shrink-0 rounded-2xl border-2 border-slate-400 bg-white text-xl font-black sm:w-14">
              ◀
            </button>
            <input
              type="month"
              value={month}
              onChange={(event) => event.target.value && setMonth(event.target.value)}
              className="h-14 min-w-0 flex-1 rounded-2xl border-2 border-slate-400 bg-white px-3 text-xl font-black text-black sm:w-72 sm:flex-none sm:px-4"
            />
            <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} className="h-14 w-12 shrink-0 rounded-2xl border-2 border-slate-400 bg-white text-xl font-black sm:w-14">
              ▶
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={loading || active.length === 0}
              className="h-14 shrink-0 rounded-2xl border-2 border-slate-800 bg-slate-900 px-4 text-base font-black text-white disabled:border-slate-300 disabled:bg-slate-300"
            >
              印刷事項
            </button>
          </div>
        </div>

        {error && <p className="mb-3 text-sm font-bold text-rose-700">{error}</p>}

        <p className="mb-2 text-sm font-bold text-slate-600">
          給与合計 <span className="text-xl font-black text-black">{payKnown ? money(totals.pay) : '未設定'}</span>
          {totals.people > 0 && (
            <span className="ml-3">
              稼いだ額 <span className="text-xl font-black text-black">{totals.salesKnown ? money(totals.sales) : '未入力'}</span>
            </span>
          )}
          <span className="ml-2">{totals.people}人</span>
          {totals.scheduledPay > 0 && (
            <span className="ml-3">
              <span className="text-slate-500">予定 </span>
              <span className="text-[#1a4f86]">{money(totals.scheduledPay)}</span>
              <span className="text-slate-500"> は含みません</span>
            </span>
          )}
          {totals.unsetWage > 0 && <span className="ml-3 text-amber-800">日給未設定 {totals.unsetWage}人</span>}
        </p>
        <p className="mb-2 text-sm font-bold text-slate-500">日勤と夜勤は1日につき日給。残業は日給÷8時間×超えた時間。</p>

        {loading && <p className="mb-3 text-sm font-bold text-slate-600">集計しています...</p>}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] table-fixed border-collapse text-base">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[10%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[16%]" />
              <col className="w-[16%]" />
            </colgroup>
            <thead className="text-left text-white">
              <tr>
                <th className="bg-slate-900 px-3 py-3 text-base font-extrabold">従業員</th>
                <th className="bg-slate-900 px-3 py-3 text-right text-base font-extrabold">日給</th>
                <th className="border-l border-slate-700 bg-slate-900 px-3 py-3 text-right text-base font-extrabold">日勤</th>
                <th className="border-l border-slate-700 bg-slate-900 px-3 py-3 text-right text-base font-extrabold">夜勤</th>
                <th className="border-l border-slate-700 bg-slate-900 px-3 py-3 text-right text-base font-extrabold">残業</th>
                <th className="border-l border-slate-700 bg-slate-900 px-3 py-3 text-right text-base font-extrabold">合計</th>
                <th className="border-l border-slate-700 bg-slate-900 px-3 py-3 text-right text-base font-extrabold">稼いだ額</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...active.flatMap((person) => {
                const isOpen = open === person.key;
                const wage = person.dailyWage;
                const summary = (
                  <tr key={person.key} onClick={() => setOpen(isOpen ? null : person.key)} className="group cursor-pointer border-t border-slate-200">
                    <td className="bg-white px-3 py-3 text-base font-black text-black group-hover:bg-slate-50">
                      {isOpen ? '▼' : '▶'} {person.name}
                      {!person.registered && <span className="ml-2 text-sm font-bold text-rose-700">マスタ未登録</span>}
                    </td>
                    <td className="border-l border-slate-200 bg-white px-3 py-3 text-right text-lg font-black whitespace-nowrap text-[#1a4f86] group-hover:bg-slate-50">
                      {wage == null ? '未設定' : money(wage)}
                    </td>
                    <PayCell
                      tone="day"
                      count={`${person.dayWorked}日`}
                      amount={person.dayPay}
                      plannedCount={person.dayScheduled ? `${person.dayScheduled}日` : undefined}
                      plannedAmount={person.dayScheduled && wage != null ? wage * person.dayScheduled : undefined}
                    />
                    <PayCell
                      tone="night"
                      count={`${person.nightWorked}日`}
                      amount={person.nightPay}
                      plannedCount={person.nightScheduled ? `${person.nightScheduled}日` : undefined}
                      plannedAmount={person.nightScheduled && wage != null ? wage * person.nightScheduled : undefined}
                    />
                    <PayCell
                      tone="overtime"
                      count={person.overtimeWorked ? hoursOf(person.overtimeWorked) : '0h'}
                      amount={person.overtimePay}
                      plannedCount={person.scheduledOvertime ? hoursOf(person.scheduledOvertime) : undefined}
                      plannedAmount={person.scheduledOvertime ? overtimeAmount(wage, person.scheduledOvertime) : undefined}
                    />
                    <PayCell tone="total" count="" amount={person.pay} plannedAmount={person.scheduledPay || undefined} />
                    <PayCell
                      tone="total"
                      count={person.salesMissing ? `未入力${person.salesMissing}` : ''}
                      amount={person.workedDays === 0 ? 0 : person.sales}
                      plannedAmount={person.scheduledSales || undefined}
                      emptyLabel="未入力"
                    />
                  </tr>
                );
                if (!isOpen) return [summary];
                const details =
                  person.days.length === 0
                    ? [
                        <tr key={`${person.key}-empty`} className="border-t border-slate-100 bg-slate-50">
                          <td colSpan={7} className="px-3 py-2 pl-8 text-xs font-bold text-slate-600">
                            この月の配車はありません。
                          </td>
                        </tr>,
                      ]
                    : person.days.map((day) => {
                        const overtimePay = overtimeAmount(wage, day.overtime);
                        const dayPay = wage == null ? null : wage + (overtimePay ?? 0);
                        return (
                          <tr key={`${person.key}-${day.date}`} className="border-t border-slate-100 bg-slate-50 text-base">
                            <td colSpan={7} className="min-w-0 px-4 py-2">
                              <div className="grid min-w-0 gap-y-1">
                                {day.jobs.map((job, index) => (
                                  <div
                                    key={job.id}
                                    className="grid min-w-0 grid-cols-[8.5rem_3rem_2.5rem_minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_8rem_6rem] items-baseline gap-x-3"
                                  >
                                    <span className="font-black text-black">
                                      {index === 0 ? `${formatJapaneseMonthDay(day.date)}（${getWeekday(day.date)}）` : ''}
                                    </span>
                                    <span className="text-sm font-black text-[#1a4f86]">{index === 0 ? (day.night ? '夜勤' : '日勤') : ''}</span>
                                    <span className="text-sm font-bold text-slate-600">{index === 0 && day.scheduled ? '予定' : ''}</span>
                                    <span className="min-w-0 font-bold break-words text-slate-950">{job.site || '現場未入力'}</span>
                                    <span className="min-w-0 font-bold break-words text-slate-950">{job.customer || '—'}</span>
                                    <span className="min-w-0 font-black break-words text-black">{job.model || '—'}</span>
                                    <span className="text-sm font-bold text-slate-800">
                                      {job.shift}
                                      {job.start || job.end ? `　${job.start || '—'}〜${job.end || '—'}` : ''}
                                      {job.hours == null ? '　時間未入力' : `　${hoursOf(job.hours)}`}
                                    </span>
                                    {index === 0 ? (
                                      <div className="text-right">
                                        <div className="text-sm font-black text-black">
                                          売上 {day.sales == null ? '未入力' : money(day.sales)}
                                          {day.salesMissing > 0 && day.sales != null ? `（未入力${day.salesMissing}）` : ''}
                                        </div>
                                        <div className="text-lg font-black text-[#1a4f86]">{dayPay == null ? '—' : money(dayPay)}</div>
                                        {day.overtime > 0 && (
                                          <div className="text-sm">
                                            <span className="font-black text-black">残業 {hoursOf(day.overtime)}</span>
                                            {overtimePay != null && <span className="ml-2 font-black text-[#1a4f86]">{money(overtimePay)}</span>}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <span />
                                    )}
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      });
                return [summary, ...details];
              }),
              !loading && companyName != null && people.length === 0 ? (
                <tr key="empty">
                  <td colSpan={7} className="px-3 py-6 text-sm font-bold text-slate-600">
                    オペレーターマスタがまだありません。マスタ台帳で自社の従業員を登録すると、ここに出ます。
                  </td>
                </tr>
              ) : null,
              idle.length > 0 ? (
                <tr key="idle" className="border-t border-slate-200">
                  <td colSpan={7} className="px-3 py-2">
                    <button type="button" onClick={() => setShowIdle((current) => !current)} className="text-left text-sm font-bold text-slate-600">
                      {showIdle ? '▼' : '▶'} 出勤なし {idle.length}人
                      {showIdle && <span className="ml-2 font-black text-slate-800">{idle.map((person) => person.name).join('、')}</span>}
                    </button>
                  </td>
                </tr>
              ) : null,
              ]}
            </tbody>
            {active.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-900 font-black">
                  <td className="bg-slate-50 px-3 py-3 text-base">合計</td>
                  <td className="bg-slate-50 px-3 py-3" />
                  <PayCell
                    tone="day"
                    count={`${totals.day}日`}
                    amount={totals.dayPay}
                    plannedCount={totals.scheduledDay ? `${totals.scheduledDay}日` : undefined}
                  />
                  <PayCell
                    tone="night"
                    count={`${totals.night}日`}
                    amount={totals.nightPay}
                    plannedCount={totals.scheduledNight ? `${totals.scheduledNight}日` : undefined}
                  />
                  <PayCell
                    tone="overtime"
                    count={hoursOf(totals.overtimeWorked)}
                    amount={totals.overtimePay}
                    plannedCount={totals.scheduledOvertime ? hoursOf(totals.scheduledOvertime) : undefined}
                  />
                  <PayCell tone="total" count="" amount={payKnown ? totals.pay : null} plannedAmount={totals.scheduledPay || undefined} />
                  <PayCell
                    tone="total"
                    count=""
                    amount={totals.salesKnown ? totals.sales : null}
                    plannedAmount={totals.scheduledSales || undefined}
                    emptyLabel="未入力"
                  />
                </tr>
              </tfoot>
            )}
          </table>
          </div>
        </section>
      </main>
    </div>
    {period && (
      <AttendancePrint
        companyName={companyName || ''}
        monthLabel={`${Number(period.end.slice(5, 7))}月度`}
        periodLabel={`${formatJapaneseMonthDay(period.start)}〜${formatJapaneseMonthDay(period.end)}`}
        people={active}
      />
    )}
    </>
  );
}
