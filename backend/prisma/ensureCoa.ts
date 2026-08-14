/**
 * Ensures demo company has Inventory (1400) and related CoA extensions.
 * Safe to re-run. Does not rewrite historical OpEx-posted bills.
 */
import { PrismaClient } from '@prisma/client';
import { ensureExtendedAccounts } from '../src/services/accounting.js';

const prisma = new PrismaClient();

async function main() {
  const companies = await prisma.company.findMany({ select: { id: true, name: true } });
  for (const c of companies) {
    await ensureExtendedAccounts(c.id);
    console.log('Ensured CoA for', c.name);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
