/**
 * Portfolio / commercial demo enrichment (idempotent).
 * Marker: product SKU DEMO-PORTFOLIO-V1
 * Uses real postInvoice / postBill / registerPayment — no display-only fakes.
 */
import { PrismaClient } from '@prisma/client';
import {
  postInvoice,
  postBill,
  registerPayment,
  getAccountByCode,
  getJournalByType,
  ensureExtendedAccounts,
} from '../src/services/accounting.js';
import { applyInventoryReceipt } from '../src/services/inventory.js';
import { round2 } from '../src/services/totals.js';

const MARKER = 'DEMO-PORTFOLIO-V1';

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

async function upsertPartner(
  prisma: PrismaClient,
  companyId: string,
  data: {
    name: string;
    type: 'CUSTOMER' | 'VENDOR' | 'BOTH';
    email?: string;
    phone?: string;
    city?: string;
    address?: string;
    ntnCnic?: string;
  },
) {
  const existing = await prisma.partner.findFirst({ where: { companyId, name: data.name } });
  if (existing) {
    return prisma.partner.update({
      where: { id: existing.id },
      data: {
        email: data.email ?? existing.email,
        phone: data.phone ?? existing.phone,
        city: data.city ?? existing.city,
        address: data.address ?? existing.address,
        ntnCnic: data.ntnCnic ?? existing.ntnCnic,
        type: data.type,
        active: true,
      },
    });
  }
  return prisma.partner.create({
    data: {
      companyId,
      name: data.name,
      type: data.type,
      email: data.email,
      phone: data.phone ?? '+92 300 5550000',
      city: data.city,
      address: data.address ?? `${data.city || 'Karachi'} Business District`,
      ntnCnic: data.ntnCnic,
    },
  });
}

