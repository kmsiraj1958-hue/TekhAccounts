import { prisma } from '../lib/prisma.js';
import { getAccountByCode, getJournalByType, ensureExtendedAccounts } from './accounting.js';
import { round2 } from './totals.js';
import { assertPeriodOpen } from './periodLock.js';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const FA_ACCOUNTS: Array<{
  code: string;
  name: string;
  type: 'ASSET' | 'INCOME' | 'EXPENSE';
  parentCode: string;
}> = [
  { code: '1500', name: 'Prepayments', type: 'ASSET', parentCode: '1000' },
  { code: '1600', name: 'Other Current Assets', type: 'ASSET', parentCode: '1000' },
  { code: '1700', name: 'Property, Plant & Equipment', type: 'ASSET', parentCode: '1000' },
  { code: '1710', name: 'Land', type: 'ASSET', parentCode: '1700' },
  { code: '1720', name: 'Buildings', type: 'ASSET', parentCode: '1700' },
  { code: '1730', name: 'Plant & Machinery', type: 'ASSET', parentCode: '1700' },
  { code: '1740', name: 'Vehicles', type: 'ASSET', parentCode: '1700' },
  { code: '1750', name: 'Furniture & Fixtures', type: 'ASSET', parentCode: '1700' },
  { code: '1760', name: 'Computers & IT Equipment', type: 'ASSET', parentCode: '1700' },
  { code: '1770', name: 'Office Equipment', type: 'ASSET', parentCode: '1700' },
  { code: '1780', name: 'Leasehold Improvements', type: 'ASSET', parentCode: '1700' },
  { code: '1790', name: 'Other Fixed Assets', type: 'ASSET', parentCode: '1700' },
  { code: '1800', name: 'Accumulated Depreciation', type: 'ASSET', parentCode: '1000' },
  { code: '1820', name: 'Accum. Dep. — Buildings', type: 'ASSET', parentCode: '1800' },
  { code: '1830', name: 'Accum. Dep. — Plant & Machinery', type: 'ASSET', parentCode: '1800' },
  { code: '1840', name: 'Accum. Dep. — Vehicles', type: 'ASSET', parentCode: '1800' },
  { code: '1850', name: 'Accum. Dep. — Furniture', type: 'ASSET', parentCode: '1800' },
  { code: '1860', name: 'Accum. Dep. — Computers & IT', type: 'ASSET', parentCode: '1800' },
  { code: '1870', name: 'Accum. Dep. — Office Equipment', type: 'ASSET', parentCode: '1800' },
  { code: '1880', name: 'Accum. Dep. — Leasehold', type: 'ASSET', parentCode: '1800' },
  { code: '1890', name: 'Accum. Dep. — Other FA', type: 'ASSET', parentCode: '1800' },
  { code: '1900', name: 'Long-Term Deposits', type: 'ASSET', parentCode: '1000' },
  { code: '1910', name: 'Long-Term Investments', type: 'ASSET', parentCode: '1000' },
  { code: '1920', name: 'Intangible Assets', type: 'ASSET', parentCode: '1000' },
  { code: '1930', name: 'Accumulated Amortization', type: 'ASSET', parentCode: '1000' },
  { code: '4300', name: 'Gain on Asset Disposal', type: 'INCOME', parentCode: '4000' },
  { code: '5400', name: 'Depreciation Expense', type: 'EXPENSE', parentCode: '5000' },
  { code: '5410', name: 'Amortization Expense', type: 'EXPENSE', parentCode: '5000' },
  { code: '5500', name: 'Loss on Asset Disposal', type: 'EXPENSE', parentCode: '5000' },
];

