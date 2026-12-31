'use client';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MAX_SERVICES, servicesParam, type AppointmentStatus } from '@salon/contracts';
import type { Locale } from '@salon/i18n';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Slot } from '@/lib/types';
import { useFragment } from './account';
import { localDate, TimeGrid } from './appointments';
import { Button, Check, cx, Input, LanguageSwitch, LinkButton, Loading, Ltr, Names, Notice, Problem, Status, str, useAction, values } from './ui';

interface Salon {
  name: string; locale: Locale; timezone: string; phone: string; maxAdvanceDays: number; cancelWindowMin: number; autoConfirm: boolean;
  branch: { name: string; address: string | null; city: string | null };
  services: { id: string; name: string; nameUr: string | null; description: string | null; durationMin: number; priceMinor: number; currency: string; category: { name: string; nameUr: string | null } | null }[];
  staff: { id: string; name: string; title: string | null; serviceIds: string[] }[];
}

function Page({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-5 pb-20 pt-5">
      <header className="flex items-start justify-between gap-4"><div><h1 className="text-4xl" dir="auto">{title}</h1>{sub && <p className="mt-1 text-soft" dir="auto">{sub}</p>}</div><LanguageSwitch /></header>
      <main id="main" className="pt-7">{children}</main>
    </div>
  );
}

/** Two weeks of days as large targets, plus a date field for anything further. */
function DayPicker({ value, onChange, timezone, maxDays }: { value: string; onChange: (d: string) => void; timezone: string; maxDays: number }) {
  const { t, weekday } = useI18n();
  const today = DateTime.now().setZone(timezone).startOf('day');
  return (
    <div className="grid gap-3">
      <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-2">
        {Array.from({ length: Math.min(14, maxDays + 1) }, (_, i) => today.plus({ days: i })).map((d) => {
          const iso = d.toISODate()!;
          return <button key={iso} type="button" aria-pressed={iso === value} onClick={() => onChange(iso)} className={cx('min-w-16 shrink-0 rounded-2xl border px-2 py-2.5 text-center transition-colors', iso === value ? 'border-indigo bg-indigo text-white' : 'border-white bg-white/70 shadow-[inset_0_0_0_1px_rgb(36_29_59/0.1)] hover:bg-white')}><span className="block text-sm">{weekday(d.weekday, 'short')}</span><span className="block text-lg font-semibold">{d.day}</span></button>;
        })}
      </div>
      <input type="date" aria-label={t('appt.date')} value={value} min={today.toISODate()!} max={today.plus({ days: maxDays }).toISODate()!} onChange={(e) => e.target.value && onChange(e.target.value)} className="control !w-auto justify-self-start" />
    </div>
  );
}

const Picked = ({ children, onChange }: { children: ReactNode; onChange: () => void }) => {
  const { t } = useI18n();
  return <div className="pane mb-3 flex items-center justify-between gap-3 !rounded-2xl px-5 py-2.5"><div className="min-w-0">{children}</div><Button look="plain" onClick={onChange}>{t('book.change')}</Button></div>;
};

