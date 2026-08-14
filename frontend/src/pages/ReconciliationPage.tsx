import { useEffect, useState } from 'react';
import { api, formatMoney, formatDate } from '../api/client';
import AttachCaptureButton from '../components/AttachCaptureButton';

type ReconAccount = { id: string; code: string; name: string; balance: number; unreconciledCount: number };

type JournalLine = {
  id: string;
  label: string;
  debit: number;
  credit: number;
  entry: { date: string; reference?: string; journal: { name: string } };
  partner?: { name: string };
};

type StatementLine = {
  id: string;
  lineDate: string;
  description: string;
  amount: number;
  statementTitle: string;
};

export default function ReconciliationPage() {
  const [accounts, setAccounts] = useState<ReconAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const [journalLines, setJournalLines] = useState<JournalLine[]>([]);
  const [statementLines, setStatementLines] = useState<StatementLine[]>([]);
  const [selectedJournal, setSelectedJournal] = useState('');
  const [selectedStatement, setSelectedStatement] = useState('');
  const [stmtForm, setStmtForm] = useState({ title: '', lineDate: new Date().toISOString().slice(0, 10), description: '', amount: '' });
  const [msg, setMsg] = useState('');
  const [summary, setSummary] = useState<{
    bookBalance: number; openingBalance: number | null; statementBalance: number | null;
    matchedAmount: number; unmatchedAmount: number; matchedCount: number; unmatchedCount: number;
    statementMatched: number; statementUnmatched: number;
  } | null>(null);
  const [csvText, setCsvText] = useState('');
  const [matchedLines, setMatchedLines] = useState<Array<{ id: string; description: string; amount: number }>>([]);
  const [statements, setStatements] = useState<Array<{ id: string; title: string; statementDate: string }>>([]);

  useEffect(() => {
    api<ReconAccount[]>('/reconciliation/accounts').then(setAccounts).catch(console.error);
  }, []);

  useEffect(() => {
    if (!accountId) return;
    api<{ journalLines: JournalLine[]; statementLines: StatementLine[]; matchedStatementLines?: StatementLine[] }>(`/reconciliation/accounts/${accountId}`)
      .then((data) => {
        setJournalLines(data.journalLines);
        setStatementLines(data.statementLines);
        setMatchedLines(data.matchedStatementLines || []);
      })
      .catch(console.error);
    api<NonNullable<typeof summary>>(`/reconciliation/accounts/${accountId}/summary`)
      .then(setSummary)
      .catch(console.error);
    api<Array<{ id: string; title: string; statementDate: string }>>(`/reconciliation/statements?accountId=${accountId}`)
      .then(setStatements)
      .catch(console.error);
  }, [accountId, msg]);

  async function addStatementLine(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId) return;
    setMsg('');
    await api('/reconciliation/statements', {
      method: 'POST',
      body: JSON.stringify({
        accountId,
        title: stmtForm.title || `Statement ${stmtForm.lineDate}`,
        statementDate: stmtForm.lineDate,
        lines: [{ lineDate: stmtForm.lineDate, description: stmtForm.description, amount: Number(stmtForm.amount) }],
      }),
    });
    setStmtForm({ ...stmtForm, description: '', amount: '' });
    setMsg('Bank statement line added.');
  }

  async function matchLines() {
    if (!selectedJournal || !selectedStatement) return;
    setMsg('');
    try {
      await api('/reconciliation/match', {
        method: 'POST',
        body: JSON.stringify({ journalLineId: selectedJournal, statementLineId: selectedStatement }),
      });
      setSelectedJournal('');
      setSelectedStatement('');
      setMsg('Lines matched successfully.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Match failed — amounts must be equal');
    }
  }

  const selectedJ = journalLines.find((l) => l.id === selectedJournal);
  const selectedS = statementLines.find((l) => l.id === selectedStatement);

  return (
    <div>
      <h1 className="page-title">Bank Reconciliation</h1>
      <p style={{ color: 'var(--text-muted)', marginTop: '0.35rem' }}>
        Match bank statement lines with posted journal entries (Bank / Receivable accounts).
      </p>
      {msg && <p style={{ marginTop: '0.75rem', color: 'var(--odoo-teal)', fontWeight: 600 }}>{msg}</p>}

      <div className="card" style={{ marginTop: '1rem' }}>
        <label>Account
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} style={{ marginTop: '0.35rem' }}>
            <option value="">Select reconcilable account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.code} {a.name} — {a.unreconciledCount} open</option>
            ))}
          </select>
        </label>
      </div>

      {accountId && (
        <>
          {statements.length > 0 && (
            <div className="card" style={{ marginTop: '1rem' }}>
              <h3>Attach bank statement document</h3>
              <p className="hint">Upload, scan, or photograph the paper/PDF statement. Matching is unchanged.</p>
              <ul className="attach-list">
                {statements.map((s) => (
                  <li key={s.id}>
                    <span>{s.title} · {String(s.statementDate).slice(0, 10)}</span>
                    <AttachCaptureButton entityType="bankStatement" entityId={s.id} label="Attach / Capture" />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form className="card form-grid" onSubmit={addStatementLine} style={{ marginTop: '1rem' }}>
            <label>Statement title<input value={stmtForm.title} onChange={(e) => setStmtForm({ ...stmtForm, title: e.target.value })} placeholder="HBL Jan 2026" /></label>
            <label>Date<input type="date" value={stmtForm.lineDate} onChange={(e) => setStmtForm({ ...stmtForm, lineDate: e.target.value })} /></label>
            <label>Description<input value={stmtForm.description} onChange={(e) => setStmtForm({ ...stmtForm, description: e.target.value })} required /></label>
            <label>Amount (+ in / − out)<input type="number" step="0.01" value={stmtForm.amount} onChange={(e) => setStmtForm({ ...stmtForm, amount: e.target.value })} required /></label>
            <button type="submit" className="btn btn-primary">Add Statement Line</button>
          </form>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1rem' }}>
            <div className="card">
              <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>Books (unreconciled)</h3>
              <table className="data-table">
                <thead><tr><th></th><th>Date</th><th>Label</th><th>Amount</th></tr></thead>
                <tbody>
                  {journalLines.map((line) => {
                    const net = line.debit - line.credit;
                    return (
                      <tr key={line.id}>
                        <td><input type="radio" name="jl" checked={selectedJournal === line.id} onChange={() => setSelectedJournal(line.id)} /></td>
                        <td>{formatDate(line.entry.date)}</td>
                        <td>{line.label}</td>
                        <td>{formatMoney(net)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h3 style={{ color: 'var(--odoo-purple)', marginBottom: '0.75rem' }}>Bank statement (unreconciled)</h3>
              <table className="data-table">
                <thead><tr><th></th><th>Date</th><th>Description</th><th>Amount</th></tr></thead>
                <tbody>
                  {statementLines.map((line) => (
                    <tr key={line.id}>
                      <td><input type="radio" name="sl" checked={selectedStatement === line.id} onChange={() => setSelectedStatement(line.id)} /></td>
                      <td>{formatDate(line.lineDate)}</td>
                      <td>{line.description}</td>
                      <td>{formatMoney(line.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {selectedJ && selectedS && (
            <div className="card" style={{ marginTop: '1rem' }}>
              <p>Match <strong>{formatMoney(selectedJ.debit - selectedJ.credit)}</strong> with <strong>{formatMoney(selectedS.amount)}</strong>. Matching does not post GL entries.</p>
              <button type="button" className="btn btn-primary" style={{ marginTop: '0.5rem' }} onClick={matchLines}>Reconcile selected lines</button>
            </div>
          )}

          {summary && (
            <div className="card report-summary" style={{ marginTop: '1rem' }}>
              <div><span>Book balance</span><strong>{formatMoney(summary.bookBalance)}</strong></div>
              <div><span>Statement opening</span><strong>{summary.openingBalance == null ? '—' : formatMoney(summary.openingBalance)}</strong></div>
              <div><span>Matched amount</span><strong>{formatMoney(summary.matchedAmount)}</strong></div>
              <div><span>Unmatched amount</span><strong>{formatMoney(summary.unmatchedAmount)}</strong></div>
              <div><span>Matched / unmatched (books)</span><strong>{summary.matchedCount} / {summary.unmatchedCount}</strong></div>
              <div><span>Statement unmatched</span><strong>{summary.statementUnmatched}</strong></div>
            </div>
          )}

          <form className="card" style={{ marginTop: '1rem' }} onSubmit={async (e) => {
            e.preventDefault();
            if (!accountId || !csvText.trim()) return;
            await api('/reconciliation/statements/import-csv', {
              method: 'POST',
              body: JSON.stringify({ accountId, csv: csvText, title: stmtForm.title }),
            });
            setCsvText('');
            setMsg('CSV statement lines imported.');
          }}>
            <h3>Import statement CSV</h3>
            <p className="hint">Columns: date, description, amount. No bank feed.</p>
            <textarea rows={4} value={csvText} onChange={(e) => setCsvText(e.target.value)} placeholder="2026-08-01,Deposit,25000" />
            <button type="submit" className="btn btn-sm" style={{ marginTop: '0.5rem' }}>Import CSV</button>
          </form>

          {matchedLines.length > 0 && (
            <div className="card" style={{ marginTop: '1rem' }}>
              <h3>Matched statement lines</h3>
              <table className="data-table">
                <thead><tr><th>Description</th><th>Amount</th><th /></tr></thead>
                <tbody>
                  {matchedLines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.description}</td>
                      <td>{formatMoney(line.amount)}</td>
                      <td>
                        <button type="button" className="btn btn-sm" onClick={async () => {
                          await api('/reconciliation/unmatch', { method: 'POST', body: JSON.stringify({ statementLineId: line.id }) });
                          setMsg('Line unmatched.');
                        }}>Unmatch</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
