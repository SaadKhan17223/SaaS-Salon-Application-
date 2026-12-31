import '@fontsource-variable/schibsted-grotesk';
import '@fontsource-variable/noto-naskh-arabic';
import '@fontsource/noto-nastaliq-urdu/600.css';
import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { dirOf, translate } from '@salon/i18n';
import { Providers } from '@/components/providers';
import { serverLocale } from '@/lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const l = await serverLocale();
  const brand = process.env.NEXT_PUBLIC_BRAND_NAME || 'Salon Workspace';
  return { title: { default: `${brand}: ${translate(l, 'home.title')}`, template: `%s, ${brand}` }, description: translate(l, 'home.lead') };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await serverLocale();
  return (
    <html lang={locale} dir={dirOf(locale)}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-sheet focus:p-3">{translate(locale, 'common.skip')}</a>
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
