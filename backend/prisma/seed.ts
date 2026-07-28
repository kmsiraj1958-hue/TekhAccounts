import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { seedCompanyDefaults, ensureExtendedAccounts } from '../src/services/accounting.js';

const prisma = new PrismaClient();

async function main() {
  const company = await prisma.company.upsert({
    where: { id: 'seed-company' },
    update: {},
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

  const customer = await prisma.partner.create({
    data: {
      companyId: company.id,
      name: 'Acme Corporation',
      type: 'CUSTOMER',
      email: 'billing@acme.pk',
      phone: '+92 321 0000000',
      ntnCnic: '9876543-2',
      address: 'Plot 45, Industrial Area',
      city: 'Lahore',
    },
  });

  const vendor = await prisma.partner.create({
    data: {
      companyId: company.id,
      name: 'Office Supplies Ltd',
      type: 'VENDOR',
      email: 'sales@officesupplies.pk',
      address: 'Main Boulevard, Islamabad',
    },
  });

  await prisma.product.createMany({
    data: [
      { companyId: company.id, name: 'Consulting Services', sku: 'SVC-001', salePrice: 50000, taxRate: 0 },
      { companyId: company.id, name: 'Software License', sku: 'LIC-001', salePrice: 25000, taxRate: 0 },
      { companyId: company.id, name: 'Office Stationery', sku: 'SUP-001', purchasePrice: 5000, salePrice: 7500, taxRate: 0 },
    ],
  });

  const product = await prisma.product.findFirst({ where: { companyId: company.id } });

  await prisma.invoice.create({
    data: {
      companyId: company.id,
      partnerId: customer.id,
      number: 'INV/00001',
      invoiceDate: new Date(),
      dueDate: new Date(Date.now() + 30 * 86400000),
      status: 'DRAFT',
      subtotal: 50000,
      taxAmount: 0,
      total: 50000,
      terms: 'Payment within 30 days',
      lines: {
        create: [{
          productId: product?.id,
          description: 'Consulting Services — Monthly retainer',
          quantity: 1,
          unitPrice: 50000,
          taxRate: 0,
          taxAmount: 0,
          lineTotal: 50000,
        }],
      },
    },
  });

  console.log('TekhAccounts seeded.');
  console.log('Login: admin@tekhaccounts.com / admin123');

  const emp1 = await prisma.employee.upsert({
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

  const periodLabel = new Date().toISOString().slice(0, 7);
  await prisma.payslip.upsert({
    where: {
      companyId_employeeId_periodLabel: {
        companyId: company.id,
        employeeId: emp1.id,
        periodLabel,
      },
    },
    update: {},
    create: {
      companyId: company.id,
      employeeId: emp1.id,
      periodLabel,
      periodStart: new Date(`${periodLabel}-01`),
      periodEnd: new Date(),
      baseSalary: 120000,
      allowances: 5000,
      deductions: 2000,
      netPay: 123000,
      status: 'DRAFT',
    },
  });
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
