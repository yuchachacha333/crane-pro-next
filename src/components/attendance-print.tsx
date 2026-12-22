'use client';

import { overtimeAmount, type AttendancePerson } from '@/lib/attendance';
import { formatJapaneseMonthDay, getWeekday } from '@/lib/crane-utils';

function hoursOf(value: number) {
  return `${Math.round(value * 10) / 10}h`;
}

function money(value: number | null) {
  if (value == null) return '—';
  return `¥${Math.round(value).toLocaleString('ja-JP')}`;
}

function jobRows(person: AttendancePerson) {
  return person.days.reduce((sum, day) => sum + Math.max(day.jobs.length, 1), 0);
}

export default function AttendancePrint({
  companyName,
  monthLabel,
  periodLabel,
  people,
}: {
  companyName: string;
  monthLabel: string;
  periodLabel: string;
  people: AttendancePerson[];
}) {
  return (
    <div className="attendance-print" aria-hidden="true">
      <style>{`
        .attendance-print { display: none; }
        @media print {
          @page { size: A4 portrait; margin: 7mm 8mm; }
          html, body { background: #fff !important; }
          .attendance-screen { display: none !important; }
          .attendance-print { display: block !important; color: #000; font-family: "Yu Gothic", "Yu Gothic UI", "Hiragino Sans", Meiryo, sans-serif; }
          .attendance-sheet { break-after: page; page-break-after: always; }
          .attendance-sheet:last-child { break-after: auto; page-break-after: auto; }
          .attendance-sheet h1 { margin: 0; font-size: 15px; font-weight: 800; }
          .attendance-sheet .meta { margin: 1mm 0 2mm; font-size: 11px; font-weight: 700; }
          .attendance-sheet table { width: 100%; border-collapse: collapse; table-layout: fixed; }
          .attendance-sheet th, .attendance-sheet td { border: 0.3mm solid #222; padding: 0.6mm 1.2mm; vertical-align: middle; }
          .attendance-sheet th { background: #eee; font-weight: 800; text-align: center; }
          .attendance-sheet .num { text-align: right; white-space: nowrap; }
          .attendance-sheet .sum { margin-bottom: 2.5mm; font-size: 10px; }
          .attendance-sheet .sum th, .attendance-sheet .sum td { padding: 0.8mm 1.2mm; }
          .attendance-sheet .detail { font-size: 8.5px; line-height: 1.15; }
          .attendance-sheet .detail td { min-height: 6.2mm; white-space: normal; overflow-wrap: anywhere; }
          .attendance-sheet .detail td.num, .attendance-sheet .detail td.keep { white-space: nowrap; }
          .attendance-sheet.tight .detail { font-size: 7.5px; }
          .attendance-sheet.tight .detail td { min-height: 5.4mm; }
          .attendance-sheet .note { margin-top: 1.5mm; font-size: 8px; }
        }
      `}</style>
      {people.map((person) => {
        const rows = jobRows(person);
        const wage = person.dailyWage;
        return (
          <section key={person.key} className={rows > 30 ? 'attendance-sheet tight' : 'attendance-sheet'}>
            <h1>出勤・給与　{person.name}</h1>
            <p className="meta">
              {companyName}　{monthLabel}　{periodLabel}
              {person.code ? `　コード ${person.code}` : ''}
            </p>
            <table className="sum">
              <thead>
                <tr>
                  <th>日給</th>
                  <th>日勤</th>
                  <th>夜勤</th>
                  <th>残業</th>
                  <th>給与合計</th>
                  <th>稼いだ額</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="num">{wage == null ? '未設定' : money(wage)}</td>
                  <td className="num">
                    {person.dayWorked}日　{money(person.dayPay)}
                  </td>
                  <td className="num">
                    {person.nightWorked}日　{money(person.nightPay)}
                  </td>
                  <td className="num">
                    {hoursOf(person.overtimeWorked)}　{money(person.overtimePay)}
                  </td>
                  <td className="num">{money(person.pay)}</td>
                  <td className="num">
                    {person.workedDays === 0 ? money(0) : money(person.sales)}
                    {person.salesMissing ? `　未入力${person.salesMissing}` : ''}
                  </td>
                </tr>
                {person.scheduledDays > 0 && (
                  <tr>
                    <td>予定</td>
                    <td className="num">{person.dayScheduled}日</td>
                    <td className="num">{person.nightScheduled}日</td>
                    <td className="num">{hoursOf(person.scheduledOvertime)}</td>
                    <td className="num">{money(person.scheduledPay)}</td>
                    <td className="num">{money(person.scheduledSales)}</td>
                  </tr>
                )}
              </tbody>
            </table>
            <table className="detail">
              <colgroup>
                <col style={{ width: '13%' }} />
                <col style={{ width: '5%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '18%' }} />
                <col style={{ width: '16%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '8%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '10%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>日付</th>
                  <th>曜</th>
                  <th>区分</th>
                  <th>現場</th>
                  <th>得意先</th>
                  <th>機種</th>
                  <th>時間</th>
                  <th>売上</th>
                  <th>その日の給与</th>
                </tr>
              </thead>
              <tbody>
                {person.days.flatMap((day) => {
                  const overtimePay = overtimeAmount(wage, day.overtime);
                  const dayPay = wage == null ? null : wage + (overtimePay ?? 0);
                  return day.jobs.map((job, index) => (
                    <tr key={job.id}>
                      <td className="keep">{index === 0 ? formatJapaneseMonthDay(day.date) : ''}</td>
                      <td className="keep" style={{ textAlign: 'center' }}>{index === 0 ? getWeekday(day.date) : ''}</td>
                      <td className="keep" style={{ textAlign: 'center' }}>
                        {index === 0 ? `${day.night ? '夜勤' : '日勤'}${day.scheduled ? '・予定' : ''}` : ''}
                      </td>
                      <td>{job.site || '現場未入力'}</td>
                      <td>{job.customer || '—'}</td>
                      <td>{job.model || '—'}</td>
                      <td className="num">{job.hours == null ? '未入力' : hoursOf(job.hours)}</td>
                      <td className="num">{index === 0 ? money(day.sales) : ''}</td>
                      <td className="num">{index === 0 ? money(dayPay) : ''}</td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
            <p className="note">
              出勤 {person.workedDays}日（日勤 {person.dayWorked}日、夜勤 {person.nightWorked}日）。今日までの分が給与で、予定は含みません。
            </p>
          </section>
        );
      })}
    </div>
  );
}
