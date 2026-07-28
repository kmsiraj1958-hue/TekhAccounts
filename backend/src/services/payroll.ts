import { prisma } from '../lib/prisma.js';
import { round2 } from './totals.js';
import { ensureExtendedAccounts, getAccountByCode, getJournalByType } from './accounting.js';

function calcNet(base: number, allowances: number, deductions: number) {
  return round2(base + allowances - deductions);
}

export async function createPayslip(
  companyId: string,
  data: {
    employeeId: string;
    periodLabel: string;
    periodStart: string;
    periodEnd: string;
    baseSalary?: number;
    allowances?: number;
    deductions?: number;
    notes?: string;
  }
) {
  await ensureExtendedAccounts(companyId);
  const employee = await prisma.employee.findFirst({ where: { id: data.employeeId, companyId, active: true } });
  if (!employee) throw new Error('Employee not found');

  const base = round2(data.baseSalary ?? employee.baseSalary);
  const allowances = round2(data.allowances ?? 0);
  const deductions = round2(data.deductions ?? 0);
  const netPay = calcNet(base, allowances, deductions);
  if (netPay < 0) throw new Error('Net pay cannot be negative');

  return prisma.payslip.create({
    data: {
      companyId,
      employeeId: employee.id,
      periodLabel: data.periodLabel,
      periodStart: new Date(data.periodStart),
      periodEnd: new Date(data.periodEnd),
      baseSalary: base,
      allowances,
      deductions,
      netPay,
      notes: data.notes,
    },
    include: { employee: true },
  });
}

export async function postPayslip(payslipId: string, companyId: string) {
  await ensureExtendedAccounts(companyId);
  const payslip = await prisma.payslip.findFirst({
    where: { id: payslipId, companyId },
    include: { employee: true },
  });
  if (!payslip) throw new Error('Payslip not found');
  if (payslip.status !== 'DRAFT') throw new Error('Only draft payslips can be posted');

  const gross = round2(payslip.baseSalary + payslip.allowances);
  const salaries = await getAccountByCode(companyId, '5300');
  const payrollPayable = await getAccountByCode(companyId, '2110');
  const deductionsPayable = await getAccountByCode(companyId, '2120');
  const payrollJournal = await getJournalByType(companyId, 'PAYROLL');

  const lines: Array<{ accountId: string; label: string; debit: number; credit: number }> = [
    {
      accountId: salaries.id,
      label: `Salary ${payslip.employee.name} — ${payslip.periodLabel}`,
      debit: gross,
      credit: 0,
    },
    {
      accountId: payrollPayable.id,
      label: `Net pay ${payslip.periodLabel}`,
      debit: 0,
      credit: payslip.netPay,
    },
  ];

  if (payslip.deductions > 0) {
    lines.push({
      accountId: deductionsPayable.id,
      label: `Deductions ${payslip.periodLabel}`,
      debit: 0,
      credit: payslip.deductions,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: payrollJournal.id,
        date: payslip.periodEnd,
        reference: `PAY/${payslip.periodLabel}/${payslip.employee.employeeCode}`,
        memo: `Payroll accrual — ${payslip.employee.name}`,
        state: 'POSTED',
        payslipId: payslip.id,
        lines: { create: lines },
      },
    });
    await tx.payslip.update({ where: { id: payslip.id }, data: { status: 'POSTED' } });
  });
}

export async function payPayslip(payslipId: string, companyId: string, paidDate?: string) {
  await ensureExtendedAccounts(companyId);
  const payslip = await prisma.payslip.findFirst({
    where: { id: payslipId, companyId },
    include: { employee: true },
  });
  if (!payslip) throw new Error('Payslip not found');
  if (payslip.status !== 'POSTED') throw new Error('Only posted payslips can be paid');

  const bank = await getAccountByCode(companyId, '1100');
  const payrollPayable = await getAccountByCode(companyId, '2110');
  const bankJournal = await getJournalByType(companyId, 'BANK');
  const date = paidDate ? new Date(paidDate) : new Date();

  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: bankJournal.id,
        date,
        reference: `PAY-OUT/${payslip.periodLabel}/${payslip.employee.employeeCode}`,
        memo: `Salary payment — ${payslip.employee.name}`,
        state: 'POSTED',
        payslipId: payslip.id,
        lines: {
          create: [
            {
              accountId: payrollPayable.id,
              label: 'Clear payroll payable',
              debit: payslip.netPay,
              credit: 0,
            },
            {
              accountId: bank.id,
              label: `Bank transfer — ${payslip.employee.name}`,
              debit: 0,
              credit: payslip.netPay,
            },
          ],
        },
      },
    });
    await tx.payslip.update({
      where: { id: payslip.id },
      data: { status: 'PAID', paidDate: date },
    });
  });
}
