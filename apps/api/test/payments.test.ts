import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allocate, summarize } from '@salon/contracts';
import { toCsv } from '../src/reports/csv';
import { Harness } from './harness';

const h = new Harness();
beforeAll(() => h.start());
afterAll(() => h.stop());
beforeEach(() => h.clock.set('2027-01-11T05:00:00Z')); // Monday 10:00 in Karachi
afterEach(() => h.clock.set(null));
type Salon = Awaited<ReturnType<Harness['salon']>>;

describe('money rules', () => {
  it('splits amounts so the parts always add up', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(999, [150000, 500000])).toEqual([231, 768]);
    expect(allocate(50, [0, 0])).toEqual([50, 0]);
    for (const n of [1, 7, 1001]) expect(allocate(n, [3, 5, 11]).reduce((a, b) => a + b)).toBe(n);
  });
  it('names the state of a bill', () => {
    const a = { priceMinor: 1000, discountMinor: 100 };
    expect(summarize(a, 0, 0).state).toBe('UNPAID');
    expect(summarize(a, 400, 0)).toMatchObject({ state: 'PARTIAL', balanceMinor: 500 });
    expect(summarize(a, 900, 0).state).toBe('PAID');
    expect(summarize(a, 900, 900).state).toBe('REFUNDED');
    expect(summarize({ priceMinor: 1000, discountMinor: 1000 }, 0, 0).state).toBe('PAID');
  });
  it('keeps names from running as spreadsheet formulas', () => {
    expect(toCsv([['=HYPERLINK("x")', '-5.00', '+92300', 'a,b']])).toBe('\uFEFF"\'=HYPERLINK(""x"")",-5.00,\'+92300,"a,b"\r\n');
  });
});

/** A finished visit: haircut 1,500 by the first person, colour 5,000 by the second. 40% commission. */
async function visit(s?: Salon) {
  const salon = s ?? (await h.salon({ staff: 2 }));
  const t = { token: salon.token };
  const { body: colour } = await h.call('post', `${salon.w}/services`, { name: `Colour ${Math.random()}`, durationMin: 60, priceMinor: 500000, staffIds: [salon.staffIds[1]] }, t).expect(201);
  await h.call('put', `${salon.w}/commission/rules`, { staffId: null, serviceId: null, kind: 'PERCENT', value: 4000 }, t).expect(200);
  const { body } = await h.call('post', `${salon.w}/walk-ins`, { customerId: await salon.customer(), services: [{ serviceId: salon.serviceId, staffId: salon.staffIds[0] }, { serviceId: colour.id }] }, t).expect(201);
  for (const status of ['IN_PROGRESS', 'COMPLETED']) await h.call('post', `${salon.w}/appointments/${body.id}/status`, { status }, t).expect(204);
  const money = async () => (await h.call('get', `${salon.w}/appointments/${body.id}/money`, undefined, t).expect(200)).body;
  const commission = async () => {
    const rows = await h.db.commissionEntry.findMany({ where: { businessId: salon.id, service: { appointmentId: body.id } }, orderBy: { createdAt: 'asc' } });
    return salon.staffIds.slice(0, 2).map((id) => rows.filter((r) => r.staffId === id).reduce((n, r) => n + r.amountMinor, 0));
  };
  const refund = (paymentId: string, amountMinor: number, key = Math.random().toString(36), token = salon.token) => h.call('post', `${salon.w}/payments/${paymentId}/refunds`, { amountMinor, reason: 'Not happy' }, { token, key });
  return { s: salon, t, id: body.id as string, money, commission, refund };
}

