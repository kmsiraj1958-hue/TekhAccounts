/**
 * Accounting integrity reconciliation — TekhAccounts freeze audit.
 * Run: npx tsx prisma/reconcileAudit.ts
 */
import { PrismaClient } from '@prisma/client';
import fs from 'fs';

const prisma = new PrismaClient();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const company =
    (await prisma.company.findFirst({ where: { id: 'seed-company' } })) ??
    (await prisma.company.findFirst());
  if (!company) throw new Error('No company');
  const companyId = company.id;
  console.log(`Company: ${company.name} (${companyId})\n`);

  const products = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY' },
  });
  const activeProducts = products.filter((p) => p.active);
  const valuationActive = r2(activeProducts.reduce((s, p) => s + p.inventoryValue, 0));
  const valuationAll = r2(products.reduce((s, p) => s + p.inventoryValue, 0));
  const qtyTimesAvg = r2(activeProducts.reduce((s, p) => s + p.qtyOnHand * p.avgCost, 0));

  const moves = await prisma.stockMove.findMany({
    where: { companyId },
    orderBy: { createdAt: 'asc' },
  });
  const byType: Record<string, { qty: number; value: number; count: number }> = {};
  for (const m of moves) {
    const t = m.moveType;
    if (!byType[t]) byType[t] = { qty: 0, value: 0, count: 0 };
    byType[t].qty = r2(byType[t].qty + m.quantity);
    byType[t].value = r2(byType[t].value + m.totalValue);
    byType[t].count += 1;
  }
  const moveNetValue = r2(moves.reduce((s, m) => s + m.totalValue, 0));
  const moveNetQty = r2(moves.reduce((s, m) => s + m.quantity, 0));

  const invAcct = await prisma.account.findFirst({ where: { companyId, code: '1400' } });
  const cogsAcct = await prisma.account.findFirst({ where: { companyId, code: '5100' } });
  const arAcct = await prisma.account.findFirst({ where: { companyId, code: '1300' } });
  const apAcct = await prisma.account.findFirst({ where: { companyId, code: '2100' } });
  const cashAcct = await prisma.account.findFirst({ where: { companyId, code: '1100' } });
  const bankAcct = await prisma.account.findFirst({ where: { companyId, code: '1200' } });

  async function glDebitCredit(accountId: string | undefined) {
    if (!accountId) return { debit: 0, credit: 0, net: 0 };
    const lines = await prisma.journalEntryLine.findMany({
      where: { accountId, entry: { companyId, state: 'POSTED' } },
    });
    const debit = r2(lines.reduce((s, l) => s + l.debit, 0));
    const credit = r2(lines.reduce((s, l) => s + l.credit, 0));
    return { debit, credit, net: r2(debit - credit) };
  }

  const gl1400 = await glDebitCredit(invAcct?.id);
  const gl5100 = await glDebitCredit(cogsAcct?.id);
  const gl1300 = await glDebitCredit(arAcct?.id);
  const gl2100 = await glDebitCredit(apAcct?.id);
  const gl1100 = await glDebitCredit(cashAcct?.id);
  const gl1200 = await glDebitCredit(bankAcct?.id);

  const openingMoves = moves.filter((m) => m.moveType === 'OPENING');
  const openingMoveValue = r2(openingMoves.reduce((s, m) => s + m.totalValue, 0));

  const invLines = await prisma.journalEntryLine.findMany({
    where: { accountId: invAcct?.id, entry: { companyId, state: 'POSTED' } },
    include: { entry: true },
  });
  const invByRef: Record<string, number> = {};
  let openingJeTo1400 = 0;
  for (const l of invLines) {
    const e = l.entry;
    let key = 'OTHER';
    if (e.billId) key = 'BILL';
    else if (e.invoiceId) key = 'INVOICE';
    else if (e.creditNoteId) key = 'CREDIT_NOTE';
    else if (e.paymentId) key = 'PAYMENT';
    else if ((e.reference || '').toUpperCase().includes('OPEN') || (e.memo || '').toLowerCase().includes('open')) {
      key = 'OPENING';
      openingJeTo1400 = r2(openingJeTo1400 + l.debit - l.credit);
    } else {
      key = `OTHER:${(e.reference || e.memo || e.id).slice(0, 24)}`;
    }
    invByRef[key] = r2((invByRef[key] || 0) + l.debit - l.credit);
  }

  // Also catch opening by label
  const openLabelLines = await prisma.journalEntryLine.findMany({
    where: {
      accountId: invAcct?.id,
      label: { contains: 'Open' },
      entry: { companyId, state: 'POSTED' },
    },
    include: { entry: true },
  });
  const openingByLabel = r2(openLabelLines.reduce((s, l) => s + l.debit - l.credit, 0));

  const allInv = await prisma.invoice.findMany({ where: { companyId } });
  const statusCounts: Record<string, number> = {};
  for (const i of allInv) statusCounts[i.status] = (statusCounts[i.status] || 0) + 1;
  const arOutstanding = r2(
    allInv
      .filter((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED')
      .reduce((s, i) => s + Math.max(0, i.total - i.amountPaid), 0),
  );

  const allBills = await prisma.bill.findMany({ where: { companyId } });
  const billStatus: Record<string, number> = {};
  for (const b of allBills) billStatus[b.status] = (billStatus[b.status] || 0) + 1;
  const apOutstanding = r2(
    allBills
      .filter((b) => b.status !== 'DRAFT' && b.status !== 'CANCELLED')
      .reduce((s, b) => s + Math.max(0, b.total + (b.landedCost || 0) - b.amountPaid), 0),
  );

  // Credit notes AR/AP impact
  const creditNotes = await prisma.creditNote.findMany({ where: { companyId } });
  const cnStatus: Record<string, number> = {};
  for (const c of creditNotes) cnStatus[c.status] = (cnStatus[c.status] || 0) + 1;

  const allLines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED' } },
    include: { account: true },
  });
  let tbDebit = 0;
  let tbCredit = 0;
  const byAcct: Record<string, { name: string; type: string; debit: number; credit: number }> = {};
  for (const l of allLines) {
    const code = l.account.code;
    if (!byAcct[code]) byAcct[code] = { name: l.account.name, type: l.account.type, debit: 0, credit: 0 };
    byAcct[code].debit = r2(byAcct[code].debit + l.debit);
    byAcct[code].credit = r2(byAcct[code].credit + l.credit);
  }
  for (const a of Object.values(byAcct)) {
    const net = r2(a.debit - a.credit);
    if (net >= 0) tbDebit = r2(tbDebit + net);
    else tbCredit = r2(tbCredit + Math.abs(net));
  }

  let assets = 0;
  let liabilities = 0;
  let equity = 0;
  let revenue = 0;
  let expense = 0;
  for (const a of Object.values(byAcct)) {
    const net = r2(a.debit - a.credit);
    if (a.type === 'ASSET') assets = r2(assets + net);
    else if (a.type === 'LIABILITY') liabilities = r2(liabilities + (a.credit - a.debit));
    else if (a.type === 'EQUITY') equity = r2(equity + (a.credit - a.debit));
    else if (a.type === 'INCOME' || a.type === 'REVENUE') revenue = r2(revenue + (a.credit - a.debit));
    else if (a.type === 'EXPENSE') expense = r2(expense + (a.debit - a.credit));
  }
  const cyEarnings = r2(revenue - expense);
  const equityTotal = r2(equity + cyEarnings);
  const bsDiff = r2(assets - (liabilities + equityTotal));

  const saleMoves = moves.filter((m) => m.moveType === 'SALE');
  const saleReturnMoves = moves.filter((m) => m.moveType === 'SALE_RETURN');
  const stockCogs = r2(
    Math.abs(saleMoves.reduce((s, m) => s + m.totalValue, 0)) -
      saleReturnMoves.reduce((s, m) => s + m.totalValue, 0),
  );

  const productDrift: Array<{ sku: string; productValue: number; moveNet: number; diff: number }> = [];
  for (const p of products) {
    const pMoves = moves.filter((m) => m.productId === p.id);
    const net = r2(pMoves.reduce((s, m) => s + m.totalValue, 0));
    const diff = r2(p.inventoryValue - net);
    if (Math.abs(diff) > 0.02) {
      productDrift.push({ sku: p.sku, productValue: p.inventoryValue, moveNet: net, diff });
    }
  }

  const postedInvoices = await prisma.invoice.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
    include: {
      lines: { include: { product: true } },
      entries: { include: { lines: { include: { account: true } } } },
    },
  });
  let invSalesMissingCogs = 0;
  let serviceSalesOk = 0;
  let invSalesWithCogs = 0;
  const missingCogsSamples: string[] = [];
  for (const inv of postedInvoices) {
    const hasInvLine = inv.lines.some((l) => l.product?.itemType === 'INVENTORY');
    const hasServiceOnly = inv.lines.every((l) => !l.product || l.product.itemType !== 'INVENTORY');
    const cogsJe = inv.entries.some((je) =>
      je.lines.some((l) => l.account.code === '5100' && l.debit > 0),
    );
    const invCredit = inv.entries.some((je) =>
      je.lines.some((l) => l.account.code === '1400' && l.credit > 0),
    );
    if (hasInvLine && (!cogsJe || !invCredit)) {
      invSalesMissingCogs += 1;
      if (missingCogsSamples.length < 10) missingCogsSamples.push(inv.number);
    } else if (hasInvLine && cogsJe) invSalesWithCogs += 1;
    if (hasServiceOnly && !cogsJe) serviceSalesOk += 1;
  }

  // Per-product opening: product openingValue vs OPENING move vs JE
  const openingDetail = [];
  for (const p of products.filter((x) => (x.openingQty || 0) > 0 || (x.openingValue || 0) > 0)) {
    const om = moves.filter((m) => m.productId === p.id && m.moveType === 'OPENING');
    const omVal = r2(om.reduce((s, m) => s + m.totalValue, 0));
    openingDetail.push({
      sku: p.sku,
      openingQty: p.openingQty,
      openingValue: p.openingValue,
      openMoveValue: omVal,
      openMoveCount: om.length,
      qtyOnHand: p.qtyOnHand,
      inventoryValue: p.inventoryValue,
    });
  }

  console.log('=== STOCK MOVE ROLLFORWARD ===');
  for (const [t, v] of Object.entries(byType)) {
    console.log(`  ${t}: count=${v.count} qty=${v.qty} value=${v.value}`);
  }
  console.log(`  NET moves value=${moveNetValue} qty=${moveNetQty}`);
  console.log(`  Product valuation (active)=${valuationActive}`);
  console.log(`  Product valuation (all)=${valuationAll}`);
  console.log(`  qty*avgCost (active)=${qtyTimesAvg}`);
  console.log(`  Product vs moves drift count=${productDrift.length}`);
  if (productDrift.length) console.log(JSON.stringify(productDrift.slice(0, 20), null, 2));

  console.log('\n=== INVENTORY GL 1400 ===');
  console.log(`  debit=${gl1400.debit} credit=${gl1400.credit} net=${gl1400.net}`);
  console.log(`  by source:`, JSON.stringify(invByRef, null, 2));
  console.log(`  Opening moves value=${openingMoveValue}`);
  console.log(`  Opening JE (ref/memo)=${openingJeTo1400} by label Open=${openingByLabel}`);
  console.log(`  DIFF Valuation-GL=${r2(valuationActive - gl1400.net)}`);
  console.log(`  DIFF Moves-GL=${r2(moveNetValue - gl1400.net)}`);
  console.log(`  DIFF Valuation-Moves=${r2(valuationActive - moveNetValue)}`);

  console.log('\n=== OPENING DETAIL ===');
  console.log(JSON.stringify(openingDetail, null, 2));

  console.log('\n=== COGS ===');
  console.log(`  GL 5100 net (expense)=${gl5100.net}`);
  console.log(`  Stock SALE/RETURN implied COGS=${stockCogs}`);
  console.log(`  DIFF stockCogs-GL=${r2(stockCogs - gl5100.net)}`);
  console.log(`  Revenue (all REVENUE)=${revenue}`);
  console.log(`  Inv sales with COGS=${invSalesWithCogs} missing=${invSalesMissingCogs} service-ok=${serviceSalesOk}`);
  if (missingCogsSamples.length) console.log(`  Missing samples: ${missingCogsSamples.join(', ')}`);

  console.log('\n=== AR / AP ===');
  console.log(`  Invoice statuses:`, statusCounts);
  console.log(`  Bill statuses:`, billStatus);
  console.log(`  CN statuses:`, cnStatus);
  console.log(`  AR outstanding (docs)=${arOutstanding}  GL 1300=${gl1300.net}  DIFF=${r2(arOutstanding - gl1300.net)}`);
  const apGlCredit = r2(gl2100.credit - gl2100.debit);
  console.log(`  AP outstanding (docs)=${apOutstanding}  GL 2100=${apGlCredit}  DIFF=${r2(apOutstanding - apGlCredit)}`);

  console.log('\n=== CASH/BANK ===');
  console.log(`  GL 1100 Cash=${gl1100.net}  GL 1200 Bank=${gl1200.net}  sum=${r2(gl1100.net + gl1200.net)}`);

  console.log('\n=== TB / BS ===');
  console.log(`  TB Debit=${tbDebit} Credit=${tbCredit} DIFF=${r2(tbDebit - tbCredit)}`);
  console.log(`  Assets=${assets} Liab=${liabilities} Equity=${equity} CYE=${cyEarnings} EquityTotal=${equityTotal}`);
  console.log(`  BS Assets - (L+E)=${bsDiff}`);

  console.log('\n=== TOP PRODUCTS BY VALUE ===');
  for (const p of [...activeProducts].sort((a, b) => b.inventoryValue - a.inventoryValue).slice(0, 15)) {
    console.log(
      `  ${p.sku} qty=${p.qtyOnHand} avg=${p.avgCost} val=${p.inventoryValue} openQ=${p.openingQty} openV=${p.openingValue}`,
    );
  }

  const summary = {
    valuationActive,
    valuationAll,
    gl1400: gl1400.net,
    invDiff: r2(valuationActive - gl1400.net),
    moveNetValue,
    openingMoveValue,
    openingJeTo1400,
    openingByLabel,
    cogsGl: gl5100.net,
    stockCogs,
    revenue,
    arOutstanding,
    arGl: gl1300.net,
    apOutstanding,
    apGl: apGlCredit,
    cashGl: gl1100.net,
    bankGl: gl1200.net,
    tbDebit,
    tbCredit,
    assets,
    liabilities,
    equityTotal,
    bsDiff,
    invByRef,
    byType,
    invSalesMissingCogs,
    productDriftCount: productDrift.length,
  };
  fs.writeFileSync('prisma/reconcile-summary.json', JSON.stringify(summary, null, 2));
  console.log('\nWrote prisma/reconcile-summary.json');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
