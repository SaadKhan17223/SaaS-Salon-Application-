import { en, type Key } from './en';
import { ur } from './ur';

export type { Key };
export type Locale = 'en' | 'ur';
export type Params = Record<string, string | number>;

const bundles: Record<Locale, Record<Key, string>> = { en, ur };

export const isLocale = (v: unknown): v is Locale => v === 'en' || v === 'ur';
export const dirOf = (l: Locale): 'ltr' | 'rtl' => (l === 'ur' ? 'rtl' : 'ltr');
export const hasKey = (k: string): k is Key => k in en;
/** Locale tag for Intl. Both markets read Western digits. */
export const intlTag = (l: Locale): string => (l === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB');

export function translate(locale: Locale, key: Key, params?: Params): string {
  const text = bundles[locale][key];
  return params ? text.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : text;
}
