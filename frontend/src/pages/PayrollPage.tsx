import { useEffect, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';

type Employee = {
  id: string;
  employeeCode: string;
  name: string;
  department?: string;
  jobTitle?: string;
  baseSalary: number;
  active: boolean;
};

type Payslip = {
  id: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  baseSalary: number;
  allowances: number;
  deductions: number;
  netPay: number;
  status: string;
  employee: { name: string; employeeCode: string };
};

export default function PayrollPage() {
  const [tab, setTab] = useState<'employees' | 'payslips'>('employees');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [empForm, setEmpForm] = useState({
    employeeCode: '',
    name: '',
    department: '',
    jobTitle: '',
    baseSalary: '',
    cnic: '',
  });
  const [slipForm, setSlipForm] = useState({
    employeeId: '',
    periodLabel: new Date().toISOString().slice(0, 7),
    periodStart: '',
    periodEnd: '',
    allowances: '0',
    deductions: '0',
  });
  const [msg, setMsg] = useState('');

  async function load() {
    setEmployees(await api('/payroll/employees'));
    setPayslips(await api('/payroll/payslips'));
  }

  useEffect(() => {
    load().catch(console.error);
  }, []);

  async function addEmployee(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    await api('/payroll/employees', { method: 'POST', body: JSON.stringify({ ...empForm, baseSalary: Number(empForm.baseSalary) }) });
    setEmpForm({ employeeCode: '', name: '', department: '', jobTitle: '', baseSalary: '', cnic: '' });
    await load();
    setMsg('Employee added.');
  }

  async function createPayslip(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    const [y, m] = slipForm.periodLabel.split('-').map(Number);
    const start = slipForm.periodStart || `${slipForm.periodLabel}-01`;
    const end = slipForm.periodEnd || new Date(y, m, 0).toISOString().slice(0, 10);
    await api('/payroll/payslips', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: slipForm.employeeId,
        periodLabel: slipForm.periodLabel,
        periodStart: start,
        periodEnd: end,
        allowances: Number(slipForm.allowances),
        deductions: Number(slipForm.deductions),
      }),
    });
    await load();
    setTab('payslips');
    setMsg('Payslip created (draft).');
  }

  async function postSlip(id: string) {
    setMsg('');
    try {
      await api(`/payroll/payslips/${id}/post`, { method: 'POST' });
      await load();
      setMsg('Payslip posted to accounts (expense + payable).');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Post failed');
    }
  }

  async function paySlip(id: string) {
    setMsg('');
    try {
      await api(`/payroll/payslips/${id}/pay`, { method: 'POST', body: JSON.stringify({}) });
      await load();
      setMsg('Salary paid from bank.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Payment failed');
    }
  }

  return (
    <div>
      <h1 className="page-title">Payroll</h1>
      <p style={{ color: 'var(--text-muted)', marginTop: '0.35rem' }}>
        Employees → payslips → post (accrual) → pay (bank transfer). Updates Profit &amp; Loss automatically.
      </p>
      {msg && <p style={{ marginTop: '0.75rem', color: 'var(--odoo-teal)', fontWeight: 600 }}>{msg}</p>}

      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
        <button type="button" className={`btn btn-sm${tab === 'employees' ? '' : ' btn-secondary'}`} style={tab === 'employees' ? { background: 'var(--odoo-teal)', color: '#fff' } : undefined} onClick={() => setTab('employees')}>Employees</button>
        <button type="button" className={`btn btn-sm${tab === 'payslips' ? '' : ' btn-secondary'}`} style={tab === 'payslips' ? { background: 'var(--odoo-teal)', color: '#fff' } : undefined} onClick={() => setTab('payslips')}>Payslips</button>
      </div>

      {tab === 'employees' && (
        <>
          <form className="card form-grid" onSubmit={addEmployee} style={{ marginTop: '1rem' }}>
            <label>Code<input value={empForm.employeeCode} onChange={(e) => setEmpForm({ ...empForm, employeeCode: e.target.value })} required /></label>
            <label>Name<input value={empForm.name} onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} required /></label>
            <label>Department<input value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} /></label>
            <label>Job title<input value={empForm.jobTitle} onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })} /></label>
            <label>Base salary<input type="number" value={empForm.baseSalary} onChange={(e) => setEmpForm({ ...empForm, baseSalary: e.target.value })} required /></label>
            <label>CNIC<input value={empForm.cnic} onChange={(e) => setEmpForm({ ...empForm, cnic: e.target.value })} /></label>
            <button type="submit" className="btn btn-primary">Add Employee</button>
          </form>
          <table className="data-table" style={{ marginTop: '1rem' }}>
            <thead><tr><th>Code</th><th>Name</th><th>Department</th><th>Title</th><th>Base Salary</th></tr></thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id}><td>{e.employeeCode}</td><td>{e.name}</td><td>{e.department}</td><td>{e.jobTitle}</td><td>{formatMoney(e.baseSalary)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {tab === 'payslips' && (
        <>
          <form className="card form-grid" onSubmit={createPayslip} style={{ marginTop: '1rem' }}>
            <label>Employee<select value={slipForm.employeeId} onChange={(e) => setSlipForm({ ...slipForm, employeeId: e.target.value })} required>
              <option value="">Select</option>
              {employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.name} ({e.employeeCode})</option>)}
            </select></label>
            <label>Period (YYYY-MM)<input value={slipForm.periodLabel} onChange={(e) => setSlipForm({ ...slipForm, periodLabel: e.target.value })} required /></label>
            <label>Allowances<input type="number" value={slipForm.allowances} onChange={(e) => setSlipForm({ ...slipForm, allowances: e.target.value })} /></label>
            <label>Deductions<input type="number" value={slipForm.deductions} onChange={(e) => setSlipForm({ ...slipForm, deductions: e.target.value })} /></label>
            <button type="submit" className="btn btn-primary">Create Payslip</button>
          </form>
          <table className="data-table" style={{ marginTop: '1rem' }}>
            <thead><tr><th>Period</th><th>Employee</th><th>Gross</th><th>Deductions</th><th>Net Pay</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {payslips.map((p) => (
                <tr key={p.id}>
                  <td>{p.periodLabel}</td>
                  <td>{p.employee.name}</td>
                  <td>{formatMoney(p.baseSalary + p.allowances)}</td>
                  <td>{formatMoney(p.deductions)}</td>
                  <td><strong>{formatMoney(p.netPay)}</strong></td>
                  <td>{p.status}</td>
                  <td style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {p.status === 'DRAFT' && <button type="button" className="btn btn-sm btn-primary" onClick={() => postSlip(p.id)}>Post</button>}
                    {p.status === 'POSTED' && <button type="button" className="btn btn-sm btn-primary" onClick={() => paySlip(p.id)}>Pay</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
