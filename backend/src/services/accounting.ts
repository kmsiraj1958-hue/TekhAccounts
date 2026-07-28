import { prisma } from '../lib/prisma.js';
import { round2 } from './totals.js';

const DEFAULT_ACCOUNTS = [
  { code: '1000', name: 'Assets', type: 'ASSET' as const, parentCode: null },
  { code: '1100', name: 'Bank', type: 'ASSET' as const, parentCode: '1000', reconcilable: true },
  { code: '1200', name: 'Cash', type: 'ASSET' as const, parentCode: '1000' },
  { code: '1300', name: 'Accounts Receivable', type: 'ASSET' as const, parentCode: '1000', reconcilable: true },
  { code: '2000', name: 'Liabilities', type: 'LIABILITY' as const, parentCode: null },
  { code: '2100', name: 'Accounts Payable', type: 'LIABILITY' as const, parentCode: '2000', reconcilable: true },
  { code: '2110', name: 'Payroll Payable', type: 'LIABILITY' as const, parentCode: '2000' },
  { code: '2120', name: 'Payroll Deductions Payable', type: 'LIABILITY' as const, parentCode: '2000' },
  { code: '2200', name: 'Tax Payable', type: 'LIABILITY' as const, parentCode: '2000' },
  { code: '3000', name: 'Equity', type: 'EQUITY' as const, parentCode: null },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY' as const, parentCode: '3000' },
  { code: '4000', name: 'Income', type: 'INCOME' as const, parentCode: null },
  { code: '4100', name: 'Sales Revenue', type: 'INCOME' as const, parentCode: '4000' },
  { code: '5000', name: 'Expenses', type: 'EXPENSE' as const, parentCode: null },
  { code: '5100', name: 'Cost of Goods Sold', type: 'EXPENSE' as const, parentCode: '5000' },
  { code: '5200', name: 'Operating Expenses', type: 'EXPENSE' as const, parentCode: '5000' },
  { code: '5300', name: 'Salaries & Wages', type: 'EXPENSE' as const, parentCode: '5000' },
];

const DEFAULT_JOURNALS = [
  { code: 'SAL', name: 'Customer Invoices', type: 'SALES' as const },
  { code: 'PUR', name: 'Vendor Bills', type: 'PURCHASE' as const },
  { code: 'BNK', name: 'Bank', type: 'BANK' as const },
  { code: 'CSH', name: 'Cash', type: 'CASH' as const },
  { code: 'MISC', name: 'Miscellaneous', type: 'MISC' as const },
  { code: 'PAY', name: 'Payroll', type: 'PAYROLL' as const },
];

export async function seedCompanyDefaults(companyId: string) {
  const codeToId = new Map<string, string>();

  for (const acc of DEFAULT_ACCOUNTS) {
    const parentId = acc.parentCode ? codeToId.get(acc.parentCode) : null;
    const created = await prisma.account.create({
      data: {
        companyId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        parentId,
        isReconcilable: acc.reconcilable ?? false,
      },
    });
    codeToId.set(acc.code, created.id);
  }

  for (const j of DEFAULT_JOURNALS) {
    await prisma.journal.create({
      data: { companyId, ...j },
    });
  }

  return codeToId;
}

/** Add payroll / bank accounts for companies created before payroll module */
export async function ensureExtendedAccounts(companyId: string) {
  const extras = [
    { code: '2110', name: 'Payroll Payable', type: 'LIABILITY' as const, parentCode: '2000' },
    { code: '2120', name: 'Payroll Deductions Payable', type: 'LIABILITY' as const, parentCode: '2000' },
    { code: '5300', name: 'Salaries & Wages', type: 'EXPENSE' as const, parentCode: '5000' },
  ];
  const parent2000 = await prisma.account.findFirst({ where: { companyId, code: '2000' } });
  const parent5000 = await prisma.account.findFirst({ where: { companyId, code: '5000' } });
  for (const acc of extras) {
    const exists = await prisma.account.findFirst({ where: { companyId, code: acc.code } });
    if (exists) continue;
    const parentId = acc.parentCode === '2000' ? parent2000?.id : parent5000?.id;
    await prisma.account.create({
      data: { companyId, code: acc.code, name: acc.name, type: acc.type, parentId: parentId ?? null },
    });
  }
  const bank = await prisma.account.findFirst({ where: { companyId, code: '1100' } });
  if (bank && !bank.isReconcilable) {
    await prisma.account.update({ where: { id: bank.id }, data: { isReconcilable: true } });
  }
  const payJournal = await prisma.journal.findFirst({ where: { companyId, code: 'PAY' } });
  if (!payJournal) {
    await prisma.journal.create({
      data: { companyId, code: 'PAY', name: 'Payroll', type: 'PAYROLL' },
    });
  }
}

export async function getAccountByCode(companyId: string, code: string) {
  const acc = await prisma.account.findFirst({ where: { companyId, code } });
  if (!acc) throw new Error(`Account ${code} not found`);
  return acc;
}

export async function getJournalByType(companyId: string, type: string) {
  const journal = await prisma.journal.findFirst({ where: { companyId, type: type as never } });
  if (!journal) throw new Error(`Journal type ${type} not found`);
  return journal;
}

