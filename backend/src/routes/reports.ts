import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { entryDateInRange, PERIOD_PRESETS, periodMeta, resolveCompanyPeriod, type ReportKind } from '../services/reportPeriod.js';
import { buildApAging, buildArAging, buildPartnerStatement } from '../services/partnerReports.js';
import { profitLossFromGl } from '../services/profitLoss.js';
import { billOutstanding, round2 } from '../services/totals.js';

const router = Router();
router.use(requireAuth);

async function periodFromQuery(
  req: { user?: { companyId: string }; query: Record<string, unknown> },
  kind: ReportKind = 'PERIOD',
) {
  return resolveCompanyPeriod(req.user!.companyId, {
    period: typeof req.query.period === 'string' ? req.query.period : undefined,
    from: typeof req.query.from === 'string' ? req.query.from : undefined,
    to: typeof req.query.to === 'string' ? req.query.to : undefined,
    kind,
  });
}

router.get('/presets', async (req, res) => {
  const period = await periodFromQuery(req);
  res.json({ presets: PERIOD_PRESETS, ...periodMeta(period) });
});

router.get('/catalog', async (req, res) => {
  const period = await periodFromQuery(req);
  res.json({
    ...periodMeta(period),
    groups: [
      {
        id: 'financial',
        label: 'Financial',
        items: [
          { id: 'pl', name: 'Profit & Loss', kind: 'PERIOD', path: '/reports' },
          { id: 'bs', name: 'Balance Sheet', kind: 'AS_OF', path: '/reports/balance-sheet' },
          { id: 'tb', name: 'Trial Balance', kind: 'PERIOD', path: '/reports/trial-balance' },
          { id: 'gl', name: 'General Ledger / Account Ledger', kind: 'PERIOD', path: '/reports/general-ledger' },
          { id: 'bank', name: 'Cash & Bank Book', kind: 'PERIOD', path: '/reports/bank-summary' },
          { id: 'day', name: 'Day Book / Journal Register', kind: 'PERIOD', path: '/reports/day-book' },
          { id: 'exp', name: 'Expense by Account', kind: 'PERIOD', path: '/reports/expenses' },
          { id: 'payreg', name: 'Receipt / Payment Register', kind: 'PERIOD', path: '/reports/payment-register' },
          { id: 'cf', name: 'Cash Flow', kind: 'PERIOD', path: '/reports/cash-flow' },
        ],
      },
      {
        id: 'ar',
        label: 'Receivables',
        items: [
          { id: 'ar', name: 'AR Aging', kind: 'SNAPSHOT', path: '/reports/ar-aging', note: 'Current outstanding aging' },
          { id: 'cust', name: 'Customer Statement', kind: 'PERIOD', path: '/reports/customer-statement' },
          { id: 'oi', name: 'Outstanding Customer Invoices', kind: 'SNAPSHOT', path: '/reports/outstanding-invoices' },
          { id: 'payreg', name: 'Collections / Receipts', kind: 'PERIOD', path: '/reports/payment-register' },
        ],
      },
      {
        id: 'ap',
        label: 'Payables',
        items: [
          { id: 'ap', name: 'AP Aging', kind: 'SNAPSHOT', path: '/reports/ap-aging', note: 'Current outstanding aging' },
          { id: 'vend', name: 'Vendor Statement', kind: 'PERIOD', path: '/reports/vendor-statement' },
          { id: 'ob', name: 'Outstanding Vendor Bills', kind: 'SNAPSHOT', path: '/reports/outstanding-bills' },
          { id: 'purch', name: 'Purchase / Vendor Bill Register', kind: 'PERIOD', path: '/reports/purchases' },
        ],
      },
      {
        id: 'sales',
        label: 'Sales',
        items: [
          { id: 'sales', name: 'Sales Register', kind: 'PERIOD', path: '/reports/sales' },
          { id: 'cogs', name: 'Gross Profit / Product Margin', kind: 'PERIOD', path: '/reports/cogs' },
        ],
      },
      {
        id: 'inv',
        label: 'Inventory',
        items: [
          { id: 'inv', name: 'Stock Valuation', kind: 'SNAPSHOT', path: '/reports/inventory', note: 'Current on-hand valuation' },
          { id: 'move', name: 'Stock Movement / Ledger', kind: 'PERIOD', path: '/reports/inventory-movement' },
          { id: 'ivgl', name: 'Inventory vs GL', kind: 'SNAPSHOT', path: '/reports/inventory-vs-gl' },
        ],
      },
      {
        id: 'control',
        label: 'Control',
        items: [
          { id: 'recon', name: 'Bank Reconciliation', kind: 'SNAPSHOT', path: '/reconciliation' },
          { id: 'ctrl', name: 'Period Close / Drafts / Exceptions', kind: 'SNAPSHOT', path: '/reports/control' },
        ],
      },
    ],
    gaps: [
      'Historical AR/AP aging reconstruction is not supported.',
      'Historical inventory valuation snapshots are not supported.',
      'Multi-currency FX, bank feeds, OCR, and consolidation are out of V1.',
    ],
  });
});

