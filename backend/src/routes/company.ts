import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const company = await prisma.company.findUnique({ where: { id: req.user!.companyId } });
  res.json(company);
});

router.patch('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  const body = z.object({
    name: z.string().optional(),
    legalName: z.string().optional(),
    ntn: z.string().optional(),
    strn: z.string().optional(),
    address: z.string().optional(),
    city: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
    website: z.string().optional(),
    bankName: z.string().optional(),
    bankAccount: z.string().optional(),
    bankIban: z.string().optional(),
    paymentTerms: z.string().optional(),
    invoiceFooter: z.string().optional(),
    primaryColor: z.string().optional(),
    accentColor: z.string().optional(),
    logoUrl: z.string().optional(),
  }).parse(req.body);

  const company = await prisma.company.update({
    where: { id: req.user!.companyId },
    data: body,
  });
  res.json(company);
});

export default router;
