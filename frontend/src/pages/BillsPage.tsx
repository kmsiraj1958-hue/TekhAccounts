import { useEffect, useMemo, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';
import AttachmentsPanel from '../components/AttachmentsPanel';
import AttachCaptureButton from '../components/AttachCaptureButton';
import { PAYMENT_TERM_OPTIONS, calculateDueDateInput } from '../lib/paymentTerms';

type Partner = { id: string; name: string; type: string };
type Product = { id: string; name: string; purchasePrice: number; taxRate: number; itemType: string };
type Line = { productId: string; description: string; quantity: number; unitPrice: number; taxRate: number };
type Bill = {
  id: string; number: string; billDate: string; dueDate?: string | null; status: string; total: number;
  taxAmount?: number; subtotal?: number; amountPaid?: number; landedCost?: number; notes?: string | null;
  reference?: string | null; partner: { name: string };
};

const emptyLine = (): Line => ({ productId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 });

function lineNet(l: Line) {
  return Math.round(l.quantity * l.unitPrice * 100) / 100;
}
function lineTax(l: Line) {
  return Math.round(lineNet(l) * (l.taxRate / 100) * 100) / 100;
}

export default function BillsPage() {
  const [bills, setBills] = useState<Bill[]>([]);
  const [vendors, setVendors] = useState<Partner[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    partnerId: '',
    billDate: new Date().toISOString().slice(0, 10),
    paymentTerm: 'NET_30',
    dueDate: '',
    reference: '',
    notes: '',
    landedCost: 0,
    lines: [emptyLine()],
  });

  async function load() {
    setBills(await api('/bills'));
  }

  useEffect(() => {
    load().catch(console.error);
    api<Partner[]>('/partners').then((p) => setVendors(p.filter((x) => x.type === 'VENDOR' || x.type === 'BOTH'))).catch(console.error);
    api<Product[]>('/products?all=1').then(setProducts).catch(console.error);
  }, []);

  useEffect(() => {
    if (form.paymentTerm === 'CUSTOM') return;
    const { dueDate } = calculateDueDateInput(form.billDate, form.paymentTerm);
    setForm((prev) => (prev.dueDate === dueDate ? prev : { ...prev, dueDate }));
  }, [form.billDate, form.paymentTerm]);

  const totals = useMemo(() => {
    const subtotal = Math.round(form.lines.reduce((s, l) => s + lineNet(l), 0) * 100) / 100;
    const taxAmount = Math.round(form.lines.reduce((s, l) => s + lineTax(l), 0) * 100) / 100;
    return { subtotal, taxAmount, total: Math.round((subtotal + taxAmount) * 100) / 100 };
  }, [form.lines]);

  async function postBill(id: string) {
    await api(`/bills/${id}/post`, { method: 'POST' });
    await load();
  }

  async function reverseBill(id: string) {
    const reason = window.prompt('Reversal reason (required)');
    if (!reason?.trim()) return;
    await api(`/bills/${id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
    await load();
  }

  async function createBill(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const lines = form.lines.filter((l) => l.description.trim());
    if (!lines.length) {
      setError('Add at least one line');
      return;
    }
    try {
      await api('/bills', {
        method: 'POST',
        body: JSON.stringify({
          partnerId: form.partnerId,
          billDate: form.billDate,
          dueDate: form.dueDate || undefined,
          reference: form.reference || undefined,
          notes: form.notes || undefined,
          landedCost: form.landedCost,
          lines: lines.map((l) => ({
            productId: l.productId || undefined,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRate: l.taxRate,
          })),
        }),
      });
      setShowForm(false);
      setForm({
        partnerId: '',
        billDate: new Date().toISOString().slice(0, 10),
        paymentTerm: 'NET_30',
        dueDate: '',
        reference: '',
        notes: '',
        landedCost: 0,
        lines: [emptyLine()],
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  function setLine(i: number, patch: Partial<Line>) {
    const lines = [...form.lines];
    lines[i] = { ...lines[i], ...patch };
    setForm({ ...form, lines });
  }

  function onProduct(i: number, id: string) {
    const p = products.find((x) => x.id === id);
    setLine(i, {
      productId: id,
      description: p?.name || form.lines[i].description,
      unitPrice: p?.purchasePrice ?? form.lines[i].unitPrice,
      taxRate: p?.taxRate ?? form.lines[i].taxRate,
    });
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h1 className="page-title">Vendor Bills</h1>
        <button type="button" className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          {showForm ? 'Cancel' : '+ New Vendor Bill'}
        </button>
      </div>
      <p className="hint">
        Inventory items increase stock on post. Services and non-inventory lines post to expense. Click a bill to attach supporting documents.
      </p>
      {error && <p className="error">{error}</p>}
      {showForm && (
        <form className="card" onSubmit={createBill} style={{ margin: '1rem 0' }}>
          <div className="form-grid">
            <label>Vendor
              <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })} required>
                <option value="">Select…</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label>Bill date<input type="date" value={form.billDate} onChange={(e) => setForm({ ...form, billDate: e.target.value })} required /></label>
            <label>Payment terms
              <select value={form.paymentTerm} onChange={(e) => setForm({ ...form, paymentTerm: e.target.value })}>
                {PAYMENT_TERM_OPTIONS.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </label>
            <label>Due date
              <input
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value, paymentTerm: 'CUSTOM' })}
                required
              />
            </label>
            <label>Vendor reference<input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
            <label>Landed cost (freight/duty)<input type="number" min={0} step="0.01" value={form.landedCost} onChange={(e) => setForm({ ...form, landedCost: Number(e.target.value) })} /></label>
            <label style={{ gridColumn: '1 / -1' }}>Notes<input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          </div>
          <div className="table-wrap" style={{ marginTop: '1rem' }}>
            <table className="data-table line-editor">
              <thead>
                <tr>
                  <th>Product / type</th>
                  <th>Description</th>
                  <th>Qty</th>
                  <th>Unit price</th>
                  <th>Tax %</th>
                  <th className="num">Net</th>
                  <th className="num">Tax</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {form.lines.map((line, i) => {
                  const p = products.find((x) => x.id === line.productId);
                  return (
                    <tr key={i}>
                      <td>
                        <select value={line.productId} onChange={(e) => onProduct(i, e.target.value)}>
                          <option value="">Expense / no product</option>
                          {products.map((prod) => (
                            <option key={prod.id} value={prod.id}>
                              {prod.name} ({prod.itemType === 'INVENTORY' ? 'Inventory' : prod.itemType === 'SERVICE' ? 'Service' : 'Non-inventory'})
                            </option>
                          ))}
                        </select>
                        <div className="muted" style={{ fontSize: '0.75rem' }}>
                          {p ? (p.itemType === 'INVENTORY' ? 'Posts to inventory' : 'Posts to expense') : 'Expense line'}
                        </div>
                      </td>
                      <td>
                        <input value={line.description} onChange={(e) => setLine(i, { description: e.target.value })} required />
                      </td>
                      <td>
                        <input type="number" min={0.01} step="0.01" value={line.quantity} onChange={(e) => setLine(i, { quantity: Number(e.target.value) })} required />
                      </td>
                      <td>
                        <input type="number" min={0} step="0.01" value={line.unitPrice} onChange={(e) => setLine(i, { unitPrice: Number(e.target.value) })} required />
                      </td>
                      <td>
                        <input type="number" min={0} step="0.01" value={line.taxRate} onChange={(e) => setLine(i, { taxRate: Number(e.target.value) })} />
                      </td>
                      <td className="num">{formatMoney(lineNet(line))}</td>
                      <td className="num">{formatMoney(lineTax(line))}</td>
                      <td>
                        {form.lines.length > 1 && (
                          <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, lines: form.lines.filter((_, idx) => idx !== i) })}>Remove</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.75rem' }}>
            <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}>+ Line</button>
            <div className="hint" style={{ margin: 0 }}>
              Subtotal {formatMoney(totals.subtotal)} · Tax {formatMoney(totals.taxAmount)} · Total {formatMoney(totals.total)}
              {form.landedCost > 0 ? ` · Payable ${formatMoney(totals.total + form.landedCost)}` : ''}
            </div>
            <button type="submit" className="btn btn-teal">Create Draft</button>
          </div>
        </form>
      )}
      <div className="table-wrap" style={{ marginTop: '1rem' }}>
        <table className="data-table">
          <thead><tr><th>Number</th><th>Vendor</th><th>Date</th><th>Due</th><th>Status</th><th>Total</th><th /></tr></thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id} onClick={() => setSelectedId(b.id)} style={{ cursor: 'pointer', background: selectedId === b.id ? '#f4f2f5' : undefined }}>
                <td>{b.number}</td>
                <td>{b.partner.name}</td>
                <td>{formatDate(b.billDate)}</td>
                <td>{b.dueDate ? formatDate(b.dueDate) : '—'}</td>
                <td><span className={`badge badge-${b.status}`}>{b.status}</span></td>
                <td>{formatMoney(b.total)}</td>
                <td>
                  {b.status === 'DRAFT' && <button type="button" className="btn btn-sm btn-teal" onClick={() => postBill(b.id)}>Post</button>}
                  {(b.status === 'POSTED' || b.status === 'PAID') && !(b.amountPaid && b.amountPaid > 0.01) && (
                    <button type="button" className="btn btn-sm" onClick={() => reverseBill(b.id)}>Reverse</button>
                  )}
                  <AttachCaptureButton entityType="bill" entityId={b.id} label="Attach" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selectedId && (
        <div style={{ marginTop: '1rem' }}>
          <AttachmentsPanel entityType="bill" entityId={selectedId} title="Capture for bill" />
        </div>
      )}
    </div>
  );
}
