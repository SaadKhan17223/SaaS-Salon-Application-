'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { AppointmentStatus } from '@salon/contracts';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Appointment, Staff } from '@/lib/types';
import { AppointmentDialog, localDate, NewVisit, useVisitStatus } from './appointments';
import { Attendance } from './commission';
import type { QueueStatus } from './queue';
import { Avatar, Button, Chips, cx, Dialog, Input, Loading, Ltr, More, Names, Problem, Select, useAction } from './ui';
import { PageHead, useWorkspace } from './workspace';

interface Entry {
  id: string; number: number; status: QueueStatus; ahead: number | null; estimatedStart: string | null; notes: string | null; token?: string;
  customer: { id: string; name: string; phone?: string | null }; staff: { id: string; name: string } | null;
  services: { id: string; name: string; nameUr: string | null }[]; lastReason: { type: string; reason: string } | null;
  appointment: { id: string; status: AppointmentStatus } | null;
}
interface Owing { id: string; startsAt: string; balanceMinor: number; customer: { name: string } }
interface Overview { receivedMinor: number; next: Appointment[]; owing: Owing[] }

/** The whole day on one screen: who is in the chair, who is waiting, who comes next. Each person has one button. */
export function TodayPage() {
  const { t, locale, money, time, date, dateLong } = useI18n();
  const { base, business, can, live, staffId } = useWorkspace();
  const qc = useQueryClient();
  const zone = business.timezone;
  const today = localDate(new Date(), zone);
  const front = can('appointments.write');
  const every = live ? 60_000 : 10_000;
  const visits = useQuery({ queryKey: ['appts', business.id, 'today', today], queryFn: () => api<Appointment[]>(`${base}/appointments?${new URLSearchParams({ from: today, to: today })}`), refetchInterval: every });
  const queue = useQuery({ queryKey: ['queue', business.id], queryFn: () => api<Entry[]>(`${base}/queue`), refetchInterval: every });
  const overview = useQuery({ queryKey: ['appts', business.id, 'overview'], enabled: can('appointments.read'), queryFn: () => api<Overview>(`${base}/overview`), refetchInterval: 60_000 });
  const [open, setOpen] = useState<{ id: string; pay?: boolean } | null>(null);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');
  const setStatus = useVisitStatus();
  const act = useAction(async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try { await fn(); } finally { await qc.invalidateQueries({ predicate: (x) => ['queue', 'appts'].includes(String(x.queryKey[0])) }); setBusy(''); }
  });
  if (!visits.data || !queue.data) return visits.error || queue.error ? <Problem error={visits.error ?? queue.error} retry={() => { visits.refetch(); queue.refetch(); }} /> : <Loading />;

  const is = (...s: AppointmentStatus[]) => visits.data.filter((a) => s.includes(a.status));
  const chair = is('IN_PROGRESS');
  const arrived = is('CHECKED_IN');
  const line = queue.data.filter((e) => e.status === 'WAITING' || e.status === 'PAUSED');
  const coming = is('CONFIRMED', 'PENDING_CONFIRMATION');
  const done = is('COMPLETED');
  const later = overview.data?.next.filter((a) => localDate(a.startsAt, zone) !== today).slice(0, 3) ?? [];
  const owing = can('payments.write') ? overview.data?.owing ?? [] : [];
  const numberOf = (id: string) => queue.data.find((e) => e.appointment?.id === id)?.number;
  const quiet = !chair.length && !arrived.length && !line.length && !coming.length;
  const what = (a: Appointment) => <><Names list={a.services.map((s) => s.serviceName)} /><span className="block"><Names list={a.services.map((s) => s.staff.name)} /></span></>;
  const late = (a: Appointment) => a.status === 'CONFIRMED' && Date.now() - new Date(a.startsAt).getTime() > 10 * 60_000;

  const next = (a: Appointment) => {
    const mine = front || a.services.at(-1)?.staff.id === staffId;
    if (a.status === 'IN_PROGRESS') return mine && <Button look="gold" busy={busy === a.id} onClick={() => (can('payments.write') ? setOpen({ id: a.id, pay: true }) : act.run(a.id, () => setStatus(a, 'COMPLETED')))}>{t('visit.finish')}</Button>;
    if (a.status === 'PENDING_CONFIRMATION') return front && <Button look="quiet" busy={busy === a.id} onClick={() => act.run(a.id, () => setStatus(a, 'CONFIRMED'))}>{t('action.CONFIRMED')}</Button>;
    return (front || a.status === 'CHECKED_IN') && <Button look={a.status === 'CHECKED_IN' ? 'primary' : 'quiet'} busy={busy === a.id} onClick={() => act.run(a.id, () => setStatus(a, 'IN_PROGRESS'))}>{t('visit.start')}</Button>;
  };
  const badge = (n: number, tone: string) => <span className={cx('grid size-12 place-items-center rounded-2xl text-xl font-semibold', tone)}><Ltr>{n}</Ltr></span>;
  const visit = (a: Appointment, tone = 'bg-brand-tint text-brand-deep') => {
    const n = numberOf(a.id);
    return <Row key={a.id} lead={n ? badge(n, tone) : <Avatar name={a.customer.name} />} name={a.customer.name} note={late(a) && <span className="font-medium text-brick">{t('today.late')}</span>} onOpen={() => setOpen({ id: a.id })} action={next(a)}>{!n && <strong className="me-1.5 font-semibold text-ink">{time(a.startsAt, zone)}</strong>}{what(a)}</Row>;
  };

  return (
    <>
      <PageHead title={t('nav.today')}>{front && <Button onClick={() => setAdding(true)}>{t('visit.new')}</Button>}</PageHead>
      <p className="-mt-5 mb-2 text-lg">{dateLong(new Date(), zone)}</p>
      {!live && <p role="status" className=" mb-3 text-soft">{t('queue.offline')}</p>}
      {can('appointments.own') && !can('appointments.read') && <Attendance />}
      <dl className="mb-8 mt-4 flex gap-2.5 sm:max-w-xl [&_dd]:text-2xl sm:[&_dd]:text-3xl [&_dd]:font-semibold [&_dd]:tracking-tight [&_div]:flex [&_div]:min-w-0 [&_div]:flex-col-reverse [&_div]:justify-end [&_div]:rounded-3xl [&_div]:px-3.5 [&_div]:py-3 sm:[&_div]:px-5">
        <div className="flex-1 bg-brand-tint text-brand-deep"><dt>{t('today.left')}</dt><dd>{chair.length + arrived.length + line.length + coming.length}</dd></div>
        <div className="flex-1 bg-sheet"><dt className="text-soft">{t('today.done')}</dt><dd>{done.length}</dd></div>
        {overview.data && (can('payments.write') || can('reports.read')) && <div className="flex-[1.9] bg-marigold text-ink"><dt>{t('today.received')}</dt><dd className="whitespace-nowrap">{money(overview.data.receivedMinor, business.currency)}</dd></div>}
      </dl>
      <div className="mb-4 empty:hidden"><Problem error={act.error} /></div>
      {quiet && <div className="glass mb-8 grid max-w-xl justify-items-start gap-4 rounded-[1.75rem] p-7"><p className="text-lg">{t(done.length ? 'today.allDone' : 'today.empty')}</p>{front && <Button onClick={() => setAdding(true)}>{t('visit.new')}</Button>}</div>}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8 empty:hidden">
          {chair.length > 0 && <Group title={t('today.chair')}>{chair.map((a) => visit(a, 'bg-gold-tint text-gold'))}</Group>}
          {arrived.length + line.length > 0 && (
            <Group title={t('queue.waiting')}>
              {arrived.map((a) => visit(a))}
              {line.map((e) => {
                const soon = e.estimatedStart && new Date(e.estimatedStart).getTime() < Date.now() + 60_000;
                const mine = front || !e.staff || e.staff.id === staffId;
                return (
                  <Row key={e.id} lead={badge(e.number, 'bg-brand-tint text-brand-deep')} name={e.customer.name} onOpen={front ? () => setEntry(e) : undefined}
                    note={e.status === 'PAUSED' ? t('queue.PAUSED') : soon ? <span className="font-medium text-leaf">{t('queue.now')}</span> : e.estimatedStart ? t('queue.about', { time: time(e.estimatedStart, zone) }) : <span className="text-brick">{t('queue.notToday')}</span>}
                    action={mine && <Button busy={busy === e.id} onClick={() => act.run(e.id, () => api(`${base}/queue/${e.id}`, { body: { action: 'start' } }))}>{t('visit.start')}</Button>}>
                    <Names list={e.services.map((s) => (locale === 'ur' && s.nameUr) || s.name)} />{e.staff && <span className="block"><bdi>{e.staff.name}</bdi></span>}
                  </Row>
                );
              })}
            </Group>
          )}
          {owing.length > 0 && (
            <Group title={t('today.owing')}>
              {owing.map((o) => <Row key={o.id} lead={<Avatar name={o.customer.name} />} name={o.customer.name} onOpen={() => setOpen({ id: o.id })} action={<Button look="quiet" onClick={() => setOpen({ id: o.id, pay: true })}>{t('pay.take')}</Button>}><strong className="text-ink">{money(o.balanceMinor, business.currency)}</strong><span className="block">{date(o.startsAt, zone)}</span></Row>)}
            </Group>
          )}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8 empty:hidden">
          {coming.length > 0 && <Group title={t('today.next')}>{coming.map((a) => visit(a))}</Group>}
          {!coming.length && later.length > 0 && <Group title={t('today.later')}>{later.map((a) => <Row key={a.id} lead={<Avatar name={a.customer.name} />} name={a.customer.name} onOpen={() => setOpen({ id: a.id })}><strong className="block font-semibold text-ink">{date(a.startsAt, zone)}, {time(a.startsAt, zone)}</strong>{what(a)}</Row>)}</Group>}
          {done.length > 0 && <More label={t('today.showDone', { n: done.length })}><ul className="pane divide-y divide-rule">{done.map((a) => <Row key={a.id} lead={<Avatar name={a.customer.name} />} name={a.customer.name} onOpen={() => setOpen({ id: a.id })}>{what(a)}</Row>)}</ul></More>}
        </div>
      </div>
      {open && <AppointmentDialog key={open.id + open.pay} {...open} onClose={() => setOpen(null)} />}
      {adding && <NewVisit onClose={() => { setAdding(false); void queue.refetch(); }} />}
      {entry && <QueueDialog entry={entry} onClose={() => setEntry(null)} />}
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0"><h2 className="mb-2.5 text-xl">{title}</h2><ul className="pane divide-y divide-rule">{children}</ul></section>;
}

