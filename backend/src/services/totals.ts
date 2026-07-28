import type { Invoice, InvoiceLine, Bill, BillLine, Company, Partner } from '@prisma/client';

export function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export function calcLineTotals(quantity: number, unitPrice: number, taxRate: number) {
  const subtotal = round2(quantity * unitPrice);
  const taxAmount = round2(subtotal * (taxRate / 100));
  const lineTotal = round2(subtotal + taxAmount);
  return { subtotal, taxAmount, lineTotal };
}

export function sumDocumentLines<T extends { quantity: number; unitPrice: number; taxRate: number }>(
  lines: T[]
) {
  let subtotal = 0;
  let taxAmount = 0;
  for (const line of lines) {
    const calc = calcLineTotals(line.quantity, line.unitPrice, line.taxRate);
    subtotal += calc.subtotal;
    taxAmount += calc.taxAmount;
  }
  subtotal = round2(subtotal);
  taxAmount = round2(taxAmount);
  return { subtotal, taxAmount, total: round2(subtotal + taxAmount) };
}

export type InvoiceWithRelations = Invoice & {
  partner: Partner;
  lines: (InvoiceLine & { product?: { name: string; sku: string | null } | null })[];
  company: Company;
};

export type BillWithRelations = Bill & {
  partner: Partner;
  lines: (BillLine & { product?: { name: string; sku: string | null } | null })[];
  company: Company;
};