router.get('/profit-loss', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const pl = await profitLossFromGl(companyId, period.from, period.to);

  res.json({
    ...periodMeta(period),
    income: pl.revenue,
    revenue: pl.revenue,
    cogs: pl.cogs,
    grossProfit: pl.grossProfit,
    operatingExpenses: pl.operatingExpenses,
    expense: pl.expense,
    netProfit: pl.netProfit,
    accounts: pl.byAccount.map((a) => ({
      name: a.name,
      type: a.type,
      code: a.code,
      balance: a.balance,
    })),
  });
});

router.get('/balance-sheet', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req, 'AS_OF');
  const dateFilter = period.to ? entryDateInRange({ lte: period.to }) : {};

  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      account: { type: { in: ['ASSET', 'LIABILITY', 'EQUITY'] } },
    },
    include: { account: true },
  });

  // Include unclosed P&L so Assets = Liabilities + Equity
  const plLines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      account: { type: { in: ['INCOME', 'EXPENSE'] } },
    },
    include: { account: true },
  });
  let income = 0;
  let expense = 0;
  for (const line of plLines) {
    if (line.account.type === 'INCOME') income += line.credit - line.debit;
    else expense += line.debit - line.credit;
  }
  const currentEarnings = Math.round((income - expense) * 100) / 100;

  const groups: Record<string, { name: string; type: string; balance: number; code?: string }> = {};

  for (const line of lines) {
    const key = line.accountId;
    if (!groups[key]) {
      groups[key] = { name: line.account.name, type: line.account.type, balance: 0, code: line.account.code };
    }
    if (line.account.type === 'ASSET') {
      groups[key].balance += line.debit - line.credit;
    } else {
      groups[key].balance += line.credit - line.debit;
    }
  }

  if (Math.abs(currentEarnings) >= 0.005) {
    groups['__current_earnings__'] = {
      name: 'Current Year Earnings (unclosed)',
      type: 'EQUITY',
      balance: currentEarnings,
      code: 'CYE',
    };
  }

  function assetSection(code?: string) {
    if (!code) return 'Other';
    if (['1100', '1110', '1200', '1300', '1400', '1500', '1600'].includes(code) || code.startsWith('11') || code.startsWith('12') || code.startsWith('13') || code.startsWith('14') || code.startsWith('15') || code.startsWith('16')) {
      return 'Current Assets';
    }
    if (code.startsWith('17') || code.startsWith('18') || code.startsWith('19')) return 'Non-Current Assets';
    if (code.startsWith('1')) return 'Other Assets';
    return 'Other';
  }

  const accounts = Object.values(groups)
    .map((a) => ({
      ...a,
      balance: Math.round(a.balance * 100) / 100,
      section: a.type === 'ASSET' ? assetSection(a.code) : a.type,
    }))
    .sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')));
  const assets = accounts.filter((a) => a.type === 'ASSET').reduce((s, a) => s + a.balance, 0);
  const liabilities = accounts.filter((a) => a.type === 'LIABILITY').reduce((s, a) => s + a.balance, 0);
  const equity = accounts.filter((a) => a.type === 'EQUITY').reduce((s, a) => s + a.balance, 0);
  const assetsR = Math.round(assets * 100) / 100;
  const liabR = Math.round(liabilities * 100) / 100;
  const equityR = Math.round(equity * 100) / 100;
  const ppeCost = Math.round(
    accounts.filter((a) => a.code && a.code.startsWith('17') && a.code !== '1700').reduce((s, a) => s + a.balance, 0) * 100,
  ) / 100;
  const accumDep = Math.round(
    accounts.filter((a) => a.code && a.code.startsWith('18')).reduce((s, a) => s + a.balance, 0) * 100,
  ) / 100;

  res.json({
    ...periodMeta(period),
    assets: assetsR,
    liabilities: liabR,
    equity: equityR,
    currentEarnings,
    balanced: Math.abs(assetsR - (liabR + equityR)) < 0.02,
    fixedAssetsAtCost: ppeCost,
    accumulatedDepreciation: accumDep,
    netPropertyPlantEquipment: Math.round((ppeCost + accumDep) * 100) / 100, // accum is negative (credit bal)
    accounts,
  });
});

