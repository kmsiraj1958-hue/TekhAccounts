import { useEffect, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';

export default function BillsPage() {
  const [bills, setBills] = useState<Array<{ id: string; number: string; billDate: string; status: string; total: number; partner: { name: string } }>>([]);

  useEffect(() => { api('/bills').then(setBills).catch(console.error); }, []);

  async function postBill(id: string) {
    await api(`/bills/${id}/post`, { method: 'POST' });
    setBills(await api('/bills'));
  }

  return (
    <div>
      <h1 className="page-title">Vendor Bills</h1>
      <div className="table-wrap" style={{ marginTop: '1rem' }}>
        <table className="data-table">
          <thead><tr><th>Number</th><th>Vendor</th><th>Date</th><th>Status</th><th>Total</th><th /></tr></thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id}>
                <td>{b.number}</td>
                <td>{b.partner.name}</td>
                <td>{formatDate(b.billDate)}</td>
                <td><span className={`badge badge-${b.status}`}>{b.status}</span></td>
                <td>{formatMoney(b.total)}</td>
                <td>{b.status === 'DRAFT' && <button type="button" className="btn btn-sm btn-teal" onClick={() => postBill(b.id)}>Post</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
