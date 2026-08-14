import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import AttachmentsPanel from '../components/AttachmentsPanel';

type Partner = { id: string; name: string; type: string; email?: string; phone?: string };

export default function PartnersPage() {
  const [params] = useSearchParams();
  const filter = params.get('type');
  const [partners, setPartners] = useState<Partner[]>([]);
  const [form, setForm] = useState({ name: '', type: filter === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', email: '', phone: '' });
  const [selectedId, setSelectedId] = useState('');

  useEffect(() => {
    api<Partner[]>('/partners').then(setPartners).catch(console.error);
  }, []);

  useEffect(() => {
    if (filter === 'VENDOR' || filter === 'CUSTOMER') {
      setForm((prev) => ({ ...prev, type: filter }));
    }
  }, [filter]);

  const visible = useMemo(() => {
    if (filter === 'CUSTOMER') return partners.filter((p) => p.type === 'CUSTOMER' || p.type === 'BOTH');
    if (filter === 'VENDOR') return partners.filter((p) => p.type === 'VENDOR' || p.type === 'BOTH');
    return partners;
  }, [partners, filter]);

  const title = filter === 'VENDOR' ? 'Vendors' : filter === 'CUSTOMER' ? 'Customers' : 'Customers & Vendors';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await api('/partners', { method: 'POST', body: JSON.stringify(form) });
    setPartners(await api('/partners'));
    setForm({ name: '', type: filter === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', email: '', phone: '' });
  }

  return (
    <div>
      <h1 className="page-title">{title}</h1>
      <p className="hint">Click a record to upload, scan, or take a live camera photo of KYC or contract files.</p>
      <form className="card form-grid" onSubmit={submit} style={{ margin: '1rem 0' }}>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>Type<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          <option value="CUSTOMER">Customer</option><option value="VENDOR">Vendor</option><option value="BOTH">Both</option>
        </select></label>
        <button type="submit" className="btn btn-primary">Add {filter === 'VENDOR' ? 'Vendor' : 'Customer'}</button>
      </form>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Name</th><th>Type</th><th>Email</th><th>Phone</th></tr></thead>
          <tbody>
            {visible.map((p) => (
              <tr key={p.id} onClick={() => setSelectedId(p.id)} style={{ cursor: 'pointer', background: selectedId === p.id ? '#f4f2f5' : undefined }}>
                <td>{p.name}</td>
                <td>{p.type}</td>
                <td>{p.email}</td>
                <td>{p.phone}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selectedId && (
        <div style={{ marginTop: '1rem' }}>
          <AttachmentsPanel entityType="partner" entityId={selectedId} title="Capture for partner" />
        </div>
      )}
    </div>
  );
}
