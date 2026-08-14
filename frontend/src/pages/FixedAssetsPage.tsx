import { useEffect, useMemo, useState } from 'react';
import { api, downloadCsv, formatDate, formatMoney } from '../api/client';

type Category = {
  id: string;
  code: string;
  name: string;
  usefulLifeMonths: number;
  residualPercent: number;
  depreciable: boolean;
  method: string;
};

type Asset = {
  id: string;
  code: string;
  name: string;
  status: string;
  acquisitionDate: string;
  totalCost: number;
  purchaseCost: number;
  additionalCost: number;
  residualValue: number;
  accumDepreciation: number;
  netBookValue: number;
  currentMonthDep: number;
  usefulLifeMonths: number;
  method: string;
  location?: string | null;
  serialNumber?: string | null;
  billReference?: string | null;
  category: Category;
  partner?: { name: string } | null;
  disposalProceeds?: number | null;
  disposalGainLoss?: number | null;
};

type DepRow = {
  assetId: string;
  code: string;
  name: string;
  category: string;
  amount: number;
  openingNbv: number;
  closingNbv: number;
  accumAfter: number;
};

type Prepaid = {
  id: string;
  name: string;
  totalAmount: number;
  recognizedAmount: number;
  remaining: number;
  monthly: number;
  months: number;
  status: string;
  startDate: string;
};

type Summary = {
  rows: Array<{ category: string; count: number; cost: number; accum: number; nbv: number }>;
  totals: { cost: number; accum: number; nbv: number };
};