async function upsertProduct(
  prisma: PrismaClient,
  companyId: string,
  data: {
    name: string;
    sku: string;
    itemType: 'INVENTORY' | 'SERVICE' | 'NON_INVENTORY';
    description?: string;
    uom?: string;
    salePrice: number;
    purchasePrice: number;
    taxRate?: number;
    reorderLevel?: number;
    openingQty?: number;
    openingValue?: number;
  },
) {
  const existing = await prisma.product.findFirst({ where: { companyId, sku: data.sku } });
  if (existing) {
    const needOpen =
      data.itemType === 'INVENTORY' &&
      (data.openingQty ?? 0) > 0 &&
      existing.qtyOnHand <= 0 &&
      existing.inventoryValue <= 0;
    if (needOpen) {
      const openingQty = data.openingQty ?? 0;
      const openingValue = data.openingValue ?? 0;
      const avgCost = openingQty > 0 ? round2(openingValue / openingQty) : data.purchasePrice;
      await prisma.product.update({
        where: { id: existing.id },
        data: {
          itemType: 'INVENTORY',
          openingQty,
          openingValue,
          salePrice: data.salePrice,
          purchasePrice: data.purchasePrice,
          reorderLevel: data.reorderLevel ?? existing.reorderLevel,
        },
      });
      await prisma.$transaction(async (tx) => {
        await applyInventoryReceipt(tx, {
          companyId,
          productId: existing.id,
          quantity: openingQty,
          unitCost: avgCost,
          moveType: 'OPENING',
          reference: 'PORT-OPEN',
          note: 'Portfolio demo opening stock (repair)',
        });
      });
      if (openingValue > 0) {
        const inv = await getAccountByCode(companyId, '1400');
        let equity;
        try {
          equity = await getAccountByCode(companyId, '3050');
        } catch {
          equity = await getAccountByCode(companyId, '3100');
        }
        const misc = await getJournalByType(companyId, 'MISC');
        const ref = `PORT-OPEN-${data.sku}`;
        const prior = await prisma.journalEntry.findFirst({ where: { companyId, reference: ref } });
        if (!prior) {
          await prisma.journalEntry.create({
            data: {
              companyId,
              journalId: misc.id,
              date: monthsAgo(11, 1),
              reference: ref,
              memo: `Opening inventory ${data.name}`,
              state: 'POSTED',
              postedAt: new Date(),
              lines: {
                create: [
                  { accountId: inv.id, label: `Open ${data.sku}`, debit: openingValue, credit: 0 },
                  { accountId: equity.id, label: `Open equity ${data.sku}`, debit: 0, credit: openingValue },
                ],
              },
            },
          });
        }
      }
      return prisma.product.findUniqueOrThrow({ where: { id: existing.id } });
    }
    return existing;
  }

  const openingQty = data.itemType === 'INVENTORY' ? data.openingQty ?? 0 : 0;
  const openingValue = data.itemType === 'INVENTORY' ? data.openingValue ?? 0 : 0;
  const avgCost = openingQty > 0 ? round2(openingValue / openingQty) : data.purchasePrice;

  const product = await prisma.product.create({
    data: {
      companyId,
      name: data.name,
      sku: data.sku,
      description: data.description,
      itemType: data.itemType,
      uom: data.uom ?? 'Unit',
      salePrice: data.salePrice,
      purchasePrice: data.purchasePrice,
      taxRate: data.taxRate ?? 0,
      reorderLevel: data.reorderLevel ?? 0,
      openingQty,
      openingValue,
      qtyOnHand: 0,
      inventoryValue: 0,
      avgCost: 0,
      active: true,
    },
  });

  if (openingQty > 0) {
    await prisma.$transaction(async (tx) => {
      await applyInventoryReceipt(tx, {
        companyId,
        productId: product.id,
        quantity: openingQty,
        unitCost: avgCost,
        moveType: 'OPENING',
        reference: 'PORT-OPEN',
        note: 'Portfolio demo opening stock',
      });
    });
    if (openingValue > 0) {
      const inv = await getAccountByCode(companyId, '1400');
      let equity;
      try {
        equity = await getAccountByCode(companyId, '3050');
      } catch {
        equity = await getAccountByCode(companyId, '3100');
      }
      const misc = await getJournalByType(companyId, 'MISC');
      await prisma.journalEntry.create({
        data: {
          companyId,
          journalId: misc.id,
          date: monthsAgo(11, 1),
          reference: `PORT-OPEN-${data.sku}`,
          memo: `Opening inventory ${data.name}`,
          state: 'POSTED',
          postedAt: new Date(),
          lines: {
            create: [
              { accountId: inv.id, label: `Open ${data.sku}`, debit: openingValue, credit: 0 },
              { accountId: equity.id, label: `Open equity ${data.sku}`, debit: 0, credit: openingValue },
            ],
          },
        },
      });
    }
  }

  return prisma.product.findUniqueOrThrow({ where: { id: product.id } });
}

