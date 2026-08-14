import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { applyInventoryReceipt } from '../services/inventory.js';
import { getAccountByCode, getJournalByType } from '../services/accounting.js';
import { round2 } from '../services/totals.js';
import { assertPeriodOpen } from '../services/periodLock.js';
import { parseDateOnly } from '../services/dates.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

const productSchema = z.object({
  name: z.string().min(1),
  sku: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  itemType: z.enum(['INVENTORY', 'SERVICE', 'NON_INVENTORY']).default('SERVICE'),
  uom: z.string().default('Unit'),
  salePrice: z.number().default(0),
  minSalePrice: z.number().default(0),
  purchasePrice: z.number().default(0),
  taxRate: z.number().default(0),
  reorderLevel: z.number().default(0),
  openingQty: z.number().default(0),
  openingValue: z.number().default(0),
  active: z.boolean().default(true),
});

export async function createProductWithOpening(
  companyId: string,
  userId: string,
  body: z.infer<typeof productSchema>,
  opts?: { testAbort?: boolean },
) {
  const sku = body.sku?.trim() ? body.sku.trim() : null;
  if (sku) {
    const dup = await prisma.product.findFirst({ where: { companyId, sku } });
    if (dup) throw new Error(`SKU ${sku} already exists`);
  }

  const openingQty = body.itemType === 'INVENTORY' ? body.openingQty : 0;
  const openingValue = body.itemType === 'INVENTORY' ? body.openingValue : 0;
  const avgCost = openingQty > 0 ? round2(openingValue / openingQty) : 0;
  const openingDate = parseDateOnly(new Date());
  if (openingValue > 0) await assertPeriodOpen(companyId, openingDate);

  let inv = null;
  let equity = null;
  let misc = null;
  if (openingValue > 0) {
    inv = await getAccountByCode(companyId, '1400');
    try {
      equity = await getAccountByCode(companyId, '3050');
    } catch {
      equity = await getAccountByCode(companyId, '3100');
    }
    misc = await getJournalByType(companyId, 'MISC');
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        companyId,
        name: body.name,
        sku,
        description: body.description ?? null,
        itemType: body.itemType,
        uom: body.uom,
        salePrice: body.salePrice,
        minSalePrice: body.minSalePrice,
        purchasePrice: body.purchasePrice,
        taxRate: body.taxRate,
        reorderLevel: body.reorderLevel,
        openingQty,
        openingValue,
        qtyOnHand: 0,
        inventoryValue: 0,
        avgCost: 0,
        active: body.active,
      },
    });

    if (openingQty > 0) {
      await applyInventoryReceipt(tx, {
        companyId,
        productId: created.id,
        quantity: openingQty,
        unitCost: avgCost,
        moveType: 'OPENING',
        reference: 'OPENING',
        note: 'Opening inventory',
      });
    }

    if (opts?.testAbort) throw new Error('TEST_ABORT');

    if (openingValue > 0 && inv && equity && misc) {
      await tx.journalEntry.create({
        data: {
          companyId,
          journalId: misc.id,
          date: openingDate,
          reference: `OPEN-${created.sku || created.id.slice(0, 6)}`,
          memo: `Opening inventory ${created.name}`,
          state: 'POSTED',
          createdBy: userId,
          postedBy: userId,
          postedAt: new Date(),
          lines: {
            create: [
              { accountId: inv.id, label: `Opening stock ${created.name}`, debit: openingValue, credit: 0 },
              { accountId: equity.id, label: `Opening equity ${created.name}`, debit: 0, credit: openingValue },
            ],
          },
        },
      });
    }

    return tx.product.findUniqueOrThrow({ where: { id: created.id } });
  });
}

router.get('/', async (req, res) => {
  const includeInactive = req.query.all === '1';
  const products = await prisma.product.findMany({
    where: {
      companyId: req.user!.companyId,
      ...(includeInactive ? {} : { active: true }),
    },
    orderBy: { name: 'asc' },
  });
  res.json(products);
});

router.get('/:id', async (req, res) => {
  const product = await prisma.product.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
  });
  if (!product) return res.status(404).json({ error: 'Not found' });
  res.json(product);
});

router.post('/', WRITE, async (req, res) => {
  try {
    const body = productSchema.parse(req.body);
    const product = await createProductWithOpening(req.user!.companyId, req.user!.userId, body);
    res.status(201).json(product);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.patch('/:id', WRITE, async (req, res) => {
  const body = productSchema.partial().parse(req.body);
  const existing = await prisma.product.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
  });
  if (!existing) return res.status(404).json({ error: 'Not found' });

  const data: Record<string, unknown> = { ...body };
  if (body.sku !== undefined) data.sku = body.sku?.trim() ? body.sku.trim() : null;
  delete data.qtyOnHand;
  delete data.inventoryValue;
  delete data.avgCost;
  delete data.openingQty;
  delete data.openingValue;

  const updated = await prisma.product.update({
    where: { id: existing.id },
    data,
  });
  res.json(updated);
});

export default router;
