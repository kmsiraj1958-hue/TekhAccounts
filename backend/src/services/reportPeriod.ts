export type PeriodKey = 'week' | 'month' | 'year' | 'all';

export type ReportPeriod = {
  key: PeriodKey;
  from: Date | null;
  to: Date | null;
  label: string;
};

function endOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function resolveReportPeriod(period?: string): ReportPeriod {
  const key = (['week', 'month', 'year'].includes(period || '') ? period : 'all') as PeriodKey;
  const now = new Date();

  if (key === 'week') {
    const day = now.getDay();
    const mondayOffset = day === 0 ? 6 : day - 1;
    const from = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset));
    const to = endOfDay(new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6));
    return { key, from, to, label: `This week (${fmt(from)} – ${fmt(to)})` };
  }

  if (key === 'month') {
    const from = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
    const to = endOfDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    return { key, from, to, label: `This month (${from.toLocaleString('en', { month: 'long', year: 'numeric' })})` };
  }

  if (key === 'year') {
    const from = startOfDay(new Date(now.getFullYear(), 0, 1));
    const to = endOfDay(new Date(now.getFullYear(), 11, 31));
    return { key, from, to, label: `This year (${now.getFullYear()})` };
  }

  return { key: 'all', from: null, to: null, label: 'All time' };
}

function fmt(d: Date) {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export function entryDateInRange(where: { gte?: Date; lte?: Date }) {
  if (!where.gte && !where.lte) return {};
  return { date: where };
}

export function periodMeta(period: ReportPeriod) {
  return {
    period: period.key,
    periodLabel: period.label,
    dateFrom: period.from?.toISOString() ?? null,
    dateTo: period.to?.toISOString() ?? null,
  };
}
