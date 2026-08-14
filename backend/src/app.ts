import express from 'express';
import cors from 'cors';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import accountsRoutes from './routes/accounts.js';
import journalsRoutes from './routes/journals.js';
import partnersRoutes from './routes/partners.js';
import productsRoutes from './routes/products.js';
import invoicesRoutes from './routes/invoices.js';
import billsRoutes from './routes/bills.js';
import paymentsRoutes from './routes/payments.js';
import reportsRoutes from './routes/reports.js';
import companyRoutes from './routes/company.js';
import payrollRoutes from './routes/payroll.js';
import reconciliationRoutes from './routes/reconciliation.js';
import creditNotesRoutes from './routes/creditNotes.js';
import productionRoutes from './routes/production.js';
import fixedAssetsRoutes from './routes/fixedAssets.js';
import financingRoutes from './routes/financing.js';
import periodsRoutes from './routes/periods.js';
import attachmentsRoutes from './routes/attachments.js';
import aiRoutes from './routes/ai.js';
import inventoryAdjustmentsRoutes from './routes/inventoryAdjustments.js';
import { initVendorLicense } from './vendorLicense.js';
import { PeriodClosedError } from './services/periodLock.js';
import { TenantIsolationError } from './services/tenant.js';

const app = express();

app.use(
  cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5240',
    credentials: true,
  })
);
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'TekhAccounts API', version: '1.0.0' });
});

initVendorLicense(app);

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/accounts', accountsRoutes);
app.use('/api/journals', journalsRoutes);
app.use('/api/partners', partnersRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/invoices', invoicesRoutes);
app.use('/api/bills', billsRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/company', companyRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/reconciliation', reconciliationRoutes);
app.use('/api/credit-notes', creditNotesRoutes);
app.use('/api/production', productionRoutes);
app.use('/api/fixed-assets', fixedAssetsRoutes);
app.use('/api/financing', financingRoutes);
app.use('/api/periods', periodsRoutes);
app.use('/api/attachments', attachmentsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/inventory-adjustments', inventoryAdjustmentsRoutes);

app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof TenantIsolationError) {
    return res.status(404).json({ error: err.message });
  }
  if (err instanceof PeriodClosedError) {
    return res.status(400).json({ error: err.message });
  }
  const message = err instanceof Error ? err.message : 'Request failed';
  if (message.includes('not found') || message.includes('Unique constraint')) {
    return res.status(400).json({ error: message });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
