import { prisma } from '../lib/prisma.js';
import { billOutstanding, billPayableTotal, round2 } from './totals.js';

function cancelled(status: string) {
  return status === 'CANCELLED';
}

export function agingBucket(dueDate: Date | null, today: Date): 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus' {
  if (!dueDate) return 'current';
  const due = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (due >= now) return 'current';
  const days = Math.floor((now.getTime() - due.getTime()) / 86400000);
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

function emptyBuckets() {
  return { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
}

export async function buildArAging(companyId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const invoices = await prisma.invoice.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
    include: { partner: true },
  });
  const byPartner = new Map<string, {
    partnerId: string;
    partner: string;
    current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number;
    documents: Array<{ id: string; number: string; dueDate: Date | null; balance: number; bucket: string }>;
  }>();
  const totals = emptyBuckets();

  for (const inv of invoices) {
    const balance = round2(inv.total - inv.amountPaid);
    if (balance <= 0.01) continue;
    const bucket = agingBucket(inv.dueDate, today);
    totals[bucket] += balance;
    totals.total += balance;
    let row = byPartner.get(inv.partnerId);
    if (!row) {
      row = {
        partnerId: inv.partnerId,
        partner: inv.partner.name,
        ...emptyBuckets(),
        documents: [],
      };
      byPartner.set(inv.partnerId, row);
    }
    row[bucket] += balance;
    row.total += balance;
    row.documents.push({
      id: inv.id,
      number: inv.number,
      dueDate: inv.dueDate,
      balance,
      bucket,
    });
  }

  return {
    asOf: today.toISOString(),
    totals: {
      current: round2(totals.current),
      d1_30: round2(totals.d1_30),
      d31_60: round2(totals.d31_60),
      d61_90: round2(totals.d61_90),
      d90_plus: round2(totals.d90_plus),
      total: round2(totals.total),
    },
    rows: Array.from(byPartner.values())
      .map((r) => ({
        ...r,
        current: round2(r.current),
        d1_30: round2(r.d1_30),
        d31_60: round2(r.d31_60),
        d61_90: round2(r.d61_90),
        d90_plus: round2(r.d90_plus),
        total: round2(r.total),
      }))
      .sort((a, b) => b.total - a.total),
  };
}

export async function buildApAging(companyId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const bills = await prisma.bill.findMany({
    where: { companyId, status: { in: ['POSTED', 'PAID'] } },
    include: { partner: true },
  });
  const byPartner = new Map<string, {
    partnerId: string;
    partner: string;
    current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number;
    documents: Array<{ id: string; number: string; dueDate: Date | null; balance: number; bucket: string }>;
  }>();
  const totals = emptyBuckets();

  for (const bill of bills) {
    const balance = billOutstanding(bill);
    if (balance <= 0.01) continue;
    const bucket = agingBucket(bill.dueDate, today);
    totals[bucket] += balance;
    totals.total += balance;
    let row = byPartner.get(bill.partnerId);
    if (!row) {
      row = {
        partnerId: bill.partnerId,
        partner: bill.partner.name,
        ...emptyBuckets(),
        documents: [],
      };
      byPartner.set(bill.partnerId, row);
    }
    row[bucket] += balance;
    row.total += balance;
    row.documents.push({
      id: bill.id,
      number: bill.number,
      dueDate: bill.dueDate,
      balance,
      bucket,
    });
  }

  return {
    asOf: today.toISOString(),
    totals: {
      current: round2(totals.current),
      d1_30: round2(totals.d1_30),
      d31_60: round2(totals.d31_60),
      d61_90: round2(totals.d61_90),
      d90_plus: round2(totals.d90_plus),
      total: round2(totals.total),
    },
    rows: Array.from(byPartner.values())
      .map((r) => ({
        ...r,
        current: round2(r.current),
        d1_30: round2(r.d1_30),
        d31_60: round2(r.d31_60),
        d61_90: round2(r.d61_90),
        d90_plus: round2(r.d90_plus),
        total: round2(r.total),
      }))
      .sort((a, b) => b.total - a.total),
  };
}

