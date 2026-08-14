import { prisma } from '../lib/prisma.js';
import { billPayableTotal, lineNet, round2 } from './totals.js';
import {
  allocateLandedCost,
  applyInventoryIssue,
  applyInventoryReceipt,
} from './inventory.js';
import { assertPeriodOpen } from './periodLock.js';
import { nextDocumentNumber } from './documentNumbers.js';
import { requireBill, requireInvoice, requirePartner } from './tenant.js';
import { parseDateOnly } from './dates.js';

const DEFAULT_ACCOUNTS = [
  { code: '1000', name: 'Assets', type: 'ASSET' as const, parentCode: null },
  { code: '1100', name: 'Bank', type: 'ASSET' as const, parentCode: '1000', reconcilable: true },
  { code: '1200', name: 'Cash', type: 'ASSET' as const, parentCode: '1000', reconcilable: true },
  { code: '1300', name: 'Accounts Receivable', type: 'ASSET' as const, parentCode: '1000', reconcilable: true },
  { code: '1400', name: 'Inventory', type: 'ASSET' as const, parentCode: '1000' },
  { code: '2000', name: 'Liabilities', type: 'LIABILITY' as const, parentCode: null },
  { code: '2100', name: 'Accounts Payable', type: 'LIABILITY' as const, parentCode: '2000', reconcilable: true },
  { code: '2110', name: 'Payroll Payable', type: 'LIABILITY' as const, parentCode: '2000' },
  { code: '2120', name: 'Payroll Deductions Payable', type: 'LIABILITY' as const, parentCode: '2000' },
  { code: '2200', name: 'Tax Payable', type: 'LIABILITY' as const, parentCode: '2000' },
  { code: '3000', name: 'Equity', type: 'EQUITY' as const, parentCode: null },
  { code: '3050', name: 'Owner Equity', type: 'EQUITY' as const, parentCode: '3000' },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY' as const, parentCode: '3000' },
  { code: '4000', name: 'Income', type: 'INCOME' as const, parentCode: null },
  { code: '4100', name: 'Sales Revenue', type: 'INCOME' as const, parentCode: '4000' },
  { code: '4110', name: 'Service Revenue', type: 'INCOME' as const, parentCode: '4000' },
  { code: '4200', name: 'Other Income', type: 'INCOME' as const, parentCode: '4000' },
  { code: '5000', name: 'Expenses', type: 'EXPENSE' as const, parentCode: null },
  { code: '5100', name: 'Cost of Goods Sold', type: 'EXPENSE' as const, parentCode: '5000' },
  { code: '5200', name: 'Operating Expenses', type: 'EXPENSE' as const, parentCode: '5000' },
  { code: '5250', name: 'Inventory Adjustments', type: 'EXPENSE' as const, parentCode: '5000' },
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

/** Add missing accounts for companies created before inventory / extended CoA */
export async function ensureExtendedAccounts(companyId: string) {
  const extras = [
    { code: '1200', name: 'Cash', type: 'ASSET' as const, parentCode: '1000', reconcilable: true },
    { code: '1400', name: 'Inventory', type: 'ASSET' as const, parentCode: '1000' },
    { code: '2110', name: 'Payroll Payable', type: 'LIABILITY' as const, parentCode: '2000' },
    { code: '2120', name: 'Payroll Deductions Payable', type: 'LIABILITY' as const, parentCode: '2000' },
    { code: '3050', name: 'Owner Equity', type: 'EQUITY' as const, parentCode: '3000' },
    { code: '4110', name: 'Service Revenue', type: 'INCOME' as const, parentCode: '4000' },
    { code: '4200', name: 'Other Income', type: 'INCOME' as const, parentCode: '4000' },
    { code: '5250', name: 'Inventory Adjustments', type: 'EXPENSE' as const, parentCode: '5000' },
    { code: '5300', name: 'Salaries & Wages', type: 'EXPENSE' as const, parentCode: '5000' },
  ];

  const parents = await prisma.account.findMany({
    where: { companyId, code: { in: ['1000', '2000', '3000', '4000', '5000'] } },
  });
  const parentByCode = new Map(parents.map((p) => [p.code, p.id]));

  for (const acc of extras) {
    const exists = await prisma.account.findFirst({ where: { companyId, code: acc.code } });
    if (exists) continue;
    await prisma.account.create({
      data: {
        companyId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        parentId: parentByCode.get(acc.parentCode) ?? null,
        isReconcilable: acc.reconcilable ?? false,
      },
    });
  }

  const bank = await prisma.account.findFirst({ where: { companyId, code: '1100' } });
  if (bank && !bank.isReconcilable) {
    await prisma.account.update({ where: { id: bank.id }, data: { isReconcilable: true } });
  }
  const cash = await prisma.account.findFirst({ where: { companyId, code: '1200' } });
  if (cash && !cash.isReconcilable) {
    await prisma.account.update({ where: { id: cash.id }, data: { isReconcilable: true } });
  }
  const payJournal = await prisma.journal.findFirst({ where: { companyId, code: 'PAY' } });
  if (!payJournal) {
    await prisma.journal.create({
      data: { companyId, code: 'PAY', name: 'Payroll', type: 'PAYROLL' },
    });
  }
}

function assertBalanced(lines: { debit: number; credit: number }[]) {
  const d = round2(lines.reduce((s, l) => s + l.debit, 0));
  const c = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) > 0.01) {
    throw new Error(`Unbalanced journal: debit ${d} != credit ${c}`);
  }
}

