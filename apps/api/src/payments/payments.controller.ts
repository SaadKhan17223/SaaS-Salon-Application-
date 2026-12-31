import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { DateRangeQuery, DiscountInput, PayInput, RefundInput } from '@salon/contracts';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, IdPipe, Public, Ws, zod, type Workspace } from '../common/http';
import { audit, BookingLinks, Clock } from '../common/support';
import { dayRange } from '../common/time';
import { isRefundTooLarge, PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller('w/:businessId')
@UseGuards(WorkspaceGuard)
export class PaymentsController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly links: BookingLinks,
    private readonly payments: PaymentsService,
  ) {}

  @Get('appointments/:id/money') @Can('payments.write', 'payments.refund') @Doc('Price, discount, payments, refunds and balance')
  money(@Ws() ws: Workspace, @Param('id', IdPipe) id: string) {
    return this.db.tenant(ws.businessId, async (tx) => {
      const a = await tx.appointment.findFirst({ where: { id, businessId: ws.businessId } });
      if (!a) throw notFound('appointment');
      return {
        ...(await this.payments.summary(tx, a)),
        currency: a.currency,
        discountReason: a.discountReason,
        receipt: this.links.create(ws.businessId, id, 'receipt'),
        payments: await tx.salonPayment.findMany({ where: { businessId: ws.businessId, appointmentId: id }, include: { refunds: { orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'asc' } }),
      };
    });
  }

  @Post('appointments/:id/payments') @Can('payments.write') @HttpCode(204) @Doc('Record one or more payments. Requires Idempotency-Key', PayInput)
  async pay(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(PayInput)) input: z.output<typeof PayInput>, @Headers('idempotency-key') key?: string) {
    await this.db.tenant(ws.businessId, async (tx) => {
      const a = await this.payments.lock(tx, ws.businessId, id);
      if (!(await this.payments.once(tx, ws.businessId, key, { pay: id, ...input }))) return;
      if (a.status === 'CANCELLED' || a.status === 'NO_SHOW') throw new AppError(409, 'STATUS_NOT_ALLOWED', { from: a.status });
      if (input.payments.some((p) => !ws.business.paymentMethods.includes(p.method))) throw new AppError(409, 'PAYMENT_METHOD_OFF');
      const { balanceMinor } = await this.payments.summary(tx, a);
      const total = input.payments.reduce((n, p) => n + p.amountMinor, 0);
      if (total > balanceMinor) throw new AppError(409, 'OVERPAID', { balanceMinor });
      await tx.salonPayment.createMany({
        data: input.payments.map((p) => ({ ...p, businessId: ws.businessId, appointmentId: id, currency: a.currency, actorId: ws.user.id, actorName: ws.user.name, createdAt: this.clock.now() })),
      });
      await this.payments.settle(tx, ws.businessId, id);
    });
  }

  @Post('payments/:id/refunds') @Can('payments.refund') @HttpCode(204) @Doc('Return part or all of a payment. Requires Idempotency-Key', RefundInput)
  async refund(@Ws() ws: Workspace, @Param('id', IdPipe) paymentId: string, @Body(zod(RefundInput)) input: z.output<typeof RefundInput>, @Headers('idempotency-key') key?: string) {
    try {
      await this.db.tenant(ws.businessId, async (tx) => {
        const p = await tx.salonPayment.findFirst({ where: { id: paymentId, businessId: ws.businessId } });
        if (!p) throw notFound('payment');
        await this.payments.lock(tx, ws.businessId, p.appointmentId);
        if (!(await this.payments.once(tx, ws.businessId, key, { refund: paymentId, ...input }))) return;
        const r = await tx.refund.create({ data: { ...input, businessId: ws.businessId, paymentId, actorId: ws.user.id, actorName: ws.user.name, createdAt: this.clock.now() } });
        await audit(tx, ws, { action: 'payment.refunded', resource: 'refund', resourceId: r.id, reason: input.reason, after: { paymentId, amountMinor: input.amountMinor } });
        await this.payments.settle(tx, ws.businessId, p.appointmentId);
      });
    } catch (e) {
      throw isRefundTooLarge(e) ? new AppError(409, 'REFUND_TOO_LARGE') : e;
    }
  }

  @Put('appointments/:id/discount') @Can('payments.refund') @HttpCode(204) @Doc('Set the discount on a visit, before it is fully paid', DiscountInput)
  async discount(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(DiscountInput)) input: z.output<typeof DiscountInput>) {
    await this.db.tenant(ws.businessId, async (tx) => {
      const a = await this.payments.lock(tx, ws.businessId, id);
      if (input.discountMinor > a.priceMinor) throw new AppError(400, 'DISCOUNT_TOO_LARGE');
      const before = await this.payments.summary(tx, a);
      // Changing the price of a settled visit would rewrite commission. Use a refund instead.
      if (before.balanceMinor <= 0 && a.status === 'COMPLETED') throw new AppError(409, 'ALREADY_PAID');
      if (a.priceMinor - input.discountMinor < before.netMinor) throw new AppError(400, 'DISCOUNT_TOO_LARGE');
      await tx.appointment.update({ where: { id }, data: { discountMinor: input.discountMinor, discountReason: input.discountMinor ? input.reason : null } });
      await audit(tx, ws, { action: 'payment.discount_set', resource: 'appointment', resourceId: id, reason: input.reason, before: { discountMinor: a.discountMinor }, after: { discountMinor: input.discountMinor } });
      await this.payments.settle(tx, ws.businessId, id);
    });
  }

  @Get('payments') @Can('payments.write', 'reports.read') @Doc('Payments and refunds between two dates, with totals by method for closing the till')
  list(@Ws() ws: Workspace, @Query(zod(DateRangeQuery)) q: z.output<typeof DateRangeQuery>) {
    const createdAt = dayRange(ws.business.timezone, q.from, q.to);
    const where = { businessId: ws.businessId, createdAt };
    const visit = { select: { id: true, reference: true, customer: { select: { name: true } } } };
    return this.db.tenant(ws.businessId, async (tx) => {
      const payments = await tx.salonPayment.findMany({ where, include: { appointment: visit }, orderBy: { createdAt: 'desc' }, take: 500 });
      const refunds = await tx.refund.findMany({ where, include: { payment: { select: { method: true, currency: true, appointment: visit } } }, orderBy: { createdAt: 'desc' }, take: 500 });
      const totals = await tx.$queryRaw<{ method: string; paid: number; refunded: number }[]>`
        SELECT method, sum(paid)::int AS paid, sum(refunded)::int AS refunded FROM (
          SELECT method::text, amount_minor AS paid, 0 AS refunded FROM salon_payments WHERE business_id = ${ws.businessId}::uuid AND created_at >= ${createdAt.gte} AND created_at < ${createdAt.lt}
          UNION ALL
          SELECT p.method::text, 0, r.amount_minor FROM refunds r JOIN salon_payments p ON p.id = r.payment_id WHERE r.business_id = ${ws.businessId}::uuid AND r.created_at >= ${createdAt.gte} AND r.created_at < ${createdAt.lt}
        ) x GROUP BY method ORDER BY paid DESC`;
      const rows = [
        ...payments.map((p) => ({ id: p.id, kind: 'PAYMENT' as const, method: p.method, amountMinor: p.amountMinor, reference: p.reference, reason: null, by: p.actorName, at: p.createdAt, appointment: p.appointment })),
        ...refunds.map((r) => ({ id: r.id, kind: 'REFUND' as const, method: r.payment.method, amountMinor: -r.amountMinor, reference: null, reason: r.reason, by: r.actorName, at: r.createdAt, appointment: r.payment.appointment })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime());
      return { currency: ws.business.currency, totals, rows };
    });
  }
}