export async function seedDemoPortfolio(prisma: PrismaClient, companyId: string) {
  const marker = await prisma.product.findFirst({ where: { companyId, sku: MARKER } });
  const portDocs = await prisma.invoice.count({ where: { companyId, number: { startsWith: 'PORT/' } } });
  if (marker && portDocs > 0) {
    console.log('Portfolio demo already present — skipping.');
    return;
  }
  if (marker && portDocs === 0) {
    console.log('Incomplete portfolio marker found — repairing…');
    await prisma.product.delete({ where: { id: marker.id } });
  }

  await ensureExtendedAccounts(companyId);

  // —— Customers (12) ——
  const customerDefs = [
    { name: 'Acme Trading PK', email: 'ap@acmetrading.pk', city: 'Karachi', ntnCnic: '1234567-1', phone: '+92 321 1002001' },
    { name: 'Nova Digitals', email: 'finance@novadigitals.pk', city: 'Islamabad', ntnCnic: '2345678-2' },
    { name: 'Pearl Textiles', email: 'billing@pearltex.pk', city: 'Faisalabad' },
    { name: 'Horizon Retail', email: 'accounts@horizon.pk', city: 'Lahore' },
    { name: 'GreenLeaf Foods', email: 'pay@greenleaf.pk', city: 'Multan' },
    { name: 'Metro Distribution', email: 'ap@metrodist.pk', city: 'Karachi' },
    { name: 'BrightTech Solutions', email: 'finance@brighttech.pk', city: 'Lahore' },
    { name: 'Royal Enterprises', email: 'accounts@royalent.pk', city: 'Islamabad' },
    { name: 'Pak Industrial Supplies', email: 'billing@pakind.pk', city: 'Sialkot' },
    { name: 'Prime Stores', email: 'ap@primestores.pk', city: 'Hyderabad' },
    { name: 'Coastal Traders', email: 'finance@coastal.pk', city: 'Karachi' },
    { name: 'Valley Softwares', email: 'ap@valleysoft.pk', city: 'Peshawar' },
  ];
  const customers = [];
  for (const c of customerDefs) {
    customers.push(await upsertPartner(prisma, companyId, { ...c, type: 'CUSTOMER', address: `${c.city} Commercial Plaza` }));
  }

  // —— Vendors (10) ——
  const vendorDefs = [
    { name: 'CloudHost PK', email: 'billing@cloudhost.pk', city: 'Karachi' },
    { name: 'Utility Power Co', email: 'corp@utilitypower.pk', city: 'Karachi' },
    { name: 'Office Supplies Ltd', email: 'sales@officesupplies.pk', city: 'Islamabad' },
    { name: 'Pak Logistics', email: 'invoices@paklog.pk', city: 'Lahore' },
    { name: 'Tech Equipment Traders', email: 'sales@techequip.pk', city: 'Lahore' },
    { name: 'City Printing Services', email: 'orders@cityprint.pk', city: 'Karachi' },
    { name: 'Industrial Materials Co', email: 'billing@indmat.pk', city: 'Faisalabad' },
    { name: 'Business Services Pvt Ltd', email: 'accounts@bizsvc.pk', city: 'Islamabad' },
    { name: 'SecureNet ISP', email: 'billing@securenet.pk', city: 'Karachi' },
    { name: 'Facility Care PK', email: 'invoices@facilitycare.pk', city: 'Lahore' },
  ];
  const vendors = [];
  for (const v of vendorDefs) {
    vendors.push(await upsertPartner(prisma, companyId, { ...v, type: 'VENDOR', address: `${v.city} Industrial Area` }));
  }

  // —— Products (sequential — SQLite) ——
  const invDefs = [
    {
      name: 'Office Printer', sku: 'HW-PRINT-01', itemType: 'INVENTORY' as const, uom: 'Unit',
      description: 'Laser multifunction office printer', salePrice: 85000, purchasePrice: 62000,
      reorderLevel: 3, openingQty: 8, openingValue: 496000,
    },
    {
      name: 'Network Router', sku: 'HW-ROUT-01', itemType: 'INVENTORY' as const, uom: 'Unit',
      description: 'Enterprise gigabit router', salePrice: 45000, purchasePrice: 32000,
      reorderLevel: 5, openingQty: 15, openingValue: 480000,
    },
    {
      name: 'POS Terminal', sku: 'HW-POS-01', itemType: 'INVENTORY' as const, uom: 'Unit',
      description: 'Touch POS terminal with drawer', salePrice: 125000, purchasePrice: 98000,
      reorderLevel: 2, openingQty: 6, openingValue: 588000,
    },
    {
      name: 'Barcode Scanner', sku: 'HW-SCAN-01', itemType: 'INVENTORY' as const, uom: 'Unit',
      description: 'Handheld USB barcode scanner', salePrice: 18500, purchasePrice: 12000,
      reorderLevel: 10, openingQty: 25, openingValue: 300000,
    },
    {
      name: 'Laptop', sku: 'HW-LAP-01', itemType: 'INVENTORY' as const, uom: 'Unit',
      description: 'Business laptop 16GB/512SSD', salePrice: 185000, purchasePrice: 142000,
      reorderLevel: 4, openingQty: 10, openingValue: 1420000,
    },
    {
      name: 'Packaging Material', sku: 'PKG-BOX-01', itemType: 'INVENTORY' as const, uom: 'Box',
      description: 'Corrugated shipping cartons (pack of 50)', salePrice: 4500, purchasePrice: 2800,
      reorderLevel: 20, openingQty: 40, openingValue: 112000,
    },
    {
      name: 'Printer Toner', sku: 'CNS-TON-01', itemType: 'INVENTORY' as const, uom: 'Cartridge',
      description: 'Compatible black toner cartridge', salePrice: 6500, purchasePrice: 3800,
      reorderLevel: 15, openingQty: 30, openingValue: 114000,
    },
    {
      name: 'Office Stationery', sku: 'CNS-STA-01', itemType: 'INVENTORY' as const, uom: 'Pack',
      description: 'Assorted stationery pack', salePrice: 2200, purchasePrice: 1400,
      reorderLevel: 25, openingQty: 50, openingValue: 70000,
    },
  ];
  const invProducts = [];
  for (const d of invDefs) invProducts.push(await upsertProduct(prisma, companyId, d));

  const svcDefs = [
    { name: 'Software Implementation', sku: 'SVC-IMPL', itemType: 'SERVICE' as const, uom: 'Project', description: 'End-to-end software implementation', salePrice: 650000, purchasePrice: 0 },
    { name: 'Annual Support', sku: 'SVC-SUP-YR', itemType: 'SERVICE' as const, uom: 'Year', description: 'Annual support & maintenance', salePrice: 180000, purchasePrice: 0 },
    { name: 'Accounting Consultancy', sku: 'SVC-ACC', itemType: 'SERVICE' as const, uom: 'Day', description: 'On-site accounting consultancy', salePrice: 35000, purchasePrice: 0 },
    { name: 'Cloud Hosting', sku: 'SVC-HOST', itemType: 'SERVICE' as const, uom: 'Month', description: 'Managed cloud hosting (resale)', salePrice: 45000, purchasePrice: 28000 },
    { name: 'ERP Training', sku: 'SVC-TRAIN', itemType: 'SERVICE' as const, uom: 'Session', description: 'ERP end-user training session', salePrice: 75000, purchasePrice: 0 },
    { name: 'Custom Development', sku: 'SVC-DEV', itemType: 'SERVICE' as const, uom: 'Hour', description: 'Custom software development', salePrice: 8500, purchasePrice: 0 },
    { name: 'Maintenance Service', sku: 'SVC-MAINT', itemType: 'SERVICE' as const, uom: 'Visit', description: 'On-site maintenance visit', salePrice: 25000, purchasePrice: 0 },
  ];
  const svcProducts = [];
  for (const d of svcDefs) svcProducts.push(await upsertProduct(prisma, companyId, d));

  const expDefs = [
    { name: 'Hosting Expense', sku: 'EXP-HOST', itemType: 'NON_INVENTORY' as const, uom: 'Month', description: 'Cloud infrastructure expense', salePrice: 0, purchasePrice: 85000 },
    { name: 'Utilities Expense', sku: 'EXP-UTIL', itemType: 'NON_INVENTORY' as const, uom: 'Month', description: 'Electricity and utilities', salePrice: 0, purchasePrice: 65000 },
    { name: 'Logistics Expense', sku: 'EXP-LOG', itemType: 'NON_INVENTORY' as const, uom: 'Shipment', description: 'Freight and courier', salePrice: 0, purchasePrice: 15000 },
    { name: 'Professional Fees', sku: 'EXP-PROF', itemType: 'NON_INVENTORY' as const, uom: 'Service', description: 'Legal/accounting professional fees', salePrice: 0, purchasePrice: 50000 },
  ];
  const expProducts = [];
  for (const d of expDefs) expProducts.push(await upsertProduct(prisma, companyId, d));

  const acme = customers.find((c) => c.name === 'Acme Trading PK')!;
  const cloudHost = vendors.find((v) => v.name === 'CloudHost PK')!;
  const techEquip = vendors.find((v) => v.name === 'Tech Equipment Traders')!;

  let invSeq = 9000;
  let billSeq = 9000;
  let rcptSeq = 9000;

  async function createInvoice(opts: {
    partnerId: string;
    date: Date;
    dueDays?: number;
    terms?: string;
    notes?: string;
    lines: Array<{ productId: string; description: string; quantity: number; unitPrice: number; taxRate?: number }>;
    payRatio?: number;
    draft?: boolean;
  }) {
    const number = `PORT/INV/${String(invSeq++).padStart(4, '0')}`;
    let subtotal = 0;
    let taxAmount = 0;
    const lineData = opts.lines.map((l) => {
      const lineSub = round2(l.quantity * l.unitPrice);
      const tax = round2(lineSub * ((l.taxRate ?? 0) / 100));
      subtotal = round2(subtotal + lineSub);
      taxAmount = round2(taxAmount + tax);
      return {
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate ?? 0,
        taxAmount: tax,
        lineTotal: lineSub,
      };
    });
    const total = round2(subtotal + taxAmount);
    const dueDays = opts.dueDays ?? 30;
    const termLabel =
      opts.terms ??
      (dueDays === 0
        ? 'Due on Receipt'
        : [7, 15, 30, 45, 60].includes(dueDays)
          ? `Net ${dueDays}`
          : `Net ${dueDays}`);
    const inv = await prisma.invoice.create({
      data: {
        companyId,
        partnerId: opts.partnerId,
        number,
        invoiceDate: opts.date,
        dueDate: addDays(opts.date, dueDays),
        status: 'DRAFT',
        subtotal,
        taxAmount,
        total,
        terms: termLabel,
        notes: opts.notes,
        lines: { create: lineData },
      },
    });
    if (opts.draft) return inv;
    await postInvoice(inv.id, companyId);
    const ratio = opts.payRatio ?? 0;
    if (ratio > 0) {
      const payAmt = round2(total * ratio);
      await registerPayment(companyId, {
        partnerId: opts.partnerId,
        type: 'INBOUND',
        amount: payAmt,
        date: addDays(opts.date, 10),
        method: 'bank',
        reference: `PORT/RCPT/${String(rcptSeq++).padStart(4, '0')}`,
        memo: `Receipt against ${number}`,
        invoiceId: inv.id,
      });
    }
    return inv;
  }

  async function createBill(opts: {
    partnerId: string;
    date: Date;
    dueDays?: number;
    notes?: string;
    landedCost?: number;
    lines: Array<{ productId: string; description: string; quantity: number; unitPrice: number }>;
    payRatio?: number;
  }) {
    const number = `PORT/BILL/${String(billSeq++).padStart(4, '0')}`;
    let subtotal = 0;
    const lineData = opts.lines.map((l) => {
      const lineTotal = round2(l.quantity * l.unitPrice);
      subtotal = round2(subtotal + lineTotal);
      return {
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxRate: 0,
        taxAmount: 0,
        lineTotal,
      };
    });
    const bill = await prisma.bill.create({
      data: {
        companyId,
        partnerId: opts.partnerId,
        number,
        billDate: opts.date,
        dueDate: addDays(opts.date, opts.dueDays ?? 30),
        status: 'DRAFT',
        subtotal,
        taxAmount: 0,
        total: subtotal,
        landedCost: opts.landedCost ?? 0,
        notes: opts.notes,
        lines: { create: lineData },
      },
    });
    await postBill(bill.id, companyId);
    const ratio = opts.payRatio ?? 0;
    if (ratio > 0) {
      const payAmt = round2(subtotal * ratio);
      await registerPayment(companyId, {
        partnerId: opts.partnerId,
        type: 'OUTBOUND',
        amount: payAmt,
        date: addDays(opts.date, 12),
        method: 'bank',
        reference: `PORT/PMT/${String(rcptSeq++).padStart(4, '0')}`,
        memo: `Payment for ${number}`,
        billId: bill.id,
      });
    }
    return bill;
  }

  // Inventory purchases (WAC + AP)
  await createBill({
    partnerId: techEquip.id,
    date: monthsAgo(8, 5),
    notes: 'Hardware replenishment',
    landedCost: 15000,
    lines: [
      { productId: invProducts[0].id, description: 'Office Printer', quantity: 5, unitPrice: 62000 },
      { productId: invProducts[1].id, description: 'Network Router', quantity: 10, unitPrice: 32000 },
    ],
    payRatio: 1,
  });
  await createBill({
    partnerId: techEquip.id,
    date: monthsAgo(5, 8),
    landedCost: 22000,
    lines: [
      { productId: invProducts[4].id, description: 'Laptop', quantity: 8, unitPrice: 145000 },
      { productId: invProducts[2].id, description: 'POS Terminal', quantity: 4, unitPrice: 99000 },
    ],
    payRatio: 0.6,
  });
  await createBill({
    partnerId: vendors.find((v) => v.name === 'Industrial Materials Co')!.id,
    date: monthsAgo(3, 12),
    lines: [
      { productId: invProducts[5].id, description: 'Packaging Material', quantity: 30, unitPrice: 2900 },
      { productId: invProducts[6].id, description: 'Printer Toner', quantity: 20, unitPrice: 3900 },
    ],
    payRatio: 0,
    dueDays: 15,
  });

  // —— Acme showcase history ——
  await createInvoice({
    partnerId: acme.id,
    date: monthsAgo(6, 4),
    notes: 'Fully paid hardware + services package',
    lines: [
      { productId: invProducts[4].id, description: 'Laptop', quantity: 3, unitPrice: 185000 },
      { productId: svcProducts[0].id, description: 'Software Implementation', quantity: 1, unitPrice: 650000 },
    ],
    payRatio: 1,
  });
  await createInvoice({
    partnerId: acme.id,
    date: monthsAgo(3, 10),
    notes: 'Partially paid — balance outstanding',
    lines: [
      { productId: invProducts[2].id, description: 'POS Terminal', quantity: 2, unitPrice: 125000 },
      { productId: invProducts[3].id, description: 'Barcode Scanner', quantity: 4, unitPrice: 18500 },
      { productId: svcProducts[1].id, description: 'Annual Support', quantity: 1, unitPrice: 180000 },
    ],
    payRatio: 0.55,
  });
  await createInvoice({
    partnerId: acme.id,
    date: monthsAgo(2, 5),
    dueDays: 20,
    notes: 'OVERDUE demo invoice for aging',
    lines: [
      { productId: svcProducts[4].id, description: 'ERP Training', quantity: 2, unitPrice: 75000 },
      { productId: invProducts[0].id, description: 'Office Printer', quantity: 1, unitPrice: 85000 },
    ],
    payRatio: 0,
  });
  await createInvoice({
    partnerId: acme.id,
    date: monthsAgo(1, 8),
    lines: [
      { productId: svcProducts[5].id, description: 'Custom Development (80 hrs)', quantity: 80, unitPrice: 8500 },
    ],
    payRatio: 0.4,
  });
  await createInvoice({
    partnerId: acme.id,
    date: monthsAgo(0, 3),
    notes: 'Draft quote-style invoice for demo',
    lines: [
      { productId: svcProducts[2].id, description: 'Accounting Consultancy', quantity: 5, unitPrice: 35000 },
    ],
    draft: true,
  });

  // Broader invoices across customers (prefer services to avoid stockouts; mix inventory carefully)
  const amounts = [25000, 85000, 165000, 385000, 650000, 1280000];
  for (let i = 0; i < 18; i++) {
    const cust = customers[(i + 1) % customers.length];
    const amt = amounts[i % amounts.length];
    const s = svcProducts[i % svcProducts.length];
    try {
      if (i % 5 === 0) {
        const p = invProducts[i % invProducts.length];
        const qty = Math.min(2, Math.max(1, Math.floor(amt / Math.max(p.salePrice, 1))));
        await createInvoice({
          partnerId: cust.id,
          date: monthsAgo((i % 10) + 1, 6 + (i % 10)),
          lines: [
            { productId: p.id, description: p.name, quantity: qty, unitPrice: p.salePrice },
            { productId: s.id, description: s.name, quantity: 1, unitPrice: s.salePrice },
          ],
          payRatio: i % 4 === 0 ? 0 : i % 4 === 1 ? 0.5 : 1,
          dueDays: i % 5 === 0 ? 15 : 30,
        });
      } else {
        await createInvoice({
          partnerId: cust.id,
          date: monthsAgo((i % 9) + 1, 12),
          lines: [{ productId: s.id, description: s.name, quantity: 1, unitPrice: amt > s.salePrice ? amt : s.salePrice }],
          payRatio: i % 3 === 0 ? 0 : i % 3 === 1 ? 0.35 : 1,
        });
      }
    } catch (err) {
      console.warn('Skipped portfolio invoice due to:', err instanceof Error ? err.message : err);
    }
  }

  // —— CloudHost + vendor bills showcase ——
  await createBill({
    partnerId: cloudHost.id,
    date: monthsAgo(7, 2),
    lines: [{ productId: expProducts[0].id, description: 'Cloud hosting — annual', quantity: 1, unitPrice: 420000 }],
    payRatio: 1,
  });
  await createBill({
    partnerId: cloudHost.id,
    date: monthsAgo(2, 6),
    notes: 'Partially paid hosting',
    lines: [{ productId: expProducts[0].id, description: 'Cloud hosting — Qtr', quantity: 1, unitPrice: 165000 }],
    payRatio: 0.4,
  });
  await createBill({
    partnerId: cloudHost.id,
    date: monthsAgo(1, 3),
    dueDays: 10,
    notes: 'OVERDUE hosting invoice',
    lines: [{ productId: expProducts[0].id, description: 'Cloud hosting — overdue', quantity: 1, unitPrice: 92000 }],
    payRatio: 0,
  });

  for (let i = 0; i < 12; i++) {
    const v = vendors[i % vendors.length];
    const exp = expProducts[i % expProducts.length];
    await createBill({
      partnerId: v.id,
      date: monthsAgo((i % 8) + 1, 4 + i),
      lines: [{ productId: exp.id, description: exp.name, quantity: 1, unitPrice: 35000 + i * 12000 }],
      payRatio: i % 4 === 0 ? 0 : i % 4 === 1 ? 0.5 : 1,
      dueDays: i % 6 === 0 ? 12 : 30,
    });
  }

  // Bank statement sample for reconciliation demo
  const hbl = await getAccountByCode(companyId, '1100');
  const recentPays = await prisma.payment.findMany({
    where: { companyId, method: 'bank' },
    orderBy: { date: 'desc' },
    take: 8,
  });
  if (recentPays.length) {
    const stmt = await prisma.bankStatement.create({
      data: {
        companyId,
        accountId: hbl.id,
        title: 'HBL Statement — Demo Portfolio',
        statementDate: new Date(),
        openingBalance: 1800000,
        closingBalance: 1800000,
        lines: {
          create: recentPays.slice(0, 5).map((p) => ({
            lineDate: p.date,
            description: p.reference || p.memo || 'Bank line',
            amount: p.type === 'INBOUND' ? p.amount : -p.amount,
          })),
        },
      },
      include: { lines: true },
    });
    // Match first 2 lines to journal payment lines if possible
    for (let i = 0; i < Math.min(2, stmt.lines.length); i++) {
      const pay = recentPays[i];
      const entry = await prisma.journalEntry.findFirst({
        where: { paymentId: pay.id, state: 'POSTED' },
        include: { lines: true },
      });
      const bankLine = entry?.lines.find((l) => l.accountId === hbl.id);
      if (bankLine) {
        await prisma.bankStatementLine.update({
          where: { id: stmt.lines[i].id },
          data: { journalLineId: bankLine.id, reconciledAt: new Date() },
        });
        await prisma.journalEntryLine.update({
          where: { id: bankLine.id },
          data: { reconciledAt: new Date() },
        });
      }
    }
  }

  console.log('Portfolio demo seeded: customers, vendors, inventory/services, invoices, bills, payments, bank statement.');

  // Marker last — only after successful seed
  const markerExists = await prisma.product.findFirst({ where: { companyId, sku: MARKER } });
  if (!markerExists) {
    await prisma.product.create({
      data: {
        companyId,
        name: 'Portfolio Demo Marker',
        sku: MARKER,
        salePrice: 0,
        purchasePrice: 0,
        itemType: 'SERVICE',
        active: false,
      },
    });
  }
}
