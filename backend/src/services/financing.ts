import { prisma } from '../lib/prisma.js';
import { ensureExtendedAccounts, getAccountByCode, getJournalByType } from './accounting.js';
import { ensureFixedAssetAccounts } from './fixedAssets.js';
import { round2 } from './totals.js';
import { assertPeriodOpen } from './periodLock.js';
import { requireEmployee, requirePartner } from './tenant.js';

type Frequency = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'ANNUAL' | 'CUSTOM';

const FIN_ACCOUNTS = [
  { code: '1310', name: 'Installment Receivable', type: 'ASSET' as const, parent: '1000' },
  { code: '1320', name: 'Employee Loan Receivable', type: 'ASSET' as const, parent: '1000' },
  { code: '1330', name: 'Other Loans Receivable', type: 'ASSET' as const, parent: '1000' },
  { code: '1510', name: 'Security Deposits Paid', type: 'ASSET' as const, parent: '1000' },
  { code: '2210', name: 'Loans Payable', type: 'LIABILITY' as const, parent: '2000' },
  { code: '2220', name: 'Refundable Security Deposits', type: 'LIABILITY' as const, parent: '2000' },
  { code: '2230', name: 'Unearned Finance / Markup Income', type: 'LIABILITY' as const, parent: '2000' },
  { code: '4120', name: 'Rental / Lease Income', type: 'INCOME' as const, parent: '4000' },
  { code: '4210', name: 'Finance / Interest / Markup Income', type: 'INCOME' as const, parent: '4000' },
  { code: '5210', name: 'Rent / Lease Expense', type: 'EXPENSE' as const, parent: '5000' },
  { code: '5600', name: 'Interest / Finance Expense', type: 'EXPENSE' as const, parent: '5000' },
];

function assertBalanced(lines: { debit: number; credit: number }[]) {
  const d = round2(lines.reduce((s, l) => s + l.debit, 0));
  const c = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) > 0.01) throw new Error(`Unbalanced journal: ${d} != ${c}`);
}

function addPeriods(date: Date, frequency: Frequency, n: number) {
  const d = new Date(date);
  if (frequency === 'MONTHLY') d.setMonth(d.getMonth() + n);
  else if (frequency === 'QUARTERLY') d.setMonth(d.getMonth() + n * 3);
  else if (frequency === 'HALF_YEARLY') d.setMonth(d.getMonth() + n * 6);
  else if (frequency === 'ANNUAL') d.setFullYear(d.getFullYear() + n);
  else d.setMonth(d.getMonth() + n);
  return d;
}

export async function ensureFinancingAccounts(companyId: string) {
  await ensureExtendedAccounts(companyId);
  await ensureFixedAssetAccounts(companyId);
  for (const acc of FIN_ACCOUNTS) {
    const exists = await prisma.account.findFirst({ where: { companyId, code: acc.code } });
    if (exists) continue;
    const parent = await prisma.account.findFirst({ where: { companyId, code: acc.parent } });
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
}

export function buildSchedule(opts: {
  financedAmount: number;
  markupTotal: number;
  installmentCount: number;
  frequency: Frequency;
  firstDueDate: Date;
  equalInstallment?: number;
}) {
  const count = opts.installmentCount;
  if (count <= 0) throw new Error('Installment count must be positive');
  const principalTotal = round2(opts.financedAmount);
  const interestTotal = round2(opts.markupTotal);
  const principalBase = round2(principalTotal / count);
  const interestBase = round2(interestTotal / count);
  const lines = [];
  let prinAllocated = 0;
  let intAllocated = 0;
  for (let i = 1; i <= count; i++) {
    const isLast = i === count;
    const principal = isLast ? round2(principalTotal - prinAllocated) : principalBase;
    const interest = isLast ? round2(interestTotal - intAllocated) : interestBase;
    const totalDue =
      opts.equalInstallment && !isLast
        ? round2(opts.equalInstallment)
        : round2(principal + interest);
    // last line: ensure principal+interest; if equalInstallment used, last absorbs remainder
    const lineTotal = isLast && opts.equalInstallment
      ? round2(principal + interest)
      : totalDue;
    prinAllocated = round2(prinAllocated + principal);
    intAllocated = round2(intAllocated + interest);
    lines.push({
      sequence: i,
      dueDate: addPeriods(opts.firstDueDate, opts.frequency, i - 1),
      principal,
      interest,
      totalDue: lineTotal,
    });
  }
  return lines;
}

function refreshLineStatus(
  amountPaid: number,
  totalDue: number,
  dueDate: Date,
  today = new Date(),
): 'UPCOMING' | 'DUE' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' {
  if (amountPaid >= totalDue - 0.01) return 'PAID';
  if (amountPaid > 0.01) return 'PARTIALLY_PAID';
  const due = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (due.getTime() === now.getTime()) return 'DUE';
  if (due < now) return 'OVERDUE';
  return 'UPCOMING';
}

