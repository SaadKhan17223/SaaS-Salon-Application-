'use client';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { Avatar, Button, Chips, cx } from './ui';

const PRICE = 150_000;

/** The Today screen on the homepage, small but working: Start, Finish, Received. Nothing is saved. */
export function TryIt() {
  const { t, money, locale } = useI18n();
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [method, setMethod] = useState<'CASH' | 'CARD' | 'JAZZCASH'>('CASH');
  const n = (en: string, ur: string) => (locale === 'ur' ? ur : en);
  const row = (name: string, what: string, action?: React.ReactNode, faded?: boolean) => (
    <li className={cx('flex items-center gap-2.5 px-3 py-2.5', faded && 'opacity-60')}><Avatar name={name} className="!size-10 !text-base" /><span className="min-w-0 flex-1"><span className="block truncate font-medium leading-snug">{name}</span><span className="block truncate text-sm text-soft">{what}</span></span>{action}</li>
  );
  const sara = n('Sara Malik', 'سارہ ملک');
  const cut = n('Haircut', 'ہیئر کٹ');
  const group = (title: string, children: React.ReactNode) => <section><h3 className="mb-1.5 font-semibold">{title}</h3><ul className="divide-y divide-rule rounded-2xl bg-sheet">{children}</ul></section>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-center gap-7 lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-14">
      <div className="max-w-md text-center lg:justify-self-end lg:text-start">
        <h2 className="text-[1.7rem] sm:text-4xl">{t('home.try.title')}</h2>
        <p role="status" className="mt-3 min-h-14 text-xl text-soft">{t(`home.try.${step}`)}</p>
      </div>
      <div role="group" aria-label={t('home.sheet')} className="relative w-[19.5rem] max-w-full overflow-hidden rounded-[2.6rem] border-[7px] border-ink bg-paper shadow-[0_40px_70px_-34px_rgb(var(--shade)/0.65)]">
        <div className="sign flex items-center justify-between px-5 pb-3 pt-4"><span className="font-semibold">Gulmohar Salon</span><span aria-hidden className="grid size-7 place-items-center rounded-full bg-marigold text-sm font-semibold text-ink">N</span></div>
        <div className="grid h-[27rem] content-start gap-4 p-3.5">
          <div className="flex gap-2 [&_span]:block [&_strong]:block [&_strong]:text-2xl [&_strong]:tracking-tight">
            <p className="flex-1 rounded-2xl bg-brand-tint px-3 py-2 text-sm text-brand-deep"><strong>{step === 3 ? 2 : 3}</strong><span>{t('today.left')}</span></p>
            <p className="flex-[1.7] rounded-2xl bg-marigold px-3 py-2 text-sm text-ink"><strong>{money(650_000 + (step === 3 ? PRICE : 0), 'PKR')}</strong><span>{t('today.received')}</span></p>
          </div>
          {step === 1 || step === 2 ? group(t('today.chair'), row(sara, cut, <Button look="gold" className="!min-h-10 !px-4" onClick={() => setStep(2)}>{t('visit.finish')}</Button>)) : null}
          {step === 0 && group(t('queue.waiting'), row(sara, cut, <Button className="!min-h-10 !px-4" onClick={() => setStep(1)}>{t('visit.start')}</Button>))}
          {group(t('today.next'), <>{row(n('Usman Ghani', 'عثمان غنی'), n('Beard trim', 'داڑھی ٹرم'))}{row(n('Rabia Saleem', 'رابعہ سلیم'), n('Party make-up', 'پارٹی میک اپ'))}</>)}
          {step === 3 && group(t('status.COMPLETED'), row(sara, `${cut}, ${money(PRICE, 'PKR')}`, undefined, true))}
        </div>
        {step === 2 && (
          <div className="absolute inset-0 flex items-end bg-ink/45">
            <div className="grid w-full animate-[arrive_0.24s_ease-out] gap-4 rounded-t-3xl bg-sheet p-5">
              <p className="text-soft">{sara}, {cut}<strong className="block text-4xl font-semibold tracking-tight text-ink">{money(PRICE, 'PKR')}</strong></p>
              <Chips label={t('pay.how')} value={method} onChange={setMethod} options={[['CASH', t('method.CASH')], ['CARD', t('method.CARD')], ['JAZZCASH', t('method.JAZZCASH')]]} />
              <Button look="gold" className="min-h-13 text-lg" onClick={() => setStep(3)}>{t('pay.got', { amount: money(PRICE, 'PKR') })}</Button>
            </div>
          </div>
        )}
      </div>
      <div className="lg:justify-self-start">
        <ol aria-hidden className="flex gap-1.5 sm:gap-2.5 lg:grid lg:gap-4">
          {([t('visit.start'), t('visit.finish'), t('pay.received')]).map((x, i) => <li key={i} className={cx('flex items-center gap-2 rounded-full px-3 py-2 font-semibold transition-colors sm:gap-3 sm:px-4 lg:text-xl', step > i ? 'bg-leaf-tint text-leaf' : step === i ? 'bg-brand text-white' : 'bg-white/70 text-soft')}><span>{step > i ? '✓' : i + 1}</span>{x}</li>)}
        </ol>
        <div className="mt-3 flex min-h-11 justify-center lg:justify-start">{step === 3 && <Button look="plain" onClick={() => setStep(0)}>{t('home.try.again')}</Button>}</div>
      </div>
    </div>
  );
}
