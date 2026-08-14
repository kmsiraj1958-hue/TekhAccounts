import { PrismaClient } from '@prisma/client';
import fs from 'fs';

const p = new PrismaClient();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const companyId = 'seed-company';
  const accts = await p.account.findMany({ where: { companyId }, orderBy: { code: 'asc' } });
  const lines = await p.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED' } },
    include: { account: true },
  });
  const by: Record<string, { type: string; name: string; d: number; c: number }> = {};
  for (const l of lines) {
    const k = l.account.code;
    if (!by[k]) by[k] = { type: l.account.type, name: l.account.name, d: 0, c: 0 };
    by[k].d = r2(by[k].d + l.debit);
    by[k].c = r2(by[k].c + l.credit);
  }
  const rows = [];
  for (const a of accts) {
    const b = by[a.code] || { d: 0, c: 0, type: a.type, name: a.name };
    const net = r2((b.d || 0) - (b.c || 0));
    if (Math.abs(net) > 0.001 || Math.abs(b.d || 0) + Math.abs(b.c || 0) > 0) {
      rows.push({ code: a.code, name: a.name, type: a.type, debit: b.d, credit: b.c, net });
    }
  }
  fs.writeFileSync('prisma/gl-by-account.json', JSON.stringify(rows, null, 2));

  let assets = 0,
    liab = 0,
    equity = 0,
    income = 0,
    expense = 0;
  for (const r of rows) {
    if (r.type === 'ASSET') assets = r2(assets + r.net);
    else if (r.type === 'LIABILITY') liab = r2(liab + (r.credit - r.debit));
    else if (r.type === 'EQUITY') equity = r2(equity + (r.credit - r.debit));
    else if (r.type === 'INCOME') income = r2(income + (r.credit - r.debit));
    else if (r.type === 'EXPENSE') expense = r2(expense + (r.debit - r.credit));
  }
  const cye = r2(income - expense);
  const eqTotal = r2(equity + cye);
  const bsDiff = r2(assets - (liab + eqTotal));

  // AP dive — bill.total vs JE AP credit on bill post
  const bills = await p.bill.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
    include: {
      entries: { include: { lines: { include: { account: true } } } },
    },
  });
  let billOut = 0;
  let billApCredit = 0;
  let landedTotal = 0;
  const mismatches: unknown[] = [];
  for (const b of bills) {
    const out = r2(Math.max(0, b.total - b.amountPaid));
    billOut = r2(billOut + out);
    landedTotal = r2(landedTotal + (b.landedCost || 0));
    let apOnBill = 0;
    for (const e of b.entries) {
      for (const l of e.lines) {
        if (l.account.code === '2100') apOnBill = r2(apOnBill + l.credit - l.debit);
      }
    }
    billApCredit = r2(billApCredit + apOnBill);
    // expected AP credit on post = total + landedCost (if landed added to AP)
    const expectedPost = r2(b.total + (b.landedCost || 0));
    if (Math.abs(apOnBill - expectedPost) > 0.05 && Math.abs(apOnBill - b.total) > 0.05) {
      mismatches.push({
        number: b.number,
        total: b.total,
        landed: b.landedCost,
        paid: b.amountPaid,
        apOnBillJE: apOnBill,
        status: b.status,
      });
    }
  }

  // Payments reducing AP
  const pays = await p.payment.findMany({
    where: { companyId, type: 'OUTBOUND' },
    include: { entries: { include: { lines: { include: { account: true } } } } },
  });
  let payApDebit = 0;
  for (const pay of pays) {
    for (const e of pay.entries) {
      for (const l of e.lines) {
        if (l.account.code === '2100') payApDebit = r2(payApDebit + l.debit - l.credit);
      }
    }
  }

  const gl2100 = rows.find((r) => r.code === '2100');
  const apGl = gl2100 ? r2(gl2100.credit - gl2100.debit) : 0;

  // AR similar
  const invs = await p.invoice.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
  });
  const arOut = r2(invs.reduce((s, i) => s + Math.max(0, i.total - i.amountPaid), 0));
  const gl1300 = rows.find((r) => r.code === '1300');
  const arGl = gl1300 ? r2(gl1300.debit - gl1300.credit) : 0;

  // Income / COGS
  const sales = rows.filter((r) => ['4100', '4110', '4200'].includes(r.code));
  const cogs = rows.find((r) => r.code === '5100');
  const inv = rows.find((r) => r.code === '1400');

  // Month-only TB for inventory (to explain historical 732806)
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthLines = await p.journalEntryLine.findMany({
    where: {
      account: { code: '1400' },
      entry: { companyId, state: 'POSTED', date: { gte: monthStart, lte: now } },
    },
  });
  const month1400 = r2(monthLines.reduce((s, l) => s + l.debit - l.credit, 0));

  // Also try Aug 2026 specifically (demo dates)
  const augStart = new Date(2026, 7, 1);
  const augEnd = new Date(2026, 7, 31, 23, 59, 59);
  const augLines = await p.journalEntryLine.findMany({
    where: {
      account: { code: '1400' },
      entry: { companyId, state: 'POSTED', date: { gte: augStart, lte: augEnd } },
    },
  });
  const aug1400 = r2(augLines.reduce((s, l) => s + l.debit - l.credit, 0));

  const out = {
    income,
    expense,
    cye,
    assets,
    liab,
    equity,
    eqTotal,
    bsDiff,
    balanced: Math.abs(bsDiff) < 0.02,
    arOut,
    arGl,
    arDiff: r2(arOut - arGl),
    billOut,
    billApCredit,
    payApDebit,
    landedTotal,
    apGl,
    apDocVsGl: r2(billOut - apGl),
    expectedApFromBillsAndPays: r2(billApCredit - payApDebit),
    mismatches: mismatches.slice(0, 20),
    sales: sales.map((s) => ({ code: s.code, creditNet: r2(s.credit - s.debit) })),
    salesTotal: r2(sales.reduce((s, x) => s + (x.credit - x.debit), 0)),
    cogs: cogs ? r2(cogs.debit - cogs.credit) : 0,
    inventoryGl: inv ? inv.net : 0,
    month1400,
    aug1400,
    bank1100: rows.find((r) => r.code === '1100'),
    cash1200: rows.find((r) => r.code === '1200'),
  };
  fs.writeFileSync('prisma/ap-dive.json', JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => p.$disconnect());
