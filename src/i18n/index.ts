import { useSyncExternalStore } from 'react';
import { enMessages, enPlurals } from './en';
import { ruMessages, ruPlurals, type Messages } from './ru';
import type { Language, LanguagePreference, PluralForms, PluralKind } from './types';

export type { Language, LanguagePreference, PluralForms, PluralKind } from './types';

interface LocalePack {
  messages: Messages;
  locale: string;
  plurals: Record<PluralKind, PluralForms>;
}

const packs: Record<Language, LocalePack> = {
  ru: { messages: ruMessages, locale: 'ru-RU', plurals: ruPlurals },
  en: { messages: enMessages, locale: 'en-US', plurals: enPlurals },
};

const STORAGE_KEY = 'pt:lang';

function createPluralRules(locale: string): Intl.PluralRules | null {
  try {
    return typeof Intl !== 'undefined' && 'PluralRules' in Intl ? new Intl.PluralRules(locale) : null;
  } catch {
    return null;
  }
}

const pluralRules: Record<Language, Intl.PluralRules | null> = {
  ru: createPluralRules('ru'),
  en: createPluralRules('en'),
};

function normalizeTag(tag: string): string {
  return tag.toLowerCase().split(/[-_]/)[0] ?? '';
}

export function getSystemLanguage(): Language {
  if (typeof navigator === 'undefined') return 'en';
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of tags) {
    const base = normalizeTag(tag || '');
    if (base === 'ru') return 'ru';
    if (base === 'en') return 'en';
  }
  return 'en';
}

function readPreference(): LanguagePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'ru' || stored === 'en' || stored === 'system') return stored;
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }
  return 'system';
}

function resolveLanguage(preference: LanguagePreference): Language {
  return preference === 'system' ? getSystemLanguage() : preference;
}

let preference = readPreference();
let language = resolveLanguage(preference);
let pack = packs[language];
let version = 0;
const listeners = new Set<() => void>();

function applyDocumentLanguage(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = language;
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', pack.messages.meta.description);
}

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

applyDocumentLanguage();

if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => {
    if (preference !== 'system') return;
    const next = resolveLanguage(preference);
    if (next === language) return;
    language = next;
    pack = packs[language];
    applyDocumentLanguage();
    emit();
  });
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): number {
  return version;
}

export function setLanguagePreference(next: LanguagePreference): void {
  preference = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Keep the in-memory preference even when persistence is unavailable.
  }
  language = resolveLanguage(preference);
  pack = packs[language];
  applyDocumentLanguage();
  emit();
}

export function getLanguagePreference(): LanguagePreference {
  return preference;
}

export function getLanguage(): Language {
  return language;
}

export function messages(): Messages {
  return pack.messages;
}

export function currentLocale(): string {
  return pack.locale;
}

export function languageName(lang: Language): string {
  return lang === 'ru' ? 'Русский' : 'English';
}

function selectPluralCategory(lang: Language, count: number): keyof PluralForms {
  const rule = pluralRules[lang];
  if (rule) return rule.select(count) as keyof PluralForms;
  if (lang === 'en') return count === 1 ? 'one' : 'other';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'one';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'few';
  return 'many';
}

export function pluralize(count: number, kind: PluralKind): string {
  const forms = pack.plurals[kind];
  const category = selectPluralCategory(language, count);
  return forms[category] ?? forms.other ?? forms.many ?? forms.few ?? forms.one;
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

export function useI18n(): {
  m: Messages;
  lang: Language;
  preference: LanguagePreference;
  setPreference: (next: LanguagePreference) => void;
} {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    m: pack.messages,
    lang: language,
    preference,
    setPreference: setLanguagePreference,
  };
}
