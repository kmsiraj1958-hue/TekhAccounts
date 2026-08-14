import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line, Doughnut, Bar } from 'react-chartjs-2';
import { api, formatMoney, formatDate } from '../api/client';
import PeriodSelector from '../components/PeriodSelector';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler
);

type DashData = {
  period: {
    key: string;
    label: string;
    periodLabel?: string;
    fromYmd?: string | null;
    toYmd?: string | null;
  };
  kpis: {
    receivables: number;
    payables: number;
    cashBank: number;
    revenue: number;
    expenses: number;
    netProfit: number;
    overdueReceivables: number;
    paymentsReceived: number;
    trends: Record<string, number | null>;
  };
  profitability: {
    revenue: number;
    expenses: number;
    cogs: number;
    operatingExpenses: number;
    grossProfit: number;
    netProfit: number;
    netMargin: number;
  };
  months: Array<{
    label: string;
    revenue: number;
    expenses: number;
    netProfit: number;
    cashIn: number;
    cashOut: number;
    netCash: number;
  }>;
  arAging: { current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number };
  apAging: { current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number };
  bankAccounts: Array<{ code: string; name: string; balance: number }>;
  liquidity: number;
  outstandingInvoices: Array<{
    id: string;
    number: string;
    customer: string;
    invoiceDate: string;
    dueDate: string | null;
    total: number;
    paid: number;
    balance: number;
    status: string;
    overdue: boolean;
  }>;
  vendorBillsDue: Array<{
    id: string;
    number: string;
    vendor: string;
    dueDate: string | null;
    amount: number;
    outstanding: number;
    status: string;
    overdue: boolean;
  }>;
  recentTransactions: Array<{
    date: string;
    reference: string;
    party: string;
    type: string;
    amount: number;
    status: string;
    href: string;
  }>;
  alerts: Array<{ id: string; tone: string; text: string; detail: string }>;
};

