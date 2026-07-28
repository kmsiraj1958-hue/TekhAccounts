import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const nav = [
  { section: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: '📊', end: true }] },
  {
    section: 'Accounting',
    items: [
      { to: '/invoices', label: 'Customer Invoices', icon: '📄' },
      { to: '/bills', label: 'Vendor Bills', icon: '🧾' },
      { to: '/payments', label: 'Payments', icon: '💳' },
      { to: '/reconciliation', label: 'Bank Reconciliation', icon: '🏧' },
      { to: '/journals', label: 'Journals', icon: '📒' },
      { to: '/accounts', label: 'Chart of Accounts', icon: '🏦' },
    ],
  },
  {
    section: 'Master Data',
    items: [
      { to: '/partners', label: 'Customers & Vendors', icon: '👥' },
      { to: '/products', label: 'Products & Services', icon: '📦' },
    ],
  },
  {
    section: 'Reporting',
    items: [
      { to: '/reports', label: 'Profit & Loss', icon: '📈' },
      { to: '/reports/balance-sheet', label: 'Balance Sheet', icon: '📊' },
      { to: '/reports/trial-balance', label: 'Trial Balance', icon: '⚖️' },
      { to: '/reports/general-ledger', label: 'General Ledger', icon: '📒' },
    ],
  },
  {
    section: 'HR & Payroll',
    items: [{ to: '/payroll', label: 'Payroll', icon: '💰' }],
  },
  {
    section: 'Configuration',
    items: [{ to: '/settings', label: 'Company Settings', icon: '⚙️' }],
  },
];

export default function Layout() {
  const { user, logout } = useAuth();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <h1>TekhAccounts</h1>
          <p>{user?.company?.name}</p>
        </div>
        {nav.map((group) => (
          <div key={group.section}>
            <div className="nav-section">{group.section}</div>
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={'end' in item ? item.end : false}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                <span>{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </div>
        ))}
        <div style={{ marginTop: 'auto', padding: '1rem' }}>
          <div style={{ fontSize: '0.8rem', opacity: 0.8 }}>{user?.name}</div>
          <button type="button" className="btn btn-sm" style={{ marginTop: '0.5rem', width: '100%' }} onClick={logout}>
            Sign out
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <span style={{ fontWeight: 600, color: 'var(--odoo-purple)' }}>Accounting</span>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{user?.email}</span>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
