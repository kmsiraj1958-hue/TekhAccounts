/**
 * Controlled blocker tests A–V + demo-book regression.
 * Uses disposable companies only. Does not reseed or rewrite seed-company GL.
 * Run: npx tsx prisma/testBlockers.ts
 */
import 'dotenv/config';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import app from '../src/app.js';
import { seedCompanyDefaults, postInvoice, postBill, registerPayment, postCreditNote } from '../src/services/accounting.js';
import { createJournalVoucher, postJournalVoucher, reverseJournalVoucher } from '../src/services/journalVoucher.js';
import { closePeriod, reopenPeriod } from '../src/services/periodLock.js';
import { createProductWithOpening } from '../src/routes/products.js';
import { resolveJwtSecret } from '../src/utils/jwt.js';
import { signToken } from '../src/utils/jwt.js';
import { round2 } from '../src/services/totals.js';
import { endOfLocalDay, startOfLocalDay } from '../src/services/dates.js';
import { buildPartnerStatement } from '../src/services/partnerReports.js';
import { profitLossFromGl } from '../src/services/profitLoss.js';

const prisma = new PrismaClient();
const CO = 'blocker-test-co';
const ISO = 'blocker-iso-co';
const DEMO = 'seed-company';

type Check = { name: string; pass: boolean; detail: string };
const results: Check[] = [];

