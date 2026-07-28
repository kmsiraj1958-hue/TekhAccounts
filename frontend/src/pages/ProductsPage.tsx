import { useEffect, useState } from 'react';
import { api, formatMoney } from '../api/client';

export default function ProductsPage() {
  const [products, setProducts] = useState<Array<{ id: string; name: string; sku?: string; salePrice: number; taxRate: number }>>([]);
  const [form, setForm] = useState({ name: '', sku: '', salePrice: 0, taxRate: 0 });

  useEffect(() => { api('/products').then(setProducts).catch(console.error); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await api('/products', { method: 'POST', body: JSON.stringify(form) });
    setProducts(await api('/products'));
    setForm({ name: '', sku: '', salePrice: 0, taxRate: 0 });
  }

  return (
    <div>
      <h1 className="page-title">Products & Services</h1>
      <form className="card form-grid" onSubmit={submit} style={{ margin: '1rem 0' }}>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>SKU<input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></label>
        <label>Sale Price<input type="number" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: Number(e.target.value) })} /></label>
        <button type="submit" className="btn btn-primary">Add Product</button>
      </form>
      <table className="data-table">
        <thead><tr><th>Name</th><th>SKU</th><th>Price</th><th>Tax %</th></tr></thead>
        <tbody>{products.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.sku}</td><td>{formatMoney(p.salePrice)}</td><td>{p.taxRate}%</td></tr>)}</tbody>
      </table>
    </div>
  );
}
