'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { canReschedule, nextStatuses, type AppointmentStatus } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Appointment, AppointmentDetail, Catalog, Customer, Slot, Staff } from '@/lib/types';
import { Button, Chevron, cx, Dialog, Input, Loading, Ltr, Notice, Problem, Select, Status, statusTone, str, useAction, values } from './ui';
import { PageHead, useWorkspace } from './workspace';

export const localDate = (d: string | Date, zone: string) => DateTime.fromJSDate(new Date(d), { zone }).toISODate()!;
const shift = (iso: string, days: number) => DateTime.fromISO(iso).plus({ days }).toISODate()!;

function useRefreshAppointments() {
  const qc = useQueryClient();
  const { business } = useWorkspace();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['appts', business.id] }), qc.invalidateQueries({ queryKey: ['customers', business.id] })]);
}

export function TimeGrid({ slots, value, onPick, timezone, empty }: { slots: Slot[] | undefined; value: string | null; onPick: (s: string) => void; timezone: string; empty: string }) {
  const { time } = useI18n();
  if (!slots) return <Loading />;
  if (!slots.length) return <Notice tone="info">{empty}</Notice>;
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {slots.map((s) => (
        <button key={s.startsAt} type="button" aria-pressed={value === s.startsAt} onClick={() => onPick(s.startsAt)} className={cx('min-h-11 rounded-lg border', value === s.startsAt ? 'border-indigo bg-indigo font-semibold text-white' : 'border-rule-strong bg-sheet hover:bg-lilac')}>
          {time(s.startsAt, timezone)}
        </button>
      ))}
    </div>
  );
}

// ---------- Calendar ----------

