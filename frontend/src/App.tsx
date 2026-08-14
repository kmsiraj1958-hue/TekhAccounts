import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import VendorLicenseGate from '../../../shared/vendor-license/react/VendorLicenseGate.jsx';
import { authApi } from './api/client';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import InvoicesPage from './pages/InvoicesPage';
import InvoiceDetailPage from './pages/InvoiceDetailPage';
import BillsPage from './pages/BillsPage';
import PaymentsPage from './pages/PaymentsPage';
import AccountsPage from './pages/AccountsPage';
import JournalsPage from './pages/JournalsPage';
import PartnersPage from './pages/PartnersPage';
import ProductsPage from './pages/ProductsPage';
import ProductionPage from './pages/ProductionPage';
import FixedAssetsPage from './pages/FixedAssetsPage';
import FinancingPage from './pages/FinancingPage';
import ReportsPage from './pages/ReportsPage';
import PayrollPage from './pages/PayrollPage';
import ReconciliationPage from './pages/ReconciliationPage';
import CreditNotesPage from './pages/CreditNotesPage';
import SettingsPage from './pages/SettingsPage';
import AiPage from './pages/AiPage';
import DocumentsPage from './pages/DocumentsPage';
import InventoryAdjustmentsPage from './pages/InventoryAdjustmentsPage';
import './index.css';

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="login-page">Loading…</div>;
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<PrivateRoute><Layout /></PrivateRoute>}>
        <Route index element={<DashboardPage />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="invoices/:id" element={<InvoiceDetailPage />} />
        <Route path="bills" element={<BillsPage />} />
        <Route path="credit-notes" element={<CreditNotesPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="reconciliation" element={<ReconciliationPage />} />
        <Route path="accounts" element={<AccountsPage />} />
        <Route path="journals" element={<JournalsPage />} />
        <Route path="partners" element={<PartnersPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="inventory/adjustments" element={<InventoryAdjustmentsPage />} />
        <Route path="production" element={<ProductionPage />} />
        <Route path="fixed-assets" element={<FixedAssetsPage />} />
        <Route path="financing" element={<FinancingPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="reports/balance-sheet" element={<ReportsPage />} />
        <Route path="reports/trial-balance" element={<ReportsPage />} />
        <Route path="reports/general-ledger" element={<ReportsPage />} />
        <Route path="reports/ar-aging" element={<ReportsPage />} />
        <Route path="reports/ap-aging" element={<ReportsPage />} />
        <Route path="reports/customer-statement" element={<ReportsPage />} />
        <Route path="reports/vendor-statement" element={<ReportsPage />} />
        <Route path="reports/sales" element={<ReportsPage />} />
        <Route path="reports/expenses" element={<ReportsPage />} />
        <Route path="reports/cash-flow" element={<ReportsPage />} />
        <Route path="reports/bank-summary" element={<ReportsPage />} />
        <Route path="reports/inventory" element={<ReportsPage />} />
        <Route path="reports/inventory-movement" element={<ReportsPage />} />
        <Route path="reports/cogs" element={<ReportsPage />} />
        <Route path="reports/day-book" element={<ReportsPage />} />
        <Route path="reports/payment-register" element={<ReportsPage />} />
        <Route path="reports/purchases" element={<ReportsPage />} />
        <Route path="reports/outstanding-invoices" element={<ReportsPage />} />
        <Route path="reports/outstanding-bills" element={<ReportsPage />} />
        <Route path="reports/inventory-vs-gl" element={<ReportsPage />} />
        <Route path="reports/control" element={<ReportsPage />} />
        <Route path="ai" element={<AiPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="payroll" element={<PayrollPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <VendorLicenseGate fetchStatus={authApi.vendorLicenseStatus}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </VendorLicenseGate>
    </AuthProvider>
  );
}
