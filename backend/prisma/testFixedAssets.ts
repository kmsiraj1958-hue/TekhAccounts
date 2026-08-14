/**
 * Controlled FA test: Computer Server Rs 1,200,000 / residual 120,000 / 5yr SL / Jan 2026
 * Run: npx tsx prisma/testFixedAssets.ts
 */
import { PrismaClient } from '@prisma/client';
import { seedCompanyDefaults, ensureExtendedAccounts } from '../src/services/accounting.js';
import {
  ensureFixedAssetAccounts,
  capitalizeAsset,
  postDepreciationRun,
  disposeAsset,
  nbv,
  calcMonthlyDepreciation,
} from '../src/services/fixedAssets.js';
import { round2 } from '../src/services/totals.js';

const prisma = new PrismaClient();
const COMPANY_ID = 'test-fa-co';

async function wipe() {
  await prisma.journalEntryLine.deleteMany({ where: { entry: { companyId: COMPANY_ID } } });
  await prisma.journalEntry.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.depreciationEntry.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.fixedAsset.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.assetCategory.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.prepaidExpense.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.account.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.journal.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.company.deleteMany({ where: { id: COMPANY_ID } });
}

async function gl(code: string) {
  const acc = await prisma.account.findFirst({ where: { companyId: COMPANY_ID, code } });
  if (!acc) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: { accountId: acc.id, entry: { state: 'POSTED' } },
  });
  return round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
}

async function main() {
  await wipe();
  await prisma.company.create({ data: { id: COMPANY_ID, name: 'FA Test Co', currency: 'PKR' } });
  await seedCompanyDefaults(COMPANY_ID);
  await ensureExtendedAccounts(COMPANY_ID);
  await ensureFixedAssetAccounts(COMPANY_ID);

  const it = await prisma.assetCategory.findFirstOrThrow({ where: { companyId: COMPANY_ID, code: 'IT' } });

  const asset = await prisma.fixedAsset.create({
    data: {
      companyId: COMPANY_ID,
      code: 'FA/00001',
      name: 'Computer Server',
      categoryId: it.id,
      acquisitionDate: new Date('2026-01-01'),
      depreciationStartDate: new Date('2026-01-01'),
      purchaseCost: 1200000,
      additionalCost: 0,
      totalCost: 1200000,
      residualValue: 120000,
      method: 'STRAIGHT_LINE',
      usefulLifeMonths: 60,
      funding: 'CREDIT',
      status: 'DRAFT',
    },
  });

  await capitalizeAsset(asset.id, COMPANY_ID, 'tester');
  const monthly = calcMonthlyDepreciation({
    totalCost: 1200000,
    residualValue: 120000,
    accumDepreciation: 0,
    usefulLifeMonths: 60,
    method: 'STRAIGHT_LINE',
    decliningRate: 0,
    category: { depreciable: true },
  });

  const checks: Array<[string, boolean]> = [
    ['monthly dep 18000', Math.abs(monthly - 18000) < 0.02],
    ['FA GL 1760 = 1,200,000', Math.abs((await gl('1760')) - 1200000) < 0.02],
    ['AP 2100 = 1,200,000', Math.abs((await gl('2100')) - -1200000) < 0.02 || Math.abs((await gl('2100')) + 1200000) < 0.02],
  ];
  // AP is liability: credit-debit for display; gl() uses debit-credit so AP = -1200000
  checks[2] = ['AP credit 1,200,000', Math.abs((await gl('2100')) - -1200000) < 0.02];

  await postDepreciationRun(COMPANY_ID, '2026-01', 'tester');
  const after = await prisma.fixedAsset.findUniqueOrThrow({ where: { id: asset.id } });
  checks.push(['accum 18000', Math.abs(after.accumDepreciation - 18000) < 0.02]);
  checks.push(['nbv 1182000', Math.abs(nbv(after.totalCost, after.accumDepreciation) - 1182000) < 0.02]);
  checks.push(['dep exp 5400 = 18000', Math.abs((await gl('5400')) - 18000) < 0.02]);
  checks.push(['accum dep 1860 = -18000', Math.abs((await gl('1860')) - -18000) < 0.02]);

  // Prevent double post
  let doubleOk = false;
  try {
    await postDepreciationRun(COMPANY_ID, '2026-01', 'tester');
    doubleOk = (await prisma.depreciationEntry.count({ where: { assetId: asset.id, periodKey: '2026-01' } })) === 1;
  } catch {
    doubleOk = true;
  }
  checks.push(['no double depreciation', doubleOk]);
  checks.push(['accum still 18000 after re-run', Math.abs((await prisma.fixedAsset.findUniqueOrThrow({ where: { id: asset.id } })).accumDepreciation - 18000) < 0.02]);

  // Disposal: sell for 250000 after more months — use current NBV 1182000, sell 250000 → loss
  // User example was different asset; test gain path: proceed = NBV + 50000
  const sold = await disposeAsset(asset.id, COMPANY_ID, {
    disposalDate: new Date('2026-02-01'),
    proceeds: 1182000 + 50000,
    funding: 'BANK',
    userId: 'tester',
  });
  checks.push(['sold status', sold.status === 'SOLD']);
  checks.push(['gain ~50000', Math.abs((sold.disposalGainLoss || 0) - 50000) < 0.02]);
  checks.push(['FA cost cleared from GL', Math.abs(await gl('1760')) < 0.02]);
  checks.push(['accum cleared', Math.abs(await gl('1860')) < 0.02]);

  // TB balance
  const lines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId: COMPANY_ID, state: 'POSTED' } },
  });
  const td = round2(lines.reduce((s, l) => s + l.debit, 0));
  const tc = round2(lines.reduce((s, l) => s + l.credit, 0));
  checks.push(['TB raw D=C', Math.abs(td - tc) < 0.02]);

  let fail = 0;
  for (const [name, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}`);
    if (!ok) fail += 1;
  }
  console.log(`Monthly=${monthly} Accum=${after.accumDepreciation} NBV=${nbv(after.totalCost, after.accumDepreciation)}`);
  if (fail) process.exit(1);
  console.log('FIXED ASSETS V1 OK');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