describe('payments', () => {
  it('takes a split payment, then pays commission once the bill is settled', async () => {
    const v = await visit();
    const pay = (payments: object[], key: string) => h.call('post', `${v.s.w}/appointments/${v.id}/payments`, { payments }, { ...v.t, key });
    await pay([{ method: 'CASH', amountMinor: 200000 }], 'a').expect(204);
    expect(await v.money()).toMatchObject({ state: 'PARTIAL', balanceMinor: 450000 });
    expect(await v.commission()).toEqual([0, 0]);
    await pay([{ method: 'CARD', amountMinor: 400000, reference: 'TX1' }, { method: 'JAZZCASH', amountMinor: 50000 }], 'b').expect(204);
    expect(await v.money()).toMatchObject({ state: 'PAID', balanceMinor: 0, payments: [{ method: 'CASH' }, { method: 'CARD', reference: 'TX1' }, { method: 'JAZZCASH' }] });
    expect(await v.commission()).toEqual([60000, 200000]);
  });
  it('never charges twice: retries, races and overpayment', async () => {
    const v = await visit();
    const pay = (amountMinor: number, key?: string) => h.call('post', `${v.s.w}/appointments/${v.id}/payments`, { payments: [{ method: 'CASH', amountMinor }] }, { ...v.t, key });
    expect((await pay(1).expect(400)).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await pay(650001, 'x').expect(409)).body.error.code).toBe('OVERPAID');
    const same = await Promise.all([pay(650000, 'k'), pay(650000, 'k'), pay(650000, 'k')]);
    expect(same.map((r) => r.status)).toEqual([204, 204, 204]);
    expect((await pay(1, 'k').expect(409)).body.error.code).toBe('IDEMPOTENCY_MISMATCH');
    expect((await v.money()).payments).toHaveLength(1);
    const w = await visit();
    const race = await Promise.all([1, 2, 3, 4].map((n) => h.call('post', `${w.s.w}/appointments/${w.id}/payments`, { payments: [{ method: 'CASH', amountMinor: 650000 }] }, { ...w.t, key: `r${n}` })));
    expect(race.filter((r) => r.status === 204)).toHaveLength(1);
    expect(await w.commission()).toEqual([60000, 200000]);
  });
  it('takes commission back in proportion to refunds, and returns it when paid again', async () => {
    const v = await visit();
    await h.pay(v.s, v.id).then((r) => expect(r.status).toBe(204));
    const [p] = (await v.money()).payments;
    await v.refund(p.id, 325000).expect(204); // half
    expect(await v.commission()).toEqual([30000, 100000]);
    await v.refund(p.id, 325000).expect(204);
    expect(await v.commission()).toEqual([0, 0]);
    expect((await v.refund(p.id, 1).expect(409)).body.error.code).toBe('REFUND_TOO_LARGE');
    expect((await v.money()).state).toBe('REFUNDED');
    await h.pay(v.s, v.id).then((r) => expect(r.status).toBe(204));
    expect(await v.commission()).toEqual([60000, 200000]);
    expect(await h.db.auditLog.count({ where: { businessId: v.s.id, action: 'payment.refunded' } })).toBe(2);
  });
  it('cannot refund more than was paid, even in a race or by direct database access', async () => {
    const v = await visit();
    await h.pay(v.s, v.id);
    const [p] = (await v.money()).payments;
    const all = await Promise.all(Array.from({ length: 5 }, () => v.refund(p.id, 400000)));
    expect(all.filter((r) => r.status === 204)).toHaveLength(1);
    await expect(h.db.refund.create({ data: { businessId: v.s.id, paymentId: p.id, amountMinor: 400000, reason: 'x', actorId: p.actorId, actorName: 'x' } })).rejects.toThrow(/refund_exceeds_payment/);
    await expect(h.db.salonPayment.update({ where: { id: p.id }, data: { amountMinor: 1 } })).rejects.toThrow(/append-only/);
  });
  it('shares a discount across services, for either commission basis', async () => {
    const v = await visit();
    const discount = (discountMinor: number) => h.call('put', `${v.s.w}/appointments/${v.id}/discount`, { discountMinor, reason: 'Loyal customer' }, v.t);
    await discount(650001).expect(400);
    await discount(65000).expect(204);
    await h.call('patch', v.s.w, { commissionBasis: 'AFTER_DISCOUNT' }, v.t).expect(204);
    await h.pay(v.s, v.id);
    expect(await v.money()).toMatchObject({ dueMinor: 585000, state: 'PAID' });
    expect(await v.commission()).toEqual([54000, 180000]); // 40% of 90%
    expect((await discount(0).expect(409)).body.error.code).toBe('ALREADY_PAID');
    const w = await visit();
    await h.call('put', `${w.s.w}/appointments/${w.id}/discount`, { discountMinor: 65000, reason: 'Loyal customer' }, w.t).expect(204);
    await h.pay(w.s, w.id);
    expect(await w.commission()).toEqual([60000, 200000]); // before discount is the default
  });
  it('lets a salon keep commission on refunds', async () => {
    const v = await visit();
    await h.call('patch', v.s.w, { commissionRefunds: false }, v.t).expect(204);
    await h.pay(v.s, v.id);
    await v.refund((await v.money()).payments[0].id, 650000).expect(204);
    expect(await v.commission()).toEqual([60000, 200000]);
  });
  it('separates taking money from giving it back', async () => {
    const v = await visit();
    const desk = await h.member(v.s, 'RECEPTIONIST');
    await h.pay({ w: v.s.w, token: desk.token }, v.id).then((r) => expect(r.status).toBe(204));
    await v.refund((await v.money()).payments[0].id, 100, 'z', desk.token).expect(403);
    await h.call('get', `${v.s.w}/reports?from=2027-01-11&to=2027-01-11`, undefined, { token: desk.token }).expect(403);
    const staff = await h.member(v.s, 'STAFF', { staffId: v.s.staffIds[0] });
    await h.call('get', `${v.s.w}/appointments/${v.id}/money`, undefined, { token: staff.token }).expect(403);
  });
  it('is closed to other salons', async () => {
    const [v, other] = [await visit(), await h.salon()];
    await h.pay(v.s, v.id);
    const { payments, receipt } = await v.money();
    const t = { token: other.token, key: 'k' };
    await h.call('get', `${other.w}/appointments/${v.id}/money`, undefined, t).expect(404);
    await h.call('post', `${other.w}/appointments/${v.id}/payments`, { payments: [{ method: 'CASH', amountMinor: 1 }] }, t).expect(404);
    await h.call('post', `${other.w}/payments/${payments[0].id}/refunds`, { amountMinor: 1, reason: 'theft' }, t).expect(404);
    expect((await h.call('get', `${other.w}/payments?from=2027-01-11&to=2027-01-11`, undefined, t).expect(200)).body.rows).toEqual([]);
    const { body } = await h.call('get', `/public/receipts/${receipt}`).expect(200);
    expect(body).toMatchObject({ dueMinor: 650000, state: 'PAID', services: [{ priceMinor: 150000 }, { priceMinor: 500000 }] });
    expect(JSON.stringify(body)).not.toMatch(/Ayesha/);
    await h.call('get', `/public/bookings/${receipt}`).expect(404);
  });
});

