import { useEffect, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';

type Product = { id: string; name: string; sku?: string | null; itemType: string; avgCost: number; qtyOnHand: number };
type Adjustment = {
  id: string;
  number: string;
  adjustmentDate: string;
  quantity: number;
  unitCost: number;
  totalValue: number;
  reason: string;
  notes?: string | null;
  status: string;
  createdBy?: string | null;
  product: { name: string; sku?: string | null };
};

export default function InventoryAdjustmentsPage() {
  const [rows, setRows] = useState<Adjustment[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    productId: '',
    adjustmentDate: new Date().toISOString().slice(0, 10),
    direction: 'IN',
    quantity: 1,
    unitCost: 0,
    reason: '',
    notes: '',
  });

  async function load() {
    setRows(await api('/inventory-adjustments'));
    setProducts((await api<Product[]>('/products?all=1')).filter((p) => p.itemType === 'INVENTORY'));
  }

  useEffect(() => { load().catch(console.error); }, []);

  const selected = products.find((p) => p.id === form.productId);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const qty = Number(form.quantity);
    if (qty <= 0) {
      setError('Enter a positive quantity and choose increase or decrease');
      return;
    }
    try {
      await api('/inventory-adjustments', {
        method: 'POST',
        body: JSON.stringify({
          productId: form.productId,
          adjustmentDate: form.adjustmentDate,
          quantity: form.direction === 'OUT' ? -qty : qty,
          unitCost: form.direction === 'IN' ? form.unitCost : undefined,
          reason: form.reason,
          notes: form.notes || undefined,
        }),
      });
      setForm({ ...form, quantity: 1, reason: '', notes: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  return (
    <div>
      <h1 className="page-title">Inventory Adjustment</h1>
      <p className="hint">
        Count write-on / write-off only. Uses weighted-average cost. Positive adjustments debit Inventory (1400) and credit Inventory Adjustments (5250). Negative adjustments debit 5250 and credit 1400. This is not a warehouse transfer.
      </p>
      {error && <p className="error">{error}</p>}
      <form className="card form-grid" onSubmit={create} style={{ margin: '1rem 0' }}>
        <label>Product
          <select
            value={form.productId}
            onChange={(e) => {
              const p = products.find((x) => x.id === e.target.value);
              setForm({ ...form, productId: e.target.value, unitCost: p?.avgCost || 0 });
            }}
            required
          >
            <option value="">Select inventory item…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.sku ? `${p.sku} — ` : ''}{p.name} (on hand {p.qtyOnHand})</option>
            ))}
          </select>
        </label>
        <label>Date<input type="date" value={form.adjustmentDate} onChange={(e) => setForm({ ...form, adjustmentDate: e.target.value })} required /></label>
        <label>Direction
          <select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })}>
            <option value="IN">Increase stock (+)</option>
            <option value="OUT">Decrease stock (−)</option>
          </select>
        </label>
        <label>Quantity<input type="number" min={0.01} step="0.01" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} required /></label>
        {form.direction === 'IN' && (
          <label>Unit cost (WAC default)
            <input type="number" min={0} step="0.01" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: Number(e.target.value) })} />
          </label>
        )}
        <label>Reason<input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} required placeholder="Count variance, damage, found stock…" /></label>
        <label>Notes<input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        {selected && (
          <p className="hint" style={{ gridColumn: '1 / -1' }}>
            Current stock {selected.qtyOnHand} @ avg cost {formatMoney(selected.avgCost)}. Negative adjustments cannot take stock below zero.
          </p>
        )}
        <button type="submit" className="btn btn-teal">Create Draft</button>
      </form>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Number</th><th>Date</th><th>Product</th><th>Qty</th><th>Unit cost</th><th>Value</th><th>Reason</th><th>Status</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.number}</td>
                <td>{formatDate(r.adjustmentDate)}</td>
                <td>{r.product.sku ? `${r.product.sku} — ` : ''}{r.product.name}</td>
                <td>{r.quantity}</td>
                <td>{formatMoney(r.unitCost)}</td>
                <td>{formatMoney(r.totalValue)}</td>
                <td>{r.reason}</td>
                <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
                <td>
                  {r.status === 'DRAFT' && (
                    <button
                      type="button"
                      className="btn btn-sm btn-teal"
                      onClick={async () => {
                        try {
                          await api(`/inventory-adjustments/${r.id}/post`, { method: 'POST' });
                          await load();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Post failed');
                        }
                      }}
                    >
                      Post
                    </button>
                  )}
                  {r.status === 'POSTED' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        const reason = window.prompt('Reversal reason (required)');
                        if (!reason?.trim()) return;
                        try {
                          await api(`/inventory-adjustments/${r.id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
                          await load();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Reverse failed');
                        }
                      }}
                    >
                      Reverse
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
