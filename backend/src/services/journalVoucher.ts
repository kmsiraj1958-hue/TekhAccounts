import { prisma } from '../lib/prisma.js';
import { round2 } from './totals.js';
import { parseDateOnly } from './dates.js';
import { assertPeriodOpen } from './periodLock.js';
import { requireAccount, requireJournal, requirePartner } from './tenant.js';
import { nextDocumentNumber } from './documentNumbers.js';
import { writeAudit } from './auditLog.js';

function assertBalanced(lines: { debit: number; credit: number }[]) {
  const d = round2(lines.reduce((s, l) => s + l.debit, 0));
  const c = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) > 0.01) {
    throw new Error(`Unbalanced journal: debit ${d} != credit ${c}`);
  }
  if (d < 0.01) throw new Error('Journal has no value');
}

export async function createJournalVoucher(
  companyId: string,
  userId: string,
  data: {
    journalId?: string;
    date: string;
    reference?: string;
    memo?: string;
    lines: Array<{ accountId: string; partnerId?: string | null; label?: string; debit: number; credit: number }>;
  },
) {
  const date = parseDateOnly(data.date);
  await assertPeriodOpen(companyId, date);
  if (!data.lines?.length) throw new Error('Journal must have lines');

  const journal = data.journalId
    ? await requireJournal(companyId, data.journalId)
    : await prisma.journal.findFirst({ where: { companyId, code: 'MISC' } });
  if (!journal) throw new Error('Journal not found');

  const lines: Array<{ accountId: string; partnerId: string | null; label: string; debit: number; credit: number }> = [];
  for (const line of data.lines) {
    const debit = round2(line.debit || 0);
    const credit = round2(line.credit || 0);
    if (debit < 0 || credit < 0) throw new Error('Debit/credit cannot be negative');
    if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
      throw new Error('Each line must have either debit or credit, not both or neither');
    }
    await requireAccount(companyId, line.accountId);
    if (line.partnerId) await requirePartner(companyId, line.partnerId);
    lines.push({
      accountId: line.accountId,
      partnerId: line.partnerId || null,
      label: line.label || data.memo || 'Journal',
      debit,
      credit,
    });
  }
  assertBalanced(lines);

  return prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, companyId, 'journal');
    return tx.journalEntry.create({
      data: {
        companyId,
        journalId: journal.id,
        number,
        date,
        reference: data.reference || number,
        memo: data.memo || null,
        state: 'DRAFT',
        createdBy: userId,
        lines: { create: lines },
      },
      include: { lines: { include: { account: true, partner: true } }, journal: true },
    });
  });
}

export async function postJournalVoucher(entryId: string, companyId: string, userId: string) {
  const entry = await prisma.journalEntry.findFirst({
    where: { id: entryId, companyId },
    include: { lines: true },
  });
  if (!entry) throw new Error('Journal entry not found');
  if (entry.state === 'POSTED') throw new Error('Journal is already posted');
  if (entry.state !== 'DRAFT') throw new Error('Only draft journals can be posted');
  if (entry.invoiceId || entry.billId || entry.paymentId || entry.creditNoteId) {
    throw new Error('Source-document journals cannot be posted from this screen');
  }
  await assertPeriodOpen(companyId, entry.date);
  assertBalanced(entry.lines);

  const posted = await prisma.journalEntry.update({
    where: { id: entry.id },
    data: { state: 'POSTED', postedBy: userId, postedAt: new Date() },
    include: { lines: { include: { account: true, partner: true } }, journal: true },
  });
  await writeAudit({
    companyId,
    action: 'JOURNAL_POST',
    entityType: 'JournalEntry',
    entityId: posted.id,
    userId,
    detail: posted.number || posted.reference,
  });
  return posted;
}

export async function reverseJournalVoucher(
  entryId: string,
  companyId: string,
  userId: string,
  reason: string,
  reversalDate?: string,
) {
  if (!reason?.trim()) throw new Error('Reversal reason is required');
  const original = await prisma.journalEntry.findFirst({
    where: { id: entryId, companyId },
    include: { lines: true },
  });
  if (!original) throw new Error('Journal entry not found');
  if (original.state !== 'POSTED') throw new Error('Only posted journals can be reversed');
  if (original.reversedAt) throw new Error('Journal already reversed');
  if (original.isReversal) throw new Error('Cannot reverse a reversal entry');

  const date = reversalDate ? parseDateOnly(reversalDate) : parseDateOnly(new Date());
  await assertPeriodOpen(companyId, date);

  const lines = original.lines.map((l) => ({
    accountId: l.accountId,
    partnerId: l.partnerId,
    label: `Reversal: ${l.label}`,
    debit: l.credit,
    credit: l.debit,
  }));
  assertBalanced(lines);

  const reversal = await prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, companyId, 'journal');
    const rev = await tx.journalEntry.create({
      data: {
        companyId,
        journalId: original.journalId,
        number,
        date,
        reference: `REV/${original.number || original.reference || original.id.slice(0, 8)}`,
        memo: reason.trim(),
        state: 'POSTED',
        createdBy: userId,
        postedBy: userId,
        postedAt: new Date(),
        isReversal: true,
        reversalOfId: original.id,
        reversalReason: reason.trim(),
        invoiceId: original.invoiceId,
        billId: original.billId,
        paymentId: original.paymentId,
        creditNoteId: original.creditNoteId,
        lines: { create: lines },
      },
      include: { lines: { include: { account: true, partner: true } }, journal: true },
    });
    await tx.journalEntry.update({
      where: { id: original.id },
      data: { reversedAt: new Date(), reversedBy: userId, reversalReason: reason.trim() },
    });
    return rev;
  });

  await writeAudit({
    companyId,
    action: 'JOURNAL_REVERSE',
    entityType: 'JournalEntry',
    entityId: original.id,
    userId,
    reason: reason.trim(),
    detail: reversal.number || reversal.id,
  });
  return reversal;
}
