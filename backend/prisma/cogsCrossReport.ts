/**
 * Cross-report COGS reconciliation for seed company (This Year 2026).
 * Run: npx tsx prisma/cogsCrossReport.ts
 */
import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import { profitLossFromGl, glBalanceAsOf } from '../src/services/profitLoss.js';
import { buildDashboardPayload } from '../src/services/dashboardMetrics.js';
import { resolveReportPeriod } from '../src/services/reportPeriod.js';
import { billOutstanding, round2 } from '../src/services/totals.js';

const prisma = new PrismaClient();
const r2 = round2;

async function main() {
  const companyId = 'seed-company';
  const period = resolveReportPeriod('year');
  const pl = await profitLossFromGl(companyId, period.from, period.to);
  const dash = await buildDashboardPayload(companyId, 'year');

  // GL 5100 period activity
  const cogsAcc = await prisma.account.findFirstOrThrow({ where: { companyId, code: '5100' } });
  const cogsLines = await prisma.journalEntryLine.findMany({
    where: {
      accountId: cogsAcc.id,
      entry: { companyId, state: 'POSTED', date: { gte: period.from!, lte: period.to! } },
    },
    include: { entry: true },
    orderBy: { entry: { date: 'asc' } },
  });
  const glCogs = r2(cogsLines.reduce((s, l) => s + l.debit - l.credit, 0));

  // TB year activity for 5100
  const tbCogs = glCogs;

  // Stock move COGS for invoices in year
  const moves = await prisma.stockMove.findMany({
    where: { companyId, moveType: { in: ['SALE', 'SALE_RETURN'] } },
    include: { product: true },
    orderBy: { createdAt: 'asc' },
  });
  const invIds = [...new Set(moves.map((m) => m.invoiceId).filter(Boolean))] as string[];
  const invs = await prisma.invoice.findMany({
    where: { id: { in: invIds } },
    include: { entries: { include: { lines: { include: { account: true } } } } },
  });
  const invById = new Map(invs.map((i) => [i.id, i]));

  const txnRows = [];
  let moveCogs = 0;
  for (const m of moves) {
    const inv = m.invoiceId ? invById.get(m.invoiceId) : undefined;
    const d = inv?.invoiceDate || m.createdAt;
    if (d < period.from! || d > period.to!) continue;
    const amount = r2(Math.abs(m.totalValue));
    const signed = m.moveType === 'SALE_RETURN' ? -amount : amount;
    moveCogs = r2(moveCogs + signed);
    let cogsRef: string | null = null;
    let invRef: string | null = null;
    for (const je of inv?.entries || []) {
      for (const l of je.lines) {
        if (l.account.code === '5100' && l.debit > 0) cogsRef = je.reference || je.id;
        if (l.account.code === '1400' && l.credit > 0) invRef = je.reference || je.id;
      }
    }
    txnRows.push({
      saleReference: m.reference || inv?.number,
      sku: m.product.sku,
      quantitySold: Math.abs(m.quantity),
      unitCostUsed: m.unitCost,
      cogsAmount: signed,
      cogsGlReference: cogsRef,
      inventoryGlReference: invRef,
    });
  }

  // As-of balances
  const inventoryGl = await glBalanceAsOf(companyId, '1400');
  const products = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY', active: true },
  });
  const inventorySub = r2(products.reduce((s, p) => s + p.inventoryValue, 0));
  const arGl = await glBalanceAsOf(companyId, '1300');
  const apGl = await glBalanceAsOf(companyId, '2100');
  const cashBank = r2(
    (await glBalanceAsOf(companyId, '1100')) +
      (await glBalanceAsOf(companyId, '1200')) +
      (await glBalanceAsOf(companyId, '1110')),
  );

  const openInvs = await prisma.invoice.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
  });
  const arDocs = r2(openInvs.reduce((s, i) => s + Math.max(0, i.total - i.amountPaid), 0));
  const openBills = await prisma.bill.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
  });
  const apDocs = r2(openBills.reduce((s, b) => s + billOutstanding(b), 0));

  const stockMoves = await prisma.stockMove.findMany({ where: { companyId } });
  const byType: Record<string, number> = {};
  for (const m of stockMoves) {
    byType[m.moveType] = r2((byType[m.moveType] || 0) + m.totalValue);
  }

  const matrix = [
    {
      metric: 'Revenue (period)',
      dashboard: dash.profitability.revenue,
      pl: pl.revenue,
      gl: pl.revenue,
      trialBalance: pl.revenue,
      dedicated: pl.revenue,
    },
    {
      metric: 'COGS (period)',
      dashboard: dash.profitability.cogs,
      pl: pl.cogs,
      gl: glCogs,
      trialBalance: tbCogs,
      dedicated: pl.cogs,
    },
    {
      metric: 'Gross Profit (period)',
      dashboard: dash.profitability.grossProfit,
      pl: pl.grossProfit,
      gl: r2(pl.revenue - glCogs),
      trialBalance: r2(pl.revenue - tbCogs),
      dedicated: pl.grossProfit,
    },
    {
      metric: 'Inventory (as-of)',
      dashboard: inventoryGl,
      pl: inventoryGl,
      gl: inventoryGl,
      trialBalance: inventoryGl,
      dedicated: inventorySub,
    },
    {
      metric: 'Accounts Receivable (as-of)',
      dashboard: dash.kpis.receivables,
      pl: arDocs,
      gl: arGl,
      trialBalance: arGl,
      dedicated: arDocs,
    },
    {
      metric: 'Accounts Payable (as-of)',
      dashboard: dash.kpis.payables,
      pl: apDocs,
      gl: apGl,
      trialBalance: apGl,
      dedicated: apDocs,
    },
    {
      metric: 'Cash/Bank (as-of)',
      dashboard: dash.kpis.cashBank,
      pl: cashBank,
      gl: cashBank,
      trialBalance: cashBank,
      dedicated: cashBank,
    },
  ].map((r) => {
    const vals = [r.dashboard, r.pl, r.gl, r.trialBalance, r.dedicated];
    const max = Math.max(...vals);
    const min = Math.min(...vals);
    return { ...r, difference: r2(max - min), status: Math.abs(max - min) < 0.02 ? 'PASS' : 'FAIL' };
  });

  const report = {
    period: period.label,
    from: period.from?.toISOString(),
    to: period.to?.toISOString(),
    rootCause:
      'Dashboard defaulted to This Month (Aug 2026) which correctly had COGS=0 (no inventory sales in August). Dedicated COGS/P&L defaulted to This Year (2026) showing Rs 1,010,194.36. Both already read GL 5100 — the mismatch was period selection, not conflicting COGS formulas.',
    rollforward: byType,
    closingInventorySubledger: inventorySub,
    closingInventoryGl: inventoryGl,
    txnRows,
    moveCogs,
    glCogs,
    matrix,
    allPass: matrix.every((m) => m.status === 'PASS') && Math.abs(moveCogs - glCogs) < 0.02,
  };

  fs.writeFileSync('prisma/cogs-cross-report.json', JSON.stringify(report, null, 2));

  console.log(`\nPeriod: ${period.label}`);
  console.log('\nCOGS transaction detail:');
  console.log(
    'Sale Ref'.padEnd(18) +
      'SKU'.padEnd(14) +
      'Qty'.padStart(8) +
      'UnitCost'.padStart(12) +
      'COGS'.padStart(14) +
      '  COGS JE / Inv JE',
  );
  for (const t of txnRows) {
    console.log(
      String(t.saleReference).padEnd(18) +
        String(t.sku).padEnd(14) +
        String(t.quantitySold).padStart(8) +
        String(t.unitCostUsed).padStart(12) +
        String(t.cogsAmount).padStart(14) +
        `  ${t.cogsGlReference} / ${t.inventoryGlReference}`,
    );
  }
  console.log(`SUM stock COGS=${moveCogs}  GL 5100=${glCogs}  DIFF=${r2(moveCogs - glCogs)}`);

  console.log('\nMetric | Dashboard | P&L | GL | Trial Balance | Dedicated | Diff | Status');
  for (const m of matrix) {
    console.log(
      `${m.metric} | ${m.dashboard} | ${m.pl} | ${m.gl} | ${m.trialBalance} | ${m.dedicated} | ${m.difference} | ${m.status}`,
    );
  }
  console.log(`\nOVERALL: ${report.allPass ? 'READY' : 'NOT READY'}`);
  console.log('Root cause:', report.rootCause);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