router.get('/general-ledger', async (req, res) => {
  const companyId = req.user!.companyId;
  const accountId = req.query.accountId as string | undefined;
  const period = await periodFromQuery(req);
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
    orderBy: [{ entry: { date: 'asc' } }, { id: 'asc' }],
  });

  let openingBalance = 0;
  if (accountId && period.from) {
    const prior = await prisma.journalEntryLine.findMany({
      where: { accountId, entry: { companyId, state: 'POSTED', date: { lt: period.from } } },
    });
    openingBalance = round2(prior.reduce((s, l) => s + l.debit - l.credit, 0));
  }

  let running = openingBalance;
  const ledger = lines.map((l) => {
    running = round2(running + l.debit - l.credit);
    return { ...l, runningBalance: running };
  });
  const movement = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
  const closingBalance = round2(openingBalance + movement);

  res.json({
    ...periodMeta(period),
    accountId: accountId || null,
    openingBalance,
    movement,
    closingBalance,
    lines: ledger,
  });
});

router.get('/trial-balance', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);

  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    orderBy: { code: 'asc' },
  });

  const openingLines = period.from
    ? await prisma.journalEntryLine.findMany({
        where: { entry: { companyId, state: 'POSTED', date: { lt: period.from } } },
        select: { accountId: true, debit: true, credit: true },
      })
    : [];

  const movementLines = await prisma.journalEntryLine.findMany({
    where: {
      entry: {
        companyId,
        state: 'POSTED',
        ...(period.from && period.to
          ? entryDateInRange({ gte: period.from, lte: period.to })
          : period.to
            ? entryDateInRange({ lte: period.to })
            : {}),
      },
    },
    select: { accountId: true, debit: true, credit: true },
  });

  const openingMap = new Map<string, { debit: number; credit: number }>();
  for (const line of openingLines) {
    const cur = openingMap.get(line.accountId) ?? { debit: 0, credit: 0 };
    cur.debit += line.debit;
    cur.credit += line.credit;
    openingMap.set(line.accountId, cur);
  }
  const moveMap = new Map<string, { debit: number; credit: number }>();
  for (const line of movementLines) {
    const cur = moveMap.get(line.accountId) ?? { debit: 0, credit: 0 };
    cur.debit += line.debit;
    cur.credit += line.credit;
    moveMap.set(line.accountId, cur);
  }

  function netSides(debit: number, credit: number) {
    const net = Math.round((debit - credit) * 100) / 100;
    return { debit: net > 0 ? net : 0, credit: net < 0 ? Math.abs(net) : 0 };
  }

  const rows = accounts
    .map((account) => {
      const open = openingMap.get(account.id) ?? { debit: 0, credit: 0 };
      const move = moveMap.get(account.id) ?? { debit: 0, credit: 0 };
      const openNet = netSides(open.debit, open.credit);
      const closeNet = netSides(open.debit + move.debit, open.credit + move.credit);
      const periodDebit = Math.round(move.debit * 100) / 100;
      const periodCredit = Math.round(move.credit * 100) / 100;
      return {
        code: account.code,
        name: account.name,
        type: account.type,
        openingDebit: openNet.debit,
        openingCredit: openNet.credit,
        periodDebit,
        periodCredit,
        closingDebit: closeNet.debit,
        closingCredit: closeNet.credit,
        debit: closeNet.debit,
        credit: closeNet.credit,
      };
    })
    .filter(
      (r) =>
        r.openingDebit ||
        r.openingCredit ||
        r.periodDebit ||
        r.periodCredit ||
        r.closingDebit ||
        r.closingCredit,
    );

  const totalDebit = Math.round(rows.reduce((s, r) => s + r.closingDebit, 0) * 100) / 100;
  const totalCredit = Math.round(rows.reduce((s, r) => s + r.closingCredit, 0) * 100) / 100;

  res.json({
    ...periodMeta(period),
    kind: 'trial-balance',
    rows,
    totalDebit,
    totalCredit,
    totalOpeningDebit: Math.round(rows.reduce((s, r) => s + r.openingDebit, 0) * 100) / 100,
    totalOpeningCredit: Math.round(rows.reduce((s, r) => s + r.openingCredit, 0) * 100) / 100,
    totalPeriodDebit: Math.round(rows.reduce((s, r) => s + r.periodDebit, 0) * 100) / 100,
    totalPeriodCredit: Math.round(rows.reduce((s, r) => s + r.periodCredit, 0) * 100) / 100,
    balanced: Math.abs(totalDebit - totalCredit) < 0.01,
  });
});