const DEFAULT_CATEGORIES: Array<{
  code: string;
  name: string;
  assetCode: string;
  accumCode: string | null;
  expenseCode: string | null;
  usefulLifeMonths: number;
  residualPercent: number;
  depreciable: boolean;
  decliningRate: number;
}> = [
  { code: 'LAND', name: 'Land', assetCode: '1710', accumCode: null, expenseCode: null, usefulLifeMonths: 0, residualPercent: 0, depreciable: false, decliningRate: 0 },
  { code: 'BLDG', name: 'Buildings', assetCode: '1720', accumCode: '1820', expenseCode: '5400', usefulLifeMonths: 240, residualPercent: 10, depreciable: true, decliningRate: 0 },
  { code: 'PLANT', name: 'Plant & Machinery', assetCode: '1730', accumCode: '1830', expenseCode: '5400', usefulLifeMonths: 120, residualPercent: 10, depreciable: true, decliningRate: 20 },
  { code: 'VEH', name: 'Vehicles', assetCode: '1740', accumCode: '1840', expenseCode: '5400', usefulLifeMonths: 60, residualPercent: 10, depreciable: true, decliningRate: 25 },
  { code: 'FURN', name: 'Furniture & Fixtures', assetCode: '1750', accumCode: '1850', expenseCode: '5400', usefulLifeMonths: 84, residualPercent: 5, depreciable: true, decliningRate: 0 },
  { code: 'IT', name: 'Computers & IT Equipment', assetCode: '1760', accumCode: '1860', expenseCode: '5400', usefulLifeMonths: 60, residualPercent: 10, depreciable: true, decliningRate: 0 },
  { code: 'OFF', name: 'Office Equipment', assetCode: '1770', accumCode: '1870', expenseCode: '5400', usefulLifeMonths: 60, residualPercent: 5, depreciable: true, decliningRate: 0 },
  { code: 'LHI', name: 'Leasehold Improvements', assetCode: '1780', accumCode: '1880', expenseCode: '5400', usefulLifeMonths: 60, residualPercent: 0, depreciable: true, decliningRate: 0 },
  { code: 'OTHER', name: 'Other Fixed Assets', assetCode: '1790', accumCode: '1890', expenseCode: '5400', usefulLifeMonths: 60, residualPercent: 5, depreciable: true, decliningRate: 0 },
];

function assertBalanced(lines: { debit: number; credit: number }[]) {
  const d = round2(lines.reduce((s, l) => s + l.debit, 0));
  const c = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) > 0.01) throw new Error(`Unbalanced journal: ${d} != ${c}`);
}

export async function ensureFixedAssetAccounts(companyId: string) {
  await ensureExtendedAccounts(companyId);

  // Ensure PPE parent exists before children
  for (const acc of FA_ACCOUNTS) {
    const exists = await prisma.account.findFirst({ where: { companyId, code: acc.code } });
    if (exists) continue;
    const parent = await prisma.account.findFirst({ where: { companyId, code: acc.parentCode } });
    await prisma.account.create({
      data: {
        companyId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        parentId: parent?.id ?? null,
      },
    });
  }

  const count = await prisma.assetCategory.count({ where: { companyId } });
  if (count === 0) {
    for (const cat of DEFAULT_CATEGORIES) {
      const assetAcc = await prisma.account.findFirstOrThrow({ where: { companyId, code: cat.assetCode } });
      const accum = cat.accumCode
        ? await prisma.account.findFirst({ where: { companyId, code: cat.accumCode } })
        : null;
      const exp = cat.expenseCode
        ? await prisma.account.findFirst({ where: { companyId, code: cat.expenseCode } })
        : null;
      await prisma.assetCategory.create({
        data: {
          companyId,
          code: cat.code,
          name: cat.name,
          assetAccountId: assetAcc.id,
          accumDepAccountId: accum?.id ?? null,
          depExpenseAccountId: exp?.id ?? null,
          usefulLifeMonths: cat.usefulLifeMonths,
          residualPercent: cat.residualPercent,
          decliningRate: cat.decliningRate,
          depreciable: cat.depreciable,
          method: 'STRAIGHT_LINE',
        },
      });
    }
  }
}

export function nbv(totalCost: number, accum: number) {
  return round2(Math.max(0, totalCost - accum));
}

/** Monthly depreciation for an asset, capped so NBV never falls below residual. */
export function calcMonthlyDepreciation(asset: {
  totalCost: number;
  residualValue: number;
  accumDepreciation: number;
  usefulLifeMonths: number;
  method: 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
  decliningRate: number;
  category?: { depreciable: boolean } | null;
}) {
  if (asset.category && !asset.category.depreciable) return 0;
  if (asset.usefulLifeMonths <= 0) return 0;
  const book = nbv(asset.totalCost, asset.accumDepreciation);
  const residual = round2(asset.residualValue);
  const room = round2(book - residual);
  if (room <= 0.005) return 0;

  let amount = 0;
  if (asset.method === 'DECLINING_BALANCE' && asset.decliningRate > 0) {
    amount = round2((book * asset.decliningRate) / 100 / 12);
  } else {
    const depreciable = round2(asset.totalCost - residual);
    amount = round2(depreciable / asset.usefulLifeMonths);
  }
  return round2(Math.min(amount, room));
}

export function periodBounds(periodKey: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!m) throw new Error('Period must be YYYY-MM');
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const start = new Date(y, mo, 1, 0, 0, 0, 0);
  const end = new Date(y, mo + 1, 0, 23, 59, 59, 999);
  return { start, end };
}

