import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { allowsWork, subscriptionAccess, WORKING_STATES } from '@salon/contracts';
import type { Business } from '@salon/database';
import { Db } from '../common/db';
import { AppError } from '../common/errors';
import type { Access, AccessLevel } from '../common/http';
import { Clock } from '../common/support';

export const TRIAL_DAYS = 7;
const NO_LIMITS = { maxStaff: null, maxBookingsMonth: null };

/**
 * The single source of truth for what a workspace may do. It is evaluated on every request
 * against the clock, so access ends on time without waiting for a scheduled job.
 */
@Injectable()
export class Entitlements {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  async access(business: Pick<Business, 'id' | 'status'>): Promise<Access> {
    if (business.status === 'DRAFT') return { state: 'draft', trial: null, limits: NO_LIMITS };
    const [trial, extension, sub] = await Promise.all([
      this.db.trial.findUnique({ where: { businessId: business.id } }),
      this.db.trialAdjustment.findFirst({ where: { businessId: business.id }, orderBy: { newExpiresAt: 'desc' } }),
      this.db.subscription.findUnique({ where: { businessId: business.id }, include: { planVersion: { select: { maxStaff: true, maxBookingsMonth: true } } } }),
    ]);
    const now = this.clock.now();
    const expiresAt = trial && (extension && extension.newExpiresAt > trial.expiresAt ? extension.newExpiresAt : trial.expiresAt);
    const view = trial && expiresAt ? { startedAt: trial.startedAt, expiresAt } : null;
    if (business.status === 'SUSPENDED') return { state: 'suspended', trial: view, limits: NO_LIMITS };
    const paid = sub && subscriptionAccess(sub, now);
    if (sub && paid && allowsWork(paid)) return { state: paid, trial: view, limits: sub.planVersion };
    if (expiresAt && now < expiresAt) return { state: 'trialing', trial: view, limits: NO_LIMITS };
    return { state: paid === 'cancelled' ? 'cancelled' : 'expired', trial: view, limits: NO_LIMITS };
  }

  works(access: Access): boolean {
    return WORKING_STATES.includes(access.state);
  }

  assert(access: Access, level: AccessLevel): void {
    if (level === 'always' || this.works(access)) return;
    if (access.state === 'draft') {
      if (level === 'setup') return;
      throw new AppError(403, 'NOT_ACTIVATED');
    }
    throw new AppError(402, access.state === 'suspended' ? 'SUSPENDED' : access.state === 'cancelled' ? 'SUBSCRIPTION_ENDED' : 'TRIAL_EXPIRED');
  }

  /** What counts towards plan limits: people working now, and bookings made this calendar month. */
  async usage(b: Pick<Business, 'id' | 'timezone'>): Promise<{ staff: number; bookings: number }> {
    const from = DateTime.fromJSDate(this.clock.now(), { zone: b.timezone }).startOf('month').toJSDate();
    return this.db.tenant(b.id, async (tx) => ({
      staff: await tx.staffProfile.count({ where: { businessId: b.id, active: true } }),
      bookings: await tx.appointment.count({ where: { businessId: b.id, createdAt: { gte: from }, status: { not: 'CANCELLED' } } }),
    }));
  }

  async assertRoom(b: Business, access: Access, what: 'staff' | 'bookings'): Promise<void> {
    const max = what === 'staff' ? access.limits.maxStaff : access.limits.maxBookingsMonth;
    if (max === null) return;
    if ((await this.usage(b))[what] >= max) throw new AppError(409, what === 'staff' ? 'PLAN_LIMIT_STAFF' : 'PLAN_LIMIT_BOOKINGS', { max });
  }
}
