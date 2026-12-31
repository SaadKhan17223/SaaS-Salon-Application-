'use client';
// The platform team's own tool. English only, so its text is not in the translation files.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { adminCan, parseMoney, type AccessState, type AdminPower, type AdminRole } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useFragment } from './account';
import type { Invoice, PlanVersion } from './subscription';
import { Button, Check, cx, Dialog, Focused, Input, Loading, Notice, Problem, Select, str, useAction, values } from './ui';

interface Me { id: string; name: string; email: string; role: AdminRole }
const when = (d: string | Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(d));
const day = (d: string | Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(d));
const words = (s: string) => s.replaceAll('_', ' ').replaceAll('.', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const percent = (n: number | null) => (n === null ? 'No data' : `${Math.round(n * 100)}%`);

function Authenticator({ secret, uri }: { secret: string; uri: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(uri, { width: 220, margin: 1 }).then(setSrc); }, [uri]);
  return (
    <div className="grid justify-items-start gap-4">
      <p>Scan this with an authenticator app, such as Google Authenticator. It is shown only once.</p>
      {src && <img src={src} alt="QR code for the authenticator app" width={220} height={220} className="rounded-2xl bg-white p-2" />}
      <p className="text-soft">Or type this key: <code className="break-all font-semibold text-ink">{secret}</code></p>
    </div>
  );
}

export function AdminSetup() {
  const token = useFragment();
  const [done, setDone] = useState<{ secret: string; uri: string } | null>(null);
  const a = useAction(async (f: FormData) => setDone(await api('/admin/auth/setup', { body: { token, name: str(f, 'name'), email: str(f, 'email'), password: String(f.get('password')) } })));
  return (
    <Focused title="Create the first administrator" lead="This page works once.">
      {done ? <div className="grid gap-6"><Authenticator {...done} /><a href="/admin" className="font-semibold text-indigo underline">I have scanned it. Sign in</a></div> : (
        <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
          <Input label="Your name" name="name" autoComplete="name" />
          <Input label="Email" name="email" type="email" autoComplete="username" />
          <Input label="Password" name="password" type="password" minLength={14} hint="At least 14 characters" autoComplete="new-password" />
          {a.error instanceof ApiError && a.error.code === 'SETUP_CLOSED' ? <Notice>Setup is closed, or this link is not right. Sign in instead.</Notice> : <Problem error={a.error} />}
          <Button type="submit" busy={a.busy}>Create administrator</Button>
        </form>
      )}
    </Focused>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const a = useAction(async (f: FormData) => { await api('/admin/auth/login', { body: { email: str(f, 'email'), password: String(f.get('password')), code: str(f, 'code') } }); onDone(); });
  return (
    <Focused title="Platform admin">
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
        <Input label="Email" name="email" type="email" autoComplete="username" />
        <Input label="Password" name="password" type="password" autoComplete="current-password" />
        <Input label="Code from your authenticator app" name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="one-time-code" dir="ltr" />
        {a.error instanceof ApiError && a.error.code === 'BAD_CREDENTIALS' ? <Notice>Those details do not match. Each code works once, so wait for a new one.</Notice> : <Problem error={a.error} />}
        <Button type="submit" busy={a.busy}>Sign in</Button>
      </form>
    </Focused>
  );
}

const TABS = [['overview', 'Overview'], ['salons', 'Salons'], ['invoices', 'Invoices'], ['plans', 'Plans'], ['users', 'Accounts'], ['audit', 'Audit log'], ['settings', 'Settings']] as const;
type Tab = (typeof TABS)[number][0];

export function AdminPortal() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['admin', 'me'], queryFn: () => api<Me>('/admin/auth/me'), retry: false });
  const [tab, setTab] = useState<Tab>('overview');
  const [salon, setSalon] = useState<string | null>(null);
  if (me.isLoading) return <main id="main" className="p-8"><Loading /></main>;
  if (!me.data) return me.error instanceof ApiError && me.error.status === 401 ? <SignIn onDone={() => qc.resetQueries({ queryKey: ['admin'] })} /> : <main id="main" className="p-8"><Problem error={me.error} retry={() => me.refetch()} /></main>;
  const can = (p: AdminPower) => adminCan(me.data.role, p);
  const open = (id: string) => { setSalon(id); window.scrollTo(0, 0); };
  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 sm:px-6">
      <header className="glass sticky top-3 z-20 mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[1.75rem] py-2 pe-3 ps-6">
        <span className="font-semibold">Platform admin</span>
        <nav aria-label="Admin pages" className="order-last flex w-full gap-1 overflow-x-auto [scrollbar-width:none] lg:order-none lg:w-auto">{TABS.map(([k, l]) => <button key={k} type="button" aria-current={tab === k && !salon ? 'page' : undefined} onClick={() => { setTab(k); setSalon(null); }} className={cx('min-h-10 shrink-0 rounded-full px-4 transition-colors', tab === k ? 'bg-indigo font-semibold text-white' : 'hover:bg-white/80')}>{l}</button>)}</nav>
        <span className="flex items-center gap-2 text-sm"><span>{me.data.name}, {words(me.data.role)}</span><Button look="plain" onClick={async () => { await api('/admin/auth/logout', { body: {} }); qc.removeQueries({ queryKey: ['admin'] }); location.reload(); }}>Sign out</Button></span>
      </header>
      <main id="main" className="pt-8">
        {salon ? <Salon id={salon} can={can} onBack={() => setSalon(null)} /> : tab === 'overview' ? <Overview /> : tab === 'salons' ? <Salons onOpen={open} /> : tab === 'invoices' ? <Invoices can={can} onOpen={open} /> : tab === 'plans' ? <Plans can={can} /> : tab === 'users' ? <Users can={can} onOpen={open} /> : tab === 'audit' ? <Audit /> : <Settings can={can} meId={me.data.id} />}
      </main>
    </div>
  );
}

