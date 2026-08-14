import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { completeProduction } from '../services/production.js';
import { round2 } from '../services/totals.js';

const router = Router();
router.use(requireAuth);

const bomLineSchema = z.object({
  componentId: z.string(),
  quantity: z.number().positive(),
  uom: z.string().default('Unit'),
});

router.get('/boms', async (req, res) => {
  const boms = await prisma.bom.findMany({
    where: { companyId: req.user!.companyId },
    include: {
      product: true,
      lines: { include: { component: true }, orderBy: { component: { name: 'asc' } } },
    },
    orderBy: { product: { name: 'asc' } },
  });
  res.json(boms);
});

router.get('/boms/:productId', async (req, res) => {
  const bom = await prisma.bom.findFirst({
    where: { companyId: req.user!.companyId, productId: req.params.productId },
    include: {
      product: true,
      lines: { include: { component: true } },
    },
  });
  if (!bom) return res.status(404).json({ error: 'BOM not found' });
  res.json(bom);
});

router.post('/boms', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  const body = z
    .object({
      productId: z.string(),
      name: z.string().optional().nullable(),
      lines: z.array(bomLineSchema).min(1),
    })
    .parse(req.body);

  const companyId = req.user!.companyId;
  const fg = await prisma.product.findFirst({
    where: { id: body.productId, companyId, itemType: 'INVENTORY' },
  });
  if (!fg) return res.status(400).json({ error: 'Finished product must be an inventory item' });

  for (const line of body.lines) {
    if (line.componentId === body.productId) {
      return res.status(400).json({ error: 'Finished product cannot be its own component' });
    }
    const comp = await prisma.product.findFirst({
      where: { id: line.componentId, companyId, itemType: 'INVENTORY' },
    });
    if (!comp) return res.status(400).json({ error: 'All components must be inventory items' });
  }

  const bom = await prisma.$transaction(async (tx) => {
    await tx.bomLine.deleteMany({
      where: { bom: { companyId, productId: body.productId } },
    });
    const existing = await tx.bom.findFirst({ where: { companyId, productId: body.productId } });
    if (existing) {
      await tx.bom.update({
        where: { id: existing.id },
        data: { name: body.name ?? existing.name, active: true },
      });
      await tx.bomLine.createMany({
        data: body.lines.map((l) => ({
          bomId: existing.id,
          componentId: l.componentId,
          quantity: l.quantity,
          uom: l.uom || 'Unit',
        })),
      });
      return tx.bom.findUniqueOrThrow({
        where: { id: existing.id },
        include: { product: true, lines: { include: { component: true } } },
      });
    }
    return tx.bom.create({
      data: {
        companyId,
        productId: body.productId,
        name: body.name ?? `${fg.name} BOM`,
        lines: {
          create: body.lines.map((l) => ({
            componentId: l.componentId,
            quantity: l.quantity,
            uom: l.uom || 'Unit',
          })),
        },
      },
      include: { product: true, lines: { include: { component: true } } },
    });
  });

  res.status(201).json(bom);
});

router.get('/orders', async (req, res) => {
  const orders = await prisma.productionOrder.findMany({
    where: { companyId: req.user!.companyId },
    include: {
      product: true,
      components: { include: { product: true } },
    },
    orderBy: { productionDate: 'desc' },
  });
  res.json(orders);
});

router.post('/orders', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  const body = z
    .object({
      productId: z.string(),
      productionDate: z.string(),
      quantity: z.number().positive(),
      directCost: z.number().min(0).default(0),
      outsourcingCost: z.number().min(0).default(0),
      notes: z.string().optional().nullable(),
      components: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.number().positive(),
          }),
        )
        .optional(),
    })
    .parse(req.body);

  const companyId = req.user!.companyId;
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  const fg = await prisma.product.findFirst({
    where: { id: body.productId, companyId, itemType: 'INVENTORY' },
  });
  if (!fg) return res.status(400).json({ error: 'Finished product must be inventory' });

  let componentRows = body.components || [];
  if (!componentRows.length) {
    const bom = await prisma.bom.findFirst({
      where: { companyId, productId: body.productId, active: true },
      include: { lines: true },
    });
    if (!bom?.lines.length) {
      return res.status(400).json({ error: 'Provide components or create a BOM for this product' });
    }
    componentRows = bom.lines.map((l) => ({
      productId: l.componentId,
      quantity: round2(l.quantity * body.quantity),
    }));
  }

  const number = `${company.productionPrefix}${String(company.nextProductionNumber).padStart(5, '0')}`;

  const order = await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: companyId },
      data: { nextProductionNumber: company.nextProductionNumber + 1 },
    });
    return tx.productionOrder.create({
      data: {
        companyId,
        number,
        productionDate: new Date(body.productionDate),
        productId: body.productId,
        quantity: body.quantity,
        directCost: body.directCost || 0,
        outsourcingCost: body.outsourcingCost || 0,
        notes: body.notes ?? null,
        createdBy: req.user!.userId,
        components: {
          create: componentRows.map((c) => ({
            productId: c.productId,
            quantity: c.quantity,
            unitCost: 0,
            totalCost: 0,
          })),
        },
      },
      include: { product: true, components: { include: { product: true } } },
    });
  });

  res.status(201).json(order);
});

router.post('/orders/:id/complete', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const order = await completeProduction(req.params.id, req.user!.companyId, req.user!.userId);
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

export default router;
