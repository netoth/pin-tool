export type Language = 'ru' | 'en';
export type LanguagePreference = 'system' | Language;

export type PluralKind =
  | 'window'
  | 'pin'
  | 'edge'
  | 'record'
  | 'object'
  | 'image'
  | 'imageReceived'
  | 'recordReceived';

export interface PluralForms {
  one: string;
  few?: string;
  many?: string;
  other?: string;
}
