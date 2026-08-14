import { prisma } from '../lib/prisma.js';
import { round2 } from './totals.js';
import { parseDateOnly } from './dates.js';
import { assertPeriodOpen } from './periodLock.js';
import { nextDocumentNumber } from './documentNumbers.js';
import { requireProduct } from './tenant.js';
import { applyInventoryIssue, applyInventoryReceipt } from './inventory.js';
import { ensureExtendedAccounts, getAccountByCode, getJournalByType } from './accounting.js';
import { writeAudit } from './auditLog.js';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

function assertBalanced(lines: { debit: number; credit: number }[]) {
  const d = round2(lines.reduce((s, l) => s + l.debit, 0));
  const c = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) > 0.01) {
    throw new Error(`Unbalanced journal: debit ${d} != credit ${c}`);
  }
}

async function reverseEntryLines(
  tx: Tx,
  original: {
    id: string;
    journalId: string;
    companyId: string;
    reference: string | null;
    lines: Array<{ accountId: string; partnerId: string | null; label: string; debit: number; credit: number }>;
  },
  opts: { date: Date; userId?: string; reason: string; inventoryAdjustmentId: string },
) {
  const number = await nextDocumentNumber(tx, original.companyId, 'journal');
  await tx.journalEntry.create({
    data: {
      companyId: original.companyId,
      journalId: original.journalId,
      number,
      date: opts.date,
      reference: `REV/${original.reference || original.id.slice(0, 8)}`,
      memo: opts.reason,
      state: 'POSTED',
      createdBy: opts.userId,
      postedBy: opts.userId,
      postedAt: new Date(),
      isReversal: true,
      reversalOfId: original.id,
      reversalReason: opts.reason,
      inventoryAdjustmentId: opts.inventoryAdjustmentId,
      lines: {
        create: original.lines.map((l) => ({
          accountId: l.accountId,
          partnerId: l.partnerId,
          label: `Reversal: ${l.label}`,
          debit: l.credit,
          credit: l.debit,
        })),
      },
    },
  });
  await tx.journalEntry.update({
    where: { id: original.id },
    data: { reversedAt: new Date(), reversedBy: opts.userId, reversalReason: opts.reason },
  });
}

export async function createInventoryAdjustment(
  companyId: string,
  userId: string,
  data: {
    productId: string;
    adjustmentDate: string;
    quantity: number;
    unitCost?: number;
    reason: string;
    notes?: string;
  },
) {
  const product = await requireProduct(companyId, data.productId);
  if (product.itemType !== 'INVENTORY') throw new Error('Adjustments apply only to inventory items');
  const quantity = round2(data.quantity);
  if (quantity === 0) throw new Error('Quantity cannot be zero');
  const date = parseDateOnly(data.adjustmentDate);
  await assertPeriodOpen(companyId, date);

  const unitCost = round2(data.unitCost ?? 0);

  return prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, companyId, 'adjustment');
    return tx.inventoryAdjustment.create({
      data: {
        companyId,
        productId: product.id,
        number,
        adjustmentDate: date,
        quantity,
        unitCost,
        totalValue: 0,
        reason: data.reason.trim(),
        notes: data.notes?.trim() || null,
        status: 'DRAFT',
        createdBy: userId,
      },
      include: { product: true },
    });
  });
}

