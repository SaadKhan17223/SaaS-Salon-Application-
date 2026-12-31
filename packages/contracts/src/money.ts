// Amounts are integers in the currency's ISO 4217 minor unit. Never do float arithmetic on them.
const ZERO = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
const THREE = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

export const currencyExponent = (currency: string): number => (ZERO.has(currency) ? 0 : THREE.has(currency) ? 3 : 2);

export function formatMoney(minor: number, currency: string, locale: string): string {
  const exp = currencyExponent(currency);
  const whole = minor % 10 ** exp === 0;
  return new Intl.NumberFormat(locale === 'ur' ? 'ur-PK' : currency === 'PKR' ? 'en-PK' : 'en-GB', {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : exp,
    maximumFractionDigits: exp,
  }).format(minor / 10 ** exp);
}

/** Parses typed text such as "1,500" or "12.50". Returns null when it is not a valid amount. */
export function parseMoney(text: string, currency: string): number | null {
  const exp = currencyExponent(currency);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim().replace(/,/g, ''));
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > exp) return null;
  const minor = Number(m[1] + frac.padEnd(exp, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}