export function BookingPage() {
  const { slug } = useParams<{ slug: string }>();
  const { t, locale, setLocale, money, duration, time, dateLong } = useI18n();
  const q = useQuery({ queryKey: ['salon', slug], queryFn: () => api<Salon>(`/public/salons/${slug}`) });
  const [picked, setPicked] = useState<string[]>([]);
  const [choosing, setChoosing] = useState(true);
  const [staffId, setStaff] = useState('');
  const [date, setDate] = useState('');
  const [startsAt, pick] = useState<string | null>(null);
  const [done, setDone] = useState<{ reference: string; status: AppointmentStatus; token: string } | null>(null);
  const key = useRef('');
  const salon = q.data;
  const day = date || (salon ? localDate(new Date(), salon.timezone) : '');
  const chosen = picked.map((serviceId) => ({ serviceId, staffId: staffId || null }));
  const param = servicesParam(chosen);
  const slots = useQuery({
    queryKey: ['public-slots', slug, param, day],
    enabled: !choosing && !!day,
    staleTime: 0,
    queryFn: () => api<Slot[]>(`/public/salons/${slug}/availability?${new URLSearchParams({ services: param, date: day })}`),
  });
  // First visit with no saved choice: use the salon's language.
  useEffect(() => {
    if (salon && salon.locale !== locale && !document.cookie.includes('lang=')) setLocale(salon.locale, false);
  }, [salon, locale, setLocale]);
  useEffect(() => { key.current = crypto.randomUUID(); }, [param, startsAt]);
  const lastBody = useRef('');
  const book = useAction(async (f: FormData) => {
    const body = { services: chosen, startsAt, name: str(f, 'name'), phone: str(f, 'phone'), email: str(f, 'email') || null, emailReminder: f.has('emailReminder'), notes: str(f, 'notes') };
    const sent = JSON.stringify(body);
    if (lastBody.current && lastBody.current !== sent) key.current = crypto.randomUUID();
    lastBody.current = sent;
    try {
      setDone(await api(`/public/salons/${slug}/bookings`, { body, key: key.current }));
      window.scrollTo(0, 0);
    } catch (e) {
      if (e instanceof ApiError && e.code.startsWith('SLOT_')) await slots.refetch();
      throw e;
    }
  });

  if (!salon) {
    if (!q.error) return <Page title=""><Loading /></Page>;
    const code = q.error instanceof ApiError ? q.error.code : '';
    return <Page title={t(code === 'BOOKING_CLOSED' ? 'book.closed' : 'book.salonMissing')}>{code !== 'BOOKING_CLOSED' && code !== 'NOT_FOUND' && <Problem error={q.error} retry={() => q.refetch()} />}</Page>;
  }
  const label = (x: { name: string; nameUr: string | null }) => (locale === 'ur' && x.nameUr) || x.name;
  const services = picked.flatMap((id) => salon.services.filter((s) => s.id === id));
  // One person can only be named when they do everything chosen.
  const people = salon.staff.filter((p) => picked.every((id) => p.serviceIds.includes(id)));
  const minutes = services.reduce((n, s) => n + s.durationMin, 0);
  const price = money(services.reduce((n, s) => n + s.priceMinor, 0), services[0]?.currency ?? 'PKR');
  const toggle = (id: string) => { setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]); setStaff(''); pick(null); };
  const sub = [salon.branch.address, salon.branch.city].filter(Boolean).join(', ');
  const zone = salon.timezone;

  if (done && startsAt) {
    return (
      <Page title={t('book.done')} sub={salon.name}>
        <div className="grid gap-6">
          {done.status === 'PENDING_CONFIRMATION' && <Notice tone="info">{t('book.pending')}</Notice>}
          <p className="text-2xl font-semibold">{dateLong(startsAt, zone)}, {time(startsAt, zone)}</p>
          <p><Names list={services.map(label)} />, {price}<br />{t('appt.reference')}: <strong><Ltr>{done.reference}</Ltr></strong></p>
          <p className="text-soft">{t('book.manage')}</p>
          <LinkButton href={`/booking#${done.token}`} className="justify-self-start">{t('book.manageOpen')}</LinkButton>
        </div>
      </Page>
    );
  }

  if (choosing) {
    const groups = [...new Set(salon.services.map((s) => (s.category ? label(s.category) : '')))];
    return (
      <Page title={salon.name} sub={sub}>
        <h2 className="mb-4 text-xl">{t('book.choose')}</h2>
        {!salon.services.length && <Notice tone="info">{t('book.noServices')}</Notice>}
        <div className="grid gap-7 pb-24">
          {groups.map((g) => (
            <section key={g}>
              {g && <h3 className="mb-1 font-semibold text-soft">{g}</h3>}
              <ul className="pane divide-y divide-rule overflow-hidden">
                {salon.services.filter((s) => (s.category ? label(s.category) : '') === g).map((s) => (
                  <li key={s.id}>
                    <label className="flex w-full cursor-pointer items-center gap-4 px-5 py-4 transition-colors hover:bg-white/70 has-checked:bg-lilac/70">
                      <input type="checkbox" className="size-6 shrink-0 accent-indigo" checked={picked.includes(s.id)} disabled={!picked.includes(s.id) && picked.length >= MAX_SERVICES} onChange={() => toggle(s.id)} />
                      <span className="min-w-0 flex-1"><bdi className="block text-lg font-medium">{label(s)}</bdi>{s.description && <span className="block text-soft" dir="auto">{s.description}</span>}<span className="text-soft">{duration(s.durationMin)}</span></span>
                      <span className="shrink-0 font-semibold">{money(s.priceMinor, s.currency)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {picked.length > 0 && (
          <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10">
            <div className="glass mx-auto flex max-w-xl items-center justify-between gap-4 rounded-full py-2.5 pe-3 ps-7"><p role="status"><strong>{price}</strong><span className="block text-soft">{duration(minutes)}</span></p><Button onClick={() => { setChoosing(false); window.scrollTo(0, 0); }}>{t('book.continue')}</Button></div>
          </div>
        )}
      </Page>
    );
  }

  return (
    <Page title={salon.name} sub={sub}>
      <Picked onChange={() => { setChoosing(true); pick(null); }}><span className="font-semibold"><Names list={services.map(label)} /></span><span className="block text-soft">{duration(minutes)}, {price}</span></Picked>
      {startsAt ? (
        <>
          <Picked onChange={() => pick(null)}><span className="font-semibold">{dateLong(startsAt, zone)}, {time(startsAt, zone)}</span><span className="block text-soft"><bdi>{people.find((p) => p.id === staffId)?.name ?? t('book.anyone')}</bdi></span></Picked>
          <form onSubmit={(e) => book.run(values(e))} className="glass mt-5 grid gap-5 rounded-[2rem] p-6 sm:p-8">
            <h2 className="text-xl">{t('book.you')}</h2>
            <Input label={t('book.name')} name="name" autoComplete="name" maxLength={120} />
            <Input label={t('book.phone')} name="phone" type="tel" autoComplete="tel" />
            <Input label={t('book.email')} name="email" type="email" autoComplete="email" optional />
            <Check name="emailReminder" label={t('book.reminder')} />
            <Input label={t('book.note')} name="notes" optional maxLength={500} />
            <p className="text-soft">{t('book.policy', { time: duration(salon.cancelWindowMin) })}</p>
            <Problem error={book.error} />
            <Button type="submit" busy={book.busy} className="text-lg">{t('book.submit', { time: time(startsAt, zone) })}</Button>
          </form>
        </>
      ) : (
        <div className="mt-7 grid gap-7">
          {people.length ? (
          <fieldset>
            <legend className="mb-3 text-xl font-semibold">{t('book.with')}</legend>
            <div className="flex flex-wrap gap-2">
              {[{ id: '', name: t('book.anyone') }, ...people].map((p) => <label key={p.id} className={cx('flex min-h-11 cursor-pointer items-center rounded-full border px-5 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo', staffId === p.id ? 'border-indigo bg-indigo font-semibold text-white' : 'border-white bg-white/70 shadow-[inset_0_0_0_1px_rgb(36_29_59/0.12)] hover:bg-white')}><input type="radio" name="staff" className="sr-only" checked={staffId === p.id} onChange={() => setStaff(p.id)} /><bdi>{p.name}</bdi></label>)}
            </div>
          </fieldset>
          ) : <Notice tone="info">{t('book.split')}</Notice>}
          <section className="grid gap-4"><h2 className="text-xl">{t('book.when')}</h2><DayPicker value={day} onChange={setDate} timezone={zone} maxDays={salon.maxAdvanceDays} /><Problem error={slots.error} retry={() => slots.refetch()} />{!slots.error && <TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={zone} empty={t('book.noTimes')} />}</section>
        </div>
      )}
    </Page>
  );
}

interface Booking {
  reference: string; status: AppointmentStatus; services: { name: string; startsAt: string; staffName: string }[]; startsAt: string; endsAt: string; priceMinor: number; currency: string; canChange: boolean;
  salon: { name: string; slug: string; phone: string; timezone: string; maxAdvanceDays: number };
}

export function ManageBookingPage() {
  const { t, time, dateLong, money } = useI18n();
  const token = useFragment();
  const q = useQuery({ queryKey: ['booking', token], enabled: !!token, queryFn: () => api<Booking>(`/public/bookings/${token}`) });
  const [mode, setMode] = useState<'view' | 'cancel' | 'move'>('view');
  const [date, setDate] = useState('');
  const [moved, setMoved] = useState(false);
  const [startsAt, pick] = useState<string | null>(null);
  const b = q.data;
  const day = date || (b ? localDate(b.startsAt, b.salon.timezone) : '');
  const slots = useQuery({ queryKey: ['public-slots', 'move', token, b?.startsAt, day], enabled: mode === 'move' && !!b, queryFn: () => api<Slot[]>(`/public/bookings/${token}/availability?date=${day}`) });
  const cancel = useAction(async () => { await api(`/public/bookings/${token}/cancel`, { body: {} }); await q.refetch(); setMode('view'); });
  const move = useAction(async () => { await api(`/public/bookings/${token}/reschedule`, { body: { startsAt } }); await q.refetch(); setMode('view'); setMoved(true); });
  if (token === '' || (q.error instanceof ApiError && q.error.status === 404)) return <Page title={t('book.notFound')}>{null}</Page>;
  if (!b) return <Page title="">{q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />}</Page>;
  const zone = b.salon.timezone;
  const live = b.status === 'CONFIRMED' || b.status === 'PENDING_CONFIRMATION';
  return (
    <Page title={b.salon.name}>
      <div className="grid gap-5">
        {moved && mode === 'view' && <Notice tone="ok">{t('book.moved')}</Notice>}
        <div className="justify-self-start"><Status value={b.status} /></div>
        <p className="text-2xl font-semibold">{dateLong(b.startsAt, zone)}, {time(b.startsAt, zone)}</p>
        <ul className="pane px-5">{b.services.map((x) => <li key={x.name + x.startsAt} className="flex justify-between gap-4 border-b border-rule py-2.5 last:border-b-0"><span><bdi className="font-medium">{x.name}</bdi><span className="block text-soft"><bdi>{x.staffName}</bdi></span></span><span>{time(x.startsAt, zone)}</span></li>)}</ul>
        <p>{t('appt.total')}: <strong>{money(b.priceMinor, b.currency)}</strong><br />{t('appt.reference')}: <strong><Ltr>{b.reference}</Ltr></strong></p>
        <Problem error={cancel.error ?? move.error} />
        {live && !b.canChange && <Notice tone="info">{t('book.locked', { phone: `\u2066${b.salon.phone}\u2069` })}</Notice>}
        {live && b.canChange && mode === 'view' && <div className="flex flex-wrap gap-3"><Button onClick={() => { setMode('move'); setMoved(false); }}>{t('book.move')}</Button><Button look="danger" onClick={() => setMode('cancel')}>{t('book.cancel')}</Button></div>}
        {mode === 'cancel' && <div className="flex flex-wrap gap-3"><Button look="danger" busy={cancel.busy} onClick={() => cancel.run()}>{t('book.cancelConfirm')}</Button><Button look="quiet" onClick={() => setMode('view')}>{t('book.keep')}</Button></div>}
        {mode === 'move' && <div className="grid gap-5"><DayPicker value={day} onChange={(d) => { setDate(d); pick(null); }} timezone={zone} maxDays={b.salon.maxAdvanceDays} /><TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={zone} empty={t('book.noTimes')} /><div className="flex gap-3"><Button disabled={!startsAt} busy={move.busy} onClick={() => move.run()}>{t('appt.moveHere')}</Button><Button look="plain" onClick={() => setMode('view')}>{t('common.back')}</Button></div></div>}
        {!live && <LinkButton look="quiet" href={`/b/${b.salon.slug}`} className="justify-self-start">{t('book.again')}</LinkButton>}
      </div>
    </Page>
  );
}