export async function buildPartnerStatement(
  companyId: string,
  partnerId: string,
  from?: Date,
  to?: Date,
  mode?: 'customer' | 'vendor',
) {
  const partner = await prisma.partner.findFirst({ where: { id: partnerId, companyId } });
  if (!partner) throw new Error('Partner not found');

  const isCustomer = mode
    ? mode === 'customer'
    : partner.type === 'CUSTOMER' || partner.type === 'BOTH';

  const priorLines = from
    ? await prisma.journalEntryLine.findMany({
        where: {
          partnerId,
          entry: { companyId, state: 'POSTED', date: { lt: from } },
          account: { code: isCustomer ? '1300' : '2100' },
        },
      })
    : [];

  let opening = 0;
  for (const l of priorLines) {
    if (isCustomer) opening += l.debit - l.credit;
    else opening += l.credit - l.debit;
  }
  opening = round2(opening);

  const dateFilter = (field: 'invoiceDate' | 'billDate' | 'date' | 'noteDate') =>
    from || to
      ? { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {};

  type Row = {
    date: Date;
    documentNumber: string;
    type: string;
    description: string;
    debit: number;
    credit: number;
  };
  const rows: Row[] = [];

  if (isCustomer) {
    const invoices = await prisma.invoice.findMany({
      where: {
        companyId,
        partnerId,
        status: { in: ['POSTED', 'PAID'] },
        ...dateFilter('invoiceDate'),
      },
    });
    for (const inv of invoices) {
      rows.push({
        date: inv.invoiceDate,
        documentNumber: inv.number,
        type: 'Invoice',
        description: `Customer invoice ${inv.number}`,
        debit: inv.total,
        credit: 0,
      });
    }
    const payments = await prisma.payment.findMany({
      where: { companyId, partnerId, type: 'INBOUND', status: { not: 'CANCELLED' }, ...dateFilter('date') },
    });
    for (const p of payments) {
      rows.push({
        date: p.date,
        documentNumber: p.reference || p.id.slice(0, 8),
        type: 'Payment',
        description: p.memo || 'Payment received',
        debit: 0,
        credit: p.amount,
      });
    }
    const creditNotes = await prisma.creditNote.findMany({
      where: { companyId, partnerId, type: 'SALES_RETURN', status: 'POSTED', ...dateFilter('noteDate') },
    });
    for (const cn of creditNotes) {
      rows.push({
        date: cn.noteDate,
        documentNumber: cn.number,
        type: 'Credit Note',
        description: cn.notes || 'Sales return',
        debit: 0,
        credit: cn.total,
      });
    }
  } else {
    const bills = await prisma.bill.findMany({
      where: {
        companyId,
        partnerId,
        status: { in: ['POSTED', 'PAID'] },
        ...dateFilter('billDate'),
      },
    });
    for (const bill of bills) {
      const payable = billPayableTotal(bill);
      rows.push({
        date: bill.billDate,
        documentNumber: bill.number,
        type: 'Bill',
        description:
          (bill.landedCost || 0) > 0
            ? `Vendor bill ${bill.number} (incl. landed ${bill.landedCost})`
            : `Vendor bill ${bill.number}`,
        debit: 0,
        credit: payable,
      });
    }
    const payments = await prisma.payment.findMany({
      where: { companyId, partnerId, type: 'OUTBOUND', status: { not: 'CANCELLED' }, ...dateFilter('date') },
    });
    for (const p of payments) {
      rows.push({
        date: p.date,
        documentNumber: p.reference || p.id.slice(0, 8),
        type: 'Payment',
        description: p.memo || 'Payment sent',
        debit: p.amount,
        credit: 0,
      });
    }
    const creditNotes = await prisma.creditNote.findMany({
      where: { companyId, partnerId, type: 'PURCHASE_RETURN', status: 'POSTED', ...dateFilter('noteDate') },
    });
    for (const cn of creditNotes) {
      rows.push({
        date: cn.noteDate,
        documentNumber: cn.number,
        type: 'Credit Note',
        description: cn.notes || 'Purchase return',
        debit: cn.total,
        credit: 0,
      });
    }
  }

  rows.sort((a, b) => a.date.getTime() - b.date.getTime());
  let running = opening;
  const detail = rows.map((r) => {
    if (isCustomer) running = round2(running + r.debit - r.credit);
    else running = round2(running + r.credit - r.debit);
    return { ...r, balance: running };
  });

  return {
    partner: {
      id: partner.id,
      name: partner.name,
      type: partner.type,
      email: partner.email,
      phone: partner.phone,
      address: partner.address,
      city: partner.city,
      ntnCnic: partner.ntnCnic,
    },
    mode: isCustomer ? 'customer' : 'vendor',
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    openingBalance: opening,
    closingBalance: running,
    rows: detail,
  };
}
