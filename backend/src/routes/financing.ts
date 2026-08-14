import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { round2 } from '../services/totals.js';
import {
  ensureFinancingAccounts,
  createFinancingContract,
  activateFinancingContract,
  payScheduleLine,
  refreshOverdueStatuses,
} from '../services/financing.js';

const router = Router();
router.use(requireAuth);

const typeEnum = z.enum([
  'INSTALLMENT_SALE',
  'LEASE_RECEIVABLE',
  'LEASE_PAYABLE',
  'EMPLOYEE_LOAN',
  'SALARY_ADVANCE',
  'COMPANY_LOAN',
]);

router.get('/contracts', async (req, res) => {
  await ensureFinancingAccounts(req.user!.companyId);
  await refreshOverdueStatuses(req.user!.companyId);
  const type = req.query.type as string | undefined;
  const rows = await prisma.financingContract.findMany({
    where: {
      companyId: req.user!.companyId,
      ...(type ? { type: type as never } : {}),
    },
    include: {
      partner: true,
      employee: true,
      schedule: { orderBy: { sequence: 'asc' } },
    },
    orderBy: { contractDate: 'desc' },
  });
  res.json(rows);
});

router.get('/contracts/:id', async (req, res) => {
  await refreshOverdueStatuses(req.user!.companyId);
  const row = await prisma.financingContract.findFirst({
    where: { id: req.params.id, companyId: req.user!.companyId },
    include: {
      partner: true,
      employee: true,
      schedule: { orderBy: { sequence: 'asc' } },
    },
  });
  if (!row) return res.status(404).json({ error: 'Not found' });
  const overdue = row.schedule.filter((l) => l.status === 'OVERDUE').length;
  res.json({
    ...row,
    totalMarkup: row.markupTotal,
    totalPayable: row.contractAmount,
    overdueCount: overdue,
  });
});

router.post('/contracts', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z
      .object({
        type: typeEnum,
        partnerId: z.string().optional().nullable(),
        employeeId: z.string().optional().nullable(),
        description: z.string().optional().nullable(),
        externalRef: z.string().optional().nullable(),
        contractDate: z.string(),
        startDate: z.string(),
        endDate: z.string().optional().nullable(),
        cashPrice: z.number().min(0).optional(),
        contractAmount: z.number().positive(),
        downPayment: z.number().min(0).default(0),
        markupTotal: z.number().min(0).default(0),
        interestRate: z.number().min(0).default(0),
        frequency: z.enum(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'ANNUAL', 'CUSTOM']).default('MONTHLY'),
        installmentCount: z.number().int().positive(),
        firstDueDate: z.string().optional(),
        securityDeposit: z.number().min(0).default(0),
        activate: z.boolean().default(false),
      })
      .parse(req.body);

    const created = await createFinancingContract(req.user!.companyId, {
      type: body.type,
      partnerId: body.partnerId,
      employeeId: body.employeeId,
      description: body.description,
      externalRef: body.externalRef,
      contractDate: new Date(body.contractDate),
      startDate: new Date(body.startDate),
      endDate: body.endDate ? new Date(body.endDate) : null,
      cashPrice: body.cashPrice,
      contractAmount: body.contractAmount,
      downPayment: body.downPayment,
      markupTotal: body.markupTotal,
      interestRate: body.interestRate,
      frequency: body.frequency,
      installmentCount: body.installmentCount,
      firstDueDate: body.firstDueDate ? new Date(body.firstDueDate) : undefined,
      securityDeposit: body.securityDeposit,
      createdBy: req.user!.userId,
    });

    if (body.activate) {
      const active = await activateFinancingContract(created.id, req.user!.companyId, req.user!.userId);
      return res.status(201).json(active);
    }
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/contracts/:id/activate', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const row = await activateFinancingContract(req.params.id, req.user!.companyId, req.user!.userId);
    res.json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.post('/schedule/:lineId/pay', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
  try {
    const body = z
      .object({
        amount: z.number().positive(),
        date: z.string().optional(),
        method: z.enum(['BANK', 'CASH']).default('BANK'),
        interestAmount: z.number().min(0).optional(),
      })
      .parse(req.body);
    const row = await payScheduleLine(req.params.lineId, req.user!.companyId, {
      amount: body.amount,
      date: body.date ? new Date(body.date) : new Date(),
      method: body.method,
      interestAmount: body.interestAmount,
      userId: req.user!.userId,
    });
    res.json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.get('/overdue', async (req, res) => {
  await refreshOverdueStatuses(req.user!.companyId);
  const lines = await prisma.financingScheduleLine.findMany({
    where: {
      contract: { companyId: req.user!.companyId, status: 'ACTIVE' },
      status: 'OVERDUE',
    },
    include: {
      contract: { include: { partner: true, employee: true } },
    },
    orderBy: { dueDate: 'asc' },
  });
  res.json({
    count: lines.length,
    totalOverdue: round2(lines.reduce((s, l) => s + (l.totalDue - l.amountPaid), 0)),
    rows: lines.map((l) => ({
      lineId: l.id,
      contractNumber: l.contract.number,
      type: l.contract.type,
      party: l.contract.partner?.name || l.contract.employee?.name || '—',
      sequence: l.sequence,
      dueDate: l.dueDate,
      remaining: round2(l.totalDue - l.amountPaid),
    })),
  });
});

export default router;