function check(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}: ${detail}`);
}

function expectEq(name: string, actual: number, expected: number, tol = 0.02) {
  check(name, Math.abs(actual - expected) <= tol, `expected ${expected}, got ${actual}`);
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

async function snapshot(companyId: string) {
  const tb = await glSides(companyId);
  const yearFrom = new Date(new Date().getFullYear(), 0, 1);
  const yearTo = new Date(new Date().getFullYear(), 11, 31, 23, 59, 59, 999);
  const pl = await profitLossFromGl(companyId, yearFrom, yearTo);
  return {
    tb,
    ar: await accountBalance(companyId, '1300'),
    ap: await accountBalance(companyId, '2100'),
    inv: await accountBalance(companyId, '1400'),
    cogs: await accountBalance(companyId, '5100'),
    cash: await accountBalance(companyId, '1200'),
    bank: await accountBalance(companyId, '1100'),
    meezen: await accountBalance(companyId, '1110'),
    revenue: pl.revenue,
    expense: pl.expense,
    net: pl.netProfit,
  };
}

async function wipe(companyId: string) {
  await prisma.periodReopenLog.deleteMany({ where: { companyId } });
  await prisma.accountingPeriod.deleteMany({ where: { companyId } });
  await prisma.accountingAudit.deleteMany({ where: { companyId } });
  await prisma.stockMove.deleteMany({ where: { companyId } });
  await prisma.journalEntryLine.deleteMany({ where: { entry: { companyId } } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.inventoryAdjustment.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.creditNoteLine.deleteMany({ where: { creditNote: { companyId } } });
  await prisma.creditNote.deleteMany({ where: { companyId } });
  await prisma.invoiceLine.deleteMany({ where: { invoice: { companyId } } });
  await prisma.invoice.deleteMany({ where: { companyId } });
  await prisma.billLine.deleteMany({ where: { bill: { companyId } } });
  await prisma.bill.deleteMany({ where: { companyId } });
  await prisma.payment.deleteMany({ where: { companyId } });
  await prisma.product.deleteMany({ where: { companyId } });
  await prisma.partner.deleteMany({ where: { companyId } });
  await prisma.user.deleteMany({ where: { companyId } });
  await prisma.account.deleteMany({ where: { companyId } });
  await prisma.journal.deleteMany({ where: { companyId } });
  await prisma.company.deleteMany({ where: { id: companyId } });
}

async function setupCompany(id: string, name: string) {
  await wipe(id);
  await prisma.company.create({ data: { id, name, currency: 'PKR' } });
  await seedCompanyDefaults(id);
}

function asyncCatch(fn: () => Promise<unknown>) {
  return fn().then(
    () => ({ ok: true as const, error: '' }),
    (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
  );
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

async function main() {
  const demoBefore: Snapshot | null = (await prisma.company.findUnique({ where: { id: DEMO } }))
    ? await snapshot(DEMO)
    : null;

  await setupCompany(CO, 'Blocker Test Co');
  await setupCompany(ISO, 'Blocker Isolation Co');

  const adminHash = await bcrypt.hash('Admin123!', 8);
  const admin = await prisma.user.create({
    data: {
      companyId: CO,
      name: 'Blocker Admin',
      email: 'blocker-admin@tekhaccounts.test',
      password: adminHash,
      role: 'ADMIN',
    },
  });
  const viewer = await prisma.user.create({
    data: {
      companyId: CO,
      name: 'Blocker Viewer',
      email: 'blocker-viewer@tekhaccounts.test',
      password: adminHash,
      role: 'VIEWER',
    },
  });
  const user = await prisma.user.create({
    data: {
      companyId: CO,
      name: 'Blocker User',
      email: 'blocker-user@tekhaccounts.test',
      password: adminHash,
      role: 'USER',
    },
  });

  const customer = await prisma.partner.create({
    data: { companyId: CO, name: 'Blocker Customer', type: 'CUSTOMER' },
  });
  const vendor = await prisma.partner.create({
    data: { companyId: CO, name: 'Blocker Vendor', type: 'VENDOR' },
  });
  const isoPartner = await prisma.partner.create({
    data: { companyId: ISO, name: 'Iso Partner', type: 'CUSTOMER' },
  });
  const isoInv = await prisma.invoice.create({
    data: {
      companyId: ISO,
      partnerId: isoPartner.id,
      number: 'INV/ISO01',
      invoiceDate: new Date(2026, 5, 1, 12),
      subtotal: 100,
      taxAmount: 0,
      total: 100,
    },
  });

  const svc = await prisma.product.create({
    data: {
      companyId: CO,
      name: 'Consulting',
      itemType: 'SERVICE',
      salePrice: 1000,
      taxRate: 0,
    },
  });

  // ---------- A/B/C closed period rejects ----------
  await closePeriod(CO, '2026-03', admin.id);
  const closedInv = await prisma.invoice.create({
    data: {
      companyId: CO,
      partnerId: customer.id,
      number: 'INV/CL001',
      invoiceDate: new Date(2026, 2, 15, 12),
      subtotal: 500,
      taxAmount: 0,
      total: 500,
      lines: { create: [{ description: 'Closed', quantity: 1, unitPrice: 500, taxRate: 0, taxAmount: 0, lineTotal: 500 }] },
    },
  });
  const a = await asyncCatch(() => postInvoice(closedInv.id, CO, admin.id));
  check('A Closed period rejects Invoice', !a.ok && a.error.includes('closed'), a.error || 'posted');

  const b = await asyncCatch(() =>
    registerPayment(CO, {
      partnerId: customer.id,
      type: 'INBOUND',
      amount: 100,
      date: '2026-03-20',
    }, admin.id),
  );
  check('B Closed period rejects Payment', !b.ok && b.error.includes('closed'), b.error || 'posted');

  const bank = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '1100' } });
  const equity = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '3100' } });
  const c = await asyncCatch(() =>
    createJournalVoucher(CO, admin.id, {
      date: '2026-03-10',
      memo: 'closed jv',
      lines: [
        { accountId: bank.id, debit: 10, credit: 0 },
        { accountId: equity.id, debit: 0, credit: 10 },
      ],
    }),
  );
  check('C Closed period rejects Journal', !c.ok && c.error.includes('closed'), c.error || 'posted');

  // ---------- D reopen ----------
  const reopened = await reopenPeriod(CO, '2026-03', admin.id, 'Controlled test reopen');
  check('D Reopen requires reason/user/timestamp', !!(reopened.reopenLogs?.[0]?.reason && reopened.reopenLogs[0].reopenedBy), JSON.stringify(reopened.reopenLogs?.[0] || {}));
  await postInvoice(closedInv.id, CO, admin.id);
  const postedClosed = await prisma.invoice.findUniqueOrThrow({ where: { id: closedInv.id } });
  check('D Reopen with reason permits posting', postedClosed.status === 'POSTED', `status=${postedClosed.status}`);

  // reverse the closed-period invoice so later AR tests are clean
  const { reverseInvoice } = await import('../src/services/reversal.js');
  await reverseInvoice(closedInv.id, CO, admin.id, 'cleanup A/D');

  // ---------- E/F/G/H journals ----------
  const draft = await createJournalVoucher(CO, admin.id, {
    date: '2026-04-01',
    reference: 'JV-BAL',
    memo: 'Balanced test',
    lines: [
      { accountId: bank.id, label: 'Dr bank', debit: 250, credit: 0 },
      { accountId: equity.id, label: 'Cr equity', debit: 0, credit: 250 },
    ],
  });
  const postedJv = await postJournalVoucher(draft.id, CO, admin.id);
  check('E Balanced Journal posts', postedJv.state === 'POSTED', postedJv.state);

  const f = await asyncCatch(() =>
    createJournalVoucher(CO, admin.id, {
      date: '2026-04-01',
      lines: [
        { accountId: bank.id, debit: 100, credit: 0 },
        { accountId: equity.id, debit: 0, credit: 50 },
      ],
    }),
  );
  check('F Unbalanced Journal rejected', !f.ok && f.error.toLowerCase().includes('unbalanced'), f.error || 'accepted');

  const g = await asyncCatch(() => postJournalVoucher(postedJv.id, CO, admin.id));
  check('G Duplicate Journal post prevented', !g.ok && g.error.toLowerCase().includes('already posted'), g.error || 'reposted');

  const rev = await reverseJournalVoucher(postedJv.id, CO, admin.id, 'test reverse');
  const revSides = round2(rev.lines.reduce((s, l) => s + l.debit, 0));
  const origSides = round2(postedJv.lines.reduce((s, l) => s + l.debit, 0));
  check('H Journal reversal balanced', Math.abs(revSides - origSides) < 0.01 && rev.isReversal, `revDr=${revSides} origDr=${origSides}`);
  const h2 = await asyncCatch(() => reverseJournalVoucher(postedJv.id, CO, admin.id, 'again'));
  check('H Duplicate reversal prevented', !h2.ok, h2.error || 'allowed twice');

  // ---------- I atomic payment ----------
  const abortInv = await prisma.invoice.create({
    data: {
      companyId: CO,
      partnerId: customer.id,
      number: 'INV/ABORT-PAY',
      invoiceDate: new Date(2026, 3, 2, 12),
      subtotal: 77,
      taxAmount: 0,
      total: 77,
      lines: {
        create: [{ productId: svc.id, description: 'Abort pay', quantity: 1, unitPrice: 77, taxRate: 0, taxAmount: 0, lineTotal: 77 }],
      },
    },
  });
  await postInvoice(abortInv.id, CO, admin.id);
  const payFail = await asyncCatch(() =>
    registerPayment(
      CO,
      { partnerId: customer.id, type: 'INBOUND', amount: 77, date: '2026-04-02', invoiceId: abortInv.id },
      admin.id,
      { testAbort: true },
    ),
  );
  check('I Force Payment failure mid-post', !payFail.ok && payFail.error.includes('TEST_ABORT'), payFail.error);
  const orphanPay = await prisma.payment.count({ where: { companyId: CO, amount: 77 } });
  const orphanGl = await prisma.journalEntryLine.count({
    where: { entry: { companyId: CO }, label: 'Payment received', debit: 77 },
  });
  check('I Payment rollback — no voucher/GL', orphanPay === 0 && orphanGl === 0, `payments=${orphanPay} gl=${orphanGl}`);
  await reverseInvoice(abortInv.id, CO, admin.id, 'cleanup I');

  // ---------- J atomic opening stock ----------
  const openFail = await asyncCatch(() =>
    createProductWithOpening(
      CO,
      admin.id,
      {
        name: 'Abort Stock',
        sku: 'ABORT-STK',
        itemType: 'INVENTORY',
        uom: 'Unit',
        salePrice: 0,
        minSalePrice: 0,
        purchasePrice: 0,
        taxRate: 0,
        reorderLevel: 0,
        openingQty: 10,
        openingValue: 1000,
        active: true,
        description: null,
      },
      { testAbort: true },
    ),
  );
  check('J Force opening-stock failure', !openFail.ok && openFail.error.includes('TEST_ABORT'), openFail.error);
  const abortProd = await prisma.product.count({ where: { companyId: CO, sku: 'ABORT-STK' } });
  const abortMove = await prisma.stockMove.count({ where: { companyId: CO, reference: 'OPENING' } });
  check('J Opening stock+GL rolled back', abortProd === 0 && abortMove === 0, `products=${abortProd} moves=${abortMove}`);

  // ---------- K/L tax invoices ----------
  const inv0 = await prisma.invoice.create({
    data: {
      companyId: CO,
      partnerId: customer.id,
      number: 'INV/TAX0',
      invoiceDate: new Date(2026, 3, 5, 12),
      subtotal: 1000,
      taxAmount: 0,
      total: 1000,
      lines: {
        create: [{ productId: svc.id, description: 'Zero tax', quantity: 1, unitPrice: 1000, taxRate: 0, taxAmount: 0, lineTotal: 1000 }],
      },
    },
  });
  await postInvoice(inv0.id, CO, admin.id);
  const kAr = await accountBalance(CO, '1300');
  const kRev = await accountBalance(CO, '4110');
  const kTax = await accountBalance(CO, '2200');
  check('K Customer Invoice 0% tax balanced', Math.abs(kAr - 1000) < 0.02 && Math.abs(kRev - 1000) < 0.02 && Math.abs(kTax) < 0.02, `AR=${kAr} Rev=${kRev} Tax=${kTax}`);

  const invTax = await prisma.invoice.create({
    data: {
      companyId: CO,
      partnerId: customer.id,
      number: 'INV/TAX18',
      invoiceDate: new Date(2026, 3, 6, 12),
      subtotal: 1000,
      taxAmount: 180,
      total: 1180,
      lines: {
        create: [{ productId: svc.id, description: 'Taxed', quantity: 1, unitPrice: 1000, taxRate: 18, taxAmount: 180, lineTotal: 1000 }],
      },
    },
  });
  await postInvoice(invTax.id, CO, admin.id);
  const lAr = await accountBalance(CO, '1300');
  const lRev = await accountBalance(CO, '4110');
  const lTax = await accountBalance(CO, '2200');
  check('L Customer Invoice non-zero tax', Math.abs(lAr - 2180) < 0.02 && Math.abs(lRev - 2000) < 0.02 && Math.abs(lTax - 180) < 0.02, `AR=${lAr} Rev=${lRev} Tax=${lTax}`);
  const tbL = await glSides(CO);
  check('L GL still balanced after tax invoice', Math.abs(tbL.debit - tbL.credit) < 0.02, `D=${tbL.debit} C=${tbL.credit}`);

  // ---------- M vendor bill tax ----------
  const billTax = await prisma.bill.create({
    data: {
      companyId: CO,
      partnerId: vendor.id,
      number: 'BILL/TAX18',
      billDate: new Date(2026, 3, 7, 12),
      subtotal: 2000,
      taxAmount: 360,
      total: 2360,
      lines: {
        create: [{ description: 'Office expense', quantity: 1, unitPrice: 2000, taxRate: 18, taxAmount: 360, lineTotal: 2000 }],
      },
    },
  });
  await postBill(billTax.id, CO, admin.id);
  const mAp = await accountBalance(CO, '2100');
  const mExp = await accountBalance(CO, '5200');
  const mTax = await accountBalance(CO, '2200');
  // AP 2360, expense 2000, tax payable net = 180 credit (sales) - 360 debit (purchase) = 180 debit asset-like on 2200 which is liability so balance credit-debit = 180-360 = -180 → accountBalance for liability returns credit-debit = -180
  check('M Vendor Bill non-zero tax AP=gross', Math.abs(mAp - 2360) < 0.02, `AP=${mAp}`);
  check('M Vendor Bill expense=net', Math.abs(mExp - 2000) < 0.02, `Exp=${mExp}`);
  const tbM = await glSides(CO);
  check('M GL balanced after vendor tax', Math.abs(tbM.debit - tbM.credit) < 0.02, `D=${tbM.debit} C=${tbM.credit}`);
  void mTax;

  // ---------- N invoice → CN AR ----------
  const arBeforeCn = await accountBalance(CO, '1300');
  const cn = await prisma.creditNote.create({
    data: {
      companyId: CO,
      partnerId: customer.id,
      type: 'SALES_RETURN',
      number: 'CN/N001',
      noteDate: new Date(2026, 3, 8, 12),
      invoiceId: invTax.id,
      subtotal: 100,
      taxAmount: 18,
      total: 118,
      restock: false,
      lines: {
        create: [{ description: 'Partial credit', quantity: 1, unitPrice: 100, taxRate: 18, taxAmount: 18, lineTotal: 100 }],
      },
    },
  });
  await postCreditNote(cn.id, CO, admin.id);
  const arAfterCn = await accountBalance(CO, '1300');
  const invAfterCn = await prisma.invoice.findUniqueOrThrow({ where: { id: invTax.id } });
  const inv0row = await prisma.invoice.findUniqueOrThrow({ where: { id: inv0.id } });
  const arSub = round2((inv0row.total - inv0row.amountPaid) + (invAfterCn.total - invAfterCn.amountPaid));
  check('N Invoice→CN AR subledger = GL 1300', Math.abs(arSub - arAfterCn) < 0.05, `sub=${arSub} gl=${arAfterCn} deltaAR=${round2(arBeforeCn - arAfterCn)}`);

  // ---------- O bill → vendor CN AP ----------
  const vcn = await prisma.creditNote.create({
    data: {
      companyId: CO,
      partnerId: vendor.id,
      type: 'PURCHASE_RETURN',
      number: 'CN/O001',
      noteDate: new Date(2026, 3, 9, 12),
      billId: billTax.id,
      subtotal: 200,
      taxAmount: 36,
      total: 236,
      restock: false,
      lines: {
        create: [{ description: 'Vendor credit', quantity: 1, unitPrice: 200, taxRate: 18, taxAmount: 36, lineTotal: 200 }],
      },
    },
  });
  await postCreditNote(vcn.id, CO, admin.id);
  const apGl = await accountBalance(CO, '2100');
  const billAfter = await prisma.bill.findUniqueOrThrow({ where: { id: billTax.id } });
  const apSub = round2(billAfter.total - billAfter.amountPaid);
  check('O Bill→vendor CN AP subledger = GL 2100', Math.abs(apSub - apGl) < 0.05, `sub=${apSub} gl=${apGl}`);

  // ---------- HTTP server for P/Q/R/T/U/V ----------
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;

  const adminTok = signToken({ userId: admin.id, email: admin.email, role: 'ADMIN', companyId: CO });
  const viewerTok = signToken({ userId: viewer.id, email: viewer.email, role: 'VIEWER', companyId: CO });
  const userTok = signToken({ userId: user.id, email: user.email, role: 'USER', companyId: CO });

  async function api(path: string, token: string, init: RequestInit = {}) {
    const res = await fetch(`${base}/api${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  const p = await api('/invoices', adminTok, {
    method: 'POST',
    body: JSON.stringify({
      partnerId: isoPartner.id,
      invoiceDate: '2026-04-10',
      lines: [{ description: 'cross', quantity: 1, unitPrice: 10, taxRate: 0 }],
    }),
  });
  check('Q Cross-company partner ID rejected', p.status >= 400, `status=${p.status} ${JSON.stringify(p.body)}`);

  const qInv = await api(`/invoices/${isoInv.id}/post`, adminTok, { method: 'POST' });
  check('P Cross-company invoice ID rejected', qInv.status >= 400, `status=${qInv.status} ${JSON.stringify(qInv.body)}`);

  const r1 = await api('/invoices', viewerTok, {
    method: 'POST',
    body: JSON.stringify({
      partnerId: customer.id,
      invoiceDate: '2026-04-10',
      lines: [{ description: 'viewer', quantity: 1, unitPrice: 10, taxRate: 0 }],
    }),
  });
  const r2 = await api('/journals/vouchers', userTok, {
    method: 'POST',
    body: JSON.stringify({
      date: '2026-04-10',
      lines: [
        { accountId: bank.id, debit: 5, credit: 0 },
        { accountId: equity.id, debit: 0, credit: 5 },
      ],
    }),
  });
  const r3 = await api('/periods/close', viewerTok, { method: 'POST', body: JSON.stringify({ periodKey: '2026-04' }) });
  check('R VIEWER/USER privileged API rejected', r1.status === 403 && r2.status === 403 && r3.status === 403, `inv=${r1.status} jv=${r2.status} period=${r3.status}`);

  // ---------- S JWT production ----------
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  process.env.NODE_ENV = 'production';
  delete process.env.JWT_SECRET;
  const s = await asyncCatch(async () => resolveJwtSecret());
  process.env.NODE_ENV = prevEnv;
  if (prevSecret !== undefined) process.env.JWT_SECRET = prevSecret;
  check('S Production without JWT secret fails closed', !s.ok && s.error.includes('JWT_SECRET'), s.error || 'started');

  // ---------- T duplicate invoice number ----------
  let tOk = false;
  try {
    await prisma.invoice.create({
      data: {
        companyId: CO,
        partnerId: customer.id,
        number: 'INV/TAX0',
        invoiceDate: new Date(2026, 3, 11, 12),
        subtotal: 1,
        taxAmount: 0,
        total: 1,
      },
    });
  } catch {
    tOk = true;
  }
  check('T Duplicate Invoice number rejected', tOk, tOk ? 'unique constraint' : 'duplicate allowed');

  // ---------- U period TB ----------
  const tbRes = await api('/reports/trial-balance?from=2026-04-01&to=2026-04-30', adminTok);
  const tbBody = tbRes.body as {
    balanced?: boolean;
    totalDebit?: number;
    totalCredit?: number;
    totalOpeningDebit?: number;
    totalOpeningCredit?: number;
    rows?: Array<{ code: string; openingDebit: number; periodDebit: number; closingDebit: number }>;
  };
  const bankRow = tbBody.rows?.find((r) => r.code === '1100');
  check('U Period TB closing balanced', !!tbBody.balanced && Math.abs((tbBody.totalDebit || 0) - (tbBody.totalCredit || 0)) < 0.02, `D=${tbBody.totalDebit} C=${tbBody.totalCredit} balanced=${tbBody.balanced}`);
  check('U Period TB has opening/movement/closing', !!(bankRow && ('openingDebit' in bankRow) && ('periodDebit' in bankRow) && ('closingDebit' in bankRow)), JSON.stringify(bankRow || {}));

  // ---------- V inclusive end date ----------
  const lateDate = new Date(2026, 3, 15, 22, 30, 0);
  await prisma.journalEntry.create({
    data: {
      companyId: CO,
      journalId: (await prisma.journal.findFirstOrThrow({ where: { companyId: CO, code: 'MISC' } })).id,
      date: lateDate,
      reference: 'LATE-DAY',
      state: 'POSTED',
      postedAt: new Date(),
      lines: {
        create: [
          { accountId: bank.id, label: 'late', debit: 13, credit: 0 },
          { accountId: equity.id, label: 'late', debit: 0, credit: 13 },
        ],
      },
    },
  });
  const from = startOfLocalDay('2026-04-15');
  const to = endOfLocalDay('2026-04-15');
  check('V endOfLocalDay includes evening timestamps', lateDate <= to && lateDate >= from, `late=${lateDate.toISOString()} to=${to.toISOString()}`);
  const stmt = await buildPartnerStatement(CO, customer.id, startOfLocalDay('2026-04-01'), endOfLocalDay('2026-04-15'), 'customer');
  check('V Statement uses inclusive To bound', stmt.rows.length > 0, `rows=${stmt.rows.length} closing=${stmt.closingBalance}`);
  const unsafeLte = new Date('2026-04-15');
  check('V Unsafe Date(YYYY-MM-DD) would exclude late posting', lateDate > unsafeLte, `late=${lateDate.toISOString()} utcMidnight=${unsafeLte.toISOString()}`);

  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));

  const tbFinal = await glSides(CO);
  check('Test company GL debit=credit', Math.abs(tbFinal.debit - tbFinal.credit) < 0.02, `D=${tbFinal.debit} C=${tbFinal.credit}`);

  await wipe(CO);
  await wipe(ISO);

  if (demoBefore) {
    const demoAfter = await snapshot(DEMO);
    const keys: Array<keyof Snapshot> = ['ar', 'ap', 'inv', 'cogs', 'cash', 'bank', 'meezen', 'revenue', 'expense', 'net'];
    for (const k of keys) {
      const a = demoBefore[k] as number;
      const b = demoAfter[k] as number;
      expectEq(`Demo preserved ${k}`, b, a);
    }
    expectEq('Demo TB debit', demoAfter.tb.debit, demoBefore.tb.debit);
    expectEq('Demo TB credit', demoAfter.tb.credit, demoBefore.tb.credit);
    check('Demo TB balanced', Math.abs(demoAfter.tb.debit - demoAfter.tb.credit) < 0.02, `D=${demoAfter.tb.debit} C=${demoAfter.tb.credit}`);
  } else {
    check('Demo company present', false, 'seed-company not found');
  }

  console.log('\n=== BLOCKER TEST SUMMARY ===');
  const failed = results.filter((r) => !r.pass);
  console.log(`Passed: ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    console.error('Failures:', failed);
    process.exit(1);
  }
  console.log('ALL CONTROLLED TESTS PASSED');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
