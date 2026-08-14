import { prisma } from '../lib/prisma.js';
import { buildApAging, buildArAging } from './partnerReports.js';
import { profitLossFromGl } from './profitLoss.js';
import { periodMeta, resolveCompanyPeriod, type ReportKind } from './reportPeriod.js';
import { round2 } from './totals.js';

const WRITE_RE =
  /\b(post|delete|void|cancel|reverse|create|record\s+(a\s+)?(payment|invoice|bill|journal)|pay\s+this|change\s+this\s+account|close\s+(the\s+)?(period|january|february|march|april|may|june|july|august|september|october|november|december)|write\s+off|mark\s+as\s+paid)\b/i;

const HIST_AGING_RE =
  /\b(aging|overdue|outstanding)\b.*\b(on|as of|as-at|as at|was|were|last year|six months ago|31 december|december\s+31)\b|\b(what was|historical)\b.*\b(aging|ar|receivable|payable)\b/i;

const HIST_STOCK_RE =
  /\b(inventory|stock|valuation)\b.*\b(ago|on\s+\d|as of|as at|last year|six months|was)\b|\bwhat was\b.*\b(inventory|stock)\b/i;

const PAYROLL_RE = /\b(payroll|payslip|salary|salaries|wage)\b/i;
const FA_RE = /\b(fixed asset|depreciation|ppe|capitali[sz]e)\b/i;
const FIN_RE = /\b(loan|financing|installment|lease)\b/i;

export type AiAnswer = {
  answer: string;
  kind: ReportKind | 'REFUSAL';
  periodLabel?: string;
  data?: Record<string, unknown>;
  refused?: boolean;
  screen?: string;
};

async function glBalance(companyId: string, code: string, to?: Date | null) {
  const acc = await prisma.account.findFirst({ where: { companyId, code } });
  if (!acc) return { name: code, code, balance: 0 };
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      accountId: acc.id,
      entry: { companyId, state: 'POSTED', ...(to ? { date: { lte: to } } : {}) },
    },
  });
  const net = lines.reduce((s, l) => s + l.debit - l.credit, 0);
  const signed = acc.type === 'ASSET' || acc.type === 'EXPENSE' ? net : -net;
  return { name: acc.name, code: acc.code, balance: round2(signed) };
}

