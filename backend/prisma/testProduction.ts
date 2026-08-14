/**
 * V1 Production/BOM smoke: assemble FG from purchased components at WAC.
 * Run: npx tsx prisma/testProduction.ts
 */
import { PrismaClient } from '@prisma/client';
import {
  seedCompanyDefaults,
  postBill,
  ensureExtendedAccounts,
} from '../src/services/accounting.js';
import { completeProduction } from '../src/services/production.js';
import { round2 } from '../src/services/totals.js';

const prisma = new PrismaClient();
const COMPANY_ID = 'test-production-co';

async function wipe() {
  await prisma.journalEntryLine.deleteMany({ where: { entry: { companyId: COMPANY_ID } } });
  await prisma.journalEntry.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.productionComponent.deleteMany({ where: { production: { companyId: COMPANY_ID } } });
  await prisma.productionOrder.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.bomLine.deleteMany({ where: { bom: { companyId: COMPANY_ID } } });
  await prisma.bom.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.stockMove.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.billLine.deleteMany({ where: { bill: { companyId: COMPANY_ID } } });
  await prisma.bill.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.product.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.partner.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.account.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.journal.deleteMany({ where: { companyId: COMPANY_ID } });
  await prisma.company.deleteMany({ where: { id: COMPANY_ID } });
}

async function bal(code: string) {
  const acc = await prisma.account.findFirst({ where: { companyId: COMPANY_ID, code } });
  if (!acc) return 0;
  const lines = await prisma.journalEntryLine.findMany({
    where: { accountId: acc.id, entry: { state: 'POSTED' } },
  });
  return round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
}

async function main() {
  await wipe();
  await prisma.company.create({
    data: { id: COMPANY_ID, name: 'Production Test Co', currency: 'PKR' },
  });
  await seedCompanyDefaults(COMPANY_ID);
  await ensureExtendedAccounts(COMPANY_ID);

  const vendor = await prisma.partner.create({
    data: { companyId: COMPANY_ID, name: 'Parts Vendor', type: 'VENDOR' },
  });
  const housing = await prisma.product.create({
    data: {
      companyId: COMPANY_ID,
      name: 'Housing',
      sku: 'CMP-HSG',
      itemType: 'INVENTORY',
      salePrice: 0,
      purchasePrice: 100,
    },
  });
  const driver = await prisma.product.create({
    data: {
      companyId: COMPANY_ID,
      name: 'LED Driver',
      sku: 'CMP-DRV',
      itemType: 'INVENTORY',
      salePrice: 0,
      purchasePrice: 200,
    },
  });
  const fg = await prisma.product.create({
    data: {
      companyId: COMPANY_ID,
      name: 'LED Light',
      sku: 'FG-LED-001',
      itemType: 'INVENTORY',
      salePrice: 800,
      purchasePrice: 0,
    },
  });

  // Buy 10 housing @100, 10 drivers @200
  const bill = await prisma.bill.create({
    data: {
      companyId: COMPANY_ID,
      partnerId: vendor.id,
      number: 'BILL/P1',
      billDate: new Date('2026-03-01'),
      subtotal: 3000,
      taxAmount: 0,
      total: 3000,
      lines: {
        create: [
          {
            productId: housing.id,
            description: 'Housing',
            quantity: 10,
            unitPrice: 100,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 1000,
          },
          {
            productId: driver.id,
            description: 'Driver',
            quantity: 10,
            unitPrice: 200,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 2000,
          },
        ],
      },
    },
  });
  await postBill(bill.id, COMPANY_ID);

  await prisma.bom.create({
    data: {
      companyId: COMPANY_ID,
      productId: fg.id,
      name: 'LED BOM',
      lines: {
        create: [
          { componentId: housing.id, quantity: 1, uom: 'Unit' },
          { componentId: driver.id, quantity: 1, uom: 'Unit' },
        ],
      },
    },
  });

  const order = await prisma.productionOrder.create({
    data: {
      companyId: COMPANY_ID,
      number: 'PROD/00001',
      productionDate: new Date('2026-03-05'),
      productId: fg.id,
      quantity: 5,
      directCost: 250,
      outsourcingCost: 100,
      components: {
        create: [
          { productId: housing.id, quantity: 5 },
          { productId: driver.id, quantity: 5 },
        ],
      },
    },
  });

  const done = await completeProduction(order.id, COMPANY_ID);
  const fgAfter = await prisma.product.findUniqueOrThrow({ where: { id: fg.id } });
  const hAfter = await prisma.product.findUniqueOrThrow({ where: { id: housing.id } });
  const dAfter = await prisma.product.findUniqueOrThrow({ where: { id: driver.id } });

  // Components 1500 + direct 250 + outsourcing 100 = 1850; unit 370
  // Remaining comps 1500 + FG 1850 = inv GL 3350 (purchases 3000 + cash costs 350)
  const checks = [
    ['status', done.status === 'COMPLETED'],
    ['componentCost', Math.abs(done.componentCost - 1500) < 0.02],
    ['totalCost', Math.abs(done.totalCost - 1850) < 0.02],
    ['unitCost', Math.abs(done.unitCost - 370) < 0.02],
    ['fg qty', Math.abs(fgAfter.qtyOnHand - 5) < 0.02],
    ['fg avg', Math.abs(fgAfter.avgCost - 370) < 0.02],
    ['fg sale unchanged', fgAfter.salePrice === 800],
    ['housing left', Math.abs(hAfter.qtyOnHand - 5) < 0.02],
    ['driver left', Math.abs(dAfter.qtyOnHand - 5) < 0.02],
    ['inv GL', Math.abs((await bal('1400')) - 3350) < 0.02],
  ];
  let fail = 0;
  for (const [name, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}`);
    if (!ok) fail += 1;
  }
  if (fail) process.exit(1);
  console.log('PRODUCTION V1 OK');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
