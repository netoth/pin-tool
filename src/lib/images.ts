import { useEffect, useState } from 'react';
import { db } from '../db';
import type { ImageMeta } from '../types';
import { messages } from '../i18n';

const MAX_SIDE = 1800;
const urlCache = new Map<string, string>();

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function decodeImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  try {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(url),
    };
  }
}

export async function importImage(file: File): Promise<ImageMeta> {
  if (!file.type.startsWith('image/')) {
    throw new Error(messages().errors.notImage);
  }
  const decoded = await decodeImage(file);
  try {
    const ratio = Math.min(1, MAX_SIDE / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * ratio));
    const height = Math.max(1, Math.round(decoded.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(messages().errors.canvasUnavailable);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    let blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
    let mime = 'image/webp';
    if (!blob) {
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      mime = 'image/jpeg';
    }
    if (!blob) throw new Error(messages().errors.imageProcess);

    const id = await sha256Hex(blob);
    const meta: ImageMeta = { id, mime, width, height, size: blob.size };
    const exists = await db.images.get(id);
    if (!exists) {
      await db.transaction('rw', db.images, db.imageMeta, async () => {
        await db.images.put({ ...meta, blob });
        await db.imageMeta.put(meta);
      });
    }
    return meta;
  } finally {
    decoded.cleanup();
  }
}

export async function getImageUrl(id: string): Promise<string | null> {
  const cached = urlCache.get(id);
  if (cached) return cached;
  const rec = await db.images.get(id);
  if (!rec) return null;
  const url = URL.createObjectURL(rec.blob);
  urlCache.set(id, url);
  return url;
}

export async function downloadImage(id: string): Promise<void> {
  const rec = await db.images.get(id);
  if (!rec) throw new Error(messages().errors.imageMissing);
  const url = URL.createObjectURL(rec.blob);
  const ext = rec.mime === 'image/jpeg' ? 'jpg' : rec.mime === 'image/png' ? 'png' : 'webp';
  const a = document.createElement('a');
  a.href = url;
  a.download = `pin-tool-image-${id.slice(0, 10)}.${ext}`;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function useImageUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!id) {
      setUrl(null);
      return;
    }
    getImageUrl(id)
      .then((u) => {
        if (alive) setUrl(u);
      })
      .catch(() => {
        if (alive) setUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}