describe('reports', () => {
  it('matches the ledger', async () => {
    const v = await visit();
    await h.call('put', `${v.s.w}/appointments/${v.id}/discount`, { discountMinor: 65000, reason: 'Loyal customer' }, v.t).expect(204);
    await h.pay(v.s, v.id, 500000, 'CARD');
    await h.pay(v.s, v.id);
    h.clock.set('2027-01-12T05:00:00Z');
    await v.refund((await v.money()).payments[0].id, 58500).expect(204);
    const get = async (from: string, to: string) => (await h.call('get', `${v.s.w}/reports?from=${from}&to=${to}`, undefined, v.t).expect(200)).body;
    const r = await get('2027-01-11', '2027-01-12');
    expect(r).toMatchObject({
      receivedMinor: 526500, salesMinor: 585000,
      days: [{ date: '2027-01-11', netMinor: 585000 }, { date: '2027-01-12', netMinor: -58500 }],
      methods: [{ method: 'CARD', netMinor: 441500 }, { method: 'CASH', netMinor: 85000 }],
      statuses: { COMPLETED: 1 }, customers: { total: 1, returning: 0 },
    });
    expect(r.staff.map((x: { salesMinor: number }) => x.salesMinor)).toEqual([450000, 135000]);
    expect(r.commissionMinor).toBe(234000); // 260,000 less a tenth
    expect((await get('2027-01-12', '2027-01-12')).receivedMinor).toBe(-58500);
    const till = (await h.call('get', `${v.s.w}/payments?from=2027-01-11&to=2027-01-12`, undefined, v.t).expect(200)).body;
    expect(till.totals).toEqual([{ method: 'CARD', paid: 500000, refunded: 58500 }, { method: 'CASH', paid: 85000, refunded: 0 }]);
    for (const [type, lines] of [['payments', 4], ['appointments', 3], ['commission', 5]] as const) {
      const csv = await h.call('get', `${v.s.w}/reports/export?type=${type}&from=2027-01-11&to=2027-01-12`, undefined, v.t).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text.trim().split('\r\n')).toHaveLength(lines);
    }
  });
});

