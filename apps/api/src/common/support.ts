import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Prisma } from '@salon/database';
import type { Tx } from './db';
import type { Workspace } from './http';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');

/** Replaceable in tests, so expiry can be checked to the millisecond. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}

/** A link made for one purpose never opens another. */
type LinkKind = 'booking' | 'queue' | 'receipt';

/**
 * Guests manage a booking through a signed link instead of an account. The token is derived,
 * so a retried booking request returns the same link and nothing secret is stored.
 */
@Injectable()
export class BookingLinks {
  private readonly secret: string;
  constructor() {
    const s = process.env.APP_SECRET ?? '';
    if (s.length < 32) throw new Error('APP_SECRET must be set to at least 32 characters');
    this.secret = s;
  }
  private sign(id: string, kind: LinkKind) {
    return createHmac('sha256', this.secret).update(`${kind}:${id}`).digest('base64url');
  }
  create(businessId: string, appointmentId: string, kind: LinkKind = 'booking'): string {
    const id = `${businessId}.${appointmentId}`;
    return `${id}.${this.sign(id, kind)}`;
  }
  verify(token: string, kind: LinkKind = 'booking'): { businessId: string; appointmentId: string } | null {
    const [businessId, appointmentId, sig] = token.split('.');
    if (!businessId || !appointmentId || !sig) return null;
    const good = Buffer.from(this.sign(`${businessId}.${appointmentId}`, kind));
    const given = Buffer.from(sig);
    return good.length === given.length && timingSafeEqual(good, given) ? { businessId, appointmentId } : null;
  }
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * A test site without an email provider shows codes and invitation links on screen, because nobody
 * could finish signing up otherwise. That gives up proof that an address belongs to the person, so it
 * needs DEMO_MODE and switches itself off as soon as MAIL_DRIVER=smtp. Password resets are never shown.
 */
export const mailOnScreen = () => process.env.DEMO_MODE === '1' && process.env.MAIL_DRIVER !== 'smtp';

/** Email provider adapter. Real delivery needs MAIL_DRIVER=smtp and credentials. */
@Injectable()
export class Mailer {
  private readonly log = new Logger('Mail');
  private readonly smtp = process.env.MAIL_DRIVER === 'smtp' ? createTransport(process.env.SMTP_URL) : null;
  constructor() {
    if (!this.smtp && process.env.NODE_ENV === 'production' && process.env.DEMO_MODE !== '1') throw new Error('MAIL_DRIVER=smtp is required in production');
  }
  async send(mail: Mail): Promise<void> {
    if (this.smtp) await this.smtp.sendMail({ from: process.env.MAIL_FROM, ...mail });
    else this.log.log(`To ${mail.to}: ${mail.subject}\n${mail.text}`);
  }
}

export interface AuditEntry {
  action: string;
  resource: string;
  resourceId?: string;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
}
/** Writes in the caller's transaction: the change and its evidence commit together. */
export async function audit(tx: Tx, ws: Workspace, e: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      ...e,
      before: e.before as Prisma.InputJsonValue | undefined,
      after: e.after as Prisma.InputJsonValue | undefined,
      businessId: ws.businessId,
      actorId: ws.user.id,
      requestId: ws.requestId,
    },
  });
}
