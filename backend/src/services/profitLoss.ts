import { prisma } from '../lib/prisma.js';
import { round2 } from './totals.js';

export type PlFromGl = {
  revenue: number;
  salesRevenue: number;
  serviceRevenue: number;
  otherIncome: number;
  cogs: number;
  operatingExpenses: number;
  expense: number;
  grossProfit: number;
  grossMarginPct: number;
  netProfit: number;
  netMargin: number;
  byAccount: Array<{ accountId: string; code: string; name: string; type: string; balance: number }>;
};

/**
 * Single source of truth for P&L / COGS / Dashboard profitability:
 * posted General Ledger lines on INCOME + EXPENSE accounts.
 * COGS is always account code 5100 (debit − credit) for the same date range.
 */
export async function profitLossFromGl(
  companyId: string,
  from?: Date | null,
  to?: Date | null,
): Promise<PlFromGl> {
  const dateFilter =
    from && to ? { date: { gte: from, lte: to } } : to ? { date: { lte: to } } : {};

  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      account: { type: { in: ['INCOME', 'EXPENSE'] } },
    },
    include: { account: true },
  });

  let salesRevenue = 0;
  let serviceRevenue = 0;
  let otherIncome = 0;
  let cogs = 0;
  let operatingExpenses = 0;
  const map = new Map<string, { accountId: string; code: string; name: string; type: string; balance: number }>();

  for (const line of lines) {
    const key = line.accountId;
    if (!map.has(key)) {
      map.set(key, {
        accountId: line.accountId,
        code: line.account.code,
        name: line.account.name,
        type: line.account.type,
        balance: 0,
      });
    }
    const row = map.get(key)!;
    if (line.account.type === 'INCOME') {
      const net = line.credit - line.debit;
      row.balance += net;
      if (line.account.code === '4100') salesRevenue += net;
      else if (line.account.code === '4110') serviceRevenue += net;
      else otherIncome += net;
    } else {
      const net = line.debit - line.credit;
      row.balance += net;
      if (line.account.code === '5100') cogs += net;
      else operatingExpenses += net;
    }
  }

  const revenue = round2(salesRevenue + serviceRevenue + otherIncome);
  const cogsR = round2(cogs);
  const opexR = round2(operatingExpenses);
  const expense = round2(cogsR + opexR);
  const grossProfit = round2(revenue - cogsR);
  const netProfit = round2(revenue - expense);

  return {
    revenue,
    salesRevenue: round2(salesRevenue),
    serviceRevenue: round2(serviceRevenue),
    otherIncome: round2(otherIncome),
    cogs: cogsR,
    operatingExpenses: opexR,
    expense,
    grossProfit,
    grossMarginPct: revenue > 0 ? round2((grossProfit / revenue) * 100) : 0,
    netProfit,
    netMargin: revenue > 0 ? round2((netProfit / revenue) * 100) : 0,
    byAccount: Array.from(map.values()).map((a) => ({
      ...a,
      balance: round2(a.balance),
    })),
  };
}

/** As-of GL balance (debit−credit for assets/expenses; credit−debit for liability/equity/income). */
export async function glBalanceAsOf(
  companyId: string,
  code: string,
  asOf?: Date | null,
): Promise<number> {
  const acc = await prisma.account.findFirst({ where: { companyId, code } });
  if (!acc) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      accountId: acc.id,
      entry: {
        companyId,
        state: 'POSTED',
        ...(asOf ? { date: { lte: asOf } } : {}),
      },
    },
  });
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (acc.type === 'ASSET' || acc.type === 'EXPENSE') return round2(debit - credit);
  return round2(credit - debit);
}