export function CalendarPage() {
  const { t, date, dateLong } = useI18n();
  const { base, business, can } = useWorkspace();
  const zone = business.timezone;
  const today = localDate(new Date(), zone);
  const [day, setDay] = useState(today);
  const [view, setView] = useState<'day' | 'week'>('day');
  const [staffId, setStaffId] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<'booking' | 'walkIn' | null>(null);
  const all = can('appointments.read');

  const from = view === 'day' ? day : DateTime.fromISO(day).startOf('week').toISODate()!;
  const to = view === 'day' ? day : shift(from, 6);
  const query = new URLSearchParams({ from, to, ...(staffId && { staffId }), ...(status && { status }) });
  const q = useQuery({ queryKey: ['appts', business.id, query.toString()], queryFn: () => api<Appointment[]>(`${base}/appointments?${query}`), refetchInterval: 30_000 });
  const staff = useQuery({ queryKey: ['staff', business.id], enabled: all, queryFn: () => api<Staff[]>(`${base}/staff`) });
  const noon = (iso: string) => DateTime.fromISO(iso, { zone }).set({ hour: 12 }).toJSDate();
  const step = view === 'day' ? 1 : 7;

  const chairs = all
    ? (staff.data ?? []).filter((s) => (staffId ? s.id === staffId : s.active || q.data?.some((a) => a.staff.id === s.id)))
    : [...new Map((q.data ?? []).map((a) => [a.staff.id, { ...a.staff, shifts: [], breaks: [] }])).values()];

  return (
    <>
      <PageHead title={t(all ? 'nav.calendar' : 'nav.mySchedule')}>
        {can('appointments.write') && <><Button look="quiet" onClick={() => setAdding('walkIn')}>{t('appt.walkIn')}</Button><Button onClick={() => setAdding('booking')}>{t('appt.new')}</Button></>}
      </PageHead>
      <div className="mb-4 flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="flex items-center gap-1">
          <Button look="quiet" className="!px-3" aria-label={t('common.previous')} onClick={() => setDay(shift(day, -step))}><Chevron back /></Button>
          <Button look="quiet" onClick={() => setDay(today)}>{t('common.today')}</Button>
          <Button look="quiet" className="!px-3" aria-label={t('common.next')} onClick={() => setDay(shift(day, step))}><Chevron /></Button>
        </div>
        <input type="date" aria-label={t('appt.date')} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="control !w-auto" />
        <div className="flex rounded-lg border border-rule-strong bg-sheet p-0.5">
          {(['day', 'week'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cx('min-h-10 rounded-md px-4', view === v && 'bg-lilac font-semibold text-indigo-deep')}>{t(`appt.${v}`)}</button>)}
        </div>
        {all && <select aria-label={t('appt.staff')} value={staffId} onChange={(e) => setStaffId(e.target.value)} className="control !w-auto"><option value="">{t('appt.staff')}: {t('common.all')}</option>{staff.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <select aria-label={t('appt.status')} value={status} onChange={(e) => setStatus(e.target.value)} className="control !w-auto">
          <option value="">{t('appt.status')}: {t('common.all')}</option>
          {(['PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const).map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </select>
      </div>
      <h2 className="mb-3 text-xl">{view === 'day' ? dateLong(noon(day), zone) : `${date(noon(from), zone)} – ${date(noon(to), zone)}`}</h2>
      <Problem error={q.error ?? staff.error} retry={() => { q.refetch(); staff.refetch(); }} />
      {!q.data ? !q.error && <Loading /> : view === 'week' ? (
        <WeekList from={from} rows={q.data} zone={zone} onOpen={setOpen} />
      ) : chairs.length ? (
        <DayGrid day={day} rows={q.data} chairs={chairs} zone={zone} onOpen={setOpen} />
      ) : (
        <p className="text-soft">{t(all ? 'appt.noStaff' : 'appt.empty')}</p>
      )}
      {open && <AppointmentDialog id={open} onClose={() => setOpen(null)} />}
      {adding && <NewAppointmentDialog walkIn={adding === 'walkIn'} initialDate={day < today ? today : day} onClose={() => setAdding(null)} />}
    </>
  );
}

const PX_PER_MIN = 1.5;
type Chair = Pick<Staff, 'id' | 'name' | 'shifts' | 'breaks'>;

function DayGrid({ day, rows, chairs, zone, onOpen }: { day: string; rows: Appointment[]; chairs: Chair[]; zone: string; onOpen: (id: string) => void }) {
  const { t, time } = useI18n();
  const start = DateTime.fromISO(day, { zone }).startOf('day');
  const min = (iso: string) => DateTime.fromISO(iso).diff(start, 'minutes').minutes;
  const todays = (c: Chair, k: 'shifts' | 'breaks') => c[k].filter((s) => s.weekday === start.weekday);
  // Fit the grid to working hours, widened by anything booked outside them.
  const edges = [...chairs.flatMap((c) => todays(c, 'shifts').flatMap((s) => [s.startMin, s.endMin])), ...rows.flatMap((r) => [min(r.startsAt), min(r.endsAt)])];
  const first = Math.floor((edges.length ? Math.min(...edges) : 540) / 60);
  const last = Math.max(first + 1, Math.ceil((edges.length ? Math.max(...edges) : 1080) / 60));
  const y = (m: number) => (m - first * 60) * PX_PER_MIN;
  const now = DateTime.now().diff(start, 'minutes').minutes;
  const height = (last - first) * 60 * PX_PER_MIN;

  return (
    <div className="overflow-x-auto rounded-xl border border-rule bg-sheet">
      <div className="grid" style={{ gridTemplateColumns: `5.25rem repeat(${chairs.length}, minmax(9.5rem, 1fr))` }}>
        <div className="sticky start-0 z-20 border-b border-rule bg-sheet" />
        {chairs.map((c) => <div key={c.id} className="truncate border-b border-s border-rule px-3 py-2.5 font-semibold" dir="auto">{c.name}</div>)}
        <div className="sticky start-0 z-20 bg-sheet" style={{ height }}>
          {Array.from({ length: last - first }, (_, i) => (
            <div key={i} className="absolute inset-x-0 whitespace-nowrap pe-2 pt-0.5 text-end text-sm text-soft" style={{ top: i * 60 * PX_PER_MIN }}>{time(start.set({ hour: (first + i) % 24 }).toJSDate(), zone)}</div>
          ))}
        </div>
        {chairs.map((c) => {
          const shifts = todays(c, 'shifts');
          return (
            <ul key={c.id} aria-label={c.name} className="relative border-s border-rule" style={{ height, backgroundImage: `repeating-linear-gradient(to bottom, var(--color-rule) 0 1px, transparent 1px ${60 * PX_PER_MIN}px)` }}>
              {/* Time off the chair is shaded, so free space reads as bookable. */}
              {[...shifts, { startMin: last * 60, endMin: last * 60 }].reduce<{ at: number; gaps: [number, number][] }>((a, s) => ({ at: s.endMin, gaps: s.startMin > a.at ? [...a.gaps, [a.at, s.startMin]] : a.gaps }), { at: first * 60, gaps: [] }).gaps
                .concat(todays(c, 'breaks').map((b) => [b.startMin, b.endMin]))
                .map(([a, b]) => <li key={`${a}-${b}`} aria-hidden className="absolute inset-x-0 bg-rule/45" style={{ top: y(a), height: (b - a) * PX_PER_MIN }} />)}
              {rows.filter((r) => r.staff.id === c.id).map((r) => {
                const dead = r.status === 'CANCELLED' || r.status === 'NO_SHOW';
                const h = (min(r.endsAt) - min(r.startsAt)) * PX_PER_MIN;
                return (
                  <li key={r.id} className={cx('absolute', dead ? 'end-1 z-0 w-1/3 opacity-80' : 'inset-x-1 z-10')} style={{ top: y(min(r.startsAt)) + 1, height: Math.max(h - 2, 24) }}>
                    <button type="button" onClick={() => onOpen(r.id)} className={cx('flex size-full flex-col justify-start overflow-hidden rounded-md px-2 py-1 text-start text-sm leading-snug hover:brightness-95', statusTone(r.status))}>
                      <span className="block w-full truncate"><bdi className="font-semibold">{r.customer.name}</bdi> <span>{time(r.startsAt, zone)}</span></span>
                      {h > 40 && <span className="block truncate">{r.serviceName}</span>}
                      {h > 64 && <span className="block truncate">{t(`status.${r.status}`)}</span>}
                    </button>
                  </li>
                );
              })}
              {now > first * 60 && now < last * 60 && <li aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-brick" style={{ top: y(now) }} />}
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
    <div className="grid overflow-hidden rounded-xl border border-rule bg-sheet lg:grid-cols-7">
      {Array.from({ length: 7 }, (_, i) => shift(from, i)).map((d) => {
        const list = rows.filter((r) => localDate(r.startsAt, zone) === d);
        return (
          <section key={d} className="min-w-0 border-b border-rule p-2 lg:min-h-96 lg:border-b-0 lg:border-s lg:first:border-s-0">
            <h3 className={cx('mb-2 px-1 font-semibold', d === today && 'text-indigo')}>{date(DateTime.fromISO(d, { zone }).set({ hour: 12 }).toJSDate(), zone)}</h3>
            {!list.length && <p className="px-1 text-sm text-soft">{t('appt.empty')}</p>}
            <ul className="grid gap-1">
              {list.map((r) => (
                <li key={r.id}><button type="button" onClick={() => onOpen(r.id)} className={cx('w-full rounded-md px-2 py-1.5 text-start text-sm leading-snug', statusTone(r.status))}>
                  <span className="block font-semibold">{time(r.startsAt, zone)}</span><bdi className="block truncate">{r.customer.name}</bdi><bdi className="block truncate">{r.staff.name}</bdi>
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

export function AppointmentDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, time, dateLong, dateTime, money } = useI18n();
  const { base, business, can } = useWorkspace();
  const zone = business.timezone;
  const refresh = useRefreshAppointments();
  const q = useQuery({ queryKey: ['appts', business.id, 'one', id], queryFn: () => api<AppointmentDetail>(`${base}/appointments/${id}`) });
  const [moving, setMoving] = useState(false);
  const [ending, setEnding] = useState<AppointmentStatus | null>(null);
  const [reason, setReason] = useState('');
  const a = q.data;
  const act = useAction(async (status: AppointmentStatus) => {
    await api(`${base}/appointments/${id}/status`, { body: { status, reason } });
    setEnding(null);
    await refresh();
  });
  if (!a) return <Dialog title={t('common.loading')} onClose={onClose}>{q.error ? <Problem error={q.error} /> : <Loading />}</Dialog>;

  const front = can('appointments.write');
  const next = nextStatuses(a.status).filter((s) => front || s === 'IN_PROGRESS' || s === 'COMPLETED');
  const ends = (s: AppointmentStatus) => s === 'CANCELLED' || s === 'NO_SHOW';
  return (
    <Dialog title={a.customer.name} onClose={onClose}>
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Status value={a.status} /><span className="text-soft">{t(`appt.source.${a.source}`)}</span>
          {a.customer.phone && <a href={`tel:${a.customer.phone}`} className="text-indigo underline"><Ltr>{a.customer.phone}</Ltr></a>}
          {can('customers.read') && <Link href={`/app/${business.id}/customers/${a.customer.id}`} className="text-indigo underline">{t('cust.history')}</Link>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
          <dt className="text-soft">{t('appt.time')}</dt><dd>{dateLong(a.startsAt, zone)}, {time(a.startsAt, zone)} – {time(a.endsAt, zone)}</dd>
          <dt className="text-soft">{t('appt.service')}</dt><dd>{a.serviceName}</dd>
          <dt className="text-soft">{t('appt.staff')}</dt><dd><bdi>{a.staff.name}</bdi></dd>
          <dt className="text-soft">{t('appt.price')}</dt><dd>{money(a.priceMinor, a.currency)}</dd>
          <dt className="text-soft">{t('appt.reference')}</dt><dd><Ltr>{a.reference}</Ltr></dd>
          {a.notes && <><dt className="text-soft">{t('appt.notes')}</dt><dd dir="auto">{a.notes}</dd></>}
        </dl>
        <Problem error={act.error} />
        {ending ? (
          <form onSubmit={(e) => { e.preventDefault(); act.run(ending); }} className="grid gap-3 rounded-xl border border-rule bg-sheet p-4">
            <Input label={t('appt.reason')} optional value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            <div className="flex flex-wrap gap-2"><Button type="submit" look="danger" busy={act.busy}>{t(`action.${ending as 'CANCELLED' | 'NO_SHOW'}`)}</Button><Button look="plain" onClick={() => setEnding(null)}>{t('common.back')}</Button></div>
          </form>
        ) : moving ? (
          <MoveForm a={a} onBack={() => setMoving(false)} onDone={async () => { setMoving(false); await refresh(); }} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {next.map((s) => <Button key={s} look={ends(s) ? 'danger' : 'primary'} busy={act.busy} onClick={() => (ends(s) ? setEnding(s) : act.run(s))}>{t(`action.${s as Exclude<AppointmentStatus, 'PENDING_CONFIRMATION'>}`)}</Button>)}
            {front && canReschedule(a.status) && <Button look="quiet" onClick={() => setMoving(true)}>{t('appt.reschedule')}</Button>}
          </div>
        )}
        <section>
          <h3 className="mb-2 font-semibold">{t('appt.history')}</h3>
          <ol className="grid gap-1.5">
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
        </section>
      </div>
    </Dialog>
  );
}

function MoveForm({ a, onBack, onDone }: { a: Appointment; onBack: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const today = localDate(new Date(), business.timezone);
  const [staffId, setStaffId] = useState(a.staff.id);
  const was = localDate(a.startsAt, business.timezone);
  const [date, setDate] = useState(was < today ? today : was);
  const [startsAt, pick] = useState<string | null>(null);
  const staff = useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) });
  const slots = useQuery({ queryKey: ['appts', business.id, 'slots', a.serviceId, staffId, date], queryFn: () => api<Slot[]>(`${base}/availability?${new URLSearchParams({ serviceId: a.serviceId, staffId, date })}`) });
  const go = useAction(async () => { await api(`${base}/appointments/${a.id}/reschedule`, { body: { startsAt, staffId } }); await onDone(); });
  return (
    <div className="grid gap-4 rounded-xl border border-rule bg-sheet p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label={t('appt.staff')} value={staffId} onChange={(e) => { setStaffId(e.target.value); pick(null); }}>{staff.data?.filter((s) => s.active && s.serviceIds.includes(a.serviceId)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Input label={t('appt.date')} type="date" min={today} value={date} onChange={(e) => { setDate(e.target.value); pick(null); }} />
      </div>
      <TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={business.timezone} empty={t('appt.noTimes')} />
      <Problem error={go.error} />
      <div className="flex gap-2"><Button disabled={!startsAt} busy={go.busy} onClick={() => go.run()}>{t('appt.moveHere')}</Button><Button look="plain" onClick={onBack}>{t('common.back')}</Button></div>
    </div>
  );
}

// ---------- New appointment ----------

export function NewAppointmentDialog({ onClose, walkIn = false, initialDate }: { onClose: () => void; walkIn?: boolean; initialDate?: string }) {
  const { t, locale, duration, money } = useI18n();
  const { base, business } = useWorkspace();
  const refresh = useRefreshAppointments();
  const today = localDate(new Date(), business.timezone);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [serviceId, setServiceId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [date, setDate] = useState(initialDate ?? today);
  const [startsAt, pick] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const key = useRef(crypto.randomUUID());
  const catalog = useQuery({ queryKey: ['services', business.id], queryFn: () => api<Catalog>(`${base}/services`) });
  const staff = useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) });
  const slots = useQuery({
    queryKey: ['appts', business.id, 'slots', serviceId, staffId, date],
    enabled: !!serviceId && !walkIn,
    queryFn: () => api<Slot[]>(`${base}/availability?${new URLSearchParams({ serviceId, date, ...(staffId && { staffId }) })}`),
  });
  // A changed form is a new request; an unchanged retry must reuse its key.
  useEffect(() => { key.current = crypto.randomUUID(); }, [customer, serviceId, staffId, startsAt, notes]);
  const go = useAction(async () => {
    const body = { customerId: customer!.id, serviceId, staffId: staffId || null, notes, ...(walkIn ? {} : { startsAt }) };
    try {
      await api(`${base}/${walkIn ? 'walk-ins' : 'appointments'}`, { body, key: key.current });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SLOT_TAKEN') { pick(null); await slots.refetch(); }
      throw e;
    }
    await refresh();
    onClose();
  });
  const offered = catalog.data?.services.filter((s) => s.active && s.staffIds.length) ?? [];
  return (
    <Dialog title={t(walkIn ? 'appt.walkIn' : 'appt.new')} onClose={onClose}>
      <div className="grid gap-5">
        {walkIn && <p className="text-soft">{t('appt.walkInHint')}</p>}
        <CustomerPicker value={customer} onChange={setCustomer} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t('appt.service')} value={serviceId} onChange={(e) => { setServiceId(e.target.value); setStaffId(''); pick(null); }}>
            <option value="" disabled />
            {offered.map((s) => <option key={s.id} value={s.id}>{(locale === 'ur' && s.nameUr) || s.name}, {duration(s.durationMin)}, {money(s.priceMinor, s.currency)}</option>)}
          </Select>
          <Select label={t('appt.staff')} value={staffId} onChange={(e) => { setStaffId(e.target.value); pick(null); }}>
            <option value="">{t('common.any')}</option>
            {staff.data?.filter((s) => s.active && (!serviceId || s.serviceIds.includes(serviceId))).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
        {!walkIn && (
          <>
            <Input label={t('appt.date')} type="date" min={today} value={date} onChange={(e) => { setDate(e.target.value); pick(null); }} />
            <div><p className="mb-2 font-medium">{t('appt.time')}</p>{serviceId ? <TimeGrid slots={slots.data} value={startsAt} onPick={pick} timezone={business.timezone} empty={t('appt.noTimes')} /> : <p className="text-soft">{t('appt.pickService')}</p>}</div>
          </>
        )}
        <Input label={t('appt.notes')} optional value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        <Problem error={go.error ?? slots.error} />
        <Button busy={go.busy} disabled={!customer || !serviceId || (!walkIn && !startsAt)} onClick={() => go.run()}>{t(walkIn ? 'appt.startNow' : 'appt.book')}</Button>
      </div>
    </Dialog>
  );
}

function CustomerPicker({ value, onChange }: { value: Customer | null; onChange: (c: Customer | null) => void }) {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['customers', business.id, text, 1], enabled: text.trim().length > 1, queryFn: () => api<{ items: Customer[] }>(`${base}/customers?q=${encodeURIComponent(text)}`) });
  if (value) {
    return <div className="flex items-center justify-between gap-3 rounded-xl border border-rule bg-sheet px-4 py-2"><span><bdi className="font-semibold">{value.name}</bdi> {value.phone && <span className="text-soft"><Ltr>{value.phone}</Ltr></span>}</span><Button look="plain" onClick={() => onChange(null)}>{t('book.change')}</Button></div>;
  }
  if (adding) return <CustomerForm initialName={/\d/.test(text) ? '' : text} initialPhone={/\d/.test(text) ? text : ''} onDone={(c) => { onChange(c); setAdding(false); }} onBack={() => setAdding(false)} />;
  return (
    <div className="grid gap-2">
      <Input label={t('appt.customer')} type="search" placeholder={t('appt.findCustomer')} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
      {text.trim().length > 1 && q.data && (
        <ul className="divide-y divide-rule rounded-xl border border-rule bg-sheet">
          {q.data.items.slice(0, 5).map((c) => <li key={c.id}><button type="button" onClick={() => onChange(c)} className="flex min-h-11 w-full justify-between gap-3 px-4 py-2 text-start hover:bg-lilac"><bdi>{c.name}</bdi>{c.phone && <Ltr>{c.phone}</Ltr>}</button></li>)}
          {!q.data.items.length && <li className="px-4 py-2.5 text-soft">{t('cust.none')}</li>}
        </ul>
      )}
      <Button look="quiet" className="justify-self-start" onClick={() => setAdding(true)}>{t('appt.newCustomer')}</Button>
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
    <form onSubmit={(e) => { e.stopPropagation(); a.run(values(e), false); }} className="grid gap-4 rounded-xl border border-rule bg-sheet p-4">
      <Input label={t('cust.name')} name="name" defaultValue={initialName} maxLength={120} autoFocus />
      <div className="grid gap-4 sm:grid-cols-2"><Input label={t('cust.phone')} name="phone" type="tel" optional defaultValue={initialPhone} /><Input label={t('auth.email')} name="email" type="email" optional /></div>
      <Problem error={a.error} />
      {matches.length > 0 && (
        <Notice tone="info"><p>{t('cust.duplicate')}</p><div className="mt-2 flex flex-wrap gap-2">{matches.map((m) => <Button key={m.id} onClick={() => onDone(m)}>{t('cust.useExisting', { name: m.name })}</Button>)}<Button look="quiet" onClick={() => a.run(last.current!, true)}>{t('cust.addAnyway')}</Button></div></Notice>
      )}
      <div className="flex gap-2"><Button type="submit" busy={a.busy}>{t('cust.add')}</Button><Button look="plain" onClick={onBack}>{t('common.back')}</Button></div>
    </form>
  );
}
