import AiChatBox from './AiChatBox';

export default function AiDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="ai-drawer-root">
      <button type="button" className="ai-drawer-backdrop" aria-label="Close Tekh AI" onClick={onClose} />
      <aside className="ai-drawer" role="dialog" aria-modal="true" aria-label="Tekh AI Accountant">
        <header className="ai-drawer-head">
          <div>
            <h2>Tekh AI Accountant</h2>
            <p>Read-only · this company · posted GL</p>
          </div>
          <button type="button" className="popup-close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="ai-drawer-body">
          <AiChatBox />
        </div>
      </aside>
    </div>
  );
}
