import { Controller, Get, HttpCode, Injectable, Logger, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@salon/database';
import { Db, type Tx } from '../common/db';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, During, Ws, type Workspace } from '../common/http';
import { Clock, Mailer } from '../common/support';

export type NoticeType =
  | 'booking.created' | 'booking.cancelled' | 'booking.moved' | 'staff.assigned'
  | 'trial.ending' | 'trial.ended' | 'invoice.created' | 'subscription.active' | 'subscription.payment_failed' | 'subscription.grace' | 'subscription.ended' | 'account.changed';
/** Front desk: everyone who can see all appointments. Staff: the people doing the work. */
type Audience = { front: true } | { owners: true } | { staffIds: string[] };

@Injectable()
export class Notifier {
  constructor(private readonly clock: Clock) {}

  /** Written with the change itself, so a notice never describes something that did not happen. */
  async notify(tx: Tx, businessId: string, type: NoticeType, data: Prisma.InputJsonObject, to: Audience, exceptUserId?: string): Promise<void> {
    const who =
      'front' in to
        ? { OR: [{ role: { in: ['OWNER' as const, 'RECEPTIONIST' as const] } }, { role: 'MANAGER' as const, permissions: { has: 'appointments.read' } }] }
        : 'owners' in to
          ? { role: 'OWNER' as const }
          : { role: 'STAFF' as const, staff: { id: { in: to.staffIds } } };
    const members = await tx.membership.findMany({ where: { businessId, active: true, userId: { not: exceptUserId }, ...who }, select: { userId: true } });
    await tx.notification.createMany({ data: members.map((m) => ({ businessId, userId: m.userId, type, data, createdAt: this.clock.now() })) });
  }
}

export interface OutgoingMail { dedupeKey: string; to: string; subject: string; text: string }

/**
 * Email leaves through a table: it commits with the change that caused it, survives a provider
 * outage, and the same event never sends twice.
 */
@Injectable()
export class Outbox {
  private readonly log = new Logger('Outbox');
  constructor(
    private readonly db: Db,
    private readonly mailer: Mailer,
    private readonly clock: Clock,
  ) {}

  /** True when this event had not been queued before. */
  async add(tx: Tx, m: OutgoingMail): Promise<boolean> {
    // Plain SQL: tenant code may add to this table but not read it back.
    const n = await tx.$executeRaw`
      INSERT INTO outbound_emails (id, dedupe_key, recipient, subject, body, next_attempt_at, created_at)
      VALUES (gen_random_uuid(), ${m.dedupeKey}, ${m.to}, ${m.subject}, ${m.text}, ${this.clock.now()}, ${this.clock.now()}) ON CONFLICT DO NOTHING`;
    return n > 0;
  }

  /** Sends what is due. Failures wait longer each time and stop after six tries. */
  async flush(limit = 10): Promise<number> {
    const now = this.clock.now();
    const due = await this.db.outboundEmail.findMany({ where: { sentAt: null, failedAt: null, nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: 'asc' }, take: limit });
    let sent = 0;
    for (const m of due) {
      const attempts = m.attempts + 1;
      const wait = 60_000 * 5 ** attempts;
      // Claim it first, so two servers never send the same email.
      const mine = await this.db.outboundEmail.updateMany({ where: { id: m.id, attempts: m.attempts, sentAt: null }, data: { attempts, nextAttemptAt: new Date(now.getTime() + wait) } });
      if (!mine.count) continue;
      try {
        await this.mailer.send({ to: m.recipient, subject: m.subject, text: m.body });
        await this.db.outboundEmail.update({ where: { id: m.id }, data: { sentAt: now } });
        sent++;
      } catch (e) {
        this.log.warn(`Email ${m.id} failed (try ${attempts}): ${e instanceof Error ? e.message : 'unknown'}`);
        if (attempts >= 6) await this.db.outboundEmail.update({ where: { id: m.id }, data: { failedAt: now } });
      }
    }
    return sent;
  }

  /** After a request commits. A mail problem must never fail the request itself. */
  async kick(): Promise<void> {
    await this.flush(3).catch((e: Error) => this.log.error(e.message));
  }
}

@ApiTags('Notifications')
@Controller('w/:businessId/notifications')
@UseGuards(WorkspaceGuard)
export class NotificationsController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  @Get() @Can() @During('always') @Doc('Your latest notices in this salon')
  list(@Ws() ws: Workspace) {
    const where = { businessId: ws.businessId, userId: ws.user.id };
    return this.db.tenant(ws.businessId, async (tx) => ({
      unread: await tx.notification.count({ where: { ...where, readAt: null } }),
      items: await tx.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, type: true, data: true, createdAt: true, readAt: true } }),
    }));
  }

  @Post('read') @Can() @During('always') @HttpCode(204) @Doc('Mark all as read')
  async read(@Ws() ws: Workspace) {
    await this.db.tenant(ws.businessId, (tx) => tx.notification.updateMany({ where: { businessId: ws.businessId, userId: ws.user.id, readAt: null }, data: { readAt: this.clock.now() } }));
  }
}
