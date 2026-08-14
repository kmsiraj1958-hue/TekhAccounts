import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { ensureExtendedAccounts } from '../services/accounting.js';
import { requireAccount } from '../services/tenant.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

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
      lines: { orderBy: { lineDate: 'asc' } },
    },
    orderBy: { statementDate: 'desc' },
  });

  const unmatchedStmt = statements.flatMap((s) =>
    s.lines.filter((line) => !line.reconciledAt).map((line) => ({ ...line, statementTitle: s.title })),
  );
  const matchedStmt = statements.flatMap((s) =>
    s.lines.filter((line) => line.reconciledAt).map((line) => ({ ...line, statementTitle: s.title })),
  );

  res.json({ account, journalLines, statementLines: unmatchedStmt, matchedStatementLines: matchedStmt });
});

router.get('/statements', async (req, res) => {
  const companyId = req.user!.companyId;
  const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : undefined;
  const rows = await prisma.bankStatement.findMany({
    where: { companyId, ...(accountId ? { accountId } : {}) },
    orderBy: { statementDate: 'desc' },
    select: { id: true, title: true, statementDate: true, accountId: true },
  });
  res.json(rows);
});

router.post('/statements', WRITE, async (req, res) => {
  const companyId = req.user!.companyId;
  const { accountId, title, statementDate, openingBalance, closingBalance, lines } = req.body;
  if (!accountId || !title || !Array.isArray(lines)) {
    res.status(400).json({ error: 'accountId, title, and lines are required' });
    return;
  }
  try {
    await requireAccount(companyId, accountId);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Account not found' });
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

router.post('/match', WRITE, async (req, res) => {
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

router.post('/unmatch', WRITE, async (req, res) => {
  const companyId = req.user!.companyId;
  const { statementLineId, journalLineId } = req.body as { statementLineId?: string; journalLineId?: string };
  if (!statementLineId && !journalLineId) {
    return res.status(400).json({ error: 'statementLineId or journalLineId required' });
  }
  const statementLine = statementLineId
    ? await prisma.bankStatementLine.findFirst({ where: { id: statementLineId, statement: { companyId } } })
    : journalLineId
      ? await prisma.bankStatementLine.findFirst({ where: { journalLineId, statement: { companyId } } })
      : null;
  if (!statementLine?.journalLineId) {
    return res.status(404).json({ error: 'Matched line not found' });
  }
  await prisma.$transaction([
    prisma.bankStatementLine.update({
      where: { id: statementLine.id },
      data: { journalLineId: null, reconciledAt: null },
    }),
    prisma.journalEntryLine.update({
      where: { id: statementLine.journalLineId },
      data: { reconciledAt: null },
    }),
  ]);
  res.json({ ok: true });
});

router.get('/accounts/:accountId/summary', async (req, res) => {
  const companyId = req.user!.companyId;
  const accountId = req.params.accountId;
  const account = await prisma.account.findFirst({
    where: { id: accountId, companyId, isReconcilable: true },
  });
  if (!account) return res.status(404).json({ error: 'Account not found' });

  const bookLines = await prisma.journalEntryLine.findMany({
    where: { accountId, entry: { companyId, state: 'POSTED' } },
  });
  const bookBalance = bookLines.reduce((s, l) => s + l.debit - l.credit, 0);
  const matchedBook = bookLines.filter((l) => l.reconciledAt);
  const unmatchedBook = bookLines.filter((l) => !l.reconciledAt);
  const matchedAmount = matchedBook.reduce((s, l) => s + (l.debit - l.credit), 0);
  const unmatchedAmount = unmatchedBook.reduce((s, l) => s + (l.debit - l.credit), 0);

  const statements = await prisma.bankStatement.findMany({
    where: { companyId, accountId },
    include: { lines: true },
    orderBy: { statementDate: 'desc' },
  });
  const stmtLines = statements.flatMap((s) => s.lines);
  const latest = statements[0];
  res.json({
    kind: 'SNAPSHOT',
    periodLabel: 'Current Snapshot',
    account: { id: account.id, code: account.code, name: account.name },
    bookBalance: Math.round(bookBalance * 100) / 100,
    openingBalance: latest?.openingBalance ?? null,
    statementBalance: latest?.closingBalance ?? null,
    matchedAmount: Math.round(matchedAmount * 100) / 100,
    unmatchedAmount: Math.round(unmatchedAmount * 100) / 100,
    matchedCount: matchedBook.length,
    unmatchedCount: unmatchedBook.length,
    statementMatched: stmtLines.filter((l) => l.reconciledAt).length,
    statementUnmatched: stmtLines.filter((l) => !l.reconciledAt).length,
  });
});

router.post('/statements/import-csv', WRITE, async (req, res) => {
  const companyId = req.user!.companyId;
  const { accountId, title, csv } = req.body as { accountId?: string; title?: string; csv?: string };
  if (!accountId || !csv) return res.status(400).json({ error: 'accountId and csv required' });
  try {
    await requireAccount(companyId, accountId);
  } catch (err) {
    return res.status(404).json({ error: err instanceof Error ? err.message : 'Account not found' });
  }
  const rows = String(csv)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lines: Array<{ lineDate: Date; description: string; amount: number }> = [];
  for (const row of rows) {
    if (/^date[,;]/i.test(row)) continue;
    const parts = row.split(/[,;\t]/).map((p) => p.trim().replace(/^"|"$/g, ''));
    if (parts.length < 3) continue;
    const amount = Number(parts[2].replace(/,/g, ''));
    if (Number.isNaN(amount)) continue;
    lines.push({
      lineDate: new Date(parts[0]),
      description: parts[1] || 'Imported line',
      amount,
    });
  }
  if (!lines.length) return res.status(400).json({ error: 'No valid CSV rows (date,description,amount)' });
  const statement = await prisma.bankStatement.create({
    data: {
      companyId,
      accountId,
      title: title || `CSV import ${new Date().toISOString().slice(0, 10)}`,
      statementDate: lines[0].lineDate,
      openingBalance: 0,
      closingBalance: lines.reduce((s, l) => s + l.amount, 0),
      lines: { create: lines },
    },
    include: { lines: true },
  });
  res.status(201).json(statement);
});

export default router;
