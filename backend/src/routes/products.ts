import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const products = await prisma.product.findMany({
    where: { companyId: req.user!.companyId, active: true },
    orderBy: { name: 'asc' },
  });
  res.json(products);
});

router.post('/', async (req, res) => {
  const body = z.object({
    name: z.string().min(1),
    sku: z.string().optional(),
    description: z.string().optional(),
    salePrice: z.number().default(0),
    purchasePrice: z.number().default(0),
    taxRate: z.number().default(0),
  }).parse(req.body);

  const product = await prisma.product.create({
    data: { ...body, companyId: req.user!.companyId },
  });
  res.status(201).json(product);
});

export default router;
