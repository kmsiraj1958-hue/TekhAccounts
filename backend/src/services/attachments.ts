import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../lib/prisma.js';
import { writeAudit } from './auditLog.js';

const ROOT = path.resolve(process.cwd(), 'data', 'attachments');

export const ATTACH_ENTITIES = [
  'invoice',
  'bill',
  'creditNote',
  'payment',
  'journal',
  'partner',
  'bankStatement',
  'fixedAsset',
] as const;

export type AttachEntity = (typeof ATTACH_ENTITIES)[number];

const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'text/csv',
  'text/plain',
  'image/heic',
  'image/heif',
]);

const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|dll|sh|ps1|js|mjs|cjs|html|htm|php|jar|scr|vbs)$/i;

export const MAX_ATTACH_BYTES = 10 * 1024 * 1024;

export function assertSafeFile(originalName: string, mimeType: string, size: number) {
  if (size <= 0 || size > MAX_ATTACH_BYTES) throw new Error('File exceeds 10 MB limit');
  if (BLOCKED_EXT.test(originalName)) throw new Error('This file type is not allowed');
  const mime = (mimeType || 'application/octet-stream').toLowerCase();
  if (!ALLOWED_MIME.has(mime) && !mime.startsWith('image/')) {
    throw new Error('Only PDF, images, CSV and text files are allowed');
  }
}

function extOf(name: string, mime: string) {
  const fromName = path.extname(name).toLowerCase();
  if (fromName && !BLOCKED_EXT.test(fromName)) return fromName;
  if (mime.includes('pdf')) return '.pdf';
  if (mime.includes('png')) return '.png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('csv')) return '.csv';
  return '.bin';
}

export async function saveAttachment(opts: {
  companyId: string;
  entityType: string;
  entityId: string;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
  sourceType?: 'UPLOAD' | 'SCAN' | 'CAMERA';
  userId?: string;
}) {
  if (!ATTACH_ENTITIES.includes(opts.entityType as AttachEntity)) {
    throw new Error('Unsupported attachment entity');
  }
  assertSafeFile(opts.originalName, opts.mimeType, opts.buffer.length);
  const dir = path.join(ROOT, opts.companyId);
  fs.mkdirSync(dir, { recursive: true });
  const row = await prisma.attachment.create({
    data: {
      companyId: opts.companyId,
      entityType: opts.entityType,
      entityId: opts.entityId,
      originalName: path.basename(opts.originalName).slice(0, 180),
      storedName: 'pending',
      mimeType: opts.mimeType || 'application/octet-stream',
      size: opts.buffer.length,
      sourceType: opts.sourceType || 'UPLOAD',
      uploadedBy: opts.userId,
    },
  });
  const storedName = `${row.id}${extOf(opts.originalName, opts.mimeType)}`;
  fs.writeFileSync(path.join(dir, storedName), opts.buffer);
  const saved = await prisma.attachment.update({
    where: { id: row.id },
    data: { storedName },
  });
  await writeAudit({
    companyId: opts.companyId,
    action: 'ATTACHMENT_UPLOAD',
    entityType: opts.entityType,
    entityId: opts.entityId,
    userId: opts.userId,
    detail: saved.originalName,
  });
  return saved;
}

export async function listAttachments(companyId: string, entityType?: string, entityId?: string) {
  return prisma.attachment.findMany({
    where: {
      companyId,
      ...(entityType ? { entityType } : {}),
      ...(entityId ? { entityId } : {}),
    },
    orderBy: { uploadedAt: 'desc' },
  });
}

export async function getAttachmentFile(companyId: string, id: string) {
  const row = await prisma.attachment.findFirst({ where: { id, companyId } });
  if (!row) throw new Error('Attachment not found');
  const filePath = path.join(ROOT, companyId, row.storedName);
  if (!fs.existsSync(filePath)) throw new Error('Attachment file missing');
  return { row, filePath };
}

export async function deleteAttachment(companyId: string, id: string, userId?: string) {
  const { row, filePath } = await getAttachmentFile(companyId, id);
  try {
    fs.unlinkSync(filePath);
  } catch {
    /* missing file still delete row */
  }
  await prisma.attachment.delete({ where: { id: row.id } });
  await writeAudit({
    companyId,
    action: 'ATTACHMENT_DELETE',
    entityType: row.entityType,
    entityId: row.entityId,
    userId,
    detail: row.originalName,
  });
  return { ok: true };
}
