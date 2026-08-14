import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { round2 } from '../services/totals.js';
import {
  ensureFixedAssetAccounts,
  capitalizeAsset,
  previewDepreciation,
  postDepreciationRun,
  disposeAsset,
  createAndPostPrepaid,
  recognizePrepaidMonth,
  registerRow,
  calcMonthlyDepreciation,
  nbv,
} from '../services/fixedAssets.js';

const router = Router();
router.use(requireAuth);

async function withCoa(companyId: string) {
  await ensureFixedAssetAccounts(companyId);
}

router.get('/categories', async (req, res) => {
  await withCoa(req.user!.companyId);
  const rows = await prisma.assetCategory.findMany({
    where: { companyId: req.user!.companyId, active: true },
    include: {
      assetAccount: true,
      accumDepAccount: true,
      depExpenseAccount: true,
    },
    orderBy: { name: 'asc' },
  });
  res.json(rows);
});

router.get('/register', async (req, res) => {
  await withCoa(req.user!.companyId);
  const status = req.query.status as string | undefined;
  const categoryId = req.query.categoryId as string | undefined;
  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId: req.user!.companyId,
      ...(status ? { status: status as never } : {}),
      ...(categoryId ? { categoryId } : {}),
    },
    include: { category: true, partner: true },
    orderBy: { acquisitionDate: 'desc' },
  });
  res.json(
    assets.map((a) => ({
      ...a,
      ...registerRow(a),
      currentMonthDep: calcMonthlyDepreciation(a),
    })),
  );
});

router.get('/register/:id', async (req, res) => {
  const asset = await prisma.fixedAsset.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
    include: {
      category: { include: { assetAccount: true, accumDepAccount: true, depExpenseAccount: true } },
      partner: true,
      depEntries: { orderBy: { periodKey: 'asc' } },
    },
  });
  if (!asset) return res.status(404).json({ error: 'Not found' });
  res.json({
    ...asset,
    ...registerRow(asset),
    schedule: asset.depEntries,
  });
});

router.get('/summary', async (req, res) => {
  await withCoa(req.user!.companyId);
  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId: req.user!.companyId,
      status: { in: ['ACTIVE', 'FULLY_DEPRECIATED', 'DRAFT'] },
    },
    include: { category: true },
  });
  const byCat = new Map<string, { category: string; count: number; cost: number; accum: number; nbv: number }>();
  for (const a of assets) {
    if (a.status === 'DRAFT') continue;
    const key = a.categoryId;
    const cur = byCat.get(key) || { category: a.category.name, count: 0, cost: 0, accum: 0, nbv: 0 };
    cur.count += 1;
    cur.cost = round2(cur.cost + a.totalCost);
    cur.accum = round2(cur.accum + a.accumDepreciation);
    cur.nbv = round2(cur.nbv + nbv(a.totalCost, a.accumDepreciation));
    byCat.set(key, cur);
  }
  const rows = Array.from(byCat.values());
  res.json({
    rows,
    totals: {
      cost: round2(rows.reduce((s, r) => s + r.cost, 0)),
      accum: round2(rows.reduce((s, r) => s + r.accum, 0)),
      nbv: round2(rows.reduce((s, r) => s + r.nbv, 0)),
    },
  });
});