export async function createFinancingContract(
  companyId: string,
  data: {
    type: 'INSTALLMENT_SALE' | 'LEASE_RECEIVABLE' | 'LEASE_PAYABLE' | 'EMPLOYEE_LOAN' | 'SALARY_ADVANCE' | 'COMPANY_LOAN';
    partnerId?: string | null;
    employeeId?: string | null;
    description?: string | null;
    externalRef?: string | null;
    contractDate: Date;
    startDate: Date;
    endDate?: Date | null;
    cashPrice?: number;
    contractAmount: number;
    downPayment?: number;
    markupTotal?: number;
    interestRate?: number;
    frequency?: Frequency;
    installmentCount: number;
    firstDueDate?: Date;
    securityDeposit?: number;
    createdBy?: string;
  },
) {
  await ensureFinancingAccounts(companyId);
  if (data.partnerId) await requirePartner(companyId, data.partnerId);
  if (data.employeeId) await requireEmployee(companyId, data.employeeId);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  const number = `${company.financingPrefix}${String(company.nextFinancingNumber).padStart(5, '0')}`;

  const isLoanType = ['EMPLOYEE_LOAN', 'SALARY_ADVANCE', 'COMPANY_LOAN'].includes(data.type);
  const isLeaseType = ['LEASE_RECEIVABLE', 'LEASE_PAYABLE'].includes(data.type);

  const contractAmount = round2(data.contractAmount);
  const downPayment = round2(data.downPayment || 0);
  const markupTotal = round2(data.markupTotal || 0);

  // Installment sales: cash/principal may differ from contract (markup separate).
  // Loans: contractAmount is principal; markup is interest over the schedule only.
  // Leases: contractAmount is total rentals over the term.
  let cashPrice: number;
  let principalAmount: number;
  let financedAmount: number;
  if (isLoanType) {
    principalAmount = round2(data.cashPrice && data.cashPrice > 0 ? data.cashPrice : contractAmount);
    cashPrice = principalAmount;
    financedAmount = principalAmount; // outstanding tracks principal
  } else if (isLeaseType) {
    principalAmount = contractAmount;
    cashPrice = contractAmount;
    financedAmount = round2(contractAmount - downPayment);
  } else {
    cashPrice = round2(data.cashPrice ?? round2(contractAmount - markupTotal));
    principalAmount = cashPrice;
    financedAmount = round2(contractAmount - downPayment);
  }
  if (financedAmount < -0.01) throw new Error('Down payment cannot exceed contract amount');
  const count = data.installmentCount;
  const firstDue = data.firstDueDate || data.startDate;
  const frequency = data.frequency || 'MONTHLY';

  // Schedule principal = remaining principal after down payment (sales) or full principal (loans/leases)
  const financedPrincipal = isLoanType
    ? principalAmount
    : round2(Math.max(0, principalAmount - downPayment));
  const scheduleMarkup = markupTotal;
  const equalInstallment =
    count > 0 ? round2((isLoanType ? principalAmount + markupTotal : financedAmount) / count) : 0;
  const schedule = buildSchedule({
    financedAmount: financedPrincipal,
    markupTotal: scheduleMarkup,
    installmentCount: count,
    frequency,
    firstDueDate: firstDue,
    equalInstallment: markupTotal === 0 ? equalInstallment : undefined,
  });

  // For interest-free, rebuild so each installment is equal total
  let finalSchedule = schedule;
  if (markupTotal === 0 && count > 0) {
    finalSchedule = [];
    let allocated = 0;
    const scheduleTotal = isLoanType ? principalAmount : financedAmount;
    const per = count > 0 ? round2(scheduleTotal / count) : 0;
    for (let i = 1; i <= count; i++) {
      const isLast = i === count;
      const principal = isLast ? round2(scheduleTotal - allocated) : per;
      allocated = round2(allocated + principal);
      finalSchedule.push({
        sequence: i,
        dueDate: addPeriods(firstDue, frequency, i - 1),
        principal,
        interest: 0,
        totalDue: principal,
      });
    }
  }

  return prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: companyId },
      data: { nextFinancingNumber: company.nextFinancingNumber + 1 },
    });
    return tx.financingContract.create({
      data: {
        companyId,
        type: data.type,
        number,
        partnerId: data.partnerId ?? null,
        employeeId: data.employeeId ?? null,
        description: data.description ?? null,
        externalRef: data.externalRef ?? null,
        contractDate: data.contractDate,
        startDate: data.startDate,
        endDate: data.endDate ?? null,
        cashPrice,
        contractAmount,
        downPayment,
        principalAmount,
        markupTotal,
        financedAmount,
        interestRate: data.interestRate || 0,
        frequency,
        installmentCount: count,
        installmentAmount: equalInstallment,
        firstDueDate: firstDue,
        securityDeposit: round2(data.securityDeposit || 0),
        amountReceived: 0,
        outstanding: financedAmount,
        createdBy: data.createdBy,
        schedule: { create: finalSchedule },
      },
      include: { schedule: true, partner: true, employee: true },
    });
  });
}

