import { prisma } from '../lib/prisma.js';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function nextDocumentNumber(
  tx: Tx | typeof prisma,
  companyId: string,
  kind: 'invoice' | 'bill' | 'creditNote' | 'journal' | 'payment' | 'production' | 'asset' | 'financing' | 'adjustment',
) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
  const map = {
    invoice: { prefix: company.invoicePrefix, field: 'nextInvoiceNumber' as const, current: company.nextInvoiceNumber },
    bill: { prefix: company.billPrefix, field: 'nextBillNumber' as const, current: company.nextBillNumber },
    creditNote: { prefix: company.creditNotePrefix, field: 'nextCreditNoteNumber' as const, current: company.nextCreditNoteNumber },
    journal: { prefix: company.journalPrefix, field: 'nextJournalNumber' as const, current: company.nextJournalNumber },
    payment: { prefix: company.paymentPrefix, field: 'nextPaymentNumber' as const, current: company.nextPaymentNumber },
    production: { prefix: company.productionPrefix, field: 'nextProductionNumber' as const, current: company.nextProductionNumber },
    asset: { prefix: company.assetPrefix, field: 'nextAssetNumber' as const, current: company.nextAssetNumber },
    financing: { prefix: company.financingPrefix, field: 'nextFinancingNumber' as const, current: company.nextFinancingNumber },
    adjustment: { prefix: company.adjustmentPrefix, field: 'nextAdjustmentNumber' as const, current: company.nextAdjustmentNumber },
  };
  const spec = map[kind];
  let n = spec.current;
  let number = `${spec.prefix}${String(n).padStart(5, '0')}`;

  const exists = async (num: string) => {
    if (kind === 'invoice') return tx.invoice.findFirst({ where: { companyId, number: num } });
    if (kind === 'bill') return tx.bill.findFirst({ where: { companyId, number: num } });
    if (kind === 'creditNote') return tx.creditNote.findFirst({ where: { companyId, number: num } });
    if (kind === 'journal') return tx.journalEntry.findFirst({ where: { companyId, number: num } });
    if (kind === 'payment') return tx.payment.findFirst({ where: { companyId, number: num } });
    if (kind === 'production') return tx.productionOrder.findFirst({ where: { companyId, number: num } });
    if (kind === 'asset') return tx.fixedAsset.findFirst({ where: { companyId, code: num } });
    if (kind === 'adjustment') return tx.inventoryAdjustment.findFirst({ where: { companyId, number: num } });
    return tx.financingContract.findFirst({ where: { companyId, number: num } });
  };

  while (await exists(number)) {
    n += 1;
    number = `${spec.prefix}${String(n).padStart(5, '0')}`;
  }

  await tx.company.update({
    where: { id: companyId },
    data: { [spec.field]: n + 1 },
  });
  return number;
}

export async function assertUniqueNumber(
  companyId: string,
  kind: 'invoice' | 'bill' | 'creditNote' | 'journal' | 'payment',
  number: string,
) {
  const hit =
    kind === 'invoice'
      ? await prisma.invoice.findFirst({ where: { companyId, number } })
      : kind === 'bill'
        ? await prisma.bill.findFirst({ where: { companyId, number } })
        : kind === 'creditNote'
          ? await prisma.creditNote.findFirst({ where: { companyId, number } })
          : kind === 'journal'
            ? await prisma.journalEntry.findFirst({ where: { companyId, number } })
            : await prisma.payment.findFirst({ where: { companyId, number } });
  if (hit) throw new Error(`Duplicate ${kind} number ${number}`);
}