export async function getAccountByCode(companyId: string, code: string) {
  await ensureExtendedAccounts(companyId);
  const acc = await prisma.account.findFirst({ where: { companyId, code } });
  if (!acc) throw new Error(`Account ${code} not found`);
  return acc;
}

export async function getJournalByType(companyId: string, type: string) {
  const journal = await prisma.journal.findFirst({ where: { companyId, type: type as never } });
  if (!journal) throw new Error(`Journal type ${type} not found`);
  return journal;
}

export async function postInvoice(invoiceId: string, companyId: string, userId?: string) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: { lines: { include: { product: true } }, partner: true },
  });
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.status !== 'DRAFT') throw new Error('Only draft invoices can be posted');
  await assertPeriodOpen(companyId, invoice.invoiceDate);

  const receivable = await getAccountByCode(companyId, '1300');
  const salesRevenue = await getAccountByCode(companyId, '4100');
  let serviceRevenue = salesRevenue;
  try {
    serviceRevenue = await getAccountByCode(companyId, '4110');
  } catch {
    /* fallback */
  }
  const taxPayable = await getAccountByCode(companyId, '2200');
  const inventory = await getAccountByCode(companyId, '1400');
  const cogs = await getAccountByCode(companyId, '5100');
  const salesJournal = await getJournalByType(companyId, 'SALES');

  let inventoryRevenue = 0;
  let serviceRev = 0;
  for (const line of invoice.lines) {
    const net = lineNet(line);
    const isInv = line.product?.itemType === 'INVENTORY';
    if (isInv) inventoryRevenue = round2(inventoryRevenue + net);
    else serviceRev = round2(serviceRev + net);
  }
  if (inventoryRevenue === 0 && serviceRev === 0) {
    serviceRev = invoice.subtotal;
  } else if (round2(inventoryRevenue + serviceRev) !== round2(invoice.subtotal)) {
    serviceRev = round2(invoice.subtotal - inventoryRevenue);
  }

  const jeLines: {
    accountId: string;
    partnerId: string;
    label: string;
    debit: number;
    credit: number;
  }[] = [
    {
      accountId: receivable.id,
      partnerId: invoice.partnerId,
      label: `Invoice ${invoice.number}`,
      debit: invoice.total,
      credit: 0,
    },
  ];

  if (inventoryRevenue > 0) {
    jeLines.push({
      accountId: salesRevenue.id,
      partnerId: invoice.partnerId,
      label: `Sales ${invoice.number}`,
      debit: 0,
      credit: inventoryRevenue,
    });
  }
  if (serviceRev > 0) {
    jeLines.push({
      accountId: serviceRevenue.id,
      partnerId: invoice.partnerId,
      label: `Service ${invoice.number}`,
      debit: 0,
      credit: serviceRev,
    });
  }
  if (invoice.taxAmount > 0) {
    jeLines.push({
      accountId: taxPayable.id,
      partnerId: invoice.partnerId,
      label: `Tax ${invoice.number}`,
      debit: 0,
      credit: invoice.taxAmount,
    });
  }

  await prisma.$transaction(async (tx) => {
    let totalCogs = 0;
    for (const line of invoice.lines) {
      if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;
      const issued = await applyInventoryIssue(tx, {
        companyId,
        productId: line.productId,
        quantity: line.quantity,
        moveType: 'SALE',
        reference: invoice.number,
        partnerId: invoice.partnerId,
        invoiceId: invoice.id,
      });
      totalCogs = round2(totalCogs + issued.cogs);
      await tx.invoiceLine.update({
        where: { id: line.id },
        data: { unitCost: issued.unitCost },
      });
    }

    if (totalCogs > 0) {
      jeLines.push({
        accountId: cogs.id,
        partnerId: invoice.partnerId,
        label: `COGS ${invoice.number}`,
        debit: totalCogs,
        credit: 0,
      });
      jeLines.push({
        accountId: inventory.id,
        partnerId: invoice.partnerId,
        label: `Inventory out ${invoice.number}`,
        debit: 0,
        credit: totalCogs,
      });
    }

    assertBalanced(jeLines);

    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: salesJournal.id,
        date: invoice.invoiceDate,
        reference: invoice.number,
        memo: `Customer invoice ${invoice.number}`,
        state: 'POSTED',
        invoiceId: invoice.id,
        createdBy: userId,
        postedAt: new Date(),
        lines: { create: jeLines },
      },
    });

    await tx.invoice.update({
      where: { id: invoice.id },
      data: { status: 'POSTED', postedAt: new Date(), createdBy: userId ?? invoice.createdBy },
    });
  });
}

