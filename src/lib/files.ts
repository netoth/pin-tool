import { db } from '../db';
import type { FileMeta } from '../types';
import { messages } from '../i18n';

export const MAX_FILE_SIZE = 25 * 1024 * 1024;

const urlCache = new Map<string, string>();

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(size < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export { formatBytes as formatFileSize };

export async function importFile(file: File): Promise<FileMeta> {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error(messages().errors.fileTooLarge.replace('{limit}', formatBytes(MAX_FILE_SIZE)));
  }

  const id = await sha256Hex(file);
  const existing = await db.fileMeta.get(id);
  if (existing) {
    if (existing.name !== file.name) {
      return { ...existing, name: file.name || existing.name };
    }
    return existing;
  }

  const meta: FileMeta = {
    id,
    name: file.name || messages().common.file,
    mime: file.type || 'application/octet-stream',
    size: file.size,
  };

  await db.transaction('rw', db.files, db.fileMeta, async () => {
    const exists = await db.files.get(id);
    if (!exists) {
      await db.files.put({ ...meta, blob: file });
    }
    await db.fileMeta.put(meta);
  });

  return meta;
}

export async function getFileUrl(id: string): Promise<string | null> {
  const cached = urlCache.get(id);
  if (cached) return cached;
  const rec = await db.files.get(id);
  if (!rec) return null;
  const url = URL.createObjectURL(rec.blob);
  urlCache.set(id, url);
  return url;
}

export async function downloadFile(id: string, name: string): Promise<void> {
  const url = await getFileUrl(id);
  if (!url) throw new Error(messages().errors.fileMissing);
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'file';
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
}
