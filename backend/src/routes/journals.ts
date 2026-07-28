import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const journals = await prisma.journal.findMany({
    where: { companyId: req.user!.companyId },
    orderBy: { code: 'asc' },
    include: { _count: { select: { entries: true } } },
  });
  res.json(journals);
});

router.get('/:id/entries', async (req, res) => {
  const entries = await prisma.journalEntry.findMany({
    where: { journalId: req.params.id, companyId: req.user!.companyId },
    include: { lines: { include: { account: true, partner: true } } },
    orderBy: { date: 'desc' },
  });
  res.json(entries);
});

export default router;
