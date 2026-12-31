'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useRef, useState } from 'react';
import { currencyExponent, parseMoney, type MoneySummary, type PaymentMethod } from '@salon/contracts';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Appointment } from '@/lib/types';
import { useFragment } from './account';
import { AppointmentDialog, localDate, useVisitStatus } from './appointments';
import { Button, Chips, cx, Focused, Input, Loading, Ltr, More, Names, Pills, Problem, str, useAction, values } from './ui';
import { MoneyTabs, useWorkspace } from './workspace';

interface Payment { id: string; method: PaymentMethod; amountMinor: number; reference: string | null; actorName: string; createdAt: string; refunds: { id: string; amountMinor: number; reason: string; createdAt: string }[] }
type Money = MoneySummary & { currency: string; discountReason: string | null; receipt: string; payments: Payment[] };

const toText = (minor: number, currency: string) => {
  const exp = currencyExponent(currency);
  return minor % 10 ** exp ? (minor / 10 ** exp).toFixed(exp) : String(minor / 10 ** exp);
};
function amountOf(f: FormData, key: string, currency: string): number {
  const n = parseMoney(str(f, key), currency);
  if (n === null) throw new ApiError(400, 'VALIDATION');
  return n;
}

function useMoney(id: string) {
  const { base, business } = useWorkspace();
  const qc = useQueryClient();
  return {
    q: useQuery({ queryKey: ['appts', business.id, 'money', id], queryFn: () => api<Money>(`${base}/appointments/${id}/money`) }),
    refresh: () => qc.invalidateQueries({ predicate: (x) => ['appts', 'queue', 'commission', 'payments', 'reports', 'customers'].includes(String(x.queryKey[0])) }),
  };
}

/** Finish a visit and take the money in one step. The amount and the usual method are already filled in. */
export function Checkout({ a, onBack, onDone }: { a: Appointment; onBack: () => void; onDone: () => void }) {
  const { t, money } = useI18n();
  const { base, business, can } = useWorkspace();
  const setStatus = useVisitStatus();
  const { q, refresh } = useMoney(a.id);
  const [method, setMethod] = useState<PaymentMethod>(business.paymentMethods[0]!);
  const [amount, setAmount] = useState('');
  const [discount, setDiscount] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const [reference, setReference] = useState('');
  const sent = useRef({ key: '', body: '' });
  const m = q.data;
  const finishing = a.status === 'IN_PROGRESS';
  const c = a.currency;
  // An empty discount field means the saved one stays.
  const less = discount === null || !m ? (m?.discountMinor ?? 0) : discount.trim() === '' ? 0 : parseMoney(discount, c);
  const balance = m && less !== null ? Math.max(0, m.priceMinor - less - m.netMinor) : 0;
  const pays = amount.trim() === '' ? balance : parseMoney(amount, c);
  const go = useAction(async (pay: boolean) => {
    if (less === null || (pay && pays === null)) throw new ApiError(400, 'VALIDATION');
    if (m && less !== m.discountMinor) {
      if (why.trim().length < 3) throw new ApiError(400, 'REASON_NEEDED');
      await api(`${base}/appointments/${a.id}/discount`, { method: 'PUT', body: { discountMinor: less, reason: why.trim() } });
      await refresh();
    }
    if (finishing) await setStatus(a, 'COMPLETED');
    if (pay && pays) {
      const body = { payments: [{ method, amountMinor: pays, reference }] };
      const text = JSON.stringify(body);
      if (sent.current.body !== text) sent.current = { key: crypto.randomUUID(), body: text };
      await api(`${base}/appointments/${a.id}/payments`, { body, key: sent.current.key });
    }
    await refresh();
    onDone();
  });
  if (!m) return q.error ? <Problem error={q.error} /> : <Loading />;
  const usual = m.discountMinor === 0 && !m.payments.length;
  return (
    <form onSubmit={(e) => { e.preventDefault(); go.run(balance > 0); }} className="grid gap-6">
      <div>
        <p className="-mt-3 text-soft"><Names list={a.services.map((s) => s.serviceName)} /></p>
        <p className="mt-3 text-5xl font-semibold tracking-tight" role="status">{money(balance, c)}</p>
        {!usual || less ? <p className="mt-1 text-soft">{t('pay.of', { total: money(m.priceMinor, c) })}{!!less && <>, {t('pay.discount')} {money(less, c)}</>}{m.netMinor > 0 && <>, {t('pay.already', { amount: money(m.netMinor, c) })}</>}</p> : null}
      </div>
      {balance > 0 && <section className="grid gap-2"><h3 className="font-medium">{t('pay.how')}</h3><Chips label={t('pay.how')} value={method} onChange={setMethod} options={business.paymentMethods.map((x) => [x, t(`method.${x}`)] as const)} /></section>}
      <More label={t('pay.options')} open={go.error instanceof ApiError && go.error.code === 'REASON_NEEDED'}>
        <div className="grid gap-4 sm:grid-cols-2">
          {can('payments.refund') && <><Input label={`${t('pay.discount')} (${c})`} optional inputMode="decimal" dir="ltr" value={discount ?? (m.discountMinor ? toText(m.discountMinor, c) : '')} onChange={(e) => setDiscount(e.target.value)} /><Input label={t('pay.why')} optional value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} /></>}
          {balance > 0 && <><Input label={t('pay.received.part', { currency: c })} hint={t('pay.partHint')} optional inputMode="decimal" dir="ltr" placeholder={toText(balance, c)} value={amount} onChange={(e) => setAmount(e.target.value)} />{method !== 'CASH' && <Input label={t('pay.reference')} optional dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />}</>}
        </div>
      </More>
      <Problem error={go.error} />
      <div className="grid gap-2">
        <Button type="submit" look="gold" className="min-h-14 text-xl" busy={go.busy}>{balance > 0 ? t('pay.got', { amount: money(pays ?? 0, c) }) : t(finishing ? 'visit.finish' : 'common.save')}</Button>
        {finishing && balance > 0 ? <Button look="plain" busy={go.busy} onClick={() => go.run(false)}>{t('pay.later')}</Button> : <Button look="plain" onClick={onBack}>{t('common.back')}</Button>}
      </div>
    </form>
  );
}

