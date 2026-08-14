import { prisma } from '../lib/prisma.js';
import { round2 } from './totals.js';

export type TxClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export function computeWeightedAverage(
  existingQty: number,
  existingValue: number,
  addQty: number,
  addValue: number,
) {
  const qty = round2(existingQty + addQty);
  const value = round2(existingValue + addValue);
  const avgCost = qty > 0 ? round2(value / qty) : 0;
  return { qty, value, avgCost };
}

/** Perpetual WAC receipt: purchase / sale-return restock / opening. */
export async function applyInventoryReceipt(
  tx: TxClient,
  opts: {
    companyId: string;
    productId: string;
    quantity: number;
    unitCost: number;
    /** When set, use this exact value (avoids qty × rounded unitCost drift vs GL). */
    totalValue?: number;
    moveType: 'OPENING' | 'PURCHASE' | 'SALE_RETURN' | 'LANDED_COST' | 'ADJUSTMENT' | 'PRODUCTION_IN';
    reference?: string;
    partnerId?: string;
    billId?: string;
    invoiceId?: string;
    creditNoteId?: string;
    inventoryAdjustmentId?: string;
    note?: string;
    /** When true, only update last purchase price (purchases). Never touch salePrice. */
    updateLastPurchasePrice?: boolean;
  },
) {
  const product = await tx.product.findFirst({
    where: { id: opts.productId, companyId: opts.companyId },
  });
  if (!product) throw new Error('Product not found');
  if (product.itemType !== 'INVENTORY') {
    return { qty: product.qtyOnHand, value: product.inventoryValue, avgCost: product.avgCost, receiptValue: 0 };
  }

  const qtyIn = round2(opts.quantity);
  const unitCost = round2(opts.unitCost);
  const addValue =
    opts.totalValue != null ? round2(opts.totalValue) : round2(qtyIn * unitCost);
  const next = computeWeightedAverage(product.qtyOnHand, product.inventoryValue, qtyIn, addValue);

  const data: {
    qtyOnHand: number;
    inventoryValue: number;
    avgCost: number;
    purchasePrice?: number;
  } = {
    qtyOnHand: next.qty,
    inventoryValue: next.value,
    avgCost: next.avgCost,
  };
  if (opts.updateLastPurchasePrice) {
    data.purchasePrice = unitCost;
  }

  await tx.product.update({ where: { id: product.id }, data });

  await tx.stockMove.create({
    data: {
      companyId: opts.companyId,
      productId: product.id,
      moveType: opts.moveType,
      quantity: qtyIn,
      unitCost,
      totalValue: addValue,
      qtyAfter: next.qty,
      valueAfter: next.value,
      avgCostAfter: next.avgCost,
      reference: opts.reference,
      partnerId: opts.partnerId,
      billId: opts.billId,
      invoiceId: opts.invoiceId,
      creditNoteId: opts.creditNoteId,
      inventoryAdjustmentId: opts.inventoryAdjustmentId,
      note: opts.note,
    },
  });

  return { ...next, receiptValue: addValue };
}

/** Issue stock at current WAC (sale / purchase return). */
export async function applyInventoryIssue(
  tx: TxClient,
  opts: {
    companyId: string;
    productId: string;
    quantity: number;
    moveType: 'SALE' | 'PURCHASE_RETURN' | 'ADJUSTMENT' | 'PRODUCTION_OUT';
    reference?: string;
    partnerId?: string;
    billId?: string;
    invoiceId?: string;
    creditNoteId?: string;
    inventoryAdjustmentId?: string;
    note?: string;
    allowNegative?: boolean;
  },
) {
  const product = await tx.product.findFirst({
    where: { id: opts.productId, companyId: opts.companyId },
  });
  if (!product) throw new Error('Product not found');
  if (product.itemType !== 'INVENTORY') {
    return { qty: product.qtyOnHand, value: product.inventoryValue, avgCost: product.avgCost, cogs: 0, unitCost: 0 };
  }

  const qtyOut = round2(opts.quantity);
  if (!opts.allowNegative && product.qtyOnHand + 1e-9 < qtyOut) {
    throw new Error(`Insufficient stock for ${product.name || product.sku}: have ${product.qtyOnHand}, need ${qtyOut}`);
  }

  const unitCost = product.avgCost;
  const issueValue = round2(qtyOut * unitCost);
  const nextQty = round2(product.qtyOnHand - qtyOut);
  const nextValue = round2(product.inventoryValue - issueValue);
  const avgCost = nextQty > 0 ? round2(nextValue / nextQty) : unitCost;

  await tx.product.update({
    where: { id: product.id },
    data: {
      qtyOnHand: nextQty,
      inventoryValue: Math.max(0, nextValue),
      avgCost: nextQty > 0 ? avgCost : unitCost,
    },
  });

  await tx.stockMove.create({
    data: {
      companyId: opts.companyId,
      productId: product.id,
      moveType: opts.moveType,
      quantity: -qtyOut,
      unitCost,
      totalValue: -issueValue,
      qtyAfter: nextQty,
      valueAfter: Math.max(0, nextValue),
      avgCostAfter: nextQty > 0 ? avgCost : unitCost,
      reference: opts.reference,
      partnerId: opts.partnerId,
      billId: opts.billId,
      invoiceId: opts.invoiceId,
      creditNoteId: opts.creditNoteId,
      inventoryAdjustmentId: opts.inventoryAdjustmentId,
      note: opts.note,
    },
  });

  return { qty: nextQty, value: Math.max(0, nextValue), avgCost: nextQty > 0 ? avgCost : unitCost, cogs: issueValue, unitCost };
}

/** Allocate landed cost across inventory lines by purchase value (default) or quantity. */
export function allocateLandedCost(
  lines: { quantity: number; lineTotal: number; isInventory: boolean }[],
  landedCost: number,
  method: 'value' | 'quantity' = 'value',
): number[] {
  const invIdx: number[] = [];
  lines.forEach((l, i) => {
    if (l.isInventory && l.quantity > 0) invIdx.push(i);
  });
  const shares = lines.map(() => 0);
  if (landedCost <= 0 || invIdx.length === 0) return shares;

  const basis = invIdx.map((i) => (method === 'quantity' ? lines[i].quantity : lines[i].lineTotal));
  const sum = basis.reduce((a, b) => a + b, 0);
  if (sum <= 0) return shares;

  let allocated = 0;
  invIdx.forEach((i, n) => {
    const share = n === invIdx.length - 1 ? round2(landedCost - allocated) : round2((landedCost * basis[n]) / sum);
    shares[i] = share;
    allocated = round2(allocated + share);
  });
  return shares;
}