async function cashBank(companyId: string, to?: Date | null) {
  const accounts = await prisma.account.findMany({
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
  const rows = [];
  let total = 0;
  for (const acc of accounts) {
    const lines = await prisma.journalEntryLine.findMany({
      where: {
        accountId: acc.id,
        entry: { companyId, state: 'POSTED', ...(to ? { date: { lte: to } } : {}) },
      },
    });
    const bal = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
    rows.push({ code: acc.code, name: acc.name, balance: bal });
    total += bal;
  }
  return { rows, total: round2(total) };
}

function parsePeriodFromQuestion(q: string): { period?: string; from?: string; to?: string } {
  const s = q.toLowerCase();
  const cal = s.match(/calendar\s+year(?:\s+(\d{4}))?/);
  if (cal) {
    const y = cal[1] ? Number(cal[1]) : new Date().getFullYear();
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  if (/\byesterday\b/.test(s)) return { period: 'yesterday' };
  if (/\btoday\b/.test(s)) return { period: 'today' };
  if (/\blast week\b/.test(s)) return { period: 'last_week' };
  if (/\bthis week\b/.test(s)) return { period: 'this_week' };
  if (/\blast month\b/.test(s)) return { period: 'last_month' };
  if (/\b(this month|mtd)\b/.test(s)) return { period: 'this_month' };
  if (/\blast quarter\b/.test(s)) return { period: 'last_quarter' };
  if (/\bthis quarter\b/.test(s)) return { period: 'this_quarter' };
  if (/\blast (financial|fiscal) year\b/.test(s)) return { period: 'last_fy' };
  if (/\b(this (financial|fiscal) year|ytd|year to date)\b/.test(s)) return { period: 'this_fy' };
  if (/\bthis year\b/.test(s)) return { period: 'this_fy' };
  return {};
}

function money(n: number, symbol: string, currency: string) {
  return `${symbol} ${n.toLocaleString('en-PK', { maximumFractionDigits: 2 })} ${currency}`;
}

export async function askTekhAi(opts: {
  companyId: string;
  role: string;
  question: string;
  period?: string;
  from?: string;
  to?: string;
  requestedCompanyId?: string;
}): Promise<AiAnswer> {
  if (opts.requestedCompanyId && opts.requestedCompanyId !== opts.companyId) {
    return {
      answer: 'Cross-company queries are not allowed. Tekh AI only answers for the company you are signed into.',
      kind: 'REFUSAL',
      refused: true,
    };
  }

  const q = opts.question.trim();
  if (!q) return { answer: 'Ask a financial question about this company.', kind: 'REFUSAL', refused: true };

  if (WRITE_RE.test(q)) {
    return {
      answer:
        'Tekh AI V1 is read-only. It cannot post journals, create invoices, pay bills, reverse transactions, or close periods. Use the matching screen in TekhAccounts (Invoices, Bills, Payments, Journals, or Period Close in Settings).',
      kind: 'REFUSAL',
      refused: true,
      screen: '/journals',
    };
  }

  if (PAYROLL_RE.test(q) && opts.role === 'VIEWER') {
    return { answer: 'You do not have permission to view payroll through Tekh AI.', kind: 'REFUSAL', refused: true };
  }
  if (FA_RE.test(q) && opts.role === 'VIEWER') {
    return { answer: 'You do not have permission to view fixed assets through Tekh AI.', kind: 'REFUSAL', refused: true };
  }
  if (FIN_RE.test(q) && opts.role === 'VIEWER') {
    return { answer: 'You do not have permission to view financing through Tekh AI.', kind: 'REFUSAL', refused: true };
  }

  if (HIST_AGING_RE.test(q) && !/\b(today|current|now)\b/i.test(q)) {
    return {
      answer:
        'V1 provides current outstanding AR/AP aging and cannot reliably reconstruct historical aging. Ask for current overdue customers or current receivables instead.',
      kind: 'SNAPSHOT',
      refused: true,
    };
  }
  if (HIST_STOCK_RE.test(q) && !/\b(today|current|now)\b/i.test(q)) {
    return {
      answer:
        'V1 reports current inventory valuation from on-hand quantities and average cost. Historical inventory snapshots are not reconstructed.',
      kind: 'SNAPSHOT',
      refused: true,
    };
  }

  const parsed = parsePeriodFromQuestion(q);
  const period = await resolveCompanyPeriod(opts.companyId, {
    period: opts.period || parsed.period,
    from: opts.from || parsed.from,
    to: opts.to || parsed.to,
    kind: 'PERIOD',
  });
  const meta = periodMeta(period);
  const fmt = (n: number) => money(n, period.currencySymbol, period.currency);

  const asOf = await resolveCompanyPeriod(opts.companyId, {
    period: period.key,
    from: period.fromYmd || undefined,
    to: period.toYmd || undefined,
    kind: 'AS_OF',
  });

  if (/\btrial balance\b.*\b(balanc|in balance)\b|\bis the trial balance balanced\b/i.test(q)) {
    const lines = await prisma.journalEntryLine.findMany({
      where: { entry: { companyId: opts.companyId, state: 'POSTED', ...(period.to ? { date: { lte: period.to } } : {}) } },
    });
    const dr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const cr = round2(lines.reduce((s, l) => s + l.credit, 0));
    const ok = Math.abs(dr - cr) < 0.01;
    return {
      answer: ok
        ? `Yes. Posted GL is in balance as of ${asOf.label}: Debit ${fmt(dr)} equals Credit ${fmt(cr)}.`
        : `No. Posted GL difference is ${fmt(round2(dr - cr))} (Dr ${fmt(dr)} / Cr ${fmt(cr)}).`,
      kind: 'AS_OF',
      periodLabel: asOf.label,
      data: { debit: dr, credit: cr, balanced: ok, ...meta },
    };
  }

  if (/\b(revenue|sales|income)\b/i.test(q) && !/\bexpense\b/i.test(q)) {
    const pl = await profitLossFromGl(opts.companyId, period.from, period.to);
    return {
      answer: `Revenue for ${period.label} is ${fmt(pl.revenue)} (posted GL income).`,
      kind: 'PERIOD',
      periodLabel: period.label,
      data: { revenue: pl.revenue, ...meta },
    };
  }

  if (/\bgross profit\b/i.test(q)) {
    const pl = await profitLossFromGl(opts.companyId, period.from, period.to);
    return {
      answer: `Gross profit for ${period.label} is ${fmt(pl.grossProfit)} (Revenue ${fmt(pl.revenue)} − COGS ${fmt(pl.cogs)}).`,
      kind: 'PERIOD',
      periodLabel: period.label,
      data: { grossProfit: pl.grossProfit, revenue: pl.revenue, cogs: pl.cogs, ...meta },
    };
  }

  if (/\b(net profit|profit)\b/i.test(q)) {
    const pl = await profitLossFromGl(opts.companyId, period.from, period.to);
    return {
      answer: `Net profit for ${period.label} is ${fmt(pl.netProfit)} (Revenue ${fmt(pl.revenue)} − Expenses ${fmt(pl.expense)}).`,
      kind: 'PERIOD',
      periodLabel: period.label,
      data: { netProfit: pl.netProfit, revenue: pl.revenue, expense: pl.expense, ...meta },
    };
  }

  if (/\bexpense/i.test(q) && /\blargest\b/i.test(q)) {
    const pl = await profitLossFromGl(opts.companyId, period.from, period.to);
    const top = pl.byAccount.filter((a) => a.type === 'EXPENSE').sort((a, b) => b.balance - a.balance).slice(0, 5);
    const list = top.map((a) => `${a.code} ${a.name}: ${fmt(a.balance)}`).join('; ') || 'none';
    return {
      answer: `Largest expense accounts for ${period.label}: ${list}.`,
      kind: 'PERIOD',
      periodLabel: period.label,
      data: { top, ...meta },
    };
  }

  if (/\bexpense/i.test(q)) {
    const pl = await profitLossFromGl(opts.companyId, period.from, period.to);
    return {
      answer: `Expenses for ${period.label} are ${fmt(pl.expense)} (COGS ${fmt(pl.cogs)} + operating ${fmt(pl.operatingExpenses)}).`,
      kind: 'PERIOD',
      periodLabel: period.label,
      data: { expense: pl.expense, cogs: pl.cogs, operatingExpenses: pl.operatingExpenses, ...meta },
    };
  }

  if (/\b(receivable|ar\b|customers? overdue|overdue invoice)/i.test(q)) {
    const ar = await buildArAging(opts.companyId);
    const overdue = ar.rows
      .flatMap((r) => r.documents.filter((d) => d.bucket !== 'current').map((d) => ({ partner: r.partner, ...d })))
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 8);
    if (/\boverdue\b/i.test(q)) {
      const names = overdue.map((d) => `${d.partner} ${d.number} ${fmt(d.balance)}`).join('; ') || 'none';
      return {
        answer: `Current overdue receivables total ${fmt(round2(ar.totals.total - ar.totals.current))}. Top overdue: ${names}. This is a current snapshot, not historical aging.`,
        kind: 'SNAPSHOT',
        periodLabel: 'Current Snapshot',
        data: { overdue, totals: ar.totals },
      };
    }
    return {
      answer: `Total receivables outstanding (current snapshot) are ${fmt(ar.totals.total)}.`,
      kind: 'SNAPSHOT',
      periodLabel: 'Current Snapshot',
      data: { totals: ar.totals },
    };
  }

  if (/\b(payable|ap\b|vendor.*due)\b/i.test(q)) {
    const ap = await buildApAging(opts.companyId);
    return {
      answer: `Total payables outstanding (current snapshot) are ${fmt(ap.totals.total)}.`,
      kind: 'SNAPSHOT',
      periodLabel: 'Current Snapshot',
      data: { totals: ap.totals },
    };
  }

  if (/\b(cash|bank balance|liquidity)\b/i.test(q)) {
    const cb = await cashBank(opts.companyId);
    const names = cb.rows.map((r) => `${r.code} ${r.name}: ${fmt(r.balance)}`).join('; ');
    return {
      answer: `Cash and bank (as of today, posted GL) total ${fmt(cb.total)}. ${names}`,
      kind: 'AS_OF',
      periodLabel: 'As of today',
      data: cb,
    };
  }

  if (/\binventory\b/i.test(q)) {
    const products = await prisma.product.findMany({
      where: { companyId: opts.companyId, itemType: 'INVENTORY', active: true },
    });
    const total = round2(products.reduce((s, p) => s + p.inventoryValue, 0));
    const gl = await glBalance(opts.companyId, '1400');
    return {
      answer: `Current inventory valuation is ${fmt(total)} (on-hand × average cost). Inventory GL ${gl.code} ${gl.name} is ${fmt(gl.balance)}. Historical valuation snapshots are not available.`,
      kind: 'SNAPSHOT',
      periodLabel: 'Current Snapshot',
      data: { stockValue: total, gl: gl.balance },
    };
  }

  if (/\breconcil/i.test(q)) {
    const unmatched = await prisma.journalEntryLine.count({
      where: {
        entry: { companyId: opts.companyId, state: 'POSTED' },
        account: { isReconcilable: true },
        reconciledAt: null,
      },
    });
    const unmatchedStmt = await prisma.bankStatementLine.count({
      where: { statement: { companyId: opts.companyId }, reconciledAt: null },
    });
    return {
      answer: `Bank reconciliation is a current snapshot: ${unmatched} unmatched book line(s) and ${unmatchedStmt} unmatched statement line(s). Matching does not post accounting entries.`,
      kind: 'SNAPSHOT',
      periodLabel: 'Current Snapshot',
      data: { unmatchedBook: unmatched, unmatchedStatement: unmatchedStmt },
    };
  }

  const pl = await profitLossFromGl(opts.companyId, period.from, period.to);
  const ar = await buildArAging(opts.companyId);
  const ap = await buildApAging(opts.companyId);
  const cb = await cashBank(opts.companyId);
  return {
    answer: `For ${period.label}: revenue ${fmt(pl.revenue)}, expenses ${fmt(pl.expense)}, net profit ${fmt(pl.netProfit)}. As of today: cash & bank ${fmt(cb.total)}, receivables ${fmt(ar.totals.total)}, payables ${fmt(ap.totals.total)}.`,
    kind: 'PERIOD',
    periodLabel: period.label,
    data: {
      revenue: pl.revenue,
      expense: pl.expense,
      netProfit: pl.netProfit,
      cashBank: cb.total,
      ar: ar.totals.total,
      ap: ap.totals.total,
      ...meta,
    },
  };
}
