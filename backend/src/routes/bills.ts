import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { calcLineTotals } from '../services/totals.js';
import { postBill } from '../services/accounting.js';

const router = Router();
router.use(requireAuth);

const lineSchema = z.object({
  productId: z.string().optional(),
  description: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().min(0),
  taxRate: z.number().min(0).default(0),
});

router.get('/', async (req, res) => {
  const bills = await prisma.bill.findMany({
    where: { companyId: req.user!.companyId },
    include: { partner: true },
    orderBy: { billDate: 'desc' },
  });
  res.json(bills);
});

router.get('/:id', async (req, res) => {
  const bill = await prisma.bill.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
    include: { partner: true, lines: { include: { product: true } } },
  });
  if (!bill) return res.status(404).json({ error: 'Not found' });
  res.json(bill);
});

router.post('/', async (req, res) => {
  const body = z.object({
    partnerId: z.string(),
    billDate: z.string(),
    dueDate: z.string().optional(),
    notes: z.string().optional(),
    lines: z.array(lineSchema).min(1),
  }).parse(req.body);

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.user!.companyId } });
  const number = `${company.billPrefix}${String(company.nextBillNumber).padStart(5, '0')}`;

  let subtotal = 0;
  let taxAmount = 0;
  const lineData = body.lines.map((line) => {
    const calc = calcLineTotals(line.quantity, line.unitPrice, line.taxRate);
    subtotal += calc.subtotal;
    taxAmount += calc.taxAmount;
    return { ...line, taxAmount: calc.taxAmount, lineTotal: calc.lineTotal };
  });
  subtotal = Math.round(subtotal * 100) / 100;
  taxAmount = Math.round(taxAmount * 100) / 100;

  const bill = await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: company.id },
      data: { nextBillNumber: company.nextBillNumber + 1 },
    });
    return tx.bill.create({
      data: {
        companyId: company.id,
        partnerId: body.partnerId,
        number,
        billDate: new Date(body.billDate),
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        notes: body.notes,
        subtotal,
        taxAmount,
        total: Math.round((subtotal + taxAmount) * 100) / 100,
        lines: { create: lineData },
      },
      include: { partner: true, lines: true },
    });
  });

  res.status(201).json(bill);
});

router.post('/:id/post', async (req, res) => {
  try {
    await postBill(req.params.id, req.user!.companyId);
    const bill = await prisma.bill.findUnique({
      where: { id: req.params.id },
      include: { partner: true, lines: true },
    });
    res.json(bill);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

export default router;