export async function postInvoice(invoiceId: string, companyId: string) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: { lines: true, partner: true },
  });
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.status !== 'DRAFT') throw new Error('Only draft invoices can be posted');

  const receivable = await getAccountByCode(companyId, '1300');
  const revenue = await getAccountByCode(companyId, '4100');
  const taxPayable = await getAccountByCode(companyId, '2200');
  const salesJournal = await getJournalByType(companyId, 'SALES');

  const lines = [
    {
      accountId: receivable.id,
      partnerId: invoice.partnerId,
      label: `Invoice ${invoice.number}`,
      debit: invoice.total,
      credit: 0,
    },
    {
      accountId: revenue.id,
      partnerId: invoice.partnerId,
      label: `Revenue ${invoice.number}`,
      debit: 0,
      credit: invoice.subtotal,
    },
  ];

  if (invoice.taxAmount > 0) {
    lines.push({
      accountId: taxPayable.id,
      partnerId: invoice.partnerId,
      label: `Tax ${invoice.number}`,
      debit: 0,
      credit: invoice.taxAmount,
    });
  }

  await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        companyId,
        journalId: salesJournal.id,
        date: invoice.invoiceDate,
        reference: invoice.number,
        memo: `Customer invoice ${invoice.number}`,
        state: 'POSTED',
        invoiceId: invoice.id,
        lines: { create: lines },
      },
    });

    await tx.invoice.update({
      where: { id: invoice.id },
      data: { status: 'POSTED' },
    });

    return entry;
  });
}

export async function postBill(billId: string, companyId: string) {
  const bill = await prisma.bill.findFirst({
    where: { id: billId, companyId },
    include: { lines: true },
  });
  if (!bill) throw new Error('Bill not found');
  if (bill.status !== 'DRAFT') throw new Error('Only draft bills can be posted');

  const payable = await getAccountByCode(companyId, '2100');
  const expense = await getAccountByCode(companyId, '5200');
  const taxPayable = await getAccountByCode(companyId, '2200');
  const purchaseJournal = await getJournalByType(companyId, 'PURCHASE');

  const lines = [
    {
      accountId: expense.id,
      partnerId: bill.partnerId,
      label: `Expense ${bill.number}`,
      debit: bill.subtotal,
      credit: 0,
    },
    {
      accountId: payable.id,
      partnerId: bill.partnerId,
      label: `Bill ${bill.number}`,
      debit: 0,
      credit: bill.total,
    },
  ];

  if (bill.taxAmount > 0) {
    lines[0].debit = round2(bill.subtotal);
    lines.push({
      accountId: taxPayable.id,
      partnerId: bill.partnerId,
      label: `Tax ${bill.number}`,
      debit: bill.taxAmount,
      credit: 0,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: purchaseJournal.id,
        date: bill.billDate,
        reference: bill.number,
        memo: `Vendor bill ${bill.number}`,
        state: 'POSTED',
        billId: bill.id,
        lines: { create: lines },
      },
    });
    await tx.bill.update({ where: { id: bill.id }, data: { status: 'POSTED' } });
  });
}

export async function registerPayment(paymentId: string, companyId: string) {
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, companyId },
  });
  if (!payment) throw new Error('Payment not found');

  const bank = await getAccountByCode(companyId, '1100');
  const receivable = await getAccountByCode(companyId, '1300');
  const payable = await getAccountByCode(companyId, '2100');
  const bankJournal = await getJournalByType(companyId, 'BANK');

  const isInbound = payment.type === 'INBOUND';
  const lines = isInbound
    ? [
        { accountId: bank.id, partnerId: payment.partnerId, label: 'Payment received', debit: payment.amount, credit: 0 },
        { accountId: receivable.id, partnerId: payment.partnerId, label: 'Clear receivable', debit: 0, credit: payment.amount },
      ]
    : [
        { accountId: payable.id, partnerId: payment.partnerId, label: 'Clear payable', debit: payment.amount, credit: 0 },
        { accountId: bank.id, partnerId: payment.partnerId, label: 'Payment sent', debit: 0, credit: payment.amount },
      ];

  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: bankJournal.id,
        date: payment.date,
        reference: payment.reference || payment.id,
        memo: payment.memo || 'Payment',
        state: 'POSTED',
        paymentId: payment.id,
        lines: { create: lines },
      },
    });

    if (payment.invoiceId) {
      const inv = await tx.invoice.findUnique({ where: { id: payment.invoiceId } });
      if (inv) {
        const paid = round2(inv.amountPaid + payment.amount);
        await tx.invoice.update({
          where: { id: inv.id },
          data: { amountPaid: paid, status: paid >= inv.total ? 'PAID' : 'POSTED' },
        });
      }
    }
    if (payment.billId) {
      const bill = await tx.bill.findUnique({ where: { id: payment.billId } });
      if (bill) {
        const paid = round2(bill.amountPaid + payment.amount);
        await tx.bill.update({
          where: { id: bill.id },
          data: { amountPaid: paid, status: paid >= bill.total ? 'PAID' : 'POSTED' },
        });
      }
    }
  });
}
