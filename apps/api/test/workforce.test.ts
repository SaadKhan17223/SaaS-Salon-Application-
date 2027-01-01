import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { commissionAmount, commissionToReverse, findCommissionRule } from '@salon/contracts';
import { estimateQueue, type Part, type Person } from '../src/scheduling/availability';
import { Harness } from './harness';

const h = new Harness();
beforeAll(() => h.start());
afterAll(() => h.stop());
// Monday 10:00 in Karachi.
beforeEach(() => h.clock.set('2027-01-11T05:00:00Z'));
afterEach(() => h.clock.set(null));
type Salon = Awaited<ReturnType<Harness['salon']>>;

describe('queue estimates', () => {
  const M = 60_000;
  const cut: Part = { serviceId: 'x', durationMin: 30, bufferMin: 0 };
  const person = (staffId: string, busy: Person['busy'] = []): Person => ({ staffId, offers: new Set('x'), work: [{ start: 0, end: 120 * M }], busy });
  const minutes = (r: (number | null)[]) => r.map((x) => (x === null ? null : x / M));

  it('shares the line between everyone who is free', () => {
    expect(minutes(estimateQueue(0, [[cut], [cut], [cut]], [person('a'), person('b')]))).toEqual([0, 0, 30]);
  });
  it('waits for a current service and for a named person', () => {
    const people = [person('a', [{ start: 0, end: 20 * M }]), person('b', [{ start: 0, end: 60 * M }])];
    expect(minutes(estimateQueue(0, [[cut], [{ ...cut, staffId: 'b' }]], people))).toEqual([20, 60]);
  });
  it('says when it no longer fits today', () => {
    expect(minutes(estimateQueue(100 * M, [[cut]], [person('a')]))).toEqual([null]);
  });
});

describe('commission maths', () => {
  const rule = (staffId: string | null, serviceId: string | null, value: number, kind: 'PERCENT' | 'FIXED' = 'PERCENT') => ({ staffId, serviceId, kind, value });
  it('uses service and staff, then staff, then the salon default', () => {
    const rules = [rule(null, null, 1000), rule('a', null, 2000), rule('a', 'cut', 3000)];
    expect(findCommissionRule(rules, 'a', 'cut')).toMatchObject({ level: 'SERVICE_AND_STAFF', rule: { value: 3000 } });
    expect(findCommissionRule(rules, 'a', 'colour')).toMatchObject({ level: 'STAFF' });
    expect(findCommissionRule(rules, 'b', 'cut')).toMatchObject({ level: 'BUSINESS' });
    expect(findCommissionRule([], 'b', 'cut')).toBeNull();
  });
  it('rounds to whole minor units and never uses floats', () => {
    expect(commissionAmount(rule(null, null, 4000), 150000)).toBe(60000);
    expect(commissionAmount(rule(null, null, 3333), 100)).toBe(33);
    expect(commissionAmount(rule(null, null, 5000), 101)).toBe(51);
    expect(commissionAmount(rule(null, null, 700, 'FIXED'), 1)).toBe(700);
  });
  it('takes commission back in proportion to a refund, and no more than was earned', () => {
    expect(commissionToReverse(600, 1500, 750)).toBe(300);
    expect(commissionToReverse(600, 1500, 9999)).toBe(600);
    expect(commissionToReverse(700, 0, 100)).toBe(0);
  });
});

const add = async (s: Salon, over: Record<string, unknown> = {}) =>
  h.call('post', `${s.w}/queue`, { customerId: await s.customer(), services: [{ serviceId: s.serviceId }], ...over }, { token: s.token });
const board = async (s: Salon, token = s.token) => (await h.call('get', `${s.w}/queue`, undefined, { token }).expect(200)).body;
const act = (s: Salon, id: string, body: object, token = s.token) => h.call('post', `${s.w}/queue/${id}`, body, { token });

