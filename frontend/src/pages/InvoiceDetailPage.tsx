import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatMoney } from '../api/client';
import InvoiceDocument from '../components/InvoiceDocument';

interface InvoiceDetail {
  id: string;
  number: string;
  invoiceDate: string;
  dueDate?: string | null;
  status: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  amountPaid: number;
  notes?: string | null;
  terms?: string | null;
  partner: { id: string; name: string; address?: string; ntnCnic?: string; city?: string };
  company: Record<string, unknown>;
  lines: Array<{ description: string; quantity: number; unitPrice: number; taxRate: number; taxAmount: number; lineTotal: number }>;
}

export default function InvoiceDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [partners, setPartners] = useState<Array<{ id: string; name: string }>>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; salePrice: number; taxRate: number }>>([]);
  const [form, setForm] = useState({
    partnerId: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: '',
    notes: '',
    lines: [{ description: '', quantity: 1, unitPrice: 0, taxRate: 0 }],
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isNew && id) {
      api<InvoiceDetail>(`/invoices/${id}`).then(setInvoice).catch(console.error);
    }
    api<Array<{ id: string; name: string }>>('/partners').then(setPartners).catch(console.error);
    api<Array<{ id: string; name: string; salePrice: number; taxRate: number }>>('/products').then(setProducts).catch(console.error);
  }, [id, isNew]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const inv = await api<InvoiceDetail>('/invoices', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          dueDate: form.dueDate || undefined,
          lines: form.lines.filter((l) => l.description),
        }),
      });
      navigate(`/invoices/${inv.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setLoading(false);
    }
  }

  async function postInvoice() {
    if (!invoice) return;
    await api(`/invoices/${invoice.id}/post`, { method: 'POST' });
    const updated = await api<InvoiceDetail>(`/invoices/${invoice.id}`);
    setInvoice(updated);
  }

  if (isNew) {
    return (
      <div>
        <div className="toolbar">
          <h1 className="page-title">New Invoice</h1>
          <Link to="/invoices" className="btn">Back</Link>
        </div>
        {error && <p className="error">{error}</p>}
        <form className="card form-grid" onSubmit={handleCreate} style={{ maxWidth: 720 }}>
          <label>Customer
            <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })} required>
              <option value="">Select customer</option>
              {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Invoice Date<input type="date" value={form.invoiceDate} onChange={(e) => setForm({ ...form, invoiceDate: e.target.value })} /></label>
          <label>Due Date<input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></label>
          {form.lines.map((line, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '0.5rem' }}>
              <input placeholder="Description" value={line.description} onChange={(e) => {
                const lines = [...form.lines];
                lines[i] = { ...lines[i], description: e.target.value };
                setForm({ ...form, lines });
              }} required />
              <input type="number" placeholder="Qty" value={line.quantity} onChange={(e) => {
                const lines = [...form.lines];
                lines[i] = { ...lines[i], quantity: Number(e.target.value) };
                setForm({ ...form, lines });
              }} />
              <input type="number" placeholder="Price" value={line.unitPrice} onChange={(e) => {
                const lines = [...form.lines];
                lines[i] = { ...lines[i], unitPrice: Number(e.target.value) };
                setForm({ ...form, lines });
              }} />
              <select value={products.find((p) => p.name === line.description)?.id || ''} onChange={(e) => {
                const prod = products.find((p) => p.id === e.target.value);
                if (!prod) return;
                const lines = [...form.lines];
                lines[i] = { description: prod.name, quantity: 1, unitPrice: prod.salePrice, taxRate: prod.taxRate };
                setForm({ ...form, lines });
              }}>
                <option value="">Product…</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          ))}
          <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, lines: [...form.lines, { description: '', quantity: 1, unitPrice: 0, taxRate: 0 }] })}>+ Line</button>
          <button type="submit" className="btn btn-primary" disabled={loading}>{loading ? 'Saving…' : 'Create Invoice'}</button>
        </form>
      </div>
    );
  }

  if (!invoice) return <p>Loading…</p>;

  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{invoice.number}</h1>
          <span className={`badge badge-${invoice.status}`}>{invoice.status}</span>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {invoice.status === 'DRAFT' && (
            <button type="button" className="btn btn-teal" onClick={postInvoice}>Confirm / Post</button>
          )}
          <a href={`/api/invoices/${invoice.id}/pdf`} target="_blank" rel="noreferrer" className="btn btn-primary">Download PDF</a>
          <Link to="/invoices" className="btn">Back</Link>
        </div>
      </div>

      <div className="invoice-layout">
        <InvoiceDocument
          number={invoice.number}
          invoiceDate={invoice.invoiceDate}
          dueDate={invoice.dueDate}
          status={invoice.status}
          subtotal={invoice.subtotal}
          taxAmount={invoice.taxAmount}
          total={invoice.total}
          amountPaid={invoice.amountPaid}
          notes={invoice.notes}
          terms={invoice.terms}
          partner={invoice.partner}
          company={invoice.company as never}
          lines={invoice.lines}
        />
        <div className="card">
          <h3 style={{ marginBottom: '0.75rem' }}>Summary</h3>
          <p><strong>Customer:</strong> {invoice.partner.name}</p>
          <p><strong>Total:</strong> {formatMoney(invoice.total)}</p>
          <p><strong>Paid:</strong> {formatMoney(invoice.amountPaid)}</p>
          <p><strong>Due:</strong> {formatMoney(invoice.total - invoice.amountPaid)}</p>
          {invoice.status === 'POSTED' && (
            <Link to="/payments" className="btn btn-teal btn-sm" style={{ marginTop: '1rem' }}>Register Payment</Link>
          )}
        </div>
      </div>
    </div>
  );
}
