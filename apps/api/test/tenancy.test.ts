import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Harness } from './harness';

const h = new Harness();
beforeAll(() => h.start());
afterAll(() => h.stop());
afterEach(() => h.clock.set(null));

describe('accounts', () => {
  it('signs in, lists sessions, signs out', async () => {
    const u = await h.user();
    const { body } = await h.call('post', '/auth/login', { email: u.email.toUpperCase(), password: 'correct horse battery' }).expect(200);
    expect((await h.call('get', '/auth/sessions', undefined, { token: body.token }).expect(200)).body).toHaveLength(2);
    await h.call('post', '/auth/logout', {}, { token: body.token }).expect(204);
    await h.call('get', '/auth/me', undefined, { token: body.token }).expect(401);
    await h.call('get', '/auth/me', undefined, { token: u.token }).expect(200);
  });
  it('rejects a wrong password and never returns the hash', async () => {
    const u = await h.user();
    await h.call('post', '/auth/login', { email: u.email, password: 'nope' }).expect(401);
    const me = await h.call('get', '/auth/me', undefined, { token: u.token });
    expect(JSON.stringify(me.body)).not.toMatch(/hash|argon/i);
    expect((await h.db.user.findUniqueOrThrow({ where: { email: u.email } })).passwordHash).toMatch(/^\$argon2id\$/);
  });
  it('allows five guesses at a verification code', async () => {
    const u = await h.user({ verify: false });
    const wrong = h.code(u.email) === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect((await h.call('post', '/auth/verify-email', { code: wrong }, { token: u.token })).body.error.code).toBe('CODE_WRONG');
    }
    const right = await h.call('post', '/auth/verify-email', { code: h.code(u.email) }, { token: u.token });
    expect(right.body.error.code).toBe('CODE_EXPIRED');
  });
  it('resets a password once and ends every session', async () => {
    const u = await h.user();
    await h.call('post', '/auth/forgot-password', { email: 'nobody@example.com' }).expect(204);
    await h.call('post', '/auth/forgot-password', { email: u.email }).expect(204);
    const token = h.link(u.email);
    await h.call('post', '/auth/reset-password', { token, password: 'a brand new password' }).expect(204);
    await h.call('post', '/auth/reset-password', { token, password: 'a brand new password' }).expect(400);
    await h.call('get', '/auth/me', undefined, { token: u.token }).expect(401);
    await h.call('post', '/auth/login', { email: u.email, password: 'a brand new password' }).expect(200);
  });
  it('limits sign-in attempts per address', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await h.call('post', '/auth/login', { email: 'x@example.com', password: 'x' }, { ip: '203.0.113.9' })).status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });
  it('refuses a cookie request without the anti-forgery header', async () => {
    const u = await h.user();
    const server = h.app.getHttpServer();
    const { default: request } = await import('supertest');
    const post = () => request(server).post('/api/v1/auth/logout').set('cookie', `salon_session=${u.token}`);
    expect((await post()).body.error.code).toBe('CSRF');
    await post().set('x-requested-with', 'salon-web').expect(204);
  });
});

