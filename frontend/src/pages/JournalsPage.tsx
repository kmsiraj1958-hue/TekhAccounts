import { useEffect, useMemo, useState } from 'react';
import { api, formatDate, formatMoney } from '../api/client';
import AttachmentsPanel from '../components/AttachmentsPanel';
import AttachCaptureButton from '../components/AttachCaptureButton';

type Account = { id: string; code: string; name: string };
type Journal = { id: string; code: string; name: string; type: string };
type Line = { accountId: string; partnerId?: string | null; label: string; debit: number; credit: number };
type Entry = {
  id: string;
  number?: string | null;
  date: string;
  reference?: string | null;
  memo?: string | null;
  state: string;
  reversedAt?: string | null;
  createdBy?: string | null;
  postedBy?: string | null;
  isReversal?: boolean;
  journal?: Journal;
  lines: Array<Line & { account?: Account }>;
};

const emptyLine = (): Line => ({ accountId: '', label: '', debit: 0, credit: 0 });

export default function JournalsPage() {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    journalId: '',
    date: new Date().toISOString().slice(0, 10),
    reference: '',
    memo: '',
    lines: [emptyLine(), emptyLine()],
  });

  async function load() {
    const [j, a, e] = await Promise.all([
      api<Journal[]>('/journals'),
      api<Account[]>('/accounts'),
      api<Entry[]>('/journals/entries'),
    ]);
    setJournals(j);
    setAccounts(a);
    setEntries(e);
    if (!form.journalId && j.length) {
      const misc = j.find((x) => x.code === 'MISC') || j[0];
      setForm((prev) => ({ ...prev, journalId: misc.id }));
    }
  }

  useEffect(() => {
    load().catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totals = useMemo(() => {
    const debit = form.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
    const credit = form.lines.reduce((s, l) => s + Number(l.credit || 0), 0);
    return { debit, credit, balanced: Math.abs(debit - credit) < 0.01 && debit > 0 };
  }, [form.lines]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/journals/vouchers', {
        method: 'POST',
        body: JSON.stringify({
          journalId: form.journalId || undefined,
          date: form.date,
          reference: form.reference || undefined,
          memo: form.memo || undefined,
          lines: form.lines.filter((l) => l.accountId && (l.debit > 0 || l.credit > 0)),
        }),
      });
      setShowForm(false);
      setForm({ ...form, reference: '', memo: '', lines: [emptyLine(), emptyLine()] });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function post(id: string) {
    setError('');
    try {
      await api(`/journals/vouchers/${id}/post`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Post failed');
    }
  }

  async function reverse(id: string) {
    const reason = window.prompt('Reversal reason (required)');
    if (!reason?.trim()) return;
    setError('');
    try {
      await api(`/journals/vouchers/${id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reverse failed');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="page-title">Journal Vouchers</h1>
        <button type="button" className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          {showForm ? 'Cancel' : '+ Draft Journal'}
        </button>
      </div>
      <p className="hint">Click a journal to upload, scan, or take a live camera photo of the source document.</p>
      {error && <p className="error">{error}</p>}

      {showForm && (
        <form className="card" onSubmit={create} style={{ margin: '1rem 0' }}>
          <div className="form-grid">
            <label>Journal
              <select value={form.journalId} onChange={(e) => setForm({ ...form, journalId: e.target.value })}>
                {journals.map((j) => <option key={j.id} value={j.id}>{j.code} — {j.name}</option>)}
              </select>
            </label>
            <label>Accounting Date
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
            </label>
            <label>Reference
              <input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </label>
            <label>Description
              <input value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} />
            </label>
          </div>
          <table className="data-table" style={{ marginTop: '1rem' }}>
            <thead>
              <tr><th>Account</th><th>Memo</th><th className="num">Debit</th><th className="num">Credit</th></tr>
            </thead>
            <tbody>
              {form.lines.map((line, i) => (
                <tr key={i}>
                  <td>
                    <select
                      value={line.accountId}
                      onChange={(e) => {
                        const lines = [...form.lines];
                        lines[i] = { ...lines[i], accountId: e.target.value };
                        setForm({ ...form, lines });
                      }}
                      required
                    >
                      <option value="">Select account</option>
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                    </select>
                  </td>
                  <td>
                    <input
                      value={line.label}
                      onChange={(e) => {
                        const lines = [...form.lines];
                        lines[i] = { ...lines[i], label: e.target.value };
                        setForm({ ...form, lines });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.debit || ''}
                      onChange={(e) => {
                        const lines = [...form.lines];
                        lines[i] = { ...lines[i], debit: Number(e.target.value) || 0, credit: 0 };
                        setForm({ ...form, lines });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.credit || ''}
                      onChange={(e) => {
                        const lines = [...form.lines];
                        lines[i] = { ...lines[i], credit: Number(e.target.value) || 0, debit: 0 };
                        setForm({ ...form, lines });
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}><strong>Total {totals.balanced ? '(balanced)' : '(unbalanced)'}</strong></td>
                <td className="num"><strong>{formatMoney(totals.debit)}</strong></td>
                <td className="num"><strong>{formatMoney(totals.credit)}</strong></td>
              </tr>
            </tfoot>
          </table>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}>+ Line</button>
            <button type="submit" className="btn btn-teal" disabled={!totals.balanced}>Save Draft</button>
          </div>
        </form>
      )}

      <table className="data-table" style={{ marginTop: '1rem' }}>
        <thead>
          <tr>
            <th>Number</th><th>Date</th><th>Journal</th><th>Reference</th><th>Description</th>
            <th>Status</th><th className="num">Debit</th><th />
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => {
            const debit = e.lines.reduce((s, l) => s + l.debit, 0);
            return (
              <tr key={e.id} onClick={() => setSelectedId(e.id)} style={{ cursor: 'pointer', background: selectedId === e.id ? '#f4f2f5' : undefined }}>
                <td>{e.number || '—'}</td>
                <td>{formatDate(e.date)}</td>
                <td>{e.journal?.code}</td>
                <td>{e.reference || '—'}</td>
                <td>{e.memo || '—'}</td>
                <td>
                  <span className={`badge badge-${e.state}`}>{e.state}</span>
                  {e.reversedAt && <span className="badge">REVERSED</span>}
                  {e.isReversal && <span className="badge">REVERSAL</span>}
                </td>
                <td className="num">{formatMoney(debit)}</td>
                <td>
                  {e.state === 'DRAFT' && <button type="button" className="btn btn-sm btn-teal" onClick={() => post(e.id)}>Post</button>}
                  {e.state === 'POSTED' && !e.reversedAt && !e.isReversal && (
                    <button type="button" className="btn btn-sm" onClick={() => reverse(e.id)}>Reverse</button>
                  )}
                  <AttachCaptureButton entityType="journal" entityId={e.id} label="Attach" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {selectedId && (
        <div style={{ marginTop: '1rem' }}>
          <AttachmentsPanel entityType="journal" entityId={selectedId} title="Capture for journal" />
        </div>
      )}
    </div>
  );
}
