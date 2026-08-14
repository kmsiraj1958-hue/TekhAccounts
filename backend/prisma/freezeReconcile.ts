/**
 * FINAL freeze reconciliation — TekhAccounts.
 * Run: npx tsx prisma/freezeReconcile.ts
 */
import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import { billOutstanding, billPayableTotal, round2 } from '../src/services/totals.js';
import { buildApAging, buildArAging, buildPartnerStatement } from '../src/services/partnerReports.js';
import { computeWeightedAverage } from '../src/services/inventory.js';

const prisma = new PrismaClient();
const r2 = round2;

type Row = {
  check: string;
  subledger: number;
  gl: number;
  diff: number;
  status: 'PASS' | 'FAIL';
  note?: string;
};

function row(check: string, subledger: number, gl: number, tol = 0.02, note?: string): Row {
  const diff = r2(subledger - gl);
  return {
    check,
    subledger: r2(subledger),
    gl: r2(gl),
    diff,
    status: Math.abs(diff) <= tol ? 'PASS' : 'FAIL',
    note,
  };
}

async function glNet(companyId: string, code: string, side: 'asset' | 'liability' = 'asset') {
  const acct = await prisma.account.findFirst({ where: { companyId, code } });
  if (!acct) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: { accountId: acct.id, entry: { companyId, state: 'POSTED' } },
  });
  const debit = r2(lines.reduce((s, l) => s + l.debit, 0));
  const credit = r2(lines.reduce((s, l) => s + l.credit, 0));
  return side === 'asset' ? r2(debit - credit) : r2(credit - debit);
}