router.post('/register', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    await withCoa(req.user!.companyId);
    const body = z
      .object({
        name: z.string().min(1),
        categoryId: z.string(),
        description: z.string().optional().nullable(),
        location: z.string().optional().nullable(),
        department: z.string().optional().nullable(),
        serialNumber: z.string().optional().nullable(),
        acquisitionDate: z.string(),
        depreciationStartDate: z.string().optional(),
        partnerId: z.string().optional().nullable(),
        billReference: z.string().optional().nullable(),
        purchaseCost: z.number().min(0),
        additionalCost: z.number().min(0).default(0),
        residualValue: z.number().min(0).optional(),
        method: z.enum(['STRAIGHT_LINE', 'DECLINING_BALANCE']).optional(),
        usefulLifeMonths: z.number().int().positive().optional(),
        decliningRate: z.number().min(0).optional(),
        funding: z.enum(['CREDIT', 'BANK', 'CASH', 'OPENING']).default('CREDIT'),
        activate: z.boolean().default(false),
      })
      .parse(req.body);

    const companyId = req.user!.companyId;
    const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const category = await prisma.assetCategory.findFirst({
      where: { id: body.categoryId, companyId },
    });
    if (!category) return res.status(400).json({ error: 'Invalid category' });
    if (body.partnerId) {
      const partner = await prisma.partner.findFirst({ where: { id: body.partnerId, companyId } });
      if (!partner) return res.status(400).json({ error: 'Partner not found' });
    }

    const purchaseCost = round2(body.purchaseCost);
    const additionalCost = round2(body.additionalCost || 0);
    const totalCost = round2(purchaseCost + additionalCost);
    const residualValue =
      body.residualValue != null
        ? round2(body.residualValue)
        : round2((totalCost * category.residualPercent) / 100);
    const code = `${company.assetPrefix}${String(company.nextAssetNumber).padStart(5, '0')}`;
    const acquisitionDate = new Date(body.acquisitionDate);
    const depreciationStartDate = body.depreciationStartDate
      ? new Date(body.depreciationStartDate)
      : acquisitionDate;

    const asset = await prisma.$transaction(async (tx) => {
      await tx.company.update({
        where: { id: companyId },
        data: { nextAssetNumber: company.nextAssetNumber + 1 },
      });
      return tx.fixedAsset.create({
        data: {
          companyId,
          code,
          name: body.name,
          categoryId: category.id,
          description: body.description ?? null,
          location: body.location ?? null,
          department: body.department ?? null,
          serialNumber: body.serialNumber ?? null,
          acquisitionDate,
          depreciationStartDate,
          partnerId: body.partnerId ?? null,
          billReference: body.billReference ?? null,
          purchaseCost,
          additionalCost,
          totalCost,
          residualValue: category.depreciable ? residualValue : totalCost,
          method: body.method || category.method,
          usefulLifeMonths: body.usefulLifeMonths ?? category.usefulLifeMonths,
          decliningRate: body.decliningRate ?? category.decliningRate,
          funding: body.funding,
          createdBy: req.user!.userId,
        },
        include: { category: true, partner: true },
      });
    });

    if (body.activate) {
      const active = await capitalizeAsset(asset.id, companyId, req.user!.userId);
      return res.status(201).json({ ...active, ...registerRow(active) });
    }
    res.status(201).json({ ...asset, ...registerRow(asset) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/register/:id/capitalize', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const asset = await capitalizeAsset(req.params.id, req.user!.companyId, req.user!.userId);
    res.json({ ...asset, ...registerRow(asset) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.get('/depreciation/preview', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const periodKey = String(req.query.period || '');
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : undefined;
    const rows = await previewDepreciation(req.user!.companyId, periodKey, categoryId);
    res.json({
      periodKey,
      rows,
      total: round2(rows.reduce((s, r) => s + r.amount, 0)),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/depreciation/run', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z
      .object({
        periodKey: z.string().regex(/^\d{4}-\d{2}$/),
        categoryId: z.string().optional(),
      })
      .parse(req.body);
    const posted = await postDepreciationRun(
      req.user!.companyId,
      body.periodKey,
      req.user!.userId,
      body.categoryId,
    );
    res.json({
      posted: posted.length,
      total: round2(posted.reduce((s, p) => s + p.entry.amount, 0)),
      rows: posted.map((p) => ({
        assetId: p.asset.id,
        code: p.asset.code,
        amount: p.entry.amount,
        accumAfter: p.entry.accumAfter,
        status: p.asset.status,
      })),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/register/:id/dispose', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z
      .object({
        disposalDate: z.string(),
        proceeds: z.number().min(0).default(0),
        funding: z.enum(['BANK', 'CASH', 'AR']).default('BANK'),
        notes: z.string().optional(),
        writeOff: z.boolean().default(false),
      })
      .parse(req.body);
    const asset = await disposeAsset(req.params.id, req.user!.companyId, {
      disposalDate: new Date(body.disposalDate),
      proceeds: body.proceeds,
      funding: body.funding,
      notes: body.notes,
      writeOff: body.writeOff,
      userId: req.user!.userId,
    });
    res.json({ ...asset, ...registerRow(asset) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.get('/prepaids', async (req, res) => {
  await withCoa(req.user!.companyId);
  const rows = await prisma.prepaidExpense.findMany({
    where: { companyId: req.user!.companyId },
    orderBy: { startDate: 'desc' },
  });
  res.json(
    rows.map((r) => ({
      ...r,
      remaining: round2(r.totalAmount - r.recognizedAmount),
      monthly: round2(r.totalAmount / r.months),
    })),
  );
});

router.post('/prepaids', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z
      .object({
        name: z.string().min(1),
        totalAmount: z.number().positive(),
        startDate: z.string(),
        months: z.number().int().positive(),
        funding: z.enum(['BANK', 'CASH']).default('BANK'),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const row = await createAndPostPrepaid(req.user!.companyId, {
      name: body.name,
      totalAmount: body.totalAmount,
      startDate: new Date(body.startDate),
      months: body.months,
      funding: body.funding,
      notes: body.notes,
      userId: req.user!.userId,
    });
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/prepaids/:id/recognize', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const row = await recognizePrepaidMonth(req.params.id, req.user!.companyId, req.user!.userId);
    res.json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

export default router;