router.get('/ar-aging', async (req, res) => {
  const period = await periodFromQuery(req, 'SNAPSHOT');
  const data = await buildArAging(req.user!.companyId);
  res.json({ ...periodMeta(period), ...data, periodLabel: 'Current Snapshot' });
});

router.get('/ap-aging', async (req, res) => {
  const period = await periodFromQuery(req, 'SNAPSHOT');
  const data = await buildApAging(req.user!.companyId);
  res.json({ ...periodMeta(period), ...data, periodLabel: 'Current Snapshot' });
});

router.get('/customer-statement', async (req, res) => {
  try {
    const partnerId = String(req.query.partnerId || '');
    if (!partnerId) return res.status(400).json({ error: 'partnerId required' });
    const period = await periodFromQuery(req);
    const data = await buildPartnerStatement(
      req.user!.companyId,
      partnerId,
      period.from || undefined,
      period.to || undefined,
      'customer',
    );
    res.json({ ...periodMeta(period), ...data });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.get('/vendor-statement', async (req, res) => {
  try {
    const partnerId = String(req.query.partnerId || '');
    if (!partnerId) return res.status(400).json({ error: 'partnerId required' });
    const period = await periodFromQuery(req);
    const data = await buildPartnerStatement(
      req.user!.companyId,
      partnerId,
      period.from || undefined,
      period.to || undefined,
      'vendor',
    );
    res.json({ ...periodMeta(period), ...data });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
});

router.get('/sales', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const dateFilter = period.from && period.to
    ? { invoiceDate: { gte: period.from, lte: period.to } }
    : {};

  const invoices = await prisma.invoice.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] }, ...dateFilter },
    include: { partner: true, lines: { include: { product: true } } },
  });

  const byCustomer = new Map<string, { name: string; total: number; count: number }>();
  const byProduct = new Map<string, { name: string; qty: number; total: number }>();
  const byMonth = new Map<string, number>();
  let revenue = 0;

  for (const inv of invoices) {
    revenue += inv.subtotal;
    const cust = byCustomer.get(inv.partnerId) || { name: inv.partner.name, total: 0, count: 0 };
    cust.total += inv.total;
    cust.count += 1;
    byCustomer.set(inv.partnerId, cust);

    const mk = `${inv.invoiceDate.getFullYear()}-${String(inv.invoiceDate.getMonth() + 1).padStart(2, '0')}`;
    byMonth.set(mk, (byMonth.get(mk) || 0) + inv.subtotal);

    for (const line of inv.lines) {
      const key = line.productId || line.description;
      const row = byProduct.get(key) || { name: line.product?.name || line.description, qty: 0, total: 0 };
      row.qty += line.quantity;
      row.total += line.lineTotal;
      byProduct.set(key, row);
    }
  }

  res.json({
    ...periodMeta(period),
    revenue: Math.round(revenue * 100) / 100,
    invoiceCount: invoices.length,
    byMonth: Array.from(byMonth.entries()).map(([month, total]) => ({ month, total: Math.round(total * 100) / 100 })).sort((a, b) => a.month.localeCompare(b.month)),
    byCustomer: Array.from(byCustomer.values()).map((r) => ({ ...r, total: Math.round(r.total * 100) / 100 })).sort((a, b) => b.total - a.total),
    byProduct: Array.from(byProduct.values()).map((r) => ({ ...r, total: Math.round(r.total * 100) / 100 })).sort((a, b) => b.total - a.total),
  });
});

