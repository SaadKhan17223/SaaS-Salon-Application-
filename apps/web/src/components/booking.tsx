'use client';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppointmentStatus } from '@salon/contracts';
import type { Locale } from '@salon/i18n';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Slot } from '@/lib/types';
import { useFragment } from './account';
import { localDate, TimeGrid } from './appointments';
import { Button, cx, Input, LanguageSwitch, LinkButton, Loading, Ltr, Notice, Problem, Status, str, useAction, values } from './ui';

interface Salon {
  name: string; locale: Locale; timezone: string; phone: string; maxAdvanceDays: number; cancelWindowMin: number; autoConfirm: boolean;
  branch: { name: string; address: string | null; city: string | null };
  services: { id: string; name: string; nameUr: string | null; description: string | null; durationMin: number; priceMinor: number; currency: string; category: { name: string; nameUr: string | null } | null }[];
  staff: { id: string; name: string; title: string | null; serviceIds: string[] }[];
}

function Page({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-5 pb-20 pt-5">
      <header className="flex items-start justify-between gap-4 border-b border-rule pb-5"><div><h1 className="text-3xl" dir="auto">{title}</h1>{sub && <p className="mt-1 text-soft" dir="auto">{sub}</p>}</div><LanguageSwitch /></header>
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
          return <button key={iso} type="button" aria-pressed={iso === value} onClick={() => onChange(iso)} className={cx('min-w-15 shrink-0 rounded-lg border px-2 py-1.5 text-center', iso === value ? 'border-indigo bg-indigo text-white' : 'border-rule-strong bg-sheet hover:bg-lilac')}><span className="block text-sm">{weekday(d.weekday, 'short')}</span><span className="block text-lg font-semibold">{d.day}</span></button>;
        })}
      </div>
      <input type="date" aria-label={t('appt.date')} value={value} min={today.toISODate()!} max={today.plus({ days: maxDays }).toISODate()!} onChange={(e) => e.target.value && onChange(e.target.value)} className="control !w-auto justify-self-start" />
    </div>
  );
}

const Picked = ({ children, onChange }: { children: ReactNode; onChange: () => void }) => {
  const { t } = useI18n();
  return <div className="flex items-center justify-between gap-3 border-b border-rule py-2"><div className="min-w-0">{children}</div><Button look="plain" onClick={onChange}>{t('book.change')}</Button></div>;
};

