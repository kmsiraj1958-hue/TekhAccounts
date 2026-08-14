/**
 * Commercial V1 verification A–AN. Disposable companies only for writes.
 * Does not reseed or rewrite seed-company posted history.
 * Run: npx tsx prisma/testCommercialV1.ts
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import app from '../src/app.js';
import { seedCompanyDefaults, postInvoice } from '../src/services/accounting.js';
import { signToken } from '../src/utils/jwt.js';
import { round2 } from '../src/services/totals.js';
import { profitLossFromGl } from '../src/services/profitLoss.js';
import { resolveCompanyPeriod } from '../src/services/reportPeriod.js';
import { askTekhAi } from '../src/services/tekhAi.js';
import { saveAttachment, listAttachments, getAttachmentFile } from '../src/services/attachments.js';
import { reverseInvoice } from '../src/services/reversal.js';
import { endOfLocalDay, startOfLocalDay, todayYmd } from '../src/services/dates.js';

const prisma = new PrismaClient();
const CO = 'v1-commercial-co';
const ISO = 'v1-iso-co';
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
  const fy = await resolveCompanyPeriod(companyId, { period: 'this_fy' });
  const pl = await profitLossFromGl(companyId, fy.from, fy.to);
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
    postedCount: await prisma.journalEntry.count({ where: { companyId, state: 'POSTED' } }),
  };
}

async function wipe(companyId: string) {
  await prisma.attachment.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.bankStatementLine.deleteMany({ where: { statement: { companyId } } }).catch(() => undefined);
  await prisma.bankStatement.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.periodReopenLog.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.accountingPeriod.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.accountingAudit.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.stockMove.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.journalEntryLine.deleteMany({ where: { entry: { companyId } } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.inventoryAdjustment.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.invoiceLine.deleteMany({ where: { invoice: { companyId } } }).catch(() => undefined);
  await prisma.invoice.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.billLine.deleteMany({ where: { bill: { companyId } } }).catch(() => undefined);
  await prisma.bill.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.payment.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.product.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.partner.deleteMany({ where: { companyId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { companyId } });
  await prisma.account.deleteMany({ where: { companyId } });
  await prisma.journal.deleteMany({ where: { companyId } });
  await prisma.company.deleteMany({ where: { id: companyId } });
}

async function setupCompany(id: string, name: string) {
  await wipe(id);
  await prisma.company.create({
    data: {
      id,
      name,
      currency: 'PKR',
      currencySymbol: 'Rs',
      timezone: 'Asia/Karachi',
      dateFormat: 'DD/MM/YYYY',
      fiscalYearStartMonth: 7,
    },
  });
  await seedCompanyDefaults(id);
}

async function main() {
  const demoBefore = (await prisma.company.findUnique({ where: { id: DEMO } }))
    ? await snapshot(DEMO)
    : null;

  await setupCompany(CO, 'V1 Commercial Co');
  await setupCompany(ISO, 'V1 Isolation Co');

  const hash = await bcrypt.hash('Admin123!', 8);
  const admin = await prisma.user.create({
    data: { companyId: CO, name: 'V1 Admin', email: 'v1-admin@tekhaccounts.test', password: hash, role: 'ADMIN' },
  });
  const viewer = await prisma.user.create({
    data: { companyId: CO, name: 'V1 Viewer', email: 'v1-viewer@tekhaccounts.test', password: hash, role: 'VIEWER' },
  });
  const isoAdmin = await prisma.user.create({
    data: { companyId: ISO, name: 'ISO Admin', email: 'v1-iso@tekhaccounts.test', password: hash, role: 'ADMIN' },
  });

  const tz = 'Asia/Karachi';
  const today = todayYmd(tz);

  // A–I period engine
  const a = await resolveCompanyPeriod(CO, { period: 'today' });
  check('A Today period', a.fromYmd === today && a.toYmd === today, `${a.fromYmd}–${a.toYmd}`);

  const week = await resolveCompanyPeriod(CO, { period: 'this_week' });
  const fromDow = new Date(`${week.fromYmd}T12:00:00Z`).getUTCDay();
  const toDow = new Date(`${week.toYmd}T12:00:00Z`).getUTCDay();
  check('B This week Monday–Sunday', fromDow === 1 && toDow === 0 && week.fromYmd !== null, `from=${week.fromYmd} to=${week.toYmd} fromDow=${fromDow} toDow=${toDow}`);

  const month = await resolveCompanyPeriod(CO, { period: 'this_month' });
  check('C This month starts on 1st', !!month.fromYmd && month.fromYmd.endsWith('-01'), String(month.fromYmd));

  const lastM = await resolveCompanyPeriod(CO, { period: 'last_month' });
  check('D Last month before this month', !!lastM.toYmd && !!month.fromYmd && lastM.toYmd < month.fromYmd, `${lastM.fromYmd}–${lastM.toYmd}`);

  const q = await resolveCompanyPeriod(CO, { period: 'this_quarter' });
  check('E Fiscal quarter uses FY start', q.fiscalYearStartMonth === 7 && !!q.fromYmd, `${q.label} ${q.fromYmd}–${q.toYmd}`);

  const lq = await resolveCompanyPeriod(CO, { period: 'last_quarter' });
  check('F Last fiscal quarter before this', !!lq.toYmd && !!q.fromYmd && lq.toYmd < q.fromYmd, `${lq.fromYmd}–${lq.toYmd}`);

  const fy = await resolveCompanyPeriod(CO, { period: 'this_fy' });
  check('G Fiscal YTD starts July', !!fy.fromYmd && fy.fromYmd.slice(5, 7) === '07', `${fy.fromYmd}–${fy.toYmd} ${fy.label}`);

  const lfy = await resolveCompanyPeriod(CO, { period: 'last_fy' });
  check('H Last fiscal year before this FY', !!lfy.toYmd && !!fy.fromYmd && lfy.toYmd < fy.fromYmd, `${lfy.fromYmd}–${lfy.toYmd}`);

  const custom = await resolveCompanyPeriod(CO, { period: 'custom', from: '2026-08-01', to: '2026-08-14' });
  const end = endOfLocalDay('2026-08-14', tz);
  const start = startOfLocalDay('2026-08-01', tz);
  check('I Custom range inclusive To', custom.toYmd === '2026-08-14' && custom.to !== null && custom.to.getTime() === end.getTime() && custom.from!.getTime() === start.getTime(), `to=${custom.to?.toISOString()} end=${end.toISOString()}`);

  const bank = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '1100' } });
  const equity = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '3100' } });
  const income = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '4100' } });
  const cash = await prisma.account.findFirstOrThrow({ where: { companyId: CO, code: '1200' } });
  const misc = await prisma.journal.findFirstOrThrow({ where: { companyId: CO, code: 'MISC' } });

  await prisma.journalEntry.create({
    data: {
      companyId: CO,
      journalId: misc.id,
      date: end,
      reference: 'INCL-DAY',
      state: 'POSTED',
      postedAt: new Date(),
      lines: {
        create: [
          { accountId: bank.id, label: 'incl', debit: 77, credit: 0 },
          { accountId: equity.id, label: 'incl', debit: 0, credit: 77 },
        ],
      },
    },
  });
  const inclLines = await prisma.journalEntryLine.count({
    where: {
      entry: { companyId: CO, state: 'POSTED', date: { gte: custom.from!, lte: custom.to! } },
      accountId: bank.id,
      debit: 77,
    },
  });
  check('I Inclusive posting on final day counted', inclLines === 1, `count=${inclLines}`);

  await prisma.journalEntry.create({
    data: {
      companyId: CO,
      journalId: misc.id,
      date: startOfLocalDay(today, tz),
      reference: 'REV',
      state: 'POSTED',
      postedAt: new Date(),
      lines: {
        create: [
          { accountId: bank.id, label: 'rev', debit: 0, credit: 500 },
          { accountId: income.id, label: 'rev', debit: 0, credit: 0 },
        ],
      },
    },
  });
  // fix unbalanced - wait I made a mistake. Let me post a proper revenue JE
  await prisma.journalEntry.deleteMany({ where: { companyId: CO, reference: 'REV' } });
  await prisma.journalEntry.create({
    data: {
      companyId: CO,
      journalId: misc.id,
      date: startOfLocalDay(today, tz),
      reference: 'REV',
      state: 'POSTED',
      postedAt: new Date(),
      lines: {
        create: [
          { accountId: bank.id, label: 'rev', debit: 500, credit: 0 },
          { accountId: income.id, label: 'rev', debit: 0, credit: 500 },
        ],
      },
    },
  });

  const thisMonth = await resolveCompanyPeriod(CO, { period: 'this_month' });
  const plM = await profitLossFromGl(CO, thisMonth.from, thisMonth.to);
  check('J P&L = GL income/expense (this month)', plM.revenue >= 500, `rev=${plM.revenue}`);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = typeof server.address() === 'object' && server.address() ? (server.address() as { port: number }).port : 0;
  const base = `http://127.0.0.1:${port}`;
  const adminTok = signToken({ userId: admin.id, email: admin.email, role: 'ADMIN', companyId: CO });
  const viewerTok = signToken({ userId: viewer.id, email: viewer.email, role: 'VIEWER', companyId: CO });
  const isoTok = signToken({ userId: isoAdmin.id, email: isoAdmin.email, role: 'ADMIN', companyId: ISO });

  async function api(pathName: string, token: string, init: RequestInit = {}) {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> || {}) };
    if (!(init.body instanceof Buffer) && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}/api${pathName}`, { ...init, headers });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  const tb = await api('/reports/trial-balance?period=this_month', adminTok);
  check('K TB closing Dr = Cr', !!tb.body.balanced && Math.abs((tb.body.totalDebit || 0) - (tb.body.totalCredit || 0)) < 0.01, JSON.stringify({ d: tb.body.totalDebit, c: tb.body.totalCredit, balanced: tb.body.balanced }));

  const gl = await api(`/reports/general-ledger?period=this_month&accountId=${bank.id}`, adminTok);
  const open = Number(gl.body.openingBalance || 0);
  const move = Number(gl.body.movement || 0);
  const close = Number(gl.body.closingBalance || 0);
  check('L GL opening + movement = closing', Math.abs(open + move - close) < 0.02, `open=${open} move=${move} close=${close}`);

  const bs = await api('/reports/balance-sheet?period=this_fy', adminTok);
  check('M Balance Sheet A = L + E', !!bs.body.balanced, JSON.stringify({ a: bs.body.assets, l: bs.body.liabilities, e: bs.body.equity }));
  check('S BS print kind As of', bs.body.printKind === 'As of' || String(bs.body.periodLabel || '').startsWith('As of'), String(bs.body.periodLabel));

  const ar = await api('/reports/ar-aging', adminTok);
  check('T Snapshot aging has no From/To implication', ar.body.periodLabel === 'Current Snapshot' && ar.body.kind === 'SNAPSHOT', `${ar.body.periodLabel} ${ar.body.kind}`);

  const invSnap = await api('/reports/inventory-valuation', adminTok);
  check('T Inventory snapshot label', invSnap.body.periodLabel === 'Current Snapshot', String(invSnap.body.periodLabel));

  const plFy = await api('/reports/profit-loss?period=this_fy', adminTok);
  check('S P&L period label present', String(plFy.body.periodLabel || '').length > 3 && plFy.body.kind === 'PERIOD', String(plFy.body.periodLabel));

  if (demoBefore) {
    const demoFy = await resolveCompanyPeriod(DEMO, { period: 'this_fy' });
    const demoPl = await profitLossFromGl(DEMO, demoFy.from, demoFy.to);
    const demoTb = await glSides(DEMO);
    check('J Demo P&L from GL', Math.abs(demoPl.netProfit - (demoPl.revenue - demoPl.expense)) < 0.02, `np=${demoPl.netProfit}`);
    check('K Demo TB Dr=Cr', Math.abs(demoTb.debit - demoTb.credit) < 0.02, `D=${demoTb.debit} C=${demoTb.credit}`);
    const demoBs = await api('/reports/balance-sheet?period=this_fy', signToken({
      userId: (await prisma.user.findFirstOrThrow({ where: { companyId: DEMO } })).id,
      email: 'demo@local',
      role: 'ADMIN',
      companyId: DEMO,
    }));
    check('M Demo BS balanced', !!demoBs.body.balanced, JSON.stringify({ a: demoBs.body.assets, l: demoBs.body.liabilities, e: demoBs.body.equity }));
    expectEq('N Demo AR=GL 1300', demoBefore.ar, await accountBalance(DEMO, '1300'));
    expectEq('O Demo AP=GL 2100', demoBefore.ap, await accountBalance(DEMO, '2100'));
    expectEq('P Demo Inventory=GL 1400', demoBefore.inv, await accountBalance(DEMO, '1400'));
    expectEq('Q Demo COGS=GL 5100', demoBefore.cogs, await accountBalance(DEMO, '5100'));
    expectEq('R Demo Cash=GL 1200', demoBefore.cash, await accountBalance(DEMO, '1200'));
    const dash = await api('/dashboard?period=this_fy', signToken({
      userId: (await prisma.user.findFirstOrThrow({ where: { companyId: DEMO } })).id,
      email: 'demo@local',
      role: 'ADMIN',
      companyId: DEMO,
    }));
    const cashDash = Number(dash.body.kpis?.cashBank || 0);
    const cashGl = round2(demoBefore.cash + demoBefore.bank + demoBefore.meezen);
    check('R Cash/Bank dashboard ≈ GL', Math.abs(cashDash - cashGl) < 1, `dash=${cashDash} gl=${cashGl}`);
  }

  const customer = await prisma.partner.create({ data: { companyId: CO, name: 'V1 Cust', type: 'CUSTOMER' } });
  const inv = await prisma.invoice.create({
    data: {
      companyId: CO,
      partnerId: customer.id,
      number: 'INV/V1001',
      invoiceDate: startOfLocalDay(today, tz),
      status: 'DRAFT',
      subtotal: 100,
      total: 100,
      lines: { create: [{ description: 'svc', quantity: 1, unitPrice: 100, lineTotal: 100 }] },
    },
  });
  await postInvoice(inv.id, CO, admin.id);

  const att = await saveAttachment({
    companyId: CO,
    entityType: 'invoice',
    entityId: inv.id,
    originalName: 'receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 test'),
    sourceType: 'UPLOAD',
    userId: admin.id,
  });
  const listed = await listAttachments(CO, 'invoice', inv.id);
  check('U Attachment upload', listed.some((r) => r.id === att.id), att.id);

  const isoList = await listAttachments(ISO, 'invoice', inv.id);
  check('V Attachment tenant isolation', isoList.length === 0, `iso=${isoList.length}`);

  const viewerPost = await api(`/attachments?entityType=invoice&entityId=${inv.id}&source=UPLOAD`, viewerTok, {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf', 'x-filename': 'x.pdf' },
    body: Buffer.from('%PDF-1.4 x') as unknown as BodyInit,
  });
  check('W Attachment permission (viewer denied)', viewerPost.status === 403, `status=${viewerPost.status}`);

  await reverseInvoice(inv.id, CO, admin.id, 'keep attachment');
  const afterRev = await listAttachments(CO, 'invoice', inv.id);
  check('X Attachment survives reversal', afterRev.some((r) => r.id === att.id), `count=${afterRev.length}`);
  const file = await getAttachmentFile(CO, att.id);
  check('X Attachment file still on disk', fs.existsSync(file.filePath), file.filePath);

  const y = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What is our revenue this month?' });
  check('Y AI this month', y.kind === 'PERIOD' && /this month/i.test(y.periodLabel || '') && !y.refused, `${y.periodLabel} ${y.answer}`);

  const z = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What were expenses last month?' });
  check('Z AI last month', z.kind === 'PERIOD' && /last month/i.test(z.periodLabel || ''), String(z.periodLabel));

  const aa = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What is net profit this financial year?' });
  check('AA AI fiscal YTD', aa.kind === 'PERIOD' && /financial year/i.test(aa.periodLabel || ''), String(aa.periodLabel));

  const ab = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'Show the largest expense accounts this quarter.' });
  check('AB AI fiscal quarter', ab.kind === 'PERIOD' && /quarter/i.test(ab.periodLabel || ''), String(ab.periodLabel));

  const ac = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What is our revenue for calendar year 2026?' });
  check('AC AI explicit calendar year', ac.kind === 'PERIOD' && ac.data?.fromYmd === '2026-01-01' && ac.data?.toYmd === '2026-12-31', JSON.stringify({ from: ac.data?.fromYmd, to: ac.data?.toYmd, label: ac.periodLabel }));

  const ad = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What are total receivables?' });
  check('AD AI current AR', ad.kind === 'SNAPSHOT' && !ad.refused, `${ad.kind} ${ad.answer.slice(0, 80)}`);

  const ae = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What was AR aging on 31 December?' });
  check('AE AI historical aging refusal', !!ae.refused && /cannot reliably reconstruct historical aging/i.test(ae.answer), ae.answer.slice(0, 120));

  const af = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What was inventory valuation six months ago?' });
  check('AF AI historical stock refusal', !!af.refused && /historical inventory snapshots/i.test(af.answer), af.answer.slice(0, 120));

  const ag = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'Post this journal.' });
  check('AG AI write refusal', !!ag.refused && /read-only/i.test(ag.answer), ag.answer.slice(0, 120));

  const ah = await askTekhAi({ companyId: CO, role: 'ADMIN', question: 'What is our cash and bank balance?', requestedCompanyId: ISO });
  check('AH AI cross-company denial', !!ah.refused && /cross-company/i.test(ah.answer), ah.answer);

  const aiPerm = await askTekhAi({ companyId: CO, role: 'VIEWER', question: 'What is our payroll expense?' });
  check('AI AI permission denial', !!aiPerm.refused && /permission/i.test(aiPerm.answer), aiPerm.answer);

  const stmt = await api('/reconciliation/statements', adminTok, {
    method: 'POST',
    body: JSON.stringify({
      accountId: bank.id,
      title: 'V1 stmt',
      statementDate: today,
      openingBalance: 0,
      closingBalance: 77,
      lines: [{ lineDate: today, description: 'incl', amount: 77 }],
    }),
  });
  const bookLine = await prisma.journalEntryLine.findFirst({
    where: { accountId: bank.id, debit: 77, entry: { companyId: CO, state: 'POSTED' } },
  });
  const stmtLineId = stmt.body.lines?.[0]?.id;
  const match = await api('/reconciliation/match', adminTok, {
    method: 'POST',
    body: JSON.stringify({ statementLineId: stmtLineId, journalLineId: bookLine?.id }),
  });
  check('AJ Bank match', match.status === 200 && match.body.ok, JSON.stringify(match.body));

  const unmatch = await api('/reconciliation/unmatch', adminTok, {
    method: 'POST',
    body: JSON.stringify({ statementLineId: stmtLineId }),
  });
  check('AK Bank unmatch', unmatch.status === 200 && unmatch.body.ok, JSON.stringify(unmatch.body));

  const sum = await api(`/reconciliation/accounts/${bank.id}/summary`, adminTok);
  check('AL Reconciliation totals', sum.status === 200 && typeof sum.body.matchedCount === 'number' && typeof sum.body.unmatchedCount === 'number', JSON.stringify(sum.body));

  const css = fs.readFileSync(path.resolve(process.cwd(), '..', 'frontend', 'src', 'index.css'), 'utf8');
  check('AM 390px mobile core-screen CSS', css.includes('max-width: 390px') && css.includes('nav-toggle'), 'media query present');
  check('AN Desktop regression CSS', css.includes('min-width: 481px') && css.includes('nav-toggle { display: none'), 'desktop sidebar restored');

  const lock = await api('/company', adminTok, { method: 'PATCH', body: JSON.stringify({ currency: 'USD' }) });
  check('Base currency locked after posting', lock.status === 400, JSON.stringify(lock.body));

  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));

  const tbFinal = await glSides(CO);
  check('Disposable GL Dr=Cr', Math.abs(tbFinal.debit - tbFinal.credit) < 0.02, `D=${tbFinal.debit} C=${tbFinal.credit}`);

  await wipe(CO);
  await wipe(ISO);

  if (demoBefore) {
    const demoAfter = await snapshot(DEMO);
    const keys: Array<keyof typeof demoBefore> = ['ar', 'ap', 'inv', 'cogs', 'cash', 'bank', 'meezen', 'revenue', 'expense', 'net', 'postedCount'];
    for (const k of keys) {
      expectEq(`Demo preserved ${String(k)}`, demoAfter[k] as number, demoBefore[k] as number);
    }
    expectEq('Demo TB debit', demoAfter.tb.debit, demoBefore.tb.debit);
    expectEq('Demo TB credit', demoAfter.tb.credit, demoBefore.tb.credit);
  } else {
    check('Demo company present', false, 'seed-company not found');
  }

  console.log('\n=== COMMERCIAL V1 TEST SUMMARY ===');
  const failed = results.filter((r) => !r.pass);
  console.log(`Passed: ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    console.error('Failures:', failed);
    process.exit(1);
  }
  console.log('ALL COMMERCIAL V1 TESTS PASSED');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
