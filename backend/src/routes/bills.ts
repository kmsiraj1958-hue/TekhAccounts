import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { calcLineTotals } from '../services/totals.js';
import { postBill } from '../services/accounting.js';
import { generateBillPdf } from '../services/documentPdf.js';
import { parseDateOnly } from '../services/paymentTerms.js';
import { requirePartner, requireProduct } from '../services/tenant.js';
import { nextDocumentNumber } from '../services/documentNumbers.js';
import { reverseBill } from '../services/reversal.js';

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

router.post('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
  const body = z.object({
    partnerId: z.string(),
    billDate: z.string(),
    dueDate: z.string().optional(),
    notes: z.string().optional(),
    reference: z.string().optional(),
    landedCost: z.number().min(0).default(0),
    lines: z.array(lineSchema).min(1),
  }).parse(req.body);

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.user!.companyId } });
  await requirePartner(company.id, body.partnerId);
  for (const line of body.lines) {
    if (line.productId) await requireProduct(company.id, line.productId);
  }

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
    const number = await nextDocumentNumber(tx, company.id, 'bill');
    return tx.bill.create({
      data: {
        companyId: company.id,
        partnerId: body.partnerId,
        number,
        billDate: parseDateOnly(body.billDate),
        dueDate: body.dueDate ? parseDateOnly(body.dueDate) : null,
        notes: body.notes,
        reference: body.reference,
        landedCost: body.landedCost || 0,
        subtotal,
        taxAmount,
        total: Math.round((subtotal + taxAmount) * 100) / 100,
        createdBy: req.user!.userId,
        lines: { create: lineData },
      },
      include: { partner: true, lines: true },
    });
  });

  res.status(201).json(bill);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/:id/post', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    await postBill(req.params.id, req.user!.companyId, req.user!.userId);
    const bill = await prisma.bill.findUnique({
      where: { id: req.params.id },
      include: { partner: true, lines: true },
    });
    res.json(bill);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

router.post('/:id/reverse', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z.object({ reason: z.string().min(1), date: z.string().optional() }).parse(req.body);
    await reverseBill(String(req.params.id), req.user!.companyId, req.user!.userId, body.reason, body.date);
    const bill = await prisma.bill.findFirst({
      where: { id: String(req.params.id), companyId: req.user!.companyId },
      include: { partner: true, lines: true },
    });
    res.json(bill);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reverse failed' });
  }
});

router.get('/:id/pdf', async (req, res) => {
  try {
    const pdf = await generateBillPdf(req.user!.companyId, req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="bill-${req.params.id}.pdf"`);
    res.send(pdf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'PDF failed' });
  }
});

export default router;
