import { prisma } from '../lib/prisma.js';
import { round2, billPayableTotal } from './totals.js';
import { parseDateOnly } from './dates.js';
import { assertPeriodOpen } from './periodLock.js';
import { applyInventoryIssue, applyInventoryReceipt } from './inventory.js';
import { nextDocumentNumber } from './documentNumbers.js';
import { writeAudit } from './auditLog.js';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function reverseEntryLines(
  tx: Tx,
  original: { id: string; journalId: string; companyId: string; reference: string | null; number?: string | null; lines: Array<{ accountId: string; partnerId: string | null; label: string; debit: number; credit: number }> },
  opts: {
    date: Date;
    userId?: string;
    reason: string;
    invoiceId?: string | null;
    billId?: string | null;
    paymentId?: string | null;
    creditNoteId?: string | null;
  },
) {
  const number = await nextDocumentNumber(tx, original.companyId, 'journal');
  const rev = await tx.journalEntry.create({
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
      invoiceId: opts.invoiceId ?? null,
      billId: opts.billId ?? null,
      paymentId: opts.paymentId ?? null,
      creditNoteId: opts.creditNoteId ?? null,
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
  return rev;
}

export async function reverseInvoice(
  invoiceId: string,
  companyId: string,
  userId: string,
  reason: string,
  reversalDate?: string,
) {
  if (!reason?.trim()) throw new Error('Reversal reason is required');
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: { lines: { include: { product: true } }, entries: { include: { lines: true } } },
  });
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.status === 'CANCELLED' || invoice.reversedAt) throw new Error('Invoice already reversed');
  if (invoice.status === 'DRAFT') throw new Error('Draft invoices cannot be reversed — delete the draft instead');
  if (invoice.amountPaid > 0.01) throw new Error('Reverse allocated receipts before reversing this invoice');

  const date = reversalDate ? parseDateOnly(reversalDate) : parseDateOnly(new Date());
  await assertPeriodOpen(companyId, date);

  const original = invoice.entries.find((e) => e.state === 'POSTED' && !e.isReversal);
  if (!original) throw new Error('Posted journal not found for invoice');

  await prisma.$transaction(async (tx) => {
    for (const line of invoice.lines) {
      if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;
      const unitCost = line.unitCost > 0 ? line.unitCost : line.product.avgCost;
      await applyInventoryReceipt(tx, {
        companyId,
        productId: line.productId,
        quantity: line.quantity,
        unitCost,
        moveType: 'SALE_RETURN',
        reference: `REV/${invoice.number}`,
        partnerId: invoice.partnerId,
        invoiceId: invoice.id,
        note: `Reversal of ${invoice.number}`,
      });
    }
    await reverseEntryLines(tx, original, {
      date,
      userId,
      reason: reason.trim(),
      invoiceId: invoice.id,
    });
    await tx.invoice.update({
      where: { id: invoice.id },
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
    action: 'INVOICE_REVERSE',
    entityType: 'Invoice',
    entityId: invoice.id,
    userId,
    reason: reason.trim(),
  });
}

export async function reverseBill(
  billId: string,
  companyId: string,
  userId: string,
  reason: string,
  reversalDate?: string,
) {
  if (!reason?.trim()) throw new Error('Reversal reason is required');
  const bill = await prisma.bill.findFirst({
    where: { id: billId, companyId },
    include: { lines: { include: { product: true } }, entries: { include: { lines: true } } },
  });
  if (!bill) throw new Error('Bill not found');
  if (bill.status === 'CANCELLED' || bill.reversedAt) throw new Error('Bill already reversed');
  if (bill.status === 'DRAFT') throw new Error('Draft bills cannot be reversed');
  if (bill.amountPaid > 0.01) throw new Error('Reverse allocated payments before reversing this bill');

  const date = reversalDate ? parseDateOnly(reversalDate) : parseDateOnly(new Date());
  await assertPeriodOpen(companyId, date);
  const original = bill.entries.find((e) => e.state === 'POSTED' && !e.isReversal);
  if (!original) throw new Error('Posted journal not found for bill');

  await prisma.$transaction(async (tx) => {
    for (const line of bill.lines) {
      if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;
      await applyInventoryIssue(tx, {
        companyId,
        productId: line.productId,
        quantity: line.quantity,
        moveType: 'PURCHASE_RETURN',
        reference: `REV/${bill.number}`,
        partnerId: bill.partnerId,
        billId: bill.id,
        note: `Reversal of ${bill.number}`,
      });
    }
    await reverseEntryLines(tx, original, {
      date,
      userId,
      reason: reason.trim(),
      billId: bill.id,
    });
    await tx.bill.update({
      where: { id: bill.id },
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
    action: 'BILL_REVERSE',
    entityType: 'Bill',
    entityId: bill.id,
    userId,
    reason: reason.trim(),
  });
}

export async function reversePayment(
  paymentId: string,
  companyId: string,
  userId: string,
  reason: string,
  reversalDate?: string,
) {
  if (!reason?.trim()) throw new Error('Reversal reason is required');
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, companyId },
    include: { entries: { include: { lines: true } } },
  });
  if (!payment) throw new Error('Payment not found');
  if (payment.status === 'CANCELLED' || payment.reversedAt) throw new Error('Payment already reversed');
  if (payment.status === 'DRAFT') throw new Error('Draft payment cannot be reversed');

  const date = reversalDate ? parseDateOnly(reversalDate) : parseDateOnly(new Date());
  await assertPeriodOpen(companyId, date);
  const original = payment.entries.find((e) => e.state === 'POSTED' && !e.isReversal);
  if (!original) throw new Error('Posted journal not found for payment');

  await prisma.$transaction(async (tx) => {
    await reverseEntryLines(tx, original, {
      date,
      userId,
      reason: reason.trim(),
      paymentId: payment.id,
    });
    if (payment.invoiceId) {
      const inv = await tx.invoice.findFirst({ where: { id: payment.invoiceId, companyId } });
      if (inv && inv.status !== 'CANCELLED') {
        const paid = round2(Math.max(0, inv.amountPaid - payment.amount));
        await tx.invoice.update({
          where: { id: inv.id },
          data: { amountPaid: paid, status: paid >= inv.total - 0.01 ? 'PAID' : 'POSTED' },
        });
      }
    }
    if (payment.billId) {
      const bill = await tx.bill.findFirst({ where: { id: payment.billId, companyId } });
      if (bill && bill.status !== 'CANCELLED') {
        const paid = round2(Math.max(0, bill.amountPaid - payment.amount));
        const payable = billPayableTotal(bill);
        await tx.bill.update({
          where: { id: bill.id },
          data: { amountPaid: paid, status: paid >= payable - 0.01 ? 'PAID' : 'POSTED' },
        });
      }
    }
    await tx.payment.update({
      where: { id: payment.id },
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
    action: 'PAYMENT_REVERSE',
    entityType: 'Payment',
    entityId: payment.id,
    userId,
    reason: reason.trim(),
  });
}

export async function reverseCreditNote(
  creditNoteId: string,
  companyId: string,
  userId: string,
  reason: string,
  reversalDate?: string,
) {
  if (!reason?.trim()) throw new Error('Reversal reason is required');
  const note = await prisma.creditNote.findFirst({
    where: { id: creditNoteId, companyId },
    include: { lines: { include: { product: true } }, entries: { include: { lines: true } } },
  });
  if (!note) throw new Error('Credit note not found');
  if (note.status === 'CANCELLED' || note.reversedAt) throw new Error('Credit note already reversed');
  if (note.status === 'DRAFT') throw new Error('Draft credit notes cannot be reversed');

  const date = reversalDate ? parseDateOnly(reversalDate) : parseDateOnly(new Date());
  await assertPeriodOpen(companyId, date);
  const original = note.entries.find((e) => e.state === 'POSTED' && !e.isReversal);
  if (!original) throw new Error('Posted journal not found for credit note');

  await prisma.$transaction(async (tx) => {
    if (note.type === 'SALES_RETURN' && note.restock) {
      for (const line of note.lines) {
        if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;
        await applyInventoryIssue(tx, {
          companyId,
          productId: line.productId,
          quantity: line.quantity,
          moveType: 'SALE',
          reference: `REV/${note.number}`,
          partnerId: note.partnerId,
          creditNoteId: note.id,
          note: `Reversal of ${note.number}`,
        });
      }
    }
    if (note.type === 'PURCHASE_RETURN') {
      for (const line of note.lines) {
        if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;
        const unitCost = line.unitCost > 0 ? line.unitCost : line.product.avgCost;
        await applyInventoryReceipt(tx, {
          companyId,
          productId: line.productId,
          quantity: line.quantity,
          unitCost,
          moveType: 'PURCHASE',
          reference: `REV/${note.number}`,
          partnerId: note.partnerId,
          creditNoteId: note.id,
          note: `Reversal of ${note.number}`,
        });
      }
    }
    await reverseEntryLines(tx, original, {
      date,
      userId,
      reason: reason.trim(),
      creditNoteId: note.id,
    });
    if (note.type === 'SALES_RETURN' && note.invoiceId) {
      const inv = await tx.invoice.findFirst({ where: { id: note.invoiceId, companyId } });
      if (inv && inv.status !== 'CANCELLED') {
        const paid = round2(Math.max(0, inv.amountPaid - note.total));
        await tx.invoice.update({
          where: { id: inv.id },
          data: { amountPaid: paid, status: paid >= inv.total - 0.01 ? 'PAID' : 'POSTED' },
        });
      }
    }
    if (note.type === 'PURCHASE_RETURN' && note.billId) {
      const bill = await tx.bill.findFirst({ where: { id: note.billId, companyId } });
      if (bill && bill.status !== 'CANCELLED') {
        const paid = round2(Math.max(0, bill.amountPaid - note.total));
        const payable = billPayableTotal(bill);
        await tx.bill.update({
          where: { id: bill.id },
          data: { amountPaid: paid, status: paid >= payable - 0.01 ? 'PAID' : 'POSTED' },
        });
      }
    }
    await tx.creditNote.update({
      where: { id: note.id },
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
    action: 'CREDIT_NOTE_REVERSE',
    entityType: 'CreditNote',
    entityId: note.id,
    userId,
    reason: reason.trim(),
  });
}
