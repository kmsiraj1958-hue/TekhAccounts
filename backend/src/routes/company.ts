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

router.patch('/', requireRole('ADMIN'), async (req, res) => {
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
    timezone: z.string().optional(),
    currency: z.string().optional(),
    currencySymbol: z.string().optional(),
    dateFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).optional(),
    fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
  }).parse(req.body);

  const current = await prisma.company.findUniqueOrThrow({ where: { id: req.user!.companyId } });
  if (body.currency && body.currency !== current.currency) {
    const posted = await prisma.journalEntry.count({
      where: { companyId: req.user!.companyId, state: 'POSTED' },
    });
    if (posted > 0) {
      return res.status(400).json({
        error:
          'Base currency is locked after posted financial history. Historical amounts are not converted. Create a new company to use a different base currency.',
      });
    }
  }

  const company = await prisma.company.update({
    where: { id: req.user!.companyId },
    data: body,
  });
  res.json(company);
});

export default router;