@ApiTags('Public booking')
@Public()
@Controller('public/receipts')
export class ReceiptController {
  constructor(
    private readonly db: Db,
    private readonly links: BookingLinks,
    private readonly payments: PaymentsService,
  ) {}

  @Get(':token') @Doc('A receipt from its private link')
  async show(@Param('token') token: string) {
    const ids = this.links.verify(token, 'receipt');
    if (!ids) throw notFound('receipt');
    const b = await this.db.business.findUniqueOrThrow({ where: { id: ids.businessId } });
    return this.db.tenant(b.id, async (tx) => {
      const a = await tx.appointment.findFirst({
        where: { id: ids.appointmentId, businessId: b.id },
        include: { branch: true, services: { orderBy: { position: 'asc' }, include: { staff: { select: { name: true } } } }, payments: { orderBy: { createdAt: 'asc' }, include: { refunds: true } } },
      });
      if (!a) throw notFound('receipt');
      return {
        salon: { name: b.name, phone: b.phone, timezone: b.timezone, address: [a.branch.address, a.branch.city].filter(Boolean).join(', ') },
        reference: a.reference,
        startsAt: a.startsAt,
        currency: a.currency,
        services: a.services.map((s) => ({ name: s.serviceName, staff: s.staff.name, priceMinor: s.priceMinor })),
        ...(await this.payments.summary(tx, a)),
        payments: a.payments.map((p) => ({ method: p.method, amountMinor: p.amountMinor, at: p.createdAt, refundedMinor: p.refunds.reduce((n, r) => n + r.amountMinor, 0) })),
      };
    });
  }
}
