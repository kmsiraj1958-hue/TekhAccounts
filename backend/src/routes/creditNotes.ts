import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { calcLineTotals } from '../services/totals.js';
import { postCreditNote } from '../services/accounting.js';
import { parseDateOnly } from '../services/paymentTerms.js';
import { requireBill, requireInvoice, requirePartner, requireProduct } from '../services/tenant.js';
import { nextDocumentNumber } from '../services/documentNumbers.js';
import { reverseCreditNote } from '../services/reversal.js';

const router = Router();
router.use(requireAuth);

const lineSchema = z.object({
  productId: z.string().optional(),
  description: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().min(0),
  unitCost: z.number().min(0).default(0),
  taxRate: z.number().min(0).default(0),
});

router.get('/', async (req, res) => {
  const notes = await prisma.creditNote.findMany({
    where: { companyId: req.user!.companyId },
    include: { partner: true },
    orderBy: { noteDate: 'desc' },
  });
  res.json(notes);
});

router.get('/:id', async (req, res) => {
  const note = await prisma.creditNote.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
    include: { partner: true, lines: { include: { product: true } } },
  });
  if (!note) return res.status(404).json({ error: 'Not found' });
  res.json(note);
});

router.post('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
  const body = z
    .object({
      partnerId: z.string(),
      type: z.enum(['SALES_RETURN', 'PURCHASE_RETURN']),
      noteDate: z.string(),
      restock: z.boolean().default(true),
      invoiceId: z.string().optional(),
      billId: z.string().optional(),
      notes: z.string().optional(),
      lines: z.array(lineSchema).min(1),
    })
    .parse(req.body);

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.user!.companyId } });
  await requirePartner(company.id, body.partnerId);
  if (body.type === 'SALES_RETURN') {
    if (!body.invoiceId) return res.status(400).json({ error: 'Sales credit note must link to a customer invoice' });
    const inv = await requireInvoice(company.id, body.invoiceId);
    if (inv.partnerId !== body.partnerId) return res.status(400).json({ error: 'Invoice does not belong to this customer' });
  } else {
    if (!body.billId) return res.status(400).json({ error: 'Purchase credit note must link to a vendor bill' });
    const bill = await requireBill(company.id, body.billId);
    if (bill.partnerId !== body.partnerId) return res.status(400).json({ error: 'Bill does not belong to this vendor' });
  }
  for (const line of body.lines) {
    if (line.productId) await requireProduct(company.id, line.productId);
  }

  let subtotal = 0;
  let taxAmount = 0;
  const lineData = body.lines.map((line) => {
    const calc = calcLineTotals(line.quantity, line.unitPrice, line.taxRate);
    subtotal += calc.subtotal;
    taxAmount += calc.taxAmount;
    return {
      productId: line.productId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost,
      taxRate: line.taxRate,
      taxAmount: calc.taxAmount,
      lineTotal: calc.lineTotal,
    };
  });
  subtotal = Math.round(subtotal * 100) / 100;
  taxAmount = Math.round(taxAmount * 100) / 100;

  const note = await prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, company.id, 'creditNote');
    return tx.creditNote.create({
      data: {
        companyId: company.id,
        partnerId: body.partnerId,
        type: body.type,
        number,
        noteDate: parseDateOnly(body.noteDate),
        restock: body.restock,
        invoiceId: body.invoiceId,
        billId: body.billId,
        notes: body.notes,
        subtotal,
        taxAmount,
        total: Math.round((subtotal + taxAmount) * 100) / 100,
        createdBy: req.user!.userId,
        lines: { create: lineData },
      },
      include: { partner: true, lines: true },
    });
  });

  res.status(201).json(note);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/:id/post', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    await postCreditNote(req.params.id, req.user!.companyId, req.user!.userId);
    const note = await prisma.creditNote.findUnique({
      where: { id: req.params.id },
      include: { partner: true, lines: true },
    });
    res.json(note);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

router.post('/:id/reverse', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z.object({ reason: z.string().min(1), date: z.string().optional() }).parse(req.body);
    await reverseCreditNote(String(req.params.id), req.user!.companyId, req.user!.userId, body.reason, body.date);
    const note = await prisma.creditNote.findFirst({
      where: { id: String(req.params.id), companyId: req.user!.companyId },
      include: { partner: true, lines: true },
    });
    res.json(note);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reverse failed' });
  }
});

export default router;
