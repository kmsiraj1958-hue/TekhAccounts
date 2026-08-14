import { useEffect, useState } from 'react';
import { api, formatMoney } from '../api/client';

type Product = {
  id: string;
  name: string;
  sku?: string | null;
  itemType: string;
  uom: string;
  salePrice: number;
  purchasePrice: number;
  avgCost: number;
  qtyOnHand: number;
  inventoryValue: number;
  reorderLevel: number;
  taxRate: number;
  active: boolean;
};

const emptyForm = {
  name: '',
  sku: '',
  itemType: 'SERVICE',
  uom: 'Unit',
  salePrice: 0,
  purchasePrice: 0,
  minSalePrice: 0,
  taxRate: 0,
  reorderLevel: 0,
  openingQty: 0,
  openingValue: 0,
};

function unitGrossProfit(p: Product) {
  if (p.itemType !== 'INVENTORY') return null;
  return Math.round((p.salePrice - p.avgCost) * 100) / 100;
}

function unitMarginPct(p: Product) {
  if (p.itemType !== 'INVENTORY' || p.salePrice <= 0) return null;
  return Math.round(((p.salePrice - p.avgCost) / p.salePrice) * 10000) / 100;
}

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    api<Product[]>('/products?all=1').then(setProducts).catch(console.error);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await api('/products', { method: 'POST', body: JSON.stringify(form) });
    setProducts(await api('/products?all=1'));
    setForm(emptyForm);
  }

  return (
    <div>
      <h1 className="page-title">Products & Services</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Selling price and inventory cost are independent. Inventory COGS uses perpetual weighted-average cost, never selling price.
      </p>
      <form className="card form-grid" onSubmit={submit} style={{ margin: '1rem 0' }}>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>SKU / Item Code<input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></label>
        <label>Type
          <select value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value })}>
            <option value="INVENTORY">Inventory Item</option>
            <option value="SERVICE">Service</option>
            <option value="NON_INVENTORY">Non-Inventory Item</option>
          </select>
        </label>
        <label>UoM<input value={form.uom} onChange={(e) => setForm({ ...form, uom: e.target.value })} /></label>
        <label>Last / Std Purchase Price<input type="number" value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: Number(e.target.value) })} /></label>
        <label>Selling Price<input type="number" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: Number(e.target.value) })} /></label>
        <label>Min Selling Price<input type="number" value={form.minSalePrice} onChange={(e) => setForm({ ...form, minSalePrice: Number(e.target.value) })} /></label>
        <label>Tax %<input type="number" value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })} /></label>
        {form.itemType === 'INVENTORY' && (
          <>
            <label>Opening Qty<input type="number" value={form.openingQty} onChange={(e) => setForm({ ...form, openingQty: Number(e.target.value) })} /></label>
            <label>Opening Value<input type="number" value={form.openingValue} onChange={(e) => setForm({ ...form, openingValue: Number(e.target.value) })} /></label>
            <label>Reorder Level<input type="number" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })} /></label>
          </>
        )}
        <button type="submit" className="btn btn-primary">Add Product</button>
      </form>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Name</th>
              <th>Type</th>
              <th>Stock</th>
              <th>Avg Cost</th>
              <th>Sell Price</th>
              <th>GP / Unit</th>
              <th>Margin %</th>
              <th>Reorder</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => {
              const gp = unitGrossProfit(p);
              const margin = unitMarginPct(p);
              return (
                <tr key={p.id}>
                  <td>{p.sku || '—'}</td>
                  <td>{p.name}</td>
                  <td>{p.itemType}</td>
                  <td>{p.itemType === 'INVENTORY' ? p.qtyOnHand : '—'}</td>
                  <td>{p.itemType === 'INVENTORY' ? formatMoney(p.avgCost) : '—'}</td>
                  <td>{formatMoney(p.salePrice)}</td>
                  <td>{gp == null ? '—' : formatMoney(gp)}</td>
                  <td>{margin == null ? '—' : `${margin}%`}</td>
                  <td>{p.itemType === 'INVENTORY' ? p.reorderLevel : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