describe('trial', () => {
  it('needs a verified email and finished setup, but no card', async () => {
    const u = await h.user({ verify: false });
    const { id } = await h.draft(u.token);
    const r = await h.call('post', `/w/${id}/activate`, {}, { token: u.token }).expect(409);
    expect(r.body.error.details.missing).toEqual(['email', 'hours', 'services', 'staff']);
  });
  it('lasts exactly seven days and repeat activation does not extend it', async () => {
    h.clock.set('2027-01-01T10:00:00Z');
    const s = await h.salon();
    const t = { token: s.token };
    h.clock.set('2027-01-05T10:00:00Z');
    await h.call('post', `${s.w}/activate`, {}, t).expect(204);
    const { body } = await h.call('get', s.w, undefined, t);
    expect(body.access).toMatchObject({ state: 'trialing', trial: { startedAt: '2027-01-01T10:00:00.000Z', expiresAt: '2027-01-08T10:00:00.000Z' } });

    h.clock.set('2027-01-08T09:59:59.999Z');
    await h.call('get', `${s.w}/customers`, undefined, t).expect(200);
    h.clock.set('2027-01-08T10:00:00.000Z');
    const blocked = await h.call('get', `${s.w}/customers`, undefined, t).expect(402);
    expect(blocked.body.error.code).toBe('TRIAL_EXPIRED');
  });
  it('after expiry keeps status and export, and closes public booking', async () => {
    h.clock.set('2027-01-01T10:00:00Z');
    const s = await h.salon();
    await s.customer();
    h.clock.set('2027-01-20T10:00:00Z');
    expect((await h.call('get', s.w, undefined, { token: s.token }).expect(200)).body.access.state).toBe('expired');
    const { body } = await h.call('get', `${s.w}/export`, undefined, { token: s.token }).expect(200);
    expect(body.customers).toHaveLength(1);
    expect((await h.call('get', `/public/salons/${s.slug}`).expect(409)).body.error.code).toBe('BOOKING_CLOSED');
    expect(await h.db.auditLog.count({ where: { businessId: s.id, action: 'data.exported' } })).toBe(1);
  });
  it('is granted once per business, even to a different owner account', async () => {
    const phone = '03451112233';
    await h.salon({ business: { phone } });
    const second = await h.salon({ business: { phone: '+92 345 1112233' } });
    expect((await h.call('get', second.w, undefined, { token: second.token })).body.access).toMatchObject({ state: 'expired', trial: null });
  });
  it('cannot be rewritten in the database; an extension is a new record', async () => {
    h.clock.set('2027-01-01T10:00:00Z');
    const s = await h.salon();
    const owner = await h.db.user.findUniqueOrThrow({ where: { email: s.email } });
    await expect(h.db.trial.update({ where: { businessId: s.id }, data: { expiresAt: new Date('2030-01-01') } })).rejects.toThrow(/append-only/);
    await h.db.trialAdjustment.create({ data: { businessId: s.id, actorId: owner.id, reason: 'support', newExpiresAt: new Date('2027-02-01T00:00:00Z') } });
    h.clock.set('2027-01-20T10:00:00Z');
    await h.call('get', `${s.w}/customers`, undefined, { token: s.token }).expect(200);
  });
});

