import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { calcLineTotals } from '../services/totals.js';
import { postInvoice } from '../services/accounting.js';
import { generateInvoicePdf } from '../services/invoicePdf.js';
import {
  calculateDueDate,
  parseDateOnly,
  resolvePaymentTermCode,
  toDateInputValue,
} from '../services/paymentTerms.js';
import { requirePartner, requireProduct } from '../services/tenant.js';
import { nextDocumentNumber } from '../services/documentNumbers.js';
import { reverseInvoice } from '../services/reversal.js';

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

router.post('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
  const body = z.object({
    partnerId: z.string(),
    invoiceDate: z.string(),
    dueDate: z.string().optional(),
    notes: z.string().optional(),
    terms: z.string().optional(),
    paymentTerm: z.string().optional(), // DUE_ON_RECEIPT | NET_7 | ... | CUSTOM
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
  const total = Math.round((subtotal + taxAmount) * 100) / 100;

  const termSource = body.paymentTerm || body.terms || company.paymentTerms || 'NET_30';
  const { dueDate, termLabel } = calculateDueDate(body.invoiceDate, termSource, body.dueDate);
  const invoiceDate = parseDateOnly(body.invoiceDate);

  const invoice = await prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, company.id, 'invoice');
    return tx.invoice.create({
      data: {
        companyId: company.id,
        partnerId: body.partnerId,
        number,
        invoiceDate,
        dueDate,
        notes: body.notes,
        terms: termLabel,
        subtotal,
        taxAmount,
        total,
        createdBy: req.user!.userId,
        lines: { create: lineData },
      },
      include: { partner: true, lines: { include: { product: true } }, company: true },
    });
  });

  res.status(201).json(invoice);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

/** Recalculate due dates from payment terms for draft (or all) invoices — keeps AR aging accurate. */
router.post('/repair-due-dates', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  const onlyDraft = req.body?.onlyDraft !== false;
  const invoices = await prisma.invoice.findMany({
    where: {
      companyId: req.user!.companyId,
      ...(onlyDraft ? { status: 'DRAFT' } : {}),
    },
  });

  let updated = 0;
  for (const inv of invoices) {
    const term = resolvePaymentTermCode(inv.terms);
    // Free-form custom with no day count: keep stored due date
    if (term.code === 'CUSTOM' && term.days == null) continue;
    const { dueDate, termLabel } = calculateDueDate(
      inv.invoiceDate,
      inv.terms || 'NET_30',
      null,
    );
    const sameDay =
      inv.dueDate &&
      toDateInputValue(parseDateOnly(inv.dueDate)) === toDateInputValue(dueDate);
    const sameTerms = inv.terms === termLabel;
    if (sameDay && sameTerms) continue;
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { dueDate, terms: termLabel },
    });
    updated += 1;
  }

  res.json({ scanned: invoices.length, updated });
});

router.post('/:id/post', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    await postInvoice(req.params.id, req.user!.companyId, req.user!.userId);
    const invoice = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: { partner: true, lines: true },
    });
    res.json(invoice);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

router.post('/:id/reverse', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z.object({ reason: z.string().min(1), date: z.string().optional() }).parse(req.body);
    await reverseInvoice(String(req.params.id), req.user!.companyId, req.user!.userId, body.reason, body.date);
    const invoice = await prisma.invoice.findFirst({
      where: { id: String(req.params.id), companyId: req.user!.companyId },
      include: { partner: true, lines: true },
    });
    res.json(invoice);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reverse failed' });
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
