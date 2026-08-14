/**
 * Repair Rs 0.05 inventory subledger drift caused by qty × rounded unitCost
 * on PORT/BILL/9000 (stock overstated vs GL). Aligns stock move + product to GL.
 * Does NOT post balancing journals.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const companyId = 'seed-company';
  const bill = await prisma.bill.findFirst({
    where: { companyId, number: 'PORT/BILL/9000' },
  });
  if (!bill) {
    console.log('PORT/BILL/9000 not found — skip');
    return;
  }

  const moves = await prisma.stockMove.findMany({
    where: { billId: bill.id, moveType: 'PURCHASE' },
    orderBy: { createdAt: 'asc' },
  });

  let invDebit = 0;
  const jeLines = await prisma.journalEntryLine.findMany({
    where: {
      account: { code: '1400' },
      entry: { companyId, billId: bill.id, state: 'POSTED' },
    },
  });
  invDebit = r2(jeLines.reduce((s, l) => s + l.debit - l.credit, 0));
  const moveVal = r2(moves.reduce((s, m) => s + m.totalValue, 0));
  const drift = r2(moveVal - invDebit);
  console.log({ bill: bill.number, invDebit, moveVal, drift });

  if (Math.abs(drift) < 0.001) {
    console.log('No drift to repair');
    return;
  }

  // Adjust the last purchase move on this bill so Σ move totalValue = JE inventory debit
  const target = invDebit;
  let running = 0;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const isLast = i === moves.length - 1;
    const desired = isLast ? r2(target - running) : r2(m.totalValue);
    running = r2(running + desired);
    if (Math.abs(desired - m.totalValue) < 0.001) continue;

    const delta = r2(desired - m.totalValue);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: m.productId } });
    // Recalculate valueAfter / avgCostAfter from corrected totalValue chain is complex;
    // apply delta to product inventoryValue and this move only (single 0.05 case).
    const newInvValue = r2(product.inventoryValue + delta);
    const newAvg = product.qtyOnHand > 0 ? r2(newInvValue / product.qtyOnHand) : product.avgCost;

    await prisma.stockMove.update({
      where: { id: m.id },
      data: {
        totalValue: desired,
        unitCost: m.quantity !== 0 ? r2(desired / m.quantity) : m.unitCost,
        valueAfter: r2(m.valueAfter + delta),
        avgCostAfter: m.qtyAfter > 0 ? r2((m.valueAfter + delta) / m.qtyAfter) : m.avgCostAfter,
      },
    });
    await prisma.product.update({
      where: { id: product.id },
      data: { inventoryValue: newInvValue, avgCost: newAvg },
    });
    console.log(`Adjusted move ${m.id} on ${product.sku} by ${delta}`);
  }

  const products = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY', active: true },
  });
  const valuation = r2(products.reduce((s, p) => s + p.inventoryValue, 0));
  const glLines = await prisma.journalEntryLine.findMany({
    where: { account: { code: '1400' }, entry: { companyId, state: 'POSTED' } },
  });
  const gl = r2(glLines.reduce((s, l) => s + l.debit - l.credit, 0));
  console.log({ valuation, gl, diff: r2(valuation - gl) });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