describe('live queue', () => {
  it('gives numbers in order even when several people arrive at once', async () => {
    const s = await h.salon();
    const all = await Promise.all(Array.from({ length: 8 }, () => add(s)));
    expect(all.map((r) => r.body.number).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await board(s)).map((e: { estimatedStart: string | null }) => e.estimatedStart?.slice(11, 16) ?? null)).toEqual(['05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00', null]);
  });
  it('restarts numbers on the next local day', async () => {
    const s = await h.salon();
    await add(s);
    h.clock.set('2027-01-11T19:30:00Z'); // 00:30 on Tuesday in Karachi, still Monday in UTC
    expect((await add(s)).body.number).toBe(1);
    expect(await board(s)).toHaveLength(1);
  });
  it('starts, finishes, pays commission once and updates the line', async () => {
    const s = await h.salon();
    const t = { token: s.token };
    await h.call('put', `${s.w}/commission/rules`, { staffId: null, serviceId: null, kind: 'PERCENT', value: 4000 }, t).expect(200);
    const [a, b] = [(await add(s)).body, (await add(s)).body];
    await act(s, a.id, { action: 'start' }).expect(204);
    let rows = await board(s);
    expect(rows[0]).toMatchObject({ number: 1, status: 'IN_SERVICE', appointment: { status: 'IN_PROGRESS' } });
    expect(rows[1]).toMatchObject({ number: 2, ahead: 0, estimatedStart: '2027-01-11T06:00:00.000Z' });
    expect((await act(s, b.id, { action: 'start' }).expect(409)).body.error.code).toBe('NOBODY_FREE');
    expect((await act(s, a.id, { action: 'start' }).expect(409)).body.error.code).toBe('CHANGED_ELSEWHERE');

    const done = () => h.call('post', `${s.w}/appointments/${rows[0].appointment.id}/status`, { status: 'COMPLETED' }, t);
    const results = await Promise.all([done(), done(), done()]);
    expect(results.filter((r) => r.status === 204)).toHaveLength(1);
    // Finished but not paid: nothing is earned yet.
    expect(await h.db.commissionEntry.count({ where: { businessId: s.id } })).toBe(0);
    await h.pay(s, rows[0].appointment.id).then((r) => expect(r.status).toBe(204));
    expect(await h.db.commissionEntry.findMany({ where: { businessId: s.id } })).toMatchObject([{ type: 'EARNED', amountMinor: 60000, basis: 'BEFORE_DISCOUNT', basisMinor: 150000, ruleLevel: 'BUSINESS' }]);
    rows = await board(s);
    expect(rows.map((r: { number: number; status: string }) => [r.number, r.status])).toEqual([[2, 'WAITING'], [1, 'COMPLETED']]);
    await act(s, b.id, { action: 'start' }).expect(204);
  });
  it('starts one entry once when two people press together', async () => {
    const s = await h.salon({ staff: 3 });
    const { id } = (await add(s)).body;
    const all = await Promise.all([1, 2, 3].map(() => act(s, id, { action: 'start' })));
    expect(all.filter((r) => r.status === 204)).toHaveLength(1);
    expect(await h.db.appointment.count({ where: { businessId: s.id } })).toBe(1);
  });
  it('pauses, moves to the front and removes with a recorded reason', async () => {
    const s = await h.salon();
    const [a, b] = [(await add(s)).body, (await add(s)).body];
    await act(s, b.id, { action: 'first' }).expect(400);
    await act(s, b.id, { action: 'first', reason: 'Elderly customer' }).expect(204);
    expect((await board(s)).map((r: { number: number }) => r.number)).toEqual([2, 1]);
    await act(s, b.id, { action: 'pause', reason: 'Stepped out' }).expect(204);
    expect((await board(s)).find((r: { number: number }) => r.number === 1)).toMatchObject({ ahead: 0 });
    await act(s, a.id, { action: 'remove', reason: 'Left the salon' }).expect(204);
    expect(await h.db.queueEvent.findMany({ where: { businessId: s.id, reason: { not: null } }, orderBy: { createdAt: 'asc' }, select: { reason: true } })).toEqual([{ reason: 'Elderly customer' }, { reason: 'Stepped out' }, { reason: 'Left the salon' }]);
    await expect(h.db.queueEvent.deleteMany({ where: { businessId: s.id } })).rejects.toThrow(/append-only/);
  });
  it('shows a customer only their own place, through a link that opens nothing else', async () => {
    const s = await h.salon();
    await add(s);
    const { token } = (await add(s)).body;
    const { body } = await h.call('get', `/public/queue/${token}`).expect(200);
    expect(body).toMatchObject({ number: 2, status: 'WAITING', ahead: 1 });
    expect(JSON.stringify(body)).not.toMatch(/Ayesha|\+92321/);
    await h.call('get', `/public/bookings/${token}`).expect(404);
    await h.call('get', `/public/queue/${token.slice(0, -2)}xx`).expect(404);
  });
  it('lets staff take their own customers only', async () => {
    const s = await h.salon({ staff: 2 });
    const [mine, theirs] = [(await add(s)).body, (await add(s, { services: [{ serviceId: s.serviceId, staffId: s.staffIds[1] }] })).body];
    const { token } = await h.member(s, 'STAFF', { staffId: s.staffIds[0] });
    expect((await board(s, token))[0].customer.phone).toBeUndefined();
    await act(s, theirs.id, { action: 'start' }, token).expect(403);
    await act(s, mine.id, { action: 'remove', reason: 'nope' }, token).expect(403);
    await act(s, mine.id, { action: 'start', staffId: s.staffIds[1] }, token).expect(204);
    expect((await h.db.appointmentService.findFirstOrThrow({ where: { businessId: s.id } })).staffId).toBe(s.staffIds[0]);
  });
  it('is closed to other salons', async () => {
    const [a, b] = [await h.salon(), await h.salon()];
    const { id } = (await add(b)).body;
    for (const p of ['/queue', '/live', '/commission?from=2027-01-01&to=2027-01-31', '/commission/rules', '/attendance?from=2027-01-01&to=2027-01-31']) await h.call('get', b.w + p, undefined, { token: a.token }).expect(404);
    await act(a, id, { action: 'remove', reason: 'intruder' }).expect(404);
  });
});

