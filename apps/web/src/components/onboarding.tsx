'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useRef } from 'react';
import { parseMoney, type Interval } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Catalog, Staff, Workspace } from '@/lib/types';
import { useMe } from './account';
import { ScheduleEditor } from './schedule-editor';
import { Button, Focused, Input, Loading, More, Notice, Problem, Select, str, useAction, values } from './ui';

/** Country presets only fill in the form. The owner can change every value. */
const COUNTRIES: Record<string, [timezone: string, currency: string]> = {
  PK: ['Asia/Karachi', 'PKR'], AE: ['Asia/Dubai', 'AED'], SA: ['Asia/Riyadh', 'SAR'], QA: ['Asia/Qatar', 'QAR'], KW: ['Asia/Kuwait', 'KWD'],
  OM: ['Asia/Muscat', 'OMR'], BH: ['Asia/Bahrain', 'BHD'], GB: ['Europe/London', 'GBP'], US: ['America/New_York', 'USD'], CA: ['America/Toronto', 'CAD'],
  AU: ['Australia/Sydney', 'AUD'], MY: ['Asia/Kuala_Lumpur', 'MYR'], TR: ['Europe/Istanbul', 'TRY'], DE: ['Europe/Berlin', 'EUR'],
};
const STEPS = ['email', 'business', 'hours', 'catalog', 'activate'] as const;
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

export function Onboarding() {
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const draft = me.data?.workspaces.find((w) => w.status === 'DRAFT' && w.role === 'OWNER');
  const setup = useQuery({ queryKey: ['setup', draft?.id], enabled: !!draft, queryFn: () => api<{ missing: string[] }>(`/w/${draft!.id}/setup`) });
  const [adding, setAdding] = useState(true);

  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) router.replace('/signup');
  }, [me.error, router]);

  if (!me.data || (draft && !setup.data)) return <Focused title={t('setup.title')}>{me.error || setup.error ? <Problem error={me.error ?? setup.error} /> : <Loading />}</Focused>;

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['setup'] })]);
  const missing = setup.data?.missing ?? [];
  const step = !me.data.user.emailVerifiedAt ? 'email' : !draft ? 'business' : missing.includes('hours') ? 'hours' : adding || missing.length ? 'catalog' : 'activate';
  const n = STEPS.indexOf(step) + 1;
  const lead = step === 'email' ? t('setup.email.body', { email: me.data.user.email }) : step === 'business' ? undefined : t(`setup.${step}.body`);

  return (
    <Focused title={t(`setup.${step}.title`)} lead={lead} signedIn>
      <div className="mb-7">
        <p className="mb-2 text-soft">{t('setup.step', { n, total: STEPS.length })}</p>
        <progress value={n} max={STEPS.length} aria-label={t('setup.title')} className="block h-1.5 w-full appearance-none overflow-hidden rounded bg-rule [&::-moz-progress-bar]:bg-brand [&::-webkit-progress-bar]:bg-rule [&::-webkit-progress-value]:bg-brand" />
      </div>
      {step === 'email' && <VerifyStep onDone={refresh} />}
      {step === 'business' && <BusinessStep onDone={refresh} />}
      {step === 'hours' && <HoursStep id={draft!.id} onDone={refresh} />}
      {step === 'catalog' && <CatalogStep id={draft!.id} onDone={async () => { await refresh(); setAdding(false); }} />}
      {step === 'activate' && <ActivateStep id={draft!.id} onBack={() => setAdding(true)} />}
    </Focused>
  );
}

function VerifyStep({ onDone }: { onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [shown, setShown] = useState(false);
  const asked = useRef(false);
  // A test site without email hands the code over here. Anywhere else this answers "not found" and nothing changes.
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_DEMO_MODE !== '1' || asked.current) return;
    asked.current = true;
    api<{ code: string }>('/auth/verify-email/on-screen', { body: {} }).then((r) => { setCode(r.code); setShown(true); }, () => undefined);
  }, []);
  const a = useAction(async (f: FormData) => { await api('/auth/verify-email', { body: { code: str(f, 'code') } }); await onDone(); });
  const r = useAction(async () => { await api('/auth/verify-email/resend', { body: {} }); setSent(true); });
  return (
    <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
      <Input label={t('setup.email.code')} name="code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} dir="ltr" autoFocus />
      {shown && <Notice tone="info">{t('setup.email.onScreen')}</Notice>}
      <Problem error={a.error ?? r.error} />
      {sent && <Notice tone="ok">{t('setup.email.resent')}</Notice>}
      <Button type="submit" busy={a.busy}>{t('setup.email.submit')}</Button>
      {!shown && <Button look="plain" busy={r.busy} onClick={() => r.run()}>{t('setup.email.resend')}</Button>}
    </form>
  );
}

