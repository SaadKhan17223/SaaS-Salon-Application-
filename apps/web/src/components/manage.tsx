'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useState } from 'react';
import { currencyExponent, MANAGER_GRANTABLE, parseMoney, PAYMENT_METHODS, type Interval, type Permission, type Role } from '@salon/contracts';
import type { Key } from '@salon/i18n';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Catalog, Service, Staff } from '@/lib/types';
import { Attendance } from './commission';
import { ScheduleEditor } from './schedule-editor';
import { Button, Check, Dialog, Input, Loading, Ltr, Notice, Problem, Select, str, useAction, values } from './ui';
import { PageHead, useExport, useWorkspace } from './workspace';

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
  const { t, money, duration } = useI18n();
  const { catalog, staff, reload } = useCatalog();
  const [edit, setEdit] = useState<Service | 'new' | null>(null);
  if (!catalog.data || !staff.data) return catalog.error || staff.error ? <Problem error={catalog.error ?? staff.error} /> : <Loading />;
  const { categories, services } = catalog.data;
  const groups = [...categories, null].map((c) => ({ c, items: services.filter((s) => s.categoryId === (c?.id ?? null)) })).filter((g) => g.items.length);
  return (
    <>
      <PageHead title={t('nav.services')}><Button onClick={() => setEdit('new')}>{t('svc.add')}</Button></PageHead>
      {!services.length && <p className="text-soft">{t('svc.empty')}</p>}
      <div className="grid gap-8">
        {groups.map(({ c, items }) => (
          <section key={c?.id ?? 'none'}>
            {categories.length > 0 && <h2 className="mb-2 text-xl" dir="auto">{c?.name ?? t('svc.noCategory')}</h2>}
            <ul className="divide-y divide-rule pane">
              {items.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap gap-x-3 font-medium"><bdi>{s.name}</bdi>{s.nameUr && <bdi lang="ur" className="text-soft">{s.nameUr}</bdi>}</p>
                    <p className="text-soft">{duration(s.durationMin)}{!s.active ? `, ${t('svc.inactive')}` : !s.visible ? `, ${t('svc.hidden')}` : ''}</p>
                    {s.active && !s.staffIds.length && <p className="text-brick">{t('svc.nobody')}</p>}
                  </div>
                  <div className="flex items-center gap-4"><span className="font-semibold">{money(s.priceMinor, s.currency)}</span><Button look="plain" onClick={() => setEdit(s)}>{t('common.edit')}</Button></div>
                </li>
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
        <Input label={t('svc.nameUr')} name="nameUr" optional defaultValue={s?.nameUr ?? ''} dir="rtl" lang="ur" maxLength={120} />
        <Input label={t('svc.duration')} name="duration" type="number" min={5} max={720} step={5} defaultValue={s?.durationMin ?? 30} />
        <Input label={t('svc.buffer')} name="buffer" type="number" min={0} max={240} step={5} defaultValue={s?.bufferMin ?? 0} />
        <Input label={t('svc.price', { currency: business.currency })} name="price" inputMode="decimal" dir="ltr" defaultValue={price} />
        <Select label={t('svc.category')} value={category} onChange={(e) => setCategory(e.target.value)}><option value="">{t('svc.noCategory')}</option>{catalog.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="new">{t('svc.newCategory')}</option></Select>
        {category === 'new' && <Input className="sm:col-span-2" label={t('svc.newCategory')} name="newCategory" maxLength={120} />}
        <fieldset className="sm:col-span-2"><legend className="font-medium">{t('svc.staff')}</legend><div className="grid sm:grid-cols-2">{staff.filter((p) => p.active || s?.staffIds.includes(p.id)).map((p) => <Check key={p.id} name="staff" value={p.id} defaultChecked={s ? s.staffIds.includes(p.id) : true} label={<bdi>{p.name}</bdi>} />)}</div></fieldset>
        <div className="border-t border-rule pt-2 sm:col-span-2"><Check name="visible" defaultChecked={s?.visible ?? true} label={t('svc.visible')} /><Check name="active" defaultChecked={s?.active ?? true} label={t('svc.active')} /></div>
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
      <PageHead title={t('nav.staff')}><Button onClick={() => setEdit('new')}>{t('staff.add')}</Button></PageHead>
      {!staff.data.length ? <p className="text-soft">{t('staff.empty')}</p> : (
        <ul className="divide-y divide-rule pane">
          {staff.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 basis-60">
                <p className="flex flex-wrap gap-x-3"><bdi className="font-medium">{s.name}</bdi>{s.title && <bdi className="text-soft">{s.title}</bdi>}</p>
                <p className="truncate text-soft" dir="auto">{s.serviceIds.map((x) => names.get(x)).join(', ')}</p>
                {(!s.active || s.membershipId) && <p className="text-sm text-soft">{t(s.active ? 'staff.hasLogin' : 'staff.inactive')}</p>}
              </div>
              <div className="flex gap-3"><Button look="quiet" onClick={() => setHours(s.id)}>{t('staff.schedule')}</Button><Button look="plain" onClick={() => setEdit(s)}>{t('common.edit')}</Button></div>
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
        <section><h3 className="mb-2 text-lg font-semibold">{t('staff.breaks')}</h3><ScheduleEditor value={breaks} onChange={setBreaks} emptyText={t('staff.noBreaks')} template={{ startMin: 840, endMin: 870 }} /></section>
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

export function SettingsPage() {
  const { t } = useI18n();
  const { can } = useWorkspace();
  return (
    <>
      <PageHead title={t('nav.settings')} />
      <div className="grid max-w-3xl gap-12"><BookingSettings /><MoneySettings /><OpeningHours />{can('members.manage') && <Team />}{can('data.export') && <DataExport />}</div>
    </>
  );
}

function BookingSettings() {
  const { t } = useI18n();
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
      <h2 className="mb-4 text-xl">{t('set.booking')}</h2>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-4 sm:grid-cols-2 sm:items-end">
        <Input label={t('setup.business.name')} name="name" defaultValue={b.name} maxLength={120} />
        <Select label={t('setup.business.language')} name="locale" defaultValue={b.locale}><option value="en">English</option><option value="ur">اردو</option></Select>
        <Select label={t('set.step')} name="step" defaultValue={b.slotStepMin}>{[5, 10, 15, 20, 30, 60].map((n) => <option key={n}>{n}</option>)}</Select>
        <Input label={t('set.lead')} name="lead" type="number" min={0} max={10080} defaultValue={b.minLeadMin} />
        <Input label={t('set.advance')} name="advance" type="number" min={1} max={365} defaultValue={b.maxAdvanceDays} />
        <Input label={t('set.cancel')} name="cancel" type="number" min={0} max={10080} defaultValue={b.cancelWindowMin} />
        <div className="grid gap-3 sm:col-span-2"><Check name="autoConfirm" defaultChecked={b.autoConfirm} label={t('set.autoConfirm')} /><Problem error={a.error} />{saved && <Notice tone="ok">{t('common.saved')}</Notice>}<Button type="submit" busy={a.busy} className="justify-self-start">{t('common.save')}</Button></div>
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
      <h2 className="mb-4 text-xl">{t('nav.payments')}</h2>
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
      <h2 className="mb-4 text-xl">{t('set.hours')}</h2>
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
  const [changing, setChanging] = useState<string | null>(null);
  const invite = useAction(async (f: FormData, form: HTMLFormElement) => {
    setSent(false);
    await api(`${base}/invitations`, { body: { email: str(f, 'email'), role, permissions: f.getAll('perm') as Permission[], staffId: role === 'STAFF' ? str(f, 'staffId') : null } });
    form.reset();
    setSent(true);
    await qc.invalidateQueries({ queryKey: key });
  });
  const change = useAction(async (id: string, active: boolean, reason: string) => { await api(`${base}/members/${id}`, { method: 'PATCH', body: { active, reason } }); setChanging(null); await qc.invalidateQueries({ queryKey: key }); });
  if (!q.data) return q.error ? <Problem error={q.error} /> : <Loading />;
  return (
    <section>
      <h2 className="mb-4 text-xl">{t('set.team')}</h2>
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
      <form onSubmit={(e) => invite.run(values(e), e.currentTarget)} className="mt-6 grid gap-4 sm:grid-cols-2">
        <h3 className="text-lg font-semibold sm:col-span-2">{t('set.invite')}</h3>
        <Input label={t('auth.email')} name="email" type="email" />
        <Select label={t('set.role')} value={role} onChange={(e) => setRole(e.target.value as Role)}>{(['RECEPTIONIST', 'STAFF', 'MANAGER'] as const).map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</Select>
        {role === 'STAFF' && <Select label={t('set.staffProfile')} name="staffId" required>{staff.data?.filter((s) => s.active && !s.membershipId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
        {role === 'MANAGER' && <fieldset className="sm:col-span-2"><legend className="font-medium">{t('set.permissions')}</legend><div className="grid sm:grid-cols-2">{MANAGER_GRANTABLE.map((p) => <Check key={p} name="perm" value={p} defaultChecked label={t(`perm.${p}` as Key)} />)}</div></fieldset>}
        <div className="grid gap-3 sm:col-span-2"><Problem error={invite.error} />{sent && <Notice tone="ok">{t('set.invited')}</Notice>}<Button type="submit" look="quiet" busy={invite.busy} className="justify-self-start">{t('set.invite')}</Button></div>
      </form>
    </section>
  );
}

function DataExport() {
  const { t } = useI18n();
  const x = useExport();
  return <section><h2 className="text-xl">{t('set.data')}</h2><p className="mb-4 text-soft">{t('set.dataBody')}</p><Problem error={x.error} /><Button look="quiet" busy={x.busy} onClick={() => x.run()}>{t('trial.export')}</Button></section>;
}
