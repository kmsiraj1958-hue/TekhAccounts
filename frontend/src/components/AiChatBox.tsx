import { useState } from 'react';
import { api } from '../api/client';
import PeriodSelector from './PeriodSelector';
import { PERIOD_PRESETS } from '../lib/reportPeriod';

type AiResult = { answer: string; kind: string; periodLabel?: string; refused?: boolean; screen?: string };
type ChatItem = { q: string; a: AiResult };

const SUGGESTIONS = [
  'What is our revenue this financial year?',
  'What is our revenue this month?',
  'What is net profit this financial year?',
  'What are total receivables?',
  'Which customers are overdue?',
  'What are total payables?',
  'What is our cash and bank balance?',
  'What is our inventory value?',
  'Is the trial balance balanced?',
  'What is our bank reconciliation status?',
];

export default function AiChatBox() {
  const [question, setQuestion] = useState('');
  const [period, setPeriod] = useState('this_fy');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [loading, setLoading] = useState(false);

  const periodName = PERIOD_PRESETS.find((p) => p.id === period)?.label || 'This Financial Year';
  const periodDisplay = period === 'custom' && from && to ? `${from} to ${to}` : periodName;

  async function ask(text?: string) {
    const q = (text ?? question).trim();
    if (!q) return;
    setLoading(true);
    try {
      const body: Record<string, string> = { question: q };
      if (period === 'custom' && from && to) {
        body.from = from;
        body.to = to;
      } else {
        body.period = period;
      }
      const result = await api<AiResult>('/ai/ask', { method: 'POST', body: JSON.stringify(body) });
      setChat((prev) => [...prev, { q, a: result }]);
      setQuestion('');
    } catch (err) {
      setChat((prev) => [...prev, {
        q,
        a: { answer: err instanceof Error ? err.message : 'Request failed', kind: 'REFUSAL', refused: true },
      }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ai-chat-box">
      <div className="ai-period-banner">
        <span>Reporting period</span>
        <strong>{periodDisplay}</strong>
      </div>
      <div className="ai-period-row">
        <PeriodSelector value={period} from={from} to={to} onChange={(p, f, t) => { setPeriod(p); setFrom(f || ''); setTo(t || ''); }} />
      </div>
      <p className="hint">Read-only. Uses this company, the period engine, and posted GL. Cannot post, pay, or delete.</p>
      <div className="ai-suggestions">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" className="btn btn-sm" disabled={loading} onClick={() => ask(s)}>{s}</button>
        ))}
      </div>
      <div className="ai-chat">
        {chat.length === 0 && !loading && (
          <div className="ai-empty">Ask a question or tap a suggestion. Answers stay in this drawer.</div>
        )}
        {chat.map((item, i) => (
          <div key={`${item.q}-${i}`} className="ai-turn">
            <div className="ai-bubble ai-bubble-user"><strong>You</strong><p>{item.q}</p></div>
            <div className={`ai-bubble ai-bubble-ai${item.a.refused ? ' refused' : ''}`}>
              <div className="ai-meta">{item.a.kind}{item.a.periodLabel ? ` · ${item.a.periodLabel}` : ''}</div>
              <p>{item.a.answer}</p>
              {item.a.screen && <p className="hint">Use screen: {item.a.screen}</p>}
            </div>
          </div>
        ))}
        {loading && <div className="ai-bubble ai-bubble-ai">Thinking…</div>}
      </div>
      <form className="ai-composer" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={2}
          placeholder="Ask about revenue, profit, AR, AP, cash, inventory…"
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !question.trim()}>
          {loading ? 'Thinking…' : 'Ask Tekh AI'}
        </button>
      </form>
    </div>
  );
}
