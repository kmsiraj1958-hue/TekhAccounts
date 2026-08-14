import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

type Period = {
  id: string;
  periodKey: string;
  status: string;
  closedBy?: string | null;
  closedAt?: string | null;
  reopenLogs?: Array<{ reason: string; reopenedBy: string; reopenedAt: string }>;
};

export default function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = (user as { role?: string } | null)?.role === 'ADMIN';
  const [company, setCompany] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodKey, setPeriodKey] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [error, setError] = useState('');

  async function load() {
    setCompany(await api<Record<string, string>>('/company'));
    setPeriods(await api<Period[]>('/periods'));
  }

  useEffect(() => { load().catch(console.error); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const updated = await api<Record<string, string>>('/company', {
      method: 'PATCH',
      body: JSON.stringify({
        ...company,
        fiscalYearStartMonth: Number(company.fiscalYearStartMonth || 7),
      }),
    });
    setCompany(updated);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function closePeriod() {
    setError('');
    try {
      await api('/periods/close', { method: 'POST', body: JSON.stringify({ periodKey }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Close failed');
    }
  }

  async function reopenPeriod(key: string) {
    const reason = window.prompt('Reopen reason (required)');
    if (!reason?.trim()) return;
    setError('');
    try {
      await api('/periods/reopen', { method: 'POST', body: JSON.stringify({ periodKey: key, reason: reason.trim() }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reopen failed');
    }
  }

  const fields = ['name', 'legalName', 'ntn', 'strn', 'address', 'city', 'phone', 'email', 'website', 'bankName', 'bankAccount', 'bankIban', 'paymentTerms', 'invoiceFooter', 'primaryColor', 'accentColor'];

  return (
    <div>
      <h1 className="page-title">Company Settings</h1>
      <p style={{ color: 'var(--text-muted)', marginBottom: '1rem' }}>Invoice branding, localization, and accounting periods</p>
      {error && <p className="error">{error}</p>}

      <section className="card" style={{ maxWidth: 720, marginBottom: '1.5rem' }}>
        <h2 style={{ marginBottom: '0.75rem' }}>Base currency & localization</h2>
        <p className="hint">This is base-currency configuration, not multi-currency accounting. Base currency is locked after posted GL.</p>
        <div className="form-grid">
          <label>Timezone
            <input value={company.timezone || 'Asia/Karachi'} onChange={(e) => setCompany({ ...company, timezone: e.target.value })} disabled={!isAdmin} />
          </label>
          <label>Date format
            <select value={company.dateFormat || 'DD/MM/YYYY'} onChange={(e) => setCompany({ ...company, dateFormat: e.target.value })} disabled={!isAdmin}>
              <option value="DD/MM/YYYY">DD/MM/YYYY</option>
              <option value="MM/DD/YYYY">MM/DD/YYYY</option>
              <option value="YYYY-MM-DD">YYYY-MM-DD</option>
            </select>
          </label>
          <label>Base currency
            <input value={company.currency || 'PKR'} onChange={(e) => setCompany({ ...company, currency: e.target.value })} disabled={!isAdmin} />
          </label>
          <label>Currency symbol
            <input value={company.currencySymbol || 'Rs'} onChange={(e) => setCompany({ ...company, currencySymbol: e.target.value })} disabled={!isAdmin} />
          </label>
          <label>Fiscal year start month
            <select value={company.fiscalYearStartMonth || '7'} onChange={(e) => setCompany({ ...company, fiscalYearStartMonth: e.target.value })} disabled={!isAdmin}>
              {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => (
                <option key={m} value={String(i + 1)}>{m}</option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="card" style={{ maxWidth: 720, marginBottom: '1.5rem' }}>
        <h2 style={{ marginBottom: '0.75rem' }}>Accounting Periods</h2>
        <p style={{ color: 'var(--text-muted)', marginBottom: '0.75rem', fontSize: '0.9rem' }}>
          Closed periods block all financial posting. Only an administrator may close or reopen. Reopen requires a reason and is audited.
          V1 date bounds use the company timezone ({company.timezone || 'Asia/Karachi'}). Fiscal year start is configurable.
        </p>
        {isAdmin && (
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', marginBottom: '1rem' }}>
            <label>Period (YYYY-MM)
              <input value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} placeholder="2026-08" />
            </label>
            <button type="button" className="btn btn-primary" onClick={closePeriod}>Close Period</button>
          </div>
        )}
        <table className="data-table">
          <thead><tr><th>Period</th><th>Status</th><th>Last reopen</th><th /></tr></thead>
          <tbody>
            {periods.length === 0 && (
              <tr><td colSpan={4} style={{ color: 'var(--text-muted)' }}>No closed periods. Missing periods are treated as OPEN.</td></tr>
            )}
            {periods.map((p) => (
              <tr key={p.id}>
                <td>{p.periodKey}</td>
                <td><span className={`badge badge-${p.status}`}>{p.status}</span></td>
                <td>{p.reopenLogs?.[0]?.reason || '—'}</td>
                <td>
                  {isAdmin && p.status === 'CLOSED' && (
                    <button type="button" className="btn btn-sm" onClick={() => reopenPeriod(p.periodKey)}>Reopen</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <form className="card form-grid" onSubmit={save} style={{ maxWidth: 560 }}>
        {fields.map((f) => (
          <label key={f}>{f.replace(/([A-Z])/g, ' $1')}
            <input value={company[f] || ''} onChange={(e) => setCompany({ ...company, [f]: e.target.value })} disabled={!isAdmin} />
          </label>
        ))}
        {isAdmin && <button type="submit" className="btn btn-primary">{saved ? 'Saved ✓' : 'Save Settings'}</button>}
      </form>
    </div>
  );
}
