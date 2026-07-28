import { useEffect, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';

export default function PaymentsPage() {
  const [payments, setPayments] = useState<Array<{ id: string; type: string; amount: number; date: string; method: string; partner: { name: string } }>>([]);
  const [partners, setPartners] = useState<Array<{ id: string; name: string }>>([]);
  const [form, setForm] = useState({ partnerId: '', type: 'INBOUND', amount: '', date: new Date().toISOString().slice(0, 10), method: 'bank', reference: '' });

  useEffect(() => {
    api('/payments').then(setPayments).catch(console.error);
    api('/partners').then(setPartners).catch(console.error);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await api('/payments', { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount) }) });
    setPayments(await api('/payments'));
    setForm({ ...form, amount: '', reference: '' });
  }

  return (
    <div>
      <h1 className="page-title">Payments</h1>
      <form className="card form-grid" onSubmit={submit} style={{ marginTop: '1rem', marginBottom: '1.5rem' }}>
        <label>Partner<select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })} required>
          <option value="">Select</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label>Type<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          <option value="INBOUND">Customer Payment</option><option value="OUTBOUND">Vendor Payment</option>
        </select></label>
        <label>Amount<input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></label>
        <label>Date<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
        <button type="submit" className="btn btn-primary">Register Payment</button>
      </form>
      <table className="data-table">
        <thead><tr><th>Date</th><th>Partner</th><th>Type</th><th>Amount</th><th>Method</th></tr></thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}><td>{formatDate(p.date)}</td><td>{p.partner.name}</td><td>{p.type}</td><td>{formatMoney(p.amount)}</td><td>{p.method}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
