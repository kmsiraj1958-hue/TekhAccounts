import { prisma } from '../lib/prisma.js';
import { periodKeyFromDate } from './dates.js';
import { writeAudit } from './auditLog.js';

export class PeriodClosedError extends Error {
  constructor(periodKey: string) {
    super(`Accounting period ${periodKey} is closed`);
    this.name = 'PeriodClosedError';
  }
}

export async function assertPeriodOpen(companyId: string, date: Date) {
  const periodKey = periodKeyFromDate(date);
  const row = await prisma.accountingPeriod.findUnique({
    where: { companyId_periodKey: { companyId, periodKey } },
  });
  if (row?.status === 'CLOSED') {
    throw new PeriodClosedError(periodKey);
  }
}

export async function listPeriods(companyId: string) {
  return prisma.accountingPeriod.findMany({
    where: { companyId },
    include: { reopenLogs: { orderBy: { reopenedAt: 'desc' }, take: 5 } },
    orderBy: { periodKey: 'desc' },
  });
}

export async function closePeriod(companyId: string, periodKey: string, userId: string) {
  if (!/^\d{4}-\d{2}$/.test(periodKey)) throw new Error('Period must be YYYY-MM');
  const existing = await prisma.accountingPeriod.findUnique({
    where: { companyId_periodKey: { companyId, periodKey } },
  });
  if (existing?.status === 'CLOSED') throw new Error(`Period ${periodKey} is already closed`);
  const row = existing
    ? await prisma.accountingPeriod.update({
        where: { id: existing.id },
        data: { status: 'CLOSED', closedBy: userId, closedAt: new Date() },
      })
    : await prisma.accountingPeriod.create({
        data: {
          companyId,
          periodKey,
          status: 'CLOSED',
          closedBy: userId,
          closedAt: new Date(),
        },
      });
  await writeAudit({
    companyId,
    action: 'PERIOD_CLOSE',
    entityType: 'AccountingPeriod',
    entityId: row.id,
    userId,
    detail: periodKey,
  });
  return row;
}

export async function reopenPeriod(companyId: string, periodKey: string, userId: string, reason: string) {
  if (!reason?.trim()) throw new Error('Reopen reason is required');
  const existing = await prisma.accountingPeriod.findUnique({
    where: { companyId_periodKey: { companyId, periodKey } },
  });
  if (!existing || existing.status !== 'CLOSED') {
    throw new Error(`Period ${periodKey} is not closed`);
  }
  const row = await prisma.$transaction(async (tx) => {
    const updated = await tx.accountingPeriod.update({
      where: { id: existing.id },
      data: { status: 'OPEN' },
    });
    await tx.periodReopenLog.create({
      data: {
        periodId: existing.id,
        companyId,
        reopenedBy: userId,
        reason: reason.trim(),
      },
    });
    return updated;
  });
  await writeAudit({
    companyId,
    action: 'PERIOD_REOPEN',
    entityType: 'AccountingPeriod',
    entityId: row.id,
    userId,
    reason: reason.trim(),
    detail: periodKey,
  });
  return prisma.accountingPeriod.findUniqueOrThrow({
    where: { id: row.id },
    include: { reopenLogs: { orderBy: { reopenedAt: 'desc' } } },
  });
}