export async function capitalizeAsset(assetId: string, companyId: string, userId?: string) {
  const asset = await prisma.fixedAsset.findFirst({
    where: { id: assetId, companyId },
    include: { category: true },
  });
  if (!asset) throw new Error('Asset not found');
  if (asset.status !== 'DRAFT') throw new Error('Only draft assets can be capitalized');
  if (asset.totalCost <= 0) throw new Error('Total capitalized cost must be positive');
  await assertPeriodOpen(companyId, asset.acquisitionDate);

  await ensureFixedAssetAccounts(companyId);
  const misc = await getJournalByType(companyId, 'MISC');
  const creditAcc =
    asset.funding === 'CASH'
      ? await getAccountByCode(companyId, '1200')
      : asset.funding === 'BANK'
        ? await getAccountByCode(companyId, '1100')
        : asset.funding === 'OPENING'
          ? await getAccountByCode(companyId, '3050').catch(() => getAccountByCode(companyId, '3100'))
          : await getAccountByCode(companyId, '2100');

  const lines = [
    {
      accountId: asset.category.assetAccountId,
      partnerId: asset.partnerId,
      label: `Capitalize ${asset.code}`,
      debit: asset.totalCost,
      credit: 0,
    },
    {
      accountId: creditAcc.id,
      partnerId: asset.partnerId,
      label: `Capitalize ${asset.code}`,
      debit: 0,
      credit: asset.totalCost,
    },
  ];
  assertBalanced(lines);

  return prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: misc.id,
        date: asset.acquisitionDate,
        reference: asset.code,
        memo: `Asset capitalization ${asset.name}`,
        state: 'POSTED',
        fixedAssetId: asset.id,
        createdBy: userId,
        postedAt: new Date(),
        lines: { create: lines },
      },
    });
    return tx.fixedAsset.update({
      where: { id: asset.id },
      data: {
        status: 'ACTIVE',
        postedBy: userId,
        postedAt: new Date(),
      },
      include: { category: true, partner: true },
    });
  });
}

export async function previewDepreciation(companyId: string, periodKey: string, categoryId?: string) {
  await ensureFixedAssetAccounts(companyId);
  const { start, end } = periodBounds(periodKey);
  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId,
      status: { in: ['ACTIVE', 'FULLY_DEPRECIATED'] },
      depreciationStartDate: { lte: end },
      ...(categoryId ? { categoryId } : {}),
      category: { depreciable: true },
    },
    include: { category: true },
  });

  const rows = [];
  for (const a of assets) {
    if (a.status === 'FULLY_DEPRECIATED') continue;
    const existing = await prisma.depreciationEntry.findUnique({
      where: { assetId_periodKey: { assetId: a.id, periodKey } },
    });
    if (existing?.status === 'POSTED') continue;
    const amount = calcMonthlyDepreciation(a);
    if (amount <= 0) continue;
    const opening = nbv(a.totalCost, a.accumDepreciation);
    const closing = round2(opening - amount);
    rows.push({
      assetId: a.id,
      code: a.code,
      name: a.name,
      category: a.category.name,
      periodKey,
      periodStart: start,
      periodEnd: end,
      amount,
      openingNbv: opening,
      closingNbv: closing,
      accumAfter: round2(a.accumDepreciation + amount),
      alreadyDraft: !!existing,
    });
  }
  return rows;
}