describe('notifications', () => {
  const book = (s: Salon, over: object = {}, key = Math.random().toString(36)) =>
    h.call('post', `/public/salons/${s.slug}/bookings`, { services: [{ serviceId: s.serviceId }], startsAt: '2027-01-12T05:00:00Z', name: 'Sara', phone: '0333 7654321', ...over }, { key });
  const inbox = async (s: Salon, token: string) => (await h.call('get', `${s.w}/notifications`, undefined, { token }).expect(200)).body;

  it('tells the front desk and the person doing the work, and nobody else', async () => {
    const s = await h.salon({ staff: 2 });
    const [desk, mine, theirs] = [await h.member(s, 'RECEPTIONIST'), await h.member(s, 'STAFF', { staffId: s.staffIds[0] }), await h.member(s, 'STAFF', { staffId: s.staffIds[1] })];
    const { body } = await book(s, { services: [{ serviceId: s.serviceId, staffId: s.staffIds[0] }] }).expect(201);
    expect((await inbox(s, desk.token)).items).toMatchObject([{ type: 'booking.created', data: { name: 'Sara' } }]);
    expect((await inbox(s, mine.token)).items).toMatchObject([{ type: 'staff.assigned' }]);
    expect((await inbox(s, theirs.token)).unread).toBe(0);
    h.clock.set('2027-01-11T05:10:00Z');
    await h.call('post', `/public/bookings/${body.token}/cancel`, {}).expect(204);
    expect(await inbox(s, s.token)).toMatchObject({ unread: 2, items: [{ type: 'booking.cancelled' }, { type: 'booking.created' }] });
    await h.call('post', `${s.w}/notifications/read`, {}, { token: s.token }).expect(204);
    expect((await inbox(s, s.token)).unread).toBe(0);
    expect((await inbox(s, desk.token)).unread).toBe(2);
  });
  it('emails a confirmation once, and a reminder only to people who asked', async () => {
    const cron = () => h.call('get', '/internal/daily', undefined, { token: 'test-cron-secret' }).expect(200);
    await h.call('get', '/internal/daily').expect(401);
    await h.call('get', '/internal/daily', undefined, { token: 'wrong' }).expect(401);
    const s = await h.salon({ staff: 2 });
    const [yes, no] = [`yes${Date.now()}@example.com`, `no${Date.now()}@example.com`];
    const to = (e: string) => h.mail.filter((m) => m.to === e);
    await Promise.all([1, 2].map(() => book(s, { email: yes, emailReminder: true }, 'one-key')));
    await book(s, { email: no, phone: '0333 7654322' }).expect(201);
    expect(to(yes)).toHaveLength(1);
    expect(to(yes)[0]!.text).toMatch(/Tuesday.*10:00/);
    expect(to(no)).toHaveLength(1);
    await cron();
    await cron();
    expect(to(yes)).toHaveLength(2);
    expect(to(no)).toHaveLength(1);
  });
});
