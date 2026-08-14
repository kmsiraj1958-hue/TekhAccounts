import type { ReactNode } from 'react';

export default function PopupBox({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="popup-overlay" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="popup-backdrop" aria-label="Close" onClick={onClose} />
      <div className={`popup-box${wide ? ' popup-wide' : ''}`}>
        <header className="popup-head">
          <h2>{title}</h2>
          <button type="button" className="popup-close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="popup-body">{children}</div>
      </div>
    </div>
  );
}
