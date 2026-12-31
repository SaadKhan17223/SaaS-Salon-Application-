import { Injectable } from '@nestjs/common';
import { commissionAmount, findCommissionRule } from '@salon/contracts';
import type { Appointment, AppointmentService } from '@salon/database';
import type { Tx } from '../common/db';
import { Clock } from '../common/support';

@Injectable()
export class CommissionService {
  constructor(private readonly clock: Clock) {}

  /**
   * Records what each person earned when a visit is completed, one row per service. The rule and
   * the amount it applied to are copied in, so later rule changes leave history alone. A unique
   * index allows one earned row per service. Services with no matching rule earn nothing.
   */
  async earn(tx: Tx, a: Appointment & { services: AppointmentService[] }): Promise<void> {
    const { commissionBasis: basis } = await tx.business.findUniqueOrThrow({ where: { id: a.businessId }, select: { commissionBasis: true } });
    const rules = await tx.commissionRule.findMany({ where: { businessId: a.businessId } });
    const rows = a.services.flatMap((s) => {
      const found = findCommissionRule(rules, s.staffId, s.serviceId);
      if (!found) return [];
      // There are no discounts until payments exist, so both choices of basis are the list price.
      const basisMinor = s.priceMinor;
      return [
        {
          businessId: a.businessId,
          staffId: s.staffId,
          appointmentServiceId: s.id,
          type: 'EARNED' as const,
          amountMinor: commissionAmount(found.rule, basisMinor),
          currency: a.currency,
          basis,
          basisMinor,
          ruleKind: found.rule.kind,
          ruleValue: found.rule.value,
          ruleLevel: found.level,
          createdAt: this.clock.now(),
        },
      ];
    });
    await tx.commissionEntry.createMany({ data: rows });
  }
}
