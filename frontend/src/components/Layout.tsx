import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import PopupBox from './PopupBox';
import AiDrawer from './AiDrawer';
import DocumentCaptureForm from './DocumentCaptureForm';

type NavItem = {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
  roles?: string[];
};

const nav: Array<{ section: string; items: NavItem[] }> = [
  { section: 'Overview', items: [
    { to: '/', label: 'Dashboard', icon: '📊', end: true },
    { to: '/ai', label: 'Tekh AI Accountant', icon: '✨' },
    { to: '/documents', label: 'Document Capture', icon: '📎' },
  ] },
  {
    section: 'Sales & Receivables',
    items: [
      { to: '/partners?type=CUSTOMER', label: 'Customers', icon: '👤' },
      { to: '/invoices', label: 'Customer Invoices', icon: '📄' },
      { to: '/credit-notes?type=SALES_RETURN', label: 'Sales Credit Notes / Returns', icon: '↩️' },
      { to: '/payments?type=INBOUND', label: 'Customer Receipts', icon: '💳' },
    ],
  },
  {
    section: 'Purchases & Payables',
    items: [
      { to: '/partners?type=VENDOR', label: 'Vendors', icon: '🏢' },
      { to: '/bills', label: 'Vendor Bills', icon: '🧾' },
      { to: '/payments?type=OUTBOUND', label: 'Vendor Payments', icon: '💸' },
      { to: '/credit-notes?type=PURCHASE_RETURN', label: 'Purchase Returns / Vendor Credits', icon: '↪️' },
    ],
  },
  {
    section: 'Inventory',
    items: [
      { to: '/products', label: 'Products & Services', icon: '📦' },
      { to: '/reports/inventory', label: 'Stock on Hand / Inventory Valuation', icon: '📋', end: true },
      { to: '/reports/inventory-movement', label: 'Inventory Movement / Stock Ledger', icon: '🔄' },
      { to: '/inventory/adjustments', label: 'Inventory Adjustment', icon: '⚖️' },
    ],
  },
  {
    section: 'Accounting',
    items: [
      { to: '/reconciliation', label: 'Bank Reconciliation', icon: '🏧' },
      { to: '/journals', label: 'Journals', icon: '📒' },
      { to: '/accounts', label: 'Chart of Accounts', icon: '🏦' },
    ],
  },
  {
    section: 'Reporting',
    items: [
      { to: '/reports', label: 'Profit & Loss', icon: '📈', end: true },
      { to: '/reports/balance-sheet', label: 'Balance Sheet', icon: '📊' },
      { to: '/reports/trial-balance', label: 'Trial Balance', icon: '⚖️' },
      { to: '/reports/general-ledger', label: 'General Ledger', icon: '📒' },
      { to: '/reports/ar-aging', label: 'AR Aging', icon: '📥' },
      { to: '/reports/ap-aging', label: 'AP Aging', icon: '📤' },
      { to: '/reports/customer-statement', label: 'Customer Statement', icon: '👤' },
      { to: '/reports/vendor-statement', label: 'Vendor Statement', icon: '🏢' },
      { to: '/reports/sales', label: 'Sales Report', icon: '💵' },
      { to: '/reports/purchases', label: 'Purchase Register', icon: '🧾' },
      { to: '/reports/inventory', label: 'Inventory Valuation', icon: '📦', end: true },
      { to: '/reports/inventory-vs-gl', label: 'Inventory vs GL', icon: '🔗' },
      { to: '/reports/cogs', label: 'COGS / Gross Profit', icon: '📉' },
    ],
  },
  {
    section: 'HR & Payroll',
    items: [{ to: '/payroll', label: 'Payroll', icon: '💰', roles: ['ADMIN', 'ACCOUNTANT', 'USER'] }],
  },
  {
    section: 'Configuration',
    items: [
      { to: '/settings', label: 'Company Settings', icon: '⚙️' },
      { to: '/production', label: 'Production (BOM)', icon: '🏭', roles: ['ADMIN', 'ACCOUNTANT', 'USER'] },
      { to: '/fixed-assets', label: 'Fixed Assets', icon: '🏢', roles: ['ADMIN', 'ACCOUNTANT', 'USER'] },
      { to: '/financing', label: 'Financing', icon: '📑', roles: ['ADMIN', 'ACCOUNTANT', 'USER'] },
    ],
  },
];

function linkActive(to: string, end: boolean | undefined, pathname: string, search: string) {
  const url = new URL(to, 'http://local.invalid');
  const path = url.pathname;
  const want = url.searchParams;
  if (end) {
    if (pathname !== path) return false;
  } else if (pathname !== path && !pathname.startsWith(`${path}/`)) {
    return false;
  }
  if ([...want.keys()].length === 0) {
    return pathname === path || (!end && pathname.startsWith(`${path}/`));
  }
  if (pathname !== path) return false;
  const have = new URLSearchParams(search);
  return [...want.entries()].every(([k, v]) => have.get(k) === v);
}

export default function Layout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const role = (user as { role?: string } | null)?.role || 'USER';

  return (
    <div className={`app-shell${open ? ' nav-open' : ''}${aiOpen ? ' ai-drawer-open' : ''}`}>
      {open && <button type="button" className="nav-backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <h1>TekhAccounts</h1>
          <p>{user?.company?.name}</p>
        </div>
        {nav.map((group) => (
          <div key={group.section}>
            <div className="nav-section">{group.section}</div>
            {group.items
              .filter((item) => !item.roles || item.roles.includes(role))
              .map((item) => (
              <NavLink
                key={`${item.to}-${item.label}`}
                to={item.to}
                end={item.end}
                className={() => `nav-link${linkActive(item.to, item.end, location.pathname, location.search) ? ' active' : ''}`}
                onClick={() => setOpen(false)}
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
          <button type="button" className="nav-toggle" aria-label="Open menu" onClick={() => setOpen(true)}>☰</button>
          <span style={{ fontWeight: 600, color: 'var(--odoo-purple)' }}>Accounting</span>
          <nav className="topbar-links">
            <button type="button" className="topbar-popup-btn" onClick={() => { setCaptureOpen(false); setAiOpen(true); }}>
              Tekh AI
            </button>
            <button type="button" className="topbar-popup-btn" onClick={() => { setAiOpen(false); setCaptureOpen(true); }}>
              Capture
            </button>
          </nav>
          <span className="topbar-email" style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{user?.email}</span>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>

      {!aiOpen && (
        <button type="button" className="fab fab-ai" onClick={() => { setCaptureOpen(false); setAiOpen(true); }}>
          ✨ Tekh AI
        </button>
      )}

      <AiDrawer open={aiOpen} onClose={() => setAiOpen(false)} />
      {captureOpen && (
        <PopupBox title="Document Capture" onClose={() => setCaptureOpen(false)} wide>
          <DocumentCaptureForm />
        </PopupBox>
      )}
    </div>
  );
}