router.get('/expenses', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const dateFilter = period.from && period.to
    ? entryDateInRange({ gte: period.from, lte: period.to })
    : {};

  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, state: 'POSTED', ...dateFilter },
      account: { type: 'EXPENSE' },
    },
    include: { account: true, partner: true, entry: true },
  });

  const byAccount = new Map<string, { code: string; name: string; total: number }>();
  const byVendor = new Map<string, { name: string; total: number }>();
  const byMonth = new Map<string, number>();
  let total = 0;

  for (const line of lines) {
    const net = line.debit - line.credit;
    if (Math.abs(net) < 0.005) continue;
    total += net;
    const acc = byAccount.get(line.accountId) || { code: line.account.code, name: line.account.name, total: 0 };
    acc.total += net;
    byAccount.set(line.accountId, acc);
    if (line.partner) {
      const v = byVendor.get(line.partnerId!) || { name: line.partner.name, total: 0 };
      v.total += net;
      byVendor.set(line.partnerId!, v);
    }
    const mk = `${line.entry.date.getFullYear()}-${String(line.entry.date.getMonth() + 1).padStart(2, '0')}`;
    byMonth.set(mk, (byMonth.get(mk) || 0) + net);
  }

  res.json({
    ...periodMeta(period),
    total: Math.round(total * 100) / 100,
    byAccount: Array.from(byAccount.values()).map((r) => ({ ...r, total: Math.round(r.total * 100) / 100 })).sort((a, b) => b.total - a.total),
    byVendor: Array.from(byVendor.values()).map((r) => ({ ...r, total: Math.round(r.total * 100) / 100 })).sort((a, b) => b.total - a.total),
    byMonth: Array.from(byMonth.entries()).map(([month, amount]) => ({ month, total: Math.round(amount * 100) / 100 })).sort((a, b) => a.month.localeCompare(b.month)),
  });
});

router.get('/cash-flow', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const from = period.from;
  const to = period.to || new Date();

  const bankCodes = ['1100', '1110', '1200'];
  const accounts = await prisma.account.findMany({ where: { companyId, code: { in: bankCodes } } });
  const accountIds = accounts.map((a) => a.id);

  let opening = 0;
  if (from) {
    const prior = await prisma.journalEntryLine.findMany({
      where: { accountId: { in: accountIds }, entry: { companyId, state: 'POSTED', date: { lt: from } } },
    });
    opening = prior.reduce((s, l) => s + l.debit - l.credit, 0);
  }

  const periodLines = await prisma.journalEntryLine.findMany({
    where: {
      accountId: { in: accountIds },
      entry: {
        companyId,
        state: 'POSTED',
        ...(from && to ? entryDateInRange({ gte: from, lte: to }) : {}),
      },
    },
  });
  let cashIn = 0;
  let cashOut = 0;
  for (const l of periodLines) {
    if (l.debit > 0) cashIn += l.debit;
    if (l.credit > 0) cashOut += l.credit;
  }
  opening = Math.round(opening * 100) / 100;
  cashIn = Math.round(cashIn * 100) / 100;
  cashOut = Math.round(cashOut * 100) / 100;
  const closing = Math.round((opening + cashIn - cashOut) * 100) / 100;

  res.json({
    ...periodMeta(period),
    openingCash: opening,
    cashIn,
    cashOut,
    netCashFlow: Math.round((cashIn - cashOut) * 100) / 100,
    closingCash: closing,
  });
});

