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
  COMPLETED: 'bg-done text-soft',
  IN_PROGRESS: 'bg-gold-tint text-gold',
  CHECKED_IN: 'bg-brand text-white',
  CONFIRMED: 'bg-brand-tint text-brand-deep',
};

/** The salon's mirror, reflecting the day: one column per chair, time running down. */
function Mirror({ locale }: { locale: Locale }) {
  const i = locale === 'ur' ? 1 : 0;
  return (
    <figure aria-label={translate(locale, 'home.sheet')} className="relative mx-auto w-full max-w-[34rem]">
      <div aria-hidden className="glass overflow-hidden rounded-b-[2.25rem] rounded-t-[17rem] p-2.5 sm:p-3.5">
        <div className="overflow-hidden rounded-b-[1.6rem] rounded-t-[16.4rem] bg-[linear-gradient(170deg,rgb(255_255_255/0.85),rgb(255_255_255/0.45))] shadow-[inset_0_2px_6px_rgb(var(--shade)/0.1)]">
          <p className="grid h-40 place-content-end justify-center pb-5 text-center sm:h-52 sm:pb-8">
            <span className="text-6xl font-semibold tracking-tighter sm:text-7xl"><bdi dir="ltr">2:15</bdi></span>
          </p>
          <div className="grid grid-cols-[2.75rem_repeat(3,minmax(0,1fr))] pe-2 sm:grid-cols-[3.25rem_repeat(3,minmax(0,1fr))]">
            <div />
            {chairs.map((c) => <div key={c.name[0]} className="px-1 pb-2 text-center font-semibold">{c.name[i]}</div>)}
            <div className="grid grid-rows-6 text-xs text-soft sm:text-sm">
              {[11, 12, 1, 2, 3, 4].map((h) => <div key={h} className="h-14 pe-2 pt-0.5 text-end"><bdi dir="ltr">{h}:00</bdi></div>)}
            </div>
            {chairs.map((c) => (
              <div key={c.name[0]} className="relative">
                {c.bookings.map(([start, len, name, service, status]) => (
                  <div key={start} className={`absolute inset-x-0.5 overflow-hidden rounded-2xl px-2.5 py-1.5 text-sm leading-snug shadow-[inset_0_1px_0_rgb(255_255_255/0.7)] sm:inset-x-1 ${tone[status]}`} style={{ top: `${start * 3.5 + 0.12}rem`, height: `${len * 3.5 - 0.24}rem` }}>
                    <div className="truncate font-semibold">{name[i]}</div>
                    <div className="truncate">{service[i]}</div>
                  </div>
                ))}
              </div>
            ))}
            <div className="col-span-4 h-3" />
          </div>
        </div>
      </div>
    </figure>
  );
}

export default async function Home() {
  const locale = await serverLocale();
  const t = (k: Key) => translate(locale, k);
  return (
    <div className="mx-auto max-w-6xl px-5">
      <header className="glass sticky top-3 z-20 mt-3 flex items-center justify-between gap-2 rounded-full py-2 pe-2 ps-6">
        <span className="truncate font-semibold">{BRAND}</span>
        <nav className="flex items-center gap-2"><LanguageSwitch /><LinkButton href="/login" look="quiet">{t('home.login')}</LinkButton></nav>
      </header>
      <main id="main">
        <section className="grid items-center gap-14 pb-10 pt-14 lg:grid-cols-[1fr_1fr] lg:pt-16">
          <div>
            <h1 className="text-5xl sm:text-7xl ltr:leading-[1.02] rtl:text-4xl rtl:sm:text-5xl">{t('home.title')}</h1>
            <p className="mt-6 max-w-[32rem] text-lg text-soft">{t('home.lead')}</p>
            <div className="mt-9 flex flex-wrap items-center gap-x-5 gap-y-3">
              <LinkButton href="/signup" className="min-h-13 px-8 text-lg">{t('home.cta')}</LinkButton>
              <span className="text-soft">{t('home.noCard')}</span>
            </div>
            <div className="mt-7"><DemoButton /></div>
          </div>
          <Mirror locale={locale} />
        </section>
        <section className="grid gap-x-16 gap-y-14 py-20 md:grid-cols-2 lg:py-28">
          {(['f1', 'f2', 'f3', 'f4'] as const).map((f) => (
            <div key={f}>
              <h2 className="text-3xl">{t(`home.${f}.title`)}</h2>
              <p className="mt-3 max-w-[34rem] text-lg text-soft">{t(`home.${f}.body`)}</p>
            </div>
          ))}
        </section>
        <section className="glass rounded-[2.5rem] px-6 py-14 text-center sm:px-12 sm:py-20">
          <h2 className="mx-auto max-w-3xl text-4xl sm:text-5xl">{t('home.price.title')}</h2>
          <p className="mx-auto mt-4 max-w-[36rem] text-lg text-soft">{t('home.price.body')}</p>
          <LinkButton href="/signup" className="mt-8 min-h-13 px-8 text-lg">{t('home.cta')}</LinkButton>
        </section>
        <section className="mx-auto max-w-3xl py-20 lg:py-28">
          <h2 className="mb-6 text-center text-3xl sm:text-4xl">{t('home.faq.title')}</h2>
          <div className="pane divide-y divide-rule px-6">
            {([1, 2, 3] as const).map((n) => (
              <details key={n} className="py-5">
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
