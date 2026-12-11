import type { Block } from '../types';
import { currentLocale, fill, messages } from '../i18n';

export function blocksText(blocks: Block[]): string {
  return blocks
    .filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function firstWords(blocks: Block[], words = 7): string {
  const text = blocksText(blocks);
  if (!text) return '';
  const parts = text.split(' ');
  return parts.slice(0, words).join(' ') + (parts.length > words ? '…' : '');
}

export function hasImage(blocks: Block[]): boolean {
  return blocks.some((b) => b.type === 'image');
}

export function firstImage(blocks: Block[]): string | undefined {
  const img = blocks.find((b): b is Extract<Block, { type: 'image' }> => b.type === 'image');
  return img?.imageId;
}

export function notePreview(title: string, blocks: Block[], words = 7): string {
  if (title.trim()) return title.trim();
  return firstWords(blocks, words) || messages().common.untitled;
}

export function formatWhen(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = Date.now();
  const diff = now - ts;
  const m = messages();
  if (diff < 60_000) return m.time.justNow;
  if (diff < 3_600_000) return fill(m.time.minutesAgo, { n: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return fill(m.time.hoursAgo, { n: Math.floor(diff / 3_600_000) });
  if (diff < 7 * 86_400_000) return fill(m.time.daysAgo, { n: Math.floor(diff / 86_400_000) });
  return new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short' }).format(d);
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: number | undefined;
  const wrapped = (...args: A) => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => {
    if (timer) window.clearTimeout(timer);
    timer = undefined;
  };
  return wrapped;
}