router.get('/bank-summary', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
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
  for (const acc of accounts) {
    const prior = period.from
      ? await prisma.journalEntryLine.findMany({
          where: { accountId: acc.id, entry: { companyId, state: 'POSTED', date: { lt: period.from } } },
        })
      : [];
    const opening = prior.reduce((s, l) => s + l.debit - l.credit, 0);
    const lines = await prisma.journalEntryLine.findMany({
      where: {
        accountId: acc.id,
        entry: {
          companyId,
          state: 'POSTED',
          ...(period.from && period.to ? entryDateInRange({ gte: period.from, lte: period.to }) : {}),
        },
      },
    });
    const receipts = lines.reduce((s, l) => s + l.debit, 0);
    const payments = lines.reduce((s, l) => s + l.credit, 0);
    const closing = opening + receipts - payments;
    const unreconciled = await prisma.journalEntryLine.count({
      where: { accountId: acc.id, reconciledAt: null, entry: { companyId, state: 'POSTED' }, OR: [{ debit: { gt: 0 } }, { credit: { gt: 0 } }] },
    });
    rows.push({
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      opening: Math.round(opening * 100) / 100,
      receipts: Math.round(receipts * 100) / 100,
      payments: Math.round(payments * 100) / 100,
      closing: Math.round(closing * 100) / 100,
      unreconciledLines: unreconciled,
    });
  }

  res.json({ ...periodMeta(period), rows });
});

router.get('/inventory-valuation', async (req, res) => {
  const products = await prisma.product.findMany({
    where: { companyId: req.user!.companyId, itemType: 'INVENTORY', active: true },
    orderBy: { name: 'asc' },
  });
  const rows = products.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    uom: p.uom,
    qtyOnHand: p.qtyOnHand,
    avgCost: p.avgCost,
    inventoryValue: p.inventoryValue,
    salePrice: p.salePrice,
    reorderLevel: p.reorderLevel,
  }));
  const totalValue = Math.round(rows.reduce((s, r) => s + r.inventoryValue, 0) * 100) / 100;
  const period = await periodFromQuery(req, 'SNAPSHOT');
  res.json({ ...periodMeta(period), asOf: new Date().toISOString(), totalValue, rows, periodLabel: 'Current Snapshot' });
});

router.get('/inventory-movement', async (req, res) => {
  const companyId = req.user!.companyId;
  const productId = req.query.productId as string | undefined;
  const period = await periodFromQuery(req);
  const moves = await prisma.stockMove.findMany({
    where: {
      companyId,
      ...(productId ? { productId } : {}),
      ...(period.from && period.to ? { createdAt: { gte: period.from, lte: period.to } } : {}),
    },
    include: { product: true },
    orderBy: { createdAt: 'asc' },
  });
  res.json({
    ...periodMeta(period),
    rows: moves.map((m) => ({
      date: m.createdAt,
      sku: m.product.sku,
      product: m.product.name,
      type: m.moveType,
      quantity: m.quantity,
      unitCost: m.unitCost,
      totalValue: m.totalValue,
      qtyAfter: m.qtyAfter,
      valueAfter: m.valueAfter,
      avgCostAfter: m.avgCostAfter,
      reference: m.reference,
    })),
  });
});

