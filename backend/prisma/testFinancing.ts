/**
 * Controlled financing tests (isolated company — does not reset demo data).
 * Run: npx tsx prisma/testFinancing.ts
 */
import { PrismaClient } from '@prisma/client';
import { seedCompanyDefaults, ensureExtendedAccounts } from '../src/services/accounting.js';
import {
  ensureFinancingAccounts,
  createFinancingContract,
  activateFinancingContract,
  payScheduleLine,
} from '../src/services/financing.js';
import { createPayslip, postPayslip } from '../src/services/payroll.js';
import { round2 } from '../src/services/totals.js';

const prisma = new PrismaClient();
const COMPANY_ID = 'test-fin-co';

async function wipe() {
  await prisma.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
  try {
    await prisma.journalEntryLine.deleteMany({ where: { entry: { companyId: COMPANY_ID } } });
    await prisma.journalEntry.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.payslip.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.financingScheduleLine.deleteMany({
      where: { contract: { companyId: COMPANY_ID } },
    });
    await prisma.financingContract.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.employee.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.partner.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.account.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.journal.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.company.deleteMany({ where: { id: COMPANY_ID } });
  } finally {
    await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON');
  }
}

async function gl(code: string) {
  const acc = await prisma.account.findFirst({ where: { companyId: COMPANY_ID, code } });
  if (!acc) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: { accountId: acc.id, entry: { state: 'POSTED' } },
  });
  return round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
}

async function tbBalanced() {
  const lines = await prisma.journalEntryLine.findMany({
    where: { entry: { companyId: COMPANY_ID, state: 'POSTED' } },
  });
  const d = round2(lines.reduce((s, l) => s + l.debit, 0));
  const c = round2(lines.reduce((s, l) => s + l.credit, 0));
  return { d, c, ok: Math.abs(d - c) < 0.02 };
}

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
  return ok;
}

