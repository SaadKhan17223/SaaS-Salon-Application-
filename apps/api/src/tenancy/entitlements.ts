import { Injectable } from '@nestjs/common';
import type { Business } from '@salon/database';
import { Db } from '../common/db';
import { AppError } from '../common/errors';
import type { Access, AccessLevel } from '../common/http';
import { Clock } from '../common/support';

export const TRIAL_DAYS = 7;

/**
 * The single source of truth for what a workspace may do. It is evaluated on every request
 * against the clock, so access ends at expires_at without waiting for a scheduled job.
 * Phase 7 adds subscription states here; callers do not change.
 */
@Injectable()
export class Entitlements {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  async access(business: Pick<Business, 'id' | 'status'>): Promise<Access> {
    if (business.status === 'DRAFT') return { state: 'draft', trial: null };
    const [trial, extension] = await Promise.all([
      this.db.trial.findUnique({ where: { businessId: business.id } }),
      this.db.trialAdjustment.findFirst({ where: { businessId: business.id }, orderBy: { newExpiresAt: 'desc' } }),
    ]);
    const expiresAt = trial && (extension && extension.newExpiresAt > trial.expiresAt ? extension.newExpiresAt : trial.expiresAt);
    const view = trial && expiresAt ? { startedAt: trial.startedAt, expiresAt } : null;
    if (business.status === 'SUSPENDED') return { state: 'suspended', trial: view };
    return { state: expiresAt && this.clock.now() < expiresAt ? 'trialing' : 'expired', trial: view };
  }

  assert(access: Access, level: AccessLevel): void {
    if (level === 'always' || access.state === 'trialing') return;
    if (access.state === 'draft') {
      if (level === 'setup') return;
      throw new AppError(403, 'NOT_ACTIVATED');
    }
    throw new AppError(402, access.state === 'suspended' ? 'SUSPENDED' : 'TRIAL_EXPIRED');
  }
}
