'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { currencyExponent, MANAGER_GRANTABLE, parseMoney, PAYMENT_METHODS, type Interval, type Permission, type Role } from '@salon/contracts';
import type { Key } from '@salon/i18n';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Catalog, Service, Staff } from '@/lib/types';
import { Attendance } from './commission';
import { ScheduleEditor } from './schedule-editor';
import { Avatar, Button, Check, Chevron, Dialog, Input, Loading, Ltr, More, Notice, Problem, Select, str, useAction, values } from './ui';
import { allowed, BackToSalon, PageHead, SALON, useExport, useWorkspace } from './workspace';
import { Icon } from './icons';

function useCatalog() {
  const { base, business } = useWorkspace();
  const qc = useQueryClient();
  return {
    catalog: useQuery({ queryKey: ['services', business.id], queryFn: () => api<Catalog>(`${base}/services`) }),
    staff: useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) }),
    reload: () => Promise.all([qc.invalidateQueries({ queryKey: ['services', business.id] }), qc.invalidateQueries({ queryKey: ['staff', business.id] })]),
  };
}

// ---------- Services ----------

export function ServicesPage() {
  const { t, locale, money, duration } = useI18n();
  const { catalog, staff, reload } = useCatalog();
  const [edit, setEdit] = useState<Service | 'new' | null>(null);
  if (!catalog.data || !staff.data) return catalog.error || staff.error ? <Problem error={catalog.error ?? staff.error} /> : <Loading />;
  const { categories, services } = catalog.data;
  const groups = [...categories, null].map((c) => ({ c, items: services.filter((s) => s.categoryId === (c?.id ?? null)) })).filter((g) => g.items.length);
  return (
    <>
      <BackToSalon />
      <PageHead title={t('nav.services')}><Button onClick={() => setEdit('new')}>{t('svc.add')}</Button></PageHead>
      {!services.length && <p className="text-soft">{t('svc.empty')}</p>}
      <div className="grid gap-8">
        {groups.map(({ c, items }) => (
          <section key={c?.id ?? 'none'}>
            {categories.length > 0 && <h2 className="mb-2 text-xl" dir="auto">{c?.name ?? t('svc.noCategory')}</h2>}
            <ul className="divide-y divide-rule pane">
              {items.map((s) => (
                <li key={s.id}><button type="button" onClick={() => setEdit(s)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-start hover:bg-white/70">
                  <span className="min-w-0">
                    <span className="flex flex-wrap gap-x-3 font-medium"><bdi>{(locale === 'ur' && s.nameUr) || s.name}</bdi></span>
                    <span className="block text-soft">{duration(s.durationMin)}{!s.active ? `, ${t('svc.inactive')}` : !s.visible ? `, ${t('svc.hidden')}` : ''}</span>
                    {s.active && !s.staffIds.length && <span className="block text-brick">{t('svc.nobody')}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-3 text-brand"><span className="font-semibold text-ink">{money(s.priceMinor, s.currency)}</span><Chevron /></span>
                </button></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {edit && <ServiceDialog service={edit === 'new' ? null : edit} catalog={catalog.data} staff={staff.data} onClose={() => setEdit(null)} onSaved={async () => { await reload(); setEdit(null); }} />}
    </>
  );
}

function ServiceDialog({ service: s, catalog, staff, onClose, onSaved }: { service: Service | null; catalog: Catalog; staff: Staff[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const [category, setCategory] = useState(s?.categoryId ?? '');
  const exp = currencyExponent(business.currency);
  const a = useAction(async (f: FormData) => {
    const priceMinor = parseMoney(str(f, 'price'), business.currency);
    if (priceMinor === null) throw new ApiError(400, 'VALIDATION');
    const categoryId = category === 'new' ? (await api<{ id: string }>(`${base}/categories`, { body: { name: str(f, 'newCategory') } })).id : category || null;
    await api(`${base}/services${s ? `/${s.id}` : ''}`, {
      method: s ? 'PUT' : 'POST',
      body: {
        name: str(f, 'name'), nameUr: str(f, 'nameUr'), description: s?.description ?? null, categoryId, priceMinor, durationMin: Number(f.get('duration')), bufferMin: Number(f.get('buffer')),
        staffIds: f.getAll('staff'), visible: f.has('visible'), active: f.has('active'),
      },
    });
    await onSaved();
  });
  const price = s ? (s.priceMinor % 10 ** exp ? (s.priceMinor / 10 ** exp).toFixed(exp) : String(s.priceMinor / 10 ** exp)) : '';
  return (
    <Dialog title={t(s ? 'svc.edit' : 'svc.add')} onClose={onClose}>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-4 sm:grid-cols-2">
        <Input label={t('svc.name')} name="name" defaultValue={s?.name} maxLength={120} />
        <Input label={t('svc.price', { currency: business.currency })} name="price" inputMode="decimal" dir="ltr" defaultValue={price} />
        <Input label={t('svc.duration')} name="duration" type="number" min={5} max={720} step={5} defaultValue={s?.durationMin ?? 30} />
        <Select label={t('svc.category')} value={category} onChange={(e) => setCategory(e.target.value)}><option value="">{t('svc.noCategory')}</option>{catalog.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="new">{t('svc.newCategory')}</option></Select>
        {category === 'new' && <Input className="sm:col-span-2" label={t('svc.newCategory')} name="newCategory" maxLength={120} />}
        <fieldset className="sm:col-span-2"><legend className="font-medium">{t('svc.staff')}</legend><div className="grid sm:grid-cols-2">{staff.filter((p) => p.active || s?.staffIds.includes(p.id)).map((p) => <Check key={p.id} name="staff" value={p.id} defaultChecked={s ? s.staffIds.includes(p.id) : true} label={<bdi>{p.name}</bdi>} />)}</div></fieldset>
        <More className="sm:col-span-2"><div className="grid gap-4 sm:grid-cols-2"><Input label={t('svc.nameUr')} name="nameUr" optional defaultValue={s?.nameUr ?? ''} dir="rtl" lang="ur" maxLength={120} /><Input label={t('svc.buffer')} name="buffer" type="number" min={0} max={240} step={5} defaultValue={s?.bufferMin ?? 0} /></div><Check name="visible" defaultChecked={s?.visible ?? true} label={t('svc.visible')} /><Check name="active" defaultChecked={s?.active ?? true} label={t('svc.active')} /></More>
        <div className="grid gap-4 sm:col-span-2"><Problem error={a.error} /><Button type="submit" busy={a.busy}>{t('common.save')}</Button></div>
      </form>
    </Dialog>
  );
}

// ---------- Staff ----------

export function StaffPage() {
  const { t } = useI18n();
  const { catalog, staff, reload } = useCatalog();
  const [edit, setEdit] = useState<Staff | 'new' | null>(null);
  const [hours, setHours] = useState<string | null>(null);
  if (!catalog.data || !staff.data) return catalog.error || staff.error ? <Problem error={catalog.error ?? staff.error} /> : <Loading />;
  const person = staff.data.find((s) => s.id === hours);
  const names = new Map(catalog.data.services.map((s) => [s.id, s.name]));
  return (
    <>
      <BackToSalon />
      <PageHead title={t('nav.staff')}><Button onClick={() => setEdit('new')}>{t('staff.add')}</Button></PageHead>
      {!staff.data.length ? <p className="text-soft">{t('staff.empty')}</p> : (
        <ul className="divide-y divide-rule pane">
          {staff.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <Avatar name={s.name} />
              <div className="min-w-0 flex-1 basis-40">
                <p className="flex flex-wrap gap-x-3"><bdi className="font-medium">{s.name}</bdi>{s.title && <bdi className="text-soft">{s.title}</bdi>}</p>
                <p className="truncate text-soft" dir="auto">{s.serviceIds.map((x) => names.get(x)).join(', ')}</p>
                {(!s.active || s.membershipId) && <p className="text-sm text-soft">{t(s.active ? 'staff.hasLogin' : 'staff.inactive')}</p>}
              </div>
              <div className="flex gap-3"><Button look="quiet" onClick={() => setHours(s.id)}>{t('staff.schedule')}</Button><Button look="quiet" onClick={() => setEdit(s)}>{t('common.edit')}</Button></div>
            </li>
          ))}
        </ul>
      )}
      {staff.data.length > 0 && <Attendance staff={staff.data} />}
      {edit && <StaffDialog staff={edit === 'new' ? null : edit} services={catalog.data.services} onClose={() => setEdit(null)} onSaved={async () => { await reload(); setEdit(null); }} />}
      {person && <HoursDialog staff={person} onClose={() => setHours(null)} reload={reload} />}
    </>
  );
}

function StaffDialog({ staff: s, services, onClose, onSaved }: { staff: Staff | null; services: Service[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useI18n();
  const { base } = useWorkspace();
  const a = useAction(async (f: FormData) => {
    await api(`${base}/staff${s ? `/${s.id}` : ''}`, { method: s ? 'PUT' : 'POST', body: { name: str(f, 'name'), title: str(f, 'title'), active: !s || f.has('active'), serviceIds: f.getAll('service') } });
    await onSaved();
  });
  return (
    <Dialog title={t(s ? 'staff.edit' : 'staff.add')} onClose={onClose}>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2"><Input label={t('staff.name')} name="name" defaultValue={s?.name} maxLength={120} /><Input label={t('staff.jobTitle')} name="title" optional defaultValue={s?.title ?? ''} maxLength={80} /></div>
        <fieldset><legend className="font-medium">{t('staff.services')}</legend><div className="grid sm:grid-cols-2">{services.filter((x) => x.active || s?.serviceIds.includes(x.id)).map((x) => <Check key={x.id} name="service" value={x.id} defaultChecked={s ? s.serviceIds.includes(x.id) : true} label={<bdi>{x.name}</bdi>} />)}</div></fieldset>
        {s && <div className="border-t border-rule pt-2"><Check name="active" defaultChecked={s.active} label={t('staff.active')} /></div>}
        <Problem error={a.error} /><Button type="submit" busy={a.busy}>{t('common.save')}</Button>
      </form>
    </Dialog>
  );
}

const plain = (l: Interval[]) => l.map(({ weekday, startMin, endMin }) => ({ weekday, startMin, endMin }));

function HoursDialog({ staff: s, onClose, reload }: { staff: Staff; onClose: () => void; reload: () => Promise<unknown> }) {
  const { t, dateTime } = useI18n();
  const { base, business } = useWorkspace();
  const zone = business.timezone;
  const [shifts, setShifts] = useState(plain(s.shifts));
  const [breaks, setBreaks] = useState(plain(s.breaks));
  const [saved, setSaved] = useState(false);
  const save = useAction(async () => { setSaved(false); await api(`${base}/staff/${s.id}/schedule`, { method: 'PUT', body: { shifts, breaks } }); await reload(); setSaved(true); });
  const leave = useAction(async (f: FormData, form: HTMLFormElement) => {
    // The inputs are salon wall-clock time, whatever the browser's own time zone is.
    const at = (k: string) => DateTime.fromISO(str(f, k), { zone }).toUTC().toISO();
    await api(`${base}/staff/${s.id}/leave`, { body: { startsAt: at('from'), endsAt: at('until'), reason: str(f, 'reason') } });
    form.reset();
    await reload();
  });
  const drop = useAction(async (id: string) => { await api(`${base}/staff/${s.id}/leave/${id}`, { method: 'DELETE' }); await reload(); });
  return (
    <Dialog title={s.name} onClose={onClose} wide>
      <div className="grid gap-7">
        <section><h3 className="mb-2 text-lg font-semibold">{t('staff.shifts')}</h3><ScheduleEditor value={shifts} onChange={setShifts} emptyText={t('staff.dayOff')} template={{ startMin: 660, endMin: 1200 }} /></section>
        <More label={t('staff.breaks')} open={s.breaks.length > 0}><ScheduleEditor value={breaks} onChange={setBreaks} emptyText={t('staff.noBreaks')} template={{ startMin: 840, endMin: 870 }} /></More>
        <div className="grid gap-3"><Problem error={save.error} />{saved && <Notice tone="ok">{t('common.saved')}</Notice>}<Button busy={save.busy} onClick={() => save.run()}>{t('common.save')}</Button></div>
        <section className="border-t border-rule pt-6">
          <h3 className="mb-2 text-lg font-semibold">{t('staff.leave')}</h3>
          <ul>{s.leaves.map((l) => <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule py-1"><span>{dateTime(l.startsAt, zone)} – {dateTime(l.endsAt, zone)} <bdi className="text-soft">{l.reason}</bdi></span><Button look="plain" onClick={() => drop.run(l.id)}>{t('common.remove')}</Button></li>)}</ul>
          <form onSubmit={(e) => leave.run(values(e), e.currentTarget)} className="mt-3 grid gap-3 sm:grid-cols-3 sm:items-end">
            <Input label={t('staff.from')} name="from" type="datetime-local" /><Input label={t('staff.until')} name="until" type="datetime-local" /><Input label={t('appt.reason')} name="reason" optional maxLength={200} />
            <div className="grid gap-3 sm:col-span-3"><Problem error={leave.error ?? drop.error} /><Button type="submit" look="quiet" busy={leave.busy} className="justify-self-start">{t('staff.addLeave')}</Button></div>
          </form>
        </section>
      </div>
    </Dialog>
  );
}

// ---------- Settings ----------

const SECTIONS = { hours: ['set.hours', OpeningHours, 'settings.write'], booking: ['set.booking', BookingSettings, 'settings.write'], payments: ['set.pay', MoneySettings, 'settings.write'], team: ['set.team', Team, 'members.manage'] } as const;

export function SettingsPage() {
  const { t } = useI18n();
  const { can } = useWorkspace();
  const { section } = useParams<{ section: string }>();
  const [title, Section, permission] = SECTIONS[section as keyof typeof SECTIONS] ?? SECTIONS.booking;
  return <><BackToSalon /><PageHead title={t(title)} /><div className="max-w-3xl">{can(permission) && <Section />}</div></>;
}

/** Everything that is set up once and rarely changed. */
export function SalonPage() {
  const { t } = useI18n();
  const { business, permissions, can } = useWorkspace();
  const [copied, setCopied] = useState(false);
  const x = useExport();
  const link = `/b/${business.slug}`;
  return (
    <>
      <PageHead title={business.name} />
      <section className="glass mb-8 flex max-w-3xl flex-wrap items-center justify-between gap-4 rounded-[1.75rem] px-6 py-5">
        <div className="min-w-0"><h2 className="text-lg">{t('overview.link')}</h2><p className="text-soft">{t('salon.linkHint')}</p><Link href={link} className="break-all font-semibold text-brand underline"><Ltr>{link}</Ltr></Link></div>
        <Button onClick={async () => { await navigator.clipboard.writeText(location.origin + link); setCopied(true); }}>{t(copied ? 'overview.copied' : 'overview.copy')}</Button>
      </section>
      <ul className="pane max-w-3xl divide-y divide-rule">
        {allowed(SALON, permissions).map((n) => <li key={n.path}><Link href={`/app/${business.id}${n.path}`} className="flex min-h-15 items-center gap-4 px-5 py-3 hover:bg-white/70"><span className="text-brand"><Icon name={n.icon} /></span><span className="flex-1 text-lg font-medium">{t(n.label)}</span><span className="text-brand"><Chevron /></span></Link></li>)}
        {can('data.export') && <li><button type="button" disabled={x.busy} onClick={() => x.run()} className="flex min-h-15 w-full items-center gap-4 px-5 py-3 text-start hover:bg-white/70"><span className="text-brand"><Icon name="download" /></span><span className="flex-1 text-lg font-medium">{t('trial.export')}</span></button></li>}
      </ul>
      <Problem error={x.error} />
    </>
  );
}

function BookingSettings() {
  const { t, duration } = useI18n();
  // Always offer the saved value, even one from before these choices existed.
  const pick = (list: number[], now: number) => [...new Set([...list, now])].sort((x, y) => x - y);
  const span = (min: number) => (min % 1440 ? duration(min) : t(min === 1440 ? 'dur.day' : 'dur.days', { n: min / 1440 }));
  const { base, business: b } = useWorkspace();
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const a = useAction(async (f: FormData) => {
    setSaved(false);
    const n = (k: string) => Number(f.get(k));
    await api(base, { method: 'PATCH', body: { name: str(f, 'name'), locale: str(f, 'locale'), autoConfirm: f.has('autoConfirm'), slotStepMin: n('step'), minLeadMin: n('lead'), maxAdvanceDays: n('advance'), cancelWindowMin: n('cancel') } });
    await qc.invalidateQueries({ queryKey: ['ws', b.id] });
    setSaved(true);
  });
  return (
    <section>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-4 sm:grid-cols-2 sm:items-end">
        <Input label={t('setup.business.name')} name="name" defaultValue={b.name} maxLength={120} />
        <Select label={t('setup.business.language')} name="locale" defaultValue={b.locale}><option value="en">English</option><option value="ur">اردو</option></Select>
        <div className="sm:col-span-2"><Check name="autoConfirm" defaultChecked={b.autoConfirm} label={t('set.autoConfirm')} /></div>
        <More className="sm:col-span-2" label={t('set.rules')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label={t('set.lead')} name="lead" defaultValue={b.minLeadMin}>{pick([0, 30, 60, 120, 240, 1440, 2880], b.minLeadMin).map((n) => <option key={n} value={n}>{n ? span(n) : t('set.noNotice')}</option>)}</Select>
            <Select label={t('set.advance')} name="advance" defaultValue={b.maxAdvanceDays}>{pick([7, 14, 30, 60, 90, 180, 365], b.maxAdvanceDays).map((n) => <option key={n} value={n}>{t('dur.days', { n })}</option>)}</Select>
            <Select label={t('set.cancel')} name="cancel" defaultValue={b.cancelWindowMin}>{pick([0, 60, 120, 240, 720, 1440, 2880], b.cancelWindowMin).map((n) => <option key={n} value={n}>{n ? t('set.before', { time: span(n) }) : t('set.untilStart')}</option>)}</Select>
            <Select label={t('set.step')} name="step" defaultValue={b.slotStepMin}>{[5, 10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{duration(n)}</option>)}</Select>
          </div>
        </More>
        <div className="grid gap-3 sm:col-span-2"><Problem error={a.error} />{saved && <Notice tone="ok">{t('common.saved')}</Notice>}<Button type="submit" busy={a.busy} className="justify-self-start">{t('common.save')}</Button></div>
      </form>
    </section>
  );
}

function MoneySettings() {
  const { t } = useI18n();
  const { base, business: b } = useWorkspace();
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const a = useAction(async (f: FormData) => {
    setSaved(false);
    await api(base, { method: 'PATCH', body: { paymentMethods: PAYMENT_METHODS.filter((m) => f.has(m)), commissionBasis: str(f, 'basis'), commissionRefunds: f.has('refunds') } });
    await qc.invalidateQueries({ queryKey: ['ws', b.id] });
    setSaved(true);
  });
  return (
    <section>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-4">
        <fieldset><legend className="font-medium">{t('set.methods')}</legend><div className="grid sm:grid-cols-3">{PAYMENT_METHODS.map((m) => <Check key={m} name={m} defaultChecked={b.paymentMethods.includes(m)} label={t(`method.${m}`)} />)}</div></fieldset>
        <Select label={t('set.basis')} name="basis" defaultValue={b.commissionBasis}><option value="BEFORE_DISCOUNT">{t('set.basis.before')}</option><option value="AFTER_DISCOUNT">{t('set.basis.after')}</option></Select>
        <Check name="refunds" defaultChecked={b.commissionRefunds} label={t('set.refunds')} />
        <Problem error={a.error} />{saved && <Notice tone="ok">{t('common.saved')}</Notice>}<Button type="submit" busy={a.busy} className="justify-self-start">{t('common.save')}</Button>
      </form>
    </section>
  );
}

function OpeningHours() {
  const { t, dateLong } = useI18n();
  const { base, business, branches } = useWorkspace();
  const branch = `${base}/branches/${branches[0]!.id}`;
  const qc = useQueryClient();
  const key = ['hours', business.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ hours: Interval[]; holidays: { id: string; date: string; name: string }[] }>(`${branch}/hours`) });
  const [draft, setDraft] = useState<Interval[] | null>(null);
  const save = useAction(async () => { await api(`${branch}/hours`, { method: 'PUT', body: { hours: draft } }); await qc.invalidateQueries({ queryKey: key }); setDraft(null); });
  const add = useAction(async (f: FormData, form: HTMLFormElement) => { await api(`${branch}/holidays`, { body: { date: str(f, 'date'), name: str(f, 'name') } }); form.reset(); await qc.invalidateQueries({ queryKey: key }); });
  const drop = useAction(async (id: string) => { await api(`${base}/holidays/${id}`, { method: 'DELETE' }); await qc.invalidateQueries({ queryKey: key }); });
  if (!q.data) return q.error ? <Problem error={q.error} /> : <Loading />;
  return (
    <section>
      <ScheduleEditor value={draft ?? plain(q.data.hours)} onChange={setDraft} emptyText={t('common.closed')} template={{ startMin: 660, endMin: 1200 }} />
      <div className="mt-3 grid gap-3"><Problem error={save.error} /><Button className="justify-self-start" disabled={!draft} busy={save.busy} onClick={() => save.run()}>{t('common.save')}</Button></div>
      <h3 className="mb-2 mt-8 text-lg font-semibold">{t('set.holidays')}</h3>
      <ul>{q.data.holidays.map((h) => <li key={h.id} className="flex items-center justify-between gap-3 border-b border-rule py-1"><span>{dateLong(h.date, 'UTC')}, <bdi>{h.name}</bdi></span><Button look="plain" onClick={() => drop.run(h.id)}>{t('common.remove')}</Button></li>)}</ul>
      <form onSubmit={(e) => add.run(values(e), e.currentTarget)} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><Input label={t('appt.date')} name="date" type="date" /><Input label={t('set.holidayName')} name="name" maxLength={120} /><Button type="submit" look="quiet" busy={add.busy}>{t('common.add')}</Button></form>
      <Problem error={add.error ?? drop.error} />
    </section>
  );
}

interface Members {
  members: { id: string; role: Role; active: boolean; user: { name: string; email: string } }[];
  invitations: { id: string; email: string; role: Role }[];
}
function Team() {
  const { t } = useI18n();
  const { base, business } = useWorkspace();
  const qc = useQueryClient();
  const key = ['members', business.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<Members>(`${base}/members`) });
  const staff = useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) });
  const [role, setRole] = useState<Role>('RECEPTIONIST');
  const [sent, setSent] = useState(false);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const invite = useAction(async (f: FormData) => {
    setSent(false);
    setCopied(false);
    const made = await api<{ link: string } | undefined>(`${base}/invitations`, { body: { email: str(f, 'email'), role, permissions: f.getAll('perm') as Permission[], staffId: role === 'STAFF' ? str(f, 'staffId') : null } });
    setInviting(false);
    setLink(made?.link ?? '');
    setSent(!made);
    await qc.invalidateQueries({ queryKey: key });
  });
  const change = useAction(async (id: string, active: boolean, reason: string) => { await api(`${base}/members/${id}`, { method: 'PATCH', body: { active, reason } }); setChanging(null); await qc.invalidateQueries({ queryKey: key }); });
  if (!q.data) return q.error ? <Problem error={q.error} /> : <Loading />;
  return (
    <section>
      <ul className="divide-y divide-rule pane">
        {q.data.members.map((m) => (
          <li key={m.id} className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><bdi className="font-medium">{m.user.name}</bdi> <span className="block text-soft"><Ltr>{m.user.email}</Ltr></span></span>
              <span className="flex items-center gap-4"><span>{t(m.active ? `role.${m.role}` : 'set.removed')}</span>{m.role !== 'OWNER' && <Button look="plain" onClick={() => setChanging(m.id)}>{t(m.active ? 'set.removeAccess' : 'set.restoreAccess')}</Button>}</span>
            </div>
            {changing === m.id && <form onSubmit={(e) => change.run(m.id, !m.active, str(values(e), 'reason'))} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end"><Input label={t('appt.reason')} name="reason" minLength={3} maxLength={300} autoFocus /><Button type="submit" look={m.active ? 'danger' : 'primary'} busy={change.busy}>{t(m.active ? 'set.removeAccess' : 'set.restoreAccess')}</Button><Button look="plain" onClick={() => setChanging(null)}>{t('common.back')}</Button></form>}
          </li>
        ))}
        {q.data.invitations.map((i) => <li key={i.id} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-soft"><Ltr>{i.email}</Ltr><span>{t(`role.${i.role}`)}, {t('set.pending')}</span></li>)}
      </ul>
      <Problem error={change.error} />
      {sent && <div className="mt-4"><Notice tone="ok">{t('set.invited')}</Notice></div>}
      {link && <div className="glass mt-4 grid justify-items-start gap-3 rounded-3xl p-5"><p>{t('set.inviteLink')}</p><p className="break-all font-semibold"><Ltr>{link}</Ltr></p><Button look="quiet" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>{t(copied ? 'overview.copied' : 'overview.copy')}</Button></div>}
      <Button className="mt-5" onClick={() => setInviting(true)}>{t('set.invite')}</Button>
      {inviting && <Dialog title={t('set.invite')} onClose={() => { setInviting(false); invite.clear(); }}><form onSubmit={(e) => invite.run(values(e))} className="grid gap-4 sm:grid-cols-2">
        <Input label={t('auth.email')} name="email" type="email" />
        <Select label={t('set.role')} value={role} onChange={(e) => setRole(e.target.value as Role)}>{(['RECEPTIONIST', 'STAFF', 'MANAGER'] as const).map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</Select>
        {role === 'STAFF' && <Select label={t('set.staffProfile')} name="staffId" required>{staff.data?.filter((s) => s.active && !s.membershipId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
        {role === 'MANAGER' && <fieldset className="sm:col-span-2"><legend className="font-medium">{t('set.permissions')}</legend><div className="grid sm:grid-cols-2">{MANAGER_GRANTABLE.map((p) => <Check key={p} name="perm" value={p} defaultChecked label={t(`perm.${p}` as Key)} />)}</div></fieldset>}
        <div className="grid gap-3 sm:col-span-2"><Problem error={invite.error} /><Button type="submit" busy={invite.busy}>{t('set.send')}</Button></div>
      </form></Dialog>}
    </section>
  );
}
