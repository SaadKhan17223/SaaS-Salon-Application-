export const PAYMENT_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'JAZZCASH', 'EASYPAISA', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type PaymentState = 'UNPAID' | 'PARTIAL' | 'PAID' | 'REFUNDED';

export interface MoneySummary {
  priceMinor: number;
  discountMinor: number;
  dueMinor: number;
  paidMinor: number;
  refundedMinor: number;
  /** What the salon has kept. */
  netMinor: number;
  balanceMinor: number;
  state: PaymentState;
}

export function summarize(a: { priceMinor: number; discountMinor: number }, paidMinor: number, refundedMinor: number): MoneySummary {
  const dueMinor = a.priceMinor - a.discountMinor;
  const netMinor = paidMinor - refundedMinor;
  const balanceMinor = dueMinor - netMinor;
  const state = balanceMinor <= 0 ? 'PAID' : netMinor > 0 ? 'PARTIAL' : refundedMinor > 0 ? 'REFUNDED' : 'UNPAID';
  return { priceMinor: a.priceMinor, discountMinor: a.discountMinor, dueMinor, paidMinor, refundedMinor, netMinor, balanceMinor, state };
}

/** Splits an amount in proportion to weights. The parts always add up to the whole. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const exact = weights.map((w) => BigInt(total) * BigInt(w));
  const parts = exact.map((x) => Number(x / BigInt(sum)));
  let left = total - parts.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((x, i) => ({ i, r: x % BigInt(sum) })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    parts[i]! += 1;
    left -= 1;
  }
  return parts;
}
