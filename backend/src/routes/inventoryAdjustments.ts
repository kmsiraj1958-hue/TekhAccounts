import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createInventoryAdjustment,
  postInventoryAdjustment,
  reverseInventoryAdjustment,
} from '../services/inventoryAdjustment.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

router.get('/', async (req, res) => {
  const rows = await prisma.inventoryAdjustment.findMany({
    where: { companyId: req.user!.companyId },
    include: { product: true },
    orderBy: { adjustmentDate: 'desc' },
  });
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const row = await prisma.inventoryAdjustment.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
    include: { product: true },
  });
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(row);
});

router.post('/', WRITE, async (req, res) => {
  try {
    const body = z.object({
      productId: z.string(),
      adjustmentDate: z.string(),
      quantity: z.number().refine((n) => n !== 0, 'Quantity cannot be zero'),
      unitCost: z.number().min(0).optional(),
      reason: z.string().min(1),
      notes: z.string().optional(),
    }).parse(req.body);
    const created = await createInventoryAdjustment(req.user!.companyId, req.user!.userId, body);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/:id/post', WRITE, async (req, res) => {
  try {
    const posted = await postInventoryAdjustment(req.params.id, req.user!.companyId, req.user!.userId);
    res.json(posted);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Post failed' });
  }
});

router.post('/:id/reverse', WRITE, async (req, res) => {
  try {
    const body = z.object({ reason: z.string().min(1), date: z.string().optional() }).parse(req.body);
    const reversed = await reverseInventoryAdjustment(
      req.params.id,
      req.user!.companyId,
      req.user!.userId,
      body.reason,
      body.date,
    );
    res.json(reversed);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reverse failed' });
  }
});

export default router;
