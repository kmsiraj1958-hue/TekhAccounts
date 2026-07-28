import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, formatMoney } from '../api/client';

type PlReport = {
  income: number;
  expense: number;
  netProfit: number;
  accounts: { name: string; type: string; balance: number }[];
};

type BsReport = {
  assets: number;
  liabilities: number;
  equity: number;
  accounts: { name: string; type: string; balance: number }[];
};

type GlLine = {
  id: string;
  debit: number;
  credit: number;
  label: string;
  account: { code: string; name: string };
  partner: { name: string } | null;
  entry: { date: string; name: string; journal: { name: string } };
};

type PeriodKey = 'week' | 'month' | 'year' | 'all';

type ReportMeta = { period?: PeriodKey; periodLabel?: string };

type TbReport = ReportMeta & {
  rows: { code: string; name: string; type: string; debit: number; credit: number }[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
};

type GlResponse = ReportMeta & { lines: GlLine[] };

const periodOptions: { id: PeriodKey; label: string }[] = [
  { id: 'week', label: 'Weekly' },
  { id: 'month', label: 'Monthly' },
  { id: 'year', label: 'Annually' },
  { id: 'all', label: 'All time' },
];

const tabs = [
  { id: 'pl', label: 'Profit & Loss' },
  { id: 'bs', label: 'Balance Sheet' },
  { id: 'tb', label: 'Trial Balance' },
  { id: 'gl', label: 'General Ledger' },
] as const;

type TabId = (typeof tabs)[number]['id'];

export default function ReportsPage() {
  const location = useLocation();
  const initialTab: TabId =
    location.pathname.includes('balance-sheet') ? 'bs' :
    location.pathname.includes('trial-balance') ? 'tb' :
    location.pathname.includes('general-ledger') ? 'gl' : 'pl';
  const [tab, setTab] = useState<TabId>(initialTab);
  const [pl, setPl] = useState<PlReport | null>(null);
  const [bs, setBs] = useState<BsReport | null>(null);
  const [tb, setTb] = useState<TbReport | null>(null);
  const [gl, setGl] = useState<GlLine[]>([]);
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [periodLabel, setPeriodLabel] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const q = period === 'all' ? '' : `?period=${period}`;
    api<PlReport & ReportMeta>(`/reports/profit-loss${q}`).then((d) => { setPl(d); setPeriodLabel(d.periodLabel || ''); }).catch(console.error);
    api<BsReport & ReportMeta>(`/reports/balance-sheet${q}`).then(setBs).catch(console.error);
    api<TbReport>(`/reports/trial-balance${q}`).then(setTb).catch(console.error);
    api<GlResponse>(`/reports/general-ledger${q}`).then((d) => setGl(d.lines || [])).catch(console.error);
  }, [period]);

  const incomeAccounts = pl?.accounts.filter((a) => a.type === 'INCOME') ?? [];
  const expenseAccounts = pl?.accounts.filter((a) => a.type === 'EXPENSE') ?? [];

  return (
    <div>
      <h1 className="page-title">Financial Reports</h1>
      {periodLabel && (
        <p style={{ color: 'var(--text-muted)', marginTop: '0.35rem', fontSize: '0.9rem' }}>Period: {periodLabel}</p>
      )}
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
        {periodOptions.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`btn btn-sm${period === p.id ? '' : ' btn-secondary'}`}
            style={period === p.id ? { background: 'var(--odoo-purple)', color: '#fff' } : undefined}
            onClick={() => setPeriod(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`btn btn-sm${tab === t.id ? '' : ' btn-secondary'}`}
            style={tab === t.id ? { background: 'var(--odoo-teal)', color: '#fff' } : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'pl' && (
        <div className="cards-grid" style={{ marginTop: '1rem' }}>
          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>Profit & Loss Summary</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '1rem' }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Total Income</div>
                <strong style={{ fontSize: '1.25rem', color: 'var(--odoo-teal)' }}>{formatMoney(pl?.income ?? 0)}</strong>
              </div>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Total Expenses</div>
                <strong style={{ fontSize: '1.25rem' }}>{formatMoney(pl?.expense ?? 0)}</strong>
              </div>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Net Profit</div>
                <strong style={{ fontSize: '1.35rem', color: (pl?.netProfit ?? 0) >= 0 ? 'var(--odoo-teal)' : '#dc2626' }}>
                  {formatMoney(pl?.netProfit ?? 0)}
                </strong>
              </div>
            </div>
          </div>
          <div className="card">
            <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>Income</h3>
            {incomeAccounts.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>No posted income yet.</p>
            ) : (
              incomeAccounts.map((a) => (
                <p key={a.name} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <span>{a.name}</span>
                  <strong>{formatMoney(a.balance)}</strong>
                </p>
              ))
            )}
          </div>
          <div className="card">
            <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>Expenses</h3>
            {expenseAccounts.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>No posted expenses yet.</p>
            ) : (
              expenseAccounts.map((a) => (
                <p key={a.name} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <span>{a.name}</span>
                  <strong>{formatMoney(a.balance)}</strong>
                </p>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'bs' && (
        <div className="cards-grid" style={{ marginTop: '1rem' }}>
          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>Balance Sheet Summary</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '1rem' }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Assets</div>
                <strong style={{ fontSize: '1.25rem' }}>{formatMoney(bs?.assets ?? 0)}</strong>
              </div>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Liabilities</div>
                <strong style={{ fontSize: '1.25rem' }}>{formatMoney(bs?.liabilities ?? 0)}</strong>
              </div>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Equity</div>
                <strong style={{ fontSize: '1.25rem', color: 'var(--odoo-teal)' }}>{formatMoney(bs?.equity ?? 0)}</strong>
              </div>
            </div>
          </div>
          {(['ASSET', 'LIABILITY', 'EQUITY'] as const).map((type) => {
            const rows = bs?.accounts.filter((a) => a.type === type) ?? [];
            return (
              <div key={type} className="card">
                <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem', textTransform: 'capitalize' }}>{type.toLowerCase()}s</h3>
                {rows.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)' }}>No balances.</p>
                ) : (
                  rows.map((a) => (
                    <p key={a.name} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                      <span>{a.name}</span>
                      <strong>{formatMoney(a.balance)}</strong>
                    </p>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'tb' && (
        <div className="card" style={{ marginTop: '1rem', overflowX: 'auto' }}>
          <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.5rem' }}>Trial Balance</h3>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '0.75rem' }}>
            All account balances — total debits must equal total credits.
            {tb && (
              <span style={{ marginLeft: '0.5rem', fontWeight: 600, color: tb.balanced ? 'var(--odoo-teal)' : '#dc2626' }}>
                {tb.balanced ? '✓ Balanced' : '✗ Out of balance'}
              </span>
            )}
          </p>
          {!tb || tb.rows.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>No posted balances yet. Post an invoice or payslip first.</p>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Account</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Debit</th>
                  <th style={{ textAlign: 'right' }}>Credit</th>
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((row) => (
                  <tr key={row.code}>
                    <td>{row.code}</td>
                    <td>{row.name}</td>
                    <td>{row.type}</td>
                    <td style={{ textAlign: 'right' }}>{row.debit ? formatMoney(row.debit) : '—'}</td>
                    <td style={{ textAlign: 'right' }}>{row.credit ? formatMoney(row.credit) : '—'}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: 700, background: '#f8f9fa' }}>
                  <td colSpan={3}>Totals</td>
                  <td style={{ textAlign: 'right', color: 'var(--odoo-teal)' }}>{formatMoney(tb.totalDebit)}</td>
                  <td style={{ textAlign: 'right', color: 'var(--odoo-teal)' }}>{formatMoney(tb.totalCredit)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'gl' && (
        <div className="card" style={{ marginTop: '1rem', overflowX: 'auto' }}>
          <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>General Ledger</h3>
          {gl.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>No posted journal lines yet.</p>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Journal</th>
                  <th>Account</th>
                  <th>Partner</th>
                  <th>Label</th>
                  <th>Debit</th>
                  <th>Credit</th>
                </tr>
              </thead>
              <tbody>
                {gl.map((line) => (
                  <tr key={line.id}>
                    <td>{line.entry.date.slice(0, 10)}</td>
                    <td>{line.entry.journal.name}</td>
                    <td>{line.account.code} {line.account.name}</td>
                    <td>{line.partner?.name || '—'}</td>
                    <td>{line.label || line.entry.name}</td>
                    <td>{line.debit ? formatMoney(line.debit) : '—'}</td>
                    <td>{line.credit ? formatMoney(line.credit) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
