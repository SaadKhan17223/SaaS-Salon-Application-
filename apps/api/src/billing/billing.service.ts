import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { allowsWork, subscriptionAccess } from '@salon/contracts';
import { Prisma, type Business, type Invoice, type PlanVersion, type Subscription } from '@salon/database';
import { Db, type Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { Clock } from '../common/support';
import { messages } from '../identity/mail-text';
import { Notifier, Outbox, type NoticeType } from '../notifications/notifications';
import { Providers, type BillingEvent } from './providers';

const DAY = 86_400_000;
/** Renewal invoices go out this long before the period ends. */
const RENEW_AHEAD_DAYS = 7;
export const DEFAULT_GRACE_DAYS = 7;

/**
 * The subscription ledger. Tenant code can read these tables but the database lets only this
 * service, through the API's own login, change them.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly providers: Providers,
    private readonly notifier: Notifier,
    private readonly outbox: Outbox,
  ) {}

  /** One change at a time per salon: webhooks, admins, the daily job and the owner can all arrive together. */
  private locked<T>(businessId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`billing:${businessId}`}, 0))`;
        return fn(tx);
      },
      { timeout: 15_000 },
    );
  }

  async graceDays(tx: Tx): Promise<number> {
    const s = await tx.platformSetting.findUnique({ where: { key: 'graceDays' } });
    return s ? Number(s.value) : DEFAULT_GRACE_DAYS;
  }

  async record(tx: Tx, businessId: string, type: string, data?: object, actorId?: string, reason?: string) {
    await tx.subscriptionEvent.create({ data: { businessId, type, data: data as Prisma.InputJsonValue | undefined, actorId, reason, createdAt: this.clock.now() } });
  }

  /** In the app and by email, once per event. */
  async tellOwner(tx: Tx, businessId: string, type: NoticeType, key: string, data: Prisma.InputJsonObject = {}): Promise<void> {
    const b = await tx.business.findUniqueOrThrow({ where: { id: businessId }, include: { memberships: { where: { role: 'OWNER', active: true }, include: { user: true } } } });
    const date = typeof data.date === 'string' ? new Date(data.date) : undefined;
    let fresh = false;
    for (const { user } of b.memberships) {
      const mail = messages(user.locale).billing(type, b.name, date, b.timezone, `${process.env.WEB_ORIGIN}/app/${businessId}/subscription`);
      if (await this.outbox.add(tx, { dedupeKey: `${key}:${user.id}`, to: user.email, ...mail })) fresh = true;
    }
    if (fresh) await this.notifier.notify(tx, businessId, type, data, { owners: true });
  }

  /** Starts paying for a plan. Replaces an earlier unpaid invoice, so there is only ever one to pay. */
  async checkout(business: Business, planVersionId: string, provider: string, actorId: string) {
    const p = this.providers.get(provider);
    const invoice = await this.locked(business.id, async (tx) => {
      const version = await tx.planVersion.findFirst({ where: { id: planVersionId, current: true, plan: { status: 'ACTIVE' } } });
      if (!version) throw notFound('plan');
      await tx.invoice.updateMany({ where: { businessId: business.id, status: 'OPEN' }, data: { status: 'VOID' } });
      const i = await this.invoice(tx, business.id, version, provider);
      await this.record(tx, business.id, 'checkout_started', { invoice: i.number, planVersionId }, actorId);
      return i;
    });
    return { invoice, step: await p.start(invoice) };
  }

  private invoice(tx: Tx, businessId: string, v: PlanVersion, provider: string): Promise<Invoice> {
    return tx.invoice.create({ data: { businessId, planVersionId: v.id, amountMinor: v.priceMinor, currency: v.currency, provider, createdAt: this.clock.now() } });
  }

  /** The only way money changes a subscription. Safe to call twice with the same event. */
  async apply(e: BillingEvent, by?: { actorId: string; reason: string }): Promise<void> {
    const found = await this.db.invoice.findUnique({ where: { id: e.invoiceId } });
    if (!found) throw notFound('invoice');
    await this.locked(found.businessId, async (tx) => {
      const first = await tx.providerEvent.createMany({ data: [{ provider: e.provider, eventId: e.eventId, type: e.type, invoiceId: e.invoiceId }], skipDuplicates: true });
      if (!first.count) return;
      const i = await tx.invoice.findUniqueOrThrow({ where: { id: e.invoiceId }, include: { planVersion: true } });
      if (i.amountMinor !== e.amountMinor || i.currency !== e.currency) throw new AppError(400, 'AMOUNT_MISMATCH');
      if (e.type === 'payment.succeeded') await this.paid(tx, i, e, by);
      if (e.type === 'payment.failed') await this.failed(tx, i, by);
      if (e.type === 'payment.refunded') await this.refunded(tx, i, by);
    });
    await this.outbox.kick();
  }

  private async paid(tx: Tx, i: Invoice & { planVersion: PlanVersion }, e: BillingEvent, by?: { actorId: string; reason: string }) {
    // A payment for a replaced invoice still counts: the owner has paid.
    if (i.status === 'PAID' || i.status === 'REFUNDED') return;
    const now = this.clock.now();
    const sub = await tx.subscription.findUnique({ where: { businessId: i.businessId } });
    const live = sub && allowsWork(subscriptionAccess(sub, now));
    // Paid time follows the current period, or the free trial, so nobody loses days by paying early.
    const start = live ? sub.currentPeriodEnd : ((await this.trialEnd(tx, i.businessId, now)) ?? now);
    const end = DateTime.fromJSDate(start, { zone: 'utc' }).plus(i.planVersion.interval === 'YEAR' ? { years: 1 } : { months: 1 }).toJSDate();
    const graceEndsAt = new Date(end.getTime() + (await this.graceDays(tx)) * DAY);
    const data = {
      planVersionId: i.planVersionId, status: 'ACTIVE' as const, provider: i.provider, providerRef: e.providerRef ?? sub?.providerRef ?? null,
      currentPeriodStart: live && sub.currentPeriodStart > now ? sub.currentPeriodStart : start, currentPeriodEnd: end, cancelAtPeriodEnd: false, graceEndsAt,
    };
    await tx.subscription.upsert({ where: { businessId: i.businessId }, create: { ...data, businessId: i.businessId }, update: data });
    await tx.invoice.update({ where: { id: i.id }, data: { status: 'PAID', paidAt: now, failedAt: null, paymentRef: e.paymentRef, periodStart: start, periodEnd: end } });
    // An invoice left open by a replaced checkout has nothing to pay any more.
    await tx.invoice.updateMany({ where: { businessId: i.businessId, status: 'OPEN' }, data: { status: 'VOID' } });
    await this.record(tx, i.businessId, live ? 'renewed' : 'activated', { invoice: i.number, until: end }, by?.actorId, by?.reason);
    await this.tellOwner(tx, i.businessId, 'subscription.active', `paid:${i.id}`, { date: end.toISOString() });
  }

  private async trialEnd(tx: Tx, businessId: string, now: Date): Promise<Date | null> {
    const t = await tx.trial.findUnique({ where: { businessId } });
    const x = await tx.trialAdjustment.findFirst({ where: { businessId }, orderBy: { newExpiresAt: 'desc' } });
    const end = t && x && x.newExpiresAt > t.expiresAt ? x.newExpiresAt : t?.expiresAt;
    return end && end > now ? end : null;
  }

  private async failed(tx: Tx, i: Invoice, by?: { actorId: string; reason: string }) {
    if (i.status !== 'OPEN') return;
    await tx.invoice.update({ where: { id: i.id }, data: { failedAt: this.clock.now() } });
    await tx.subscription.updateMany({ where: { businessId: i.businessId, status: { in: ['ACTIVE', 'GRACE_PERIOD'] } }, data: { status: 'PAST_DUE' } });
    await this.record(tx, i.businessId, 'payment_failed', { invoice: i.number }, by?.actorId, by?.reason);
    await this.tellOwner(tx, i.businessId, 'subscription.payment_failed', `failed:${i.id}:${this.clock.now().toISOString().slice(0, 10)}`);
  }

  /** Money back ends the time it paid for. Time paid by other invoices stays. */
  private async refunded(tx: Tx, i: Invoice, by?: { actorId: string; reason: string }) {
    if (i.status !== 'PAID') return;
    const now = this.clock.now();
    await tx.invoice.update({ where: { id: i.id }, data: { status: 'REFUNDED', refundedAt: now } });
    const sub = await tx.subscription.findUnique({ where: { businessId: i.businessId } });
    if (sub && i.periodStart && i.periodEnd?.getTime() === sub.currentPeriodEnd.getTime()) {
      const earlier = await tx.invoice.findFirst({ where: { businessId: i.businessId, status: 'PAID', periodEnd: i.periodStart } });
      if (earlier?.periodStart && i.periodStart > now) {
        const graceEndsAt = new Date(i.periodStart.getTime() + (await this.graceDays(tx)) * DAY);
        await tx.subscription.update({ where: { id: sub.id }, data: { planVersionId: earlier.planVersionId, currentPeriodStart: earlier.periodStart, currentPeriodEnd: i.periodStart, graceEndsAt } });
      } else {
        await tx.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED' } });
        await this.tellOwner(tx, i.businessId, 'subscription.ended', `refunded:${i.id}`);
      }
    }
    await this.record(tx, i.businessId, 'refunded', { invoice: i.number }, by?.actorId, by?.reason);
  }

  /** Cancelling keeps access until the paid time ends. It can be undone until then. */
  async setCancel(businessId: string, cancel: boolean, actorId: string, reason?: string | null): Promise<void> {
    await this.locked(businessId, async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { businessId } });
      if (!sub || !allowsWork(subscriptionAccess({ ...sub, cancelAtPeriodEnd: false }, this.clock.now()))) throw new AppError(409, 'NO_SUBSCRIPTION');
      if (sub.cancelAtPeriodEnd === cancel) return;
      if (!cancel && this.clock.now() >= sub.currentPeriodEnd) throw new AppError(409, 'NO_SUBSCRIPTION');
      await tx.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: cancel } });
      if (cancel) await tx.invoice.updateMany({ where: { businessId, status: 'OPEN' }, data: { status: 'VOID' } });
      await this.record(tx, businessId, cancel ? 'cancel_requested' : 'cancel_undone', undefined, actorId, reason ?? undefined);
    });
  }

  /** An admin moves a salon to another plan at once. The paid period does not change. */
  async changePlan(businessId: string, planVersionId: string, actorId: string, reason: string): Promise<{ before: string }> {
    return this.locked(businessId, async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { businessId } });
      if (!sub) throw new AppError(409, 'NO_SUBSCRIPTION');
      if (!(await tx.planVersion.count({ where: { id: planVersionId } }))) throw notFound('plan');
      await tx.subscription.update({ where: { id: sub.id }, data: { planVersionId } });
      // The next renewal must bill the new plan.
      await tx.invoice.updateMany({ where: { businessId, status: 'OPEN' }, data: { status: 'VOID' } });
      await this.record(tx, businessId, 'plan_changed', { from: sub.planVersionId, to: planVersionId }, actorId, reason);
      return { before: sub.planVersionId };
    });
  }

  async voidInvoice(id: string, actorId: string, reason: string): Promise<Invoice> {
    const i = await this.db.invoice.findUnique({ where: { id } });
    if (!i) throw notFound('invoice');
    await this.locked(i.businessId, async (tx) => {
      const r = await tx.invoice.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'VOID' } });
      if (!r.count) throw new AppError(409, 'STATUS_NOT_ALLOWED');
      await this.record(tx, i.businessId, 'invoice_voided', { invoice: i.number }, actorId, reason);
    });
    return i;
  }

  /**
   * The daily job. Access itself never waits for it. It writes down what the dates already mean,
   * raises renewal invoices, and collects payment where the provider can.
   */
  async daily(): Promise<{ checked: number; problems: number }> {
    const now = this.clock.now();
    const subs = await this.db.subscription.findMany({
      where: { status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] }, currentPeriodEnd: { lte: new Date(now.getTime() + RENEW_AHEAD_DAYS * DAY) } },
      select: { businessId: true },
    });
    let problems = 0;
    for (const { businessId } of subs) {
      try {
        const event = await this.locked(businessId, (tx) => this.renew(tx, businessId, now));
        if (event) await this.apply(event);
      } catch {
        problems++; // One salon's trouble must not stop the rest. Tomorrow's run tries again.
      }
    }
    return { checked: subs.length, problems };
  }

  private async renew(tx: Tx, businessId: string, now: Date): Promise<BillingEvent | null> {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { businessId }, include: { planVersion: true } });
    const state = subscriptionAccess(sub, now);
    if (state === 'cancelled' || state === 'expired') {
      await tx.subscription.update({ where: { id: sub.id }, data: { status: state === 'expired' ? 'EXPIRED' : 'CANCELLED' } });
      await tx.invoice.updateMany({ where: { businessId, status: 'OPEN' }, data: { status: 'VOID' } });
      await this.record(tx, businessId, state);
      await this.tellOwner(tx, businessId, 'subscription.ended', `ended:${sub.id}:${sub.currentPeriodEnd.toISOString()}`);
      return null;
    }
    if (sub.cancelAtPeriodEnd) return null;
    // Another run may have renewed it since the list was made. Then nothing is due yet.
    if (sub.currentPeriodEnd.getTime() > now.getTime() + RENEW_AHEAD_DAYS * DAY) return null;
    if (state === 'grace_period' && sub.status === 'ACTIVE') {
      await tx.subscription.update({ where: { id: sub.id }, data: { status: 'GRACE_PERIOD' } });
      await this.record(tx, businessId, 'grace_started', { until: sub.graceEndsAt });
      await this.tellOwner(tx, businessId, 'subscription.grace', `grace:${sub.id}:${sub.currentPeriodEnd.toISOString()}`, { date: sub.graceEndsAt.toISOString() });
    }
    let open = await tx.invoice.findFirst({ where: { businessId, status: 'OPEN' } });
    if (!open) {
      open = await this.invoice(tx, businessId, sub.planVersion, sub.provider);
      await this.record(tx, businessId, 'renewal_invoiced', { invoice: open.number });
      await this.tellOwner(tx, businessId, 'invoice.created', `invoice:${open.id}`, { date: sub.currentPeriodEnd.toISOString() });
    }
    const p = this.providers.get(open.provider);
    const dueSoon = sub.currentPeriodEnd.getTime() - now.getTime() <= DAY;
    if (!p.charge || !sub.providerRef || !dueSoon) return null;
    const e = await p.charge(open, sub.providerRef);
    // A retry on another day is a new attempt, not a replay.
    return e && { ...e, eventId: `${e.eventId}:${now.toISOString().slice(0, 10)}` };
  }
}

export type { Subscription };