export async function postBill(billId: string, companyId: string, userId?: string) {
  const bill = await prisma.bill.findFirst({
    where: { id: billId, companyId },
    include: { lines: { include: { product: true } } },
  });
  if (!bill) throw new Error('Bill not found');
  if (bill.status !== 'DRAFT') throw new Error('Only draft bills can be posted');
  await assertPeriodOpen(companyId, bill.billDate);

  const payable = await getAccountByCode(companyId, '2100');
  const expense = await getAccountByCode(companyId, '5200');
  const inventoryAcc = await getAccountByCode(companyId, '1400');
  const taxPayable = await getAccountByCode(companyId, '2200');
  const purchaseJournal = await getJournalByType(companyId, 'PURCHASE');

  const lineMeta = bill.lines.map((l) => ({
    quantity: l.quantity,
    lineTotal: lineNet(l),
    isInventory: l.product?.itemType === 'INVENTORY',
  }));
  const landedShares = allocateLandedCost(lineMeta, bill.landedCost || 0, 'value');

  let inventoryDebit = 0;
  let expenseDebit = 0;
  bill.lines.forEach((l, i) => {
    const share = landedShares[i] || 0;
    const net = lineNet(l);
    if (l.product?.itemType === 'INVENTORY') {
      inventoryDebit = round2(inventoryDebit + net + share);
    } else {
      expenseDebit = round2(expenseDebit + net);
    }
  });
  // Landed cost with no inventory lines → expense (Phase 1 foundation)
  const allocatedLanded = round2(landedShares.reduce((s, v) => s + v, 0));
  const unallocatedLanded = round2((bill.landedCost || 0) - allocatedLanded);
  if (unallocatedLanded > 0) expenseDebit = round2(expenseDebit + unallocatedLanded);

  if (inventoryDebit === 0 && expenseDebit === 0) {
    expenseDebit = bill.subtotal;
  }

  const jeLines: {
    accountId: string;
    partnerId: string;
    label: string;
    debit: number;
    credit: number;
  }[] = [];

  if (inventoryDebit > 0) {
    jeLines.push({
      accountId: inventoryAcc.id,
      partnerId: bill.partnerId,
      label: `Inventory ${bill.number}`,
      debit: inventoryDebit,
      credit: 0,
    });
  }
  if (expenseDebit > 0) {
    jeLines.push({
      accountId: expense.id,
      partnerId: bill.partnerId,
      label: `Expense ${bill.number}`,
      debit: expenseDebit,
      credit: 0,
    });
  }

  // Payable = merchandise/service + tax + landed (landed increases AP or separate cash — treat as AP for foundation)
  const payableCredit = round2(bill.total + (bill.landedCost || 0));
  jeLines.push({
    accountId: payable.id,
    partnerId: bill.partnerId,
    label: `Bill ${bill.number}`,
    debit: 0,
    credit: payableCredit,
  });

  if (bill.taxAmount > 0) {
    // Tax recoverable on purchases: debit tax (or expense). Keep simple: tax part of AP already in bill.total;
    // if tax is included in total, debit tax receivable/expense and don't double AP.
    // Current bill.total = subtotal + tax; inventory/expense above use lineTotals (ex-tax).
    jeLines.push({
      accountId: taxPayable.id,
      partnerId: bill.partnerId,
      label: `Tax ${bill.number}`,
      debit: bill.taxAmount,
      credit: 0,
    });
  }

  assertBalanced(jeLines);

  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < bill.lines.length; i++) {
      const line = bill.lines[i];
      const share = landedShares[i] || 0;
      if (share !== 0) {
        await tx.billLine.update({ where: { id: line.id }, data: { landedShare: share } });
      }
      if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;

      const lineValue = round2(lineNet(line) + share);
      const unitCost = line.quantity > 0 ? round2(lineValue / line.quantity) : 0;
      await applyInventoryReceipt(tx, {
        companyId,
        productId: line.productId,
        quantity: line.quantity,
        unitCost,
        totalValue: lineValue,
        moveType: 'PURCHASE',
        reference: bill.number,
        partnerId: bill.partnerId,
        billId: bill.id,
        updateLastPurchasePrice: true,
        note: share > 0 ? `Includes landed share ${share}` : undefined,
      });
    }

    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: purchaseJournal.id,
        date: bill.billDate,
        reference: bill.number,
        memo: `Vendor bill ${bill.number}`,
        state: 'POSTED',
        billId: bill.id,
        createdBy: userId,
        postedAt: new Date(),
        lines: { create: jeLines },
      },
    });
    await tx.bill.update({
      where: { id: bill.id },
      data: { status: 'POSTED', postedAt: new Date(), createdBy: userId ?? bill.createdBy },
    });
  });
}

