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
import { initVendorLicense } from './vendorLicense.js';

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

export default app;
