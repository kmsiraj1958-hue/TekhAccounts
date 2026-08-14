import DocumentCaptureForm from '../components/DocumentCaptureForm';

export default function DocumentsPage() {
  return (
    <div>
      <h1 className="page-title">Document Capture</h1>
      <p className="hint">
        Attach supporting documents to a record. Use Upload Document, Scan Document, or Use Camera.
        No OCR in V1. Capture is also available from the top bar on any screen.
      </p>
      <DocumentCaptureForm />
    </div>
  );
}
