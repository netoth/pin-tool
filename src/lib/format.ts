import type { Block } from '../types';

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
  return firstWords(blocks, words) || 'Без названия';
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

export function formatWhen(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = Date.now();
  const diff = now - ts;
  if (diff < 60_000) return 'только что';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} мин назад`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} ч назад`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} дн назад`;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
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