const Title = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl sm:text-4xl">{children}</h1>{aside}</div>;
const useAdmin = <T,>(path: string) => useQuery({ queryKey: ['admin', path], queryFn: () => api<T>(`/admin${path}`) });
function useSend() {
  const qc = useQueryClient();
  return useAction(async (path: string, body: object, method: string | undefined = 'POST', then?: (r: unknown) => void) => { const r = await api<unknown>(`/admin${path}`, { method, body }); await qc.invalidateQueries({ queryKey: ['admin'] }); then?.(r); });
}
const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="glass grid grid-cols-2 gap-x-6 gap-y-5 rounded-[1.75rem] px-6 py-5 lg:grid-cols-4">{rows.map(([k, v]) => <div key={k}><dt className="text-soft">{k}</dt><dd className="text-3xl font-semibold tracking-tight">{v}</dd></div>)}</dl>;
function Pages({ page, set, total, size }: { page: number; set: (n: number) => void; total: number; size: number }) {
  return total > size ? <div className="mt-4 flex items-center gap-3"><Button look="quiet" disabled={page === 1} onClick={() => set(page - 1)}>Previous</Button><span>{page} of {Math.ceil(total / size)}</span><Button look="quiet" disabled={page * size >= total} onClick={() => set(page + 1)}>Next</Button></div> : null;
}

function Overview() {
  const { money } = useI18n();
  const q = useAdmin<{ businesses: Record<string, number>; activeTrials: number; paying: number; late: number; openInvoices: number; failedInvoices: number; recurring: { currency: string; mrrMinor: number; arrMinor: number }[]; trialConversion: number | null; churn30d: number | null }>('/overview');
  const d = q.data;
  if (!d) return q.error ? <Problem error={q.error} /> : <Loading />;
  return (
    <div className="grid gap-6">
      <Title>Overview</Title>
      <Facts rows={[['Open salons', d.businesses.ACTIVE ?? 0], ['On trial', d.activeTrials], ['Paying', d.paying], ['Suspended', d.businesses.SUSPENDED ?? 0], ['Late payments', d.late], ['Failed payments', d.failedInvoices], ['Invoices to collect', d.openInvoices], ['Setup not finished', d.businesses.DRAFT ?? 0]]} />
      <Facts rows={[...d.recurring.flatMap((r): [string, ReactNode][] => [[`Monthly recurring, ${r.currency}`, money(r.mrrMinor, r.currency)], [`Yearly recurring, ${r.currency}`, money(r.arrMinor, r.currency)]]), ['Trials that became paying', percent(d.trialConversion)], ['Salons lost, last 30 days', percent(d.churn30d)]]} />
      <p className="text-soft">Yearly plans count as a twelfth per month. Plans set to end are left out of recurring income.</p>
    </div>
  );
}

