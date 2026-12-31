import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { subscriptionAccess } from '@salon/contracts';
import { codeAt, matchStep, STEP_MS } from '../src/admin/totp';
import { SandboxProvider } from '../src/billing/providers';
import { Harness } from './harness';

const h = new Harness();
const START = '2027-01-01T10:00:00.000Z';
let admin: { token: string; secret: string };
let plans: { month: string; year: string; tiny: string };
const PASSWORD = 'a long admin password';

const asAdmin = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: unknown, token = admin.token) => h.call(method, `/admin${path}`, body, { token }).set('x-client', 'test');
/** The next unused code: codes work once, so move the clock when needed. */
const login = (email: string, secret: string, at: number) => h.call('post', '/admin/auth/login', { email, password: PASSWORD, code: codeAt(secret, Math.floor(at / STEP_MS)) }).set('x-client', 'test');

beforeAll(async () => {
  await h.start();
  h.clock.set(START);
  await h.db.adminSession.deleteMany();
  await h.db.platformAdmin.deleteMany();
  const setup = (token: string) => h.call('post', '/admin/auth/setup', { token, name: 'Root', email: 'root@example.com', password: PASSWORD });
  await setup('wrong-token-wrong-token-wrong').expect(403);
  const all = await Promise.all([setup('test-setup-token-test-setup-token'), setup('test-setup-token-test-setup-token')]);
  expect(all.map((r) => r.status).sort()).toEqual([201, 403]);
  const { secret } = all.find((r) => r.status === 201)!.body;
  const { body } = await login('root@example.com', secret, Date.parse(START)).expect(200);
  // Long-lived for these tests, which jump months ahead.
  await h.db.adminSession.updateMany({ data: { expiresAt: new Date('2040-01-01') } });
  admin = { token: body.token, secret };

  const make = async (name: string, limits: object, prices: [string, number][]) => {
    const { body: p } = await asAdmin('post', '/plans', { name, status: 'ACTIVE' }).expect(201);
    const ids: string[] = [];
    for (const [interval, priceMinor] of prices) ids.push((await asAdmin('post', `/plans/${p.id}/versions`, { interval, currency: 'PKR', priceMinor, maxStaff: null, maxBookingsMonth: null, ...limits }).expect(201)).body.id);
    return ids;
  };
  const [month, year] = await make('Standard', {}, [['MONTH', 300000], ['YEAR', 3000000]]);
  const [tiny] = await make('Tiny', { maxStaff: 1, maxBookingsMonth: 2 }, [['MONTH', 100000]]);
  plans = { month: month!, year: year!, tiny: tiny! };
});
afterAll(() => h.stop());
beforeEach(() => h.clock.set(START));
afterEach(() => h.clock.set(null));

type Salon = Awaited<ReturnType<Harness['salon']>>;
/** These tests jump months ahead, further than a sign-in lasts. */
const salon = async (o?: Parameters<Harness['salon']>[0]) => {
  const s = await h.salon(o);
  await h.db.session.updateMany({ data: { expiresAt: new Date('2040-01-01') } });
  return s;
};
const sub = async (s: Salon) => (await h.call('get', `${s.w}/subscription`, undefined, { token: s.token }).expect(200)).body;
const checkout = (s: Salon, planVersionId: string, provider = 'sandbox') => h.call('post', `${s.w}/subscription/checkout`, { planVersionId, provider }, { token: s.token });
const settle = (s: Salon, invoiceId: string, outcome = 'pay') => h.call('post', `${s.w}/subscription/sandbox`, { invoiceId, outcome }, { token: s.token });
const buy = async (s: Salon, plan: string, outcome = 'pay') => {
  const { body } = await checkout(s, plan).expect(201);
  await settle(s, body.invoice.id, outcome).expect(204);
  return body.invoice.id as string;
};
const daily = () => h.call('get', '/internal/daily', undefined, { token: 'test-cron-secret' }).expect(200);
const works = async (s: Salon) => (await h.call('get', `${s.w}/customers`, undefined, { token: s.token })).status;