export async function activateFinancingContract(contractId: string, companyId: string, userId?: string) {
  await ensureFinancingAccounts(companyId);
  const c = await prisma.financingContract.findFirst({
    where: { id: contractId, companyId },
    include: { schedule: true },
  });
  if (!c) throw new Error('Contract not found');
  if (c.status !== 'DRAFT') throw new Error('Only draft contracts can be activated');
  await assertPeriodOpen(companyId, c.contractDate);

  const misc = await getJournalByType(companyId, 'MISC');
  const bank = await getAccountByCode(companyId, '1100');
  const sales = await getAccountByCode(companyId, '4100');
  const installmentAr = await getAccountByCode(companyId, '1310');
  const empLoan = await getAccountByCode(companyId, '1320');
  const loanPayable = await getAccountByCode(companyId, '2210');
  const depositLiab = await getAccountByCode(companyId, '2220');
  const unearned = await getAccountByCode(companyId, '2230');

  const lines: { accountId: string; partnerId?: string | null; label: string; debit: number; credit: number }[] = [];

  if (c.type === 'INSTALLMENT_SALE') {
    // Dr Installment AR (contract), Cr Sales (cash/principal), Cr Unearned markup
    lines.push({
      accountId: installmentAr.id,
      partnerId: c.partnerId,
      label: `Installment sale ${c.number}`,
      debit: c.contractAmount,
      credit: 0,
    });
    lines.push({
      accountId: sales.id,
      partnerId: c.partnerId,
      label: `Sale principal ${c.number}`,
      debit: 0,
      credit: c.principalAmount,
    });
    if (c.markupTotal > 0) {
      lines.push({
        accountId: unearned.id,
        partnerId: c.partnerId,
        label: `Unearned markup ${c.number}`,
        debit: 0,
        credit: c.markupTotal,
      });
    }
    if (c.downPayment > 0) {
      lines.push({
        accountId: bank.id,
        partnerId: c.partnerId,
        label: `Down payment ${c.number}`,
        debit: c.downPayment,
        credit: 0,
      });
      lines.push({
        accountId: installmentAr.id,
        partnerId: c.partnerId,
        label: `Down payment applied ${c.number}`,
        debit: 0,
        credit: c.downPayment,
      });
    }
  } else if (c.type === 'LEASE_RECEIVABLE') {
    if (c.securityDeposit > 0) {
      lines.push({
        accountId: bank.id,
        partnerId: c.partnerId,
        label: `Security deposit ${c.number}`,
        debit: c.securityDeposit,
        credit: 0,
      });
      lines.push({
        accountId: depositLiab.id,
        partnerId: c.partnerId,
        label: `Refundable deposit ${c.number}`,
        debit: 0,
        credit: c.securityDeposit,
      });
    }
    // Rent recognized per schedule line — no full accrual on activate
  } else if (c.type === 'LEASE_PAYABLE') {
    // Expense recognized per period
  } else if (c.type === 'EMPLOYEE_LOAN' || c.type === 'SALARY_ADVANCE') {
    lines.push({
      accountId: empLoan.id,
      label: `${c.type === 'SALARY_ADVANCE' ? 'Salary advance' : 'Employee loan'} ${c.number}`,
      debit: c.principalAmount || c.contractAmount,
      credit: 0,
    });
    lines.push({
      accountId: bank.id,
      label: `Disburse ${c.number}`,
      debit: 0,
      credit: c.principalAmount || c.contractAmount,
    });
  } else if (c.type === 'COMPANY_LOAN') {
    const principal = c.principalAmount || c.contractAmount;
    lines.push({
      accountId: bank.id,
      label: `Loan proceeds ${c.number}`,
      debit: principal,
      credit: 0,
    });
    lines.push({
      accountId: loanPayable.id,
      label: `Loan payable ${c.number}`,
      debit: 0,
      credit: principal,
    });
  }

  if (lines.length) assertBalanced(lines);

  return prisma.$transaction(async (tx) => {
    if (lines.length) {
      await tx.journalEntry.create({
        data: {
          companyId,
          journalId: misc.id,
          date: c.contractDate,
          reference: c.number,
          memo: `Activate ${c.type} ${c.number}`,
          state: 'POSTED',
          financingContractId: c.id,
          createdBy: userId,
          postedAt: new Date(),
          lines: { create: lines },
        },
      });
    }
    return tx.financingContract.update({
      where: { id: c.id },
      data: {
        status: 'ACTIVE',
        amountReceived: c.downPayment,
        outstanding: c.financedAmount,
        postedBy: userId,
        postedAt: new Date(),
      },
      include: { schedule: { orderBy: { sequence: 'asc' } }, partner: true, employee: true },
    });
  });
}