describe('live updates', () => {
  it('signals the right salon only, after the change is saved', async () => {
    const [a, b] = [await h.salon(), await h.salon()];
    if (!h.app.getHttpServer().listening) await h.app.listen(0);
    const { port } = h.app.getHttpServer().address();
    const open = async (s: Salon) => {
      const ctl = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/api/v1${s.w}/live`, { headers: { authorization: `Bearer ${s.token}` }, signal: ctl.signal });
      expect(res.headers.get('content-type')).toMatch(/event-stream/);
      const got: string[] = [];
      void (async () => {
        for await (const chunk of res.body!) got.push(Buffer.from(chunk).toString());
      })().catch(() => undefined);
      await expect.poll(() => got.join('')).toContain('ready');
      return { got, close: () => ctl.abort() };
    };
    const [la, lb] = [await open(a), await open(b)];
    await new Promise((r) => setTimeout(r, 300)); // the listener connects in the background
    await add(a);
    await expect.poll(() => la.got.join(''), { timeout: 5000 }).toContain('changed');
    expect(la.got.join('')).not.toMatch(/Ayesha/);
    expect(lb.got.join('')).not.toContain('changed');
    la.close();
    lb.close();
    await fetch(`http://127.0.0.1:${port}/api/v1${a.w}/live`).then((r) => expect(r.status).toBe(401));
  });
});

describe('commission', () => {
  const range = 'from=2027-01-11&to=2027-01-11';
  const finish = async (s: Salon, staffId = s.staffIds[0]) => {
    const { body } = await h.call('post', `${s.w}/walk-ins`, { customerId: await s.customer(), services: [{ serviceId: s.serviceId, staffId }] }, { token: s.token }).expect(201);
    for (const status of ['IN_PROGRESS', 'COMPLETED']) await h.call('post', `${s.w}/appointments/${body.id}/status`, { status }, { token: s.token }).expect(204);
    await h.pay(s, body.id).then((r) => expect(r.status).toBe(204));
  };
  it('keeps past amounts when a rule changes, and records corrections separately', async () => {
    const s = await h.salon();
    const t = { token: s.token };
    const set = (kind: string, value: number, staffId: string | null = null) => h.call('put', `${s.w}/commission/rules`, { staffId, serviceId: null, kind, value }, t);
    await finish(s); // no rule yet: nothing earned
    await set('PERCENT', 5000).expect(200);
    await finish(s);
    await set('FIXED', 20000, s.staffIds[0]).expect(200);
    await finish(s);
    await h.call('post', `${s.w}/commission/adjustments`, { staffId: s.staffIds[0], amountMinor: -5000, reason: 'Redone for free' }, t).expect(201);
    const { body } = await h.call('get', `${s.w}/commission?${range}`, undefined, t).expect(200);
    expect(body.staff).toMatchObject([{ services: 2, earnedMinor: 95000, adjustedMinor: -5000, totalMinor: 90000 }]);
    await expect(h.db.commissionEntry.updateMany({ where: { businessId: s.id }, data: { amountMinor: 1 } })).rejects.toThrow(/append-only/);
    expect((await h.db.auditLog.findMany({ where: { businessId: s.id, action: { startsWith: 'commission' } } })).map((x) => x.action).sort()).toEqual(['commission.adjusted', 'commission.rule_set', 'commission.rule_set']);
    await set('PERCENT', 10001).expect(400);
  });
  it('shows staff their own commission and nobody else’s', async () => {
    const s = await h.salon({ staff: 2 });
    await h.call('put', `${s.w}/commission/rules`, { staffId: null, serviceId: null, kind: 'PERCENT', value: 5000 }, { token: s.token }).expect(200);
    await finish(s, s.staffIds[0]);
    await finish(s, s.staffIds[1]);
    const { token } = await h.member(s, 'STAFF', { staffId: s.staffIds[0] });
    const { body } = await h.call('get', `${s.w}/commission?${range}`, undefined, { token }).expect(200);
    expect(body.staff.map((x: { id: string }) => x.id)).toEqual([s.staffIds[0]]);
    expect(body.entries).toHaveLength(1);
    await h.call('get', `${s.w}/commission/rules`, undefined, { token }).expect(403);
    const desk = await h.member(s, 'RECEPTIONIST');
    await h.call('get', `${s.w}/commission?${range}`, undefined, { token: desk.token }).expect(403);
  });
});

describe('attendance', () => {
  it('clocks in once, out once, and only for yourself unless you manage staff', async () => {
    const s = await h.salon({ staff: 2 });
    const { token } = await h.member(s, 'STAFF', { staffId: s.staffIds[0] });
    const clock = (body: object, tok = token) => h.call('post', `${s.w}/attendance`, body, { token: tok });
    const both = await Promise.all([clock({ action: 'in' }), clock({ action: 'in' })]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    await clock({ action: 'in', staffId: s.staffIds[1] }).expect(403);
    h.clock.set('2027-01-11T09:00:00Z');
    await clock({ action: 'out' }).expect(204);
    await clock({ action: 'out' }).expect(409);
    await clock({ action: 'in', staffId: s.staffIds[1] }, s.token).expect(204);
    const all = await h.call('get', `${s.w}/attendance?from=2027-01-11&to=2027-01-11`, undefined, { token: s.token }).expect(200);
    expect(all.body).toHaveLength(2);
    const own = await h.call('get', `${s.w}/attendance?from=2027-01-11&to=2027-01-11`, undefined, { token }).expect(200);
    expect(own.body).toMatchObject([{ clockIn: '2027-01-11T05:00:00.000Z', clockOut: '2027-01-11T09:00:00.000Z' }]);
  });
});

describe('demo', () => {
  it('shows codes and invitation links on screen only on a test site without email', async () => {
    h.clock.set(null);
    const owner = await h.salon();
    const as = { token: owner.token };
    const invite = (email: string) => h.call('post', `${owner.w}/invitations`, { email, role: 'RECEPTIONIST' }, as);
    const fresh = await h.user({ verify: false });
    const me = { token: fresh.token };
    const onScreen = () => h.call('post', '/auth/verify-email/on-screen', {}, me);
    // A real site: nothing is shown.
    await onScreen().expect(404);
    await invite('a@example.com').expect(204);
    process.env.DEMO_MODE = '1';
    try {
      // Email connected: switched off again, even in demo mode.
      process.env.MAIL_DRIVER = 'smtp';
      await onScreen().expect(404);
      await invite('b@example.com').expect(204);
      process.env.MAIL_DRIVER = 'console';
      const { body } = await onScreen().expect(200);
      await h.call('post', '/auth/verify-email', { code: body.code }, me).expect(204);
      await onScreen().expect(404); // already confirmed
      await h.call('post', '/auth/verify-email/on-screen', {}).expect(401); // only for the signed-in person
      const sent = await invite(fresh.email).expect(200);
      await h.call('post', '/invitations/accept', { token: sent.body.link.split('#')[1] }, me).expect(200);
      // Showing a reset link would hand anyone's account to whoever asks.
      expect((await h.call('post', '/auth/forgot-password', { email: fresh.email }).expect(503)).body.error.code).toBe('EMAIL_OFF');
    } finally {
      delete process.env.DEMO_MODE;
      delete process.env.MAIL_DRIVER;
    }
  });
  it('is off by default, and opens a filled salon when switched on', async () => {
    h.clock.set(null);
    await h.call('post', '/demo/session', {}).expect(404);
    process.env.DEMO_MODE = '1';
    try {
      const { body } = await h.call('post', '/demo/session', {}).expect(200);
      await h.call('post', '/demo/session', {}).expect(200);
      const roleOf = async (as: string) => {
        const r = await request(h.app.getHttpServer()).post('/api/v1/demo/session').set('x-client', 'mobile').send({ as }).expect(200);
        return (await h.call('get', '/auth/me', undefined, { token: r.body.token }).expect(200)).body;
      };
      const seen = [];
      for (const as of ['owner', 'reception', 'staff', 'barber']) seen.push((await roleOf(as)).user.email);
      expect(seen).toEqual(['owner@lahore.example', 'desk@lahore.example', 'staff@lahore.example', 'owner@london.example']);
      await h.call('post', '/demo/session', { as: 'admin' }).expect(400);
      const me = await h.call('get', '/auth/me', undefined, { token: body.token }).expect(200);
      const id = me.body.workspaces[0].id;
      expect((await h.call('get', `/w/${id}/queue`, undefined, { token: body.token }).expect(200)).body).toHaveLength(2);
      expect((await h.call('get', `/w/${id}/overview`, undefined, { token: body.token })).body.counts.COMPLETED).toBe(3);
    } finally {
      delete process.env.DEMO_MODE;
    }
  });
});
