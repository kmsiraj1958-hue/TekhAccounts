import { PrismaClient } from '@prisma/client';
import { buildDashboardPayload } from '../src/services/dashboardMetrics.js';

const p = new PrismaClient();
const c = await p.company.findFirst();
if (!c) throw new Error('No company');
const d = await buildDashboardPayload(c.id, 'month');
console.log(JSON.stringify({
  period: d.period,
  kpis: d.kpis,
  months: d.months.length,
  ar: d.arAging.total,
  ap: d.apAging.total,
  banks: d.bankAccounts,
  outstanding: d.outstandingInvoices.length,
  bills: d.vendorBillsDue.length,
  alerts: d.alerts.length,
  sampleMonth: d.months[d.months.length - 1],
}, null, 2));
await p.$disconnect();
