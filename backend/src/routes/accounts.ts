import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const accounts = await prisma.account.findMany({
    where: { companyId: req.user!.companyId, active: true },
    orderBy: { code: 'asc' },
  });
  res.json(accounts);
});

router.post('/', async (req, res) => {
  const body = z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
    parentId: z.string().optional(),
    isReconcilable: z.boolean().optional(),
  }).parse(req.body);

  const account = await prisma.account.create({
    data: { ...body, companyId: req.user!.companyId },
  });
  res.status(201).json(account);
});

export default router;
