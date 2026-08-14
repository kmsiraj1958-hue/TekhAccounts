/**
 * One-time backfill: assign company-scoped PAY/##### to historical payments with null number.
 * Does not rewrite GL or payment amounts. SQLite unique(companyId, number) allows multiple NULLs;
 * this closes that gap for existing rows without deleting posted history.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const companies = await prisma.company.findMany({ select: { id: true, paymentPrefix: true, nextPaymentNumber: true } });
  let assigned = 0;
  for (const company of companies) {
    const blanks = await prisma.payment.findMany({
      where: { companyId: company.id, OR: [{ number: null }, { number: '' }] },
      orderBy: { createdAt: 'asc' },
    });
    let n = company.nextPaymentNumber || 1;
    for (const pay of blanks) {
      let number = `${company.paymentPrefix || 'PAY/'}${String(n).padStart(5, '0')}`;
      while (await prisma.payment.findFirst({ where: { companyId: company.id, number } })) {
        n += 1;
        number = `${company.paymentPrefix || 'PAY/'}${String(n).padStart(5, '0')}`;
      }
      await prisma.payment.update({ where: { id: pay.id }, data: { number } });
      n += 1;
      assigned += 1;
    }
    if (n !== company.nextPaymentNumber) {
      await prisma.company.update({ where: { id: company.id }, data: { nextPaymentNumber: n } });
    }
  }
  console.log(`Backfilled ${assigned} payment numbers`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
