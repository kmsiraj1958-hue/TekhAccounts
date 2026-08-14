import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatMoney, formatDate } from '../api/client';
import AttachmentsPanel from '../components/AttachmentsPanel';
import AttachCaptureButton from '../components/AttachCaptureButton';

type Partner = { id: string; name: string; type: string };
type Product = { id: string; name: string; salePrice: number; avgCost: number; itemType: string };

function billDue(b: { total: number; amountPaid: number; landedCost?: number }) {
  return Math.round((b.total + (b.landedCost || 0) - b.amountPaid) * 100) / 100;
}

export default function CreditNotesPage() {
  const [params] = useSearchParams();
  const typeParam = params.get('type');
  const defaultType = typeParam === 'PURCHASE_RETURN' ? 'PURCHASE_RETURN' : 'SALES_RETURN';
  const [notes, setNotes] = useState<Array<{
    id: string; number: string; noteDate: string; type: string; status: string; total: number; restock: boolean; partner: { name: string };
  }>>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [form, setForm] = useState({
    partnerId: '',
    type: defaultType,
    noteDate: new Date().toISOString().slice(0, 10),
    restock: true,
    invoiceId: '',
    billId: '',
    productId: '',
    description: '',
    quantity: 1,
    unitPrice: 0,
    unitCost: 0,
    taxRate: 0,
  });
  const [invoices, setInvoices] = useState<Array<{ id: string; number: string; partnerId: string; status: string; total: number; amountPaid: number }>>([]);
  const [bills, setBills] = useState<Array<{ id: string; number: string; partnerId: string; status: string; total: number; amountPaid: number; landedCost?: number }>>([]);

  async function load() {
    setNotes(await api('/credit-notes'));
  }

  useEffect(() => {
    load().catch(console.error);
    api<Partner[]>('/partners').then(setPartners).catch(console.error);
    api<Product[]>('/products?all=1').then(setProducts).catch(console.error);
    api('/invoices').then(setInvoices).catch(console.error);
    api('/bills').then(setBills).catch(console.error);
  }, []);

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      type: defaultType,
      partnerId: '',
      invoiceId: '',
      billId: '',
    }));
  }, [defaultType]);

  const isPurchase = form.type === 'PURCHASE_RETURN';
  const title = typeParam === 'PURCHASE_RETURN'
    ? 'Purchase Returns / Vendor Credits'
    : typeParam === 'SALES_RETURN'
      ? 'Sales Credit Notes / Returns'
      : 'Credit Notes / Returns';

  async function post(id: string) {
    await api(`/credit-notes/${id}/post`, { method: 'POST' });
    await load();
  }

  async function reverse(id: string) {
    const reason = window.prompt('Reversal reason (required)');
    if (!reason?.trim()) return;
    await api(`/credit-notes/${id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
    await load();
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    await api('/credit-notes', {
      method: 'POST',
      body: JSON.stringify({
        partnerId: form.partnerId,
        type: form.type,
        noteDate: form.noteDate,
        restock: form.type === 'SALES_RETURN' ? form.restock : false,
        invoiceId: form.type === 'SALES_RETURN' ? form.invoiceId : undefined,
        billId: form.type === 'PURCHASE_RETURN' ? form.billId : undefined,
        lines: [
          {
            productId: form.productId || undefined,
            description: form.description || (isPurchase ? 'Purchase return' : 'Sales credit'),
            quantity: form.quantity,
            unitPrice: form.unitPrice,
            unitCost: form.unitCost,
            taxRate: form.taxRate,
          },
        ],
      }),
    });
    setShowForm(false);
    await load();
  }

  function onProduct(id: string) {
    const p = products.find((x) => x.id === id);
    setForm({
      ...form,
      productId: id,
      description: p?.name || form.description,
      unitPrice: form.type === 'SALES_RETURN' ? (p?.salePrice ?? 0) : (p?.avgCost ?? 0),
      unitCost: p?.avgCost ?? 0,
    });
  }

  const filteredPartners = partners.filter((p) =>
    form.type === 'SALES_RETURN'
      ? p.type === 'CUSTOMER' || p.type === 'BOTH'
      : p.type === 'VENDOR' || p.type === 'BOTH',
  );

  const visibleNotes = useMemo(() => {
    if (typeParam === 'SALES_RETURN' || typeParam === 'PURCHASE_RETURN') {
      return notes.filter((n) => n.type === typeParam);
    }
    return notes;
  }, [notes, typeParam]);

  function typeLabel(t: string) {
    return t === 'PURCHASE_RETURN' ? 'Purchase return / vendor credit' : 'Sales credit note / return';
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h1 className="page-title">{title}</h1>
        <button type="button" className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          {showForm ? 'Cancel' : isPurchase ? '+ New Purchase Return' : '+ New Sales Credit Note'}
        </button>
      </div>
      <p className="hint">
        {isPurchase
          ? 'Must link to a posted vendor bill. Inventory items reduce stock at weighted-average cost. Click a document to attach files.'
          : 'Must link to a posted customer invoice. Inventory items can be restocked. Click a document to attach files.'}
      </p>
      {showForm && (
        <form className="card form-grid" onSubmit={create} style={{ margin: '1rem 0' }}>
          {!typeParam && (
            <label>Type
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, partnerId: '', invoiceId: '', billId: '' })}>
                <option value="SALES_RETURN">Sales Credit Note / Return</option>
                <option value="PURCHASE_RETURN">Purchase Return / Vendor Credit</option>
              </select>
            </label>
          )}
          <label>{isPurchase ? 'Vendor' : 'Customer'}
            <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })} required>
              <option value="">Select…</option>
              {filteredPartners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Date<input type="date" value={form.noteDate} onChange={(e) => setForm({ ...form, noteDate: e.target.value })} /></label>
          {form.type === 'SALES_RETURN' && (
            <label>Source invoice
              <select value={form.invoiceId} onChange={(e) => setForm({ ...form, invoiceId: e.target.value })} required>
                <option value="">Select posted invoice…</option>
                {invoices.filter((i) => i.partnerId === form.partnerId && (i.status === 'POSTED' || i.status === 'PAID')).map((i) => (
                  <option key={i.id} value={i.id}>{i.number} (due {Math.round((i.total - i.amountPaid) * 100) / 100})</option>
                ))}
              </select>
            </label>
          )}
          {form.type === 'PURCHASE_RETURN' && (
            <label>Source vendor bill
              <select value={form.billId} onChange={(e) => setForm({ ...form, billId: e.target.value })} required>
                <option value="">Select posted bill…</option>
                {bills.filter((b) => b.partnerId === form.partnerId && (b.status === 'POSTED' || b.status === 'PAID')).map((b) => (
                  <option key={b.id} value={b.id}>{b.number} (due {billDue(b)})</option>
                ))}
              </select>
            </label>
          )}
          <label>Product
            <select value={form.productId} onChange={(e) => onProduct(e.target.value)}>
              <option value="">(none)</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.itemType})</option>)}
            </select>
          </label>
          <label>Description<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required /></label>
          <label>Qty<input type="number" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} /></label>
          <label>Unit price<input type="number" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: Number(e.target.value) })} /></label>
          <label>Tax %<input type="number" min={0} value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })} /></label>
          {form.type === 'SALES_RETURN' && (
            <>
              <label>Unit cost (restock)<input type="number" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: Number(e.target.value) })} /></label>
              <label>Restock usable inventory?
                <select value={form.restock ? '1' : '0'} onChange={(e) => setForm({ ...form, restock: e.target.value === '1' })}>
                  <option value="1">Yes — return to stock</option>
                  <option value="0">No — damaged / non-resalable</option>
                </select>
              </label>
            </>
          )}
          <button type="submit" className="btn btn-teal">Create Draft</button>
        </form>
      )}
      <div className="table-wrap" style={{ marginTop: '1rem' }}>
        <table className="data-table">
          <thead><tr><th>Number</th><th>Type</th><th>Partner</th><th>Date</th><th>Status</th><th>Total</th><th /></tr></thead>
          <tbody>
            {visibleNotes.map((n) => (
              <tr key={n.id} onClick={() => setSelectedId(n.id)} style={{ cursor: 'pointer', background: selectedId === n.id ? '#f4f2f5' : undefined }}>
                <td>{n.number}</td>
                <td>{typeLabel(n.type)}</td>
                <td>{n.partner.name}</td>
                <td>{formatDate(n.noteDate)}</td>
                <td><span className={`badge badge-${n.status}`}>{n.status}</span></td>
                <td>{formatMoney(n.total)}</td>
                <td>
                  {n.status === 'DRAFT' && <button type="button" className="btn btn-sm btn-teal" onClick={() => post(n.id)}>Post</button>}
                  {n.status === 'POSTED' && <button type="button" className="btn btn-sm" onClick={() => reverse(n.id)}>Reverse</button>}
                  <AttachCaptureButton entityType="creditNote" entityId={n.id} label="Attach" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selectedId && (
        <div style={{ marginTop: '1rem' }}>
          <AttachmentsPanel entityType="creditNote" entityId={selectedId} title="Capture for credit note" />
        </div>
      )}
    </div>
  );
}
