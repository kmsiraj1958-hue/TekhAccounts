import { PrismaClient } from '@prisma/client';
import { buildDashboardPayload } from '../src/services/dashboardMetrics.js';

const p = new PrismaClient();
const c = await p.company.findFirst();
const id = c.id;

const periods = ['month','last_month','quarter','year'];
const byPeriod = {};
for (const per of periods) {
  const d = await buildDashboardPayload(id, per);
  byPeriod[per] = { revenue: d.kpis.revenue, expenses: d.kpis.expenses, net: d.kpis.netProfit, payments: d.kpis.paymentsReceived };
}

// BS with current earnings (inline same as route)
const lines = await p.journalEntryLine.findMany({
  where: { entry: { companyId: id, state: 'POSTED' }, account: { type: { in: ['ASSET','LIABILITY','EQUITY'] } } },
  include: { account: true },
});
const plLines = await p.journalEntryLine.findMany({
  where: { entry: { companyId: id, state: 'POSTED' }, account: { type: { in: ['INCOME','EXPENSE'] } } },
  include: { account: true },
});
let income=0, expense=0;
for (const l of plLines) {
  if (l.account.type==='INCOME') income += l.credit-l.debit;
  else expense += l.debit-l.credit;
}
const currentEarnings = Math.round((income-expense)*100)/100;
let assets=0, liab=0, equity=0;
for (const l of lines) {
  if (l.account.type==='ASSET') assets += l.debit-l.credit;
  else if (l.account.type==='LIABILITY') liab += l.credit-l.debit;
  else equity += l.credit-l.debit;
}
assets=Math.round(assets*100)/100; liab=Math.round(liab*100)/100; equity=Math.round((equity+currentEarnings)*100)/100;

// TB
const accs = await p.account.findMany({ where: { companyId: id, active: true }});
const all = await p.journalEntryLine.findMany({ where: { entry: { companyId: id, state:'POSTED' }}, select:{accountId:true,debit:true,credit:true}});
const map=new Map();
for (const l of all){ const t=map.get(l.accountId)||{d:0,c:0}; t.d+=l.debit; t.c+=l.credit; map.set(l.accountId,t);}
let td=0,tc=0;
for (const a of accs){ const t=map.get(a.id)||{d:0,c:0}; const net=Math.round((t.d-t.c)*100)/100; if(net>0) td+=net; else tc+=Math.abs(net);}
td=Math.round(td*100)/100; tc=Math.round(tc*100)/100;

// cogs lines
const cogsN = await p.journalEntryLine.count({ where: { entry:{companyId:id,state:'POSTED'}, account:{code:'5100'}}});

console.log(JSON.stringify({
  periodDiffers: byPeriod,
  periodFiltersWork: !(byPeriod.month.revenue===byPeriod.year.revenue && byPeriod.month.payments===byPeriod.year.payments),
  trialBalance: { td, tc, ok: td===tc },
  balanceSheet: { assets, liabilities: liab, equity, currentEarnings, balanced: Math.abs(assets-(liab+equity))<0.02 },
  cogsPostedLines: cogsN,
}, null, 2));
await p.$disconnect();