const STATE: Record<AccessState, string> = { draft: 'Setting up', trialing: 'Trial', active: 'Paying', past_due: 'Payment failed', grace_period: 'Payment due', cancelled: 'Cancelled', expired: 'Expired', suspended: 'Suspended' };
const Tag = ({ s }: { s: AccessState }) => <span className={cx('rounded-full px-2.5 py-0.5 text-sm font-medium', s === 'active' ? 'bg-leaf-tint text-leaf' : s === 'trialing' ? 'bg-lilac text-indigo-deep' : s === 'draft' ? 'bg-white text-soft' : s === 'past_due' || s === 'grace_period' ? 'bg-gold-tint text-gold' : 'bg-brick-tint text-brick')}>{STATE[s]}</span>;

function Salons({ onOpen }: { onOpen: (id: string) => void }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useAdmin<{ total: number; pageSize: number; items: { id: string; name: string; slug: string; country: string; createdAt: string; owner: { name: string; email: string } | null; access: { state: AccessState } }[] }>(`/businesses?${new URLSearchParams({ q: text.trim(), status, page: String(page) })}`);
  return (
    <>
      <Title>Salons</Title>
      <div className="mb-4 flex flex-wrap gap-3"><input type="search" aria-label="Search salons" placeholder="Name, link, phone or owner email" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} className="control max-w-md" /><select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="control !w-auto"><option value="">All</option><option value="ACTIVE">Open</option><option value="SUSPENDED">Suspended</option><option value="DRAFT">Setting up</option></select></div>
      <Problem error={q.error} />
      {!q.data ? <Loading /> : !q.data.items.length ? <p className="text-soft">No salons match.</p> : <ul className="pane divide-y divide-rule">{q.data.items.map((b) => <li key={b.id}><button type="button" onClick={() => onOpen(b.id)} className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3 text-start hover:bg-white/70"><span><bdi className="font-medium">{b.name}</bdi><span className="block text-soft">{b.owner?.email}, {b.country}, since {day(b.createdAt)}</span></span><Tag s={b.access.state} /></button></li>)}</ul>}
      {q.data && <Pages page={page} set={setPage} total={q.data.total} size={q.data.pageSize} />}
    </>
  );
}

type FullPlan = { id: string; name: string; nameUr: string | null; description: string | null; descriptionUr: string | null; status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED'; sortOrder: number; versions: (Omit<PlanVersion, 'plan'> & { current: boolean; _count: { subscriptions: number } })[] };
const limits = (v: { maxStaff: number | null; maxBookingsMonth: number | null }) => `${v.maxStaff ?? 'any'} staff, ${v.maxBookingsMonth ?? 'any'} bookings`;

function Salon({ id, can, onBack }: { id: string; can: (p: AdminPower) => boolean; onBack: () => void }) {
  const q = useAdmin<{
    business: { name: string; slug: string; country: string; phone: string; timezone: string; currency: string; status: string; createdAt: string; trial: { startedAt: string; expiresAt: string } | null; memberships: { id: string; role: string; active: boolean; user: { id: string; name: string; email: string } }[] };
    access: { state: AccessState; trial: { expiresAt: string } | null }; usage: { staff: number; bookings: number }; adjustments: { id: string; newExpiresAt: string; reason: string; createdAt: string }[];
    subscription: { currentPeriodEnd: string; cancelAtPeriodEnd: boolean; planVersion: PlanVersion } | null; invoices: Invoice[]; events: { id: string; type: string; reason: string | null; createdAt: string }[];
    notes: { id: string; body: string; adminName: string; createdAt: string }[]; audit: { id: string; action: string; reason: string | null; createdAt: string }[];
  }>(`/businesses/${id}`);
  const plans = useAdmin<FullPlan[]>('/plans');
  const [act, setAct] = useState<'suspend' | 'reactivate' | 'extend_trial' | 'change_plan' | null>(null);
  const send = useSend();
  const d = q.data;
  if (!d) return q.error ? <Problem error={q.error} /> : <Loading />;
  const b = d.business;
  const submit = (e: FormEvent<HTMLFormElement>) => { const f = values(e); send.run(`/businesses/${id}/actions`, { action: act, reason: str(f, 'reason'), ...(act === 'extend_trial' ? { days: Number(f.get('days')) } : {}), ...(act === 'change_plan' ? { planVersionId: str(f, 'plan') } : {}) }, 'POST', () => setAct(null)); };
  const names = { suspend: 'Suspend salon', reactivate: 'Reactivate salon', extend_trial: 'Extend trial', change_plan: 'Change plan' };
  return (
    <div className="grid gap-9">
      <div>
        <Button look="plain" onClick={onBack}>Back to list</Button>
        <div className="mt-1 flex flex-wrap items-center gap-3"><h1 className="text-4xl"><bdi>{b.name}</bdi></h1><Tag s={d.access.state} /></div>
        <p className="mt-1 text-soft">{b.phone}, {b.country}, {b.timezone}, <a href={`/b/${b.slug}`} target="_blank" rel="noreferrer" className="underline">/b/{b.slug}</a></p>
      </div>
      <Facts rows={[['Trial ends', d.access.trial ? day(d.access.trial.expiresAt) : 'No trial'], ['Plan', d.subscription?.planVersion.plan.name ?? 'None'], [d.subscription?.cancelAtPeriodEnd ? 'Ends' : 'Paid until', d.subscription ? day(d.subscription.currentPeriodEnd) : 'Not paid'], ['Staff and bookings', `${d.usage.staff} / ${d.usage.bookings}`]]} />
      {can('businesses') && <div className="flex flex-wrap gap-2">{b.status === 'SUSPENDED' ? <Button onClick={() => setAct('reactivate')}>{names.reactivate}</Button> : b.status === 'ACTIVE' && <Button look="danger" onClick={() => setAct('suspend')}>{names.suspend}</Button>}{b.trial && <Button look="quiet" onClick={() => setAct('extend_trial')}>{names.extend_trial}</Button>}{d.subscription && <Button look="quiet" onClick={() => setAct('change_plan')}>{names.change_plan}</Button>}</div>}
      <div className="grid gap-9 lg:grid-cols-2">
        <section><h2 className="mb-3 text-xl">People</h2><ul className="pane divide-y divide-rule">{b.memberships.map((m) => <li key={m.id} className="flex justify-between gap-3 px-5 py-2.5"><span><bdi>{m.user.name}</bdi><span className="block text-soft">{m.user.email}</span></span><span>{m.active ? words(m.role) : 'No access'}</span></li>)}</ul></section>
        <section>
          <h2 className="mb-3 text-xl">Support notes</h2>
          <p className="mb-2 text-soft">Only the platform team sees these.</p>
          <form onSubmit={(e) => { const form = e.currentTarget; send.run(`/businesses/${id}/notes`, { body: str(values(e), 'body') }, 'POST', () => form.reset()); }} className="mb-4 grid gap-2"><textarea name="body" aria-label="New note" required maxLength={2000} rows={2} className="control" /><Button type="submit" look="quiet" className="justify-self-start" busy={send.busy}>Add note</Button></form>
          <ul className="grid gap-3">{d.notes.map((n) => <li key={n.id}><p className="whitespace-pre-wrap">{n.body}</p><p className="text-sm text-soft">{n.adminName}, {when(n.createdAt)}</p></li>)}</ul>
        </section>
        <section className="lg:col-span-2"><h2 className="mb-3 text-xl">Invoices</h2><InvoiceList items={d.invoices} can={can} /></section>
        <section><h2 className="mb-3 text-xl">Plan history</h2><ul className="grid gap-1.5">{d.events.map((e) => <li key={e.id} className="flex justify-between gap-3 border-b border-rule py-1.5"><span>{words(e.type)}{e.reason && <span className="block text-soft">{e.reason}</span>}</span><span className="shrink-0 text-soft">{when(e.createdAt)}</span></li>)}</ul>{b.trial && <p className="mt-3 text-soft">Original trial: {day(b.trial.startedAt)} to {day(b.trial.expiresAt)}</p>}{d.adjustments.map((a) => <p key={a.id} className="text-soft">Extended to {day(a.newExpiresAt)}: {a.reason}</p>)}</section>
        <section><h2 className="mb-3 text-xl">Actions by the platform team</h2><ul className="grid gap-1.5">{d.audit.map((a) => <li key={a.id} className="flex justify-between gap-3 border-b border-rule py-1.5"><span>{words(a.action)}<span className="block text-soft">{a.reason}</span></span><span className="shrink-0 text-soft">{when(a.createdAt)}</span></li>)}</ul></section>
      </div>
      {act && (
        <Dialog title={names[act]} onClose={() => { setAct(null); send.clear(); }}>
          <form onSubmit={submit} className="grid gap-4">
            {act === 'suspend' && <p>The salon stops taking bookings at once. The owner can still sign in and download data.</p>}
            {act === 'extend_trial' && <Input label="Extra days" name="days" type="number" min={1} max={90} defaultValue={7} />}
            {act === 'change_plan' && <Select label="New plan" name="plan">{plans.data?.flatMap((p) => p.versions.filter((v) => v.current && v.currency === d.subscription?.planVersion.currency).map((v) => <option key={v.id} value={v.id}>{p.name}, {v.interval === 'MONTH' ? 'monthly' : 'yearly'}</option>))}</Select>}
            <Input label="Reason" name="reason" minLength={3} maxLength={300} hint="Kept in the audit log" />
            <Problem error={send.error} />
            <Button type="submit" look={act === 'suspend' ? 'danger' : 'primary'} busy={send.busy}>{names[act]}</Button>
          </form>
        </Dialog>
      )}
    </div>
  );
}

function InvoiceList({ items, can, onOpen }: { items: (Invoice & { businessId?: string; businessName?: string })[]; can: (p: AdminPower) => boolean; onOpen?: (id: string) => void }) {
  const { money } = useI18n();
  const send = useSend();
  const [act, setAct] = useState<{ i: Invoice; action: 'mark_paid' | 'refund' | 'void' } | null>(null);
  const names = { mark_paid: 'Confirm payment', refund: 'Refund', void: 'Cancel invoice' };
  if (!items.length) return <p className="text-soft">No invoices.</p>;
  return (
    <>
      <ul className="pane divide-y divide-rule">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
            <span>#{i.number} {i.businessName && <button type="button" onClick={() => onOpen?.(i.businessId!)} className="font-medium text-indigo underline"><bdi>{i.businessName}</bdi></button>} {i.planVersion.plan.name}, {i.planVersion.interval === 'MONTH' ? 'monthly' : 'yearly'}<span className="block text-soft">{when(i.createdAt)}, {i.provider}{i.paymentRef && `, ${i.paymentRef}`}{i.failedAt && i.status === 'OPEN' && ', payment failed'}</span></span>
            <span className="flex flex-wrap items-center gap-2"><strong>{money(i.amountMinor, i.currency)}</strong><span className="text-soft">{words(i.status)}</span>
              {can('billing') && i.status === 'OPEN' && <><Button look="quiet" onClick={() => setAct({ i, action: 'mark_paid' })}>Confirm payment</Button><Button look="plain" onClick={() => setAct({ i, action: 'void' })}>Cancel</Button></>}
              {can('billing') && i.status === 'PAID' && <Button look="plain" onClick={() => setAct({ i, action: 'refund' })}>Refund</Button>}
            </span>
          </li>
        ))}
      </ul>
      {act && (
        <Dialog title={`${names[act.action]}, #${act.i.number}`} onClose={() => { setAct(null); send.clear(); }}>
          <form onSubmit={(e) => { const f = values(e); send.run(`/invoices/${act.i.id}/actions`, { action: act.action, reason: str(f, 'reason'), ...(act.action === 'mark_paid' ? { paymentRef: str(f, 'ref') } : {}) }, 'POST', () => setAct(null)); }} className="grid gap-4">
            {act.action === 'mark_paid' && <><p>Do this only after {money(act.i.amountMinor, act.i.currency)} has arrived. The plan starts at once.</p><Input label="Bank reference" name="ref" minLength={2} maxLength={100} dir="ltr" /></>}
            {act.action === 'refund' && <p>This ends the time this invoice paid for. {act.i.provider === 'manual' && 'Send the money back yourself: nothing is transferred from here.'}</p>}
            <Input label="Reason" name="reason" minLength={3} maxLength={300} hint="Kept in the audit log" />
            <Problem error={send.error} />
            <Button type="submit" look={act.action === 'mark_paid' ? 'primary' : 'danger'} busy={send.busy}>{names[act.action]}</Button>
          </form>
        </Dialog>
      )}
    </>
  );
}

