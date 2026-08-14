import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  deleteAttachment,
  getAttachmentFile,
  listAttachments,
  MAX_ATTACH_BYTES,
  saveAttachment,
} from '../services/attachments.js';

const router = Router();
router.use(requireAuth);
const WRITE = requireRole('ADMIN', 'ACCOUNTANT');

function collect(req: import('express').Request): Promise<{ buffer: Buffer; filename: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let filename = 'upload.bin';
    let mime = 'application/octet-stream';
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_ATTACH_BYTES + 64 * 1024) {
        reject(new Error('File exceeds 10 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const ctype = String(req.headers['content-type'] || '');
      if (!ctype.includes('multipart/form-data')) {
        filename = String(req.headers['x-filename'] || 'upload.bin');
        mime = ctype.split(';')[0] || mime;
        resolve({ buffer: raw, filename, mime });
        return;
      }
      const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ctype);
      const boundary = m?.[1] || m?.[2];
      if (!boundary) {
        reject(new Error('Invalid multipart body'));
        return;
      }
      const parsed = parseMultipart(raw, boundary);
      if (!parsed) {
        reject(new Error('No file in upload'));
        return;
      }
      resolve(parsed);
    });
    req.on('error', reject);
  });
}

function parseMultipart(buf: Buffer, boundary: string): { buffer: Buffer; filename: string; mime: string } | null {
  const sep = Buffer.from(`--${boundary}`);
  let pos = 0;
  while (pos < buf.length) {
    const start = buf.indexOf(sep, pos);
    if (start < 0) break;
    const hdrStart = start + sep.length + 2;
    const hdrEnd = buf.indexOf(Buffer.from('\r\n\r\n'), hdrStart);
    if (hdrEnd < 0) break;
    const header = buf.slice(hdrStart, hdrEnd).toString('utf8');
    const next = buf.indexOf(sep, hdrEnd + 4);
    const bodyEnd = next > 0 ? next - 2 : buf.length;
    const body = buf.slice(hdrEnd + 4, bodyEnd);
    pos = next > 0 ? next : buf.length;
    const name = /filename\*?=(?:UTF-8''|"?)([^";\r\n]+)/i.exec(header);
    if (!name) continue;
    const mime = /Content-Type:\s*([^\r\n]+)/i.exec(header)?.[1]?.trim() || 'application/octet-stream';
    let filename = name[1].replace(/["']/g, '').trim();
    try { filename = decodeURIComponent(filename); } catch { /* keep raw */ }
    return { buffer: body, filename, mime };
  }
  return null;
}

router.get('/', async (req, res) => {
  const rows = await listAttachments(
    req.user!.companyId,
    typeof req.query.entityType === 'string' ? req.query.entityType : undefined,
    typeof req.query.entityId === 'string' ? req.query.entityId : undefined,
  );
  res.json(rows);
});

router.post('/', WRITE, async (req, res) => {
  try {
    const entityType = String(req.query.entityType || req.headers['x-entity-type'] || '');
    const entityId = String(req.query.entityId || req.headers['x-entity-id'] || '');
    const sourceType = String(req.query.source || 'UPLOAD').toUpperCase();
    if (!entityType || !entityId) return res.status(400).json({ error: 'entityType and entityId required' });
    const file = await collect(req);
    const row = await saveAttachment({
      companyId: req.user!.companyId,
      entityType,
      entityId,
      originalName: file.filename,
      mimeType: file.mime,
      buffer: file.buffer,
      sourceType: sourceType === 'SCAN' || sourceType === 'CAMERA' ? sourceType : 'UPLOAD',
      userId: req.user!.userId,
    });
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

router.get('/:id/file', async (req, res) => {
  try {
    const { row, filePath } = await getAttachmentFile(req.user!.companyId, String(req.params.id));
    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${row.originalName.replace(/"/g, '')}"`);
    res.sendFile(filePath);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Not found' });
  }
});

router.delete('/:id', WRITE, async (req, res) => {
  try {
    await deleteAttachment(req.user!.companyId, String(req.params.id), req.user!.userId);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Delete failed' });
  }
});

export default router;