router.get('/cogs-gross-profit', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const pl = await profitLossFromGl(companyId, period.from, period.to);

  // Inventory-level analysis (must sum to GL COGS for the same period)
  const saleMoves = await prisma.stockMove.findMany({
    where: { companyId, moveType: { in: ['SALE', 'SALE_RETURN'] } },
    include: { product: true },
    orderBy: { createdAt: 'asc' },
  });

  const invoiceIds = [...new Set(saleMoves.map((m) => m.invoiceId).filter(Boolean))] as string[];
  const invoices = invoiceIds.length
    ? await prisma.invoice.findMany({
        where: { id: { in: invoiceIds } },
        include: { entries: { include: { lines: { include: { account: true } } } } },
      })
    : [];
  const invById = new Map(invoices.map((i) => [i.id, i]));

  const details = [];
  let moveCogs = 0;
  for (const m of saleMoves) {
    const inv = m.invoiceId ? invById.get(m.invoiceId) : undefined;
    const invDate = inv?.invoiceDate;
    if (period.from && period.to && invDate) {
      if (invDate < period.from || invDate > period.to) continue;
    } else if (period.from && period.to) {
      if (m.createdAt < period.from || m.createdAt > period.to) continue;
    }
    const amount = Math.round(Math.abs(m.totalValue) * 100) / 100;
    const signed = m.moveType === 'SALE_RETURN' ? -amount : amount;
    moveCogs = Math.round((moveCogs + signed) * 100) / 100;

    let cogsJeRef: string | null = null;
    let invJeRef: string | null = null;
    if (inv?.entries?.length) {
      for (const je of inv.entries) {
        for (const l of je.lines) {
          if (l.account.code === '5100' && l.debit > 0) cogsJeRef = je.reference || je.id;
          if (l.account.code === '1400' && l.credit > 0) invJeRef = je.reference || je.id;
        }
      }
    }

    details.push({
      saleReference: m.reference || inv?.number || m.id,
      sku: m.product.sku,
      quantitySold: Math.abs(m.quantity),
      unitCostUsed: m.unitCost,
      cogsAmount: signed,
      moveType: m.moveType,
      cogsGlReference: cogsJeRef,
      inventoryGlReference: invJeRef,
    });
  }

  res.json({
    ...periodMeta(period),
    salesRevenue: pl.salesRevenue,
    serviceRevenue: pl.serviceRevenue,
    otherIncome: pl.otherIncome,
    revenue: pl.revenue,
    cogs: pl.cogs,
    stockMoveCogs: moveCogs,
    cogsReconciled: Math.abs(pl.cogs - moveCogs) < 0.02,
    grossProfit: pl.grossProfit,
    grossMarginPct: pl.grossMarginPct,
    details,
  });
});

router.get('/day-book', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const entries = await prisma.journalEntry.findMany({
    where: {
      companyId,
      state: 'POSTED',
      ...(period.from && period.to ? { date: { gte: period.from, lte: period.to } } : {}),
    },
    include: { journal: true, lines: { include: { account: true } } },
    orderBy: { date: 'asc' },
  });
  res.json({
    ...periodMeta(period),
    rows: entries.map((e) => ({
      id: e.id,
      date: e.date,
      reference: e.reference,
      journal: e.journal.name,
      memo: e.memo,
      debit: round2(e.lines.reduce((s, l) => s + l.debit, 0)),
      credit: round2(e.lines.reduce((s, l) => s + l.credit, 0)),
    })),
  });
});

router.get('/payment-register', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const payments = await prisma.payment.findMany({
    where: {
      companyId,
      status: { not: 'CANCELLED' },
      ...(period.from && period.to ? { date: { gte: period.from, lte: period.to } } : {}),
    },
    include: { partner: true },
    orderBy: { date: 'asc' },
  });
  res.json({
    ...periodMeta(period),
    receipts: round2(payments.filter((p) => p.type === 'INBOUND').reduce((s, p) => s + p.amount, 0)),
    paymentsOut: round2(payments.filter((p) => p.type === 'OUTBOUND').reduce((s, p) => s + p.amount, 0)),
    rows: payments.map((p) => ({
      id: p.id,
      date: p.date,
      number: p.number,
      type: p.type,
      partner: p.partner.name,
      amount: p.amount,
      status: p.status,
    })),
  });
});

router.get('/outstanding-invoices', async (req, res) => {
  const period = await periodFromQuery(req, 'SNAPSHOT');
  const invoices = await prisma.invoice.findMany({
    where: { companyId: req.user!.companyId, status: { in: ['POSTED', 'PAID'] } },
    include: { partner: true },
    orderBy: { dueDate: 'asc' },
  });
  const rows = invoices
    .map((inv) => ({
      id: inv.id,
      number: inv.number,
      customer: inv.partner.name,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      total: inv.total,
      paid: inv.amountPaid,
      balance: round2(inv.total - inv.amountPaid),
    }))
    .filter((r) => r.balance > 0.01);
  res.json({
    ...periodMeta(period),
    periodLabel: 'Current Snapshot',
    total: round2(rows.reduce((s, r) => s + r.balance, 0)),
    rows,
  });
});

