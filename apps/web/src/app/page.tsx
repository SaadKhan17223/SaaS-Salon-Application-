import type { ReactNode } from 'react';
import { formatMoney } from '@salon/contracts';
import { translate, type Key } from '@salon/i18n';
import { DemoButton } from '@/components/account';
import { TryIt } from '@/components/try-it';
import { Avatar, BRAND, LanguageSwitch, LinkButton, Shopfront } from '@/components/ui';
import { serverLocale } from '@/lib/locale';

/** Each job shown by a small piece of the product, not by an icon. */
function Tile({ title, body, className, children }: { title: string; body: string; className: string; children: ReactNode }) {
  return (
    <section className={`flex flex-col justify-between gap-8 overflow-hidden rounded-[2rem] p-6 sm:p-8 ${className}`}>
      <div><h3 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h3><p className="mt-2 max-w-[30rem] text-lg opacity-85">{body}</p></div>
      <div aria-hidden>{children}</div>
    </section>
  );
}

export default async function Home() {
  const locale = await serverLocale();
  const t = (k: Key) => translate(locale, k);
  const n = (en: string, ur: string) => (locale === 'ur' ? ur : en);
  const rs = (minor: number) => formatMoney(minor, 'PKR', locale);
  return (
    <>
      <Shopfront bar={<><span className="truncate font-semibold sm:text-lg">{BRAND}</span><nav className="flex items-center gap-1"><LanguageSwitch /><LinkButton href="/login" look="plain">{t('home.login')}</LinkButton></nav></>}>
        <div className="mx-auto max-w-4xl px-5 pb-14 pt-8 text-center sm:pb-20 sm:pt-14">
          <h1 className="text-5xl sm:text-7xl ltr:leading-[1.02] rtl:text-4xl rtl:sm:text-6xl">{t('home.title')}</h1>
          <p className="mx-auto mt-5 max-w-[34rem] text-lg text-white/85 sm:text-xl">{t('home.lead')}</p>
          <div className="mt-8 flex flex-wrap items-start justify-center gap-3">
            <LinkButton href="/signup" look="gold" className="min-h-14 px-8 text-lg">{t('home.cta')}</LinkButton>
            <DemoButton onSign />
          </div>
          <p className="mt-4 text-white/75">{t('home.noCard')}</p>
        </div>
      </Shopfront>
      <main id="main" className="mx-auto max-w-6xl px-5">
        <section className="pb-20 pt-16 sm:pt-20"><TryIt /></section>
        <section className="pb-20">
          <h2 className="mb-8 text-center text-3xl sm:text-5xl">{t('home.f.title')}</h2>
          <div className="grid gap-4 md:grid-cols-6">
            <Tile title={t('home.f1.title')} body={t('home.f1.body')} className="bg-brand text-white md:col-span-3">
              <div className="grid gap-2.5 text-ink">
                <p className="w-fit max-w-[85%] rounded-2xl rounded-ss-md bg-white px-4 py-2.5">{t('home.f1.ask')}</p>
                <p className="w-fit max-w-[85%] justify-self-end rounded-2xl rounded-ee-md bg-marigold px-4 py-2.5">{t('home.f1.answer')} <bdi dir="ltr" className="font-semibold underline">/b/gulmohar</bdi></p>
              </div>
            </Tile>
            <Tile title={t('home.f2.title')} body={t('home.f2.body')} className="bg-gold-tint text-ink md:col-span-3">
              <div className="grid grid-cols-4 gap-2 text-center font-semibold">
                {['3:00', '3:30', '4:00', '4:30', '5:00', '5:30', '6:00', '6:30'].map((x, i) => <span key={x} className={`rounded-full py-2.5 ${i === 2 ? 'bg-brand text-white' : [1, 5].includes(i) ? 'bg-ink/8 text-soft line-through' : 'bg-white'}`}><bdi dir="ltr">{x}</bdi></span>)}
              </div>
            </Tile>
            <Tile title={t('home.f3.title')} body={t('home.f3.body')} className="bg-sheet text-ink md:col-span-4">
              <ul className="grid gap-3.5">
                {([[n('Hina', 'حنا'), 1_850_000, 100], [n('Sana', 'ثنا'), 1_420_000, 77], [n('Bilal', 'بلال'), 960_000, 52]] as const).map(([name, minor, w]) => <li key={name} className="flex items-center gap-3"><Avatar name={name} className="!size-10 !text-base" /><span className="w-12 font-medium">{name}</span><span className="h-2.5 flex-1 overflow-hidden rounded-full bg-brand-tint"><span className="block h-full rounded-full bg-brand" style={{ width: `${w}%` }} /></span><strong className="w-22 text-end">{rs(minor)}</strong></li>)}
              </ul>
            </Tile>
            <Tile title={t('home.f4.title')} body={t('home.f4.body')} className="bg-blush text-ink md:col-span-2">
              <p className="flex items-end justify-between font-semibold"><span className="text-5xl tracking-tight">Aa</span><span lang="ur" className="font-[family-name:var(--font-display)] text-6xl leading-[1.9] text-brick">اردو</span></p>
            </Tile>
          </div>
        </section>
        <section className="mx-auto max-w-3xl pb-20">
          <h2 className="mb-6 text-center text-3xl sm:text-4xl">{t('home.faq.title')}</h2>
          <div className="pane divide-y divide-rule px-6">
            {([1, 2, 3] as const).map((q) => (
              <details key={q} className="py-5">
                <summary className="cursor-pointer text-lg font-semibold">{t(`home.faq.q${q}`)}</summary>
                <p className="mt-2 text-soft">{t(`home.faq.a${q}`)}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className="sign px-5 pb-12 pt-14 text-center sm:pt-20">
        <h2 className="mx-auto max-w-3xl text-4xl sm:text-6xl">{t('home.price.title')}</h2>
        <p className="mx-auto mt-4 max-w-[34rem] text-lg text-white/85">{t('home.price.body')}</p>
        <LinkButton href="/signup" look="gold" className="mt-8 min-h-14 px-8 text-lg">{t('home.cta')}</LinkButton>
        <p className="mt-14 text-white/70">{BRAND}</p>
      </footer>
    </>
  );
}