export async function postDepreciationRun(
  companyId: string,
  periodKey: string,
  userId?: string,
  categoryId?: string,
) {
  const preview = await previewDepreciation(companyId, periodKey, categoryId);
  if (!preview.length) throw new Error('No assets eligible for depreciation in this period');
  const { end: depEnd } = periodBounds(periodKey);
  await assertPeriodOpen(companyId, depEnd);

  const misc = await getJournalByType(companyId, 'MISC');
  const { start, end } = periodBounds(periodKey);
  const posted = [];

  for (const row of preview) {
    const asset = await prisma.fixedAsset.findFirstOrThrow({
      where: { id: row.assetId, companyId },
      include: { category: true },
    });
    if (!asset.category.accumDepAccountId || !asset.category.depExpenseAccountId) {
      throw new Error(`Category ${asset.category.name} missing depreciation accounts`);
    }

    const existing = await prisma.depreciationEntry.findUnique({
      where: { assetId_periodKey: { assetId: asset.id, periodKey } },
    });
    if (existing?.status === 'POSTED') continue;

    const amount = calcMonthlyDepreciation(asset);
    if (amount <= 0) continue;
    const opening = nbv(asset.totalCost, asset.accumDepreciation);
    const accumAfter = round2(asset.accumDepreciation + amount);
    const closing = round2(asset.totalCost - accumAfter);

    const lines = [
      {
        accountId: asset.category.depExpenseAccountId,
        label: `Depreciation ${asset.code} ${periodKey}`,
        debit: amount,
        credit: 0,
      },
      {
        accountId: asset.category.accumDepAccountId,
        label: `Accum dep ${asset.code} ${periodKey}`,
        debit: 0,
        credit: amount,
      },
    ];
    assertBalanced(lines);

    const result = await prisma.$transaction(async (tx: Tx) => {
      const entry = existing
        ? await tx.depreciationEntry.update({
            where: { id: existing.id },
            data: {
              amount,
              openingNbv: opening,
              closingNbv: closing,
              accumAfter,
              status: 'POSTED',
              postedBy: userId,
              postedAt: new Date(),
            },
          })
        : await tx.depreciationEntry.create({
            data: {
              companyId,
              assetId: asset.id,
              periodKey,
              periodStart: start,
              periodEnd: end,
              amount,
              openingNbv: opening,
              closingNbv: closing,
              accumAfter,
              status: 'POSTED',
              postedBy: userId,
              postedAt: new Date(),
            },
          });

      await tx.journalEntry.create({
        data: {
          companyId,
          journalId: misc.id,
          date: end,
          reference: `DEP/${asset.code}/${periodKey}`,
          memo: `Depreciation ${asset.name} ${periodKey}`,
          state: 'POSTED',
          fixedAssetId: asset.id,
          depreciationEntryId: entry.id,
          createdBy: userId,
          postedAt: new Date(),
          lines: { create: lines },
        },
      });

      const fully = closing <= round2(asset.residualValue) + 0.01;
      const updated = await tx.fixedAsset.update({
        where: { id: asset.id },
        data: {
          accumDepreciation: accumAfter,
          status: fully ? 'FULLY_DEPRECIATED' : 'ACTIVE',
        },
      });
      return { entry, asset: updated };
    });
    posted.push(result);
  }

  return posted;
}

export async function disposeAsset(
  assetId: string,
  companyId: string,
  opts: {
    disposalDate: Date;
    proceeds: number;
    funding?: 'BANK' | 'CASH' | 'AR';
    notes?: string;
    writeOff?: boolean;
    userId?: string;
  },
) {
  const asset = await prisma.fixedAsset.findFirst({
    where: { id: assetId, companyId },
    include: { category: true },
  });
  if (!asset) throw new Error('Asset not found');
  if (!['ACTIVE', 'FULLY_DEPRECIATED'].includes(asset.status)) {
    throw new Error('Only active/fully depreciated assets can be disposed');
  }
  await assertPeriodOpen(companyId, opts.disposalDate);

  await ensureFixedAssetAccounts(companyId);
  const misc = await getJournalByType(companyId, 'MISC');
  const proceeds = round2(opts.writeOff ? 0 : opts.proceeds || 0);
  const cost = round2(asset.totalCost);
  const accum = round2(asset.accumDepreciation);
  const book = nbv(cost, accum);
  const gainLoss = round2(proceeds - book);

  const proceedsAcc =
    opts.funding === 'CASH'
      ? await getAccountByCode(companyId, '1200')
      : opts.funding === 'AR'
        ? await getAccountByCode(companyId, '1300')
        : await getAccountByCode(companyId, '1100');
  const gainAcc = await getAccountByCode(companyId, '4300');
  const lossAcc = await getAccountByCode(companyId, '5500');

  const lines: { accountId: string; partnerId?: string | null; label: string; debit: number; credit: number }[] = [];
  if (accum > 0 && asset.category.accumDepAccountId) {
    lines.push({
      accountId: asset.category.accumDepAccountId,
      label: `Clear accum dep ${asset.code}`,
      debit: accum,
      credit: 0,
    });
  }
  if (proceeds > 0) {
    lines.push({
      accountId: proceedsAcc.id,
      partnerId: asset.partnerId,
      label: `Proceeds ${asset.code}`,
      debit: proceeds,
      credit: 0,
    });
  }
  if (gainLoss < 0) {
    lines.push({
      accountId: lossAcc.id,
      label: `Loss on disposal ${asset.code}`,
      debit: round2(-gainLoss),
      credit: 0,
    });
  }
  lines.push({
    accountId: asset.category.assetAccountId,
    label: `Remove asset ${asset.code}`,
    debit: 0,
    credit: cost,
  });
  if (gainLoss > 0) {
    lines.push({
      accountId: gainAcc.id,
      label: `Gain on disposal ${asset.code}`,
      debit: 0,
      credit: gainLoss,
    });
  }
  assertBalanced(lines);

  const status = opts.writeOff || proceeds <= 0 ? 'WRITTEN_OFF' : 'SOLD';

  return prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: misc.id,
        date: opts.disposalDate,
        reference: `DISP/${asset.code}`,
        memo: opts.notes || `Disposal ${asset.name}`,
        state: 'POSTED',
        fixedAssetId: asset.id,
        createdBy: opts.userId,
        postedAt: new Date(),
        lines: { create: lines },
      },
    });
    return tx.fixedAsset.update({
      where: { id: asset.id },
      data: {
        status,
        disposalDate: opts.disposalDate,
        disposalProceeds: proceeds,
        disposalGainLoss: gainLoss,
        disposalNotes: opts.notes,
        disposedBy: opts.userId,
        disposedAt: new Date(),
      },
      include: { category: true, partner: true },
    });
  });
}

