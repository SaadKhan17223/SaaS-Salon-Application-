'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { canReschedule, MAX_SERVICES, nextStatuses, servicesParam, type AppointmentStatus } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Appointment, AppointmentDetail, Catalog, Customer, Slot, Staff } from '@/lib/types';
import { Button, Chevron, Chips, cx, Dialog, Input, Loading, Ltr, More, Names, Notice, Pills, Problem, Select, Status, statusTone, str, useAction, values } from './ui';
import { Bill, Checkout } from './money';
import { PageHead, useWorkspace } from './workspace';

export const localDate = (d: string | Date, zone: string) => DateTime.fromJSDate(new Date(d), { zone }).toISODate()!;
const shift = (iso: string, days: number) => DateTime.fromISO(iso).plus({ days }).toISODate()!;

function useRefreshAppointments() {
  const qc = useQueryClient();
  const { business } = useWorkspace();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['appts', business.id] }), qc.invalidateQueries({ queryKey: ['customers', business.id] })]);
}

export function TimeGrid({ slots, value, onPick, timezone, empty }: { slots: Slot[] | undefined; value: string | null; onPick: (s: string) => void; timezone: string; empty: string }) {
  const { t, time } = useI18n();
  if (!slots) return <Loading />;
  if (!slots.length) return <Notice tone="info">{empty}</Notice>;
  // A whole day of quarter hours is a wall of buttons, so split it the way people say it.
  const part = (s: Slot) => { const h = DateTime.fromISO(s.startsAt, { zone: timezone }).hour; return h < 12 ? 'time.morning' : h < 17 ? 'time.afternoon' : 'time.evening'; };
  const parts = (['time.morning', 'time.afternoon', 'time.evening'] as const).map((k) => [k, slots.filter((s) => part(s) === k)] as const).filter(([, l]) => l.length);
  return (
    <div className="grid gap-4">
    {parts.map(([k, list]) => <section key={k}>
    {parts.length > 1 && <h3 className="mb-1.5 text-soft">{t(k)}</h3>}
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {list.map((s) => (
        <button key={s.startsAt} type="button" aria-pressed={value === s.startsAt} onClick={() => onPick(s.startsAt)} className={cx('min-h-11 rounded-full border transition-colors', value === s.startsAt ? 'border-indigo bg-indigo font-semibold text-white' : 'border-white bg-white/70 shadow-[inset_0_0_0_1px_rgb(36_29_59/0.12)] hover:bg-white')}>
          {time(s.startsAt, timezone)}
        </button>
      ))}
    </div>
    </section>)}
    </div>
  );
}

// ---------- Calendar ----------

