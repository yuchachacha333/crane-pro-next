import { billingPeriod } from '@/lib/billing';
import { calculateWorkHours } from '@/lib/crane-utils';

/** 配車の基本料金と同じ、1日の所定労働時間。 */
export const STANDARD_DAY_HOURS = 8;

/** 自社給与の締日。20日締めは前月21日から当月20日まで。 */
export const PAYROLL_CLOSE_DAY = 20;

/** 山科重機工業の従業員に使う日給。オペレータマスタの日給が空のときに使う。 */
export const YAMASHINA_DAILY_WAGE = 20_000;

export function isYamashinaCompany(companyName: string | null | undefined) {
  return String(companyName || '').replace(/[\s\u3000]/g, '').includes('山科重機工業');
}

/** 会社の規定日給。山科重機工業以外は、従業員ごとの日給が無いと給与を出せない。 */
export function companyDailyWage(companyName: string | null | undefined): number | null {
  return isYamashinaCompany(companyName) ? YAMASHINA_DAILY_WAGE : null;
}

/** 従業員の日給。入力があればそれを使い、空なら会社の規定日給に戻す。 */
export function resolveDailyWage(
  wage: number | string | null | undefined,
  companyName: string | null | undefined
): number | null {
  if (wage != null && String(wage).trim() !== '') {
    const amount = Number(wage);
    if (Number.isFinite(amount)) return amount;
  }
  return companyDailyWage(companyName);
}

/** 日給 × 日数。日給が無いときは null。 */
export function payrollAmount(dailyWage: number | null, days: number): number | null {
  if (dailyWage == null || !Number.isFinite(days)) return null;
  return Math.round(dailyWage * days);
}

/** 時間外金額。日給を所定8時間で割った額に、8時間を超えた時間を掛ける。 */
export function overtimeAmount(dailyWage: number | null, hours: number): number | null {
  if (dailyWage == null || !Number.isFinite(hours)) return null;
  return Math.round((dailyWage / STANDARD_DAY_HOURS) * hours);
}

export function payrollPeriod(closingMonth: string): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}$/.test(closingMonth)) return null;
  return billingPeriod(String(PAYROLL_CLOSE_DAY), `${closingMonth}-${String(PAYROLL_CLOSE_DAY).padStart(2, '0')}`);
}

/** その日が属する給与月度。締め日の年月を返す。 */
export function payrollClosingMonth(iso: string): string {
  const period = billingPeriod(String(PAYROLL_CLOSE_DAY), iso);
  return period ? period.end.slice(0, 7) : iso.slice(0, 7);
}

export type AttendanceJob = {
  id: string;
  work_date: string;
  operator_code?: string | null;
  operator_name?: string | null;
  supplier_name?: string | null;
  is_cancelled?: boolean | null;
  is_day_off?: boolean | null;
  shift_type?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  work_hours?: number | null;
  site_name?: string | null;
  customer_name?: string | null;
  requested_model?: string | null;
  unit_price?: number | null;
  total_sales_amount?: number | null;
};

/** その配車で稼いだ額。売上合計があればそれを、無ければ基本単価を使う。 */
export function jobSales(job: Pick<AttendanceJob, 'unit_price' | 'total_sales_amount'>): number | null {
  const total = job.total_sales_amount == null ? null : Number(job.total_sales_amount);
  const unit = job.unit_price == null ? null : Number(job.unit_price);
  const totalOk = total != null && Number.isFinite(total);
  const unitOk = unit != null && Number.isFinite(unit);
  if (totalOk && total !== 0) return Math.round(total);
  if (unitOk && unit !== 0) return Math.round(unit);
  if ((totalOk && total === 0) || (unitOk && unit === 0)) return 0;
  return null;
}

export type OperatorMaster = {
  code?: string | null;
  name?: string | null;
  sort_order?: number | null;
  /** 従業員ごとの日給。空なら会社の規定日給を使う。 */
  daily_wage?: number | string | null;
};

export type DayJob = {
  id: string;
  site: string;
  customer: string;
  model: string;
  shift: string;
  night: boolean;
  start: string;
  end: string;
  hours: number | null;
  sales: number | null;
};

export type AttendanceDay = {
  date: string;
  jobs: DayJob[];
  hours: number;
  regular: number;
  overtime: number;
  night: boolean;
  missing: boolean;
  /** 作業日が今日より後なら予定。今日までを出勤とする。 */
  scheduled: boolean;
  /** その日の配車で稼いだ額。未入力の配車しか無い日は null。 */
  sales: number | null;
  salesMissing: number;
};

