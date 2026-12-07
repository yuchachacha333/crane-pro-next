'use client';

import { monthLabel, monthsBetween, splitSales, type SalesJob, type SalesSplit } from '@/lib/sales-split';

type Point = SalesJob & { work_date: string };

const money = (value: number) => `¥${Math.round(value).toLocaleString('ja-JP')}`;

function yenShort(value: number) {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '−' : '';
  const abs = Math.abs(rounded);
  if (abs >= 10000) {
    const man = abs / 10000;
    const digits = man >= 100 ? Math.round(man) : Math.round(man * 10) / 10;
    return `${sign}${digits.toLocaleString('ja-JP')}万`;
  }
  return `${sign}${abs.toLocaleString('ja-JP')}`;
}

const SLICES = [
  { key: 'ownIncome' as const, label: '配車収入', color: '#4f46e5', ink: '#ffffff' },
  { key: 'margin' as const, label: '他社配車のマージン', color: '#0284c7', ink: '#ffffff' },
  { key: 'cost' as const, label: '外注費', color: '#94a3b8', ink: '#0f172a' },
  { key: 'unassignedSales' as const, label: '未配車', color: '#f43f5e', ink: '#ffffff' },
];

function Pie({ parts }: { parts: SalesSplit }) {
  const slices = SLICES.map((slice) => ({ ...slice, value: Math.max(0, parts[slice.key]) })).filter((slice) => slice.value > 0);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const r = 58;
  const circ = 2 * Math.PI * r;
  let walked = 0;
  const rings = slices.map((slice) => {
    const share = total ? slice.value / total : 0;
    const length = share * circ;
    const gap = slices.length > 1 ? Math.min(6, length * 0.08) : 0;
    const ring = { ...slice, length: Math.max(0, length - gap), offset: walked, share: Math.round(share * 1000) / 10 };
    walked += length;
    return ring;
  });
  return (
    <div className="flex flex-col items-center gap-4">
      <svg viewBox="0 0 200 200" className="h-52 w-52 shrink-0" role="img" aria-label="期間の売上内訳">
        <circle cx="100" cy="100" r={r} fill="none" stroke="#e2e8f0" strokeWidth="26" />
        {rings.map((slice) => (
          <circle
            key={slice.key}
            cx="100"
            cy="100"
            r={r}
            fill="none"
            stroke={slice.color}
            strokeWidth="26"
            strokeLinecap="butt"
            strokeDasharray={`${slice.length} ${circ - slice.length}`}
            strokeDashoffset={-slice.offset}
            transform="rotate(-90 100 100)"
          />
        ))}
        <text x="100" y="94" textAnchor="middle" fontSize="13" fontWeight="700" fill="#64748b">
          総売上
        </text>
        <text x="100" y="118" textAnchor="middle" fontSize="18" fontWeight="800" fill="#0f172a">
          {yenShort(parts.sales)}
        </text>
      </svg>
      <ul className="min-w-0 flex-1 space-y-3 text-sm font-bold">
        {SLICES.filter((slice) => slice.key !== 'unassignedSales' || parts.unassignedCount > 0).map((slice) => {
          const value = parts[slice.key];
          const shown = rings.find((item) => item.key === slice.key);
          return (
            <li key={slice.key} className="flex items-start gap-2">
              <span className="mt-1 h-3 w-3 shrink-0" style={{ background: slice.color }} />
              <span>
                <span className="block text-slate-600">{slice.label}</span>
                <span className="text-base font-black text-black">
                  {money(value)}
                  {shown ? <span className="ml-2 text-sm text-slate-500">{shown.share}%</span> : ''}
                </span>
              </span>
            </li>
          );
        })}
        {parts.margin < 0 && <li className="text-xs font-bold text-rose-700">他社配車のマージンがマイナスのため、円には入れていません。</li>}
      </ul>
    </div>
  );
}

