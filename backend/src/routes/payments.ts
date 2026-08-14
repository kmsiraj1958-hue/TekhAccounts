import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { registerPayment } from '../services/accounting.js';
import { generateReceiptPdf } from '../services/documentPdf.js';
import { reversePayment } from '../services/reversal.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

router.get('/', async (req, res) => {
  const payments = await prisma.payment.findMany({
    where: { companyId: req.user!.companyId },
    include: { partner: true },
    orderBy: { date: 'desc' },
  });
  res.json(payments);
});

router.post('/', WRITE, async (req, res) => {
  try {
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

    const payment = await registerPayment(req.user!.companyId, body, req.user!.userId);
    res.status(201).json(payment);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Payment failed' });
  }
});

router.post('/:id/reverse', WRITE, async (req, res) => {
  try {
    const body = z.object({ reason: z.string().min(1), date: z.string().optional() }).parse(req.body);
    await reversePayment(String(req.params.id), req.user!.companyId, req.user!.userId, body.reason, body.date);
    const payment = await prisma.payment.findFirst({
      where: { id: String(req.params.id), companyId: req.user!.companyId },
      include: { partner: true },
    });
    res.json(payment);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reverse failed' });
  }
});

router.get('/:id/pdf', async (req, res) => {
  try {
    const pdf = await generateReceiptPdf(req.user!.companyId, req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${req.params.id}.pdf"`);
    res.send(pdf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'PDF failed' });
  }
});

export default router;