function BusinessStep({ onDone }: { onDone: () => Promise<unknown> }) {
  const { t, locale } = useI18n();
  const [country, setCountry] = useState('PK');
  const [[timezone, currency], setPreset] = useState(COUNTRIES.PK!);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string | null>(null);
  // A name in Urdu gives no letters for a link, so offer one that works.
  const [spare] = useState(() => `salon-${Math.random().toString(36).slice(2, 7)}`);
  const link = slug ?? (slugify(name).length > 2 ? slugify(name) : spare);
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: 'region' }), [locale]);
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const a = useAction(async (f: FormData) => {
    await api('/businesses', {
      body: {
        name: name.trim(), type: str(f, 'type'), country, timezone, currency, locale: str(f, 'locale'), phone: str(f, 'phone'), slug: str(f, 'slug'),
        branch: { name: str(f, 'city') || name.trim(), city: str(f, 'city'), address: str(f, 'address') },
      },
    });
    await onDone();
  });
  return (
    <form onSubmit={(e) => a.run(values(e))} className="grid gap-5 sm:grid-cols-2">
      <Input className="sm:col-span-2" label={t('setup.business.name')} name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      <Select label={t('setup.business.type')} name="type">
        <option value="BEAUTY_SALON">{t('setup.business.BEAUTY_SALON')}</option>
        <option value="BARBER_SHOP">{t('setup.business.BARBER_SHOP')}</option>
      </Select>
      <Select label={t('setup.business.country')} value={country} onChange={(e) => { setCountry(e.target.value); setPreset(COUNTRIES[e.target.value]!); }}>
        {Object.keys(COUNTRIES).map((c) => <option key={c} value={c}>{names.of(c)}</option>)}
      </Select>
      <Input label={t('setup.business.phone')} name="phone" type="tel" autoComplete="tel" />
      <Input label={t('setup.business.city')} name="city" optional maxLength={80} />
      <More className="sm:col-span-2" open={!!a.error}><div className="grid gap-5 sm:grid-cols-2">
      <Input label={t('setup.business.address')} name="address" optional maxLength={200} />
      <Input className="sm:col-span-2" label={t('setup.business.slug')} hint={`${t('setup.business.slugHint')}: /b/${link}`} name="slug" value={link} onChange={(e) => setSlug(e.target.value.toLowerCase())} pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={60} dir="ltr" />
      <Select label={t('setup.business.language')} name="locale" defaultValue={locale}><option value="en">English</option><option value="ur">اردو</option></Select>
      <Select label={t('setup.business.timezone')} value={timezone} onChange={(e) => setPreset([e.target.value, currency])}>
        {(zones.includes(timezone) ? zones : [timezone, ...zones]).map((z) => <option key={z}>{z}</option>)}
      </Select>
      <Select label={t('setup.business.currency')} value={currency} onChange={(e) => setPreset([timezone, e.target.value])}>
        {[...new Set(Object.values(COUNTRIES).map((c) => c[1]))].map((c) => <option key={c}>{c}</option>)}
      </Select>
      </div></More>
      <div className="grid gap-5 sm:col-span-2"><Problem error={a.error} /><Button type="submit" busy={a.busy}>{t('setup.business.submit')}</Button></div>
    </form>
  );
}

function HoursStep({ id, onDone }: { id: string; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [hours, setHours] = useState<Interval[]>([1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 660, endMin: 1200 })));
  const a = useAction(async () => {
    const ws = await api<Workspace>(`/w/${id}`);
    await api(`/w/${id}/branches/${ws.branches[0]!.id}/hours`, { method: 'PUT', body: { hours } });
    await onDone();
  });
  return (
    <div className="grid gap-5">
      <ScheduleEditor value={hours} onChange={setHours} emptyText={t('common.closed')} template={{ startMin: 660, endMin: 1200 }} />
      <Problem error={a.error} />
      <Button busy={a.busy} disabled={!hours.length} onClick={() => a.run()}>{t('setup.business.submit')}</Button>
    </div>
  );
}