function Bars({ months, byMonth }: { months: string[]; byMonth: Map<string, SalesSplit> }) {
  const heightOf = (parts?: SalesSplit) =>
    Math.max(0, parts?.ownIncome ?? 0) +
    Math.max(0, parts?.margin ?? 0) +
    Math.max(0, parts?.cost ?? 0) +
    Math.max(0, parts?.unassignedSales ?? 0);
  const peak = Math.max(1, ...months.map((month) => heightOf(byMonth.get(month))));
  const left = 52;
  const top = 26;
  const plotH = 176;
  const slot = 56;
  const width = Math.max(640, left + months.length * slot + 12);
  const height = top + plotH + 32;
  const base = top + plotH;
  const marks = [0, 0.5, 1];
  return (
    <div className={months.length > 18 ? 'overflow-x-auto' : ''}>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full max-w-full" role="img" aria-label="月ごとの売上内訳">
        {marks.map((mark) => {
          const y = base - plotH * mark;
          return (
            <g key={mark}>
              <line x1={left} x2={width - 8} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray={mark === 0 ? '0' : '4 4'} />
              <text x={left - 8} y={y + 4} textAnchor="end" fontSize="11" fontWeight="700" fill="#64748b">
                {yenShort(peak * mark)}
              </text>
            </g>
          );
        })}
        {months.map((month, index) => {
          const parts = byMonth.get(month);
          const x = left + index * slot + 10;
          let y = base;
          const layers = [
            { key: 'cost', value: Math.max(0, parts?.cost ?? 0), color: '#94a3b8', ink: '#0f172a' },
            { key: 'margin', value: Math.max(0, parts?.margin ?? 0), color: '#0284c7', ink: '#ffffff' },
            { key: 'open', value: Math.max(0, parts?.unassignedSales ?? 0), color: '#f43f5e', ink: '#ffffff' },
            { key: 'own', value: Math.max(0, parts?.ownIncome ?? 0), color: '#4f46e5', ink: '#ffffff' },
          ];
          const drawn = layers.map((layer) => {
            const h = (layer.value / peak) * plotH;
            y -= h;
            return { ...layer, h, y };
          });
          const topY = drawn.reduce((min, layer) => (layer.h > 0 ? Math.min(min, layer.y) : min), base);
          const seams = drawn.filter((layer) => layer.h > 0).slice(1);
          return (
            <g key={month}>
              {drawn.map((layer) =>
                layer.h > 0 ? (
                  <g key={layer.key}>
                    <rect x={x} y={layer.y} width="32" height={layer.h} fill={layer.color} />
                    {layer.h >= 22 ? (
                      <text x={x + 16} y={layer.y + layer.h / 2 + 4} textAnchor="middle" fontSize="10" fontWeight="800" fill={layer.ink}>
                        {yenShort(layer.value)}
                      </text>
                    ) : null}
                  </g>
                ) : null
              )}
              {seams.map((layer) => (
                <line key={`seam-${layer.key}`} x1={x} x2={x + 32} y1={layer.y} y2={layer.y} stroke="#ffffff" strokeWidth="2.5" />
              ))}
              {topY < base ? <rect x={x + 0.5} y={topY + 0.5} width="31" height={base - topY - 1} fill="none" stroke="#0f172a" strokeWidth="1.25" /> : null}
              <text x={x + 16} y={Math.max(14, topY - 8)} textAnchor="middle" fontSize="11" fontWeight="800" fill="#0f172a">
                {yenShort(parts?.sales ?? 0)}
              </text>
              <text x={x + 16} y={base + 18} textAnchor="middle" fontSize="11" fontWeight="700" fill="#334155">
                {monthLabel(month)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function SalesCards({ parts, jobCount }: { parts: SalesSplit; jobCount: number }) {
  const cards = [
    { label: '総売上', value: money(parts.sales), sub: `${jobCount}件`, tone: '' },
    { label: '配車収入', value: money(parts.ownIncome), sub: `自社オペレーター ${parts.ownCount}件`, tone: 'border-indigo-500 bg-indigo-50' },
    { label: '他社配車のマージン', value: money(parts.margin), sub: `他社へ配車した ${parts.outsourcedCount}件`, tone: 'border-sky-600 bg-sky-50' },
    { label: '外注費', value: money(parts.cost), sub: parts.costMissing ? `仕入額が未設定 ${parts.costMissing}件` : '他社へ支払う金額', tone: '' },
    {
      label: '粗利益',
      value: money(parts.gross),
      sub: parts.sales ? `配車収入 + マージン　${Math.round((parts.gross / parts.sales) * 1000) / 10}%` : '配車収入 + マージン',
      tone: '',
    },
  ];
  if (parts.unassignedCount > 0) {
    cards.splice(2, 0, {
      label: '未配車',
      value: money(parts.unassignedSales),
      sub: `オペレーターも庸車も空 ${parts.unassignedCount}件`,
      tone: 'border-rose-400 bg-rose-50',
    });
  }
  return (
    <div className={`grid grid-cols-2 gap-3 ${cards.length > 5 ? 'xl:grid-cols-6' : 'lg:grid-cols-5'}`}>
      {cards.map((card) => (
        <div key={card.label} className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${card.tone}`}>
          <div className="text-sm font-extrabold text-slate-600">{card.label}</div>
          <div className="mt-1 text-2xl font-black text-black">{card.value}</div>
          <div className="text-xs font-bold text-slate-600">{card.sub}</div>
        </div>
      ))}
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

  return (
    <section className="space-y-4">
      <SalesCards parts={parts} jobCount={rows.length} />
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
        {from} から {to} まで。棒の上は総売上、棒の中は内訳の金額です。配車収入は自社オペレーターが入っている配車だけです。
      </p>
      {loading && <p className="text-sm font-bold text-slate-600">集計しています...</p>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_22rem]">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-black">月ごとの推移</h2>
          <div className="mb-3 flex flex-wrap gap-3 text-xs font-extrabold text-slate-700">
            {SLICES.filter((slice) => slice.key !== 'unassignedSales' || parts.unassignedCount > 0).map((slice) => (
              <span key={slice.key} className="inline-flex items-center gap-1">
                <span className="h-3 w-3" style={{ background: slice.color }} />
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
                {['月', '総売上', '配車収入', '未配車', '他社配車のマージン', '外注費', '粗利益'].map((label) => (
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
                    <td className="border border-slate-300 px-3 py-2 text-right font-bold">{money(item.unassignedSales)}</td>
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
                <td className="border border-slate-300 px-3 py-2 text-right">{money(parts.unassignedSales)}</td>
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
