import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const companyId = req.user!.companyId;

  const [invoices, bills, partners, payments, entries] = await Promise.all([
    prisma.invoice.groupBy({
      by: ['status'],
      where: { companyId },
      _count: true,
      _sum: { total: true },
    }),
    prisma.bill.groupBy({
      by: ['status'],
      where: { companyId },
      _count: true,
      _sum: { total: true },
    }),
    prisma.partner.count({ where: { companyId, active: true } }),
    prisma.payment.aggregate({
      where: { companyId, type: 'INBOUND' },
      _sum: { amount: true },
    }),
    prisma.journalEntry.count({ where: { companyId, state: 'POSTED' } }),
  ]);

  const receivable = await prisma.invoice.aggregate({
    where: { companyId, status: { in: ['POSTED'] } },
    _sum: { total: true, amountPaid: true },
  });

  const payable = await prisma.bill.aggregate({
    where: { companyId, status: { in: ['POSTED'] } },
    _sum: { total: true, amountPaid: true },
  });

  res.json({
    invoices,
    bills,
    partners,
    totalReceived: payments._sum.amount || 0,
    journalEntries: entries,
    receivable: (receivable._sum.total || 0) - (receivable._sum.amountPaid || 0),
    payable: (payable._sum.total || 0) - (payable._sum.amountPaid || 0),
  });
});

export default router;
