import { PERIOD_PRESETS } from '../lib/reportPeriod';

export default function PeriodSelector({
  value,
  from,
  to,
  onChange,
  compact,
}: {
  value: string;
  from?: string;
  to?: string;
  onChange: (period: string, from?: string, to?: string) => void;
  compact?: boolean;
}) {
  return (
    <div className={`period-selector${compact ? ' compact' : ''}`}>
      <select
        aria-label="Reporting period"
        value={value}
        onChange={(e) => onChange(e.target.value, from, to)}
      >
        {PERIOD_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
      </select>
      {value === 'custom' && (
        <div className="period-custom">
          <input type="date" value={from || ''} onChange={(e) => onChange('custom', e.target.value, to)} aria-label="From date" />
          <span>to</span>
          <input type="date" value={to || ''} onChange={(e) => onChange('custom', from, e.target.value)} aria-label="To date" />
        </div>
      )}
    </div>
  );
}