export async function registerPayment(
  companyId: string,
  data: {
    partnerId: string;
    type: 'INBOUND' | 'OUTBOUND';
    amount: number;
    date: string | Date;
    method?: string;
    reference?: string;
    memo?: string;
    invoiceId?: string;
    billId?: string;
  },
  userId?: string,
  opts?: { testAbort?: boolean },
) {
  await requirePartner(companyId, data.partnerId);
  const date = parseDateOnly(data.date);
  await assertPeriodOpen(companyId, date);
  const amount = round2(data.amount);
  if (amount <= 0) throw new Error('Amount must be positive');

  if (data.type === 'INBOUND' && !data.invoiceId) {
    throw new Error('Customer receipts must be allocated to an open invoice');
  }
  if (data.type === 'OUTBOUND' && !data.billId) {
    throw new Error('Vendor payments must be allocated to an open bill');
  }

  if (data.invoiceId) {
    const inv = await requireInvoice(companyId, data.invoiceId);
    if (inv.partnerId !== data.partnerId) throw new Error('Invoice does not belong to this partner');
    if (inv.status === 'DRAFT' || inv.status === 'CANCELLED') throw new Error('Invoice is not open for payment');
    const remaining = round2(inv.total - inv.amountPaid);
    if (amount > remaining + 0.01) throw new Error('Payment exceeds invoice outstanding');
  }
  if (data.billId) {
    const bill = await requireBill(companyId, data.billId);
    if (bill.partnerId !== data.partnerId) throw new Error('Bill does not belong to this partner');
    if (bill.status === 'DRAFT' || bill.status === 'CANCELLED') throw new Error('Bill is not open for payment');
    const remaining = billPayableTotal(bill) - bill.amountPaid;
    if (amount > remaining + 0.01) throw new Error('Payment exceeds bill outstanding');
  }

  const bankCode = data.method === 'cash' ? '1200' : '1100';
  let bank;
  try {
    bank = await getAccountByCode(companyId, bankCode);
  } catch {
    bank = await getAccountByCode(companyId, '1100');
  }
  const receivable = await getAccountByCode(companyId, '1300');
  const payableAcc = await getAccountByCode(companyId, '2100');
  const bankJournal = await getJournalByType(companyId, 'BANK');

  const isInbound = data.type === 'INBOUND';
  const lines = isInbound
    ? [
        { accountId: bank.id, partnerId: data.partnerId, label: 'Payment received', debit: amount, credit: 0 },
        { accountId: receivable.id, partnerId: data.partnerId, label: 'Clear receivable', debit: 0, credit: amount },
      ]
    : [
        { accountId: payableAcc.id, partnerId: data.partnerId, label: 'Clear payable', debit: amount, credit: 0 },
        { accountId: bank.id, partnerId: data.partnerId, label: 'Payment sent', debit: 0, credit: amount },
      ];
  assertBalanced(lines);

  return prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, companyId, 'payment');
    const payment = await tx.payment.create({
      data: {
        companyId,
        partnerId: data.partnerId,
        number,
        type: data.type,
        amount,
        date,
        method: data.method || 'bank',
        reference: data.reference || number,
        memo: data.memo,
        status: 'DRAFT',
        invoiceId: data.invoiceId || null,
        billId: data.billId || null,
        createdBy: userId,
      },
    });

    if (opts?.testAbort) {
      throw new Error('TEST_ABORT');
    }

    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: bankJournal.id,
        date,
        reference: payment.number || payment.reference || payment.id,
        memo: payment.memo || 'Payment',
        state: 'POSTED',
        paymentId: payment.id,
        createdBy: userId,
        postedBy: userId,
        postedAt: new Date(),
        lines: { create: lines },
      },
    });

    if (payment.invoiceId) {
      const inv = await tx.invoice.findFirst({ where: { id: payment.invoiceId, companyId } });
      if (!inv) throw new Error('Invoice not found');
      const paid = round2(inv.amountPaid + amount);
      await tx.invoice.update({
        where: { id: inv.id },
        data: { amountPaid: paid, status: paid >= inv.total - 0.01 ? 'PAID' : 'POSTED' },
      });
    }
    if (payment.billId) {
      const bill = await tx.bill.findFirst({ where: { id: payment.billId, companyId } });
      if (!bill) throw new Error('Bill not found');
      const paid = round2(bill.amountPaid + amount);
      const due = billPayableTotal(bill);
      await tx.bill.update({
        where: { id: bill.id },
        data: { amountPaid: paid, status: paid >= due - 0.01 ? 'PAID' : 'POSTED' },
      });
    }

    return tx.payment.update({
      where: { id: payment.id },
      data: { status: 'POSTED', postedAt: new Date() },
      include: { partner: true },
    });
  });
}

