export type SubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'GRACE_PERIOD' | 'EXPIRED' | 'CANCELLED';
export interface SubscriptionClock {
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
  graceEndsAt: Date;
  cancelAtPeriodEnd: boolean;
}
export type SubscriptionAccess = 'active' | 'past_due' | 'grace_period' | 'expired' | 'cancelled';

/**
 * What a subscription allows at this moment. Read from dates, so access ends on time even if the
 * daily job that records the change has not run yet.
 */
export function subscriptionAccess(s: SubscriptionClock, now: Date): SubscriptionAccess {
  if (s.status === 'CANCELLED') return 'cancelled';
  if (s.status === 'EXPIRED') return 'expired';
  if (now < s.currentPeriodEnd) return 'active';
  if (s.cancelAtPeriodEnd) return 'cancelled';
  if (now < s.graceEndsAt) return s.status === 'PAST_DUE' ? 'past_due' : 'grace_period';
  return 'expired';
}
export const allowsWork = (a: SubscriptionAccess): boolean => a === 'active' || a === 'past_due' || a === 'grace_period';

export const ADMIN_ROLES = ['SUPER_ADMIN', 'OPERATIONS', 'FINANCE', 'SUPPORT'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export type AdminPower = 'read' | 'notes' | 'businesses' | 'billing' | 'platform';
const POWERS: Record<AdminRole, AdminPower[]> = {
  SUPER_ADMIN: ['read', 'notes', 'businesses', 'billing', 'platform'],
  OPERATIONS: ['read', 'notes', 'businesses'],
  FINANCE: ['read', 'notes', 'billing'],
  SUPPORT: ['read', 'notes'],
};
export const adminCan = (role: AdminRole, power: AdminPower): boolean => POWERS[role].includes(power);
