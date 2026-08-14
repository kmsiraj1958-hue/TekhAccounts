import AiChatBox from '../components/AiChatBox';

export default function AiPage() {
  return (
    <div className="ai-page">
      <h1 className="page-title">Tekh AI Accountant</h1>
      <p className="hint">
        Expanded view. The floating Tekh AI button also opens this assistant as a right-side drawer without leaving your current screen.
      </p>
      <div className="card" style={{ maxWidth: 720 }}>
        <AiChatBox />
      </div>
    </div>
  );
}