/** What has been paid so far, shown inside the visit. Hidden until there is something to say. */
export function Bill({ a, onPay }: { a: Appointment; onPay: () => void }) {
  const { t, money, dateTime } = useI18n();
  const { base, business, can } = useWorkspace();
  const { q, refresh } = useMoney(a.id);
  const [refund, setRefund] = useState<Payment | null>(null);
  const key = useRef('');
  const go = useAction(async (f: FormData) => {
    await api(`${base}/payments/${refund!.id}/refunds`, { body: { amountMinor: amountOf(f, 'amount', a.currency), reason: str(f, 'reason') }, key: key.current });
    setRefund(null);
    await refresh();
  });
  const m = q.data;
  if (!m) return q.error ? <Problem error={q.error} /> : null;
  const c = m.currency;
  if (a.status !== 'COMPLETED' && !m.payments.length && !m.discountMinor) return null;
  const left = (p: Payment) => p.amountMinor - p.refunds.reduce((n, r) => n + r.amountMinor, 0);
  const payable = m.balanceMinor > 0 && a.status !== 'CANCELLED' && a.status !== 'NO_SHOW';
  return (
    <section className="grid gap-3" aria-label={t('pay.title')}>
      <p className={cx('flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-lg font-semibold', m.state === 'PAID' ? 'bg-leaf-tint text-leaf' : m.state === 'REFUNDED' ? 'bg-brick-tint text-brick' : 'bg-gold-tint text-gold')}><span>{t(`pay.state.${m.state}`)}</span><span>{m.balanceMinor > 0 && m.state !== 'REFUNDED' ? t('pay.toPay', { amount: money(m.balanceMinor, c) }) : money(m.netMinor, c)}</span></p>
      {payable && can('payments.write') && a.status === 'COMPLETED' && <Button className="w-full text-lg" onClick={onPay}>{t('pay.take')}</Button>}
      {(m.discountMinor > 0 || m.payments.length > 0) && (
        <ul className="grid gap-1.5">
          {m.discountMinor > 0 && <li className="flex justify-between gap-3"><span>{t('pay.discount')} <bdi className="text-soft">{m.discountReason}</bdi></span><Ltr>−{money(m.discountMinor, c)}</Ltr></li>}
          {m.payments.map((p) => (
            <li key={p.id}>
              <div className="flex items-center justify-between gap-3"><span>{t(`method.${p.method}`)}{p.reference && <span className="text-soft"> <Ltr>{p.reference}</Ltr></span>}<span className="block text-sm text-soft">{dateTime(p.createdAt, business.timezone)}, <bdi>{p.actorName}</bdi></span></span><span className="flex items-center gap-2"><span>{money(p.amountMinor, c)}</span>{can('payments.refund') && left(p) > 0 && <Button look="plain" onClick={() => { key.current = crypto.randomUUID(); go.clear(); setRefund(p); }}>{t('pay.refund')}</Button>}</span></div>
              {p.refunds.map((r) => <div key={r.id} className="flex justify-between gap-3 text-brick"><span>{t('pay.refunded')} <bdi>{r.reason}</bdi></span><Ltr>−{money(r.amountMinor, c)}</Ltr></div>)}
            </li>
          ))}
        </ul>
      )}
      {refund && (
        <form key={refund.id} onSubmit={(e) => go.run(values(e))} className="grid gap-3 sm:grid-cols-2">
          <Input label={t('pay.amount', { currency: c })} name="amount" inputMode="decimal" dir="ltr" defaultValue={toText(left(refund), c)} />
          <Input label={t('appt.reason')} name="reason" minLength={3} maxLength={300} />
          <div className="flex gap-2 sm:col-span-2"><Button type="submit" look="danger" busy={go.busy}>{t('pay.giveRefund')}</Button><Button look="plain" onClick={() => setRefund(null)}>{t('common.back')}</Button></div>
        </form>
      )}
      <Problem error={go.error} />
      {m.payments.length > 0 && !refund && <a href={`/receipt#${m.receipt}`} target="_blank" rel="noreferrer" className="w-fit font-semibold text-brand underline">{t('pay.receipt')}</a>}
    </section>
  );
}

