'use client';

import { getWeekday } from '@/lib/crane-utils';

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

export default function DispatchMonthBoard({
  days,
  jobs,
  onOpen,
}: {
  days: string[];
  jobs: MonthDispatch[];
  onOpen: (day: string) => void;
}) {
  const active = jobs.filter((job) => !job.is_cancelled);
  const models = [...new Set(active.map((job) => job.requested_model?.trim() || '機種未定'))].sort((a, b) => a.localeCompare(b, 'ja'));
  const columns = models.length > 0 ? models : ['機種未定'];
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm">
      <p className="border-b border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">
        黄色い札は、オペレーターも庸車も空いている配車です。札を押すと、その日の配車が開きます。
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="bg-slate-800 text-xs text-white">
              <th className="sticky left-0 z-10 w-24 border-r border-slate-700 bg-slate-800 px-3 py-2 font-extrabold">日付</th>
              {columns.map((model) => (
                <th key={model} className="min-w-40 border-r border-slate-700 px-3 py-2 font-extrabold">
                  {model}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const week = getWeekday(day);
              const dayJobs = active.filter((job) => job.work_date === day);
              return (
                <tr key={day} className="border-t border-slate-200 align-top">
                  <th
                    className={`sticky left-0 z-10 border-r border-slate-200 px-3 py-2 text-sm font-black ${
                      week === '日' ? 'bg-rose-50 text-rose-800' : week === '土' ? 'bg-sky-50 text-sky-900' : 'bg-slate-50 text-slate-900'
                    }`}
                  >
                    <button type="button" onClick={() => onOpen(day)} className="text-left">
                      {Number(day.slice(8, 10))}日
                      <span className="ml-1 text-xs">{week}</span>
                    </button>
                  </th>
                  {columns.map((model) => {
                    const cell = dayJobs.filter((job) => (job.requested_model?.trim() || '機種未定') === model);
                    return (
                      <td key={model} className="border-r border-slate-100 p-1.5">
                        {cell.length === 0 ? (
                          <button type="button" onClick={() => onOpen(day)} className="block h-8 w-full rounded-lg text-left" aria-label={`${day} ${model}`} />
                        ) : (
                          <div className="flex flex-col gap-1">
                            {cell.map((job, index) => {
                              const waiting = openJob(job);
                              return (
                                <button
                                  key={`${job.work_date}:${model}:${index}`}
                                  type="button"
                                  onClick={() => onOpen(day)}
                                  className={`rounded-lg px-2 py-1 text-left ${waiting ? 'bg-amber-200 text-amber-950' : job.is_day_off ? 'bg-slate-200 text-slate-700' : 'bg-slate-50 text-slate-900'}`}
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
