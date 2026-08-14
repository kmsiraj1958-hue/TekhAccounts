import type { Invoice, InvoiceLine, Bill, BillLine, Company, Partner } from '@prisma/client';

export function round2(n: number) {
  return Math.round(n * 100) / 100;
}

/** Bill AP control amount: merchandise/tax total + landed cost (matches postBill payable credit). */
export function billPayableTotal(bill: { total: number; landedCost?: number | null }) {
  return round2(bill.total + (bill.landedCost || 0));
}

/** Outstanding AP on a vendor bill (payable total − amount paid). */
export function billOutstanding(bill: {
  total: number;
  landedCost?: number | null;
  amountPaid: number;
}) {
  return round2(Math.max(0, billPayableTotal(bill) - bill.amountPaid));
}

/** V1 tax-exclusive net. Gross = net + tax. unitPrice is always exclusive of tax. */
export function calcLineTotals(quantity: number, unitPrice: number, taxRate: number) {
  const net = round2(quantity * unitPrice);
  const taxAmount = round2(net * (taxRate / 100));
  return { subtotal: net, taxAmount, lineTotal: net, gross: round2(net + taxAmount) };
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

export function lineNet(line: { quantity: number; unitPrice: number; lineTotal?: number }) {
  return round2(line.quantity * line.unitPrice);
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
