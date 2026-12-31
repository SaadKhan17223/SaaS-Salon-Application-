import { Injectable } from '@nestjs/common';
import { allocate, commissionAmount, commissionToReverse, findCommissionRule, summarize, type MoneySummary } from '@salon/contracts';
import { Prisma, type Appointment } from '@salon/database';
import type { Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { Clock, sha256 } from '../common/support';

/** Every change to a visit's money goes through here, in the caller's transaction. */
@Injectable()
export class PaymentsService {
  constructor(private readonly clock: Clock) {}

  /** Takes a lock, so payments, refunds, discounts and completion on one visit happen one at a time. */
  async lock(tx: Tx, businessId: string, appointmentId: string): Promise<Appointment> {
    await tx.$queryRaw`SELECT 1 FROM appointments WHERE id = ${appointmentId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;
    const a = await tx.appointment.findFirst({ where: { id: appointmentId, businessId } });
    if (!a) throw notFound('appointment');
    return a;
  }

  async summary(tx: Tx, a: Pick<Appointment, 'id' | 'businessId' | 'priceMinor' | 'discountMinor'>): Promise<MoneySummary> {
    const where = { businessId: a.businessId, appointmentId: a.id };
    const paid = await tx.salonPayment.aggregate({ where, _sum: { amountMinor: true } });
    const back = await tx.refund.aggregate({ where: { businessId: a.businessId, payment: where }, _sum: { amountMinor: true } });
    return summarize(a, paid._sum.amountMinor ?? 0, back._sum.amountMinor ?? 0);
  }

  /** False when this key already succeeded with the same request. A different request under one key is refused. */
  async once(tx: Tx, businessId: string, key: string | undefined, body: unknown): Promise<boolean> {
    if (!key || key.length > 100) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const hash = sha256(JSON.stringify(body));
    const added = await tx.idempotentRequest.createMany({ data: [{ businessId, key, hash }], skipDuplicates: true });
    if (added.count) return true;
    const before = await tx.idempotentRequest.findUnique({ where: { businessId_key: { businessId, key } } });
    if (before?.hash !== hash) throw new AppError(409, 'IDEMPOTENCY_MISMATCH');
    return false;
  }

  /**
   * Brings commission in line with the money received.
   *
   * It is earned once, when the visit is completed and fully paid. The rule and the amount it
   * applied to are copied in, so later rule changes leave history alone. After a refund, each
   * person gives back a share matching the unpaid part of their own service; if the customer pays
   * again, the difference returns. Every change is a new row, so repeating this adds nothing.
   */
  async settle(tx: Tx, businessId: string, appointmentId: string): Promise<void> {
    const a = await tx.appointment.findFirstOrThrow({ where: { id: appointmentId, businessId }, include: { services: { orderBy: { position: 'asc' }, include: { commission: true } } } });
    if (a.status !== 'COMPLETED') return;
    const money = await this.summary(tx, a);
    const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { commissionBasis: true, commissionRefunds: true } });
    // The discount is shared across the services by price.
    const discounts = allocate(a.discountMinor, a.services.map((s) => s.priceMinor));
    const net = a.services.map((s, i) => s.priceMinor - discounts[i]!);
    const createdAt = this.clock.now();

    if (money.balanceMinor <= 0 && !a.services.some((s) => s.commission.length)) {
      const rules = await tx.commissionRule.findMany({ where: { businessId } });
      await tx.commissionEntry.createMany({
        data: a.services.flatMap((s, i) => {
          const found = findCommissionRule(rules, s.staffId, s.serviceId);
          if (!found) return [];
          const basisMinor = business.commissionBasis === 'AFTER_DISCOUNT' ? net[i]! : s.priceMinor;
          return [{
            businessId, staffId: s.staffId, appointmentServiceId: s.id, type: 'EARNED' as const, amountMinor: commissionAmount(found.rule, basisMinor), currency: a.currency,
            basis: business.commissionBasis, basisMinor, ruleKind: found.rule.kind, ruleValue: found.rule.value, ruleLevel: found.level, createdAt,
          }];
        }),
      });
      return;
    }
    if (!business.commissionRefunds || !money.refundedMinor) return;
    const missing = allocate(Math.max(0, money.balanceMinor), net);
    await tx.commissionEntry.createMany({
      data: a.services.flatMap((s, i) => {
        const earned = s.commission.find((c) => c.type === 'EARNED');
        if (!earned) return [];
        const now = s.commission.reduce((n, c) => n + c.amountMinor, 0);
        const target = earned.amountMinor - commissionToReverse(earned.amountMinor, net[i]!, missing[i]!);
        if (target === now) return [];
        return [{ businessId, staffId: s.staffId, appointmentServiceId: s.id, type: 'ADJUSTMENT' as const, amountMinor: target - now, currency: a.currency, reason: target < now ? 'refund' : 'paid_after_refund', createdAt }];
      }),
    });
  }
}

export const isRefundTooLarge = (e: unknown): boolean => e instanceof Error && !(e instanceof Prisma.PrismaClientValidationError) && e.message.includes('refund_exceeds_payment');
