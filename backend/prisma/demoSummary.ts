import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  const companyId = 'seed-company';
  const acme = await prisma.partner.findFirst({ where: { companyId, name: 'Acme Trading PK' } });
  const cloud = await prisma.partner.findFirst({ where: { companyId, name: 'CloudHost PK' } });
  const acmeInv = acme
    ? await prisma.invoice.findMany({ where: { companyId, partnerId: acme.id }, select: { number: true, status: true, total: true, amountPaid: true } })
    : [];
  const cloudBills = cloud
    ? await prisma.bill.findMany({ where: { companyId, partnerId: cloud.id }, select: { number: true, status: true, total: true, amountPaid: true } })
    : [];
  console.log(JSON.stringify({
    customers: await prisma.partner.count({ where: { companyId, type: 'CUSTOMER' } }),
    vendors: await prisma.partner.count({ where: { companyId, type: 'VENDOR' } }),
    productsActive: await prisma.product.count({ where: { companyId, active: true } }),
    inventoryItems: await prisma.product.count({ where: { companyId, itemType: 'INVENTORY' } }),
    invoices: await prisma.invoice.count({ where: { companyId } }),
    bills: await prisma.bill.count({ where: { companyId } }),
    payments: await prisma.payment.count({ where: { companyId } }),
    acmeInvoices: acmeInv,
    cloudBills,
  }, null, 2));
}
main().finally(() => prisma.$disconnect());
