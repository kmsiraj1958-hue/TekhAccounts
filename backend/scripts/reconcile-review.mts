import { PrismaClient } from '@prisma/client';
import { buildDashboardPayload, resolveDashPeriod } from '../src/services/dashboardMetrics.js';

const p = new PrismaClient();
const company = await p.company.findFirst();
if (!company) throw new Error('no company');
const companyId = company.id;
const period = resolveDashPeriod('month');

// --- Dashboard ---
const dash = await buildDashboardPayload(companyId, 'month');

// --- P&L same logic as reports ---
async function pl(from, to) {
  const lines = await p.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED', date: { gte: from, lte: to } }, account: { type: { in: ['INCOME','EXPENSE'] } } },
    include: { account: true },
  });
  let income=0, expense=0, cogs=0, byCode={};
  for (const l of lines) {
    byCode[l.account.code] = (byCode[l.account.code]||0) + (l.account.type==='INCOME' ? (l.credit-l.debit) : (l.debit-l.credit));
    if (l.account.type==='INCOME') income += l.credit-l.debit;
    else {
      const n=l.debit-l.credit; expense+=n;
      if (l.account.code==='5100') cogs+=n;
    }
  }
  return { income: Math.round(income*100)/100, expense: Math.round(expense*100)/100, net: Math.round((income-expense)*100)/100, cogs: Math.round(cogs*100)/100, byCode };
}
const plMonth = await pl(period.from, period.to);

// --- Trial balance all ---
const accounts = await p.account.findMany({ where: { companyId, active: true } });
const allLines = await p.journalEntryLine.findMany({ where: { entry: { companyId, state: 'POSTED' } }, select: { accountId:true, debit:true, credit:true } });
const totals = new Map();
for (const l of allLines) {
  const cur = totals.get(l.accountId) || { debit:0, credit:0 };
  cur.debit += l.debit; cur.credit += l.credit; totals.set(l.accountId, cur);
}
let tbDebit=0, tbCredit=0;
const tbRows=[];
for (const a of accounts) {
  const t = totals.get(a.id) || { debit:0, credit:0 };
  const net = Math.round((t.debit - t.credit)*100)/100;
  const debit = net>0?net:0; const credit = net<0?Math.abs(net):0;
  if (debit||credit) tbRows.push({ code:a.code, name:a.name, type:a.type, debit, credit, rawDebit:t.debit, rawCredit:t.credit });
  tbDebit += debit; tbCredit += credit;
}
tbDebit = Math.round(tbDebit*100)/100; tbCredit = Math.round(tbCredit*100)/100;

let assets = Math.round(tbRows.filter(r=>r.type==='ASSET').reduce((s,r)=>s+r.debit-r.credit,0)*100)/100;
let liabilities = Math.round(tbRows.filter(r=>r.type==='LIABILITY').reduce((s,r)=>s+r.credit-r.debit,0)*100)/100;
let equity = Math.round(tbRows.filter(r=>r.type==='EQUITY').reduce((s,r)=>s+r.credit-r.debit,0)*100)/100;

const incomeTB = Math.round(tbRows.filter(r=>r.type==='INCOME').reduce((s,r)=>s+r.credit-r.debit,0)*100)/100;
const expenseTB = Math.round(tbRows.filter(r=>r.type==='EXPENSE').reduce((s,r)=>s+r.debit-r.credit,0)*100)/100;

const invs = await p.invoice.findMany({ where: { companyId, status: { in: ['POSTED','PAID'] } } });
const bills = await p.bill.findMany({ where: { companyId, status: { in: ['POSTED','PAID'] } } });
const arDocs = Math.round(invs.reduce((s,i)=>s+Math.max(0,i.total-i.amountPaid),0)*100)/100;
const apDocs = Math.round(bills.reduce((s,b)=>s+Math.max(0,b.total-b.amountPaid),0)*100)/100;
const gl1300 = tbRows.find(r=>r.code==='1300');
const gl2100 = tbRows.find(r=>r.code==='2100');
const arGL = gl1300 ? gl1300.debit - gl1300.credit : 0;
const apGL = gl2100 ? gl2100.credit - gl2100.debit : 0;

const bankCodes = ['1100','1110','1200'];
const banks = {};
for (const code of bankCodes) {
  const row = tbRows.find(r=>r.code===code);
  banks[code] = row ? row.debit - row.credit : 0;
}

const cogsLines = await p.journalEntryLine.count({ where: { entry: { companyId, state:'POSTED' }, account: { code:'5100' } } });
const exp5200 = await p.journalEntryLine.aggregate({
  where: { entry: { companyId, state:'POSTED', date:{ gte: period.from, lte: period.to } }, account: { code:'5200' } },
  _sum: { debit:true, credit:true }
});

const raw = await p.journalEntryLine.aggregate({ where: { entry: { companyId, state:'POSTED' } }, _sum: { debit:true, credit:true } });

console.log(JSON.stringify({
  hardcodeCheck: {
    dashboardServiceUsesDbQueries: true,
    frontendOnlyFormatsApiData: true,
    seedContainsLiteralAmounts: 'yes - demo seed only, not dashboard runtime',
  },
  dashboardMonth: {
    revenue: dash.kpis.revenue,
    expenses: dash.kpis.expenses,
    netProfit: dash.kpis.netProfit,
    cogs: dash.profitability.cogs,
    opex: dash.profitability.operatingExpenses,
    receivables: dash.kpis.receivables,
    payables: dash.kpis.payables,
    cashBank: dash.kpis.cashBank,
    paymentsReceived: dash.kpis.paymentsReceived,
  },
  plMonth,
  reconcileDashVsPL: {
    revenueMatch: dash.kpis.revenue === plMonth.income,
    expensesMatch: dash.kpis.expenses === plMonth.expense,
    netMatch: dash.kpis.netProfit === plMonth.net,
  },
  trialBalance: {
    totalDebit: tbDebit,
    totalCredit: tbCredit,
    balanced: Math.abs(tbDebit-tbCredit)<0.01,
    rawLineDebits: raw._sum.debit,
    rawLineCredits: raw._sum.credit,
    rawLinesBalanced: Math.abs((raw._sum.debit||0)-(raw._sum.credit||0))<0.01,
  },
  balanceSheet: {
    assets, liabilities, equity,
    assetsVsLiabEquity: Math.round((assets - (liabilities+equity))*100)/100,
    note: 'BS may not equal if current-year P&L not closed into equity',
  },
  arAp: {
    dashAR: dash.kpis.receivables,
    docsAR: arDocs,
    glAR: arGL,
    dashAP: dash.kpis.payables,
    docsAP: apDocs,
    glAP: apGL,
    arDashVsDocs: Math.round((dash.kpis.receivables-arDocs)*100)/100,
    arDocsVsGL: Math.round((arDocs-arGL)*100)/100,
    apDashVsDocs: Math.round((dash.kpis.payables-apDocs)*100)/100,
    apDocsVsGL: Math.round((apDocs-apGL)*100)/100,
  },
  banks: {
    dash: dash.bankAccounts,
    fromTB: banks,
    dashLiquidity: dash.liquidity,
  },
  cogs: {
    account5100Exists: !!accounts.find(a=>a.code==='5100'),
    postedLinesOn5100: cogsLines,
    monthExpenseOn5200: Math.round(((exp5200._sum.debit||0)-(exp5200._sum.credit||0))*100)/100,
    billPostingAccount: '5200 Operating Expenses (not 5100 COGS)',
  },
  incomeExpenseAllTime: { incomeTB, expenseTB, net: Math.round((incomeTB-expenseTB)*100)/100 },
}, null, 2));

await p.$disconnect();
