/**
 * Company-local date-only bounds.
 * Policy: use Company.timezone (IANA, default Asia/Karachi). Fall back to the Node process
 * timezone if the stored zone is missing/invalid. Never use Date('YYYY-MM-DD') as an lte bound.
 */

export function ymdParts(input: string | Date, timeZone?: string): { y: number; m: number; d: number } {
  if (typeof input === 'string') {
    const s = String(input).slice(0, 10);
    const [y, m, d] = s.split('-').map(Number);
    if (!y || !m || !d) throw new Error('Invalid date');
    return { y, m, d };
  }
  if (timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(input);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return { y: get('year'), m: get('month'), d: get('day') };
  }
  return { y: input.getFullYear(), m: input.getMonth() + 1, d: input.getDate() };
}

export function formatYmd(y: number, m: number, d: number) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function tzOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return asUtc - instant.getTime();
}

/** Instant of wall-clock time on a calendar date in an IANA zone. */
export function zonedDateTime(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss: number,
  ms: number,
  timeZone?: string,
): Date {
  if (!timeZone) return new Date(y, m - 1, d, hh, mm, ss, ms);
  const naive = Date.UTC(y, m - 1, d, hh, mm, ss, ms);
  let instant = new Date(naive);
  instant = new Date(naive - tzOffsetMs(instant, timeZone));
  instant = new Date(naive - tzOffsetMs(instant, timeZone));
  return instant;
}

export function startOfLocalDay(input: string | Date, timeZone?: string): Date {
  const { y, m, d } = ymdParts(input, input instanceof Date ? timeZone : undefined);
  return zonedDateTime(y, m, d, 0, 0, 0, 0, timeZone);
}

export function endOfLocalDay(input: string | Date, timeZone?: string): Date {
  const { y, m, d } = ymdParts(input, input instanceof Date ? timeZone : undefined);
  return zonedDateTime(y, m, d, 23, 59, 59, 999, timeZone);
}

/** Noon company-local — stable accounting date for stored document dates. */
export function parseDateOnly(input: string | Date, timeZone?: string): Date {
  const { y, m, d } = ymdParts(input, input instanceof Date ? timeZone : undefined);
  return zonedDateTime(y, m, d, 12, 0, 0, 0, timeZone);
}

export function todayYmd(timeZone?: string): string {
  const { y, m, d } = ymdParts(new Date(), timeZone);
  return formatYmd(y, m, d);
}

export function addCalendarDays(ymd: string, days: number): string {
  const { y, m, d } = ymdParts(ymd);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function periodKeyFromDate(date: Date, timeZone?: string): string {
  const { y, m } = ymdParts(date, timeZone);
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function entryDateRange(
  from?: string | Date | null,
  to?: string | Date | null,
  timeZone?: string,
) {
  const gte = from ? startOfLocalDay(from, timeZone) : undefined;
  const lte = to ? endOfLocalDay(to, timeZone) : undefined;
  if (!gte && !lte) return {};
  return { date: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } };
}

export function formatDisplayDate(input: string | Date, dateFormat = 'DD/MM/YYYY', timeZone?: string): string {
  const { y, m, d } = ymdParts(input, input instanceof Date ? timeZone : undefined);
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  if (dateFormat === 'MM/DD/YYYY') return `${mm}/${dd}/${y}`;
  if (dateFormat === 'YYYY-MM-DD') return `${y}-${mm}-${dd}`;
  return `${dd}/${mm}/${y}`;
}
