import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, downloadPdf, formatMoney, formatDate } from '../api/client';
import AttachmentsPanel from '../components/AttachmentsPanel';
import AttachCaptureButton from '../components/AttachCaptureButton';

type Partner = { id: string; name: string; type: string };
type Invoice = { id: string; number: string; partnerId: string; status: string; total: number; amountPaid: number };
type Bill = {
  id: string; number: string; partnerId: string; status: string; total: number; amountPaid: number; landedCost?: number;
};
type Payment = {
  id: string; type: string; amount: number; date: string; method: string; reference?: string; status?: string;
  invoiceId?: string | null; billId?: string | null; partner: { name: string };
};

function billOutstanding(b: Bill) {
  return Math.round((b.total + (b.landedCost || 0) - b.amountPaid) * 100) / 100;
}

function invoiceOutstanding(i: Invoice) {
  return Math.round((i.total - i.amountPaid) * 100) / 100;
}

export default function PaymentsPage() {
  const [params] = useSearchParams();
  const typeParam = params.get('type');
  const defaultType = typeParam === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND';
  const [payments, setPayments] = useState<Payment[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    partnerId: '',
    type: defaultType,
    amount: '',
    date: new Date().toISOString().slice(0, 10),
    method: 'bank',
    reference: '',
    invoiceId: '',
    billId: '',
  });

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      type: defaultType,
      partnerId: '',
      invoiceId: '',
      billId: '',
      amount: '',
    }));
  }, [defaultType]);

  useEffect(() => {
    api<Payment[]>('/payments').then(setPayments).catch(console.error);
    api<Partner[]>('/partners').then(setPartners).catch(console.error);
    api<Invoice[]>('/invoices').then(setInvoices).catch(console.error);
    api<Bill[]>('/bills').then(setBills).catch(console.error);
  }, []);

  const isInbound = form.type === 'INBOUND';
  const title = typeParam === 'OUTBOUND' ? 'Vendor Payments' : typeParam === 'INBOUND' ? 'Customer Receipts' : 'Payments';

  const filteredPartners = useMemo(
    () => partners.filter((p) => (isInbound ? p.type === 'CUSTOMER' || p.type === 'BOTH' : p.type === 'VENDOR' || p.type === 'BOTH')),
    [partners, isInbound],
  );

  const openInvoices = useMemo(
    () => invoices.filter((i) => i.partnerId === form.partnerId && (i.status === 'POSTED' || i.status === 'PAID') && invoiceOutstanding(i) > 0.01),
    [invoices, form.partnerId],
  );
  const openBills = useMemo(
    () => bills.filter((b) => b.partnerId === form.partnerId && (b.status === 'POSTED' || b.status === 'PAID') && billOutstanding(b) > 0.01),
    [bills, form.partnerId],
  );

  const selectedInvoice = openInvoices.find((i) => i.id === form.invoiceId);
  const selectedBill = openBills.find((b) => b.id === form.billId);
  const outstanding = isInbound
    ? (selectedInvoice ? invoiceOutstanding(selectedInvoice) : 0)
    : (selectedBill ? billOutstanding(selectedBill) : 0);

  const visiblePayments = useMemo(() => {
    if (typeParam === 'INBOUND' || typeParam === 'OUTBOUND') return payments.filter((p) => p.type === typeParam);
    return payments;
  }, [payments, typeParam]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const amount = Number(form.amount);
    if (!form.partnerId) {
      setError(isInbound ? 'Select a customer' : 'Select a vendor');
      return;
    }
    if (isInbound && !form.invoiceId) {
      setError('Allocate this receipt to an open customer invoice. On-account receipts are not allowed because they would break AR vs GL.');
      return;
    }
    if (!isInbound && !form.billId) {
      setError('Allocate this payment to an open vendor bill. On-account payments are not allowed because they would break AP vs GL.');
      return;
    }
    if (outstanding > 0 && amount > outstanding + 0.01) {
      setError(`Amount exceeds outstanding ${outstanding.toFixed(2)}`);
      return;
    }
    try {
      await api('/payments', {
        method: 'POST',
        body: JSON.stringify({
          partnerId: form.partnerId,
          type: form.type,
          amount,
          date: form.date,
          method: form.method,
          reference: form.reference || undefined,
          invoiceId: isInbound ? form.invoiceId : undefined,
          billId: isInbound ? undefined : form.billId,
        }),
      });
      setPayments(await api('/payments'));
      setInvoices(await api('/invoices'));
      setBills(await api('/bills'));
      setForm({ ...form, amount: '', reference: '', invoiceId: '', billId: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed');
    }
  }

  return (
    <div>
      <h1 className="page-title">{title}</h1>
      <p className="hint">
        {isInbound
          ? 'Customer receipts must be allocated to an open invoice (full or partial). Click a payment to attach a receipt.'
          : 'Vendor payments must be allocated to an open bill (full or partial). Click a payment to attach a voucher.'}
      </p>
      {error && <p className="error">{error}</p>}
      <form className="card form-grid" onSubmit={submit} style={{ marginTop: '1rem', marginBottom: '1.5rem' }}>
        <label>{isInbound ? 'Customer' : 'Vendor'}
          <select
            value={form.partnerId}
            onChange={(e) => setForm({ ...form, partnerId: e.target.value, invoiceId: '', billId: '', amount: '' })}
            required
          >
            <option value="">Select</option>
            {filteredPartners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {!typeParam && (
          <label>Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, partnerId: '', invoiceId: '', billId: '', amount: '' })}>
              <option value="INBOUND">Customer Receipt</option>
              <option value="OUTBOUND">Vendor Payment</option>
            </select>
          </label>
        )}
        {isInbound ? (
          <label>Open invoice
            <select
              value={form.invoiceId}
              onChange={(e) => {
                const inv = openInvoices.find((i) => i.id === e.target.value);
                setForm({
                  ...form,
                  invoiceId: e.target.value,
                  amount: inv ? String(invoiceOutstanding(inv)) : form.amount,
                });
              }}
              required
            >
              <option value="">Select invoice…</option>
              {openInvoices.map((i) => (
                <option key={i.id} value={i.id}>{i.number} · outstanding {invoiceOutstanding(i).toFixed(2)}</option>
              ))}
            </select>
          </label>
        ) : (
          <label>Open vendor bill
            <select
              value={form.billId}
              onChange={(e) => {
                const bill = openBills.find((b) => b.id === e.target.value);
                setForm({
                  ...form,
                  billId: e.target.value,
                  amount: bill ? String(billOutstanding(bill)) : form.amount,
                });
              }}
              required
            >
              <option value="">Select bill…</option>
              {openBills.map((b) => (
                <option key={b.id} value={b.id}>{b.number} · outstanding {billOutstanding(b).toFixed(2)}</option>
              ))}
            </select>
          </label>
        )}
        <label>Amount
          <input type="number" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
        </label>
        <label>Date
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </label>
        <label>Method
          <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            <option value="bank">Bank</option>
            <option value="cash">Cash</option>
          </select>
        </label>
        <label>Reference
          <input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
        </label>
        {outstanding > 0 && (
          <p className="hint" style={{ gridColumn: '1 / -1' }}>
            Outstanding on selected document: {formatMoney(outstanding)}. Enter the full amount to settle, or less for a partial payment.
          </p>
        )}
        <button type="submit" className="btn btn-primary">{isInbound ? 'Register Receipt' : 'Register Vendor Payment'}</button>
      </form>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Partner</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Method</th>
              <th>Ref</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visiblePayments.map((p) => (
              <tr key={p.id} onClick={() => setSelectedId(p.id)} style={{ cursor: 'pointer', background: selectedId === p.id ? '#f4f2f5' : undefined }}>
                <td>{formatDate(p.date)}</td>
                <td>{p.partner.name}</td>
                <td>{p.type === 'INBOUND' ? 'Receipt' : 'Vendor payment'}</td>
                <td>{formatMoney(p.amount)}</td>
                <td>{p.method}</td>
                <td>{p.reference || '—'}</td>
                <td>
                  {p.type === 'INBOUND' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => downloadPdf(`/payments/${p.id}/pdf`, `receipt-${p.id}.pdf`)}
                    >
                      Receipt PDF
                    </button>
                  )}
                  {p.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        const reason = window.prompt('Reversal reason (required)');
                        if (!reason?.trim()) return;
                        await api(`/payments/${p.id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
                        setPayments(await api('/payments'));
                        setInvoices(await api('/invoices'));
                        setBills(await api('/bills'));
                      }}
                    >
                      Reverse
                    </button>
                  )}
                  <AttachCaptureButton entityType="payment" entityId={p.id} label="Attach" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selectedId && (
        <div style={{ marginTop: '1rem' }}>
          <AttachmentsPanel entityType="payment" entityId={selectedId} title="Capture for payment" />
        </div>
      )}
    </div>
  );
}