async function main() {
  await wipe();
  await prisma.company.create({ data: { id: COMPANY_ID, name: 'Financing Test Co', currency: 'PKR' } });
  await seedCompanyDefaults(COMPANY_ID);
  await ensureExtendedAccounts(COMPANY_ID);
  await ensureFinancingAccounts(COMPANY_ID);

  const customer = await prisma.partner.create({
    data: { companyId: COMPANY_ID, name: 'Installment Customer', type: 'CUSTOMER' },
  });
  const tenant = await prisma.partner.create({
    data: { companyId: COMPANY_ID, name: 'Lease Tenant', type: 'CUSTOMER' },
  });
  const employee = await prisma.employee.create({
    data: {
      companyId: COMPANY_ID,
      employeeCode: 'E001',
      name: 'Loan Employee',
      baseSalary: 200000,
      active: true,
    },
  });

  let allOk = true;

  // ——— TEST 1: Interest-free installment sale ———
  const sale = await createFinancingContract(COMPANY_ID, {
    type: 'INSTALLMENT_SALE',
    partnerId: customer.id,
    description: 'Asset sale on installments',
    externalRef: 'PROP-REF-001',
    contractDate: new Date('2026-01-01'),
    startDate: new Date('2026-01-01'),
    contractAmount: 12_000_000,
    downPayment: 2_000_000,
    markupTotal: 0,
    installmentCount: 20,
    frequency: 'MONTHLY',
    firstDueDate: new Date('2026-02-01'),
  });
  const saleActive = await activateFinancingContract(sale.id, COMPANY_ID, 'tester');
  const schedTotal = round2(saleActive.schedule.reduce((s, l) => s + l.totalDue, 0));
  const firstInst = saleActive.schedule[0];
  allOk =
    check('T1 schedule total = 10,000,000', schedTotal === 10_000_000, String(schedTotal)) && allOk;
  allOk =
    check('T1 installment #1 = 500,000', firstInst.principal === 500_000, String(firstInst.principal)) &&
    allOk;

  await payScheduleLine(firstInst.id, COMPANY_ID, {
    amount: 500_000,
    date: new Date('2026-02-01'),
    method: 'BANK',
  });
  const ar1310 = await gl('1310');
  const bank1100 = await gl('1100');
  const sales4100 = await gl('4100');
  // After activate: AR 12M - down 2M - installment 0.5M = 9.5M; Bank +2M +0.5M; Sales 12M
  allOk = check('T1 Installment AR = 9,500,000', ar1310 === 9_500_000, String(ar1310)) && allOk;
  // Income accounts: credit balance → debit−credit is negative
  allOk = check('T1 Bank increased by 2.5M', bank1100 === 2_500_000, String(bank1100)) && allOk;
  allOk = check('T1 Sales Cr 12M', Math.abs(sales4100 + 12_000_000) < 0.02, String(sales4100)) && allOk;

  const saleAfter = await prisma.financingContract.findUniqueOrThrow({ where: { id: sale.id } });
  allOk =
    check('T1 contract outstanding = 9,500,000', saleAfter.outstanding === 9_500_000, String(saleAfter.outstanding)) &&
    allOk;

  // ——— TEST 2: Lease + security deposit ———
  const lease = await createFinancingContract(COMPANY_ID, {
    type: 'LEASE_RECEIVABLE',
    partnerId: tenant.id,
    description: 'Office rent',
    contractDate: new Date('2026-01-01'),
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-12-31'),
    contractAmount: 2_400_000,
    downPayment: 0,
    installmentCount: 12,
    frequency: 'MONTHLY',
    firstDueDate: new Date('2026-01-01'),
    securityDeposit: 400_000,
  });
  await activateFinancingContract(lease.id, COMPANY_ID, 'tester');
  const depositLiab = await gl('2220');
  const rentalBefore = await gl('4120');
  allOk =
    check('T2 deposit liability Cr 400,000', Math.abs(depositLiab + 400_000) < 0.02, String(depositLiab)) &&
    allOk;
  allOk =
    check('T2 rent NOT income on activate', Math.abs(rentalBefore) < 0.02, String(rentalBefore)) && allOk;

  const leaseLine = await prisma.financingScheduleLine.findFirstOrThrow({
    where: { contractId: lease.id, sequence: 1 },
  });
  await payScheduleLine(leaseLine.id, COMPANY_ID, {
    amount: 200_000,
    date: new Date('2026-01-01'),
    method: 'BANK',
  });
  const rentalAfter = await gl('4120');
  allOk =
    check('T2 rent income after receipt = 200,000 Cr', Math.abs(rentalAfter + 200_000) < 0.02, String(rentalAfter)) &&
    allOk;
  const depositStill = await gl('2220');
  allOk =
    check('T2 deposit still liability 400,000', Math.abs(depositStill + 400_000) < 0.02, String(depositStill)) &&
    allOk;

  // ——— TEST 3: Employee loan + payroll recovery ———
  const empLoan = await createFinancingContract(COMPANY_ID, {
    type: 'EMPLOYEE_LOAN',
    employeeId: employee.id,
    description: 'Staff loan',
    contractDate: new Date('2026-01-15'),
    startDate: new Date('2026-01-15'),
    contractAmount: 600_000,
    installmentCount: 12,
    frequency: 'MONTHLY',
    firstDueDate: new Date('2026-02-01'),
  });
  await activateFinancingContract(empLoan.id, COMPANY_ID, 'tester');
  const loanAsset = await gl('1320');
  allOk = check('T3 Employee loan AR = 600,000', loanAsset === 600_000, String(loanAsset)) && allOk;
  allOk =
    check(
      'T3 installment = 50,000',
      empLoan.schedule[0]?.principal === 50_000 ||
        (await prisma.financingScheduleLine.findFirst({ where: { contractId: empLoan.id, sequence: 1 } }))!
          .principal === 50_000,
    ) && allOk;

  const slip = await createPayslip(COMPANY_ID, {
    employeeId: employee.id,
    periodLabel: '2026-02',
    periodStart: '2026-02-01',
    periodEnd: '2026-02-28',
    baseSalary: 200_000,
    loanDeduction: 50_000,
    employeeLoanId: empLoan.id,
  });
  await postPayslip(slip.id, COMPANY_ID);
  const loanAfter = await gl('1320');
  const loanContract = await prisma.financingContract.findUniqueOrThrow({ where: { id: empLoan.id } });
  allOk = check('T3 loan AR after deduction = 550,000', loanAfter === 550_000, String(loanAfter)) && allOk;
  allOk =
    check('T3 outstanding = 550,000', loanContract.outstanding === 550_000, String(loanContract.outstanding)) &&
    allOk;
  allOk =
    check('T3 payslip net = 150,000', slip.netPay === 150_000, String(slip.netPay)) && allOk;

  // ——— TEST 4: Company loan ———
  const bankBeforeLoan = await gl('1100');
  const coLoan = await createFinancingContract(COMPANY_ID, {
    type: 'COMPANY_LOAN',
    description: 'Bank business loan',
    contractDate: new Date('2026-03-01'),
    startDate: new Date('2026-03-01'),
    contractAmount: 5_000_000,
    installmentCount: 10,
    frequency: 'MONTHLY',
    firstDueDate: new Date('2026-04-01'),
  });
  await activateFinancingContract(coLoan.id, COMPANY_ID, 'tester');
  const loanPay = await gl('2210');
  const bankAfterBorrow = await gl('1100');
  allOk =
    check('T4 Loan Payable Cr 5,000,000', Math.abs(loanPay + 5_000_000) < 0.02, String(loanPay)) && allOk;
  allOk =
    check(
      'T4 Bank +5,000,000 on borrow',
      round2(bankAfterBorrow - bankBeforeLoan) === 5_000_000,
      String(round2(bankAfterBorrow - bankBeforeLoan)),
    ) && allOk;

  const coLine = await prisma.financingScheduleLine.findFirstOrThrow({
    where: { contractId: coLoan.id, sequence: 1 },
  });
  const bankBeforeRepay = await gl('1100');
  await payScheduleLine(coLine.id, COMPANY_ID, {
    amount: 500_000,
    interestAmount: 50_000,
    date: new Date('2026-04-01'),
    method: 'BANK',
  });
  const loanPayAfter = await gl('2210');
  const interestExp = await gl('5600');
  const bankAfterRepay = await gl('1100');
  allOk =
    check('T4 Loan Payable remaining Cr 4,500,000', Math.abs(loanPayAfter + 4_500_000) < 0.02, String(loanPayAfter)) &&
    allOk;
  allOk =
    check('T4 Interest expense = 50,000', interestExp === 50_000, String(interestExp)) && allOk;
  allOk =
    check(
      'T4 Bank -550,000 on repay',
      round2(bankBeforeRepay - bankAfterRepay) === 550_000,
      String(round2(bankBeforeRepay - bankAfterRepay)),
    ) && allOk;

  // ——— Reconciliation ———
  const subInstallment = await prisma.financingContract.aggregate({
    where: { companyId: COMPANY_ID, type: 'INSTALLMENT_SALE', status: { in: ['ACTIVE', 'COMPLETED'] } },
    _sum: { outstanding: true },
  });
  const subEmp = await prisma.financingContract.aggregate({
    where: {
      companyId: COMPANY_ID,
      type: { in: ['EMPLOYEE_LOAN', 'SALARY_ADVANCE'] },
      status: { in: ['ACTIVE', 'COMPLETED'] },
    },
    _sum: { outstanding: true },
  });
  const subCo = await prisma.financingContract.aggregate({
    where: { companyId: COMPANY_ID, type: 'COMPANY_LOAN', status: { in: ['ACTIVE', 'COMPLETED'] } },
    _sum: { outstanding: true },
  });
  const gl1310 = await gl('1310');
  const gl1320 = await gl('1320');
  const gl2210 = await gl('2210');
  const gl2220 = await gl('2220');

  allOk =
    check(
      'Q Installment subledger = GL 1310',
      Math.abs((subInstallment._sum.outstanding || 0) - gl1310) < 0.02,
      `${subInstallment._sum.outstanding} vs ${gl1310}`,
    ) && allOk;
  allOk =
    check(
      'Q Employee loan subledger = GL 1320',
      Math.abs((subEmp._sum.outstanding || 0) - gl1320) < 0.02,
      `${subEmp._sum.outstanding} vs ${gl1320}`,
    ) && allOk;
  allOk =
    check(
      'Q Company loan subledger = |GL 2210|',
      Math.abs((subCo._sum.outstanding || 0) + gl2210) < 0.02,
      `${subCo._sum.outstanding} vs ${gl2210}`,
    ) && allOk;
  allOk =
    check('Q Deposit liability GL = 400,000 Cr', Math.abs(gl2220 + 400_000) < 0.02, String(gl2220)) &&
    allOk;

  const tb = await tbBalanced();
  allOk = check('Q Trial Balance balanced', tb.ok, `${tb.d} vs ${tb.c}`) && allOk;

  console.log('\n=== RESULT:', allOk ? 'ALL PASS' : 'FAILURES', '===');
  await wipe();
  await prisma.$disconnect();
  if (!allOk) process.exit(1);
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