function CatalogStep({ id, onDone }: { id: string; onDone: () => Promise<unknown> }) {
  const { t, money, duration } = useI18n();
  const qc = useQueryClient();
  const ws = useQuery({ queryKey: ['ws', id], queryFn: () => api<Workspace>(`/w/${id}`) });
  const staff = useQuery({ queryKey: ['staff', id], queryFn: () => api<Staff[]>(`/w/${id}/staff`) });
  const catalog = useQuery({ queryKey: ['services', id], queryFn: () => api<Catalog>(`/w/${id}/services`) });
  const reload = () => Promise.all([qc.invalidateQueries({ queryKey: ['staff', id] }), qc.invalidateQueries({ queryKey: ['services', id] })]);
  const people = staff.data ?? [];
  const services = catalog.data?.services ?? [];
  const currency = ws.data?.business.currency ?? 'PKR';

  const addStaff = useAction(async (f: FormData, form: HTMLFormElement) => {
    await api(`/w/${id}/staff`, { body: { name: str(f, 'name'), title: str(f, 'title'), serviceIds: services.map((s) => s.id) } });
    form.reset();
    await reload();
  });
  const addService = useAction(async (f: FormData, form: HTMLFormElement) => {
    const priceMinor = parseMoney(str(f, 'price'), currency);
    if (priceMinor === null) throw new ApiError(400, 'VALIDATION');
    await api(`/w/${id}/services`, { body: { name: str(f, 'name'), nameUr: str(f, 'nameUr'), durationMin: Number(f.get('duration')), priceMinor, staffIds: people.map((p) => p.id) } });
    form.reset();
    await reload();
  });
  const go = useAction(onDone);

  return (
    <div className="grid gap-8">
      <section className="grid gap-3">
        <h2 className="text-xl">{t('nav.staff')}</h2>
        {people.length > 0 && <ul className="divide-y divide-rule pane">{people.map((p) => <li key={p.id} className="flex justify-between gap-3 px-4 py-2.5"><span>{p.name}</span><span className="text-soft">{p.title}</span></li>)}</ul>}
        <form onSubmit={(e) => addStaff.run(values(e), e.currentTarget)} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Input label={t('staff.name')} name="name" maxLength={120} />
          <Input label={t('staff.jobTitle')} name="title" optional maxLength={80} />
          <Button type="submit" look="quiet" busy={addStaff.busy}>{t('common.add')}</Button>
        </form>
        <Problem error={addStaff.error} />
      </section>
      <section className="grid gap-3">
        <h2 className="text-xl">{t('nav.services')}</h2>
        {services.length > 0 && <ul className="divide-y divide-rule pane">{services.map((s) => <li key={s.id} className="flex justify-between gap-3 px-4 py-2.5"><span>{s.name}</span><span className="text-soft">{duration(s.durationMin)}, {money(s.priceMinor, s.currency)}</span></li>)}</ul>}
        <form onSubmit={(e) => addService.run(values(e), e.currentTarget)} className="grid gap-3 sm:grid-cols-2 sm:items-end">
          <Input label={t('svc.name')} name="name" maxLength={120} />
          <Input label={t('svc.duration')} name="duration" type="number" min={5} max={720} step={5} defaultValue={30} />
          <Input label={t('svc.price', { currency })} name="price" inputMode="decimal" dir="ltr" />
          <More className="sm:col-span-2"><Input label={t('svc.nameUr')} name="nameUr" optional maxLength={120} dir="rtl" lang="ur" /></More>
          <Button type="submit" look="quiet" busy={addService.busy} className="sm:col-span-2">{t('svc.add')}</Button>
        </form>
        <Problem error={addService.error} />
      </section>
      <Problem error={go.error} />
      <Button busy={go.busy} disabled={!people.length || !services.length} onClick={() => go.run()}>{t('setup.business.submit')}</Button>
    </div>
  );
}

function ActivateStep({ id, onBack }: { id: string; onBack: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const a = useAction(async () => {
    await api(`/w/${id}/activate`, { body: {} });
    qc.removeQueries();
    router.replace(`/app/${id}`);
  });
  return (
    <div className="grid gap-4">
      <Problem error={a.error} />
      <Button busy={a.busy} onClick={() => a.run()} className="text-lg">{t('setup.activate.submit')}</Button>
      <Button look="plain" onClick={onBack}>{t('common.back')}</Button>
    </div>
  );
}
