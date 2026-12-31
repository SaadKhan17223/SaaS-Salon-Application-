export type CommissionKind = 'PERCENT' | 'FIXED';
export interface CommissionRuleShape {
  staffId: string | null;
  serviceId: string | null;
  kind: CommissionKind;
  /** PERCENT: hundredths of a percent, so 4000 is 40%. FIXED: minor units. */
  value: number;
}
export type CommissionLevel = 'SERVICE_AND_STAFF' | 'STAFF' | 'BUSINESS';

/** The most specific rule wins: service and staff, then staff, then the salon default. */
export function findCommissionRule<T extends CommissionRuleShape>(rules: T[], staffId: string, serviceId: string): { rule: T; level: CommissionLevel } | null {
  const pick = (s: string | null, v: string | null) => rules.find((r) => r.staffId === s && r.serviceId === v);
  const pair = pick(staffId, serviceId);
  if (pair) return { rule: pair, level: 'SERVICE_AND_STAFF' };
  const own = pick(staffId, null);
  if (own) return { rule: own, level: 'STAFF' };
  const all = pick(null, null);
  return all ? { rule: all, level: 'BUSINESS' } : null;
}

/** Whole minor units, half rounded up. BigInt keeps large amounts exact. */
export function commissionAmount(rule: Pick<CommissionRuleShape, 'kind' | 'value'>, basisMinor: number): number {
  if (rule.kind === 'FIXED') return rule.value;
  return Number((BigInt(basisMinor) * BigInt(rule.value) + 5000n) / 10000n);
}

/** How much commission to take back when part of a service's price is refunded. Never more than was earned. */
export function commissionToReverse(earnedMinor: number, basisMinor: number, refundedMinor: number): number {
  if (basisMinor <= 0) return 0;
  const refund = BigInt(Math.min(refundedMinor, basisMinor));
  return Number((BigInt(earnedMinor) * refund * 2n + BigInt(basisMinor)) / (BigInt(basisMinor) * 2n));
}
