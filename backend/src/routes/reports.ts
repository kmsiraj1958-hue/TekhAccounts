import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { entryDateInRange, periodMeta, resolveReportPeriod } from '../services/reportPeriod.js';

const router = Router();
router.use(requireAuth);

function periodFromQuery(req: { query: { period?: string } }) {
  return resolveReportPeriod(req.query.period as string | undefined);
}

router.get('/profit-loss', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = periodFromQuery(req);
  const dateFilter = period.from && period.to
    ? entryDateInRange({ gte: period.from, lte: period.to })
    : {};

  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      account: { type: { in: ['INCOME', 'EXPENSE'] } },
    },
    include: { account: true },
  });

  let income = 0;
  let expense = 0;
  const byAccount: Record<string, { name: string; type: string; balance: number }> = {};

  for (const line of lines) {
    const key = line.accountId;
    if (!byAccount[key]) {
      byAccount[key] = { name: line.account.name, type: line.account.type, balance: 0 };
    }
    if (line.account.type === 'INCOME') {
      const net = line.credit - line.debit;
      byAccount[key].balance += net;
      income += net;
    } else {
      const net = line.debit - line.credit;
      byAccount[key].balance += net;
      expense += net;
    }
  }

  res.json({
    ...periodMeta(period),
    income: Math.round(income * 100) / 100,
    expense: Math.round(expense * 100) / 100,
    netProfit: Math.round((income - expense) * 100) / 100,
    accounts: Object.values(byAccount),
  });
});

router.get('/balance-sheet', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = periodFromQuery(req);
  const dateFilter = period.to ? entryDateInRange({ lte: period.to }) : {};

  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      account: { type: { in: ['ASSET', 'LIABILITY', 'EQUITY'] } },
    },
    include: { account: true },
  });

  const groups: Record<string, { name: string; type: string; balance: number }> = {};

  for (const line of lines) {
    const key = line.accountId;
    if (!groups[key]) {
      groups[key] = { name: line.account.name, type: line.account.type, balance: 0 };
    }
    if (line.account.type === 'ASSET') {
      groups[key].balance += line.debit - line.credit;
    } else {
      groups[key].balance += line.credit - line.debit;
    }
  }

  const accounts = Object.values(groups);
  const assets = accounts.filter((a) => a.type === 'ASSET').reduce((s, a) => s + a.balance, 0);
  const liabilities = accounts.filter((a) => a.type === 'LIABILITY').reduce((s, a) => s + a.balance, 0);
  const equity = accounts.filter((a) => a.type === 'EQUITY').reduce((s, a) => s + a.balance, 0);

  res.json({
    ...periodMeta(period),
    assets: Math.round(assets * 100) / 100,
    liabilities: Math.round(liabilities * 100) / 100,
    equity: Math.round(equity * 100) / 100,
    accounts,
  });
});

router.get('/general-ledger', async (req, res) => {
  const companyId = req.user!.companyId;
  const accountId = req.query.accountId as string | undefined;
  const period = periodFromQuery(req);
  const dateFilter = period.from && period.to
    ? entryDateInRange({ gte: period.from, lte: period.to })
    : period.to
      ? entryDateInRange({ lte: period.to })
      : {};

  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      ...(accountId ? { accountId } : {}),
    },
    include: {
      account: true,
      partner: true,
      entry: { include: { journal: true } },
    },
    orderBy: { entry: { date: 'asc' } },
  });

  res.json({ ...periodMeta(period), lines });
});

router.get('/trial-balance', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = periodFromQuery(req);
  const dateFilter = period.from && period.to
    ? entryDateInRange({ gte: period.from, lte: period.to })
    : period.to
      ? entryDateInRange({ lte: period.to })
      : {};

  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    orderBy: { code: 'asc' },
  });

  const lines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId, state: 'POSTED', ...dateFilter } },
    select: { accountId: true, debit: true, credit: true },
  });

  const totals = new Map<string, { debit: number; credit: number }>();
  for (const line of lines) {
    const cur = totals.get(line.accountId) ?? { debit: 0, credit: 0 };
    cur.debit += line.debit;
    cur.credit += line.credit;
    totals.set(line.accountId, cur);
  }

  const rows = accounts.map((account) => {
    const t = totals.get(account.id) ?? { debit: 0, credit: 0 };
    const net = Math.round((t.debit - t.credit) * 100) / 100;
    const debit = net > 0 ? net : 0;
    const credit = net < 0 ? Math.abs(net) : 0;
    return {
      code: account.code,
      name: account.name,
      type: account.type,
      debit,
      credit,
    };
  }).filter((r) => r.debit !== 0 || r.credit !== 0);

  const totalDebit = Math.round(rows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
  const totalCredit = Math.round(rows.reduce((s, r) => s + r.credit, 0) * 100) / 100;

  res.json({
    ...periodMeta(period),
    rows,
    totalDebit,
    totalCredit,
    balanced: Math.abs(totalDebit - totalCredit) < 0.01,
  });
});

export default router;
