/**
 * One-time: make Invoice/Bill/CreditNote numbers unique per company
 * without deleting posted history. Oldest row keeps the original number;
 * later copies are assigned the next sequence number.
 * Does not change journal amounts or stock.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function remumber(
  table: 'Invoice' | 'Bill' | 'CreditNote',
  prefixField: 'invoicePrefix' | 'billPrefix' | 'creditNotePrefix',
  nextField: 'nextInvoiceNumber' | 'nextBillNumber' | 'nextCreditNoteNumber',
) {
  const companies = await prisma.company.findMany();
  for (const company of companies) {
    const rows =
      table === 'Invoice'
        ? await prisma.invoice.findMany({ where: { companyId: company.id }, orderBy: { createdAt: 'asc' } })
        : table === 'Bill'
          ? await prisma.bill.findMany({ where: { companyId: company.id }, orderBy: { createdAt: 'asc' } })
          : await prisma.creditNote.findMany({ where: { companyId: company.id }, orderBy: { createdAt: 'asc' } });

    const seen = new Map<string, string>();
    let next = company[nextField];
    const prefix = company[prefixField];
    let changed = 0;
    for (const row of rows) {
      const prev = seen.get(row.number);
      if (!prev) {
        seen.set(row.number, row.id);
        continue;
      }
      let candidate = `${prefix}${String(next).padStart(5, '0')}`;
      while (seen.has(candidate) || rows.some((r) => r.number === candidate && r.id !== row.id)) {
        next += 1;
        candidate = `${prefix}${String(next).padStart(5, '0')}`;
      }
      next += 1;
      if (table === 'Invoice') {
        await prisma.invoice.update({ where: { id: row.id }, data: { number: candidate } });
      } else if (table === 'Bill') {
        await prisma.bill.update({ where: { id: row.id }, data: { number: candidate } });
      } else {
        await prisma.creditNote.update({ where: { id: row.id }, data: { number: candidate } });
      }
      seen.set(candidate, row.id);
      changed += 1;
      console.log(`${table} ${row.id} ${row.number} -> ${candidate} (${row.status})`);
    }
    if (next !== company[nextField]) {
      await prisma.company.update({ where: { id: company.id }, data: { [nextField]: next } });
    }
    console.log(`${table} company ${company.name}: remumbered ${changed}`);
  }
}

async function main() {
  await remumber('Invoice', 'invoicePrefix', 'nextInvoiceNumber');
  await remumber('Bill', 'billPrefix', 'nextBillNumber');
  await remumber('CreditNote', 'creditNotePrefix', 'nextCreditNoteNumber');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