/** Post payment against a schedule line (installment / loan recovery / lease receipt). */
export async function payScheduleLine(
  lineId: string,
  companyId: string,
  opts: {
    amount: number;
    date: Date;
    method?: 'BANK' | 'CASH';
    /** Extra interest paid with this installment (company loans). */
    interestAmount?: number;
    userId?: string;
  },
) {
  await ensureFinancingAccounts(companyId);
  const line = await prisma.financingScheduleLine.findFirst({
    where: { id: lineId, contract: { companyId } },
    include: { contract: true },
  });
  if (!line) throw new Error('Schedule line not found');
  if (line.contract.status !== 'ACTIVE') throw new Error('Contract is not active');
  const remaining = round2(line.totalDue - line.amountPaid);
  const amount = round2(opts.amount);
  if (amount <= 0) throw new Error('Amount must be positive');
  if (amount > remaining + 0.01) throw new Error('Payment exceeds installment remaining');
  await assertPeriodOpen(companyId, opts.date);

  const bank =
    opts.method === 'CASH'
      ? await getAccountByCode(companyId, '1200')
      : await getAccountByCode(companyId, '1100');
  const installmentAr = await getAccountByCode(companyId, '1310');
  const empLoan = await getAccountByCode(companyId, '1320');
  const loanPayable = await getAccountByCode(companyId, '2210');
  const unearned = await getAccountByCode(companyId, '2230');
  const financeIncome = await getAccountByCode(companyId, '4210');
  const interestExp = await getAccountByCode(companyId, '5600');
  const rentalIncome = await getAccountByCode(companyId, '4120');
  const rentExpense = await getAccountByCode(companyId, '5210');
  const ar = await getAccountByCode(companyId, '1300');
  const ap = await getAccountByCode(companyId, '2100');
  const bankJournal = await getJournalByType(companyId, 'BANK');

  const c = line.contract;
  const scheduledInterestShare =
    line.totalDue > 0 ? round2((amount * line.interest) / line.totalDue) : 0;
  const principalShare = round2(amount - scheduledInterestShare);
  const extraInterest = c.type === 'COMPANY_LOAN' ? round2(opts.interestAmount || 0) : 0;
  const interestShare = round2(scheduledInterestShare + extraInterest);
  const bankAmount = round2(amount + extraInterest);

  const je: { accountId: string; partnerId?: string | null; label: string; debit: number; credit: number }[] = [];

  if (c.type === 'INSTALLMENT_SALE') {
    je.push({
      accountId: bank.id,
      partnerId: c.partnerId,
      label: `Installment ${c.number} #${line.sequence}`,
      debit: amount,
      credit: 0,
    });
    je.push({
      accountId: installmentAr.id,
      partnerId: c.partnerId,
      label: `Installment ${c.number} #${line.sequence}`,
      debit: 0,
      credit: amount,
    });
    if (scheduledInterestShare > 0) {
      je.push({
        accountId: unearned.id,
        partnerId: c.partnerId,
        label: `Recognize markup ${c.number} #${line.sequence}`,
        debit: scheduledInterestShare,
        credit: 0,
      });
      je.push({
        accountId: financeIncome.id,
        partnerId: c.partnerId,
        label: `Markup income ${c.number} #${line.sequence}`,
        debit: 0,
        credit: scheduledInterestShare,
      });
    }
  } else if (c.type === 'LEASE_RECEIVABLE') {
    // Recognize rent then collect
    je.push({
      accountId: ar.id,
      partnerId: c.partnerId,
      label: `Rent due ${c.number} #${line.sequence}`,
      debit: amount,
      credit: 0,
    });
    je.push({
      accountId: rentalIncome.id,
      partnerId: c.partnerId,
      label: `Rental income ${c.number} #${line.sequence}`,
      debit: 0,
      credit: amount,
    });
    je.push({
      accountId: bank.id,
      partnerId: c.partnerId,
      label: `Rent received ${c.number} #${line.sequence}`,
      debit: amount,
      credit: 0,
    });
    je.push({
      accountId: ar.id,
      partnerId: c.partnerId,
      label: `Rent cleared ${c.number} #${line.sequence}`,
      debit: 0,
      credit: amount,
    });
  } else if (c.type === 'LEASE_PAYABLE') {
    je.push({
      accountId: rentExpense.id,
      label: `Rent expense ${c.number} #${line.sequence}`,
      debit: amount,
      credit: 0,
    });
    je.push({
      accountId: ap.id,
      label: `Rent payable ${c.number} #${line.sequence}`,
      debit: 0,
      credit: amount,
    });
    je.push({
      accountId: ap.id,
      label: `Rent paid ${c.number} #${line.sequence}`,
      debit: amount,
      credit: 0,
    });
    je.push({
      accountId: bank.id,
      label: `Rent paid ${c.number} #${line.sequence}`,
      debit: 0,
      credit: amount,
    });
  } else if (c.type === 'EMPLOYEE_LOAN' || c.type === 'SALARY_ADVANCE') {
    je.push({
      accountId: bank.id,
      label: `Loan recovery ${c.number} #${line.sequence}`,
      debit: amount,
      credit: 0,
    });
    je.push({
      accountId: empLoan.id,
      label: `Loan recovery ${c.number} #${line.sequence}`,
      debit: 0,
      credit: amount,
    });
  } else if (c.type === 'COMPANY_LOAN') {
    if (principalShare > 0) {
      je.push({
        accountId: loanPayable.id,
        label: `Loan principal ${c.number} #${line.sequence}`,
        debit: principalShare,
        credit: 0,
      });
    }
    if (interestShare > 0) {
      je.push({
        accountId: interestExp.id,
        label: `Loan interest ${c.number} #${line.sequence}`,
        debit: interestShare,
        credit: 0,
      });
    }
    je.push({
      accountId: bank.id,
      label: `Loan repayment ${c.number} #${line.sequence}`,
      debit: 0,
      credit: bankAmount,
    });
  }

  assertBalanced(je);

  return prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: bankJournal.id,
        date: opts.date,
        reference: `${c.number}/${line.sequence}`,
        memo: `Payment ${c.number} installment #${line.sequence}`,
        state: 'POSTED',
        financingContractId: c.id,
        financingLineId: line.id,
        createdBy: opts.userId,
        postedAt: new Date(),
        lines: { create: je },
      },
    });

    const amountPaid = round2(line.amountPaid + amount);
    const status = refreshLineStatus(amountPaid, line.totalDue, line.dueDate, opts.date);
    await tx.financingScheduleLine.update({
      where: { id: line.id },
      data: {
        amountPaid,
        status,
        paidDate: amountPaid >= line.totalDue - 0.01 ? opts.date : line.paidDate,
      },
    });

    const receivedUpdate =
      c.type === 'COMPANY_LOAN' || c.type === 'LEASE_PAYABLE'
        ? round2(c.amountReceived + principalShare)
        : round2(c.amountReceived + amount);
    const outstanding = round2(
      Math.max(
        0,
        c.outstanding -
          (c.type === 'COMPANY_LOAN' || c.type === 'EMPLOYEE_LOAN' || c.type === 'SALARY_ADVANCE'
            ? principalShare
            : amount),
      ),
    );
    const all = await tx.financingScheduleLine.findMany({ where: { contractId: c.id } });
    const allPaid = all.every((l) =>
      l.id === line.id ? amountPaid >= l.totalDue - 0.01 : l.amountPaid >= l.totalDue - 0.01,
    );

    return tx.financingContract.update({
      where: { id: c.id },
      data: {
        amountReceived: receivedUpdate,
        outstanding,
        status: allPaid ? 'COMPLETED' : 'ACTIVE',
      },
      include: { schedule: { orderBy: { sequence: 'asc' } }, partner: true, employee: true },
    });
  });
}

