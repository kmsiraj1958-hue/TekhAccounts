import { useEffect, useState } from 'react';
import { api, downloadCsv, formatDate, formatMoney } from '../api/client';

type ScheduleLine = {
  id: string;
  sequence: number;
  dueDate: string;
  principal: number;
  interest: number;
  totalDue: number;
  amountPaid: number;
  status: string;
  paidDate?: string | null;
};

type Contract = {
  id: string;
  type: string;
  number: string;
  description?: string | null;
  externalRef?: string | null;
  contractDate: string;
  cashPrice: number;
  contractAmount: number;
  downPayment: number;
  principalAmount: number;
  markupTotal: number;
  financedAmount: number;
  installmentCount: number;
  installmentAmount: number;
  securityDeposit: number;
  amountReceived: number;
  outstanding: number;
  status: string;
  partner?: { id: string; name: string } | null;
  employee?: { id: string; name: string; employeeCode: string } | null;
  schedule: ScheduleLine[];
};

const TYPES = [
  { id: 'INSTALLMENT_SALE', label: 'Installment Sale' },
  { id: 'LEASE_RECEIVABLE', label: 'Lease / Rent Receivable' },
  { id: 'LEASE_PAYABLE', label: 'Lease / Rent Payable (Lessee)' },
  { id: 'EMPLOYEE_LOAN', label: 'Employee Loan' },
  { id: 'SALARY_ADVANCE', label: 'Salary Advance' },
  { id: 'COMPANY_LOAN', label: 'Company Loan Payable' },
] as const;

