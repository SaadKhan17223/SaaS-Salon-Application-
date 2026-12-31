'use client';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { formatMoney } from '@salon/contracts';
import { hasKey, intlTag, translate, type Key, type Locale, type Params } from '@salon/i18n';
import { api } from './api';

function build(locale: Locale) {
  const tag = intlTag(locale);
  const fmt = (o: Intl.DateTimeFormatOptions) => (d: string | Date, timeZone: string) => new Intl.DateTimeFormat(tag, { ...o, timeZone }).format(new Date(d));
  // Isolated left-to-right, so Urdu text shows "10:00 AM" and not "AM 10:00".
  const clock = fmt({ hour: 'numeric', minute: '2-digit', hour12: true });
  const time = (d: string | Date, zone: string) => (locale === 'ur' ? `\u2066${clock(d, zone)}\u2069` : clock(d, zone));
  const day = fmt({ day: 'numeric', month: 'short' });
  const t = (key: Key, params?: Params) => translate(locale, key, params);
  return {
    locale,
    t,
    errorText: (code: string) => t(hasKey(`error.${code}`) ? (`error.${code}` as Key) : 'error.INTERNAL'),
    money: (minor: number, currency: string) => formatMoney(minor, currency, locale),
    time,
    date: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
    /** With the year only when it is far enough away to be mistaken. */
    dateLong: (d: string | Date, zone: string) => fmt({ weekday: 'long', day: 'numeric', month: 'long', ...(Math.abs(new Date(d).getTime() - Date.now()) > 300 * 86_400_000 ? { year: 'numeric' } : {}) })(d, zone),
    dateTime: (d: string | Date, zone: string) => `${day(d, zone)}${locale === 'ur' ? '،' : ','} ${time(d, zone)}`,
    /** ISO weekday, 1 = Monday. 4 January 2027 is a Monday. */
    weekday: (n: number, style: 'long' | 'short' = 'long') =>
      new Intl.DateTimeFormat(tag, { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, 0, 3 + n))),
    duration: (min: number) => (min % 60 || !min ? t('common.minutes', { n: min }) : min === 60 ? t('dur.hour') : t('dur.hours', { n: min / 60 })),
    setLocale: async (next: Locale, signedIn: boolean) => {
      document.cookie = `lang=${next}; path=/; max-age=31536000; samesite=lax`;
      if (signedIn) await api('/auth/me', { method: 'PATCH', body: { locale: next } }).catch(() => undefined);
      location.reload();
    },
  };
}

export type I18n = ReturnType<typeof build>;
const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <Ctx.Provider value={useMemo(() => build(locale), [locale])}>{children}</Ctx.Provider>;
}
export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider is missing');
  return v;
}
