import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Headers } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Db } from '../common/db';
import { AppError } from '../common/errors';
import { Doc, Public } from '../common/http';
import { BookingLinks, Clock, sha256 } from '../common/support';
import { messages } from '../identity/mail-text';
import { Outbox } from '../notifications/notifications';
import { BillingService } from './billing.service';

const HOUR = 3_600_000;

/** Called once a day by the hosting platform's scheduler. Running it again does no harm. */
@ApiExcludeController()
@Public()
@Controller('internal/daily')
export class CronController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly billing: BillingService,
    private readonly outbox: Outbox,
    private readonly links: BookingLinks,
  ) {}

  @Get() @Doc('Renewals, trial notices, appointment reminders and waiting email')
  async run(@Headers('authorization') auth?: string) {
    const secret = process.env.CRON_SECRET;
    // Compare hashes, which always have the same length.
    if (!secret || !timingSafeEqual(Buffer.from(sha256(auth ?? '')), Buffer.from(sha256(`Bearer ${secret}`)))) throw new AppError(401, 'UNAUTHENTICATED');
    const billing = await this.billing.daily();
    const trials = await this.trialNotices();
    const reminders = await this.reminders();
    const emails = await this.outbox.flush(200);
    return { billing, trials, reminders, emails };
  }

  private async trialNotices(): Promise<number> {
    const now = this.clock.now().getTime();
    const window = { gt: new Date(now - 72 * HOUR), lte: new Date(now + 72 * HOUR) };
    const ids = new Set([
      ...(await this.db.trial.findMany({ where: { expiresAt: window }, select: { businessId: true } })).map((t) => t.businessId),
      ...(await this.db.trialAdjustment.findMany({ where: { newExpiresAt: window }, select: { businessId: true } })).map((t) => t.businessId),
    ]);
    let n = 0;
    for (const businessId of ids) {
      const b = await this.db.business.findUniqueOrThrow({ where: { id: businessId }, include: { trial: true } });
      const x = await this.db.trialAdjustment.findFirst({ where: { businessId }, orderBy: { newExpiresAt: 'desc' } });
      const end = x && x.newExpiresAt > b.trial!.expiresAt ? x.newExpiresAt : b.trial!.expiresAt;
      const left = end.getTime() - now;
      if (b.status !== 'ACTIVE' || left > 72 * HOUR || left < -72 * HOUR || (await this.db.subscription.count({ where: { businessId } }))) continue;
      const stage = left <= 0 ? 'ended' : left <= 24 * HOUR ? '1' : '3';
      await this.db.$transaction((tx) => this.billing.tellOwner(tx, businessId, left <= 0 ? 'trial.ended' : 'trial.ending', `trial:${businessId}:${end.toISOString()}:${stage}`, { date: end.toISOString() }));
      n++;
    }
    return n;
  }

  /** Tomorrow's customers, but only those who asked for a reminder by email. */
  private async reminders(): Promise<number> {
    const now = this.clock.now().getTime();
    const list = await this.db.appointment.findMany({
      where: { status: 'CONFIRMED', startsAt: { gt: new Date(now + 6 * HOUR), lte: new Date(now + 36 * HOUR) }, customer: { email: { not: null } } },
      include: { branch: { include: { business: true } }, services: { orderBy: { position: 'asc' } }, customer: { include: { consents: { where: { channel: 'EMAIL' }, orderBy: { createdAt: 'desc' }, take: 1 } } } },
    });
    let n = 0;
    for (const a of list) {
      if (!a.customer.consents[0]?.granted) continue;
      const b = a.branch.business;
      const mail = messages(b.locale).reminder({ salon: b.name, at: a.startsAt, zone: b.timezone, services: a.services.map((s) => s.serviceName), link: `${process.env.WEB_ORIGIN}/booking#${this.links.create(b.id, a.id)}` });
      if (await this.db.$transaction((tx) => this.outbox.add(tx, { dedupeKey: `reminder:${a.id}:${a.startsAt.toISOString()}`, to: a.customer.email!, ...mail }))) n++;
    }
    return n;
  }
}