export function CalendarPage() {
  const { t, date, dateLong } = useI18n();
  const { base, business, can, staffId: mine } = useWorkspace();
  const zone = business.timezone;
  const today = localDate(new Date(), zone);
  const [day, setDay] = useState(today);
  const [view, setView] = useState<'day' | 'week'>('day');
  const [staffId, setStaffId] = useState('');
  const [withDead, setWithDead] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ staffId?: string; at?: string } | null>(null);
  const all = can('appointments.read');

  const from = view === 'day' ? day : DateTime.fromISO(day).startOf('week').toISODate()!;
  const to = view === 'day' ? day : shift(from, 6);
  const query = new URLSearchParams({ from, to, ...(staffId && { staffId }) });
  const q = useQuery({ queryKey: ['appts', business.id, query.toString()], queryFn: () => api<Appointment[]>(`${base}/appointments?${query}`), refetchInterval: 30_000 });
  const staff = useQuery({ queryKey: ['staff', business.id], enabled: all, queryFn: () => api<Staff[]>(`${base}/staff`) });
  const noon = (iso: string) => DateTime.fromISO(iso, { zone }).set({ hour: 12 }).toJSDate();
  const step = view === 'day' ? 1 : 7;
  const dead = q.data?.filter((a) => a.status === 'CANCELLED' || a.status === 'NO_SHOW') ?? [];
  const rows = q.data?.filter((a) => withDead || !dead.includes(a)) ?? [];
  const front = can('appointments.write');
  const team = staff.data?.filter((s) => s.active) ?? [];

  // Staff see their own column only, even when a colleague does part of the visit.
  const chairs = all
    ? (staff.data ?? []).filter((s) => (staffId ? s.id === staffId : s.active || rows.some((a) => a.services.some((x) => x.staff.id === s.id))))
    : [...new Map(rows.flatMap((a) => a.services).map((x) => [x.staff.id, { ...x.staff, shifts: [], breaks: [] }])).values()].filter((c) => c.id === mine);

  return (
    <>
      <PageHead title={t('nav.calendar')}>{front && <Button onClick={() => setAdding({})}>{t('visit.new')}</Button>}</PageHead>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button look="quiet" className="!px-3" aria-label={t('common.previous')} onClick={() => setDay(shift(day, -step))}><Chevron back /></Button>
          {/* The date itself opens the date picker, so there is one control for one thing. */}
          <label className="relative grid min-h-11 cursor-pointer place-items-center rounded-full px-3 text-center text-lg font-semibold hover:bg-white/70 has-focus-visible:outline-2 has-focus-visible:outline-indigo">
            <span aria-hidden>{view === 'day' ? (day === today ? `${t('common.today')}, ${date(noon(day), zone)}` : dateLong(noon(day), zone)) : `${date(noon(from), zone)} – ${date(noon(to), zone)}`}</span>
            <input type="date" aria-label={t('appt.date')} value={day} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && setDay(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
          </label>
          <Button look="quiet" className="!px-3" aria-label={t('common.next')} onClick={() => setDay(shift(day, step))}><Chevron /></Button>
          {day !== today && <Button look="plain" onClick={() => setDay(today)}>{t('common.today')}</Button>}
        </div>
        <Pills label={t('nav.calendar')} value={view} onChange={setView} options={[['day', t('appt.day')], ['week', t('appt.week')]]} />
      </div>
      {all && team.length > 1 && <Pills label={t('appt.staff')} className="mb-4" value={staffId} onChange={setStaffId} options={[['', t('common.all')], ...team.map((s) => [s.id, <bdi key={s.id}>{s.name.split(' ')[0]}</bdi>] as const)]} />}
      <Problem error={q.error ?? staff.error} retry={() => { q.refetch(); staff.refetch(); }} />
      {!q.data ? !q.error && <Loading /> : view === 'week' ? (
        <WeekList from={from} rows={rows} zone={zone} onOpen={setOpen} />
      ) : (
        <>
          <div className="md:hidden"><DayList rows={rows} zone={zone} onOpen={setOpen} /></div>
          {chairs.length ? <div className="hidden md:block">{front && <p className="mb-2 text-soft">{t('cal.hint')}</p>}<DayGrid day={day} rows={rows} chairs={chairs} zone={zone} onOpen={setOpen} onEmpty={front && day >= today ? (id, at) => setAdding({ staffId: id, at }) : undefined} /></div> : <p className="hidden text-soft md:block">{t(all ? 'appt.noStaff' : 'appt.empty')}</p>}
        </>
      )}
      {dead.length > 0 && <Button look="plain" className="mt-3" onClick={() => setWithDead(!withDead)}>{t(withDead ? 'cal.hideDead' : 'cal.showDead', { n: dead.length })}</Button>}
      {open && <AppointmentDialog id={open} onClose={() => setOpen(null)} />}
      {adding && <NewVisit initialDate={day < today ? today : day} initialStaff={adding.staffId} initialAt={adding.at} onClose={() => setAdding(null)} />}
    </>
  );
}

/** Phones read a day from top to bottom. Columns of chairs need a wide screen. */
function DayList({ rows, zone, onOpen }: { rows: Appointment[]; zone: string; onOpen: (id: string) => void }) {
  const { t, time } = useI18n();
  if (!rows.length) return <p className="text-soft">{t('appt.empty')}</p>;
  return (
    <ul className="pane divide-y divide-rule">
      {rows.map((a) => (
        <li key={a.id}><button type="button" onClick={() => onOpen(a.id)} className="grid w-full grid-cols-[4.75rem_1fr] gap-x-3 gap-y-1 px-4 py-3 text-start">
          <span className="font-semibold">{time(a.startsAt, zone)}</span>
          <span className="min-w-0"><bdi className="block truncate font-medium">{a.customer.name}</bdi><span className="block text-soft"><Names list={[...a.services.map((s) => s.serviceName), ...a.services.map((s) => s.staff.name)]} /></span><span className="mt-1 block"><Status value={a.status} /></span></span>
        </button></li>
      ))}
    </ul>
  );
}

const PX_PER_MIN = 1.5;
type Chair = Pick<Staff, 'id' | 'name' | 'shifts' | 'breaks'>;