router.get('/outstanding-bills', async (req, res) => {
  const period = await periodFromQuery(req, 'SNAPSHOT');
  const bills = await prisma.bill.findMany({
    where: { companyId: req.user!.companyId, status: { in: ['POSTED', 'PAID'] } },
    include: { partner: true },
    orderBy: { dueDate: 'asc' },
  });
  const rows = bills
    .map((bill) => ({
      id: bill.id,
      number: bill.number,
      vendor: bill.partner.name,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      total: bill.total,
      outstanding: billOutstanding(bill),
    }))
    .filter((r) => r.outstanding > 0.01);
  res.json({
    ...periodMeta(period),
    periodLabel: 'Current Snapshot',
    total: round2(rows.reduce((s, r) => s + r.outstanding, 0)),
    rows,
  });
});

router.get('/purchases', async (req, res) => {
  const companyId = req.user!.companyId;
  const period = await periodFromQuery(req);
  const bills = await prisma.bill.findMany({
    where: {
      companyId,
      status: { in: ['POSTED', 'PAID'] },
      ...(period.from && period.to ? { billDate: { gte: period.from, lte: period.to } } : {}),
    },
    include: { partner: true, lines: { include: { product: true } } },
  });
  const byVendor = new Map<string, { name: string; total: number; count: number }>();
  const byProduct = new Map<string, { name: string; qty: number; total: number }>();
  let total = 0;
  for (const bill of bills) {
    total += bill.total;
    const v = byVendor.get(bill.partnerId) || { name: bill.partner.name, total: 0, count: 0 };
    v.total += bill.total;
    v.count += 1;
    byVendor.set(bill.partnerId, v);
    for (const line of bill.lines) {
      const key = line.productId || line.description;
      const row = byProduct.get(key) || { name: line.product?.name || line.description, qty: 0, total: 0 };
      row.qty += line.quantity;
      row.total += line.lineTotal;
      byProduct.set(key, row);
    }
  }
  res.json({
    ...periodMeta(period),
    total: round2(total),
    billCount: bills.length,
    byVendor: Array.from(byVendor.values()).sort((a, b) => b.total - a.total),
    byProduct: Array.from(byProduct.values()).sort((a, b) => b.total - a.total),
  });
});

router.get('/inventory-vs-gl', async (req, res) => {
  const period = await periodFromQuery(req, 'SNAPSHOT');
  const products = await prisma.product.findMany({
    where: { companyId: req.user!.companyId, itemType: 'INVENTORY', active: true },
  });
  const stock = round2(products.reduce((s, p) => s + p.inventoryValue, 0));
  const acc = await prisma.account.findFirst({ where: { companyId: req.user!.companyId, code: '1400' } });
  let gl = 0;
  if (acc) {
    const lines = await prisma.journalEntryLine.findMany({
      where: { accountId: acc.id, entry: { companyId: req.user!.companyId, state: 'POSTED' } },
    });
    gl = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
  }
  res.json({
    ...periodMeta(period),
    periodLabel: 'Current Snapshot',
    stockValue: stock,
    inventoryGl: gl,
    difference: round2(stock - gl),
    reconciled: Math.abs(stock - gl) < 0.02,
  });
});

router.get('/control', async (req, res) => {
  const period = await periodFromQuery(req, 'SNAPSHOT');
  const companyId = req.user!.companyId;
  const [draftInvoices, draftBills, draftJournals, closedPeriods, reversals] = await Promise.all([
    prisma.invoice.count({ where: { companyId, status: 'DRAFT' } }),
    prisma.bill.count({ where: { companyId, status: 'DRAFT' } }),
    prisma.journalEntry.count({ where: { companyId, state: 'DRAFT' } }),
    prisma.accountingPeriod.findMany({ where: { companyId }, orderBy: { periodKey: 'desc' } }),
    prisma.journalEntry.count({ where: { companyId, isReversal: true } }),
  ]);
  res.json({
    ...periodMeta(period),
    periodLabel: 'Current Snapshot',
    drafts: { invoices: draftInvoices, bills: draftBills, journals: draftJournals },
    closedPeriods,
    reversals,
  });
});

export default router;
