import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { seedCompanyDefaults, ensureExtendedAccounts } from '../src/services/accounting.js';
import { seedDemoFinancials } from './seedDemoFinancials.js';
import { seedDemoPortfolio } from './seedDemoPortfolio.js';

const prisma = new PrismaClient();

async function main() {
  const company = await prisma.company.upsert({
    where: { id: 'seed-company' },
    update: {
      name: 'Tekhtalent Demo Co.',
      legalName: 'Tekhtalent Softwares (Pvt) Ltd',
    },
    create: {
      id: 'seed-company',
      name: 'Tekhtalent Demo Co.',
      legalName: 'Tekhtalent Softwares (Pvt) Ltd',
      ntn: '1234567-8',
      strn: 'STRN-12345',
      address: 'Office 12, Business Plaza',
      city: 'Karachi, Pakistan',
      phone: '+92 300 1234567',
      email: 'accounts@tekhtalent.com',
      website: 'https://tekhtalent.com',
      bankName: 'HBL',
      bankAccount: '01234567890123',
      bankIban: 'PK00HABB0000123456789012',
      paymentTerms: 'Payment within 30 days via bank transfer',
      invoiceFooter: 'Thank you for your business!',
      primaryColor: '#714B67',
      accentColor: '#017E84',
    },
  });

  const accountCount = await prisma.account.count({ where: { companyId: company.id } });
  if (accountCount === 0) {
    await seedCompanyDefaults(company.id);
  } else {
    await ensureExtendedAccounts(company.id);
  }

  const password = await bcrypt.hash('admin123', 10);
  await prisma.user.upsert({
    where: { email: 'admin@tekhaccounts.com' },
    update: {},
    create: {
      companyId: company.id,
      name: 'Admin User',
      email: 'admin@tekhaccounts.com',
      password,
      role: 'ADMIN',
    },
  });

  await prisma.employee.upsert({
    where: { companyId_employeeCode: { companyId: company.id, employeeCode: 'EMP-001' } },
    update: {},
    create: {
      companyId: company.id,
      employeeCode: 'EMP-001',
      name: 'Ahmed Khan',
      department: 'Engineering',
      jobTitle: 'Senior Developer',
      baseSalary: 120000,
      cnic: '42101-1234567-1',
      joinDate: new Date('2024-01-15'),
    },
  });

  await prisma.employee.upsert({
    where: { companyId_employeeCode: { companyId: company.id, employeeCode: 'EMP-002' } },
    update: {},
    create: {
      companyId: company.id,
      employeeCode: 'EMP-002',
      name: 'Sara Malik',
      department: 'Accounts',
      jobTitle: 'Accountant',
      baseSalary: 85000,
      joinDate: new Date('2024-06-01'),
    },
  });

  await seedDemoFinancials(prisma, company.id);
  await seedDemoPortfolio(prisma, company.id);

  console.log('TekhAccounts seeded.');
  console.log('Login: admin@tekhaccounts.com / admin123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