function DayGrid({ day, rows, chairs, zone, onOpen, onEmpty }: { day: string; rows: Appointment[]; chairs: Chair[]; zone: string; onOpen: (id: string) => void; onEmpty?: (staffId: string, at: string) => void }) {
  const { t, time } = useI18n();
  const start = DateTime.fromISO(day, { zone }).startOf('day');
  const min = (iso: string) => DateTime.fromISO(iso).diff(start, 'minutes').minutes;
  const todays = (c: Chair, k: 'shifts' | 'breaks') => c[k].filter((s) => s.weekday === start.weekday);
  // Fit the grid to working hours, widened by anything booked outside them.
  const edges = [...chairs.flatMap((c) => todays(c, 'shifts').flatMap((s) => [s.startMin, s.endMin])), ...rows.flatMap((r) => r.services.flatMap((x) => [min(x.startsAt), min(x.endsAt)]))];
  const first = Math.floor((edges.length ? Math.min(...edges) : 540) / 60);
  const last = Math.max(first + 1, Math.ceil((edges.length ? Math.max(...edges) : 1080) / 60));
  const y = (m: number) => (m - first * 60) * PX_PER_MIN;
  const now = DateTime.now().diff(start, 'minutes').minutes;
  const height = (last - first) * 60 * PX_PER_MIN;

  return (
    <div className="overflow-x-auto pane">
      <div className="grid" style={{ gridTemplateColumns: `5.25rem repeat(${chairs.length}, minmax(9.5rem, 1fr))` }}>
        <div className="sticky start-0 z-20 border-b border-rule bg-[#fbfaff]" />
        {chairs.map((c) => <div key={c.id} className="truncate border-b border-s border-rule px-3 py-2.5 font-semibold" dir="auto">{c.name}</div>)}
        <div className="sticky start-0 z-20 bg-[#fbfaff]" style={{ height }}>
          {Array.from({ length: last - first }, (_, i) => (
            <div key={i} className="absolute inset-x-0 whitespace-nowrap pe-2 pt-0.5 text-end text-sm text-soft" style={{ top: i * 60 * PX_PER_MIN }}>{time(start.set({ hour: (first + i) % 24 }).toJSDate(), zone)}</div>
          ))}
        </div>
        {chairs.map((c) => {
          const shifts = todays(c, 'shifts');
          return (
            <ul key={c.id} aria-label={c.name} onClick={(e) => { if (e.target === e.currentTarget) onEmpty?.(c.id, start.plus({ minutes: first * 60 + Math.floor(e.nativeEvent.offsetY / PX_PER_MIN / 30) * 30 }).toUTC().toISO()!); }} className={cx('relative border-s border-rule', onEmpty && 'cursor-pointer')} style={{ height, backgroundImage: `repeating-linear-gradient(to bottom, var(--color-rule) 0 1px, transparent 1px ${60 * PX_PER_MIN}px)` }}>
              {/* Time off the chair is shaded, so free space reads as bookable. */}
              {[...shifts, { startMin: last * 60, endMin: last * 60 }].reduce<{ at: number; gaps: [number, number][] }>((a, s) => ({ at: s.endMin, gaps: s.startMin > a.at ? [...a.gaps, [a.at, s.startMin]] : a.gaps }), { at: first * 60, gaps: [] }).gaps
                .concat(todays(c, 'breaks').map((b) => [b.startMin, b.endMin]))
                .map(([a, b]) => <li key={`${a}-${b}`} aria-hidden className="absolute inset-x-0 bg-rule/45" style={{ top: y(a), height: (b - a) * PX_PER_MIN }} />)}
              {rows.flatMap((r) => r.services.filter((x) => x.staff.id === c.id).map((x) => ({ r, x }))).map(({ r, x }) => {
                const dead = r.status === 'CANCELLED' || r.status === 'NO_SHOW';
                const h = (min(x.endsAt) - min(x.startsAt)) * PX_PER_MIN;
                return (
                  <li key={x.id} className={cx('absolute', dead ? 'end-1 z-0 w-1/3 opacity-80' : 'inset-x-1 z-10')} style={{ top: y(min(x.startsAt)) + 1, height: Math.max(h - 2, 24) }}>
                    <button type="button" onClick={() => onOpen(r.id)} className={cx('flex size-full flex-col overflow-hidden px-2.5 text-start text-sm leading-snug', h > 50 ? 'justify-start rounded-xl py-1.5' : 'justify-center rounded-lg', ' shadow-[inset_0_1px_0_rgb(255_255_255/0.6)] transition-[filter] hover:brightness-95', statusTone(r.status))}>
                      <span className="block w-full truncate"><bdi className="font-semibold">{r.customer.name}</bdi> {time(x.startsAt, zone)}</span>
                      {h > 40 && <span className="block truncate"><bdi>{x.serviceName}</bdi></span>}
                      {h > 64 && <span className="block truncate">{t(`status.${r.status}`)}</span>}
                    </button>
                  </li>
                );
              })}
              {now > first * 60 && now < last * 60 && <li aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-brick" style={{ top: y(now) }} />}
            </ul>
          );
        })}
      </div>
    </div>
  );
}

function WeekList({ from, rows, zone, onOpen }: { from: string; rows: Appointment[]; zone: string; onOpen: (id: string) => void }) {
  const { t, time, date } = useI18n();
  const today = localDate(new Date(), zone);
  return (
    <div className="grid overflow-hidden pane lg:grid-cols-7">
      {Array.from({ length: 7 }, (_, i) => shift(from, i)).map((d) => {
        const list = rows.filter((r) => localDate(r.startsAt, zone) === d);
        return (
          <section key={d} className="min-w-0 border-b border-rule p-2 lg:min-h-96 lg:border-b-0 lg:border-s lg:first:border-s-0">
            <h3 className={cx('mb-2 px-1 font-semibold', d === today && 'text-indigo')}>{date(DateTime.fromISO(d, { zone }).set({ hour: 12 }).toJSDate(), zone)}</h3>
            {!list.length && <p className="px-1 text-sm text-soft">{t('appt.empty')}</p>}
            <ul className="grid gap-1">
              {list.map((r) => (
                <li key={r.id}><button type="button" onClick={() => onOpen(r.id)} className={cx('w-full rounded-xl px-2.5 py-1.5 text-start text-sm leading-snug', statusTone(r.status))}>
                  <span className="block font-semibold">{time(r.startsAt, zone)}</span><bdi className="block truncate">{r.customer.name}</bdi><span className="block truncate"><Names list={r.services.map((x) => x.staff.name)} /></span>
                </button></li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ---------- One appointment ----------

const START: AppointmentStatus[] = ['CHECKED_IN', 'IN_PROGRESS'];
/** Starting a confirmed visit also marks the customer as arrived, so the record stays complete. */
export function useVisitStatus() {
  const { base } = useWorkspace();
  const refresh = useRefreshAppointments();
  return async (a: { id: string; status: AppointmentStatus }, to: AppointmentStatus, reason = '') => {
    const steps = to === 'IN_PROGRESS' && a.status !== 'CHECKED_IN' ? (a.status === 'PENDING_CONFIRMATION' ? ['CONFIRMED' as const, ...START] : START) : [to];
    try {
      for (const status of steps) await api(`${base}/appointments/${a.id}/status`, { body: { status, reason } });
    } finally {
      await refresh();
    }
  };
}

/** One visit: what it is, the next thing to do, and everything else out of the way. */
export function AppointmentDialog({ id, onClose, pay }: { id: string; onClose: () => void; pay?: boolean }) {
  const { t, time, dateLong, dateTime, money } = useI18n();
  const { base, business, can, staffId } = useWorkspace();
  const zone = business.timezone;
  const refresh = useRefreshAppointments();
  const setStatus = useVisitStatus();
  const q = useQuery({ queryKey: ['appts', business.id, 'one', id], queryFn: () => api<AppointmentDetail>(`${base}/appointments/${id}`) });
  const [view, setView] = useState<'visit' | 'move' | 'pay' | 'CANCELLED' | 'NO_SHOW'>(pay ? 'pay' : 'visit');
  const [reason, setReason] = useState('');
  const a = q.data;
  const act = useAction(async (status: AppointmentStatus) => { await setStatus(a!, status, reason); setView('visit'); });
  if (!a) return <Dialog title={t('common.loading')} onClose={onClose}>{q.error ? <Problem error={q.error} /> : <Loading />}</Dialog>;

  const front = can('appointments.write');
  const takesMoney = can('payments.write');
  const next = nextStatuses(a.status);
  const isToday = localDate(a.startsAt, zone) <= localDate(new Date(), zone);
  const last = front || a.services.at(-1)?.staff.id === staffId;
  if (view === 'pay' && takesMoney && a.status !== 'CANCELLED' && a.status !== 'NO_SHOW') return <Dialog title={a.customer.name} onClose={onClose}><Checkout a={a} onBack={() => (pay ? onClose() : setView('visit'))} onDone={() => setView('visit')} /></Dialog>;
  const main = a.status === 'PENDING_CONFIRMATION' ? front && <Button className="w-full text-lg" busy={act.busy} onClick={() => act.run('CONFIRMED')}>{t('action.CONFIRMED')}</Button>
    : a.status === 'IN_PROGRESS' ? last && <Button className="w-full text-lg" busy={act.busy} onClick={() => (takesMoney ? setView('pay') : act.run('COMPLETED'))}>{t('visit.finish')}</Button>
    : (a.status === 'CHECKED_IN' || (a.status === 'CONFIRMED' && isToday)) && (front || a.status === 'CHECKED_IN') && <Button className="w-full text-lg" busy={act.busy} onClick={() => act.run('IN_PROGRESS')}>{t('visit.start')}</Button>;
  return (
    <Dialog title={a.customer.name} onClose={onClose}>
      <div className="grid gap-5">
        <div className="-mt-3 grid gap-2">
          <p className="text-lg">{dateLong(a.startsAt, zone)}, {time(a.startsAt, zone)} – {time(a.endsAt, zone)}</p>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1"><Status value={a.status} />{a.customer.phone && <a href={`tel:${a.customer.phone}`} className="text-indigo underline"><Ltr>{a.customer.phone}</Ltr></a>}</p>
          {a.notes && <p dir="auto" className="rounded-2xl bg-gold-tint px-4 py-2.5">{a.notes}</p>}
        </div>
        <ul className="border-y border-rule" aria-label={t('appt.services')}>
          {a.services.map((x) => (
            <li key={x.id} className="grid grid-cols-[1fr_auto] gap-x-4 border-b border-rule py-2 last:border-b-0"><span><bdi className="font-medium">{x.serviceName}</bdi> <bdi className="text-soft">{x.staff.name}</bdi></span><span>{money(x.priceMinor, a.currency)}</span></li>
          ))}
          {a.services.length > 1 && <li className="flex justify-between py-2 font-semibold"><span>{t('appt.total')}</span><span>{money(a.priceMinor, a.currency)}</span></li>}
        </ul>
        {(takesMoney || can('payments.refund')) && <Bill a={a} onPay={() => setView('pay')} />}
        <Problem error={act.error} />
        {view === 'CANCELLED' || view === 'NO_SHOW' ? (
          <form onSubmit={(e) => { e.preventDefault(); act.run(view); }} className="grid gap-3">
            <Input label={t('appt.reason')} optional value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            <div className="flex flex-wrap gap-2"><Button type="submit" look="danger" busy={act.busy}>{t(`action.${view}`)}</Button><Button look="plain" onClick={() => setView('visit')}>{t('common.back')}</Button></div>
          </form>
        ) : view === 'move' ? (
          <MoveForm a={a} onBack={() => setView('visit')} onDone={async () => { setView('visit'); await refresh(); }} />
        ) : (
          <>
            {main}
            {front && next.length > 0 && a.status !== 'IN_PROGRESS' && (
              <div className="flex flex-wrap gap-2">
                {canReschedule(a.status) && <Button look={main ? 'quiet' : 'primary'} onClick={() => setView('move')}>{t('appt.reschedule')}</Button>}
                {next.includes('CHECKED_IN') && isToday && <Button look="quiet" busy={act.busy} onClick={() => act.run('CHECKED_IN')}>{t('visit.arrived')}</Button>}
                {next.includes('NO_SHOW') && isToday && <Button look="danger" onClick={() => setView('NO_SHOW')}>{t('action.NO_SHOW')}</Button>}
                {next.includes('CANCELLED') && <Button look="danger" onClick={() => setView('CANCELLED')}>{t('action.CANCELLED')}</Button>}
              </div>
            )}
            <More label={t('visit.details')}>
              <div className="grid gap-3">
                <p className="flex flex-wrap gap-x-4"><span>{t(`appt.source.${a.source}`)}, {t('appt.reference')} <Ltr>{a.reference}</Ltr></span>{can('customers.read') && <Link href={`/app/${business.id}/customers/${a.customer.id}`} className="text-indigo underline">{t('visit.customer')}</Link>}</p>
                {front && !isToday && a.status === 'CONFIRMED' && <Button look="quiet" className="justify-self-start" busy={act.busy} onClick={() => act.run('IN_PROGRESS')}>{t('visit.startEarly')}</Button>}
                <ol className="grid gap-1.5" aria-label={t('appt.history')}>
                  {a.events.map((e) => (
                    <li key={e.id} className="grid grid-cols-[8.5rem_1fr] gap-3">
                      <span className="text-soft">{dateTime(e.createdAt, zone)}</span>
                      <span>
                        {e.type === 'status' && e.toStatus ? t(`status.${e.toStatus}`) : e.type === 'rescheduled' && e.data ? t('appt.event.rescheduled', { from: dateTime(e.data.from.startsAt, zone), to: dateTime(e.data.to.startsAt, zone) }) : t('appt.event.created')}{' '}
                        <span className="text-soft">{e.actorKind === 'CUSTOMER' ? t('appt.byGuest') : e.actorName ? t('appt.by', { name: e.actorName }) : ''}</span>
                        {e.reason && <span className="block" dir="auto">{e.reason}</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </More>
          </>
        )}
      </div>
    </Dialog>
  );
}

function MoveForm({ a, onBack, onDone }: { a: Appointment; onBack: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const today = localDate(new Date(), business.timezone);
  const [people, setPeople] = useState(a.services.map((x) => x.staff.id));
  const was = localDate(a.startsAt, business.timezone);
  const [date, setDate] = useState(was < today ? today : was);
  const [startsAt, pick] = useState<string | null>(null);
  const staff = useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) });
  const param = people.map((p) => p || 'any').join(',');
  const slots = useQuery({ queryKey: ['appts', business.id, 'move', a.id, param, date], queryFn: () => api<Slot[]>(`${base}/appointments/${a.id}/availability?${new URLSearchParams({ staff: param, date })}`) });
  const go = useAction(async () => { await api(`${base}/appointments/${a.id}/reschedule`, { body: { startsAt, staff: people.map((p) => p || null) } }); await onDone(); });
  return (
    <div className="grid gap-4 pane p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {a.services.map((x, k) => (
          <Select key={x.id} label={x.serviceName} value={people[k]} onChange={(e) => { setPeople(people.map((p, n) => (n === k ? e.target.value : p))); pick(null); }}>
            <option value="">{t('common.any')}</option>
            {staff.data?.filter((p) => p.active && p.serviceIds.includes(x.serviceId)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        ))}
        <Input label={t('appt.date')} type="date" min={today} value={date} onChange={(e) => { setDate(e.target.value); pick(null); }} />
      </div>
      <TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={business.timezone} empty={t('appt.noTimes')} />
      <Problem error={go.error} />
      <div className="flex gap-2"><Button disabled={!startsAt} busy={go.busy} onClick={() => go.run()}>{t('appt.moveHere')}</Button><Button look="plain" onClick={onBack}>{t('common.back')}</Button></div>
    </div>
  );
}

// ---------- New visit ----------

type When = 'later' | 'now' | 'queue';

/** The only way to add a visit: who, what, when. `when` also decides whether it is a booking, a walk-in or a place in line. */
export function NewVisit({ onClose, initialWhen = 'later', initialDate, initialStaff = '', initialAt }: { onClose: () => void; initialWhen?: When; initialDate?: string; initialStaff?: string; initialAt?: string }) {
  const { t, locale, duration, money, time } = useI18n();
  const { base, business } = useWorkspace();
  const refresh = useRefreshAppointments();
  const setStatus = useVisitStatus();
  const today = localDate(new Date(), business.timezone);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [staffId, setStaffId] = useState(initialStaff);
  const [split, setSplit] = useState<Record<string, string> | null>(null);
  const [when, setWhen] = useState<When>(initialWhen);
  const [date, setDate] = useState(initialDate ?? today);
  const [chosenAt, pick] = useState<string | null>(initialAt ?? null);
  const [notes, setNotes] = useState('');
  const key = useRef(crypto.randomUUID());
  const catalog = useQuery({ queryKey: ['services', business.id], queryFn: () => api<Catalog>(`${base}/services`) });
  const staff = useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) });
  const team = staff.data?.filter((s) => s.active) ?? [];
  const offered = catalog.data?.services.filter((s) => s.active && s.staffIds.length) ?? [];
  const services = picked.flatMap((id) => offered.filter((s) => s.id === id));
  const able = team.filter((s) => picked.every((id) => s.serviceIds.includes(id)));
  // Someone waiting in line asks for one person, or anyone.
  const perService = when !== 'queue' ? split : null;
  const one = able.some((s) => s.id === staffId) ? staffId : '';
  const chosen = picked.map((serviceId) => ({ serviceId, staffId: (perService ? perService[serviceId] : one) || null }));
  const param = servicesParam(chosen);
  const slots = useQuery({
    queryKey: ['appts', business.id, 'slots', param, date],
    enabled: picked.length > 0 && when === 'later',
    queryFn: () => api<Slot[]>(`${base}/availability?${new URLSearchParams({ services: param, date })}`),
  });
  const startsAt = slots.data?.find((s) => chosenAt && new Date(s.startsAt).getTime() === new Date(chosenAt).getTime())?.startsAt ?? null;
  // A changed form is a new request; an unchanged retry must reuse its key.
  useEffect(() => { key.current = crypto.randomUUID(); }, [customer, param, startsAt, notes, when]);
  const go = useAction(async () => {
    const body = { customerId: customer!.id, services: chosen, notes, ...(when === 'later' ? { startsAt } : {}) };
    try {
      const made = await api<{ id: string; status: AppointmentStatus }>(`${base}/${{ later: 'appointments', now: 'walk-ins', queue: 'queue' }[when]}`, { body, key: key.current });
      if (when === 'now' && made.status === 'CHECKED_IN') await setStatus(made, 'IN_PROGRESS');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SLOT_TAKEN') { pick(null); await slots.refetch(); }
      throw e;
    }
    await refresh();
    onClose();
  });
  const names = (s: Catalog['services'][number]) => (locale === 'ur' && s.nameUr) || s.name;
  const missing = !customer ? 'visit.needCustomer' : !picked.length ? 'visit.needService' : when === 'later' && !startsAt ? 'visit.needTime' : null;
  return (
    <Dialog title={t('visit.new')} onClose={onClose}>
      <div className="grid gap-6">
        <Pills label={t('visit.when')} className="!w-full" value={when} onChange={(w) => { setWhen(w); go.clear(); }} options={[['later', t('visit.later')], ['now', t('visit.now')], ['queue', t('visit.queue')]]} />
        <CustomerPicker value={customer} onChange={setCustomer} />
        <section>
          <h3 className="mb-2 font-medium">{t('appt.services')}</h3>
          {!catalog.data ? <Loading /> : <Services list={offered} picked={picked} name={names} toggle={(id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < MAX_SERVICES ? [...picked, id] : picked)} />}
          {picked.length > 0 && <p role="status" className="mt-2"><strong>{money(services.reduce((n, s) => n + s.priceMinor, 0), business.currency)}</strong>, {duration(services.reduce((n, s) => n + s.durationMin, 0))}</p>}
        </section>
        {picked.length > 0 && (
          <section className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-x-4"><h3 className="font-medium">{t('appt.staff')}</h3>{picked.length > 1 && when !== 'queue' && <Button look="plain" onClick={() => setSplit(split ? null : {})}>{t(split ? 'visit.onePerson' : 'visit.perService')}</Button>}</div>
            {perService ? <div className="grid gap-3 sm:grid-cols-2">{services.map((s) => <Select key={s.id} label={names(s)} value={perService[s.id] ?? ''} onChange={(e) => setSplit({ ...perService, [s.id]: e.target.value })}><option value="">{t('visit.anyone')}</option>{team.filter((p) => p.serviceIds.includes(s.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>)}</div>
              : <Chips label={t('appt.staff')} value={one} onChange={setStaffId} options={[['', t('visit.anyone')], ...able.map((s) => [s.id, <bdi key={s.id}>{s.name}</bdi>] as const)]} />}
          </section>
        )}
        {when === 'later' && picked.length > 0 && (
          <section className="grid gap-3"><h3 className="font-medium">{t('visit.when')}</h3><DayPicker value={date} onChange={setDate} timezone={business.timezone} maxDays={365} /><TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={business.timezone} empty={t('appt.noTimes')} /></section>
        )}
        <More label={t('visit.note')}><Input label={t('appt.notes')} optional value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></More>
        <Problem error={go.error ?? slots.error ?? catalog.error ?? staff.error} />
        <div className="sticky bottom-3 grid"><Button className="text-lg" busy={go.busy} disabled={!!missing} onClick={() => go.run()}>{missing ? t(missing) : when === 'later' ? t('visit.bookAt', { time: time(startsAt!, business.timezone) }) : t(when === 'now' ? 'visit.startNow' : 'visit.addToQueue')}</Button></div>
      </div>
    </Dialog>
  );
}

function Services({ list, picked, name, toggle }: { list: Catalog['services']; picked: string[]; name: (s: Catalog['services'][number]) => string; toggle: (id: string) => void }) {
  const { t, money } = useI18n();
  const [text, setText] = useState('');
  const shown = list.filter((s) => picked.includes(s.id) || `${s.name} ${s.nameUr ?? ''}`.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <div className="grid gap-2">
      {list.length > 10 && <input type="search" aria-label={t('visit.findService')} placeholder={t('visit.findService')} value={text} onChange={(e) => setText(e.target.value)} className="control" />}
      <div className="flex max-h-60 flex-wrap gap-2 overflow-y-auto p-0.5">
        {shown.map((s) => <button key={s.id} type="button" aria-pressed={picked.includes(s.id)} onClick={() => toggle(s.id)} className={cx('min-h-11 rounded-2xl border px-3.5 py-1.5 text-start leading-snug transition-colors', picked.includes(s.id) ? 'border-indigo bg-indigo text-white' : 'border-white bg-white/70 shadow-[inset_0_0_0_1px_rgb(36_29_59/0.12)] hover:bg-white')}><bdi className="block font-medium">{name(s)}</bdi><span className="block text-sm">{money(s.priceMinor, s.currency)}</span></button>)}
      </div>
    </div>
  );
}

/** Two weeks of days as large targets, plus a date field for anything further. */
export function DayPicker({ value, onChange, timezone, maxDays }: { value: string; onChange: (d: string) => void; timezone: string; maxDays: number }) {
  const { t, weekday } = useI18n();
  const today = DateTime.now().setZone(timezone).startOf('day');
  const near = Array.from({ length: Math.min(14, maxDays + 1) }, (_, i) => today.plus({ days: i }));
  const far = !near.some((d) => d.toISODate() === value);
  const [other, setOther] = useState(far);
  return (
    <div className="grid min-w-0 gap-2">
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
        {near.map((d) => {
          const iso = d.toISODate()!;
          return <button key={iso} type="button" aria-pressed={iso === value} onClick={() => onChange(iso)} className={cx('min-w-16 shrink-0 rounded-2xl border px-2 py-2 text-center transition-colors', iso === value ? 'border-indigo bg-indigo text-white' : 'border-white bg-white/70 shadow-[inset_0_0_0_1px_rgb(36_29_59/0.1)] hover:bg-white')}><span className="block text-sm">{weekday(d.weekday, 'short')}</span><span className="block text-lg font-semibold">{d.day}</span></button>;
        })}
        {maxDays > 13 && !other && <button type="button" onClick={() => setOther(true)} className="min-w-24 shrink-0 rounded-2xl px-3 font-semibold text-indigo">{t('visit.otherDate')}</button>}
      </div>
      {(other || far) && <input type="date" aria-label={t('appt.date')} value={value} min={today.toISODate()!} max={today.plus({ days: maxDays }).toISODate()!} onChange={(e) => e.target.value && onChange(e.target.value)} className="control !w-auto justify-self-start" />}
    </div>
  );
}

function CustomerPicker({ value, onChange }: { value: Customer | null; onChange: (c: Customer | null) => void }) {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['customers', business.id, text, 1], enabled: text.trim().length > 1, queryFn: () => api<{ items: Customer[] }>(`${base}/customers?q=${encodeURIComponent(text)}`) });
  if (value) {
    return <div className="flex items-center justify-between gap-3 pane px-4 py-2"><span><bdi className="font-semibold">{value.name}</bdi> {value.phone && <span className="text-soft"><Ltr>{value.phone}</Ltr></span>}</span><Button look="plain" onClick={() => onChange(null)}>{t('book.change')}</Button></div>;
  }
  if (adding) return <CustomerForm initialName={/\d/.test(text) ? '' : text} initialPhone={/\d/.test(text) ? text : ''} onDone={(c) => { onChange(c); setAdding(false); }} onBack={() => setAdding(false)} />;
  const typed = text.trim();
  return (
    <div className="grid gap-2">
      <Input label={t('appt.customer')} type="search" placeholder={t('appt.findCustomer')} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
      {typed.length > 1 && q.data && q.data.items.length > 0 && (
        <ul className="divide-y divide-rule pane">
          {q.data.items.slice(0, 5).map((c) => <li key={c.id}><button type="button" onClick={() => onChange(c)} className="flex min-h-11 w-full justify-between gap-3 px-4 py-2 text-start hover:bg-lilac"><bdi>{c.name}</bdi>{c.phone && <Ltr>{c.phone}</Ltr>}</button></li>)}
        </ul>
      )}
      <Button look="quiet" className="justify-self-start" onClick={() => setAdding(true)}>{typed.length > 1 ? t('visit.addNamed', { name: `\u2068${typed}\u2069` }) : t('appt.newCustomer')}</Button>
    </div>
  );
}

export function CustomerForm({ initialName = '', initialPhone = '', onDone, onBack }: { initialName?: string; initialPhone?: string; onDone: (c: Customer) => void; onBack: () => void }) {
  const { t } = useI18n();
  const { base } = useWorkspace();
  const [matches, setMatches] = useState<Customer[]>([]);
  const last = useRef<FormData | null>(null);
  const a = useAction(async (f: FormData, allowDuplicate: boolean) => {
    last.current = f;
    setMatches([]);
    try {
      onDone(await api<Customer>(`${base}/customers`, { body: { name: str(f, 'name'), phone: str(f, 'phone') || null, email: str(f, 'email') || null, allowDuplicate } }));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'DUPLICATE_CUSTOMER')) throw e;
      setMatches((e.details as { matches: Customer[] }).matches);
    }
  });
  return (
    <form onSubmit={(e) => { e.stopPropagation(); a.run(values(e), false); }} className="grid gap-4 pane p-4">
      <Input label={t('cust.name')} name="name" defaultValue={initialName} maxLength={120} autoFocus />
      <Input label={t('cust.phone')} name="phone" type="tel" optional defaultValue={initialPhone} />
      <More label={t('visit.addEmail')}><Input label={t('auth.email')} name="email" type="email" optional /></More>
      <Problem error={a.error} />
      {matches.length > 0 && (
        <Notice tone="info"><p>{t('cust.duplicate')}</p><div className="mt-2 flex flex-wrap gap-2">{matches.map((m) => <Button key={m.id} onClick={() => onDone(m)}>{t('cust.useExisting', { name: m.name })}</Button>)}<Button look="quiet" onClick={() => a.run(last.current!, true)}>{t('cust.addAnyway')}</Button></div></Notice>
      )}
      <div className="flex gap-2"><Button type="submit" busy={a.busy}>{t('cust.add')}</Button><Button look="plain" onClick={onBack}>{t('common.back')}</Button></div>
    </form>
  );
}
