'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Appointment, Customer } from '@/lib/types';
import { AppointmentDialog, CustomerForm } from './appointments';
import { Avatar, Button, Check, Chevron, Dialog, Loading, Ltr, More, Names, Problem, Status, str, useAction, values } from './ui';
import { PageHead, useWorkspace } from './workspace';

export function CustomersPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { base, business, can } = useWorkspace();
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const search = useDeferredValue(text.trim());
  const q = useQuery({ queryKey: ['customers', business.id, search, page], queryFn: () => api<{ items: Customer[]; total: number; pageSize: number }>(`${base}/customers?${new URLSearchParams({ q: search, page: String(page) })}`), placeholderData: (p) => p });
  const open = (id: string) => router.push(`/app/${business.id}/customers/${id}`);
  return (
    <>
      <PageHead title={t('nav.customers')}>{can('customers.write') && <Button onClick={() => setAdding(true)}>{t('cust.add')}</Button>}</PageHead>
      <input type="search" aria-label={t('cust.search')} placeholder={t('cust.search')} value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} className="control mb-4 max-w-md" />
      <Problem error={q.error} retry={() => q.refetch()} />
      {!q.data ? !q.error && <Loading /> : !q.data.items.length ? <p className="text-soft">{t(search ? 'cust.none' : 'cust.empty')}</p> : (
        <ul className="divide-y divide-rule pane">
          {q.data.items.map((c) => (
            <li key={c.id}><Link href={`/app/${business.id}/customers/${c.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-white/70"><Avatar name={c.name} /><span className="min-w-0 flex-1"><bdi className="block truncate text-lg font-medium leading-snug">{c.name}</bdi>{c.phone && <span className="text-soft"><Ltr>{c.phone}</Ltr></span>}</span><span className="text-brand"><Chevron /></span></Link></li>
          ))}
        </ul>
      )}
      {q.data && q.data.total > q.data.pageSize && (
        <div className="mt-4 flex items-center gap-3"><Button look="quiet" disabled={page === 1} onClick={() => setPage(page - 1)}>{t('common.previous')}</Button><span><Ltr>{page} / {Math.ceil(q.data.total / q.data.pageSize)}</Ltr></span><Button look="quiet" disabled={page * q.data.pageSize >= q.data.total} onClick={() => setPage(page + 1)}>{t('common.next')}</Button></div>
      )}
      {adding && <Dialog title={t('cust.add')} onClose={() => setAdding(false)}><CustomerForm onDone={(c) => open(c.id)} onBack={() => setAdding(false)} /></Dialog>}
    </>
  );
}

interface Profile {
  customer: Customer;
  summary: { visits: number; valueMinor: number; lastVisitAt: string | null; noShows: number; preferredStaff: string | null };
  notes: { id: string; body: string; authorName: string; createdAt: string }[];
  consents: Partial<Record<'EMAIL' | 'SMS' | 'WHATSAPP', boolean>>;
  appointments: Appointment[];
}
const CHANNELS = { WHATSAPP: 'WhatsApp', SMS: 'SMS', EMAIL: 'Email' } as const;

export function CustomerPage() {
  const { cid } = useParams<{ cid: string }>();
  const { t, money, date, dateTime } = useI18n();
  const { base, business, can } = useWorkspace();
  const zone = business.timezone;
  const qc = useQueryClient();
  const key = ['customers', business.id, 'one', cid];
  const q = useQuery({ queryKey: key, queryFn: () => api<Profile>(`${base}/customers/${cid}`) });
  const [open, setOpen] = useState<string | null>(null);
  const note = useAction(async (f: FormData, form: HTMLFormElement) => { await api(`${base}/customers/${cid}/notes`, { body: { body: str(f, 'body') } }); form.reset(); await qc.invalidateQueries({ queryKey: key }); });
  const consent = useAction(async (channel: string, granted: boolean) => { await api(`${base}/customers/${cid}/consent`, { body: { channel, granted } }); await qc.invalidateQueries({ queryKey: key }); });
  if (!q.data) return q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />;
  const { customer: c, summary: s } = q.data;
  const edit = can('customers.write');
  const facts = [
    [t('cust.visits'), s.visits], [t('cust.value'), money(s.valueMinor, business.currency)], [t('cust.last'), s.lastVisitAt ? date(s.lastVisitAt, zone) : t('cust.never')],
    [t('cust.preferred'), s.preferredStaff ?? t('cust.never')], [t('cust.noShows'), s.noShows],
  ] as const;
  return (
    <>
      <Link href={`/app/${business.id}/customers`} className="mb-1 inline-flex min-h-11 items-center gap-1.5 font-semibold text-brand"><Chevron back />{t('nav.customers')}</Link>
      <h1 className="mt-2 text-3xl" dir="auto">{c.name}</h1>
      <p className="mt-1 flex flex-wrap gap-x-4 text-soft">{c.phone && <a href={`tel:${c.phone}`} className="underline"><Ltr>{c.phone}</Ltr></a>}{c.email && <Ltr>{c.email}</Ltr>}</p>
      <dl className="mt-6 glass flex flex-wrap gap-x-10 gap-y-4 rounded-[1.75rem] px-6 py-5">{facts.map(([k, v]) => <div key={k}><dt className="text-soft">{k}</dt><dd className="text-lg font-semibold">{v}</dd></div>)}</dl>
      <div className="mt-8 grid gap-10 lg:grid-cols-2">
        <section>
          <h2 className="mb-3 text-xl">{t('cust.history')}</h2>
          {!q.data.appointments.length && <p className="text-soft">{t('cust.never')}</p>}
          <ul className="grid gap-1">{q.data.appointments.map((a) => <li key={a.id}><button type="button" onClick={() => setOpen(a.id)} className="flex w-full items-center justify-between gap-3 border-b border-rule py-2.5 text-start hover:bg-white/70"><span><span className="block font-medium"><Names list={a.services.map((s) => s.serviceName)} /></span><span className="text-soft">{dateTime(a.startsAt, zone)}, <Names list={a.services.map((s) => s.staff.name)} /></span></span><Status value={a.status} /></button></li>)}</ul>
        </section>
        <div className="grid content-start gap-10">
          <section>
            <h2 className="mb-3 text-xl">{t('cust.notes')}</h2>
            {edit && <form onSubmit={(e) => note.run(values(e), e.currentTarget)} className="mb-4 grid gap-2"><textarea name="body" aria-label={t('cust.notes')} required maxLength={2000} rows={2} dir="auto" placeholder={t('cust.notePlaceholder')} className="control" /><Problem error={note.error} /><Button type="submit" look="quiet" busy={note.busy} className="justify-self-start">{t('cust.addNote')}</Button></form>}
            <ul className="grid gap-3">{q.data.notes.map((n) => <li key={n.id}><p className="whitespace-pre-wrap" dir="auto">{n.body}</p><p className="text-sm text-soft"><bdi>{n.authorName}</bdi>, {dateTime(n.createdAt, zone)}</p></li>)}</ul>
          </section>
          <More label={t('cust.consent')}>
            {(Object.keys(CHANNELS) as (keyof typeof CHANNELS)[]).map((ch) => <Check key={ch} label={CHANNELS[ch]} disabled={!edit || consent.busy} checked={!!q.data.consents[ch]} onChange={(e) => consent.run(ch, e.target.checked)} />)}
            <Problem error={consent.error} />
          </More>
        </div>
      </div>
      {open && <AppointmentDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
