import { useEffect, useState } from 'react';
import { api } from '../api/client';

export default function SettingsPage() {
  const [company, setCompany] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => { api<Record<string, string>>('/company').then(setCompany).catch(console.error); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const updated = await api<Record<string, string>>('/company', { method: 'PATCH', body: JSON.stringify(company) });
    setCompany(updated);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  const fields = ['name', 'legalName', 'ntn', 'strn', 'address', 'city', 'phone', 'email', 'website', 'bankName', 'bankAccount', 'bankIban', 'paymentTerms', 'invoiceFooter', 'primaryColor', 'accentColor'];

  return (
    <div>
      <h1 className="page-title">Company Settings</h1>
      <p style={{ color: 'var(--text-muted)', marginBottom: '1rem' }}>Invoice branding & company details (Odoo-style)</p>
      <form className="card form-grid" onSubmit={save} style={{ maxWidth: 560 }}>
        {fields.map((f) => (
          <label key={f}>{f.replace(/([A-Z])/g, ' $1')}
            <input value={company[f] || ''} onChange={(e) => setCompany({ ...company, [f]: e.target.value })} />
          </label>
        ))}
        <button type="submit" className="btn btn-primary">{saved ? 'Saved ✓' : 'Save Settings'}</button>
      </form>
    </div>
  );
}
