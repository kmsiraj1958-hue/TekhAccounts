import { useEffect, useMemo, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';

type Product = {
  id: string;
  name: string;
  sku?: string | null;
  itemType: string;
  uom: string;
  avgCost: number;
  qtyOnHand: number;
};

type Bom = {
  id: string;
  productId: string;
  name?: string | null;
  product: Product;
  lines: Array<{
    id: string;
    componentId: string;
    quantity: number;
    uom: string;
    component: Product;
  }>;
};

type ProductionOrder = {
  id: string;
  number: string;
  productionDate: string;
  quantity: number;
  directCost: number;
  outsourcingCost: number;
  componentCost: number;
  totalCost: number;
  unitCost: number;
  status: string;
  product: Product;
  components: Array<{
    productId: string;
    quantity: number;
    unitCost: number;
    totalCost: number;
    product: Product;
  }>;
};

export default function ProductionPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [boms, setBoms] = useState<Bom[]>([]);
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [error, setError] = useState('');
  const [bomForm, setBomForm] = useState({
    productId: '',
    lines: [{ componentId: '', quantity: 1, uom: 'Unit' }],
  });
  const [prodForm, setProdForm] = useState({
    productId: '',
    productionDate: new Date().toISOString().slice(0, 10),
    quantity: 1,
    directCost: 0,
    outsourcingCost: 0,
    notes: '',
  });

  const inventory = useMemo(
    () => products.filter((p) => p.itemType === 'INVENTORY'),
    [products],
  );

  async function reload() {
    const [p, b, o] = await Promise.all([
      api<Product[]>('/products?all=1'),
      api<Bom[]>('/production/boms'),
      api<ProductionOrder[]>('/production/orders'),
    ]);
    setProducts(p);
    setBoms(b);
    setOrders(o);
  }

  useEffect(() => {
    reload().catch(console.error);
  }, []);

  async function saveBom(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/production/boms', {
        method: 'POST',
        body: JSON.stringify({
          productId: bomForm.productId,
          lines: bomForm.lines.filter((l) => l.componentId && l.quantity > 0),
        }),
      });
      setBomForm({ productId: '', lines: [{ componentId: '', quantity: 1, uom: 'Unit' }] });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'BOM save failed');
    }
  }

  async function createProduction(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/production/orders', {
        method: 'POST',
        body: JSON.stringify(prodForm),
      });
      setProdForm({
        productId: '',
        productionDate: new Date().toISOString().slice(0, 10),
        quantity: 1,
        directCost: 0,
        outsourcingCost: 0,
        notes: '',
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Production create failed');
    }
  }

  async function complete(id: string) {
    setError('');
    try {
      await api(`/production/orders/${id}/complete`, { method: 'POST' });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Complete failed');
    }
  }

  return (
    <div>
      <h1 className="page-title">Production (BOM)</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Simple assembly: consume component stock at weighted-average cost, receive finished goods at total production cost.
      </p>
      {error && <p className="error">{error}</p>}

      <form className="card form-grid" onSubmit={saveBom} style={{ margin: '1rem 0' }}>
        <h3 style={{ gridColumn: '1 / -1', margin: 0 }}>Bill of Materials</h3>
        <label>
          Finished Product
          <select
            value={bomForm.productId}
            onChange={(e) => setBomForm({ ...bomForm, productId: e.target.value })}
            required
          >
            <option value="">Select…</option>
            {inventory.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku ? `${p.sku} — ` : ''}
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {bomForm.lines.map((line, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: '0.5rem', gridColumn: '1 / -1' }}>
            <select
              value={line.componentId}
              onChange={(e) => {
                const lines = [...bomForm.lines];
                lines[i] = { ...lines[i], componentId: e.target.value };
                setBomForm({ ...bomForm, lines });
              }}
              required
            >
              <option value="">Component…</option>
              {inventory
                .filter((p) => p.id !== bomForm.productId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku ? `${p.sku} — ` : ''}
                    {p.name} (avg {formatMoney(p.avgCost)})
                  </option>
                ))}
            </select>
            <input
              type="number"
              min={0.0001}
              step="any"
              value={line.quantity}
              onChange={(e) => {
                const lines = [...bomForm.lines];
                lines[i] = { ...lines[i], quantity: Number(e.target.value) };
                setBomForm({ ...bomForm, lines });
              }}
            />
            <input
              value={line.uom}
              onChange={(e) => {
                const lines = [...bomForm.lines];
                lines[i] = { ...lines[i], uom: e.target.value };
                setBomForm({ ...bomForm, lines });
              }}
            />
          </div>
        ))}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            setBomForm({
              ...bomForm,
              lines: [...bomForm.lines, { componentId: '', quantity: 1, uom: 'Unit' }],
            })
          }
        >
          + Component
        </button>
        <button type="submit" className="btn btn-primary">
          Save BOM
        </button>
      </form>

      <div className="table-scroll" style={{ marginBottom: '1.5rem' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Finished Product</th>
              <th>Components (per FG unit)</th>
            </tr>
          </thead>
          <tbody>
            {boms.map((b) => (
              <tr key={b.id}>
                <td>
                  <strong>{b.product.sku || '—'}</strong> {b.product.name}
                </td>
                <td>
                  {b.lines
                    .map(
                      (l) =>
                        `${l.component.sku || l.component.name} × ${l.quantity} ${l.uom}`,
                    )
                    .join(' · ')}
                </td>
              </tr>
            ))}
            {!boms.length && (
              <tr>
                <td colSpan={2} className="muted">
                  No BOMs yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <form className="card form-grid" onSubmit={createProduction} style={{ margin: '1rem 0' }}>
        <h3 style={{ gridColumn: '1 / -1', margin: 0 }}>Production Order</h3>
        <label>
          Finished Product
          <select
            value={prodForm.productId}
            onChange={(e) => setProdForm({ ...prodForm, productId: e.target.value })}
            required
          >
            <option value="">Select…</option>
            {inventory.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku ? `${p.sku} — ` : ''}
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input
            type="date"
            value={prodForm.productionDate}
            onChange={(e) => setProdForm({ ...prodForm, productionDate: e.target.value })}
          />
        </label>
        <label>
          Qty Produced
          <input
            type="number"
            min={0.0001}
            step="any"
            value={prodForm.quantity}
            onChange={(e) => setProdForm({ ...prodForm, quantity: Number(e.target.value) })}
          />
        </label>
        <label>
          Direct Production Cost
          <input
            type="number"
            min={0}
            step="any"
            value={prodForm.directCost}
            onChange={(e) => setProdForm({ ...prodForm, directCost: Number(e.target.value) })}
          />
        </label>
        <label>
          Outsourcing / Subcontract Cost
          <input
            type="number"
            min={0}
            step="any"
            value={prodForm.outsourcingCost}
            onChange={(e) => setProdForm({ ...prodForm, outsourcingCost: Number(e.target.value) })}
          />
        </label>
        <label>
          Notes
          <input
            value={prodForm.notes}
            onChange={(e) => setProdForm({ ...prodForm, notes: e.target.value })}
          />
        </label>
        <button type="submit" className="btn btn-primary">
          Create Draft Order
        </button>
      </form>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Number</th>
              <th>Date</th>
              <th>Finished Product</th>
              <th>Qty</th>
              <th>Component Cost</th>
              <th>Direct</th>
              <th>Outsourcing</th>
              <th>Total / Unit</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>
                  <strong>{o.number}</strong>
                </td>
                <td>{formatDate(o.productionDate)}</td>
                <td>
                  {o.product.sku || '—'} {o.product.name}
                </td>
                <td>{o.quantity}</td>
                <td>{formatMoney(o.componentCost)}</td>
                <td>{formatMoney(o.directCost)}</td>
                <td>{formatMoney(o.outsourcingCost)}</td>
                <td>
                  {formatMoney(o.totalCost)}
                  <div className="muted" style={{ fontSize: '0.8rem' }}>
                    @ {formatMoney(o.unitCost)}
                  </div>
                </td>
                <td>
                  <span className={`badge badge-${o.status === 'COMPLETED' ? 'PAID' : o.status}`}>
                    {o.status}
                  </span>
                </td>
                <td>
                  {o.status === 'DRAFT' && (
                    <button type="button" className="btn btn-sm btn-teal" onClick={() => complete(o.id)}>
                      Complete
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!orders.length && (
              <tr>
                <td colSpan={10} className="muted">
                  No production orders yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
