import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { requireAccount } from '../services/tenant.js';
import { ensureExtendedAccounts } from '../services/accounting.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  await ensureExtendedAccounts(req.user!.companyId);
  const accounts = await prisma.account.findMany({
    where: { companyId: req.user!.companyId, active: true },
    orderBy: { code: 'asc' },
  });
  res.json(accounts);
});

router.post('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z.object({
      code: z.string().min(1),
      name: z.string().min(1),
      type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
      parentId: z.string().optional(),
      isReconcilable: z.boolean().optional(),
    }).parse(req.body);

    if (body.parentId) await requireAccount(req.user!.companyId, body.parentId);

    const account = await prisma.account.create({
      data: { ...body, companyId: req.user!.companyId },
    });
    res.status(201).json(account);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

export default router;
