import { PrismaClient } from '@prisma/client';
import fs from 'fs';

const p = new PrismaClient();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const companyId = 'seed-company';
  const bills = await p.bill.findMany({
    where: { companyId, status: { not: 'DRAFT' }, landedCost: { gt: 0 } },
    include: {
      lines: { include: { product: true } },
      entries: { include: { lines: { include: { account: true } } } },
    },
  });

  const details = [];
  for (const b of bills) {
    let invDebit = 0;
    let apCredit = 0;
    for (const e of b.entries) {
      for (const l of e.lines) {
        if (l.account.code === '1400') invDebit = r2(invDebit + l.debit - l.credit);
        if (l.account.code === '2100') apCredit = r2(apCredit + l.credit - l.debit);
      }
    }
    const moves = await p.stockMove.findMany({ where: { billId: b.id } });
    const moveVal = r2(moves.reduce((s, m) => s + m.totalValue, 0));
    details.push({
      number: b.number,
      total: b.total,
      landed: b.landedCost,
      payableShouldBe: r2(b.total + b.landedCost),
      apCredit,
      invDebitJE: invDebit,
      moveVal,
      moveDiff: r2(moveVal - invDebit),
      amountPaid: b.amountPaid,
      status: b.status,
      outstandingWrong: r2(b.total - b.amountPaid),
      outstandingRight: r2(b.total + b.landedCost - b.amountPaid),
    });
  }

  // All purchase moves vs bill 1400
  const purchaseMoves = await p.stockMove.findMany({ where: { companyId, moveType: 'PURCHASE' } });
  const billInvLines = await p.journalEntryLine.findMany({
    where: {
      account: { code: '1400' },
      entry: { companyId, state: 'POSTED', billId: { not: null } },
    },
  });
  const jePurchases = r2(billInvLines.reduce((s, l) => s + l.debit - l.credit, 0));
  const movePurchases = r2(purchaseMoves.reduce((s, m) => s + m.totalValue, 0));

  // per-bill move vs je for all inventory bills
  const allInvBills = await p.bill.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
    include: {
      lines: { include: { product: true } },
      entries: { include: { lines: { include: { account: true } } } },
    },
  });
  const perBill = [];
  for (const b of allInvBills) {
    const hasInv = b.lines.some((l) => l.product?.itemType === 'INVENTORY');
    if (!hasInv) continue;
    let invDebit = 0;
    for (const e of b.entries) {
      for (const l of e.lines) {
        if (l.account.code === '1400') invDebit = r2(invDebit + l.debit - l.credit);
      }
    }
    const moves = await p.stockMove.findMany({ where: { billId: b.id } });
    const moveVal = r2(moves.reduce((s, m) => s + m.totalValue, 0));
    const diff = r2(moveVal - invDebit);
    if (Math.abs(diff) > 0.001) {
      perBill.push({ number: b.number, invDebit, moveVal, diff, landed: b.landedCost });
    }
  }

  // Opening JE dates
  const openJes = await p.journalEntry.findMany({
    where: {
      companyId,
      state: 'POSTED',
      lines: { some: { label: { contains: 'Open' } } },
    },
    select: { date: true, reference: true, memo: true },
  });

  fs.writeFileSync(
    'prisma/landed-dive.json',
    JSON.stringify(
      {
        landedBills: details,
        jePurchases,
        movePurchases,
        purchaseDiff: r2(movePurchases - jePurchases),
        perBillDiffs: perBill,
        openJeDates: openJes.map((j) => ({ date: j.date, ref: j.reference, memo: j.memo })),
      },
      null,
      2,
    ),
  );
  console.log('wrote landed-dive.json');
  console.log(JSON.stringify({ jePurchases, movePurchases, purchaseDiff: r2(movePurchases - jePurchases), perBillDiffs: perBill, landedCount: details.length }, null, 2));
}

main()
  .catch(console.error)
  .finally(() => p.$disconnect());
