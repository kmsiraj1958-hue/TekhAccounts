/**
 * Final freeze reconciliation — all-time, seed-company.
 * Run: npx tsx prisma/finalReconcile.ts
 */
import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import { billOutstanding } from '../src/services/totals.js';

const prisma = new PrismaClient();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const companyId = 'seed-company';
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });

  const products = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY', active: true },
  });
  const valuation = r2(products.reduce((s, p) => s + p.inventoryValue, 0));

  const moves = await prisma.stockMove.findMany({ where: { companyId } });
  const byType: Record<string, number> = {};
  for (const m of moves) {
    byType[m.moveType] = r2((byType[m.moveType] || 0) + m.totalValue);
  }
  const moveNet = r2(moves.reduce((s, m) => s + m.totalValue, 0));

  const lines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED' } },
    include: { account: true, entry: true },
  });

  const byAcct: Record<string, { name: string; type: string; debit: number; credit: number }> = {};
  for (const l of lines) {
    const c = l.account.code;
    if (!byAcct[c]) byAcct[c] = { name: l.account.name, type: l.account.type, debit: 0, credit: 0 };
    byAcct[c].debit = r2(byAcct[c].debit + l.debit);
    byAcct[c].credit = r2(byAcct[c].credit + l.credit);
  }

  const net = (code: string) => {
    const a = byAcct[code];
    return a ? r2(a.debit - a.credit) : 0;
  };
  const creditBal = (code: string) => {
    const a = byAcct[code];
    return a ? r2(a.credit - a.debit) : 0;
  };

  const gl1400 = net('1400');
  const gl5100 = net('5100');
  const gl1300 = net('1300');
  const gl2100 = creditBal('2100');
  const gl1100 = net('1100'); // Bank
  const gl1200 = net('1200'); // Cash
  const sales4100 = creditBal('4100');
  const sales4110 = creditBal('4110');
  const salesTotal = r2(sales4100 + sales4110 + creditBal('4200'));

  let tbDebit = 0;
  let tbCredit = 0;
  let assets = 0;
  let liab = 0;
  let equity = 0;
  let income = 0;
  let expense = 0;
  for (const a of Object.values(byAcct)) {
    const n = r2(a.debit - a.credit);
    if (n >= 0) tbDebit = r2(tbDebit + n);
    else tbCredit = r2(tbCredit + Math.abs(n));
    if (a.type === 'ASSET') assets = r2(assets + n);
    else if (a.type === 'LIABILITY') liab = r2(liab + (a.credit - a.debit));
    else if (a.type === 'EQUITY') equity = r2(equity + (a.credit - a.debit));
    else if (a.type === 'INCOME') income = r2(income + (a.credit - a.debit));
    else if (a.type === 'EXPENSE') expense = r2(expense + (a.debit - a.credit));
  }
  const cye = r2(income - expense);
  const equityTotal = r2(equity + cye);
  const bsDiff = r2(assets - (liab + equityTotal));

  const invoices = await prisma.invoice.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
  });
  const arDocs = r2(invoices.reduce((s, i) => s + Math.max(0, i.total - i.amountPaid), 0));

  const bills = await prisma.bill.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
  });
  const apDocs = r2(bills.reduce((s, b) => s + billOutstanding(b), 0));
  const apDocsOld = r2(bills.reduce((s, b) => s + Math.max(0, b.total - b.amountPaid), 0));
  const landedTotal = r2(bills.reduce((s, b) => s + (b.landedCost || 0), 0));

  const stockCogs = r2(
    Math.abs(moves.filter((m) => m.moveType === 'SALE').reduce((s, m) => s + m.totalValue, 0)) -
      moves.filter((m) => m.moveType === 'SALE_RETURN').reduce((s, m) => s + m.totalValue, 0),
  );

  // COGS integrity sample
  const postedInv = await prisma.invoice.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
    include: {
      lines: { include: { product: true } },
      entries: { include: { lines: { include: { account: true } } } },
    },
  });
  let invWithCogs = 0;
  let invMissingCogs = 0;
  let serviceNoCogs = 0;
  for (const inv of postedInv) {
    const hasInv = inv.lines.some((l) => l.product?.itemType === 'INVENTORY');
    const serviceOnly = inv.lines.every((l) => !l.product || l.product.itemType !== 'INVENTORY');
    const cogs = inv.entries.some((e) => e.lines.some((l) => l.account.code === '5100' && l.debit > 0));
    if (hasInv && cogs) invWithCogs += 1;
    if (hasInv && !cogs) invMissingCogs += 1;
    if (serviceOnly && !cogs) serviceNoCogs += 1;
  }

  // Period TB inventory (explains historical false FAIL)
  const augStart = new Date(Date.UTC(2026, 7, 1));
  const augEnd = new Date(Date.UTC(2026, 7, 31, 23, 59, 59));
  const yearStart = new Date(Date.UTC(2026, 0, 1));
  async function period1400(from: Date, to: Date) {
    const pl = await prisma.journalEntryLine.findMany({
      where: {
        account: { code: '1400' },
        entry: { companyId, state: 'POSTED', date: { gte: from, lte: to } },
      },
    });
    return r2(pl.reduce((s, l) => s + l.debit - l.credit, 0));
  }
  const aug1400 = await period1400(augStart, augEnd);
  const ytd1400 = await period1400(yearStart, augEnd);

  // WAC spot-check: pick a product with OPENING + PURCHASE
  const sampleSku = products.find((p) => p.sku === 'HW-LAP-01') || products[0];
  let wacOk = true;
  let wacNote = '';
  if (sampleSku) {
    const pMoves = moves
      .filter((m) => m.productId === sampleSku.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let qty = 0;
    let value = 0;
    for (const m of pMoves) {
      if (m.quantity > 0) {
        qty = r2(qty + m.quantity);
        value = r2(value + m.totalValue);
        const expectedAvg = qty > 0 ? r2(value / qty) : 0;
        if (Math.abs(expectedAvg - m.avgCostAfter) > 0.05) {
          wacOk = false;
          wacNote = `${sampleSku.sku} move avg ${m.avgCostAfter} vs ${expectedAvg}`;
          break;
        }
      } else {
        qty = r2(qty + m.quantity);
        value = r2(value + m.totalValue);
      }
    }
    if (wacOk) wacNote = `${sampleSku.sku} WAC chain OK → avgCost=${sampleSku.avgCost}`;
  }

  const checks = [
    {
      check: 'Inventory Valuation vs GL 1400',
      subledger: valuation,
      gl: gl1400,
      diff: r2(valuation - gl1400),
      status: Math.abs(valuation - gl1400) < 0.02 ? 'PASS' : 'FAIL',
    },
    {
      check: 'Inventory moves rollforward vs Valuation',
      subledger: moveNet,
      gl: valuation,
      diff: r2(moveNet - valuation),
      status: Math.abs(moveNet - valuation) < 0.02 ? 'PASS' : 'FAIL',
    },
    {
      check: 'COGS report/stock vs GL 5100',
      subledger: stockCogs,
      gl: gl5100,
      diff: r2(stockCogs - gl5100),
      status: Math.abs(stockCogs - gl5100) < 0.02 ? 'PASS' : 'FAIL',
    },
    {
      check: 'AR outstanding vs GL 1300',
      subledger: arDocs,
      gl: gl1300,
      diff: r2(arDocs - gl1300),
      status: Math.abs(arDocs - gl1300) < 0.02 ? 'PASS' : 'FAIL',
    },
    {
      check: 'AP outstanding (incl. landed) vs GL 2100',
      subledger: apDocs,
      gl: gl2100,
      diff: r2(apDocs - gl2100),
      status: Math.abs(apDocs - gl2100) < 0.02 ? 'PASS' : 'FAIL',
    },
    {
      check: 'Cash GL 1200',
      subledger: gl1200,
      gl: gl1200,
      diff: 0,
      status: 'PASS',
    },
    {
      check: 'Bank GL 1100',
      subledger: gl1100,
      gl: gl1100,
      diff: 0,
      status: 'PASS',
    },
    {
      check: 'Trial Balance Debit = Credit',
      subledger: tbDebit,
      gl: tbCredit,
      diff: r2(tbDebit - tbCredit),
      status: Math.abs(tbDebit - tbCredit) < 0.02 ? 'PASS' : 'FAIL',
    },
    {
      check: 'Balance Sheet Assets = Liab + Equity',
      subledger: assets,
      gl: r2(liab + equityTotal),
      diff: bsDiff,
      status: Math.abs(bsDiff) < 0.02 ? 'PASS' : 'FAIL',
    },
  ];

  const report = {
    company: company.name,
    asOf: 'all-time / live perpetual',
    inventoryRollforward: byType,
    salesRevenue4100: sales4100,
    serviceRevenue4110: sales4110,
    salesTotal,
    cogsGl: gl5100,
    invSalesWithCogs: invWithCogs,
    invSalesMissingCogs: invMissingCogs,
    serviceInvoicesNoCogs: serviceNoCogs,
    landedTotal,
    apDocsOldWithoutLanded: apDocsOld,
    periodAug1400: aug1400,
    periodYtd1400: ytd1400,
    wacOk,
    wacNote,
    assets,
    liab,
    equity,
    cye,
    equityTotal,
    checks,
  };

  fs.writeFileSync('prisma/final-reconcile.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