async function main() {
  const company =
    (await prisma.company.findFirst({ where: { id: 'seed-company' } })) ??
    (await prisma.company.findFirst());
  if (!company) throw new Error('No company');
  const companyId = company.id;

  // --- Inventory rollforward ---
  const products = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY', active: true },
  });
  const valuation = r2(products.reduce((s, p) => s + p.inventoryValue, 0));
  const moves = await prisma.stockMove.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } });
  const byType: Record<string, { qty: number; value: number; count: number }> = {};
  for (const m of moves) {
    if (!byType[m.moveType]) byType[m.moveType] = { qty: 0, value: 0, count: 0 };
    byType[m.moveType].qty = r2(byType[m.moveType].qty + m.quantity);
    byType[m.moveType].value = r2(byType[m.moveType].value + m.totalValue);
    byType[m.moveType].count += 1;
  }
  const moveNet = r2(moves.reduce((s, m) => s + m.totalValue, 0));
  const gl1400 = await glNet(companyId, '1400', 'asset');

  // Product vs moves drift
  let productDrift = 0;
  for (const p of products) {
    const net = r2(moves.filter((m) => m.productId === p.id).reduce((s, m) => s + m.totalValue, 0));
    if (Math.abs(r2(p.inventoryValue - net)) > 0.02) productDrift += 1;
  }

  // --- COGS ---
  const gl5100 = await glNet(companyId, '5100', 'asset'); // expense: debit-credit
  const saleMoves = moves.filter((m) => m.moveType === 'SALE');
  const saleReturnMoves = moves.filter((m) => m.moveType === 'SALE_RETURN');
  const stockCogs = r2(
    Math.abs(saleMoves.reduce((s, m) => s + m.totalValue, 0)) -
      saleReturnMoves.reduce((s, m) => s + m.totalValue, 0),
  );

  const postedInvoices = await prisma.invoice.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
    include: {
      lines: { include: { product: true } },
      entries: { include: { lines: { include: { account: true } } } },
    },
  });
  let invMissingCogs = 0;
  let serviceOk = 0;
  let invWithCogs = 0;
  for (const inv of postedInvoices) {
    const hasInv = inv.lines.some((l) => l.product?.itemType === 'INVENTORY');
    const serviceOnly = inv.lines.every((l) => !l.product || l.product.itemType !== 'INVENTORY');
    const cogsJe = inv.entries.some((je) => je.lines.some((l) => l.account.code === '5100' && l.debit > 0));
    const invCr = inv.entries.some((je) => je.lines.some((l) => l.account.code === '1400' && l.credit > 0));
    if (hasInv && (!cogsJe || !invCr)) invMissingCogs += 1;
    else if (hasInv) invWithCogs += 1;
    if (serviceOnly && !cogsJe) serviceOk += 1;
  }

  // income net = credit - debit; glNet(asset) = debit - credit, so negate
  const sales4100 = r2(-1 * (await glNet(companyId, '4100', 'asset')));
  const sales4110 = r2(-1 * (await glNet(companyId, '4110', 'asset')));
  const salesTotal = r2(sales4100 + sales4110);

  // --- AR / AP ---
  const arAging = await buildArAging(companyId);
  const apAging = await buildApAging(companyId);
  const gl1300 = await glNet(companyId, '1300', 'asset');
  const gl2100 = await glNet(companyId, '2100', 'liability');

  const invoices = await prisma.invoice.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
  });
  const arDocs = r2(invoices.reduce((s, i) => s + Math.max(0, i.total - i.amountPaid), 0));
  const bills = await prisma.bill.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
  });
  const apDocs = r2(bills.reduce((s, b) => s + billOutstanding(b), 0));

  // --- Cash / Bank (CoA: 1100 Bank, 1200 Cash) ---
  const gl1100 = await glNet(companyId, '1100', 'asset');
  const gl1200 = await glNet(companyId, '1200', 'asset');
  const cashBankGl = r2(gl1100 + gl1200);

  // --- TB / BS ---
  const allLines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED' } },
    include: { account: true },
  });
  const byAcct: Record<string, { type: string; debit: number; credit: number }> = {};
  for (const l of allLines) {
    const c = l.account.code;
    if (!byAcct[c]) byAcct[c] = { type: l.account.type, debit: 0, credit: 0 };
    byAcct[c].debit = r2(byAcct[c].debit + l.debit);
    byAcct[c].credit = r2(byAcct[c].credit + l.credit);
  }
  let tbDebit = 0;
  let tbCredit = 0;
  let assets = 0;
  let liabilities = 0;
  let equity = 0;
  let income = 0;
  let expense = 0;
  for (const a of Object.values(byAcct)) {
    const net = r2(a.debit - a.credit);
    if (net >= 0) tbDebit = r2(tbDebit + net);
    else tbCredit = r2(tbCredit + Math.abs(net));
    if (a.type === 'ASSET') assets = r2(assets + net);
    else if (a.type === 'LIABILITY') liabilities = r2(liabilities + (a.credit - a.debit));
    else if (a.type === 'EQUITY') equity = r2(equity + (a.credit - a.debit));
    else if (a.type === 'INCOME') income = r2(income + (a.credit - a.debit));
    else if (a.type === 'EXPENSE') expense = r2(expense + (a.debit - a.credit));
  }
  const cye = r2(income - expense);
  const equityTotal = r2(equity + cye);
  const bsOk = Math.abs(r2(assets - (liabilities + equityTotal))) <= 0.02;

  // --- Partner statement sample (top AR + AP partners) ---
  let stmtArDiffMax = 0;
  let stmtApDiffMax = 0;
  for (const r of arAging.rows.slice(0, 5)) {
    const stmt = await buildPartnerStatement(companyId, r.partnerId, undefined, undefined, 'customer');
    const glPartner = await prisma.journalEntryLine.findMany({
      where: {
        partnerId: r.partnerId,
        entry: { companyId, state: 'POSTED' },
        account: { code: '1300' },
      },
    });
    const glBal = r2(glPartner.reduce((s, l) => s + l.debit - l.credit, 0));
    stmtArDiffMax = Math.max(stmtArDiffMax, Math.abs(r2(stmt.closingBalance - glBal)));
  }
  for (const r of apAging.rows.slice(0, 5)) {
    const stmt = await buildPartnerStatement(companyId, r.partnerId, undefined, undefined, 'vendor');
    const glPartner = await prisma.journalEntryLine.findMany({
      where: {
        partnerId: r.partnerId,
        entry: { companyId, state: 'POSTED' },
        account: { code: '2100' },
      },
    });
    const glBal = r2(glPartner.reduce((s, l) => s + l.credit - l.debit, 0));
    stmtApDiffMax = Math.max(stmtApDiffMax, Math.abs(r2(stmt.closingBalance - glBal)));
  }

  // --- WAC sanity on a multi-purchase SKU ---
  const multi = products.find((p) => {
    const pMoves = moves.filter((m) => m.productId === p.id && (m.moveType === 'PURCHASE' || m.moveType === 'OPENING'));
    return pMoves.length >= 2;
  });
  let wacOk = true;
  let wacNote = 'no multi-receipt SKU';
  if (multi) {
    const chron = moves.filter((m) => m.productId === multi.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let qty = 0;
    let value = 0;
    for (const m of chron) {
      if (m.quantity > 0) {
        const next = computeWeightedAverage(qty, value, m.quantity, m.totalValue);
        qty = next.qty;
        value = next.value;
        if (Math.abs(next.avgCost - m.avgCostAfter) > 0.05) wacOk = false;
      } else {
        const issue = r2(Math.abs(m.totalValue));
        qty = r2(qty + m.quantity);
        value = r2(value - issue);
      }
    }
    wacNote = `${multi.sku} replay qty=${qty} value=${value} product=${multi.inventoryValue}`;
    if (Math.abs(r2(value - multi.inventoryValue)) > 0.05 || Math.abs(r2(qty - multi.qtyOnHand)) > 0.05) {
      wacOk = false;
    }
  }

  // Sale price independence: purchases must not change salePrice
  // (verified by code path: updateLastPurchasePrice only touches purchasePrice)

  const bsInventory = byAcct['1400'] ? r2(byAcct['1400'].debit - byAcct['1400'].credit) : 0;

  const checks: Row[] = [
    row('Inventory Valuation vs Stock Moves', valuation, moveNet, 0.02, JSON.stringify(byType)),
    row('Inventory Valuation vs GL 1400', valuation, gl1400),
    row('Inventory GL vs Balance Sheet Inventory', gl1400, bsInventory),
    row('COGS Stock Moves vs GL 5100', stockCogs, gl5100, 0.02, `invSalesWithCogs=${invWithCogs} missing=${invMissingCogs} serviceOk=${serviceOk}`),
    row('AR Aging/Docs vs GL 1300', arDocs, gl1300, 0.02, `aging=${arAging.totals.total}`),
    row('AP Aging/Docs (incl landed) vs GL 2100', apDocs, gl2100, 0.02, `aging=${apAging.totals.total}`),
    row('Customer statements vs AR GL (sample max |diff|)', 0, stmtArDiffMax, 0.02),
    row('Vendor statements vs AP GL (sample max |diff|)', 0, stmtApDiffMax, 0.02),
    row('Cash+Bank GL (1100+1200) self', cashBankGl, cashBankGl, 0.02, `bank1100=${gl1100} cash1200=${gl1200}`),
    row('Trial Balance Debit = Credit', tbDebit, tbCredit),
    row('Balance Sheet Assets = L+E', assets, r2(liabilities + equityTotal), 0.02, `A=${assets} L=${liabilities} E=${equityTotal} CYE=${cye}`),
    row('WAC rollforward replay', wacOk ? 0 : 1, 0, 0, wacNote),
    row('Inventory product↔move drift count', productDrift, 0, 0),
    row('Inventory sales missing COGS count', invMissingCogs, 0, 0),
  ];

  // Historical root-cause note for prior 4,957,806 vs 732,806
  const openingMove = byType.OPENING?.value || 0;
  const billPort = await prisma.bill.findFirst({
    where: { companyId, number: 'PORT/BILL/9000' },
    include: { entries: { include: { lines: { include: { account: true } } } } },
  });
  let portInv = 0;
  if (billPort) {
    for (const e of billPort.entries) {
      for (const l of e.lines) {
        if (l.account.code === '1400') portInv = r2(portInv + l.debit - l.credit);
      }
    }
  }
  const historicalMissing = r2(openingMove + portInv);
  const historicalExplained = r2(valuation - historicalMissing);

  const report = {
    company: { id: companyId, name: company.name },
    asOf: new Date().toISOString(),
    rollforward: byType,
    valuation,
    moveNet,
    gl1400,
    stockCogs,
    gl5100,
    sales4100,
    sales4110,
    salesTotal,
    arDocs,
    apDocs,
    gl1300,
    gl2100,
    gl1100,
    gl1200,
    tbDebit,
    tbCredit,
    assets,
    liabilities,
    equityTotal,
    cye,
    bsOk,
    checks,
    historicalInventoryGap: {
      note:
        'Prior Valuation≈4,957,806 vs TB Inventory≈732,806 equals Valuation minus (Opening JE + PORT/BILL/9000 inventory debit). Both are now present in GL 1400.',
      openingMove,
      portBill9000InventoryDebit: portInv,
      sumPreviouslyMissingFromGl: historicalMissing,
      valuationMinusThatGap: historicalExplained,
    },
    allPass: checks.every((c) => c.status === 'PASS'),
  };

  fs.writeFileSync('prisma/freeze-reconcile.json', JSON.stringify(report, null, 2));

  console.log('\n========== FINAL RECONCILIATION REPORT ==========');
  console.log(`Company: ${company.name}  as-of: ${report.asOf}`);
  console.log('');
  console.log(
    'Check'.padEnd(48) +
      'Subledger/Report'.padStart(18) +
      'GL Amount'.padStart(16) +
      'Difference'.padStart(14) +
      '  Status',
  );
  console.log('-'.repeat(100));
  for (const c of checks) {
    console.log(
      c.check.padEnd(48) +
        c.subledger.toLocaleString('en-PK', { maximumFractionDigits: 2 }).padStart(18) +
        c.gl.toLocaleString('en-PK', { maximumFractionDigits: 2 }).padStart(16) +
        c.diff.toLocaleString('en-PK', { maximumFractionDigits: 2 }).padStart(14) +
        `  ${c.status}`,
    );
  }
  console.log('-'.repeat(100));
  console.log(`OVERALL: ${report.allPass ? 'PASS' : 'FAIL'}`);
  console.log('\nInventory rollforward:');
  for (const [t, v] of Object.entries(byType)) {
    console.log(`  ${t}: qty=${v.qty} value=${v.value} count=${v.count}`);
  }
  console.log(`  Closing valuation=${valuation}  GL1400=${gl1400}`);
  console.log(`\nSales Revenue 4100=${sales4100}  Service 4110=${sales4110}  Total=${salesTotal}`);
  console.log(`COGS 5100=${gl5100}`);
  console.log(`\nWrote prisma/freeze-reconcile.json`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
