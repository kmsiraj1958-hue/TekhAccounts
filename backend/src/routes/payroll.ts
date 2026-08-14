import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { createPayslip, payPayslip, postPayslip } from '../services/payroll.js';
import { ensureExtendedAccounts } from '../services/accounting.js';
import { round2 } from '../services/totals.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

router.get('/employees', async (req, res) => {
  const companyId = req.user!.companyId;
  await ensureExtendedAccounts(companyId);
  const employees = await prisma.employee.findMany({
    where: { companyId },
    orderBy: { name: 'asc' },
  });
  res.json(employees);
});

router.post('/employees', WRITE, async (req, res) => {
  const companyId = req.user!.companyId;
  const { employeeCode, name, email, phone, cnic, department, jobTitle, baseSalary, bankAccount, joinDate } = req.body;
  if (!employeeCode || !name) {
    res.status(400).json({ error: 'employeeCode and name are required' });
    return;
  }
  const employee = await prisma.employee.create({
    data: {
      companyId,
      employeeCode: String(employeeCode).trim(),
      name: String(name).trim(),
      email,
      phone,
      cnic,
      department,
      jobTitle,
      baseSalary: round2(Number(baseSalary) || 0),
      bankAccount,
      joinDate: joinDate ? new Date(joinDate) : null,
    },
  });
  res.status(201).json(employee);
});

router.get('/payslips', async (req, res) => {
  const companyId = req.user!.companyId;
  const payslips = await prisma.payslip.findMany({
    where: { companyId },
    include: { employee: true },
    orderBy: { periodStart: 'desc' },
  });
  res.json(payslips);
});

router.post('/payslips', WRITE, async (req, res) => {
  try {
    const payslip = await createPayslip(req.user!.companyId, req.body);
    res.status(201).json(payslip);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Failed to create payslip' });
  }
});

router.post('/payslips/:id/post', WRITE, async (req, res) => {
  try {
    await postPayslip(req.params.id, req.user!.companyId);
    const payslip = await prisma.payslip.findUnique({
      where: { id: req.params.id },
      include: { employee: true },
    });
    res.json(payslip);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Failed to post payslip' });
  }
});

router.post('/payslips/:id/pay', WRITE, async (req, res) => {
  try {
    await payPayslip(req.params.id, req.user!.companyId, req.body.paidDate);
    const payslip = await prisma.payslip.findUnique({
      where: { id: req.params.id },
      include: { employee: true },
    });
    res.json(payslip);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Failed to pay payslip' });
  }
});

export default router;
