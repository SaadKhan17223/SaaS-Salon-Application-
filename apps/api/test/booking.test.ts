import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Harness } from './harness';

const h = new Harness();
beforeAll(() => h.start());
afterAll(() => h.stop());
// Monday 09:00 in Karachi.
beforeEach(() => h.clock.set('2027-01-11T04:00:00Z'));
afterEach(() => h.clock.set(null));

const TUESDAY_10 = '2027-01-12T05:00:00.000Z';
const TUESDAY_12 = '2027-01-12T07:00:00.000Z';
type Salon = Awaited<ReturnType<Harness['salon']>>;

const guest = (s: Salon, over: Record<string, unknown> = {}, key = Math.random().toString(36)) =>
  h.call('post', `/public/salons/${s.slug}/bookings`, { services: [{ serviceId: s.serviceId }], startsAt: TUESDAY_10, name: 'Sara', phone: '0333 7654321', ...over }, { key });
const free = async (s: Salon, date = '2027-01-12') =>
  (await h.call('get', `/public/salons/${s.slug}/availability?services=${s.serviceId}&date=${date}`).expect(200)).body as { startsAt: string; staffIds: string[] }[];

describe('public booking', () => {
  it('offers real slots, books one, then stops offering it', async () => {
    const s = await h.salon();
    expect((await free(s)).map((x) => x.startsAt)).toContain(TUESDAY_10);
    const { body } = await guest(s).expect(201);
    expect(body).toMatchObject({ status: 'CONFIRMED', reference: expect.stringMatching(/^[2-9A-Z]{7}$/) });
    const after = (await free(s)).map((x) => x.startsAt);
    expect(after).not.toContain(TUESDAY_10);
    expect(after).toContain('2027-01-12T06:00:00.000Z');
    expect((await guest(s, { phone: '03337654322' }).expect(409)).body.error.code).toBe('SLOT_TAKEN');
  });
  it('gives one of twenty simultaneous requests the slot', async () => {
    const s = await h.salon();
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => guest(s, { phone: `0333765${4000 + i}` })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.status === 409)).toHaveLength(19);
    // Losers leave nothing behind.
    expect(await h.db.customer.count({ where: { businessId: s.id } })).toBe(1);
  });
  it('spreads simultaneous "anyone" requests across free staff', async () => {
    const s = await h.salon({ staff: 3 });
    const all = await Promise.all(Array.from({ length: 6 }, (_, i) => guest(s, { phone: `0333765${5000 + i}` })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(3);
    const rows = await h.db.appointmentService.findMany({ where: { businessId: s.id } });
    expect(new Set(rows.map((r) => r.staffId)).size).toBe(3);
  });
  it('returns the same booking for a retried request', async () => {
    const s = await h.salon({ staff: 2 });
    const [a, b] = await Promise.all([guest(s, {}, 'same-key'), guest(s, {}, 'same-key')]);
    expect(a.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(await h.db.appointment.count({ where: { businessId: s.id } })).toBe(1);
    expect((await guest(s, { name: 'Other' }, 'same-key').expect(409)).body.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });
  it('refuses times outside opening hours, too soon or too far ahead', async () => {
    const s = await h.salon();
    expect((await guest(s, { startsAt: '2027-01-12T03:00:00Z' })).body.error.code).toBe('SLOT_TAKEN');
    expect((await guest(s, { startsAt: '2027-01-11T04:30:00Z' })).body.error.code).toBe('SLOT_TOO_SOON');
    expect((await guest(s, { startsAt: '2027-06-01T05:00:00Z' })).body.error.code).toBe('SLOT_TOO_FAR');
  });
  it('keeps buffer time free between bookings', async () => {
    const s = await h.salon({ bufferMin: 15 });
    await guest(s).expect(201);
    const times = (await free(s)).map((x) => x.startsAt);
    expect(times).not.toContain('2027-01-12T06:00:00.000Z');
    expect(times).toContain('2027-01-12T06:15:00.000Z');
  });
  it('lets the guest move and cancel through the private link, until the window closes', async () => {
    const s = await h.salon();
    const { token } = (await guest(s).expect(201)).body;
    await h.call('get', `/public/bookings/${token.slice(0, -1)}x`).expect(404);
    await h.call('post', `/public/bookings/${token}/reschedule`, { startsAt: TUESDAY_12 }).expect(204);
    expect((await free(s)).map((x) => x.startsAt)).toContain(TUESDAY_10);
    h.clock.set('2027-01-12T05:30:00Z');
    expect((await h.call('post', `/public/bookings/${token}/cancel`, {}).expect(409)).body.error.code).toBe('CHANGE_WINDOW_CLOSED');
    h.clock.set('2027-01-12T04:59:00Z');
    await h.call('post', `/public/bookings/${token}/cancel`, { reason: 'Travelling' }).expect(204);
    expect((await h.call('get', `/public/bookings/${token}`)).body).toMatchObject({ status: 'CANCELLED', canChange: false });
  });
  it('respects holidays, breaks and leave', async () => {
    const s = await h.salon();
    const t = { token: s.token };
    await h.call('post', `${s.w}/branches/${s.branchId}/holidays`, { date: '2027-01-13', name: 'Closed' }, t).expect(201);
    expect(await free(s, '2027-01-13')).toEqual([]);
    const shifts = [{ weekday: 2, startMin: 540, endMin: 1020 }];
    await h.call('put', `${s.w}/staff/${s.staffIds[0]}/schedule`, { shifts, breaks: [{ weekday: 2, startMin: 600, endMin: 660 }] }, t).expect(204);
    expect((await free(s)).map((x) => x.startsAt)).not.toContain(TUESDAY_10);
    await h.call('post', `${s.w}/staff/${s.staffIds[0]}/leave`, { startsAt: '2027-01-12T00:00:00Z', endsAt: '2027-01-13T00:00:00Z' }, t).expect(201);
    expect(await free(s)).toEqual([]);
  });
  it('works for a London barber in pounds', async () => {
    const s = await h.salon({ business: { type: 'BARBER_SHOP', country: 'GB', timezone: 'Europe/London', currency: 'GBP', phone: '020 7946 0123' } });
    expect((await free(s))[0]!.startsAt).toBe('2027-01-12T09:00:00.000Z');
    await guest(s, { startsAt: '2027-01-12T09:00:00Z', phone: '020 7946 0555' }).expect(201);
    expect((await h.db.appointment.findFirstOrThrow({ where: { businessId: s.id } })).currency).toBe('GBP');
  });
});

describe('front desk', () => {
  const book = async (s: Salon, over: Record<string, unknown> = {}) =>
    h.call('post', `${s.w}/appointments`, { customerId: await s.customer(), services: [{ serviceId: s.serviceId }], startsAt: TUESDAY_10, ...over }, { token: s.token });

  it('runs the lifecycle in order and records who did what', async () => {
    const s = await h.salon();
    const t = { token: s.token };
    const { id } = (await book(s)).body;
    const go = (status: string) => h.call('post', `${s.w}/appointments/${id}/status`, { status }, t);
    expect((await go('COMPLETED').expect(409)).body.error.code).toBe('STATUS_NOT_ALLOWED');
    for (const x of ['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED']) await go(x).expect(204);
    await go('CANCELLED').expect(409);
    const { body } = await h.call('get', `${s.w}/appointments/${id}`, undefined, t).expect(200);
    expect(body.events.map((e: { toStatus: string }) => e.toStatus)).toEqual(['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED']);
    await expect(h.db.appointmentEvent.deleteMany({ where: { appointmentId: id } })).rejects.toThrow(/append-only/);
  });
  it('frees the time on cancel and blocks moving onto another booking', async () => {
    const s = await h.salon();
    const t = { token: s.token };
    const a = (await book(s)).body;
    const b = (await book(s, { startsAt: TUESDAY_12 })).body;
    await h.call('post', `${s.w}/appointments/${b.id}/reschedule`, { startsAt: '2027-01-12T05:30:00Z' }, t).expect(409);
    await h.call('post', `${s.w}/appointments/${a.id}/status`, { status: 'CANCELLED', reason: 'Asked to' }, t).expect(204);
    await h.call('post', `${s.w}/appointments/${b.id}/reschedule`, { startsAt: '2027-01-12T05:30:00Z' }, t).expect(204);
  });
  it('seats a walk-in now, once', async () => {
    const s = await h.salon();
    const walk = async () => h.call('post', `${s.w}/walk-ins`, { customerId: await s.customer(), services: [{ serviceId: s.serviceId }] }, { token: s.token });
    expect((await walk()).body).toMatchObject({ source: 'WALK_IN', status: 'CHECKED_IN', startsAt: '2027-01-11T04:00:00.000Z' });
    expect((await walk()).body.error.code).toBe('SLOT_TAKEN');
  });
  it('keeps booked price and name when the catalogue changes', async () => {
    const s = await h.salon();
    const { id } = (await book(s)).body;
    await h.call('put', `${s.w}/services/${s.serviceId}`, { name: 'Cut and style', durationMin: 90, priceMinor: 999 }, { token: s.token }).expect(200);
    expect(await h.db.appointmentService.findFirst({ where: { appointmentId: id } })).toMatchObject({ serviceName: 'Haircut', priceMinor: 150000 });
  });
  it('shows staff only their own work, without phone numbers', async () => {
    const s = await h.salon({ staff: 2 });
    const mine = (await book(s, { services: [{ serviceId: s.serviceId, staffId: s.staffIds[0] }] })).body;
    const theirs = (await book(s, { services: [{ serviceId: s.serviceId, staffId: s.staffIds[1] }] })).body;
    const t = { token: (await h.member(s, 'STAFF', { staffId: s.staffIds[0] })).token };
    const list = async (q = '') => (await h.call('get', `${s.w}/appointments?from=2027-01-12&to=2027-01-12${q}`, undefined, t).expect(200)).body;
    const rows = await list();
    expect(rows.map((r: { id: string }) => r.id)).toEqual([mine.id]);
    expect(rows[0].customer.phone).toBeUndefined();
    expect(await list(`&staffId=${s.staffIds[1]}`)).toEqual([]);
    await h.call('get', `${s.w}/appointments/${theirs.id}`, undefined, t).expect(404);
    await h.call('post', `${s.w}/appointments/${theirs.id}/status`, { status: 'IN_PROGRESS' }, t).expect(404);
    await h.call('post', `${s.w}/appointments/${mine.id}/status`, { status: 'CANCELLED' }, t).expect(403);
    await h.call('get', `${s.w}/customers`, undefined, t).expect(403);
  });
  it('will not deactivate staff who still have bookings', async () => {
    const s = await h.salon();
    await book(s);
    const r = await h.call('put', `${s.w}/staff/${s.staffIds[0]}`, { name: 'Staff 1', active: false }, { token: s.token }).expect(409);
    expect(r.body.error).toMatchObject({ code: 'STAFF_HAS_BOOKINGS', details: { upcoming: 1 } });
  });
  it('warns about duplicates, finds by any phone format, and totals visits', async () => {
    const s = await h.salon();
    const t = { token: s.token };
    const id = await s.customer('0321 5550001');
    const dup = await h.call('post', `${s.w}/customers`, { name: 'Ayesha K', phone: '+923215550001' }, t).expect(409);
    expect(dup.body.error).toMatchObject({ code: 'DUPLICATE_CUSTOMER', details: { matches: [{ id }] } });
    await h.call('post', `${s.w}/customers`, { name: 'Her sister', phone: '+923215550001', allowDuplicate: true }, t).expect(201);
    expect((await h.call('get', `${s.w}/customers?q=0321%20555`, undefined, t)).body.total).toBe(2);
    const { body: a } = await h.call('post', `${s.w}/walk-ins`, { customerId: id, services: [{ serviceId: s.serviceId }] }, t).expect(201);
    for (const status of ['IN_PROGRESS', 'COMPLETED']) await h.call('post', `${s.w}/appointments/${a.id}/status`, { status }, t).expect(204);
    await h.call('post', `${s.w}/customers/${id}/consent`, { channel: 'WHATSAPP', granted: true }, t).expect(204);
    const { body } = await h.call('get', `${s.w}/customers/${id}`, undefined, t).expect(200);
    expect(body.summary).toMatchObject({ visits: 1, valueMinor: 150000, preferredStaff: 'Staff 1' });
    expect(body.consents).toEqual({ WHATSAPP: true });
    const { body: today } = await h.call('get', `${s.w}/overview`, undefined, t).expect(200);
    expect(today).toMatchObject({ date: '2027-01-11', counts: { COMPLETED: 1 }, receivedMinor: 0, owing: [{ id: a.id, balanceMinor: 150000 }] });
    await h.pay(s, a.id, 150000);
    expect((await h.call('get', `${s.w}/overview`, undefined, t)).body.owing).toEqual([]);
  });
});

describe('several services in one appointment', () => {
  /** Two staff: both cut hair (60 min, 1,500), only the second does colour (90 min + 15 clean-up, 5,000). */
  const setup = async () => {
    const s = await h.salon({ staff: 2 });
    const t = { token: s.token };
    const { body } = await h.call('post', `${s.w}/services`, { name: 'Colour', durationMin: 90, bufferMin: 15, priceMinor: 500000, staffIds: [s.staffIds[1]] }, t).expect(201);
    const [hina, sana] = s.staffIds as [string, string];
    const cut = s.serviceId;
    const colour = body.id as string;
    const book = async (services: { serviceId: string; staffId?: string }[], startsAt = TUESDAY_10) =>
      h.call('post', `${s.w}/appointments`, { customerId: await s.customer(), services, startsAt }, t);
    const lines = async (id: string) =>
      (await h.db.appointmentService.findMany({ where: { appointmentId: id }, orderBy: { position: 'asc' } })).map((l) => [l.staffId, l.startsAt.toISOString().slice(11, 16), l.blockedUntil.toISOString().slice(11, 16)]);
    return { ...s, t, hina, sana, cut, colour, book, lines };
  };

  it('runs services back to back with one person and totals the price', async () => {
    const s = await setup();
    const { body } = await s.book([{ serviceId: s.colour }, { serviceId: s.cut }]);
    expect(body).toMatchObject({ priceMinor: 650000, startsAt: TUESDAY_10, endsAt: '2027-01-12T07:30:00.000Z' });
    expect(await s.lines(body.id)).toEqual([[s.sana, '05:00', '06:30'], [s.sana, '06:30', '07:45']]);
  });
  it('splits between people on request and holds each only for their own part', async () => {
    const s = await setup();
    const { body } = await s.book([{ serviceId: s.cut, staffId: s.hina }, { serviceId: s.colour }]);
    expect(await s.lines(body.id)).toEqual([[s.hina, '05:00', '06:00'], [s.sana, '06:00', '07:45']]);
    // Hina is free again at 06:00, Sana until 06:00.
    expect((await s.book([{ serviceId: s.cut, staffId: s.hina }], '2027-01-12T06:00:00Z')).status).toBe(201);
    expect((await s.book([{ serviceId: s.cut, staffId: s.sana }], TUESDAY_10)).status).toBe(201);
    expect((await s.book([{ serviceId: s.cut, staffId: s.sana }], '2027-01-12T07:30:00Z')).status).toBe(409);
  });
  it('books all services or none when customers race', async () => {
    const s = await setup();
    const services = [{ serviceId: s.cut }, { serviceId: s.colour }];
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => guest(s, { services, phone: `0333765${6000 + i}` })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.status === 409)).toHaveLength(9);
    expect(await h.db.appointmentService.count({ where: { businessId: s.id } })).toBe(2);
  });
  it('takes bookings in turn, even when every write lands at the same instant', async () => {
    const s = await setup();
    // Hold each insert until the next quarter second, which used to make them all block each other.
    await h.db.$executeRawUnsafe(`CREATE FUNCTION test_same_instant() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.25 - (extract(epoch FROM clock_timestamp())::numeric % 0.25)::float8); RETURN new; END $$`);
    await h.db.$executeRawUnsafe('CREATE TRIGGER test_same_instant BEFORE INSERT ON appointment_services FOR EACH ROW EXECUTE FUNCTION test_same_instant()');
    try {
      const from = Date.now();
      const all = await Promise.all(Array.from({ length: 12 }, (_, i) => guest(s, { services: [{ serviceId: s.cut }], phone: `0333765${7000 + i}` })));
      // Two people can cut hair, so two customers fit: one each, never both with the same person.
      expect(all.filter((r) => r.status === 201)).toHaveLength(2);
      expect(all.filter((r) => r.status === 409)).toHaveLength(10);
      const held = await h.db.appointmentService.findMany({ where: { businessId: s.id }, select: { staffId: true } });
      expect(new Set(held.map((x) => x.staffId))).toEqual(new Set([s.hina, s.sana]));
      expect(held).toHaveLength(2);
      expect(Date.now() - from).toBeLessThan(8000);
    } finally {
      await h.db.$executeRawUnsafe('DROP TRIGGER test_same_instant ON appointment_services');
      await h.db.$executeRawUnsafe('DROP FUNCTION test_same_instant()');
    }
  });
  it('offers only starts where the whole visit fits', async () => {
    const s = await setup();
    const { body } = await h.call('get', `${s.w}/availability?services=${s.cut},${s.colour}:${s.sana}&date=2027-01-12`, undefined, s.t).expect(200);
    // Closing is 17:00 local (12:00 UTC), and the visit takes 150 minutes.
    expect(body.at(-1).startsAt).toBe('2027-01-12T09:30:00.000Z');
    expect(body[0].staffIds).toEqual([s.sana, s.sana]);
    await h.call('get', `${s.w}/availability?services=${s.cut},${s.cut}&date=2027-01-12`, undefined, s.t).expect(400);
  });
  it('moves by less than its own length, keeping staff, and can change who does what', async () => {
    const s = await setup();
    const { id } = (await s.book([{ serviceId: s.colour }, { serviceId: s.cut }])).body;
    const { body: times } = await h.call('get', `${s.w}/appointments/${id}/availability?date=2027-01-12`, undefined, s.t).expect(200);
    expect(times.map((x: { startsAt: string }) => x.startsAt)).toContain('2027-01-12T05:15:00.000Z');
    await h.call('post', `${s.w}/appointments/${id}/reschedule`, { startsAt: '2027-01-12T05:30:00Z' }, s.t).expect(204);
    expect(await s.lines(id)).toEqual([[s.sana, '05:30', '07:00'], [s.sana, '07:00', '08:15']]);
    await h.call('post', `${s.w}/appointments/${id}/reschedule`, { startsAt: '2027-01-12T05:30:00Z', staff: [null, s.hina] }, s.t).expect(204);
    expect(await s.lines(id)).toEqual([[s.sana, '05:30', '07:15'], [s.hina, '07:00', '08:00']]);
    await h.call('post', `${s.w}/appointments/${id}/reschedule`, { startsAt: '2027-01-12T05:30:00Z', staff: [null] }, s.t).expect(400);
  });
  it('cannot be moved onto another booking, even by writing to the database', async () => {
    const s = await setup();
    const a = (await s.book([{ serviceId: s.cut, staffId: s.hina }])).body;
    const b = (await s.book([{ serviceId: s.cut, staffId: s.hina }], TUESDAY_12)).body;
    await expect(
      h.db.appointmentService.updateMany({ where: { appointmentId: b.id }, data: { startsAt: a.startsAt, endsAt: a.endsAt, blockedUntil: a.endsAt } }),
    ).rejects.toThrow(/appointments_no_overlap/);
    await h.call('post', `${s.w}/appointments/${a.id}/status`, { status: 'CANCELLED' }, s.t).expect(204);
    expect((await h.db.appointmentService.findFirstOrThrow({ where: { appointmentId: a.id } })).active).toBe(false);
    expect((await s.book([{ serviceId: s.cut, staffId: s.hina }])).status).toBe(201);
  });
  it('lets both staff see it, and only the last one complete it', async () => {
    const s = await setup();
    const { id } = (await s.book([{ serviceId: s.cut, staffId: s.hina }, { serviceId: s.colour }])).body;
    const [hina, sana] = [await h.member(s, 'STAFF', { staffId: s.hina }), await h.member(s, 'STAFF', { staffId: s.sana })];
    const go = (token: string, status: string) => h.call('post', `${s.w}/appointments/${id}/status`, { status }, { token });
    await go(s.token, 'CHECKED_IN').expect(204);
    await go(hina.token, 'IN_PROGRESS').expect(204);
    expect((await go(hina.token, 'COMPLETED').expect(409)).body.error.code).toBe('SERVICES_REMAIN');
    await h.call('get', `${s.w}/appointments/${id}`, undefined, { token: sana.token }).expect(200);
    await go(sana.token, 'COMPLETED').expect(204);
  });
});
