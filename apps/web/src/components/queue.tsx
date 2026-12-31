'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import type { AppointmentStatus } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import type { Staff } from '@/lib/types';
import { useFragment } from './account';
import { NewAppointmentDialog } from './appointments';
import { Button, cx, Dialog, Focused, Input, Loading, Ltr, Names, Notice, Problem, Select, useAction } from './ui';
import { PageHead, useWorkspace } from './workspace';

type QueueStatus = 'WAITING' | 'PAUSED' | 'IN_SERVICE' | 'COMPLETED' | 'REMOVED';
interface Entry {
  id: string; number: number; status: QueueStatus; ahead: number | null; estimatedStart: string | null; notes: string | null; token?: string;
  customer: { id: string; name: string; phone?: string | null }; staff: { id: string; name: string } | null;
  services: { id: string; name: string; nameUr: string | null }[]; lastReason: { type: string; reason: string } | null;
  appointment: { id: string; status: AppointmentStatus; startsAt: string; endsAt: string; services: { serviceName: string; staff: { id: string; name: string } }[] } | null;
}
type Reasoned = 'pause' | 'first' | 'remove' | 'assign';

export function QueuePage() {
  const { t, locale, time } = useI18n();
  const { base, business, can, live, staffId } = useWorkspace();
  const qc = useQueryClient();
  const zone = business.timezone;
  const q = useQuery({ queryKey: ['queue', business.id], queryFn: () => api<Entry[]>(`${base}/queue`), refetchInterval: live ? 60_000 : 10_000 });
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<{ entry: Entry; action: Reasoned } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const reload = () => qc.invalidateQueries({ predicate: (x) => ['queue', 'appts'].includes(String(x.queryKey[0])) });
  const act = useAction(async (path: string, body: object) => { try { await api(base + path, { body }); } finally { await reload(); } });
  const front = can('appointments.write');
  const rows = q.data ?? [];
  const waiting = rows.filter((e) => e.status === 'WAITING' || e.status === 'PAUSED');
  const serving = rows.filter((e) => e.status === 'IN_SERVICE');
  const done = rows.filter((e) => e.status === 'COMPLETED' || e.status === 'REMOVED');
  const services = (e: Entry) => <Names list={e.services.map((s) => (locale === 'ur' && s.nameUr) || s.name)} />;
  const number = (n: number, on: boolean) => <span className={cx('grid size-14 shrink-0 place-items-center rounded-2xl shadow-[inset_0_1px_0_rgb(255_255_255/0.8)] text-2xl font-semibold', on ? 'bg-gold-tint text-gold' : 'bg-lilac text-indigo-deep')}><Ltr>{n}</Ltr></span>;

  return (
    <>
      <PageHead title={t('nav.queue')}>
        <span role="status" className={cx('flex items-center gap-2 self-center', live ? 'text-leaf' : 'text-soft')}><span aria-hidden className={cx('size-2 rounded-full', live ? 'bg-leaf' : 'bg-rule-strong')} />{t(live ? 'queue.live' : 'queue.offline')}</span>
        {front && <Button onClick={() => setAdding(true)}>{t('queue.add')}</Button>}
      </PageHead>
      <Problem error={act.error ?? q.error} />
      {!q.data ? !q.error && <Loading /> : (
        <div className="mt-4 grid gap-10 xl:grid-cols-[1fr_20rem]">
          <section>
            <h2 className="mb-3 text-xl">{t('queue.waiting')} {waiting.length > 0 && <Ltr>({waiting.length})</Ltr>}</h2>
            {!waiting.length && <p className="text-soft">{t('queue.empty')}</p>}
            <ol className="grid gap-3 empty:hidden">
              {waiting.map((e) => {
                const mine = front || !e.staff || e.staff.id === staffId;
                const soon = e.estimatedStart && new Date(e.estimatedStart).getTime() < Date.now() + 60_000;
                return (
                  <li key={e.id} className="pane flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
                    {number(e.number, false)}
                    <div className="min-w-0 flex-1 basis-52">
                      <p className="text-lg font-medium"><bdi>{e.customer.name}</bdi></p>
                      <p className="text-soft">{services(e)}{e.staff && <> {t('appt.by', { name: e.staff.name })}</>}</p>
                      <p>{e.status === 'PAUSED' ? <>{t('queue.PAUSED')}{e.lastReason && <span className="text-soft"> <bdi>({e.lastReason.reason})</bdi></span>}</> : soon ? <span className="font-medium text-leaf">{t('queue.now')}</span> : e.estimatedStart ? t('queue.about', { time: time(e.estimatedStart, zone) }) : <span className="text-brick">{t('queue.notToday')}</span>}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {mine && <Button busy={act.busy} onClick={() => act.run(`/queue/${e.id}`, { action: 'start' })}>{t('queue.start')}</Button>}
                      {front && (
                        <select aria-label={`${t('queue.more')}, ${e.number}`} value="" className="control !w-auto max-w-36" onChange={async (x) => {
                          const v = x.target.value;
                          if (v === 'resume') await act.run(`/queue/${e.id}`, { action: 'resume' });
                          else if (v === 'copy') { await navigator.clipboard.writeText(`${location.origin}/queue#${e.token}`); setCopied(e.id); }
                          else setAsking({ entry: e, action: v as Reasoned });
                        }}>
                          <option value="" disabled>{t(copied === e.id ? 'queue.copied' : 'queue.more')}</option>
                          <option value="assign">{t('queue.assign')}</option>
                          {can('queue.prioritize') && <option value="first">{t('queue.first')}</option>}
                          <option value={e.status === 'PAUSED' ? 'resume' : 'pause'}>{t(e.status === 'PAUSED' ? 'queue.resume' : 'queue.pause')}</option>
                          <option value="copy">{t('queue.copy')}</option>
                          <option value="remove">{t('queue.remove')}</option>
                        </select>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
          <div className="grid content-start gap-10">
            <section>
              <h2 className="mb-3 text-xl">{t('queue.inService')}</h2>
              {!serving.length && <p className="text-soft">{t('cust.never')}</p>}
              <ul className="pane divide-y divide-rule px-4 empty:hidden">
                {serving.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    {number(e.number, true)}
                    <div className="min-w-0 flex-1 basis-40"><p className="font-medium"><bdi>{e.customer.name}</bdi></p><p className="text-soft"><Names list={e.appointment!.services.map((s) => s.staff.name)} />, {time(e.appointment!.startsAt, zone)} – {time(e.appointment!.endsAt, zone)}</p></div>
                    {(front || e.appointment!.services.at(-1)?.staff.id === staffId) && <Button look="quiet" busy={act.busy} onClick={() => act.run(`/appointments/${e.appointment!.id}/status`, { status: 'COMPLETED' })}>{t('queue.complete')}</Button>}
                  </li>
                ))}
              </ul>
            </section>
            {done.length > 0 && (
              <details>
                <summary className="cursor-pointer text-lg font-semibold">{t('queue.done')} <Ltr>({done.length})</Ltr></summary>
                <ul className="mt-2 grid gap-1.5">{done.map((e) => <li key={e.id} className="flex justify-between gap-3"><span><Ltr>{e.number}</Ltr> <bdi>{e.customer.name}</bdi></span><span className="text-soft">{t(`queue.${e.status as 'COMPLETED' | 'REMOVED'}`)}</span></li>)}</ul>
              </details>
            )}
          </div>
        </div>
      )}
      {adding && <NewAppointmentDialog mode="queue" onClose={() => { setAdding(false); void reload(); }} />}
      {asking && <ReasonDialog {...asking} onClose={() => setAsking(null)} onDone={async (body) => { await api(`${base}/queue/${asking.entry.id}`, { body }); await reload(); setAsking(null); }} />}
    </>
  );
}

function ReasonDialog({ entry, action, onClose, onDone }: { entry: Entry; action: Reasoned; onClose: () => void; onDone: (body: object) => Promise<void> }) {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const [reason, setReason] = useState('');
  const [staffId, setStaffId] = useState(entry.staff?.id ?? '');
  const staff = useQuery({ queryKey: ['staff', business.id], enabled: action === 'assign', queryFn: () => api<Staff[]>(`${base}/staff`) });
  const go = useAction(() => onDone({ action, reason, ...(action === 'assign' ? { staffId: staffId || null } : {}) }));
  const submit = (e: FormEvent) => { e.preventDefault(); void go.run(); };
  return (
    <Dialog title={`${entry.number}, ${entry.customer.name}`} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4">
        {action === 'assign' && <Select label={t('appt.staff')} value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">{t('common.any')}</option>{staff.data?.filter((p) => p.active && entry.services.every((s) => p.serviceIds.includes(s.id))).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
        <Input label={t('appt.reason')} value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={300} autoFocus />
        <Problem error={go.error} />
        <Button type="submit" look={action === 'remove' ? 'danger' : 'primary'} busy={go.busy}>{t(`queue.${action}`)}</Button>
      </form>
    </Dialog>
  );
}

interface Place { salon: { name: string; phone: string; timezone: string }; number: number; status: QueueStatus; ahead: number | null; estimatedStart: string | null; services: { name: string; nameUr: string | null }[] }

/** What a waiting customer sees on their own phone. */
export function MyPlacePage() {
  const { t, time, locale } = useI18n();
  const token = useFragment();
  const q = useQuery({ queryKey: ['place', token], enabled: !!token, queryFn: () => api<Place>(`/public/queue/${token}`), refetchInterval: 30_000 });
  const open = q.data && (q.data.status === 'WAITING' || q.data.status === 'PAUSED');
  useLive(token && open ? `/public/queue/${token}/live` : null, () => void q.refetch());
  useEffect(() => { if (q.data) document.title = `${q.data.number}, ${q.data.salon.name}`; }, [q.data]);
  if (token === '' || (q.error instanceof ApiError && q.error.status === 404)) return <Focused title={t('book.notFound')}>{null}</Focused>;
  const p = q.data;
  if (!p) return <Focused title={t('nav.queue')}>{q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />}</Focused>;
  const line = { WAITING: p.ahead ? t('queue.ahead', { n: p.ahead }) : t('queue.next'), PAUSED: t('queue.youPaused'), IN_SERVICE: t('queue.yourTurn'), COMPLETED: t('queue.youDone'), REMOVED: t('queue.youRemoved') }[p.status];
  return (
    <Focused title={p.salon.name} lead={<Names list={p.services.map((s) => (locale === 'ur' && s.nameUr) || s.name)} />}>
      <div className="grid justify-items-start gap-4">
        <p className="text-lg">{t('queue.yourNumber')}</p>
        <p className={cx('rounded-t-full rounded-b-[2rem] px-14 pb-8 pt-16 text-8xl shadow-[inset_0_2px_0_rgb(255_255_255/0.9)] font-semibold leading-none', p.status === 'IN_SERVICE' ? 'bg-gold-tint text-gold' : 'bg-lilac text-indigo-deep')}><Ltr>{p.number}</Ltr></p>
        <p role="status" className="text-2xl font-semibold">{line}</p>
        {p.status === 'WAITING' && p.estimatedStart && <p>{t('queue.estimate', { time: time(p.estimatedStart, p.salon.timezone) })}<span className="block text-soft">{t('queue.estimateNote')}</span></p>}
        {p.status === 'WAITING' && !p.estimatedStart && <Notice tone="info">{t('queue.notToday')}</Notice>}
        <a href={`tel:${p.salon.phone}`} className="text-indigo underline"><Ltr>{p.salon.phone}</Ltr></a>
      </div>
    </Focused>
  );
}