describe('subscription', () => {
  it('reads access from dates alone', () => {
    const at = (d: string) => new Date(d);
    const s = { status: 'ACTIVE' as const, currentPeriodEnd: at('2027-02-01'), graceEndsAt: at('2027-02-08'), cancelAtPeriodEnd: false };
    expect(subscriptionAccess(s, at('2027-01-31T23:59:59.999Z'))).toBe('active');
    expect(subscriptionAccess(s, at('2027-02-01'))).toBe('grace_period');
    expect(subscriptionAccess(s, at('2027-02-08'))).toBe('expired');
    expect(subscriptionAccess({ ...s, cancelAtPeriodEnd: true }, at('2027-02-01'))).toBe('cancelled');
  });
  it('adds paid time after the trial, monthly and yearly', async () => {
    const [m, y] = [await salon(), await salon()];
    await buy(m, plans.month);
    expect(await sub(m)).toMatchObject({ access: { state: 'active' }, subscription: { currentPeriodEnd: '2027-02-08T10:00:00.000Z' }, invoices: [{ status: 'PAID', amountMinor: 300000, periodStart: '2027-01-08T10:00:00.000Z' }] });
    await buy(y, plans.year);
    expect((await sub(y)).subscription.currentPeriodEnd).toBe('2028-01-08T10:00:00.000Z');
  });
  it('reopens an expired salon as soon as it pays', async () => {
    const s = await salon();
    h.clock.set('2027-01-20T10:00:00Z');
    expect(await works(s)).toBe(402);
    await buy(s, plans.month);
    expect(await works(s)).toBe(200);
    expect((await sub(s)).subscription.currentPeriodEnd).toBe('2027-02-20T10:00:00.000Z');
  });
  it('renews by itself every month, once, however often the job runs', async () => {
    const s = await salon();
    await buy(s, plans.month);
    h.clock.set('2027-02-03T10:00:00Z'); // five days before: invoice only
    await daily();
    expect((await sub(s)).invoices.map((i: { status: string }) => i.status)).toEqual(['OPEN', 'PAID']);
    h.clock.set('2027-02-08T09:00:00Z');
    await Promise.all([daily(), daily()]);
    await daily();
    const after = await sub(s);
    expect(after.subscription.currentPeriodEnd).toBe('2027-03-08T10:00:00.000Z');
    expect(after.invoices).toHaveLength(2);
  });
  it('does not bill early when a second run works from an outdated list', async () => {
    const s = await salon();
    await buy(s, plans.month);
    h.clock.set('2027-02-08T09:00:00Z');
    // The second run made its list before the first one renewed the plan.
    const list = h.db.subscription.findMany.bind(h.db.subscription);
    const stale = await list({ where: { businessId: s.id }, select: { businessId: true } });
    await daily();
    const spy = vi.spyOn(h.db.subscription, 'findMany').mockResolvedValueOnce(stale as never);
    await daily();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect((await sub(s)).invoices.map((i: { status: string }) => i.status)).toEqual(['PAID', 'PAID']);
  });
  it('goes from failed payment to grace to closed, and keeps data throughout', async () => {
    const s = await salon();
    await s.customer();
    await buy(s, plans.month, 'pay_then_fail');
    h.clock.set('2027-02-08T09:00:00Z');
    await daily();
    h.clock.set('2027-02-09T10:00:00Z');
    await daily();
    expect((await sub(s)).access.state).toBe('past_due');
    expect(await works(s)).toBe(200);
    h.clock.set('2027-02-15T10:00:00Z'); // seven days of grace are over, before any job runs
    expect(await works(s)).toBe(402);
    await daily();
    expect(await sub(s)).toMatchObject({ access: { state: 'expired' }, subscription: { status: 'EXPIRED' } });
    expect((await h.call('get', `${s.w}/export`, undefined, { token: s.token }).expect(200)).body.customers).toHaveLength(1);
    const mails = h.mail.filter((m) => m.to === s.email).map((m) => m.subject).join('|');
    expect(mails).toMatch(/Payment failed/);
    expect(mails).toMatch(/has ended/);
    await buy(s, plans.month);
    expect(await works(s)).toBe(200);
  });
  it('cancels at the end of paid time, can be undone, and then does not renew', async () => {
    const s = await salon();
    const cancel = (c: boolean) => h.call('post', `${s.w}/subscription/cancel`, { cancel: c }, { token: s.token });
    await cancel(true).expect(409);
    await buy(s, plans.month);
    await cancel(true).expect(204);
    await cancel(false).expect(204);
    await cancel(true).expect(204);
    h.clock.set('2027-02-08T09:00:00Z');
    await daily();
    expect(await works(s)).toBe(200);
    h.clock.set('2027-02-08T10:00:00Z');
    expect((await h.call('get', `${s.w}/customers`, undefined, { token: s.token })).body.error.code).toBe('SUBSCRIPTION_ENDED');
    await daily();
    expect((await sub(s)).invoices).toHaveLength(1);
  });
  it('keeps one invoice open, and a declined payment changes nothing', async () => {
    const s = await salon();
    const first = (await checkout(s, plans.month).expect(201)).body.invoice.id;
    const second = (await checkout(s, plans.year).expect(201)).body.invoice.id;
    await settle(s, second, 'decline').expect(204);
    expect(await sub(s)).toMatchObject({ access: { state: 'trialing' }, subscription: null, invoices: [{ id: second, status: 'OPEN' }] });
    await settle(s, second).expect(204);
    await settle(s, second).expect(204); // pressed twice
    expect((await sub(s)).subscription.currentPeriodEnd).toBe('2028-01-08T10:00:00.000Z');
    expect((await h.db.invoice.findUniqueOrThrow({ where: { id: first } })).status).toBe('VOID');
  });
  it('applies plan limits to staff and bookings', async () => {
    const s = await salon({ staff: 1 });
    await buy(s, plans.tiny);
    const t = { token: s.token };
    expect((await h.call('post', `${s.w}/staff`, { name: 'Second' }, t).expect(409)).body.error).toMatchObject({ code: 'PLAN_LIMIT_STAFF', details: { max: 1 } });
    const book = async (startsAt: string) => h.call('post', `${s.w}/appointments`, { customerId: await s.customer(), services: [{ serviceId: s.serviceId }], startsAt }, t);
    expect((await book('2027-01-04T05:00:00Z')).status).toBe(201);
    expect((await book('2027-01-04T06:00:00Z')).status).toBe(201);
    expect((await book('2027-01-04T07:00:00Z')).body.error.code).toBe('PLAN_LIMIT_BOOKINGS');
    const guest = await h.call('post', `/public/salons/${s.slug}/bookings`, { services: [{ serviceId: s.serviceId }], startsAt: '2027-01-04T08:00:00Z', name: 'Sara', phone: '0333 7654321' }, { key: 'g' });
    expect(guest.body.error.code).toBe('BOOKING_CLOSED');
  });
  it('is out of reach for tenant code and for staff', async () => {
    const s = await salon();
    await buy(s, plans.month);
    await expect(h.db.tenant(s.id, (tx) => tx.subscription.updateMany({ data: { currentPeriodEnd: new Date('2099-01-01') } }))).rejects.toThrow(/denied/);
    await expect(h.db.tenant(s.id, (tx) => tx.invoice.updateMany({ data: { amountMinor: 0 } }))).rejects.toThrow(/denied/);
    expect(await h.db.tenant((await salon()).id, (tx) => tx.invoice.count())).toBe(0);
    const desk = await h.member(s, 'RECEPTIONIST');
    await h.call('get', `${s.w}/subscription`, undefined, { token: desk.token }).expect(403);
    await h.call('get', '/admin/overview', undefined, { token: s.token }).expect(401);
  });
});

