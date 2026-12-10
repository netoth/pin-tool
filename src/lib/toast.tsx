import { useEffect, useState } from 'react';

type Tone = 'default' | 'error';

interface ToastItem {
  id: number;
  text: string;
  tone: Tone;
}

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function toast(text: string, tone: Tone = 'default') {
  const item: ToastItem = { id: ++seq, text, tone };
  items = [...items, item];
  emit();
  window.setTimeout(() => {
    items = items.filter((i) => i.id !== item.id);
    emit();
  }, 3200);
}

export function Toaster() {
  const [list, setList] = useState<ToastItem[]>(items);

  useEffect(() => {
    const cb = () => setList(items);
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }, []);

  return (
    <div className="toaster" role="status" aria-live="polite">
      {list.map((item) => (
        <div key={item.id} className={`toast ${item.tone === 'error' ? 'is-error' : ''}`}>
          {item.text}
        </div>
      ))}
    </div>
  );
}
