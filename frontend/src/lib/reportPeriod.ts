export const PERIOD_PRESETS = [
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
] as const;

export type PeriodPresetId = (typeof PERIOD_PRESETS)[number]['id'];

export function periodQuery(period: string, from?: string, to?: string) {
  if (period === 'custom' && from && to) return `?from=${from}&to=${to}&period=custom`;
  if (period === 'all') return '?period=all';
  return `?period=${period || 'this_fy'}`;
}