function Invoices({ can, onOpen }: { can: (p: AdminPower) => boolean; onOpen: (id: string) => void }) {
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const q = useAdmin<{ total: number; pageSize: number; items: (Invoice & { businessId: string; businessName: string })[] }>(`/invoices?${new URLSearchParams({ status, page: String(page) })}`);
  return (
    <>
      <Title aside={<select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="control !w-auto"><option value="OPEN">To collect</option><option value="PAID">Paid</option><option value="REFUNDED">Refunded</option><option value="VOID">Cancelled</option><option value="">All</option></select>}>Invoices</Title>
      <Problem error={q.error} />
      {q.data ? <><InvoiceList items={q.data.items} can={can} onOpen={onOpen} /><Pages page={page} set={setPage} total={q.data.total} size={q.data.pageSize} /></> : <Loading />}
    </>
  );
}

function Plans({ can }: { can: (p: AdminPower) => boolean }) {
  const { money } = useI18n();
  const q = useAdmin<FullPlan[]>('/plans');
  const send = useSend();
  const [edit, setEdit] = useState<FullPlan | 'new' | null>(null);
  const [price, setPrice] = useState<FullPlan | null>(null);
  const p = edit === 'new' ? null : edit;
  const number = (f: FormData, k: string) => (str(f, k) ? Number(str(f, k)) : null);
  const savePrice = (f: FormData) => {
    const currency = str(f, 'currency').toUpperCase();
    return { interval: str(f, 'interval'), currency, priceMinor: parseMoney(str(f, 'price'), currency), maxStaff: number(f, 'staff'), maxBookingsMonth: number(f, 'bookings') };
  };
  if (!q.data) return q.error ? <Problem error={q.error} /> : <Loading />;
  return (
    <>
      <Title aside={can('billing') && <Button onClick={() => setEdit('new')}>Add plan</Button>}>Plans</Title>
      {!q.data.length && <p className="text-soft">No plans yet. Salons can only pay once a plan is on sale.</p>}
      <div className="grid gap-5">
        {q.data.map((x) => (
          <section key={x.id} className="pane px-6 py-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl"><bdi>{x.name}</bdi> <span lang="ur" className="text-soft">{x.nameUr}</span></h2><p className="text-soft">{{ ACTIVE: 'On sale', DRAFT: 'Draft', ARCHIVED: 'No longer sold' }[x.status]}</p></div>{can('billing') && <span className="flex gap-2"><Button look="quiet" onClick={() => setPrice(x)}>Set a price</Button><Button look="plain" onClick={() => setEdit(x)}>Edit</Button></span>}</div>
            <ul className="mt-3 divide-y divide-rule">{x.versions.map((v) => <li key={v.id} className={cx('flex flex-wrap justify-between gap-3 py-2', !v.current && 'text-soft')}><span>{money(v.priceMinor, v.currency)} {v.interval === 'MONTH' ? 'per month' : 'per year'}, {limits(v)}</span><span>{v.current ? 'Current' : 'Old price'}, {v._count.subscriptions} subscribed</span></li>)}</ul>
          </section>
        ))}
      </div>
      {edit && (
        <Dialog title={p ? 'Edit plan' : 'Add plan'} onClose={() => setEdit(null)}>
          <form onSubmit={(e) => { const f = values(e); send.run(`/plans${p ? `/${p.id}` : ''}`, { name: str(f, 'name'), nameUr: str(f, 'nameUr'), description: str(f, 'description'), descriptionUr: str(f, 'descriptionUr'), status: str(f, 'status'), sortOrder: Number(f.get('sortOrder')) }, p ? 'PUT' : 'POST', () => setEdit(null)); }} className="grid gap-4 sm:grid-cols-2">
            <Input label="Name" name="name" defaultValue={p?.name} /><Input label="Name in Urdu" name="nameUr" optional dir="rtl" lang="ur" defaultValue={p?.nameUr ?? ''} />
            <Input label="Description" name="description" optional maxLength={300} defaultValue={p?.description ?? ''} /><Input label="Description in Urdu" name="descriptionUr" optional maxLength={300} dir="rtl" lang="ur" defaultValue={p?.descriptionUr ?? ''} />
            <Select label="Status" name="status" defaultValue={p?.status ?? 'DRAFT'}><option value="DRAFT">Draft</option><option value="ACTIVE">On sale</option><option value="ARCHIVED">No longer sold</option></Select><Input label="Position in the list" name="sortOrder" type="number" min={0} max={1000} defaultValue={p?.sortOrder ?? 0} />
            <div className="grid gap-3 sm:col-span-2"><Problem error={send.error} /><Button type="submit" busy={send.busy}>Save plan</Button></div>
          </form>
        </Dialog>
      )}
      {price && (
        <Dialog title={`Set a price, ${price.name}`} onClose={() => setPrice(null)}>
          <form onSubmit={(e) => send.run(`/plans/${price.id}/versions`, savePrice(values(e)), 'POST', () => setPrice(null))} className="grid gap-4 sm:grid-cols-2">
            <p className="sm:col-span-2">Salons already paying keep the price they agreed to. New ones get this price.</p>
            <Select label="Billing" name="interval"><option value="MONTH">Monthly</option><option value="YEAR">Yearly</option></Select><Input label="Currency" name="currency" defaultValue="PKR" pattern="[A-Za-z]{3}" maxLength={3} dir="ltr" />
            <Input label="Price" name="price" inputMode="decimal" dir="ltr" className="sm:col-span-2" /><Input label="Most staff" name="staff" type="number" min={1} optional hint="Empty means no limit" /><Input label="Most bookings a month" name="bookings" type="number" min={1} optional hint="Empty means no limit" />
            <div className="grid gap-3 sm:col-span-2"><Problem error={send.error} /><Button type="submit" busy={send.busy}>Save price</Button></div>
          </form>
        </Dialog>
      )}
    </>
  );
}

