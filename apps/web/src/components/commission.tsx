'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useState } from 'react';
import { parseMoney, type CommissionLevel, type CommissionRuleShape } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Catalog, Staff } from '@/lib/types';
import { localDate } from './appointments';
import { useRange } from './money';
import { Avatar, Button, Dialog, Input, Loading, Ltr, More, Pills, Problem, Select, str, useAction, values } from './ui';
import { MoneyTabs, useWorkspace } from './workspace';

interface Report {
  currency: string;
  staff: { id: string; name: string; services: number; earnedMinor: number; adjustedMinor: number; totalMinor: number }[];
  entries: { id: string; type: 'EARNED' | 'ADJUSTMENT'; amountMinor: number; currency: string; basisMinor: number | null; ruleKind: 'PERCENT' | 'FIXED' | null; ruleValue: number | null; ruleLevel: CommissionLevel | null; reason: string | null; createdAt: string; staff: { name: string }; service: { serviceName: string; appointment: { reference: string } } | null }[];
}
type Rule = CommissionRuleShape & { id: string };

export function CommissionPage() {
  const { t, money, dateTime } = useI18n();
  const { base, business, can } = useWorkspace();
  const r = useRange('month');
  const { from, to } = r;
  const q = useQuery({ queryKey: ['commission', business.id, from, to], enabled: r.valid, queryFn: () => api<Report>(`${base}/commission?${new URLSearchParams({ from, to })}`) });
  const manage = can('commission.manage');
  const signed = (n: number, c: string) => <Ltr>{n > 0 ? '+' : ''}{money(n, c)}</Ltr>;
  return (
    <>
      <MoneyTabs />
      {r.picker}
      <Problem error={q.error} retry={() => q.refetch()} />
      {!q.data ? !q.error && <Loading /> : !q.data.staff.length ? <p className="text-soft">{t('com.none')}</p> : (
        <>
          <ul className="pane divide-y divide-rule">
            {q.data.staff.map((s) => (
              <li key={s.id} className="flex items-center gap-3.5 px-5 py-3.5"><Avatar name={s.name} /><span className="min-w-0 flex-1"><bdi className="text-lg font-medium">{s.name}</bdi><span className="block text-soft">{t('com.count', { n: s.services })}{s.adjustedMinor !== 0 && <>, {t('com.adjusted')} {signed(s.adjustedMinor, q.data.currency)}</>}</span></span><span className="text-2xl font-semibold tracking-tight">{money(s.totalMinor, q.data.currency)}</span></li>
            ))}
          </ul>
          <p className="mt-2 text-soft">{t('com.estimate')}</p>
          <More className="mt-3" label={t('com.detail')}>
            <ul className="divide-y divide-rule">
              {q.data.entries.map((e) => (
                <li key={e.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2.5">
                  <span><bdi className="font-medium">{e.service?.serviceName ?? e.reason}</bdi>, <bdi>{e.staff.name}</bdi><span className="block text-soft">{dateTime(e.createdAt, business.timezone)}{e.type === 'ADJUSTMENT' && e.service && <>, {t(e.reason === 'refund' ? 'com.afterRefund' : 'com.paidAgain')}</>}{e.ruleLevel && <>, {e.ruleKind === 'PERCENT' ? <Ltr>{e.ruleValue! / 100}%</Ltr> : t('com.fixed')}, {t(`com.level.${e.ruleLevel}`)}</>}</span></span>
                  <span className="font-semibold">{e.type === 'ADJUSTMENT' ? signed(e.amountMinor, e.currency) : money(e.amountMinor, e.currency)}</span>
                </li>
              ))}
            </ul>
          </More>
        </>
      )}
      {manage && <Manage />}
    </>
  );
}

function Manage() {
  const { t, money } = useI18n();
  const { base, business } = useWorkspace();
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['commission', business.id, 'rules'], queryFn: () => api<Rule[]>(`${base}/commission/rules`) });
  const staff = useQuery({ queryKey: ['staff', business.id], queryFn: () => api<Staff[]>(`${base}/staff`) });
  const catalog = useQuery({ queryKey: ['services', business.id], queryFn: () => api<Catalog>(`${base}/services`) });
  const [form, setForm] = useState<'rule' | 'adjust' | null>(null);
  const [staffId, setStaffId] = useState('');
  const [kind, setKind] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const reload = () => qc.invalidateQueries({ queryKey: ['commission', business.id] });
  const save = useAction(async (f: FormData) => {
    // Percentages have two decimals, the same as hundredths of a percent.
    const value = kind === 'PERCENT' ? parseMoney(str(f, 'value'), 'USD') : parseMoney(str(f, 'value'), business.currency);
    if (value === null) throw new ApiError(400, 'VALIDATION');
    await api(`${base}/commission/rules`, { method: 'PUT', body: { staffId: staffId || null, serviceId: staffId ? str(f, 'serviceId') || null : null, kind, value } });
    setForm(null);
    await reload();
  });
  const drop = useAction(async (id: string) => { await api(`${base}/commission/rules/${id}`, { method: 'DELETE' }); await reload(); });
  const adjust = useAction(async (f: FormData) => {
    const text = str(f, 'amount').replace('−', '-');
    const n = parseMoney(text.replace(/^-/, ''), business.currency);
    if (!n) throw new ApiError(400, 'VALIDATION');
    await api(`${base}/commission/adjustments`, { body: { staffId: str(f, 'staffId'), amountMinor: text.startsWith('-') ? -n : n, reason: str(f, 'reason') } });
    setForm(null);
    await reload();
  });
  if (!rules.data || !staff.data || !catalog.data) return rules.error ? <Problem error={rules.error} /> : null;
  const rank = (r: Rule) => (r.serviceId ? 2 : r.staffId ? 1 : 0);
  const person = (id: string | null) => staff.data.find((s) => s.id === id)?.name ?? t('com.everyone');
  const people = staff.data.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>);
  return (
    <section className="mt-12">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl">{t('com.rules')}</h2><span className="flex flex-wrap gap-2"><Button look="quiet" onClick={() => setForm('adjust')}>{t('com.adjust')}</Button><Button onClick={() => setForm('rule')}>{t('com.addRule')}</Button></span></div>
      {!rules.data.length ? <p className="text-soft">{t('com.noRules')}</p> : (
        <ul className="pane divide-y divide-rule px-5">
          {[...rules.data].sort((a, b) => rank(a) - rank(b)).map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-1.5"><span><bdi className="font-medium">{person(r.staffId)}</bdi><span className="block text-soft"><bdi>{catalog.data.services.find((s) => s.id === r.serviceId)?.name ?? t('com.allServices')}</bdi></span></span><span className="flex items-center gap-3"><strong>{r.kind === 'PERCENT' ? <Ltr>{r.value / 100}%</Ltr> : money(r.value, business.currency)}</strong><Button look="plain" onClick={() => drop.run(r.id)}>{t('common.remove')}</Button></span></li>)}
        </ul>
      )}
      <Problem error={drop.error} />
      {form === 'rule' && (
        <Dialog title={t('com.addRule')} onClose={() => { setForm(null); save.clear(); }}>
          <form onSubmit={(e) => save.run(values(e))} className="grid gap-4">
            <Select label={t('com.who')} value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">{t('com.everyone')}</option>{people}</Select>
            {staffId && <Select label={t('com.which')} name="serviceId"><option value="">{t('com.allServices')}</option>{catalog.data.services.filter((s) => s.staffIds.includes(staffId)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
            <Pills label={t('com.howMuch')} value={kind} onChange={setKind} options={[['PERCENT', t('com.percent')], ['FIXED', t('com.fixed')]]} />
            <Input label={kind === 'PERCENT' ? t('com.percentOf') : `${t('com.amount')} (${business.currency})`} name="value" inputMode="decimal" dir="ltr" />
            <p className="text-soft">{t('com.rulesHint')}</p>
            <Problem error={save.error} /><Button type="submit" busy={save.busy}>{t('com.saveRule')}</Button>
          </form>
        </Dialog>
      )}
      {form === 'adjust' && (
        <Dialog title={t('com.adjust')} onClose={() => { setForm(null); adjust.clear(); }}>
          <form onSubmit={(e) => adjust.run(values(e))} className="grid gap-4">
            <Select label={t('appt.staff')} name="staffId">{people}</Select>
            <Input label={`${t('com.amount')} (${business.currency})`} hint={t('com.adjustHint')} name="amount" inputMode="text" dir="ltr" />
            <Input label={t('appt.reason')} name="reason" minLength={3} maxLength={300} />
            <Problem error={adjust.error} /><Button type="submit" busy={adjust.busy}>{t('common.save')}</Button>
          </form>
        </Dialog>
      )}
    </section>
  );
}

interface Shift { id: string; clockIn: string; clockOut: string | null; staff: { id: string; name: string } }

/** With `staff`, a manager's view of today. Without, a person's own clock. */
export function Attendance({ staff }: { staff?: Staff[] }) {
  const { t, time } = useI18n();
  const { base, business, staffId } = useWorkspace();
  const qc = useQueryClient();
  const zone = business.timezone;
  const today = localDate(new Date(), zone);
  const key = ['attendance', business.id, today];
  const q = useQuery({ queryKey: key, queryFn: () => api<Shift[]>(`${base}/attendance?${new URLSearchParams({ from: DateTime.fromISO(today).minus({ days: 1 }).toISODate()!, to: today })}`), refetchInterval: 60_000 });
  const go = useAction(async (id: string, action: 'in' | 'out') => { try { await api(`${base}/attendance`, { body: { staffId: id, action } }); } finally { await qc.invalidateQueries({ queryKey: key }); } });
  if (!q.data) return null;
  const open = (id: string) => q.data.find((s) => s.staff.id === id && !s.clockOut);
  const button = (id: string) => <Button look="quiet" busy={go.busy} onClick={() => go.run(id, open(id) ? 'out' : 'in')}>{t(open(id) ? 'att.out' : 'att.in')}</Button>;
  if (!staff) return staffId ? <div className="mb-5 flex flex-wrap items-center gap-3">{button(staffId)}{open(staffId) && <span>{t('att.since', { time: time(open(staffId)!.clockIn, zone) })}</span>}<Problem error={go.error} /></div> : null;
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-xl">{t('att.title')}, {t('common.today')}</h2>
      <Problem error={go.error} />
      <ul className="divide-y divide-rule pane">
        {staff.filter((s) => s.active).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2"><span><bdi className="font-medium">{s.name}</bdi><span className="block text-soft">{q.data.filter((x) => x.staff.id === s.id && (!x.clockOut || localDate(x.clockIn, zone) === today)).reverse().map((x) => `${time(x.clockIn, zone)} – ${x.clockOut ? time(x.clockOut, zone) : '…'}`).join(', ') || '–'}</span></span>{button(s.id)}</li>
        ))}
      </ul>
    </section>
  );
}
