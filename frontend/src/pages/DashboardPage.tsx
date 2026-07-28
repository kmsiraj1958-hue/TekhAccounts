import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../api/client';

export default function DashboardPage() {
  const [data, setData] = useState<{
    receivable: number;
    payable: number;
    totalReceived: number;
    partners: number;
    journalEntries: number;
  } | null>(null);

  useEffect(() => {
    api<typeof data>('/dashboard').then(setData).catch(console.error);
  }, []);

  return (
    <div>
      <h1 className="page-title">Dashboard</h1>
      <p style={{ color: 'var(--text-muted)', marginBottom: '1.25rem' }}>Accounting overview</p>

      <div className="cards-grid">
        <div className="card stat-card">
          <div className="label">Receivable</div>
          <div className="value" style={{ color: 'var(--odoo-teal)' }}>{formatMoney(data?.receivable ?? 0)}</div>
        </div>
        <div className="card stat-card">
          <div className="label">Payable</div>
          <div className="value" style={{ color: 'var(--danger)' }}>{formatMoney(data?.payable ?? 0)}</div>
        </div>
        <div className="card stat-card">
          <div className="label">Payments Received</div>
          <div className="value">{formatMoney(data?.totalReceived ?? 0)}</div>
        </div>
        <div className="card stat-card">
          <div className="label">Partners</div>
          <div className="value">{data?.partners ?? 0}</div>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginBottom: '0.75rem' }}>Quick actions</h3>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Link to="/invoices/new" className="btn btn-primary">New Invoice</Link>
          <Link to="/bills" className="btn">Vendor Bills</Link>
          <Link to="/payments" className="btn btn-teal">Register Payment</Link>
          <Link to="/reports" className="btn">Reports</Link>
        </div>
      </div>
    </div>
  );
}
