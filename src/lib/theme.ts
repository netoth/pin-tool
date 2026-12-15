import { useSyncExternalStore } from 'react';

export type ThemePreference = 'system' | 'dark' | 'light';
export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'pt:theme';

function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'system' || stored === 'dark' || stored === 'light') return stored;
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }
  return 'dark';
}

export function getSystemTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function resolveTheme(preference: ThemePreference): Theme {
  return preference === 'system' ? getSystemTheme() : preference;
}

let preference = readPreference();
let version = 0;
const listeners = new Set<() => void>();

function applyTheme(): void {
  if (typeof document === 'undefined') return;
  const theme = resolveTheme(preference);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f6f5f2' : '#0d0d0d');
}

applyTheme();

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const media = window.matchMedia('(prefers-color-scheme: light)');
  const onSystemChange = () => {
    if (preference !== 'system') return;
    applyTheme();
    version += 1;
    for (const listener of listeners) listener();
  };
  if (typeof media.addEventListener === 'function') media.addEventListener('change', onSystemChange);
  else media.addListener(onSystemChange);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): number {
  return version;
}

export function setThemePreference(next: ThemePreference): void {
  preference = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Keep the in-memory preference even when persistence is unavailable.
  }
  applyTheme();
  version += 1;
  for (const listener of listeners) listener();
}

export function getThemePreference(): ThemePreference {
  return preference;
}

export function getTheme(): Theme {
  return resolveTheme(preference);
}

export function useTheme(): {
  preference: ThemePreference;
  theme: Theme;
  setPreference: (next: ThemePreference) => void;
} {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { preference, theme: resolveTheme(preference), setPreference: setThemePreference };
}
