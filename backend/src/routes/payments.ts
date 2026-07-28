import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { registerPayment } from '../services/accounting.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const payments = await prisma.payment.findMany({
    where: { companyId: req.user!.companyId },
    include: { partner: true },
    orderBy: { date: 'desc' },
  });
  res.json(payments);
});

router.post('/', async (req, res) => {
  const body = z.object({
    partnerId: z.string(),
    type: z.enum(['INBOUND', 'OUTBOUND']),
    amount: z.number().positive(),
    date: z.string(),
    method: z.string().default('bank'),
    reference: z.string().optional(),
    memo: z.string().optional(),
    invoiceId: z.string().optional(),
    billId: z.string().optional(),
  }).parse(req.body);

  const payment = await prisma.payment.create({
    data: {
      ...body,
      companyId: req.user!.companyId,
      date: new Date(body.date),
      status: 'POSTED',
    },
    include: { partner: true },
  });

  try {
    await registerPayment(payment.id, req.user!.companyId);
  } catch (err) {
    await prisma.payment.delete({ where: { id: payment.id } });
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Payment failed' });
  }

  res.status(201).json(payment);
});

export default router;
