import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { ensureExtendedAccounts } from '../services/accounting.js';

const router = Router();
router.use(requireAuth);

router.get('/accounts', async (req, res) => {
  const companyId = req.user!.companyId;
  await ensureExtendedAccounts(companyId);
  const accounts = await prisma.account.findMany({
    where: { companyId, isReconcilable: true, active: true },
    orderBy: { code: 'asc' },
  });

  const enriched = await Promise.all(
    accounts.map(async (account) => {
      const lines = await prisma.journalEntryLine.findMany({
        where: {
          accountId: account.id,
          entry: { companyId, state: 'POSTED' },
        },
      });
      let balance = 0;
      let unreconciled = 0;
      for (const line of lines) {
        balance += line.debit - line.credit;
        if (!line.reconciledAt) unreconciled += 1;
      }
      return { ...account, balance, unreconciledCount: unreconciled };
    })
  );

  res.json(enriched);
});

router.get('/accounts/:accountId', async (req, res) => {
  const companyId = req.user!.companyId;
  const accountId = req.params.accountId;

  const account = await prisma.account.findFirst({
    where: { id: accountId, companyId, isReconcilable: true },
  });
  if (!account) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }

  const journalLines = await prisma.journalEntryLine.findMany({
    where: {
      accountId,
      entry: { companyId, state: 'POSTED' },
      reconciledAt: null,
    },
    include: {
      entry: { include: { journal: true } },
      partner: true,
    },
    orderBy: { entry: { date: 'asc' } },
  });

  const statements = await prisma.bankStatement.findMany({
    where: { companyId, accountId },
    include: {
      lines: {
        where: { reconciledAt: null },
        orderBy: { lineDate: 'asc' },
      },
    },
    orderBy: { statementDate: 'desc' },
  });

  const statementLines = statements.flatMap((s) =>
    s.lines.map((line) => ({ ...line, statementTitle: s.title }))
  );

  res.json({ account, journalLines, statementLines });
});

router.post('/statements', async (req, res) => {
  const companyId = req.user!.companyId;
  const { accountId, title, statementDate, openingBalance, closingBalance, lines } = req.body;
  if (!accountId || !title || !Array.isArray(lines)) {
    res.status(400).json({ error: 'accountId, title, and lines are required' });
    return;
  }

  const statement = await prisma.bankStatement.create({
    data: {
      companyId,
      accountId,
      title,
      statementDate: new Date(statementDate || Date.now()),
      openingBalance: Number(openingBalance) || 0,
      closingBalance: Number(closingBalance) || 0,
      lines: {
        create: lines.map((line: { lineDate: string; description: string; amount: number }) => ({
          lineDate: new Date(line.lineDate),
          description: line.description,
          amount: Number(line.amount),
        })),
      },
    },
    include: { lines: true },
  });

  res.status(201).json(statement);
});

router.post('/match', async (req, res) => {
  const companyId = req.user!.companyId;
  const { statementLineId, journalLineId } = req.body;
  if (!statementLineId || !journalLineId) {
    res.status(400).json({ error: 'statementLineId and journalLineId are required' });
    return;
  }

  const statementLine = await prisma.bankStatementLine.findFirst({
    where: { id: statementLineId, statement: { companyId } },
  });
  const journalLine = await prisma.journalEntryLine.findFirst({
    where: {
      id: journalLineId,
      entry: { companyId, state: 'POSTED' },
      account: { isReconcilable: true },
    },
  });

  if (!statementLine || !journalLine) {
    res.status(404).json({ error: 'Lines not found' });
    return;
  }
  if (statementLine.reconciledAt || journalLine.reconciledAt) {
    res.status(400).json({ error: 'Line already reconciled' });
    return;
  }

  const journalNet = journalLine.debit - journalLine.credit;
  if (Math.abs(journalNet - statementLine.amount) > 0.01) {
    res.status(400).json({ error: 'Amounts do not match' });
    return;
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.bankStatementLine.update({
      where: { id: statementLine.id },
      data: { journalLineId: journalLine.id, reconciledAt: now },
    }),
    prisma.journalEntryLine.update({
      where: { id: journalLine.id },
      data: { reconciledAt: now },
    }),
  ]);

  res.json({ ok: true });
});

export default router;
