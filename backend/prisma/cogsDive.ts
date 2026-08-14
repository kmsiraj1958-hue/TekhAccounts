import { PrismaClient } from '@prisma/client';
import { resolveDashPeriod } from '../src/services/dashboardMetrics.js';
import { resolveReportPeriod } from '../src/services/reportPeriod.js';
import { buildDashboardPayload } from '../src/services/dashboardMetrics.js';

const p = new PrismaClient();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function plCogs(companyId: string, from: Date | null, to: Date | null) {
  const lines = await p.journalEntryLine.findMany({
    where: {
      entry: {
        companyId,
        state: 'POSTED',
        ...(from && to ? { date: { gte: from, lte: to } } : {}),
      },
      account: { type: { in: ['INCOME', 'EXPENSE'] } },
    },
    include: { account: true },
  });
  let income = 0;
  let expense = 0;
  let cogs = 0;
  for (const line of lines) {
    if (line.account.type === 'INCOME') income += line.credit - line.debit;
    else {
      const net = line.debit - line.credit;
      expense += net;
      if (line.account.code === '5100') cogs += net;
    }
  }
  return { income: r2(income), expense: r2(expense), cogs: r2(cogs), gp: r2(income - cogs) };
}

async function main() {
  const companyId = 'seed-company';
  const cogsAcc = await p.account.findFirst({ where: { companyId, code: '5100' } });
  const lines = await p.journalEntryLine.findMany({
    where: { accountId: cogsAcc!.id, entry: { state: 'POSTED' } },
    include: { entry: true },
    orderBy: { entry: { date: 'asc' } },
  });
  const byMonth: Record<string, number> = {};
  for (const l of lines) {
    const d = l.entry.date;
    const k = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    byMonth[k] = r2((byMonth[k] || 0) + l.debit - l.credit);
  }

  const dashMonth = resolveDashPeriod('month');
  const dashYear = resolveDashPeriod('year');
  const repMonth = resolveReportPeriod('month');
  const repYear = resolveReportPeriod('year');
  const repAll = resolveReportPeriod('all');

  const dash = await buildDashboardPayload(companyId, 'month');
  const dashY = await buildDashboardPayload(companyId, 'year');

  console.log(
    JSON.stringify(
      {
        now: new Date().toISOString(),
        cogsLineCount: lines.length,
        byMonthUTC: byMonth,
        total: r2(lines.reduce((s, l) => s + l.debit - l.credit, 0)),
        sample: lines.slice(0, 8).map((l) => ({
          date: l.entry.date.toISOString(),
          ref: l.entry.reference,
          debit: l.debit,
          label: l.label,
        })),
        periods: {
          dashMonth: { from: dashMonth.from.toISOString(), to: dashMonth.to.toISOString(), label: dashMonth.label },
          dashYear: { from: dashYear.from.toISOString(), to: dashYear.to.toISOString(), label: dashYear.label },
          repMonth: { from: repMonth.from?.toISOString(), to: repMonth.to?.toISOString(), label: repMonth.label },
          repYear: { from: repYear.from?.toISOString(), to: repYear.to?.toISOString(), label: repYear.label },
        },
        pl: {
          month: await plCogs(companyId, repMonth.from, repMonth.to),
          year: await plCogs(companyId, repYear.from, repYear.to),
          all: await plCogs(companyId, null, null),
        },
        dashboard: {
          month: { cogs: dash.profitability.cogs, revenue: dash.profitability.revenue, period: dash.period },
          year: { cogs: dashY.profitability.cogs, revenue: dashY.profitability.revenue, period: dashY.period },
        },
      },
      null,
      2,
    ),
  );
}

main()
  .catch(console.error)
  .finally(() => p.$disconnect());