export default function FinancingPage() {
  const [typeFilter, setTypeFilter] = useState('');
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [selected, setSelected] = useState<Contract | null>(null);
  const [partners, setPartners] = useState<Array<{ id: string; name: string; type: string }>>([]);
  const [employees, setEmployees] = useState<Array<{ id: string; name: string; employeeCode: string }>>([]);
  const [error, setError] = useState('');
  const [overdue, setOverdue] = useState<{ count: number; totalOverdue: number } | null>(null);
  const [form, setForm] = useState({
    type: 'INSTALLMENT_SALE',
    partnerId: '',
    employeeId: '',
    description: '',
    externalRef: '',
    contractDate: new Date().toISOString().slice(0, 10),
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    cashPrice: 0,
    contractAmount: 0,
    downPayment: 0,
    markupTotal: 0,
    installmentCount: 12,
    frequency: 'MONTHLY',
    firstDueDate: '',
    securityDeposit: 0,
    activate: true,
  });

  async function reload() {
    const q = typeFilter ? `?type=${typeFilter}` : '';
    const [rows, od, pars, emps] = await Promise.all([
      api<Contract[]>(`/financing/contracts${q}`),
      api<{ count: number; totalOverdue: number }>('/financing/overdue'),
      api<Array<{ id: string; name: string; type: string }>>('/partners'),
      api<Array<{ id: string; name: string; employeeCode: string }>>('/payroll/employees').catch(() => []),
    ]);
    setContracts(rows);
    setOverdue(od);
    setPartners(pars);
    setEmployees(emps);
    if (selected) {
      const fresh = rows.find((r) => r.id === selected.id);
      if (fresh) setSelected(fresh);
    }
  }

  useEffect(() => {
    reload().catch(console.error);
  }, [typeFilter]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const needsPartner = ['INSTALLMENT_SALE', 'LEASE_RECEIVABLE', 'LEASE_PAYABLE'].includes(form.type);
      const needsEmployee = ['EMPLOYEE_LOAN', 'SALARY_ADVANCE'].includes(form.type);
      await api('/financing/contracts', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          partnerId: needsPartner ? form.partnerId || undefined : undefined,
          employeeId: needsEmployee ? form.employeeId || undefined : undefined,
          endDate: form.endDate || undefined,
          firstDueDate: form.firstDueDate || form.startDate,
          cashPrice: form.cashPrice || undefined,
        }),
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function activate(id: string) {
    setError('');
    try {
      await api(`/financing/contracts/${id}/activate`, { method: 'POST' });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function payLine(line: ScheduleLine) {
    const rem = Math.round((line.totalDue - line.amountPaid) * 100) / 100;
    const raw = window.prompt(`Pay amount (remaining ${rem}):`, String(rem));
    if (raw == null) return;
    const amount = Number(raw);
    if (!amount || amount <= 0) return;
    let interestAmount = 0;
    if (selected?.type === 'COMPANY_LOAN') {
      const rawInt = window.prompt('Interest / finance expense with this payment (0 if none):', '0');
      if (rawInt == null) return;
      interestAmount = Number(rawInt) || 0;
    }
    setError('');
    try {
      await api(`/financing/schedule/${line.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ amount, method: 'BANK', interestAmount }),
      });
      const detail = await api<Contract>(`/financing/contracts/${selected!.id}`);
      setSelected(detail);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  return (
    <div>
      <h1 className="page-title">Financing</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Installment sales, lease/rent schedules, employee loans/advances, and company borrowings — accounting only (not Real Estate ERP).
      </p>
      {error && <p className="error">{error}</p>}
      {overdue && overdue.count > 0 && (
        <p className="error">Overdue lines: {overdue.count} · {formatMoney(overdue.totalOverdue)}</p>
      )}

      <form className="card form-grid" onSubmit={create} style={{ margin: '1rem 0' }}>
        <h3 style={{ gridColumn: '1 / -1', margin: 0 }}>New Contract / Schedule</h3>
        <label>Type
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        {['INSTALLMENT_SALE', 'LEASE_RECEIVABLE', 'LEASE_PAYABLE', 'COMPANY_LOAN'].includes(form.type) && (
          <label>Customer / Vendor
            <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })}>
              <option value="">Select…</option>
              {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {['EMPLOYEE_LOAN', 'SALARY_ADVANCE'].includes(form.type) && (
          <label>Employee
            <select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} required>
              <option value="">Select…</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.name}</option>)}
            </select>
          </label>
        )}
        <label>Description<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        <label>External Ref (optional)<input value={form.externalRef} onChange={(e) => setForm({ ...form, externalRef: e.target.value })} placeholder="Asset/property ref only" /></label>
        <label>Contract Date<input type="date" value={form.contractDate} onChange={(e) => setForm({ ...form, contractDate: e.target.value })} /></label>
        <label>Start Date<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
        <label>Cash / Principal Price<input type="number" value={form.cashPrice} onChange={(e) => setForm({ ...form, cashPrice: Number(e.target.value) })} /></label>
        <label>Contract / Total Amount<input type="number" value={form.contractAmount} onChange={(e) => setForm({ ...form, contractAmount: Number(e.target.value) })} required /></label>
        <label>Down Payment<input type="number" value={form.downPayment} onChange={(e) => setForm({ ...form, downPayment: Number(e.target.value) })} /></label>
        <label>Markup / Interest Total<input type="number" value={form.markupTotal} onChange={(e) => setForm({ ...form, markupTotal: Number(e.target.value) })} /></label>
        <label>Installments<input type="number" value={form.installmentCount} onChange={(e) => setForm({ ...form, installmentCount: Number(e.target.value) })} /></label>
        <label>Frequency
          <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
            <option value="MONTHLY">Monthly</option>
            <option value="QUARTERLY">Quarterly</option>
            <option value="HALF_YEARLY">Half-Yearly</option>
            <option value="ANNUAL">Annual</option>
          </select>
        </label>
        <label>First Due Date<input type="date" value={form.firstDueDate} onChange={(e) => setForm({ ...form, firstDueDate: e.target.value })} /></label>
        <label>Security Deposit<input type="number" value={form.securityDeposit} onChange={(e) => setForm({ ...form, securityDeposit: Number(e.target.value) })} /></label>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input type="checkbox" checked={form.activate} onChange={(e) => setForm({ ...form, activate: e.target.checked })} />
          Activate &amp; post to GL now
        </label>
        <button type="submit" className="btn btn-primary">Create</button>
      </form>

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <button type="button" className={`btn btn-sm${!typeFilter ? '' : ' btn-secondary'}`} onClick={() => setTypeFilter('')}>All</button>
        {TYPES.map((t) => (
          <button key={t.id} type="button" className={`btn btn-sm${typeFilter === t.id ? '' : ' btn-secondary'}`} onClick={() => setTypeFilter(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Number</th>
              <th>Type</th>
              <th>Party</th>
              <th>Contract</th>
              <th>Received</th>
              <th>Outstanding</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {contracts.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.number}</strong></td>
                <td>{c.type}</td>
                <td>{c.partner?.name || c.employee?.name || '—'}</td>
                <td>{formatMoney(c.contractAmount)}</td>
                <td>{formatMoney(c.amountReceived)}</td>
                <td>{formatMoney(c.outstanding)}</td>
                <td><span className={`badge badge-${c.status === 'ACTIVE' ? 'POSTED' : c.status}`}>{c.status}</span></td>
                <td style={{ display: 'flex', gap: '0.25rem' }}>
                  <button type="button" className="btn btn-sm" onClick={() => setSelected(c)}>Schedule</button>
                  {c.status === 'DRAFT' && (
                    <button type="button" className="btn btn-sm btn-teal" onClick={() => activate(c.id)}>Activate</button>
                  )}
                </td>
              </tr>
            ))}
            {!contracts.length && <tr><td colSpan={8} className="muted">No financing contracts</td></tr>}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="card" style={{ marginTop: '1rem', padding: '1rem' }}>
          <div className="toolbar">
            <h3 style={{ margin: 0 }}>{selected.number} — Schedule / Statement</h3>
            <div style={{ display: 'flex', gap: '0.35rem' }}>
              <button type="button" className="btn btn-sm" onClick={() => window.print()}>Print</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => window.print()}>PDF</button>
              <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>Close</button>
            </div>
          </div>
          <p className="muted">
            Cash/Principal {formatMoney(selected.cashPrice || selected.principalAmount)} · Markup {formatMoney(selected.markupTotal)} ·
            Down {formatMoney(selected.downPayment)} · Deposit {formatMoney(selected.securityDeposit)} ·
            Ref {selected.externalRef || '—'}
          </p>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Due</th>
                  <th>Principal</th>
                  <th>Interest</th>
                  <th>Total Due</th>
                  <th>Paid</th>
                  <th>Balance</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {selected.schedule.map((l) => {
                  const bal = Math.round((l.totalDue - l.amountPaid) * 100) / 100;
                  return (
                    <tr key={l.id} className={l.status === 'OVERDUE' ? 'row-overdue' : ''}>
                      <td>{l.sequence}</td>
                      <td>{formatDate(l.dueDate)}</td>
                      <td>{formatMoney(l.principal)}</td>
                      <td>{formatMoney(l.interest)}</td>
                      <td>{formatMoney(l.totalDue)}</td>
                      <td>{formatMoney(l.amountPaid)}</td>
                      <td>{formatMoney(bal)}</td>
                      <td>{l.status}</td>
                      <td>
                        {selected.status === 'ACTIVE' && bal > 0.01 && (
                          <button type="button" className="btn btn-sm btn-teal" onClick={() => payLine(l)}>Pay</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            style={{ marginTop: '0.75rem' }}
            onClick={() =>
              downloadCsv(
                `${selected.number}-schedule.csv`,
                ['#', 'Due', 'Principal', 'Interest', 'Total', 'Paid', 'Balance', 'Status'],
                selected.schedule.map((l) => [
                  l.sequence,
                  formatDate(l.dueDate),
                  l.principal,
                  l.interest,
                  l.totalDue,
                  l.amountPaid,
                  Math.round((l.totalDue - l.amountPaid) * 100) / 100,
                  l.status,
                ]),
              )
            }
          >
            CSV / Excel
          </button>
        </div>
      )}
    </div>
  );
}
