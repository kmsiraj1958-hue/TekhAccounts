import { useAuth } from '../context/AuthContext';
import AttachmentsPanel from './AttachmentsPanel';
import PopupBox from './PopupBox';
import { useState } from 'react';

export default function AttachCaptureButton({
  entityType,
  entityId,
  label = 'Attach / Capture Document',
}: {
  entityType: string;
  entityId: string;
  label?: string;
}) {
  const { user } = useAuth();
  const canWrite = ['ADMIN', 'ACCOUNTANT'].includes(user?.role || '');
  const [open, setOpen] = useState(false);
  if (!entityId) return null;
  return (
    <>
      <button
        type="button"
        className="btn btn-sm btn-teal"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {label}
      </button>
      {open && (
        <PopupBox title="Attach / Capture Document" onClose={() => setOpen(false)} wide>
          <AttachmentsPanel entityType={entityType} entityId={entityId} canWrite={canWrite} />
        </PopupBox>
      )}
    </>
  );
}