/** One person. The whole row opens details; the button does the next thing. */
function Row({ lead, name, note, children, action, onOpen }: { lead: ReactNode; name: string; note?: ReactNode; children: ReactNode; action?: ReactNode; onOpen?: () => void }) {
  const body = <><span className="shrink-0">{lead}</span><span className="min-w-0 flex-1"><bdi className="block text-lg font-medium leading-snug [overflow-wrap:anywhere]">{name}</bdi><span className="block text-soft">{children}</span>{note && <span className="block">{note}</span>}</span></>;
  return (
    <li className="flex items-center gap-2 pe-3 sm:pe-4 max-sm:[&>button:last-child:not(:first-child)]:px-4">
      {onOpen ? <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-3 text-start sm:ps-4 hover:bg-white/60">{body}</button> : <div className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4">{body}</div>}
      {action}
    </li>
  );
}

type Reasoned = 'pause' | 'first' | 'remove' | 'assign';
function QueueDialog({ entry: e, onClose }: { entry: Entry; onClose: () => void }) {
  const { t } = useI18n();
  const { base, business, can } = useWorkspace();
  const qc = useQueryClient();
  const [action, setAction] = useState<Reasoned | null>(null);
  const [reason, setReason] = useState('');
  const [staffId, setStaffId] = useState(e.staff?.id ?? '');
  const [copied, setCopied] = useState(false);
  const staff = useQuery({ queryKey: ['staff', business.id], enabled: action === 'assign', queryFn: () => api<Staff[]>(`${base}/staff`) });
  const go = useAction(async (body: object) => { await api(`${base}/queue/${e.id}`, { body }); await qc.invalidateQueries({ queryKey: ['queue', business.id] }); onClose(); });
  const submit = (x: FormEvent) => { x.preventDefault(); void go.run({ action, reason, ...(action === 'assign' ? { staffId: staffId || null } : {}) }); };
  const common = (['reason.asked', 'reason.left', 'reason.busy'] as const).map((k) => t(k));
  return (
    <Dialog title={`${e.number}, ${e.customer.name}`} onClose={onClose}>
      {!action ? (
        <div className="grid gap-4">
          {e.customer.phone && <a href={`tel:${e.customer.phone}`} className="-mt-3 text-brand underline"><Ltr>{e.customer.phone}</Ltr></a>}
          {e.notes && <p dir="auto" className="rounded-2xl bg-gold-tint px-4 py-2.5">{e.notes}</p>}
          {e.lastReason && <p className="text-soft" dir="auto">{e.lastReason.reason}</p>}
          <Problem error={go.error} />
          <div className="flex flex-wrap gap-2">
            <Button look="quiet" onClick={async () => { await navigator.clipboard.writeText(`${location.origin}/queue#${e.token}`); setCopied(true); }}>{t(copied ? 'queue.copied' : 'queue.copy')}</Button>
            <Button look="quiet" onClick={() => setAction('assign')}>{t('queue.assign')}</Button>
            {can('queue.prioritize') && <Button look="quiet" onClick={() => setAction('first')}>{t('queue.first')}</Button>}
            {e.status === 'PAUSED' ? <Button look="quiet" busy={go.busy} onClick={() => go.run({ action: 'resume' })}>{t('queue.resume')}</Button> : <Button look="quiet" onClick={() => setAction('pause')}>{t('queue.pause')}</Button>}
            <Button look="danger" onClick={() => setAction('remove')}>{t('queue.remove')}</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-4">
          {action === 'assign' && <Select label={t('appt.staff')} value={staffId} onChange={(x) => setStaffId(x.target.value)}><option value="">{t('visit.anyone')}</option>{staff.data?.filter((p) => p.active && e.services.every((s) => p.serviceIds.includes(s.id))).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
          <Chips label={t('appt.reason')} value={reason} onChange={setReason} options={common.map((x) => [x, x] as const)} />
          <Input label={t('appt.reason')} value={reason} onChange={(x) => setReason(x.target.value)} minLength={3} maxLength={300} />
          <Problem error={go.error} />
          <Button type="submit" look={action === 'remove' ? 'danger' : 'primary'} busy={go.busy}>{t(`queue.${action}`)}</Button>
          <Button look="plain" onClick={() => setAction(null)}>{t('common.back')}</Button>
        </form>
      )}
    </Dialog>
  );
}
