import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const companyId = 'seed-company';
  const invProducts = await prisma.product.findMany({
    where: { companyId, itemType: 'INVENTORY' },
    select: { sku: true, name: true, qtyOnHand: true, inventoryValue: true, avgCost: true },
  });
  const marker = await prisma.product.findFirst({ where: { companyId, sku: 'DEMO-PORTFOLIO-V1' } });
  const portInv = await prisma.invoice.count({ where: { companyId, number: { startsWith: 'PORT/' } } });
  const portBill = await prisma.bill.count({ where: { companyId, number: { startsWith: 'PORT/' } } });
  const moves = await prisma.stockMove.count({ where: { companyId } });
  console.log(JSON.stringify({ marker: !!marker, invProducts, portInv, portBill, moves }, null, 2));
}

main().finally(() => prisma.$disconnect());
