'use client';

import { getTodayIso, getWeekday } from '@/lib/crane-utils';

export type MonthDispatch = {
  work_date: string;
  customer_name?: string | null;
  site_name?: string | null;
  requested_model?: string | null;
  operator_name?: string | null;
  supplier_name?: string | null;
  is_cancelled?: boolean | null;
  is_day_off?: boolean | null;
};

function openJob(row: MonthDispatch) {
  return !row.is_cancelled && !row.is_day_off && !row.operator_name?.trim() && !row.supplier_name?.trim();
}

function dayTone(week: string, today: boolean) {
  if (today) return 'bg-amber-300 text-amber-950';
  if (week === '日') return 'bg-rose-200 text-rose-950';
  if (week === '土') return 'bg-sky-200 text-sky-950';
  return 'bg-slate-800 text-white';
}

function rowTone(week: string, index: number) {
  if (week === '日') return 'bg-rose-50';
  if (week === '土') return 'bg-sky-50';
  return index % 2 === 0 ? 'bg-white' : 'bg-slate-100';
}

export default function DispatchMonthBoard({
  days,
  jobs,
  onOpen,
}: {
  days: string[];
  jobs: MonthDispatch[];
  onOpen: (day: string) => void;
}) {
  const today = getTodayIso();
  const active = jobs.filter((job) => !job.is_cancelled);
  const models = [...new Set(active.map((job) => job.requested_model?.trim() || '機種未定'))].sort((a, b) => a.localeCompare(b, 'ja'));
  const columns = models.length > 0 ? models : ['機種未定'];
  return (
    <section className="flex max-h-[calc(100dvh-13rem)] flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm">
      <p className="shrink-0 border-b border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">
        黄色い札は、オペレーターも庸車も空いている配車です。札を押すと、その日の配車が開きます。今日は黄、土曜は青、日曜は赤です。
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[760px] border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-30 w-20 border-b border-r border-slate-700 bg-slate-950 px-2 py-2 text-center text-xs font-extrabold text-white">
                日付
              </th>
              {columns.map((model) => (
                <th
                  key={model}
                  className="sticky top-0 z-20 min-w-40 border-b border-r border-slate-700 bg-slate-900 px-3 py-2 text-sm font-extrabold text-white shadow-[0_1px_0_#0f172a]"
                >
                  {model}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day, index) => {
              const week = getWeekday(day);
              const isToday = day === today;
              const dayJobs = active.filter((job) => job.work_date === day);
              const band = rowTone(week, index);
              return (
                <tr key={day} className="align-top">
                  <th className={`sticky left-0 z-10 w-20 border-b-2 border-r border-slate-300 p-1 ${dayTone(week, isToday)}`}>
                    <button type="button" onClick={() => onOpen(day)} className="flex w-full flex-col items-center leading-none">
                      <span className="text-[10px] font-bold">{Number(day.slice(5, 7))}月</span>
                      <span className="text-2xl font-black tracking-tight">{Number(day.slice(8, 10))}</span>
                      <span className="mt-0.5 text-xs font-black">{week}</span>
                    </button>
                  </th>
                  {columns.map((model) => {
                    const cell = dayJobs.filter((job) => (job.requested_model?.trim() || '機種未定') === model);
                    return (
                      <td key={model} className={`border-b-2 border-r border-slate-300 p-1.5 ${band}`}>
                        {cell.length === 0 ? (
                          <button type="button" onClick={() => onOpen(day)} className="block h-12 w-full rounded-lg text-left" aria-label={`${day} ${model}`} />
                        ) : (
                          <div className="flex flex-col gap-1">
                            {cell.map((job, jobIndex) => {
                              const waiting = openJob(job);
                              return (
                                <button
                                  key={`${job.work_date}:${model}:${jobIndex}`}
                                  type="button"
                                  onClick={() => onOpen(day)}
                                  className={`rounded-lg px-2 py-1 text-left ${waiting ? 'bg-amber-200 text-amber-950' : job.is_day_off ? 'bg-slate-200 text-slate-700' : 'bg-white text-slate-900'}`}
                                >
                                  <div className="truncate text-xs font-black">{job.is_day_off ? '休み' : job.site_name?.trim() || '現場未入力'}</div>
                                  {!job.is_day_off && <div className="truncate text-[11px] font-bold text-slate-600">{job.customer_name?.trim() || '得意先未入力'}</div>}
                                  {waiting ? <div className="text-[11px] font-black">未配車</div> : null}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
