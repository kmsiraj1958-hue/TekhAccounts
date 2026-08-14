import { prisma } from '../lib/prisma.js';
import {
  addCalendarDays,
  endOfLocalDay,
  formatYmd,
  startOfLocalDay,
  todayYmd,
  ymdParts,
} from './dates.js';

export const COMMERCIAL_V1_FROZEN = true;

export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'last_quarter'
  | 'this_fy'
  | 'last_fy'
  | 'custom'
  | 'all';

export type ReportKind = 'PERIOD' | 'AS_OF' | 'SNAPSHOT';

export type ReportPeriod = {
  key: PeriodPreset;
  from: Date | null;
  to: Date | null;
  fromYmd: string | null;
  toYmd: string | null;
  label: string;
  kind: ReportKind;
  timezone: string;
  currency: string;
  currencySymbol: string;
  fiscalYearStartMonth: number;
  companyName: string;
};

export type CompanyLocale = {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  currencySymbol: string;
  dateFormat: string;
  fiscalYearStartMonth: number;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtYmdNice(ymd: string) {
  const { y, m, d } = ymdParts(ymd);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export async function getCompanyLocale(companyId: string): Promise<CompanyLocale> {
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  const month = Number((c as { fiscalYearStartMonth?: number }).fiscalYearStartMonth ?? 7);
  return {
    id: c.id,
    name: c.name,
    timezone: c.timezone || 'Asia/Karachi',
    currency: c.currency || 'PKR',
    currencySymbol: (c as { currencySymbol?: string }).currencySymbol || (c.currency === 'PKR' ? 'Rs' : c.currency),
    dateFormat: (c as { dateFormat?: string }).dateFormat || 'DD/MM/YYYY',
    fiscalYearStartMonth: month >= 1 && month <= 12 ? month : 7,
  };
}

function mondayOf(ymd: string): string {
  const { y, m, d } = ymdParts(ymd);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dow = utc.getUTCDay(); // 0 Sun
  const offset = dow === 0 ? 6 : dow - 1;
  return addCalendarDays(ymd, -offset);
}

export function fiscalYearBounds(ymd: string, fyStartMonth: number): { fromYmd: string; toYmd: string; fyLabel: string } {
  const { y, m } = ymdParts(ymd);
  const startYear = m >= fyStartMonth ? y : y - 1;
  const fromYmd = formatYmd(startYear, fyStartMonth, 1);
  const endYear = fyStartMonth === 1 ? startYear : startYear + 1;
  const endMonth = fyStartMonth === 1 ? 12 : fyStartMonth - 1;
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  const toYmd = formatYmd(endYear, endMonth, lastDay);
  const fyLabel =
    fyStartMonth === 1 ? String(startYear) : `${startYear}–${String(endYear).slice(2)}`;
  return { fromYmd, toYmd, fyLabel };
}

export function fiscalQuarterBounds(ymd: string, fyStartMonth: number): { fromYmd: string; toYmd: string; q: number } {
  const { y, m } = ymdParts(ymd);
  const monthsFromFy = (m - fyStartMonth + 12) % 12;
  const q = Math.floor(monthsFromFy / 3) + 1;
  const startMonthOffset = (q - 1) * 3;
  const startAbs = fyStartMonth - 1 + startMonthOffset;
  const startYear = m >= fyStartMonth ? y : y - 1;
  const fromMonthIndex = startAbs;
  const fromYear = startYear + Math.floor(fromMonthIndex / 12);
  const fromMonth = (fromMonthIndex % 12) + 1;
  const fromYmd = formatYmd(fromYear, fromMonth, 1);
  const toMonthIndex = fromMonthIndex + 3;
  const toYear = startYear + Math.floor(toMonthIndex / 12);
  const toMonth = (toMonthIndex % 12) + 1;
  const toYmd = addCalendarDays(formatYmd(toYear, toMonth, 1), -1);
  return { fromYmd, toYmd, q };
}

export const PERIOD_PRESETS: Array<{ id: PeriodPreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This Week' },
  { id: 'last_week', label: 'Last Week' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'this_quarter', label: 'This Quarter' },
  { id: 'last_quarter', label: 'Last Quarter' },
  { id: 'this_fy', label: 'This Financial Year' },
  { id: 'last_fy', label: 'Last Financial Year' },
  { id: 'custom', label: 'Custom Range' },
  { id: 'all', label: 'All Time' },
];

function resolvePresetYmd(
  key: PeriodPreset,
  today: string,
  fyStart: number,
  fromStr?: string,
  toStr?: string,
): { fromYmd: string | null; toYmd: string | null; label: string } {
  if (key === 'custom' && fromStr && toStr) {
    return { fromYmd: fromStr.slice(0, 10), toYmd: toStr.slice(0, 10), label: `${fmtYmdNice(fromStr)} – ${fmtYmdNice(toStr)}` };
  }
  if (key === 'all') return { fromYmd: null, toYmd: null, label: 'All time' };

  if (key === 'today') return { fromYmd: today, toYmd: today, label: `Today (${fmtYmdNice(today)})` };
  if (key === 'yesterday') {
    const y = addCalendarDays(today, -1);
    return { fromYmd: y, toYmd: y, label: `Yesterday (${fmtYmdNice(y)})` };
  }
  if (key === 'this_week') {
    const from = mondayOf(today);
    const to = addCalendarDays(from, 6);
    return { fromYmd: from, toYmd: to, label: `This week (${fmtYmdNice(from)} – ${fmtYmdNice(to)})` };
  }
  if (key === 'last_week') {
    const thisMon = mondayOf(today);
    const from = addCalendarDays(thisMon, -7);
    const to = addCalendarDays(from, 6);
    return { fromYmd: from, toYmd: to, label: `Last week (${fmtYmdNice(from)} – ${fmtYmdNice(to)})` };
  }
  if (key === 'this_month') {
    const { y, m } = ymdParts(today);
    const from = formatYmd(y, m, 1);
    const to = addCalendarDays(formatYmd(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1), -1);
    return { fromYmd: from, toYmd: to, label: `This month (${MONTHS[m - 1]} ${y})` };
  }
  if (key === 'last_month') {
    const { y, m } = ymdParts(today);
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    const from = formatYmd(ly, lm, 1);
    const to = addCalendarDays(formatYmd(y, m, 1), -1);
    return { fromYmd: from, toYmd: to, label: `Last month (${MONTHS[lm - 1]} ${ly})` };
  }
  if (key === 'this_quarter') {
    const q = fiscalQuarterBounds(today, fyStart);
    return { fromYmd: q.fromYmd, toYmd: q.toYmd, label: `This quarter Q${q.q} (${fmtYmdNice(q.fromYmd)} – ${fmtYmdNice(q.toYmd)})` };
  }
  if (key === 'last_quarter') {
    const thisQ = fiscalQuarterBounds(today, fyStart);
    const prevDay = addCalendarDays(thisQ.fromYmd, -1);
    const q = fiscalQuarterBounds(prevDay, fyStart);
    return { fromYmd: q.fromYmd, toYmd: q.toYmd, label: `Last quarter Q${q.q} (${fmtYmdNice(q.fromYmd)} – ${fmtYmdNice(q.toYmd)})` };
  }
  if (key === 'this_fy') {
    const fy = fiscalYearBounds(today, fyStart);
    return { fromYmd: fy.fromYmd, toYmd: fy.toYmd, label: `This financial year ${fy.fyLabel} (${fmtYmdNice(fy.fromYmd)} – ${fmtYmdNice(fy.toYmd)})` };
  }
  if (key === 'last_fy') {
    const thisFy = fiscalYearBounds(today, fyStart);
    const prev = addCalendarDays(thisFy.fromYmd, -1);
    const fy = fiscalYearBounds(prev, fyStart);
    return { fromYmd: fy.fromYmd, toYmd: fy.toYmd, label: `Last financial year ${fy.fyLabel} (${fmtYmdNice(fy.fromYmd)} – ${fmtYmdNice(fy.toYmd)})` };
  }
  return { fromYmd: null, toYmd: null, label: 'All time' };
}

const ALIASES: Record<string, PeriodPreset> = {
  week: 'this_week',
  month: 'this_month',
  year: 'this_fy',
  last_month: 'last_month',
  quarter: 'this_quarter',
  fy: 'this_fy',
  ytd: 'this_fy',
  mtd: 'this_month',
};

export function normalizePreset(period?: string | null): PeriodPreset {
  if (!period) return 'this_fy';
  const raw = period.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (PERIOD_PRESETS.some((p) => p.id === raw)) return raw as PeriodPreset;
  if (ALIASES[raw]) return ALIASES[raw];
  return 'this_fy';
}

export async function resolveCompanyPeriod(
  companyId: string,
  opts?: { period?: string; from?: string; to?: string; kind?: ReportKind },
): Promise<ReportPeriod> {
  const loc = await getCompanyLocale(companyId);
  const tz = loc.timezone;
  const today = todayYmd(tz);
  let key = normalizePreset(opts?.period);
  if (opts?.from && opts?.to) key = 'custom';
  const resolved = resolvePresetYmd(key, today, loc.fiscalYearStartMonth, opts?.from, opts?.to);
  const from = resolved.fromYmd ? startOfLocalDay(resolved.fromYmd, tz) : null;
  const to = resolved.toYmd ? endOfLocalDay(resolved.toYmd, tz) : null;
  const kind = opts?.kind || 'PERIOD';
  let label = resolved.label;
  if (kind === 'AS_OF') {
    const asOf = resolved.toYmd || today;
    label = `As of ${fmtYmdNice(asOf)}`;
  } else if (kind === 'SNAPSHOT') {
    label = 'Current Snapshot';
  } else if (key !== 'all' && !label.toLowerCase().startsWith('period')) {
    label = label.startsWith('This') || label.startsWith('Last') || label.startsWith('Today') || label.startsWith('Yesterday')
      ? label
      : `Period: ${label}`;
  }
  return {
    key,
    from,
    to,
    fromYmd: resolved.fromYmd,
    toYmd: resolved.toYmd,
    label,
    kind,
    timezone: tz,
    currency: loc.currency,
    currencySymbol: loc.currencySymbol,
    fiscalYearStartMonth: loc.fiscalYearStartMonth,
    companyName: loc.name,
  };
}

/** @deprecated Use resolveCompanyPeriod. Kept for non-company unit helpers. */
export function resolveReportPeriod(period?: string, fromStr?: string, toStr?: string) {
  const key = normalizePreset(period);
  const today = todayYmd();
  const resolved = resolvePresetYmd(key, today, 7, fromStr, toStr);
  return {
    key,
    from: resolved.fromYmd ? startOfLocalDay(resolved.fromYmd) : null,
    to: resolved.toYmd ? endOfLocalDay(resolved.toYmd) : null,
    label: resolved.label,
  };
}

export function entryDateInRange(where: { gte?: Date | null; lte?: Date | null }) {
  if (!where.gte && !where.lte) return {};
  return { date: { ...(where.gte ? { gte: where.gte } : {}), ...(where.lte ? { lte: where.lte } : {}) } };
}

export function periodMeta(period: ReportPeriod) {
  const printKind =
    period.kind === 'AS_OF' ? 'As of' : period.kind === 'SNAPSHOT' ? 'Current Snapshot' : 'Period';
  return {
    period: period.key,
    periodLabel: period.label,
    printKind,
    kind: period.kind,
    dateFrom: period.from?.toISOString() ?? null,
    dateTo: period.to?.toISOString() ?? null,
    fromYmd: period.kind === 'SNAPSHOT' ? null : period.fromYmd,
    toYmd: period.kind === 'SNAPSHOT' ? null : period.kind === 'AS_OF' ? period.toYmd : period.toYmd,
    currency: period.currency,
    currencySymbol: period.currencySymbol,
    timezone: period.timezone,
    companyName: period.companyName,
    generatedAt: new Date().toISOString(),
  };
}

export function comparisonRange(period: ReportPeriod): { from: Date | null; to: Date | null } {
  if (!period.fromYmd || !period.toYmd) return { from: null, to: null };
  const from = ymdParts(period.fromYmd);
  const to = ymdParts(period.toYmd);
  const days =
    (Date.UTC(to.y, to.m - 1, to.d) - Date.UTC(from.y, from.m - 1, from.d)) / 86400000 + 1;
  const prevTo = addCalendarDays(period.fromYmd, -1);
  const prevFrom = addCalendarDays(prevTo, -(days - 1));
  return {
    from: startOfLocalDay(prevFrom, period.timezone),
    to: endOfLocalDay(prevTo, period.timezone),
  };
}
