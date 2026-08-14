/**
 * Quick smoke-test: all 15 report endpoints return data for seed-company admin.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const API = 'http://localhost:5080/api';

async function main() {
  const user = await prisma.user.findFirst({ where: { email: 'admin@tekhaccounts.com' } });
  if (!user) throw new Error('admin user missing');
  // login
  const loginRes = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@tekhaccounts.com', password: 'admin123' }),
  });
  const login = await loginRes.json();
  if (!login.token) throw new Error('login failed');
  const h = { Authorization: `Bearer ${login.token}` };

  const acme = await prisma.partner.findFirst({ where: { companyId: user.companyId, name: 'Acme Trading PK' } });
  const cloud = await prisma.partner.findFirst({ where: { companyId: user.companyId, name: 'CloudHost PK' } });

  const routes = [
    '/reports/profit-loss?period=year',
    '/reports/balance-sheet?period=year',
    '/reports/trial-balance?period=year',
    '/reports/general-ledger?period=year',
    '/reports/ar-aging',
    '/reports/ap-aging',
    `/reports/customer-statement?partnerId=${acme?.id}`,
    `/reports/vendor-statement?partnerId=${cloud?.id}`,
    '/reports/sales?period=year',
    '/reports/expenses?period=year',
    '/reports/cash-flow?period=year',
    '/reports/bank-summary?period=year',
    '/reports/inventory-valuation',
    '/reports/inventory-movement?period=year',
    '/reports/cogs-gross-profit?period=year',
  ];

  for (const path of routes) {
    const res = await fetch(`${API}${path}`, { headers: h });
    const body = await res.json();
    const ok = res.ok;
    const keys = Object.keys(body || {}).slice(0, 8).join(',');
    console.log(`${ok ? 'OK' : 'FAIL'} ${res.status} ${path} → ${keys}`);
    if (!ok) console.log(body);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
