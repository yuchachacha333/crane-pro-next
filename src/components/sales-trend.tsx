'use client';

import { monthLabel, monthsBetween, splitSales, type SalesJob, type SalesSplit } from '@/lib/sales-split';

type Point = SalesJob & { work_date: string };

const money = (value: number) => `¥${Math.round(value).toLocaleString('ja-JP')}`;

const SLICES = [
  { key: 'ownIncome' as const, label: '配車収入', color: '#0f766e' },
  { key: 'margin' as const, label: '他社配車のマージン', color: '#d97706' },
  { key: 'cost' as const, label: '外注費', color: '#64748b' },
];

function piePath(cx: number, cy: number, r: number, start: number, end: number) {
  const sweep = end - start;
  if (sweep >= Math.PI * 2 - 0.0001) return '';
  const x1 = cx + r * Math.sin(start);
  const y1 = cy - r * Math.cos(start);
  const x2 = cx + r * Math.sin(end);
  const y2 = cy - r * Math.cos(end);
  const large = sweep > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
}

function Pie({ parts }: { parts: SalesSplit }) {
  const slices = SLICES.map((slice) => ({ ...slice, value: Math.max(0, parts[slice.key]) })).filter((slice) => slice.value > 0);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  let angle = 0;
  const paths = slices.map((slice) => {
    const sweep = total ? (slice.value / total) * Math.PI * 2 : 0;
    const start = angle;
    angle += sweep;
    return { ...slice, start, end: angle, share: total ? Math.round((slice.value / total) * 1000) / 10 : 0 };
  });
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg viewBox="0 0 180 180" className="h-44 w-44 shrink-0" role="img" aria-label="期間の売上内訳">
        {total === 0 ? (
          <circle cx="90" cy="90" r="70" fill="#e2e8f0" />
        ) : paths.length === 1 ? (
          <circle cx="90" cy="90" r="70" fill={paths[0].color} />
        ) : (
          paths.map((slice) => <path key={slice.key} d={piePath(90, 90, 70, slice.start, slice.end)} fill={slice.color} />)
        )}
      </svg>
      <ul className="min-w-0 flex-1 space-y-2 text-sm font-bold">
        {SLICES.map((slice) => {
          const value = parts[slice.key];
          const shown = paths.find((item) => item.key === slice.key);
          return (
            <li key={slice.key} className="flex items-start gap-2">
              <span className="mt-1 h-3 w-3 shrink-0 rounded-sm" style={{ background: slice.color }} />
              <span>
                <span className="block text-slate-700">{slice.label}</span>
                <span className="font-black text-black">
                  {money(value)}
                  {shown ? `　${shown.share}%` : ''}
                </span>
              </span>
            </li>
          );
        })}
        {parts.margin < 0 && <li className="text-xs font-bold text-rose-700">他社配車のマージンがマイナスのため、円グラフには入れていません。</li>}
      </ul>
    </div>
  );
}