type Span = 'today' | 'week' | 'month' | 'other';
/** The same choice of dates on every money page. Exact dates appear only when asked for. */
export function useRange(start: Exclude<Span, 'other'> = 'today') {
  const { business } = useWorkspace();
  const { t } = useI18n();
  const today = localDate(new Date(), business.timezone);
  const d = DateTime.fromISO(today);
  const first = { today, week: d.startOf('week').toISODate()!, month: d.startOf('month').toISODate()! };
  const [span, setSpan] = useState<Span>(start);
  const [[from, to], setRange] = useState([first[start], today]);
  const picker = (
    <div className="mb-6 grid gap-3">
      <Pills label={t('range.label')} value={span} onChange={(s) => { setSpan(s); if (s !== 'other') setRange([first[s], today]); }} options={[['today', t('range.today')], ['week', t('range.week')], ['month', t('range.month')], ['other', t('range.other')]]} />
      {span === 'other' && <div className="flex gap-3"><Input label={t('com.from')} type="date" value={from} max={to} onChange={(e) => e.target.value && setRange([e.target.value, to])} className="min-w-0 flex-1 sm:max-w-44" /><Input label={t('com.to')} type="date" value={to} min={from} onChange={(e) => e.target.value && setRange([from, e.target.value])} className="min-w-0 flex-1 sm:max-w-44" /></div>}
    </div>
  );
  return { from, to, picker, query: new URLSearchParams({ from, to }).toString(), valid: from <= to };
}

interface Till { currency: string; totals: { method: PaymentMethod; paid: number; refunded: number }[]; rows: { id: string; kind: 'PAYMENT' | 'REFUND'; method: PaymentMethod; amountMinor: number; reference: string | null; reason: string | null; by: string; at: string; appointment: { id: string; reference: string; customer: { name: string } } }[] }

