/**
 * Idempotent demo financials for Tekhtalent Demo Co.
 * Marker: product SKU DEMO-SEED-V1 — skip if already present.
 */
import { PrismaClient } from '@prisma/client';
import { postInvoice, postBill, registerPayment, getAccountByCode, getJournalByType } from '../src/services/accounting.js';
import { round2 } from '../src/services/totals.js';

const MARKER_SKU = 'DEMO-SEED-V1';

function monthsAgo(n: number, day = 12) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - n);
  d.setDate(Math.min(day, 28));
  d.setHours(12, 0, 0, 0);
  return d;
}

function addDays(d: Date, days: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

export async function seedDemoFinancials(prisma: PrismaClient, companyId: string) {
  const marker = await prisma.product.findFirst({ where: { companyId, sku: MARKER_SKU } });
  if (marker) {
    console.log('Demo financials already present — skipping.');
    return;
  }

  // Extra bank account for Bank & Cash panel
  const assets = await prisma.account.findFirst({ where: { companyId, code: '1000' } });
  const existing1110 = await prisma.account.findFirst({ where: { companyId, code: '1110' } });
  if (!existing1110 && assets) {
    await prisma.account.create({
      data: {
        companyId,
        code: '1110',
        name: 'Meezan Current Account',
        type: 'ASSET',
        parentId: assets.id,
        isReconcilable: true,
      },
    });
  }
  await prisma.account.updateMany({
    where: { companyId, code: '1100' },
    data: { name: 'HBL Main Account', isReconcilable: true },
  });
  await prisma.account.updateMany({
    where: { companyId, code: '1200' },
    data: { name: 'Cash in Hand', isReconcilable: true },
  });

  // Opening balances (balanced journals)
  const bank = await getAccountByCode(companyId, '1100');
  const cash = await getAccountByCode(companyId, '1200');
  const meezan = await getAccountByCode(companyId, '1110');
  const equity = await getAccountByCode(companyId, '3100');
  const misc = await getJournalByType(companyId, 'MISC');
  const openDate = monthsAgo(11, 1);

  await prisma.journalEntry.create({
    data: {
      companyId,
      journalId: misc.id,
      date: openDate,
      reference: 'DEMO-OPEN',
      memo: 'Opening balances — demo seed',
      state: 'POSTED',
      lines: {
        create: [
          { accountId: bank.id, label: 'Opening HBL', debit: 1800000, credit: 0 },
          { accountId: meezan.id, label: 'Opening Meezan', debit: 650000, credit: 0 },
          { accountId: cash.id, label: 'Opening cash', debit: 125000, credit: 0 },
          { accountId: equity.id, label: 'Opening equity', debit: 0, credit: 2575000 },
        ],
      },
    },
  });

  const customers = await Promise.all(
    [
      { name: 'Acme Trading PK', email: 'ap@acmetrading.pk', city: 'Karachi' },
      { name: 'Horizon Retail', email: 'accounts@horizon.pk', city: 'Lahore' },
      { name: 'Nova Digitals', email: 'finance@novadigitals.pk', city: 'Islamabad' },
      { name: 'Pearl Textiles', email: 'billing@pearltex.pk', city: 'Faisalabad' },
      { name: 'GreenLeaf Foods', email: 'pay@greenleaf.pk', city: 'Multan' },
    ].map((c) =>
      prisma.partner.create({
        data: {
          companyId,
          name: c.name,
          type: 'CUSTOMER',
          email: c.email,
          phone: '+92 300 1112233',
          city: c.city,
          address: `${c.city} Business District`,
        },
      })
    )
  );

  const vendors = await Promise.all(
    [
      { name: 'Office Supplies Ltd', email: 'sales@officesupplies.pk', city: 'Islamabad' },
      { name: 'CloudHost PK', email: 'billing@cloudhost.pk', city: 'Karachi' },
      { name: 'Pak Logistics', email: 'invoices@paklog.pk', city: 'Lahore' },
      { name: 'Utility Power Co', email: 'corp@utilitypower.pk', city: 'Karachi' },
    ].map((v) =>
      prisma.partner.create({
        data: {
          companyId,
          name: v.name,
          type: 'VENDOR',
          email: v.email,
          city: v.city,
          address: `${v.city} Industrial Area`,
        },
      })
    )
  );

  const products = await Promise.all([
    prisma.product.create({
      data: { companyId, name: 'Demo Seed Marker', sku: MARKER_SKU, salePrice: 0, purchasePrice: 0, taxRate: 0, active: false },
    }),
    prisma.product.create({
      data: { companyId, name: 'ERP Implementation', sku: 'SVC-ERP', salePrice: 450000, purchasePrice: 0, taxRate: 0 },
    }),
    prisma.product.create({
      data: { companyId, name: 'Monthly Retainer', sku: 'SVC-RET', salePrice: 180000, purchasePrice: 0, taxRate: 0 },
    }),
    prisma.product.create({
      data: { companyId, name: 'Software License', sku: 'LIC-ANN', salePrice: 95000, purchasePrice: 0, taxRate: 0 },
    }),
    prisma.product.create({
      data: { companyId, name: 'Support Hours Pack', sku: 'SVC-SUP', salePrice: 75000, purchasePrice: 0, taxRate: 0 },
    }),
    prisma.product.create({
      data: { companyId, name: 'Cloud Hosting', sku: 'EXP-HOST', salePrice: 0, purchasePrice: 85000, taxRate: 0 },
    }),
    prisma.product.create({
      data: { companyId, name: 'Office Supplies', sku: 'EXP-OFF', salePrice: 7500, purchasePrice: 42000, taxRate: 0 },
    }),
  ]);

  const svcErp = products[1];
  const svcRet = products[2];
  const lic = products[3];
  const support = products[4];
  const host = products[5];
  const office = products[6];

  let invSeq = 1;
  let billSeq = 1;

  async function createPostedInvoice(opts: {
    partnerId: string;
    date: Date;
    productId: string;
    description: string;
    amount: number;
    dueDays?: number;
    payRatio?: number; // 0 unpaid, 0.5 partial, 1 paid
  }) {
    const number = `DEMO/INV/${String(invSeq++).padStart(4, '0')}`;
    const dueDays = opts.dueDays ?? 30;
    const dueDate = addDays(opts.date, dueDays);
    const termLabel =
      dueDays === 0 ? 'Due on Receipt'
        : [7, 15, 30, 45, 60].includes(dueDays) ? `Net ${dueDays}`
          : `Net ${dueDays}`;
    const inv = await prisma.invoice.create({
      data: {
        companyId,
        partnerId: opts.partnerId,
        number,
        invoiceDate: opts.date,
        dueDate,
        status: 'DRAFT',
        subtotal: opts.amount,
        taxAmount: 0,
        total: opts.amount,
        terms: termLabel,
        lines: {
          create: [{
            productId: opts.productId,
            description: opts.description,
            quantity: 1,
            unitPrice: opts.amount,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: opts.amount,
          }],
        },
      },
    });
    await postInvoice(inv.id, companyId);

    const ratio = opts.payRatio ?? 1;
    if (ratio > 0) {
      const payAmt = round2(opts.amount * ratio);
      const payDate = addDays(opts.date, Math.min(20, Math.max(0, dueDays - 2)));
      await registerPayment(companyId, {
        partnerId: opts.partnerId,
        type: 'INBOUND',
        amount: payAmt,
        date: payDate,
        method: 'bank',
        reference: `RCPT-${number}`,
        memo: `Payment for ${number}`,
        invoiceId: inv.id,
      });
    }
    return inv;
  }

  async function createPostedBill(opts: {
    partnerId: string;
    date: Date;
    productId: string;
    description: string;
    amount: number;
    dueDays?: number;
    payRatio?: number;
  }) {
    const number = `DEMO/BILL/${String(billSeq++).padStart(4, '0')}`;
    const dueDate = addDays(opts.date, opts.dueDays ?? 30);
    const bill = await prisma.bill.create({
      data: {
        companyId,
        partnerId: opts.partnerId,
        number,
        billDate: opts.date,
        dueDate,
        status: 'DRAFT',
        subtotal: opts.amount,
        taxAmount: 0,
        total: opts.amount,
        lines: {
          create: [{
            productId: opts.productId,
            description: opts.description,
            quantity: 1,
            unitPrice: opts.amount,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: opts.amount,
          }],
        },
      },
    });
    await postBill(bill.id, companyId);

    const ratio = opts.payRatio ?? 1;
    if (ratio > 0) {
      const payAmt = round2(opts.amount * ratio);
      const payDate = addDays(opts.date, 15);
      await registerPayment(companyId, {
        partnerId: opts.partnerId,
        type: 'OUTBOUND',
        amount: payAmt,
        date: payDate,
        method: 'bank',
        reference: `PMT-${number}`,
        memo: `Payment for ${number}`,
        billId: bill.id,
      });
    }
    return bill;
  }

  // 12 months of activity — sales ~2.5–4M / expenses ~1.5–2.5M scale
  for (let m = 11; m >= 0; m--) {
    const base = monthsAgo(m, 5);
    const salesBase = 2800000 + (11 - m) * 80000 + (m % 3) * 120000;
    const expBase = 1600000 + (11 - m) * 40000 + (m % 2) * 90000;

    // 4–5 customer invoices per month
    await createPostedInvoice({
      partnerId: customers[m % customers.length].id,
      date: addDays(base, 2),
      productId: svcRet.id,
      description: `Monthly retainer — ${base.toLocaleString('en', { month: 'short', year: 'numeric' })}`,
      amount: Math.round(salesBase * 0.35),
      payRatio: m === 0 ? 0.5 : 1,
    });
    await createPostedInvoice({
      partnerId: customers[(m + 1) % customers.length].id,
      date: addDays(base, 8),
      productId: lic.id,
      description: 'Annual software license (prorated)',
      amount: Math.round(salesBase * 0.22),
      payRatio: m <= 1 ? 0 : 1,
      dueDays: m === 0 ? 15 : 30,
    });
    await createPostedInvoice({
      partnerId: customers[(m + 2) % customers.length].id,
      date: addDays(base, 14),
      productId: support.id,
      description: 'Support hours pack',
      amount: Math.round(salesBase * 0.18),
      payRatio: m === 0 ? 0 : m === 1 ? 0.4 : 1,
    });
    await createPostedInvoice({
      partnerId: customers[(m + 3) % customers.length].id,
      date: addDays(base, 20),
      productId: svcErp.id,
      description: 'ERP implementation milestone',
      amount: Math.round(salesBase * 0.25),
      payRatio: m <= 2 ? (m === 0 ? 0 : 0.3) : 1,
      dueDays: m === 0 ? 7 : 45,
    });

    // Vendor bills
    await createPostedBill({
      partnerId: vendors[0].id,
      date: addDays(base, 4),
      productId: office.id,
      description: 'Office supplies & stationery',
      amount: Math.round(expBase * 0.12),
      payRatio: m === 0 ? 0 : 1,
    });
    await createPostedBill({
      partnerId: vendors[1].id,
      date: addDays(base, 10),
      productId: host.id,
      description: 'Cloud hosting & infrastructure',
      amount: Math.round(expBase * 0.28),
      payRatio: m <= 1 ? 0.5 : 1,
    });
    await createPostedBill({
      partnerId: vendors[2].id,
      date: addDays(base, 16),
      productId: office.id,
      description: 'Logistics & courier',
      amount: Math.round(expBase * 0.22),
      payRatio: m === 0 ? 0 : 1,
      dueDays: m === 0 ? 10 : 30,
    });
    await createPostedBill({
      partnerId: vendors[3].id,
      date: addDays(base, 22),
      productId: host.id,
      description: 'Utilities & facility costs',
      amount: Math.round(expBase * 0.38),
      payRatio: m <= 1 ? 0 : 1,
    });
  }

  // A few deliberately overdue / aging invoices
  await createPostedInvoice({
    partnerId: customers[0].id,
    date: monthsAgo(3, 3),
    productId: svcErp.id,
    description: 'Overdue milestone — Phase 2',
    amount: 385000,
    dueDays: 20,
    payRatio: 0,
  });
  await createPostedInvoice({
    partnerId: customers[2].id,
    date: monthsAgo(2, 10),
    productId: support.id,
    description: 'Overdue support renewal',
    amount: 165000,
    dueDays: 15,
    payRatio: 0.25,
  });
  await createPostedBill({
    partnerId: vendors[1].id,
    date: monthsAgo(1, 5),
    productId: host.id,
    description: 'Overdue hosting invoice',
    amount: 92000,
    dueDays: 14,
    payRatio: 0,
  });

  // Draft journal left for attention panel
  await prisma.journalEntry.create({
    data: {
      companyId,
      journalId: misc.id,
      date: new Date(),
      reference: 'DEMO-DRAFT',
      memo: 'Accrual adjustment (draft)',
      state: 'DRAFT',
      lines: {
        create: [
          { accountId: (await getAccountByCode(companyId, '5200')).id, label: 'Accrual', debit: 25000, credit: 0 },
          { accountId: (await getAccountByCode(companyId, '2100')).id, label: 'Accrual payable', debit: 0, credit: 25000 },
        ],
      },
    },
  });

  console.log('Demo financials seeded (12 months invoices/bills/payments + opening balances).');
}