export type AttendancePerson = {
  key: string;
  code: string;
  name: string;
  registered: boolean;
  sortOrder: number;
  days: AttendanceDay[];
  dayCount: number;
  scheduledDays: number;
  jobCount: number;
  scheduledJobs: number;
  hours: number;
  scheduledHours: number;
  regular: number;
  overtime: number;
  scheduledOvertime: number;
  nightDays: number;
  scheduledNightDays: number;
  missingJobs: number;
  /** 今日までの出勤日数。予定は含まない。 */
  workedDays: number;
  /** 今日までの日勤日数。夜勤の日は含めない。 */
  dayWorked: number;
  /** 今日までの夜勤日数。 */
  nightWorked: number;
  dayScheduled: number;
  nightScheduled: number;
  /** 今日までの、1日8時間を超えた時間。 */
  overtimeWorked: number;
  /** この従業員の日給。未設定なら null。 */
  dailyWage: number | null;
  dayPay: number | null;
  nightPay: number | null;
  overtimePay: number | null;
  /** 日勤額 + 夜勤金額 + 時間外金額。予定は含めない。 */
  pay: number | null;
  /** 予定日の日給と時間外。給与には含めない。 */
  scheduledPay: number | null;
  /** 今日までの配車で稼いだ額。未入力の日は salesMissing に数える。 */
  sales: number | null;
  salesMissing: number;
  /** 明日以降の配車で稼ぐ予定額。 */
  scheduledSales: number | null;
  scheduledSalesMissing: number;
};

function text(value: string | null | undefined) {
  return String(value || '').trim();
}

export function isNightShift(shift: string | null | undefined) {
  return text(shift).includes('夜');
}

export function jobHours(job: Pick<AttendanceJob, 'work_hours' | 'start_time' | 'end_time'>): number | null {
  if (job.work_hours != null && Number.isFinite(Number(job.work_hours))) return Number(job.work_hours);
  return calculateWorkHours(job.start_time || '', job.end_time || '');
}

function roundHours(value: number) {
  return Math.round(value * 10) / 10;
}

/** 自社オペレーターの配車。キャンセルと、オペレーターが空の庸車は除く。 */
export function isEmployeeJob(job: AttendanceJob) {
  if (job.is_cancelled || job.is_day_off) return false;
  const name = text(job.operator_name);
  const code = text(job.operator_code);
  if (!name && !code) return false;
  if (text(job.supplier_name) && !name) return false;
  return true;
}