export default function FixedAssetsPage() {
  const [tab, setTab] = useState<'register' | 'depreciation' | 'summary' | 'prepaids'>('register');
  const [categories, setCategories] = useState<Category[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [prepaids, setPrepaids] = useState<Prepaid[]>([]);
  const [partners, setPartners] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState('');
  const [periodKey, setPeriodKey] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [preview, setPreview] = useState<{ rows: DepRow[]; total: number } | null>(null);
  const [form, setForm] = useState({
    name: '',
    categoryId: '',
    acquisitionDate: '2026-01-01',
    purchaseCost: 0,
    additionalCost: 0,
    residualValue: '',
    usefulLifeMonths: '',
    method: 'STRAIGHT_LINE',
    funding: 'CREDIT',
    partnerId: '',
    billReference: '',
    location: '',
    serialNumber: '',
    activate: true,
  });
  const [prepaidForm, setPrepaidForm] = useState({
    name: '',
    totalAmount: 120000,
    startDate: new Date().toISOString().slice(0, 10),
    months: 12,
    funding: 'BANK',
  });

  async function reload() {
    const [cats, reg, sum, prep, pars] = await Promise.all([
      api<Category[]>('/fixed-assets/categories'),
      api<Asset[]>('/fixed-assets/register'),
      api<Summary>('/fixed-assets/summary'),
      api<Prepaid[]>('/fixed-assets/prepaids'),
      api<Array<{ id: string; name: string; type: string }>>('/partners'),
    ]);
    setCategories(cats);
    setAssets(reg);
    setSummary(sum);
    setPrepaids(prep);
    setPartners(pars.filter((p) => p.type === 'VENDOR' || p.type === 'BOTH'));
    if (!form.categoryId && cats[0]) setForm((f) => ({ ...f, categoryId: cats.find((c) => c.code === 'IT')?.id || cats[0].id }));
  }

  useEffect(() => {
    reload().catch(console.error);
  }, []);

  const selectedCat = useMemo(
    () => categories.find((c) => c.id === form.categoryId),
    [categories, form.categoryId],
  );

  async function createAsset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/fixed-assets/register', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          categoryId: form.categoryId,
          acquisitionDate: form.acquisitionDate,
          purchaseCost: form.purchaseCost,
          additionalCost: form.additionalCost,
          residualValue: form.residualValue === '' ? undefined : Number(form.residualValue),
          usefulLifeMonths: form.usefulLifeMonths === '' ? undefined : Number(form.usefulLifeMonths),
          method: form.method,
          funding: form.funding,
          partnerId: form.partnerId || undefined,
          billReference: form.billReference || undefined,
          location: form.location || undefined,
          serialNumber: form.serialNumber || undefined,
          activate: form.activate,
        }),
      });
      setForm((f) => ({ ...f, name: '', purchaseCost: 0, additionalCost: 0, billReference: '', serialNumber: '' }));
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function capitalize(id: string) {
    setError('');
    try {
      await api(`/fixed-assets/register/${id}/capitalize`, { method: 'POST' });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function loadPreview() {
    setError('');
    try {
      const data = await api<{ rows: DepRow[]; total: number }>(
        `/fixed-assets/depreciation/preview?period=${periodKey}`,
      );
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function runDepreciation() {
    setError('');
    try {
      await api('/fixed-assets/depreciation/run', {
        method: 'POST',
        body: JSON.stringify({ periodKey }),
      });
      setPreview(null);
      await reload();
      await loadPreview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function dispose(id: string) {
    const proceedsStr = window.prompt('Disposal proceeds (Rs). Leave 0 to write off:', '0');
    if (proceedsStr == null) return;
    const proceeds = Number(proceedsStr) || 0;
    setError('');
    try {
      await api(`/fixed-assets/register/${id}/dispose`, {
        method: 'POST',
        body: JSON.stringify({
          disposalDate: new Date().toISOString().slice(0, 10),
          proceeds,
          writeOff: proceeds <= 0,
          funding: 'BANK',
        }),
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function createPrepaid(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/fixed-assets/prepaids', { method: 'POST', body: JSON.stringify(prepaidForm) });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function recognize(id: string) {
    setError('');
    try {
      await api(`/fixed-assets/prepaids/${id}/recognize`, { method: 'POST' });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  return (
    <div>
      <h1 className="page-title">Fixed Assets</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Capitalize assets (not OpEx), run monthly depreciation to GL, dispose with gain/loss. Land is not depreciated.
      </p>
      {error && <p className="error">{error}</p>}

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        {([
          ['register', 'Asset Register'],
          ['depreciation', 'Run Depreciation'],
          ['summary', 'Summary by Category'],
          ['prepaids', 'Prepayments'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`btn btn-sm${tab === id ? '' : ' btn-secondary'}`}
            style={tab === id ? { background: 'var(--odoo-teal)', color: '#fff' } : undefined}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'register' && (
        <>
          <form className="card form-grid" onSubmit={createAsset} style={{ marginBottom: '1rem' }}>
            <h3 style={{ gridColumn: '1 / -1', margin: 0 }}>Capitalize / Add Asset</h3>
            <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label>Category
              <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} required>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}{c.depreciable ? '' : ' (no dep.)'}</option>
                ))}
              </select>
            </label>
            <label>Acquisition Date
              <input type="date" value={form.acquisitionDate} onChange={(e) => setForm({ ...form, acquisitionDate: e.target.value })} />
            </label>
            <label>Purchase Cost
              <input type="number" value={form.purchaseCost} onChange={(e) => setForm({ ...form, purchaseCost: Number(e.target.value) })} />
            </label>
            <label>Additional Capitalized Cost
              <input type="number" value={form.additionalCost} onChange={(e) => setForm({ ...form, additionalCost: Number(e.target.value) })} />
            </label>
            <label>Residual (blank = category %)
              <input type="number" value={form.residualValue} onChange={(e) => setForm({ ...form, residualValue: e.target.value })} placeholder={selectedCat ? `${selectedCat.residualPercent}%` : ''} />
            </label>
            <label>Useful Life (months)
              <input type="number" value={form.usefulLifeMonths} onChange={(e) => setForm({ ...form, usefulLifeMonths: e.target.value })} placeholder={selectedCat ? String(selectedCat.usefulLifeMonths) : ''} />
            </label>
            <label>Method
              <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                <option value="STRAIGHT_LINE">Straight Line</option>
                <option value="DECLINING_BALANCE">Declining Balance</option>
              </select>
            </label>
            <label>Funding
              <select value={form.funding} onChange={(e) => setForm({ ...form, funding: e.target.value })}>
                <option value="CREDIT">Accounts Payable</option>
                <option value="BANK">Bank</option>
                <option value="CASH">Cash</option>
                <option value="OPENING">Opening Equity</option>
              </select>
            </label>
            <label>Vendor
              <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })}>
                <option value="">Optional…</option>
                {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label>Bill / Reference<input value={form.billReference} onChange={(e) => setForm({ ...form, billReference: e.target.value })} /></label>
            <label>Location<input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
            <label>Serial No.<input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} /></label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={form.activate} onChange={(e) => setForm({ ...form, activate: e.target.checked })} />
              Post capitalization to GL now
            </label>
            <button type="submit" className="btn btn-primary">Save Asset</button>
          </form>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Acquired</th>
                  <th>Cost</th>
                  <th>Accum Dep</th>
                  <th>NBV</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id}>
                    <td><strong>{a.code}</strong></td>
                    <td>{a.name}</td>
                    <td>{a.category.name}</td>
                    <td>{formatDate(a.acquisitionDate)}</td>
                    <td>{formatMoney(a.totalCost)}</td>
                    <td>{formatMoney(a.accumDepreciation)}</td>
                    <td>{formatMoney(a.netBookValue)}</td>
                    <td><span className={`badge badge-${a.status === 'ACTIVE' ? 'POSTED' : a.status === 'DRAFT' ? 'DRAFT' : 'PAID'}`}>{a.status}</span></td>
                    <td style={{ display: 'flex', gap: '0.25rem' }}>
                      {a.status === 'DRAFT' && (
                        <button type="button" className="btn btn-sm btn-teal" onClick={() => capitalize(a.id)}>Capitalize</button>
                      )}
                      {(a.status === 'ACTIVE' || a.status === 'FULLY_DEPRECIATED') && (
                        <button type="button" className="btn btn-sm" onClick={() => dispose(a.id)}>Dispose</button>
                      )}
                    </td>
                  </tr>
                ))}
                {!assets.length && <tr><td colSpan={9} className="muted">No fixed assets yet</td></tr>}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            style={{ marginTop: '0.75rem' }}
            onClick={() =>
              downloadCsv(
                'fixed-asset-register.csv',
                ['Code', 'Name', 'Category', 'Status', 'Cost', 'AccumDep', 'NBV'],
                assets.map((a) => [a.code, a.name, a.category.name, a.status, a.totalCost, a.accumDepreciation, a.netBookValue]),
              )
            }
          >
            CSV Export
          </button>
        </>
      )}

      {tab === 'depreciation' && (
        <div className="card" style={{ padding: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap' }}>
            <label>Period (YYYY-MM)
              <input value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} />
            </label>
            <button type="button" className="btn" onClick={loadPreview}>Preview</button>
            <button type="button" className="btn btn-primary" onClick={runDepreciation} disabled={!preview?.rows.length}>
              Post Depreciation
            </button>
          </div>
          {preview && (
            <>
              <p style={{ marginTop: '1rem' }}>
                Eligible: {preview.rows.length} · Total: <strong>{formatMoney(preview.total)}</strong>
              </p>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>Category</th>
                      <th>Opening NBV</th>
                      <th>Depreciation</th>
                      <th>Closing NBV</th>
                      <th>Accum After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.assetId}>
                        <td>{r.code} {r.name}</td>
                        <td>{r.category}</td>
                        <td>{formatMoney(r.openingNbv)}</td>
                        <td>{formatMoney(r.amount)}</td>
                        <td>{formatMoney(r.closingNbv)}</td>
                        <td>{formatMoney(r.accumAfter)}</td>
                      </tr>
                    ))}
                    {!preview.rows.length && <tr><td colSpan={6} className="muted">Nothing to post for this period</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'summary' && summary && (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Count</th>
                <th>Cost</th>
                <th>Accum. Depreciation</th>
                <th>Net Book Value</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((r) => (
                <tr key={r.category}>
                  <td>{r.category}</td>
                  <td>{r.count}</td>
                  <td>{formatMoney(r.cost)}</td>
                  <td>{formatMoney(r.accum)}</td>
                  <td>{formatMoney(r.nbv)}</td>
                </tr>
              ))}
              <tr>
                <td><strong>Total</strong></td>
                <td />
                <td><strong>{formatMoney(summary.totals.cost)}</strong></td>
                <td><strong>{formatMoney(summary.totals.accum)}</strong></td>
                <td><strong>{formatMoney(summary.totals.nbv)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {tab === 'prepaids' && (
        <>
          <form className="card form-grid" onSubmit={createPrepaid} style={{ marginBottom: '1rem' }}>
            <h3 style={{ gridColumn: '1 / -1', margin: 0 }}>Prepaid Expense (V1)</h3>
            <label>Name<input value={prepaidForm.name} onChange={(e) => setPrepaidForm({ ...prepaidForm, name: e.target.value })} required /></label>
            <label>Total Amount<input type="number" value={prepaidForm.totalAmount} onChange={(e) => setPrepaidForm({ ...prepaidForm, totalAmount: Number(e.target.value) })} /></label>
            <label>Start Date<input type="date" value={prepaidForm.startDate} onChange={(e) => setPrepaidForm({ ...prepaidForm, startDate: e.target.value })} /></label>
            <label>Months<input type="number" value={prepaidForm.months} onChange={(e) => setPrepaidForm({ ...prepaidForm, months: Number(e.target.value) })} /></label>
            <label>Paid From
              <select value={prepaidForm.funding} onChange={(e) => setPrepaidForm({ ...prepaidForm, funding: e.target.value })}>
                <option value="BANK">Bank</option>
                <option value="CASH">Cash</option>
              </select>
            </label>
            <button type="submit" className="btn btn-primary">Post Prepaid</button>
          </form>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Total</th>
                  <th>Recognized</th>
                  <th>Remaining</th>
                  <th>Monthly</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {prepaids.map((p) => (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td>{formatMoney(p.totalAmount)}</td>
                    <td>{formatMoney(p.recognizedAmount)}</td>
                    <td>{formatMoney(p.remaining)}</td>
                    <td>{formatMoney(p.monthly)}</td>
                    <td>{p.status}</td>
                    <td>
                      {p.status === 'ACTIVE' && (
                        <button type="button" className="btn btn-sm btn-teal" onClick={() => recognize(p.id)}>
                          Recognize Month
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!prepaids.length && <tr><td colSpan={7} className="muted">No prepayments</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