describe('tenant isolation', () => {
  it("fails closed on another salon's workspace and records", async () => {
    const [a, b] = [await h.salon(), await h.salon()];
    const customerId = await b.customer();
    const t = { token: a.token };
    for (const path of ['', '/customers', '/services', '/staff', '/overview', '/export', '/members', `/customers/${customerId}`]) {
      await h.call('get', `${b.w}${path}`, undefined, t).expect(404);
    }
    // Their record IDs inside our own workspace.
    await h.call('get', `${a.w}/customers/${customerId}`, undefined, t).expect(404);
    await h.call('post', `${a.w}/customers/${customerId}/notes`, { body: 'x' }, t).expect(404);
    await h.call('put', `${a.w}/services/${b.serviceId}`, { name: 'x', durationMin: 30, priceMinor: 1 }, t).expect(404);
    await h.call('put', `${a.w}/staff/${b.staffIds[0]}`, { name: 'x' }, t).expect(404);
    await h.call('post', `${a.w}/services`, { name: 'x', durationMin: 30, priceMinor: 1, staffIds: b.staffIds }, t).expect(409);
    await h.call('post', `${a.w}/appointments`, { customerId, services: [{ serviceId: a.serviceId }], startsAt: '2030-01-07T05:00:00Z' }, t).expect(404);
    const search = await h.call('get', `${a.w}/customers?q=Ayesha`, undefined, t).expect(200);
    expect(search.body.total).toBe(0);
  });
  it('is enforced by Postgres when a query forgets its filter', async () => {
    const [a, b] = [await h.salon(), await h.salon()];
    await a.customer();
    await b.customer();
    const rows = await h.db.tenant(a.id, (tx) => tx.customer.findMany());
    expect(rows.map((r) => r.businessId)).toEqual([a.id]);
    expect(await h.db.tenant(a.id, (tx) => tx.business.count())).toBe(1);
    await expect(h.db.tenant(a.id, (tx) => tx.customer.create({ data: { businessId: b.id, name: 'x' } }))).rejects.toThrow(/row-level security/);
    await expect(h.db.tenant(a.id, (tx) => tx.user.findMany({ select: { passwordHash: true } }))).rejects.toThrow(/denied/);
    await expect(h.db.tenant(a.id, (tx) => tx.session.findMany())).rejects.toThrow(/denied/);
  });
  it('gives web-facing database roles nothing, even if someone grants them access', async () => {
    const s = await h.salon();
    await h.db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('CREATE ROLE web_test NOLOGIN');
      await tx.$executeRawUnsafe('GRANT web_test TO CURRENT_USER');
      await tx.$executeRawUnsafe('GRANT USAGE ON SCHEMA public TO web_test');
      await tx.$executeRawUnsafe('GRANT SELECT ON ALL TABLES IN SCHEMA public TO web_test');
      await tx.$executeRawUnsafe('SET LOCAL ROLE web_test');
      for (const t of ['users', 'sessions', 'user_tokens', 'businesses', 'customers', 'trials', 'staff_profiles']) {
        expect(await tx.$queryRawUnsafe(`SELECT 1 FROM ${t}`), t).toEqual([]);
      }
      throw new Error('undo');
    }).catch((e: Error) => { if (e.message !== 'undo') throw e; });
    expect(await h.db.business.count({ where: { id: s.id } })).toBe(1);
  });
  it('shows a salon only the accounts of its own members', async () => {
    const [a, b] = [await h.salon(), await h.salon()];
    const emails = await h.db.tenant(a.id, (tx) => tx.user.findMany({ select: { email: true } }));
    expect(emails).toEqual([{ email: a.email }]);
    expect(emails).not.toContainEqual({ email: b.email });
  });
  it('covers every tenant-owned table', async () => {
    const open = await h.db.$queryRaw<{ t: string }[]>`
      SELECT c.table_name::text AS t FROM information_schema.columns c
      JOIN pg_class p ON p.relname = c.table_name AND p.relnamespace = 'public'::regnamespace
      WHERE c.table_schema = 'public' AND c.column_name = 'business_id' AND NOT p.relrowsecurity`;
    expect(open).toEqual([]);
  });
});

describe('roles', () => {
  it('gives reception the front desk and nothing more', async () => {
    const s = await h.salon();
    const t = { token: (await h.member(s, 'RECEPTIONIST')).token };
    await h.call('get', `${s.w}/customers`, undefined, t).expect(200);
    await h.call('post', `${s.w}/services`, { name: 'x', durationMin: 30, priceMinor: 1 }, t).expect(403);
    await h.call('get', `${s.w}/members`, undefined, t).expect(403);
    await h.call('get', `${s.w}/export`, undefined, t).expect(403);
  });
  it('gives a manager only what the owner chose', async () => {
    const s = await h.salon();
    const t = { token: (await h.member(s, 'MANAGER', { permissions: ['catalog.write'] })).token };
    await h.call('post', `${s.w}/services`, { name: 'x', durationMin: 30, priceMinor: 1 }, t).expect(201);
    await h.call('get', `${s.w}/customers`, undefined, t).expect(403);
  });
  it('binds an invitation to its email and to one use, and removal is immediate', async () => {
    const s = await h.salon();
    const [invited, other] = [await h.user(), await h.user()];
    await h.call('post', `${s.w}/invitations`, { email: invited.email, role: 'RECEPTIONIST' }, { token: s.token }).expect(204);
    const token = h.link(invited.email);
    await h.call('post', '/invitations/accept', { token }, { token: other.token }).expect(403);
    await h.call('post', '/invitations/accept', { token }, { token: invited.token }).expect(200);
    await h.call('post', '/invitations/accept', { token }, { token: invited.token }).expect(400);
    const { body } = await h.call('get', `${s.w}/members`, undefined, { token: s.token });
    const id = body.members.find((m: { role: string }) => m.role === 'RECEPTIONIST').id;
    await h.call('patch', `${s.w}/members/${id}`, { active: false, reason: 'Left the salon' }, { token: s.token }).expect(204);
    await h.call('get', s.w, undefined, { token: invited.token }).expect(404);
  });
});
