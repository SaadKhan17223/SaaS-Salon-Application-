import 'reflect-metadata';
import { randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule, configure } from '../src/app.module';
import { Db } from '../src/common/db';
import { Clock, Mailer, type Mail } from '../src/common/support';

export class TestClock extends Clock {
  private at: number | null = null;
  override now() {
    return new Date(this.at ?? Date.now());
  }
  set(d: string | Date | null) {
    this.at = d === null ? null : new Date(d).getTime();
  }
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
// A random base keeps phone numbers unique across files: a repeated one is refused a second trial.
let seq = randomInt(8_000_000);

export class Harness {
  readonly mail: Mail[] = [];
  readonly clock = new TestClock();
  app!: INestApplication;
  db!: Db;

  async start() {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock).useValue(this.clock)
      .overrideProvider(Mailer).useValue({ send: async (m: Mail) => void this.mail.push(m) })
      .compile();
    this.app = mod.createNestApplication({ logger: false, rawBody: true });
    configure(this.app);
    await this.app.init();
    this.db = this.app.get(Db);
    return this;
  }
  stop() {
    return this.app.close();
  }

  /** Each call comes from a new address, so rate limits stay on without affecting unrelated tests. */
  call(method: Method, path: string, body?: unknown, o: { token?: string; key?: string; ip?: string } = {}) {
    const r = request(this.app.getHttpServer())[method](`/api/v1${path}`)
      .set('x-client', 'mobile')
      .set('x-forwarded-for', o.ip ?? `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`);
    if (o.token) r.set('authorization', `Bearer ${o.token}`);
    if (o.key) r.set('idempotency-key', o.key);
    return body === undefined ? r : r.send(body as object);
  }

  async user(o: { email?: string; verify?: boolean } = {}) {
    const email = o.email ?? `u${++seq}-${Date.now()}@example.com`;
    const { body } = await this.call('post', '/auth/register', { name: `User ${seq}`, email, password: 'correct horse battery' }).expect(201);
    if (o.verify !== false) {
      await this.call('post', '/auth/verify-email', { code: this.code(email) }, { token: body.token }).expect(204);
    }
    return { email, token: body.token as string };
  }
  code(email: string) {
    return /\d{6}/.exec(this.mail.filter((m) => m.to === email).at(-1)!.subject)![0];
  }
  link(email: string) {
    return /#(\S+)/.exec(this.mail.filter((m) => m.to === email).at(-1)!.text)![1]!;
  }

  async draft(token: string, over: Record<string, unknown> = {}) {
    const n = ++seq;
    const { body } = await this.call('post', '/businesses', {
      name: `Salon ${n}`, type: 'BEAUTY_SALON', country: 'PK', timezone: 'Asia/Karachi', currency: 'PKR', locale: 'en',
      phone: `0300${String(1000000 + n)}`, slug: `salon-${n}-${Date.now()}`, branch: { name: 'Main' }, ...over,
    }, { token }).expect(201);
    return body as { id: string; slug: string };
  }

  /** An active salon, open 09:00-17:00 daily, with `staff` people who all do one 60-minute service. */
  async salon(o: { staff?: number; bufferMin?: number; business?: Record<string, unknown>; activate?: boolean } = {}) {
    const owner = await this.user();
    const t = { token: owner.token };
    const { id, slug } = await this.draft(owner.token, o.business);
    const w = `/w/${id}`;
    const { body: ws } = await this.call('get', w, undefined, t).expect(200);
    const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMin: 540, endMin: 1020 }));
    await this.call('put', `${w}/branches/${ws.branches[0].id}/hours`, { hours }, t).expect(204);
    const staffIds: string[] = [];
    for (let i = 0; i < (o.staff ?? 1); i++) {
      staffIds.push((await this.call('post', `${w}/staff`, { name: `Staff ${i + 1}` }, t).expect(201)).body.id);
    }
    const { body: service } = await this.call('post', `${w}/services`, { name: 'Haircut', durationMin: 60, bufferMin: o.bufferMin ?? 0, priceMinor: 150000, staffIds }, t).expect(201);
    if (o.activate !== false) await this.call('post', `${w}/activate`, {}, t).expect(204);
    const customer = async (phone = `0321${1000000 + ++seq}`) =>
      (await this.call('post', `${w}/customers`, { name: 'Ayesha Khan', phone }, t).expect(201)).body.id as string;
    return { id, slug, w, ...owner, branchId: ws.branches[0].id as string, staffIds, serviceId: service.id as string, customer };
  }

  /** Records payment of the whole balance, or of the amount given. */
  async pay(s: { w: string; token: string }, appointmentId: string, amountMinor?: number, method = 'CASH') {
    const t = { token: s.token };
    const { body } = await this.call('get', `${s.w}/appointments/${appointmentId}/money`, undefined, t).expect(200);
    return this.call('post', `${s.w}/appointments/${appointmentId}/payments`, { payments: [{ method, amountMinor: amountMinor ?? body.balanceMinor }] }, { ...t, key: `pay-${++seq}` });
  }

  /** Invites and signs in a member with the given role. */
  async member(s: { w: string; token: string }, role: string, extra: Record<string, unknown> = {}) {
    const u = await this.user();
    await this.call('post', `${s.w}/invitations`, { email: u.email, role, ...extra }, { token: s.token }).expect(204);
    await this.call('post', '/invitations/accept', { token: this.link(u.email) }, { token: u.token }).expect(200);
    return u;
  }
}