export async function postCreditNote(creditNoteId: string, companyId: string, userId?: string) {
  const note = await prisma.creditNote.findFirst({
    where: { id: creditNoteId, companyId },
    include: { lines: { include: { product: true } }, partner: true },
  });
  if (!note) throw new Error('Credit note not found');
  if (note.status !== 'DRAFT') throw new Error('Only draft credit notes can be posted');
  await assertPeriodOpen(companyId, note.noteDate);

  if (note.type === 'SALES_RETURN') {
    if (!note.invoiceId) throw new Error('Sales credit note must link to a customer invoice');
    const inv = await requireInvoice(companyId, note.invoiceId);
    if (inv.partnerId !== note.partnerId) throw new Error('Invoice does not belong to this customer');
    if (inv.status === 'DRAFT' || inv.status === 'CANCELLED') throw new Error('Linked invoice is not posted');
    const remaining = round2(inv.total - inv.amountPaid);
    if (note.total > remaining + 0.01) throw new Error('Credit note exceeds invoice outstanding');
  } else {
    if (!note.billId) throw new Error('Purchase credit note must link to a vendor bill');
    const bill = await requireBill(companyId, note.billId);
    if (bill.partnerId !== note.partnerId) throw new Error('Bill does not belong to this vendor');
    if (bill.status === 'DRAFT' || bill.status === 'CANCELLED') throw new Error('Linked bill is not posted');
    const remaining = round2(billPayableTotal(bill) - bill.amountPaid);
    if (note.total > remaining + 0.01) throw new Error('Credit note exceeds bill outstanding');
  }

  const receivable = await getAccountByCode(companyId, '1300');
  const payable = await getAccountByCode(companyId, '2100');
  const salesRevenue = await getAccountByCode(companyId, '4100');
  const inventoryAcc = await getAccountByCode(companyId, '1400');
  const cogs = await getAccountByCode(companyId, '5100');
  const expense = await getAccountByCode(companyId, '5200');
  const taxPayable = await getAccountByCode(companyId, '2200');
  const salesJournal = await getJournalByType(companyId, 'SALES');
  const purchaseJournal = await getJournalByType(companyId, 'PURCHASE');

  await prisma.$transaction(async (tx) => {
    const jeLines: {
      accountId: string;
      partnerId: string;
      label: string;
      debit: number;
      credit: number;
    }[] = [];

    if (note.type === 'SALES_RETURN') {
      // Dr Revenue, Cr AR (reduce receivable / create customer credit)
      jeLines.push({
        accountId: salesRevenue.id,
        partnerId: note.partnerId,
        label: `Sales return ${note.number}`,
        debit: note.subtotal,
        credit: 0,
      });
      if (note.taxAmount > 0) {
        jeLines.push({
          accountId: taxPayable.id,
          partnerId: note.partnerId,
          label: `Tax reverse ${note.number}`,
          debit: note.taxAmount,
          credit: 0,
        });
      }
      jeLines.push({
        accountId: receivable.id,
        partnerId: note.partnerId,
        label: `CN ${note.number}`,
        debit: 0,
        credit: note.total,
      });

      let restoreCogs = 0;
      for (const line of note.lines) {
        if (!line.productId || line.product?.itemType !== 'INVENTORY') continue;
        const unitCost = line.unitCost > 0 ? line.unitCost : line.product.avgCost;
        if (note.restock) {
          await applyInventoryReceipt(tx, {
            companyId,
            productId: line.productId,
            quantity: line.quantity,
            unitCost,
            moveType: 'SALE_RETURN',
            reference: note.number,
            partnerId: note.partnerId,
            creditNoteId: note.id,
          });
          restoreCogs = round2(restoreCogs + unitCost * line.quantity);
        }
      }
      if (restoreCogs > 0) {
        // Reverse COGS: Dr Inventory, Cr COGS
        jeLines.push({
          accountId: inventoryAcc.id,
          partnerId: note.partnerId,
          label: `Restock ${note.number}`,
          debit: restoreCogs,
          credit: 0,
        });
        jeLines.push({
          accountId: cogs.id,
          partnerId: note.partnerId,
          label: `COGS reverse ${note.number}`,
          debit: 0,
          credit: restoreCogs,
        });
      }
    } else {
      // PURCHASE_RETURN: Dr AP, Cr Inventory (or expense)
      jeLines.push({
        accountId: payable.id,
        partnerId: note.partnerId,
        label: `Vendor credit ${note.number}`,
        debit: note.total,
        credit: 0,
      });
      if (note.taxAmount > 0) {
        jeLines.push({
          accountId: taxPayable.id,
          partnerId: note.partnerId,
          label: `Tax reverse ${note.number}`,
          debit: 0,
          credit: note.taxAmount,
        });
      }

      let invCredit = 0;
      let expCredit = 0;
      for (const line of note.lines) {
        if (line.productId && line.product?.itemType === 'INVENTORY') {
          const issued = await applyInventoryIssue(tx, {
            companyId,
            productId: line.productId,
            quantity: line.quantity,
            moveType: 'PURCHASE_RETURN',
            reference: note.number,
            partnerId: note.partnerId,
            creditNoteId: note.id,
          });
          invCredit = round2(invCredit + issued.cogs);
        } else {
          expCredit = round2(expCredit + line.lineTotal);
        }
      }
      if (invCredit === 0 && expCredit === 0) expCredit = note.subtotal;
      if (invCredit > 0) {
        jeLines.push({
          accountId: inventoryAcc.id,
          partnerId: note.partnerId,
          label: `Inventory return ${note.number}`,
          debit: 0,
          credit: invCredit,
        });
      }
      if (expCredit > 0) {
        jeLines.push({
          accountId: expense.id,
          partnerId: note.partnerId,
          label: `Expense reverse ${note.number}`,
          debit: 0,
          credit: expCredit,
        });
      }
      // Align AP debit with inventory/expense credits if tax already handled
      const d = round2(jeLines.reduce((s, l) => s + l.debit, 0));
      const c = round2(jeLines.reduce((s, l) => s + l.credit, 0));
      if (Math.abs(d - c) > 0.01) {
        // Adjust AP debit to balance
        const ap = jeLines.find((l) => l.accountId === payable.id);
        if (ap) ap.debit = round2(ap.debit + (c - d));
      }
    }

    assertBalanced(jeLines);

    await tx.journalEntry.create({
      data: {
        companyId,
        journalId: note.type === 'SALES_RETURN' ? salesJournal.id : purchaseJournal.id,
        date: note.noteDate,
        reference: note.number,
        memo: `${note.type} ${note.number}`,
        state: 'POSTED',
        creditNoteId: note.id,
        createdBy: userId,
        postedAt: new Date(),
        lines: { create: jeLines },
      },
    });

    await tx.creditNote.update({
      where: { id: note.id },
      data: { status: 'POSTED', postedAt: new Date(), createdBy: userId ?? note.createdBy },
    });

    // Reduce linked invoice/bill paid/balance conceptually via amountPaid? For returns, reduce outstanding by applying credit to amountPaid
    if (note.type === 'SALES_RETURN' && note.invoiceId) {
      const inv = await tx.invoice.findUnique({ where: { id: note.invoiceId } });
      if (inv) {
        const paid = round2(inv.amountPaid + note.total);
        await tx.invoice.update({
          where: { id: inv.id },
          data: { amountPaid: Math.min(paid, inv.total), status: paid >= inv.total ? 'PAID' : inv.status },
        });
      }
    }
    if (note.type === 'PURCHASE_RETURN' && note.billId) {
      const bill = await tx.bill.findUnique({ where: { id: note.billId } });
      if (bill) {
        const payable = billPayableTotal(bill);
        const paid = round2(bill.amountPaid + note.total);
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            amountPaid: Math.min(paid, payable),
            status: paid >= payable - 0.01 ? 'PAID' : bill.status,
          },
        });
      }
    }
  });
}
