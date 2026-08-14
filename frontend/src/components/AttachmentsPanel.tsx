import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

type Attachment = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  sourceType: string;
  uploadedAt: string;
};

type CaptureMode = 'scan' | 'camera';

export default function AttachmentsPanel({
  entityType,
  entityId,
  title,
  canWrite = true,
}: {
  entityType: string;
  entityId: string;
  title?: string;
  canWrite?: boolean;
}) {
  const { user } = useAuth();
  const writeOk = canWrite && ['ADMIN', 'ACCOUNTANT'].includes(user?.role || '');
  const [rows, setRows] = useState<Attachment[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<CaptureMode | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scanFallbackRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  async function load() {
    if (!entityId) return;
    const data = await api<Attachment[]>(`/attachments?entityType=${entityType}&entityId=${entityId}`);
    setRows(data);
  }

  useEffect(() => {
    load().catch(console.error);
    return () => stopCamera();
  }, [entityType, entityId]);

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  useEffect(() => {
    if (!mode) return;
    if (previewUrl) return;
    let cancelled = false;
    (async () => {
      setCameraError('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('This browser does not support live camera.');
        }
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.onloadedmetadata = () => { video.play().catch(() => undefined); };
          await video.play().catch(() => undefined);
        }
      } catch (err) {
        if (cancelled) return;
        setCameraError(
          err instanceof Error
            ? `Camera blocked or unavailable: ${err.message}. Allow camera permission, or choose an image instead.`
            : 'Camera unavailable.',
        );
      }
    })();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [mode, previewUrl]);

  async function upload(file: File, source: 'UPLOAD' | 'SCAN' | 'CAMERA') {
    setMsg('');
    setBusy(true);
    try {
      const token = localStorage.getItem('tekhaccounts_token');
      const fd = new FormData();
      fd.append('file', file, file.name);
      const res = await fetch(
        `/api/attachments?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}&source=${source}`,
        { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg((data as { error?: string }).error || 'Upload failed');
        return;
      }
      await load();
      setMsg(`${source === 'CAMERA' ? 'Photo' : source === 'SCAN' ? 'Scan' : 'File'} saved.`);
    } finally {
      setBusy(false);
    }
  }

  function closeCapture() {
    stopCamera();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFile(null);
    setMode(null);
    setCameraError('');
  }

  function takeSnapshot() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setCameraError('Camera is not ready yet.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `${mode === 'scan' ? 'scan' : 'photo'}-${Date.now()}.jpg`, { type: 'image/jpeg' });
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewFile(file);
        setPreviewUrl(URL.createObjectURL(blob));
        stopCamera();
      },
      'image/jpeg',
      0.92,
    );
  }

  function retake() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFile(null);
    setCameraError('');
  }

  async function savePreview() {
    if (!previewFile || !mode) return;
    await upload(previewFile, mode === 'scan' ? 'SCAN' : 'CAMERA');
    closeCapture();
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this attachment? The linked document is not changed.')) return;
    await api(`/attachments/${id}`, { method: 'DELETE' });
    await load();
  }

  async function viewFile(id: string, name: string) {
    const token = localStorage.getItem('tekhaccounts_token');
    const res = await fetch(`/api/attachments/${id}/file`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setMsg('Unable to open file');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    void name;
  }

  if (!entityId) return null;

  return (
    <div className="card attachments-panel">
      <h3>{title || 'Document Capture'}</h3>
      <p className="hint">Supporting documents only — no OCR in V1. Files stay with this company and this record.</p>
      {msg && <p className={msg.includes('saved') ? 'hint' : 'error'}>{msg}</p>}
      {writeOk ? (
        <div className="capture-choice-grid">
          <button type="button" className="capture-choice" disabled={busy} onClick={() => fileRef.current?.click()}>
            <strong>Upload Document</strong>
            <span>PDF, image, or CSV from this computer</span>
          </button>
          <button type="button" className="capture-choice" disabled={busy} onClick={() => setMode('scan')}>
            <strong>Scan Document</strong>
            <span>Use camera to scan, then preview and save</span>
          </button>
          <button type="button" className="capture-choice" disabled={busy} onClick={() => setMode('camera')}>
            <strong>Use Camera / Take Photo</strong>
            <span>Live camera, preview, then save</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/*,text/csv,text/plain"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f, 'UPLOAD');
              e.target.value = '';
            }}
          />
          <input
            ref={scanFallbackRef}
            type="file"
            accept="application/pdf,image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f, 'SCAN');
              e.target.value = '';
              closeCapture();
            }}
          />
        </div>
      ) : (
        <p className="hint">View only. Uploading requires ADMIN or ACCOUNTANT.</p>
      )}
      <ul className="attach-list">
        {rows.length === 0 && <li className="hint">No attachments yet.</li>}
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" className="linkish" onClick={() => viewFile(r.id, r.originalName)}>{r.originalName}</button>
            <span>{r.sourceType} · {Math.round(r.size / 1024)} KB</span>
            {writeOk && (
              <button type="button" className="btn btn-sm" onClick={() => remove(r.id)}>Delete</button>
            )}
          </li>
        ))}
      </ul>

      {mode && (
        <div className="camera-modal" role="dialog" aria-label={mode === 'scan' ? 'Scan document' : 'Take photo'}>
          <div className="camera-modal-card">
            <h3>{mode === 'scan' ? 'Scan Document' : 'Use Camera / Take Photo'}</h3>
            <p className="hint">Preview the image, then save. You can retake or cancel. This does not run OCR.</p>
            {cameraError && (
              <>
                <p className="error">{cameraError}</p>
                <button type="button" className="btn" onClick={() => scanFallbackRef.current?.click()}>
                  Choose image or PDF instead
                </button>
              </>
            )}
            {previewUrl ? (
              <img src={previewUrl} alt="Capture preview" className="camera-video" />
            ) : (
              <video ref={videoRef} autoPlay playsInline muted className="camera-video" />
            )}
            <div className="attach-actions">
              {previewUrl ? (
                <>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={savePreview}>Save</button>
                  <button type="button" className="btn" onClick={retake}>Retake</button>
                  <button type="button" className="btn" onClick={closeCapture}>Cancel</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-primary" onClick={takeSnapshot} disabled={!!cameraError}>
                    {mode === 'scan' ? 'Capture Scan' : 'Take Photo'}
                  </button>
                  <button type="button" className="btn" onClick={closeCapture}>Cancel</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
