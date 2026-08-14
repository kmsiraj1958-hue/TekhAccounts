import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const partners = await prisma.partner.findMany({
    where: { companyId: req.user!.companyId },
    orderBy: { name: 'asc' },
  });
  res.json(partners);
});

router.post('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  const body = z.object({
    name: z.string().min(1),
    type: z.enum(['CUSTOMER', 'VENDOR', 'BOTH']).default('CUSTOMER'),
    email: z.string().optional(),
    phone: z.string().optional(),
    ntnCnic: z.string().optional(),
    address: z.string().optional(),
    city: z.string().optional(),
  }).parse(req.body);

  const partner = await prisma.partner.create({
    data: { ...body, companyId: req.user!.companyId },
  });
  res.status(201).json(partner);
});

export default router;
