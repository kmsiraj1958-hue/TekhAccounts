import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { calcLineTotals } from '../services/totals.js';
import { postInvoice } from '../services/accounting.js';
import { generateInvoicePdf } from '../services/invoicePdf.js';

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
  const invoices = await prisma.invoice.findMany({
    where: { companyId: req.user!.companyId },
    include: { partner: true },
    orderBy: { invoiceDate: 'desc' },
  });
  res.json(invoices);
});

router.get('/:id', async (req, res) => {
  const invoice = await prisma.invoice.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
    include: { partner: true, lines: { include: { product: true } }, company: true },
  });
  if (!invoice) return res.status(404).json({ error: 'Not found' });
  res.json(invoice);
});

router.post('/', async (req, res) => {
  const body = z.object({
    partnerId: z.string(),
    invoiceDate: z.string(),
    dueDate: z.string().optional(),
    notes: z.string().optional(),
    terms: z.string().optional(),
    lines: z.array(lineSchema).min(1),
  }).parse(req.body);

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.user!.companyId } });
  const number = `${company.invoicePrefix}${String(company.nextInvoiceNumber).padStart(5, '0')}`;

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
  const total = Math.round((subtotal + taxAmount) * 100) / 100;

  const invoice = await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: company.id },
      data: { nextInvoiceNumber: company.nextInvoiceNumber + 1 },
    });
    return tx.invoice.create({
      data: {
        companyId: company.id,
        partnerId: body.partnerId,
        number,
        invoiceDate: new Date(body.invoiceDate),
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        notes: body.notes,
        terms: body.terms,
        subtotal,
        taxAmount,
        total,
        lines: { create: lineData },
      },
      include: { partner: true, lines: { include: { product: true } }, company: true },
    });
  });

  res.status(201).json(invoice);
});

router.post('/:id/post', async (req, res) => {
  try {
    await postInvoice(req.params.id, req.user!.companyId);
    const invoice = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: { partner: true, lines: true },
    });
    res.json(invoice);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

router.get('/:id/pdf', async (req, res) => {
  try {
    const pdf = await generateInvoicePdf(req.user!.companyId, req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="invoice-${req.params.id}.pdf"`);
    res.send(pdf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'PDF failed' });
  }
});

export default router;
