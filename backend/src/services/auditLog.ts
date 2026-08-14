import { prisma } from '../lib/prisma.js';

export async function writeAudit(opts: {
  companyId: string;
  action: string;
  entityType: string;
  entityId: string;
  userId?: string | null;
  reason?: string | null;
  detail?: string | null;
}) {
  await prisma.accountingAudit.create({
    data: {
      companyId: opts.companyId,
      action: opts.action,
      entityType: opts.entityType,
      entityId: opts.entityId,
      userId: opts.userId ?? null,
      reason: opts.reason ?? null,
      detail: opts.detail ?? null,
    },
  });
}
