import { prisma } from '../lib/prisma.js';

export class TenantIsolationError extends Error {
  constructor(entity: string) {
    super(`${entity} not found`);
    this.name = 'TenantIsolationError';
  }
}

async function owned<T extends { companyId: string }>(
  entity: string,
  row: T | null,
  companyId: string,
): Promise<T> {
  if (!row || row.companyId !== companyId) throw new TenantIsolationError(entity);
  return row;
}

export async function requirePartner(companyId: string, id: string) {
  return owned('Partner', await prisma.partner.findUnique({ where: { id } }), companyId);
}

export async function requireProduct(companyId: string, id: string) {
  return owned('Product', await prisma.product.findUnique({ where: { id } }), companyId);
}

export async function requireAccount(companyId: string, id: string) {
  return owned('Account', await prisma.account.findUnique({ where: { id } }), companyId);
}

export async function requireInvoice(companyId: string, id: string) {
  return owned('Invoice', await prisma.invoice.findUnique({ where: { id } }), companyId);
}

export async function requireBill(companyId: string, id: string) {
  return owned('Bill', await prisma.bill.findUnique({ where: { id } }), companyId);
}

export async function requireCreditNote(companyId: string, id: string) {
  return owned('CreditNote', await prisma.creditNote.findUnique({ where: { id } }), companyId);
}

export async function requirePayment(companyId: string, id: string) {
  return owned('Payment', await prisma.payment.findUnique({ where: { id } }), companyId);
}

export async function requireJournal(companyId: string, id: string) {
  return owned('Journal', await prisma.journal.findUnique({ where: { id } }), companyId);
}

export async function requireJournalEntry(companyId: string, id: string) {
  return owned('JournalEntry', await prisma.journalEntry.findUnique({ where: { id } }), companyId);
}

export async function requireEmployee(companyId: string, id: string) {
  return owned('Employee', await prisma.employee.findUnique({ where: { id } }), companyId);
}

export async function requirePayslip(companyId: string, id: string) {
  return owned('Payslip', await prisma.payslip.findUnique({ where: { id } }), companyId);
}

export async function requireFixedAsset(companyId: string, id: string) {
  return owned('FixedAsset', await prisma.fixedAsset.findUnique({ where: { id } }), companyId);
}

export async function requireFinancingContract(companyId: string, id: string) {
  return owned(
    'FinancingContract',
    await prisma.financingContract.findUnique({ where: { id } }),
    companyId,
  );
}

export async function requireProductionOrder(companyId: string, id: string) {
  return owned(
    'ProductionOrder',
    await prisma.productionOrder.findUnique({ where: { id } }),
    companyId,
  );
}

export async function optionalOwned<T extends { companyId: string }>(
  entity: string,
  id: string | undefined | null,
  companyId: string,
  load: (id: string) => Promise<T | null>,
): Promise<T | null> {
  if (!id) return null;
  return owned(entity, await load(id), companyId);
}
