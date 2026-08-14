import { PrismaClient } from '@prisma/client';
import { seedDemoPortfolio } from './seedDemoPortfolio.js';

const prisma = new PrismaClient();

async function main() {
  await seedDemoPortfolio(prisma, 'seed-company');
  const companyId = 'seed-company';
  const customers = await prisma.partner.count({ where: { companyId, type: 'CUSTOMER' } });
  const vendors = await prisma.partner.count({ where: { companyId, type: 'VENDOR' } });
  const products = await prisma.product.count({ where: { companyId, active: true } });
  const invoices = await prisma.invoice.count({ where: { companyId } });
  const bills = await prisma.bill.count({ where: { companyId } });
  const payments = await prisma.payment.count({ where: { companyId } });
  const stockMoves = await prisma.stockMove.count({ where: { companyId } });
  console.log({ customers, vendors, products, invoices, bills, payments, stockMoves });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
