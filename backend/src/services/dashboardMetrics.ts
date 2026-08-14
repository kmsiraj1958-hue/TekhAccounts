import { prisma } from '../lib/prisma.js';
import { profitLossFromGl } from './profitLoss.js';
import { billOutstanding, round2 } from './totals.js';
import { countOverdueInstallments } from './financing.js';
import { comparisonRange, periodMeta, resolveCompanyPeriod } from './reportPeriod.js';
import { formatYmd, ymdParts, addCalendarDays, startOfLocalDay, endOfLocalDay } from './dates.js';

async function plForRange(companyId: string, from: Date | null, to: Date | null) {
  const pl = await profitLossFromGl(companyId, from, to);
  return {
    revenue: pl.revenue,
    expenses: pl.expense,
    cogs: pl.cogs,
    operatingExpenses: pl.operatingExpenses,
    grossProfit: pl.grossProfit,
    netProfit: pl.netProfit,
    netMargin: pl.netMargin,
  };
}

function agingBucket(dueDate: Date | null, today: Date): 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus' {
  if (!dueDate) return 'current';
  const due = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (due >= now) return 'current';
  const days = Math.floor((now.getTime() - due.getTime()) / 86400000);
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

export async function buildDashboardPayload(
  companyId: string,
  periodKey?: string,
  range?: { from?: string; to?: string },
) {
  const period = await resolveCompanyPeriod(companyId, {
    period: periodKey || 'this_fy',
    from: range?.from,
    to: range?.to,
    kind: 'PERIOD',
  });
  const prev = comparisonRange(period);
  const meta = periodMeta(period);
  const today = startOfLocalDay(new Date(), period.timezone);

  const [pl, plPrev] = await Promise.all([
    plForRange(companyId, period.from, period.to),
    plForRange(companyId, prev.from, prev.to),
  ]);

  const bankAccountsDb = await prisma.account.findMany({
    where: {
      companyId,
      type: 'ASSET',
      OR: [
        { code: { in: ['1100', '1110', '1200'] } },
        { isReconcilable: true, code: { startsWith: '11' } },
        { isReconcilable: true, code: { startsWith: '12' } },
      ],
    },
    orderBy: { code: 'asc' },
  });
  const banks: Array<{ code: string; name: string; balance: number }> = [];
  for (const acc of bankAccountsDb) {
    const lines = await prisma.journalEntryLine.findMany({
      where: { accountId: acc.id, entry: { companyId, state: 'POSTED' } },
    });
    banks.push({
      code: acc.code,
      name: acc.name,
      balance: round2(lines.reduce((s, l) => s + l.debit - l.credit, 0)),
    });
  }

  const openInvoices = await prisma.invoice.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
    include: { partner: true },
    orderBy: { dueDate: 'asc' },
  });
  const openBills = await prisma.bill.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
    include: { partner: true },
    orderBy: { dueDate: 'asc' },
  });

  const arAging = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
  const apAging = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
  let overdueReceivables = 0;
  let overdueInvoiceCount = 0;
  let billsDue7 = 0;

  const outstandingInvoices = [];
  for (const inv of openInvoices) {
    const balance = round2(inv.total - inv.amountPaid);
    if (balance <= 0.01) continue;
    arAging.total += balance;
    const bucket = agingBucket(inv.dueDate, today);
    arAging[bucket] += balance;
    const dueDay = inv.dueDate
      ? new Date(inv.dueDate.getFullYear(), inv.dueDate.getMonth(), inv.dueDate.getDate())
      : null;
    const isOverdue = !!(dueDay && dueDay < today);
    if (isOverdue) {
      overdueReceivables += balance;
      overdueInvoiceCount += 1;
    }
    outstandingInvoices.push({
      id: inv.id,
      number: inv.number,
      customer: inv.partner.name,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      total: inv.total,
      paid: inv.amountPaid,
      balance,
      status: isOverdue ? 'OVERDUE' : inv.status,
      overdue: isOverdue,
    });
  }

  const vendorBillsDue = [];
  for (const bill of openBills) {
    const balance = billOutstanding(bill);
    if (balance <= 0.01) continue;
    apAging.total += balance;
    const bucket = agingBucket(bill.dueDate, today);
    apAging[bucket] += balance;
    const dueDay = bill.dueDate
      ? new Date(bill.dueDate.getFullYear(), bill.dueDate.getMonth(), bill.dueDate.getDate())
      : null;
    if (dueDay) {
      const daysUntil = Math.ceil((dueDay.getTime() - today.getTime()) / 86400000);
      if (daysUntil <= 7) billsDue7 += 1;
    }
    const isOverdue = !!(dueDay && dueDay < today);
    vendorBillsDue.push({
      id: bill.id,
      number: bill.number,
      vendor: bill.partner.name,
      dueDate: bill.dueDate,
      amount: bill.total + (bill.landedCost || 0),
      outstanding: balance,
      status: isOverdue ? 'OVERDUE' : bill.status,
      overdue: isOverdue,
    });
  }

  outstandingInvoices.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0));
  vendorBillsDue.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0));

  const payWhere = (from: Date | null, to: Date | null) => ({
    companyId,
    type: 'INBOUND' as const,
    status: { not: 'CANCELLED' as const },
    ...(from && to ? { date: { gte: from, lte: to } } : {}),
  });
  const paymentsReceived = await prisma.payment.aggregate({
    where: payWhere(period.from, period.to),
    _sum: { amount: true },
  });
  const paymentsReceivedPrev = await prisma.payment.aggregate({
    where: payWhere(prev.from, prev.to),
    _sum: { amount: true },
  });

  const months: Array<{ key: string; label: string; revenue: number; expenses: number; netProfit: number; cashIn: number; cashOut: number; netCash: number }> = [];
  const todayParts = ymdParts(new Date(), period.timezone);
  for (let i = 11; i >= 0; i--) {
    let y = todayParts.y;
    let m = todayParts.m - i;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    const fromYmd = formatYmd(y, m, 1);
    const nextM = m === 12 ? 1 : m + 1;
    const nextY = m === 12 ? y + 1 : y;
    const toYmd = addCalendarDays(formatYmd(nextY, nextM, 1), -1);
    const from = startOfLocalDay(fromYmd, period.timezone);
    const to = endOfLocalDay(toYmd, period.timezone);
    const mPl = await plForRange(companyId, from, to);
    const cashIn = await prisma.payment.aggregate({
      where: { companyId, type: 'INBOUND', status: { not: 'CANCELLED' }, date: { gte: from, lte: to } },
      _sum: { amount: true },
    });
    const cashOut = await prisma.payment.aggregate({
      where: { companyId, type: 'OUTBOUND', status: { not: 'CANCELLED' }, date: { gte: from, lte: to } },
      _sum: { amount: true },
    });
    const cin = cashIn._sum.amount || 0;
    const cout = cashOut._sum.amount || 0;
    months.push({
      key: `${y}-${String(m).padStart(2, '0')}`,
      label: `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1]} ${String(y).slice(2)}`,
      revenue: mPl.revenue,
      expenses: mPl.expenses,
      netProfit: mPl.netProfit,
      cashIn: round2(cin),
      cashOut: round2(cout),
      netCash: round2(cin - cout),
    });
  }

  const liquidity = round2(banks.reduce((s, a) => s + a.balance, 0));
  const products = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY', active: true },
    select: { inventoryValue: true },
  });
  const inventoryValue = round2(products.reduce((s, p) => s + p.inventoryValue, 0));
  const unmatchedRecon = await prisma.journalEntryLine.count({
    where: {
      entry: { companyId, state: 'POSTED' },
      account: { isReconcilable: true },
      reconciledAt: null,
    },
  });

  const recentInvoices = await prisma.invoice.findMany({
    where: { companyId },
    include: { partner: true },
    orderBy: { invoiceDate: 'desc' },
    take: 8,
  });
  const recentBills = await prisma.bill.findMany({
    where: { companyId },
    include: { partner: true },
    orderBy: { billDate: 'desc' },
    take: 8,
  });
  const recentPayments = await prisma.payment.findMany({
    where: { companyId },
    include: { partner: true },
    orderBy: { date: 'desc' },
    take: 10,
  });
  const recentJournals = await prisma.journalEntry.findMany({
    where: { companyId },
    include: { journal: true },
    orderBy: { date: 'desc' },
    take: 8,
  });

  type Tx = { date: Date; reference: string; party: string; type: string; amount: number; status: string; href: string };
  const recent: Tx[] = [];
  for (const inv of recentInvoices) {
    recent.push({
      date: inv.invoiceDate,
      reference: inv.number,
      party: inv.partner.name,
      type: 'Customer Invoice',
      amount: inv.total,
      status: inv.status,
      href: `/invoices/${inv.id}`,
    });
  }
  for (const bill of recentBills) {
    recent.push({
      date: bill.billDate,
      reference: bill.number,
      party: bill.partner.name,
      type: 'Vendor Bill',
      amount: bill.total,
      status: bill.status,
      href: `/bills`,
    });
  }
  for (const p of recentPayments) {
    recent.push({
      date: p.date,
      reference: p.reference || p.id.slice(0, 8),
      party: p.partner.name,
      type: p.type === 'INBOUND' ? 'Customer Payment' : 'Vendor Payment',
      amount: p.amount,
      status: p.status,
      href: `/payments`,
    });
  }
  for (const j of recentJournals) {
    if (j.invoiceId || j.billId || j.paymentId) continue; // avoid duplicates of auto-posted docs
    recent.push({
      date: j.date,
      reference: j.reference || j.journal.code,
      party: j.memo || j.journal.name,
      type: 'Journal Entry',
      amount: 0,
      status: j.state,
      href: `/journals`,
    });
  }
  recent.sort((a, b) => b.date.getTime() - a.date.getTime());

  const draftJournals = await prisma.journalEntry.count({ where: { companyId, state: 'DRAFT' } });
  let overdueInstallments = 0;
  try {
    overdueInstallments = await countOverdueInstallments(companyId);
  } catch {
    overdueInstallments = 0;
  }

  const trend = (cur: number, prevN: number) => {
    if (!prevN) return cur > 0 ? 100 : 0;
    return round2(((cur - prevN) / Math.abs(prevN)) * 100);
  };
  const sym = period.currencySymbol || 'Rs';

  return {
    period: { key: period.key, label: period.label, ...meta },
    kpiKinds: {
      revenue: 'PERIOD',
      expenses: 'PERIOD',
      grossProfit: 'PERIOD',
      netProfit: 'PERIOD',
      paymentsReceived: 'PERIOD',
      cashBank: 'AS_OF',
      receivables: 'AS_OF',
      payables: 'AS_OF',
      overdueReceivables: 'SNAPSHOT',
      inventoryValue: 'SNAPSHOT',
      reconStatus: 'SNAPSHOT',
    },
    kpis: {
      receivables: round2(arAging.total),
      payables: round2(apAging.total),
      cashBank: liquidity,
      revenue: pl.revenue,
      expenses: pl.expenses,
      grossProfit: pl.grossProfit,
      netProfit: pl.netProfit,
      overdueReceivables: round2(overdueReceivables),
      paymentsReceived: round2(paymentsReceived._sum.amount || 0),
      inventoryValue,
      unmatchedRecon,
      trends: {
        receivables: null as number | null,
        payables: null as number | null,
        cashBank: null as number | null,
        revenue: trend(pl.revenue, plPrev.revenue),
        expenses: trend(pl.expenses, plPrev.expenses),
        netProfit: trend(pl.netProfit, plPrev.netProfit),
        overdueReceivables: null as number | null,
        paymentsReceived: trend(paymentsReceived._sum.amount || 0, paymentsReceivedPrev._sum.amount || 0),
      },
    },
    profitability: pl,
    months,
    arAging: {
      ...arAging,
      current: round2(arAging.current),
      d1_30: round2(arAging.d1_30),
      d31_60: round2(arAging.d31_60),
      d61_90: round2(arAging.d61_90),
      d90_plus: round2(arAging.d90_plus),
      total: round2(arAging.total),
    },
    apAging: {
      ...apAging,
      current: round2(apAging.current),
      d1_30: round2(apAging.d1_30),
      d31_60: round2(apAging.d31_60),
      d61_90: round2(apAging.d61_90),
      d90_plus: round2(apAging.d90_plus),
      total: round2(apAging.total),
    },
    bankAccounts: banks,
    liquidity,
    inventoryValue,
    reconStatus: { unmatchedBook: unmatchedRecon, kind: 'SNAPSHOT' },
    outstandingInvoices: outstandingInvoices.slice(0, 5),
    vendorBillsDue: vendorBillsDue.slice(0, 5),
    recentTransactions: recent.slice(0, 12),
    alerts: [
      overdueInvoiceCount > 0
        ? { id: 'overdue-inv', tone: 'danger', text: `${overdueInvoiceCount} overdue customer invoice(s)`, detail: `${sym} ${Math.round(overdueReceivables).toLocaleString()} outstanding` }
        : null,
      overdueReceivables > 0
        ? { id: 'overdue-ar', tone: 'warning', text: 'Overdue receivables require follow-up', detail: `${sym} ${Math.round(overdueReceivables).toLocaleString()}` }
        : null,
      billsDue7 > 0
        ? { id: 'bills-7', tone: 'warning', text: `${billsDue7} vendor bill(s) due within 7 days`, detail: 'Review payables schedule' }
        : null,
      draftJournals > 0
        ? { id: 'draft-je', tone: 'info', text: `${draftJournals} unposted draft journal(s)`, detail: 'Review Journals' }
        : null,
      unmatchedRecon > 20
        ? { id: 'recon', tone: 'info', text: 'Bank lines pending reconciliation', detail: `${unmatchedRecon} unreconciled bank/cash lines` }
        : null,
      overdueInstallments > 0
        ? {
            id: 'overdue-fin',
            tone: 'danger',
            text: `${overdueInstallments} overdue installment/loan line(s)`,
            detail: 'Review Financing schedules',
          }
        : null,
    ].filter(Boolean),
  };
}
