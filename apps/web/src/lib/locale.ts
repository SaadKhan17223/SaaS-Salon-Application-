import { cookies, headers } from 'next/headers';
import { isLocale, type Locale } from '@salon/i18n';

/** Saved choice first, then the browser's preference. */
export async function serverLocale(): Promise<Locale> {
  const saved = (await cookies()).get('lang')?.value;
  if (isLocale(saved)) return saved;
  return /^ur\b/i.test((await headers()).get('accept-language') ?? '') ? 'ur' : 'en';
}
