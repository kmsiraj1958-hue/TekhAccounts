import { useEffect, useState } from 'react';
import { api } from '../api/client';

export default function PartnersPage() {
  const [partners, setPartners] = useState<Array<{ id: string; name: string; type: string; email?: string; phone?: string }>>([]);
  const [form, setForm] = useState({ name: '', type: 'CUSTOMER', email: '', phone: '' });

  useEffect(() => { api('/partners').then(setPartners).catch(console.error); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await api('/partners', { method: 'POST', body: JSON.stringify(form) });
    setPartners(await api('/partners'));
    setForm({ name: '', type: 'CUSTOMER', email: '', phone: '' });
  }

  return (
    <div>
      <h1 className="page-title">Customers & Vendors</h1>
      <form className="card form-grid" onSubmit={submit} style={{ margin: '1rem 0' }}>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>Type<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          <option value="CUSTOMER">Customer</option><option value="VENDOR">Vendor</option><option value="BOTH">Both</option>
        </select></label>
        <button type="submit" className="btn btn-primary">Add Partner</button>
      </form>
      <table className="data-table">
        <thead><tr><th>Name</th><th>Type</th><th>Email</th><th>Phone</th></tr></thead>
        <tbody>{partners.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.type}</td><td>{p.email}</td><td>{p.phone}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