/** Apply employee loan deduction via payroll posting helper */
export async function applyPayrollLoanDeduction(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  opts: {
    companyId: string;
    loanId: string;
    amount: number;
    date: Date;
    payslipId: string;
    userId?: string;
  },
) {
  const loan = await tx.financingContract.findFirst({
    where: {
      id: opts.loanId,
      companyId: opts.companyId,
      type: { in: ['EMPLOYEE_LOAN', 'SALARY_ADVANCE'] },
      status: 'ACTIVE',
    },
    include: { schedule: { orderBy: { sequence: 'asc' } } },
  });
  if (!loan) throw new Error('Employee loan not found');
  let remaining = round2(opts.amount);
  if (remaining > loan.outstanding + 0.01) throw new Error('Loan deduction exceeds outstanding');

  const empLoan = await tx.account.findFirstOrThrow({
    where: { companyId: opts.companyId, code: '1320' },
  });

  for (const line of loan.schedule) {
    if (remaining <= 0.01) break;
    const lineRem = round2(line.totalDue - line.amountPaid);
    if (lineRem <= 0.01) continue;
    const apply = round2(Math.min(remaining, lineRem));
    const amountPaid = round2(line.amountPaid + apply);
    await tx.financingScheduleLine.update({
      where: { id: line.id },
      data: {
        amountPaid,
        status: refreshLineStatus(amountPaid, line.totalDue, line.dueDate, opts.date),
        paidDate: amountPaid >= line.totalDue - 0.01 ? opts.date : line.paidDate,
      },
    });
    remaining = round2(remaining - apply);
  }

  await tx.financingContract.update({
    where: { id: loan.id },
    data: {
      amountReceived: round2(loan.amountReceived + opts.amount),
      outstanding: round2(loan.outstanding - opts.amount),
      status: round2(loan.outstanding - opts.amount) <= 0.01 ? 'COMPLETED' : 'ACTIVE',
    },
  });

  return empLoan.id;
}

export async function refreshOverdueStatuses(companyId: string) {
  const lines = await prisma.financingScheduleLine.findMany({
    where: {
      contract: { companyId, status: 'ACTIVE' },
      status: { in: ['UPCOMING', 'DUE', 'PARTIALLY_PAID', 'OVERDUE'] },
    },
  });
  const today = new Date();
  for (const l of lines) {
    const status = refreshLineStatus(l.amountPaid, l.totalDue, l.dueDate, today);
    if (status !== l.status) {
      await prisma.financingScheduleLine.update({ where: { id: l.id }, data: { status } });
    }
  }
}

export async function countOverdueInstallments(companyId: string) {
  await refreshOverdueStatuses(companyId);
  return prisma.financingScheduleLine.count({
    where: {
      contract: { companyId, status: 'ACTIVE' },
      status: 'OVERDUE',
    },
  });
}