describe('webhooks', () => {
  const signer = new SandboxProvider(`sandbox:${'test-secret-test-secret-test-secret-0000'}`);
  const post = (body: string, signature: string) => request(h.app.getHttpServer()).post('/api/v1/webhooks/sandbox').set('content-type', 'application/json').set('x-sandbox-signature', signature).send(body);

  it('accepts a signed event once and ignores replays', async () => {
    const s = await salon();
    const { invoice } = (await checkout(s, plans.month).expect(201)).body;
    const body = JSON.stringify(signer.event(invoice, 'payment.succeeded', 'paid'));
    for (let i = 0; i < 3; i++) await post(body, signer.sign(body)).expect(200);
    expect((await sub(s)).subscription.currentPeriodEnd).toBe('2027-02-08T10:00:00.000Z');
  });
  it('refuses forged, altered, old and mismatched events', async () => {
    const s = await salon();
    const { invoice } = (await checkout(s, plans.year).expect(201)).body;
    const event = signer.event(invoice, 'payment.succeeded', 'paid');
    const body = JSON.stringify(event);
    await post(body, 't=1,v1=00').expect(400);
    await post(body.replace('3000000', '1'), signer.sign(body)).expect(400);
    await post(body, signer.sign(body, Date.now() - 10 * 60_000)).expect(400);
    await post(body, new SandboxProvider('another secret').sign(body)).expect(400);
    const cheap = JSON.stringify({ ...event, amountMinor: 1 });
    expect((await post(cheap, signer.sign(cheap)).expect(400)).body.error.code).toBe('AMOUNT_MISMATCH');
    await request(h.app.getHttpServer()).post('/api/v1/webhooks/manual').send({}).expect(400);
    expect((await sub(s)).subscription).toBeNull();
    // The refused message must not block the real one.
    await post(body, signer.sign(body)).expect(200);
    expect((await sub(s)).access.state).toBe('active');
  });
});