export function buildAttendance(
  operators: OperatorMaster[],
  jobs: AttendanceJob[],
  today: string,
  companyName = ''
): AttendancePerson[] {
  const byCode = new Map<string, OperatorMaster>();
  const byName = new Map<string, OperatorMaster>();
  for (const operator of operators) {
    const name = text(operator.name);
    const code = text(operator.code);
    if (!name && !code) continue;
    if (code && !byCode.has(code)) byCode.set(code, operator);
    if (name && !byName.has(name)) byName.set(name, operator);
  }

  const people = new Map<string, AttendancePerson>();
  const ensure = (operator: OperatorMaster | undefined, fallbackName: string) => {
    const code = text(operator?.code);
    const name = text(operator?.name) || fallbackName || '氏名未入力';
    const key = operator ? `op:${code || name}` : `name:${fallbackName}`;
    const current = people.get(key);
    if (current) return current;
    const created: AttendancePerson = {
      key,
      code,
      name,
      registered: Boolean(operator),
      sortOrder: Number(operator?.sort_order) || 0,
      days: [],
      dayCount: 0,
      scheduledDays: 0,
      jobCount: 0,
      scheduledJobs: 0,
      hours: 0,
      scheduledHours: 0,
      regular: 0,
      overtime: 0,
      scheduledOvertime: 0,
      nightDays: 0,
      scheduledNightDays: 0,
      missingJobs: 0,
      workedDays: 0,
      dayWorked: 0,
      nightWorked: 0,
      dayScheduled: 0,
      nightScheduled: 0,
      overtimeWorked: 0,
      dailyWage: resolveDailyWage(operator?.daily_wage, companyName),
      dayPay: null,
      nightPay: null,
      overtimePay: null,
      pay: null,
      scheduledPay: null,
      sales: null,
      salesMissing: 0,
      scheduledSales: null,
      scheduledSalesMissing: 0,
    };
    people.set(key, created);
    return created;
  };

  for (const operator of byCode.values()) ensure(operator, text(operator.name));
  for (const operator of byName.values()) {
    if (!text(operator.code) || !byCode.has(text(operator.code))) ensure(operator, text(operator.name));
  }

  const dayBucket = new Map<string, Map<string, AttendanceDay>>();
  for (const job of jobs) {
    if (!isEmployeeJob(job)) continue;
    const code = text(job.operator_code);
    const name = text(job.operator_name);
    const operator = (code && byCode.get(code)) || (name && byName.get(name)) || undefined;
    const person = ensure(operator, name || code);
    const date = text(job.work_date);
    if (!date) continue;
    const days = dayBucket.get(person.key) ?? new Map<string, AttendanceDay>();
    dayBucket.set(person.key, days);
    const day = days.get(date) ?? {
      date,
      jobs: [],
      hours: 0,
      regular: 0,
      overtime: 0,
      night: false,
      missing: false,
      scheduled: date > today,
      sales: null,
      salesMissing: 0,
    };
    const hours = jobHours(job);
    const night = isNightShift(job.shift_type);
    day.jobs.push({
      id: job.id,
      site: text(job.site_name),
      customer: text(job.customer_name),
      model: text(job.requested_model),
      shift: text(job.shift_type) || '昼',
      night,
      start: text(job.start_time),
      end: text(job.end_time),
      hours,
      sales: jobSales(job),
    });
    if (night) day.night = true;
    if (hours == null) day.missing = true;
    else day.hours += hours;
    days.set(date, day);
  }

  for (const person of people.values()) {
    const days = [...(dayBucket.get(person.key)?.values() ?? [])];
    days.sort((a, b) => a.date.localeCompare(b.date) || a.jobs[0].id.localeCompare(b.jobs[0].id));
    for (const day of days) {
      day.jobs.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
      day.hours = roundHours(day.hours);
      day.regular = roundHours(Math.min(day.hours, STANDARD_DAY_HOURS));
      day.overtime = roundHours(Math.max(0, day.hours - STANDARD_DAY_HOURS));
      const knownSales = day.jobs.reduce((sum, job) => sum + (job.sales ?? 0), 0);
      day.salesMissing = day.jobs.filter((job) => job.sales == null).length;
      day.sales = day.salesMissing === day.jobs.length ? null : knownSales;
      person.hours += day.hours;
      person.regular += day.regular;
      person.overtime += day.overtime;
      person.jobCount += day.jobs.length;
      person.missingJobs += day.jobs.filter((job) => job.hours == null).length;
      if (day.night) person.nightDays += 1;
      if (day.scheduled) {
        person.scheduledDays += 1;
        person.scheduledJobs += day.jobs.length;
        person.scheduledHours += day.hours;
        person.scheduledOvertime += day.overtime;
        person.scheduledSalesMissing += day.salesMissing;
        if (day.sales != null) person.scheduledSales = (person.scheduledSales ?? 0) + day.sales;
        if (day.night) {
          person.scheduledNightDays += 1;
          person.nightScheduled += 1;
        } else person.dayScheduled += 1;
      } else if (day.night) {
        person.nightWorked += 1;
        person.overtimeWorked += day.overtime;
      } else {
        person.dayWorked += 1;
        person.overtimeWorked += day.overtime;
      }
      if (!day.scheduled) {
        person.salesMissing += day.salesMissing;
        if (day.sales != null) person.sales = (person.sales ?? 0) + day.sales;
      }
    }
    person.days = days;
    person.dayCount = days.length;
    person.workedDays = person.dayCount - person.scheduledDays;
    person.overtimeWorked = roundHours(person.overtimeWorked);
    person.dayPay = payrollAmount(person.dailyWage, person.dayWorked);
    person.nightPay = payrollAmount(person.dailyWage, person.nightWorked);
    person.overtimePay = overtimeAmount(person.dailyWage, person.overtimeWorked);
    person.pay =
      person.dailyWage == null ? null : (person.dayPay ?? 0) + (person.nightPay ?? 0) + (person.overtimePay ?? 0);
    const scheduledOvertimePay = overtimeAmount(person.dailyWage, person.scheduledOvertime);
    person.scheduledPay =
      person.dailyWage == null
        ? null
        : (payrollAmount(person.dailyWage, person.dayScheduled + person.nightScheduled) ?? 0) + (scheduledOvertimePay ?? 0);
    person.hours = roundHours(person.hours);
    person.scheduledHours = roundHours(person.scheduledHours);
    person.regular = roundHours(person.regular);
    person.overtime = roundHours(person.overtime);
    person.scheduledOvertime = roundHours(person.scheduledOvertime);
  }

  return [...people.values()].sort(
    (a, b) => b.dayCount - a.dayCount || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ja')
  );
}
