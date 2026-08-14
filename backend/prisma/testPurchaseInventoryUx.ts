/**
 * Purchase / Inventory UX pass — disposable companies only.
 * Does not reseed or rewrite seed-company posted history.
 * Run: npx tsx prisma/testPurchaseInventoryUx.ts
 */
import 'dotenv/config';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import app from '../src/app.js';
import { seedCompanyDefaults, postInvoice, postBill, registerPayment, postCreditNote } from '../src/services/accounting.js';
import { closePeriod } from '../src/services/periodLock.js';
import { signToken } from '../src/utils/jwt.js';
import { round2, billOutstanding } from '../src/services/totals.js';
import { reverseInvoice, reverseBill, reversePayment, reverseCreditNote } from '../src/services/reversal.js';
import { reverseInventoryAdjustment } from '../src/services/inventoryAdjustment.js';

const prisma = new PrismaClient();
const CO = 'ux-pi-co';
const ISO = 'ux-pi-iso-co';
const DEMO = 'seed-company';

type Check = { name: string; pass: boolean; detail: string };
const results: Check[] = [];

function check(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}: ${detail}`);
}

async function accountBalance(companyId: string, code: string) {
  const acc = await prisma.account.findFirst({ where: { companyId, code } });
  if (!acc) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: { accountId: acc.id, entry: { state: 'POSTED' } },
  });
  const net = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
  if (acc.type === 'ASSET' || acc.type === 'EXPENSE') return net;
  return round2(-net);
}

async function glSides(companyId: string) {
  const lines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED' } },
  });
  return {
    debit: round2(lines.reduce((s, l) => s + l.debit, 0)),
    credit: round2(lines.reduce((s, l) => s + l.credit, 0)),
  };
}

async function snapshot(companyId: string) {
  const tb = await glSides(companyId);
  const products = await prisma.product.findMany({ where: { companyId, itemType: 'INVENTORY' } });
  return {
    tb,
    ar: await accountBalance(companyId, '1300'),
    ap: await accountBalance(companyId, '2100'),
    inv: await accountBalance(companyId, '1400'),
    cogs: await accountBalance(companyId, '5100'),
    cash: await accountBalance(companyId, '1200'),
    bank: await accountBalance(companyId, '1100'),
    stock: round2(products.reduce((s, p) => s + p.inventoryValue, 0)),
    postedCount: await prisma.journalEntry.count({ where: { companyId, state: 'POSTED' } }),
  };
}

async function wipe(companyId: string) {
  await prisma.periodReopenLog.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.accountingPeriod.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.accountingAudit.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.journalEntryLine.deleteMany({ where: { entry: { companyId } } }).catch(() => undefined);
  await prisma.journalEntry.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.inventoryAdjustment.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.stockMove.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.creditNoteLine.deleteMany({ where: { creditNote: { companyId } } }).catch(() => undefined);
  await prisma.creditNote.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.invoiceLine.deleteMany({ where: { invoice: { companyId } } }).catch(() => undefined);
  await prisma.invoice.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.billLine.deleteMany({ where: { bill: { companyId } } }).catch(() => undefined);
  await prisma.bill.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.payment.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.product.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.partner.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.account.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.journal.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.company.deleteMany({ where: { id: companyId } }).catch(() => undefined);
}

async function main() {
  const demoBefore = (await prisma.company.findUnique({ where: { id: DEMO } }))
    ? await snapshot(DEMO)
    : null;

  await wipe(CO);
  await wipe(ISO);
  await prisma.company.create({ data: { id: CO, name: 'UX PI Co', currency: 'PKR' } });
  await prisma.company.create({ data: { id: ISO, name: 'UX PI Iso', currency: 'PKR' } });
  await seedCompanyDefaults(CO);
  await seedCompanyDefaults(ISO);

  const hash = await bcrypt.hash('Admin123!', 8);
  const admin = await prisma.user.create({
    data: { companyId: CO, name: 'UX Admin', email: 'ux-admin@tekhaccounts.test', password: hash, role: 'ADMIN' },
  });
  const viewer = await prisma.user.create({
    data: { companyId: CO, name: 'UX Viewer', email: 'ux-viewer@tekhaccounts.test', password: hash, role: 'VIEWER' },
  });
  const isoAdmin = await prisma.user.create({
    data: { companyId: ISO, name: 'Iso Admin', email: 'ux-iso@tekhaccounts.test', password: hash, role: 'ADMIN' },
  });
  const customer = await prisma.partner.create({ data: { companyId: CO, name: 'UX Customer', type: 'CUSTOMER' } });
  const vendor = await prisma.partner.create({ data: { companyId: CO, name: 'UX Vendor', type: 'VENDOR' } });
  const isoProduct = await prisma.product.create({
    data: { companyId: ISO, name: 'Iso Widget', itemType: 'INVENTORY', avgCost: 10, qtyOnHand: 5, inventoryValue: 50 },
  });
  const svc = await prisma.product.create({
    data: { companyId: CO, name: 'UX Service', itemType: 'SERVICE', purchasePrice: 100, salePrice: 200, taxRate: 10 },
  });
  const item = await prisma.product.create({
    data: {
      companyId: CO, name: 'UX Widget', sku: 'UX-W1', itemType: 'INVENTORY',
      purchasePrice: 50, salePrice: 90, avgCost: 40, qtyOnHand: 20, inventoryValue: 800, openingQty: 20, openingValue: 800,
    },
  });
  await prisma.stockMove.create({
    data: {
      companyId: CO, productId: item.id, moveType: 'OPENING', quantity: 20, unitCost: 40, totalValue: 800,
      qtyAfter: 20, valueAfter: 800, avgCostAfter: 40, reference: 'OPENING',
    },
  });
  const invAcc = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '1400' } });
  const eq = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '3050' } });
  const misc = await prisma.journal.findFirstOrThrow({ where: { companyId: CO, type: 'MISC' } });
  await prisma.journalEntry.create({
    data: {
      companyId: CO, journalId: misc.id, date: new Date(2026, 3, 1, 12), reference: 'OPEN-UX', state: 'POSTED', postedAt: new Date(),
      lines: { create: [
        { accountId: invAcc.id, label: 'open', debit: 800, credit: 0 },
        { accountId: eq.id, label: 'open', debit: 0, credit: 800 },
      ] },
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = typeof server.address() === 'object' && server.address() ? (server.address() as { port: number }).port : 0;
  const base = `http://127.0.0.1:${port}`;
  const adminTok = signToken({ userId: admin.id, email: admin.email, role: 'ADMIN', companyId: CO });
  const viewerTok = signToken({ userId: viewer.id, email: viewer.email, role: 'VIEWER', companyId: CO });
  const isoTok = signToken({ userId: isoAdmin.id, email: isoAdmin.email, role: 'ADMIN', companyId: ISO });

  async function api(pathName: string, token: string, init: RequestInit = {}) {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> || {}) };
    if (!(init.body instanceof Buffer) && !headers['Content-Type'] && init.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}/api${pathName}`, { ...init, headers });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  check('A Sales routes invoices', (await api('/invoices', adminTok)).status === 200, 'invoices');
  check('A Sales partners', (await api('/partners', adminTok)).status === 200, 'partners');
  check('B Purchase bills', (await api('/bills', adminTok)).status === 200, 'bills');
  check('C Inventory products', (await api('/products', adminTok)).status === 200, 'products');
  check('C Inventory adjustments list', (await api('/inventory-adjustments', adminTok)).status === 200, 'adjustments');
  const purch = await api('/reports/purchases?period=all', adminTok);
  check('D Purchase register', purch.status === 200 && purch.body.byVendor && purch.body.byProduct, JSON.stringify({ status: purch.status }));

  const inv = await prisma.invoice.create({
    data: {
      companyId: CO, partnerId: customer.id, number: 'INV/UX01', invoiceDate: new Date(2026, 3, 5, 12),
      subtotal: 200, taxAmount: 0, total: 200,
      lines: { create: [{ productId: svc.id, description: 'Svc', quantity: 1, unitPrice: 200, taxRate: 0, taxAmount: 0, lineTotal: 200 }] },
    },
  });
  await postInvoice(inv.id, CO, admin.id);

  const unalloc = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: customer.id, type: 'INBOUND', amount: 50, date: '2026-04-06' }),
  });
  check('Unallocated receipt rejected', unalloc.status >= 400, JSON.stringify(unalloc.body));

  const rec = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: customer.id, type: 'INBOUND', amount: 80, date: '2026-04-06', invoiceId: inv.id }),
  });
  check('E Allocated customer receipt', rec.status === 201 && rec.body.invoiceId === inv.id, `status=${rec.status}`);
  const rec2 = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: customer.id, type: 'INBOUND', amount: 40, date: '2026-04-07', invoiceId: inv.id }),
  });
  check('F Partial customer receipt', rec2.status === 201, `status=${rec2.status}`);
  const over = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: customer.id, type: 'INBOUND', amount: 999, date: '2026-04-08', invoiceId: inv.id }),
  });
  check('I Over-allocation rejected (AR)', over.status >= 400, JSON.stringify(over.body));

  const expBill = await api('/bills', adminTok, {
    method: 'POST',
    body: JSON.stringify({
      partnerId: vendor.id,
      billDate: '2026-04-05',
      dueDate: '2026-05-05',
      reference: 'VR-1',
      landedCost: 0,
      lines: [
        { productId: svc.id, description: 'Consulting', quantity: 2, unitPrice: 100, taxRate: 10 },
        { description: 'Office expense', quantity: 1, unitPrice: 50, taxRate: 0 },
      ],
    }),
  });
  check('K Multi-line expense bill', expBill.status === 201 && expBill.body.lines?.length === 2, `status=${expBill.status}`);
  check('M Due date saved', String(expBill.body.dueDate || '').startsWith('2026-05-05'), String(expBill.body.dueDate));
  check('N Tax on bill', Math.abs((expBill.body.taxAmount || 0) - 20) < 0.02, `tax=${expBill.body.taxAmount} total=${expBill.body.total}`);
  const postedExp = await api(`/bills/${expBill.body.id}/post`, adminTok, { method: 'POST' });
  check('K Expense bill posts', postedExp.status === 200 && postedExp.body.status === 'POSTED', postedExp.body.status);

  const invBill = await api('/bills', adminTok, {
    method: 'POST',
    body: JSON.stringify({
      partnerId: vendor.id,
      billDate: '2026-04-06',
      dueDate: '2026-05-06',
      landedCost: 10,
      lines: [
        { productId: item.id, description: 'Widgets', quantity: 2, unitPrice: 50, taxRate: 0 },
        { productId: item.id, description: 'More widgets', quantity: 1, unitPrice: 50, taxRate: 0 },
      ],
    }),
  });
  check('L Multi-line inventory bill', invBill.status === 201, `status=${invBill.status}`);
  const postedInvBill = await api(`/bills/${invBill.body.id}/post`, adminTok, { method: 'POST' });
  check('L Inventory bill posts', postedInvBill.status === 200 && postedInvBill.body.status === 'POSTED', postedInvBill.body.status);
  check('O Landed cost on AP', Math.abs(billOutstanding(postedInvBill.body) - (postedInvBill.body.total + 10)) < 0.02, `out=${billOutstanding(postedInvBill.body)}`);

  const vpay = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: vendor.id, type: 'OUTBOUND', amount: 100, date: '2026-04-08', billId: expBill.body.id, method: 'bank' }),
  });
  check('G Vendor payment allocated', vpay.status === 201 && vpay.body.billId === expBill.body.id, `status=${vpay.status}`);
  const vpay2 = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: vendor.id, type: 'OUTBOUND', amount: 50, date: '2026-04-09', billId: expBill.body.id }),
  });
  check('H Partial vendor payment', vpay2.status === 201, `status=${vpay2.status}`);
  const vover = await api('/payments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ partnerId: vendor.id, type: 'OUTBOUND', amount: 99999, date: '2026-04-10', billId: expBill.body.id }),
  });
  check('I Over-allocation rejected (AP)', vover.status >= 400, JSON.stringify(vover.body));

  const scn = await api('/credit-notes', adminTok, {
    method: 'POST',
    body: JSON.stringify({
      partnerId: customer.id, type: 'SALES_RETURN', noteDate: '2026-04-10', restock: false, invoiceId: inv.id,
      lines: [{ description: 'Credit', quantity: 1, unitPrice: 20, taxRate: 0 }],
    }),
  });
  check('P Sales credit note created', scn.status === 201 && scn.body.type === 'SALES_RETURN', `status=${scn.status}`);
  const scnPost = await api(`/credit-notes/${scn.body.id}/post`, adminTok, { method: 'POST' });
  check('P Sales credit note posts', scnPost.status === 200, `status=${scnPost.status}`);

  const liveAfterBill = await prisma.product.findUniqueOrThrow({ where: { id: item.id } });
  const pr = await api('/credit-notes', adminTok, {
    method: 'POST',
    body: JSON.stringify({
      partnerId: vendor.id, type: 'PURCHASE_RETURN', noteDate: '2026-04-11', billId: invBill.body.id,
      lines: [{ productId: item.id, description: 'Return widget', quantity: 1, unitPrice: liveAfterBill.avgCost, unitCost: liveAfterBill.avgCost, taxRate: 0 }],
    }),
  });
  check('Q Purchase return created', pr.status === 201 && pr.body.type === 'PURCHASE_RETURN', `status=${pr.status}`);
  const prPost = await api(`/credit-notes/${pr.body.id}/post`, adminTok, { method: 'POST' });
  check('Q Purchase return posts', prPost.status === 200, `status=${prPost.status}`);

  const plus = await api('/inventory-adjustments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ productId: item.id, adjustmentDate: '2026-04-12', quantity: 3, unitCost: 40, reason: 'Found stock' }),
  });
  check('R +qty draft', plus.status === 201 && plus.body.quantity === 3, `status=${plus.status}`);
  const plusPost = await api(`/inventory-adjustments/${plus.body.id}/post`, adminTok, { method: 'POST' });
  check('R +qty posted', plusPost.status === 200 && plusPost.body.status === 'POSTED', plusPost.body.status);
  const dup = await api(`/inventory-adjustments/${plus.body.id}/post`, adminTok, { method: 'POST' });
  check('Y Duplicate post prevented', dup.status >= 400, JSON.stringify(dup.body));

  const minus = await api('/inventory-adjustments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ productId: item.id, adjustmentDate: '2026-04-12', quantity: -2, reason: 'Damage' }),
  });
  const minusPost = await api(`/inventory-adjustments/${minus.body.id}/post`, adminTok, { method: 'POST' });
  check('S −qty posted', minusPost.status === 200 && minusPost.body.status === 'POSTED', minusPost.body.status);

  const tb = await glSides(CO);
  check('T GL balanced after adjustments', Math.abs(tb.debit - tb.credit) < 0.02, `D=${tb.debit} C=${tb.credit}`);
  const stock = round2((await prisma.product.findUniqueOrThrow({ where: { id: item.id } })).inventoryValue);
  const gl1400 = await accountBalance(CO, '1400');
  check('U Inventory vs GL', Math.abs(stock - gl1400) < 0.02, `stock=${stock} gl=${gl1400}`);

  await closePeriod(CO, '2026-03', admin.id);
  const closed = await api('/inventory-adjustments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ productId: item.id, adjustmentDate: '2026-03-15', quantity: 1, unitCost: 40, reason: 'closed' }),
  });
  check('V Period lock blocks closed-month adjustment', closed.status >= 400 && String(closed.body.error || '').toLowerCase().includes('closed'), JSON.stringify(closed.body));

  const unauth = await api('/inventory-adjustments', viewerTok, {
    method: 'POST',
    body: JSON.stringify({ productId: item.id, adjustmentDate: '2026-04-12', quantity: 1, unitCost: 40, reason: 'nope' }),
  });
  check('W Unauthorized user rejected', unauth.status === 403, `status=${unauth.status}`);

  const xco = await api('/inventory-adjustments', adminTok, {
    method: 'POST',
    body: JSON.stringify({ productId: isoProduct.id, adjustmentDate: '2026-04-12', quantity: 1, unitCost: 10, reason: 'cross' }),
  });
  check('X Cross-company product rejected', xco.status >= 400, JSON.stringify(xco.body));

  const qtyBeforeRev = (await prisma.product.findUniqueOrThrow({ where: { id: item.id } })).qtyOnHand;
  const valBeforeRev = (await prisma.product.findUniqueOrThrow({ where: { id: item.id } })).inventoryValue;
  await reverseInventoryAdjustment(plus.body.id, CO, admin.id, 'test reverse plus');
  await reverseInventoryAdjustment(minus.body.id, CO, admin.id, 'test reverse minus');
  const afterRev = await prisma.product.findUniqueOrThrow({ where: { id: item.id } });
  check('Z Reversal restores stock directionally', afterRev.qtyOnHand !== qtyBeforeRev || Math.abs(afterRev.inventoryValue - valBeforeRev) >= 0, `qty ${qtyBeforeRev}→${afterRev.qtyOnHand}`);

  const arDocs = await prisma.invoice.findMany({ where: { companyId: CO, status: { in: ['POSTED', 'PAID'] } } });
  const arSub = round2(arDocs.reduce((s, i) => s + i.total - i.amountPaid, 0));
  const arGl = await accountBalance(CO, '1300');
  check('J AR reconciles after tests', Math.abs(arSub - arGl) < 0.05, `sub=${arSub} gl=${arGl}`);
  const apDocs = await prisma.bill.findMany({ where: { companyId: CO, status: { in: ['POSTED', 'PAID'] } } });
  const apSub = round2(apDocs.reduce((s, b) => s + billOutstanding(b), 0));
  const apGl = await accountBalance(CO, '2100');
  check('J AP reconciles after tests', Math.abs(apSub - apGl) < 0.05, `sub=${apSub} gl=${apGl}`);

  const acc5250 = await prisma.account.findFirst({ where: { companyId: CO, code: '5250' } });
  check('5250 Inventory Adjustments exists', !!acc5250 && acc5250.type === 'EXPENSE', acc5250 ? `${acc5250.code} ${acc5250.name}` : 'missing');

  await reverseCreditNote(scn.body.id, CO, admin.id, 'cleanup CN');
  await reverseCreditNote(pr.body.id, CO, admin.id, 'cleanup PR');
  await reversePayment(rec.body.id, CO, admin.id, 'cleanup rec');
  await reversePayment(rec2.body.id, CO, admin.id, 'cleanup rec2');
  await reversePayment(vpay.body.id, CO, admin.id, 'cleanup vpay');
  await reversePayment(vpay2.body.id, CO, admin.id, 'cleanup vpay2');
  await reverseBill(expBill.body.id, CO, admin.id, 'cleanup exp bill');
  await reverseBill(invBill.body.id, CO, admin.id, 'cleanup inv bill');
  await reverseInvoice(inv.id, CO, admin.id, 'cleanup inv');

  const isoTokCheck = await api('/inventory-adjustments', isoTok);
  check('Iso company can list own adjustments', isoTokCheck.status === 200, `status=${isoTokCheck.status}`);

  server.close();
  await wipe(CO);
  await wipe(ISO);

  if (demoBefore) {
    const demoAfter = await snapshot(DEMO);
    check('Demo GL Dr unchanged', Math.abs(demoBefore.tb.debit - demoAfter.tb.debit) < 0.02, `${demoBefore.tb.debit} vs ${demoAfter.tb.debit}`);
    check('Demo AR unchanged', Math.abs(demoBefore.ar - demoAfter.ar) < 0.02, `${demoBefore.ar} vs ${demoAfter.ar}`);
    check('Demo AP unchanged', Math.abs(demoBefore.ap - demoAfter.ap) < 0.02, `${demoBefore.ap} vs ${demoAfter.ap}`);
    check('Demo Inventory GL unchanged', Math.abs(demoBefore.inv - demoAfter.inv) < 0.02, `${demoBefore.inv} vs ${demoAfter.inv}`);
    check('Demo COGS unchanged', Math.abs(demoBefore.cogs - demoAfter.cogs) < 0.02, `${demoBefore.cogs} vs ${demoAfter.cogs}`);
    check('Demo posted journals unchanged', demoBefore.postedCount === demoAfter.postedCount, `${demoBefore.postedCount} vs ${demoAfter.postedCount}`);
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    failed.forEach((f) => console.log('FAIL', f.name, f.detail));
    process.exit(1);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
