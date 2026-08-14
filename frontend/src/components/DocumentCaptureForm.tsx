import { useEffect, useState } from 'react';
import { api } from '../api/client';
import AttachmentsPanel from './AttachmentsPanel';
import { useAuth } from '../context/AuthContext';

type Row = { id: string; label: string };

const TYPES: Array<{ id: string; label: string }> = [
  { id: 'invoice', label: 'Customer Invoice' },
  { id: 'bill', label: 'Vendor Bill' },
  { id: 'creditNote', label: 'Sales Credit Note / Purchase Return' },
  { id: 'payment', label: 'Receipt / Payment' },
  { id: 'journal', label: 'Journal Voucher' },
  { id: 'partner', label: 'Customer / Vendor' },
  { id: 'bankStatement', label: 'Bank Statement' },
];

export default function DocumentCaptureForm() {
  const { user } = useAuth();
  const canWrite = ['ADMIN', 'ACCOUNTANT'].includes((user as { role?: string } | null)?.role || '');
  const [entityType, setEntityType] = useState('invoice');
  const [entityId, setEntityId] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError('');
      setEntityId('');
      try {
        let next: Row[] = [];
        if (entityType === 'invoice') {
          const data = await api<Array<{ id: string; number: string; partner?: { name: string } }>>('/invoices');
          next = data.map((r) => ({ id: r.id, label: `${r.number} — ${r.partner?.name || ''}` }));
        } else if (entityType === 'bill') {
          const data = await api<Array<{ id: string; number: string; partner?: { name: string } }>>('/bills');
          next = data.map((r) => ({ id: r.id, label: `${r.number} — ${r.partner?.name || ''}` }));
        } else if (entityType === 'creditNote') {
          const data = await api<Array<{ id: string; number: string; partner?: { name: string } }>>('/credit-notes');
          next = data.map((r) => ({ id: r.id, label: `${r.number} — ${r.partner?.name || ''}` }));
        } else if (entityType === 'payment') {
          const data = await api<Array<{ id: string; number?: string; amount: number; partner?: { name: string } }>>('/payments');
          next = data.map((r) => ({ id: r.id, label: `${r.number || r.id.slice(0, 8)} — ${r.partner?.name || ''} (${r.amount})` }));
        } else if (entityType === 'journal') {
          const data = await api<Array<{ id: string; number?: string; reference?: string; memo?: string }>>('/journals/entries');
          next = data.map((r) => ({ id: r.id, label: `${r.number || r.reference || r.id.slice(0, 8)} — ${r.memo || 'Journal'}` }));
        } else if (entityType === 'bankStatement') {
          const data = await api<Array<{ id: string; title: string; statementDate: string }>>('/reconciliation/statements');
          next = data.map((r) => ({ id: r.id, label: `${r.title} — ${String(r.statementDate).slice(0, 10)}` }));
        } else {
          const data = await api<Array<{ id: string; name: string; type: string }>>('/partners');
          next = data.map((r) => ({ id: r.id, label: `${r.name} (${r.type})` }));
        }
        if (!cancelled) setRows(next);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load records');
      }
    }
    load();
    return () => { cancelled = true; };
  }, [entityType]);

  return (
    <div className="capture-form">
      <p className="hint">Select a record, then choose Upload Document, Scan Document, or Use Camera / Take Photo.</p>
      {error && <p className="error">{error}</p>}
      <div className="form-grid">
        <label>Document type
          <select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            {TYPES.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
        </label>
        <label>Record
          <select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            <option value="">Select a record…</option>
            {rows.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
        </label>
      </div>
      {entityId ? (
        <AttachmentsPanel entityType={entityType} entityId={entityId} canWrite={canWrite} />
      ) : (
        <div className="capture-choice-grid" aria-hidden="true">
          <div className="capture-choice">
            <strong>Upload Document</strong>
            <span>PDF, image, or CSV from this computer</span>
          </div>
          <div className="capture-choice">
            <strong>Scan Document</strong>
            <span>Use camera to scan, then preview and save</span>
          </div>
          <div className="capture-choice">
            <strong>Use Camera / Take Photo</strong>
            <span>Live camera, preview, then save</span>
          </div>
          <p className="hint">Select a record above to enable these actions.</p>
        </div>
      )}
    </div>
  );
}