describe('platform admin', () => {
  it('follows the published test vectors for authenticator codes', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(codeAt(secret, 1)).toBe('287082');
    expect(codeAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(matchStep(secret, '287082', new Date(59_000))).toBe(1);
    expect(matchStep(secret, '287082', new Date(159_000))).toBeNull();
  });
  it('needs the password and a fresh code', async () => {
    const at = Date.parse('2027-01-02T10:00:00Z');
    h.clock.set(new Date(at));
    const bad = (body: object) => h.call('post', '/admin/auth/login', { email: 'root@example.com', password: PASSWORD, code: '000000', ...body });
    await bad({}).expect(401);
    await login('root@example.com', admin.secret, at).expect(200);
    await login('root@example.com', admin.secret, at).expect(401); // the same code again
    expect(JSON.stringify(await h.db.platformAdmin.findMany())).not.toContain(admin.secret);
  });
  it('limits each role to its job', async () => {
    const add = async (role: string, minute: number) => {
      const email = `${role.toLowerCase()}@example.com`;
      const { body } = await asAdmin('post', '/admins', { name: role, email, password: PASSWORD, role }).expect(201);
      const at = Date.parse(START) + minute * 60_000;
      h.clock.set(new Date(at));
      return (await login(email, body.secret, at).expect(200)).body.token as string;
    };
    const [ops, finance, support] = [await add('OPERATIONS', 1), await add('FINANCE', 2), await add('SUPPORT', 3)];
    const s = await salon();
    const extend = { action: 'extend_trial', days: 3, reason: 'Onboarding help' };
    const { invoice } = (await checkout(s, plans.month, 'manual').expect(201)).body;
    const paid = { action: 'mark_paid', paymentRef: 'HBL-1', reason: 'Seen in bank' };
    for (const t of [finance, support]) await asAdmin('post', `/businesses/${s.id}/actions`, extend, t).expect(403);
    for (const t of [ops, support]) await asAdmin('post', `/invoices/${invoice.id}/actions`, paid, t).expect(403);
    for (const t of [ops, finance, support]) await asAdmin('get', '/admins', undefined, t).expect(403);
    await asAdmin('post', `/businesses/${s.id}/actions`, extend, ops).expect(204);
    await asAdmin('post', `/invoices/${invoice.id}/actions`, paid, finance).expect(204);
    await asAdmin('post', `/businesses/${s.id}/notes`, { body: 'Called the owner' }, support).expect(201);
    const { body } = await asAdmin('get', `/businesses/${s.id}`, undefined, support).expect(200);
    expect(body.audit.map((a: { action: string }) => a.action)).toEqual(['invoice.mark_paid', 'trial.extended']);
    expect(JSON.stringify(body)).not.toMatch(/passwordHash|tokenHash/);
    await asAdmin('patch', `/admins/${(await h.db.platformAdmin.findUniqueOrThrow({ where: { email: 'support@example.com' } })).id}`, { role: 'SUPPORT', active: false, reason: 'Left the team' }).expect(204);
    await asAdmin('get', '/overview', undefined, support).expect(401);
    const root = await h.db.platformAdmin.findUniqueOrThrow({ where: { email: 'root@example.com' } });
    expect((await asAdmin('patch', `/admins/${root.id}`, { role: 'SUPPORT', active: true, reason: 'Mistake' }).expect(409)).body.error.code).toBe('LAST_ADMIN');
  });
  it('confirms bank payments, refunds them, and ends access', async () => {
    const s = await salon();
    h.clock.set('2027-01-20T10:00:00Z');
    const { invoice, step } = (await checkout(s, plans.month, 'manual').expect(201)).body;
    expect(step).toEqual({ type: 'instructions' });
    expect(await works(s)).toBe(402);
    const act = (body: object) => asAdmin('post', `/invoices/${invoice.id}/actions`, { reason: 'Checked', ...body });
    await act({ action: 'mark_paid', paymentRef: 'HBL-77' }).expect(204);
    await act({ action: 'mark_paid', paymentRef: 'HBL-77' }).expect(409);
    expect(await works(s)).toBe(200);
    await act({ action: 'refund' }).expect(204);
    expect(await works(s)).toBe(402);
    expect((await sub(s)).invoices).toMatchObject([{ status: 'REFUNDED', paymentRef: 'HBL-77' }]);
  });
  it('gives back only the refunded period when more was paid ahead', async () => {
    const s = await salon();
    await buy(s, plans.month);
    const second = await buy(s, plans.month);
    expect((await sub(s)).subscription.currentPeriodEnd).toBe('2027-03-08T10:00:00.000Z');
    await asAdmin('post', `/invoices/${second}/actions`, { action: 'refund', reason: 'Paid twice' }).expect(204);
    expect(await sub(s)).toMatchObject({ access: { state: 'active' }, subscription: { currentPeriodEnd: '2027-02-08T10:00:00.000Z' } });
  });
  it('suspends, reactivates, extends a trial and changes plan with evidence', async () => {
    const s = await salon();
    const act = (body: object) => asAdmin('post', `/businesses/${s.id}/actions`, body);
    await act({ action: 'suspend' }).expect(400);
    await act({ action: 'suspend', reason: 'Abuse report' }).expect(204);
    expect((await h.call('get', `${s.w}/customers`, undefined, { token: s.token }).expect(402)).body.error.code).toBe('SUSPENDED');
    await h.call('get', `${s.w}/export`, undefined, { token: s.token }).expect(200);
    await act({ action: 'reactivate', reason: 'Resolved' }).expect(204);
    h.clock.set('2027-01-20T10:00:00Z');
    expect(await works(s)).toBe(402);
    await act({ action: 'extend_trial', days: 5, reason: 'Was ill' }).expect(204);
    expect((await sub(s)).access.trial.expiresAt).toBe('2027-01-25T10:00:00.000Z');
    expect((await h.db.trial.findUniqueOrThrow({ where: { businessId: s.id } })).expiresAt.toISOString()).toBe('2027-01-08T10:00:00.000Z');
    await act({ action: 'change_plan', planVersionId: plans.tiny, reason: 'Asked' }).expect(409);
    await buy(s, plans.month);
    await act({ action: 'change_plan', planVersionId: plans.tiny, reason: 'Asked by phone' }).expect(204);
    expect((await sub(s)).subscription.planVersion.id).toBe(plans.tiny);
    const log = await h.db.auditLog.findMany({ where: { businessId: s.id, channel: 'admin' } });
    expect(log).toHaveLength(4);
    expect(log.every((l) => l.reason && l.actorId)).toBe(true);
  });
  it('keeps the agreed price for existing subscribers when a price changes', async () => {
    const plan = (await asAdmin('post', '/plans', { name: 'Growing', status: 'ACTIVE' }).expect(201)).body;
    const price = (priceMinor: number) => asAdmin('post', `/plans/${plan.id}/versions`, { interval: 'MONTH', currency: 'PKR', priceMinor, maxStaff: null, maxBookingsMonth: null }).expect(201);
    const old = (await price(200000)).body.id;
    const s = await salon();
    await buy(s, old);
    await price(900000);
    await checkout(s, old).expect(404);
    h.clock.set('2027-02-08T09:00:00Z');
    await daily();
    expect((await sub(s)).invoices[0]).toMatchObject({ amountMinor: 200000, status: 'PAID' });
    await expect(h.db.planVersion.update({ where: { id: old }, data: { priceMinor: 1 } })).rejects.toThrow(/fixed/);
  });
  it('adds up the platform, without mixing currencies', async () => {
    const { body } = await asAdmin('get', '/overview').expect(200);
    expect(body.paying).toBeGreaterThan(0);
    expect(body.recurring.every((r: { mrrMinor: number; arrMinor: number }) => r.arrMinor > r.mrrMinor)).toBe(true);
    const list = await asAdmin('get', '/businesses?q=salon-').expect(200);
    expect(list.body.items[0]).toHaveProperty('access.state');
    await asAdmin('get', '/audit').expect(200);
  });
  it('reminds owners before and after a trial ends, once each', async () => {
    const s = await salon();
    const subjects = () => h.mail.filter((m) => m.to === s.email && /trial/.test(m.subject)).map((m) => m.subject);
    for (const d of ['2027-01-04T09:00:00Z', '2027-01-05T11:00:00Z', '2027-01-06T11:00:00Z', '2027-01-07T11:00:00Z', '2027-01-07T12:00:00Z', '2027-01-08T11:00:00Z', '2027-01-09T11:00:00Z']) {
      h.clock.set(d);
      await daily();
    }
    expect(subjects().map((x) => (/ended/.test(x) ? 'ended' : 'soon'))).toEqual(['soon', 'soon', 'ended']);
  });
});
