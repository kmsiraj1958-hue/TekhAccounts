import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney, formatDate } from '../api/client';
import AttachCaptureButton from '../components/AttachCaptureButton';

interface Invoice {
  id: string;
  number: string;
  invoiceDate: string;
  status: string;
  total: number;
  partner: { name: string };
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);

  useEffect(() => {
    api<Invoice[]>('/invoices').then(setInvoices).catch(console.error);
  }, []);

  return (
    <div>
      <div className="toolbar">
        <h1 className="page-title">Customer Invoices</h1>
        <Link to="/invoices/new" className="btn btn-primary">+ New Invoice</Link>
      </div>
      <p className="hint">Open an invoice to upload, scan, or capture a live photo of supporting documents.</p>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Number</th>
              <th>Customer</th>
              <th>Date</th>
              <th>Status</th>
              <th>Total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv.id}>
                <td><strong>{inv.number}</strong></td>
                <td>{inv.partner.name}</td>
                <td>{formatDate(inv.invoiceDate)}</td>
                <td><span className={`badge badge-${inv.status}`}>{inv.status}</span></td>
                <td>{formatMoney(inv.total)}</td>
                <td>
                  <Link to={`/invoices/${inv.id}`} className="btn btn-sm">Open</Link>
                  {' '}
                  <AttachCaptureButton entityType="invoice" entityId={inv.id} label="Attach" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