function Users({ can, onOpen }: { can: (p: AdminPower) => boolean; onOpen: (id: string) => void }) {
  const [text, setText] = useState('');
  const [out, setOut] = useState<{ id: string; name: string } | null>(null);
  const send = useSend();
  const q = useAdmin<{ id: string; name: string; email: string; emailVerifiedAt: string | null; memberships: { role: string; active: boolean; business: { id: string; name: string } }[] }[]>(`/users?${new URLSearchParams({ q: text.trim() })}`);
  return (
    <>
      <Title>Accounts</Title>
      <input type="search" aria-label="Search accounts" placeholder="Name or email, at least 3 letters" value={text} onChange={(e) => setText(e.target.value)} className="control mb-4 max-w-md" />
      <Problem error={q.error} />
      {q.data && q.data.length > 0 && <ul className="pane divide-y divide-rule">{q.data.map((u) => <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"><span><bdi className="font-medium">{u.name}</bdi><span className="block text-soft">{u.email}{!u.emailVerifiedAt && ', not confirmed'}</span></span><span className="flex flex-wrap items-center gap-3">{u.memberships.map((m) => <button key={m.business.id} type="button" onClick={() => onOpen(m.business.id)} className="text-indigo underline"><bdi>{m.business.name}</bdi>, {words(m.role)}</button>)}{can('businesses') && <Button look="quiet" onClick={() => setOut(u)}>Sign out everywhere</Button>}</span></li>)}</ul>}
      {out && <Dialog title={`Sign out ${out.name}`} onClose={() => setOut(null)}><form onSubmit={(e) => send.run(`/users/${out.id}/sign-out`, { body: str(values(e), 'reason') }, 'POST', () => setOut(null))} className="grid gap-4"><p>They will need their password to sign in again on every device.</p><Input label="Reason" name="reason" minLength={3} hint="Kept in the audit log" /><Problem error={send.error} /><Button type="submit" look="danger" busy={send.busy}>Sign out everywhere</Button></form></Dialog>}
    </>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const [text, setText] = useState('');
  const q = useAdmin<{ total: number; pageSize: number; items: { id: string; action: string; actorName: string | null; reason: string | null; channel: string; createdAt: string; before: unknown; after: unknown }[] }>(`/audit?${new URLSearchParams({ q: text.trim(), page: String(page) })}`);
  return (
    <>
      <Title>Audit log</Title>
      <input type="search" aria-label="Filter by action" placeholder="Filter by action, such as refund" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} className="control mb-4 max-w-md" />
      <Problem error={q.error} />
      {!q.data ? <Loading /> : <ul className="pane divide-y divide-rule">{q.data.items.map((a) => <li key={a.id} className="px-5 py-3"><details><summary className="flex cursor-pointer flex-wrap justify-between gap-3"><span><span className="font-medium">{words(a.action)}</span> <span className="text-soft">by {a.actorName ?? 'the system'}{a.channel === 'admin' && ' (platform)'}{a.reason && `: ${a.reason}`}</span></span><span className="text-soft">{when(a.createdAt)}</span></summary><pre dir="ltr" className="mt-2 overflow-x-auto whitespace-pre-wrap break-all text-sm text-soft">{JSON.stringify({ before: a.before ?? undefined, after: a.after ?? undefined }, null, 2)}</pre></details></li>)}</ul>}
      {q.data && <Pages page={page} set={setPage} total={q.data.total} size={q.data.pageSize} />}
    </>
  );
}

function Settings({ can, meId }: { can: (p: AdminPower) => boolean; meId: string }) {
  const q = useAdmin<{ bankInstructions: string; bankInstructionsUr: string; graceDays: number }>('/settings');
  const send = useSend();
  const [saved, setSaved] = useState(false);
  if (!q.data) return q.error ? <Problem error={q.error} /> : <Loading />;
  const own = can('platform');
  return (
    <div className="grid max-w-3xl gap-12">
      <section>
        <Title>Settings</Title>
        <form onSubmit={(e) => { const f = values(e); setSaved(false); send.run('/settings', { bankInstructions: str(f, 'en'), bankInstructionsUr: str(f, 'ur'), graceDays: Number(f.get('grace')), reason: str(f, 'reason') }, 'PUT', () => setSaved(true)); }} className="grid gap-4">
          <div><label htmlFor="bank-en" className="mb-1 block font-medium">How salons pay by bank transfer</label><textarea id="bank-en" name="en" rows={4} maxLength={1500} disabled={!own} defaultValue={q.data.bankInstructions} className="control" /><p className="mt-1 text-sm text-soft">Bank transfer is offered only when this is filled in.</p></div>
          <div><label htmlFor="bank-ur" className="mb-1 block font-medium">The same in Urdu</label><textarea id="bank-ur" name="ur" rows={4} maxLength={1500} dir="rtl" lang="ur" disabled={!own} defaultValue={q.data.bankInstructionsUr} className="control" /></div>
          <Input label="Days a salon can keep working when a renewal is late" name="grace" type="number" min={0} max={60} disabled={!own} defaultValue={q.data.graceDays} />
          {own && <><Input label="Reason for the change" name="reason" minLength={3} hint="Kept in the audit log" /><Problem error={send.error} />{saved && <Notice tone="ok">Saved</Notice>}<Button type="submit" busy={send.busy} className="justify-self-start">Save settings</Button></>}
        </form>
      </section>
      {own && <Admins meId={meId} />}
    </div>
  );
}

function Admins({ meId }: { meId: string }) {
  const q = useAdmin<(Me & { active: boolean })[]>('/admins');
  const send = useSend();
  const [made, setMade] = useState<{ secret: string; uri: string } | null>(null);
  const [edit, setEdit] = useState<(Me & { active: boolean }) | null>(null);
  const roles = <><option value="SUPPORT">Support: look and add notes</option><option value="OPERATIONS">Operations: salons and trials</option><option value="FINANCE">Finance: plans and invoices</option><option value="SUPER_ADMIN">Super admin: everything</option></>;
  return (
    <section>
      <h2 className="mb-3 text-xl">Administrators</h2>
      <ul className="pane divide-y divide-rule">{q.data?.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5"><span>{a.name}{a.id === meId && ' (you)'}<span className="block text-soft">{a.email}</span></span><span className="flex items-center gap-3">{a.active ? words(a.role) : 'No access'}<Button look="plain" onClick={() => setEdit(a)}>Edit</Button></span></li>)}</ul>
      <h3 className="mb-3 mt-8 text-lg font-semibold">Add an administrator</h3>
      <form onSubmit={(e) => { const form = e.currentTarget; const f = values(e); send.run('/admins', { name: str(f, 'name'), email: str(f, 'email'), password: String(f.get('password')), role: str(f, 'role') }, 'POST', (r) => { setMade(r as typeof made); form.reset(); }); }} className="grid gap-4 sm:grid-cols-2">
        <Input label="Name" name="name" /><Input label="Email" name="email" type="email" /><Input label="First password" name="password" type="password" minLength={14} hint="At least 14 characters" autoComplete="new-password" /><Select label="Role" name="role">{roles}</Select>
        <div className="grid gap-3 sm:col-span-2"><Problem error={send.error} /><Button type="submit" look="quiet" busy={send.busy} className="justify-self-start">Add administrator</Button></div>
      </form>
      {made && <Dialog title="Set up their authenticator" onClose={() => setMade(null)}><Authenticator {...made} /></Dialog>}
      {edit && <Dialog title={edit.name} onClose={() => setEdit(null)}><form onSubmit={(e) => { const f = values(e); send.run(`/admins/${edit.id}`, { role: str(f, 'role'), active: f.has('active'), reason: str(f, 'reason') }, 'PATCH', () => setEdit(null)); }} className="grid gap-4"><Select label="Role" name="role" defaultValue={edit.role}>{roles}</Select><Check name="active" defaultChecked={edit.active} label="Can sign in" /><Input label="Reason" name="reason" minLength={3} hint="Kept in the audit log" />{send.error instanceof ApiError && send.error.code === 'LAST_ADMIN' ? <Notice>There must always be one super admin who can sign in.</Notice> : <Problem error={send.error} />}<Button type="submit" busy={send.busy}>Save</Button></form></Dialog>}
    </section>
  );
}
