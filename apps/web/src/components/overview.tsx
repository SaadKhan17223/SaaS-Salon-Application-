'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import type { AppointmentStatus } from '@salon/contracts';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Appointment } from '@/lib/types';
import { AppointmentDialog, NewAppointmentDialog } from './appointments';
import { Button, Loading, Ltr, Names, Problem, Status } from './ui';
import { PageHead, useWorkspace } from './workspace';

interface Overview { counts: Partial<Record<AppointmentStatus, number>>; completedValueMinor: number; next: Appointment[] }

export function OverviewPage() {
  const { t, money, time, date, dateLong } = useI18n();
  const { base, business, can } = useWorkspace();
  const q = useQuery({ queryKey: ['appts', business.id, 'overview'], queryFn: () => api<Overview>(`${base}/overview`), refetchInterval: 30_000 });
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!q.data) return q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />;

  const c = (...s: AppointmentStatus[]) => s.reduce((n, k) => n + (q.data.counts[k] ?? 0), 0);
  const lost = c('CANCELLED', 'NO_SHOW');
  const waiting = c('PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS');
  const done = c('COMPLETED');
  const day = (d: string | Date) => date(d, business.timezone);
  const today = day(new Date());

  return (
    <>
      <PageHead title={dateLong(new Date(), business.timezone)}>{can('appointments.write') && <Button onClick={() => setAdding(true)}>{t('appt.new')}</Button>}</PageHead>
      <dl className="grid grid-cols-2 border-y border-rule lg:grid-cols-4">
        {([['overview.booked', waiting + done + lost], ['overview.waiting', waiting], ['overview.completed', done], ['overview.lost', lost]] as const).map(([k, n]) => (
          <div key={k} className="flex flex-col-reverse justify-end border-rule px-1 py-4 odd:border-e lg:border-e lg:px-5 lg:first:ps-1 lg:last:border-e-0">
            <dt className="text-soft">{t(k)}</dt><dd className="text-3xl font-semibold">{n}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-8 grid gap-10 xl:grid-cols-[1fr_20rem]">
        <section>
          <h2 className="mb-3 text-xl">{t('overview.next')}</h2>
          {q.data.next.length === 0 ? <p className="text-soft">{t('overview.none')}</p> : (
            <ul className="divide-y divide-rule rounded-xl border border-rule bg-sheet">
              {q.data.next.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpen(a.id)} className="grid w-full grid-cols-[5.5rem_1fr] items-start gap-x-3 gap-y-1.5 sm:grid-cols-[6.5rem_1fr_auto] sm:items-center px-4 py-3 text-start hover:bg-lilac/50">
                    <span><span className="font-semibold">{time(a.startsAt, business.timezone)}</span>{day(a.startsAt) !== today && <span className="block text-sm text-soft">{day(a.startsAt)}</span>}</span>
                    <span className="min-w-0"><bdi className="block truncate font-medium">{a.customer.name}</bdi><span className="block truncate text-soft"><Names list={[...a.services.map((s) => s.serviceName), ...a.services.map((s) => s.staff.name)]} /></span></span>
                    <span className="col-start-2 sm:col-start-3"><Status value={a.status} /></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <aside className="grid content-start gap-8">
          <div>
            <h2 className="text-xl">{t('overview.value')}</h2>
            <p className="mt-1 text-3xl font-semibold">{money(q.data.completedValueMinor, business.currency)}</p>
            <p className="mt-1 text-soft">{t('overview.valueHint')}</p>
          </div>
          <div>
            <h2 className="text-xl">{t('overview.link')}</h2>
            <p className="my-2 break-all"><Link href={`/b/${business.slug}`} className="text-indigo underline"><Ltr>/b/{business.slug}</Ltr></Link></p>
            <Button look="quiet" onClick={async () => { await navigator.clipboard.writeText(`${location.origin}/b/${business.slug}`); setCopied(true); }}>{t(copied ? 'overview.copied' : 'overview.copy')}</Button>
          </div>
        </aside>
      </div>
      {open && <AppointmentDialog id={open} onClose={() => setOpen(null)} />}
      {adding && <NewAppointmentDialog onClose={() => setAdding(false)} />}
    </>
  );
}