export function BookingPage() {
  const { slug } = useParams<{ slug: string }>();
  const { t, locale, setLocale, money, duration, time, dateLong } = useI18n();
  const q = useQuery({ queryKey: ['salon', slug], queryFn: () => api<Salon>(`/public/salons/${slug}`) });
  const [serviceId, setService] = useState<string | null>(null);
  const [staffId, setStaff] = useState('');
  const [date, setDate] = useState('');
  const [startsAt, pick] = useState<string | null>(null);
  const [done, setDone] = useState<{ reference: string; status: AppointmentStatus; token: string } | null>(null);
  const key = useRef('');
  const salon = q.data;
  const day = date || (salon ? localDate(new Date(), salon.timezone) : '');
  const slots = useQuery({
    queryKey: ['public-slots', slug, serviceId, staffId, day],
    enabled: !!serviceId && !!day,
    staleTime: 0,
    queryFn: () => api<Slot[]>(`/public/salons/${slug}/availability?${new URLSearchParams({ serviceId: serviceId!, date: day, ...(staffId && { staffId }) })}`),
  });
  // First visit with no saved choice: use the salon's language.
  useEffect(() => {
    if (salon && salon.locale !== locale && !document.cookie.includes('lang=')) setLocale(salon.locale, false);
  }, [salon, locale, setLocale]);
  useEffect(() => { key.current = crypto.randomUUID(); }, [serviceId, staffId, startsAt]);
  const lastBody = useRef('');
  const book = useAction(async (f: FormData) => {
    const body = { serviceId, staffId: staffId || null, startsAt, name: str(f, 'name'), phone: str(f, 'phone'), email: str(f, 'email') || null, notes: str(f, 'notes') };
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
  const service = salon.services.find((s) => s.id === serviceId);
  const people = salon.staff.filter((s) => serviceId && s.serviceIds.includes(serviceId));
  const sub = [salon.branch.address, salon.branch.city].filter(Boolean).join(', ');
  const zone = salon.timezone;

  if (done && service && startsAt) {
    return (
      <Page title={t('book.done')} sub={salon.name}>
        <div className="grid gap-6">
          {done.status === 'PENDING_CONFIRMATION' && <Notice tone="info">{t('book.pending')}</Notice>}
          <p className="text-2xl font-semibold">{dateLong(startsAt, zone)}, {time(startsAt, zone)}</p>
          <p>{label(service)}, {money(service.priceMinor, service.currency)}<br />{t('appt.reference')}: <strong><Ltr>{done.reference}</Ltr></strong></p>
          <p className="text-soft">{t('book.manage')}</p>
          <LinkButton href={`/booking#${done.token}`} className="justify-self-start">{t('book.manageOpen')}</LinkButton>
        </div>
      </Page>
    );
  }

  if (!service) {
    const groups = [...new Set(salon.services.map((s) => (s.category ? label(s.category) : '')))];
    return (
      <Page title={salon.name} sub={sub}>
        <h2 className="mb-4 text-xl">{t('book.choose')}</h2>
        {!salon.services.length && <Notice tone="info">{t('book.noServices')}</Notice>}
        <div className="grid gap-7">
          {groups.map((g) => (
            <section key={g}>
              {g && <h3 className="mb-1 font-semibold text-soft">{g}</h3>}
              <ul className="divide-y divide-rule border-y border-rule">
                {salon.services.filter((s) => (s.category ? label(s.category) : '') === g).map((s) => (
                  <li key={s.id}><button type="button" onClick={() => { setService(s.id); setStaff(''); pick(null); window.scrollTo(0, 0); }} className="flex w-full items-center justify-between gap-4 py-4 text-start hover:bg-lilac/50"><span className="min-w-0"><bdi className="block text-lg font-medium">{label(s)}</bdi>{s.description && <span className="block text-soft" dir="auto">{s.description}</span>}<span className="text-soft">{duration(s.durationMin)}</span></span><span className="shrink-0 font-semibold">{money(s.priceMinor, s.currency)}</span></button></li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Page>
    );
  }

  return (
    <Page title={salon.name} sub={sub}>
      <Picked onChange={() => { setService(null); pick(null); }}><bdi className="font-semibold">{label(service)}</bdi><span className="block text-soft">{duration(service.durationMin)}, {money(service.priceMinor, service.currency)}</span></Picked>
      {startsAt ? (
        <>
          <Picked onChange={() => pick(null)}><span className="font-semibold">{dateLong(startsAt, zone)}, {time(startsAt, zone)}</span><span className="block text-soft"><bdi>{people.find((p) => p.id === staffId)?.name ?? t('book.anyone')}</bdi></span></Picked>
          <form onSubmit={(e) => book.run(values(e))} className="mt-7 grid gap-5">
            <h2 className="text-xl">{t('book.you')}</h2>
            <Input label={t('book.name')} name="name" autoComplete="name" maxLength={120} />
            <Input label={t('book.phone')} name="phone" type="tel" autoComplete="tel" />
            <Input label={t('book.email')} name="email" type="email" autoComplete="email" optional />
            <Input label={t('book.note')} name="notes" optional maxLength={500} />
            <p className="text-soft">{t('book.policy', { time: duration(salon.cancelWindowMin) })}</p>
            <Problem error={book.error} />
            <Button type="submit" busy={book.busy} className="text-lg">{t('book.submit', { time: time(startsAt, zone) })}</Button>
          </form>
        </>
      ) : (
        <div className="mt-7 grid gap-7">
          <fieldset>
            <legend className="mb-3 text-xl font-semibold">{t('book.with')}</legend>
            <div className="flex flex-wrap gap-2">
              {[{ id: '', name: t('book.anyone') }, ...people].map((p) => <label key={p.id} className={cx('flex min-h-11 cursor-pointer items-center rounded-lg border px-4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo', staffId === p.id ? 'border-indigo bg-lilac font-semibold text-indigo-deep' : 'border-rule-strong bg-sheet')}><input type="radio" name="staff" className="sr-only" checked={staffId === p.id} onChange={() => setStaff(p.id)} /><bdi>{p.name}</bdi></label>)}
            </div>
          </fieldset>
          <section className="grid gap-4"><h2 className="text-xl">{t('book.when')}</h2><DayPicker value={day} onChange={setDate} timezone={zone} maxDays={salon.maxAdvanceDays} /><Problem error={slots.error} retry={() => slots.refetch()} />{!slots.error && <TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={zone} empty={t('book.noTimes')} />}</section>
        </div>
      )}
    </Page>
  );
}

interface Booking {
  reference: string; status: AppointmentStatus; serviceId: string; serviceName: string; staffId: string; staffName: string; startsAt: string; endsAt: string; priceMinor: number; currency: string; canChange: boolean;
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
  const slots = useQuery({ queryKey: ['public-slots', b?.salon.slug, b?.serviceId, b?.staffId, day], enabled: mode === 'move' && !!b, queryFn: () => api<Slot[]>(`/public/salons/${b!.salon.slug}/availability?${new URLSearchParams({ serviceId: b!.serviceId, staffId: b!.staffId, date: day })}`) });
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
        <p><bdi>{b.serviceName}</bdi>, <bdi>{b.staffName}</bdi>, {money(b.priceMinor, b.currency)}<br />{t('appt.reference')}: <strong><Ltr>{b.reference}</Ltr></strong></p>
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