export async function createAndPostPrepaid(
  companyId: string,
  opts: {
    name: string;
    totalAmount: number;
    startDate: Date;
    months: number;
    funding?: 'BANK' | 'CASH';
    notes?: string;
    userId?: string;
  },
) {
  await ensureFixedAssetAccounts(companyId);
  const prepaid = await getAccountByCode(companyId, '1500');
  const expense = await getAccountByCode(companyId, '5200');
  const cash =
    opts.funding === 'CASH'
      ? await getAccountByCode(companyId, '1200')
      : await getAccountByCode(companyId, '1100');
  const misc = await getJournalByType(companyId, 'MISC');
  const amount = round2(opts.totalAmount);
  if (amount <= 0 || opts.months <= 0) throw new Error('Invalid prepaid amount/months');
  await assertPeriodOpen(companyId, opts.startDate);

  const lines = [
    { accountId: prepaid.id, label: `Prepaid ${opts.name}`, debit: amount, credit: 0 },
    { accountId: cash.id, label: `Prepaid ${opts.name}`, debit: 0, credit: amount },
  ];
  assertBalanced(lines);

  return prisma.$transaction(async (tx) => {
    const row = await tx.prepaidExpense.create({
      data: {
        companyId,
        name: opts.name,
        prepaidAccountId: prepaid.id,
        expenseAccountId: expense.id,
        totalAmount: amount,
        startDate: opts.startDate,
        months: opts.months,
        funding: opts.funding || 'BANK',
        notes: opts.notes,
        createdBy: opts.userId,
      },
    });
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: misc.id,
        date: opts.startDate,
        reference: `PRE/${row.id.slice(0, 8)}`,
        memo: `Prepaid ${opts.name}`,
        state: 'POSTED',
        prepaidExpenseId: row.id,
        createdBy: opts.userId,
        postedAt: new Date(),
        lines: { create: lines },
      },
    });
    return row;
  });
}

export async function recognizePrepaidMonth(prepaidId: string, companyId: string, userId?: string) {
  const row = await prisma.prepaidExpense.findFirst({ where: { id: prepaidId, companyId } });
  if (!row) throw new Error('Prepaid not found');
  if (row.status !== 'ACTIVE') throw new Error('Prepaid is not active');
  const remaining = round2(row.totalAmount - row.recognizedAmount);
  if (remaining <= 0.005) throw new Error('Fully recognized');
  await assertPeriodOpen(companyId, new Date());
  const monthly = round2(row.totalAmount / row.months);
  const amount = round2(Math.min(monthly, remaining));
  const misc = await getJournalByType(companyId, 'MISC');
  const lines = [
    { accountId: row.expenseAccountId, label: `Recognize ${row.name}`, debit: amount, credit: 0 },
    { accountId: row.prepaidAccountId, label: `Recognize ${row.name}`, debit: 0, credit: amount },
  ];
  assertBalanced(lines);

  return prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: misc.id,
        date: new Date(),
        reference: `PRE-REC/${row.id.slice(0, 6)}`,
        memo: `Prepaid recognition ${row.name}`,
        state: 'POSTED',
        prepaidExpenseId: row.id,
        createdBy: userId,
        postedAt: new Date(),
        lines: { create: lines },
      },
    });
    const recognizedAmount = round2(row.recognizedAmount + amount);
    const done = recognizedAmount >= row.totalAmount - 0.01;
    return tx.prepaidExpense.update({
      where: { id: row.id },
      data: { recognizedAmount, status: done ? 'COMPLETED' : 'ACTIVE' },
    });
  });
}

export function registerRow(asset: {
  totalCost: number;
  accumDepreciation: number;
  residualValue: number;
}) {
  const cost = round2(asset.totalCost);
  const accum = round2(asset.accumDepreciation);
  return {
    accumDepreciation: accum,
    netBookValue: nbv(cost, accum),
    residualValue: round2(asset.residualValue),
  };
}
