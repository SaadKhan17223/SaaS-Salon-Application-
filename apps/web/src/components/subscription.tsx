'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AccessState } from '@salon/contracts';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Button, cx, Input, Loading, Ltr, Notice, Problem, useAction } from './ui';
import { BackToSalon, PageHead, useWorkspace } from './workspace';

export interface PlanVersion { id: string; interval: 'MONTH' | 'YEAR'; currency: string; priceMinor: number; maxStaff: number | null; maxBookingsMonth: number | null; plan: { name: string; nameUr: string | null; description: string | null; descriptionUr: string | null } }
export interface Invoice { id: string; number: number; status: 'OPEN' | 'PAID' | 'VOID' | 'REFUNDED'; amountMinor: number; currency: string; provider: string; createdAt: string; paidAt: string | null; failedAt: string | null; paymentRef: string | null; periodStart: string | null; periodEnd: string | null; planVersion: PlanVersion }
interface Data {
  access: { state: AccessState; trial: { expiresAt: string } | null };
  subscription: { status: string; provider: string; currentPeriodEnd: string; graceEndsAt: string; cancelAtPeriodEnd: boolean; planVersion: PlanVersion } | null;
  usage: { staff: number; bookings: number }; plans: PlanVersion[]; invoices: Invoice[]; providers: string[]; instructions: { en: string; ur: string };
}

export function SubscriptionPage() {
  const { t } = useI18n();
  return <><BackToSalon /><PageHead title={t('nav.subscription')} /><Subscription /></>;
}