export async function postInventoryAdjustment(id: string, companyId: string, userId: string) {
  const row = await prisma.inventoryAdjustment.findFirst({
    where: { id, companyId },
    include: { product: true },
  });
  if (!row) throw new Error('Inventory adjustment not found');
  if (row.status !== 'DRAFT') throw new Error('Only draft adjustments can be posted');
  await assertPeriodOpen(companyId, row.adjustmentDate);
  if (row.product.itemType !== 'INVENTORY') throw new Error('Adjustments apply only to inventory items');

  const qty = round2(row.quantity);
  if (qty === 0) throw new Error('Quantity cannot be zero');

  await ensureExtendedAccounts(companyId);
  const inventory = await getAccountByCode(companyId, '1400');
  const adjAcc = await getAccountByCode(companyId, '5250');
  const misc = await getJournalByType(companyId, 'MISC');

  await prisma.$transaction(async (tx) => {
    let glValue = 0;
    let unitCost = row.unitCost;

    if (qty > 0) {
      const live = await tx.product.findFirst({ where: { id: row.productId, companyId } });
      if (!live) throw new Error('Product not found');
      unitCost = round2(row.unitCost > 0 ? row.unitCost : live.avgCost);
      if (unitCost <= 0) throw new Error('Unit cost is required when average cost is zero');
      const receipt = await applyInventoryReceipt(tx, {
        companyId,
        productId: row.productId,
        quantity: qty,
        unitCost,
        moveType: 'ADJUSTMENT',
        reference: row.number,
        inventoryAdjustmentId: row.id,
        note: row.reason,
      });
      glValue = receipt.receiptValue;
    } else {
      const issued = await applyInventoryIssue(tx, {
        companyId,
        productId: row.productId,
        quantity: Math.abs(qty),
        moveType: 'ADJUSTMENT',
        reference: row.number,
        inventoryAdjustmentId: row.id,
        note: row.reason,
      });
      glValue = issued.cogs;
      unitCost = issued.unitCost;
    }

    const lines =
      qty > 0
        ? [
            { accountId: inventory.id, label: `Inventory adj ${row.number}`, debit: glValue, credit: 0 },
            { accountId: adjAcc.id, label: `Inventory adj ${row.number}`, debit: 0, credit: glValue },
          ]
        : [
            { accountId: adjAcc.id, label: `Inventory adj ${row.number}`, debit: glValue, credit: 0 },
            { accountId: inventory.id, label: `Inventory adj ${row.number}`, debit: 0, credit: glValue },
          ];
    assertBalanced(lines);

    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: misc.id,
        date: row.adjustmentDate,
        reference: row.number,
        memo: row.reason,
        state: 'POSTED',
        inventoryAdjustmentId: row.id,
        createdBy: userId,
        postedBy: userId,
        postedAt: new Date(),
        lines: { create: lines },
      },
    });

    await tx.inventoryAdjustment.update({
      where: { id: row.id },
      data: {
        status: 'POSTED',
        postedAt: new Date(),
        createdBy: userId,
        unitCost,
        totalValue: qty > 0 ? glValue : -glValue,
      },
    });
  });

  await writeAudit({
    companyId,
    action: 'INVENTORY_ADJUSTMENT_POST',
    entityType: 'InventoryAdjustment',
    entityId: id,
    userId,
    reason: row.reason,
  });

  return prisma.inventoryAdjustment.findFirstOrThrow({
    where: { id, companyId },
    include: { product: true },
  });
}

export async function reverseInventoryAdjustment(
  id: string,
  companyId: string,
  userId: string,
  reason: string,
  reversalDate?: string,
) {
  if (!reason?.trim()) throw new Error('Reversal reason is required');
  const row = await prisma.inventoryAdjustment.findFirst({
    where: { id, companyId },
    include: { product: true, entries: { include: { lines: true } } },
  });
  if (!row) throw new Error('Inventory adjustment not found');
  if (row.status === 'CANCELLED' || row.reversedAt) throw new Error('Adjustment already reversed');
  if (row.status === 'DRAFT') throw new Error('Draft adjustments cannot be reversed — delete the draft instead');

  const date = reversalDate ? parseDateOnly(reversalDate) : parseDateOnly(new Date());
  await assertPeriodOpen(companyId, date);
  const original = row.entries.find((e) => e.state === 'POSTED' && !e.isReversal);
  if (!original) throw new Error('Posted journal not found for adjustment');

  const qty = round2(row.quantity);

  await prisma.$transaction(async (tx) => {
    if (qty > 0) {
      await applyInventoryIssue(tx, {
        companyId,
        productId: row.productId,
        quantity: qty,
        moveType: 'ADJUSTMENT',
        reference: `REV/${row.number}`,
        inventoryAdjustmentId: row.id,
        note: `Reversal of ${row.number}`,
      });
    } else if (qty < 0) {
      const unitCost = row.unitCost > 0 ? row.unitCost : row.product.avgCost;
      await applyInventoryReceipt(tx, {
        companyId,
        productId: row.productId,
        quantity: Math.abs(qty),
        unitCost,
        moveType: 'ADJUSTMENT',
        reference: `REV/${row.number}`,
        inventoryAdjustmentId: row.id,
        note: `Reversal of ${row.number}`,
      });
    }
    await reverseEntryLines(tx, original, {
      date,
      userId,
      reason: reason.trim(),
      inventoryAdjustmentId: row.id,
    });
    await tx.inventoryAdjustment.update({
      where: { id: row.id },
      data: {
        status: 'CANCELLED',
        reversedAt: new Date(),
        reversedBy: userId,
        reversalReason: reason.trim(),
      },
    });
  });

  await writeAudit({
    companyId,
    action: 'INVENTORY_ADJUSTMENT_REVERSE',
    entityType: 'InventoryAdjustment',
    entityId: id,
    userId,
    reason: reason.trim(),
  });

  return prisma.inventoryAdjustment.findFirstOrThrow({
    where: { id, companyId },
    include: { product: true },
  });
}