export function PaymentsPage() {
  const { t, money, dateTime } = useI18n();
  const { base, business } = useWorkspace();
  const r = useRange();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['payments', business.id, r.query], enabled: r.valid, queryFn: () => api<Till>(`${base}/payments?${r.query}`) });
  const net = q.data?.totals.reduce((n, x) => n + x.paid - x.refunded, 0) ?? 0;
  return (
    <>
      <MoneyTabs />
      {r.picker}
      <Problem error={q.error} retry={() => q.refetch()} />
      {!q.data ? !q.error && <Loading /> : (
        <>
          <div className="glass mb-8 flex flex-wrap gap-x-10 gap-y-4 rounded-[1.75rem] px-6 py-5">
            <div><p className="text-soft">{t('pay.received')}</p><p className="text-4xl font-semibold tracking-tight">{money(net, q.data.currency)}</p></div>
            {q.data.totals.map((x) => <div key={x.method}><p className="text-soft">{t(`method.${x.method}`)}</p><p className="text-xl font-semibold">{money(x.paid - x.refunded, q.data.currency)}</p></div>)}
          </div>
          {!q.data.rows.length ? <p className="text-soft">{t('pay.none')}</p> : (
            <ul className="pane divide-y divide-rule">
              {q.data.rows.map((x) => (
                <li key={x.id}><button type="button" onClick={() => setOpen(x.appointment.id)} className="flex w-full items-center justify-between gap-4 px-5 py-3 text-start hover:bg-white/70">
                  <span className="min-w-0"><bdi className="font-medium">{x.appointment.customer.name}</bdi><span className="block text-soft">{dateTime(x.at, business.timezone)}, {t(`method.${x.method}`)}{(x.reference || x.reason) && <>, <bdi>{x.reference || x.reason}</bdi></>}</span></span>
                  <span className={cx('shrink-0 font-semibold', x.kind === 'REFUND' && 'text-brick')}><Ltr>{x.kind === 'REFUND' ? '−' : ''}{money(Math.abs(x.amountMinor), q.data.currency)}</Ltr></span>
                </button></li>
              ))}
            </ul>
          )}
        </>
      )}
      {open && <AppointmentDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------- Reports ----------

interface Report {
  currency: string; receivedMinor: number; salesMinor: number; commissionMinor: number;
  days: { date: string; netMinor: number }[]; methods: { method: PaymentMethod; netMinor: number }[];
  services: Row[]; staff: Row[]; statuses: Partial<Record<Appointment['status'], number>>; customers: { total: number; returning: number };
}
interface Row { name: string; count: number; salesMinor: number }

/** One measure over time, so one colour. The same numbers are in the table underneath. */
function DayBars({ days, from, to, currency }: { days: Report['days']; from: string; to: string; currency: string }) {
  const { t, money, date } = useI18n();
  const [on, setOn] = useState<number | null>(null);
  const span = Math.min(366, DateTime.fromISO(to).diff(DateTime.fromISO(from), 'days').days + 1);
  const all = Array.from({ length: span }, (_, i) => {
    const d = DateTime.fromISO(from).plus({ days: i }).toISODate()!;
    return { date: d, netMinor: days.find((x) => x.date === d)?.netMinor ?? 0 };
  });
  const high = Math.max(1, ...all.map((d) => d.netMinor));
  const low = Math.min(0, ...all.map((d) => d.netMinor));
  const zero = (high / (high - low)) * 100;
  const label = (d: string) => date(`${d}T12:00:00Z`, 'UTC');
  const shown = on === null ? null : all[on]!;
  return (
    <figure className="pane px-5 pb-4 pt-5">
      <figcaption className="flex min-h-13 flex-wrap items-baseline justify-between gap-2"><span className="text-lg font-semibold">{t('rep.byDay')}</span><span aria-live="polite">{shown ? <><span className="text-soft">{label(shown.date)}</span> <strong>{money(shown.netMinor, currency)}</strong></> : <span className="text-soft">{t('rep.highest', { amount: money(high, currency) })}</span>}</span></figcaption>
      <div className="relative mt-2 flex h-48 items-stretch gap-0.5" onMouseLeave={() => setOn(null)}>
        <span aria-hidden className="absolute inset-x-0 h-px bg-rule-strong/60" style={{ top: `${zero}%` }} />
        {all.map((d, i) => {
          const h = (Math.abs(d.netMinor) / (high - low)) * 100;
          return (
            <button key={d.date} type="button" tabIndex={d.netMinor ? 0 : -1} aria-label={`${label(d.date)}, ${money(d.netMinor, currency)}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => setOn(i)} className="relative min-w-0 flex-1">
              {d.netMinor !== 0 && <span className={cx('absolute inset-x-0 mx-auto max-w-10 transition-colors', d.netMinor > 0 ? 'rounded-t' : 'rounded-b', on === i ? 'bg-brand-deep' : 'bg-brand/85')} style={d.netMinor > 0 ? { height: `${h}%`, bottom: `${100 - zero}%` } : { height: `${h}%`, top: `${zero}%` }} />}
            </button>
          );
        })}
      </div>
      <div aria-hidden className="mt-1.5 flex justify-between text-sm text-soft"><span>{label(all[0]!.date)}</span>{span > 1 && <span>{label(all.at(-1)!.date)}</span>}</div>
      <details className="mt-3"><summary className="cursor-pointer text-brand">{t('rep.table')}</summary><ul className="mt-2 max-h-60 overflow-y-auto">{all.filter((d) => d.netMinor).map((d) => <li key={d.date} className="flex justify-between border-b border-rule py-1"><span>{label(d.date)}</span><span>{money(d.netMinor, currency)}</span></li>)}</ul></details>
    </figure>
  );
}

function Ranked({ title, rows, format }: { title: string; rows: { name: string; value: number; note?: string }[]; format: (n: number) => string }) {
  const { t } = useI18n();
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section>
      <h2 className="mb-3 text-xl">{title}</h2>
      {!rows.length ? <p className="text-soft">{t('cust.never')}</p> : (
        <ul className="pane grid gap-3 px-5 py-4">
          {rows.map((r) => <li key={r.name}><div className="flex justify-between gap-3"><span className="min-w-0 truncate"><bdi>{r.name}</bdi>{r.note && <span className="text-soft"> {r.note}</span>}</span><strong className="shrink-0">{format(r.value)}</strong></div><div aria-hidden className="mt-1 h-1.5 rounded-full bg-brand/10"><div className="h-full rounded-full bg-brand/85" style={{ width: `${Math.max(0, (r.value / top) * 100)}%` }} /></div></li>)}
        </ul>
      )}
    </section>
  );
}

export function ReportsPage() {
  const { t, money } = useI18n();
  const { base, business } = useWorkspace();
  const r = useRange('week');
  const q = useQuery({ queryKey: ['reports', business.id, r.query], enabled: r.valid, queryFn: () => api<Report>(`${base}/reports?${r.query}`) });
  const d = q.data;
  const m = (n: number) => money(n, business.currency);
  const visits = d ? Object.values(d.statuses).reduce((a, b) => a + b, 0) : 0;
  const share = (n: number) => (visits ? `${Math.round((n / visits) * 100)}%` : '–');
  return (
    <>
      <MoneyTabs />
      {r.picker}
      <Problem error={q.error} retry={() => q.refetch()} />
      {!d ? !q.error && <Loading /> : (
        <div className="grid gap-9">
          <dl className="glass grid grid-cols-2 gap-x-6 gap-y-5 rounded-[1.75rem] px-6 py-5 lg:grid-cols-4">
            {([['rep.received', m(d.receivedMinor)], ['rep.sales', m(d.salesMinor)], ['rep.commission', m(d.commissionMinor)], ['rep.customers', String(d.customers.total)]] as const).map(([k, v]) => <div key={k}><dt className="text-soft">{t(k)}</dt><dd className="text-3xl font-semibold tracking-tight">{v}</dd></div>)}
          </dl>
          <p className="-mt-5 text-soft">{t('rep.note')}</p>
          {r.from !== r.to && d.days.some((x) => x.netMinor) && <DayBars days={d.days} from={r.from} to={r.to} currency={d.currency} />}
          <div className="grid gap-9 lg:grid-cols-2">
            <Ranked title={t('rep.byService')} rows={d.services.map((s) => ({ name: s.name, value: s.salesMinor, note: `× ${s.count}` }))} format={m} />
            <Ranked title={t('rep.byStaff')} rows={d.staff.map((s) => ({ name: s.name, value: s.salesMinor, note: `× ${s.count}` }))} format={m} />
          </div>
          <More label={t('rep.more')}>
          <div className="grid gap-9 lg:grid-cols-2">
            <Ranked title={t('rep.byMethod')} rows={d.methods.map((x) => ({ name: t(`method.${x.method}`), value: x.netMinor }))} format={m} />
            <section>
              <h2 className="mb-3 text-xl">{t('rep.visits')}</h2>
              <dl className="pane divide-y divide-rule px-5">
                {([['rep.booked', String(visits)], ['rep.completed', String(d.statuses.COMPLETED ?? 0)], ['rep.cancelled', `${d.statuses.CANCELLED ?? 0} (${share(d.statuses.CANCELLED ?? 0)})`], ['rep.noShow', `${d.statuses.NO_SHOW ?? 0} (${share(d.statuses.NO_SHOW ?? 0)})`], ['rep.returning', d.customers.total ? `${d.customers.returning} / ${d.customers.total}` : '–']] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-2.5"><dt>{t(k)}</dt><dd className="font-semibold"><Ltr>{v}</Ltr></dd></div>)}
              </dl>
            </section>
          </div>
          <section className="mt-9">
            <h2 className="mb-3 text-xl">{t('rep.download')}</h2>
            <div className="flex flex-wrap gap-2">{(['payments', 'appointments', 'commission'] as const).map((x) => <a key={x} download href={`/api/v1${base}/reports/export?${r.query}&type=${x}`} className="inline-flex min-h-11 items-center rounded-full border border-white bg-white/65 px-5 font-semibold shadow-[inset_0_0_0_1px_rgb(var(--line)/0.12)] hover:bg-white">{t(`rep.csv.${x}`)}</a>)}<Button look="quiet" onClick={() => print()}>{t('rep.print')}</Button></div>
          </section>
          </More>
        </div>
      )}
    </>
  );
}

// ---------- Receipt ----------

interface Receipt extends MoneySummary { salon: { name: string; phone: string; timezone: string; address: string }; reference: string; startsAt: string; currency: string; services: { name: string; staff: string; priceMinor: number }[]; payments: { method: PaymentMethod; amountMinor: number; at: string; refundedMinor: number }[] }

export function ReceiptPage() {
  const { t, money, dateTime } = useI18n();
  const token = useFragment();
  const q = useQuery({ queryKey: ['receipt', token], enabled: !!token, queryFn: () => api<Receipt>(`/public/receipts/${token}`) });
  if (token === '' || (q.error instanceof ApiError && q.error.status === 404)) return <Focused title={t('pay.receiptMissing')}>{null}</Focused>;
  const r = q.data;
  if (!r) return <Focused title={t('pay.receipt')}>{q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />}</Focused>;
  const line = (label: React.ReactNode, n: number, strong = false, minus = false) => <div className={cx('flex justify-between gap-4 py-1.5', strong && 'text-lg font-semibold')}><span>{label}</span><Ltr>{minus && '−'}{money(n, r.currency)}</Ltr></div>;
  return (
    <Focused title={r.salon.name} lead={<><bdi>{r.salon.address}</bdi> <Ltr>{r.salon.phone}</Ltr></>}>
      <p className="mb-4 flex flex-wrap justify-between gap-2 text-soft"><span>{t('pay.receipt')} <Ltr>{r.reference}</Ltr></span><span>{dateTime(r.startsAt, r.salon.timezone)}</span></p>
      <div className="border-y border-rule py-2">{r.services.map((s, i) => <div key={i}>{line(<><bdi>{s.name}</bdi> <span className="text-soft"><Names list={[s.staff]} /></span></>, s.priceMinor)}</div>)}</div>
      <div className="py-2">{r.discountMinor > 0 && line(t('pay.discount'), r.discountMinor, false, true)}{line(t('appt.total'), r.dueMinor, true)}</div>
      <div className="border-t border-rule py-2">{r.payments.map((p, i) => <div key={i}>{line(<>{t(`method.${p.method}`)} <span className="text-soft">{dateTime(p.at, r.salon.timezone)}</span></>, p.amountMinor)}{p.refundedMinor > 0 && line(t('pay.refunded'), p.refundedMinor, false, true)}</div>)}{r.balanceMinor > 0 && line(t('pay.balance'), r.balanceMinor, true)}</div>
      <Button look="quiet" className="mt-4 print:hidden" onClick={() => print()}>{t('rep.print')}</Button>
    </Focused>
  );
}
