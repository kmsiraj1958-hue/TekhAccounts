import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createJournalVoucher,
  postJournalVoucher,
  reverseJournalVoucher,
} from '../services/journalVoucher.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

router.get('/', async (req, res) => {
  const journals = await prisma.journal.findMany({
    where: { companyId: req.user!.companyId },
    orderBy: { code: 'asc' },
    include: { _count: { select: { entries: true } } },
  });
  res.json(journals);
});

router.get('/entries', async (req, res) => {
  const entries = await prisma.journalEntry.findMany({
    where: {
      companyId: req.user!.companyId,
      invoiceId: null,
      billId: null,
      paymentId: null,
      creditNoteId: null,
      payslipId: null,
      productionId: null,
      fixedAssetId: null,
      depreciationEntryId: null,
      prepaidExpenseId: null,
      financingContractId: null,
    },
    include: { lines: { include: { account: true, partner: true } }, journal: true },
    orderBy: { date: 'desc' },
  });
  res.json(entries);
});

router.get('/:id/entries', async (req, res) => {
  const entries = await prisma.journalEntry.findMany({
    where: { journalId: req.params.id, companyId: req.user!.companyId },
    include: { lines: { include: { account: true, partner: true } } },
    orderBy: { date: 'desc' },
  });
  res.json(entries);
});

router.post('/vouchers', WRITE, async (req, res) => {
  try {
    const body = z.object({
      journalId: z.string().optional(),
      date: z.string(),
      reference: z.string().optional(),
      memo: z.string().optional(),
      lines: z.array(z.object({
        accountId: z.string(),
        partnerId: z.string().optional().nullable(),
        label: z.string().optional(),
        debit: z.number().min(0).default(0),
        credit: z.number().min(0).default(0),
      })).min(2),
    }).parse(req.body);
    const entry = await createJournalVoucher(req.user!.companyId, req.user!.userId, body);
    res.status(201).json(entry);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/vouchers/:id/post', WRITE, async (req, res) => {
  try {
    const entry = await postJournalVoucher(String(req.params.id), req.user!.companyId, req.user!.userId);
    res.json(entry);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

router.post('/vouchers/:id/reverse', WRITE, async (req, res) => {
  try {
    const body = z.object({ reason: z.string().min(1), date: z.string().optional() }).parse(req.body);
    const entry = await reverseJournalVoucher(
      String(req.params.id),
      req.user!.companyId,
      req.user!.userId,
      body.reason,
      body.date,
    );
    res.json(entry);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reverse failed' });
  }
});

export default router;
