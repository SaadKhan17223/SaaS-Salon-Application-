import type { AppointmentStatus } from '@salon/contracts';
import { translate, type Key, type Locale } from '@salon/i18n';
import { DemoButton } from '@/components/account';
import { BRAND, LanguageSwitch, LinkButton } from '@/components/ui';
import { serverLocale } from '@/lib/locale';

type Booking = [start: number, length: number, name: [string, string], service: [string, string], status: AppointmentStatus];
const chairs: { name: [string, string]; bookings: Booking[] }[] = [
  { name: ['Hina', 'حنا'], bookings: [[0, 2, ['Mahnoor', 'ماہ نور'], ['Cut and blow-dry', 'کٹ اور بلو ڈرائی'], 'COMPLETED'], [3, 3, ['Zara', 'زارا'], ['Hair colour', 'بالوں کا رنگ'], 'IN_PROGRESS']] },
  { name: ['Sana', 'ثنا'], bookings: [[1, 2, ['Amna', 'آمنہ'], ['Facial', 'فیشل'], 'COMPLETED'], [4, 2, ['Rabia', 'رابعہ'], ['Party make-up', 'پارٹی میک اپ'], 'CONFIRMED']] },
  { name: ['Bilal', 'بلال'], bookings: [[0, 1, ['Usman', 'عثمان'], ['Beard trim', 'داڑھی ٹرم'], 'COMPLETED'], [2, 2, ['Hamza', 'حمزہ'], ['Haircut', 'ہیئر کٹ'], 'CHECKED_IN'], [5, 1, ['Ali', 'علی'], ['Shave', 'شیو'], 'CONFIRMED']] },
];
const tone: Partial<Record<AppointmentStatus, string>> = {
  COMPLETED: 'bg-leaf-tint text-leaf',
  IN_PROGRESS: 'bg-gold-tint text-gold',
  CHECKED_IN: 'bg-indigo text-white',
  CONFIRMED: 'bg-lilac text-indigo-deep',
};

/** The product's main screen, drawn small: one column per chair, time running down. */
function DaySheet({ locale }: { locale: Locale }) {
  const i = locale === 'ur' ? 1 : 0;
  return (
    <figure aria-label={translate(locale, 'home.sheet')} className="overflow-hidden rounded-t-2xl border border-b-0 border-rule bg-sheet">
      <div aria-hidden className="grid grid-cols-[3.25rem_repeat(3,minmax(0,1fr))]">
        <div className="border-b border-rule" />
        {chairs.map((c) => <div key={c.name[0]} className="border-b border-s border-rule px-3 py-3 font-semibold">{c.name[i]}</div>)}
        <div className="grid grid-rows-6 text-sm text-soft">
          {[11, 12, 1, 2, 3, 4].map((h) => <div key={h} className="h-16 pe-2 pt-1 text-end"><bdi dir="ltr">{h}:00</bdi></div>)}
        </div>
        {chairs.map((c) => (
          <div key={c.name[0]} className="relative border-s border-rule bg-[linear-gradient(to_bottom,transparent_calc(100%-1px),var(--color-rule)_0)] bg-[length:100%_4rem]">
            {c.bookings.map(([start, len, name, service, status]) => (
              <div key={start} className={`absolute inset-x-1 overflow-hidden rounded-md px-2 py-1.5 text-sm leading-snug ${tone[status]}`} style={{ top: `${start * 4 + 0.15}rem`, height: `${len * 4 - 0.3}rem` }}>
                <div className="truncate font-semibold">{name[i]}</div>
                <div className="truncate">{service[i]}</div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </figure>
  );
}

export default async function Home() {
  const locale = await serverLocale();
  const t = (k: Key) => translate(locale, k);
  return (
    <div className="mx-auto max-w-6xl px-5">
      <header className="flex flex-wrap items-center justify-between gap-2 py-5">
        <span className="font-semibold">{BRAND}</span>
        <nav className="flex items-center gap-3"><LanguageSwitch /><LinkButton href="/login" look="quiet">{t('home.login')}</LinkButton></nav>
      </header>
      <main id="main">
        <section className="grid items-end gap-10 border-b border-rule pt-10 lg:grid-cols-[5fr_6fr] lg:pt-16">
          <div className="lg:pb-20">
            <h1 className="text-[2.6rem] sm:text-6xl ltr:leading-[1.08] rtl:text-4xl rtl:sm:text-5xl">{t('home.title')}</h1>
            <p className="mt-6 max-w-[34rem] text-lg text-soft">{t('home.lead')}</p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <LinkButton href="/signup" className="px-6 text-lg">{t('home.cta')}</LinkButton>
              <span className="text-soft">{t('home.noCard')}</span>
            </div>
            <div className="mt-6"><DemoButton /></div>
          </div>
          <DaySheet locale={locale} />
        </section>
        <section className="grid gap-x-14 gap-y-12 py-20 md:grid-cols-2">
          {(['f1', 'f2', 'f3', 'f4'] as const).map((f) => (
            <div key={f}>
              <h2 className="text-2xl">{t(`home.${f}.title`)}</h2>
              <p className="mt-2 max-w-[36rem] text-soft">{t(`home.${f}.body`)}</p>
            </div>
          ))}
        </section>
        <section className="rounded-2xl bg-ink px-6 py-12 text-white sm:px-12">
          <h2 className="text-3xl sm:text-4xl">{t('home.price.title')}</h2>
          <p className="mt-3 max-w-[38rem] text-white/80">{t('home.price.body')}</p>
          <LinkButton href="/signup" look="quiet" className="mt-7 text-ink">{t('home.cta')}</LinkButton>
        </section>
        <section className="grid gap-6 py-20 lg:grid-cols-[5fr_6fr]">
          <h2 className="text-3xl">{t('home.faq.title')}</h2>
          <div>
            {([1, 2, 3] as const).map((n) => (
              <details key={n} className="border-b border-rule py-4">
                <summary className="cursor-pointer text-lg font-semibold">{t(`home.faq.q${n}`)}</summary>
                <p className="mt-2 text-soft">{t(`home.faq.a${n}`)}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