function dashOverviewLine(p: DashData['period']) {
  const title = (p.periodLabel || p.label || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (p.fromYmd && p.toYmd) {
    return `Financial overview · ${title} (${formatDate(p.fromYmd)} – ${formatDate(p.toYmd)})`;
  }
  return `Financial overview · ${p.label}`;
}

function compactMoney(n: number) {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `Rs ${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `Rs ${(n / 1_000).toFixed(0)}K`;
  return formatMoney(n);
}

function Trend({ value }: { value: number | null | undefined }) {
  if (value == null) return null;
  const up = value >= 0;
  return (
    <span className={`dash-trend ${up ? 'up' : 'down'}`}>
      {up ? '▲' : '▼'} {Math.abs(value).toFixed(1)}% vs prior
    </span>
  );
}

export default function DashboardPage() {
  // Default to This Year so profitability (COGS) matches Reports period default.
  const [period, setPeriod] = useState('this_fy');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<DashData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    const q = period === 'custom' && customFrom && customTo
      ? `/dashboard?from=${customFrom}&to=${customTo}&period=custom`
      : `/dashboard?period=${period}`;
    api<DashData>(q)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [period, customFrom, customTo]);

  const revExpChart = useMemo(() => {
    if (!data) return null;
    return {
      labels: data.months.map((m) => m.label),
      datasets: [
        {
          label: 'Revenue',
          data: data.months.map((m) => m.revenue),
          borderColor: '#017E84',
          backgroundColor: 'rgba(1,126,132,0.12)',
          fill: true,
          tension: 0.3,
        },
        {
          label: 'Expenses',
          data: data.months.map((m) => m.expenses),
          borderColor: '#714B67',
          backgroundColor: 'rgba(113,75,103,0.08)',
          fill: true,
          tension: 0.3,
        },
        {
          label: 'Net Profit',
          data: data.months.map((m) => m.netProfit),
          borderColor: '#28a745',
          borderDash: [5, 4],
          tension: 0.3,
          fill: false,
        },
      ],
    };
  }, [data]);

  const cashChart = useMemo(() => {
    if (!data) return null;
    return {
      labels: data.months.map((m) => m.label),
      datasets: [
        { label: 'Cash In', data: data.months.map((m) => m.cashIn), backgroundColor: '#017E84' },
        { label: 'Cash Out', data: data.months.map((m) => m.cashOut), backgroundColor: '#714B67' },
        { label: 'Net Cash', data: data.months.map((m) => m.netCash), backgroundColor: '#28a745' },
      ],
    };
  }, [data]);

  const agingChart = (aging: DashData['arAging'], colors: string[]) => ({
    labels: ['Current', '1–30', '31–60', '61–90', '90+'],
    datasets: [{
      data: [aging.current, aging.d1_30, aging.d31_60, aging.d61_90, aging.d90_plus],
      backgroundColor: colors,
      borderWidth: 0,
    }],
  });

  const moneyTooltip = {
    callbacks: {
      label: (ctx: any) => {
        const label = ctx.dataset?.label || '';
        const raw = typeof ctx.parsed === 'number' ? ctx.parsed : Number(ctx.parsed?.y ?? 0);
        return `${label}: ${formatMoney(raw)}`;
      },
    },
  };


  if (error) {
    return (
      <div>
        <h1 className="page-title">Dashboard</h1>
        <p className="error">{error}</p>
      </div>
    );
  }

  const k = data?.kpis;

  return (
    <div className="dash">
      <div className="dash-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="dash-sub">{data ? dashOverviewLine(data.period) : 'Financial overview'}</p>
        </div>
        <div className="dash-period">
          <PeriodSelector
            compact
            value={period}
            from={customFrom}
            to={customTo}
            onChange={(p, f, t) => {
              setPeriod(p);
              setCustomFrom(f || '');
              setCustomTo(t || '');
            }}
          />
        </div>
      </div>

      {loading && !data ? <p className="dash-loading">Loading dashboard…</p> : null}

      <div className="dash-tools">
        <Link to="/ai" className="card dash-tool">
          <strong>✨ Tekh AI Accountant</strong>
          <span>Ask about revenue, profit, AR, cash, inventory</span>
        </Link>
        <Link to="/documents" className="card dash-tool">
          <strong>📎 Document Capture</strong>
          <span>Upload file, scan document, or live camera</span>
        </Link>
      </div>

      <div className="dash-kpi-grid">
        {[
          { key: 'revenue', title: 'Revenue', kind: 'Period', value: k?.revenue, color: 'var(--odoo-teal)', href: '/reports', icon: '📈' },
          { key: 'expenses', title: 'Expenses', kind: 'Period', value: k?.expenses, color: '#8a6d3b', href: '/reports/expenses', icon: '📉' },
          { key: 'netProfit', title: 'Net Profit', kind: 'Period', value: k?.netProfit, color: 'var(--success)', href: '/reports', icon: '💹' },
          { key: 'paymentsReceived', title: 'Payments Received', kind: 'Period', value: k?.paymentsReceived, color: 'var(--odoo-teal)', href: '/payments', icon: '💳' },
          { key: 'cashBank', title: 'Cash & Bank', kind: 'As of today', value: k?.cashBank, color: 'var(--odoo-purple)', href: '/reconciliation', icon: '🏦' },
          { key: 'receivables', title: 'Receivables', kind: 'As of today', value: k?.receivables, color: 'var(--odoo-teal)', href: '/reports/ar-aging', icon: '📥' },
          { key: 'payables', title: 'Payables', kind: 'As of today', value: k?.payables, color: 'var(--danger)', href: '/reports/ap-aging', icon: '📤' },
          { key: 'overdueReceivables', title: 'Overdue Receivables', kind: 'Snapshot', value: k?.overdueReceivables, color: 'var(--danger)', href: '/invoices', icon: '⚠️' },
        ].map((card) => (
          <Link key={card.key} to={card.href} className="card dash-kpi">
            <div className="dash-kpi-top">
              <span className="dash-kpi-icon">{card.icon}</span>
              <span className="label">{card.title}</span>
            </div>
            <div className="value" style={{ color: card.color }}>{compactMoney(card.value ?? 0)}</div>
            <span className="dash-kpi-kind">{card.kind}</span>
            <Trend value={k?.trends?.[card.key]} />
          </Link>
        ))}
      </div>

      <div className="dash-row dash-row-2">
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Revenue vs Expenses</h3>
            <span>Last 12 months</span>
          </div>
          <div className="dash-chart-lg">
            {revExpChart && (
              <Line
                data={revExpChart}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { position: 'bottom' }, tooltip: moneyTooltip },
                  scales: { y: { ticks: { callback: (v) => compactMoney(Number(v)) } } },
                }}
              />
            )}
          </div>
        </div>
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Receivables Aging</h3>
            <span>Current snapshot</span>
            <strong>{compactMoney(data?.arAging.total ?? 0)}</strong>
          </div>
          <div className="dash-chart-sm">
            {data && (
              <Doughnut
                data={agingChart(data.arAging, ['#017E84', '#5dade2', '#f4d03f', '#e67e22', '#c0392b'])}
                options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }}
              />
            )}
          </div>
        </div>
      </div>

      <div className="dash-row dash-row-2">
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Cash Flow Overview</h3>
            <span>In / Out / Net · 12 months</span>
          </div>
          <div className="dash-chart-md">
            {cashChart && (
              <Bar
                data={cashChart}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { position: 'bottom' }, tooltip: moneyTooltip },
                  scales: { y: { ticks: { callback: (v) => compactMoney(Number(v)) } } },
                }}
              />
            )}
          </div>
        </div>
        <div className="card dash-panel">
            <div className="dash-panel-head">
              <h3>Bank & Cash Position</h3>
              <span>As of today</span>
            </div>
          <ul className="dash-bank-list">
            {(data?.bankAccounts ?? []).map((a) => (
              <li key={a.code}>
                <div>
                  <strong>{a.name}</strong>
                  <span>{a.code}</span>
                </div>
                <em>{formatMoney(a.balance)}</em>
              </li>
            ))}
          </ul>
          <div className="dash-bank-total">
            <span>Total liquidity</span>
            <strong>{formatMoney(data?.liquidity ?? 0)}</strong>
          </div>
          <Link to="/reconciliation" className="btn btn-sm" style={{ marginTop: '0.75rem' }}>Bank Reconciliation</Link>
        </div>
      </div>

      <div className="dash-row dash-row-2">
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Payables Aging</h3>
            <span>Current snapshot</span>
            <strong>{compactMoney(data?.apAging.total ?? 0)}</strong>
          </div>
          <div className="dash-chart-sm">
            {data && (
              <Doughnut
                data={agingChart(data.apAging, ['#714B67', '#af7ac5', '#f5b041', '#e74c3c', '#922b21'])}
                options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }}
              />
            )}
          </div>
        </div>
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Profitability Summary</h3>
            <Link to="/reports" className="btn btn-sm">View P&amp;L</Link>
          </div>
          <table className="dash-summary-table">
            <tbody>
              <tr><td>Revenue</td><td>{formatMoney(data?.profitability.revenue ?? 0)}</td></tr>
              <tr><td>Cost / Direct (COGS)</td><td>{formatMoney(data?.profitability.cogs ?? 0)}</td></tr>
              <tr><td>Gross Profit</td><td>{formatMoney(data?.profitability.grossProfit ?? 0)}</td></tr>
              <tr><td>Operating Expenses</td><td>{formatMoney(data?.profitability.operatingExpenses ?? 0)}</td></tr>
              <tr className="emphasis"><td>Net Profit</td><td>{formatMoney(data?.profitability.netProfit ?? 0)}</td></tr>
              <tr><td>Net Profit Margin</td><td>{(data?.profitability.netMargin ?? 0).toFixed(1)}%</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="dash-row dash-row-2">
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Outstanding Customer Invoices</h3>
            <Link to="/invoices" className="btn btn-sm">View All Invoices</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th><th>Customer</th><th>Date</th><th>Due</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(data?.outstandingInvoices ?? []).map((inv) => (
                  <tr key={inv.id} className={inv.overdue ? 'row-overdue' : ''}>
                    <td><Link to={`/invoices/${inv.id}`}>{inv.number}</Link></td>
                    <td>{inv.customer}</td>
                    <td>{formatDate(inv.invoiceDate)}</td>
                    <td>{inv.dueDate ? formatDate(inv.dueDate) : '—'}</td>
                    <td>{formatMoney(inv.total)}</td>
                    <td>{formatMoney(inv.paid)}</td>
                    <td><strong>{formatMoney(inv.balance)}</strong></td>
                    <td><span className={`badge badge-${inv.overdue ? 'CANCELLED' : inv.status}`}>{inv.status}</span></td>
                  </tr>
                ))}
                {!data?.outstandingInvoices?.length && (
                  <tr><td colSpan={8} style={{ color: 'var(--text-muted)' }}>No outstanding invoices</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Vendor Bills Due</h3>
            <Link to="/bills" className="btn btn-sm">View All Bills</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Vendor</th><th>Bill #</th><th>Due</th><th>Amount</th><th>Outstanding</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(data?.vendorBillsDue ?? []).map((b) => (
                  <tr key={b.id} className={b.overdue ? 'row-overdue' : ''}>
                    <td>{b.vendor}</td>
                    <td>{b.number}</td>
                    <td>{b.dueDate ? formatDate(b.dueDate) : '—'}</td>
                    <td>{formatMoney(b.amount)}</td>
                    <td><strong>{formatMoney(b.outstanding)}</strong></td>
                    <td><span className={`badge badge-${b.overdue ? 'CANCELLED' : b.status}`}>{b.status}</span></td>
                  </tr>
                ))}
                {!data?.vendorBillsDue?.length && (
                  <tr><td colSpan={6} style={{ color: 'var(--text-muted)' }}>No open vendor bills</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="dash-row dash-row-2">
        <div className="card dash-panel">
          <div className="dash-panel-head">
            <h3>Recent Transactions</h3>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th><th>Reference</th><th>Party / Description</th><th>Type</th><th>Amount</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentTransactions ?? []).map((t, i) => (
                  <tr key={`${t.reference}-${i}`}>
                    <td>{formatDate(t.date)}</td>
                    <td><Link to={t.href}>{t.reference}</Link></td>
                    <td>{t.party}</td>
                    <td>{t.type}</td>
                    <td>{t.amount ? formatMoney(t.amount) : '—'}</td>
                    <td><span className={`badge badge-${t.status}`}>{t.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="dash-side-stack">
          <div className="card dash-panel">
            <div className="dash-panel-head"><h3>Attention Required</h3></div>
            <ul className="dash-alerts">
              {(data?.alerts ?? []).length === 0 && (
                <li className="tone-info">All clear — no urgent accounting alerts.</li>
              )}
              {(data?.alerts ?? []).map((a) => (
                <li key={a.id} className={`tone-${a.tone}`}>
                  <strong>{a.text}</strong>
                  <span>{a.detail}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="card dash-panel">
            <div className="dash-panel-head"><h3>Quick Actions</h3></div>
            <div className="dash-actions">
              <Link to="/invoices/new" className="btn btn-primary">+ New Invoice</Link>
              <Link to="/bills" className="btn">+ New Vendor Bill</Link>
              <Link to="/payments" className="btn btn-teal">+ Record Payment</Link>
              <Link to="/journals" className="btn">Journal Entry</Link>
              <Link to="/reconciliation" className="btn">Bank Reconciliation</Link>
              <Link to="/ai" className="btn">Ask Tekh AI</Link>
              <Link to="/documents" className="btn">Document Capture</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
