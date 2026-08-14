import { prisma } from '../lib/prisma.js';
import { applyInventoryIssue, applyInventoryReceipt } from './inventory.js';
import { getAccountByCode, getJournalByType } from './accounting.js';
import { round2 } from './totals.js';
import { assertPeriodOpen } from './periodLock.js';

export async function completeProduction(productionId: string, companyId: string, userId?: string) {
  const order = await prisma.productionOrder.findFirst({
    where: { id: productionId, companyId },
    include: {
      product: true,
      components: { include: { product: true } },
    },
  });
  if (!order) throw new Error('Production order not found');
  if (order.status !== 'DRAFT') throw new Error('Only draft production orders can be completed');
  if (order.product.itemType !== 'INVENTORY') throw new Error('Finished product must be an inventory item');
  if (order.quantity <= 0) throw new Error('Quantity must be positive');
  if (!order.components.length) throw new Error('Add at least one component');
  await assertPeriodOpen(companyId, order.productionDate);

  const inventory = await getAccountByCode(companyId, '1400');
  let cash;
  try {
    cash = await getAccountByCode(companyId, '1200');
  } catch {
    cash = await getAccountByCode(companyId, '1100');
  }
  const misc = await getJournalByType(companyId, 'MISC');

  return prisma.$transaction(async (tx) => {
    let componentCost = 0;
    const lineUpdates: { id: string; unitCost: number; totalCost: number }[] = [];

    for (const line of order.components) {
      if (line.product.itemType !== 'INVENTORY') {
        throw new Error(`Component ${line.product.name} must be an inventory item`);
      }
      const issued = await applyInventoryIssue(tx, {
        companyId,
        productId: line.productId,
        quantity: line.quantity,
        moveType: 'PRODUCTION_OUT',
        reference: order.number,
        note: `Consumed for ${order.number}`,
      });
      const totalCost = issued.cogs;
      const unitCost = issued.unitCost;
      componentCost = round2(componentCost + totalCost);
      lineUpdates.push({ id: line.id, unitCost, totalCost });
      await tx.productionComponent.update({
        where: { id: line.id },
        data: { unitCost, totalCost },
      });
    }

    const directCost = round2(order.directCost || 0);
    const outsourcingCost = round2(order.outsourcingCost || 0);
    // FG cost = components consumed + direct production + outsourcing/subcontracting
    const totalCost = round2(componentCost + directCost + outsourcingCost);
    const unitCost = order.quantity > 0 ? round2(totalCost / order.quantity) : 0;

    await applyInventoryReceipt(tx, {
      companyId,
      productId: order.productId,
      quantity: order.quantity,
      unitCost,
      totalValue: totalCost,
      moveType: 'PRODUCTION_IN',
      reference: order.number,
      note: `Produced ${order.number}`,
      updateLastPurchasePrice: false,
    });

    const jeLines: { accountId: string; label: string; debit: number; credit: number }[] = [
      {
        accountId: inventory.id,
        label: `FG in ${order.number}`,
        debit: totalCost,
        credit: 0,
      },
    ];
    if (componentCost > 0) {
      jeLines.push({
        accountId: inventory.id,
        label: `Components out ${order.number}`,
        debit: 0,
        credit: componentCost,
      });
    }
    if (directCost > 0) {
      jeLines.push({
        accountId: cash.id,
        label: `Direct production cost ${order.number}`,
        debit: 0,
        credit: directCost,
      });
    }
    if (outsourcingCost > 0) {
      jeLines.push({
        accountId: cash.id,
        label: `Outsourcing/subcontract ${order.number}`,
        debit: 0,
        credit: outsourcingCost,
      });
    }

    const d = round2(jeLines.reduce((s, l) => s + l.debit, 0));
    const c = round2(jeLines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(d - c) > 0.01) throw new Error(`Unbalanced production JE: ${d} != ${c}`);

    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: misc.id,
        date: order.productionDate,
        reference: order.number,
        memo: `Production ${order.number} — ${order.product.name}`,
        state: 'POSTED',
        productionId: order.id,
        createdBy: userId,
        postedAt: new Date(),
        lines: { create: jeLines },
      },
    });

    return tx.productionOrder.update({
      where: { id: order.id },
      data: {
        componentCost,
        totalCost,
        unitCost,
        status: 'COMPLETED',
        postedAt: new Date(),
        createdBy: userId ?? order.createdBy,
      },
      include: {
        product: true,
        components: { include: { product: true } },
      },
    });
  });
}
