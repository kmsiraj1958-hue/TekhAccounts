/**
 * Commercial readiness regression: WAC, COGS, partial payments, returns, TB/BS/P&L.
 * Run: npx tsx prisma/testCommercialReadiness.ts
 */
import { PrismaClient } from '@prisma/client';
import {
  seedCompanyDefaults,
  postBill,
  postInvoice,
  registerPayment,
  postCreditNote,
  ensureExtendedAccounts,
} from '../src/services/accounting.js';
import { computeWeightedAverage } from '../src/services/inventory.js';
import { round2 } from '../src/services/totals.js';

const prisma = new PrismaClient();
const COMPANY_ID = 'test-commercial-co';

type Check = { name: string; pass: boolean; detail: string };
const results: Check[] = [];

function check(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}: ${detail}`);
}

function expectEq(name: string, actual: number, expected: number, tol = 0.02) {
  check(name, Math.abs(actual - expected) <= tol, `expected ${expected}, got ${actual}`);
}

async function wipeCompany() {
  await prisma.stockMove.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.journalEntryLine.deleteMany({
    where: { entry: { companyId: COMPANY_ID } },
  });
  await prisma.journalEntry.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.creditNoteLine.deleteMany({
    where: { creditNote: { companyId: COMPANY_ID } },
  });
  await prisma.creditNote.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.invoiceLine.deleteMany({ where: { invoice: { companyId: COMPANY_ID } } });
  await prisma.invoice.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.billLine.deleteMany({ where: { bill: { companyId: COMPANY_ID } } });
  await prisma.bill.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.payment.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.product.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.partner.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.account.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.journal.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.company.deleteMany({ where: { id: COMPANY_ID } });
}

async function accountBalance(code: string) {
  const acc = await prisma.account.findFirst({ where: { companyId: COMPANY_ID, code } });
  if (!acc) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: { accountId: acc.id, entry: { state: 'POSTED' } },
  });
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (acc.type === 'ASSET' || acc.type === 'EXPENSE') return round2(debit - credit);
  return round2(credit - debit);
}

async function trialBalance() {
  const lines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId: COMPANY_ID, state: 'POSTED' } },
  });
  return {
    debit: round2(lines.reduce((s, l) => s + l.debit, 0)),
    credit: round2(lines.reduce((s, l) => s + l.credit, 0)),
  };
}

async function main() {
  const wac = computeWeightedAverage(100, 10000, 100, 14000);
  expectEq('WAC formula qty', wac.qty, 200);
  expectEq('WAC formula value', wac.value, 24000);
  expectEq('WAC formula avg', wac.avgCost, 120);

  await wipeCompany();

  await prisma.company.create({
    data: {
      id: COMPANY_ID,
      name: 'Commercial Test Co',
      currency: 'PKR',
    },
  });
  await seedCompanyDefaults(COMPANY_ID);
  await ensureExtendedAccounts(COMPANY_ID);

  const vendor = await prisma.partner.create({
    data: { companyId: COMPANY_ID, name: 'Vendor A', type: 'VENDOR' },
  });
  const customer = await prisma.partner.create({
    data: { companyId: COMPANY_ID, name: 'Customer A', type: 'CUSTOMER' },
  });
  const product = await prisma.product.create({
    data: {
      companyId: COMPANY_ID,
      name: 'ITEM-A',
      sku: 'ITEM-A',
      itemType: 'INVENTORY',
      uom: 'Unit',
      salePrice: 200,
      purchasePrice: 100,
      qtyOnHand: 0,
      inventoryValue: 0,
      avgCost: 0,
    },
  });

  const bank = await prisma.account.findFirstOrThrow({ where: { companyId: COMPANY_ID, code: '1100' } });
  const equity = await prisma.account.findFirstOrThrow({ where: { companyId: COMPANY_ID, code: '3100' } });
  const misc = await prisma.journal.findFirstOrThrow({ where: { companyId: COMPANY_ID, code: 'MISC' } });
  await prisma.journalEntry.create({
    data: {
      companyId: COMPANY_ID,
      journalId: misc.id,
      date: new Date('2026-01-01'),
      reference: 'OPEN-BANK',
      state: 'POSTED',
      postedAt: new Date(),
      lines: {
        create: [
          { accountId: bank.id, label: 'Open bank', debit: 100000, credit: 0 },
          { accountId: equity.id, label: 'Open equity', debit: 0, credit: 100000 },
        ],
      },
    },
  });

  const bill1 = await prisma.bill.create({
    data: {
      companyId: COMPANY_ID,
      partnerId: vendor.id,
      number: 'BILL/T0001',
      billDate: new Date('2026-02-01'),
      subtotal: 10000,
      taxAmount: 0,
      total: 10000,
      lines: {
        create: [
          {
            productId: product.id,
            description: 'ITEM-A',
            quantity: 100,
            unitPrice: 100,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 10000,
          },
        ],
      },
    },
  });
  await postBill(bill1.id, COMPANY_ID);

  let p = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  expectEq('After purchase1 qty', p.qtyOnHand, 100);
  expectEq('After purchase1 value', p.inventoryValue, 10000);
  expectEq('After purchase1 avg', p.avgCost, 100);
  expectEq('Sale price unchanged after purchase1', p.salePrice, 200);

  const bill2 = await prisma.bill.create({
    data: {
      companyId: COMPANY_ID,
      partnerId: vendor.id,
      number: 'BILL/T0002',
      billDate: new Date('2026-02-05'),
      subtotal: 14000,
      taxAmount: 0,
      total: 14000,
      lines: {
        create: [
          {
            productId: product.id,
            description: 'ITEM-A',
            quantity: 100,
            unitPrice: 140,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 14000,
          },
        ],
      },
    },
  });
  await postBill(bill2.id, COMPANY_ID);

  p = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  expectEq('TEST A qty', p.qtyOnHand, 200);
  expectEq('TEST A inventory value', p.inventoryValue, 24000);
  expectEq('TEST A weighted avg', p.avgCost, 120);
  expectEq('Last purchase price', p.purchasePrice, 140);
  expectEq('Sale price independent', p.salePrice, 200);
  expectEq('Inventory GL 1400', await accountBalance('1400'), 24000);
  expectEq('AP after purchases', await accountBalance('2100'), 24000);

  const hist = await prisma.billLine.findMany({
    where: { bill: { companyId: COMPANY_ID, number: { in: ['BILL/T0001', 'BILL/T0002'] } } },
  });
  check(
    'Historical purchase prices retained',
    hist.some((l) => l.unitPrice === 100) && hist.some((l) => l.unitPrice === 140),
    `lines=${hist.map((l) => l.unitPrice).join(',')}`,
  );

  const inv = await prisma.invoice.create({
    data: {
      companyId: COMPANY_ID,
      partnerId: customer.id,
      number: 'INV/T0001',
      invoiceDate: new Date('2026-02-10'),
      dueDate: new Date('2026-03-12'),
      subtotal: 10000,
      taxAmount: 0,
      total: 10000,
      lines: {
        create: [
          {
            productId: product.id,
            description: 'ITEM-A',
            quantity: 50,
            unitPrice: 200,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 10000,
          },
        ],
      },
    },
  });
  await postInvoice(inv.id, COMPANY_ID);

  p = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  expectEq('After sale qty', p.qtyOnHand, 150);
  expectEq('After sale value', p.inventoryValue, 18000);
  expectEq('After sale avg', p.avgCost, 120);
  expectEq('Sales revenue 4100', await accountBalance('4100'), 10000);
  expectEq('COGS 5100', await accountBalance('5100'), 6000);
  expectEq('Inventory GL after sale', await accountBalance('1400'), 18000);
  expectEq('AR after invoice', await accountBalance('1300'), 10000);

  // Cross-report COGS must match GL (same period) — no hard-coded report math
  const { profitLossFromGl } = await import('../src/services/profitLoss.js');
  const { buildDashboardPayload } = await import('../src/services/dashboardMetrics.js');
  const yearFrom = new Date(2026, 0, 1);
  const yearTo = new Date(2026, 11, 31, 23, 59, 59, 999);
  const plYear = await profitLossFromGl(COMPANY_ID, yearFrom, yearTo);
  expectEq('P&L helper COGS = GL', plYear.cogs, 6000);
  expectEq('P&L helper Revenue', plYear.revenue, 10000);
  expectEq('P&L helper Gross Profit', plYear.grossProfit, 4000);
  expectEq('P&L helper remaining inv not in PL', await accountBalance('1400'), 18000);

  const dash = await buildDashboardPayload(COMPANY_ID, 'year');
  expectEq('Dashboard COGS = GL', dash.profitability.cogs, 6000);
  expectEq('Dashboard Revenue = GL', dash.profitability.revenue, 10000);
  expectEq('Dashboard Gross Profit', dash.profitability.grossProfit, 4000);

  const tbLines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId: COMPANY_ID, state: 'POSTED' }, account: { code: '5100' } },
  });
  const tbCogs = round2(tbLines.reduce((s, l) => s + l.debit - l.credit, 0));
  expectEq('Trial Balance COGS activity = GL', tbCogs, 6000);

  await registerPayment(COMPANY_ID, {
    partnerId: customer.id,
    type: 'INBOUND',
    amount: 6000,
    date: new Date('2026-02-15'),
    method: 'bank',
    invoiceId: inv.id,
  });

  const invAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
  expectEq('Invoice amountPaid', invAfter.amountPaid, 6000);
  check('Invoice partially paid status', invAfter.status === 'POSTED', `status=${invAfter.status}`);
  expectEq('Customer outstanding', round2(invAfter.total - invAfter.amountPaid), 4000);
  expectEq('AR after partial payment', await accountBalance('1300'), 4000);
  expectEq('Bank after receipt', await accountBalance('1100'), 106000);

  await registerPayment(COMPANY_ID, {
    partnerId: vendor.id,
    type: 'OUTBOUND',
    amount: 10000,
    date: new Date('2026-02-16'),
    method: 'bank',
    billId: bill1.id,
  });
  const bill1After = await prisma.bill.findUniqueOrThrow({ where: { id: bill1.id } });
  expectEq('Bill1 amountPaid', bill1After.amountPaid, 10000);
  check('Bill1 paid', bill1After.status === 'PAID', `status=${bill1After.status}`);
  expectEq('AP after vendor payment', await accountBalance('2100'), 14000);
  expectEq('Bank after vendor pay', await accountBalance('1100'), 96000);

  const cn = await prisma.creditNote.create({
    data: {
      companyId: COMPANY_ID,
      partnerId: vendor.id,
      type: 'PURCHASE_RETURN',
      number: 'CN/T0001',
      noteDate: new Date('2026-02-20'),
      restock: false,
      billId: bill2.id,
      subtotal: 1200,
      taxAmount: 0,
      total: 1200,
      lines: {
        create: [
          {
            productId: product.id,
            description: 'Return ITEM-A',
            quantity: 10,
            unitPrice: 120,
            unitCost: 120,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 1200,
          },
        ],
      },
    },
  });
  await postCreditNote(cn.id, COMPANY_ID);

  p = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  expectEq('After purchase return qty', p.qtyOnHand, 140);
  expectEq('After purchase return value', p.inventoryValue, 16800);
  expectEq('AP after purchase return', await accountBalance('2100'), 12800);
  expectEq('Inventory GL after return', await accountBalance('1400'), 16800);

  const saleCn = await prisma.creditNote.create({
    data: {
      companyId: COMPANY_ID,
      partnerId: customer.id,
      type: 'SALES_RETURN',
      number: 'CN/T0002',
      noteDate: new Date('2026-02-22'),
      restock: true,
      invoiceId: inv.id,
      subtotal: 1000,
      taxAmount: 0,
      total: 1000,
      lines: {
        create: [
          {
            productId: product.id,
            description: 'Return sale ITEM-A',
            quantity: 5,
            unitPrice: 200,
            unitCost: 120,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 1000,
          },
        ],
      },
    },
  });
  await postCreditNote(saleCn.id, COMPANY_ID);
  p = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  expectEq('After sales return qty', p.qtyOnHand, 145);
  expectEq('COGS after sales return', await accountBalance('5100'), 5400);
  expectEq('Revenue after sales return', await accountBalance('4100'), 9000);

  const tb = await trialBalance();
  expectEq('Trial Balance sides equal', tb.debit, tb.credit);
  check('Trial Balance balanced', Math.abs(tb.debit - tb.credit) < 0.02, `D=${tb.debit} C=${tb.credit}`);

  const income = await accountBalance('4100');
  const cogsBal = await accountBalance('5100');
  const gross = round2(income - cogsBal);
  expectEq('Gross profit', gross, 3600);

  const assets = round2(
    (await accountBalance('1100')) +
      (await accountBalance('1200')) +
      (await accountBalance('1300')) +
      (await accountBalance('1400')),
  );
  const liabilities = await accountBalance('2100');
  const equityBal = await accountBalance('3100');
  const ownerEq = await accountBalance('3050');
  const netPl = round2(income - cogsBal);
  const equityTotal = round2(equityBal + ownerEq + netPl);
  check(
    'Balance Sheet equation',
    Math.abs(assets - (liabilities + equityTotal)) < 0.05,
    `A=${assets} L=${liabilities} E=${equityTotal}`,
  );

  // Aging outstanding only
  const invFinal = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
  const outstanding = round2(invFinal.total - invFinal.amountPaid);
  // After sales return applied to amountPaid (+1000), outstanding = 10000-6000-1000 = 3000
  expectEq('Aging outstanding after CN', outstanding, 3000);

  console.log('\n=== SUMMARY ===');
  console.log(`TB Debit: ${tb.debit}  TB Credit: ${tb.credit}`);
  console.log(`Assets: ${assets}  Liabilities: ${liabilities}  Equity(+PL): ${equityTotal}`);
  console.log(`Revenue: ${income}  COGS: ${cogsBal}  Gross: ${gross}`);
  const failed = results.filter((r) => !r.pass);
  console.log(`Passed: ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    console.error('Failures:', failed);
    process.exit(1);
  }
  console.log('ALL COMMERCIAL READINESS CHECKS PASSED');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