function Bars({ months, byMonth }: { months: string[]; byMonth: Map<string, SalesSplit> }) {
  const peak = Math.max(
    1,
    ...months.map((month) => {
      const parts = byMonth.get(month);
      return Math.max(0, parts?.ownIncome ?? 0) + Math.max(0, parts?.margin ?? 0) + Math.max(0, parts?.cost ?? 0);
    })
  );
  const slot = 52;
  const width = Math.max(640, months.length * slot);
  const height = 240;
  const base = 200;
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-60 min-w-full" role="img" aria-label="月ごとの売上内訳">
        {[0.25, 0.5, 0.75, 1].map((mark) => (
          <line key={mark} x1="0" x2={width} y1={base - 180 * mark} y2={base - 180 * mark} stroke="#e2e8f0" />
        ))}
        {months.map((month, index) => {
          const parts = byMonth.get(month);
          const x = index * slot + 10;
          let y = base;
          const layers = [
            { key: 'cost', value: Math.max(0, parts?.cost ?? 0), color: '#64748b' },
            { key: 'margin', value: Math.max(0, parts?.margin ?? 0), color: '#d97706' },
            { key: 'own', value: Math.max(0, parts?.ownIncome ?? 0), color: '#0f766e' },
          ];
          return (
            <g key={month}>
              {layers.map((layer) => {
                const h = (layer.value / peak) * 180;
                y -= h;
                return h > 0 ? <rect key={layer.key} x={x} y={y} width="32" height={h} fill={layer.color} /> : null;
              })}
              <text x={x + 16} y="222" textAnchor="middle" fontSize="11" fontWeight="700" fill="#334155">
                {monthLabel(month)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function SalesTrend({
  rows,
  start,
  end,
  loading,
  onChange,
}: {
  rows: Point[];
  start: string;
  end: string;
  loading: boolean;
  onChange: (next: { start: string; end: string }) => void;
}) {
  const from = start <= end ? start : end;
  const to = start <= end ? end : start;
  const months = monthsBetween(from, to);
  const byMonth = new Map<string, SalesSplit>();
  for (const month of months) {
    byMonth.set(
      month,
      splitSales(rows.filter((row) => row.work_date.slice(0, 7) === month))
    );
  }
  const parts = splitSales(rows);
  const year = Number(from.slice(0, 4)) || new Date().getFullYear();
  const cards = [
    { label: '総売上', value: money(parts.sales), sub: `${rows.length}件`, tone: '' },
    { label: '配車収入', value: money(parts.ownIncome), sub: `自社で配車した ${parts.ownCount}件`, tone: 'border-teal-700 bg-teal-50' },
    { label: '他社配車のマージン', value: money(parts.margin), sub: `他社へ配車した ${parts.outsourcedCount}件`, tone: 'border-amber-600 bg-amber-50' },
    { label: '外注費', value: money(parts.cost), sub: parts.costMissing ? `仕入額が未設定 ${parts.costMissing}件` : '他社へ支払う金額', tone: '' },
    { label: '粗利益', value: money(parts.gross), sub: '配車収入 + マージン', tone: '' },
  ];

  return (
    <section className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cards.map((card) => (
          <div key={card.label} className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${card.tone}`}>
            <div className="text-sm font-extrabold text-slate-600">{card.label}</div>
            <div className="mt-1 text-2xl font-black text-black">{card.value}</div>
            <div className="text-xs font-bold text-slate-600">{card.sub}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-extrabold text-slate-700">
          開始
          <input
            type="date"
            value={start}
            onChange={(event) => event.target.value && onChange({ start: event.target.value, end })}
            className="mt-1 block h-12 rounded-xl border-2 border-slate-400 bg-white px-3 text-base font-black text-black"
          />
        </label>
        <label className="text-sm font-extrabold text-slate-700">
          終了
          <input
            type="date"
            value={end}
            onChange={(event) => event.target.value && onChange({ start, end: event.target.value })}
            className="mt-1 block h-12 rounded-xl border-2 border-slate-400 bg-white px-3 text-base font-black text-black"
          />
        </label>
        <button
          type="button"
          onClick={() => onChange({ start: `${year}-01-01`, end: `${year}-12-31` })}
          className="h-12 rounded-xl border-2 border-slate-400 bg-white px-4 font-black"
        >
          この年
        </button>
        <button
          type="button"
          onClick={() => onChange({ start: `${year - 1}-01-01`, end: `${year - 1}-12-31` })}
          className="h-12 rounded-xl border-2 border-slate-400 bg-white px-4 font-black"
        >
          前年
        </button>
      </div>
      <p className="text-sm font-bold text-slate-600">
        {from} から {to} まで。棒グラフは下から外注費、他社配車のマージン、配車収入です。三つを足すと総売上になります。
      </p>
      {loading && <p className="text-sm font-bold text-slate-600">集計しています...</p>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-black">月ごとの推移</h2>
          <div className="mb-3 flex flex-wrap gap-3 text-xs font-extrabold text-slate-700">
            {SLICES.map((slice) => (
              <span key={slice.key} className="inline-flex items-center gap-1">
                <span className="h-3 w-3 rounded-sm" style={{ background: slice.color }} />
                {slice.label}
              </span>
            ))}
          </div>
          {months.length === 0 ? <p className="text-sm font-bold text-slate-600">期間を指定してください。</p> : <Bars months={months} byMonth={byMonth} />}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-black">期間の内訳</h2>
          <Pie parts={parts} />
        </div>
      </div>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="bg-slate-800 text-left text-white">
                {['月', '総売上', '配車収入', '他社配車のマージン', '外注費', '粗利益'].map((label) => (
                  <th key={label} className="border border-slate-500 px-3 py-2 font-extrabold whitespace-nowrap">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((month) => {
                const item = byMonth.get(month) ?? splitSales([]);
                return (
                  <tr key={month}>
                    <td className="border border-slate-300 px-3 py-2 font-black">{monthLabel(month)}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-bold">{money(item.sales)}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-bold">{money(item.ownIncome)}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-bold">{money(item.margin)}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-bold">{money(item.cost)}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-black">{money(item.gross)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-black">
                <td className="border border-slate-300 px-3 py-2">合計</td>
                <td className="border border-slate-300 px-3 py-2 text-right">{money(parts.sales)}</td>
                <td className="border border-slate-300 px-3 py-2 text-right">{money(parts.ownIncome)}</td>
                <td className="border border-slate-300 px-3 py-2 text-right">{money(parts.margin)}</td>
                <td className="border border-slate-300 px-3 py-2 text-right">{money(parts.cost)}</td>
                <td className="border border-slate-300 px-3 py-2 text-right">{money(parts.gross)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </section>
  );
}