/** Also shown when a trial or plan has ended, because paying must always be possible. */
export function Subscription() {
  const { t, locale, money, dateLong, date } = useI18n();
  const { base, business } = useWorkspace();
  const qc = useQueryClient();
  const zone = business.timezone;
  const q = useQuery({ queryKey: ['subscription', business.id], queryFn: () => api<Data>(`${base}/subscription`) });
  const [interval, setInterval] = useState<'MONTH' | 'YEAR'>('MONTH');
  const [leaving, setLeaving] = useState(false);
  const [reason, setReason] = useState('');
  const go = useAction(async (path: string, body: object) => {
    await api(`${base}/subscription/${path}`, { body });
    setLeaving(false);
    await Promise.all([qc.invalidateQueries({ queryKey: ['subscription', business.id] }), qc.invalidateQueries({ queryKey: ['ws', business.id] })]);
  });
  const d = q.data;
  if (!d) return q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />;
  const s = d.subscription;
  const state = d.access.state;
  const running = state === 'active' || state === 'past_due' || state === 'grace_period';
  const name = (v: PlanVersion) => (locale === 'ur' && v.plan.nameUr) || v.plan.name;
  const about = (v: PlanVersion) => (locale === 'ur' && v.plan.descriptionUr) || v.plan.description;
  const open = d.invoices.find((i) => i.status === 'OPEN');
  const limits = s && running ? s.planVersion : null;
  const status =
    state === 'trialing' ? t('sub.trial', { date: dateLong(d.access.trial!.expiresAt, zone) })
    : state === 'active' && s ? t(s.cancelAtPeriodEnd ? 'sub.endsOn' : 'sub.renewsOn', { date: dateLong(s.currentPeriodEnd, zone) })
    : (state === 'past_due' || state === 'grace_period') && s ? t(state === 'past_due' ? 'sub.pastDue' : 'sub.grace', { date: dateLong(s.graceEndsAt, zone) })
    : t(state === 'cancelled' ? 'sub.cancelled' : 'sub.expired');
  return (
    <div className="grid gap-10">
      <section className="glass flex flex-wrap items-end justify-between gap-5 rounded-[1.75rem] px-6 py-6">
        <div>
          <p className="text-3xl font-semibold tracking-tight"><bdi>{s && running ? name(s.planVersion) : t(state === 'trialing' ? 'sub.freeTrial' : 'sub.noPlan')}</bdi></p>
          <p className={cx('mt-1', running && state !== 'active' ? 'text-brick' : 'text-soft')}>{status}</p>
          <p className="mt-3">{t('sub.usage', { staff: d.usage.staff, bookings: d.usage.bookings })}{limits && (limits.maxStaff || limits.maxBookingsMonth) && <span className="text-soft"> {t('sub.usageLimits', { staff: limits.maxStaff ?? '∞', bookings: limits.maxBookingsMonth ?? '∞' })}</span>}</p>
        </div>
        {s && running && state === 'active' && (s.cancelAtPeriodEnd ? <Button busy={go.busy} onClick={() => go.run('cancel', { cancel: false })}>{t('sub.keep')}</Button> : !leaving && <Button look="danger" onClick={() => setLeaving(true)}>{t('sub.cancel')}</Button>)}
        {leaving && s && (
          <form onSubmit={(e) => { e.preventDefault(); go.run('cancel', { cancel: true, reason }); }} className="grid w-full gap-3">
            <p>{t('sub.cancelBody', { date: dateLong(s.currentPeriodEnd, zone) })}</p>
            <Input label={t('appt.reason')} optional value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            <div className="flex gap-2"><Button type="submit" look="danger" busy={go.busy}>{t('sub.cancel')}</Button><Button look="plain" onClick={() => setLeaving(false)}>{t('common.back')}</Button></div>
          </form>
        )}
      </section>
      <Problem error={go.error} />

      {open && (
        <section className="pane grid gap-3 px-6 py-5">
          <h2 className="text-xl">{t('sub.toPay', { amount: money(open.amountMinor, open.currency) })}</h2>
          <p className="text-soft">{name(open.planVersion)}, {t('sub.invoice')} <Ltr>#{open.number}</Ltr></p>
          {open.failedAt && <Notice>{t('sub.failed')}</Notice>}
          {open.provider === 'manual' && <><p className="whitespace-pre-wrap" dir="auto">{d.instructions[locale]}</p><p>{t('sub.quote')} <strong><Ltr>#{open.number}</Ltr></strong></p></>}
          {open.provider === 'sandbox' && (
            <>
              <Notice tone="info">{t('sub.sandbox')}</Notice>
              <div className="flex flex-wrap gap-2">
                <Button busy={go.busy} onClick={() => go.run('sandbox', { invoiceId: open.id, outcome: 'pay' })}>{t('sub.testPay')}</Button>
                <Button look="quiet" busy={go.busy} onClick={() => go.run('sandbox', { invoiceId: open.id, outcome: 'decline' })}>{t('sub.testDecline')}</Button>
              </div>
            </>
          )}
        </section>
      )}

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl">{t(running ? 'sub.change' : 'sub.choose')}</h2>
          <div className="flex rounded-full bg-white/60 p-1 shadow-[inset_0_0_0_1px_rgb(var(--line)/0.12)]">{(['MONTH', 'YEAR'] as const).map((x) => <button key={x} type="button" aria-pressed={interval === x} onClick={() => setInterval(x)} className={cx('min-h-9 rounded-full px-4', interval === x && 'bg-brand font-semibold text-white')}>{t(`sub.${x}`)}</button>)}</div>
        </div>
        {!d.plans.length || !d.providers.length ? <p className="text-soft">{t('sub.noPlans')}</p> : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {d.plans.filter((v) => v.interval === interval).map((v) => {
              const mine = running && s?.planVersion.id === v.id;
              return (
                <li key={v.id} className="pane flex flex-col gap-4 p-6">
                  <div><h3 className="text-lg font-semibold"><bdi>{name(v)}</bdi></h3>{about(v) && <p className="text-soft" dir="auto">{about(v)}</p>}</div>
                  <p><span className="text-4xl font-semibold tracking-tight">{money(v.priceMinor, v.currency)}</span> <span className="text-soft">{t(v.interval === 'MONTH' ? 'sub.perMonth' : 'sub.perYear')}</span></p>
                  <ul className="grid gap-1"><li>{v.maxStaff ? t('sub.upToStaff', { n: v.maxStaff }) : t('sub.anyStaff')}</li><li>{v.maxBookingsMonth ? t('sub.upToBookings', { n: v.maxBookingsMonth }) : t('sub.anyBookings')}</li></ul>
                  <div className="mt-auto flex flex-wrap gap-2">
                    {d.providers.map((p) => <Button key={p} look={p === d.providers[0] ? 'primary' : 'quiet'} busy={go.busy} onClick={() => go.run('checkout', { planVersionId: v.id, provider: p })}>{t(mine ? 'sub.renewEarly' : d.providers.length > 1 ? (p === 'manual' ? 'sub.viaBank' : 'sub.viaTest') : 'sub.pick')}</Button>)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-soft">{t('sub.noLostDays')}</p>
      </section>

      {d.invoices.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl">{t('sub.invoices')}</h2>
          <ul className="pane divide-y divide-rule">{d.invoices.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3"><span><Ltr>#{i.number}</Ltr> {name(i.planVersion)}<span className="block text-soft">{date(i.createdAt, zone)}{i.periodStart && i.periodEnd && <>, {t('sub.period', { from: date(i.periodStart, zone), to: date(i.periodEnd, zone) })}</>}</span></span><span className="flex items-center gap-3"><strong>{money(i.amountMinor, i.currency)}</strong><span className={cx('rounded-full px-2.5 py-0.5 text-sm font-medium', i.status === 'PAID' ? 'bg-leaf-tint text-leaf' : i.status === 'OPEN' ? 'bg-gold-tint text-gold' : 'bg-brick-tint text-brick')}>{t(`sub.status.${i.status}`)}</span></span></li>)}</ul>
        </section>
      )}
    </div>
  );
}
